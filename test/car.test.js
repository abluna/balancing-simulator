import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from '../game/config.json' with { type: 'json' };
import { createWorld, createCar, rotate, wheelThrottles, sideThrottles, NO_INPUT } from '../game/car.js';
import { readInput, isShortcut, takesWheel } from '../game/input.js';

before(() => RAPIER.init());

// Handling is tested on open ground; track.test.js covers the track.
const openGround = { ...cfg, track: null };

// A car that has settled on its wheels.
function setup() {
  const world = createWorld(RAPIER, openGround);
  const car = createCar(RAPIER, world, cfg);
  run(world, car, {}, 2);
  return { world, car };
}

function run(world, car, input, seconds) {
  for (let i = 0; i < Math.round(seconds / cfg.dt); i++) {
    car.update({ ...NO_INPUT, ...input });
    world.step();
  }
}

const up = (car) => rotate(car.body.rotation(), { x: 0, y: 1, z: 0 });
const forward = (car) => rotate(car.body.rotation(), { x: 0, y: 0, z: 1 });

test('rests level on all four wheels', () => {
  const { car } = setup();
  assert.equal(car.grounded(), 4);
  assert.ok(up(car).y > 0.999);
  assert.ok(Math.abs(car.speed()) < 0.05);
});

test('drives forward, then brakes and reverses', () => {
  const { world, car } = setup();
  run(world, car, { throttle: 1 }, 3);
  assert.ok(car.speed() > 10, `speed ${car.speed()}`);
  assert.ok(car.body.translation().z > 10);
  run(world, car, { throttle: -1 }, 5);
  assert.ok(car.speed() < -3, `speed ${car.speed()}`);
});

test('steering left turns towards +x', () => {
  const { world, car } = setup();
  run(world, car, { throttle: 1, steer: 1 }, 1.5);
  assert.ok(forward(car).x > 0.2);
  assert.ok(up(car).y > 0.9);
});

test('jump lifts the car level and burns fuel', () => {
  const { world, car } = setup();
  const y = car.body.translation().y;
  run(world, car, { jump: true }, 1);
  assert.ok(car.body.translation().y > y + 1);
  assert.ok(up(car).y > 0.99);
  assert.ok(car.fuel < cfg.boost.fuel);
});

test('rear booster speeds the car up without the engine', () => {
  const { world, car } = setup();
  run(world, car, { rear: true }, 1);
  assert.ok(car.speed() > 4, `speed ${car.speed()}`);
  assert.ok(up(car).y > 0.99);
});

test('arrow tilts go the right way in the air', () => {
  for (const [input, check] of [
    [{ pitch: 1 }, (car) => forward(car).y < -0.1],
    [{ pitch: -1 }, (car) => forward(car).y > 0.1],
    // Rolling right drops the right (-x) side, so the car's up leans to -x.
    [{ roll: 1 }, (car) => up(car).x < -0.1],
    [{ roll: -1 }, (car) => up(car).x > 0.1],
  ]) {
    const { world, car } = setup();
    car.body.setTranslation({ x: 0, y: 20, z: 0 }, true);
    run(world, car, input, 0.4);
    assert.ok(check(car), JSON.stringify(input));
  }
});

test('side boosters slide a flying car sideways without tipping or turning it', () => {
  for (const slide of [1, -1]) {
    const { world, car } = setup();
    car.body.setTranslation({ x: 0, y: 20, z: 0 }, true);
    run(world, car, { slide }, 0.5);
    assert.ok(car.body.linvel().x * slide > 3, `${car.body.linvel().x}`);
    assert.ok(up(car).y > 0.999);
    assert.ok(Math.abs(forward(car).x) < 0.01);
    assert.ok(car.fuel < cfg.boost.fuel);
  }
});

test('side boosters swing the nose of a flying car, without pushing it anywhere', () => {
  const { world, car } = setup();
  car.body.setTranslation({ x: 0, y: 20, z: 0 }, true);
  run(world, car, { yaw: 1 }, 0.4);
  assert.ok(forward(car).x > 0.1, 'nose to the left');
  assert.ok(Math.abs(car.body.linvel().x) < 0.5);
});

test('each side booster pushes away from its own side', () => {
  const sides = (input) => sideThrottles({ ...NO_INPUT, ...input }).map((u) => u + 0); // no -0
  assert.deepEqual(sides({}), [0, 0, 0, 0]);
  assert.deepEqual(sides({ slide: 1 }), [0, 1, 0, 1], 'left: the right-hand pair');
  assert.deepEqual(sides({ yaw: 1 }), [0, 1, 1, 0]);
  assert.deepEqual(sides({ slide: 1, yaw: 1 }), [0, 1, 0, 0], 'never above full');
});

test('tilt still steers the car while jumping', () => {
  assert.deepEqual(wheelThrottles({ ...NO_INPUT, jump: true, pitch: 1 }, 0.25), [0.75, 0.75, 1, 1]);
  assert.deepEqual(wheelThrottles({ ...NO_INPUT, roll: -1 }, 0.25), [0, 0.25, 0, 0.25]);
});

