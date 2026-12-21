// Pure physics: two massless sticks hinged end to end (a double inverted pendulum) on a
// movable base, with a rectangular tank of water on top of the upper stick. The only input
// is base acceleration.
//
//   base ──(lower stick, length L1)── joint (point mass) ──(upper stick, length L2)── tank
//
// Liquid uses the classic equivalent mechanical model (first sloshing mode of a
// rectangular tank): part of the water is rigidly fixed to the tank (m0), the
// rest (m1) slides along the tank's lateral axis on a spring+damper, offset s.
// Its reaction force on the tank is what shoves the sticks around.
//
// Coordinates: θ1 = lower stick angle from vertical, θ2 = upper stick angle from vertical
// (both absolute, + = leaning right), s = slosh offset along the tank's lateral axis.
// Derived with Lagrange's equations; base acceleration a drives all three.
//
// Every moving mass is written as a position p(q) with Jacobian J = ∂p/∂q, so
//   M q̈ = Q − Σ mᵢ Jᵢᵀ (J̇ᵢ q̇) − a Σ mᵢ Jᵢₓᵀ,   M = Σ mᵢ JᵢᵀJᵢ + rotational inertia.

const cache = new WeakMap();

/** Derived tank/liquid constants. Cached per config object (don't mutate it after use). */
export function derive(config) {
  let d = cache.get(config);
  if (d) return d;
  const g = config.physics.gravity;
  const L1 = config.physics.lowerLength, L2 = config.physics.upperLength;
  const t = config.tank;
  const w = t.width, H = t.height;
  const hl = t.fill * H;                              // liquid depth
  const mLiquid = t.liquidDensity * w * hl * t.depth;
  const k = Math.PI * hl / w;
  // First-mode linear sloshing, rectangular tank (Abramson/Housner):
  const ratio = hl > 0 ? Math.min(1, (8 / Math.PI ** 3) * (w / hl) * Math.tanh(k)) : 0;
  const m1 = mLiquid * ratio;                         // sloshing mass
  const mRigidLiquid = mLiquid - m1;
  const omega1 = Math.sqrt(((Math.PI * g) / w) * Math.tanh(k)); // slosh natural freq, rad/s
  const m0 = t.tankMass + mRigidLiquid;               // rigid mass (tank + non-sloshing water)
  const yRigid = m0 > 0 ? (t.tankMass * H / 2 + mRigidLiquid * hl / 2) / m0 : 0;
  const I0 = t.tankMass * (w * w + H * H) / 12 + mRigidLiquid * (w * w + hl * hl) / 12;
  const L0 = L2 + yRigid;                             // joint -> rigid mass
  const u = L2 + hl / 2;                              // joint -> slosh mass
  const mj = config.physics.jointMass;
  d = {
    hl, mLiquid, m0, m1, mj, ratio, omega1, I0, L0, u, L1, L2,
    mCart: config.physics.baseMass,                   // the cart the sticks stand on
    mLoad: mj + m0 + m1,                              // everything the cart carries
    ks: m1 * omega1 * omega1,
    cs: 2 * t.dampingRatio * m1 * omega1,
    sMax: t.sloshLimit * w,
    // Viscous damping at the base pivot and at the joint (on the relative angle).
    c1: config.physics.angularDamping * (mj + m0 + m1) * L1 * L1,
    c2: config.physics.angularDamping * (m0 * L0 * L0 + I0 + m1 * u * u),
    rWind: L2 + H / 2,                                // joint -> tank center, where wind acts
    windArea: H * t.depth,                            // frontal area facing the wind
  };
  cache.set(config, d);
  return d;
}

// ---- Wind -----------------------------------------------------------------
// Gusts are scheduled with a small seeded PRNG (mulberry32) kept in the state, so a given
// seed always produces the same gusts. tools/sim.py implements the identical generator.

