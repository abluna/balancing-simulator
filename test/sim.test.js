import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config as base } from '../src/config.js';
import { createSwingUp } from '../src/swingup.js';
import {
  createState, step, autoControl, push, weightPosition, jointPosition, derive, energy,
  wrapAngle, isUpright,
  triggerGust, setWindEnabled, windForce,
} from '../src/sim.js';

// Most tests run in calm air; the wind tests below switch it back on explicitly.
const config = { ...base, wind: { ...base.wind, enabled: false } };

// True if the sticks have never left the upright window (balancedTime counts the current streak).
const stayedUpright = (s) => s.balancedTime > s.t - 1e-9;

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

test('uncontrolled sticks swing down past horizontal and keep moving', () => {
  const s = createState(config);
  let widest = 0;
  for (let i = 0; i < Math.round(8 / config.physics.dt); i++) {
    step(s, 0, config);
    widest = Math.max(widest, Math.abs(s.theta1), Math.abs(s.theta2));
  }
  assert.ok(widest > Math.PI / 2, `max angle ${widest}`);
  assert.ok(Math.abs(s.t - 8) < 1e-6, 'the sim must keep running after the sticks fall');
  assert.equal(isUpright(s, config), false);
  assert.equal(s.balancedTime, 0);
});

test('angles wrap to (-π, π] and auto-balance only acts near upright', () => {
  assert.ok(Math.abs(wrapAngle(2 * Math.PI + 0.1) - 0.1) < 1e-12);
  assert.ok(Math.abs(wrapAngle(-3 * Math.PI) - Math.PI) < 1e-12);
  const s = createState(config);
  const near = autoControl(s, config);
  assert.ok(near !== 0);
  s.theta1 += 2 * Math.PI;                       // one full turn: same pose, same command
  assert.ok(Math.abs(autoControl(s, config) - near) < 1e-9);
  s.theta2 = config.physics.uprightAngle + 0.05; // swung out of the window: controller backs off
  assert.equal(autoControl(s, config), 0);
});

test('auto controller balances the tank for 30s', () => {
  const s = run(createState(config), 30, (st) => autoControl(st, config));
  assert.ok(stayedUpright(s));
  assert.ok(Math.abs(s.theta1) < 0.005 && Math.abs(s.theta2) < 0.005, `sticks ${s.theta1}, ${s.theta2}`);
  assert.ok(Math.abs(s.x) < 0.1, `base should settle near center, got ${s.x}`);
  assert.ok(Math.abs(s.s) < 0.01, `slosh should settle, got ${s.s}`);
});

test('auto controller recovers from a push', () => {
  const s = createState(config);
  run(s, 3, (st) => autoControl(st, config));
  push(s, config.disturbance.pushOmega);
  run(s, 10, (st) => autoControl(st, config));
  assert.ok(isUpright(s, config));
});

test('the command is clamped (a huge command = the limit) and the base stops at the track ends', () => {
  const huge = createState(config), limit = createState(config);
  step(huge, 1e6, config);
  step(limit, config.physics.maxBaseAccel, config);
  assert.equal(huge.v, limit.v);
  assert.ok(huge.v > 0);
  const s = createState(config);
  run(s, 10, () => config.physics.maxBaseAccel);
  assert.ok(Math.abs(s.x) <= config.physics.trackHalfWidth + 1e-9);
});

test('accelerating the base right tips the lower stick left (negative angle)', () => {
  const cfg = withCfg({ start: { angle1: 0, angle2: 0 } });
  const s = run(createState(cfg), 0.1, () => 5, cfg);
  assert.ok(s.theta1 < 0);
});

