# Flood a Street

A browser flood simulator: a real 2D shallow-water model running live in a web page, over a 3D suburb, in the spirit of verne.sh (a real model, computed live, explorable, honest about its limits). Started 8 Dec 2026.

This repo is public. Keep personal details, private links and credentials out of tracked files; they belong in `CLAUDE.local.md`, which is gitignored.

## Where things stand

- `index.html` + `styles.css` + `src/**` is a Vite project (`npm install` first). `npm run dev` serves http://localhost:5173/; `npm run build` writes the static site to `dist/` (gitignored); `npm run preview` serves `dist/` on 4173. `.claude/launch.json` has `dev` and `preview`.
- Hosting: Cloudflare Workers static assets, on a workers.dev subdomain (URL in `CLAUDE.local.md`).
  - `npm run deploy` runs `vite build` then `wrangler deploy`, using `wrangler.jsonc`: assets from `dist/`, no server code, no account ID in the file.
  - `public/_headers` caches `/assets/*` for a year (fingerprinted) and `/data/*` for a day.
  - wrangler is pinned to 4.86.0, the last release that runs on Node 20 (4.87+ needs Node 22).
  - First deployed 8 Dec 2026 from branch `cbd` at checkpoint 3.
- Vite is pinned to 6.4.6 because this machine has Node 20.11 and Vite 7+ needs Node 20.19 or later. three is pinned to 0.187.0. Pin new dependencies to releases at least two weeks old.
- `tests/solver-test.mjs` imports `src/sim/solver.js` and `src/sim/terrain.js` and runs every preset twice: free-running, and frame-paced through `advance()` the way the worker drives it. Run: `npm test`.
- Visual overhaul on branch `visual-overhaul` (plan: Phases 0–5, below) is complete: Vite, worker, WebGPU renderer, diorama world, water, walk mode, guided tour, and UI polish (map layout, adaptive quality, tilt-shift, sound, settings). Merged into `main` and pushed on 8 Dec 2026 (fast-forward to e7c1034). Next is the model roadmap, starting with a real Brisbane tile.
- Brisbane CBD tile, on branch `cbd` (plan: checkpoints 1–5 under "Brisbane CBD" below). Checkpoint 1 done: the offline pipeline and a first look (real ground, OSM buildings at their heights, the river held at the gauge level). Checkpoint 2 done: the events run on the real tile, with buildings counted wet and painted magenta, and `npm run test:cbd`. Checkpoint 3 done: scores against Council's maps (`src/sim/validate.js`), printed by `npm run test:cbd`. Checkpoint 4 done: window facades and roof plant, bridges and viaducts, landmark labels, walk mode in CBD streets, calmer city paving. Checkpoint 5 done: Council's extent drawn on the map, a live scorecard in the panel, the drawer rewritten for the CBD ("How well it matches" with the measured scores, limits, data credits), and the README. All five checkpoints are done; `cbd` is not merged or pushed yet. The CBD is now the default scene; the sample suburb is one click away and keeps the tour. (`cbd` was later merged into `main`, pushed and deployed.)
- Sloped river, on branch `river-slope` (committed 9 Dec 2026, later merged into `main`): the CBD's held river rises upstream of the City gauge and falls downstream, from published gauge peaks (see "River slope" below). Model CSI rose 0.10–0.16 per event.
- Drains, on branch `drains` (from `river-slope`; plan: checkpoints 1–4 under "Stormwater network" below). Checkpoint 1 done (not committed): Council's network fetched and built into `public/data/cbd/drains.json`, with levels filled, outlets joined to the river and the Margaret Street valves. Checkpoint 2 done (not committed): the pipe model in `src/sim/drains.js`, run from `step()`, loaded on the CBD in the page and worker, and `npm run test:drains`. Checkpoint 3 done (not committed): `npm run test:cbd` runs with drains and valves per preset, and reports pocket by pocket; model CSI 0.76 (2022) and 0.75 (2011) now beats the bathtub. Checkpoint 4 done (not committed): pipes in the Depth map view, spilling drains and valve rings, drain controls and readout in the panel, and the scorecard notes, drawer, limits and README rewritten. All four checkpoints are done; committed as 5b823d5, merged into `main`, pushed and deployed on 9 Dec 2026.
- Gauge records, on branch `hydrographs` (from `main`; committed as e7f2313, merged into `main`, pushed and deployed on 9 Dec 2026): the CBD's 2022, 2011 and 1974 presets can follow the recorded river (panel switch "Quick rise | Gauge record"), and `npm run test:record` scores those runs: model CSI 0.79, 0.85, 0.73. See "Gauge records" below. Checked in the browser (desktop, WebGPU) after the bank fill: a 2022 replay starts at 02:50 with 4.7 ha wet, as in the test. Not checked at phone width.

### Brisbane CBD tile

- Box: GDA2020 / MGA 56 (EPSG:7856), E 501570–503570, N 6960210–6962310 (2.0 × 2.1 km), 5 m cells (400 × 420). It runs from North Quay to the Story Bridge and past the tip of Gardens Point, with South Bank and Kangaroo Point across the river. Defined once in `tools/cbd/area.mjs`.
- `npm run cbd:fetch` downloads into `data-raw/cbd/` (gitignored, about 55 MB):
  - the Brisbane 2019 LiDAR 1 m DEM (and 2014 for patching), from the State's public image service `spatial-img.information.qld.gov.au/.../Elevation/DEM_TimeSeries_AllUsers/ImageServer` (rasters 70 and 69), as `format=bsq` raw float32 followed by a 1-bit validity mask;
  - OSM from the main API map call (Overpass mirrors were down on 8 Dec 2026);
  - Council flood extents from the ArcGIS feature services behind data.brisbane.qld.gov.au (the Council portal lists them with 0 records and links out).
- `npm run cbd:build` writes `public/data/cbd/` (about 960 KB, committed; `LICENCE.md` there says ODbL for the OSM-derived files):
  - `grid.bin`: per cell, ground Int16 cm, kind Uint8, flood bits Uint8 (1 = 2022, 2 = 2011, 4 = 1974);
  - `buildings.json`, `features.json` (bridges, trees), `meta.json`;
  - also `data-raw/cbd/preview.png`, a plan view to check by eye.
