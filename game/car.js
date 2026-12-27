// Car physics: a Rapier box chassis on four raycast wheels, plus nine boosters:
// one under each wheel, one beside each wheel and one at the back.
// Car axes: +z forward, +y up, +x the driver's left. No rendering or DOM here.
import { obstacleBoxes, orientation, radians, roadDistance } from './track.js';

// Wheel order, used for wheels and wheel boosters: front-left, front-right, rear-left, rear-right.
export const WHEELS = [
  { side: 1, end: 1 },
  { side: -1, end: 1 },
  { side: 1, end: -1 },
  { side: -1, end: -1 },
];

export const NO_INPUT = Object.freeze({
  throttle: 0, // +1 forward, -1 brake or reverse
  steer: 0, // +1 left, -1 right
  jump: false, // all four wheel boosters
  pitch: 0, // +1 nose down, -1 nose up
  roll: 0, // +1 roll right, -1 roll left
  rear: false, // or a throttle, 0..1
  slide: 0, // side boosters: +1 pushes the car left, -1 right
  yaw: 0, // side boosters: +1 swings the nose left, -1 right
});

/** Overall width, over the wheels. */
export const carWidth = ({ wheels }) => 2 * wheels.x + wheels.width;

export function createWorld(RAPIER, cfg) {
  const world = new RAPIER.World({ x: 0, y: -cfg.gravity, z: 0 });
  world.timestep = cfg.dt;
  const { halfSize, friction } = cfg.ground;
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(halfSize, 1, halfSize).setTranslation(0, -1, 0).setFriction(friction),
  );
  world.walls = new Set(); // handles of what a driver must not touch
  for (const { kind, center, half, yaw, pitch } of cfg.track ? obstacleBoxes(cfg.track) : []) {
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
        .setTranslation(center.x, center.y, center.z)
        .setRotation(orientation(yaw, pitch))
        .setFriction(friction),
    );
    if (kind !== 'ramp') world.walls.add(collider.handle);
  }
  return world;
}

/** Throttle (0..1) of each wheel booster. `input.wheels`, if given, sets each one directly. */
export function wheelThrottles(input, tilt) {
  if (input.wheels) return input.wheels;
  return WHEELS.map(({ side, end }) => {
    // Positive means this booster lifts the side of the car that should rise.
    const want = input.pitch * -end + input.roll * side;
    if (input.jump) return want < 0 ? 1 - tilt : 1;
    return want > 0 ? tilt : 0;
  });
}

/** Throttle (0..1) of each side booster. Each one pushes the car away from its own side. */
export const sideThrottles = ({ slide, yaw }) =>
  WHEELS.map(({ side, end }) => Math.max(0, Math.min(1, -side * (slide + end * yaw))));

// Rapier collision groups, membership << 16 | filter. A ghost is in group 2 and
// only meets group 1, so it touches the track but never another ghost.
const GHOST_GROUPS = 0x00020001;

