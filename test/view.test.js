import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import cfg from '../game/config.json' with { type: 'json' };
import { roadEdges } from '../game/track.js';
import { fitCamera } from '../game/view.js';

const points = roadEdges(cfg.track).flat().map((p) => ({ x: p.x, y: 0, z: p.z }));

test('the whole track is on screen in wide and tall windows', () => {
  for (const aspect of [0.5, 0.75, 1, 16 / 9, 2.5]) {
    const { position, target } = fitCamera(points, cfg.camera, aspect);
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
