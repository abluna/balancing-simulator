import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from '../game/config.json' with { type: 'json' };
import { genomeLength, sense } from '../game/brain.js';
import { lapChange, lapLength, pointAt, radians, orientation } from '../game/track.js';
import { draw, breed, learn, freshSearch, createDrivers } from '../game/evolve.js';
import { createRound } from '../game/trainer.js';

const at = (s, y = .85, offset = 0) => ({ ...pointAt(cfg.track, s, offset), y });
before(() => RAPIER.init());

// A network that ignores its senses and holds the given output biases.
function constant({ throttle = 0, steer = 0, rear = 0, wheels = [0, 0, 0, 0] }) {
  const genome = new Array(genomeLength(cfg)).fill(0);
  // Output biases end each block of 11.
  [throttle, steer, rear, ...wheels].forEach((bias, i) => (genome[genome.length - 1 - 11 * (8 - i)] = bias));
  return genome;
}

function finish(round) {
  while (!round.done) round.step();
  return round;
}

const run = (genomes, config = cfg) => finish(createRound(RAPIER, config, genomes));

test('idle cars stall after four seconds', () => {
  const round = createRound(RAPIER, cfg, [constant({}), constant({})]);
  for (let i = 0; i < Math.ceil(4 / cfg.dt) + 1; i++) round.step();
  assert.ok(round.done);
  for (const r of round.runners) {
    assert.equal(r.stopped, 'stalled');
    assert.ok(r.distance < 1);
  }
});

test('a car flat out is scored by how far it got, and leads an idle one', () => {
  const round = run([constant({}), constant({ throttle: 5 })]);
  const flat = round.runners[1];
  assert.ok(flat.distance > 20, `${flat.distance}`);
  assert.notEqual(flat.stopped, 'finished');
  assert.ok(flat.score > flat.distance, 'its speed counts too');
  assert.equal(round.leader, 1);
});

test('a reversing car is not credited with a lap', () => {
  const [car] = run([constant({ throttle: -5 })]).runners;
  assert.ok(car.distance < 5, `${car.distance}`);
});

test('off the road earns nothing', () => {
  const round = createRound(RAPIER, cfg, [constant({ throttle: 5 })]);
  for (let i = 0; i < 60; i++) round.step();
  const [runner] = round.runners;
  const before = runner.distance;
  runner.car.body.setTranslation({ x: 14, y: 3, z: 40 }, true);
  round.step();
  assert.equal(runner.distance, before);
});

test('a stopped car stays where it is', () => {
  const round = createRound(RAPIER, cfg, [constant({}), constant({ throttle: 5 })]);
  const idle = round.runners[0];
  while (!idle.stopped) round.step();
  const at = { ...idle.car.body.translation() };
  for (let i = 0; i < 60; i++) round.step();
  assert.deepEqual({ ...idle.car.body.translation() }, at);
});

test('a driver repeats its run whoever else is on the track', () => {
  const [mine, ...others] = createDrivers(freshSearch(cfg), 7, cfg).slice(0, 10);
  const alone = run([mine]).runners[0].score;
  const crowded = run([mine, ...others]).runners[0].score;
  assert.ok(Math.abs(alone - crowded) < 1e-6, `${alone} against ${crowded}`);
});

test('later rounds of breeding beat the first ones, for most seeds', () => {
  const mean = (values) => values.reduce((a, b) => a + b) / values.length;
  // So few drivers over so few rounds can be unlucky, so no one seed decides.
  const worse = [];
  for (let seed = 2; seed < 12; seed++) {
    const short = { ...cfg, evolve: { ...cfg.evolve, maxSeconds: 20, population: 12, seed } };
    let search = freshSearch(short);
    const best = [];
    // One round is mostly luck, so compare three with three.
    for (let n = 0; n < 10; n++) {
      const steps = draw(search, n, short.evolve);
      const scores = run(breed(search, steps, short), short).runners.map((r) => r.score);
      best.push(Math.max(...scores));
      search = learn(search, steps, scores);
    }
    if (!(mean(best.slice(-3)) > mean(best.slice(0, 3)))) worse.push(seed);
  }
  assert.ok(worse.length <= 3, `no better for seeds ${worse}`);
});

test('flying over the infield earns nothing, even back over the road', () => {
  const round = createRound(RAPIER, cfg, [constant({ throttle: 5 })]);
  const [runner] = round.runners;
  const flyTo = (x) => {
    runner.car.body.setTranslation({ x, y: 3, z: 83 }, true);
    round.step();
  };
  for (let z = 0; z < 83; z += 3) {
    runner.car.body.setTranslation({ x: 0, y: 5, z }, true);
    round.step();
  }
  flyTo(0);
  assert.ok(runner.distance > 85);
  const before = runner.distance;
  for (let x = 2; x <= 126; x += 2) flyTo(x);
  assert.ok(runner.distance - before < 5, `${before} became ${runner.distance}`);
});

test('each runner shows what it is pressing, and nothing once stopped', () => {
  const round = createRound(RAPIER, cfg, [constant({ throttle: 5, wheels: [5, 0, 0, 5] })]);
  const [runner] = round.runners;
  round.step();
  assert.equal(runner.input.throttle, 1);
  assert.deepEqual(runner.input.wheels, [1, 0, 0, 1]);
  finish(round);
  assert.equal(runner.input.throttle, 0);
  assert.equal(runner.input.wheels, undefined);
});

test('each runner knows whether it is speeding up', () => {
  const round = createRound(RAPIER, cfg, [constant({ throttle: 5 })]);
  const [runner] = round.runners;
  for (let i = 0; i < 90; i++) round.step();
  assert.ok(runner.accel > 1, `${runner.accel}`);
  finish(round);
  assert.equal(runner.accel, 0);
});

