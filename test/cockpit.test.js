import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3, Raycaster } from 'three';
import { buildCockpit } from '../game/cockpit.js';
import cfg from '../game/config.json' with { type: 'json' };
import { lapLength } from '../game/track.js';

function driverView(width, height) {
  const { root, camera } = buildCockpit({ getContext: () => null });
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  root.updateMatrixWorld();
  const ray = new Raycaster();
  function firstHit(p) {
    ray.setFromCamera(p, camera);
    return ray.intersectObject(root)[0]?.object;
  }
  return { root, camera, firstHit };
}

for (const [width, height] of [[1280, 720], [1000, 1100]]) {
  test('both displays clear the entire steering sweep and panels at ' + width + ' × ' + height, (t) => {
    const { root, camera, firstHit } = driverView(width, height);
    const wheel = root.getObjectByName('Steering wheel');
    const pixelY = (p) => (1 - p.y) * height / 2;

    // Each vertex sweeps a circle around local Z. With no camera roll
    // relative to the cabin, its highest projection is at the top of that circle.
    let wheelTop = height;
    const v = new Vector3();
    for (const part of wheel.children) {
      const points = part.geometry.attributes.position;
      for (let i = 0; i < points.count; i++) {
        v.fromBufferAttribute(points, i).applyMatrix4(part.matrix);
        v.set(0, Math.hypot(v.x, v.y), v.z);
        wheelTop = Math.min(wheelTop, pixelY(wheel.localToWorld(v).project(camera)));
      }
    }

    for (const name of ['Instruments', 'Circuit map']) {
      const screen = root.getObjectByName(name);
      const { width: w, height: h } = screen.geometry.parameters;
      // Include the whole projected rectangle, even with the key help visible.
      const corners = screen.geometry.attributes.position;
      let left = width, top = height, bottom = 0;
      for (let i = 0; i < corners.count; i++) {
        const p = screen.localToWorld(new Vector3().fromBufferAttribute(corners, i)).project(camera);
        const x = (1 + p.x)*width/2, y = pixelY(p);
        assert.ok(x > 0 && x < width - 270 && y > 0 && y < height, name);
        left = Math.min(left, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      assert.ok(left > 245 || top > 300, name + ' overlaps HUD');
      assert.ok(left > 400 || bottom < height - 170, name + ' overlaps key help');
      t.diagnostic(name + ' steering clearance ' + (wheelTop - bottom).toFixed(1) + ' px');
      assert.ok(wheelTop > bottom + 8);
      // Sample just inside the glass to catch a lip covering a corner or edge.
      for (const u of [-.499, 0, .499]) {
        for (const v of [-.499, 0, .499]) {
          const p = screen.localToWorld(new Vector3(u*w, v*h, 0)).project(camera);
          assert.equal(firstHit(p)?.name, name, name + ' obscured at ' + [u, v]);
        }
      }
    }
  });

  test('the road ahead is visible at ' + width + ' × ' + height, () => {
    const { camera, firstHit } = driverView(width, height);
    for (const x of [-3, 0, 3]) {
      for (const z of [12, 30, 100]) {
        const road = new Vector3(x, cfg.wheels.y - cfg.wheels.suspensionRest - cfg.wheels.radius, z);
        const p = road.project(camera);
        assert.ok(Math.abs(p.x) < 1 && Math.abs(p.y) < 1);
        assert.ok(!firstHit(p), 'road blocked at ' + [x, z]);
      }
    }
  });
}

function recordingCanvas() {
  const labels = [], lines = [];
  const ctx = {
    fillText: text => labels.push(String(text)),
    lineTo: (x, y) => lines.push([x, y]),
    createLinearGradient: () => ({ addColorStop() {} }),
    beginPath() {}, closePath() {}, arc() {}, fill() {}, stroke() {}, fillRect() {},
  };
  return { getContext: () => ctx, labels, lines, ownerDocument: { createElement: recordingCanvas } };
}

test('only changed readouts repaint and the marker follows the printed circuit', () => {
  const canvas = recordingCanvas();
  const { root, sync } = buildCockpit(canvas);
  const group = new Group();
  const cluster = root.getObjectByName('Instruments').material.map;
  const map = root.getObjectByName('Circuit map').material.map;
  const marker = root.getObjectByName('Location');
  const wheel = root.getObjectByName('Steering wheel');
  const car = { speed: () => -10, fuel: cfg.boost.fuel, tank: cfg.boost.fuel, at: 0, vehicle: { wheelSteering: () => .3 } };
  sync(group, car);
  assert.ok(canvas.labels.includes('36') && canvas.labels.includes('100%'));
  assert.equal(wheel.rotation.z, -.3 * cfg.cockpit.steeringRatio);
  const version = cluster.version, mapVersion = map.version;
  const path = map.image.lines.slice();
  assert.ok(path.length >= cfg.track.bendSegments);
  canvas.labels.length = 0;
  car.speed = () => 10.01;
  car.fuel *= .999;
  const { width, height } = cfg.cockpit.navigation;
  for (let i = 0; i < path.length; i++) {
    car.at = i * lapLength(cfg.track) / path.length;
    sync(group, car);
    const { x, y } = marker.position;
    assert.ok(Math.abs(x) < width/2 && Math.abs(y) < height/2);
    assert.ok(Math.abs((.5 + x/width) * map.image.width - path[i][0]) < 1e-6);
    assert.ok(Math.abs((.5 - y/height) * map.image.height - path[i][1]) < 1e-6);
  }
  assert.equal(cluster.version, version);
  assert.deepEqual(canvas.labels, []);
  assert.equal(map.version, mapVersion);
  assert.deepEqual(map.image.lines, path);
  car.fuel = cfg.boost.fuel * .14;
  sync(group, car);
  assert.equal(cluster.version, version + 1);
  assert.ok(canvas.labels.includes('14%'));
  car.speed = () => 30;
  sync(group, car);
  assert.equal(cluster.version, version + 2);
  assert.ok(canvas.labels.includes('108'));
});
