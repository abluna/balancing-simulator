import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import base from '../game/config.json' with { type: 'json' };
import shipped from '../game/long-driver.json' with { type: 'json' };
import { trackConfig } from '../game/tracks.js';
import { createRound } from '../game/trainer.js';
import { createProgress } from '../game/progress.js';

before(() => RAPIER.init());

test('the shipped driver is what an empty save starts from, and it finishes the long track', () => {
  const cfg = trackConfig(base, 'long');
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const { best } = createProgress(() => storage, cfg, shipped).load();
  assert.deepEqual(best.genome, shipped.best.genome);
  const round = createRound(RAPIER, cfg, [best.genome]);
  while (!round.done) round.step();
  const [runner] = round.runners;
  assert.equal(runner.stopped, 'finished');
  assert.ok(Math.abs(runner.lapTime - shipped.best.lapTime) < 1e-6, `lap ${runner.lapTime}`);
  round.free();
});
