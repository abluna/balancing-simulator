// Geometry for the score-per-round line. No DOM here.

/** Where each round's score falls in a width x height box, y from zero at the bottom. */
export function plot(history, width, height) {
  const top = Math.max(0, ...history.map((h) => h.score));
  const points = history.map((h, i) => [
    history.length > 1 ? (i / (history.length - 1)) * width : 0,
    height - (top ? (h.score / top) * height : 0),
  ]);
  return { points, top };
}

/** Index of the point closest across to x. */
export const nearest = (points, x) =>
  points.reduce((best, [px], i) => (Math.abs(px - x) < Math.abs(points[best][0] - x) ? i : best), 0);
