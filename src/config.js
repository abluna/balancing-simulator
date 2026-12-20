// All tunable numbers live in config.json (shared with the Python tools).
// Units: meters, seconds, radians.
//   physics.stickLength   pivot (on the base) to the weight
//   physics.maxBaseAccel  the only "lever": base acceleration limit, m/s^2
//   physics.fallAngle     |angle| beyond this = fallen
//   physics.dt            fixed physics step
//   controller            auto-balance: accel = kTheta*θ + kOmega*ω + kX*x + kV*v
import config from './config.json' with { type: 'json' };
export { config };
