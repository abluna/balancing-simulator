# Driver Evolution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Evolve a neural network driver for the booster car in the browser, with every car of a round on screen and the leader highlighted.

**Architecture:** Three DOM-free modules (`brain.js`: sensors and network, `evolve.js`: breeding, `trainer.js`: one round of cars in one Rapier world) under a thin page (`train.html` / `train.js`). Cars are "ghosts": they touch the track but not each other. Each round gets a fresh world, so a kept driver repeats its run exactly.

**Tech Stack:** Plain ES modules, three, `@dimforge/rapier3d-compat`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-24-driver-evolution-design.md`

## Global Constraints

- No new dependencies. Node >= 20.10.
- All tunables go in an `evolve` block in `game/config.json`.
- `brain.js`, `evolve.js`, `trainer.js` use no DOM.
- The game plays unchanged for a human.
- `game/` shares no code with the simulator in `src/`.
- Work on a new branch `driver-evolution` from the current HEAD. First commit the already-made obstacle change (`game/config.json`, `test/track.test.js`), then the spec and this plan, each by path. Do not add `.agents/`, `.claude/launch.json` or `AGENTS.md`.

Config values (added in the task that first needs each):

```json
"evolve": {
  "population": 40, "hidden": 10, "seed": 1,
  "rayAngles": [-90, -60, -35, -15, 0, 15, 35, 60, 90], "rayRange": 40, "lookahead": 20,
  "elites": 4, "tournament": 4, "mutationRate": 0.1, "mutationSigma": 0.4,
  "maxSeconds": 90, "stallSeconds": 4, "stallDistance": 1,
  "finishBonus": 500, "timeBonus": 10,
  "speeds": [1, 2, 5], "faintOpacity": 0.18
}
```

## Review Focus

- A car that leaves the road in mid-air (jumping the infield) must not gain distance while outside the road's width.
- A car that reverses over the start line must not be credited with almost a whole lap.
- Saved progress that is corrupt, blocked by the browser, or from a different network shape: training starts fresh and still runs.
- Saved progress from before the track was edited: drivers are kept, "Best ever" is reset.
- "Watch evolved driver" must never save its lap as the human's best time, and must do nothing harmful when nothing has been trained.

---

### Task 1: Ghost cars and distance along the road

**Files:**
- Modify: `game/car.js` (`createCar`), `game/track.js`
- Test: `test/car.test.js`, `test/track.test.js`

**Interfaces (Produces):**
- `createCar(RAPIER, world, cfg, { ghost = false } = {})`
- `lapLength(oval): number`
- `roadDistance(oval, p): number` in `[0, lapLength)`; 0 at `(x - radius, z0)`, increasing up the `x - radius` straight, then the far bend, down the other straight, the near bend
- `pointAt(oval, s): {x, z}`, the centre-line point; `s` wraps both ways

- [ ] **Step 1: Write the failing tests**

```js
test('road distance runs round the oval and pointAt undoes it', () => {
  const { oval } = cfg.track; // x 30, z0 -20, z1 100, radius 30
  assert.ok(Math.abs(lapLength(oval) - (240 + 60 * Math.PI)) < 1e-9);
  assert.equal(roadDistance(oval, { x: 0, z: -6 }), 14);
  assert.ok(Math.abs(roadDistance(oval, { x: 30, z: 130 }) - (120 + 15 * Math.PI)) < 1e-9);
  assert.equal(roadDistance(oval, { x: 60, z: 100 }).toFixed(6), (120 + 30 * Math.PI).toFixed(6));
  for (let s = -5; s < lapLength(oval); s += 7.3) {
    const wrapped = (s + lapLength(oval)) % lapLength(oval);
    assert.ok(Math.abs(roadDistance(oval, pointAt(oval, s)) - wrapped) < 1e-6);
  }
});
```

In `test/car.test.js`: `'ghost cars pass through each other and drive as they would alone'`. Drive one ghost car alone for 180 steps at `{ ...NO_INPUT, throttle: 1 }` and record its position. In a new world make two ghost cars, leave the second parked at `(0, z = 6)` directly ahead, drive the first the same way. Assert: the first ends within `1e-6` of the lone run in x, y and z, its z is past 12, and the parked car moved less than `0.01` in z.

- [ ] **Step 2: Run** `npm test`. Expected: the two new tests FAIL (missing exports; cars collide).
- [ ] **Step 3: Implement.** Ghost collision groups are membership `0x0002`, filter `0x0001` (packed `0x00020001`): set them on the chassis collider and pass them as `filterGroups` to `vehicle.updateVehicle(cfg.dt, undefined, groups)`. Non-ghost cars are unchanged.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `Add ghost cars and distance along the road`

### Task 2: Sensors and network

**Files:**
- Create: `game/brain.js`, `test/brain.test.js`
- Modify: `game/config.json` (`evolve`: `hidden`, `rayAngles`, `rayRange`, `lookahead`)

**Interfaces:**
- Consumes: `obstacleBoxes`, `radians` (existing), `roadDistance`, `pointAt`, `lapLength`, `rotate` (from `car.js`)
- Produces:
  - `inputCount(cfg): number` = rays + 7 (16)
  - `genomeLength(cfg): number` = `(inputs + 1) * hidden + (hidden + 1) * 3` (203)
  - `rayDistance(boxes, origin: {x,z}, heading: radians, range): number` (metres, `range` if clear)
  - `sense(car, cfg, race): number[]`
  - `think(genome: number[], inputs: number[], cfg): input` (same shape as `NO_INPUT`)

Input order: rays (distance / `rayRange`), gap distance, speed / `drive.maxSpeed`, sideways speed / 10, sin and cos of the angle from the car's nose to `pointAt(oval, s + lookahead)` (positive = to the left, matching `steer`), wheels down / 4, fuel / `boost.fuel`.

Rays are flat 2D tests against the yawed rectangles of `obstacleBoxes(track)` with `kind` `wall` or `barrier` (not ramps). Ray angles are added to the car's heading.

Gap distance: metres along the centre line to the nearest hazard's start (its `z0` edge at its `x`), divided by `rayRange`, clamped to 1; 0 while inside the hazard.

Network: weights in genome order, hidden layer then output, each neuron's bias last; `tanh` on both layers. Outputs `o0, o1, o2`: `throttle` is 1 if `o0 > 0.3`, -1 if `o0 < -0.3`, else 0; `steer = o1`; `jump = o2 > 0.5`; `pitch`, `roll`, `rear` stay zero/false.

- [ ] **Step 1: Write the failing tests**

```js
const boxes = obstacleBoxes(cfg.track);
test('a ray reports the wall ahead', () => {
  const d = rayDistance(boxes, { x: -3.5, z: 72 }, 0, 40);
  assert.ok(Math.abs(d - 13.7) < 1e-6); // wall face at z 86 - 0.3
});
test('a ray finds the barrier to the side, and nothing beyond its range', () => {
  assert.ok(Math.abs(rayDistance(boxes, { x: 0, z: 10 }, Math.PI / 2, 40) - 6.75) < 0.05);
  assert.equal(rayDistance(boxes, { x: 0, z: 0 }, 0, 10), 10);
});
test('a genome of zeroes does nothing', () => {
  const g = new Array(genomeLength(cfg)).fill(0);
  assert.deepEqual(think(g, new Array(inputCount(cfg)).fill(1), cfg), { ...NO_INPUT });
});
```

Also `'output biases press the pedals'`: all zeroes except the three output biases set to 5, expect `throttle 1`, `steer > 0.99`, `jump true`. And `'the car senses its road'` (car settled at the start): 16 finite values, each in `[-1.5, 1.5]`; gap value 1; road cos above 0.9; a car reset at `{x: 0, z: 39, heading: 0}` reads gap value 0.

- [ ] **Step 2: Run** `node --test test/brain.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `game/brain.js` to the interfaces above; compute the boxes once per track, not per call.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `Add driver sensors and network`

