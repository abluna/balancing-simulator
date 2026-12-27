import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg, { bestKey, setupTrack } from './config.js';
import bigTankDrivers from './big-tank-drivers.json' with { type: 'json' };
import { createWorld, createCar, NO_INPUT } from './car.js';
import { outline } from './track.js';
import { controlCamera } from './controls.js';
import { createBest } from './best.js';
import { createRace, needsRespawn, formatTime } from './race.js';
import { foul } from './foul.js';
import { createRun } from './run.js';
import { readInput, isShortcut, takesWheel } from './input.js';
import { sense, think } from './brain.js';

import { buildCockpit } from './cockpit.js';
import { createInsight } from './insight.js';
import { buildCircuit } from './circuit.js';
import { buildCarModel, showFlame } from './model.js';

const DRIVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'Enter', 'Space', 'ShiftLeft', 'ShiftRight',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

async function main() {
  const progress = await setupTrack();
  await RAPIER.init();
  // A ghost car drives the same as any other when it is alone, and matches training.
  let world = createWorld(RAPIER, cfg);
  let car = createCar(RAPIER, world, cfg, { ghost: true });
  const bigTank = cfg.boost.fuel * cfg.player.fuelFactor;
  car.tank = bigTank; // for the player; the evolved driver keeps the tank it trained with
  let driver = null;
  let watching = false;
  let extra = false; // watching a driver with the bigger tank
  let ticks = 0; // steps since the watched run began
  let decision = NO_INPUT; // what the driver is holding
  let run; // the watched run's progress
  const race = createRace(cfg.track, cfg.start);
  const best = createBest(() => localStorage, bestKey);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, cfg.render.pixelRatioLimit));
  renderer.shadowMap.enabled = true;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(cfg.camera.fov, 1, cfg.camera.near, 2000);
  const { gates, sun } = buildCircuit(scene);
  const { group, wheels, wheelFlames, sideFlames, rearFlame } = buildCarModel();
  const cabin = buildCockpit();
  cabin.root.visible = false;
  scene.add(group, cabin.root);
  const insight = createInsight();
  let pass;
  const capture = (layers) => { pass = layers; };
  const view = document.getElementById('view');
  view.onclick = () => {
    const inside = !cabin.root.visible;
    cabin.root.visible = inside;
    group.visible = !inside;
    document.body.classList.toggle('driving', inside);
    view.textContent = inside ? 'Track view (C)' : 'Driver’s view (C)';
    view.blur();
  };

  const keys = new Set();
  addEventListener('keydown', (e) => {
    // A shortcut can swallow the keyup of a held key, so let go of everything.
    if (isShortcut(e)) return keys.clear();
    if ((e.code === 'Enter' || e.code === 'Space') && e.target.matches?.('button, a')) return;
    if (e.code === 'KeyC' && !e.repeat) view.click();
    if (!DRIVE_KEYS.has(e.code)) return;
    e.preventDefault();
    if (watching && takesWheel(e.code)) watch(false);
    if (e.code === 'KeyR' && !e.repeat) respawn();
    if (e.code === 'Enter' && !e.repeat) restart();
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  const aim = controlCamera(renderer.domElement, camera, sun, outline(cfg.track), cfg);

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    cabin.camera.aspect = camera.aspect;
    cabin.camera.updateProjectionMatrix();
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
    run = createRun(cfg, cfg.start);
    ticks = 0;
    pass = null;
    decision = NO_INPUT;
    // The driver only repeats its trained run in a world as new as the one it trained in.
    if (watching) {
      world.free();
      world = createWorld(RAPIER, cfg);
      car = createCar(RAPIER, world, cfg, { ghost: true });
    }
    car.tank = !watching || extra ? bigTank : cfg.boost.fuel;
    respawn();
  }

  const watchButton = document.getElementById('watch');
  // Training in another tab may have saved a better driver since.
  function loadDriver() {
    if (watching) return;
    driver = progress.load().best;
    watchButton.disabled = !driver;
    watchButton.title = driver ? '' : 'Train a driver first';
  }
  loadDriver();
  addEventListener('focus', loadDriver);
  addEventListener('pageshow', loadDriver);
  const bigTankButton = document.getElementById('watch-big-tank');
  watchButton.addEventListener('click', () => {
    watchButton.blur(); // or Space would press it again
    const stop = watching && !extra;
    watch(false);
    loadDriver();
    if (!stop && driver) watch(true);
  });
  bigTankButton.addEventListener('click', () => {
    bigTankButton.blur();
    const stop = watching && extra;
    watch(false);
    if (stop) return;
    driver = bigTankDrivers[cfg.trackName ?? 'original'];
    watch(true, true);
  });

  function watch(on, big = false) {
    watching = on;
    extra = on && big;
    watchButton.textContent = on && !big ? 'Stop watching' : 'Watch evolved driver';
    bigTankButton.textContent = extra ? 'Stop watching' : 'Watch big-tank driver';
    restart();
  }

  // The watched run starts over when it ends: finished, crashed or stuck.
  function judge() {
    const out = foul(RAPIER, world, car, cfg);
    const why = run.update(car.at, ticks * cfg.dt, { out, finished: race.finished });
    if (why === 'finished') {
      const lap = race.time;
      restart();
      const who = extra ? 'big-tank' : 'evolved';
      finishBox.textContent = `The ${who} driver finished in ${formatTime(lap)}.`;
      finishBox.hidden = false;
    } else if (why) {
      restart();
    }
  }

  // As in training, the driver holds each decision for a few steps.
  function decide() {
    if (ticks++ % cfg.evolve.decideEvery === 0) decision = think(driver.genome, sense(car, cfg), cfg, capture);
    return decision;
  }

  function step(input) {
    const before = { ...car.body.translation() };
    car.update(input);
    world.step();
    const after = car.body.translation();
    car.locate();
    const wasFinished = race.finished;
    race.update(before, after, cfg.dt, watching || input.throttle !== 0 || input.jump || input.rear || input.slide !== 0, car.at);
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
      step(watching ? decide() : input);
      pending -= cfg.dt;
    }
    sync();
    showRace();
    if (cabin.root.visible) {
      cabin.sync(group, car);
      if (!watching || pass) insight(now, car, watching ? decision : input, pass, driver?.genome);
    }
    renderer.render(scene, cabin.root.visible ? cabin.camera : camera);
    speedText.textContent = Math.round(Math.abs(car.speed()) * 3.6);
    fuelBar.style.width = `${(100 * car.fuel) / car.tank}%`;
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
      showFlame(sideFlames[i], car.sideBoost[i]);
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
