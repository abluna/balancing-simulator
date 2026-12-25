import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from './config.json' with { type: 'json' };
import { createWorld, createCar, rotate, WHEELS } from './car.js';
import { obstacleBoxes, roadEdges, radians } from './track.js';
import { createRace, inHazard, formatTime } from './race.js';
import { readInput } from './input.js';

const DRIVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'Enter', 'Space', 'ShiftLeft', 'ShiftRight',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

async function main() {
  await RAPIER.init();
  const world = createWorld(RAPIER, cfg);
  const car = createCar(RAPIER, world, cfg);
  const race = createRace(cfg.track, cfg.start);
  const bestKey = 'booster-car-best';
  let best = Number(localStorage.getItem(bestKey)) || null;

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fc4e8);
  scene.fog = new THREE.Fog(0x8fc4e8, 80, 350);
  const camera = new THREE.PerspectiveCamera(cfg.camera.fov, 1, 0.1, 1000);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x4a5a3a, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15 });
  sun.shadow.mapSize.set(1024, 1024);
  sun.castShadow = true;
  scene.add(sun, sun.target);

  const size = cfg.ground.halfSize * 2;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshLambertMaterial({ color: 0x5d7a4a }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  const grid = new THREE.GridHelper(size, size / 5, 0xd8e0c8, 0x84996f);
  grid.position.y = 0.01;
  scene.add(ground, grid);

  const gates = buildTrack(scene);
  const { group, wheels, wheelFlames, rearFlame } = buildCarModel();
  scene.add(group);

  const keys = new Set();
  addEventListener('keydown', (e) => {
    if (!DRIVE_KEYS.has(e.code)) return;
    e.preventDefault();
    if (e.code === 'KeyR' && !e.repeat) respawn();
    if (e.code === 'Enter' && !e.repeat) restart();
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  resize();

  const speedText = document.getElementById('speed');
  const fuelBar = document.querySelector('#fuel div');
  const heading = new THREE.Vector3(0, 0, 1);
  const eye = new THREE.Vector3(0, cfg.camera.height, -cfg.camera.distance);
  const target = new THREE.Vector3();
  const timeText = document.getElementById('time');
  const checkpointText = document.getElementById('checkpoint');
  const bestText = document.getElementById('best');
  const finishBox = document.getElementById('finish');

  // Put the car back and jump the camera behind it.
  function respawn() {
    const spawn = race.spawn();
    car.reset(spawn);
    heading.set(Math.sin(radians(spawn.heading)), 0, Math.cos(radians(spawn.heading)));
    eye.set(spawn.x, cfg.start.y + cfg.camera.height, spawn.z).addScaledVector(heading, -cfg.camera.distance);
  }

  function restart() {
    race.restart();
    finishBox.hidden = true;
    respawn();
  }

  function step(input) {
    const before = { ...car.body.translation() };
    car.update(input);
    world.step();
    const after = car.body.translation();
    const wasFinished = race.finished;
    race.update(before, after, cfg.dt, input.throttle !== 0 || input.jump || input.rear);
    if (race.finished && !wasFinished) finish();
    if (after.y < cfg.fallLimit || inHazard(cfg.track.hazards, after)) respawn();
  }

  function finish() {
    const record = best === null || race.time < best;
    if (record) {
      best = race.time;
      localStorage.setItem(bestKey, best);
    }
    finishBox.textContent = `Finished in ${formatTime(race.time)}${record ? ', a new best' : ''}. Press Enter to race again.`;
    finishBox.hidden = false;
  }

  function showRace() {
    const total = cfg.track.checkpoints.length;
    timeText.textContent = formatTime(race.time);
    checkpointText.textContent = `${race.next} / ${total}`;
    bestText.textContent = best === null ? '-' : formatTime(best);
    gates.forEach((material, i) => material.color.set(i === race.next ? 0xffd23f : 0xe8ecf2));
  }

  respawn();
  let last = performance.now();
  let pending = 0;

  function frame(now) {
    const elapsed = Math.min((now - last) / 1000, 0.1);
    last = now;
    pending += elapsed;
    const input = readInput(keys);
    while (pending >= cfg.dt) {
      step(input);
      pending -= cfg.dt;
    }
    sync();
    showRace();
    follow(elapsed);
    renderer.render(scene, camera);
    speedText.textContent = Math.round(Math.abs(car.speed()) * 3.6);
    fuelBar.style.width = `${(100 * car.fuel) / cfg.boost.fuel}%`;
    requestAnimationFrame(frame);
  }

  function sync() {
    group.position.copy(car.body.translation());
    group.quaternion.copy(car.body.rotation());
    wheels.forEach((wheel, i) => {
      const length = car.vehicle.wheelSuspensionLength(i) ?? cfg.wheels.suspensionRest;
      wheel.position.y = cfg.wheels.y - length;
      wheel.rotation.y = car.vehicle.wheelSteering(i) ?? 0;
      wheel.children[0].rotation.x = car.vehicle.wheelRotation(i) ?? 0;
      showFlame(wheelFlames[i], car.wheelBoost[i]);
    });
    showFlame(rearFlame, car.rearBoost);
  }

  // Chase camera: stays behind the car's heading but level with the world.
  function follow(elapsed) {
    const p = car.body.translation();
    const f = rotate(car.body.rotation(), { x: 0, y: 0, z: 1 });
    const flat = Math.hypot(f.x, f.z);
    // While the nose points nearly straight up or down, keep the old heading.
    if (flat > 0.3) heading.set(f.x / flat, 0, f.z / flat);
    target.set(p.x, p.y, p.z).addScaledVector(heading, -cfg.camera.distance);
    target.y = Math.max(p.y + cfg.camera.height, 1);
    eye.lerp(target, 1 - Math.exp(-cfg.camera.stiffness * elapsed));
    camera.position.copy(eye);
    camera.lookAt(p.x, p.y + cfg.camera.lookHeight, p.z);
    sun.position.set(p.x + 20, p.y + 40, p.z + 10);
    sun.target.position.set(p.x, p.y, p.z);
  }

  requestAnimationFrame(frame);
}

// Road, obstacles, hazards and checkpoint gates. Returns the gates' materials.
function buildTrack(scene) {
  const { track } = cfg;
  const add = (geometry, material) => {
    const m = new THREE.Mesh(geometry, material);
    scene.add(m);
    return m;
  };
  const lambert = (color) => new THREE.MeshLambertMaterial({ color });

  const [outer, inner] = roadEdges(track);
  const vertices = outer.flatMap((a, i) => {
    const j = (i + 1) % outer.length;
    return [a, inner[i], outer[j], outer[j], inner[i], inner[j]].flatMap((p) => [p.x, 0.02, p.z]);
  });
  const road = new THREE.BufferGeometry();
  road.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  road.computeVertexNormals();
  add(road, new THREE.MeshLambertMaterial({ color: 0x4a4e57, side: THREE.DoubleSide })).receiveShadow = true;

  const colors = { ramp: 0xb9a27a, wall: 0xc9603a, barrier: 0xd6d8dc };
  for (const { kind, center, half, yaw, pitch } of obstacleBoxes(track)) {
    const box = add(new THREE.BoxGeometry(half.x * 2, half.y * 2, half.z * 2), lambert(colors[kind]));
    box.position.copy(center);
    box.rotation.set(pitch, yaw, 0, 'YXZ');
    box.castShadow = true;
    box.receiveShadow = true;
  }

  for (const h of track.hazards) {
    const pool = add(new THREE.PlaneGeometry(h.width, h.z1 - h.z0), new THREE.MeshBasicMaterial({ color: 0xff5a1f }));
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(h.x, 0.04, (h.z0 + h.z1) / 2);
  }

  return track.checkpoints.map((gate) => {
    const material = lambert(0xe8ecf2);
    const group = new THREE.Group();
    const half = track.width / 2;
    for (const [w, h, x, y] of [[0.4, 6, -half, 3], [0.4, 6, half, 3], [track.width, 0.6, 0, 6]]) {
      const part = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), material);
      part.position.set(x, y, 0);
      group.add(part);
    }
    group.position.set(gate.x, 0, gate.z);
    group.rotation.y = radians(gate.heading);
    scene.add(group);
    return material;
  });
}

