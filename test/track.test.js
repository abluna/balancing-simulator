import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from '../game/config.json' with { type: 'json' };
import { createWorld, createCar, carWidth, rotate, NO_INPUT } from '../game/car.js';
import { obstacleBoxes, orientation, checkpoints, clearance, jumpWalls, roadEdges, lapLength, roadDistance, pointAt } from '../game/track.js';
import { createRace, crossesGate, inHazard, needsRespawn, formatTime } from '../game/race.js';

import { foul } from '../game/foul.js';
import { createRun } from '../game/run.js';

before(() => RAPIER.init());

const { track } = cfg;
const gates = checkpoints(track);
const lap = lapLength(track);
const at = (s, offset) => pointAt(track, s, offset);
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
    race.update(p, car.body.translation(), cfg.dt, true, car.locate());
    hazardHit ||= inHazard(track, car.body.translation());
    if (needsRespawn(cfg, car.body.translation())) respawnAt ??= race.next;
  }
  return { hazardHit, respawnAt };
}

test('a full lap can be driven: both gaps, three walls, posts and every checkpoint', () => {
  const { car, world } = setup();
  const race = createRace(track, cfg.start);
  const run = createRun(cfg, cfg.start);
  const walls = jumpWalls(track, carWidth(cfg));
  const passed = new Set();
  for (let i = 0; i < 90 / cfg.dt && !race.finished; i++) {
    const p = { ...car.body.translation() };
    const s = car.at;
    const ahead = (d) => (d - s + lap) % lap;
    const obstacle = track.walls.find(w => w.offset != null && ahead(w.at + 6) < 30);
    const offset = obstacle ? (obstacle.offset > 0 ? -4 : 4) : 0;
    const { x, z } = at(s + 10, offset);
    const f = forward(car);
    const error = Math.atan2((x - p.x) * f.z - (z - p.z) * f.x, (x - p.x) * f.x + (z - p.z) * f.z);
    const gap = track.hazards.some(h => ahead(h.at + h.length) < 55);
    const jump = track.hazards.some(h => ahead(h.at + 6) < 20) ||
      walls.some(w => ahead(w.at) < 10);
    car.update({ ...NO_INPUT, throttle: car.speed() < (gap ? 15 : 10) ? 1 : 0, steer: clamp(3 * error), jump });
    world.step();
    const q = car.body.translation();
    car.locate();
    race.update(p, q, cfg.dt, true, car.at);
    const out = foul(RAPIER, world, car, cfg);
    assert.equal(out, null, 'at ' + s + ' y ' + q.y);
    assert.ok(!needsRespawn(cfg, q));
    run.update(car.at, race.time, { out, finished: race.finished });
    for (const j of [...walls, ...track.hazards]) {
      if (Math.abs(s - j.at - (j.length ?? 0) / 2) < .2) {
        assert.ok(q.y > (j.below ?? j.height));
        passed.add(j.at);
      }
    }
  }
  assert.ok(race.finished, 'stopped at ' + car.at);
  assert.equal(passed.size, 5);
  assert.ok(run.distance >= lap);
  assert.ok(up(car).y > 0.9);
});

test('a slow car drops into each gap', () => {
  for (const h of track.hazards) {
    const race = createRace(track, cfg.start);
    const end = at(h.at + h.length + 20);
    const { hazardHit } = autopilot(setup(at(h.at - 18)), race, [[end.x, end.z, 6]], { seconds: 15 });
    assert.ok(hazardHit);
    assert.equal(race.next, 0);
  }
});

function blocked(w, distance, speed, seconds) {
  const rig = setup(at(w.at - distance, w.offset));
  const end = at(w.at + 12, w.offset);
  autopilot(rig, createRace(track, cfg.start), [[end.x, end.z, speed]], { seconds });
  const s = roadDistance(track, rig.car.body.translation());
  assert.ok(s < w.at && s > w.at - 5, 'stopped at ' + s);
}

