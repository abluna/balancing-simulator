# Evolving a neural network driver

> Superseded in part: the search is now separable CMA-ES, scores count speed and jumps, and the network has one output per booster. See `CLAUDE.md` and the code.

## Intent
Use a genetic algorithm to evolve a driver for the booster car until it can get
round the track, and watch it happen: every car of a round on screen at once.
The car itself does not change.

## Goals
- A training page showing all cars of the current round driving together.
- The car with the highest score so far this round is drawn solid; the rest are
  transparent.
- A driver that completes a lap, obstacles included.

## Non-goals
- Evolving the car's body, wheels or boosters.
- Changing how the game plays for a human.
- A driver proven to work on tracks it did not train on.
- New dependencies.

## Approaches
| Approach | Trade-off |
|---|---|
| **Neural network with sensors (chosen)** | Reacts to what is around it; slowest to train, jumps may be hard to learn. |
| Evolved route (points, speeds, jumps) | Fast and reliable; memorises one track. |
| Evolved key timeline | Simplest; small early changes wreck the rest of the lap. |

The network was chosen by the project owner.

## Training page (`game/train.html`)
Same track and camera as the game. Added during the build: full camera control
on both pages (turn, tilt, slide, zoom to the pointer, reset).

```
+---------------------------+
| Round 12     Driving 23/40|
| Leader 214 m              |
| Best ever 388 m           |
| [Pause] [1x 2x 5x Max]    |
| [Start over]              |
+---------------------------+
   track: 39 faint cars, 1 solid leader
```

- All cars start together and pass through each other.
- The highlight moves whenever another car takes the lead, including to or from
  a car that has already stopped.
- Stopped cars stay where they are until the round ends.
- The next round starts by itself.
- Training progress is saved in the browser, so reloading carries on.
  "Start over" clears it.
- The game page gets a "Watch evolved driver" button that drives the best saved
  network.

## Driver
- **Inputs:** distances to walls and barriers along a fan of rays; distance to
  the gap ahead (it is not solid, so rays miss it); speed; sideways speed;
  direction of the road a short way ahead; whether the wheels are down; fuel.
  Added after the build: the car's height and up-and-down speed, and the height
  of what each ray hits.
- **Network:** one hidden layer.
- **Outputs:** throttle/brake, steering, jump. No rear booster or tilt at first.

## Scoring and rounds
- Score is the furthest distance reached along the road's centre line. Finishing
  a lap adds a bonus that is larger for a faster time.
- Added after the build: touching a wall or barrier, or being outside the
  track at any height, fails a driver at once. It keeps the distance it had.
- A car stops when it leaves the road, drops into the gap, lands on its roof,
  makes no progress for a few seconds, finishes, or hits the time limit.
- Next round: the best few are kept unchanged; the rest are bred from good
  scorers (tournament selection, crossover, random mutation).

## Structure
- `game/brain.js`: sensors and network. No DOM.
- `game/evolve.js`: selection, crossover, mutation, seeded random. No DOM.
- `game/trainer.js`: runs one round of cars in one physics world. No DOM.
- `game/train.js`, `game/train.html`: drawing and controls.
- `game/car.js`: cars can be set to ignore each other.
- `game/config.json`: an `evolve` block (population, network size, rays,
  mutation rate, time limits).

## Testing
- Unit tests for the network, breeding, scoring and stopping rules.
- A car among others behaves exactly as it does alone.
- A short seeded training run improves on its first round.
- Before calling it done: train without drawing until a driver finishes a lap,
  and report how many rounds it took. If it cannot, say so and how far it got.

## Left to the builder
Population size (start near 40), network size, ray count, mutation settings,
and how faint the other cars are.
