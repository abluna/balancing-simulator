import { config } from './config.js';
import { liquidShape } from './liquid.js';
import { createSwingUp } from './swingup.js';
import {
  createState, step, autoControl, push, weightPosition, jointPosition, derive, clamp,
  wrapAngle, isUpright,
  triggerGust, setWindEnabled, windForce,
} from './sim.js';

const view = document.getElementById('view');
const chart = document.getElementById('chart');
const $ = (id) => document.getElementById(id);

// Logical drawing sizes; the backing store is scaled for sharp HiDPI rendering.
const VIEW = { w: 1000, h: 480 };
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

const COLORS = { accent: '#7c9cff', warm: '#ffb454', pink: '#ff80a0', water: '#5cc8ff', wind: '#b79cff', good: '#4ade9a', bad: '#ff6b6b', muted: '#8a93a6' };

let runs = 0;            // each reset gets a fresh gust sequence
let state = createState(config);
let auto = false;
let lift = null;        // the swing-up planner while Straighten up is running
let lastAccel = 0;
let history = [];   // {t, d1, d2, sl, wi, vb}
let trail = [];     // weight positions
const keys = new Set();   // 'ArrowLeft' | 'ArrowRight' (keyboard or on-screen buttons)

addEventListener('keydown', (e) => {
  // Ignore auto-repeat (holding C/P/R would re-fire) and shortcuts like Cmd+C / Ctrl+P.
  if (e.metaKey || e.ctrlKey || e.altKey) { keys.clear(); return; }
  if (e.repeat) { if (e.key.startsWith('Arrow')) e.preventDefault(); return; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { keys.add(e.key); e.preventDefault(); }
  else if (e.key === 'c' || e.key === 'C') toggleAuto();
  else if (e.key === 'p' || e.key === 'P') doPush();
  else if (e.key === 's' || e.key === 'S') doStraighten();
  else if (e.key === 'w' || e.key === 'W') toggleWind();
  else if (e.key === 'g' || e.key === 'G') doGust();
  else if (e.key === 'r' || e.key === 'R') reset();
});
addEventListener('keyup', (e) => keys.delete(e.key));
addEventListener('blur', () => keys.clear());

function toggleAuto() { auto = !auto; lift = null; }
function doPush() { push(state, (Math.random() < 0.5 ? -1 : 1) * config.disturbance.pushOmega); }
// Straighten up: plan base moves that swing the sticks upright (base acceleration only), then
// auto-balance (switched on when the lift finishes) takes over. Press again to cancel.
function doStraighten() {
  if (lift) { lift = null; return; }
  if (isUpright(state, config)) return;
  lift = createSwingUp(config);
  auto = false;
  trail = [];
}
function toggleWind() { setWindEnabled(state, config, !state.wind.enabled); }
function doGust() {
  if (!state.wind.enabled) setWindEnabled(state, config, true);
  if (state.wind.gust) return;   // let a gust in progress finish; cutting it off would jerk the wind
  triggerGust(state, config);
}
function reset() {
  const windOn = state.wind.enabled;
  state = createState(config, config.wind.seed + ++runs);
  setWindEnabled(state, config, windOn);
  history = []; trail = []; lift = null;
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
$('bUp').addEventListener('click', doStraighten);
$('bReset').addEventListener('click', reset);
$('bWind').addEventListener('click', toggleWind);
$('bGust').addEventListener('click', doGust);

function command() {
  if (lift) {
    if (keys.size) lift = null;                       // a key press takes over by hand
    else {
      const r = lift.command(state);
      if (r.done) { lift = null; auto = true; }
      return r.accel;
    }
  }
  if (auto) return autoControl(state, config);
  const a = config.physics.maxBaseAccel;
  return (keys.has('ArrowRight') ? a : 0) - (keys.has('ArrowLeft') ? a : 0);
}

const deg = (r) => (r * 180) / Math.PI;

function record() {
  const w = weightPosition(state, config);
  history.push({ t: state.t, d1: deg(wrapAngle(state.theta1)), d2: deg(wrapAngle(state.theta2)), sl: state.s / derive(config).sMax,
                 wi: state.wind.speed / config.wind.peakMax, vb: state.v / config.physics.maxBaseSpeed });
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
const streaks = Array.from({ length: config.ui.windStreakCount }, () => ({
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
    s.x += windDir * Math.abs(v) * config.ui.windStreakPxPerMs * s.spd * dtReal;     // px/s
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

/** Badge at the top left: which way the base is moving, and how fast. */
function drawMotionBadge(ctx) {
  const v = state.v, moving = Math.abs(v) > config.ui.motionMinSpeed;
  const text = moving ? `${Math.abs(v).toFixed(1)} m/s` : 'Base still';
  ctx.save();
  ctx.font = '600 14px ui-sans-serif, system-ui, sans-serif';
  const w = ctx.measureText(text).width + (moving ? 62 : 44), x = 16, y = 16, h = 30;
  ctx.fillStyle = 'rgba(124,156,255,0.14)'; ctx.strokeStyle = 'rgba(124,156,255,0.5)'; ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, h, 15); ctx.fill(); ctx.stroke();
  const cy = y + h / 2;
  ctx.fillStyle = moving ? COLORS.accent : COLORS.muted;
  if (moving) {
    const dir = Math.sign(v), cx = x + 22;                    // chevron pointing the way it moves
    ctx.beginPath();
    ctx.moveTo(cx + dir * 8, cy); ctx.lineTo(cx - dir * 5, cy - 8); ctx.lineTo(cx - dir * 5, cy + 8);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx + dir * 17, cy); ctx.lineTo(cx + dir * 4, cy - 8); ctx.lineTo(cx + dir * 4, cy + 8);
    ctx.closePath(); ctx.fill();
  } else {
    ctx.beginPath(); ctx.arc(x + 20, cy, 4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#e4e9ff'; ctx.textAlign = 'left';
  ctx.fillText(text, x + (moving ? 46 : 32), cy + 5);
  ctx.restore();
}

function drawView() {
  const ctx = vctx;
  const ppm = config.ui.pixelsPerMeter;
  const hw = config.physics.trackHalfWidth;
  // The track can be longer than the stage: the camera follows the base but stops at the rail ends.
  const reach = Math.max(0, hw - VIEW.w / 2 / ppm);
  const camX = clamp(state.x, -reach, reach);
  const ox = VIEW.w / 2 - camX * ppm, oy = VIEW.h / 2 + 10;   // room to hang down as well as stand up
  const sx = (x) => ox + x * ppm, sy = (y) => oy - y * ppm;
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
    ctx.beginPath(); ctx.moveTo(sx(m), 20); ctx.lineTo(sx(m), VIEW.h - 24); ctx.stroke();
    if (major) {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(m + ' m', sx(m), VIEW.h - 8);
    }
  }
  // upright reference line
  ctx.setLineDash([4, 6]);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.moveTo(sx(state.x), oy); ctx.lineTo(sx(state.x), sy(config.physics.lowerLength + config.physics.upperLength) - 22); ctx.stroke();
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

  const L1 = config.physics.lowerLength, L2 = config.physics.upperLength;
  const px = sx(state.x);
  const jt = jointPosition(state, config);
  const jX = sx(jt.x), jY = sy(jt.y);
  const tipX = sx(jt.x + L2 * Math.sin(state.theta2)), tipY = sy(jt.y + L2 * Math.cos(state.theta2));
  const stickColor = '#dfe5f2';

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

  // angle arcs: lower stick at the base, upper stick at the joint
  const arcR = 38;
  const drawAngle = (cx, cy, theta, color) => {
    theta = wrapAngle(theta);
    if (Math.abs(theta) <= 0.002) return;
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, arcR, -Math.PI / 2, -Math.PI / 2 + theta, theta < 0);
    ctx.stroke();
    // label on the side opposite the lean so it never sits on the stick
    ctx.fillStyle = color; ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif';
    const side = theta >= 0 ? -1 : 1;
    ctx.textAlign = side < 0 ? 'right' : 'left';
    ctx.fillText(deg(theta).toFixed(1) + '°', cx + side * 10, cy - arcR - 8);
  };
  drawAngle(px, oy, state.theta1, 'rgba(255,180,84,0.85)');
  drawAngle(jX, jY, state.theta2, 'rgba(255,128,160,0.85)');

  // sticks
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
  ctx.strokeStyle = stickColor; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(px, oy); ctx.lineTo(jX, jY); ctx.lineTo(tipX, tipY); ctx.stroke();
  ctx.restore();

  // pivot and joint
  ctx.fillStyle = '#0b0e14'; ctx.strokeStyle = stickColor; ctx.lineWidth = 3;
  for (const [cx, cy, r] of [[px, oy, 6], [jX, jY, 8]]) {
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }

  drawTank(ctx, tipX, tipY, ppm);
  const tc = weightPosition(state, config);
  drawWindOverlay(ctx, sx(tc.x), sy(tc.y), ppm);
  drawMotionBadge(ctx);

  // hint while the sticks are down or swinging
  if (!isUpright(state, config) && !lift) {
    ctx.fillStyle = COLORS.muted; ctx.font = '13px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('Press Straighten up (S), or swing them up by hand and auto-balance catches them', VIEW.w / 2, VIEW.h - 30);
  }
}

// Tank + liquid, drawn in the tank's own (rotated) frame. Origin = stick tip = tank bottom center.
function drawTank(ctx, tipX, tipY, ppm) {
  const t = config.tank, d = derive(config);
  const w = t.width, H = t.height, hl = d.hl;
  // The water keeps a level surface in the world and pools on whichever side is down, so it
  // sits against the lid when the tank is upside down. The slosh offset s tilts the surface the
  // way the first sloshing mode does: A is the wave amplitude that shifts the liquid's center of
  // mass by (m1/mLiquid)·s, and the surface slope at the middle of that wave is A·π/w.
  const A = clamp(
    d.mLiquid > 0 ? ((Math.PI ** 2 * hl) / (2 * w)) * (d.m1 / d.mLiquid) * state.s : 0,
    -config.ui.waveMaxFraction * Math.min(hl, H - hl), config.ui.waveMaxFraction * Math.min(hl, H - hl));
  const water = liquidShape(w, H, hl, state.theta2 + Math.atan((A * Math.PI) / w));
  const X = (xi) => xi * ppm, Y = (y) => -y * ppm;

  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.rotate(state.theta2);

  ctx.save();
  ctx.shadowColor = 'rgba(92,200,255,0.35)';
  ctx.shadowBlur = 28; ctx.shadowOffsetY = 4;
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  roundRect(ctx, X(-w / 2), Y(H), w * ppm, H * ppm, 8); ctx.fill();
  ctx.restore();

  // liquid
  if (water.points.length) {
    ctx.beginPath();
    water.points.forEach(([xi, y], i) => (i ? ctx.lineTo(X(xi), Y(y)) : ctx.moveTo(X(xi), Y(y))));
    ctx.closePath();
    const sp = [water.ux * water.surfaceDot, water.uy * water.surfaceDot];   // on the surface
    const dp = [water.ux * water.deepDot, water.uy * water.deepDot];         // at the lowest point
    const lg = ctx.createLinearGradient(X(sp[0]), Y(sp[1]), X(dp[0]), Y(dp[1]));
    lg.addColorStop(0, 'rgba(110,210,255,0.92)');
    lg.addColorStop(1, 'rgba(25,100,210,0.92)');
    ctx.fillStyle = lg; ctx.fill();
    if (water.surface) {
      ctx.beginPath();
      ctx.moveTo(X(water.surface[0][0]), Y(water.surface[0][1]));
      ctx.lineTo(X(water.surface[1][0]), Y(water.surface[1][1]));
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2; ctx.stroke();
    }
  }

  // glass walls (a closed tank, so the water stays in when it hangs upside down) and a glint
  ctx.strokeStyle = 'rgba(235,242,255,0.85)';
  ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(X(-w / 2), Y(H)); ctx.lineTo(X(-w / 2), Y(0)); ctx.lineTo(X(w / 2), Y(0)); ctx.lineTo(X(w / 2), Y(H));
  ctx.closePath();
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

  // gridlines at ±half the range, 0
  ctx.font = '10.5px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'left';
  for (const d of [range / 2, 0, -range / 2]) {
    ctx.strokeStyle = d === 0 ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, yOf(d)); ctx.lineTo(W, yOf(d)); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillText(d + '°', 8, yOf(d) - 4);
  }
  ctx.fillStyle = COLORS.muted; ctx.textAlign = 'right';
  ctx.fillText('lower stick (orange) · upper stick (pink) · liquid slosh (blue) · wind (violet) · base speed (green) · last ' + config.ui.historySeconds + ' s', W - 10, 14);

  if (history.length < 2) return;
  const t1 = state.t, t0 = t1 - config.ui.historySeconds;
  const xOf = (t) => ((t - t0) / config.ui.historySeconds) * W;

  // area fill to zero line
  ctx.beginPath();
  history.forEach((h, i) => (i ? ctx.lineTo(xOf(h.t), yOf(h.d1)) : ctx.moveTo(xOf(h.t), yOf(h.d1))));
  ctx.lineTo(xOf(history[history.length - 1].t), mid);
  ctx.lineTo(xOf(history[0].t), mid);
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, 0, 0, H);
  fill.addColorStop(0, 'rgba(255,180,84,0.28)');
  fill.addColorStop(0.5, 'rgba(255,180,84,0.02)');
  fill.addColorStop(1, 'rgba(255,180,84,0.28)');
  ctx.fillStyle = fill; ctx.fill();

  // line
  ctx.lineWidth = 2; ctx.lineJoin = 'round';
  for (const [key, color] of [['d1', COLORS.warm], ['d2', COLORS.pink]]) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    history.forEach((h, i) => (i ? ctx.lineTo(xOf(h.t), yOf(h[key])) : ctx.moveTo(xOf(h.t), yOf(h[key]))));
    ctx.stroke();
  }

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

  // base speed, signed (above the middle line = moving right), normalised to the speed limit
  ctx.strokeStyle = COLORS.good; ctx.lineWidth = 1.5;
  ctx.beginPath();
  history.forEach((h, i) => (i ? ctx.lineTo(xOf(h.t), yS(h.vb)) : ctx.moveTo(xOf(h.t), yS(h.vb))));
  ctx.stroke();

  // current-value dot
  const last = history[history.length - 1];
  for (const [key, color] of [['d1', COLORS.warm], ['d2', COLORS.pink]]) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(xOf(last.t), yOf(last[key]), 4, 0, Math.PI * 2); ctx.fill();
  }
}