### Task 3: Breeding

**Files:**
- Create: `game/evolve.js`, `test/evolve.test.js`
- Modify: `game/config.json` (`evolve`: `population`, `seed`, `elites`, `tournament`, `mutationRate`, `mutationSigma`)

**Interfaces (Produces):**
- `seeded(seed: number): () => number` in `[0, 1)` (mulberry32)
- `createPopulation(rng, size, length): number[][]`, weights uniform in `[-1, 1]`
- `nextGeneration(rng, genomes, scores, settings): number[][]`; `settings` is `cfg.evolve`

Order of the result: the `elites` best unchanged, best first; the rest bred from two parents, each the best of `tournament` random picks, uniform crossover, then each weight with probability `mutationRate` gets Gaussian noise of `mutationSigma` (Box-Muller).

- [ ] **Step 1: Write the failing tests**, with 10 genomes of length 6, `scores = [0..9]`, `elites: 2`:
  - `'the best are carried over unchanged'`: `next[0]` deep equals `genomes[9]`, `next[1]` equals `genomes[8]`, `next.length === 10`, and `next[0] !== genomes[9]` (a copy).
  - `'breeding is repeatable from a seed'`: two calls with `seeded(3)` deep equal.
  - `'without mutation every child weight comes from a parent'`: `mutationRate: 0`; each `next[i][k]` is among `genomes.map(g => g[k])`.
