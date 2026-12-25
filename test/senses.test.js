import { test } from 'node:test';
import assert from 'node:assert/strict';
import cfg from '../game/config.json' with { type: 'json' };
import { readings, strongest } from '../game/senses.js';
import { driverEye } from '../game/view.js';
import { genomeLength, inputCount, layers, think } from '../game/brain.js';

test('the eye looks forward with car left on screen left', () => {
  const { position, yaw, pitch } = driverEye(cfg);
  assert.ok(position.x > 0 && position.x < cfg.chassis.half.x);
  assert.ok(position.y > .32 && position.y < .8);
  assert.ok(-Math.cos(yaw)*Math.cos(pitch) > .99);
  assert.ok(Math.cos(yaw) < 0); // screen right points toward -x
});

test('ray signs, distances and heights follow the two ends of the input array', () => {
  const input = Array(inputCount(cfg)).fill(0);
  input[0] = .25;
  input[8] = .75;
  input[9] = 1;
  input[11] = -1.6;
  input[21] = .4;
  input[30] = .6;
  const { rays, bars } = readings(input, cfg);
  assert.equal(rays[0].x, .25);
  assert.equal(rays[8].x, -.75);
  assert.equal(rays[8].height, .6);
  assert.equal(bars[0].value, 1);
  assert.equal(bars[2].name, 'Sideways slip');
  assert.equal(bars[2].value, -1.6);
  assert.equal(bars[2].fill, -1);
  assert.equal(bars[12].name, 'Roll rate');
  assert.equal(bars[12].value, .4);
});

test('connections rank signed contributions by magnitude and skip biases', () => {
  assert.deepEqual(strongest([0, 4, 2, 99, 1, -3, 99], 1, [-.25, 1], 2, 2), [
    { from: 1, to: 1, strength: -3 },
    { from: 1, to: 0, strength: 2 },
  ]);
});

test('one captured forward pass leaves the held controls unchanged', () => {
  const genome = Array.from({ length: genomeLength(cfg) }, (_, i) => Math.sin(i));
  const inputs = Array(inputCount(cfg)).fill(.15);
  const captured = [];
  const decision = think(genome, inputs, cfg, (pass) => captured.push(pass));
  assert.deepEqual(decision, think(genome, inputs, cfg));
  assert.deepEqual(captured, [layers(genome, inputs, cfg)]);
  assert.equal(captured[0].hidden.length, 10);
  assert.equal(captured[0].outputs.length, 9);
  assert.equal(captured[0].outputs[1], decision.steer);
});
