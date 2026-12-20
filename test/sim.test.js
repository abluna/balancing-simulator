import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { createState, step, autoControl, push, weightPosition } from '../src/sim.js';

const run = (state, seconds, control) => {
  const n = Math.round(seconds / config.physics.dt);
  for (let i = 0; i < n; i++) step(state, control(state), config);
  return state;
};

test('uncontrolled stick falls over', () => {
  const s = run(createState(config), 5, () => 0);
  assert.equal(s.fallen, true);
});

test('auto controller balances for 30s', () => {
  const s = run(createState(config), 30, (st) => autoControl(st, config));
  assert.equal(s.fallen, false);
  assert.ok(Math.abs(s.theta) < 0.01);
  assert.ok(Math.abs(s.x) < 0.1, `base should settle near center, got ${s.x}`);
});

test('auto controller recovers from a push', () => {
  const s = createState(config);
  run(s, 3, (st) => autoControl(st, config));
  push(s, config.disturbance.pushOmega);
  run(s, 10, (st) => autoControl(st, config));
  assert.equal(s.fallen, false);
});

test('base acceleration is clamped and base stops at the track ends', () => {
  const s = createState(config);
  step(s, 1e6, config);
  assert.ok(s.v <= config.physics.maxBaseAccel * config.physics.dt + 1e-9);
  run(s, 10, () => config.physics.maxBaseAccel);
  assert.ok(Math.abs(s.x) <= config.physics.trackHalfWidth + 1e-9);
});

test('accelerating the base right tips the stick left (negative angle)', () => {
  const s = createState({ ...config, start: { angle: 0 } });
  run(s, 0.1, () => 5);
  assert.ok(s.theta < 0);
});

test('weight position follows angle', () => {
  const s = createState(config);
  s.theta = Math.PI / 6;
  const w = weightPosition(s, config);
  assert.ok(Math.abs(w.x - 0.5) < 1e-9);
  assert.ok(Math.abs(w.y - Math.cos(Math.PI / 6)) < 1e-9);
});
