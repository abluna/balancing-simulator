import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Triangle, Vector3 } from 'three';
import cfg from '../game/config.json' with { type: 'json' };
import { WHEELS } from '../game/car.js';
import { buildCarModel, setFaint, showFlame } from '../game/model.js';

const { wheels: w, drive: { maxSteer } } = cfg;
const rest = w.y - w.suspensionRest;

test('wheel pivots and all nine exhaust transforms retain their driving order', () => {
  const model = buildCarModel();
  assert.deepEqual(Object.keys(model).sort(), ['group', 'rearFlame', 'sideFlames', 'wheelFlames', 'wheels']);
  const { wheels, wheelFlames, sideFlames, rearFlame } = model;
  function nozzle(jet, origin, axis) {
    assert.ok(jet.position.distanceTo(new Vector3(...origin)) < 1e-8);
    const direction = new Vector3(0, -1, 0).applyQuaternion(jet.quaternion);
    assert.ok(direction.distanceTo(new Vector3(...axis)) < 1e-8);
    assert.equal(jet.visible, false);
  }
  WHEELS.forEach(({ side, end }, i) => {
    const hub = wheels[i];
    assert.deepEqual(hub.position.toArray(), [side, -.5, end*1.3]);
    const spin = hub.children[0];
    assert.ok(spin.isGroup);
    assert.equal(spin.children[0].rotation.y, side < 0 ? Math.PI : 0);
    nozzle(wheelFlames[i], [side*.68, -.47, end*.65], [0, -1, 0]);
    nozzle(sideFlames[i], [side*1.385, .41, end*1.3], [side, 0, 0]);
  });
  nozzle(rearFlame, [0, 0, -2.01], [0, 0, -1]);
});

// Bound the continuous sweep, including intermediate steering angles and spins.
// Horizontal slices cover the full travel and overestimate the tyre at each height.
function wheelSweep({ side, end }) {
  const steer = end > 0 ? maxSteer : 0;
  const inward = w.width/2*Math.cos(steer) + w.radius*Math.sin(steer);
  const slices = [];
  for (let i = 0; i < 40; i++) {
    const dy = w.radius*i/40;
    const dz = Math.sqrt(w.radius**2 + (w.width/2)**2 - dy**2);
    const height = w.suspensionTravel + w.radius*(i+1)/40;
    slices.push(new Box3().setFromCenterAndSize(
      new Vector3(side*w.x, rest, end*w.z),
      new Vector3(2*inward, 2*height, 2*dz),
    ));
  }
  return slices;
}

test('the body, trim, springs and jets clear the complete wheel sweep', () => {
  const model = buildCarModel();
  const slices = WHEELS.flatMap(wheelSweep);
  const tri = new Triangle();
  for (const part of model.group.children.filter(p => p.isMesh)) {
    const { index, attributes: { position } } = part.geometry;
    part.updateMatrix();
    for (let i = 0; i < index.count; i += 3) {
      tri.setFromAttributeAndIndices(position, index.getX(i), index.getX(i+1), index.getX(i+2));
      for (const point of [tri.a, tri.b, tri.c]) point.applyMatrix4(part.matrix);
      assert.ok(!slices.some(box => box.intersectsTriangle(tri)), 'wheel interference at ' + tri.a.toArray());
    }
  }
});

test('tyres and tread keep the rolling radius, including on faint cars', () => {
  const model = buildCarModel();
  for (const faint of [false, true]) {
    setFaint(model, faint, cfg.evolve.faintOpacity);
    const wheel = model.wheels[0].children[0].children[0];
    const { position } = wheel.geometry.attributes;
    let outer = 0;
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i);
      outer = Math.max(outer, Math.hypot(p.y, p.z));
      assert.ok(p.x >= -w.width/2 - 1e-6);
      assert.ok(p.length() <= Math.hypot(w.radius, w.width/2) + 1e-6);
    }
    assert.ok(outer <= w.radius + 1e-6 && outer > w.radius - .002);
  }
});

test('the SUV fits the approved height and the previous rendering budget', () => {
  const model = buildCarModel();
  const bounds = new Box3();
  model.group.updateMatrixWorld();
  model.group.traverseVisible(part => {
    if (part.isMesh) bounds.expandByObject(part, true);
  });
  assert.ok(Math.abs(bounds.max.y - (rest-w.radius) - cfg.render.exterior.height) < 1e-6);
  const materials = new Set();
  function triangles() {
    let total = 0;
    model.group.traverseVisible(part => {
      if (!part.isMesh) return;
      materials.add(part.material);
      total += (part.geometry.index?.count ?? part.geometry.attributes.position.count) / 3;
    });
    return total;
  }
  // Compare idle cars, excluding the nine hidden flame meshes.
  const solid = triangles();
  assert.ok(solid <= 6112);
  setFaint(model, true, cfg.evolve.faintOpacity);
  assert.ok(triangles() < solid);
  assert.ok(materials.size <= 3);
});

test('100 ghosts share lighter meshes and can independently return to solid', () => {
  const cars = Array.from({ length: 100 }, () => buildCarModel());
  const [leader, other] = cars;
  const tyre = car => car.wheels[0].children[0].children[0];
  const solid = tyre(leader).geometry;
  const flame = leader.rearFlame;
  showFlame(flame, 1);
  const fire = flame.children[0].material;
  const opacity = fire.opacity;
  for (const car of cars) setFaint(car, true, cfg.evolve.faintOpacity);
  const simple = tyre(other).geometry;
  assert.ok(simple.index.count < solid.index.count);
  for (const car of cars) {
    assert.equal(tyre(car).geometry, simple);
    assert.equal(tyre(car).material.opacity, cfg.evolve.faintOpacity);
    assert.equal(tyre(car).castShadow, false);
    assert.equal(tyre(car).material.depthWrite, false);
  }
  leader.wheels[0].children[0].rotation.x = 1;
  assert.equal(other.wheels[0].children[0].rotation.x, 0);
  assert.ok(flame.visible);
  assert.equal(fire.opacity, opacity);
  setFaint(leader, false);
  assert.equal(tyre(leader).geometry, solid);
  assert.ok(tyre(leader).castShadow && tyre(leader).material.depthWrite);
  assert.equal(tyre(leader).material.transparent, false);
  assert.equal(tyre(other).geometry, simple);
  assert.equal(tyre(other).material.opacity, cfg.evolve.faintOpacity);
});