test('joint and tank positions follow the two angles', () => {
  const s = createState(config);
  s.x = 0.4; s.theta1 = Math.PI / 6; s.theta2 = -Math.PI / 6;
  const { lowerLength: L1, upperLength: L2 } = config.physics;
  const j = jointPosition(s, config);
  assert.ok(Math.abs(j.x - (0.4 + L1 * 0.5)) < 1e-9);
  assert.ok(Math.abs(j.y - L1 * Math.cos(Math.PI / 6)) < 1e-9);
  const r = L2 + config.tank.height / 2;
  const w = weightPosition(s, config);
  assert.ok(Math.abs(w.x - (j.x - r * 0.5)) < 1e-9);
  assert.ok(Math.abs(w.y - (j.y + r * Math.cos(Math.PI / 6))) < 1e-9);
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
      physics: { angularDamping: 0, baseFriction: 0, dt: config.physics.dt / div },
      tank: { dampingRatio: 0, sloshLimit: 10 }, // no wall hits
      start: { angle1: 0.1, angle2: -0.05 },
    });
    const s = createState(cfg);
    s.s = 0.03;
    const potential = (st) => energy({ ...st, v: 0, omega1: 0, omega2: 0, sd: 0 }, cfg);
    const e0 = energy(s, cfg), p0 = potential(s);
    let maxDrift = 0;
    for (let i = 0; i < Math.round(0.5 / cfg.physics.dt); i++) {
      step(s, 0, cfg);
      maxDrift = Math.max(maxDrift, Math.abs(energy(s, cfg) - e0));
    }
    return { maxDrift, exchanged: Math.abs(potential(s) - p0) };
  };
  const coarse = trial(1), fine = trial(8);
  assert.ok(coarse.exchanged > 1, `test should move real energy, got ${coarse.exchanged}`);
  assert.ok(coarse.maxDrift < 0.03 * coarse.exchanged, `drift ${coarse.maxDrift} vs ${coarse.exchanged}`);
  assert.ok(fine.maxDrift < 0.2 * coarse.maxDrift, `no convergence: ${fine.maxDrift} vs ${coarse.maxDrift}`);
});

test('sudden base acceleration makes the liquid slosh', () => {
  const s = createState(withCfg({ start: { angle1: 0, angle2: 0 } }));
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
  const cfg = withCfg({ start: { angle1: 0.02, angle2: 0.01 } });
  const s = createState(cfg);
  for (let i = 0; i < Math.round(0.6 / cfg.physics.dt); i++) step(s, Math.sin(6 * s.t) * 3, cfg);
  const want = { x: 0.6942764501769366, v: 1.7670873451973033, theta1: -1.2539748025618678, theta2: -0.009759763155682265, omega1: -4.6287485732185845, omega2: -0.8619429201433562, s: 0.0024160371331847586, sd: -0.08876810900086271 };
  for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(s[k] - v) < 1e-9, `${k}: ${s[k]} vs ${v}`);
  assert.ok(Math.abs(s.baseForce - 22.892856321142652) < 1e-9, `baseForce ${s.baseForce}`);
});

// Violent shaking pins the sloshing water against the tank wall. The wall must hold it without
// creating energy: the state stays finite and bounded, and JS and Python agree to the digit.
test('shaking the base hard keeps the state finite and matches the Python port (wall contact)', () => {
  const d = derive(config);
  const s = createState(config);
  let pinned = 0;
  for (let i = 0; i < Math.round(3 / config.physics.dt); i++) {
    step(s, Math.floor(s.t / 0.4) % 2 ? 14 : -14, config);
    if (Math.abs(s.s) >= d.sMax && s.sd === 0) pinned++;
  }
  assert.ok(pinned > 0, 'scenario should pin the slosh mass against the wall');
  const want = { x: -1.832900459454626, v: 2.904873523962811, theta1: 0.5371155348939682, theta2: 8.296007289752211, omega1: -1.322220533130885, omega2: 8.193777417322384, s: 0.15, sd: 0 };
  for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(s[k] - v) < 1e-9, `${k}: ${s[k]} vs ${v}`);
  const wild = createState(config);
  for (let i = 0; i < Math.round(60 / config.physics.dt); i++) {
    step(wild, Math.floor(wild.t / 0.25) % 2 ? 14 : -14, config);
  }
  for (const k of ['theta1', 'theta2', 'omega1', 'omega2', 's', 'sd']) assert.ok(Number.isFinite(wild[k]), k);
  assert.ok(Math.abs(wild.omega1) < 100 && Math.abs(wild.omega2) < 100);
});

// Force the base must supply. Independent check: total horizontal momentum of the three masses
// changes by (base force + wind force) per unit time, measured from the positions themselves.
const momentumX = (s, cfg) => {
  const d = derive(cfg);
  const { L1, L0, u, mj, m0, m1 } = d;
  const [s1, c1, s2, c2] = [Math.sin(s.theta1), Math.cos(s.theta1), Math.sin(s.theta2), Math.cos(s.theta2)];
  const vJoint = s.v + L1 * c1 * s.omega1;
  const vRigid = vJoint + L0 * c2 * s.omega2;
  const vSlosh = vJoint + (u * c2 - s.s * s2) * s.omega2 + c2 * s.sd;
  return mj * vJoint + m0 * vRigid + m1 * vSlosh;
};

