# Brisbane Floodlines

A browser flood simulator: a real 2D (depth-averaged) shallow-water model running live in a web page, drawn over a 3D model of Brisbane's CBD (and a made-up sample suburb). It replays the 2022, 2011 and 1974 floods. A real model, explorable, honest about its limits.

This repo is public. Keep personal details, private links and credentials out of tracked files; they belong in `CLAUDE.local.md`, which is gitignored.

**The full record** of what was built, why, how it was measured and what was tried and dropped is in [docs/history.md](docs/history.md) (790 KB). Don't read it whole: search it for the file, function or place you're about to change (`grep -n "streets.js" docs/history.md | cut -c1-400`), since most odd-looking code has a reason written there.

## House rules

- **What changed:** every change a visitor can see adds one line in plain words to `CHANGES` in `src/ui/changes.js`, at the top of its day (Brisbane date it reaches `main`), newest first. Leave out tooling, tests and refactors. Once a day is over six weeks old, fold its lines into one summary for its month (`to` marks a summary's last day). vite.config.js puts the version in (`__BUILD__`).
- **Notes:** this file holds only what every session needs, and stays under 40 KB. A finished piece of work gets an entry at the end of `docs/history.md` (what, why, how, measured, checked, not checked, left) and, only if it changes a rule, a lesson or the file map, an edit here.
- **Limits:** anything guessed, made up or drawn for the look is said in the drawer's limits (index.html) and README. New data gets a credit in the drawer, README and `public/data/cbd/LICENCE.md`.
- **No page setting or drawing change may alter the model's files** (`grid.bin`, `drains.json`, the `replay-*.bin` recordings) unless that is the job: they're scored against Council's maps, and re-recording takes hours.
- Pin new dependencies to releases at least two weeks old. Node is 26.15.0 here (LTS to April 2029); Vite is 6.4.6 (Node 20 held it back; it can move now, as a job of its own), wrangler 4.171.1, three 0.187.0. npm 11 skips packages' install scripts it hasn't been told to allow: esbuild and workerd work without theirs.
- Commit, push and deploy only when asked. `npm run deploy` builds and publishes to Cloudflare Workers.
- No Google Street View or Google 3D tracing; shop names in plain lettering, no logos.

## Running and checking

- `npm run dev` (5173), `npm run build` (to `dist/`), `npm run preview` (4173). Dropped into a worktree, give the dev server its own port.
- `npm test` (solver, a few minutes), `npm run test:replay` (40 s), `node tests/tryit-test.mjs` (25 s). Longer, only when the model changes: `test:drains`, `test:cbd`, `test:record`. `tests/gpu/` runs the GPU solver in a browser.
- **The view check:** `npm run views` takes the same twelve views (map and street, day and night, wet and dry, desktop and phone) and sets them beside the last accepted set. Run it before a merge. See `tools/views/`.
- **The gate:** before a merge into `main`, `node data-raw/big.mjs node tools/gate/gate.mjs --time` measures the change against `tools/gate/limits.json` (private things, model files, tests, page errors, ms a frame, seconds to open). `/quality-round` runs it with the fresh-eyes and safety reviewers in `.claude/agents/`. Only Dylan loosens a limit.
- **One graphics card, many sessions:** anything that opens the site in a test browser goes through `tools/views/browser.mjs`, which queues first come, first served (two at a time, a third when the card has room). Ask for several views in one run. Use `quiet: true` for timings only: it waits its turn, then runs alone.
- Switches for comparing: `?webgl`, `?quality=low` (the phone tier), `?cpu` (CPU solver), `?oldlook`, `?opening=old`, `?nowarm`, `?novideo`, `?noback`, `?noprobe`, `?onemap`, `?silt`, `?realnight`, `?tilt=`, `?tryit` (Try it yourself), `?noshopdetail`, `?first=2022` (open on 2022), `?river=natural` (a brown-green river from the map), `?layout=bar` (the other first view, everything along the foot), `?pinkedge=0` (pink roofs alone), `?nomainwalk` (without the main walks' hand-made buildings; `?nomainwalk=gpo,fox` without those two), `?prof` (`__prof.report()`, `__prof.passes(6)`), `?street` (the street's own sounds, with sound on), `?bench&drive`, `?gputime`, `?boot`.
- A shared link opens any moment and view: `#flood=2022&at=2022-02-28T09:20&view=x,z,distance,elevation,azimuth&council=0`.
- A hidden Browser pane throttles the page: don't judge speed or motion there. Close or blank `?prof` tabs when done.
- A second Vite server run from a copy of the repo that shares `node_modules` empties `node_modules/.vite` for everyone: give the copy its own `cacheDir`.

## Working at street level: places and moments to check

Queen Street Mall (−70, −280) and (−55, −293); Edward Street signals (167, −345); Eagle Street (400, −430); South Brisbane flooded street (−862, 242), at the 2022 peak 0.57 m; Fish Lane block x −990…−742, z 56…372; flooded park (−622, 127); South Bank (−430, 525); Gardens bank (482, −137); Botanic Gardens (402, 417). World metres, x east, z south, from the tile's middle. Moments: 2022 peak 09:20 28 Feb, 11:00 27 Feb (rain), 02:00 28 Feb (night); 14:30 12 Jan 2011 (sun), peak 04:00 13 Jan; 1974 peak 01:20 29 Jan.

## Where things stand

- Live: everything up to "One block in a closer look" (22 Dec 2026). On `main`, not live: the real-streets plan's round 1; 22 Dec's fifteen jobs (Try it yourself: `?tryit`); weather, lamps the flood puts out, mud, birds, more hand-made buildings, level footpaths (`npm run cbd:even`), the way in (a menu, pictures first on phones), sandbags, life after dark; calm street water, the map's own light, 2011's street dressing. See the end of docs/history.md.
- Before going live, on Dylan's go-ahead: render the loading still and film (now 2022's peak) for 2011, in the map's new light.
- The order of work now: the first three minutes, from the menu to the story's end; then the real-streets plan (in `ideas/`, outside git).
- Hosting: Cloudflare Workers static assets (`wrangler.jsonc`, no server code). `public/_headers` sets caching (`/assets/*` a year, `/data/*` revalidated) and a Content-Security-Policy that allows only the site itself: anything loaded from another host must be added there or the browser blocks it. Files whose format the code depends on carry a version (`DATA_V` in panels.js).

