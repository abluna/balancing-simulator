import { test } from 'node:test';
import assert from 'node:assert/strict';
import cfg from '../game/config.json' with { type: 'json' };
import { genomeLength, inputCount, sideWeights } from '../game/brain.js';
import { createProgress } from '../game/progress.js';
import { createDrivers } from '../game/evolve.js';
import { createBest } from '../game/best.js';
import { trackConfig, trackInfo } from '../game/tracks.js';

function memory() {
  const items = new Map();
  const storage = {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => items.set(k, String(v)),
    removeItem: (k) => items.delete(k),
  };
  return { items, get: () => storage };
}

const assertFresh = (state) => {
  assert.equal(state.round, 1);
  assert.equal(state.best, null);
  assert.deepEqual(state.history, []);
  assert.equal(state.genomes.length, cfg.evolve.population);
  assert.ok(state.genomes.every((g) => g.length === genomeLength(cfg)));
};

function trained(storage, config = cfg) {
  const progress = createProgress(storage, config);
  const state = progress.load();
  state.round = 12;
  state.history = [{ round: 11, score: 300 }];
  state.best = { genome: state.genomes[0], score: 300, distance: 300, lapTime: null };
  progress.save(state);
  return state;
}

test('saved progress is loaded back', () => {
  const store = memory();
  const state = trained(store.get);
  const loaded = createProgress(store.get, cfg).load();
  assert.deepEqual(loaded, { ...state, genomes: loaded.genomes });
  assert.deepEqual(createProgress(store.get, cfg).load(), loaded, 'with the same drivers each time');
});

test('start over forgets it', () => {
  const store = memory();
  trained(store.get);
  createProgress(store.get, cfg).clear();
  assertFresh(createProgress(store.get, cfg).load());
});

test('long track training, reset and lap times leave the original saves alone', () => {
  const store = memory();
  const original = trained(store.get);
  const { bestKey } = trackInfo('long');
  const progress = createProgress(store.get, trackConfig(cfg, 'long'));
  assertFresh(progress.load());
  progress.save({ ...original, round: 20 });
  assert.equal(JSON.parse(store.items.get('booster-car-drivers-long-1')).round, 20);
  assert.equal(progress.load().round, 20);
  assert.equal(JSON.parse(store.items.get('booster-car-drivers-2')).round, 12);
  progress.clear();
  assertFresh(progress.load());
  assert.deepEqual(createProgress(store.get, cfg).load().best, original.best);

  createBest(store.get, trackInfo().bestKey).offer(70);
  const best = createBest(store.get, bestKey);
  assert.equal(best.time, null);
  assert.ok(best.offer(100));
  assert.equal(createBest(store.get, bestKey).time, 100);
  assert.equal(store.items.get('booster-car-best-eight-1'), '70');
});

test('a long driver seeds watching and the next round until a valid save takes over', () => {
  const store = memory();
  const long = trackConfig(cfg, 'long');
  const { driverKey } = trackInfo('long');
  const { round, search, best } = trained(memory().get, long);
  search.mean[0] = 1;
  const seed = { round, search, best };
  const progress = createProgress(store.get, long, seed);
  assertFresh(createProgress(store.get, cfg, seed).load());
  const expected = { ...seed, history: [], genomes: createDrivers(search, round, long) };
  assert.deepEqual(progress.load(), expected);
  store.items.set(driverKey, 'not json');
  assert.deepEqual(progress.load(), expected);
  const next = { ...seed, round: round + 1, best: { ...best, score: 500 }, history: [{ round, score: 500 }] };
  progress.save(next);
  assert.deepEqual(progress.load(), { ...next, genomes: createDrivers(search, next.round, long) });
  progress.clear();
  assert.deepEqual(progress.load(), expected);
  assert.deepEqual(createProgress(() => { throw new Error('blocked'); }, long, seed).load(), expected);
  assertFresh(createProgress(store.get, long, { ...seed, search: {} }).load());
});

