import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from '../game/config.json' with { type: 'json' };
import { createWorld, createCar, carWidth, rotate, NO_INPUT } from '../game/car.js';
import { obstacleBoxes, orientation, ovalPath, lapLength, roadDistance, pointAt } from '../game/track.js';
import { createRace, crossesGate, inHazard, needsRespawn, formatTime } from '../game/race.js';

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
  let respawnAt = null;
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
    if (needsRespawn(cfg, car.body.translation())) respawnAt ??= race.next;
  }
  return { hazardHit, respawnAt };
}

// [x, z, speed limit]
const LAP = [
  [-1.5, 12, 30], [0, 24, 30], [0, 60, 30], [3.5, 80, 14], [3.5, 90, 14], [4, 115, 12], [15, 126, 12], [30, 130, 12], [45, 126, 12],
  [55, 110, 10], [56.5, 95, 10], [56.5, 84, 11], [60, 70, 12], [60, 35, 13], [63, 15, 9], [63.5, 5, 9], [57, -12, 9], [57, -24, 9],
  [51, -36, 9], [43, -46, 10], [30, -50, 12], [15, -49, 10], [4, -46, 10], [1, -30, 10], [3, -17, 10], [1, -4, 12], [0, 12, 12],
];

const jumpTheWall = (p) => p.x > 50 && p.z > 56 && p.z < 66;

test('a full lap can be driven: gap, wall, half walls, posts and every checkpoint', () => {
  const rig = setup();
  const race = createRace(track, cfg.start);
  const { respawnAt } = autopilot(rig, race, LAP, { jumpAt: jumpTheWall });
  const p = rig.car.body.translation();
  assert.ok(race.finished, `stopped at checkpoint ${race.next}, x ${p.x.toFixed(1)} z ${p.z.toFixed(1)}`);
  assert.equal(respawnAt, null, 'stayed on the road and out of the gap');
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

test('the half wall on the first straight stops a car that does not steer round it', () => {
  const rig = setup({ x: -3.5, z: 72, heading: 0 });
  autopilot(rig, createRace(track, cfg.start), [[-3.5, 100, 12]], { seconds: 8 });
  assert.ok(rig.car.body.translation().z < 86);
});

test('the post on the last bend stops a car that holds the middle of the road', () => {
  const rig = setup({ x: 18, z: -48, heading: 315 });
  autopilot(rig, createRace(track, cfg.start), [[0, -30, 10]], { seconds: 6 });
  assert.ok(rig.car.body.translation().x > 8);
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

test('cutting across the grass past the gap puts the car back before checkpoint 1', () => {
  const race = createRace(track, cfg.start);
  const bypass = [[2, 8, 8], [14, 22, 8], [14, 55, 12], [0, 68, 8], [0, 90, 8]];
  const { respawnAt } = autopilot(setup(), race, bypass, {
    seconds: 30,
    jumpAt: (p) => p.x > 3 && p.x < 9 && p.z < 30,
  });
  assert.equal(respawnAt, 0);
});

test('only a car down on the ground outside the road is off it', () => {
  const at = (x, y, z) => needsRespawn(cfg, { x, y, z });
  assert.ok(!at(0, 0.85, 10));
  assert.ok(!at(-6, 0.85, 60));
  assert.ok(at(9, 0.85, 60), 'infield');
  assert.ok(at(-9, 0.85, 60), 'outside');
  assert.ok(at(30, 0.85, 100), 'inside the far bend');
  assert.ok(!at(30, 0.85, 130), 'on the far bend');
  assert.ok(!at(9, 3, 60), 'still in the air');
});

test('road distance runs round the oval and pointAt undoes it', () => {
  const { oval } = track;
  const lap = lapLength(oval);
  assert.ok(Math.abs(lap - (240 + 60 * Math.PI)) < 1e-9);
  assert.equal(roadDistance(oval, { x: 0, z: -6 }), 14);
  assert.ok(Math.abs(roadDistance(oval, { x: 30, z: 130 }) - (120 + 15 * Math.PI)) < 1e-9);
  assert.ok(Math.abs(roadDistance(oval, { x: 60, z: 100 }) - (120 + 30 * Math.PI)) < 1e-9);
  for (let s = -5; s < lap; s += 7.3) {
    assert.ok(Math.abs(roadDistance(oval, pointAt(oval, s)) - ((s + lap) % lap)) < 1e-6, `at ${s}`);
  }
});

test('each post and half wall leaves room to drive past, on the road', () => {
  const { oval, width, walls } = track;
  const car = carWidth(cfg);
  const passable = walls.filter((w) => width - w.width >= car);
  assert.equal(passable.length, walls.length - 1, 'all but the one to jump');
  for (const w of passable) {
    const nearest = Math.max(oval.z0, Math.min(oval.z1, w.z));
    const middle = Math.hypot(w.x - oval.x, w.z - nearest) - oval.radius;
    // A turned post reaches further than half its width.
    const reach = Math.abs(w.z - nearest) > 0 ? Math.hypot(w.width, w.depth) / 2 : w.width / 2;
    const gap = Math.max(width / 2 - (middle + reach), middle - reach + width / 2);
    assert.ok(gap > car * 1.5, `${JSON.stringify(w)} leaves ${gap}`);
  }
});

test('the post after the start stops a car that drives at it', () => {
  const rig = setup({ x: 4, z: 0, heading: 0 });
  autopilot(rig, createRace(track, cfg.start), [[4, 30, 10]], { seconds: 5 });
  assert.ok(rig.car.body.translation().z < 12);
});
