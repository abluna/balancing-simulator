import { test } from 'node:test';
import assert from 'node:assert/strict';
import cfg from '../game/config.json' with { type: 'json' };
import { roadDistance } from '../game/track.js';
import { createRun } from '../game/run.js';

const going = { out: null, finished: false };

// Drives up the first straight with z given by `at(seconds)`; why and when it ended.
function drive(at) {
  const run = createRun(cfg, cfg.start);
  for (let step = 1; ; step++) {
    const time = step * cfg.dt;
    const why = run.update(roadDistance(cfg.track, { x: 0, z: at(time) }), time, going);
    if (why) return { why, time, distance: run.distance };
  }
}

test('a creeping car runs until time is up', () => {
  const { why, time } = drive((t) => cfg.start.z + 0.5 * t);
  assert.equal(why, 'timeout');
  assert.ok(Math.abs(time - cfg.evolve.maxSeconds) < cfg.dt);
});

test('a car rocking to and fro is stuck, however fast it moves', () => {
  const { why, time } = drive((t) => cfg.start.z + 0.9 * Math.sin(8 * t));
  assert.equal(why, 'stalled');
  assert.ok(Math.abs(time - cfg.evolve.stallSeconds) < cfg.dt);
});

test('a foul outranks a finish, and its step counts for nothing', () => {
  const run = createRun(cfg, cfg.start);
  assert.equal(run.update(roadDistance(cfg.track, { x: 0, z: 0 }), 1, { out: 'hit', finished: true }), 'hit');
  assert.equal(run.distance, 0);
  assert.equal(createRun(cfg, cfg.start).update(roadDistance(cfg.track, { x: 0, z: 0 }), 1, { out: null, finished: true }), 'finished');
});
