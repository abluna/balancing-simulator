import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from '../game/config.json' with { type: 'json' };
import { createWorld, createCar, rotate, NO_INPUT } from '../game/car.js';
import { obstacleBoxes, orientation, ovalPath } from '../game/track.js';
import { createRace, crossesGate, inHazard, formatTime } from '../game/race.js';

before(() => RAPIER.init());

const { track } = cfg;
const up = (car) => rotate(car.body.rotation(), { x: 0, y: 1, z: 0 });
const forward = (car) => rotate(car.body.rotation(), { x: 0, y: 0, z: 1 });
const clamp = (v) => Math.max(-1, Math.min(1, v));

function setup(spawn) {
  const world = createWorld(RAPIER, cfg);
  const car = createCar(RAPIER, world, cfg);
  if (spawn) car.reset(spawn);
  for (let i = 0; i < 90; i++) {
    car.update(NO_INPUT);
    world.step();
  }
  return { world, car };
}

/**
 * A simple driver: steers at each waypoint in turn, holding that waypoint's speed,
 * and jumps while `jumpAt` says so. Stops after the race is finished or `seconds`.
 */
function autopilot({ world, car }, race, waypoints, { seconds = 90, jumpAt = () => false } = {}) {
  let target = 0;
  let hazardHit = false;
  for (let i = 0; i < seconds / cfg.dt && !race.finished && target < waypoints.length; i++) {
    const p = { ...car.body.translation() };
    const [x, z, limit] = waypoints[target];
    if (Math.hypot(x - p.x, z - p.z) < 7) target++;
    const f = forward(car);
    const error = Math.atan2((x - p.x) * f.z - (z - p.z) * f.x, (x - p.x) * f.x + (z - p.z) * f.z);
    const input = { ...NO_INPUT, throttle: car.speed() < limit ? 1 : 0, steer: clamp(3 * error), jump: jumpAt(p) };
    car.update(input);
    world.step();
    race.update(p, car.body.translation(), cfg.dt, true);
    hazardHit ||= inHazard(track.hazards, car.body.translation());
  }
  return { hazardHit };
}

// [x, z, speed limit]
const LAP = [
  [0, 20, 30], [0, 60, 30], [0, 92, 14], [4, 115, 12], [15, 126, 12], [30, 130, 12], [45, 126, 12],
  [56, 115, 12], [60, 95, 12], [60, 35, 13], [63, 15, 9], [63.5, 5, 9], [57, -12, 9], [58, -24, 9],
  [56, -35, 10], [45, -46, 12], [30, -50, 12], [15, -46, 12], [4, -35, 12], [0, -15, 12], [0, 12, 12],
];

const jumpTheWall = (p) => p.x > 50 && p.z > 56 && p.z < 66;

test('a full lap can be driven: gap, wall, slalom and every checkpoint', () => {
  const rig = setup();
  const race = createRace(track, cfg.start);
  const { hazardHit } = autopilot(rig, race, LAP, { jumpAt: jumpTheWall });
  const p = rig.car.body.translation();
  assert.ok(race.finished, `stopped at checkpoint ${race.next}, x ${p.x.toFixed(1)} z ${p.z.toFixed(1)}`);
  assert.ok(!hazardHit);
  assert.ok(up(rig.car).y > 0.9);
});

test('a slow car drops into the gap', () => {
  const race = createRace(track, cfg.start);
  const { hazardHit } = autopilot(setup(), race, [[0, 20, 6], [0, 60, 6]], { seconds: 15 });
  assert.ok(hazardHit);
  assert.equal(race.next, 0);
});

test('the wall across the road cannot be passed without jumping', () => {
  const rig = setup({ x: 60, z: 80, heading: 180 });
  autopilot(rig, createRace(track, cfg.start), [[60, 35, 12]], { seconds: 8 });
  assert.ok(rig.car.body.translation().z > 55);
});

test('every checkpoint is a safe place to respawn', () => {
  for (const gate of track.checkpoints) {
    const { car } = setup(gate);
    assert.equal(car.grounded(), 4);
    assert.ok(up(car).y > 0.99);
    const p = car.body.translation();
    assert.ok(Math.hypot(p.x - gate.x, p.z - gate.z) < 0.5);
    assert.ok(!inHazard(track.hazards, p));
    const f = forward(car);
    assert.ok(Math.abs(f.x - Math.sin((gate.heading * Math.PI) / 180)) < 0.05);
    assert.ok(Math.abs(f.z - Math.cos((gate.heading * Math.PI) / 180)) < 0.05);
  }
});

test('a gate counts only when crossed forwards and between its posts', () => {
  const gate = { x: 10, z: 0, heading: 90 };
  assert.ok(crossesGate(gate, 14, { x: 9, z: 3 }, { x: 11, z: 3 }));
  assert.ok(!crossesGate(gate, 14, { x: 11, z: 3 }, { x: 9, z: 3 }));
  assert.ok(!crossesGate(gate, 14, { x: 9, z: 8 }, { x: 11, z: 8 }));
});

test('the race takes checkpoints in order, times the lap and remembers the spawn', () => {
  const race = createRace(track, cfg.start);
  const through = (gate) => {
    const rad = (gate.heading * Math.PI) / 180;
    const at = (d) => ({ x: gate.x + d * Math.sin(rad), z: gate.z + d * Math.cos(rad) });
    race.update(at(-1), at(1), 1, true);
  };
  race.update({ x: 0, z: 0 }, { x: 0, z: 0 }, 1, false);
  assert.equal(race.time, 0, 'the clock waits for the first drive input');
  through(track.checkpoints[2]);
  assert.equal(race.next, 0);
  assert.equal(race.spawn(), cfg.start);
  through(track.checkpoints[0]);
  assert.equal(race.spawn(), track.checkpoints[0]);
  track.checkpoints.slice(1).forEach(through);
  assert.ok(race.finished);
  assert.equal(race.time, 6);
  through(track.checkpoints[0]);
  assert.equal(race.time, 6);
  race.restart();
  assert.deepEqual([race.next, race.time, race.finished], [0, 0, false]);
});

test('lap times are formatted as minutes and seconds', () => {
  assert.equal(formatTime(0), '0:00.00');
  assert.equal(formatTime(65.4321), '1:05.43');
});

test('a ramp box has its top face on the two given points', () => {
  const [box] = obstacleBoxes({
    ...track,
    walls: [],
    ramps: [{ x: 0, width: 2, z0: 0, z1: 4, y0: 0, y1: 3 }],
  });
  const q = orientation(box.yaw, box.pitch);
  for (const [end, y, z] of [[-1, 0, 0], [1, 3, 4]]) {
    const r = rotate(q, { x: 0, y: box.half.y, z: end * box.half.z });
    assert.ok(Math.abs(box.center.y + r.y - y) < 1e-9);
    assert.ok(Math.abs(box.center.z + r.z - z) < 1e-9);
  }
});

test('the track is an oval: two straights joined by half circles', () => {
  const { x, z0, z1, radius } = track.oval;
  for (const p of ovalPath(track.oval)) {
    const nearest = Math.max(z0, Math.min(z1, p.z));
    assert.ok(Math.abs(Math.hypot(p.x - x, p.z - nearest) - radius) < 1e-9);
  }
});
