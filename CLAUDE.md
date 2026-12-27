# balancing-simulator

## Overview
A double inverted-pendulum simulator: two stacked sticks (hinged at a joint mass) carrying a rectangular tank of water, balanced by moving its base left/right (the only input is base acceleration). The water sloshes and pushes back on the stick, and random wind gusts shove the tank. Outputs: tank position, both stick angles, liquid slosh offset, time upright, and the horizontal force the base must supply (the cart is a real mass: a motor pushes it with (cart + load mass) × the commanded acceleration, and the swinging sticks and sloshing water push back, so its real acceleration differs from the command). The sticks may swing freely all the way down; a Straighten-up button swings them back up using base acceleration only (a sampling-based planner, `src/swingup.js`) and hands over to auto-balance.

Physics: Lagrangian model of cart + lower stick + joint mass + upper stick + tank (rigid mass) + first-mode sloshing mass on a spring/damper (Abramson/Housner equivalent mechanical model). Wind: seeded random gusts (smooth sin² envelope, random direction/peak/length) apply a drag force ½ρ·Cd·A·v|v| at the tank center; the PRNG (mulberry32) and schedule are identical in JS and Python so both suites check a golden wind scenario. Tank/liquid constants are derived in `derive()` from `tank.*` in `config.json`; `energy()` exists for conservation tests.

`game/` is a separate 3D booster-car game: Three.js drawing, Rapier physics. `game/car.js` is the physics (no DOM), `game/track.js` the track geometry, `game/race.js` checkpoints, timing and when to respawn, `game/input.js` key handling, `game/best.js` the saved best time, `game/view.js` the camera's placement, `game/controls.js` mouse control of it (turn, slide, zoom), `game/circuit.js` the track and scenery meshes, `game/model.js` the car model, `game/cockpit.js` the cabin and driver camera (projection checks in `test/cockpit.test.js`), `game/insight.js` the live driver panel, `game/senses.js` its sensor and network layout (tested in `test/senses.test.js`), `game/main.js` the render loop and input, `game/config.json` its tunables and track layout. An evolution strategy (separable CMA-ES) trains a neural network driver for the same car (`game/train.html`): `game/brain.js` sensors and network (one output per wheel booster and the rear one, two shared by the side boosters), `game/foul.js` what fails a driver at once (touching a wall or barrier, leaving the track even in the air, flipping), `game/run.js` how far a run has got and when it ends (shared by training and watching), `game/evolve.js` the search that breeds each round (the rear booster is locked until a few laps are finished), `game/trainer.js` one round of ghost cars (they touch the track, not each other) and their scores, from distance and speed (finished laps on time alone), with partial credit for nearly jumping a wall that blocks the road, `game/progress.js` saved training, `game/train.js` the training page, `game/chart.js` the geometry of its score chart, `game/readout.js` the words for what the leader is doing; settings are the `evolve` block of `game/config.json`. The first four and `trainer.js` have no drawing. Tests are in `test/car.test.js`, `test/track.test.js` (which drives a full lap), `test/view.test.js`, `test/best.test.js`, `test/brain.test.js`, `test/evolve.test.js`, `test/trainer.test.js`, `test/run.test.js`, `test/progress.test.js`, `test/chart.test.js` and `test/readout.test.js`. It shares no code with the simulator.

### Figure-eight tracks

The original 14 m road in `game/config.json` runs 845.76 m around two 270° bends and
through one flat junction twice. It has two gaps, three full walls and nine gates including
the finish. The switch on either page selects `?track=long`. `game/long-track.json` sets
the 86 m radius (1,154.53 m lap) and scenery overrides. Each lobe has a gap and a full
wall on the way out, six obstacles to steer around on the bend and two full walls on the
way back. Eleven gates include a respawn before each jump and the finish.

`game/tracks.js` resolves the config and storage keys. `game/config.js` reads the URL,
wires the switch and links, and shares the selection with the game, training and drawing.
Keep the original config's JSON identical, including key order, for saved drivers.
The original training and lap keys are `booster-car-drivers-2` and `booster-car-best-eight-1`.
The long track uses `booster-car-drivers-long-1` and `booster-car-best-long-1`.
`game/long-driver.json` holds a trained long-track save
`{ round, best, search }` to seed watching and training when no valid save exists or after
Start over. The original has no seed. See `test/tracks.test.js`, `test/long-driver.test.js`, `test/track.test.js`
and `test/progress.test.js`.

On both tracks, checkpoints and obstacle `at` values are metres from the +z pass
through the crossing. Positive offsets are to the driver's left. Gap distances mark the
takeoff lip. Keep the two ramps and the gap on one straight. A car cannot steer in the
air, so prefer the straights for full walls.

Use `pointAt` in `game/track.js` for placement and heading. The open road strips end
at the junction square. Check scenery clearance against both roads. After each physics
step call `car.locate()` once and share `car.at` with the race, run, network and jump
scoring. Only a spawn may initialise position without history. The off-road check uses
the union of both roads. The training limit is 180 simulated seconds. The network still
uses 31 inputs. It has nine outputs. The last two, slide and yaw,
work the four side boosters (`sideThrottles` in `game/car.js`). `progress.js` pads training saved
before those existed, so keep new outputs last.

The player's tank is `player.fuelFactor` times `boost.fuel` (`car.tank`). The fuel sense reads
full above a normal tank. `game/big-tank-drivers.json` holds one driver per track for that tank,
watched with its own button and checked by `test/big-tank-drivers.test.js`. Training and the
evolved driver have the normal tank. The `player` block is not part of the saved-training key.

## Tech stack
Plain JavaScript (ES modules) + HTML canvas for the interactive sim; stdlib-only Python in `tools/` for offline tuning. The simulator has no dependencies; `game/` uses `three` and `@dimforge/rapier3d-compat`, loaded in the browser from `node_modules` through an import map. Needs JSON import attributes: Node >= 20.10 for tests, and a recent browser (Chrome 123+, Safari 17.2+, Firefox 138+). Node's built-in test runner / unittest.

Layout: `src/config.json` (tunables, shared by JS and Python; `config.js` re-exports it), `src/sim.js` (pure physics), `src/liquid.js` (water shape for drawing: level surface in a closed tank), `src/swingup.js` (Straighten-up planner, JS only: `tools/sim.py` mirrors the physics and auto-balance, not this), `src/main.js` (UI/input), `index.html`, `test/`, `tools/` (`sim.py` port of sim.js, `tune.py` LQR gain design, `test_sim.py`). Keep `tools/sim.py` in step with `src/sim.js` (both suites check the same golden scenario).

## Commands
- Install: `npm install` (only the game and its tests need it)
- Run: `npm start`, then open http://localhost:8000 (game: http://localhost:8000/game/, driver training: http://localhost:8000/game/train.html)
- Test: `npm test` and `cd tools && python3 -m unittest -q test_sim`
- Design gains (LQR on the linearised sim, then scored on pushes and gusts): `cd tools && python3 tune.py`; paste its `controller` block into `src/config.json`

Pull requests run `.github/workflows/pr-checks.yml`: the tests, and a Claude review that fails unless its verdict is "pass" (`.github/review-gate.sh`).

## Conventions
- Keep changes small and focused; one commit per logical change.
- Add or update tests alongside behavior changes.
- Put tunable numbers in config/data files, not hardcoded in logic.

## Notes for Claude
- Ask before adding new dependencies.
- Update this file when commands or structure change.
