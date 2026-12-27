// The evolved driver: what it senses, and the small network that turns that into
// input for the car. No DOM here.
import { rotate, carWidth, NO_INPUT } from './car.js';
import { obstacleBoxes, jumpWalls, pointAt, lapLength, radians } from './track.js';

const BOOSTERS = 4;
const SIDE_OUTPUTS = 2; // how far to slide and to swing the nose, which the four side boosters share out
// Throttle, steering, rear booster, each wheel booster in wheel order, then slide and yaw.
const OUTPUTS = 3 + BOOSTERS + SIDE_OUTPUTS;
// What reads as 1 for each sense.
const SIDEWAYS_SCALE = 10; // m/s
const CLIMB_SCALE = 10; // m/s
const HEIGHT_SCALE = 3; // m the car is above the ground
const TILT_SCALE = 0.5; // climb of the nose or left side, as a sine
const SPIN_SCALE = 2; // rad/s
const TOP_SCALE = 2; // m tall, the highest wall

// Each ray gives a distance and a height; 13 senses are about the car itself.
export const inputCount = ({ evolve }) => evolve.rayAngles.length * 2 + 13;

export const genomeLength = (cfg) =>
  (inputCount(cfg) + 1) * cfg.evolve.hidden + (cfg.evolve.hidden + 1) * OUTPUTS;

/** How many weights, at the end of a genome, work the side boosters. */
export const sideWeights = ({ evolve }) => SIDE_OUTPUTS * (evolve.hidden + 1);

/** Where the rear booster's weights start and end; at zero it never fires. */
export function rearWeights(cfg) {
  const start = (inputCount(cfg) + 1) * cfg.evolve.hidden + 2 * (cfg.evolve.hidden + 1);
  return [start, start + cfg.evolve.hidden + 1];
}

/** Distance along a flat ray to the nearest box, or `range`, and the height of its top, or 0. */
export function rayHit(boxes, origin, heading, range) {
  const dx = Math.sin(heading);
  const dz = Math.cos(heading);
  let nearest = range;
  let top = 0;
  for (const { center, half, sin, cos, reach } of boxes) {
    const ox = origin.x - center.x;
    const oz = origin.z - center.z;
    // Most boxes are nowhere near the ray.
    const away = -(ox * dx + oz * dz);
    if (away < -reach || away - reach > nearest || Math.abs(ox * dz - oz * dx) > reach) continue;
    // The ray in the box's own frame.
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

// Metres along the road to the next thing that can only be jumped: a gap, which
// rays miss, or a wall right across the road, which they mistake for a barrier.
function jumpAhead(cfg, s) {
  const { track } = cfg;
  const lap = lapLength(track);
  const wrap = (d) => ((d % lap) + lap) % lap;
  return Math.min(
    Infinity,
    ...jumpWalls(track, carWidth(cfg)).map((w) => wrap(w.at - s)),
    ...track.hazards.map((h) => {
      return wrap(s - h.at) < h.length ? 0 : wrap(h.at - s);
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
  const spin = car.body.angvel();
  const about = (axis) => spin.x * axis.x + spin.y * axis.y + spin.z * axis.z;
  const heading = Math.atan2(forward.x, forward.z);
  const s = car.at;
  const target = pointAt(track, s + evolve.lookahead);
  const turn = Math.atan2(target.x - p.x, target.z - p.z) - heading;
  const hits = evolve.rayAngles.map((a) =>
    rayHit(solids(track), p, heading + radians(a), evolve.rayRange),
  );
  return [
    ...hits.map((h) => h.distance / evolve.rayRange),
    1 - Math.min(1, jumpAhead(cfg, s) / evolve.rayRange),
    car.speed() / drive.maxSpeed,
    (v.x * left.x + v.y * left.y + v.z * left.z) / SIDEWAYS_SCALE,
    Math.sin(turn),
    Math.cos(turn),
    car.grounded() / 4,
    Math.min(1, car.fuel / boost.fuel), // a bigger tank reads as full until it is down to a normal one
    p.y / HEIGHT_SCALE,
    v.y / CLIMB_SCALE,
    forward.y / TILT_SCALE,
    left.y / TILT_SCALE,
    about(left) / SPIN_SCALE,
    about(forward) / SPIN_SCALE,
    ...hits.map((h) => h.top / TOP_SCALE),
  ];
}

/** Run the network: one hidden layer, each neuron's bias after its weights. */
export function layers(genome, inputs, cfg) {
  let k = 0;
  const layer = (values, size) =>
    Array.from({ length: size }, () => {
      let sum = 0;
      for (const v of values) sum += v * genome[k++];
      return Math.tanh(sum + genome[k++]);
    });
  const hidden = layer(inputs, cfg.evolve.hidden);
  return { inputs, hidden, outputs: layer(hidden, OUTPUTS) };
}

export function think(genome, inputs, cfg, capture) {
  const pass = layers(genome, inputs, cfg);
  capture?.(pass);
  const [throttle, steer, rear, ...rest] = pass.outputs;
  const [slide, yaw] = rest.slice(BOOSTERS);
  const burn = (u) => Math.min(1, Math.max(0, u * cfg.evolve.boosterGain));
  const push = (u) => Math.sign(u) * burn(Math.abs(u) - cfg.evolve.sideReserve);
  return {
    ...NO_INPUT,
    throttle: throttle > 0.3 ? 1 : throttle < -0.3 ? -1 : 0,
    steer,
    // Speed is easy to misuse, so this one takes a stronger wish to fire.
    rear: burn(rear - cfg.evolve.rearReserve),
    wheels: rest.slice(0, BOOSTERS).map(burn),
    slide: push(slide),
    yaw: push(yaw),
  };
}

/**
 * Lifting off takes all four boosters at once, which separate random changes
 * hardly ever hit on. So the search varies them mostly together, with smaller
 * front-rear, left-right and diagonal trims; this turns that into the network's
 * own weights for each booster.
 */
export function coordinate(point, { evolve }) {
  const size = evolve.hidden + 1;
  const first = point.length - (BOOSTERS + SIDE_OUTPUTS) * size;
  const t = evolve.boosterTrim;
  const mix = [
    [1, t, t, t],
    [1, t, -t, -t],
    [1, -t, t, -t],
    [1, -t, -t, t],
  ];
  const genome = [...point];
  for (let i = 0; i < size; i++) {
    mix.forEach((row, booster) => {
      genome[first + booster * size + i] = row.reduce((sum, m, k) => sum + m * point[first + k * size + i], 0);
    });
  }
  return genome;
}
