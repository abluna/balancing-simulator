// One timed lap: checkpoints taken in order, the last one being the finish line.
import { radians, offRoad } from './track.js';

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
export function inHazard(hazards, p) {
  return hazards.some(
    (h) => p.y < h.below && p.z > h.z0 && p.z < h.z1 && Math.abs(p.x - h.x) < h.width / 2,
  );
}

/** True if the car has fallen, dropped into a hazard or left the road. */
export function needsRespawn({ track, fallLimit }, p) {
  return p.y < fallLimit || inHazard(track.hazards, p) || offRoad(track, p);
}

export function createRace(track, start) {
  const race = {
    next: 0, // index of the checkpoint to take next
    time: 0,
    started: false,
    finished: false,

    /** Where to put the car back: the last checkpoint taken, or the start. */
    spawn() {
      return race.next === 0 ? start : track.checkpoints[race.next - 1];
    },

    /** Advance by one step. `driving` starts the clock the first time it is true. */
    update(before, after, dt, driving) {
      if (race.finished) return;
      race.started ||= driving;
      if (!race.started) return;
      race.time += dt;
      if (crossesGate(track.checkpoints[race.next], track.width, before, after)) {
        race.next += 1;
        race.finished = race.next === track.checkpoints.length;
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
