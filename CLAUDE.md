# balancing-simulator

## Overview
An inverted-pendulum simulator: a stick with a weight on top, balanced by moving its base left/right (the only input is base acceleration). Outputs: weight position, stick angle, angular velocity, time balanced.

## Tech stack
Plain JavaScript (ES modules) + HTML canvas. No dependencies. Node's built-in test runner.

Layout: `src/config.js` (tunables), `src/sim.js` (pure physics), `src/main.js` (UI/input), `index.html`, `test/`.

## Commands
- Install: none
- Run: `npm start`, then open http://localhost:8000
- Test: `npm test`

## Conventions
- Keep changes small and focused; one commit per logical change.
- Add or update tests alongside behavior changes.
- Put tunable numbers in config/data files, not hardcoded in logic.

## Notes for Claude
- Ask before adding new dependencies.
- Update this file when commands or structure change.
