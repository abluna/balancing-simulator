# Figure-8 track for the booster car

Status: approved, with flat crossroads. Astra (through Codex) builds it.

## Intent
Replace the oval in `game/` with a longer figure-8 loop with more to jump, so
laps are more varied and use the boosters more. (The reason is our reading, not
the user's words.)

## Goals
- One closed lap of about 850 m (the oval is about 430 m): two big loops joined
  by two straights that cross in the middle. The road stays 14 m wide.
- Five things that must be jumped, up from two:
  - today's gap, and a second, longer one
  - three walls right across the road, of different heights, one soon after a landing
- About eight walls and posts to steer round, spread over both loops, each
  leaving more than 1.5 car widths to pass.
- About eight checkpoints, one before each hard jump, each a safe place to respawn.
- Scenery, shadows, cameras and the AI time limit refitted to the new shape.

## Approaches for the crossing
- **Flat crossroads (chosen by the user).** Both roads cross on the ground.
  Barriers open there and nowhere else, so a car can turn the wrong way: that
  must not count as progress or pass a checkpoint out of order. Keep obstacles
  well clear of the crossing, and make the way ahead plain to see.
- **Leap over the other road.** Adds a jump and no wrong turns, but was not chosen.
- **Bridge.** Rejected: it needs raised road where the game assumes flat ground.

## Constraints
- The crossing belongs to two parts of the lap. Position along the road must
  follow on from where the car was, never jump to the other part. This holds for
  run distance, the AI's senses, jump credit, hazards and respawning, and each car
  or ghost keeps its own position.
- Ramps, walls and gaps may sit on roads at any heading, so they need a heading.
  Barriers must not block either road at the crossing.
- `game/track.js` stays the only source of geometry for physics and drawing.
  Tunables go in `game/config.json`. Physics modules have no DOM code.
- The best lap needs a new storage key, as old times are for another track.
  Keep the training storage and input count: learning carries over, while old
  scores are already dropped when the track changes.
- No new dependencies. The simulator (`src/`, `tools/`) is not touched.

## Tests
- A scripted driver finishes a full lap over every jump without a respawn.
- Each must-jump obstacle stops a car that does not jump it.
- Position runs smoothly round the lap, and through the crossing both ways.
- A car can drive straight over the crossing on both roads without touching a
  barrier or being put back. Turning the wrong way there earns no progress.
- Existing tests are adapted to the new track, not deleted or loosened.
- `npm test` passes, then the game and training pages are checked in a browser.

## Left to the builder
Exact curve, coordinates and obstacle placement. Update `CLAUDE.md` and
`README.md` where they describe the track.
