// Training progress, kept in storage when the browser allows it. Like the best
// lap, training must carry on if storage is blocked, full or holds nonsense.
import { genomeLength, inputCount } from './brain.js';
import { freshSearch, createDrivers } from './evolve.js';

const KEY = 'booster-car-drivers-2';

export function createProgress(getStorage, cfg) {
  const { evolve } = cfg;
  const length = genomeLength(cfg);
  const shape = JSON.stringify([inputCount(cfg), length, evolve.rayAngles]);
  const { finishBonus, timeBonus, speedBonus, jump } = evolve;
  const track = JSON.stringify([cfg.track, finishBonus, timeBonus, speedBonus, jump]);
  const fits = (genome) => Array.isArray(genome) && genome.length === length && genome.every(Number.isFinite);
  const works = (s) => ['mean', 'variance', 'drift', 'trail'].every((k) => fits(s[k])) && s.sigma > 0;
  // The drivers follow from the search and the round, so they are not stored.
  const withDrivers = (state) => ({ ...state, genomes: createDrivers(state.search, state.round, cfg) });
  const fresh = () => withDrivers({
    round: 1, // the round about to be driven
    search: freshSearch(cfg), // what training has learnt so far
    best: null, // { genome, score, distance, lapTime }
    history: [], // { round, score } of each finished round's leader
  });

  return {
    load() {
      try {
        const saved = JSON.parse(getStorage().getItem(KEY));
        const { round, search, best } = saved;
        if (saved.shape !== shape || !Number.isInteger(round) || !works(search)) return fresh();
        // A score from another track, or scored another way, says nothing here.
        const sameTrack = saved.track === track;
        const keep = sameTrack && best && fits(best.genome);
        const rounds = sameTrack && Array.isArray(saved.history) ? saved.history : [];
        const history = rounds.filter((h) => Number.isFinite(h?.round) && Number.isFinite(h?.score));
        return withDrivers({ round, search, best: keep ? best : null, history });
      } catch {
        return fresh();
      }
    },
    save({ round, search, best, history }) {
      try {
        getStorage().setItem(KEY, JSON.stringify({ shape, track, round, search, best, history }));
      } catch {
        // Kept for this visit only.
      }
    },
    clear() {
      try {
        getStorage().removeItem(KEY);
      } catch {
        // Nothing was kept.
      }
    },
  };
}
