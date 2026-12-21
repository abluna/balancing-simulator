import { config } from './config.js';
import {
  createState, step, autoControl, push, weightPosition, derive, clamp,
  triggerGust, setWindEnabled, windForce,
} from './sim.js';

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

const COLORS = { accent: '#7c9cff', warm: '#ffb454', water: '#5cc8ff', wind: '#b79cff', good: '#4ade9a', bad: '#ff6b6b', muted: '#8a93a6' };

let runs = 0;            // each reset gets a fresh gust sequence
let state = createState(config);
let auto = false;
let lastAccel = 0;
let history = [];   // {t, deg}
let trail = [];     // weight positions
const keys = new Set();   // 'ArrowLeft' | 'ArrowRight' (keyboard or on-screen buttons)

addEventListener('keydown', (e) => {
  // Ignore auto-repeat (holding C/P/R would re-fire) and shortcuts like Cmd+C / Ctrl+P.
  if (e.metaKey || e.ctrlKey || e.altKey) { keys.clear(); return; }
  if (e.repeat) { if (e.key.startsWith('Arrow')) e.preventDefault(); return; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { keys.add(e.key); e.preventDefault(); }
  else if (e.key === 'c' || e.key === 'C') toggleAuto();
  else if (e.key === 'p' || e.key === 'P') doPush();
  else if (e.key === 'w' || e.key === 'W') toggleWind();
  else if (e.key === 'g' || e.key === 'G') doGust();
  else if (e.key === 'r' || e.key === 'R') reset();
});
addEventListener('keyup', (e) => keys.delete(e.key));
addEventListener('blur', () => keys.clear());

function toggleAuto() { auto = !auto; }
function doPush() { push(state, (Math.random() < 0.5 ? -1 : 1) * config.disturbance.pushOmega); }
function toggleWind() { setWindEnabled(state, config, !state.wind.enabled); }
function doGust() {
  if (state.fallen) return;   // the sim is frozen; a gust would just sit there until Reset
  if (!state.wind.enabled) setWindEnabled(state, config, true);
  if (state.wind.gust) return;   // let a gust in progress finish; cutting it off would jerk the wind
  triggerGust(state, config);
}
function reset() {
  const windOn = state.wind.enabled;
  state = createState(config, config.wind.seed + ++runs);
  setWindEnabled(state, config, windOn);
  history = []; trail = [];
}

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
$('bWind').addEventListener('click', toggleWind);
$('bGust').addEventListener('click', doGust);

function command() {
  if (auto) return autoControl(state, config);
  const a = config.physics.maxBaseAccel;
  return (keys.has('ArrowRight') ? a : 0) - (keys.has('ArrowLeft') ? a : 0);
}

const deg = (r) => (r * 180) / Math.PI;

function record() {
  const w = weightPosition(state, config);
  history.push({ t: state.t, deg: deg(state.theta), sl: state.s / derive(config).sMax,
                 wi: state.wind.speed / config.wind.peakMax });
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

// ---- Wind animation -------------------------------------------------------------------
// Streaks blow across the stage in the wind's direction. Their speed, length and brightness
// follow the live wind speed, so a gust visibly swells and fades with the physics.
const streaks = Array.from({ length: 56 }, () => ({
  x: Math.random() * VIEW.w, y: 24 + Math.random() * (VIEW.h - 120),
  len: 0.55 + Math.random() * 0.9, spd: 0.7 + Math.random() * 0.7,
  ph: Math.random() * Math.PI * 2, w: 1 + Math.random() * 1.6,
}));
let windVis = 0;      // 0..1 smoothed intensity, drives alpha/length
let windDir = 1;      // direction the streaks travel (+1 right)
let windClock = 0;

function updateWindVisuals(dtReal) {
  const v = state.wind.speed;
  const target = state.wind.enabled ? clamp(Math.abs(v) / config.wind.peakMax, 0, 1) : 0;
  windVis += (target - windVis) * Math.min(1, dtReal * 8);
  if (Math.abs(v) > 0.2) windDir = Math.sign(v);
  windClock += dtReal;
  for (const s of streaks) {
    s.x += windDir * Math.abs(v) * 32 * s.spd * dtReal;     // px/s
    const reach = 40 + windVis * 120;
    if (windDir > 0 && s.x - reach > VIEW.w) { s.x = -reach; s.y = 24 + Math.random() * (VIEW.h - 120); }
    if (windDir < 0 && s.x + reach < 0) { s.x = VIEW.w + reach; s.y = 24 + Math.random() * (VIEW.h - 120); }
  }
}

function drawWindStreaks(ctx) {
  if (windVis < 0.02) return;
  ctx.lineCap = 'round';
  for (const s of streaks) {
    const len = (24 + windVis * 130) * s.len;
    const wig = 7 * Math.sin(s.ph + windClock * 5 + s.x * 0.015) * (0.4 + windVis);
    const tail = s.x - windDir * len;
    // Gradient runs tail -> head in both directions: faint tail, bright leading head.
    const g = ctx.createLinearGradient(tail, 0, s.x, 0);
    const a = windVis * (0.18 + 0.4 * (s.spd - 0.7) / 0.7 + 0.2);
    g.addColorStop(0, 'rgba(190,215,255,0)');
    g.addColorStop(1, `rgba(205,225,255,${a.toFixed(3)})`);
    ctx.strokeStyle = g; ctx.lineWidth = s.w;
    ctx.beginPath();
    ctx.moveTo(tail, s.y);
    ctx.quadraticCurveTo((tail + s.x) / 2, s.y + wig, s.x, s.y + wig * 0.35);
    ctx.stroke();
  }
}

/** Gust banner at the top and a force arrow pressing on the tank. */
function drawWindOverlay(ctx, cx, cy, ppm) {
  const v = state.wind.speed;
  if (windVis > 0.06 && state.wind.enabled) {
    const text = `Gust  ${v >= 0 ? '→' : '←'}  ${Math.abs(v).toFixed(0)} m/s`;
    ctx.save();
    ctx.globalAlpha = clamp(windVis * 2.2, 0, 1);
    ctx.font = '600 14px ui-sans-serif, system-ui, sans-serif';
    const w = ctx.measureText(text).width + 32;
    const y = 18 + (1 - clamp(windVis * 3, 0, 1)) * -10;   // slides in
    ctx.fillStyle = 'rgba(183,156,255,0.18)'; ctx.strokeStyle = 'rgba(183,156,255,0.6)'; ctx.lineWidth = 1.5;
    roundRect(ctx, VIEW.w / 2 - w / 2, y, w, 30, 15); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e4d9ff'; ctx.textAlign = 'center';
    ctx.fillText(text, VIEW.w / 2, y + 20);
    ctx.restore();
  }
  // force arrow on the upwind side of the tank
  const F = windForce(v, config);
  const len = clamp(F * config.ui.windArrowPxPerN, -config.ui.windArrowMaxPx, config.ui.windArrowMaxPx);
  if (state.wind.enabled && Math.abs(len) > 5) {
    const sgn = Math.sign(len), half = (config.tank.width * ppm) / 2 + 8;
    const head = cx - sgn * half, tail = head - len;
    ctx.save();
    ctx.strokeStyle = COLORS.wind; ctx.fillStyle = COLORS.wind; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(tail, cy); ctx.lineTo(head - sgn * 9, cy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(head, cy); ctx.lineTo(head - sgn * 14, cy - 8); ctx.lineTo(head - sgn * 14, cy + 8); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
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

  drawWindStreaks(ctx);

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

  const L = config.physics.stickLength;
  const px = sx(state.x);
  const tipX = sx(state.x + L * Math.sin(state.theta)), tipY = sy(L * Math.cos(state.theta));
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
  ctx.beginPath(); ctx.moveTo(px, oy); ctx.lineTo(tipX, tipY); ctx.stroke();
  ctx.restore();

  // pivot
  ctx.fillStyle = '#0b0e14'; ctx.strokeStyle = stickColor; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(px, oy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

  drawTank(ctx, tipX, tipY, ppm);
  const tc = weightPosition(state, config);
  drawWindOverlay(ctx, sx(tc.x), sy(tc.y), ppm);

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

// Tank + liquid, drawn in the tank's own (rotated) frame. Origin = stick tip = tank bottom center.
function drawTank(ctx, tipX, tipY, ppm) {
  const t = config.tank, d = derive(config);
  const w = t.width, H = t.height, hl = d.hl;
  // Free surface = first sloshing mode. Wave amplitude A from the slosh offset s, so that the
  // liquid's center of mass shifts by (m1/mLiquid)·s (the same shift the physics model applies).
  const A = clamp(
    d.mLiquid > 0 ? ((Math.PI ** 2 * hl) / (2 * w)) * (d.m1 / d.mLiquid) * state.s : 0,
    -config.ui.waveMaxFraction * Math.min(hl, H - hl), config.ui.waveMaxFraction * Math.min(hl, H - hl));
  const surf = (xi) => hl + A * Math.sin((Math.PI * xi) / w);   // surface height at lateral pos xi (m)
  const X = (xi) => xi * ppm, Y = (y) => -y * ppm;

  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.rotate(state.theta);

  ctx.save();
  ctx.shadowColor = state.fallen ? 'rgba(255,107,107,0.5)' : 'rgba(92,200,255,0.35)';
  ctx.shadowBlur = 28; ctx.shadowOffsetY = 4;
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  roundRect(ctx, X(-w / 2), Y(H), w * ppm, H * ppm, 8); ctx.fill();
  ctx.restore();

  // liquid (clipped to the tank interior)
  ctx.save();
  roundRect(ctx, X(-w / 2) + 2, Y(H) + 2, w * ppm - 4, H * ppm - 4, 6); ctx.clip();
  ctx.beginPath();
  ctx.moveTo(X(-w / 2), Y(0));
  const N = 48;
  for (let i = 0; i <= N; i++) {
    const xi = -w / 2 + (w * i) / N;
    ctx.lineTo(X(xi), Y(surf(xi)));
  }
  ctx.lineTo(X(w / 2), Y(0));
  ctx.closePath();
  const lg = ctx.createLinearGradient(0, Y(hl + Math.abs(A)), 0, Y(0));
  lg.addColorStop(0, 'rgba(110,210,255,0.92)');
  lg.addColorStop(1, 'rgba(25,100,210,0.92)');
  ctx.fillStyle = lg; ctx.fill();
  // surface highlight
  ctx.beginPath();
  for (let i = 0; i <= N; i++) {
    const xi = -w / 2 + (w * i) / N;
    i ? ctx.lineTo(X(xi), Y(surf(xi))) : ctx.moveTo(X(xi), Y(surf(xi)));
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();

  // glass walls (open top) and a glint
  ctx.strokeStyle = state.fallen ? COLORS.bad : 'rgba(235,242,255,0.85)';
  ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(X(-w / 2), Y(H)); ctx.lineTo(X(-w / 2), Y(0)); ctx.lineTo(X(w / 2), Y(0)); ctx.lineTo(X(w / 2), Y(H));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(X(-w / 2 + 0.035), Y(H - 0.03)); ctx.lineTo(X(-w / 2 + 0.035), Y(0.06)); ctx.stroke();

  ctx.restore();
}

function drawChart() {
  const ctx = cctx;
  const W = CHART.w, H = CHART.h, mid = H / 2, pad = 6;
  ctx.clearRect(0, 0, W, H);
  const range = config.ui.chartRangeDeg; // values beyond are clamped
  const yOf = (d) => mid - (clamp(d, -range, range) / range) * (mid - pad);

  // gridlines at ±30°, 0
  ctx.font = '10.5px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'left';
  for (const d of [30, 0, -30]) {
    ctx.strokeStyle = d === 0 ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, yOf(d)); ctx.lineTo(W, yOf(d)); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillText(d + '°', 8, yOf(d) - 4);
  }
  ctx.fillStyle = COLORS.muted; ctx.textAlign = 'right';
  ctx.fillText('stick angle (orange) · liquid slosh (blue) · wind (violet) · last ' + config.ui.historySeconds + ' s', W - 10, 14);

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

  // liquid slosh offset, normalised to the tank's slosh limit (±1 spans the chart height)
  const yS = (v) => mid - clamp(v, -1, 1) * (mid - pad);
  ctx.strokeStyle = COLORS.water; ctx.lineWidth = 1.5;
  ctx.beginPath();
  history.forEach((h, i) => (i ? ctx.lineTo(xOf(h.t), yS(h.sl)) : ctx.moveTo(xOf(h.t), yS(h.sl))));
  ctx.stroke();

  // wind speed, normalised to the strongest possible gust
  ctx.strokeStyle = 'rgba(183,156,255,0.8)'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
  ctx.beginPath();
  history.forEach((h, i) => (i ? ctx.lineTo(xOf(h.t), yS(h.wi)) : ctx.moveTo(xOf(h.t), yS(h.wi))));
  ctx.stroke(); ctx.setLineDash([]);

  // current-value dot
  const last = history[history.length - 1];
  ctx.fillStyle = COLORS.warm;
  ctx.beginPath(); ctx.arc(xOf(last.t), yOf(last.deg), 4, 0, Math.PI * 2); ctx.fill();
}

function updateReadout() {
  const w = weightPosition(state, config);
  $('rx').textContent = w.x.toFixed(2);
  $('ry').textContent = w.y.toFixed(2);
  $('rth').textContent = deg(state.theta).toFixed(1);
  $('rom').textContent = deg(state.omega).toFixed(0);
  $('rbx').textContent = state.x.toFixed(2);
  $('rt').textContent = state.balancedTime.toFixed(1);
  $('ra').textContent = lastAccel.toFixed(1);
  $('rws').textContent = (state.s * 100).toFixed(1);
  const wv = state.wind.speed, wEl = $('rwind');
  wEl.classList.toggle('off', !state.wind.enabled);
  wEl.textContent = !state.wind.enabled ? 'Wind off'
    : Math.abs(wv) < 0.3 ? 'Wind calm'
    : `Wind ${wv > 0 ? '→' : '←'} ${Math.abs(wv).toFixed(1)} m/s`;
  $('bWind').classList.toggle('on', state.wind.enabled);
  $('bWind').textContent = state.wind.enabled ? 'Wind: ON' : 'Wind: OFF';
  $('rmode').textContent = auto ? 'Auto-balance' : 'Manual';
  $('status').textContent = state.fallen ? 'Fallen' : 'Balancing';
  $('status').classList.toggle('fallen', state.fallen);
  $('bAuto').classList.toggle('on', auto);
  $('bAuto').textContent = auto ? 'Auto-balance: ON' : 'Auto-balance';
}

let last = performance.now(), acc = 0;
function frame(now) {
  const realDt = Math.min(0.05, (now - last) / 1000);
  updateWindVisuals(realDt);
  acc += realDt;
  last = now;
  const dt = config.physics.dt;
  while (acc >= dt) {
    lastAccel = clamp(command(), -config.physics.maxBaseAccel, config.physics.maxBaseAccel);
    step(state, lastAccel, config);
    acc -= dt;
    // Once fallen, state.t is frozen: recording would append duplicates forever.
    if (!state.fallen && Math.round(state.t / dt) % 4 === 0) record();
  }
  drawView(); drawChart(); updateReadout();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
