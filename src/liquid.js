// Where the water sits inside a closed rectangular tank, for drawing.
//
// Work in the tank's own frame: xi across the tank, y up from the bottom wall, the box is
// [-w/2, w/2] x [0, H]. World "up" in this frame is (-sin φ, cos φ), where φ is the tank's tilt
// from upright (φ = π when it is upside down). The water has a flat surface perpendicular to
// gravity and fills the box from the low side, so it pools against the lid when inverted.
// Its area is always w * hl (the liquid's cross-section).

/** Area of a polygon (shoelace), always positive. */
function area(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % poly.length];
    a += x0 * y1 - x1 * y0;
  }
  return Math.abs(a) / 2;
}

/** Keep the part of `poly` where ux*x + uy*y <= c (Sutherland-Hodgman against one half-plane). */
function clipBelow(poly, ux, uy, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const dp = ux * p[0] + uy * p[1] - c, dq = ux * q[0] + uy * q[1] - c;
    if (dp <= 0) out.push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const f = dp / (dp - dq);
      out.push([p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1])]);
    }
  }
  return out;
}

/**
 * Water outline for a tank of width w, height H holding liquid depth hl, tilted by phi.
 * Returns { points, surface, ux, uy, surfaceDot, deepDot }:
 *   points      polygon of the water, in tank-frame coordinates (empty if no water)
 *   surface     the two end points of the free surface, or null if the tank is empty/full
 *   ux, uy      unit vector pointing up (away from gravity) in the tank frame
 *   surfaceDot  ux*x + uy*y on the surface; deepDot is the same value at the lowest point
 */
export function liquidShape(w, H, hl, phi) {
  const ux = -Math.sin(phi), uy = Math.cos(phi);
  const box = [[-w / 2, 0], [w / 2, 0], [w / 2, H], [-w / 2, H]];
  const dots = box.map((p) => ux * p[0] + uy * p[1]);
  const lo = Math.min(...dots), hi = Math.max(...dots);
  const target = w * hl;
  if (target <= 0) return { points: [], surface: null, ux, uy, surfaceDot: lo, deepDot: lo };
  if (target >= w * H) return { points: box, surface: null, ux, uy, surfaceDot: hi, deepDot: lo };

  let a = lo, b = hi;                              // bisect the surface position for the right area
  for (let i = 0; i < 60; i++) {
    const mid = (a + b) / 2;
    if (area(clipBelow(box, ux, uy, mid)) < target) a = mid; else b = mid;
  }
  const c = (a + b) / 2;
  const points = clipBelow(box, ux, uy, c);
  const eps = 1e-9 * Math.max(w, H);
  const onSurface = points.filter((p) => Math.abs(ux * p[0] + uy * p[1] - c) < eps);
  return { points, surface: onSurface.length >= 2 ? [onSurface[0], onSurface[onSurface.length - 1]] : null,
           ux, uy, surfaceDot: c, deepDot: lo };
}