test('base force equals the rate of change of the load\'s horizontal momentum (minus wind)', () => {
  for (const [accel, wind] of [[8, false], [-12, false], [5, true]]) {
    // A fine time step: the check is a finite difference, and the integrator is first order.
    const cfg = withCfg({ physics: { dt: config.physics.dt / 128 }, wind: { enabled: wind, gapMin: 1000, gapMax: 1001 } });
    const s = createState(cfg);
    s.theta1 = 0.3; s.theta2 = -0.2; s.omega1 = 1.1; s.omega2 = -0.7; s.s = 0.02; s.sd = 0.1;
    if (wind) triggerGust(s, cfg, 1);
    run(s, 0.4, () => 0, cfg);
    const before = momentumX(s, cfg), t0 = s.t;
    step(s, accel, cfg);
    const rate = (momentumX(s, cfg) - before) / cfg.physics.dt;
    const expected = s.baseForce + windForce(s.wind.speed, cfg);
    assert.ok(Math.abs(rate - expected) < 0.02 * Math.max(1, Math.abs(expected)),
      `accel ${accel}, wind ${wind}: dP/dt ${rate} vs F ${expected} (t=${t0})`);
    assert.ok(Math.abs(s.baseForce) > 1, 'scenario should need a real force');
  }
});

test('the load pushes the cart: a free cart recoils as the sticks swing, and momentum is conserved', () => {
  const cfg = withCfg({ physics: { baseFriction: 0, dt: config.physics.dt / 64, maxBaseSpeed: 1e6, trackHalfWidth: 1e6 },
    tank: { sloshLimit: 10 },                  // no speed limit, end stops or slosh-wall hits
    start: { angle1: 0.3, angle2: -0.2 } });
  const d = derive(cfg);
  const s = createState(cfg);
  let widest = 0;
  for (let i = 0; i < Math.round(1.5 / cfg.physics.dt); i++) {
    step(s, 0, cfg);                                        // motor off: nothing pushes the cart but the load
    widest = Math.max(widest, Math.abs(s.x));
    const total = d.mCart * s.v + momentumX(s, cfg);        // cart + load, no outside horizontal force
    assert.ok(Math.abs(total) < 0.5, `momentum ${total} at t=${s.t}`);
  }
  assert.ok(widest > 0.05, `the cart should be pushed around by the swinging load, moved ${widest} m`);
});

test('a cart held at its speed limit gives the load its real (capped) acceleration', () => {
  // The motor keeps pushing, but the cart cannot go faster: the sticks and water must feel the
  // cart's actual motion, and the reported base force must match the load's momentum change.
  const cfg = withCfg({ physics: { maxBaseSpeed: 0.5, dt: config.physics.dt / 128 }, start: { angle1: 0.05, angle2: 0.03 } });
  const s = createState(cfg);
  run(s, 0.6, () => cfg.physics.maxBaseAccel, cfg);          // reach the cap
  assert.equal(s.v, 0.5);
  const before = momentumX(s, cfg);
  step(s, cfg.physics.maxBaseAccel, cfg);
  assert.equal(s.v, 0.5, 'still at the cap');
  const rate = (momentumX(s, cfg) - before) / cfg.physics.dt;
  assert.ok(Math.abs(rate - s.baseForce) < 0.02 * Math.max(1, Math.abs(s.baseForce)) + 0.05,
    `dP/dt ${rate} vs base force ${s.baseForce}`);
});

test('an end stop at speed jolts the load, and the cart stays on the track', () => {
  const cfg = withCfg({ physics: { trackHalfWidth: 0.3 } });
  const s = createState(cfg);
  let peak = 0;
  for (let i = 0; i < Math.round(3 / cfg.physics.dt); i++) {
    step(s, cfg.physics.maxBaseAccel, cfg);
    peak = Math.max(peak, Math.abs(s.baseForce));
    assert.ok(Math.abs(s.x) <= cfg.physics.trackHalfWidth + 1e-9);
  }
  assert.equal(s.v, 0);
  assert.ok(peak > 200, `hitting the stop at speed should show a large force, got ${peak} N`);
});

test('the balance gains also hold at the swing-up planner\'s coarser rollout step', () => {
  const cfg = withCfg({ physics: { dt: config.swingUp.dtRoll } });
  const s = run(createState(cfg), 10, (st) => autoControl(st, cfg), cfg);
  assert.ok(stayedUpright(s) && Math.abs(s.theta1) < 0.01, `theta1 ${s.theta1}, balanced ${s.balancedTime} s`);
});

