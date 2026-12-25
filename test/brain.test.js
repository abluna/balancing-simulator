import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from '../game/config.json' with { type: 'json' };
import { createWorld, createCar, NO_INPUT } from '../game/car.js';
import { createRace } from '../game/race.js';
import { obstacleBoxes } from '../game/track.js';
import { rayDistance, inputCount, genomeLength, sense, think } from '../game/brain.js';

before(() => RAPIER.init());

const boxes = obstacleBoxes(cfg.track);

function settled(spawn) {
  const world = createWorld(RAPIER, cfg);
  const car = createCar(RAPIER, world, cfg);
  car.reset(spawn);
  for (let i = 0; i < 90; i++) {
    car.update(NO_INPUT);
    world.step();
  }
  return car;
}

test('a ray reports the wall ahead', () => {
  const d = rayDistance(boxes, { x: -3.5, z: 72 }, 0, 40);
  assert.ok(Math.abs(d - 13.7) < 1e-6, `${d}`); // wall face at z 86 - 0.3
});

test('a ray finds the barrier to the side, and nothing beyond its range', () => {
  assert.ok(Math.abs(rayDistance(boxes, { x: 0, z: 10 }, Math.PI / 2, 40) - 6.75) < 0.05);
  assert.equal(rayDistance(boxes, { x: 0, z: 0 }, 0, 10), 10);
});

test('the network is sized from the config', () => {
  assert.equal(inputCount(cfg), 16);
  assert.equal(genomeLength(cfg), 203);
});

test('a genome of zeroes does nothing', () => {
  const genome = new Array(genomeLength(cfg)).fill(0);
  assert.deepEqual(think(genome, new Array(inputCount(cfg)).fill(1), cfg), { ...NO_INPUT });
});

test('output biases press the pedals', () => {
  const genome = new Array(genomeLength(cfg)).fill(0);
  for (const i of [180, 191, 202]) genome[i] = 5;
  const out = think(genome, new Array(inputCount(cfg)).fill(0), cfg);
  assert.equal(out.throttle, 1);
  assert.ok(out.steer > 0.99);
  assert.equal(out.jump, true);
});

test('the car senses its road', () => {
  const race = createRace(cfg.track, cfg.start);
  const inputs = sense(settled(cfg.start), cfg, race);
  assert.equal(inputs.length, 16);
  assert.ok(inputs.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.5), `${inputs}`);
  assert.equal(inputs[9], 1, 'the gap is out of range');
  assert.ok(inputs[13] > 0.9, 'the road runs straight ahead');
  const atGap = sense(settled({ x: 0, z: 39, heading: 0 }), cfg, race);
  assert.equal(atGap[9], 0);
});