export function createCar(RAPIER, world, cfg, { ghost = false } = {}) {
  const { chassis: c, wheels: w, drive, boost } = cfg;

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(cfg.start.x, cfg.start.y, cfg.start.z)
      .setLinearDamping(c.linearDamping)
      .setAngularDamping(c.angularDamping)
      .setCanSleep(false)
      .setCcdEnabled(true),
  );
  const { x, y, z } = c.half;
  const inertia = (a, b) => (c.mass / 3) * (a * a + b * b);
  const hull = world.createCollider(
    RAPIER.ColliderDesc.cuboid(x, y, z).setMassProperties(
      c.mass,
      { x: 0, y: c.comY, z: 0 },
      { x: inertia(y, z), y: inertia(x, z), z: inertia(x, y) },
      { x: 0, y: 0, z: 0, w: 1 },
    ),
    body,
  );
  if (ghost) hull.setCollisionGroups(GHOST_GROUPS);

  const vehicle = world.createVehicleController(body);
  vehicle.indexUpAxis = 1;
  vehicle.setIndexForwardAxis = 2;
  WHEELS.forEach(({ side, end }, i) => {
    vehicle.addWheel(
      { x: side * w.x, y: w.y, z: end * w.z },
      { x: 0, y: -1, z: 0 },
      { x: -1, y: 0, z: 0 },
      w.suspensionRest,
      w.radius,
    );
    vehicle.setWheelMaxSuspensionTravel(i, w.suspensionTravel);
    vehicle.setWheelSuspensionStiffness(i, w.suspensionStiffness);
    vehicle.setWheelSuspensionCompression(i, w.suspensionCompression);
    vehicle.setWheelSuspensionRelaxation(i, w.suspensionRelaxation);
    vehicle.setWheelMaxSuspensionForce(i, w.suspensionMaxForce);
    vehicle.setWheelFrictionSlip(i, w.frictionSlip);
    vehicle.setWheelSideFrictionStiffness(i, w.sideStiffness);
  });

  const car = {
    body,
    vehicle,
    at: cfg.track && roadDistance(cfg.track, cfg.start),
    locate() {
      car.at = roadDistance(cfg.track, body.translation(), car.at);
      return car.at;
    },
    fuel: boost.fuel,
    endless: false, // if set, boosting costs no fuel
    wheelBoost: [0, 0, 0, 0],
    sideBoost: [0, 0, 0, 0],
    rearBoost: 0,

    /** Forward speed along the car's own nose, m/s. */
    speed() {
      const v = body.linvel();
      const f = rotate(body.rotation(), { x: 0, y: 0, z: 1 });
      return v.x * f.x + v.y * f.y + v.z * f.z;
    },

    grounded() {
      return WHEELS.filter((_, i) => vehicle.wheelIsInContact(i)).length;
    },

    /** Apply one step of input. Call before world.step(). */
    update(input) {
      const speed = car.speed();
      let engine = 0;
      let brake = 0;
      if (input.throttle > 0) {
        if (speed < -1) brake = drive.brake;
        else if (speed < drive.maxSpeed) engine = drive.engineForce;
      } else if (input.throttle < 0) {
        if (speed > 1) brake = drive.brake;
        else if (speed > -drive.maxReverseSpeed) engine = -drive.engineForce;
      } else {
        brake = drive.coastBrake;
      }
      const steer = (input.steer * drive.maxSteer) / (1 + Math.abs(speed) / drive.steerFadeSpeed);
      WHEELS.forEach(({ end }, i) => {
        vehicle.setWheelEngineForce(i, engine);
        vehicle.setWheelBrake(i, brake);
        vehicle.setWheelSteering(i, end > 0 ? steer : 0);
      });
      vehicle.updateVehicle(cfg.dt, undefined, ghost ? GHOST_GROUPS : undefined);
      fireBoosters(input);
    },

    /** Put the car upright and still at `spawn`, with a full tank. */
    reset(spawn = cfg.start) {
      body.setTranslation({ x: spawn.x, y: cfg.start.y, z: spawn.z }, true);
      body.setRotation(orientation(radians(spawn.heading)), true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      car.at = cfg.track && (spawn.at ?? roadDistance(cfg.track, spawn));
      car.fuel = boost.fuel;
      car.wheelBoost = [0, 0, 0, 0];
      car.sideBoost = [0, 0, 0, 0];
      car.rearBoost = 0;
    },
  };

  // Push at a point given in car axes, in a direction given in car axes.
  function push(point, dir, force) {
    const q = body.rotation();
    const p = rotate(q, point);
    const d = rotate(q, dir);
    const t = body.translation();
    const j = force * cfg.dt;
    body.applyImpulseAtPoint(
      { x: d.x * j, y: d.y * j, z: d.z * j },
      { x: t.x + p.x, y: t.y + p.y, z: t.z + p.z },
      true,
    );
  }

  function fireBoosters(input) {
    const wheels = wheelThrottles(input, boost.tilt);
    const rear = Number(input.rear);
    const sides = sideThrottles(input);
    const total = (throttles) => throttles.reduce((a, b) => a + b, 0);
    const burn = (total(wheels) * boost.wheelBurn + total(sides) * boost.sideBurn + rear * boost.rearBurn) * cfg.dt;

    // On the ground the tank refills unless a lift or rear booster is firing. The
    // side boosters draw on it all the same.
    if (total(wheels) + rear === 0 && car.grounded() >= 2) {
      car.fuel = Math.min(boost.fuel, car.fuel + boost.refill * cfg.dt);
    }
    if (burn === 0) {
      car.wheelBoost = wheels;
      car.sideBoost = sides;
      car.rearBoost = 0;
      return;
    }
    // On the last drop every booster gets the same share of what is left.
    const share = car.endless ? 1 : Math.min(1, car.fuel / burn);
    if (!car.endless) car.fuel = Math.max(0, car.fuel - burn);
    car.wheelBoost = wheels.map((u) => u * share);
    car.sideBoost = sides.map((u) => u * share);
    car.rearBoost = rear * share;

    // Boosters act level with the centre of mass, so the rear one does not pitch the
    // car and the side ones do not roll it.
    WHEELS.forEach(({ side, end }, i) => {
      if (car.wheelBoost[i] === 0) return;
      push({ x: side * w.x, y: c.comY, z: end * w.z }, { x: 0, y: 1, z: 0 }, boost.wheelThrust * car.wheelBoost[i]);
    });
    WHEELS.forEach(({ side, end }, i) => {
      if (car.sideBoost[i] === 0) return;
      push({ x: side * w.x, y: c.comY, z: end * w.z }, { x: -side, y: 0, z: 0 }, boost.sideThrust * car.sideBoost[i]);
    });
    if (car.rearBoost > 0) {
      push({ x: 0, y: c.comY, z: -z }, { x: 0, y: 0, z: 1 }, boost.rearThrust * car.rearBoost);
    }
  }

  return car;
}

/** Rotate vector v by unit quaternion q. */
export function rotate(q, v) {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}
