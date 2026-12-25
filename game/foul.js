// What ends a driver's run on the spot, in training and when watching. No DOM here.
import { rotate } from './car.js';
import { needsRespawn } from './race.js';
import { offRoad } from './track.js';

const MARGIN = 0.05; // m; this close is touching

/** True if any of the car, wheels included, is up against a wall or barrier. */
function touchingWall(RAPIER, world, car, { wheels, chassis }) {
  const q = car.body.rotation();
  const p = car.body.translation();
  const bottom = wheels.y - wheels.suspensionRest / 2 - wheels.radius;
  const middle = (chassis.half.y + bottom) / 2;
  const offset = rotate(q, { x: 0, y: middle, z: 0 });
  const shape = new RAPIER.Cuboid(
    wheels.x + wheels.width / 2 + MARGIN,
    (chassis.half.y - bottom) / 2 + MARGIN,
    chassis.half.z + MARGIN,
  );
  const centre = { x: p.x + offset.x, y: p.y + offset.y, z: p.z + offset.z };
  const hit = world.intersectionWithShape(centre, q, shape, undefined, undefined, undefined, undefined, (c) =>
    world.walls.has(c.handle),
  );
  return hit !== null;
}

/** Why the car is out: 'hit', 'off', 'flipped' or null. */
export function foul(RAPIER, world, car, cfg) {
  if (touchingWall(RAPIER, world, car, cfg)) return 'hit';
  const p = car.body.translation();
  // Height is ignored: being over the grass is leaving the track too.
  if (needsRespawn(cfg, p) || offRoad(cfg.track, { x: p.x, y: 0, z: p.z })) return 'off';
  return rotate(car.body.rotation(), { x: 0, y: 1, z: 0 }).y < 0.2 ? 'flipped' : null;
}
