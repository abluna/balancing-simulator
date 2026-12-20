import { config } from './config.js';
import { createState, step, autoControl, push, weightPosition, clamp } from './sim.js';

const view = document.getElementById('view');
const chart = document.getElementById('chart');
const $ = (id) => document.getElementById(id);

// Logical drawing sizes; the backing store is scaled for sharp HiDPI rendering.
const VIEW = { w: 1000, h: 400 };
const CHART = { w: 1000, h: 150 };
function setupCanvas(canvas, { w, h }) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  return ctx;
}
const vctx = setupCanvas(view, VIEW);
const cctx = setupCanvas(chart, CHART);

const COLORS = { accent: '#7c9cff', warm: '#ffb454', good: '#4ade9a', bad: '#ff6b6b', muted: '#8a93a6' };

let state = createState(config);
let auto = false;
let lastAccel = 0;
let history = [];   // {t, deg}
let trail = [];     // weight positions
const keys = new Set();   // 'ArrowLeft' | 'ArrowRight' (keyboard or on-screen buttons)

addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { keys.add(e.key); e.preventDefault(); }
  else if (e.key === 'c' || e.key === 'C') toggleAuto();
  else if (e.key === 'p' || e.key === 'P') doPush();
  else if (e.key === 'r' || e.key === 'R') reset();
});
addEventListener('keyup', (e) => keys.delete(e.key));
addEventListener('blur', () => keys.clear());

function toggleAuto() { auto = !auto; }
function doPush() { push(state, (Math.random() < 0.5 ? -1 : 1) * config.disturbance.pushOmega); }
function reset() { state = createState(config); history = []; trail = []; }

// On-screen buttons (also work on touch).
function holdButton(id, key) {
  const el = $(id);
  const down = (e) => { keys.add(key); e.preventDefault(); };
  const up = () => keys.delete(key);
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointerleave', up);
  el.addEventListener('pointercancel', up);
}
holdButton('bLeft', 'ArrowLeft');
holdButton('bRight', 'ArrowRight');
$('bAuto').addEventListener('click', toggleAuto);
$('bPush').addEventListener('click', doPush);
$('bReset').addEventListener('click', reset);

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

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawView() {
  const ctx = vctx;
  const ppm = config.ui.pixelsPerMeter;
  const ox = VIEW.w / 2, oy = VIEW.h - 90;
  const sx = (x) => ox + x * ppm, sy = (y) => oy - y * ppm;
  const hw = config.physics.trackHalfWidth;
  ctx.clearRect(0, 0, VIEW.w, VIEW.h);

  // background
  const bg = ctx.createLinearGradient(0, 0, 0, VIEW.h);
  bg.addColorStop(0, 'rgba(124,156,255,0.07)');
  bg.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);

  // metre grid
  ctx.lineWidth = 1;
  for (let m = -hw; m <= hw + 1e-9; m += 0.5) {
    const major = Math.abs(m % 1) < 1e-9;
    ctx.strokeStyle = major ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
    ctx.beginPath(); ctx.moveTo(sx(m), 20); ctx.lineTo(sx(m), oy + 30); ctx.stroke();
    if (major) {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(m + ' m', sx(m), oy + 56);
    }
  }
  // upright reference line
  ctx.setLineDash([4, 6]);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.moveTo(sx(state.x), oy); ctx.lineTo(sx(state.x), sy(config.physics.stickLength) - 22); ctx.stroke();
  ctx.setLineDash([]);

  // rail + end stops
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(sx(-hw), oy + 20); ctx.lineTo(sx(hw), oy + 20); ctx.stroke();
  ctx.fillStyle = COLORS.bad;
  for (const side of [-1, 1]) { roundRect(ctx, sx(side * hw) - 4, oy + 8, 8, 24, 3); ctx.fill(); }

  // weight trail (fading)
  for (let i = 1; i < trail.length; i++) {
    const a = i / trail.length;
    ctx.strokeStyle = `rgba(255,180,84,${(a * 0.5).toFixed(3)})`;
    ctx.lineWidth = 1 + a * 3;
    ctx.beginPath();
    ctx.moveTo(sx(trail[i - 1].x), sy(trail[i - 1].y));
    ctx.lineTo(sx(trail[i].x), sy(trail[i].y));
    ctx.stroke();
  }

  const w = weightPosition(state, config);
  const px = sx(state.x), wx = sx(w.x), wy = sy(w.y);
  const stickColor = state.fallen ? COLORS.bad : '#dfe5f2';

  // base (cart) with shadow and wheels
  ctx.save();
  ctx.shadowColor = 'rgba(124,156,255,0.45)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
  const cg = ctx.createLinearGradient(0, oy - 6, 0, oy + 22);
  cg.addColorStop(0, '#9db4ff'); cg.addColorStop(1, '#5b79e0');
  ctx.fillStyle = cg;
  roundRect(ctx, px - 38, oy - 6, 76, 26, 8); ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#1b2030';
  for (const dx of [-22, 22]) { ctx.beginPath(); ctx.arc(px + dx, oy + 20, 7, 0, Math.PI * 2); ctx.fill(); }

  // angle arc
  const arcR = 46;
  if (!state.fallen && Math.abs(state.theta) > 0.002) {
    ctx.strokeStyle = 'rgba(255,180,84,0.8)'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, oy, arcR, -Math.PI / 2, -Math.PI / 2 + state.theta, state.theta < 0);
    ctx.stroke();
    // label on the side opposite the lean so it never sits on the stick
    ctx.fillStyle = COLORS.warm; ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif';
    const side = state.theta >= 0 ? -1 : 1;
    ctx.textAlign = side < 0 ? 'right' : 'left';
    ctx.fillText(deg(state.theta).toFixed(1) + '°', px + side * 10, oy - arcR - 10);
  }

  // stick
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
  ctx.strokeStyle = stickColor; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(px, oy); ctx.lineTo(wx, wy); ctx.stroke();
  ctx.restore();

  // pivot
  ctx.fillStyle = '#0b0e14'; ctx.strokeStyle = stickColor; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(px, oy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

  // weight with glow
  const glow = ctx.createRadialGradient(wx, wy, 4, wx, wy, 44);
  glow.addColorStop(0, state.fallen ? 'rgba(255,107,107,0.45)' : 'rgba(255,180,84,0.45)');
  glow.addColorStop(1, 'rgba(255,180,84,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(wx, wy, 44, 0, Math.PI * 2); ctx.fill();
  const bob = ctx.createRadialGradient(wx - 5, wy - 6, 2, wx, wy, 18);
  bob.addColorStop(0, state.fallen ? '#ffb0b0' : '#ffd9a0');
  bob.addColorStop(1, state.fallen ? '#e04b4b' : '#f59a23');
  ctx.fillStyle = bob;
  ctx.beginPath(); ctx.arc(wx, wy, 18, 0, Math.PI * 2); ctx.fill();

  // fallen banner
  if (state.fallen) {
    ctx.fillStyle = 'rgba(11,14,20,0.6)';
    ctx.fillRect(0, 0, VIEW.w, VIEW.h);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.font = '650 28px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('It fell after ' + state.balancedTime.toFixed(1) + ' s', VIEW.w / 2, VIEW.h / 2 - 6);
    ctx.fillStyle = COLORS.muted; ctx.font = '14px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('Press R or click Reset to try again', VIEW.w / 2, VIEW.h / 2 + 22);
  }
}

function drawChart() {
  const ctx = cctx;
  const W = CHART.w, H = CHART.h, mid = H / 2, pad = 6;
  ctx.clearRect(0, 0, W, H);
  const range = 45; // chart shows ±45° (values beyond are clamped)
  const yOf = (d) => mid - (clamp(d, -range, range) / range) * (mid - pad);

  // gridlines at ±45°, 0
  ctx.font = '10.5px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'left';
  for (const d of [30, 0, -30]) {
    ctx.strokeStyle = d === 0 ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, yOf(d)); ctx.lineTo(W, yOf(d)); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillText(d + '°', 8, yOf(d) - 4);
  }
  ctx.fillStyle = COLORS.muted; ctx.textAlign = 'right';
  ctx.fillText('stick angle · last ' + config.ui.historySeconds + ' s', W - 10, 14);

  if (history.length < 2) return;
  const t1 = state.t, t0 = t1 - config.ui.historySeconds;
  const xOf = (t) => ((t - t0) / config.ui.historySeconds) * W;

  // area fill to zero line
  ctx.beginPath();
  history.forEach((h, i) => (i ? ctx.lineTo(xOf(h.t), yOf(h.deg)) : ctx.moveTo(xOf(h.t), yOf(h.deg))));
  ctx.lineTo(xOf(history[history.length - 1].t), mid);
  ctx.lineTo(xOf(history[0].t), mid);
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, 0, 0, H);
  fill.addColorStop(0, 'rgba(255,180,84,0.28)');
  fill.addColorStop(0.5, 'rgba(255,180,84,0.02)');
  fill.addColorStop(1, 'rgba(255,180,84,0.28)');
  ctx.fillStyle = fill; ctx.fill();

  // line
  ctx.strokeStyle = COLORS.warm; ctx.lineWidth = 2; ctx.lineJoin = 'round';
  ctx.beginPath();
  history.forEach((h, i) => (i ? ctx.lineTo(xOf(h.t), yOf(h.deg)) : ctx.moveTo(xOf(h.t), yOf(h.deg))));
  ctx.stroke();

  // current-value dot
  const last = history[history.length - 1];
  ctx.fillStyle = COLORS.warm;
  ctx.beginPath(); ctx.arc(xOf(last.t), yOf(last.deg), 4, 0, Math.PI * 2); ctx.fill();
}

