// Straighten-up: swing the sticks from wherever they hang back to upright using only base
// acceleration, then hand over to the auto-balance controller.
//
// A linear controller can only catch the sticks very close to upright, and plain energy
// pumping rarely lands there, so this plans ahead. Every `decisionSeconds` it searches for the
// next stretch of base accelerations with the cross-entropy method: sample many random plans,
// roll each out on a copy of the simulator, keep the best few and sample again around them.
// A plan is scored on how far the total energy is from standing-upright energy, how far the
// angles are from vertical, and how far the base wanders; rollouts that reach the balance
// controller's catch window switch to it, as the real run will, and earn a bonus.
//
// Only the first accelerations of the best plan are used, then it plans again from the
// new state, so it copes with gusts it cannot see (rollouts run in still air).

import { step, energy, createState, autoControl, isUpright, wrapAngle, clamp } from './sim.js';

/** Small seeded PRNG (mulberry32) so a lift is reproducible. */
function makeRandom(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Create a swing-up planner for `config`. Call `command(state)` once per physics step; it
 * returns { accel, done }. `done` turns true once the sticks have been balanced for
 * `swingUp.doneSeconds`, after which the caller should just run auto-balance.
 */
export function createSwingUp(config) {
  const o = config.swingUp;
  const maxA = config.physics.maxBaseAccel;
  // Rollouts use a coarser step (cheaper) and no wind.
  const roll = { ...config, physics: { ...config.physics, dt: o.dtRoll }, wind: { ...config.wind, enabled: false } };
  const stepsPerSegment = Math.round(o.segmentSeconds / o.dtRoll);
  const upright = createState(config);
  upright.theta1 = 0; upright.theta2 = 0;
  const energyUp = energy(upright, config);

  const random = makeRandom(o.seed);
  const gauss = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());

  let plan = new Array(o.segments).fill(0);
  let nextDecision = -Infinity;
  let accel = 0;
  let mode = 'lift';

  const inCatchWindow = (s) =>
    Math.abs(wrapAngle(s.theta1)) < o.catchAngle && Math.abs(wrapAngle(s.theta2)) < o.catchAngle &&
    Math.abs(s.omega1) < o.catchRate && Math.abs(s.omega2) < o.catchRate;

  const copyState = (s) => ({
    t: 0, x: s.x, v: s.v, theta1: s.theta1, theta2: s.theta2, omega1: s.omega1, omega2: s.omega2,
    s: s.s, sd: s.sd, balancedTime: 0,
    wind: { enabled: false, speed: 0, gust: null, rng: 0, next: Infinity },
  });

  /** Score one plan (lower is better) by rolling it out from `start`. */
  const cost = (candidate, start) => {
    const s = copyState(start);
    const total = o.segments * stepsPerSegment;
    let J = 0, caught = false;
    for (let k = 0; k < o.segments; k++) {
      for (let j = 0; j < stepsPerSegment; j++) {
        let u = candidate[k];
        if (caught || inCatchWindow(s)) {
          caught = true;
          if (isUpright(s, roll)) u = autoControl(s, roll);
        }
        step(s, u, roll);
        if (caught) {
          J -= o.catchBonus / total;
          if (!isUpright(s, roll)) J += 50;             // caught, then lost it again
          continue;
        }
        const e = (energy({ ...s, v: 0 }, roll) - energyUp) / o.energyScale;
        const w1 = wrapAngle(s.theta1), w2 = wrapAngle(s.theta2);
        const over = Math.max(0, Math.abs(s.x) - o.trackSoftLimit);
        J += o.wEnergy * e * e + o.wAngle * (w1 * w1 + w2 * w2) +
          o.wPos * s.x * s.x + o.wVel * s.v * s.v + o.wTrack * over * over;
      }
    }
    return J;
  };

  /** Find the next plan: cross-entropy search seeded with last plan shifted by one segment. */
  const replan = (state) => {
    let mean = plan.slice(1).concat([plan[plan.length - 1]]);
    let sigma = new Array(o.segments).fill(o.sigmaStart);
    let best = mean, bestCost = Infinity;
    for (let it = 0; it < o.iterations; it++) {
      const pop = [[cost(mean, state), mean]];
      for (let i = 0; i < o.samples; i++) {
        const cand = mean.map((u, k) => clamp(u + sigma[k] * gauss(), -maxA, maxA));
        pop.push([cost(cand, state), cand]);
      }
      pop.sort((a, b) => a[0] - b[0]);
      const elite = pop.slice(0, o.elites);
      if (elite[0][0] < bestCost) { bestCost = elite[0][0]; best = elite[0][1]; }
      mean = mean.map((_, k) => elite.reduce((acc, e) => acc + e[1][k], 0) / elite.length);
      sigma = sigma.map((_, k) => Math.max(o.sigmaMin, Math.sqrt(
        elite.reduce((acc, e) => acc + (e[1][k] - mean[k]) ** 2, 0) / elite.length)));
    }
    plan = best;
  };

  return {
    /** Base acceleration to command for `state` (call once per physics step). */
    command(state) {
      if (mode === 'balance' && !isUpright(state, config)) mode = 'lift';   // lost it: lift again
      if (mode === 'lift' && inCatchWindow(state)) mode = 'balance';
      if (mode === 'balance') {
        return { accel: clamp(autoControl(state, config), -maxA, maxA), done: state.balancedTime >= o.doneSeconds };
      }
      if (state.t >= nextDecision) {
        replan(state);
        accel = plan[0];
        nextDecision = state.t + o.decisionSeconds;
      }
      return { accel, done: false };
    },
    get mode() { return mode; },
  };
}
