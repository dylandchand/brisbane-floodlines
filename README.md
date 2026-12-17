# Brisbane Floodlines

A browser flood simulator. A real 2D shallow-water model (one depth and flow per 5 m square, averaged top to bottom, as most city flood models work) runs live in the page, over a 3D model of Brisbane's CBD as it stands today. The ground comes from the State's 2019 LiDAR survey, the buildings are OpenStreetMap footprints at their mapped heights, and Council's stormwater pipes run underneath. Play back the February 2022, January 2011 or January 1974 flood in one to ten minutes, following the river as it was recorded, and score the result live against Brisbane City Council's maps of where those floods reached. Or switch to the live model and raise the river yourself.

Build a levee, move the depth probe, or press the walk button to stand in the street at eye height: a figure shows where you'll land and what's there (a click on a building or the river puts you at the nearest door or bank), and the camera swoops down to street level. You wade slower as the water deepens, and the gauge reads the depth, flow and flood hazard class at your feet. A time bar keeps play, the clock and "Jump to the peak" at hand, and sound comes on with your steps and the water around you. The Tour button (or "Follow the flood, stop by stop" in the simple view) tells the story of the flood showing in eight stops: the river's slope, water getting behind the riverfront, water coming up through the drains, the first main road under, the fastest hour, the peak against Council's map, and where the two disagree. Each stop is a moment of the recording, so the figures on the cards are the model's. One click away is a made-up sample suburb with rain, a creek and its own guided tour. You can also drop in a LiDAR elevation tile to flood your own street.

