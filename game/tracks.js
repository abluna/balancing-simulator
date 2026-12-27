import long from './long-track.json' with { type: 'json' };

export function trackConfig(base, name) {
  // Saved drivers depend on the original config, including its key order.
  if (name !== 'long') return base;
  return { ...base, trackName: name, track: long.track, render: { ...base.render, ...long.render } };
}

export function trackInfo(name) {
  return name === 'long' ? {
    label: 'Long', query: '?track=long',
    driverKey: 'booster-car-drivers-long-1', bestKey: 'booster-car-best-long-1',
  } : {
    label: 'Original', query: '',
    driverKey: 'booster-car-drivers-2', bestKey: 'booster-car-best-eight-1',
  };
}