- Build rules:
  - **River:** LiDAR leaves water void, so cells at least half void and joined to the edge in a large body are river. Low ground below 0.5 m AHD joined to it (intertidal mud) is river too. The bed is made up: 1 in 6 banks to 9.8 m deep.
  - **Construction pits:** where 2019 is more than 2 m below 2014 (Queen's Wharf, Cross River Rail digs), 2014 is used. About 7.7 ha.
  - **Building heights:** OSM `height`, else `building:levels` × 3.5 m, else a guess (583 of 1,339 buildings on 8 Dec 2026). LiDAR roof heights need the classified point cloud: an ELVIS order (email required), not on the public image service, which has no DSM for Brisbane.
- Model:
  - kinds 5 (building) and 6 (park);
  - building cells are walls `WALL` = 10 m above the ground;
  - `S.held` lists the river cells held every step; land at the tile edge is then a closed wall, and held cells don't set the time step. Faces between two held cells carry no flow (`stillFaces` in solver.js);
  - `S.stage` is the City gauge reading; each held cell is held at `riverLevel(stage, c)` = stage + km·slope, from `S.riverKm` (per cell) and `S.profile` (stage → [rise per km up, fall per km down]); both null on the sample and DEMs;
  - `S.start` is the reset stage (sample 1.5, CBD 1.0, DEM null = target − 0.5).
- Speed probe (every cell wet, Node): 400 × 420 at 5 m is 7 ms a step, about 57× real time at 12 ms a tick; dry cells are cheaper. In the browser the CBD showed 66–150× real time early in a rise.
- CBD presets have no rain, because the Council extents they are checked against leave out overland flow. Peaks: 2022 3.85 m (BCC story map), 2011 4.46 m (QRA historical factsheet), 1974 5.45 m (BoM Brisbane lower brochure, Edward St gauge).
- **River slope.**
  - `meta.river` (from `tools/cbd/build.mjs`): the OSM "Brisbane River" centreline in local metres, with AMTD at each vertex. AMTD is anchored by the mean offset at five bridge crossings, using the bridge AMTDs from the structure sheets of BRCFS Milestone Report 3 (BMT WBM, Sept 2015); the crossings land within 0.09 km of the report. City gauge 540198 (Thornton St ferry) at AMTD 22.728 km. Held river in the tile spans −1.05 to +3.32 km from the gauge.
  - `riverKm` in terrain.js: each cell centre's nearest point on the centreline, minus the gauge AMTD.
  - Profile (`PROFILE_EVENTS`, `profileTable` in terrain.js): peak levels from Milestone Report 3 Table 3-4 at the City, Highgate Hill (AMTD 30.91) and Breakfast Creek mouth (15.46), [recorded, modelled]. A slope uses records at both ends where both exist, otherwise modelled at both ends, never mixed. Rise up / fall down (m/km): 2013 (2.32 m) 0.048 / 0.028; 2011 (4.46) 0.351 / 0.270; 1974 (5.45) 0.356 / 0.344. Interpolated linearly by stage from 0 at 1.2 m; held at 1974's above 5.45. 2022 predates the study, so it is interpolated. At the 2011 peak the west edge is 5.63 m, the east edge 4.18 m.
  - Not fitted to Council's maps (that would be circular). The real profile steps at bends and rock ledges (the report's words); this is a straight line between gauges.
  - **Bank leak.** With a sloped river, faces between held cells ran at about 2.2 m/s, and θ = 0.7 smoothing blended 15% of those fluxes into the bank faces beside them. That drove steady 2.3 m/s currents along the bank and humps 0.27–0.65 m above the highest held level. So faces between two held cells are zeroed every step (the river's own flow isn't modelled). The sample is unchanged.
  - `validate.js` uses the sloped surface too: `peakSurface(level)` per cell, the bathtub fills below it, and a miss is "above" when ground is above it.
  - `npm run test:cbd` now checks land against the *highest* held level, with 10 cm tolerance: overland flow from upstream can stand above the river beside it, and flow into the closed west edge left a 5 cm run-up puddle in 2022.