test('no full wall can be passed without jumping', () => {
  for (const wall of jumpWalls(track, carWidth(cfg))) blocked(wall, 16, 12, 8);
});

test('the first half wall stops a car that does not steer round it', () => {
  blocked(track.walls[1], 14, 12, 8);
});

test('the post on the last bend stops a car that holds the middle of the road', () => {
  blocked(track.walls.find(w => w.at === 738), 12, 10, 6);
});

test('every checkpoint is a safe place to respawn', () => {
  for (const gate of gates) {
    const { car } = setup(gate);
    assert.equal(car.grounded(), 4);
    assert.ok(up(car).y > 0.99);
    const p = car.body.translation();
    assert.ok(Math.hypot(p.x - gate.x, p.z - gate.z) < 0.5);
    assert.ok(!inHazard(track, p));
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
    race.update(at(-1), at(1), 1, true, gate.at);
  };
  race.update({ x: 0, z: 0 }, { x: 0, z: 0 }, 1, false);
  assert.equal(race.time, 0, 'the clock waits for the first drive input');
  through(gates[2]);
  assert.equal(race.next, 0);
  assert.equal(race.spawn(), cfg.start);
  through(gates[0]);
  assert.deepEqual(race.spawn(), gates[0]);
  gates.slice(1).forEach(through);
  assert.ok(race.finished);
  assert.equal(race.time, gates.length + 1);
  through(gates[0]);
  assert.equal(race.time, gates.length + 1);
  race.restart();
  assert.deepEqual([race.next, race.time, race.finished], [0, 0, false]);
});

test('lap times are formatted as minutes and seconds', () => {
  assert.equal(formatTime(0), '0:00.00');
  assert.equal(formatTime(65.4321), '1:05.43');
});

test('every ramp top meets its endpoints, including on the transverse road', () => {
  const ramps = obstacleBoxes(track).filter(b => b.kind === 'ramp');
  assert.equal(ramps.length, 4);
  ramps.forEach((box, i) => {
    const h = track.hazards[Math.floor(i / 2)];
    const q = orientation(box.yaw, box.pitch);
    const side = i % 2 ? -1 : 1;
    for (const end of [-1, 1]) {
      const r = rotate(q, { x: 0, y: box.half.y, z: end * box.half.z });
      const lip = h.at + (i % 2 ? h.length : 0);
      const want = at(end === side ? lip : lip - side * h.ramp);
      assert.ok(Math.abs(box.center.y + r.y - (end === side ? h.height : 0)) < 1e-9);
      for (const axis of ['x', 'z']) assert.ok(Math.abs(box.center[axis] + r[axis] - want[axis]) < 1e-9);
    }
  });
});

test('two circular lobes meet at a single square junction', () => {
  for (const edge of roadEdges(track).flat()) {
    for (const p of edge) assert.ok(Math.abs(clearance(track, p)) < 1e-9);
  }
  assert.equal(at(0).x, at(lap / 2).x);
  assert.equal(at(0).z, at(lap / 2).z);
});

test('cutting across the grass past the gap puts the car back before checkpoint 1', () => {
  const race = createRace(track, cfg.start);
  const bypass = [[0, 19, 8], [16, 35, 8], [16, 65, 12], [0, 74, 8], [0, 92, 8]];
  const { respawnAt } = autopilot(setup(), race, bypass, {
    seconds: 30,
    jumpAt: (p) => p.z > 16 && p.z < 28,
  });
  assert.equal(respawnAt, 0);
});

test('only a car down on the ground outside the road is off it', () => {
  const out = (s, offset, y = .85) => needsRespawn(cfg, { ...at(s, offset), y });
  assert.ok(!out(15, 0));
  assert.ok(!out(50, -6));
  assert.ok(out(50, 9));
  assert.ok(out(50, -9));
  assert.ok(out(190, 63));
  assert.ok(!out(190, 0));
  assert.ok(!out(50, 9, 3));
});

