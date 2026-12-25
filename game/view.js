// Where to stand the fixed camera so that every given point is on screen.
import { radians } from './track.js';

/** The viewing angle after the mouse is dragged by (dx, dy) pixels. */
export function drag({ yaw, elevation }, dx, dy, { dragSpeed, minElevation, maxElevation }) {
  return {
    yaw: (yaw - dx * dragSpeed) % 360,
    elevation: Math.max(minElevation, Math.min(maxElevation, elevation + dy * dragSpeed)),
  };
}

/**
 * The camera looks down at `elevation` degrees, turned `yaw` degrees from its
 * starting side: a wide window starts looking along +x, so the oval's long side
 * runs across the screen, and a tall one along +z. `margin` above 1 leaves room
 * around the edge.
 */
export function fitCamera(points, { elevation, fov, margin, yaw = 0 }, aspect) {
  const turn = radians(yaw + (aspect >= 1 ? 90 : 0));
  const flat = { x: Math.sin(turn), z: Math.cos(turn) };
  const [sin, cos] = [Math.sin(radians(elevation)), Math.cos(radians(elevation))];
  const forward = { x: flat.x * cos, y: -sin, z: flat.z * cos };
  const right = { x: -flat.z, y: 0, z: flat.x };
  const up = { x: flat.x * sin, y: cos, z: flat.z * sin };
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

  const middle = (axis) => {
    const values = points.map((p) => p[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  };
  const target = { x: middle('x'), y: middle('y'), z: middle('z') };

  const tanUp = Math.tan(radians(fov) / 2);
  const tanAcross = tanUp * aspect;
  const distance = Math.max(
    ...points.map((p) => {
      const d = { x: p.x - target.x, y: p.y - target.y, z: p.z - target.z };
      const needed = Math.max(Math.abs(dot(d, right)) / tanAcross, Math.abs(dot(d, up)) / tanUp);
      return needed * margin - dot(d, forward);
    }),
  );
  const position = {
    x: target.x - forward.x * distance,
    y: target.y - forward.y * distance,
    z: target.z - forward.z * distance,
  };
  return { position, target };
}
