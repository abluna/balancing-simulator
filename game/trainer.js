// One round of training: every genome drives its own ghost car from the start in
// one physics world, until each has stopped. No DOM here.
import { createWorld, createCar, NO_INPUT } from './car.js';
import { createRace } from './race.js';
import { foul } from './foul.js';
import { roadDistance, lapLength } from './track.js';
import { sense, think } from './brain.js';

/** A fresh world per round, so a driver kept from the last one repeats its run. */
export function createRound(RAPIER, cfg, genomes) {
  const { track, evolve, dt } = cfg;
  const world = createWorld(RAPIER, cfg);
  const smoothing = Math.min(1, dt * 8); // so a bump does not flicker the readout
  const lap = lapLength(track.oval);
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
    runner.score = runner.distance;
    if (race.finished && !out) {
      runner.lapTime = race.time;
      runner.score += evolve.finishBonus + evolve.timeBonus * (evolve.maxSeconds - race.time);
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
        r.input = think(r.genome, sense(r.car, cfg), cfg);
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
