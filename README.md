# Flood a Street

A browser flood simulator. A real 2D shallow-water model runs live in the page, over a 3D river suburb. You can raise the river, add rain, build a levee, and watch where the water goes, one street at a time. You can also drop in a LiDAR elevation tile to flood real terrain.

Press **Tour** for a guided tour: six stops while the model replays a flood like February 2022 from a clean start, pausing at each stop so you can read what the water is doing. Press the walk button and click the map to stand in the street at eye height. You wade slower as the water deepens, and the gauge reads the depth, flow and flood hazard class at your feet.

It is a teaching and exploration tool, **not a flood map**. See [Limits](#limits).

## Run it

You need Node 20 or later. The site builds with [Vite](https://vite.dev/) into plain static files.

```sh
npm install
npm run dev          # then open http://localhost:5173/
npm run build        # static site in dist/
npm run preview      # serve dist/ at http://localhost:4173/
```

The 3D view uses WebGPU where the browser has it and WebGL 2 otherwise. Add `?webgl` to the address to force WebGL 2, or `?quality=low` for the lighter phone setting. The settings button beside the map controls picks the quality level (Auto lowers it if frames slow down), the miniature tilt-shift focus, and sound.

Run the headless solver test:

```sh
npm test
```

The test runs every scenario preset for 1.5 to 4 simulated hours, twice: once free-running, and once driven frame by frame the way the browser drives it. Both runs must agree, stay finite and stay physically plausible.

## How it works

The model is the **local-inertial** form of the shallow-water equations (Bates, Horritt and Fewtrell, 2010), the scheme behind LISFLOOD-FP. It is chosen because it stays stable when water runs onto dry ground.

- **Grid.** Each cell holds a ground elevation `z` and a water depth `h`; each shared edge holds a flow `q` in m²/s. The sample is 160 × 160 cells at 6 m.
- **Flow.** `q = (q − g·hf·dt·∂η/∂x) / (1 + g·dt·n²·|q| / hf^(7/3))`, with Manning's n = 0.035 everywhere.
- **Continuity.** Depth changes by the net flow across each cell's edges, plus rain.
- **Time step.** `dt = min(3 s, 0.7·Δx / √(g·h_max))`. Steps are never cut short to fit an animation frame, because mixing long and short steps makes this explicit scheme unstable. Leftover time carries into the next frame.
- **Boundaries.** The river level is held at the tile edges and moves toward your setting at 1.5 m per hour. Water reaching an edge leaves the tile.

The sample suburb is made up: a seeded, Brisbane-style river bend with a creek, a street grid and 130 houses. Preset river levels follow historic Brisbane City gauge peaks (2022 about 3.85 m AHD, 2011 about 4.46 m, 1974 about 5.45 m). Rain rates are illustrative.

### Bring in your own terrain

Drop a GeoTIFF (`.tif`) or ESRI ASCII grid (`.asc`) onto the page. It is averaged down to about 160 cells across, and nodata cells become walls. Your file stays in the browser tab; nothing is uploaded.

In Queensland, LiDAR more than three years old is free from [ELVIS](https://elevation.fsdf.org.au/), Geoscience Australia's elevation portal.

## Project layout

| Path | What it is |
|---|---|
| `index.html`, `styles.css` | The page |
| `src/sim/solver.js` | The model: state, time step, frame pacing, summary figures. No DOM. |
| `src/sim/terrain.js` | The sample suburb and scenario presets. No DOM. |
| `src/sim/dem-import.js` | Reading and resampling `.tif` / `.asc` elevation files |
| `src/sim/worker.js`, `client.js` | The model runs in a Web Worker; the page sends edits and gets depths back each frame |
| `src/render/` | Renderer, camera, post-processing (ambient occlusion), sky, sun and shadows |
| `src/world/` | Ground, houses, trees, cars and street lights, all generated from the model grid |
| `src/water/` | The water surface (drawn from a per-cell field texture), its Depth map view, and rain |
| `src/ui/panels.js` | Model controls, readouts and tools |
| `src/ui/hud.js` | Map furniture: about drawer, zoom, compass, folding panel, drop a file anywhere |
| `src/camera/walk.js` | Walk mode: first-person movement, wading, swimming, house collision |
| `src/ui/walkhud.js` | Walk mode furniture: depth and hazard gauge, mini-map, touch stick |
| `src/camera/tour.js` | Tour camera: spline flights between viewpoints, slow turn at each stop |
| `src/ui/tour.js` | The guided tour: stops, story cards, and when the model runs and pauses |
| `src/audio/sound.js` | Procedural rain and running-water sound, driven by the model (off until you turn it on) |
| `src/ui/settings.js` | Settings: quality, tilt-shift, sound |
| `src/main.js` | Startup and the frame loop |
| `tests/solver-test.mjs` | Headless solver test (Node) |

three.js (r187) is installed from npm and bundled. geotiff.js loads from a CDN only when you drop a `.tif`. Every house, tree and car is generated in code from a fixed seed; there are no downloaded models or textures.

## Limits

- **It is not a flood map.** For a real property in Brisbane, use Brisbane City Council's FloodWise Property Report.
- The river level is held at the tile edge, not routed down from the catchment and dams. Every edge cell is held at that level, so low ground that runs off the tile fills from the edge. On the sample, a 2022-like flood never tops the river bank; water reaches the streets up the creek, in from the top and bottom edges, and from rain.
- No stormwater pipes, backflow valves or fences. A bare-earth elevation model has no buildings at all.
- Trees, fences, cars, driveways and street lights are scenery. They are drawn finer than the model's 6 m cells and do not change how water flows.
- The realistic water is smoothed and decorated (ripples, foam, rain) for looks. The legend's Depth map switch shows the model's own cells.
- 6 m cells smooth away kerbs and gutters. Very shallow cells are clamped at zero depth, so water volume is not exactly conserved.
- Sound and the tilt-shift focus are presentation only. Sound loudness follows the model's rain and flow, but the sound itself is generated noise.
- Walk mode reads depth and speed blended from the nearest 6 m cells, not the current at one spot. House walls stop you; fences, trees and cars don't.
- The walk gauge's hazard classes (H1–H6) follow Australian Rainfall and Runoff (Smith and others, 2014). They describe the water, not whether a person would be safe in it. Never walk or drive into floodwater.
- The model has not yet been checked against a real recorded flood. That comparison is the next step.

## Roadmap

1. Bundle one real Brisbane tile that flooded in 2022 and overlay Brisbane City Council's open 2022 flood extent, to show honestly how well the model matches.
2. Add a flux limiter for mass conservation, and show a volume balance.
3. Move the solver to WebGPU compute for 1–2 m cells, keeping the CPU path as a fallback.
4. Add building footprints, a shareable view link, and a slow-motion replay of the flood front.

## Licence

[MIT](LICENSE).