- [ ] **Step 2: Run** `node --test test/evolve.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `game/evolve.js`. It must not modify its arguments.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `Add genetic breeding of drivers`

### Task 4: A round of cars, and proof it learns

**Files:**
- Create: `game/trainer.js`, `test/trainer.test.js`
- Modify: `game/config.json` (`evolve`: `maxSeconds`, `stallSeconds`, `stallDistance`, `finishBonus`, `timeBonus`)

**Interfaces:**
- Consumes: Tasks 1-3, `createWorld`, `createRace`, `needsRespawn`
- Produces: `createRound(RAPIER, cfg, genomes)` returning
  - `runners: { car, distance, score, lapTime: number|null, stopped: null|'off'|'flipped'|'stalled'|'timeout'|'finished' }[]`, in genome order
  - `leader: number` (index of the highest score; only changes when strictly beaten)
  - `done: boolean`, `step(): void` (one `cfg.dt`), `free(): void`

Rules:
- Each car is a ghost, `reset()` to the start before the first step. One step: `car.update(think(genome, sense(...)))` for running cars, `world.step()` once, then score them.
- Distance is the running sum of changes in `roadDistance`, each wrapped to `(-lap/2, lap/2]`, from the start position. `distance` is its maximum, and only rises while the car is horizontally within the road's width.
- `score = distance`, plus `finishBonus + timeBonus * (maxSeconds - lapTime)` once finished.
- `off`: `needsRespawn`. `flipped`: the car's up vector has `y < 0.2`. `stalled`: `distance` rose less than `stallDistance` over `stallSeconds`. `finished`: its own `createRace` finishes.
- A stopped car's body becomes fixed, so it stays where it was.

- [ ] **Step 1: Write the failing tests** using hand-made genomes (all zeroes except output biases):
  - `'idle cars stall after four seconds'`: zero genomes; after `Math.ceil(4 / cfg.dt) + 1` steps `done` is true, every `stopped === 'stalled'`, `distance < 1`.
  - `'a car flat out drops into the gap or hits something, and is scored'`: throttle bias 5; run to `done`; `distance > 20`, `stopped !== 'finished'`, the leader is its index when paired with an idle car.
  - `'a reversing car is not credited with a lap'`: throttle bias -5; `distance < 5`.
  - `'off the road earns nothing'`: move a runner's car body to `(14, 3, 40)` mid-round and step once; `distance` unchanged.
  - `'a driver repeats its run whoever else is on the track'`: a seeded random genome's `score` alone equals its score among 9 others (within `1e-6`).
  - `'a few rounds of breeding beat the first'`: seed 1, population 12, 6 rounds with a test cfg of `maxSeconds: 20`; best score of round 6 is greater than round 1. Run the loop with `createPopulation` / `nextGeneration`.
- [ ] **Step 2: Run** `node --test test/trainer.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `game/trainer.js`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass. Report the test run time.
- [ ] **Step 5: Train to a lap, headless.** Write a throwaway script in the session scratchpad (not the repo) that runs rounds with the config values until `lapTime !== null`, printing round, best distance and seconds elapsed; cap at 300 rounds. Run it in the background. If no lap: adjust only `evolve` values (and record what was tried); if still none, stop and tell the project owner how far it got and why it seems stuck, before building the page.
- [ ] **Step 6: Commit** `Run rounds of evolving drivers`