function nextRandom(w) {
  w.rng = (w.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(w.rng ^ (w.rng >>> 15), 1 | w.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (w, lo, hi) => lo + nextRandom(w) * (hi - lo);

function createWind(config, seed) {
  const w = { enabled: config.wind.enabled, rng: seed | 0, speed: 0, gust: null, next: 0 };
  w.next = between(w, config.wind.gapMin, config.wind.gapMax);
  return w;
}

/** Start a gust now. `dir` is +1 (blowing right), -1 (left) or omitted for random. */
export function triggerGust(state, config, dir) {
  const w = state.wind, c = config.wind;
  const randomDir = nextRandom(w) < 0.5 ? -1 : 1;     // always draw, keeps the sequence stable
  const peak = between(w, c.peakMin, c.peakMax);
  const dur = between(w, c.durMin, c.durMax);
  w.gust = { start: state.t, dur, peak, dir: dir || randomDir };
}

export function setWindEnabled(state, config, on) {
  const w = state.wind;
  w.enabled = on;
  if (!on) { w.gust = null; w.speed = 0; }
  else if (w.next < state.t) w.next = state.t + between(w, config.wind.gapMin, config.wind.gapMax);
}

/** Advance the gust schedule to the state's current time and set `wind.speed` (m/s, + = right). */
function updateWind(state, config) {
  const w = state.wind;
  if (!w.enabled) { w.speed = 0; return; }
  if (!w.gust && state.t >= w.next) triggerGust(state, config);
  if (w.gust) {
    const tau = state.t - w.gust.start;
    if (tau >= w.gust.dur) {
      w.gust = null; w.speed = 0;
      w.next = state.t + between(w, config.wind.gapMin, config.wind.gapMax);
    } else {
      w.speed = w.gust.dir * w.gust.peak * Math.sin((Math.PI * tau) / w.gust.dur) ** 2;
    }
  } else {
    w.speed = 0;
  }
}

/** Horizontal drag force (N) on the tank for a wind speed (m/s): ½ρ·Cd·A·v|v|. */
export function windForce(speed, config) {
  const d = derive(config);
  return 0.5 * config.wind.airDensity * config.wind.dragCoeff * d.windArea * speed * Math.abs(speed);
}

export function createState(config, windSeed = config.wind.seed) {
  return {
    t: 0,
    x: 0,                       // base position
    v: 0,                       // base velocity
    theta1: config.start.angle1, // lower stick angle
    theta2: config.start.angle2, // upper stick angle
    omega1: 0,                  // lower stick angular velocity
    omega2: 0,                  // upper stick angular velocity
    s: 0,                       // slosh offset (m, along tank lateral axis)
    sd: 0,                      // slosh velocity
    balancedTime: 0,            // seconds both sticks have stayed upright (resets when one swings out)
    baseForce: 0,               // horizontal force (N) the cart exerts on the sticks and tank, + = right
    wind: createWind(config, windSeed),
  };
}

export function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

/** Wrap an angle to (-π, π]; the sticks can swing all the way around. */
export function wrapAngle(a) {
  const twoPi = 2 * Math.PI;
  const r = a - twoPi * Math.round(a / twoPi);
  return r === -Math.PI ? Math.PI : r;
}

/** Both sticks within `physics.uprightAngle` of vertical (the window where auto-balance acts). */
export function isUpright(state, config) {
  const lim = config.physics.uprightAngle;
  return Math.abs(wrapAngle(state.theta1)) < lim && Math.abs(wrapAngle(state.theta2)) < lim;
}

/** Hinge between the two sticks in world coordinates (y up, base pivot at y = 0). */
export function jointPosition(state, config) {
  const L1 = config.physics.lowerLength;
  return { x: state.x + L1 * Math.sin(state.theta1), y: L1 * Math.cos(state.theta1) };
}

/** Tank center in world coordinates. */
export function weightPosition(state, config) {
  const j = jointPosition(state, config);
  const r = config.physics.upperLength + config.tank.height / 2;
  return { x: j.x + r * Math.sin(state.theta2), y: j.y + r * Math.cos(state.theta2) };
}

/**
 * Auto-balance controller: returns commanded base acceleration, a linear state feedback
 * (gains designed by tools/tune.py, an LQR on the linearised model). A linear law only makes
 * sense near upright, so it does nothing until both sticks are within the upright window:
 * swing the sticks up by hand and it catches them.
 */
export function autoControl(state, config) {
  if (!isUpright(state, config)) return 0;
  const k = config.controller;
  return k.kX * state.x + k.kV * state.v +
    k.kTheta1 * wrapAngle(state.theta1) + k.kTheta2 * wrapAngle(state.theta2) +
    k.kOmega1 * state.omega1 + k.kOmega2 * state.omega2 +
    k.kS * state.s + k.kSd * state.sd;
}

// The three loads: the joint, the rigid tank, the sloshing water. For each, its mass and the
// Jacobian rows (x and y) over q = [x, θ1, θ2, s] (x = the cart), plus the J̇q̇ acceleration terms.
function bodies(state, d) {
  const { theta1: th1, theta2: th2, omega1: w1, omega2: w2, s, sd } = state;
  const c1 = Math.cos(th1), s1 = Math.sin(th1), c2 = Math.cos(th2), s2 = Math.sin(th2);
  const { L1, L0, u } = d;
  return [
    { m: d.mj, jx: [1, L1 * c1, 0, 0], jy: [0, -L1 * s1, 0, 0],
      ax: -L1 * s1 * w1 * w1, ay: -L1 * c1 * w1 * w1 },
    { m: d.m0, jx: [1, L1 * c1, L0 * c2, 0], jy: [0, -L1 * s1, -L0 * s2, 0],
      ax: -L1 * s1 * w1 * w1 - L0 * s2 * w2 * w2, ay: -L1 * c1 * w1 * w1 - L0 * c2 * w2 * w2 },
    { m: d.m1, jx: [1, L1 * c1, u * c2 - s * s2, c2], jy: [0, -L1 * s1, -u * s2 - s * c2, -s2],
      ax: -L1 * s1 * w1 * w1 - u * s2 * w2 * w2 - 2 * sd * s2 * w2 - s * c2 * w2 * w2,
      ay: -L1 * c1 * w1 * w1 - u * c2 * w2 * w2 - 2 * sd * c2 * w2 + s * s2 * w2 * w2 },
  ];
}

/** Total mechanical energy of cart+sticks+tank+slosh (J). For tests and the swing-up planner. */
export function energy(state, config) {
  const d = derive(config), g = config.physics.gravity;
  const { theta1: th1, theta2: th2, omega1: w1, omega2: w2, s, sd, v } = state;
  const qd = [v, w1, w2, sd];
  let T = 0.5 * d.mCart * v * v + 0.5 * d.I0 * w2 * w2;
  for (const b of bodies(state, d)) {
    let vx = 0, vy = 0;
    for (let i = 0; i < 4; i++) { vx += b.jx[i] * qd[i]; vy += b.jy[i] * qd[i]; }
    T += 0.5 * b.m * (vx * vx + vy * vy);
  }
  const c1 = Math.cos(th1), c2 = Math.cos(th2), s2 = Math.sin(th2);
  const V = g * ((d.mj + d.m0 + d.m1) * d.L1 * c1 + d.m0 * d.L0 * c2 + d.m1 * (d.u * c2 - s * s2)) +
    0.5 * d.ks * s * s;
  return T + V;
}

/** Solve A x = b (n×n, Gaussian elimination with partial pivoting). */
function solve(A, b, n) {
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
    [A[i], A[piv]] = [A[piv], A[i]]; [b[i], b[piv]] = [b[piv], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let c = i + 1; c < n; c++) sum -= A[i][c] * x[c];
    x[i] = sum / A[i][i];
  }
  return x;
}

/**
 * Horizontal force (N) the cart exerts on the load for accelerations `acc` = [x'', θ1'', θ2'', s'']
 * (+ = right). Only the three loads carry momentum (the sticks are massless) and the only other
 * horizontal force on them is the wind, so  Σ mᵢ·(world x-acceleration of mᵢ) = F_cart + F_wind.
 */
function cartForceOnLoad(state, d, acc, windN) {
  let total = 0;
  for (const b of bodies(state, d)) {
    total += b.m * (b.jx[0] * acc[0] + b.jx[1] * acc[1] + b.jx[2] * acc[2] + b.jx[3] * acc[3] + b.ax);
  }
  return total - windN;
}

/**
 * Accelerations [x'', θ1'', θ2'', s''] for the current state, given the motor force on the cart
 * and the wind force on the tank. The cart is a real mass (it is pushed back by the load).
 *  - `pinSlosh`: the slosh coordinate is held fixed (sd = 0), e.g. against a tank wall.
 *  - `cartAccel`: if a number, the cart's acceleration is prescribed (it is held at its speed
 *    limit or against an end stop) and only the sticks and slosh are solved, so the load feels
 *    the cart's real motion instead of a push that never happened. null = the cart is free.
 */
function accelerations(state, d, p, motorN, windN, pinSlosh, cartAccel) {
  const g = p.gravity;
  const { theta1: th1, theta2: th2, omega1: w1, omega2: w2, s, v } = state;
  const sd = pinSlosh ? 0 : state.sd;
  const c1 = Math.cos(th1), s1 = Math.sin(th1), c2 = Math.cos(th2), s2 = Math.sin(th2);
  const cartFree = cartAccel === null;
  const sloshFree = !pinSlosh && d.m1 > 1e-9;
  const free = [...(cartFree ? [0] : []), 1, 2, ...(sloshFree ? [3] : [])];

  // Generalized forces: motor + wind + rolling friction on the cart, gravity, damping (base
  // pivot and joint), the slosh spring/damper, and the wind on each angle.
  const Q = [
    motorN + windN - p.baseFriction * v,
    g * (d.mj + d.m0 + d.m1) * d.L1 * s1 - d.c1 * w1 + d.c2 * (w2 - w1) + windN * d.L1 * c1,
    g * (d.m0 * d.L0 * s2 + d.m1 * (d.u * s2 + s * c2)) - d.c2 * (w2 - w1) + windN * d.rWind * c2,
    g * d.m1 * s2 - d.ks * s - d.cs * sd,
  ];
  const M = [[d.mCart, 0, 0, 0], [0, 0, 0, 0], [0, 0, d.I0, 0], [0, 0, 0, 0]];
  const rhs = Q.slice();
  for (const b of bodies({ ...state, sd }, d)) {
    if (b.m === 0) continue;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) M[i][j] += b.m * (b.jx[i] * b.jx[j] + b.jy[i] * b.jy[j]);
      rhs[i] -= b.m * (b.jx[i] * b.ax + b.jy[i] * b.ay);
    }
  }
  if (!cartFree) for (let i = 1; i < 4; i++) rhs[i] -= M[i][0] * cartAccel;
  const sol = solve(free.map((i) => free.map((j) => M[i][j])), free.map((i) => rhs[i]), free.length);
  const out = [cartFree ? 0 : cartAccel, 0, 0, 0];
  free.forEach((i, k) => { out[i] = sol[k]; });
  return out;
}

