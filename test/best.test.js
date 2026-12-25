import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBest } from '../game/best.js';

test('only a faster lap replaces the saved best', () => {
  const saved = new Map();
  const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)) };
  const best = createBest(() => storage, 'k');
  assert.equal(best.time, null);
  assert.ok(best.offer(50));
  assert.ok(!best.offer(60));
  assert.equal(createBest(() => storage, 'k').time, 50);
});

test('blocked or full storage does not stop the game', () => {
  const fail = () => { throw new Error('blocked'); };
  for (const getStorage of [fail, () => ({ getItem: fail, setItem: fail })]) {
    const best = createBest(getStorage, 'k');
    assert.equal(best.time, null);
    assert.ok(best.offer(50));
    assert.equal(best.time, 50);
  }
});
