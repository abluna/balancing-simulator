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
//   wind                  random gusts push the tank sideways (drag on the tank's frontal area)
//     enabled/seed        initial on/off state; seed makes the gust schedule reproducible
//     peakMin/Max         gust peak wind speed range, m/s
//     durMin/Max          gust length range, s (smooth bell-shaped rise and fall)
//     gapMin/Max          calm time between gusts, s
//   ui.chartRangeDeg      angle chart shows ±this many degrees
//   ui.windArrowPxPerN    wind force arrow length, pixels per newton (capped at ui.windArrowMaxPx)
//   ui.waveMaxFraction    liquid wave amplitude cap, as a fraction of the free depth above/below the surface
//   controller            auto-balance: accel = kTheta*θ + kOmega*ω + kX*x + kV*v
import config from './config.json' with { type: 'json' };
export { config };
