# Flood a Street

A browser flood simulator. A real 2D shallow-water model runs live in the page, over a 3D river suburb. You can raise the river, add rain, build a levee, and watch where the water goes, one street at a time. You can also drop in a LiDAR elevation tile to flood real terrain.

It is a teaching and exploration tool, **not a flood map**. See [Limits](#limits).

## Run it

It's a static site with no build step and no dependencies to install. ES modules don't load from `file://`, so serve the folder locally. Any static server works; the repo includes a zero-dependency one (Node 18 or later):

```sh
npm run serve        # then open http://localhost:8080/
```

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
| `src/solver.js` | The model: state, time step, frame pacing, summary figures. No DOM. |
| `src/terrain.js` | The sample suburb and scenario presets. No DOM. |
| `src/dem-import.js` | Reading and resampling `.tif` / `.asc` elevation files |
| `src/view.js` | three.js scene: ground, water, houses, probe |
| `src/ui.js` | Controls, readouts, tools, drop zone |
| `src/main.js` | Startup and the frame loop |
| `tests/solver-test.mjs` | Headless solver test (Node) |
| `tools/serve.mjs` | Local static server |

three.js r128 and OrbitControls load from public CDNs. geotiff.js loads only when you drop a `.tif`.

## Limits

- **It is not a flood map.** For a real property in Brisbane, use Brisbane City Council's FloodWise Property Report.
- The river level is held at the tile edge, not routed down from the catchment and dams.
- No stormwater pipes, backflow valves or fences. A bare-earth elevation model has no buildings at all.
- 6 m cells smooth away kerbs and gutters. Very shallow cells are clamped at zero depth, so water volume is not exactly conserved.
- The model has not yet been checked against a real recorded flood. That comparison is the next step.

## Roadmap

1. Bundle one real Brisbane tile that flooded in 2022 and overlay Brisbane City Council's open 2022 flood extent, to show honestly how well the model matches.
2. Add a flux limiter for mass conservation, and show a volume balance.
3. Move the solver to WebGPU compute for 1–2 m cells, keeping the CPU path as a fallback.
4. Add building footprints, a shareable view link, and a slow-motion replay of the flood front.

## Licence

[MIT](LICENSE).
