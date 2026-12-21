import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config as base } from '../src/config.js';
import {
  createState, step, autoControl, push, weightPosition, derive, energy,
  triggerGust, setWindEnabled, windForce,
} from '../src/sim.js';

// Most tests run in calm air; the wind tests below switch it back on explicitly.
const config = { ...base, wind: { ...base.wind, enabled: false } };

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
  wind: { ...config.wind, ...(over.wind || {}) },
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
  const want = { x: 0.3368629991668099, v: 0.9510955656727061, theta: -0.2405290537010349,
                 omega: -0.9340688869501043, s: -0.004565031613594267, sd: 0.017986352716673933 };
  assert.equal(s.fallen, false);
  for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(s[k] - v) < 1e-9, `${k}: ${s[k]} vs ${v}`);
});

// ---- Wind -------------------------------------------------------------------------------
const windy = (over = {}) => withCfg({ wind: { enabled: true, ...over } });
const speeds = (cfg, seconds) => {
  const s = createState(cfg), out = [];
  for (let i = 0; i < Math.round(seconds / cfg.physics.dt); i++) {
    step(s, autoControl(s, cfg), cfg);
    out.push(s.wind.speed);
  }
  return out;
};

test('wind is off in the calm baseline', () => {
  assert.ok(speeds(config, 20).every((v) => v === 0));
});

test('gust schedule is reproducible per seed and differs between seeds', () => {
  const a = speeds(windy({ seed: 7 }), 25), b = speeds(windy({ seed: 7 }), 25), c = speeds(windy({ seed: 8 }), 25);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(a.some((v) => v !== 0), 'expected at least one gust in 25 s');
});

test('a gust rises smoothly to its peak and dies away', () => {
  const cfg = windy({ gapMin: 1000, gapMax: 1001 }); // no automatic gusts
  const s = createState(cfg);
  triggerGust(s, cfg, 1);
  const { peak, dur } = s.wind.gust;
  assert.ok(peak >= cfg.wind.peakMin && peak <= cfg.wind.peakMax);
  assert.ok(dur >= cfg.wind.durMin && dur <= cfg.wind.durMax);
  let max = 0, last = 0;
  for (let i = 0; i < Math.round((dur + 0.5) / cfg.physics.dt); i++) {
    step(s, autoControl(s, cfg), cfg);
    assert.ok(s.wind.speed >= 0 && s.wind.speed <= peak + 1e-9);
    max = Math.max(max, s.wind.speed); last = s.wind.speed;
  }
  assert.ok(max > 0.99 * peak, `peak reached ${max} of ${peak}`);
  assert.equal(last, 0);
  assert.equal(s.wind.gust, null);
});

test('wind force is quadratic, signed, and zero in still air', () => {
  assert.equal(windForce(0, base), 0);
  assert.ok(windForce(10, base) > 0 && windForce(-10, base) < 0);
  assert.ok(Math.abs(windForce(20, base) / windForce(10, base) - 4) < 1e-9);
});

test('a gust from the left pushes the tank right, and from the right pushes it left', () => {
  for (const dir of [1, -1]) {
    const cfg = windy({ gapMin: 1000, gapMax: 1001 });
    const s = createState({ ...cfg, start: { angle: 0 } });
    triggerGust(s, cfg, dir);
    for (let i = 0; i < Math.round(0.5 / cfg.physics.dt); i++) step(s, 0, cfg);
    assert.ok(s.theta * dir > 0, `dir ${dir}: theta ${s.theta}`);
  }
});

test('turning wind off cancels a gust in progress', () => {
  const cfg = windy({ gapMin: 1000, gapMax: 1001 });
  const s = createState(cfg);
  triggerGust(s, cfg, 1);
  for (let i = 0; i < 200; i++) step(s, 0, cfg);
  assert.ok(s.wind.speed > 0);
  setWindEnabled(s, cfg, false);
  step(s, 0, cfg);
  assert.equal(s.wind.speed, 0);
  assert.equal(s.wind.gust, null);
});

test('a fall ends the gust so the wind stops showing', () => {
  const cfg = windy({ gapMin: 1000, gapMax: 1001 });
  const s = createState(cfg);
  triggerGust(s, cfg, 1);
  run(s, 5, () => 0, cfg);   // uncontrolled: falls while the gust is still blowing or just after
  assert.equal(s.fallen, true);
  assert.equal(s.wind.speed, 0);
  assert.equal(s.wind.gust, null);
});

test('re-enabling wind after a long off period reschedules the next gust', () => {
  const cfg = windy();
  const s = createState(cfg);
  setWindEnabled(s, cfg, false);
  s.t = 100;                       // wind was off well past its scheduled gust
  setWindEnabled(s, cfg, true);
  assert.ok(s.wind.next >= 100 + cfg.wind.gapMin && s.wind.next <= 100 + cfg.wind.gapMax);
});

test('auto controller survives a minute of gusts across several seeds', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const cfg = windy({ seed });
    const s = run(createState(cfg), 60, (st) => autoControl(st, cfg), cfg);
    assert.equal(s.fallen, false, `seed ${seed} fell at t=${s.t}`);
  }
});

// Golden wind scenario shared with tools/test_sim.py (checks the PRNG, schedule and force match).
test('golden wind scenario matches the Python port', () => {
  const cfg = windy({ seed: 424242 });
  const s = createState(cfg);
  assert.ok(Math.abs(s.wind.next - 4.643539996817708) < 1e-9);
  const marks = { 5.0: -1.8988724527986607, 5.8: -11.67780032114765, 6.4: -10.610513176132393 ,
                  13.8: 5.348640856981727, 14.5: 10.180439060529398 };
  const at = Object.fromEntries(Object.keys(marks).map((m) => [Math.round(m / cfg.physics.dt), m]));
  const dt = cfg.physics.dt;
  for (let i = 0; i < Math.round(15 / dt); i++) {
    step(s, autoControl(s, cfg), cfg);
    if (at[i] !== undefined) assert.ok(Math.abs(s.wind.speed - marks[at[i]]) < 1e-9, `speed@${at[i]}: ${s.wind.speed}`);
  }
  const want = { x: 0.05694832112212026, theta: -0.015718973648196806, omega: -0.02725275441990347,
                 s: -0.0025807562089875543 };
  assert.equal(s.fallen, false);
  for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(s[k] - v) < 1e-9, `${k}: ${s[k]} vs ${v}`);
});
