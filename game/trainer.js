// One round of training: every genome drives its own ghost car from the start in
// one physics world, until each has stopped. No DOM here.
import { createWorld, createCar, carWidth, rotate, NO_INPUT } from './car.js';
import { createRace } from './race.js';
import { foul } from './foul.js';
import { roadDistance, lapLength, jumpWalls } from './track.js';
import { sense, think } from './brain.js';

/** A fresh world per round, so a driver kept from the last one repeats its run. */
export function createRound(RAPIER, cfg, genomes) {
  const { track, evolve, dt } = cfg;
  const world = createWorld(RAPIER, cfg);
  const smoothing = Math.min(1, dt * 8); // so a bump does not flicker the readout
  const lap = lapLength(track.oval);
  const hurdles = jumpWalls(track, carWidth(cfg));
  let steps = 0;

  const runners = genomes.map((genome) => {
    const car = createCar(RAPIER, world, cfg, { ghost: true });
    car.reset();
    return {
      car,
      genome,
      race: createRace(track, cfg.start),
      at: roadDistance(track.oval, cfg.start), // where it was on the last step
      travelled: 0, // net metres along the road; reversing takes it back
      mark: { distance: 0, time: 0 }, // last time it got somewhere
      distance: 0,
      jumping: 0, // 0..1, the nearest it came to clearing a wall it had to jump
      score: 0,
      lapTime: null,
      stopped: null,
      input: NO_INPUT, // what the driver pressed on the last step
      speed: 0,
      accel: 0, // m/s², forwards
    };
  });

  function stop(runner, why) {
    runner.stopped = why;
    runner.input = NO_INPUT;
    runner.accel = 0;
    runner.car.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
    runner.car.wheelBoost = [0, 0, 0, 0];
    runner.car.rearBoost = 0;
  }

  // Partial credit towards jumping a wall: for firing boosters on the way in, then
  // for height. Without it a near miss scores no better than driving into the wall.
  function jumping(car, s) {
    const { within, past, thrustShare, restHeight, clearance } = evolve.jump;
    const q = car.body.rotation();
    // The lowest corner counts, or tipping the car on its end would do.
    const low =
      car.body.translation().y -
      cfg.chassis.half.z * Math.abs(rotate(q, { x: 0, y: 0, z: 1 }).y) -
      (carWidth(cfg) / 2) * Math.abs(rotate(q, { x: 1, y: 0, z: 0 }).y);
    const thrust = car.wheelBoost.reduce((a, b) => a + b, 0) / car.wheelBoost.length;
    return hurdles.reduce((best, { at, height }) => {
      const away = at - s;
      if (away > within || away < -past) return best;
      const up = Math.max(0, Math.min(1, (low - restHeight) / (height + clearance)));
      const close = 1 - (0.5 * Math.max(0, away)) / within;
      return Math.max(best, (thrustShare * thrust + (1 - thrustShare) * up) * close);
    }, 0);
  }

  function judge(runner, before, time) {
    const { car, race } = runner;
    const p = car.body.translation();
    const speed = car.speed();
    runner.accel += ((speed - runner.speed) / dt - runner.accel) * smoothing;
    runner.speed = speed;
    const s = roadDistance(track.oval, p);
    let change = s - runner.at;
    if (change > lap / 2) change -= lap;
    if (change <= -lap / 2) change += lap;
    runner.at = s;
    // A car that has fouled gains nothing from the step that did it.
    const out = foul(RAPIER, world, car, cfg);
    if (!out) {
      runner.travelled += change;
      runner.distance = Math.max(runner.distance, runner.travelled);
    }

    race.update(before, p, dt, true);
    runner.jumping = Math.max(runner.jumping, jumping(car, s));
    // Average speed counts in proportion to the lap covered, or a quick crash would pay.
    const pace = (runner.distance / time) * Math.min(1, runner.distance / lap);
    runner.score = runner.distance + evolve.speedBonus * pace + evolve.jump.credit * runner.jumping;
    if (race.finished && !out) {
      runner.lapTime = race.time;
      // Between finished laps only the time matters.
      runner.score = lap + evolve.finishBonus + evolve.timeBonus * (evolve.maxSeconds - race.time);
    }

    if (runner.distance >= runner.mark.distance + evolve.stallDistance) {
      runner.mark = { distance: runner.distance, time };
    }
    if (out) stop(runner, out);
    else if (race.finished) stop(runner, 'finished');
    else if (time - runner.mark.time >= evolve.stallSeconds - dt / 2) stop(runner, 'stalled');
    else if (time >= evolve.maxSeconds - dt / 2) stop(runner, 'timeout');
  }

  const round = {
    runners,
    leader: 0, // index of the highest score; a tie does not take the lead
    done: false,

    step() {
      if (round.done) return;
      const running = runners.filter((r) => !r.stopped);
      const before = running.map((r) => {
        if (steps % evolve.decideEvery === 0) r.input = think(r.genome, sense(r.car, cfg), cfg);
        r.car.update(r.input);
        return { ...r.car.body.translation() };
      });
      world.step();
      steps++;
      running.forEach((r, i) => judge(r, before[i], steps * dt));
      runners.forEach((r, i) => {
        if (r.score > runners[round.leader].score) round.leader = i;
      });
      round.done = runners.every((r) => r.stopped);
    },

    free() {
      world.free();
    },
  };
  return round;
}
