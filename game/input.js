// Keyboard state -> car input.

/** True for browser and system shortcuts, which the game must leave alone. */
export const isShortcut = (e) => e.metaKey || e.ctrlKey || e.altKey;

/** True for a key that takes the car back from the evolved driver. Shift is left
 * out, since it also slides the camera. */
export const takesWheel = (code) => !code.startsWith('Shift');

export function readInput(keys) {
  const axis = (plus, minus) => (keys.has(plus) ? 1 : 0) - (keys.has(minus) ? 1 : 0);
  return {
    throttle: axis('KeyW', 'KeyS'),
    steer: axis('KeyA', 'KeyD'),
    jump: keys.has('Space'),
    pitch: axis('ArrowUp', 'ArrowDown'),
    roll: axis('ArrowRight', 'ArrowLeft'),
    slide: axis('KeyQ', 'KeyE'),
    yaw: 0,
    rear: keys.has('ShiftLeft') || keys.has('ShiftRight'),
  };
}
