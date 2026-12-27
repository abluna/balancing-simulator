# balancing-simulator

A double inverted pendulum on a cart, in the browser. Two stacked sticks carry a tank of sloshing
water, and the only thing you can do is push the cart left or right. Random wind gusts shove the
tank, and the swinging load pushes back on the cart.

Plain JavaScript and an HTML canvas; the simulator has no dependencies. A small Python toolkit (standard library
only) designs the auto-balance gains.

## Run it

```bash
npm start
```

Then open http://localhost:8000. The server only listens on `127.0.0.1`.

You need a recent browser (Chrome 123+, Safari 17.2+, Firefox 138+) and, for the tests, Node 20.10+.

## Booster car game

Race a 3D booster car around an 846 m figure-eight, seen from above or from the driver's seat.
Follow the yellow gate through nine checkpoints in order. Drive straight through the flat crossing
on both passes. The arrows point along your route. Jump the 8 m and 12 m gaps and three full-width
walls, and weave past eight half walls and posts. Get ready to jump again soon after the first landing.

Falling into either gap or touching down off the road returns you to your last checkpoint while
the clock keeps running. The browser saves your best figure-eight time separately from oval times.

The button at the top left switches to a longer 1,155 m figure-eight (`?track=long`) with eight
jumps, twelve obstacles to steer around and eleven checkpoints. It keeps its own best time and
training, and comes with a trained driver.

```bash
npm install
npm start
```

Then open http://localhost:8000/game/.

| Key | What it does |
|---|---|
| `W` `S` | Drive; brake, then reverse |
| `A` `D` | Steer |
| `Space` | Jump (all four wheel boosters) |
| `Shift` | Rear booster |
| `Q` `E` | Side boosters: slide left or right, on the ground or in the air |
| Arrows | Tilt: up/down for nose down/up, left/right to roll |
| `R` | Respawn at the last checkpoint |
| `Enter` | Restart the race |
| `C` | Switch between the track view and the driver's view |
| Mouse drag | Turn and tilt the camera |
| Right-drag or `Shift`-drag | Slide the camera |
| Scroll | Zoom |
| Double-click | Put the camera back |

**Watch big-tank driver** shows a driver with a tank five times the normal size
(`game/big-tank-drivers.json`). When you drive, you have that tank too. The evolved driver, and training, have the normal one.
Fuel refills while at least two wheels are on the ground and neither the jump nor the rear booster is
firing; the side boosters can stay on. Tuning numbers
and the original track are in `game/config.json`; the long track is in `game/long-track.json`.

### Training a driver

At http://localhost:8000/game/train.html, 100 cars at a time learn to drive the track with a small neural
network. Press **Max** for full speed. Each run has a three-minute limit in simulated time.
If the original track changes, the browser keeps the learned weights and clears the old scores;
the long track instead starts again from its shipped driver. Back in the game, **Watch evolved driver** replays the best one. In the driver's view a panel
shows what the network senses and which controls it is using.

## Controls

| Key | Button | What it does |
|---|---|---|
| `←` `→` | Left / Right | Push the cart (hold to keep pushing) |
| `C` | Auto-balance | Hold both sticks upright with a state-feedback controller |
| `S` | Straighten up | Swing the sticks back up from hanging, using only the cart, then auto-balance |
| `P` | Push | Kick the tank sideways |
| `W` | Wind | Turn the random gusts on or off |
| `G` | Gust | Start a gust now |
| `R` | Reset | Start over with a fresh gust sequence |

Falling is not the end: the sticks swing freely, all the way down, so you can try to bring them
back up yourself. Auto-balance only acts near upright and catches them if you get close enough.

The page shows both stick angles, the base speed and direction, the force the cart exerts on the
load, the wind force, and how far the water has sloshed. The chart plots the stick angles, slosh,
wind and base speed over the last ten seconds.

## How it works

- **Model.** A Lagrangian model with four coordinates: cart position, the two stick angles and
  the water's slosh offset. The sticks are massless, with a point mass at the joint. The water is
  the standard equivalent mechanical model for the first sloshing mode of a rectangular tank (a
  mass on a spring and damper, Abramson/Housner). The cart is a real mass: a motor pushes it, the
  load pushes back, and rolling friction slows it. See `src/sim.js`.
- **Wind.** Seeded random gusts with a smooth envelope apply a drag force `½ρ·Cd·A·v|v|` to the
  tank. The generator (mulberry32) is the same in JS and Python.
- **Auto-balance.** An LQR (linear-quadratic regulator) designed on the linearised model by
  `tools/tune.py`, then tested against pushes and gusts in the full nonlinear simulation.
- **Straighten up.** `src/swingup.js` searches for the next stretch of cart accelerations with
  the cross-entropy method: it samples many plans, rolls each out on a copy of the simulator,
  and keeps the best, handing over to auto-balance once the sticks are close enough to catch.
- **The water you see** (`src/liquid.js`) keeps a level surface in a closed tank, so it pools
  against the lid when the tank hangs upside down. This is drawing only: the physics model keeps
  the water's mass where the sloshing model puts it.

## Tests and tuning

```bash
npm install                               # needed for the game's tests
npm test                                  # JS tests (Node's built-in runner)
cd tools && python3 -m unittest -q test_sim   # Python tests
cd tools && python3 tune.py               # redesign the auto-balance gains
```

`tools/sim.py` is a Python port of the physics and the auto-balance controller (not the swing-up
planner). Both test suites check the same golden scenarios to 1e-9, so the two copies cannot
drift apart. `tune.py` prints a `controller` block to paste into `src/config.json`.

## Layout

```
src/config.json   every tunable number (shared by JS and Python); config.js documents them
src/sim.js        the physics (pure functions)
src/swingup.js    the Straighten-up planner
src/liquid.js     water shape for drawing
src/main.js       canvas drawing and input
index.html
test/             JS tests
tools/            sim.py (port), tune.py (gain design), test_sim.py
```

## Limits

The cart's speed limit, the end stops and the water hitting the tank wall are simplified. The
swing-up is a search, so how long it takes varies (usually 5 to 30 seconds), and it plans in
still air, reacting to gusts only as they arrive.

## License

MIT, see [LICENSE](LICENSE).
