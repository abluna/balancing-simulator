import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from './config.json' with { type: 'json' };
import { createWorld, createCar, rotate } from './car.js';
import { roadEdges } from './track.js';
import { fitCamera, drag } from './view.js';
import { createBest } from './best.js';
import { createRace, needsRespawn, formatTime } from './race.js';
import { readInput, isShortcut } from './input.js';
import { sense, think } from './brain.js';
import { createProgress } from './progress.js';

import { buildCircuit } from './circuit.js';
import { buildCarModel, showFlame } from './model.js';

const DRIVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'Enter', 'Space', 'ShiftLeft', 'ShiftRight',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

async function main() {
  await RAPIER.init();
  // A ghost car drives the same as any other when it is alone, and matches training.
  let world = createWorld(RAPIER, cfg);
  let car = createCar(RAPIER, world, cfg, { ghost: true });
  const driver = createProgress(() => localStorage, cfg).load().best;
  let watching = false;
  let still = 0; // seconds the watched car has been going nowhere
  const race = createRace(cfg.track, cfg.start);
  const best = createBest(() => localStorage, 'booster-car-best-oval');

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, cfg.render.pixelRatioLimit));
  renderer.shadowMap.enabled = true;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(cfg.camera.fov, 1, 1, 2000);
  const { gates, sun } = buildCircuit(scene);
  const outline = roadEdges(cfg.track).flat().map(({ x, z }) => ({ x, y: 0, z }));
  const { group, wheels, wheelFlames, rearFlame } = buildCarModel();
  scene.add(group);

  const keys = new Set();
  addEventListener('keydown', (e) => {
    // A shortcut can swallow the keyup of a held key, so let go of everything.
    if (isShortcut(e)) return keys.clear();
    if (!DRIVE_KEYS.has(e.code)) return;
    e.preventDefault();
    if (watching) watch(false); // a drive key takes the wheel back
    if (e.code === 'KeyR' && !e.repeat) respawn();
    if (e.code === 'Enter' && !e.repeat) restart();
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  const home = { yaw: 0, elevation: cfg.camera.elevation };
  let angle = home;

  function aim() {
    const view = fitCamera(outline, { ...cfg.camera, ...angle }, camera.aspect);
    camera.position.copy(view.position);
    camera.lookAt(view.target.x, view.target.y, view.target.z);
    sun.target.position.copy(view.target);
    sun.position.fromArray(cfg.render.sun).add(sun.target.position);
  }

  // Drag to turn and tilt the camera; double-click to put it back.
  const canvas = renderer.domElement;
  canvas.style.cursor = 'grab';
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => canvas.setPointerCapture(e.pointerId));
  canvas.addEventListener('pointermove', (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    angle = drag(angle, e.movementX, e.movementY, cfg.camera);
    aim();
  });
  canvas.addEventListener('dblclick', () => {
    angle = home;
    aim();
  });

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    aim();
  }
  addEventListener('resize', resize);
  resize();

  const speedText = document.getElementById('speed');
  const fuelBar = document.querySelector('#fuel div');
  const timeText = document.getElementById('time');
  const checkpointText = document.getElementById('checkpoint');
  const bestText = document.getElementById('best');
  const finishBox = document.getElementById('finish');

  // Put the car back at the last checkpoint.
  function respawn() {
    car.reset(race.spawn());
  }

  function restart() {
    race.restart();
    finishBox.hidden = true;
    still = 0;
    // The driver only repeats its trained run in a world as new as the one it trained in.
    if (watching) {
      world.free();
      world = createWorld(RAPIER, cfg);
      car = createCar(RAPIER, world, cfg, { ghost: true });
    }
    respawn();
  }

  const watchButton = document.getElementById('watch');
  watchButton.disabled = !driver;
  if (!driver) watchButton.title = 'Train a driver first';
  watchButton.addEventListener('click', () => {
    watchButton.blur(); // or Space would press it again
    watch(!watching);
  });

  function watch(on) {
    watching = on;
    watchButton.textContent = on ? 'Stop watching' : 'Watch evolved driver';
    restart();
  }

  // The watched run starts over when it ends: finished, crashed or stuck.
  function judge() {
    still = Math.abs(car.speed()) < cfg.evolve.stallDistance ? still + cfg.dt : 0;
    const flipped = rotate(car.body.rotation(), { x: 0, y: 1, z: 0 }).y < 0.2;
    if (race.finished) {
      const lap = race.time;
      restart();
      finishBox.textContent = `The evolved driver finished in ${formatTime(lap)}.`;
      finishBox.hidden = false;
    } else if (
      needsRespawn(cfg, car.body.translation()) || flipped ||
      still >= cfg.evolve.stallSeconds || race.time >= cfg.evolve.maxSeconds
    ) {
      restart();
    }
  }

  function step(input) {
    const before = { ...car.body.translation() };
    car.update(input);
    world.step();
    const after = car.body.translation();
    const wasFinished = race.finished;
    race.update(before, after, cfg.dt, watching || input.throttle !== 0 || input.jump || input.rear);
    if (watching) return judge(); // its laps never count as the player's
    if (race.finished && !wasFinished) finish();
    if (needsRespawn(cfg, after)) respawn();
  }

  function finish() {
    const record = best.offer(race.time);
    finishBox.textContent = `Finished in ${formatTime(race.time)}${record ? ', a new best' : ''}. Press Enter to race again.`;
    finishBox.hidden = false;
  }

  function showRace() {
    const total = cfg.track.checkpoints.length;
    timeText.textContent = formatTime(race.time);
    checkpointText.textContent = `${race.next} / ${total}`;
    bestText.textContent = best.time === null ? '-' : formatTime(best.time);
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
      step(watching ? think(driver.genome, sense(car, cfg), cfg) : input);
      pending -= cfg.dt;
    }
    sync();
    showRace();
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

  requestAnimationFrame(frame);
}

main().catch((err) => {
  const box = document.getElementById('error');
  box.textContent = `The game could not start: ${err.message}`;
  box.hidden = false;
  console.error(err);
});
