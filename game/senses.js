import { radians } from './track.js';

const names = [
  'Jump proximity', 'Speed', 'Sideways slip', 'Road turn', 'Road alignment',
  'Wheels down', 'Fuel', 'Height', 'Climb rate', 'Pitch', 'Roll', 'Nose-down rate', 'Roll rate',
];
const positive = new Set(['Jump proximity', 'Wheels down', 'Fuel']);

export function readings(inputs, { evolve }) {
  const n = evolve.rayAngles.length;
  const rays = evolve.rayAngles.map((angle, i) => ({
    x: -Math.sin(radians(angle)) * inputs[i],
    y: -Math.cos(radians(angle)) * inputs[i],
    height: inputs[n + names.length + i],
  }));
  const bars = names.map((name, i) => {
    const value = inputs[n + i];
    const signed = !positive.has(name);
    return { name, value, signed, fill: Math.max(-1, Math.min(1, value)) };
  });
  return { rays, bars };
}

// Each receiving neuron has one final bias weight with no incoming line.
export function strongest(genome, offset, values, count, limit) {
  const lines = [];
  for (let to = 0; to < count; to++) {
    values.forEach((v, from) => {
      const strength = v * genome[offset++];
      if (strength) lines.push({ from, to, strength });
    });
    offset++;
  }
  return lines.sort((a, b) => Math.abs(b.strength) - Math.abs(a.strength)).slice(0, limit);
}
