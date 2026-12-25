// Mouse control of the camera, shared by the game and the training page: drag to
// turn and tilt, right- or Shift-drag to slide, scroll to zoom on the pointer,
// double-click to see the whole track again.
import * as T from 'three';
import { fitCamera, drag, zoom, pan } from './view.js';

/** Returns `aim`, to call when the window's shape changes. */
export function controlCamera(canvas, camera, sun, outline, cfg) {
  const home = { yaw: 0, elevation: cfg.camera.elevation, zoom: 1, panX: 0, panZ: 0 };
  let view = home;
  let shot;

  function aim() {
    shot = fitCamera(outline, { ...cfg.camera, ...view }, camera.aspect);
    camera.position.copy(shot.position);
    camera.lookAt(shot.target.x, shot.target.y, shot.target.z);
    camera.updateMatrixWorld();
    // Shadows stay centred on the track, wherever the camera looks.
    sun.target.position.copy(shot.home);
    sun.position.fromArray(cfg.render.sun).add(sun.target.position);
  }

  const ray = new T.Raycaster();
  const ground = new T.Plane(new T.Vector3(0, 1, 0), 0);
  function groundUnder(e) {
    const box = canvas.getBoundingClientRect();
    const at = new T.Vector2(
      ((e.clientX - box.left) / box.width) * 2 - 1,
      1 - ((e.clientY - box.top) / box.height) * 2,
    );
    ray.setFromCamera(at, camera);
    return ray.ray.intersectPlane(ground, new T.Vector3());
  }

  canvas.style.cursor = 'grab';
  canvas.style.touchAction = 'none';
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => canvas.setPointerCapture(e.pointerId));
  canvas.addEventListener('pointermove', (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    const slide = e.shiftKey || (e.buttons & 6) !== 0; // right or middle button
    view = slide
      ? pan(view, e.movementX, e.movementY, shot, canvas.clientHeight, outline)
      : drag(view, e.movementX, e.movementY, cfg.camera);
    aim();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault(); // or a pinch would zoom the whole page
      // A trackpad pinch arrives as small wheel steps with Ctrl held.
      const delta = e.deltaY * (e.deltaMode === 1 ? 30 : e.ctrlKey ? 8 : 1);
      const before = groundUnder(e);
      view = zoom(view, delta, cfg.camera);
      aim();
      const after = groundUnder(e);
      // Slide so the spot under the pointer stays there.
      if (before && after) {
        view = { ...view, panX: view.panX + before.x - after.x, panZ: view.panZ + before.z - after.z };
        view = pan(view, 0, 0, shot, canvas.clientHeight, outline);
        aim();
      }
    },
    { passive: false },
  );
  canvas.addEventListener('dblclick', () => {
    view = home;
    aim();
  });

  return aim;
}