function updateReadout() {
  const w = weightPosition(state, config);
  const L = config.physics.stickLength;
  // weight velocity: base velocity plus tangential speed of the rotating stick
  const wvx = state.v + L * Math.cos(state.theta) * state.omega;
  const wvy = -L * Math.sin(state.theta) * state.omega;
  $('rx').textContent = w.x.toFixed(2);
  $('ry').textContent = w.y.toFixed(2);
  $('rth').textContent = deg(state.theta).toFixed(1);
  $('rom').textContent = deg(state.omega).toFixed(0);
  $('rbx').textContent = state.x.toFixed(2);
  $('rt').textContent = state.balancedTime.toFixed(1);
  $('ra').textContent = lastAccel.toFixed(1);
  $('rws').textContent = Math.hypot(wvx, wvy).toFixed(2);
  $('rmode').textContent = auto ? 'Auto-balance' : 'Manual';
  $('status').textContent = state.fallen ? 'Fallen' : 'Balancing';
  $('status').classList.toggle('fallen', state.fallen);
  $('bAuto').classList.toggle('on', auto);
  $('bAuto').textContent = auto ? 'Auto-balance: ON' : 'Auto-balance';
}

let last = performance.now(), acc = 0;
function frame(now) {
  acc += Math.min(0.05, (now - last) / 1000);
  last = now;
  const dt = config.physics.dt;
  while (acc >= dt) {
    lastAccel = clamp(command(), -config.physics.maxBaseAccel, config.physics.maxBaseAccel);
    step(state, lastAccel, config);
    acc -= dt;
    if (Math.round(state.t / dt) % 4 === 0) record();
  }
  drawView(); drawChart(); updateReadout();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
