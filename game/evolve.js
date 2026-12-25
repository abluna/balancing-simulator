// Breeding the next round of drivers from how the last one scored. A genome is a
// plain array of network weights.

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

export const createPopulation = (rng, size, length) =>
  Array.from({ length: size }, () => Array.from({ length }, () => rng() * 2 - 1));

// Box-Muller.
const gaussian = (rng) => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

/** The elites unchanged, best first, then children of tournament winners. */
export function nextGeneration(rng, genomes, scores, settings) {
  const { elites, tournament, mutationRate, mutationSigma } = settings;
  const ranked = genomes.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
  const pick = () => {
    // The lowest rank of a few random picks wins.
    let best = ranked.length - 1;
    for (let i = 0; i < tournament; i++) best = Math.min(best, Math.floor(rng() * ranked.length));
    return genomes[ranked[best]];
  };
  const next = ranked.slice(0, elites).map((i) => [...genomes[i]]);
  while (next.length < genomes.length) {
    const mother = pick();
    const father = pick();
    next.push(
      mother.map((w, k) => {
        const weight = rng() < 0.5 ? w : father[k];
        return rng() < mutationRate ? weight + gaussian(rng) * mutationSigma : weight;
      }),
    );
  }
  return next;
}