// One car put down somewhere, and why it is out after one step.
function put(position, config = cfg) {
  const round = createRound(RAPIER, config, [constant({})]);
  const [runner] = round.runners;
  round.step();
  runner.car.reset({ heading: 0, ...position });
  runner.car.body.setTranslation(position, true);
  round.step();
  return runner.stopped;
}

test('touching a wall or a barrier is an instant fail', () => {
  assert.equal(put(at(120.98, .85, -3.5)), 'hit', 'nose on the half wall');
  assert.equal(put({ x: 5.7, y: 0.85, z: -3 }), 'hit', 'wheels on a barrier');
  assert.equal(put(at(390, 1.7)), 'hit', 'clipping the top of the jump wall');
});

test('passing close, or well over a wall, is no fail', () => {
  assert.equal(put({ x: 5.3, y: 0.85, z: -3 }), null);
  assert.equal(put(at(120, .85, -3.5)), null);
  assert.equal(put(at(390, 3)), null);
});

test('leaving the track is a fail even from above', () => {
  assert.equal(put({ x: 9, y: 5, z: 60 }), 'off', 'over the grass');
});

test('a ramp can be driven on', () => {
  assert.equal(put({ x: 0, y: 2, z: 45 }), null);
});

// The score of a car held at a spot just short of the wall to jump, for one step.
function nearJump({ y = 0.82, pitch = 0, wheels }) {
  const round = createRound(RAPIER, cfg, [constant({ wheels })]);
  const [{ car }] = round.runners;
  car.reset(at(385));
  car.body.setTranslation(at(385, y), true);
  car.body.setRotation(orientation(radians(at(385).heading), pitch), true);
  round.step();
  return round.runners[0].jumping;
}

test('trying to jump a wall earns part of the credit, and height the rest', () => {
  const idle = nearJump({});
  const firing = nearJump({ wheels: [5, 5, 5, 5] });
  const half = nearJump({ y: 1.5 });
  const high = nearJump({ y: 2.5 });
  assert.ok(idle < firing && firing < half && half < high && high <= 1, `${[idle, firing, half, high]}`);
});

test('standing the car on its end is no jump', () => {
  assert.ok(nearJump({ y: 1.8, pitch: 0.8 }) < nearJump({ y: 1.8 }) / 2);
});

test('a driver holds each decision for a few steps', () => {
  const round = createRound(RAPIER, cfg, createDrivers(freshSearch(cfg), 1, cfg).slice(0, 1));
  const [runner] = round.runners;
  round.step();
  const first = runner.input;
  for (let i = 1; i < cfg.evolve.decideEvery; i++) round.step();
  assert.equal(runner.input, first);
  round.step();
  assert.notEqual(runner.input, first);
});

test('of two drivers that get as far, the faster scores more', () => {
  const score = (seconds) => {
    const round = createRound(RAPIER, cfg, [constant({})]);
    const [runner] = round.runners;
    for (let i = 0; i < seconds / cfg.dt; i++) round.step();
    runner.car.body.setTranslation({ x: 0, y: 0.85, z: 20 }, true);
    round.step();
    return runner.score;
  };
  assert.ok(score(1) > score(3) + 0.1, `${score(1)} against ${score(3)}`);
});

test('no unfinished run can outscore a finished lap', () => {
  const { speedBonus, jump, finishBonus } = cfg.evolve;
  const fastest = 2 * cfg.drive.maxSpeed; // more than any car manages
  assert.ok(speedBonus * fastest + jump.credit < finishBonus);
});

test('a finished lap is scored on its time alone', () => {
  // One gate just ahead of the start makes a very short lap.
  const gate = lapLength(cfg.track) - 25;
  const config = { ...cfg, track: { ...cfg.track, checkpoints: [gate] } };
  const round = createRound(RAPIER, config, [constant({ throttle: 5 })]);
  const [runner] = round.runners;
  runner.jumping = 1;
  finish(round);
  assert.equal(runner.stopped, 'finished');
  const { finishBonus, timeBonus, maxSeconds } = cfg.evolve;
  const want = lapLength(cfg.track) + finishBonus + timeBonus * (maxSeconds - runner.lapTime);
  assert.ok(Math.abs(runner.score - want) < 1e-9, `${runner.score} against ${want}`);
});

test('a driver can go faster with the rear booster', () => {
  const speed = (rear) => {
    const round = createRound(RAPIER, cfg, [constant({ throttle: 5, rear })]);
    for (let i = 0; i < 60; i++) round.step();
    return round.runners[0].speed;
  };
  assert.ok(speed(5) > speed(0) * 1.5, `${speed(5)} against ${speed(0)}`);
});

test('ghosts at the same crossing keep independent positions and senses each round', () => {
  const half = lapLength(cfg.track) / 2;
  for (let n = 0; n < 2; n++) {
    const round = createRound(RAPIER, cfg, [constant({}), constant({})]);
    const cars = round.runners.map(r => r.car);
    cars.forEach((car, i) => {
      assert.ok(Math.abs(car.at - (2 * half - 26)) < 1e-6);
      car.reset(at(i * half - 3));
    });
    for (let d = -2; d <= 2; d++) {
      cars.forEach((car, i) => car.body.setTranslation(at(i * half + d), true));
      round.step();
      cars.forEach((car, i) => {
        assert.ok(Math.abs(lapChange(car.at, i * half + d, 2 * half)) < .01);
        assert.ok(sense(car, cfg)[13] > .99);
        assert.equal(round.runners[i].stopped, null);
      });
    }
    round.free();
  }
});
