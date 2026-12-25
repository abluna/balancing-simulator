import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Raycaster } from 'three';
import { buildCockpit } from '../game/cockpit.js';

for (const [width, height] of [[1280, 720], [1000, 1100]]) {
  test('cluster clears the entire steering sweep at ' + width + ' × ' + height, (t) => {
    const { root, camera } = buildCockpit({ getContext: () => null });
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    root.updateMatrixWorld();
    const screen = root.getObjectByName('Instruments');
    const wheel = root.getObjectByName('Steering wheel');
    const pixelY = (p) => (1 - p.y) * height / 2;
    let bottom = 0;
    const corners = screen.geometry.attributes.position;
    for (let i = 0; i < corners.count; i++) {
      const corner = new Vector3().fromBufferAttribute(corners, i);
      const p = screen.localToWorld(corner).project(camera);
      assert.ok(Math.abs(p.y) < 1 && Math.abs(p.x) < 1);
      assert.ok((1 + p.x) * width / 2 < width - 270); // expanded panel
      bottom = Math.max(bottom, pixelY(p));
    }
    const ray = new Raycaster();
    ray.setFromCamera(screen.getWorldPosition(new Vector3()).project(camera), camera);
    assert.equal(ray.intersectObject(root)[0].object.name, screen.name);

    // Each vertex sweeps a circle around local Z. With no camera roll
    // relative to the cabin, its highest projection is at the top of that circle.
    let top = height;
    const v = new Vector3();
    for (const part of wheel.children) {
      const points = part.geometry.attributes.position;
      for (let i = 0; i < points.count; i++) {
        v.fromBufferAttribute(points, i).applyMatrix4(part.matrix);
        v.set(0, Math.hypot(v.x, v.y), v.z);
        top = Math.min(top, pixelY(wheel.localToWorld(v).project(camera)));
      }
    }
    t.diagnostic('Minimum wheel clearance ' + (top - bottom).toFixed(1) + ' px');
    assert.ok(top > bottom + 8);
  });
}
