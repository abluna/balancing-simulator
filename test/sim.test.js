import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { createState, step, autoControl, push, weightPosition, derive, energy } from '../src/sim.js';

const run = (state, seconds, control, cfg = config) => {
  const n = Math.round(seconds / cfg.physics.dt);
  for (let i = 0; i < n; i++) step(state, control(state), cfg);
  return state;
};

// A copy of the config with different tank/physics values (fresh object => fresh cache).
const withCfg = (over) => ({
  ...config,
  physics: { ...config.physics, ...(over.physics || {}) },
  tank: { ...config.tank, ...(over.tank || {}) },
  start: { ...config.start, ...(over.start || {}) },
});

test('uncontrolled tank falls over', () => {
  const s = run(createState(config), 5, () => 0);
  assert.equal(s.fallen, true);
});

test('auto controller balances the tank for 30s', () => {
  const s = run(createState(config), 30, (st) => autoControl(st, config));
  assert.equal(s.fallen, false);
  assert.ok(Math.abs(s.theta) < 0.01);
  assert.ok(Math.abs(s.x) < 0.1, `base should settle near center, got ${s.x}`);
  assert.ok(Math.abs(s.s) < 0.01, `slosh should settle, got ${s.s}`);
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
  const cfg = withCfg({ start: { angle: 0 } });
  const s = run(createState(cfg), 0.1, () => 5, cfg);
  assert.ok(s.theta < 0);
});

test('tank center follows angle', () => {
  const s = createState(config);
  s.theta = Math.PI / 6;
  const r = config.physics.stickLength + config.tank.height / 2;
  const w = weightPosition(s, config);
  assert.ok(Math.abs(w.x - r * 0.5) < 1e-9);
  assert.ok(Math.abs(w.y - r * Math.cos(Math.PI / 6)) < 1e-9);
});

test('derived slosh model is sane', () => {
  const d = derive(config);
  assert.ok(d.m1 > 0 && d.m1 < d.mLiquid);
  assert.ok(Math.abs(d.m1 + (d.m0 - config.tank.tankMass) - d.mLiquid) < 1e-9);
  assert.ok(d.omega1 > 1 && d.omega1 < 30);
});

test('energy is conserved (drift shrinks with the time step => equations are consistent)', () => {
  // Undamped, no base motion. Drift from the explicit integrator is O(dt); an error in the
  // equations of motion would instead leave a drift that does not shrink as dt does.
  const trial = (div) => {
    const cfg = withCfg({
      physics: { angularDamping: 0, dt: config.physics.dt / div },
      tank: { dampingRatio: 0, sloshLimit: 10 }, // no wall hits
      start: { angle: 0.1 },
    });
    const s = createState(cfg);
    s.s = 0.03;
    const potential = (st) => energy({ ...st, v: 0, omega: 0, sd: 0 }, cfg);
    const e0 = energy(s, cfg), p0 = potential(s);
    let maxDrift = 0;
    for (let i = 0; i < Math.round(0.7 / cfg.physics.dt); i++) {
      step(s, 0, cfg);
      maxDrift = Math.max(maxDrift, Math.abs(energy(s, cfg) - e0));
    }
    assert.equal(s.fallen, false);
    return { maxDrift, exchanged: Math.abs(potential(s) - p0) };
  };
  const coarse = trial(1), fine = trial(8);
  assert.ok(coarse.exchanged > 1, `test should move real energy, got ${coarse.exchanged}`);
  assert.ok(coarse.maxDrift < 0.03 * coarse.exchanged, `drift ${coarse.maxDrift} vs ${coarse.exchanged}`);
  assert.ok(fine.maxDrift < 0.2 * coarse.maxDrift, `no convergence: ${fine.maxDrift} vs ${coarse.maxDrift}`);
});

test('sudden base acceleration makes the liquid slosh', () => {
  const s = createState(withCfg({ start: { angle: 0 } }));
  run(s, 0.3, (st) => (st.t < 0.15 ? 6 : 0));
  assert.ok(Math.abs(s.s) > 1e-3, `slosh offset ${s.s}`);
});

test('slosh offset stays inside the tank limit', () => {
  const s = createState(config);
  const d = derive(config);
  run(s, 6, (st) => (Math.floor(st.t * 3) % 2 ? 12 : -12));
  assert.ok(Math.abs(s.s) <= d.sMax + 1e-12);
});

test('with no liquid the model reduces to a rigid tank (no slosh)', () => {
  const cfg = withCfg({ tank: { fill: 0 } });
  const s = run(createState(cfg), 1, () => 0, cfg);
  assert.equal(s.s, 0);
  assert.equal(derive(cfg).m1, 0);
});

// Golden scenario shared with tools/test_sim.py: both implementations must agree.
test('golden scenario matches the Python port', () => {
  const cfg = withCfg({ start: { angle: 0.02 } });
  const s = createState(cfg);
  for (let i = 0; i < Math.round(0.6 / cfg.physics.dt); i++) step(s, Math.sin(6 * s.t) * 3, cfg);
  const want = { x: 0.3368629991668099, v: 0.9510955656727061, theta: -0.30938441046315734,
                 omega: -1.2277079598829665, s: -0.0031514941516130076, sd: 0.017370105889065332 };
  assert.equal(s.fallen, false);
  for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(s[k] - v) < 1e-9, `${k}: ${s[k]} vs ${v}`);
});