- **Stormwater network** (branch `drains`). Plan:
  1. Done: data. `npm run cbd:fetch drains` (any part name fetches only that part) downloads Council's `Stormwater_{Pipe,Gully,Manhole,Junction,End_Structure}_Existing` layers (same ArcGIS org as the flood extents) in EPSG:7856 with 50 m to spare, into `data-raw/cbd/drains-*.geojson`. `tools/cbd/drains.mjs` (called by build.mjs) writes `drains.json` (about 260 KB, columns): nodes (x, y, cell, type, invert, ground, levelFrom, river cell, valve, grate m², lintel m) and pipes (a, b, d, w for box sections, len, ia, ib, gully, sized, line). The preview draws pipes, outlets (magenta) and valved outlets (ringed).
  2. Done: pipe model in `src/sim/drains.js` (see "Pipe model" below); tests for stability and volume.
  3. Done: rescore with drains. `CBD_PRESETS[k].valves`: shut for High tide and 2022, open for 2011 and 1974 (fitted after 2011); `setPreset` passes it to `sim.setDrains`. Results under "Scores" below.
  4. Done: the page (see "Drains on the page" below).
  - **Drains on the page:**
    - The worker's frame carries `drains: { H, toRiver, toSurface, fromSurface }` (node levels transferred); the client copies them onto the mirror `S.drains`. `fetchCbd` loads `drains.json`; `sim.loadCbd(…, drains)` builds the network on both threads.
    - `src/world/pipes.js`: pipes as `LineSegments2` (three's wide lines, `Line2NodeMaterial`, 2.5 CSS px × pixel ratio; plain WebGPU lines are 1 px and vanished), positions rewritten each frame on the CPU at the drawn water surface of their cell or the ground, + 0.35 m; one colour per pipe from its fill (grey #46555d empty, blue #2f7fc1 filling, navy #0e3770 full). Shown in the Depth map view only. Magenta rings over gullies whose pit stands above the street water (spilling), ink rings at valved outlets (brown when open); instanced, radius 0.9% of the camera distance (at least 2.5 m). Hidden in walk mode (`setRoofFlags`) and when drains are off.
    - Panel (CBD only, `#drainBox`): drains On/Off, valves Shut/Open, "62 km of pipe", and a line with river inflow, spilled volume and drains spilling now. Presets set the valves. Legend keys for spilling drains, valves and (Depth map) pipes.
    - Checked in the browser on 9 Dec 2026 (WebGPU, desktop): rings over South Brisbane's pocket at 2:12 with 56 drains spilling, live CSI 0.70 rising; Realistic hides pipes; valve rings turn brown; sample hides the box. Not rechecked at phone width or with `?webgl`.
  - **Records:** pipes are drawn upstream to downstream (1,004 of 1,004 checked against USASSETID). Inverts of 0 or 999 mean unknown; only 776 of 2,816 drain pipes have a usable upstream invert, manholes 553 of 1,094. Council SL matches LiDAR (median 0.00 m), so levels are AHD. Diameters are strings ("375 MM"); gully grates "900 * 600" mm, lintels in m. Asset-ID topology is patchy; geometry is used instead.
  - **Build rules:** keep DRAIN and GULLY CONNECT; drop ROOF WATER, FOUL WATER, RISING MAIN, retired, and bridge-deck drainage (pipes more than half over the river, or with both ends more than 20 m out over it or off the tile; the Story Bridge had 14). Ends snap at 0.5 m; a pipe end or structure partway along another pipe splits it (202 T-junctions, 46 through-structures). Structures snap to nodes within 1.5 m; loose street and field gullies within 10 m of a node get an assumed 225 mm lead (155; `sized` 2). Node invert: own IL, else lowest pipe-end IL, else ground − recorded depth, else interpolated along the network (length-weighted, capped at 0.6 m cover over the largest pipe), else cover only. Nodes in river cells take the nearest land's ground. Outlets: end structures and dangling ends within 15 m of river, joined to the nearest river cell within 40 m. Valves: outlets within 300 m of Margaret Street's river end (OSM, nearest point to a river cell; local 1438, 907) and on the same bank.
  - **Result (9 Dec 2026):** 2,517 pipe lengths (62.5 km), 2,738 nodes (1,139 gullies, 973 manholes, 68 outlets, 92 edge), 114 connected groups, 61 reaching an outlet; 819 of 1,139 gullies drain to the river. Node inverts: 669 own record, 122 pipe record, 32 depth, 1,657 interpolated, 258 cover only. Outlet inverts −1.3 to 11.2 m (median 0.5). 5 valved outlets.
  - **Pockets:** of the cut-off misses, 8.3 of 8.8 ha (2022) and 8.3 of 8.7 ha (2011) have pits joined to a river outlet. The 2011 CBD pocket (5.1 ha, ground to 2.8 m) reaches 7 outlets, 4 valved; the 2022 South Brisbane pocket (4.3 ha) reaches 5, none valved.
  - **Pipe model** (`src/sim/drains.js`, pure; `S.drains`, built by `loadCbd(meta, buf, buildings, drainsJson)`; null on the sample and DEMs):
    - `step(dt)` calls `stepDrains(S.drains, S, dt)` first, so gully exchange moves with that step's face flows. `resetWater` empties the pipes.
    - Pipes: whole-pipe local-inertial flow, `Q = (Q − g·A·dt·ΔH/L) / (1 + g·dt·n²·|Q|/(R^(4/3)·A))`, n = 0.013, A and R of the circle or box at depth max(H) − max(invert) (full pipes run under pressure). Pipes under 5 m count as 5 m for the gradient (SWMM's conduit lengthening; T-junction splits left sub-metre pieces).
    - Nodes store volume: a pit (0.3 m wider than its largest pipe all round, at least 1 m²) plus half of each pipe, read back to a level through a 5 cm table. Water is conserved exactly except where a node can't give what its pipes take (`lost`, 0.7 m³ in 2022).
    - Gullies: in by the lesser of weir (Cw 1.66 on three grate sides plus the kerb lintel) and orifice (Co 0.6, half the grate plus a 0.15 m kerb opening); out by orifice when the pit stands above the street water. Grates 50% blocked, kerb openings 20%. Capped at half the volume that would level pit and street. A gully in a building or river cell drains the nearest open cell within 10 m. Manholes, joints and junctions are sealed (lids that lift are left out).
    - Outlets are held at the river level in their linked cell (not below their invert); `toRiver` counts what leaves (negative = the river backing up). `D.valves` makes valved outlets one-way; `D.on` turns the network off. `sim.setDrains({ on, valves })` sets both in the page and worker.
    - Sub-steps: at most `dtMax = 0.5/ω`, ω² = max over nodes of Σ g·A_full/(L·A_pit); 0.34 s on the CBD, so one or two per surface step. Cost lost in run-to-run noise: 4.9–5.1 ms a step with pipes, 4.8–5.5 without.
    - `npm run test:drains` (about 5 minutes): a made-up 20 × 10 tile (a pond drains through one gully to 1%; a 3 m river backs up the pipe and fills land to 2.999 m, never above; a valve keeps it out), then the CBD 2022 rise with valves on: no NaNs, pipe volume equal to the ledger (in − out − to river + lost) to under a litre, no land more than 10 cm above the highest held river (0.05 m), no backflow through valved outlets, and halving the sub-step changes land wet by 0.0% and river inflow by 0.2%.
    - First look, 2022, valves on, to 1.5 h after the peak: 24.6 ha land wet (19.6 without pipes); the river put 27,400 m³ into the pipes and the gullies spilled 20,200 m³ onto the streets. Scored in checkpoint 3.
  - **Backflow valves:** Council says 66 devices at 16 river locations; its map (PDF, December 2020, no text layer; read by rendering it with pdf.js) lists "5. Margaret Street, CBD" on the CBD's eastern bank as the only one in the tile (11, Ryan Street, West End, is outside). Planned devices in the City Plan layers: none in the tile.
- **Gauge records** (branch `hydrographs`).
  - Data: `npm run cbd:fetch gauge` saves `data-raw/cbd/gauge/` (bc-2022.json and bc-2011.json from KiWIS ts_id 382020010, station 143838A "Brisbane R at Brisbane City", supplier Seqwater, CC BY 3.0 AU, already m AHD, 10-minute; po-1974.csv, MSQ Port Office 046006B hourly, LAT, CC BY 4.0). `tools/cbd/gauge.mjs` (`buildGauge`, called by build.mjs, or run alone) writes `public/data/cbd/gauge.json` (about 20 KB): per event gauge, via, start (ISO, +10:00), step (600 s, 3600 s for 1974), levels (mm), peak, datum. Resampled to an even grid, bridging gaps linearly (the 1974 CSV has 171 readings over 177 hours; indexing by position put the peak 6 h early).
  - 1974 datum: PSM 10210 at the Port Office is 5.185 m AHD (SurveyControl layer 17) and 6.439 m above the gauge's LAT zero, so AHD = reading − 1.254 m (`PORT_OFFICE_LAT_AHD`). The record then peaks at 5.43 m, 2 cm under the published 5.45 m; 2022 and 2011 read exactly 3.85 and 4.46.
  - Model: `S.record` = `{ levels, step, t0 }` (null otherwise). `step()` sets `S.stage = recordLevel(S.record, S.time + dt)` instead of easing toward the target; `resetWater` starts from the record and, with a record, `fillBanks()` fills open land joined to the river (4-way, not through buildings) up to the river surface beside it, capped at the level it fills from. Without that, the dry bank under a 2 m river took a dam-break wave whose 1 cm film ran 11 cm above the highest river (17 cm in 1974), failing the check. `gaugeReplay(event)` in terrain.js picks the window: from the last reading at or below 2.0 m before the peak to 12 h after it (2022 27 Feb 02:50, −30.3 h; 2011 11 Jan 22:00, −29.7 h; 1974 26 Jan 20:00 at 1.80 m, −54 h), plus `clock0` (ms) and `peak` (s into the replay).
  - Page: `sim.setRecord(r)` mirrors it to the worker (message "record"). `#recSeg` in the river group (CBD only, when gauge.json loaded); presets with a record (2022, 2011, 1974) use it while "Gauge record" is pressed, High tide disables it. While replaying the slider is locked and follows the stage, `#lvlHow` names the gauge and the minutes to the peak at the current speed, and the clock shows local time (UTC+10) with the date and time to the peak in `#clkL`.
  - `npm run test:record` (2022 32 min, 2011 39 min, 1974 64 min, run side by side at 6.8–7.5 ms a step; `-- 2011` for one): no NaNs; no land more than 10 cm above the highest river level reached so far; worst 0.07 m at the closed west edge (0, 745), run-up as in test:cbd. Scores (valves as the presets: 2022 shut, 2011 and 1974 open), model peak extent against Council's map, open land, ha:

    | Event | Hours | Model CSI (quick rise) | Bias | Hits | Misses | False | Bathtub | Above peak | Cut off | Reachable |
    |---|---|---|---|---|---|---|---|---|---|---|
    | 2022 | 42.3 | 0.79 (0.76) | 0.83 | 24.9 | 5.9 | 0.7 | 0.62 | 2.6 | 2.9 | 0.3 |
    | 2011 | 41.7 | 0.85 (0.75) | 1.00 | 40.4 | 3.5 | 3.5 | 0.71 | 1.8 | 1.6 | 0.1 |
    | 1974 | 66.0 | 0.73 (0.72) | 0.90 | 57.9 | 14.4 | 7.3 | 0.72 | 12.9 | 0.8 | 0.6 |

  - Pockets: 2011 CBD pocket (1105, 815) 81% (17% quick rise), (1395, 1295) 100%, (1355, 540) 85%. 2022 South Brisbane 90% (84%), Botanic Gardens 84% (42%), (95, 1620) 81%; the three CBD pockets near Margaret Street stay 0% over 42 h with valves shut, so time doesn't explain them. 1974 has no cut-off patch of 0.2 ha.
  - Time near the peak (within 0.5 m): 2022 12.5 h, 2011 22.3 h, 1974 30.0 h; the quick rise about 1.8 h. 2022's peak-extent CSI sat at 0.53–0.54 from −12 h to −3 h and jumped to 0.77 at the peak: its peak was short, so it gains least. At the peaks: land wet 24.9, 42.8, 64.8 ha; buildings wet 73, 149, 261 of 1,082. River into pipes up to 31k, 116k, 205k m³; gullies spilled 37k, 144k, 329k m³ in all.
  - Not modelled: the slope profile depends only on the stage, so it is the same rising and falling (real floods have hysteresis); land starts filled to 2 m rather than from the tide before.
- **Held-river stability.** At θ = 1 and Courant 0.7, the wide 3 m-deep strip under the Kangaroo Point cliffs (cells around 305, 345) grew metre-high spikes beside the held river: 7.1 m surface at a 3.85 m stage. Halving dt fixed it, and so did θ = 0.7 with Courant 0.6. Either alone did not. So the CBD sets `S.theta = 0.7` (de Almeida et al. 2012 face-flow smoothing) and `S.cfl = 0.6`; the sample and DEMs keep 1 and 0.7, and their test numbers are unchanged. `npm run test:cbd` fails if any land surface stands more than 10 cm above the highest held river level in a river-only run.
- **Worker budget.** It is 24 ms a tick on grids over 100k cells, 12 ms otherwise. The worker doesn't block drawing, so the CBD water redraws at about 40 Hz and runs about 60–95× real time (2022 peak in about 2 minutes at 20 min/s).
- **Rendering (checkpoint 4).**
  - Facades: no window geometry. Each building vertex carries `facade` = (ground, roof, style); the shader draws storeys at 3.5 m from the ground, a shopfront on the ground floor, a solid parapet, and either curtain-wall glass (towers 45 m and up, 1.6 m mullions) or punched windows (3.2 m bays; brick 2.6 m). Detail fades to its average tone between 450 and 1,500 m so it can't shimmer.
  - Bridges: OSM gives the line and class, not the height. Ways sharing end points are chained; free ends land on the ground; the deck rises at up to 8% to clear land by 6.5 m (foot 4 m) and the river by 10 m (foot 9 m; the Story Bridge, OSM "Bradfield Highway", 30 m). Piers every 38 m where the deck stands 3 m clear. The model ignores decks.
  - Walk mode collides with footprint edges (10 m buckets) rather than 5 m cells, so walls stop you where they are drawn; being placed inside a building moves you out across the nearest wall.
  - On the CBD the road texture's footpath band runs along every building, so footpath and kerb use darker stone there (`uUrban`); with the old colours every building had a white rim.
- **Page (checkpoint 5).**
  - `src/world/extent.js` uploads the flood bits as an RGBA texture (2022, 2011, 1974, land), blurred with a 1-2-1 tent so the outline follows a smooth contour. `extentOverlay(col, p)` is mixed into the ground material and both water materials, so the outline shows over floodwater: an ink line about 3 px wide (from `fwidth`), a pale halo, and 8 m diagonal hatching on land inside, fading to a flat tint where it would alias. The river is inside every extent, so the hatching skips river cells. `uExtent` picks the event.
  - `src/ui/scorecard.js`: the panel's "Council's flood map" row (Off / 2022 / 2011 / 1974) picks the overlay and the score. Presets select their own event (High tide turns it off); the CBD opens on 2022. A `peakTracker` updates on every worker frame and resets when time goes backwards. The score refreshes with the readouts (every 10 frames), with the bathtub reach cached per event. A stacked bar splits Council's mapped area into wet in the model, above the peak, cut off and still reachable. With the flat river, the 2022 run in the browser reached CSI 0.50 against a 0.51 bathtub, matching `npm run test:cbd`; with the slope, 2011 read 0.58 at 2:44 (still filling) against a 0.71 bathtub.
- **Wet buildings.** `loadCbd(meta, buf, buildings)` turns each blocking outline (not parts, canopies or overhangs) into a house: its building cells, plus the ring of open cells around them, from 8-way neighbours. 1,082 of the outlines resolve on the 5 m grid. `city.js` paints roofs magenta (`paintCity`), lighting up the parts of outlines that are drawn by parts.
- **`src/sim/validate.js`.** Exports `EVENTS`, `peakSurface(level)`, `bathtub(level)`, `peakTracker()` (deepest water per cell) and `score(wet, event, reach?)` (pass the bathtub reach to score repeatedly without refilling).
  - **What is scored:** open land only (no river or building cells). A cell is wet in the model when its peak depth passes 5 cm, and wet in Council's map when the cell centre falls inside the extent.
  - **Score fields:** hits, misses, false alarms, CSI = hits / (hits + misses + false alarms), and bias.
  - **Misses are split three ways:** above the river's peak beside the cell, cut off (below the peak with no surface path to the river), and reachable.
  - **Probe:** the CBD probe starts at the 2022 Council-extent cell nearest the middle that the bathtub reaches, with ground below 3.35 m.
- `npm run test:cbd`, 9 Dec 2026 (sloped river, drains), about 10 minutes; `-- --no-drains` for the surface alone. From a 1 m tide to 1.5 h after the peak; a 400 × 420 grid; 6.4–6.8 ms a step with two test runs sharing the machine (4.8–5.5 alone); no NaNs; the 2022 frame-paced run is identical. River is the City gauge; without drains in brackets:

  | Preset | River (m AHD) | Valves | Hours | Land wet | Deepest | Buildings wet | River into pipes | Gullies spilled |
  |---|---|---|---|---|---|---|---|---|
  | High tide | 1.2 | shut | 1.6 | 2.3 ha (2.3) | 0.77 m | 4/1082 (4) | 2,200 m³ | 0 |
  | Feb 2022 | 3.85 | shut | 3.4 | 24.6 ha (19.6) | 4.16 m | 72/1082 (37) | 27,400 m³ | 20,200 m³ |
  | Jan 2011 | 4.46 | open | 3.8 | 37.4 ha (30.8) | 5.03 m | 123/1082 (71) | 61,700 m³ | 50,600 m³ |
  | Jan 1974 | 5.45 | open | 4.5 | 64.0 ha (62.3) | 6.04 m | 255/1082 (238) | 91,900 m³ | 78,900 m³ |

  A "Storm only" CBD preset (90 mm/h) was dropped. With no pipes and closed land edges, it ponded 11.2 m in one hollow and wetted 863 buildings, which says nothing true about a city storm.
- **Scores**, from `npm run test:cbd` on 9 Dec 2026, sloped river with drains. Model peak extent over a run ending 1.5 h after the gauge peak, against Council's map, in hectares of open land:

  | Event | Mapped | Model CSI | Bias | Hits | Misses | False | Bathtub CSI | Misses above peak | Cut off | Reachable | No drains: model CSI | Flat river: model / bathtub CSI |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|
  | 2022 | 30.8 | 0.76 | 0.80 | 23.9 | 6.9 | 0.7 | 0.62 | 2.6 | 4.0 | 0.3 | 0.60 | 0.50 / 0.51 |
  | 2011 | 44.0 | 0.75 | 0.85 | 34.8 | 9.2 | 2.6 | 0.71 | 1.8 | 6.6 | 0.8 | 0.61 | 0.45 / 0.46 |
  | 1974 | 72.3 | 0.72 | 0.89 | 57.2 | 15.1 | 6.8 | 0.72 | 13.1 | 1.0 | 1.1 | 0.71 | 0.60 / 0.67 |

  - **Reading, drains:** model CSI rises 0.16 (2022) and 0.14 (2011) and beats the bathtub for the first time (0.76 vs 0.62, 0.75 vs 0.71); 1974 barely moves (0.71 to 0.72; its misses are above the peak, not cut off). False alarms hardly change (0.6 to 0.7, 2.3 to 2.6, 6.4 to 6.8 ha): the water the pipes bring up lands where Council mapped it. 2011's reachable misses fall from 5.0 to 0.8 ha: pipes also fill ground that the surface was still reaching.
  - **Pockets, 2022** (valves shut), wet in the model with drains (none were wet without): South Brisbane (185, 1135) 3.6 of 4.3 ha (84%, 5 open outlets); (95, 1620) 74%; Botanic Gardens hollow (1380, 1300) 42% (one 600 mm pipe, 81 m, to an open outlet). Dry: three CBD pockets near Margaret Street, (1330, 995) 0.74 ha, (1310, 1200) 0.42 ha, (1160, 900) 0.30 ha. Their ground (median 3.4–3.5 m) is only 0.3–0.5 m below the peak, and with the valves shut their nearest open outlets are 1.4–2.0 km of pipe away at North Quay. Opening the valves wets (1330, 995) to 21% in the same run, the others stay dry. Council mapped them wet; the model can't say whether a valve leaked, rain fell, or something else did it.
  - **Pockets, 2011** (valves open): the CBD pocket (1105, 815, 5.1 ha, around Albert, Charlotte and Margaret Streets) 17%; (1395, 1295) 39%; (1355, 540) 38%. Held at the 2011 peak for 8 hours, they keep filling (CBD pocket 17% at 1.5 h, 29% at 3.5 h, 46% at 7.5 h; the others 73–77%): the pipes are delivering water too slowly, not missing a path. The test's hydrograph is short (1.5 m an hour up, 1.5 h at the peak); a real flood rises more slowly and stays high longer, so pipe-fed pockets get less time here than they did.
  - **Before drains** (8 Dec, surface only, same run otherwise): 2022 CSI 0.60, 2011 0.61, 1974 0.71; cut off 8.8, 8.7, 1.1 ha.
  - **What's left:** the slow fill of pipe-fed pockets under a short hydrograph (the gauge records settle this; see "Gauge records"), the three dry CBD pockets in 2022, and 1974's 13.1 ha above the peak, spread across the tile (4.7 ha within 0.5 m, 2.8 ha more than 2 m above), not upstream, so no straight slope explains them.
  - **Reading, slope (before drains):** the slope lifts model CSI by 0.10–0.16, false alarms stay small (0.6–6.4 ha). Misses above the peak fell from 9.8 to 2.6 ha (2022) and 9.8 to 1.8 ha (2011). Some 2011 "cut off" ground (13.4 to 8.7 ha) was reachable from upstream at the higher level.
  - Before drains the model didn't beat the bathtub; in 2011 it trailed it (0.61 vs 0.71) with 5.0 ha reachable but still filling at the end of the run.
  - **Flat-river reading (before the slope):** misses above the peak (9.8–18.5 ha) sat mostly in South Brisbane, upstream of the City gauge. Cut off: low CBD pockets around Margaret, Albert and Alice Streets, and a hollow in the Botanic Gardens. Water came up the stormwater drains (the Council portal has `stormwater-manhole-existing`, and probably pipes).
- **First comparison (before scoring).**
  - At the 2022 peak, the model (16.3 ha) matches the bathtub (16.2 ha). Council's 2022 extent covers 35.4 ha of land (30.8 ha open), and the bathtub reaches about half of it (CSI 0.51; 2011 0.46; 1974 0.67).
  - Two causes. Council's extent climbs above the City gauge peak upstream (10% of its open cells sit above 4.38 m in 2022), and a flat held river can't do that. And about 5 ha of land below the peak isn't connected over the surface, but Council mapped it wet (drains).

Last test run (1.5–4 simulated hours each, 160×160 cells at 6 m, about 0.3–1 ms per step, no NaNs; the frame-paced runs give identical numbers):

| Preset | River (m AHD) | Rain (mm/h) | Land wet | Deepest | Houses wet |
|---|---|---|---|---|---|
| Normal day | 0.8 | 0 | 0 ha | 0 m | 0/130 |
| Like 2022 | 3.9 | 30 | 17.0 ha | 1.57 m | 43/130 |
| Like 2011 | 4.5 | 0 | 22.4 ha | 2.17 m | 57/130 |
| Like 1974 | 5.5 | 15 | 28.3 ha | 3.17 m | 76/130 |
| Storm only | 0.8 | 90 | 8.9 ha | 0.79 m | 20/130 |

Checked in a browser on 8 Dec 2026, in light and dark themes, at desktop and phone widths, covering DEM import (synthetic .asc) and the levee and probe tools. That check found the frame-pacing bug described below. Rechecked after Phase 1: dev and production builds, `?webgl`, and phone width with the low tier.

## How the site is built

`index.html` is laid out like a web map: the 3D view (`#view`) fills the window and everything else floats over it as cards. Brand card with the menu button and the Tour button (top left), scenario chips (top), the simulation panel (left; a bottom sheet on phones, folding to the clock and figures), the legend (top right, moved into the panel below 1180 px), the tools bar with the levee crest control (bottom centre), settings, sound, the walk button, compass and zoom (bottom right), and an attribution line (terrain note, renderer and fps, "About and limits"). The write-up ("how it works", "bring in your own street" with the DEM drop zone, limits) lives in a side drawer opened from the menu. A DEM can also be dropped anywhere on the page. All CSS is in `styles.css`. Modules, layered so each one depends only on the ones above it:

| Module | Role | DOM? |
|---|---|---|
| `src/sim/solver.js` | State `S`, `step`, `stepDt`, `advance`, `resetWater`, `summary`, levee edits, `recordLevel` (gauge replay) | no |
| `src/sim/terrain.js` | Sample suburb (`loadSample`), `PRESETS`, `HOUSE_H`; CBD (`loadCbd`, `CBD_PRESETS`, river profile, `gaugeReplay`) | no |
| `src/sim/drains.js` | CBD stormwater pipes: `initDrains`, `stepDrains` (called from `step`), `resetDrains`, `drainVolume` | no |
| `src/sim/dem-import.js` | `parseAsc`, `readDem` (lazy geotiff.js), `resample`, `applyDem` | File API only |
| `src/sim/worker.js` | Owns the authoritative water; runs `advance(want, 12 ms)` per tick, posts `h` and cell velocities back (transferred) | no |
| `src/sim/client.js` | `sim`: talks to the worker; mirrors every edit on the main-thread `S` so the view and readouts see the same terrain. `flow.vel` holds the drawing-only velocities | no |
| `src/render/engine.js` | `WebGPURenderer` (WebGL 2 with `?webgl`), camera, OrbitControls, GTAO pipeline, tilt-shift, device tier + render level (auto step-down), picking | yes |
| `src/render/sky.js` | `SkyMesh`, sun with a shadow map fitted to the tile, hemisphere light, PMREM sky environment, fog; `setWeather(rain)` | yes |
| `src/world/layout.js` | Grid↔world coordinates, `W.vex`, sampling helpers, seeded `rng`, `houseLots()` | no |
| `src/world/ground.js` | Terrain mesh at 2× grid resolution; TSL material reads a kind texture (road, channel, levee, roof) | yes |
| `src/world/houses.js` | Procedural houses per lot (walls, hip/gable roofs, windows, porch, tank, driveway, fence), instanced | yes |
| `src/world/props.js` | Trees by location, street lights, parked cars; all decorative | yes |
| `src/world/city.js` | CBD buildings: OSM footprints extruded into one merged mesh; TSL facade material (windows by storey, shopfronts, curtain walls) from a per-vertex `facade` attribute; roof plant; `paintCity` (magenta wet roofs); `pushOut` (walk-mode walls) | yes |
| `src/world/bridges.js` | CBD bridges and viaducts from OSM bridge ways: chained, decks with estimated heights, piers; `bridgeLabels` | yes |
| `src/world/index.js` | World facade: build, refresh, vex, pin, camera framing, `cellAtPointer` | yes |
| `src/water/field.js` | Per-cell float texture (surface height, depth, velocity); dry cells beside water borrow the highest wet neighbour so the surface meets the bank | yes |
| `src/water/surface.js` | Water grid at 2× resolution lifted on the GPU from the field; two materials: realistic (silty floodwater, flow-map ripples, foam, rain rings) and depth map (true cells in legend bands) | yes |
| `src/water/rain.js` | GPU rain streaks in a camera-following box; sets `uRain` for the water's rings | yes |
| `src/ui/panels.js` | Model controls, readouts, sparkline, tools, `loadFile`, `showSample`; page state in `app` | yes |
| `src/camera/walk.js` | Walk mode: `walker` state, `enterWalk`/`exitWalk`, WASD + Shift, wading drag, swimming drift, collision with house boxes (`occupied` in houses.js) and CBD footprints (`pushOut` in city.js), eyes 1.65 m up | yes |
| `src/ui/hud.js` | Map furniture: drawer, panel fold, legend placement, zoom, compass (resets the view), drop-anywhere | yes |
| `src/ui/walkhud.js` | Walk button and placing, drag-to-look, depth gauge with ARR hazard class, mini-map (click to jump; on the CBD a 600 m window that follows you), touch stick; `walkAt(x, z, yaw)` | yes |
| `src/camera/tour.js` | Tour camera: `orbitPose`, Catmull-Rom `flyTo` with ease, autoRotate at a stop, `liftView` (view offset + matching fov so the subject clears the card) | yes |
| `src/ui/tour.js` | Guided tour of the sample: 6 stations (intro, bank, backswamp, creek, one house, peak), story cards, and the scripted 2022 replay | yes |
| `src/audio/sound.js` | Procedural Web Audio (off by default): rain from `S.rain`, running water from flow near the listener | AudioContext only |
| `src/world/pipes.js` | CBD stormwater pipes (wide lines shaded by fill, Depth map only), rings on spilling drains and valved outlets | yes |
| `src/world/extent.js` | Council's flood extent overlay: texture from `S.floods`, `uExtent`, `showExtent(year)`, `extentOverlay(col, p)` used by ground and water | yes |
| `src/ui/scorecard.js` | Live score against Council's map (picker, CSI, bathtub, stacked bar of misses); `compareWith(year)`, `trackFrame()`, `drawScorecard()` | yes |
| `src/ui/labels.js` | CBD landmark labels: named towers over 100 m (within 800 m of the camera) and bridges (1,700 m), HTML tags projected each frame, decluttered by rank; hidden in walk mode and the tour | yes |
| `src/ui/settings.js` | Settings card (quality, tilt-shift, sound, volume) and the sound button; remembers quality, tilt and volume in localStorage | yes |
| `src/main.js` | Boot and the frame loop; dev-only `window.__flood` handle for console debugging | yes |

- Libraries: three.js r187 from npm (`three/webgpu`, `three/tsl`, `three/addons/...`), bundled by Vite. geotiff.js 2.1.3 is still loaded lazily from jsdelivr `dist-browser/geotiff.js` (global `GeoTIFF`) only when a .tif is dropped.
- No downloaded assets: every house, tree and car is generated in code from a fixed seed (mulberry32). That keeps the public repo free of licence questions.
- Quality has two layers. The device tier is fixed at load: `high` on desktop, `low` on phones (coarse pointer, small screen) or `?quality=low`; the low tier builds no AO pipeline (no MRT), halves the shadow map and thins the trees. Within it the render level (high / medium / low) changes live: pixel ratio, GTAO, tilt-shift. Auto starts at the best level and drops one after two 2-second windows under 40 fps (windows with a stall over 250 ms or a hidden page don't count); it never steps back up. The settings card can pick a level outright.
- Tilt-shift: the composite is rendered to a texture, Gaussian-blurred at half resolution and mixed in by distance from the screen's middle row; strength fades in with camera distance (260–720 m) and is off when walking (`view.tilt`) or at the low level. While off, the output node without blur is used so the blur passes don't run.
- CSS class names are global and short ones collide: the walk mini-map card was `.mini`, which also matched `.seg.mini` controls and pushed the legend's switch over its title until it was renamed `.minimap`.
- Lighting notes (r187 WebGPU): keep `sun.shadow.bias` at 0, because even −0.0004 erased every tree and house shadow; `normalBias` 0.5 handles acne. `PCFSoftShadowMap` doesn't exist in WebGPU; use `PCFShadowMap` + `shadow.radius`. Use `pmrem.fromScene` (the async form is deprecated). Keep the fill (hemisphere + environment) low on clear days or shadows vanish; `setWeather` raises it with rain.
- TSL / WGSL gotchas: `smoothstep(lo, hi, x)` is undefined in WGSL when lo ≥ hi (it produced speckled garbage on the water), so write falling edges as `smoothstep(lo, hi, x).oneMinus()`. Water colours are sRGB hex but light in linear space, so dark browns go nearly black and the sky reflection turns them grey; keep the floodwater around `#907e56`. The scene pass writes an `aoMask` MRT target (1 by default); see-through effects such as rain write 0 via `material.mrtNode`, because GTAO paints thin geometry in front of far ground dark. Custom quads need `side: DoubleSide` unless their winding is checked.
- Browser checks: a hidden Browser pane runs the page as a background tab (a few fps, slow sim). Show the pane before judging speed or waiting for a flood to build. Even when shown, the page is throttled between tool calls and during long `javascript_exec` awaits, so simulated time runs far behind the panel's "× real time" figure and screenshots can show a stale frame; trust the panel's figure, not the elapsed time.
- Guided tour (`ui/tour.js`, sample only; a DEM hides the button): starting clears levees, applies "Like 2022" and resets the water. At each station the model runs at full speed to that station's moment (0:15, 0:35, 1:05, 1:45) and then pauses, so every visitor sees the same state; the house station picks a dry house whose door sits 8–50 cm above nearby water, waits for the camera to land, runs at 1 min/s until 3 minutes after the water reaches the door, then pauses. The backswamp station switches the legend to Depth map (a few cm of silty water is invisible from above). Ending restores fold, speed and water mode and resumes play. Station moments came from running the preset headless: in the 2022 run the river never tops the 4.3 m bank; the backswamp fills from 0:20 to 1:30 through the creek, the top and bottom tile edges (held at river level) and rain; houses get wet from 0:31; 43 by 1:40. With no rain, the same 43 flood by 2:30, so the river is the cause and rain only brings it forward.
- Walk mode: `engine.view.orbit = false` stops OrbitControls driving the camera. Entering forces true scale (restored on exit), folds the panel, hides the chips, tools and legend (`body.walking`), turns off the magenta wet roofs (`world.setRoofFlags`) and lowers water specular (`uWalk`), because at eye level the grazing sky reflection washes the silt out. A world rebuild (`world.rebuilds` "before") ends walk mode.
- Keep `solver.js` and `terrain.js` free of DOM and three.js so the test and the worker can import them. `summary()` drives both the panel figures and the test, so they can't drift apart.
- State lives in the object `S`: `NX, NY, DX, z, z0, h, qx, qy, kind, houses, proc, stage, target, rain (m/s), time, hmax, edgeUp, levKind, debt`.
- In the view, house cells are drawn at ground level (`z − HOUSE_H`) with a procedural house on top. The model still sees the raised block. Roofs turn magenta when the house has water at the door. Height exaggeration (`W.vex`) stretches terrain and water only; houses, trees and cars keep their true size.
- `kind` per cell: 0 ground, 1 river or creek channel, 2 road, 3 house roof, 4 levee.
- `qx` is sized (NX-1)×NY (face between i and i+1); `qy` is sized NX×(NY-1) (face between c and c+NX, stored at index c).

### Model (local-inertial, Bates et al. 2010, as in LISFLOOD-FP)

- Face flow: `q = (q − g·hf·dt·∂η/∂x) / (1 + g·dt·n²·|q| / hf^(7/3))`, where `hf = max(η) − max(z)`, the face is dry below 1 mm, and Manning n = 0.035 everywhere.
- Continuity: `h += dt/Δx · (net face inflow) + rain·dt`, clamped at 0. That clamp means volume isn't exactly conserved; a flux limiter is a to-do.
- Time step: `dt = min(3, 0.7·Δx/√(g·hmax))`. Each frame the page asks the worker for more simulated time; the worker calls `advance(want, 12 ms)`, which runs as many steps as fit in 12 ms, and the page shows the real speed reached. One tick is in flight at a time, and edits bump an epoch so stale frames are dropped.
- **Never cut a step short to land on a frame boundary.** Alternating a full CFL step with a short leftover step (for example 0.55 s, then 0.1 s) sets off a parametric instability in this explicit scheme: checkerboard ripples, and water metres deep on land within minutes (2022 preset: 70 houses wet instead of 43; a forced alternation reached 145 m). The old single-file loop did this, so the page never matched the test. Any fixed dt is stable. `advance()` carries overshoot to the next frame as `S.debt`, and the test's frame-paced run guards against this.
- Boundaries: every edge cell is held at `max(0, stage − z)`, with the top edge at stage + `edgeUp` (0.25 m on the sample, 0 on real DEMs) to drive some flow. Stage moves toward the target at 1.5 m per hour. Edges also drain rain off the tile.
- Sample terrain (`loadSample` in terrain.js): a seeded, made-up Brisbane-style river bend (bed −4 m, natural levee about 4.3 m, backswamp about 2.9 m), a creek that backs up into low streets, a street grid lowered 0.25 m, and 130 houses as 3×3 raised blocks (+3.2 m). Each house's surrounding ring of cells counts as wet when depth exceeds 0.15 m.

### DEM import

Drop a .tif or .asc. The page box-averages it down to about 160 cells across, fills nodata with the maximum elevation (treated as a wall), sets the river slider range from the data, and puts the probe at the centre. Bare-earth DEMs have no houses.

## Data sources (checked 8 Dec 2026)

- ELVIS (Geoscience Australia): https://elevation.fsdf.org.au/. Queensland LiDAR older than 3 years is free. Brisbane mainland is covered by the 2014 SE Queensland LiDAR project, with 1 m DEMs as GeoTIFF.
- Brisbane City Council open data flood extents (data.brisbane.qld.gov.au; mirrored on data.qld.gov.au and data.gov.au):
  - "Flood — Awareness — Historic — Brisbane River and Creek Floods — Feb–2022" (creek and river only; no overland flow)
  - "Flood — Awareness — Historic — Brisbane River Floods — Jan–2011"
  - the 1% AEP planning extent
- Gauge records (see "Gauge records" above): Water Data Online's KiWIS API, `http://www.bom.gov.au/waterdata/services?service=kisters&type=QueryServices&format=json&request=...` (`getStationList`, `getTimeseriesList`, `getTimeseriesValues`); the supplier and licence of each station are on its copyright page (`/waterdata/wiski-web-public/copyright.htm`). MSQ's archived Port Office recordings are on data.qld.gov.au; the State survey control register is the ArcGIS service `spatial-gis.information.qld.gov.au/arcgis/rest/services/Location/SurveyControl/MapServer` (layer 17, AHD Datum; query `mrk_id` as a quoted string). MSQ doesn't publish its port datum's offset from AHD and says to work it out from a benchmark.
- Brisbane City gauge peaks: 2022 was 3.85 m AHD around 9am on 28 Feb 2022 (BCC historical flooding story map). 2011 (4.46 m) and 1974 (5.45 m) are confirmed as recorded City peaks in BRCFS Milestone Report 3, Table 3-4.
- Brisbane River Catchment Flood Study, Comprehensive Hydraulic Assessment, Milestone Report 3: Detailed Model Development and Calibration (BMT WBM for the State of Queensland, Sept 2015; a 25 MB PDF from the QRA site): gauge peak levels (Table 3-4) and bridge AMTDs (structure sheets). Source of the river slope.
- Brisbane City Council stormwater network: ArcGIS org `services2.arcgis.com/dEKgZETqwmDAh1rP`, layers `Stormwater_*_Existing` (CC BY 4.0, like the flood extents). Backflow devices: brisbane.qld.gov.au "Backflow devices and dams" and its locations map PDF.
- Prior art: Deluge (WebGPU local-inertial solver, more than 1M cells) and Celeris-WebGPU (Boussinesq coastal waves).

## Next steps, in order

Done 8 Dec 2026: the browser check and fixes (frame-pacing instability, lighting, house boxes, magenta wet roofs, legend, control layout, unbroken levee strokes), the module split, and the public GitHub repo.

Visual overhaul (branch `visual-overhaul`; look: living diorama; walk + guided tour; desktop first, phones OK):

0. Done: Vite, sim worker, WebGPU renderer with WebGL 2 fallback.
1. Done: diorama world (sky, sun and shadows, GTAO, splat ground, procedural houses, trees, cars, street lights).
2. Done: water (field texture, smoothed GPU surface, silty floodwater with flow ripples, foam, sky reflection, rain streaks and rings, Depth map toggle showing the true cells).
3. Done: walk mode (first person, house collision, wading and swimming, depth and hazard gauge, mini-map, touch stick).
4. Done: guided tour (stations, story cards, spline flights, a scripted 2022 replay).
5. Done: UI and polish (full-bleed map layout, adaptive quality, tilt-shift, procedural sound, settings card, refreshed "how it works" and limits).

Model roadmap, after or alongside:

1. Done (branch `cbd`): the Brisbane CBD tile, Council's 2022, 2011 and 1974 extents overlaid and scored. Done (branch `river-slope`): a sloped river surface from the BRCFS gauge peaks. Done (branch `drains`): Council's stormwater network. Done (branch `hydrographs`): replays of the recorded gauge levels.
2. Add a flux limiter for mass conservation, and report a volume balance in the UI.
3. Move the solver to WebGPU compute (ping-pong buffers), aiming for 1–2 m cells, with the CPU path kept as a fallback.
4. A shareable view in the URL hash, and a slow-motion replay of the flood front. (Building footprints came with the CBD tile; real heights need the classified LiDAR point cloud.)

## Design

- Look: survey flood map, Overpass font, land #fbfbf2, ink #13242e, depth blues, contour brown #a8551b for levees, magenta #d6127e for the probe and wet houses.
- Even, consistent layouts; no template look. Keep the "what this does not prove" section on the page current.
