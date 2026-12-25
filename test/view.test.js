import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import cfg from '../game/config.json' with { type: 'json' };
import { roadEdges } from '../game/track.js';
import { fitCamera, drag } from '../game/view.js';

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
