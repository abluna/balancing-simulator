// All tunable numbers live in config.json (shared with the Python tools).
// Units: meters, seconds, radians, kg.
//   physics.lowerLength   base pivot to the joint (massless stick)
//   physics.upperLength   joint to the bottom of the tank (massless stick)
//   physics.jointMass     point mass at the joint, kg
//   physics.baseMass      the cart the sticks stand on, kg; it is pushed back by the load
//   physics.baseFriction  rolling friction on the cart, N per m/s
//   physics.maxBaseAccel  the only "lever": commanded base acceleration limit, m/s^2 (the motor
//                         pushes with (cart + load mass) * command; the load pushes back)
//   physics.uprightAngle  both sticks within this (rad) of vertical = upright; auto-balance only acts here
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
//   ui.windStreakCount    how many wind streaks the gust animation draws
//   ui.windStreakPxPerMs  streak speed on screen, pixels/s per m/s of wind
//   ui.motionMinSpeed     base speed (m/s) above which the direction badge shows an arrow
//   ui.windArrowPxPerN    wind force arrow length, pixels per newton (capped at ui.windArrowMaxPx)
//   ui.waveMaxFraction    liquid wave amplitude cap, as a fraction of the free depth above/below the surface
//   start.angle1/angle2   initial lower / upper stick angles, rad
//   swingUp               Straighten-up planner (src/swingup.js): every decisionSeconds it samples
//                         base-acceleration plans (segments x segmentSeconds long, `samples` per
//                         iteration, refined over `iterations` using the best `elites`), rolls them
//                         out at dtRoll and scores them; the plan with the lowest cost wins.
//     sigmaStart/Min      spread of sampled accelerations, m/s^2
//     energyScale, wEnergy  pull the total energy to that of standing upright
//     wAngle/wPos/wVel    keep angles, base position and base speed small
//     wTrack/trackSoftLimit  push back before the base reaches the rail ends, m
//     catchBonus/catchAngle/catchRate  reward plans that end inside the balance controller's catch
//                         window (both angles within catchAngle rad, both rates under catchRate rad/s)
//     dtRoll              rollout time step. The balance gains are designed at physics.dt, so the
//                         catch inside a rollout runs them at this coarser step (kept stable: tested)
//     doneSeconds         balanced this long = lift finished
//     seed                seeds the sampler, so a lift is reproducible
//   controller            auto-balance: accel = kX*x + kV*v + kTheta1*θ1 + kTheta2*θ2 + kOmega1*ω1 + kOmega2*ω2 + kS*s + kSd*s'
//                         (LQR gains; regenerate with `cd tools && python3 tune.py`)
import config from './config.json' with { type: 'json' };
export { config };