## The shape of the thing

- `index.html` + `styles.css` + `src/**`, a Vite project. The 3D view fills the window; cards float over it. Two views: simple (`body.simple`, what most people see) and full.
- **The model** (`src/sim/`, free of DOM and three.js): local-inertial flow (Bates et al. 2010) on a 400 × 420 grid of 5 m cells, river cells held at the recorded gauge level along a slope, Council's pipes, no rain on the CBD. State is the object `S`. Runs in a worker, on WebGPU compute where it can. The page normally plays recordings made offline; an edit hands over to the live model.
- Never cut a step short to land on a frame boundary: it sets off an instability. `advance()` carries the overshoot.
- **The tile:** EPSG:7856, E 501570–503570, N 6960210–6962310. Local metres are x east, y south from the north-west corner.
- **Scores** against Council's maps, open land, CSI: 0.79 (2022), 0.85 (2011), 0.73 (1974).
- **Quality:** the device tier is fixed at load (`quality`: `high` on desktops, `low` on phones and on computers without WebGPU, where `?quality=high` asks for the full tier), read only after `initEngine` (in a function, never at module load). Within it the level (high, medium, low, lite; `isLite()`) steps up and down by itself.
- **Phones:** WebGL 2 on iPhones, FXAA not MSAA, one shadow map, a facade shader of their own (`phoneFacade`, with flat shopfronts by `phoneShop`), no probe or mirror, at most 80 fps, resting when still. The cost there is pixels, and memory: static geometry is freed once uploaded (`release.js`).
- **Data pipeline** (inputs in `data-raw/`, never committed): `cbd:fetch` → `cbd:build` → `cbd:roofs`, `cbd:decks`, `cbd:shops` → `cbd:streets`, `cbd:survey` → `cbd:landcover`, `cbd:trees`, `cbd:footpath` (then `edges`, `pits`, `kit`, `doors`, `kerbside`) → `cbd:roofshapes`, `roofplant`, `roofphoto`, `roofrelief`, `phonemaps`; `tools/look/bark.mjs` packs the trees' bark. `cbd:even` (after streets, landcover and the recordings) works out how far drawn footpaths stand off the model's ground (`evenAt`, `evenCells` in layout.js): run it again if the ground, streets or recordings change. Each script's header says what it reads and writes.

## Lessons that cost time

