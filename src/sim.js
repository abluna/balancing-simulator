// Pure physics: a massless stick pivoted on a movable base, weight on top.
// The only input is base acceleration (left/right). Weight mass cancels out
// for a massless stick, so it is not a parameter.
//
// Angle θ is measured from straight up; positive = leaning right.
//   θ'' = (g/L) sinθ − (a/L) cosθ − c·θ'
// where a is the base acceleration.

export function createState(config) {
  return {
    t: 0,
    x: 0,                       // base position
    v: 0,                       // base velocity
    theta: config.start.angle,  // stick angle
    omega: 0,                   // angular velocity
    fallen: false,
    balancedTime: 0,            // seconds since start (stops when fallen)
  };
}

export function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

/** Weight position in world coordinates (y up, base at y = 0). */
export function weightPosition(state, config) {
  const L = config.physics.stickLength;
  return { x: state.x + L * Math.sin(state.theta), y: L * Math.cos(state.theta) };
}

/** Auto-balance controller: returns commanded base acceleration. */
export function autoControl(state, config) {
  const k = config.controller;
  return k.kTheta * state.theta + k.kOmega * state.omega + k.kX * state.x + k.kV * state.v;
}

/** Advance one fixed step with commanded base acceleration `accelCmd`. */
export function step(state, accelCmd, config) {
  if (state.fallen) return state;
  const p = config.physics;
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

  // Stick dynamics driven by the base acceleration.
  const L = p.stickLength;
  const alpha =
    (p.gravity / L) * Math.sin(state.theta) -
    (aActual / L) * Math.cos(state.theta) -
    p.angularDamping * state.omega;
  state.omega += alpha * dt;
  state.theta += state.omega * dt;

  state.t += dt;
  state.balancedTime = state.t;
  if (Math.abs(state.theta) > p.fallAngle) state.fallen = true;
  return state;
}

/** Kick the weight sideways (angular velocity impulse). */
export function push(state, deltaOmega) {
  state.omega += deltaOmega;
}