function updateReadout() {
  const w = weightPosition(state, config);
  $('rx').textContent = w.x.toFixed(2);
  $('ry').textContent = w.y.toFixed(2);
  $('rth').textContent = deg(wrapAngle(state.theta1)).toFixed(1);
  $('rth2').textContent = deg(wrapAngle(state.theta2)).toFixed(1);
  $('rbx').textContent = state.x.toFixed(2);
  $('rt').textContent = state.balancedTime.toFixed(1);
  $('ra').textContent = lastAccel.toFixed(1);
  $('rws').textContent = (state.s * 100).toFixed(1);
  $('rbf').textContent = state.baseForce.toFixed(0);                      // + = base pushes the load right
  $('rwf').textContent = windForce(state.wind.speed, config).toFixed(1);
  const wv = state.wind.speed, wEl = $('rwind');
  wEl.classList.toggle('off', !state.wind.enabled);
  wEl.textContent = !state.wind.enabled ? 'Wind off'
    : Math.abs(wv) < 0.3 ? 'Wind calm'
    : `Wind ${wv > 0 ? '→' : '←'} ${Math.abs(wv).toFixed(1)} m/s`;
  $('bWind').classList.toggle('on', state.wind.enabled);
  $('bWind').textContent = state.wind.enabled ? 'Wind: ON' : 'Wind: OFF';
  $('rmode').textContent = lift ? 'Straightening' : auto ? 'Auto-balance' : 'Manual';
  $('bUp').textContent = lift ? 'Cancel lift' : 'Straighten up';
  $('bUp').classList.toggle('on', !!lift);
  const up = isUpright(state, config);
  $('status').textContent = lift ? 'Lifting' : up ? 'Upright' : 'Swinging';
  $('status').classList.toggle('swinging', !up && !lift);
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
    if (Math.round(state.t / dt) % 4 === 0) record();
  }
  drawView(); drawChart(); updateReadout();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
