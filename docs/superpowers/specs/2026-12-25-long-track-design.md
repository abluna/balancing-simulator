# Longer figure-8 track for the booster car

Status: approved. Astra (through Codex) builds the track and the switch; Claude trains the driver.

## Intent
A second, longer figure eight with more obstacles, driven by the best trained driver.

## Design
- About 1,150 m (radius 86; today's is 846 m), 14 m wide, same flat crossroads.
- About 8 things to jump (today 5) and 12 walls and posts to steer round (today 8).
- A button switches tracks in the game and on the training page (`?track=long`).
- The original track is the default. Its config, saved training and best lap are untouched.
- The long track has its own training and best-lap storage keys.
- `game/long-driver.json` ships a driver: the user's round 633 driver, trained further
  on the long track until it finishes. It is used when nothing is saved for that track.

## Approaches
- Second track with a switch (chosen): keeps the old one; needs per-track storage.
- Replace the track: simpler, loses the old one.
- Drive the old driver unchanged: rejected, it hit a wall by about halfway in trials.

## Constraints
- The original track's resolved config must serialise exactly as before, or its saved
  best driver is dropped (`progress.js` compares it).
- No new dependencies. Nothing is pushed to GitHub. `src/` and `tools/` are not touched.

## Fallback
If training stalls on an obstacle, move or soften it and tell the user which.
