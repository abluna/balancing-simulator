// Keyboard state -> car input.

/** True for browser and system shortcuts, which the game must leave alone. */
export const isShortcut = (e) => e.metaKey || e.ctrlKey || e.altKey;

export function readInput(keys) {
  const axis = (plus, minus) => (keys.has(plus) ? 1 : 0) - (keys.has(minus) ? 1 : 0);
  return {
    throttle: axis('KeyW', 'KeyS'),
    steer: axis('KeyA', 'KeyD'),
    jump: keys.has('Space'),
    pitch: axis('ArrowUp', 'ArrowDown'),
    roll: axis('ArrowRight', 'ArrowLeft'),
    rear: keys.has('ShiftLeft') || keys.has('ShiftRight'),
  };
}
