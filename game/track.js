// Track geometry, built from the `track` section of config.json. The physics and
// the drawing are both made from these. Headings are degrees from +z towards +x.

export const radians = (degrees) => (degrees * Math.PI) / 180;

/**
 * Centre line of the oval as a closed loop: two straights along z joined by
 * half circles. It runs up x - radius and back down x + radius.
 */
export function ovalPath({ x, z0, z1, radius, bendSegments }) {
  const bend = (z, turn) =>
    Array.from({ length: bendSegments + 1 }, (_, i) => {
      const a = (Math.PI * i) / bendSegments;
      return { x: x - turn * radius * Math.cos(a), z: z + turn * radius * Math.sin(a) };
    });
  return [...bend(z1, 1), ...bend(z0, -1)];
}

/** Length of one lap along the centre line. */
export const lapLength = ({ z0, z1, radius }) => 2 * (z1 - z0) + 2 * Math.PI * radius;

/**
 * How far round the centre line p is, from the (x - radius, z0) corner: up that
 * straight, round the far bend, down the other straight and round the near bend.
 */
export function roadDistance(oval, p) {
  const { x, z0, z1, radius } = oval;
  const straight = z1 - z0;
  const half = Math.PI * radius;
  if (p.z > z1) return straight + radius * Math.atan2(p.z - z1, x - p.x);
  if (p.z < z0) return 2 * straight + half + radius * Math.atan2(z0 - p.z, p.x - x);
  if (p.x < x) return p.z - z0;
  return straight + half + (z1 - p.z);
}

/** The centre-line point s metres round; s wraps both ways. */
export function pointAt(oval, s) {
  const { x, z0, z1, radius } = oval;
  const straight = z1 - z0;
  const half = Math.PI * radius;
  const lap = lapLength(oval);
  let d = ((s % lap) + lap) % lap;
  if (d < straight) return { x: x - radius, z: z0 + d };
  d -= straight;
  if (d < half) return { x: x - radius * Math.cos(d / radius), z: z1 + radius * Math.sin(d / radius) };
  d -= half;
  if (d < straight) return { x: x + radius, z: z1 - d };
  d -= straight;
  return { x: x + radius * Math.cos(d / radius), z: z0 - radius * Math.sin(d / radius) };
}

/** True if a car at p is down on the ground outside the road. */
export function offRoad({ oval, width, offRoadBelow }, p) {
  const nearest = Math.max(oval.z0, Math.min(oval.z1, p.z));
  const fromCentreLine = Math.abs(Math.hypot(p.x - oval.x, p.z - nearest) - oval.radius);
  return p.y < offRoadBelow && fromCentreLine > width / 2;
}

/** Walls too wide for a car to get past on the ground, with how far round the lap they are. */
export const jumpWalls = (track, carWidth) =>
  track.walls
    .filter((w) => track.width - w.width < carWidth)
    .map((w) => ({ at: roadDistance(track.oval, w), height: w.height }));

/** The two edges of the road, as mitred corner points along the centre line. */
export function roadEdges({ oval, width }) {
  const path = ovalPath(oval);
  const n = path.length;
  const normal = (a, b) => {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    return { x: (b.z - a.z) / length, z: -(b.x - a.x) / length };
  };
  return [1, -1].map((side) =>
    path.map((p, i) => {
      const before = normal(path[(i + n - 1) % n], p);
      const after = normal(p, path[(i + 1) % n]);
      const reach = (side * width) / 2 / (1 + before.x * after.x + before.z * after.z);
      return { x: p.x + (before.x + after.x) * reach, z: p.z + (before.z + after.z) * reach };
    }),
  );
}

/** Every solid thing on the track as a box: centre, half sizes, pitch about x and yaw about y. */
export function obstacleBoxes(track) {
  return boxes(track).map((box) => ({
    ...box,
    // For casting rays at it: its turn, and how far it reaches from its centre.
    sin: Math.sin(box.yaw),
    cos: Math.cos(box.yaw),
    reach: Math.hypot(box.half.x, box.half.z) + 1e-9,
  }));
}

function boxes(track) {
  const { rampThickness, ramps, walls, barrier } = track;
  const rampBoxes = ramps.map(({ x, width, z0, z1, y0, y1 }) => {
    // The box's top face runs from (z0, y0) to (z1, y1).
    const slope = Math.atan2(y1 - y0, z1 - z0);
    const down = rampThickness / 2;
    return {
      kind: 'ramp',
      center: {
        x,
        y: (y0 + y1) / 2 - down * Math.cos(slope),
        z: (z0 + z1) / 2 + down * Math.sin(slope),
      },
      half: { x: width / 2, y: down, z: Math.hypot(z1 - z0, y1 - y0) / 2 },
      pitch: -slope,
      yaw: 0,
    };
  });
  const wallBoxes = walls.map(({ x, z, width, height, depth }) => ({
    kind: 'wall',
    center: { x, y: height / 2, z },
    half: { x: width / 2, y: height / 2, z: depth / 2 },
    pitch: 0,
    yaw: 0,
  }));
  const barrierBoxes = roadEdges(track).flatMap((edge) =>
    edge.map((a, i) => {
      const b = edge[(i + 1) % edge.length];
      return {
        kind: 'barrier',
        center: { x: (a.x + b.x) / 2, y: barrier.height / 2, z: (a.z + b.z) / 2 },
        half: { x: barrier.thickness / 2, y: barrier.height / 2, z: Math.hypot(b.x - a.x, b.z - a.z) / 2 },
        pitch: 0,
        yaw: Math.atan2(b.x - a.x, b.z - a.z),
      };
    }),
  );
  return [...rampBoxes, ...wallBoxes, ...barrierBoxes];
}

/** Quaternion for a yaw about y applied after a pitch about x. */
export function orientation(yaw, pitch = 0) {
  const [sy, cy] = [Math.sin(yaw / 2), Math.cos(yaw / 2)];
  const [sp, cp] = [Math.sin(pitch / 2), Math.cos(pitch / 2)];
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp };
}