test('corrupt or half-written progress starts fresh', () => {
  for (const text of ['not json', '{}', 'null', '{"round":3,"search":{"mean":[1,2]}}']) {
    const store = memory();
    store.get().setItem('booster-car-drivers-2', text);
    assertFresh(createProgress(store.get, cfg).load());
  }
});

test('blocked storage never stops training', () => {
  const blocked = () => {
    throw new Error('blocked');
  };
  const progress = createProgress(blocked, cfg);
  const state = progress.load();
  assertFresh(state);
  progress.save(state);
  progress.clear();
});

test('a different network shape starts fresh', () => {
  const store = memory();
  trained(store.get);
  const config = { ...cfg, evolve: { ...cfg.evolve, hidden: 6 } };
  const state = createProgress(store.get, config).load();
  assert.equal(state.round, 1);
  assert.equal(state.genomes[0].length, genomeLength(config));
});

test('an edited track keeps the drivers but not the best', () => {
  const store = memory();
  const saved = trained(store.get);
  const config = { ...cfg, track: { ...cfg.track, width: 15 } };
  const state = createProgress(store.get, config).load();
  assert.equal(state.round, 12);
  assert.deepEqual(state.search, saved.search);
  assert.equal(state.best, null);
  assert.deepEqual(state.history, [], 'old scores are from the old track');
});

test('progress saved before there was a chart keeps training', () => {
  const store = memory();
  trained(store.get);
  const old = JSON.parse(store.items.get('booster-car-drivers-2'));
  delete old.history;
  store.items.set('booster-car-drivers-2', JSON.stringify(old));
  const state = createProgress(store.get, cfg).load();
  assert.equal(state.round, 12);
  assert.equal(state.best.score, 300);
  assert.deepEqual(state.history, []);
});

test('changed scoring or physics keeps the drivers but not the best', () => {
  const { evolve } = cfg;
  const changes = {
    speed: { evolve: { ...evolve, speedBonus: evolve.speedBonus + 1 } },
    'time limit': { evolve: { ...evolve, maxSeconds: 60 } },
    engine: { drive: { ...cfg.drive, engineForce: 900 } },
    start: { start: { ...cfg.start, z: -8 } },
  };
  for (const [name, change] of Object.entries(changes)) {
    const store = memory();
    const saved = trained(store.get);
    const state = createProgress(store.get, { ...cfg, ...change }).load();
    assert.deepEqual(state.search, saved.search, name);
    assert.equal(state.best, null, name);
  }
});

test('changed drawing or search settings keep the best', () => {
  const store = memory();
  trained(store.get);
  const config = {
    ...cfg,
    camera: { ...cfg.camera, fov: 50 },
    evolve: { ...cfg.evolve, seed: cfg.evolve.seed + 1, speeds: [1] },
  };
  assert.equal(createProgress(store.get, config).load().best.score, 300);
});

test('drivers from before the side boosters keep all they learnt', () => {
  const store = memory();
  const { search } = trained(store.get);
  const old = JSON.parse(store.items.get('booster-car-drivers-2'));
  const short = genomeLength(cfg) - sideWeights(cfg);
  for (const k of ['mean', 'variance', 'drift', 'trail']) old.search[k] = search[k].map((_, i) => i + 1).slice(0, short);
  old.shape = JSON.stringify([inputCount(cfg), short, cfg.evolve.rayAngles]);
  old.track = 'another car';
  store.items.set('booster-car-drivers-2', JSON.stringify(old));
  const state = createProgress(store.get, cfg).load();
  assert.equal(state.round, 12);
  assert.equal(state.best, null);
  assert.equal(state.search.mean.length, genomeLength(cfg));
  assert.deepEqual(state.search.mean.slice(0, short), old.search.mean);
  assert.ok(state.search.mean.slice(short).every((w) => w === 0), 'the new boosters start idle on average');
  assert.ok(state.search.variance.slice(short).every((v) => v === 1), 'and are free to be tried');
});
