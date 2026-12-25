// The training page: every car of the round on screen, the leader solid.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import cfg from './config.json' with { type: 'json' };
import { roadEdges } from './track.js';
import { fitCamera } from './view.js';
import { formatTime } from './race.js';
import { seeded, nextGeneration } from './evolve.js';
import { createRound } from './trainer.js';
import { createProgress } from './progress.js';
import { buildCircuit } from './circuit.js';
import { buildCarModel, setFaint, showFlame } from './model.js';

const FRAME_BUDGET = 30; // ms of simulating per drawn frame, at most, at a set speed

async function main() {
  await RAPIER.init();
  const { evolve } = cfg;
  const progress = createProgress(() => localStorage, cfg);
  let state = progress.load();
  let round = createRound(RAPIER, cfg, state.genomes);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, cfg.render.pixelRatioLimit));
  renderer.shadowMap.enabled = true;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(cfg.camera.fov, 1, 1, 2000);
  const { sun } = buildCircuit(scene);
  const outline = roadEdges(cfg.track).flat().map(({ x, z }) => ({ x, y: 0, z }));

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    const view = fitCamera(outline, { ...cfg.camera, yaw: 0 }, camera.aspect);
    camera.position.copy(view.position);
    camera.lookAt(view.target.x, view.target.y, view.target.z);
    sun.target.position.copy(view.target);
    sun.position.fromArray(cfg.render.sun).add(sun.target.position);
  }
  addEventListener('resize', resize);
  resize();

  const models = [];
  let solid = -1;
  // One model per car; a saved population may differ in size from a fresh one.
  function fillModels() {
    while (models.length < state.genomes.length) {
      const model = buildCarModel();
      setFaint(model, true, evolve.faintOpacity);
      scene.add(model.group);
      models.push(model);
    }
    models.forEach((model, i) => (model.group.visible = i < state.genomes.length));
  }
  fillModels();

  // Stacked see-through cars add up to a solid one, so the leader is also pointed at.
  const arrow = new THREE.Mesh(
    new THREE.ConeGeometry(evolve.marker.size, evolve.marker.size * 2, 4).rotateX(Math.PI),
    new THREE.MeshBasicMaterial({ color: 0xffd23f }),
  );
  scene.add(arrow);

  let speed = 1;
  let paused = false;
  const controls = document.getElementById('controls');
  const speedButtons = [...evolve.speeds, Infinity].map((value) => {
    const button = document.createElement('button');
    button.textContent = value === Infinity ? 'Max' : `${value}x`;
    button.addEventListener('click', () => {
      speed = value;
      press();
      pump();
    });
    controls.append(button);
    return { button, value };
  });
  const press = () => speedButtons.forEach(({ button, value }) => button.setAttribute('aria-pressed', value === speed));
  press();

  const pauseButton = document.getElementById('pause');
  pauseButton.addEventListener('click', () => {
    paused = !paused;
    pauseButton.textContent = paused ? 'Resume' : 'Pause';
    pump();
  });
  document.getElementById('reset').addEventListener('click', () => {
    if (!confirm('Throw away all training and start again at round 1?')) return;
    progress.clear();
    state = progress.load();
    round.free();
    round = createRound(RAPIER, cfg, state.genomes);
    fillModels();
  });

  function nextRound() {
    const { score, distance, lapTime, genome } = round.runners[round.leader];
    if (!state.best || score > state.best.score) state.best = { genome, score, distance, lapTime };
    const scores = round.runners.map((r) => r.score);
    state.genomes = nextGeneration(seeded(evolve.seed + state.round), state.genomes, scores, evolve);
    state.round++;
    progress.save(state);
    round.free();
    round = createRound(RAPIER, cfg, state.genomes);
  }

  function step() {
    round.step();
    if (round.done) nextRound();
  }

  // Max speed trains between frames, not inside them: a browser may draw a page
  // whose frames run long only a couple of times a second.
  const channel = new MessageChannel();
  let pumping = false;
  const flatOut = () => speed === Infinity && !paused;
  function pump() {
    if (pumping || !flatOut()) return;
    pumping = true;
    channel.port2.postMessage(null);
  }
  channel.port1.onmessage = () => {
    pumping = false;
    if (!flatOut()) return;
    const began = performance.now();
    while (performance.now() - began < evolve.maxChunk) step();
    pump();
  };

  const text = Object.fromEntries(['round', 'driving', 'leader', 'best'].map((id) => [id, document.getElementById(id)]));
  const describe = ({ distance, lapTime }) =>
    `${Math.round(distance)} m${lapTime === null ? '' : `, lap ${formatTime(lapTime)}`}`;

  function show() {
    const { runners, leader } = round;
    text.round.textContent = `Round ${state.round}`;
    text.driving.textContent = `Driving ${runners.filter((r) => !r.stopped).length}/${runners.length}`;
    text.leader.textContent = `Leader ${describe(runners[leader])}`;
    const ahead = !state.best || runners[leader].score > state.best.score;
    const best = ahead && runners[leader].score > 0 ? runners[leader] : state.best;
    text.best.textContent = `Best ever ${best ? describe(best) : '-'}`;
    arrow.position.copy(runners[leader].car.body.translation());
    arrow.position.y += evolve.marker.height;

    if (leader !== solid) {
      if (models[solid]) setFaint(models[solid], true, evolve.faintOpacity);
      setFaint(models[leader], false);
      solid = leader;
    }
    runners.forEach(({ car }, i) => {
      const { group, wheels, wheelFlames, rearFlame } = models[i];
      group.position.copy(car.body.translation());
      group.quaternion.copy(car.body.rotation());
      wheels.forEach((wheel, w) => {
        wheel.position.y = cfg.wheels.y - (car.vehicle.wheelSuspensionLength(w) ?? cfg.wheels.suspensionRest);
        wheel.rotation.y = car.vehicle.wheelSteering(w) ?? 0;
        wheel.children[0].rotation.x = car.vehicle.wheelRotation(w) ?? 0;
        showFlame(wheelFlames[w], i === leader ? car.wheelBoost[w] : 0);
      });
      showFlame(rearFlame, i === leader ? car.rearBoost : 0);
    });
  }

  let last = performance.now();
  let pending = 0;
  function frame(now) {
    pending += Math.min((now - last) / 1000, 0.1) * (paused || flatOut() ? 0 : speed);
    last = now;
    const began = performance.now();
    while (!paused && !flatOut() && pending >= cfg.dt) {
      if (performance.now() - began > FRAME_BUDGET) {
        pending = 0; // behind: run slower rather than freeze
        break;
      }
      step();
      pending -= cfg.dt;
    }
    show();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch((err) => {
  const box = document.getElementById('error');
  box.textContent = `Training could not start: ${err.message}`;
  box.hidden = false;
  console.error(err);
});
