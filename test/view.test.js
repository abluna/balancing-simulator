import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import cfg from '../game/config.json' with { type: 'json' };
import { roadEdges } from '../game/track.js';
import { fitCamera, drag, zoom, pan } from '../game/view.js';

const points = roadEdges(cfg.track).flat().map((p) => ({ x: p.x, y: 0, z: p.z }));

test('the whole track is on screen in wide and tall windows', () => {
  const angles = [{}, { yaw: 37, elevation: cfg.camera.minElevation }, { yaw: -140, elevation: cfg.camera.maxElevation }];
  for (const [aspect, angle] of [0.5, 0.75, 1, 16 / 9, 2.5].flatMap((a) => angles.map((g) => [a, g]))) {
    const { position, target } = fitCamera(points, { ...cfg.camera, ...angle }, aspect);
    const camera = new PerspectiveCamera(cfg.camera.fov, aspect, 1, 2000);
    camera.position.copy(position);
    camera.lookAt(target.x, target.y, target.z);
    camera.updateMatrixWorld();
    const seen = points.map((p) => new Vector3(p.x, p.y, p.z).project(camera));
    const reach = Math.max(...seen.flatMap((v) => [Math.abs(v.x), Math.abs(v.y)]));
    assert.ok(reach < 1, `off screen at aspect ${aspect}`);
    assert.ok(reach > 0.7, `too far away at aspect ${aspect}`);
  }
});

test('dragging turns the camera and keeps the tilt within limits', () => {
  const start = { yaw: 0, elevation: 50 };
  assert.ok(drag(start, 10, 0, cfg.camera).yaw < 0);
  assert.ok(drag(start, 0, 10, cfg.camera).elevation > 50);
  assert.equal(drag(start, 0, 1e4, cfg.camera).elevation, cfg.camera.maxElevation);
  assert.equal(drag(start, 0, -1e4, cfg.camera).elevation, cfg.camera.minElevation);
});

const home = { yaw: 0, elevation: 50, zoom: 1, panX: 0, panZ: 0 };
const look = (view) => fitCamera(points, { ...cfg.camera, ...view }, 16 / 9);
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

test('scrolling zooms within its limits and keeps the rest of the view', () => {
  const closer = zoom(home, -100, cfg.camera);
  assert.ok(closer.zoom > 1);
  assert.equal(closer.elevation, 50);
  assert.equal(zoom(home, -1e6, cfg.camera).zoom, cfg.camera.maxZoom);
  assert.equal(zoom(home, 1e6, cfg.camera).zoom, cfg.camera.minZoom);
  assert.equal(drag(closer, 5, 5, cfg.camera).zoom, closer.zoom);
});

test('zooming in brings the camera closer to the same spot', () => {
  const far = look(home);
  const near = look({ ...home, zoom: 4 });
  assert.deepEqual(near.target, far.target);
  assert.ok(Math.abs(apart(near.position, near.target) * 4 - apart(far.position, far.target)) < 1e-6);
});

test('panning moves the ground with the mouse, and stops at the track', () => {
  const view = { ...home, zoom: 4 };
  const camera = new PerspectiveCamera(cfg.camera.fov, 16 / 9, 1, 2000);
  const onScreen = (v, point) => {
    const { position, target } = look(v);
    camera.position.copy(position);
    camera.lookAt(target.x, target.y, target.z);
    camera.updateMatrixWorld();
    return new Vector3(point.x, point.y, point.z).project(camera);
  };
  const spot = look(view).target;
  const right = onScreen(pan(view, 50, 0, look(view), 900, points), spot);
  assert.ok(right.x > 0.05 && Math.abs(right.y) < 1e-6, `${right.x} ${right.y}`);
  const down = onScreen(pan(view, 0, 50, look(view), 900, points), spot);
  assert.ok(down.y < -0.05 && Math.abs(down.x) < 1e-6, `${down.x} ${down.y}`);
  const lost = look(pan(view, 1e7, 1e7, look(view), 900, points)).target;
  assert.ok(lost.x >= -7.1 && lost.x <= 67.1 && lost.z >= -57.1 && lost.z <= 137.1);
});