test('road distance runs continuously round the eight and pointAt undoes it', () => {
  assert.ok(Math.abs(lap - (252 + 189 * Math.PI)) < 1e-9);
  assert.ok(Math.abs(roadDistance(track, cfg.start) - (lap - 26)) < 1e-9);
  assert.ok(Math.abs(at(63).z - 83) < 1e-9);
  assert.ok(Math.abs(at(lap / 2 - 63).x - 63) < 1e-9);
  for (const direction of [1, -1]) {
    let previous = 0;
    for (let d = 0; d < lap + 5; d += .25) {
      const s = d * direction;
      previous = roadDistance(track, at(s, 3), previous);
      assert.ok(Math.abs(previous - ((s + 2 * lap) % lap)) < 1e-6, 'at ' + s);
    }
  }
});

test('each post and half wall leaves room to drive past, on the road', () => {
  const car = carWidth(cfg);
  const passable = track.walls.filter(w => track.width - w.width >= car);
  assert.equal(passable.length, 8);
  for (const w of passable) {
    const gap = track.width / 2 - track.barrier.thickness / 2 + Math.abs(w.offset) - Math.hypot(w.width, w.depth) / 2;
    assert.ok(gap > car * 1.5, JSON.stringify(w));
  }
});

test('the post after the start stops a car that drives at it', () => {
  blocked(track.walls.at(-1), 12, 10, 5);
});

test('both crossing roads are open, even near their edges', () => {
  for (const s of [0, lap / 2]) {
    for (const offset of [-5, 0, 5]) {
      const { car, world } = setup(at(s - 10, offset));
      for (let i = 0; i < 180; i++) {
        car.update({ ...NO_INPUT, throttle: 1 });
        world.step();
        car.locate();
        assert.equal(foul(RAPIER, world, car, cfg), null);
        assert.ok(!needsRespawn(cfg, car.body.translation()));
        if (car.at > s + 10 && car.at < s + 15) break;
      }
      assert.ok(car.at > s + 10 && car.at < s + 15);
    }
  }
  for (const b of obstacleBoxes(track).filter(b => b.kind === 'barrier')) {
    const dx = Math.abs(b.center.x), dz = Math.abs(b.center.z - track.crossingZ);
    if (Math.hypot(dx, dz) > b.half.z + track.width) continue;
    assert.ok(dx - Math.abs(b.sin) * b.half.z >= track.width / 2 - 1e-8);
    assert.ok(dz - Math.abs(b.cos) * b.half.z >= track.width / 2 - 1e-8);
  }
});

test('a wrong turn on either pass earns no distance or checkpoint', () => {
  for (const s of [0, lap / 2]) {
    const { car } = setup(at(s - 10));
    const run = createRun(cfg, at(s - 10));
    const race = createRace(track, cfg.start);
    let before = at(s - 10);
    const move = p => {
      car.body.setTranslation({ ...p, y: 1 }, true);
      race.update(before, p, cfg.dt, true, car.locate());
      run.update(car.at, race.time, { out: null, finished: false });
      before = p;
    };
    for (let i = -9; i <= 0; i++) move(at(s + i));
    const distance = run.distance;
    for (let i = 1; i <= 50; i++) move(at(lap / 2 - s + i));
    assert.ok(Math.abs(run.distance - distance) < 1e-6);
    assert.equal(race.next, 0);
    car.reset(gates[3]);
    assert.equal(car.at, gates[3].at);
    car.reset();
    assert.equal(car.at, roadDistance(track, cfg.start));
  }
});

test('the last full wall is on a straight, as a car cannot steer while it jumps', () => {
  const wall = jumpWalls(track, carWidth(cfg)).at(-1);
  for (const d of [-15, 15]) assert.ok(Math.abs(at(wall.at + d).heading - at(wall.at).heading) < 1e-9);
});

test('the half wall after the second gap leaves the inside of the bend open', () => {
  const landing = track.hazards[1].at;
  const wall = track.walls.find(w => w.at > landing);
  const turn = at(wall.at + 1).heading - at(wall.at).heading; // positive bends left
  assert.ok(turn * wall.offset < 0);
});