test('a still, upright load needs no base force beyond the wind', () => {
  const cfg = withCfg({ start: { angle1: 0, angle2: 0 } });
  const s = createState(cfg);
  step(s, 0, cfg);
  assert.ok(Math.abs(s.baseForce) < 1e-6);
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
    const s = createState({ ...cfg, start: { angle1: 0, angle2: 0 } });
    triggerGust(s, cfg, dir);
    for (let i = 0; i < Math.round(0.5 / cfg.physics.dt); i++) step(s, 0, cfg);
    assert.ok(s.theta2 * dir > 0, `dir ${dir}: theta2 ${s.theta2}`);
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

test('wind keeps acting while the sticks swing freely', () => {
  const cfg = windy({ gapMin: 1000, gapMax: 1001 });
  const s = createState(cfg);
  triggerGust(s, cfg, 1);
  run(s, 0.8, () => 0, cfg);
  assert.ok(s.wind.speed > 0 && s.wind.gust !== null);
});

test('auto controller survives a minute of gusts across several seeds', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const cfg = windy({ seed });
    const s = run(createState(cfg), 60, (st) => autoControl(st, cfg), cfg);
    assert.ok(stayedUpright(s), `seed ${seed} left the upright window (balanced ${s.balancedTime} of ${s.t} s)`);
  }
});

// Golden wind scenario shared with tools/test_sim.py (checks the PRNG, schedule and force match).
test('golden wind scenario matches the Python port', () => {
  const cfg = windy({ seed: 424242 });
  const s = createState(cfg);
  assert.ok(Math.abs(s.wind.next - 4.643539996817708) < 1e-9);
  const marks = { 5.0: -1.8988724527986607, 5.8: -11.67780032114765, 6.4: -10.610513176132393,
                  13.8: 5.348640856981727, 14.5: 10.180439060529398 };
  const at = Object.fromEntries(Object.keys(marks).map((m) => [Math.round(m / cfg.physics.dt), m]));
  const dt = cfg.physics.dt;
  for (let i = 0; i < Math.round(15 / dt); i++) {
    step(s, autoControl(s, cfg), cfg);
    if (at[i] !== undefined) assert.ok(Math.abs(s.wind.speed - marks[at[i]]) < 1e-9, `speed@${at[i]}: ${s.wind.speed}`);
  }
  const want = { x: -0.09827578900485004, theta1: -0.0031725623661770386, theta2: -0.00452127616600683, omega1: -0.06583118083126316, omega2: -0.05284377540807203, s: -0.002478286977196144 };
  assert.ok(stayedUpright(s));
  for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(s[k] - v) < 1e-9, `${k}: ${s[k]} vs ${v}`);
  assert.ok(Math.abs(s.baseForce - -0.34361270543894384) < 1e-9, `baseForce ${s.baseForce}`);
});

// ---- Straighten up: swing-up planner (base acceleration only) --------------------------------
const lift = (cfg, start, maxSeconds = 40) => {
  const s = createState(cfg);
  [s.theta1, s.theta2] = start;
  const planner = createSwingUp(cfg);
  let widest = 0, reached = null, maxX = 0;
  for (let i = 0; i < Math.round(maxSeconds / cfg.physics.dt); i++) {
    const { accel, done } = planner.command(s);
    widest = Math.max(widest, Math.abs(accel));
    if (done) { reached = s.t; break; }
    step(s, accel, cfg);
    maxX = Math.max(maxX, Math.abs(s.x));
  }
  return { s, reached, widest, maxX };
};

test('straighten up swings hanging sticks upright by moving the base, then auto-balance holds', () => {
  for (const start of [[Math.PI + 0.1, Math.PI - 0.05], [2.8, 3.4]]) {
    const { s, reached, widest, maxX } = lift(config, start);
    assert.ok(reached !== null, `start ${start}: not upright after 40 s (angles ${s.theta1}, ${s.theta2})`);
    assert.ok(widest <= config.physics.maxBaseAccel + 1e-9);
    assert.ok(maxX < config.physics.trackHalfWidth - 1e-6, `the lift ran the base into an end stop (max |x| ${maxX})`);
    run(s, 8, (st) => autoControl(st, config));
    assert.ok(isUpright(s, config) && s.balancedTime > 7.9, `lost it after the lift: balanced ${s.balancedTime} s`);
  }
});

test('straighten up works with gusts blowing', () => {
  const cfg = windy({ seed: 7 });
  const { s, reached } = lift(cfg, [3.4, 2.9]);
  assert.ok(reached !== null, `angles ${s.theta1}, ${s.theta2}`);
  run(s, 10, (st) => autoControl(st, cfg), cfg);
  assert.ok(isUpright(s, cfg));
});

test('the swing-up planner is reproducible (seeded)', () => {
  const trace = () => {
    const s = createState(config); s.theta1 = 3.3; s.theta2 = 3.0;
    const planner = createSwingUp(config), out = [];
    for (let i = 0; i < 600; i++) { const { accel } = planner.command(s); out.push(accel); step(s, accel, config); }
    return out;
  };
  assert.deepEqual(trace(), trace());
});
