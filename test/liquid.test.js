import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liquidShape } from '../src/liquid.js';

const W = 0.6, H = 0.4, HL = 0.14;
const polyArea = (pts) => {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return Math.abs(a) / 2;
};
// World height of a tank-frame point when the tank is tilted by phi (tank "up" = (sin φ, cos φ) in the world).
const worldY = ([x, y], phi) => -x * Math.sin(phi) + y * Math.cos(phi);

test('upright tank: water fills the bottom to depth hl', () => {
  const { points, surface } = liquidShape(W, H, HL, 0);
  assert.ok(Math.abs(polyArea(points) - W * HL) < 1e-9);
  for (const [, y] of points) assert.ok(y <= HL + 1e-9);
  assert.ok(Math.abs(surface[0][1] - HL) < 1e-6 && Math.abs(surface[1][1] - HL) < 1e-6);
});

test('upside-down tank: water pools against the lid, not the bottom', () => {
  const { points, surface } = liquidShape(W, H, HL, Math.PI);
  assert.ok(Math.abs(polyArea(points) - W * HL) < 1e-9);
  for (const [, y] of points) assert.ok(y >= H - HL - 1e-6, `water at y=${y} is below the lid layer`);
  assert.ok(Math.abs(surface[0][1] - (H - HL)) < 1e-6);
});

test('the surface stays level in the world and the volume is conserved at any tilt', () => {
  for (let k = 0; k < 24; k++) {
    const phi = -Math.PI + (k * 2 * Math.PI) / 24 + 0.013;
    const { points, surface } = liquidShape(W, H, HL, phi);
    assert.ok(Math.abs(polyArea(points) - W * HL) < 1e-7, `area at phi=${phi}`);
    assert.ok(surface, `surface at phi=${phi}`);
    const dy = worldY(surface[0], phi) - worldY(surface[1], phi);
    assert.ok(Math.abs(dy) < 1e-6, `surface slopes by ${dy} at phi=${phi}`);
    // every water point is at or below the surface
    const top = worldY(surface[0], phi);
    for (const p of points) assert.ok(worldY(p, phi) <= top + 1e-6);
  }
});

test('empty and full tanks', () => {
  assert.deepEqual(liquidShape(W, H, 0, 1).points, []);
  const full = liquidShape(W, H, H, 1);
  assert.equal(full.points.length, 4);
  assert.equal(full.surface, null);
});