- **Shaders (TSL, three r187):** `If` only inside a `Fn`, and its body is written after a JS loop round it has ended (hold the loop's `let`s in a `const`); a `Fn` with `.setLayout()` can't read uniforms, `time` among them: pass them in; a function used but not imported builds without a word and draws black (run `npm run names`); take derivatives (`fwidth`, `dFdx`) before a branch; `smoothstep(lo, hi, x)` needs lo < hi (use `.oneMinus()` for falling edges); `a.mix(b, t)` means `mix(b, t, a)`, so write `mix(a, b, t)`; negate with `.negate()`, not JS `-`; no expression made only of literals (`mix(1.0, 0.2, 0.0)` fails in Firefox: use `float(0).toVar()`); a big colour graph used in two outputs is emitted twice unless `.toVar()`; a material with a `normalNode` changes `normalWorld` (use `normalWorldGeometry` for patterns); `positionLocal` comes after instancing (use `positionGeometry`).
- **Hard limits:** 16 sampled textures in a fragment shader (the ground is at 16) and 8 vertex buffers a pipeline (the city mesh is at 8). Past either, the object silently isn't drawn. Count with `renderer.debug.getShaderAsync(scene, camera, mesh)`.
- **A roof cap's angle** (`facade3.y` with x = −2) must not be 0: the facade shader divides by it and the roof is black.
- **The slope of an 8-bit field is mostly noise:** `fwidth` of the deepest-water byte drew the tide line as a comb. Take the slope from the ground, or over several texels.
- **A two-sided material casts its shadow from both sides**, so it stripes itself: look its shadow up about 1.6 of the shadow map's squares out (`receivedShadowPositionNode` with `uShadowTexel`, as bridges.js does). A fixed distance fails on phones, whose squares are twice as big.
- **The bounced light is read 1.4 m out from the side a face is wound to look to** (look/bounce.js, computers with WebGPU), even on a two-sided material: a deck wound face-down took its light from under itself and went brown. Check which way new flat surfaces face.
- **Every new shader costs opening time.** Reuse a material; a new `scene.environment` texture rebuilds them all; near things must be in the warm-up (`warmup.js`, `prepare.js`), but hidden until near; one first shown after the others are in holds the opening back 1 s. `createRenderPipeline` without promises freezes the whole tab, menu too, while it compiles.
- **`mx_noise` is written out in full at every call:** forty calls made the street water take 7 s to compile. Read a noise texture instead (`noise.js`).
- **Never move a pattern by time × a speed that varies:** it shears, or jumps when the speed changes. Use the flow map's two layers, or a fixed beat.
- **While street level is prepared** a frame leaves out what is new to it past 6 ms (`prepare.js`). Anything that must never be missing for a moment, as the water, has to be let through there.
- **Time the old version again beside the new one, every time:** one night's figure for a commit read 2.58 ms and later 3.25. To find a cost, switch one thing off at a time on one live page.
- **Drawing order moves a frame by 0.2 to 0.5 ms**, and things at nearly the same distance swap by themselves, so a change can look dear or cheap by luck. Solid things go nearest first (0), then walls (`WALLS_AT`), then the sky (`SKY_AT`, engine.js). To compare, switch live on one page: it repeats to 0.01 ms.
- **Timing on a busy PC:** gaps of 0.3 to 1 s with no `longtask` entry in the browser are the machine, not the page. Auto quality judges the page's script in ms a frame, not as a share.
- **Send only what changed** to the GPU: `sendFirst` / `sendRange` (upload.js), never a bare `needsUpdate` on a big buffer, and no `DynamicDrawUsage`.
- **Alpha in data images:** browsers premultiply colour by alpha, so keep alpha at 128 or more on pixels that matter; lossy WebP halves R and G detail.
- **Leaves and other cut-outs:** alpha to coverage leaves the covered share as the picture's alpha, so the page shows through unless the blend adds it back to 1 (`cover` in leaves.js); clear texels need the leaves' colour, not a canvas's black, and mipmaps must keep the covered share; a material's `mrtNode` must be null in passes whose target has no such picture (mirror, probe) or the object vanishes there; leaves use roughness 1, or their rims mirror the sky.
- **A place along a wall is measured by that wall's own direction** (`-nz·x + nx·z`): 1° out is 7 m at 400 m from the middle. A shop run's cells go by the run (`facing`, `cellAt`), what stands on one edge by `c.face`.
- **Seeded random draws:** props.js, trees.js and city.js place things from fixed seeds, in order. Use a new random stream for anything new, or everything after it moves.
- Things on the footpath stand on `standAt(x, z)` (ground plus the kerb's rise). Keep posts out from under decks (`deckOver`). What stops the walker is in `solids.js`; what people walk round in people.js's clearance field.
- Names from OpenStreetMap go through `esc()` before they reach HTML.
- **A `colorNode` that reads `vertexColor()`** needs `vertexColors: false`, or the colour is multiplied in twice.
- CSS class names are global: prefix new ones.
- Emissive is linear light: 0.16 already reads as a cream wall.

## Dylan's settled choices (don't reopen without asking)

Blue water from the map (asked again with pictures of a natural river on 22 Dec 2026: blue), brown at street level; the site and the story open on the 2011 flood; a readable dusk instead of real night; floodwater's furthest reach (not a growing line) when floods are compared; one outline at a time, and none until asked for; flooded buildings have a pink roof and a pink edge at the water, together; the first view is a card in the corner and a bar along the foot; sound off until asked for, and quiet; the graphics desk look (dark cards, Inter and Source Serif 4, five text sizes in the simple view); plain words, no jargon; the loading film is only re-rendered on his go-ahead; people's speech bubbles say only what the model knows.

## File map

What each module is for. Its own header says more.

| Module | Role |
|---|---|
| `src/sim/solver.js` | State `S`, `step`, `stepDt`, `advance`, `resetWater`, `summary`, levee edits, `recordLevel` (gauge replay), `fillBanks`, `cellVelocities`, `loadState` (live hand-off) |
| `src/sim/terrain.js` | Sample suburb (`loadSample`), `PRESETS`, `HOUSE_H`; CBD (`loadCbd`, `CBD_PRESETS`, river profile, `gaugeReplay`) |
| `src/sim/drains.js` | CBD stormwater pipes: `initDrains`, `stepDrains` (called from `step`), `resetDrains`, `drainVolume`, `setDrainLevels` (live hand-off) |
| `src/sim/replay.js` | Recording format: `replayWriter`, `openReplay`, depth and velocity codes |
| `src/sim/dem-import.js` | `parseAsc`, `readDem` (lazy geotiff.js), `resample`, `applyDem` |
| `src/sim/worker.js` | Owns the authoritative water; runs a GPU batch per tick where WebGPU is there (gpu.js; `?cpu` opts out), else `advance(want, 12 ms)`, posts `h` |
| `src/sim/gpu.js` | The solver on WebGPU compute: `createGpuSolver()` → `upload()`, `run(n)`, `read()`; `gpuEligible()` (not with a river profile it can't read) |
| `src/sim/gpu-drains.js` | The pipes on WebGPU compute, one workgroup a step (`gpuDrains(device, B, slots)` → `upload`, `encode`, `copy`, `mapped`, `apply`) |
| `src/sim/wholeflood.js` | A whole flood with one thing changed: `setupFlood`, `runFlood`, `reshapePeak`, `buildWall`, `compareDoors` |
| `src/sim/wetstep.js` | The CPU step worked only where there is water, bit for bit the solver's (`wetStepper`); held river, no rain |
| `src/sim/flood-worker.js`, `tryrun.js` | Such a run's own worker; its frames gathered into a recording that grows while it plays (`startRun`, `without`) |
| `src/sim/client.js` | `sim`: talks to the worker; mirrors every edit on the main-thread `S` so the view and readouts see the same terrain. `flow.vel` holds the drawing-only velocities |
| `src/render/engine.js`, `gtao.js` | `WebGPURenderer` (WebGL 2 with `?webgl`), camera, OrbitControls, GTAO pipeline, tilt-shift, device tier + render level (auto step-down), picking |
| `src/render/sky.js` | `SkyMesh`, sun with two shadow maps (the whole tile, and a fine one round the walker or a close map view: `setShadowFocus`, `mapShadowHalf`), hemisphere light, PMREM sky environment, fog; the map's own light (`setMapView`, `?maplook=0`) |
| `src/render/probe.js` | Reflection probe for the glass at street level: a cube drawn at the walker a face a frame, blurred into a PMREM; `reflectGlass(material, share)` (a material's reflections…) |
| `src/render/solar.js` | `sunPosition(ms)`, `sunDirection(ms)`: the sun over Brisbane |
| `src/render/gpubench.js` | The load-time GPU benchmark: picks auto's starting level (`benchGpu`, `gpuBench`) |
| `src/render/prof.js` | Measuring (`?prof`, `?bench`): frame gaps, sections of the loop, shader builds; drives frames itself in a hidden page (`profLoop`, `newFrame`) |
| `src/render/upload.js` | Sending part of a buffer to the GPU: `sendFirst(a, n)`, `sendRange(a, lo, hi)` (update ranges) |
| `src/render/shaders.js` | Fewer shaders: a standard form for their text (`shareShaders`), mirror and probe drawn with the main pass's outputs (`shareReflections`) |
| `src/render/release.js` | Phones: frees the CPU copy of static geometry once the GPU holds it (`releaseLater(geometry, keep)`) |
| `src/world/layout.js` | Grid↔world coordinates, `W.vex`, sampling helpers, seeded `rng`, `houseLots()` |
| `src/world/ground.js` | Terrain mesh at 2× grid resolution; TSL material reads a kind texture (road, channel, levee, roof); on the CBD the street layout (`streets.webp`: asphalt, kerbs, footpaths); wheel tracks, seams, patches, puddles, silt and the tide line |
| `src/world/grounddetail.js` | Detail by surface within 36 m of the camera (slabs and pavers along the kerb, asphalt chips and seams, grass, leaf litter, lawn edges, bank rock and mud), and the paving of malls |
| `src/world/lawnedge.js` | Grass tufts along lawn edges and the plants in garden beds near the viewer (shrubs from leaves.js, strappy plants along the front), rebuilt a few ms a frame (`buildLawnEdge`, `updateLawnEdge`); decorative |
| `src/world/houses.js` | Procedural houses per lot (walls, hip/gable roofs, windows, porch, tank, driveway, fence), instanced |
| `src/world/props.js` | Trees by location, street lights, parked cars; all decorative |
| `src/world/trees.js` | Trees, instanced: trunks, limbs and crowns of clumps; five distance bands over the same clumps to 600 m, one or two blobs a tree beyond; phones: blobs, but leaves on the nearest 24 (`?leafy=0` none), drawn where in view (`treeMaker` → `add`, `meshes`, `update`, `state`) |
| `src/world/leaves.js` | Leaves for trees and beds: sprays drawn in code into one atlas, their cards, the ragged cores (`leaves`, `coreMaterial`, `cardGeometry`, `shrubMesh`) |
| `src/world/arbour.js` | The Grand Arbour, laid out from LiDAR (`ROWS`, `RIBBON`, `layArbour`); its sprays of leaves within 66 m, 34 on phones (`buildArbour`, `updateArbour`) |
| `src/world/bark.js` | Bark by a tree's form, trunk and limb shapes (`barkMaterial`; `loadBark` fetches bark.avif near the first trees, computers only) |
| `src/world/city.js` | CBD buildings: OSM footprints extruded into one merged mesh; TSL facade material by style (heritage stone and brick, flats, car parks, glass, brick, punched; shopfronts with signs, lobbies…) |
| `src/world/facadeparts.js` | Facade relief as instanced boxes in 200 m blocks: fins, spandrel bands, louvred plant screens (`buildFacadeParts`, lists from city.js's `articulate` and `relief`) |
| `src/world/landmarks.js` | Eleven CBD landmarks modelled by hand in code (City Hall, Treasury, Customs House, Parliament House, 1 William Street, Riparian Plaza…) |
| `src/world/clockhands.js` | The city's clocks tell the flood's time: buildings leave the hands out and say where they go (`K.clock`) |
| `src/world/mainwalk/*.js` | Fourteen buildings on the main walks modelled by hand (MacArthur Chambers, Tattersall's, Regent, Brisbane Arcade, General Post Office, Wintergarden, Bank of New South Wales, Naldham House, Port Office Hotel, Smellie's, South Brisbane Station, Convention Centre, Terminus, Fish Lane offices): `SPECS` in index.js (`recut` moves a neighbour's mapped corner), the drawing kit in kit.js, one module a building with its sources; anzac.js the Shrine in Anzac Square, with the drawn ground put right round it (`fixes` in layout.js: `groundAt` is what one stands on, `meshGround` the drawn mesh) |
| `src/world/passages.js` | Streets that pass under a building: its outline cut along the passage, the piece over the street raised (`cutPassages`, `overhead`, `underPassage`); drawing and walker only |
| `src/world/wharf.js` | Queen's Wharf's riverside after dark: lamps along its river-facing walls and the bank in front (`wharfLamps`, into the night light map) |
| `src/world/bridges.js` | CBD bridges and viaducts from OSM bridge ways: chained, decks at measured heights (decks.json) or estimated, piers, fittings under decks over land (`deckLights`); `bridgeLabels` |
| `src/world/signature/*.js` | The named river bridges drawn by hand over their decks (Story, Captain Cook, Victoria, Goodwill, Kurilpa, Kangaroo Point, Neville Bonner): `SIGNATURES` in index.js; their piers for the walker in piers.js (`feet`, `handPiers`) |
| `src/world/junctions.js` | Junctions laid out by hand where the data reads as a jumble (the Turbot Street viaduct over Creek Street and Wickham Terrace): `JUNCTIONS`, `fillLevel` (ground for build.mjs) |
| `src/world/deckline.js` | `densify`: a bridge way cut into 5 m steps, shared by tools/cbd/decks.mjs and bridges.js so measured heights line up |
| `src/world/streets.js` | CBD street detail from OSM (`features.json` roads with junction cuts and stop lines, typed crossings) and Council (`kerbmarks.json`): lane and centre lines, stop lines |
| `src/world/vehicles.js` | Cars, utes and buses (CBD traffic and bays, the sample's parked cars), instanced; in a flood traffic leaves and parked cars float, then fill and settle; head |
| `src/world/carbody.js`, `carpaint.js` | The vehicles' shapes, built from a table of measurements at three levels of detail (`SHAPES`, `buildShape`, `heightOf`), and their paint and glass |
| `src/world/footpath.js` | CBD footpath detail (`footpath.json`): awnings where the 2019 LiDAR saw them, bus shelters and poles, benches, bins; furniture in the malls and squares (`plaza`: kiosks with counters…) |
| `src/world/streetlife.js` | CBD traffic signals (posts, mast arms, vehicle and pedestrian lanterns, cycling by junction: `signalState`), street name blades and Council's parking signs lettered from canvas atlases |
| `src/world/traffic.js` | Moving lane traffic: a driver's gap, stopping at red and for people, indicators, buses at mapped stops, turning back at flooded stretches; `carNear` |
| `src/world/people.js` | Where the people on the footpaths near the viewer go and what they do: following the kerb, crossing at mapped crossings, sitting, queueing, watching the flood (`peopleList`) |
| `src/world/figure.js` | The people's figure, sculpted in code: one mesh a level holding every garment and prop, shown by two bit masks (bit 23 of the first must stay unused), one material, joints worked out on the CPU (`figure`, `pose`) |
| `src/world/birds.js` | Ibis on lawns and by bins, gulls over the river, flying foxes at dusk: three shapes, one material, records worked out on the CPU (`buildBirds`, `updateBirds`, `birdState`; `?nobirds`); computers only |
| `src/world/ownshadow.js` | The walker's own shadow: one of the people's figures on `OWN_LAYER`, which only the sun's sharp map draws (`buildOwnShadow`, `updateOwnShadow`); computers only |
| `src/world/looks.js`, `cafelife.js` | Who people are and what they wear for the hour's weather (`makeLook`, `worn`); which café tables are in use, opening hours, who serves (`tableWant`, `doorOpen`) |
| `src/world/closures.js` | Closures at flooded streets' dry ends: tape, cones, board, lamps |
| `src/world/sandbags.js`, `dressing.js` | Sandbags by a rule; the bags', tape's and cones' material, shapes |
| `src/world/seen.js`, `afloat.js` | Street things put in from 2011 photos; benches the flood lifts |
| `src/world/nightlight.js`, `nightsum.js` | The night light map: lamp pools, lit shopfronts and lobbies, awning downlights (`buildNightLight`, `nightLightAt(xz)`); its sums, done in `night-worker.js` |
| `src/world/shopfronts.js`, `shopwalls.js` | Shops on their own shopfronts: walls cut at the shops' edges, names, the sign atlas (`placeShops`, `shopAttrs`, `nameAtlas`, `shopFrontage`, `wallRuns`) |
| `src/world/twinwalls.js` | Walls two buildings share: one is set back 4 cm, or not drawn where the other covers it (`findTwins`, `setBack`) |
| `src/world/shopdetail.js` | What stands out from the shopfronts near the viewer: frames, low walls, raised and hung signs, menus, cards, posters; one instanced mesh within 80 m (`buildShopDetail`), laid out by shopfronts.js's `doorSpan` and `signSpan` |
| `src/world/kerb.js` | The kerb step: a 15 cm raised footpath skin with a kerb face round the viewer, ramps at crossings; `standAt` (ground + rise) for things on the footpath; `kerbAt` (distance behind the kerb) |
| `src/world/wearmaps.js`, `wear-worker.js` | Which lane a point on the road is in and how far a wall is, worked out in a worker after the map opens, kept in the street map's spare alpha channel (`wantWear`, `wearNodes`); computers only |
| `src/world/roadpaint.js` | Road paint and the kerb's face: two materials that wear, get wet and silt over as the ground does (`streetPaint`, `kerbFace`) |
| `src/world/index.js` | World facade: build, refresh, vex, pin, camera framing, `cellAtPointer` |
| `src/world/highwater.js` | Past flood lines: each real flood's highest water per cell (`buildHighwater`), the playing flood's reach (`playHighwater`), the mud it leaves (`muddy(material)`, `mudAt`), `floodLinePaint` |
| `src/ui/watch.js` | Watch it rise: on foot at a building's door, the flood comes up to it in about 30 s; and "Show the flood lines here" (`watchHere`, `linesHere`) |
| `src/ui/floodlines.js` | The "Past flood lines" switch, and one label per flood on the nearest wall in view |
| `src/world/weather.js` | The weather of the day from weather.json: `weatherAt`, `windAt`, `updateWeather` (eased by the replay's clock; hands the wind to wind.js), `drawn`, `drawnRain`, `rainWetAt`; drawing only |
| `src/world/wind.js` | The wind's uniforms (`setWind`, `windNow`, `windTest`) and the sway the trees and lawn edges draw in their vertex shaders (`treeSway`, `leafSway`, `frondSway`, `lowSway`, `gustAt`) |
| `src/world/warmup.js` | Shader warm-up while the loading card shows: near things built, the scene compiled into the main pass, mirror and probe, every output pipeline drawn (`warmUp`, `warmed`) |
| `src/world/pace.js` | The city built in pieces, so the menu stays quick: generators, run by `whole(gen)` or `paced(gen, between)`; yield once a row, never a texel |
| `src/world/prepare.js` | The split opening: the map view's shaders under the stage, street level's afterwards in spare frames (`openFirst`, `planStreet`, `prepareStreet`, `wantStreet`, `streetPart`, `prepState`) |
| `src/world/gridlod.js` | The ground's and water's grid in chunks, each drawn fine near the camera and coarse (the 5 m cells, no cracks) beyond (`gridChunks`, `chunkMeshes`, `fitChunks`, `chooseChunks`) |
| `src/world/farview.js` | Drawing less from afar: the grids' chunk choice once a frame (`onFar`), small things hidden past a distance (`hideBeyond`, `SMALL`), `holdFar` for the warm-up |
| `src/world/nearby.js` | Drawing what is near: merged meshes in blocks (`inBlocks`), street things near the camera (`keepNear`) |
| `src/water/field.js` | Per-cell float texture (surface height, depth, velocity); dry cells beside water borrow the highest wet neighbour so the surface meets the bank; `depthAt(xz)`: the signed depth, for lifting water beside kerbs and laying paint under it |
| `src/water/surface.js` | Water grid at 2× resolution lifted on the GPU from the field; three materials: realistic (blue floodwater, silty brown with `?silt`; flow-map ripples, scum lines, floating specks, foam…) |
| `src/water/standin.js` | What street water mirrors with no mirror drawn (phones, first seconds, lowest level): the city's heights marched along the ray (`standin`, `fillStandin`, `topOver`) |
| `src/water/lastview.js` | The picture just drawn, kept and looked up where that ray lands (`openLast`, `lastSeen`; `?nolast`) |
| `src/water/noise.js` | The water's ripples and noise read from one small texture (`waves`, `noise2`, `noise1`) |
| `src/water/obstacles.js` | What a current does near the walker: wakes round posts, trunks, piers, stopped cars and people wading, foam along walls and shallow kerbs (`pushNode`, `updateObstacles`) |
| `src/water/flotsam.js` | The floating pieces' shapes, one mesh a kind and one material for all (`KINDS`, `begin`, `put`, `end`; `?nodebris`) |
| `src/water/drift.js` | Debris in flooded streets round the walker: carried by the model's current, kept off walls, things and cars, left where the water goes (`updateDrift`, `driftState`) |
| `src/water/nearmap.js` | How far the nearest wall, fence, post or pier is, round the walker, as a 50 cm grid (`updateNearmap`, `nearest`) |
| `src/water/wake.js` | Rings, churn and spray round a wading walker (`wakeNode` for the walk material, `updateWake` each frame) |
| `src/water/river.js` | The river's drawn current: channel coordinates, speed share and pier wakes as textures (`buildRiver`, `riverAt(p)` in TSL), the speed from stage and slope (`riverSpeed`), its debris going round the piers (`riverFlow(x, z)`) |
| `src/water/rain.js` | GPU rain streaks in a camera-following box, leaning with the wind, stopped by cover; sets `uRain` for the water's rings and `uMist` for the haze |
| `src/water/splash.js` | Where rain lands near the walker: droplets on the ground and drips off awnings (`updateSplash`) |
| `src/world/cover.js` | What keeps rain off: awnings and bridge decks as a window round the walker (`setAwnings`, `coverWindow`), carried in the signals' light texture (`shelterAt` in nightlight.js) |
| `src/ui/panels.js` | Model controls, readouts, sparkline, tools, `loadFile`, `showSample`; page state in `app` |
| `src/camera/walk.js` | Walk mode: `walker` state, `enterWalk`/`exitWalk` (with the swoop down and up, `updateSwoop`), keys (W S walk, A D step aside, ← → Q E turn, Shift run), eased speed, head bob, kerb steps |
| `src/camera/room.js` | Where a walk lands and faces, clear of walls (`openWay`, `roomy`) |
| `src/camera/solids.js` | What stops the walker in the street: trunks, posts, furniture, kiosks, fences, piers and cars, bucketed by 10 m (`pushOffSolids`, `solidsState`) |
| `src/camera/rim.js` | The railing round the tile's rim while walking (`updateRim`, `rimHalf`) |
| `src/start.js`, `src/front/*.js` | The way in: start.js runs first and opens the menu (front.js, front.css; pictures or films listed in films.js), then loads main.js behind it, on phones only when asked; doors.js opens the city at a choice; state.js what the rest may ask; `?front=old` without it, `?lazy` as phones |
| `src/ui/hud.js`, `drawer.js` | Map furniture: panel fold, legend placement, zoom, turn, compass, drop-anywhere; the About drawer, which opens without the city |
| `src/ui/walkhud.js` | Walk button and placing (the figure, the spot card, moving off buildings, the river and deep water, facing an open street), the shared time bar, drag-to-look, the plain depth card, the one-line hint |
| `src/camera/tour.js` | Tour camera: `orbitPose`, Catmull-Rom `flyTo` with ease, autoRotate at a stop, `liftView` (view offset + matching fov so the subject clears the card) |
| `src/ui/tour.js` | Guided tour: on the sample 6 stations (intro, bank, backswamp, creek, one house, peak) and the scripted 2022 replay; on the CBD the flood story's stops over the recording; cards, flights |
| `src/ui/share.js` | Shared links: `readShare`, `takeSharedTime`, `sharedPose`, and the button that copies one |
| `src/ui/story.js` | The CBD flood story: `storyStations()` builds the stops (moment, camera, pin, card) from the recording and milestones.json; `settle()` reads the drain's moment and depths, `roll` plays the water in while the camera moves |
| `src/ui/storyshots.js` | Where the camera stands at each story stop, per flood, chosen by eye, and the story's opening moment (`shotFor`, `openMoment`) |
| `src/camera/direct.js` | Directed shots for the story: an aerial that flies in and drifts, or a street shot (walking, camera held); a drag ends the move (`playShot`, `updateShot`, `endShot`, `walker.directed`). Console: `__shot({ eye, look })` tries one |
| `src/ui/firstflood.js` | Which flood the site opens on (`FIRST`, `firstMoment`) |
| `src/audio/sound.js` | Procedural Web Audio (off by default, on while walking): rain from `S.rain`, running water from flow near the listener, footsteps and a city hum while walking |
| `src/audio/street.js` | The street's own sounds behind `?street`: crossing ticks, passing cars, drips under cover, birds, crickets (`buildStreet`, `updateStreet`, `LEVEL`) |
| `src/world/stand.js` | The figure and rings showing where you'll stand while picking a walk spot |
| `src/world/plinth.js` | The tile as a model on a plinth: soil sides with water in section, a dark base, a floor that fades into the haze; scenery |
| `src/world/backdrop.js` | The land beyond the tile (backdrop.bin, backdrop.webp): ground, river, suburbs, trees, the far ends of the Story and Captain Cook bridges; greyer from the map, where phones have the plinth |
| `src/world/pipes.js` | CBD stormwater pipes (wide lines shaded by fill, Depth map only), rings on spilling drains and valved outlets |
| `src/world/doubt.js` | The unsure edge: land the uncertainty runs disagree on (ranges.bin), dotted under Council's outline when the legend switch is on; `setDoubt`, `showDoubt`, `unsureAt` |
| `src/world/marks.js` | The map's three marks in one texture (Council's outline, the unsure edge, another flood's reach): `setMark`, `marksAt(p)` |
| `src/world/power.js` | Which buildings have lost power (water at the door so far): `powerOff` for the shaders, `updatePower` |
| `src/world/lampfail.js` | Street lamps and junctions' signals the flood puts out (`updateLampFail`); their light leaves the night light map a patch at a time (`dimLamp` in nightlight.js) |
| `src/look/block.js` | When the street look is on: `decideLook`, `LOOK`, `uLook` |
| `src/look/solids.js` | The city as a 2.5 m grid for the light: ground, tops, deck undersides, leaves, colours (`citySolids`, `wetBits`) |
| `src/look/light-gpu.js` | Tracing the bounced light on WebGPU compute into one 3D texture (`lightGpu`) |
| `src/look/bounce.js` | Bounced light in the scene: the light node, the grid that follows the walker, relighting (`buildBounce`, `startLook`, `updateBounce`, `bounceStats`) |
| `src/look/materials.js` | Photographed materials for walls, asphalt and paving (`photoSurface`, with its worker) |
| `src/world/extent.js` | Council's flood extent overlay: `showExtent(year)`, `extentOverlay(col, p)` used by ground and water |
| `src/ui/scorecard.js` | Live score against Council's map (picker, CSI, bathtub, stacked bar of misses); `compareWith(year)`, `trackFrame()`, `drawScorecard()` |
| `src/ui/timeline.js` | Playback timeline under the clock: stage curve, buildings wet, milestones, peak, playhead; scrubbing and keys; the next-milestone line; `milestonesFor(r)` |
| `src/ui/labels.js` | CBD map labels: suburbs, parks and streets (places.json; streets turned along their line), named towers over 100 m (within 800 m of the camera) and bridges (1,700 m) |
| `src/ui/loader.js` | Loading card: `startLoading`, `stage`, `finishLoading`, `fetchTracked` (streams a file and reports its share) |
| `src/ui/arrival.js` | First-load camera: `liftOff`, the glide to the opening view, `arriving()`, `flyHome` (compass) |
| `src/ui/inspect.js` | Tap to inspect: the card about a spot or building (water now, deepest so far, ground against the river, Council's years), following the pin; "Stand here" |
| `src/ui/answer.js` | The one answer the building card and its share picture give: the flood on screen's deepest water here, its words, the three floods (`answer`, `waterNow`) |
| `src/ui/depthfig.js` | The person in the water and the three bars, one scale, as shapes for SVG or canvas (`figure`, `svg`, `paint`) |
| `src/ui/inspect.css` | The building card's look (`.in-rows` stays in styles.css for the full view's water balance) |
| `src/ui/places.js` | Place names from places.json: `streetNear`, `placeNear`, `midpoint`, and the Find a place list (flies there and inspects) |
| `src/ui/whatif.js` | What-if switches (simple and full views), the comparison line with the real flood at the same hour |
| `src/ui/tryit.js`, `tryit.css` | "Try it yourself", behind `?tryit` until it is offered to visitors: change, run, answer, undo; example walls checked in the model first (`EXAMPLE`) |
| `src/world/trymarks.js` | Ticks and warnings over the buildings such a run changed, and the drawn wall as bright blocks |
| `src/ui/beside.js` | Set beside another flood: the "Compare on the map" chips and the full view's buttons, the line about that flood's worst, the legend key |
| `src/world/reach.js` | Another flood's furthest reach as a purple line in the ground and water materials (`setReach`, `reachOverlay`, `inReach`) |
| `src/ui/explain.js` | The tag that follows the mouse over the map, and the once-only note on the first pink roof |
| `src/ui/spots.js` | spots.bin: each recording's deepest water and first arrival per cell, for the inspect card's every-flood table |
| `src/ui/mode.js` | Simple or full view: `setMode`, `startWith`, the sentence, the key lines, Play, More to see (`more`), help, `placeShared` (one timeline for both bars) |
| `src/ui/desk.css` | The simple view's look: the two cards, More to see, help, the walk's cards, phones |
| `src/ui/when.js`, `clear.js` | Times in words (`clock12`, `toPeak`); where the cards are on screen, so notes and map names keep clear (`cardRects`, `underCard`) |
| `src/ui/settings.js` | Settings card (quality, tilt-shift, sound, volume, remembered) and the sound button |
| `src/ui/bench.js` | The benchmark (`?bench`): flights, the 2022 story, a walk |
| `src/film/film.js` | Film mode (`?film`, dev server only): renders a scripted film frame by frame, with captions, to an MP4 or stills in `film/`; the films are in `src/film/films.js` |
| `src/main.js` | Boot and the frame loop; `window.__flood` for the console (dev only) |

## Design
- Look: survey flood map, Overpass font, land #fbfbf2, ink #13242e, depth blues, contour brown #a8551b for levees, magenta #d6127e for the probe and wet houses.
- Even, consistent layouts; no template look. Keep the "what this does not prove" section on the page current.
- Simple view: five text sizes only (`--fs-xs` … `--fs-xl`; other px × `--z`), one way to more, and anything put on the map is explained in the top card while it is there (`keyLines` in mode.js).