### Task 5: Training page

**Files:**
- Create: `game/train.html`, `game/train.js`, `game/progress.js`, `test/progress.test.js`
- Modify: `game/config.json` (`evolve`: `speeds`, `faintOpacity`), `game/model.js` (add `setFaint(model, faint, opacity)`)

**Interfaces:**
- Consumes: `createRound`, `seeded`, `createPopulation`, `nextGeneration`, `genomeLength`, `buildCircuit`, `buildCarModel`, `fitCamera`
- Produces: `createProgress(getStorage, cfg)` with `load(): state` and `save(state): void`, `clear(): void`; `state = { round, genomes, best: null | { genome, score, distance, lapTime } }`. Storage key `booster-car-drivers`.

Breeding after round `n` uses `seeded(cfg.evolve.seed + n)`; round 1's population uses `seeded(cfg.evolve.seed)`. Save after each round. Match `best.js`: storage errors never stop training.

- [ ] **Step 1: Write the failing tests** with an in-memory storage: save then load round-trips; `'not json'` loads fresh (`round 1`, `best null`, 40 genomes of 203); a throwing storage loads fresh and `save` does not throw; a different `hidden` loads fresh; a changed `track` keeps `genomes` and `round` but `best` is null.
- [ ] **Step 2: Run** `node --test test/progress.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `game/progress.js`; store the network shape (`hidden`, `rayAngles`) and `JSON.stringify(cfg.track)` beside the state. Run the test: PASS.
- [ ] **Step 4: Build the page.** Same import map and panel styles as `index.html`; same camera at `cfg.camera.elevation`, yaw 0; errors shown in `#error` as in `main.js`.
  - HUD text: `Round N`, `Driving a/40`, `Leader N m` (lap time appended once it finishes), `Best ever N m` or `-`.
  - Buttons: `Pause`/`Resume`, one per `speeds` (`1x 2x 5x`), `Max` (as many steps as fit in 30 ms per frame), `Start over` (asks `confirm()`, then clears and restarts at round 1).
  - All cars are models in one scene. Only the leader is solid, with flames and shadow; the rest are at `faintOpacity`, `depthWrite` off, no flames. `setFaint(..., false)` restores the original look.
  - When a round is done: update `best`, breed, save, `free()` the old round, start the next.
- [ ] **Step 5: Verify in the browser** at `/game/train.html`: screenshot shows faint cars and one solid leader; rounds advance on `Max`; reload keeps the round number; no console errors; note the frame rate at `1x`.
- [ ] **Step 6: Commit** `Add the training page`

### Task 6: Watch the evolved driver

**Files:**
- Modify: `game/main.js`, `game/index.html`, `CLAUDE.md`

**Interfaces:**
- Consumes: `createProgress(...).load().best.genome`, `sense`, `think`

Behaviour:
- A `Watch evolved driver` button under the HUD; disabled with title `Train a driver first` when `best` is null. A `Train drivers` link to `train.html`.
- Watching restarts the race and feeds `think(genome, sense(car, cfg, race))` in place of the keyboard each fixed step. The car is a ghost car for the whole game (identical for a human, who is alone).
- The button then reads `Stop watching`. Pressing it, or any drive key, hands back to the player and restarts.
- While watching: `best.offer` is never called, and a crash or finish restarts the run instead of respawning.

- [ ] **Step 1: Implement.** The button must not keep keyboard focus, so Space does not click it.
- [ ] **Step 2: Verify in the browser:** with no saved driver the button is disabled; with one, the car drives itself and the human best time is unchanged; a drive key takes control back.
- [ ] **Step 3: Update `CLAUDE.md`** overview and layout with the training page and the four new modules and their tests.
- [ ] **Step 4: Run** `npm test` and `cd tools && python3 -m unittest -q test_sim`. Expected: all pass.
- [ ] **Step 5: Commit** `Let the game show the evolved driver`
