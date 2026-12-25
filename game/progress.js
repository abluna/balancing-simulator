// Training progress, kept in storage when the browser allows it. Like the best
// lap, training must carry on if storage is blocked, full or holds nonsense.
import { genomeLength } from './brain.js';
import { seeded, createPopulation } from './evolve.js';

const KEY = 'booster-car-drivers';

export function createProgress(getStorage, cfg) {
  const { evolve } = cfg;
  const shape = JSON.stringify([evolve.hidden, evolve.rayAngles]);
  const track = JSON.stringify(cfg.track);
  const length = genomeLength(cfg);
  const fits = (genome) => Array.isArray(genome) && genome.length === length && genome.every(Number.isFinite);
  const fresh = () => ({
    round: 1, // the round about to be driven
    genomes: createPopulation(seeded(evolve.seed), evolve.population, length),
    best: null, // { genome, score, distance, lapTime }
    history: [], // { round, score } of each finished round's leader
  });

  return {
    load() {
      try {
        const saved = JSON.parse(getStorage().getItem(KEY));
        const { round, genomes, best } = saved;
        if (saved.shape !== shape || !genomes.length || !genomes.every(fits)) return fresh();
        // A score earned on another track says nothing about this one.
        const sameTrack = saved.track === track;
        const keep = sameTrack && best && fits(best.genome);
        const rounds = sameTrack && Array.isArray(saved.history) ? saved.history : [];
        const history = rounds.filter((h) => Number.isFinite(h?.round) && Number.isFinite(h?.score));
        return { round, genomes, best: keep ? best : null, history };
      } catch {
        return fresh();
      }
    },
    save(state) {
      try {
        getStorage().setItem(KEY, JSON.stringify({ shape, track, ...state }));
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
