// Metres from the +z crossing. The second lobe mirrors the first across x = -z.
// Headings are degrees from +z towards +x.
export const radians = (degrees) => (degrees * Math.PI) / 180;
export const lapLength = ({ radius }) => radius * (4 + 3 * Math.PI);
const wrap = (s, lap) => ((s % lap) + lap) % lap;

export const lapChange = (from, to, lap) => wrap(to - from + lap / 2, lap) - lap / 2;

export function pointAt(track, s, offset = 0) {
  const { radius: r, crossingZ } = track;
  const half = lapLength(track) / 2;
  const second = wrap(s, 2 * half) >= half;
  const d = wrap(s, half);
  const a = Math.max(0, Math.min(1.5 * Math.PI, (d - r) / r));
  let x = d > half - r ? half - d : r * (1 - Math.cos(a));
  let z = d < r ? d : r * (1 + Math.sin(a));
  if (second) [x, z] = [-z, -x];
  const yaw = second ? -Math.PI / 2 - a : a;
  return { x: x + offset * Math.cos(yaw), z: crossingZ + z - offset * Math.sin(yaw),
    heading: yaw * 180 / Math.PI, at: wrap(s, 2 * half) };
}

// Both straights and the radial projection on each 270 degree arc. A previous
// position restricts projection to the local road, even out on the wrong exit.
function project(track, p, previous) {
  const { radius: r, width } = track;
  const lap = lapLength(track);
  const x = p.x, z = p.z - track.crossingZ;
  let distance = Infinity, at = previous;
  function consider(s, away) {
    if (previous != null && (away > width / 2 || Math.abs(lapChange(previous, s, lap)) > r)) return;
    if (away < distance) {
      distance = away;
      at = wrap(s, lap);
    }
  }
  function lobe(u, v, start) {
    const d = Math.max(-r, Math.min(r, v));
    consider(start + d, Math.hypot(u, v - d));
    const angle = wrap(Math.atan2(v - r, r - u), 2 * Math.PI);
    if (angle <= 1.5 * Math.PI) {
      consider(start + r * (1 + angle), Math.abs(Math.hypot(u - r, v - r) - r));
    }
  }
  lobe(x, z, 0);
  lobe(-z, -x, lap / 2);
  return { at, distance };
}

export const roadDistance = (track, p, previous) => project(track, p, previous).at;
export const clearance = (track, p) => project(track, p).distance - track.width / 2;
export const offRoad = (track, p) => p.y < track.offRoadBelow && clearance(track, p) > 0;
export const checkpoints = track => track.checkpoints.map(s => pointAt(track, s));
export const jumpWalls = (track, carWidth) => track.walls.filter(w => track.width - w.width < carWidth);

const gapCache = new WeakMap();
export function gaps(track) {
  if (!gapCache.has(track)) {
    gapCache.set(track, track.hazards.map(h => ({
      ...pointAt(track, h.at + h.length / 2), ...h, width: track.width,
    })));
  }
  return gapCache.get(track);
}

// Each strip stops at the junction square. Its ends are also the barrier ends.
export function roadEdges(track, span = track.width) {
  const { radius, bendSegments } = track;
  const half = lapLength(track) / 2;
  const arc = half - 2 * radius;
  const stations = [span / 2, ...Array.from({ length: bendSegments + 1 },
    (_, i) => radius + arc * i / bendSegments), half - span / 2];
  return [0, half].map(start => [1, -1].map(side =>
    stations.map(s => pointAt(track, start + s, side * span / 2))));
}

export const outline = track => roadEdges(track).flat(2).map(({ x, z }) => ({ x, y: 0, z }));

export function obstacleBoxes(track) {
  const { rampThickness, walls, barrier } = track;
  const boxes = [];
  function add(kind, p, y, width, height, depth, yaw, pitch = 0) {
    boxes.push({ kind, center: { x: p.x, y, z: p.z },
      half: { x: width / 2, y: height / 2, z: depth / 2 }, yaw, pitch,
      sin: Math.sin(yaw), cos: Math.cos(yaw), reach: Math.hypot(width, depth) / 2 + 1e-9 });
  }
  for (const { at, length, ramp, height } of track.hazards) {
    for (const side of [1, -1]) {
      const slope = side * Math.atan2(height, ramp);
      const end = side === 1 ? at : at + length;
      const p = pointAt(track, end - side * ramp / 2 + rampThickness / 2 * Math.sin(slope));
      add('ramp', p, (height - rampThickness * Math.cos(slope)) / 2,
        track.width - barrier.thickness, rampThickness, Math.hypot(ramp, height), radians(p.heading), -slope);
    }
  }
  for (const w of walls) {
    const p = pointAt(track, w.at, w.offset);
    add('wall', p, w.height / 2, w.width, w.height, w.depth, radians(p.heading));
  }
  for (const edge of roadEdges(track).flat()) {
    for (let i = 1; i < edge.length; i++) {
      const a = edge[i - 1], b = edge[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      add('barrier', { x: a.x + dx / 2, z: a.z + dz / 2 }, barrier.height / 2,
        barrier.thickness, barrier.height, Math.hypot(dx, dz), Math.atan2(dx, dz));
    }
  }
  return boxes;
}

export function orientation(yaw, pitch = 0) {
  const [sy, cy] = [Math.sin(yaw / 2), Math.cos(yaw / 2)];
  const [sp, cp] = [Math.sin(pitch / 2), Math.cos(pitch / 2)];
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp };
}
