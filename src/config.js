// All tunable numbers live in config.json (shared with the Python tools).
// Units: meters, seconds, radians, kg.
//   physics.stickLength   pivot (on the base) to the bottom of the tank
//   physics.maxBaseAccel  the only "lever": base acceleration limit, m/s^2
//   physics.fallAngle     |angle| beyond this = fallen
//   physics.dt            fixed physics step
//   tank.width/height     tank outer size; depth is the (z) thickness for liquid mass
//   tank.fill             liquid depth as a fraction of tank height
//   tank.tankMass         empty tank mass, kg
//   tank.dampingRatio     slosh damping ratio (water is lightly damped, ~0.02-0.05)
//   tank.sloshLimit       max slosh-mass offset, as a fraction of tank width
//   tank.wallRestitution  bounce when the slosh mass hits a wall
//   controller            auto-balance: accel = kTheta*θ + kOmega*ω + kX*x + kV*v
import config from './config.json' with { type: 'json' };
export { config };
