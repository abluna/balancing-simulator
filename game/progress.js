// Training progress, kept in storage when the browser allows it. Like the best
// lap, training must carry on if storage is blocked, full or holds nonsense.
import { genomeLength, inputCount, sideWeights } from './brain.js';
import { freshSearch, createDrivers } from './evolve.js';
import { trackInfo } from './tracks.js';

export function createProgress(getStorage, cfg, initial = null) {
  const { evolve } = cfg;
  const length = genomeLength(cfg);
  const shapeOf = (n) => JSON.stringify([inputCount(cfg), n, evolve.rayAngles]);
  const shape = shapeOf(length);
  // Drivers from before the side boosters lack only the last weights. Those start
  // like any new weight, so nothing already learnt is lost.
  const older = length - sideWeights(cfg);
  function grow(saved) {
    if (saved.shape !== shapeOf(older)) return saved;
    const pad = (values, fill) => [...values, ...new Array(length - older).fill(fill)];
    const { mean, variance, drift, trail } = saved.search;
    const search = {
      ...saved.search, mean: pad(mean, 0), variance: pad(variance, 1), drift: pad(drift, 0), trail: pad(trail, 0),
    };
    return { ...saved, shape, search };
  }
  // Everything that decides how a driver drives and scores: all but the drawing,
  // and the settings that only steer the search or the page.
  const { trackName, player, render, camera, cockpit, insight, evolve: _, ...world } = cfg;
  const key = trackInfo(trackName).driverKey;
  const { population, seed, sigma, boosterTrim, rearAfterLaps, speeds, faintOpacity, maxChunk, marker, ...rules } = evolve;
  const track = JSON.stringify([world, rules]);
  const fits = (genome) => Array.isArray(genome) && genome.length === length && genome.every(Number.isFinite);
  const works = (s) => ['mean', 'variance', 'drift', 'trail'].every((k) => fits(s?.[k])) &&
    Number.isFinite(s.sigma) && s.sigma > 0 && s.variance.every(v => v >= 0) &&
    (s.held === null || Array.isArray(s.held));
  const valid = (state) => Number.isInteger(state?.round) && state.round > 0 && works(state.search);
  const hasBest = (best) => fits(best?.genome) && Number.isFinite(best.score) &&
    Number.isFinite(best.distance) && (best.lapTime === null || Number.isFinite(best.lapTime));
  const seeded = trackName === 'long' && valid(initial) && hasBest(initial.best);
  // The drivers follow from the search and the round, so they are not stored.
  const withDrivers = (state) => ({ ...state, genomes: createDrivers(state.search, state.round, cfg) });
  const fresh = () => withDrivers(seeded ? { ...initial, history: [] } : {
    round: 1, // the round about to be driven
    search: freshSearch(cfg), // what training has learnt so far
    best: null, // { genome, score, distance, lapTime }
    history: [], // { round, score } of each finished round's leader
  });

  return {
    load() {
      try {
        const saved = grow(JSON.parse(getStorage().getItem(key)));
        const { round, search, best } = saved;
        if (saved.shape !== shape || !valid(saved)) return fresh();
        // A score from another track or car, or scored another way, says nothing here.
        const sameTrack = saved.track === track;
        if (seeded && (!sameTrack || !hasBest(best))) return fresh();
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
        getStorage().setItem(key, JSON.stringify({ shape, track, round, search, best, history }));
      } catch {
        // Kept for this visit only.
      }
    },
    clear() {
      try {
        getStorage().removeItem(key);
      } catch {
        // Nothing was kept.
      }
    },
  };
}
