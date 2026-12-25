// One run by a driver: how far it has got, and when the run is over. Training and
// watching share this, so a watched run ends where it did in training. No DOM here.
import { roadDistance, lapLength, lapChange } from './track.js';

export function createRun({ track, evolve, dt }, start) {
  const lap = lapLength(track);
  let at = start.at ?? roadDistance(track, start); // where it was on the last step
  let travelled = 0; // net metres along the road; reversing takes it back
  let mark = { distance: 0, time: 0 }; // last time it got somewhere

  const run = {
    distance: 0,

    /** Count one step to station s, `time` seconds in. Returns why the run is over, or null. */
    update(s, time, { out, finished }) {
      const change = lapChange(at, s, lap);
      at = s;
      // A car that has fouled gains nothing from the step that did it.
      if (out) return out;
      travelled += change;
      run.distance = Math.max(run.distance, travelled);
      if (run.distance >= mark.distance + evolve.stallDistance) mark = { distance: run.distance, time };
      if (finished) return 'finished';
      if (time - mark.time >= evolve.stallSeconds - dt / 2) return 'stalled';
      return time >= evolve.maxSeconds - dt / 2 ? 'timeout' : null;
    },
  };
  return run;
}
