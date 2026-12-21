// Pure physics: a massless stick pivoted on a movable base, carrying a
// rectangular tank of water on top. The only input is base acceleration.
//
// Liquid uses the classic equivalent mechanical model (first sloshing mode of a
// rectangular tank): part of the water is rigidly fixed to the tank (m0), the
// rest (m1) slides along the tank's lateral axis on a spring+damper, offset s.
// Its reaction force on the tank is what shoves the stick around.
//
// Coordinates: θ = stick angle from vertical (+ = leaning right), s = slosh
// offset along the tank's lateral axis. Derived with Lagrange's equations;
// base acceleration a drives both.

const cache = new WeakMap();

/** Derived tank/liquid constants. Cached per config object (don't mutate it after use). */
export function derive(config) {
  let d = cache.get(config);
  if (d) return d;
  const g = config.physics.gravity, L = config.physics.stickLength;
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
  const L0 = L + yRigid;                              // pivot -> rigid mass
  const u = L + hl / 2;                               // pivot -> slosh mass
  d = {
    hl, mLiquid, m0, m1, ratio, omega1, I0, L0, u,
    ks: m1 * omega1 * omega1,
    cs: 2 * t.dampingRatio * m1 * omega1,
    sMax: t.sloshLimit * w,
    cTheta: config.physics.angularDamping * (m0 * L0 * L0 + I0 + m1 * u * u),
    rWind: L + H / 2,                                 // pivot -> tank center, where wind acts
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
    theta: config.start.angle,  // stick angle
    omega: 0,                   // angular velocity
    s: 0,                       // slosh offset (m, along tank lateral axis)
    sd: 0,                      // slosh velocity
    fallen: false,
    balancedTime: 0,            // seconds since start (stops when fallen)
    wind: createWind(config, windSeed),
  };
}

export function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

/** Tank center in world coordinates (y up, base pivot at y = 0). */
export function weightPosition(state, config) {
  const r = config.physics.stickLength + config.tank.height / 2;
  return { x: state.x + r * Math.sin(state.theta), y: r * Math.cos(state.theta) };
}

/** Auto-balance controller: returns commanded base acceleration. */
export function autoControl(state, config) {
  const k = config.controller;
  return k.kTheta * state.theta + k.kOmega * state.omega + k.kX * state.x + k.kV * state.v;
}

/** Total mechanical energy of stick+tank+slosh (J), excluding base-motion work. For tests. */
export function energy(state, config) {
  const d = derive(config), g = config.physics.gravity;
  const { theta: th, omega: w, s, sd, v } = state;
  const c = Math.cos(th), sn = Math.sin(th);
  const T =
    0.5 * d.m0 * (v * v + 2 * v * d.L0 * w * c + d.L0 * d.L0 * w * w) +
    0.5 * d.I0 * w * w +
    0.5 * d.m1 * (v * v + 2 * v * ((d.u * w + sd) * c - s * w * sn) + (d.u * w + sd) ** 2 + s * s * w * w);
  const V = g * (d.m0 * d.L0 * c + d.m1 * (d.u * c - s * sn)) + 0.5 * d.ks * s * s;
  return T + V;
}

/** Advance one fixed step with commanded base acceleration `accelCmd`. */
export function step(state, accelCmd, config) {
  if (state.fallen) return state;
  const p = config.physics;
  const d = derive(config);
  const dt = p.dt;
  const a = clamp(accelCmd, -p.maxBaseAccel, p.maxBaseAccel);

  // Base motion (semi-implicit Euler), with speed limit and end stops.
  const vBefore = state.v;
  state.v = clamp(vBefore + a * dt, -p.maxBaseSpeed, p.maxBaseSpeed);
  let aActual = (state.v - vBefore) / dt; // = a unless speed-clamped
  state.x += state.v * dt;
  if (Math.abs(state.x) > p.trackHalfWidth) {
    state.x = clamp(state.x, -p.trackHalfWidth, p.trackHalfWidth);
    state.v = 0;
    aActual = 0;
  }

  // Wind: a horizontal force F on the tank is a generalized torque F·r·cosθ on the stick.
  updateWind(state, config);
  const windForceN = windForce(state.wind.speed, config);

  // Stick + slosh dynamics: solve M [θ'', s'']ᵀ = rhs.
  const g = p.gravity;
  const { theta: th, omega: w, s, sd } = state;
  const c = Math.cos(th), sn = Math.sin(th);
  const K0 = d.m0 * d.L0 + d.m1 * d.u;
  const M11 = d.m0 * d.L0 * d.L0 + d.I0 + d.m1 * (d.u * d.u + s * s);
  const rhs1 =
    -d.cTheta * w - 2 * d.m1 * s * sd * w -
    aActual * (K0 * c - d.m1 * s * sn) +
    g * (K0 * sn + d.m1 * s * c) +
    windForceN * d.rWind * c;
  let alpha, sdd = 0;
  if (d.m1 > 1e-9) {
    const M12 = d.m1 * d.u, M22 = d.m1;
    const rhs2 = -aActual * d.m1 * c + d.m1 * s * w * w + g * d.m1 * sn - d.ks * s - d.cs * sd;
    const det = M11 * M22 - M12 * M12;
    alpha = (rhs1 * M22 - M12 * rhs2) / det;
    sdd = (M11 * rhs2 - M12 * rhs1) / det;
  } else {
    alpha = rhs1 / M11;
  }

  state.omega += alpha * dt;
  state.theta += state.omega * dt;
  state.sd += sdd * dt;
  state.s += state.sd * dt;
  // Slosh mass hits the tank wall: clamp and bounce a little.
  if (Math.abs(state.s) > d.sMax) {
    const sign = Math.sign(state.s);
    state.s = sign * d.sMax;
    if (state.sd * sign > 0) state.sd = -config.tank.wallRestitution * state.sd;
  }

  state.t += dt;
  state.balancedTime = state.t;
  if (Math.abs(state.theta) > p.fallAngle) {
    state.fallen = true;
    // The sim is frozen from here on: end the gust so the UI doesn't keep showing wind.
    state.wind.gust = null; state.wind.speed = 0;
  }
  return state;
}

/** Kick the tank sideways (angular velocity impulse). */
export function push(state, deltaOmega) {
  state.omega += deltaOmega;
}
