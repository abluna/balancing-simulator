import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import base from '../game/config.json' with { type: 'json' };
import drivers from '../game/big-tank-drivers.json' with { type: 'json' };
import { trackConfig } from '../game/tracks.js';
import { createRound } from '../game/trainer.js';

before(() => RAPIER.init());

for (const [name, { genome, lapTime }] of Object.entries(drivers)) {
  test(`the big-tank driver finishes the ${name} track`, () => {
    const round = createRound(RAPIER, trackConfig(base, name), [genome]);
    const [runner] = round.runners;
    runner.car.tank = runner.car.fuel = base.boost.fuel * base.player.fuelFactor;
    while (!round.done) round.step();
    assert.equal(runner.stopped, 'finished');
    assert.ok(Math.abs(runner.lapTime - lapTime) < 1e-6, `lap ${runner.lapTime}`);
    round.free();
  });
}
