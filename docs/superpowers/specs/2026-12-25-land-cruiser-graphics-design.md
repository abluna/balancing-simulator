# Land Cruiser graphics design

Approved 2026-12-25. Drafted by GPT-6.3-Astra.

## Approaches

- Build all shapes and textures in code (chosen): no downloads or licensing risk, fits the existing hitbox, stylized rather than photo-real.
- Use a ready-made 3D model (rejected): more realistic, but needs a publishable licence, loads slower and is hard to fit to the wheels and boosters.

## Goals

Better graphics, a realistic cabin, a black 2026 Land Cruiser. Driving stays identical. No logos, no new dependencies.

# Design proposal — Land Cruiser Booster

**Direction:** A recognizable black 2026 Toyota Land Cruiser 250 converted into an experimental booster-powered SUV, with a realistic cabin and a polished outdoor racing environment.

## 1. Exterior

Use the US **Land Cruiser grade**, with rectangular LED headlights, heritage grille, roof rails and matte-gray alloys. [Toyota’s 2026 specifications](https://pressroom.toyota.com/2026-land-cruiser-built-to-explore-designed-to-impress/) confirm these distinguishing features.

| Dimension | [Real vehicle](https://www.caranddriver.com/toyota/land-cruiser/specs/2026/toyota_land-cruiser_toyota-land-cruiser_2026) | Game design |
|---|---:|---:|
| Length | 4.92 m | 3.60 m |
| Body width | 1.98 m | 1.80 m |
| Height | 1.93 m | ~1.76 m |
| Wheelbase | 2.85 m | 2.60 m |

Scale width, height and wheelbase approximately 91%, then shorten both overhangs. The result will look like a compact, wide-track Land Cruiser.

- Sculpt a flat hood, beveled shoulders, upright windshield, squared tailgate, dark segmented windows and vertical rear lamps.
- Use reflective near-black paint, contrasting matte cladding, recessed grille slats and procedural lamp details. Omit logos.
- Keep wheel centers at x = ±1.0 m, z = ±1.3 m. Cut generous open arches around the complete suspension and steering envelope. Add visible springs, tread and alloy spokes.
- Retain all nine jet positions. Integrate side nozzles into reinforced fender bridges, lift jets beneath the sills and the rear nozzle into the bumper.

## 2. Driver’s interior

Follow the [Toyota cabin reference](https://www.toyota.com/content/dam/toyota/brochures/pdf/2026/2026-landcruiser-brochure.pdf#page=7).

- Rebuild the horizontal dashboard around twin 12.3-inch-style displays, recessed vents, hazard switch and physical climate controls.
- Add textured black upholstery, stitching, satin-metal trim, sculpted steering grips, button clusters, stalks, door handles and substantial A-pillars.
- Render live speed and fuel in a digital cluster and a procedural circuit map on the center display. Update textures only when needed.
- Match the exterior hood and preserve clear forward visibility.

## 3. Scene and lighting

Refine the existing procedural sky, warm sunlight and cool ambient fill. Add subtle distance haze, asphalt grain, worn curbs, varied foliage and stronger contact shadows. Preserve obstacle contrast and yellow checkpoint highlighting.

Reuse merged geometry and instanced scenery. Give faint training ghosts simplified shared geometry with independently animated wheels. Reserve detailed materials and shadows for the solid leader.

## 4. Implementation order and verification

1. `game/config.json`, `model.js` — dimensions, materials, exterior and wheel clearance.
2. `cockpit.js` — cabin and displays.
3. `circuit.js` — environment and lighting.
4. `train.js` — ghost optimization if profiling requires it.
5. Extend `test/cockpit.test.js` and add model clearance tests.

Run `npm test`, verify both existing cockpit resolutions, preserve the 270-pixel panel allowance and greater-than-eight-pixel steering clearance. Benchmark 100 ghosts against today's frame times and replay a saved driver.

**Unchanged:** Rapier chassis, hitbox, wheel transforms, front-only steering, booster forces, sensors, trained weights, camera controls and track geometry.

**Main risks:** compressed proportions, black paint losing definition, wheel clipping and dashboard obstruction.

All assets remain procedural, with tunables in configuration and no new dependencies. No files edited or tests run this round.