// The evolved driver: what it senses, and the small network that turns that into
// input for the car. No DOM here.
import { rotate, NO_INPUT } from './car.js';
import { obstacleBoxes, roadDistance, pointAt, lapLength, radians } from './track.js';

const OUTPUTS = 3;
// What reads as 1 for each sense.
const SIDEWAYS_SCALE = 10; // m/s
const CLIMB_SCALE = 10; // m/s
const HEIGHT_SCALE = 3; // m the car is above the ground
const TOP_SCALE = 2; // m tall, the highest wall

// Each ray gives a distance and a height; nine senses are about the car itself.
export const inputCount = ({ evolve }) => evolve.rayAngles.length * 2 + 9;

export const genomeLength = (cfg) =>
  (inputCount(cfg) + 1) * cfg.evolve.hidden + (cfg.evolve.hidden + 1) * OUTPUTS;

/** Distance along a flat ray to the nearest box, or `range` if there is none. */
export const rayDistance = (boxes, origin, heading, range) => rayHit(boxes, origin, heading, range).distance;

/** The same ray with the height of the top of what it hits, 0 for nothing. */
export function rayHit(boxes, origin, heading, range) {
  const dx = Math.sin(heading);
  const dz = Math.cos(heading);
  let nearest = range;
  let top = 0;
  for (const { center, half, yaw } of boxes) {
    // The ray in the box's own frame.
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const ox = origin.x - center.x;
    const oz = origin.z - center.z;
    let enter = 0;
    let leave = nearest;
    for (const [from, along, size] of [
      [ox * cos - oz * sin, dx * cos - dz * sin, half.x],
      [ox * sin + oz * cos, dx * sin + dz * cos, half.z],
    ]) {
      if (Math.abs(along) < 1e-12) {
        if (Math.abs(from) > size) leave = -1;
        continue;
      }
      const a = (-size - from) / along;
      const b = (size - from) / along;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter <= leave) {
      nearest = enter;
      top = center.y + half.y;
    }
  }
  return { distance: nearest, top };
}

// Ramps are for driving over, so the rays only see walls and barriers.
const seen = new WeakMap();
function solids(track) {
  if (!seen.has(track)) seen.set(track, obstacleBoxes(track).filter((b) => b.kind !== 'ramp'));
  return seen.get(track);
}

// The gap is a hole, which rays miss: metres along the road to the next one.
function gapAhead(track, s) {
  const lap = lapLength(track.oval);
  const wrap = (d) => ((d % lap) + lap) % lap;
  return Math.min(
    Infinity,
    ...track.hazards.map((h) => {
      const start = roadDistance(track.oval, { x: h.x, z: h.z0 });
      return wrap(s - start) < h.z1 - h.z0 ? 0 : wrap(start - s);
    }),
  );
}

/** What the driver knows, each value roughly within -1..1. */
export function sense(car, cfg) {
  const { track, drive, boost, evolve } = cfg;
  const p = car.body.translation();
  const q = car.body.rotation();
  const forward = rotate(q, { x: 0, y: 0, z: 1 });
  const left = rotate(q, { x: 1, y: 0, z: 0 });
  const v = car.body.linvel();
  const heading = Math.atan2(forward.x, forward.z);
  const s = roadDistance(track.oval, p);
  const target = pointAt(track.oval, s + evolve.lookahead);
  const turn = Math.atan2(target.x - p.x, target.z - p.z) - heading;
  const hits = evolve.rayAngles.map((a) =>
    rayHit(solids(track), p, heading + radians(a), evolve.rayRange),
  );
  return [
    ...hits.map((h) => h.distance / evolve.rayRange),
    Math.min(1, gapAhead(track, s) / evolve.rayRange),
    car.speed() / drive.maxSpeed,
    (v.x * left.x + v.y * left.y + v.z * left.z) / SIDEWAYS_SCALE,
    Math.sin(turn),
    Math.cos(turn),
    car.grounded() / 4,
    car.fuel / boost.fuel,
    p.y / HEIGHT_SCALE,
    v.y / CLIMB_SCALE,
    ...hits.map((h) => h.top / TOP_SCALE),
  ];
}

/** Run the network: one hidden layer, each neuron's bias after its weights. */
export function think(genome, inputs, cfg) {
  let k = 0;
  const layer = (values, size) =>
    Array.from({ length: size }, () => {
      let sum = 0;
      for (const v of values) sum += v * genome[k++];
      return Math.tanh(sum + genome[k++]);
    });
  const [throttle, steer, jump] = layer(layer(inputs, cfg.evolve.hidden), OUTPUTS);
  return {
    ...NO_INPUT,
    throttle: throttle > 0.3 ? 1 : throttle < -0.3 ? -1 : 0,
    steer,
    jump: jump > 0.5,
  };
}
