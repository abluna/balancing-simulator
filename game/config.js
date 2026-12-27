// Both pages and their drawing code use the same track for the whole visit.
import base from './config.json' with { type: 'json' };
import { trackConfig, trackInfo } from './tracks.js';
import { createProgress } from './progress.js';

const cfg = trackConfig(base, new URLSearchParams(globalThis.location?.search).get('track'));
const current = trackInfo(cfg.trackName);
export default cfg;
export const bestKey = current.bestKey;

export async function setupTrack() {
  const other = trackInfo(cfg.trackName === 'long' ? null : 'long');
  document.getElementById('track').textContent = current.label + ' track';
  const button = document.getElementById('switch');
  button.textContent = 'Switch to ' + other.label.toLowerCase();
  button.onclick = () => { location.search = other.query; };
  document.getElementById('other-page').search = current.query;

  // The long driver is optional until training is complete.
  let seed = null;
  if (cfg.trackName === 'long') {
    const file = await import('./long-driver.json', { with: { type: 'json' } }).catch(() => null);
    seed = file?.default;
  }
  return createProgress(() => localStorage, cfg, seed);
}