A first visit asks how you'd like to look. **Just show me the floods** opens a simple view for people who came to see where Brisbane floods: three big buttons for 2022, 2011 and 1974, Play and "Jump to the peak", the timeline, Council's mapped extent as one switch, two plain sentences about the moment on screen (the river's height, how many buildings have water at the door), and a short card on getting around with a mouse or a touch screen, with labels on the walk and reset-view buttons. **Explore the model** is the full panel described here. The choice is remembered, and Settings switches between them at any time without reloading. While the city loads, a single bar names each step and the camera turns high over the river; when the first flood is ready it glides down over South Brisbane, and the simple view opens a few hours before the peak, with water already in the streets. Tap any spot or building to see the water there in plain words (ankle, knee, waist deep), the deepest it got, its ground against the river, and whether Council mapped it under water in 2022, 2011 and 1974; or use **Find a place** to fly to a street, park or suburb. The map is labelled with suburbs, parks and street names from OpenStreetMap.

It is a teaching and exploration tool, **not a flood map**. See [Limits](#limits).

## Run it

You need Node 20 or later. The site builds with [Vite](https://vite.dev/) into plain static files.

```sh
npm install
npm run dev          # then open http://localhost:5173/
npm run build        # static site in dist/
npm run preview      # serve dist/ at http://localhost:4173/
```

The 3D view uses WebGPU where the browser has it and WebGL 2 otherwise; the live model runs on WebGPU compute where it can (`?cpu` keeps it on the CPU). Add `?webgl` to the address to force WebGL 2, or `?quality=low` for the lighter phone setting. The settings button beside the map controls picks the quality level (Auto lowers it if frames slow down), the miniature tilt-shift focus, and sound.

Tests run headless in Node:

```sh
npm test             # every sample preset, free-running and frame-paced; about a minute
npm run test:cbd     # every CBD preset, plus the scores against Council's maps; about ten minutes
npm run test:drains  # the stormwater pipe model: made-up tiles with known answers, then the CBD; about five minutes
npm run test:record  # 2022, 2011 and 1974 following the recorded river, scored; 30 to 65 minutes each (npm run test:record -- 2011)
npm run test:replay  # the recording format round trip, and a live hand-off from the 2022 peak; under a minute
```

The GPU solver (`src/sim/gpu.js`, the same model on WebGPU compute) can't run in Node, so its check is a page: with `npm run dev` running, open `/tests/gpu/` (the sample's presets) or `/tests/gpu/?cbd` (2022 and 2011 on the CBD with the drains on, `&drains=0` without; `&hours=2` to shorten). Each scene runs on the CPU and on the GPU from the same start and must agree on land wet, buildings wet and the pipes' totals, keep the water budget, and make no water. `/tests/gpu/?full` runs the three recorded floods whole on the GPU (about 30–70 seconds each, where the CPU takes 35–70 minutes) and scores them against Council's maps beside the CPU's scores. The live model runs on the GPU wherever the browser has WebGPU (the attribution line then says "model on the GPU"), and on the CPU otherwise, or if the GPU fails mid-run; `?cpu` keeps it on the CPU.

Each preset runs twice: once free-running, and once driven frame by frame the way the browser drives it. Both runs must agree, stay finite and stay physically plausible. GitHub runs `npm test`, `npm run test:replay` and the build on every push (`.github/workflows/test.yml`); the long CBD runs stay local.

The link preview (`public/og.jpg`) is a still of the 2022 peak captured from the page, with the title added by `node tools/og.mjs <still.png>` (steps in the script). The preview tags need the site's full address: set `SITE_URL` in `.env.local` before `npm run build`. Shared links carry their moment after the `#`, which link previews never see, so every link shows the same picture.

## How we checked it

Each CBD preset raises the river to that event's City gauge peak, with the river sloping upstream and downstream of the gauge (see [The river's slope](#the-rivers-slope)) and Council's stormwater network underneath (see [Drains](#drains)). It can do so two ways. **Recorded flood** (the page's default) follows the level recorded at the gauge, from the last reading at 2 m before the peak to 12 hours after it: 42 hours for 2022 and 2011, 66 for 1974 (see [Gauge records](#gauge-records) and [Recordings](#recordings)). The **live model**'s quick rise climbs 1.5 m an hour and stops 1.5 hours after the peak. The model's extent is the deepest water each cell saw. It is scored on open land (no river or building cells) against Council's mapped extent, next to a "bathtub" fill: every patch of ground below the river's peak beside it that connects to the river.

| Event | Council mapped (ha) | Model CSI, recorded flood | Model CSI, quick rise | Bathtub CSI | No drains, quick rise | Flat river, no drains, quick rise | Wet in both | Missed above the peak | Missed, cut off | Missed, reachable | Model only |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Feb 2022 | 30.8 | 0.79 | 0.76 | 0.62 | 0.60 | 0.50 | 24.9 | 2.6 | 2.9 | 0.3 | 0.7 |
| Jan 2011 | 44.0 | 0.85 | 0.75 | 0.71 | 0.61 | 0.45 | 40.4 | 1.8 | 1.6 | 0.1 | 3.5 |
| Jan 1974 | 72.3 | 0.73 | 0.72 | 0.72 | 0.71 | 0.60 | 57.9 | 12.9 | 0.8 | 0.6 | 7.3 |

CSI (the critical success index) is the area wet in both maps over the area wet in either. A perfect match scores 1. "No drains" is the same model without the pipes; "Flat river" also holds the river at the gauge level across the tile, as it was before the slope. The areas are from the gauge record runs. Measured 9 December 2026 with `npm run test:record` and `npm run test:cbd`.

- **With the drains, the model beats the bathtub** in 2022 and 2011 and ties it in 1974. The river backs up the pipes and spills from street drains into low ground it can't reach over the surface: over the gauge record, 90% of South Brisbane's 4.3 ha pocket in 2022 and 84% of the Botanic Gardens hollow.
- **Time matters.** The quick rise spends under two hours within half a metre of the peak; the recorded rivers spent 12 hours there in 2022, 22 in 2011 and 30 in 1974. In 2011 the low CBD around Albert, Charlotte and Margaret Streets (5.1 ha) ends 81% wet over the gauge record against 17% in the quick rise, and CSI rises from 0.75 to 0.85.
- **It rarely floods ground Council kept dry**, and the drains add only 0.1 to 0.4 ha of it.
- **The slope lifts every event by 0.10 to 0.16**, mostly by reaching South Brisbane, upstream of the gauge.
- **What's still cut off.** In 2022, three small CBD pockets near Margaret Street (1.5 ha) stay dry with the backflow valves shut, even over the 42-hour record; their nearest open outlets are 1.4 to 2 km of pipe away.
- **In 1974, 13 ha of Council's extent sit above the river's peak**, spread across the tile. The model can't explain them; the 1974 map was drawn from records of the time, on ground that has changed since.

In the page, the panel's "Council's flood map" row draws the chosen map's outline and scores the run you are watching.

**How high the water stood.** Surveyed flood heights for the city aren't open data, so `npm run cbd:levels` reads heights off Council's maps: where a mapped edge crosses gentle open ground, the water stood between the ground just inside and just outside it. Against the model's highest water within 15 m, model minus Council is typically −0.04 m in 2022 (82% within 0.3 m, over the 80% of 1,144 edges the model's water reaches), +0.23 m in 2011 (63%) and +0.50 m in 1974 (23%). In 2011 the held river itself stands 0.30 m above Council's edges (0.56 m in the first kilometre upstream of the gauge), so the gap is the river's slope, not the land. The 1974 map can't be one water surface.

**How sure it is.** `npm run cbd:ensemble` re-runs the 2022 and 2011 recordings with one input changed at a time, and `npm run cbd:spread` compares them:

| Run | 2022 CSI | 2022 buildings wet | 2011 CSI | 2011 buildings wet |
|---|---|---|---|---|
| As recorded | 0.79 | 74 | 0.85 | 158 |
| River slope ×0.7 / ×1.3 | 0.72 / 0.82 | 61 / 84 | 0.85 / 0.83 | 142 / 161 |
| Grates 25% / 75% blocked | 0.79 / 0.78 | 74 / 74 | 0.85 / 0.85 | 158 / 157 |
| Manning n 0.025 / 0.05 | 0.79 / 0.79 | 74 / 74 | 0.85 / 0.85 | 159 / 158 |
| Valves the other way | 0.80 | 82 | 0.76 | 114 |

Only the slope moves peak depths (about ±0.15–0.20 m); grates and roughness move them by under a centimetre, because these floods back up until level with the river. The valves decide which buildings get water, not how deep (2011's valves were fitted after that flood, so that run is a what-if). A 30% gentler 2011 slope matches Council's edges far better (+0.05 m) at the same CSI; it isn't adopted, because tuning to the map the model is scored against would be circular.

## How it works

The model is the **local-inertial** form of the shallow-water equations (Bates, Horritt and Fewtrell, 2010), the scheme behind LISFLOOD-FP. It stays stable when water runs onto dry ground.

- **Grid.** Each cell holds a ground elevation `z` and a water depth `h`; each shared edge holds a flow `q` in m²/s. The CBD is 400 × 420 cells at 5 m; the sample is 160 × 160 at 6 m.
- **Flow.** `q = (q − g·hf·dt·∂η/∂x) / (1 + g·dt·n²·|q| / hf^(7/3))`, with Manning's n = 0.035 everywhere. On the CBD, face flows are lightly smoothed (θ = 0.7, de Almeida and others, 2012) to keep the cells beside the held river steady.
- **Continuity.** Depth changes by the net flow across each cell's edges, plus rain. A flux limiter scales a cell's outgoing flows back when they would take more than it holds, so depths never go below zero and no water is made or lost. `budget()` in solver.js keeps the count for the free (not held) cells: what came from the river, the rain and the drains against the change in what the land holds; the panel shows it, recordings store it per frame, and `npm test` and the recorder fail if it is off by more than 0.01% or the depth clamp makes over a cubic metre. Over the sample's presets it is out by under a cubic metre.
- **Time step.** `dt = min(3 s, C·Δx / √(g·h_max))`, with C = 0.7 (0.6 on the CBD). Steps are never cut short to fit an animation frame, because mixing long and short steps makes this explicit scheme unstable. Leftover time carries into the next frame.
- **Boundaries.** On the CBD, the river's own cells are held at the level you set for the City gauge, which moves toward your setting at 1.5 m per hour (or follows the gauge record), and land at the tile edge is a wall. In a flood the held river slopes: higher upstream of the gauge, lower downstream (see below). The river's own flow isn't modelled, so faces between two river cells carry none. On the sample and on dropped tiles, every edge cell is held at the level.
- **Buildings.** Each CBD footprint the 5 m grid resolves is a solid wall. A building counts as wet when water deeper than 15 cm reaches the ring of cells around it.

### The CBD tile

`npm run cbd:fetch` downloads the sources into `data-raw/` (about 55 MB, not committed), and `npm run cbd:build` writes the tile into `public/data/cbd/` (about 1 MB, committed). `npm run cbd:fetch photo` and `npm run cbd:photo` fetch the State's 2022 aerial photo (30 MB at 25 cm) and bake the optional ground drape (3.8 MB at 0.5 m, 1 MB at 1 m for phones). `npm run cbd:survey` reads the photo into the scene: 8,347 tree crowns with their sizes and colours, roof colours for 1,085 buildings, and lawn and ground under trees at 1 m. `npm run cbd:streets` draws the streets from OpenStreetMap: carriageways at their kerb-to-kerb width from the number of lanes, kerb returns rounded at corners, footpaths out to the building line, and malls and paths, as distance fields at 1 m so kerbs stay sharp close up. `npm run cbd:landcover` (after `cbd:survey` and `cbd:streets`, seconds) draws the ground's cover at 1 m into `landcover.webp`: lawns from OpenStreetMap's parks, grass, gardens and woods, with larger patches the photo saw outside them, as a distance field so their edges stay clean; soil under the grass from the photo; and the riverbank's rock and mud from the 2019 LiDAR's slopes and levels. The scripts are in `tools/cbd/`. The river bed is made up, because LiDAR doesn't see through water, and `npm run cbd:roofs` sets building heights from the State's 2019 LiDAR point cloud (ordered free from ELVIS and unpacked into `data-raw/cbd/lidar/`, 9 tiles, about 1 GB): the 90th percentile of each roof, which matches OpenStreetMap's explicit height tags to a median of 0.3 m, with 133 towers on podiums split into tiers. Run it again after `cbd:build`, which rewrites the buildings from OpenStreetMap. `npm run cbd:roofshapes` (after `cbd:roofs`, about 2 minutes) fits the roofs that slope from the same points and writes `roofshapes.bin` (265 KB); it uses Delatin (ISC licence) to mesh them. `npm run cbd:roofplant` (after `cbd:roofshapes`, seconds) finds what stands on the flat roofs in the same points and writes `roofplant.json` (42 KB). `npm run cbd:roofphoto` (after `cbd:roofplant`, under a minute) cuts every drawn roof out of the 2022 photo into `roofphoto.webp` (0.8 MB at 0.5 m; 0.3 MB at 1 m for phones), which the page loads after the first flood: each roof shifted to where it lies in the photo (a tall building's roof leans away from the camera), what leans over it left out, the shadows on it filled from the lit roof round them (other buildings', and its own plant's, cast from the LiDAR's surface), the photo's own plant cleared round the plant boxes the page draws, and the photo's morning light softened so the scene's own sun lights the roofs. `npm run cbd:trees` does the same for the trees: 6,500 of the photo's 8,347 crowns get their height from the vegetation points (median 10.3 m; the rest, planted since 2019 or misread in the photo, keep a height from their crown width). Run it again after `cbd:survey`. `npm run cbd:walls` (after `cbd:roofs`) measures facades from the same point cloud and the photo (how much of each wall is glass, storey heights, wall colours) into `data-raw/`; run `cbd:build` and `cbd:roofs` again to carry them into `buildings.json`. `npm run cbd:fetch wikifacts` saves floors and materials from Wikidata for the buildings OpenStreetMap links to it. `npm run cbd:shopnames` (seconds) lists the named shops, cafes and the like that OpenStreetMap maps inside each building in `buildings.json`, for the shop signs; `cbd:build` does the same.

### The river's slope

A flood runs downhill, so the river stands higher in South Brisbane than at the City gauge. The held river follows the gradient between gauges in the Brisbane River Catchment Flood Study (Milestone Report 3, BMT WBM 2015, Table 3-4), not anything fitted to Council's maps:

| Event | City gauge (m AHD) | Rise upstream, to Highgate Hill (m/km) | Fall downstream, to Breakfast Creek (m/km) |
|---|---|---|---|
| Jan 2013 | 2.32 | 0.048 (modelled) | 0.028 (recorded) |
| Jan 2011 | 4.46 | 0.351 (modelled) | 0.270 (recorded) |
| Jan 1974 | 5.45 | 0.356 (recorded) | 0.344 (modelled) |

Each slope uses gauge records at both ends where there are two, and the study's modelled levels at both ends otherwise. The slope is read off this table at the current City level (flat at a 1.2 m high tide, held at the 1974 slope above it), so 2022, which the study predates, falls between 2013 and 2011. Distance along the river is measured on the OpenStreetMap centreline, placed using the study's bridge distances (AMTD); the City gauge sits at 22.73 km. At the 2011 peak the tile's west edge, 3.3 km upstream, is held 1.2 m above the gauge.

### Drains

Council's stormwater network (`npm run cbd:fetch drains`, built by `tools/cbd/drains.mjs` into `public/data/cbd/drains.json`) runs under the CBD: 62.5 km of pipe, 1,139 street drains, 973 manholes and 68 outlets to the river. Only about 3 in 10 pipe levels are recorded, so the rest are filled in along the network.

- **Pipes** carry water by the same local-inertial rule as the surface, written for a whole pipe and pressurised when full (Manning's n = 0.013). They run in their own short sub-steps inside each surface step.
- **Street drains** take water in through the grate and kerb opening (the lesser of weir and orifice flow, with the usual design blockage allowances) and push it back out when the pipe water stands above the street. Manholes are sealed.
- **Outlets** meet the river at its held level. The backflow valves at Margaret Street, the only ones Council lists in the tile, let water out only; Council fitted them after 2011, so the 2011 and 1974 presets run with them open.
- **Water is conserved** in the pipes to under a litre over the 2022 run (`npm run test:drains`), and halving the pipes' sub-step changes the result by 0.2%.

In the page, the panel turns the drains and valves on and off, and the Depth map view draws the pipes, shaded by how full they run.

### Gauge records

The recorded floods drive the river from the level recorded at the City during each flood (`npm run cbd:fetch gauge`, built by `tools/cbd/gauge.mjs` into `public/data/cbd/gauge.json`, about 20 KB), and the clock shows the date and time.

- **2022 and 2011:** Seqwater's Brisbane City gauge (143838A), from the Bureau of Meteorology's Water Data Online, already in metres AHD and every 10 minutes. The records peak at exactly the published 3.85 m and 4.46 m.
- **1974:** the Port Office tide gauge (046006B), hourly, measured from its own low-tide datum. Maritime Safety Queensland doesn't publish that datum's height, and says to work it out from a benchmark: the gauge's benchmark, PSM 10210, is 5.185 m AHD in the State's survey control register, so AHD = reading − 1.254 m. The record then peaks at 5.43 m, 2 cm under the published 5.45 m. Missing hours are filled in linearly.
- **Replay:** from the last reading at or below 2.0 m before the peak (1974 starts at 1.80 m) to 12 hours after it. Low ground joined to the river starts filled to the river's level, and so do the pipes joined to an open outlet: starting them dry sent a small wave up the bank, and a surge up through the street drains.

### Recordings

Following the gauge record live takes 30 to 50 minutes in the browser, so each event is run once ahead of time and played back. `npm run cbd:record` (or `npm run cbd:record -- 2011`) runs the same code as `npm run test:record`, with the presets' drains and valves, and writes `public/data/cbd/replay-2022.bin`, `replay-2011.bin` and `replay-1974.bin` (1.3, 1.8 and 3.3 MB). Each saves the water every 10 simulated minutes: depth on a square-root scale to 8 m (about 0.5 cm in shallow water, 5 cm at 6 m), flow speed to 0.05 m/s, and the level in every drain pit. Only cells that ever get wet are stored, and every 2 hours of the event is compressed separately, so the page decodes only what it shows and can jump anywhere. The format (`src/sim/replay.js`) names its tile and grid, so it isn't tied to this one. `npm run cbd:milestones` then reads the recordings and writes `public/data/cbd/milestones.json` (14 KB): the buildings wet in each frame, the timeline's milestones and the spots the story visits, for the real floods and the what-ifs.

The page blends between saved frames, so orbiting, walk mode, the probe, the Depth map and the live score work as they do in the live model, and a recording ends on the same scores. A timeline under the clock shows the river level and the buildings with water at the door across the event, with milestones (water reaching buildings back from the river, the first main road under water, the fastest rise, the most buildings wet) and a line naming the next one; click or drag to jump. The scene is lit by the sun where it stood over Brisbane at that hour, and by night after dark (Settings turns this off). The link button by the map controls copies a link that opens the same flood at the same moment, from the same view. Building a levee or changing the rain, drains or valves hands the moment you are watching to the live model, which carries on following the same record.

### What if, and every flood at a spot

`SCENARIOS` in `src/sim/terrain.js` lists what-ifs: a recorded flood with one thing changed, recorded like the real ones (`npm run cbd:record -- whatif`, or by key, `-- 2022-sea80`) into `replay-<key>.bin`. So far: 2022 and 2011 with the whole river lifted 0.8 m, the sea-level rise Queensland plans for by 2100. At their worst, 116 buildings have water at the door instead of 74 in 2022, and 245 instead of 152 in 2011 (1.9 and 2.5 MB). The switch "What if the sea were 0.8 m higher?" plays one in place of its real flood at the same moment, and a line under the timeline (with a dashed line on it) compares buildings and land wet with the real flood at the same hour.

`npm run cbd:places` also writes `addresses.json` (OSM addresses and building names) for Find a place, and `npm run cbd:milestones` writes `spots.bin`: per recording, each cell's deepest water and when it first stood over 5 cm. Tap a building, or find it by address, and the card lists every flood there beside Council's maps.

"Set beside another flood" (under Council's switch, and under Council's map row in the full view) draws a purple line where another real flood reached at its worst, from the same `spots.bin`, while one plays: 2011's reach over the 2022 flood, say, or the real 2022 flood beside its sea-level what-if. A line under the buttons gives that flood's most buildings and land wet (`milestones.json`), and pointing at the map says where it flooded. Share links carry it as `beside=2011`.

### Bring in your own terrain

Drop a GeoTIFF (`.tif`) or ESRI ASCII grid (`.asc`) onto the page. It is averaged down to about 160 cells across, and nodata cells become walls. Your file stays in the browser tab; nothing is uploaded.

In Queensland, LiDAR more than three years old is free from [ELVIS](https://elevation.fsdf.org.au/), Geoscience Australia's elevation portal.

## Project layout

| Path | What it is |
|---|---|
| `index.html`, `styles.css` | The page |
| `src/sim/solver.js` | The model: state, time step, frame pacing, summary figures. No DOM. |
| `src/sim/terrain.js` | The sample suburb, the CBD loader and the scenario presets. No DOM. |
| `src/sim/drains.js` | The stormwater pipe model, coupled to the surface. No DOM. |
| `src/sim/validate.js` | Scoring against Council's mapped extents, and the bathtub baseline. No DOM. |
| `src/sim/dem-import.js` | Reading and resampling `.tif` / `.asc` elevation files |
| `src/sim/replay.js` | The recording format: writing, reading and decoding saved floods. No DOM. |
| `src/sim/worker.js`, `client.js` | The model runs in a Web Worker; the page sends edits and gets depths back each frame. `client.js` also plays recordings. |
| `src/sim/gpu.js`, `gpu-drains.js` | The same model on WebGPU compute, surface and pipes, run by the worker wherever WebGPU is there (`?cpu` to opt out). No DOM. |
| `src/render/` | Renderer, camera, post-processing (ambient occlusion, tilt-shift), sky, sun and shadows |
| `src/world/` | Ground (with detail up close, `grounddetail.js`), houses, trees (`trees.js`), cars and street lights; CBD buildings (`city.js`), bridges (`bridges.js`), street markings and traffic (`streets.js`, moving in `traffic.js`, road closures drawn by `closures.js`), people on the footpaths (`people.js`), signals, street names, parking signs and bollards (`streetlife.js`), Council's extent overlay (`extent.js`) and the drawn pipes (`pipes.js`) |
| `src/water/` | The water surface (drawn from a per-cell field texture), its Depth map view, and rain |
| `src/ui/mode.js` | The simple view: first-visit choice, year buttons, plain-language readout, getting-around help |
| `src/ui/panels.js` | Model controls, readouts and tools |
| `src/ui/scorecard.js` | The live score against Council's map |
| `src/ui/timeline.js` | The playback timeline under the clock, with buildings wet and milestones |
| `src/ui/labels.js` | Landmark labels on the CBD |
| `src/ui/hud.js` | Map furniture: about drawer, zoom, compass, folding panel, drop a file anywhere |
| `src/camera/walk.js` | Walk mode: the swoop down and up, first-person movement, wading, swimming, wall collision |
| `src/ui/walkhud.js` | Walk mode furniture: picking a spot, depth and hazard gauge, time bar, mini-map, touch stick |
| `src/world/stand.js` | The figure showing where you'll stand while picking a spot |
| `src/camera/tour.js`, `src/ui/tour.js` | The guided tour: the sample suburb's stations, or the CBD flood story |
| `src/ui/share.js` | Links to a moment and view, in the URL hash |
| `src/ui/story.js` | The CBD flood story's stops, built from the recording and its milestones |
| `src/audio/sound.js` | Procedural rain, running-water and footstep sound, driven by the model (off until you turn it on or start walking) |
| `src/ui/settings.js` | Settings: quality, tilt-shift, sound |
| `src/main.js` | Startup and the frame loop |
| `tools/cbd/` | Fetching and building the CBD tile, and recording its floods |
| `tests/` | Headless solver tests (Node), and the GPU check page (`tests/gpu/`) |

three.js (r187) is installed from npm and bundled. geotiff.js loads from a CDN only when you drop a `.tif`. Every house, tree and car is generated in code from a fixed seed; there are no downloaded models or textures.

## Limits

- **It is not a flood map.** For a real property in Brisbane, use Brisbane City Council's FloodWise Property Report.
- On the CBD the river's surface is held, not routed from the catchment and dams. Its slope is a straight line between gauges; the real profile steps at bends and rock ledges. 2022's slope is interpolated, because the flood study predates it. The slope depends only on the level, so it is the same on the rise as on the fall.
- Quick rise stops 1.5 hours after the peak and the tide doesn't move; real floods stayed high far longer. The recorded floods fix both, but start at 2 m with low ground beside the river (and the pipes joined to it) already filled, and its 1974 levels are converted from the Port Office gauge's own datum (the record peaks 2 cm under the published level).
- A recording is one run with the presets' drains and valves and no levees, saved every 10 minutes and blended in between, with depth and speed rounded as above. Editing hands over to the live model with the water in place but none yet moving.
- The stormwater network is Council's records, gaps and all: about 7 in 10 pipe levels are filled in, 155 unconnected street drains get an assumed pipe, and pipe groups that never reach the river only store water. Drain blockage is the usual design allowance, manholes are sealed, and which outlets carry the Margaret Street valves is a guess from Council's map. Valves are either shut or open; they never leak or jam.
- A spot's card gives, in brackets, the lowest to highest deepest water over re-runs of 2022 and 2011 with one input changed at a time (river slope ±30%, grates 25% and 75% blocked, Manning n 0.025 and 0.05, 2022's valves the other way; `npm run cbd:ensemble`, then `npm run cbd:spread -- --write` for `ranges.bin`). The legend's "Unsure edge" switch dots the land that floods in some of those runs and not others (5.8 ha in 2022, 5.9 ha in 2011). Nearly all of it is the slope, and the ±30% is a judgement, not a measured uncertainty. 1974 and the what-ifs weren't re-run.
- No flood gates, pumps or basements. CBD presets have no rain, because Council's maps leave out overland flow.
- The what-if lifts the whole recorded river 0.8 m (Queensland's 2100 planning allowance), an upper bound: in a big flood the City reach rises by less than the sea. Nothing else changes, and Council has no map of it to check against.
- Address search covers what OpenStreetMap tags (about 1,200 addresses and building names in the tile), so many are missing. A spot's card gives the model's deepest water and first arrival per recording, not a property's flood level.
- Buildings are solid walls on a 5 m grid, so gaps narrower than a cell are closed. Building heights are measured from the 2019 LiDAR, except 117 of 1,339 buildings finished after mid-2019 or too small for it (OpenStreetMap's height, 85 of them guessed), windows are painted on, and bridge deck heights are measured from the 2019 LiDAR where it saw the deck, estimated elsewhere (bridges built since; river crossings from the clearances Maritime Safety Queensland publishes for shipping). Along the river the 2019 survey kept some decks in its ground (the Riverside Expressway), so the model's ground there stands a little high. Water passes under every bridge.
- On the map floodwater is drawn blue, as maps draw water, so it reads at a glance from above. At street level (walking, or zoomed in within about 130 m) it is the silty brown real Brisbane floodwater is, with the street reflected in it, and ripples and splashes round you as you wade (drawn for the look, as are the reflections and how far you see into it). `?silt` keeps it brown everywhere, `?blue` blue.
- The model holds the river at the gauge's level and slope and doesn't model its own flow, so the river's current (streaks and slicks moving downstream, faster mid-channel, slower by the banks and in the lee of bends), its boils, the wakes behind bridge piers and the debris drifting on it are drawn for the look. The speed is Manning's formula from the river's level and slope, about right in size but not measured; how much debris there is follows the level. Settings "Silty river in flood" draws floodwater brown from the map too above minor flood level (1.7 m at the City gauge). `?noriver` turns the drawn river off.
- The scores compare extent, and heights only along the edges of Council's maps: no surveyed flood heights or timings for the city are open data. Council's maps are reconstructions with errors of their own.
- The sample suburb is made up. A bare-earth elevation model has no buildings at all.
- Trees, fences, cars, driveways and street lights are scenery and don't change how water flows.
- Lawns, gardens, woods and paved squares follow the areas OpenStreetMap maps, with the larger patches of green the 2022 photo saw outside them, and of paving inside parks, added by simple rules; smaller ones are missed, and Streets Beach and the ponds are drawn as paving. Along the river the bank is drawn by how the 2019 LiDAR ground lies: rock where it drops steeply (the Kangaroo Point cliffs, seawalls), mud with mangrove roots where it shelves at the tide, grass down to the water elsewhere. Which bank is which is a rule, not a survey, and the stones, mud and roots are drawn for the look. In the malls and squares the paving pattern is set by the kind of place, not the real one; kiosks, artworks, benches and lamps stand where OpenStreetMap maps them, and the rest (more kiosks, planters, light poles, café tables) is placed by rule. The grates and raised beds round trees standing in paving, and the grass along lawn edges, are drawn for the look. With the aerial photo draped, the photo shows instead.
- South Bank's riverside parklands are drawn by hand in code (`src/world/southbank.js`, from `npm run cbd:southbank`): the Grand Arbour, Streets Beach, the Wheel of Brisbane, the Nepal Peace Pagoda, the Piazza's roof, the Clem Jones Promenade and the rainforest walk. Where they stand is measured (OpenStreetMap's lines and areas, the lagoon traced from the 2022 aerial photo, the river wall from the 2019 LiDAR, the Wheel, Pagoda roofs and Piazza masts read off the 2019 point cloud); their shapes are a likeness, and the columns' curl, the bougainvillea, the Wheel's spokes and capsules, the Pagoda's storeys, the Piazza's stage and seats, the balustrade, lamps, benches and planting are a guess. Drawing only: the model doesn't see them.
- Beyond the tile the land, river and suburbs are drawn for the view only: the ground is the State's elevation model, its colour the State's imagery basemap, and the buildings boxes from OpenStreetMap footprints, with heights guessed where none are tagged. The river there is held at the level the model has at the tile's edge, and no floodwater is drawn beyond the tile: the model ends at its edge.
- Up close, the paving joints and pavers, asphalt grain, grass, fallen leaves and each tree's limbs and clumps of leaves are drawn for the look. The 2022 photo and the 2019 LiDAR give a tree's place, crown size, height and colour, not its shape or species: each tree's form (palm, pine, fig, gum, spreading, or a tall narrow crown carried down the trunk) is guessed by `cbd:trees` from the crown's shape and the trees round it. A street tree's trunk stands on the footpath where the photo saw its crown over the road; how far it leans and how its crown spreads over the road are a rule. The paving pattern is made up.
- Traffic signals stand where OpenStreetMap maps them, but their posts are placed by rule (at the kerb by each stop line, across the junction, at both ends of a signal crossing), and the lights run a made-up 100 s cycle, not the junction's own. OpenStreetMap maps no road signs here, so the speed limit, one-way and no-entry signs are placed by rule from its road tags, and signs close together share a post. The moving traffic is made up: cars keep to their lanes, stop at red lights and give way by simple rules (right turns to oncoming traffic, the road without lights to the one with them, the smaller road to the bigger, then to the right), and take the lane marked for their turn where OpenStreetMap maps lane arrows (37 approaches), but otherwise don't change lanes, and a car kept waiting long enough goes anyway, so now and then two pass through each other. Their lights are on after dark. Road closures follow the model: a stretch of road is closed, junction to junction, once the model puts 5 cm of water on it, and barriers stand at its dry ends; real closures are set by Council and police, often earlier. How many cars are about follows a made-up weekday curve by the hour (fewer at weekends) and falls to a quarter as the river rises, since people were told to stay out of the city; it isn't counted traffic.
- People on the footpaths are made up too: they walk near you only, follow the kerb, cross at mapped crossings (waiting for the green man at signals), wait at bus stops and sit on benches, and keep out of water over 10 cm. How many follows a made-up weekday curve by the hour, fewer at weekends and as the river rises; it isn't counted footfall, and the model doesn't see them.
- Building facades follow the building only where something measures or shows how it looks (`npm run cbd:walls`, then cbd:build and cbd:roofs): the glass share of walls 15 m or more tall from how few returns the 2019 LiDAR got off them (glass mirrors the pulses away, so a glass tower behind louvres or balcony rails can read as solid); wall colour from the 2022 aerial photo where a tower's sunlit wall shows beside its leaning roof; storey heights from the LiDAR where its returns bunch at the floors; and about 25 landmarks read by eye from Wikimedia Commons photos (colour, glass, window bands), used as reference only. Everything else is drawn by type: heritage stone and brick where Council's City Plan lists a heritage or character place (built before 1940 by Wikidata where it knows), balconies on every apartment wall, shopfronts where OpenStreetMap maps shops, and a door on the side facing the nearest street. So is the facades' relief: fins or spandrel bands on some glass towers, ribbon windows on some offices, louvred screens and a lit crown on some towers, posts under deep awnings; which building gets which is a rule and a seeded draw, not its own design. Window rhythm, signs and doors are mostly made up; the names on about 470 shop signs are the shops OpenStreetMap maps inside the building, hung over the shopfront nearest each (not surveyed: the wall and the order along it can be wrong), and the depth of windows, the grain of walls and the rooms seen through shop windows by day are drawn for the look. Flat roofs show the 2022 aerial photo of the roof itself, shifted to where the roof lies in the photo and with other buildings' shadows lifted, so their plant, solar panels and pools are where the photo shows them, but flat, and can be off by a metre or two; the parapets, louvres on plant and fans on cooling towers are drawn by rule. `data-raw/cbd/facade-facts.csv` (not in the repo) lists, building by building, what decides each fact. Eleven landmarks (City Hall, Treasury, Customs House, Parliament House, St Stephen's Cathedral, Brisbane Square, 1 William Street, Riparian Plaza, Queen's Wharf, QPAC and GOMA) are modelled by hand in code: outlines and heights measured (OpenStreetMap, the 2019 LiDAR), main forms such as domes, towers, porticos, spires and the Sky Deck from published descriptions, and the number of columns and windows and most colours a guess.
- Roofs: 250 sloping roofs come from the 2019 LiDAR (`npm run cbd:roofshapes`): 235 fitted as a gable, hip, pyramid or shed where the points fit one to within 0.3 m, and 15 large modern roofs (the Convention Centre's saddles, tower crowns such as One William Street's) meshed from the points. The rest are drawn flat. On 578 flat roofs the plant rooms, lift overruns and screens are boxes measured from the same points (`npm run cbd:roofplant`: what stands over the roof's own level, squared to the walls); on the other flat roofs the plant is made up. Also flat: small roofs whose points are mostly noise, and heritage roofs, which came out lumpy and wait to be modelled by hand.
- At night the rooms behind lit windows, the light on the pavement in front of shops and lobbies, the downlights under awnings and the pools under street lamps are drawn for the look; which windows are lit is made up.
- Ground the flood has been over stays dark and glossy for a few hours and keeps a film of silt where the water stood deep; rain wets it too. How fast paving dries and how much mud a flood leaves are made up. At night wet paving mirrors lamps, lit windows and traffic signals, signals tint the ground round them and cars light the road ahead; all drawn for the look.
- A recorded flood plays under the weather of its day (Settings, "Weather of the day"): cloud, rain and haze every half hour from the Bureau of Meteorology's reports at Brisbane Airport, about 12 km north-east of the city, with the rain scaled so each day to 9 am adds up to what the city's gauge caught (where the gauge caught rain the airport didn't report, it is spread over that day's overcast hours). In 1974 the airport reported only every three to six hours, so that flood's weather is coarse. Drawn, not modelled: the model's city runs have no rain, and the clouds' shapes are made up. `npm run cbd:fetch weather` saves the records and `npm run cbd:weather` builds `weather.json` (16 KB).
- The lights under bridge decks and viaducts over land (a fitting every 17 m or so), the light they throw at night and the paler shade under them by day are drawn for the look; their places are a rule.
- At street level the glass mirrors the street from a reflection probe a few metres above you, redrawn as you walk (drawn for the look: what a window shows is only roughly placed, and glass beyond about 60 m mirrors only the sky). `?noprobe` turns it off; `?onemap` uses the single shadow map shadows had before.
- The realistic water is smoothed and decorated (ripples, foam, rain) for looks. The legend's Depth map switch shows the model's own cells.
- Cells of 5 and 6 m smooth away kerbs and gutters. All three floods run on 2 m cells (a million, on the GPU) matched Council's maps exactly as well as on 5 m (0.79, 0.85, 0.73). They counted 15–20% more buildings wet, partly because the ring around each building is drawn differently on the finer grid, and no record says which count is right. So the site stays on 5 m. The kerbs, footpaths and lane lines you see are drawn from OpenStreetMap for looks, with road widths estimated from lane counts, and the model doesn't see them. 
- Sound and the tilt-shift focus are presentation only.
- Walk mode reads depth and speed blended from the nearest cells, not the current at one spot.
- The walk gauge's hazard classes (H1–H6) follow Australian Rainfall and Runoff (Smith and others, 2014). They describe the water, not whether a person would be safe in it. Never walk or drive into floodwater.

## Roadmap

1. Done: the solver on WebGPU compute, keeping the CPU path as a fallback. The model, pipes included, runs on the GPU by default (a whole recorded flood in about 30 seconds instead of 35 minutes, with the same scores). A trial on 2 m cells scored the same as 5 m, so the site stays on 5 m.
2. A second tile where the floods did far more damage (Milton, Rosalie, West End), once the solver runs on the GPU.
3. Surveyed flood heights, to check depths and not only extent.

## Data and licences

- Ground: Queensland LiDAR Data, Brisbane 2019 and SE Queensland 2014 projects. © State of Queensland, CC BY 4.0.
- Aerial photo (CBD trees, roof colours, the roofs themselves, lawns outside the mapped parks, and an optional ground drape): Queensland Digital Orthophoto, Brisbane CBD 2022, 10 cm. © State of Queensland, CC BY-NC 4.0 (non-commercial use only).
- Buildings, roads, parks, bridges and trees: © OpenStreetMap contributors, ODbL 1.0. The CBD files derived from them (`public/data/cbd/`) are shared under the ODbL; see [their licence note](public/data/cbd/LICENCE.md).
- Flood extents: Brisbane City Council, Flood Awareness, Historic, Brisbane River floods (2022, 2011, 1974), CC BY 4.0.
- Gauge peaks: Brisbane City Council (2022), Queensland Reconstruction Authority (2011), Bureau of Meteorology (1974).
- Stormwater network: Brisbane City Council, stormwater pipes, gullies, manholes, junctions and end structures (existing), CC BY 4.0. Backflow valve locations: Council's "Backflow devices and dams" map (December 2020).
- Kerb markings (no-stopping lines, zones, parallel parking bays; drawing only): Brisbane City Council, Parking, Line locations, CC BY 4.0.
- Heritage facades (drawing only): Brisbane City Council, City Plan 2014 heritage, commercial character and pre-1911 building overlays, CC BY 4.0; building years, floors and materials from Wikidata, CC0. Facade glass share and storeys from the State's 2019 LiDAR (CC BY 4.0), wall colours from its 2022 aerial photo (CC BY-NC 4.0); Wikimedia Commons photos read by eye as reference only. Landmark forms (drawing only): Wikidata, CC0, and Wikipedia's descriptions.
- Footpath detail (drawing only): awnings from the State's Brisbane 2019 LiDAR (CC BY 4.0); bus stops, kerb ramps, benches, bins, bollards, traffic signals and street names from OpenStreetMap (ODbL).
- Parking signs (drawing only): Brisbane City Council, Parking, Sign locations, CC BY 4.0. The plates' wording comes from each sign's restriction type and the arrow from its direction; the hours on "specified times" plates aren't in the data, so a grey line stands for them.
- The land beyond the tile (drawing only): ground heights from the State's QldDem (© State of Queensland; © Commonwealth of Australia (Geoscience Australia, the Australian Hydrographic Office); © www.deepreef.org), CC BY 4.0; its colour from the Queensland Imagery Latest State Program basemap, CC BY-NC 4.0; water and buildings from OpenStreetMap through BBBike's Brisbane extract, ODbL 1.0.
- Gauge records: Feb 2022 and Jan 2011, gauge 143838A Brisbane River at Brisbane City, through the Bureau of Meteorology's Water Data Online; © Queensland Bulk Water Supply Authority (Seqwater), CC BY 3.0 AU. Jan 1974, Port Office tide gauge 046006B; Maritime Safety Queensland, CC BY 4.0. Benchmark PSM 10210 from the State's survey control register; © State of Queensland, CC BY 4.0.
- Weather (drawing only): half-hourly reports (1974: synoptic reports) from Brisbane Airport and daily rainfall at Brisbane (040913) and Brisbane Regional Office (040214); © Commonwealth of Australia, Bureau of Meteorology, through NOAA NCEI's Integrated Surface Database and GHCN-Daily. Data from outside the US in those archives is shared under WMO Resolution 40, which allows no commercial redistribution.
- River slope and bridge distances: Brisbane River Catchment Flood Study, Milestone Report 3: Detailed Model Development and Calibration (BMT WBM for the State of Queensland, 2015).

The code is under the [MIT licence](LICENSE).
