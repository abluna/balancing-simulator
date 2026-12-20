# balancing-simulator

## Overview
An inverted-pendulum simulator: a stick with a weight on top, balanced by moving its base left/right (the only input is base acceleration). Outputs: weight position, stick angle, angular velocity, time balanced.

## Tech stack
Plain JavaScript (ES modules) + HTML canvas for the interactive sim; stdlib-only Python in `tools/` for offline tuning. No dependencies. Node's built-in test runner / unittest.

Layout: `src/config.json` (tunables, shared by JS and Python; `config.js` re-exports it), `src/sim.js` (pure physics), `src/main.js` (UI/input), `index.html`, `test/`, `tools/` (`sim.py` port of sim.js, `tune.py` gain search, `test_sim.py`). Keep `tools/sim.py` in step with `src/sim.js`.

## Commands
- Install: none
- Run: `npm start`, then open http://localhost:8000
- Test: `npm test` and `cd tools && python3 -m unittest -q test_sim`
- Tune gains: `cd tools && python3 tune.py`

## Conventions
- Keep changes small and focused; one commit per logical change.
- Add or update tests alongside behavior changes.
- Put tunable numbers in config/data files, not hardcoded in logic.

## Notes for Claude
- Ask before adding new dependencies.
- Update this file when commands or structure change.
