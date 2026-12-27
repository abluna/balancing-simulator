import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import cfg from '../game/config.json' with { type: 'json' };
import { buildCircuit } from '../game/circuit.js';
import { fitCamera } from '../game/view.js';
import { checkpoints, obstacleBoxes, outline, radians } from '../game/track.js';

// Exercise the scene and camera transforms without a browser or WebGL.
function circuit() {
  const gradient = () => ({ addColorStop() {} });
  const ctx = {
    createLinearGradient: gradient, createRadialGradient: gradient,
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {}, fillRect() {}, setTransform() {}, drawImage() {},
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
  };
  const scene = new T.Scene();
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  try {
    return { scene, ...buildCircuit(scene) };
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

const { scene, gates } = circuit();

test('haze stays subtle across the track and clears close objects after a camera switch', () => {
  const points = outline(cfg.track);
  const { minZoom, maxZoom, minElevation, maxElevation, fov, near } = cfg.camera;
  const camera = new T.PerspectiveCamera(fov, 1, near, 2000);
  const fog = scene.fog;
  for (const aspect of [.5, 16 / 9]) {
    for (const zoom of [maxZoom, 1, minZoom]) {
      for (const elevation of [minElevation, cfg.camera.elevation, maxElevation]) {
        const panX = zoom === maxZoom ? cfg.track.radius : 0;
        const shot = fitCamera(points, { ...cfg.camera, zoom, elevation, panX }, aspect);
        camera.position.copy(shot.position);
        camera.lookAt(shot.target.x, 0, shot.target.z);
        camera.updateMatrixWorld();
        scene.onBeforeRender(null, scene, camera);
        for (const p of points) {
          const depth = -new T.Vector3().copy(p).applyMatrix4(camera.matrixWorldInverse).z;
          assert.ok(T.MathUtils.smoothstep(depth, fog.near, fog.far) < .12);
        }
      }
    }
  }
  assert.ok(fog.near > 100);
  const driver = new T.PerspectiveCamera(cfg.cockpit.fov, 1, cfg.cockpit.near, 2000);
  driver.position.copy(cfg.cockpit.eye).add(new T.Vector3().copy(cfg.start));
  driver.rotation.set(-cfg.cockpit.down, Math.PI, 0, 'YXZ');
  driver.updateMatrixWorld();
  scene.onBeforeRender(null, scene, driver);
  assert.equal(fog.near, cfg.render.haze.start);
  assert.ok(fog.near < 100 && fog.far > 100);
});

test('foliage clears the gates and hazards at the lowest track camera angle', () => {
  const { track, camera, render } = cfg;
  const points = outline(track);
  const targets = checkpoints(track).map(p => new T.Vector3(p.x, render.gateHeight, p.z));
  for (const { kind, center, half } of obstacleBoxes(track)) {
    if (kind !== 'barrier') targets.push(new T.Vector3(center.x, center.y + half.y, center.z));
  }
  const foliage = scene.children.filter(m => m.geometry?.type === 'IcosahedronGeometry' ||
    m.geometry?.type === 'ConeGeometry');
  assert.ok(foliage.length);
  const view = new T.PerspectiveCamera(camera.fov, 16 / 9, camera.near, 2000);
  const ray = new T.Raycaster();
  scene.updateMatrixWorld();
  for (const zoom of [camera.minZoom, 4, camera.maxZoom]) {
    for (let yaw = 0; yaw < 360; yaw += 15) {
      const shot = fitCamera(points, { ...camera, elevation: camera.minElevation, yaw, zoom }, view.aspect);
      view.position.copy(shot.position);
      view.lookAt(shot.target.x, 0, shot.target.z);
      view.updateMatrixWorld();
      for (const target of targets) {
        const p = target.clone().project(view);
        if (Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > 1) continue;
        ray.setFromCamera(p, view);
        ray.far = view.position.distanceTo(target);
        assert.equal(ray.intersectObjects(foliage).length, 0, `blocked at ${target.toArray()}, yaw ${yaw}, zoom ${zoom}`);
      }
    }
  }
});

test('each checkpoint can be highlighted independently, unaffected by haze', () => {
  const positions = checkpoints(cfg.track);
  assert.equal(gates.length, positions.length);
  assert.equal(new Set(gates).size, gates.length);
  for (const [i, gate] of gates.entries()) {
    const arch = scene.children.find(mesh => mesh.material === gate);
    const { x, z, heading } = positions[i];
    assert.deepEqual(arch.position.toArray(), [x, 0, z]);
    assert.equal(arch.rotation.y, radians(heading));
    assert.equal(gate.fog, false);
  }
});

test('warning meshes match the obstacle boxes and stay visible in shade and haze', () => {
  const warnings = scene.children.filter(mesh => mesh.isInstancedMesh && mesh.material.emissiveMap);
  const boxes = obstacleBoxes(cfg.track).filter(box => box.kind !== 'barrier');
  const transforms = [];
  for (const mesh of warnings) {
    assert.equal(mesh.material.fog, false);
    assert.ok(mesh.material.emissiveIntensity > 0);
    for (let i = 0; i < mesh.count; i++) {
      const matrix = new T.Matrix4();
      mesh.getMatrixAt(i, matrix);
      transforms.push(matrix);
    }
  }
  assert.equal(transforms.length, boxes.length);
  for (const { center, half, pitch, yaw } of boxes) {
    const expected = new T.Matrix4().makeRotationFromEuler(new T.Euler(pitch, yaw, 0, 'YXZ'));
    expected.scale(new T.Vector3().copy(half).multiplyScalar(2));
    expected.setPosition(center.x, center.y, center.z);
    assert.ok(transforms.some(m => m.elements.every((v, i) => Math.abs(v - expected.elements[i]) < 1e-5)));
  }
});
