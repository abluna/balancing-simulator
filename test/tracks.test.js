import { test } from 'node:test';
import assert from 'node:assert/strict';
import base from '../game/config.json' with { type: 'json' };
import { trackConfig, trackInfo } from '../game/tracks.js';
import { lapLength } from '../game/track.js';

test('switching leaves the original config byte-for-byte intact', () => {
  const original = JSON.stringify(base);
  const long = trackConfig(base, 'long');
  assert.equal(long.track.radius, 86);
  assert.ok(Math.abs(lapLength(long.track) - 1150) < 5);
  assert.equal(long.track.width, 14);
  assert.equal(long.track.crossingZ, base.track.crossingZ);
  assert.deepEqual(long.start, base.start);
  assert.equal(long.render.gateHeight, base.render.gateHeight);
  for (const key of ['forestSize', 'treeClusters', 'shadowExtent']) assert.ok(long.render[key] > base.render[key]);
  for (const name of [null, 'original', 'unknown']) {
    assert.equal(JSON.stringify(trackConfig(base, name)), original);
    assert.deepEqual(trackInfo(name), trackInfo());
  }
});

test('the switch stays on the page and the game and training links keep the track', async () => {
  try {
    for (const [page, other] of [['index.html', 'train.html'], ['train.html', 'index.html']]) {
      for (const query of ['', '?track=long']) {
        globalThis.location = new URL('http://localhost/game/' + page + query);
        const link = new URL(other, location);
        const elements = { track: {}, switch: {}, 'other-page': link };
        globalThis.document = { getElementById: id => elements[id] };
        const { default: cfg, setupTrack, bestKey } = await import('../game/config.js?' + page + query);
        await setupTrack();
        assert.equal(cfg.track.radius, query ? 86 : 63);
        assert.equal(bestKey, query ? 'booster-car-best-long-1' : 'booster-car-best-eight-1');
        assert.equal(elements.track.textContent, query ? 'Long track' : 'Original track');
        assert.equal(link.search, query);
        elements.switch.onclick();
        assert.equal(location.pathname, '/game/' + page);
        assert.equal(location.search, query ? '' : '?track=long');
      }
    }
  } finally {
    delete globalThis.location;
    delete globalThis.document;
  }
});
