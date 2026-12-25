// Breeding the next round of drivers from how the last one scored, by separable
// CMA-ES: each round is drawn around one average driver, and every weight learns
// how far it is worth varying. A genome is a plain array of network weights.
import { genomeLength, rearWeights, coordinate } from './brain.js';

/** Repeatable random numbers in [0, 1) (mulberry32). */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Box-Muller.
const gaussian = (rng) => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

/** Where the search stands before the first round. */
export const createSearch = (length, sigma) => ({
  mean: new Array(length).fill(0),
  variance: new Array(length).fill(1), // of each weight, on top of sigma
  sigma, // overall step size
  drift: new Array(length).fill(0), // smoothed recent moves, to tune sigma
  trail: new Array(length).fill(0), // and to tune the variances
  held: null, // [from, to) of weights not being tried yet
  laps: 0, // finished so far, by any driver
});

const isHeld = ({ held }, k) => held !== null && k >= held[0] && k < held[1];

/** The random steps of one round, the same every time for the same round. */
export function draw(search, round, { seed, population }) {
  const rng = seeded(seed + round);
  return Array.from({ length: population }, () => search.mean.map((_, k) => (isHeld(search, k) ? 0 : gaussian(rng))));
}

/** The drivers that those steps lead to. */
export const breed = (search, steps, cfg) =>
  steps.map((step) =>
    coordinate(
      step.map((z, k) => search.mean[k] + search.sigma * Math.sqrt(search.variance[k]) * z),
      cfg,
    ),
  );

/** A round of drivers for `search`. */
export const createDrivers = (search, round, cfg) => breed(search, draw(search, round, cfg.evolve), cfg);

/** The rear booster waits: used from the start, it only crashes the car sooner. */
export const freshSearch = (cfg) => ({
  ...createSearch(genomeLength(cfg), cfg.evolve.sigma),
  held: rearWeights(cfg),
});

/** Learn from a round, and let the rear booster in once enough laps have been finished. */
export function advance(search, steps, runners, { evolve }) {
  const next = learn(search, steps, runners.map((r) => r.score));
  next.laps += runners.filter((r) => r.lapTime !== null).length;
  if (next.laps >= evolve.rearAfterLaps) next.held = null;
  return next;
}

/** Move the search towards the better half of a round. The constants are the usual ones for CMA-ES. */
export function learn(search, steps, scores) {
  // Held weights take no part, as if the network did not have them yet.
  const n = search.mean.filter((_, k) => !isHeld(search, k)).length;
  const ranked = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
  const half = Math.floor(steps.length / 2);
  const raw = Array.from({ length: half }, (_, i) => Math.log(half + 0.5) - Math.log(i + 1));
  const total = raw.reduce((a, b) => a + b);
  const shares = raw.map((w) => w / total);
  const effective = 1 / shares.reduce((sum, w) => sum + w * w, 0);

  const driftRate = (effective + 2) / (n + effective + 5);
  const damping = 1 + driftRate + 2 * Math.max(0, Math.sqrt((effective - 1) / (n + 1)) - 1);
  const trailRate = (4 + effective / n) / (n + 4 + (2 * effective) / n);
  const separable = (n + 2) / 3; // how much faster variances alone can be learnt
  const trailShare = Math.min(1, (separable * 2) / ((n + 1.3) ** 2 + effective));
  const stepShare = Math.min(
    1 - trailShare,
    (separable * 2 * (effective - 2 + 1 / effective)) / ((n + 2) ** 2 + effective),
  );
  const usualLength = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));

  const next = { ...search, mean: [], variance: [], drift: [], trail: [] };
  let driftSquared = 0;
  for (let k = 0; k < search.mean.length; k++) {
    if (isHeld(search, k)) {
      for (const key of ['mean', 'variance', 'drift', 'trail']) next[key].push(search[key][k]);
      continue;
    }
    const variance = search.variance[k];
    let move = 0;
    let spread = 0;
    shares.forEach((share, r) => {
      const z = steps[ranked[r]][k];
      move += share * z;
      spread += share * z * z;
    });
    const y = Math.sqrt(variance) * move;
    const drift = (1 - driftRate) * search.drift[k] + Math.sqrt(driftRate * (2 - driftRate) * effective) * move;
    const trail = (1 - trailRate) * search.trail[k] + Math.sqrt(trailRate * (2 - trailRate) * effective) * y;
    next.mean.push(search.mean[k] + search.sigma * y);
    next.drift.push(drift);
    next.trail.push(trail);
    next.variance.push(
      (1 - trailShare - stepShare) * variance + trailShare * trail * trail + stepShare * variance * spread,
    );
    driftSquared += drift * drift;
  }
  next.sigma *= Math.exp((driftRate / damping) * (Math.sqrt(driftSquared) / usualLength - 1));
  return next;
}
