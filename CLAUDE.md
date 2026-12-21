# balancing-simulator

## Overview
An inverted-pendulum simulator: a stick carrying a rectangular tank of water, balanced by moving its base left/right (the only input is base acceleration). The water sloshes and pushes back on the stick, and random wind gusts shove the tank. Outputs: tank position, stick angle, angular velocity, liquid slosh offset, time balanced.

Physics: Lagrangian model of stick + tank (rigid mass) + first-mode sloshing mass on a spring/damper (Abramson/Housner equivalent mechanical model). Wind: seeded random gusts (smooth sin² envelope, random direction/peak/length) apply a drag force ½ρ·Cd·A·v|v| at the tank center; the PRNG (mulberry32) and schedule are identical in JS and Python so both suites check a golden wind scenario. Tank/liquid constants are derived in `derive()` from `tank.*` in `config.json`; `energy()` exists for conservation tests.

## Tech stack
Plain JavaScript (ES modules) + HTML canvas for the interactive sim; stdlib-only Python in `tools/` for offline tuning. No dependencies. Needs JSON import attributes: Node >= 20.10 for tests, and a recent browser (Chrome 123+, Safari 17.2+, Firefox 138+). Node's built-in test runner / unittest.

Layout: `src/config.json` (tunables, shared by JS and Python; `config.js` re-exports it), `src/sim.js` (pure physics), `src/main.js` (UI/input), `index.html`, `test/`, `tools/` (`sim.py` port of sim.js, `tune.py` gain search, `test_sim.py`). Keep `tools/sim.py` in step with `src/sim.js` (both suites check the same golden scenario).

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
