import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seeded, createPopulation, nextGeneration } from '../game/evolve.js';

const settings = { elites: 2, tournament: 4, mutationRate: 0.1, mutationSigma: 0.4 };
const genomes = createPopulation(seeded(1), 10, 6);
const scores = genomes.map((_, i) => i);

test('a new population has weights between -1 and 1', () => {
  assert.equal(genomes.length, 10);
  assert.ok(genomes.every((g) => g.length === 6 && g.every((w) => w >= -1 && w <= 1)));
});

test('the best are carried over unchanged', () => {
  const next = nextGeneration(seeded(2), genomes, scores, settings);
  assert.equal(next.length, 10);
  assert.deepEqual(next[0], genomes[9]);
  assert.deepEqual(next[1], genomes[8]);
  assert.notEqual(next[0], genomes[9]);
});

test('breeding is repeatable from a seed and leaves its input alone', () => {
  const before = structuredClone(genomes);
  const a = nextGeneration(seeded(3), genomes, scores, settings);
  assert.deepEqual(a, nextGeneration(seeded(3), genomes, scores, settings));
  assert.deepEqual(genomes, before);
});

test('without mutation every child weight comes from a parent', () => {
  const next = nextGeneration(seeded(4), genomes, scores, { ...settings, mutationRate: 0 });
  for (const child of next) {
    child.forEach((w, k) => assert.ok(genomes.some((g) => g[k] === w)));
  }
});
