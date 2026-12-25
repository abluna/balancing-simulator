import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from '../game/config.json' with { type: 'json' };
import { createWorld, createCar, NO_INPUT } from '../game/car.js';
import { createRace } from '../game/race.js';
import { obstacleBoxes, pointAt, radians } from '../game/track.js';
import { rayHit, inputCount, genomeLength, sense, think, coordinate, rearWeights } from '../game/brain.js';

before(() => RAPIER.init());

const boxes = obstacleBoxes(cfg.track);
const at = (s, offset) => pointAt(cfg.track, s, offset);
const wall = at(123, -3.5);
const approach = { x: wall.x - 14 * Math.sin(radians(wall.heading)),
  z: wall.z - 14 * Math.cos(radians(wall.heading)), heading: wall.heading };

function settled(spawn) {
  const world = createWorld(RAPIER, cfg);
  const car = createCar(RAPIER, world, cfg);
  car.reset(spawn);
  for (let i = 0; i < 90; i++) {
    car.update(NO_INPUT);
    world.step();
  }
  return car;
}

test('a ray reports the wall ahead', () => {
  const d = rayHit(boxes, approach, radians(wall.heading), 40).distance;
  assert.ok(Math.abs(d - 13.7) < 1e-6, `${d}`);
});

test('a ray finds the barrier to the side, and nothing beyond its range', () => {
  assert.ok(Math.abs(rayHit(boxes, { x: 0, z: 10 }, Math.PI / 2, 40).distance - 6.75) < 0.05);
  assert.equal(rayHit(boxes, { x: 0, z: 0 }, 0, 10).distance, 10);
});

test('the network is sized from the config', () => {
  assert.equal(inputCount(cfg), 31);
  assert.equal(genomeLength(cfg), 397);
});

test('a genome of zeroes does nothing', () => {
  const genome = new Array(genomeLength(cfg)).fill(0);
  assert.deepEqual(think(genome, new Array(inputCount(cfg)).fill(1), cfg), { ...NO_INPUT, rear: 0, wheels: [0, 0, 0, 0] });
});

test('output biases press the pedals', () => {
  const genome = new Array(genomeLength(cfg)).fill(0);
  for (const i of [330, 341, 352, 363, 396]) genome[i] = 5;
  const out = think(genome, new Array(inputCount(cfg)).fill(0), cfg);
  assert.equal(out.throttle, 1);
  assert.ok(out.steer > 0.99);
  assert.equal(out.rear, 1);
  assert.deepEqual(out.wheels, [1, 0, 0, 1], 'each booster has its own output');
});

test('the car senses its road', () => {
  const race = createRace(cfg.track, cfg.start);
  const inputs = sense(settled(cfg.start), cfg, race);
  assert.equal(inputs.length, 31);
  assert.ok(inputs.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.5), `${inputs}`);
  assert.equal(inputs[9], 0, 'nothing to jump in range');
  assert.ok(inputs[13] > 0.9, 'the road runs straight ahead');
  const atGap = sense(settled({ x: 0, z: 54, heading: 0 }), cfg, race);
  assert.equal(atGap[9], 1);
});

test('a ray reports how tall the thing it hits is', () => {
  const tall = rayHit(boxes, approach, radians(wall.heading), 40);
  assert.equal(tall.top, 2);
  assert.ok(Math.abs(tall.distance - 13.7) < 1e-6);
  assert.equal(rayHit(boxes, at(375), -Math.PI / 2, 40).top, 1.2, 'the wall to jump');
  assert.equal(rayHit(boxes, { x: 0, z: 10 }, Math.PI / 2, 40).top, 1, 'a barrier');
  assert.deepEqual(rayHit(boxes, { x: 0, z: 0 }, 0, 10), { distance: 10, top: 0 });
});

test('the driver feels its height, and whether it is rising', () => {
  const car = settled(cfg.start);
  const resting = sense(car, cfg);
  assert.ok(resting[16] > 0.15 && resting[16] < 0.5, `${resting[16]}`);
  assert.ok(Math.abs(resting[17]) < 0.05);
  car.body.setTranslation({ x: 0, y: 4, z: -6 }, true);
  car.body.setLinvel({ x: 0, y: 5, z: 0 }, true);
  const flying = sense(car, cfg);
  assert.ok(Math.abs(flying[16] - 4 / 3) < 1e-6);
  assert.ok(Math.abs(flying[17] - 0.5) < 1e-6);
});

test('each ray carries the height of what it sees', () => {
  const inputs = sense(settled(approach), cfg);
  const ahead = cfg.evolve.rayAngles.indexOf(0);
  assert.equal(inputs[22 + ahead], 1, 'a 2 m wall');
});

test('the driver knows how near a wall it must jump is', () => {
  const jump = (d) => sense(settled(at(390 - d)), cfg)[9];
  assert.ok(Math.abs(jump(20) - 0.5) < 0.02, `${jump(20)}`); // 20 of 40 m away
  assert.equal(jump(44), 0, 'too far off');
  assert.equal(sense(settled(approach), cfg)[9], 0, 'a half wall can be passed');
});

test('the driver feels which way it is tilted and turning over', () => {
  const car = settled(cfg.start);
  assert.ok(sense(car, cfg).slice(18, 22).every((v) => Math.abs(v) < 0.05));
  car.body.setRotation({ x: Math.sin(-0.1), y: 0, z: 0, w: Math.cos(0.1) }, true); // nose up
  car.body.setAngvel({ x: -1, y: 0, z: 0 }, true);
  const tipped = sense(car, cfg);
  assert.ok(tipped[18] > 0.3, `${tipped[18]}`);
  assert.ok(Math.abs(tipped[19]) < 1e-6);
  assert.ok(Math.abs(tipped[20] + 0.5) < 1e-6);
});

test('the search moves the boosters together, and can still set each alone', () => {
  const n = genomeLength(cfg);
  const biases = [363, 374, 385, 396];
  const from = (values) => {
    const point = new Array(n).fill(0);
    biases.forEach((i, k) => (point[i] = values[k]));
    const genome = coordinate(point, cfg);
    return biases.map((i) => genome[i]);
  };
  assert.deepEqual(from([1, 0, 0, 0]), [1, 1, 1, 1]);
  const t = 1 / cfg.evolve.boosterTrim;
  const alone = from([0.25, 0.25 * t, 0.25 * t, 0.25 * t]);
  [1, 0, 0, 0].forEach((want, i) => assert.ok(Math.abs(alone[i] - want) < 1e-9, `${alone}`));
});

test('a rear booster with no weights stays off, and a slight wish does not fire it', () => {
  const fire = (bias) => {
    const genome = new Array(genomeLength(cfg)).fill(0);
    genome[rearWeights(cfg)[1] - 1] = bias;
    return think(genome, new Array(inputCount(cfg)).fill(0), cfg).rear;
  };
  assert.equal(fire(0), 0);
  assert.equal(fire(0.3), 0);
  assert.equal(fire(5), 1);
});
