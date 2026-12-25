// One timed lap: checkpoints taken in order, the last one being the finish line.
import { radians, offRoad, checkpoints, gaps, lapChange, lapLength } from './track.js';

/** True if moving from a to b goes forwards through the gate. */
export function crossesGate(gate, width, a, b) {
  const fx = Math.sin(radians(gate.heading));
  const fz = Math.cos(radians(gate.heading));
  const along = (p) => (p.x - gate.x) * fx + (p.z - gate.z) * fz;
  const from = along(a);
  const to = along(b);
  if (!(from < 0 && to >= 0)) return false;
  const t = from / (from - to);
  const across = (a.x + (b.x - a.x) * t - gate.x) * fz - (a.z + (b.z - a.z) * t - gate.z) * fx;
  return Math.abs(across) <= width / 2;
}

/** True if a car at p has dropped into a hazard. */
export function inHazard(track, p) {
  return gaps(track).some(h => {
    const x = p.x - h.x, z = p.z - h.z;
    const sin = Math.sin(radians(h.heading)), cos = Math.cos(radians(h.heading));
    return p.y < h.below && Math.abs(x * sin + z * cos) < h.length / 2 &&
      Math.abs(x * cos - z * sin) <= h.width / 2;
  });
}

/** True if the car has fallen, dropped into a hazard or left the road. */
export function needsRespawn({ track, fallLimit }, p) {
  return p.y < fallLimit || inHazard(track, p) || offRoad(track, p);
}

export function createRace(track, start) {
  const gates = checkpoints(track);
  const race = {
    next: 0, // index of the checkpoint to take next
    time: 0,
    started: false,
    finished: false,

    /** Where to put the car back: the last checkpoint taken, or the start. */
    spawn() {
      return race.next === 0 ? start : gates[race.next - 1];
    },

    /** Advance by one step. `driving` starts the clock the first time it is true. */
    update(before, after, dt, driving, at) {
      if (race.finished) return;
      race.started ||= driving;
      if (!race.started) return;
      race.time += dt;
      const gate = gates[race.next];
      if (Math.abs(lapChange(at, gate.at, lapLength(track))) <= track.width &&
          crossesGate(gate, track.width, before, after)) {
        race.next += 1;
        race.finished = race.next === gates.length;
      }
    },

    restart() {
      Object.assign(race, { next: 0, time: 0, started: false, finished: false });
    },
  };
  return race;
}

export function formatTime(seconds) {
  const hundredths = Math.floor(seconds * 100);
  const minutes = Math.floor(hundredths / 6000);
  return `${minutes}:${((hundredths % 6000) / 100).toFixed(2).padStart(5, '0')}`;
}