test('empty tank stops the boosters; it refills only on the ground', () => {
  const { world, car } = setup();
  run(world, car, { jump: true }, 6);
  car.fuel = 0;
  car.body.setTranslation({ x: 0, y: 30, z: 0 }, true);
  car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  run(world, car, { jump: true, rear: true, slide: 1 }, 0.5);
  assert.deepEqual(car.wheelBoost, [0, 0, 0, 0]);
  assert.equal(car.rearBoost, 0);
  assert.deepEqual(car.sideBoost, [0, 0, 0, 0]);
  assert.ok(car.body.linvel().y < -4);
  run(world, car, {}, 0.5);
  assert.equal(car.fuel, 0);
  car.reset();
  car.fuel = 0;
  run(world, car, {}, 3);
  assert.ok(car.fuel > 50);
});

test('keys map to car input', () => {
  const input = readInput(new Set(['KeyW', 'KeyD', 'KeyQ', 'Space', 'ArrowLeft', 'ShiftRight']));
  assert.deepEqual(input, { throttle: 1, steer: -1, jump: true, pitch: 0, roll: -1, slide: 1, yaw: 0, rear: true });
  assert.equal(readInput(new Set(['KeyE'])).slide, -1);
});


test('browser shortcuts are not game keys', () => {
  assert.ok(isShortcut({ metaKey: true }));
  assert.ok(isShortcut({ ctrlKey: true }));
  assert.ok(isShortcut({ altKey: true }));
  assert.ok(!isShortcut({ shiftKey: true }));
});

test('ghost cars pass through each other and drive as they would alone', () => {
  const drive = (parked) => {
    const world = createWorld(RAPIER, openGround);
    const car = createCar(RAPIER, world, cfg, { ghost: true });
    const other = parked ? createCar(RAPIER, world, cfg, { ghost: true }) : null;
    other?.reset({ x: 0, z: 6, heading: 0 });
    for (let i = 0; i < 180; i++) {
      car.update({ ...NO_INPUT, throttle: 1 });
      other?.update(NO_INPUT);
      world.step();
    }
    return { end: car.body.translation(), parked: other && other.body.translation() };
  };
  const alone = drive(false);
  const together = drive(true);
  for (const k of ['x', 'y', 'z']) assert.ok(Math.abs(alone.end[k] - together.end[k]) < 1e-6, k);
  assert.ok(together.end.z > 12);
  assert.ok(Math.abs(together.parked.z - 6) < 0.01);
});

test('driving keys take the wheel from the evolved driver, Shift alone does not', () => {
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ArrowUp', 'KeyR', 'Enter']) assert.ok(takesWheel(code), code);
  assert.ok(!takesWheel('ShiftLeft'));
  assert.ok(!takesWheel('ShiftRight'));
});

test('each wheel booster can be given its own throttle', () => {
  const wheels = [0.2, 0, 1, 0.7];
  assert.deepEqual(wheelThrottles({ ...NO_INPUT, wheels }, 0.25), wheels);
});

test('the rear booster can run at part throttle', () => {
  const after = (rear) => {
    const world = createWorld(RAPIER, cfg);
    const car = createCar(RAPIER, world, cfg);
    car.reset();
    car.update({ ...NO_INPUT, rear });
    return { fuel: car.fuel, boost: car.rearBoost };
  };
  assert.equal(after(0.5).boost, 0.5);
  assert.ok(Math.abs(cfg.boost.fuel - after(0.5).fuel - (cfg.boost.fuel - after(1).fuel) / 2) < 1e-9);
  assert.deepEqual(after(true), after(1), 'a key press is full throttle');
});

test('the tank refills on the ground while only side boosters fire', () => {
  const { world, car } = setup();
  car.fuel = 0;
  run(world, car, { slide: 1 }, 1);
  assert.deepEqual(car.sideBoost, [0, 1, 0, 1], 'and they keep firing');
  assert.ok(car.fuel > 10, `fuel ${car.fuel}`);
});

test('the tank does not refill while the rear booster fires', () => {
  const { world, car } = setup();
  car.fuel = 10;
  run(world, car, { rear: true }, 0.25);
  assert.ok(car.fuel < 10, `fuel ${car.fuel}`);
});

test('a car with a bigger tank boosts for longer, and refills to its own size', () => {
  const { world, car } = setup();
  car.tank = 5 * cfg.boost.fuel;
  car.reset();
  assert.equal(car.fuel, car.tank);
  run(world, car, { rear: true }, 8); // more than a normal tank lasts
  assert.equal(car.rearBoost, 1);
  assert.ok(car.fuel < car.tank - cfg.boost.fuel);
  car.reset();
  car.fuel -= 10;
  run(world, car, {}, 2);
  assert.equal(car.fuel, car.tank);
});
