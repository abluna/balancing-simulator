// Where to stand the fixed camera so that every given point is on screen.
import { radians } from './track.js';

/**
 * The camera looks down at `elevation` degrees. A wide window looks along +x, so
 * the oval's long side runs across the screen; a tall one looks along +z.
 * `margin` above 1 leaves room around the edge.
 */
export function fitCamera(points, { elevation, fov, margin }, aspect) {
  const flat = aspect >= 1 ? { x: 1, z: 0 } : { x: 0, z: 1 };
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
