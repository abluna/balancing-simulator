import { config } from './config.js';
import { createState, step, autoControl, push, weightPosition } from './sim.js';

const view = document.getElementById('view');
const chart = document.getElementById('chart');
const vctx = view.getContext('2d');
const cctx = chart.getContext('2d');
const $ = (id) => document.getElementById(id);

let state = createState(config);
let auto = false;
let history = [];   // {t, deg}
let trail = [];     // weight positions
const keys = new Set();

addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { keys.add(e.key); e.preventDefault(); }
  else if (e.key === 'c' || e.key === 'C') auto = !auto;
  else if (e.key === 'p' || e.key === 'P') push(state, (Math.random() < 0.5 ? -1 : 1) * config.disturbance.pushOmega);
  else if (e.key === 'r' || e.key === 'R') reset();
});
addEventListener('keyup', (e) => keys.delete(e.key));

function reset() {
  state = createState(config);
  history = [];
  trail = [];
}

function command() {
  if (auto) return autoControl(state, config);
  const a = config.physics.maxBaseAccel;
  return (keys.has('ArrowRight') ? a : 0) - (keys.has('ArrowLeft') ? a : 0);
}

const deg = (r) => (r * 180) / Math.PI;

function record() {
  const w = weightPosition(state, config);
  history.push({ t: state.t, deg: deg(state.theta) });
  trail.push(w);
  if (trail.length > config.ui.trailLength) trail.shift();
  const cutoff = state.t - config.ui.historySeconds;
  while (history.length && history[0].t < cutoff) history.shift();
}

function drawView() {
  const ppm = config.ui.pixelsPerMeter;
  const ox = view.width / 2, oy = view.height - 70;
  const sx = (x) => ox + x * ppm, sy = (y) => oy - y * ppm;
  const hw = config.physics.trackHalfWidth;
  vctx.clearRect(0, 0, view.width, view.height);

  // rail
  vctx.strokeStyle = '#3a4250'; vctx.lineWidth = 4;
  vctx.beginPath(); vctx.moveTo(sx(-hw) - 20, oy + 14); vctx.lineTo(sx(hw) + 20, oy + 14); vctx.stroke();

  // weight trail
  vctx.strokeStyle = 'rgba(255,170,60,0.35)'; vctx.lineWidth = 2;
  vctx.beginPath();
  trail.forEach((p, i) => (i ? vctx.lineTo(sx(p.x), sy(p.y)) : vctx.moveTo(sx(p.x), sy(p.y))));
  vctx.stroke();

  // base
  vctx.fillStyle = '#5b8def';
  vctx.fillRect(sx(state.x) - 30, oy - 4, 60, 22);

  // stick + weight
  const w = weightPosition(state, config);
  vctx.strokeStyle = state.fallen ? '#e5534b' : '#d8dde5'; vctx.lineWidth = 5;
  vctx.beginPath(); vctx.moveTo(sx(state.x), oy); vctx.lineTo(sx(w.x), sy(w.y)); vctx.stroke();
  vctx.fillStyle = '#ffaa3c';
  vctx.beginPath(); vctx.arc(sx(w.x), sy(w.y), 16, 0, Math.PI * 2); vctx.fill();
}

function drawChart() {
  const W = chart.width, H = chart.height, mid = H / 2;
  cctx.clearRect(0, 0, W, H);
  cctx.strokeStyle = '#3a4250'; cctx.lineWidth = 1;
  cctx.beginPath(); cctx.moveTo(0, mid); cctx.lineTo(W, mid); cctx.stroke();
  cctx.fillStyle = '#8b93a1'; cctx.font = '11px system-ui';
  cctx.fillText('angle (°) — last ' + config.ui.historySeconds + 's', 8, 14);
  const range = 90; // ±90°
  const t1 = state.t, t0 = t1 - config.ui.historySeconds;
  cctx.strokeStyle = '#ffaa3c'; cctx.lineWidth = 2;
  cctx.beginPath();
  history.forEach((h, i) => {
    const x = ((h.t - t0) / config.ui.historySeconds) * W;
    const y = mid - (h.deg / range) * (mid - 4);
    i ? cctx.lineTo(x, y) : cctx.moveTo(x, y);
  });
  cctx.stroke();
}

function updateReadout() {
  const w = weightPosition(state, config);
  $('rx').textContent = w.x.toFixed(3);
  $('ry').textContent = w.y.toFixed(3);
  $('rth').textContent = deg(state.theta).toFixed(2);
  $('rom').textContent = deg(state.omega).toFixed(1);
  $('rbx').textContent = state.x.toFixed(3);
  $('rt').textContent = state.balancedTime.toFixed(1);
  $('rmode').textContent = auto ? 'Auto-balance' : 'Manual';
  $('status').textContent = state.fallen ? 'Fallen — press R' : 'Balancing';
  $('status').style.color = state.fallen ? '#e5534b' : '#4cc38a';
}

let last = performance.now(), acc = 0;
function frame(now) {
  acc += Math.min(0.05, (now - last) / 1000);
  last = now;
  const dt = config.physics.dt;
  while (acc >= dt) {
    step(state, command(), config);
    acc -= dt;
    if (Math.round(state.t / dt) % 4 === 0) record();
  }
  drawView(); drawChart(); updateReadout();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
