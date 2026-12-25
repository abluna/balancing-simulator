import { test } from 'node:test';
import assert from 'node:assert/strict';
import { motion } from '../game/readout.js';

test('the turn follows the steering, positive being left', () => {
  assert.equal(motion({ steer: 0.6 }, 0).turn, 'left');
  assert.equal(motion({ steer: -0.6 }, 0).turn, 'right');
  assert.equal(motion({ steer: 0.05 }, 0).turn, 'straight');
});

test('the pace follows how the speed is changing', () => {
  assert.equal(motion({ steer: 0 }, 3).pace, 'speeding up');
  assert.equal(motion({ steer: 0 }, -3).pace, 'slowing down');
  assert.equal(motion({ steer: 0 }, 0.2).pace, 'steady');
});
