// All tunable numbers live here. Units: meters, seconds, radians (unless noted).
export const config = {
  physics: {
    gravity: 9.81,
    stickLength: 1.0,      // pivot (on the base) to the weight
    angularDamping: 0.05,  // pivot friction, 1/s
    maxBaseAccel: 14,      // the only "lever": base acceleration limit, m/s^2
    maxBaseSpeed: 4,       // m/s
    trackHalfWidth: 2.5,   // base can travel in [-w, +w]
    fallAngle: Math.PI / 2,// |angle| beyond this = fallen
    dt: 1 / 240,           // fixed physics step
  },
  start: {
    angle: 0.05,           // initial tilt, rad
  },
  controller: {
    // Auto-balance (state feedback): accel = kTheta*θ + kOmega*ω + kX*x + kV*v
    kTheta: 25,
    kOmega: 6,
    kX: 1,
    kV: 1.5,
  },
  disturbance: {
    pushOmega: 1.2,        // angular-velocity kick from a "push", rad/s
  },
  ui: {
    pixelsPerMeter: 150,
    historySeconds: 10,    // length of the angle chart
    trailLength: 120,      // points kept in the weight's trail
  },
};