/**
 * Advance one fixed step. `accelCmd` is the base acceleration the controller asks for; the motor
 * pushes the cart with the force that would give it if the load were rigid, (cart + load) * a.
 * The load is not rigid: the swinging sticks and sloshing water push back on the cart, so the
 * cart's real acceleration differs from the command.
 */
export function step(state, accelCmd, config) {
  const p = config.physics;
  const d = derive(config);
  const dt = p.dt;
  const a = clamp(accelCmd, -p.maxBaseAccel, p.maxBaseAccel);
  const motorN = (d.mCart + d.mLoad) * a;

  updateWind(state, config);
  const windN = windForce(state.wind.speed, config);

  // The cart is held at its speed limit or against an end stop when the motor and the load would
  // carry it past: then its acceleration is whatever keeps it there (the load feels that, and
  // an end stop at speed gives the load a real jolt).
  let acc = accelerations(state, d, p, motorN, windN, false, null);
  const vFree = state.v + acc[0] * dt;
  let cartAccel = null;
  if (Math.abs(vFree) > p.maxBaseSpeed) cartAccel = (Math.sign(vFree) * p.maxBaseSpeed - state.v) / dt;
  const vNext = clamp(vFree, -p.maxBaseSpeed, p.maxBaseSpeed);
  if (Math.abs(state.x + vNext * dt) > p.trackHalfWidth) cartAccel = -state.v / dt;
  if (cartAccel !== null) acc = accelerations(state, d, p, motorN, windN, false, cartAccel);

  // Slosh mass pinned against a tank wall and still being pushed into it: the wall holds it, so
  // solve with s fixed (otherwise the sticks would feel an outward slosh that the wall then
  // cancels, which creates energy).
  let sdd = acc[3];
  const wall = Math.sign(state.s);
  if (d.m1 > 1e-9 && Math.abs(state.s) >= d.sMax && wall * sdd > 0) {
    state.sd = 0;
    acc = accelerations(state, d, p, motorN, windN, true, cartAccel);
    sdd = 0;
  }
  if (d.m1 <= 1e-9) sdd = 0;
  state.baseForce = cartForceOnLoad(state, d, [acc[0], acc[1], acc[2], sdd], windN);

  // Cart: integrate, then keep it on the track.
  state.v = clamp(state.v + acc[0] * dt, -p.maxBaseSpeed, p.maxBaseSpeed);
  state.x += state.v * dt;
  if (Math.abs(state.x) > p.trackHalfWidth) {
    state.x = clamp(state.x, -p.trackHalfWidth, p.trackHalfWidth);
    state.v = 0;
  }

  state.omega1 += acc[1] * dt;
  state.omega2 += acc[2] * dt;
  state.theta1 += state.omega1 * dt;
  state.theta2 += state.omega2 * dt;
  state.sd += sdd * dt;
  state.s += state.sd * dt;
  // Slosh mass hits the tank wall: clamp and bounce a little.
  if (Math.abs(state.s) > d.sMax) {
    const sign = Math.sign(state.s);
    state.s = sign * d.sMax;
    if (state.sd * sign > 0) state.sd = -config.tank.wallRestitution * state.sd;
  }

  state.t += dt;
  state.balancedTime = isUpright(state, config) ? state.balancedTime + dt : 0;
  return state;
}

/** Kick the tank sideways (angular velocity impulse on the upper stick). */
export function push(state, deltaOmega) {
  state.omega2 += deltaOmega;
}
