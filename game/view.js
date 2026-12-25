// Where to stand the camera: at first so that every given point is on screen, then
// wherever the player has turned, zoomed and slid it.
import { radians } from './track.js';

/** The viewing angle after the mouse is dragged by (dx, dy) pixels. */
export function drag(view, dx, dy, { dragSpeed, minElevation, maxElevation }) {
  const { yaw, elevation } = view;
  return {
    ...view,
    yaw: (yaw - dx * dragSpeed) % 360,
    elevation: Math.max(minElevation, Math.min(maxElevation, elevation + dy * dragSpeed)),
  };
}

const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

/** The view after the wheel turns by `delta`: down is out, up is in. */
export function zoom(view, delta, { zoomSpeed, minZoom, maxZoom }) {
  return { ...view, zoom: clamp(view.zoom * Math.exp(-delta * zoomSpeed), minZoom, maxZoom) };
}

/**
 * The view after the ground is dragged by (dx, dy) pixels in a window `height`
 * pixels tall. `shot` is what fitCamera returned for `view`. The middle of the
 * screen never leaves the box round `points`.
 */
export function pan(view, dx, dy, shot, height, points) {
  const { right, ahead, distance, tanUp, sin, home } = shot;
  const metres = (2 * tanUp * distance) / height;
  const along = (dy * metres) / sin; // the ground is foreshortened up the screen
  const limit = (value, axis) => {
    const values = points.map((p) => p[axis] - home[axis]);
    return clamp(value, Math.min(...values), Math.max(...values));
  };
  return {
    ...view,
    panX: limit(view.panX - right.x * dx * metres + ahead.x * along, 'x'),
    panZ: limit(view.panZ - right.z * dx * metres + ahead.z * along, 'z'),
  };
}

/**
 * The camera looks down at `elevation` degrees, turned `yaw` degrees from its
 * starting side: a wide window starts looking along +x, so the oval's long side
 * runs across the screen, and a tall one along +z. `margin` above 1 leaves room
 * around the edge.
 */
export function fitCamera(points, { elevation, fov, margin, yaw = 0, zoom = 1, panX = 0, panZ = 0 }, aspect) {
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
  const home = { x: middle('x'), y: middle('y'), z: middle('z') };

  const tanUp = Math.tan(radians(fov) / 2);
  const tanAcross = tanUp * aspect;
  const fitted = Math.max(
    ...points.map((p) => {
      const d = { x: p.x - home.x, y: p.y - home.y, z: p.z - home.z };
      const needed = Math.max(Math.abs(dot(d, right)) / tanAcross, Math.abs(dot(d, up)) / tanUp);
      return needed * margin - dot(d, forward);
    }),
  );
  const distance = fitted / zoom;
  const target = { x: home.x + panX, y: home.y, z: home.z + panZ };
  const position = {
    x: target.x - forward.x * distance,
    y: target.y - forward.y * distance,
    z: target.z - forward.z * distance,
  };
  return { position, target, home, distance, right, ahead: flat, tanUp, sin };
}

// Local to the car. Turn the camera's -z towards +z before looking down.
export function driverEye({ cockpit }) {
  return { position: cockpit.eye, yaw: Math.PI, pitch: -cockpit.down };
}
