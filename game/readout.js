// Plain words for what a driver is doing. No DOM here.

const TURNING = 0.1; // steering less than this reads as straight
const CHANGING = 0.5; // m/s² less than this reads as a steady speed

export const motion = ({ steer }, accel) => ({
  turn: steer > TURNING ? 'left' : steer < -TURNING ? 'right' : 'straight',
  pace: accel > CHANGING ? 'speeding up' : accel < -CHANGING ? 'slowing down' : 'steady',
});
