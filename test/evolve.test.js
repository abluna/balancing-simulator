import { test } from 'node:test';
import assert from 'node:assert/strict';
import cfg from '../game/config.json' with { type: 'json' };
import { genomeLength, rearWeights, coordinate } from '../game/brain.js';
import { createSearch, draw, learn, advance, breed, freshSearch, createDrivers } from '../game/evolve.js';

const settings = { seed: 1, population: 20 };

test('a round is repeatable, and the next one differs', () => {
  const search = createSearch(6, 0.5);
  assert.deepEqual(draw(search, 3, settings), draw(search, 3, settings));
  assert.notDeepEqual(draw(search, 3, settings), draw(search, 4, settings));
});

test('drivers are the size of the network, one for each place in the round', () => {
  const drivers = createDrivers(freshSearch(cfg), 1, cfg);
  assert.equal(drivers.length, cfg.evolve.population);
  assert.ok(drivers.every((g) => g.length === genomeLength(cfg) && g.every(Number.isFinite)));
});

test('learning closes in on a target, and leaves the old search alone', () => {
  const target = [3, -2, 1, 0, 5, -4];
  const miss = (point) => Math.hypot(...point.map((x, k) => x - target[k]));
  let search = createSearch(6, 0.5);
  const before = structuredClone(search);
  for (let round = 1; round <= 120; round++) {
    const steps = draw(search, round, settings);
    const scores = steps.map((step) =>
      -miss(step.map((z, k) => search.mean[k] + search.sigma * Math.sqrt(search.variance[k]) * z)),
    );
    const next = learn(search, steps, scores);
    if (round === 1) assert.deepEqual(search, before);
    search = next;
  }
  assert.ok(miss(search.mean) < 0.01, `${search.mean}`);
});

test('a search with no spread breeds its average driver', () => {
  const search = { ...freshSearch(cfg), sigma: 0 };
  search.mean = search.mean.map((_, k) => k / 100);
  const [driver] = breed(search, [search.mean.map(() => 1)], cfg);
  assert.deepEqual(driver, coordinate(search.mean, cfg));
});

test('the rear booster is held at zero until enough laps are finished', () => {
  const [from, to] = rearWeights(cfg);
  const rear = (g) => g.slice(from, to);
  const round = (search, finished) => {
    const steps = draw(search, 1, cfg.evolve);
    const runners = steps.map((_, i) => ({ score: i, lapTime: i < finished ? 25 : null }));
    return advance(search, steps, runners, cfg);
  };
  let search = freshSearch(cfg);
  assert.ok(createDrivers(search, 1, cfg).every((g) => rear(g).every((w) => w === 0)));

  search = round(search, cfg.evolve.rearAfterLaps - 1);
  assert.ok(createDrivers(search, 2, cfg).every((g) => rear(g).every((w) => w === 0)), 'one lap short');
  assert.ok(search.mean.some((w) => w !== 0), 'the rest is learning');

  search = round(search, 1);
  assert.ok(createDrivers(search, 3, cfg).every((g) => rear(g).some((w) => w !== 0)), 'let in');
  assert.notDeepEqual(rear(round(search, 0).mean), rear(search.mean), 'and learning too');
});