function showFlame(flame, amount) {
  flame.visible = amount > 0;
  flame.scale.setScalar(0.5 + amount * (0.5 + Math.random() * 0.2));
}

function buildCarModel() {
  const { chassis: c, wheels: w } = cfg;
  const group = new THREE.Group();

  const mesh = (geometry, color, parent = group) => {
    const m = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  // A flame pointing down its own -y, with its wide end at the origin.
  const flame = (length, radius) => {
    const geometry = new THREE.ConeGeometry(radius, length, 12).rotateX(Math.PI).translate(0, -length / 2, 0);
    const m = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0xffb02e }));
    m.visible = false;
    group.add(m);
    return m;
  };

  mesh(new THREE.BoxGeometry(c.half.x * 2, c.half.y * 2, c.half.z * 2), 0xd9412b);
  mesh(new THREE.BoxGeometry(c.half.x * 1.6, 0.45, c.half.z), 0x26303f).position.set(0, c.half.y + 0.22, -0.3);

  const tyre = new THREE.CylinderGeometry(w.radius, w.radius, w.width, 20).rotateZ(Math.PI / 2);
  const wheels = WHEELS.map(({ side, end }) => {
    const hub = new THREE.Group(); // steers
    hub.position.set(side * w.x, w.y - w.suspensionRest, end * w.z);
    const spin = new THREE.Group(); // rolls
    hub.add(spin);
    mesh(tyre, 0x1b1b1f, spin);
    mesh(new THREE.BoxGeometry(w.width + 0.02, w.radius * 1.4, 0.1), 0xc8ccd2, spin);
    group.add(hub);
    return hub;
  });

  // Wheel boosters sit just inboard of each wheel, towards the middle of the car.
  const nozzle = new THREE.CylinderGeometry(0.14, 0.2, 0.3, 12);
  const wheelFlames = WHEELS.map(({ side, end }) => {
    const x = side * (c.half.x - 0.22);
    const z = end * (w.z - w.radius - 0.25);
    mesh(nozzle, 0x8a919c).position.set(x, -c.half.y - 0.05, z);
    const f = flame(0.9, 0.18);
    f.position.set(x, -c.half.y - 0.2, z);
    return f;
  });

  mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.4, 14).rotateX(Math.PI / 2), 0x8a919c).position.set(0, 0, -c.half.z - 0.15);
  const rearFlame = flame(1.6, 0.26);
  rearFlame.geometry.rotateX(Math.PI / 2);
  rearFlame.position.set(0, 0, -c.half.z - 0.35);

  return { group, wheels, wheelFlames, rearFlame };
}

main().catch((err) => {
  const box = document.getElementById('error');
  box.textContent = `The game could not start: ${err.message}`;
  box.hidden = false;
  console.error(err);
});
