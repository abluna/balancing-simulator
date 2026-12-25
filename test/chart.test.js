import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plot, nearest } from '../game/chart.js';

const history = [{ round: 5, score: 100 }, { round: 6, score: 200 }, { round: 7, score: 400 }];

test('scores are plotted from zero, first round on the left and last on the right', () => {
  const { points, top } = plot(history, 200, 100);
  assert.equal(top, 400);
  assert.deepEqual(points, [[0, 75], [100, 50], [200, 0]]);
});

test('no rounds or one round still plots', () => {
  assert.deepEqual(plot([], 200, 100).points, []);
  assert.deepEqual(plot([{ round: 1, score: 0 }], 200, 100).points, [[0, 100]]);
});

test('hovering picks the closest round', () => {
  const { points } = plot(history, 200, 100);
  assert.equal(nearest(points, 0), 0);
  assert.equal(nearest(points, 140), 1);
  assert.equal(nearest(points, 999), 2);
});
