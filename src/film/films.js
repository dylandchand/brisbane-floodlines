// The films film mode can render (film/film.js; ?film=<name> on the dev server). Each film is a list of shots
// played in order, each picking up where the last left off unless it cuts.
//
// Every shot takes:
//   kind     "orbit"    the map camera, from one pose to another (a pose: at [x, z] world metres; dist m; el and
//                       az degrees, az from south toward east as share links take it; fov; lift, m above the
//                       ground at `at`). `from` left out: where the last shot ended.
//            "walk"     at eye level, standing at `at` [x, z] (moving to `to`), facing `yaw` (radians, 0 north,
//                       anticlockwise; turning to `yawTo`), `pitch` (to `pitchTo`).
//            "swoopIn"  the site's own swoop from the map down to eye height at `at`, facing `yaw` (it takes the
//                       2–3 s it takes).
//            "swoopOut" the site's own climb back to the map view the walk started from.
//            "fly"      a drone: along a smooth path through `path` [[x, z, h], ...] (h above the ground or the water,
//                       whichever is higher), looking `ahead` m along it (default 30) and `tilt` degrees down
//                       (default 8), or at `look` [x, z, h]; banking into turns (`bank`, default 30); `fov`
//                       (default 70); `ease` for the speed along it: linear (default), in, out, ramp (fast, then
//                       slowing hard), inout. Flown as the walker, so the water has its street mirror; `map: true`
//                       flies the map view's look instead (pink roofs, Council's outline).
//   dur      seconds (not for swoops)
//   t        the flood's moment: "peak", "start", "end", seconds into the recording, or a Brisbane time
//            "2022-02-28T09:20", each with an optional "+2h" / "-30m"; [from, to] for a time-lapse over the shot.
//            Left out: the flood carries on from the last shot at `rate` flood seconds a film second (0: held).
//   year     switch flood (a cut)
//   council  Council's outline: a year, or 0 for none
//   cut      true: a hard cut (the scene settles unseen first, `pre` seconds, default 2)
//   caption  "Title" or ["Title", "a line under it"]; clock: false hides the date and river chip
//   card     { title, lines }: a closing card over the dimmed frame
//   title    a big centred title, "Line" or ["Line", "smaller line"], over the whole shot (titleAt: [from, to] s);
//   titles   several: [[title, from, to], ...]
//
//   lens     { focus, size }: a real lens `size` m across (0.03 to 0.06) sharp at `focus` m; focus [near, far] pulls it from one to the
//            other over the shot, or over its share `from` to `to`. Needs blur (moments a frame) of 48 or more to be smooth.
//   muddy    0 to 1: how far the river gives up its mirror to its own brown (water/surface.js, uMuddy)
//   dark     rings of [x, z] whose power is off (lamps, windows, signals), lit: places in them that kept theirs ({ at, r })
//   pale     0 to 1: a hazier, paler day sky
//   rough    0 to 1: how restless the river is close to (steep short waves, boils, foam)
//   unlit    0 to 1: no moon and next to no glow from the city, only the lamps that are on; lamps: { water, shine, walls }, their strength
//   still    0 to 1: street water with no slow swells and every small wave drawn; barriers: false leaves the road closures out
//   dullLeaves  0 to 1: darker, greyer leaves
//   parked   which parked cars stay, counted from the camera out (0 the nearest)
//   traffic  a share of the usual cars (0: none); people: false, nobody; moon: true puts the night's light where the real moon was
//   finish   the shot's own changes to the film's finish (finish.js): { expose, glow, curve, colour, corners, grain }
//
// Film-wide: width, height, fps, bitrate (bits/s, default 10e6), qp (constant quality instead), gop (s between key
// frames, 2), keys (more key frames, at these seconds), weather (false: clear skies), clock (false: no date chip), blur (moments averaged per frame for motion blur;
// &blur= overrides, &noblur for drafts), shutter (share of a frame the blur spans, 0.5), vignette, grain, and the
// near-detail radii trees (leafy crowns, m) and people (finer figures, m); detail: false keeps the site's own.
//
// World metres: x east, z south, from the tile's middle. Places (from places.json and buildings.json):
//   Queen Street Mall (−55, −290) · King George Square and City Hall (−184, −400) · Edward Street signals
//   (167, −345) · Riverside and Riparian Plaza (435, −500) · Story Bridge, Kangaroo Point end (985, −330) ·
//   Queen's Wharf and the Sky Deck (−91, 215) · One William Street (−14, 329) · S Block (118, 578) ·
//   Botanic Gardens (403, 421) · South Bank (−529, 464) · QPAC (−620, 279) · GOMA (−875, −176) ·
//   Melbourne Street, South Brisbane (−862, 242) · Grey Street (−756, 191)

const OPENING = { at: [-60, -40], dist: 1848, el: 34.4, az: -42.4, fov: 35 };
// The site's opening view exactly as world/index.js framePose sets it (target 15 m AHD; lift = 15 − the ground
// there), and the phone's (720 px wide and under).
const HOME = { ...OPENING, lift: 5.97 };
const HOME_PHONE = { at: [-560, 480], dist: 2100, el: 34.4, az: -42.4, fov: 35, lift: 9.855 };
const AT = "2022-02-28T07:20";                       // the simple view's opening moment

// The loading screen's background loop (ui/loader.js crossfades it into the live map): starts and ends held on the
// opening view at its moment, in clear daylight, no text; drone flights between. The phone cut ends on the phone's
// opening view.
function loaderLoop(home, width, height) {
  const FLY_AT = "peak+3h";                           // the sun high in the north: no glare along the river
  return {
    // Constant quality with one key frame at the start and another where the last hold begins, so the loop's two
    // ends are coded alike (with a bit rate the last hold came out soft after the fast flights); about 2 MB.
    width, height, fps: 30, year: 2022, clock: false, weather: false, qp: 38, gop: 15, keys: [12.4],
    blur: 8, shutter: 0.5, vignette: 0, grain: 0,
    shots: [
      { kind: "orbit", t: AT, dur: 0.8, cut: true, from: home, to: home },
      // Down from the opening view over the river toward the towers, staying well above them.
      { kind: "orbit", t: AT, dur: 2.6, from: home, to: { at: [60, -200], dist: 1000, el: 27, az: -52, fov: 42, lift: 0 } },
      // Along the flooded street in South Brisbane at the peak (by noon it has drained).
      { kind: "fly", t: "peak", dur: 2.2, cut: true, fov: 72, tilt: 2, ahead: 40,
        path: [[-854, 248, 1.6], [-858, 242, 1.5], [-862, 236, 1.5], [-868, 228, 1.5], [-871, 221, 1.6]] },
      // Round the Sky Deck, at a distance.
      { kind: "fly", t: FLY_AT, dur: 2.2, cut: true, fov: 55, tilt: 0, bank: 12, look: [-88.5, 217.5, 92],
        path: [[-352, 112, 134], [-376, 170, 128], [-382, 230, 124], [-370, 290, 120], [-344, 340, 118]] },
      // Low over the river past the Story Bridge, slowing.
      { kind: "fly", t: FLY_AT, dur: 2.2, cut: true, fov: 64, tilt: 3, bank: 15, ease: "out", ahead: 120,
        path: [[640, -680, 20], [690, -712, 17], [740, -738, 15], [790, -758, 14]] },
      // Rising back to the opening view, and holding there.
      { kind: "orbit", t: AT, dur: 2.4, cut: true, from: { at: [200, -240], dist: 1150, el: 31, az: -24, fov: 40, lift: 0 }, to: home },
      { kind: "orbit", t: AT, dur: 2.0, from: home, to: home },
    ],
  };
}


// Where the power was off on the night of 12 January 2011: cut by area that day, hours before the peak. The Queensland Hotels Association told
// the Floods Commission it was off along Elizabeth, Edward, Albert and Alice Streets and in the "Golden Triangle"; the ring round them is this
// project's reading of that. It went by block: Albert Street between Mary and Charlotte Streets had its street lamps and awnings lit at 2:23 am
// on the 13th, in a photograph, with the traffic lights dead; and Festival Towers (108 Albert Street) kept its supply. Dark lamps elsewhere
// follow from the cut. (Sources: that-night.md and real-photos.md in ideas/launch/film/one-night.)
const POWER_CUT = [
  [[-35, -190], [150, -345], [85, -425], [423, -745], [480, -700], [545, -400], [520, -30], [455, 25], [300, 165], [262, 150]],
];
const ALBERT = { at: [108, -75], r: 62 };
// All four shots: that power cut, and no cars. The Riverside Expressway was closed, buses had stopped by 6 pm, and reports call the centre a
// ghost town.
const NIGHT = { dark: POWER_CUT, lit: [ALBERT], traffic: 0, people: false };

export const FILMS = {
  // One night of the 2011 flood in four shots, 24 s (ideas/launch/film/one-night/prompt.md). Render with &realnight&amber.
  onenight: {
    width: 1920, height: 1080, fps: 24, year: 2011, clock: false, label: "Simulation. 2011 flood levels in today's city.", qp: 18, blur: 64, shutter: 0.5, finish: true, council: 0,
    shots: [
      { ...NIGHT, kind: "fly", dur: 5, cut: true, t: "2011-01-12T18:10", fov: 46, tilt: 0, bank: 0, look: [-150, 130, 40], path: [[-355, 327, 2.2], [-350, 322, 2.4], [-345.5, 318, 2.7]], muddy: 0.6, rough: 0.4, pale: 0.5 },
      { ...NIGHT, kind: "fly", dur: 6, cut: true, t: "2011-01-12T18:12", fov: 38, tilt: 0, bank: 0, look: [333.5, 101.5, 0.7], path: [[341.2, 93.7, 1.05], [340, 94.8, 0.95], [338.9, 95.9, 0.9]], lens: { focus: [7, 20], size: 0.015, from: 0.3, to: 0.8 }, finish: { expose: 1.7 }, still: 1, barriers: false, parked: [2, 6], muddy: 0.5, live: { hazards: [0] } },
      { ...NIGHT, kind: "fly", dur: 7, cut: true, t: "2011-01-13T02:20", moon: true, fov: 32, tilt: 0, bank: 0, look: [146, -30, 4], path: [[82.6, -106.4, 1.35], [84, -105, 1.3], [85.4, -103.6, 1.25]], lens: { focus: 40, size: 0.02 }, finish: { expose: 3 }, still: 1, barriers: false, unlit: 1, lamps: { water: 0.9, shine: 18, walls: 2, glow: 0.4 },
        cast: [{ at: [97.4, -90.6], h: 36, does: "hips", seed: 7 }, { at: [98.7, -91.5], h: 44, does: "point", seed: 2 }],
        live: { tv: 0.12, candles: 0.03, police: { at: [70, 1.6, -121], power: 90 }, stutter: [{ lamp: [151.2, -45.9], beats: [[1.4, 0.15], [1.47, 1], [1.62, 0.3], [1.7, 0.05], [1.95, 0.8], [2.02, 0.1], [2.1, 1], [4.7, 0.2], [4.76, 1], [5.1, 0.1], [5.3, 1]] }] } },
      { ...NIGHT, kind: "fly", dur: 6, cut: true, t: "2011-01-13T05:40", fov: 36, tilt: 0, bank: 0, ease: "inout", look: [215, -60, 22], path: [[752, 852, 1.7], [751.6, 851.4, 1.9], [751.2, 850.8, 2.2]], lens: { focus: [2.6, 900], size: 0.035, from: 0.15, to: 0.6 }, muddy: 0.6, rough: 0.45, pale: 0.6, dullLeaves: 0.8,
        cast: [{ at: [749.2, 848.4], h: 212, does: "photo", seed: 3 }, { at: [748.4, 849.2], h: 205, seed: 11 }, { at: [750.6, 847.4], h: 214, does: "fold", seed: 5 }] },
    ],
  },
  loaderLoop: loaderLoop(HOME, 1280, 720),
  loaderLoopPortrait: loaderLoop(HOME_PHONE, 720, 1280),
  // The short one: about 15 s for a feed, an FPV drone through the city and the floods, fast cuts, big titles,
  // motion blur. fly shots take path: [[x, z, h above ground or water], ...], ease, ahead, tilt, bank, fov, look.
  teaser: {
    width: 1080, height: 1350, fps: 30, year: 2022, clock: false,
    blur: 8, shutter: 0.5, vignette: 0.22, grain: 2.5,
    shots: [
      // Skimming the flooded street at the peak in a long, gentle curve, then climbing out in a banking turn to
      // look across at the city.
      { kind: "fly", year: 2022, t: "peak", dur: 1.4, cut: true, fov: 72, tilt: 2, ahead: 40,
        path: [[-856, 252, 1.6], [-858, 242, 1.5], [-862, 236, 1.5], [-868, 228, 1.5], [-871, 221, 1.6], [-875, 214, 1.7], [-879, 210, 1.8]],
        title: ["Brisbane", "28 February 2022"] },
      { kind: "fly", t: "peak", dur: 1.9, ease: "inout", fov: 72, tilt: 0, look: [-260, -160, 60],
        path: [[-879, 210, 1.8], [-881, 214, 1.9], [-885, 217, 2.5], [-890, 216, 4.5], [-893, 212, 8], [-893, 206, 14], [-894, 198, 30], [-894, 188, 60], [-891, 174, 110], [-878, 160, 170]],
        title: ["The real flood,", "replayed in 3D"] },
      // A wide banking arc round the Sky Deck, looking in at it.
      { kind: "fly", t: "peak", dur: 1.6, cut: true, fov: 55, tilt: 0, look: [-88.5, 217.5, 92],
        path: [[-352, 112, 134], [-376, 170, 128], [-382, 230, 124], [-370, 290, 120], [-344, 340, 118]] },
      // Gliding along Queen Street Mall just over its trees, the day before (under them, trees and awnings close it).
      { kind: "fly", t: "2022-02-27T11:00", dur: 1.4, cut: true, fov: 72, tilt: 6, ahead: 35,
        path: [[-116, -247, 27], [-87, -274, 25], [-58, -301, 25], [-28, -328, 27]],
        title: "Every street. Every building." },
      // Over the river in a sweeping turn toward the Story Bridge, low enough for the land beyond it.
      { kind: "fly", t: "peak", dur: 1.7, cut: true, fov: 64, tilt: 3, ease: "out", ahead: 120,
        path: [[600, -640, 22], [660, -695, 18], [725, -732, 15], [790, -758, 14]] },
      // Twenty hours of water over South Brisbane in two seconds.
      { kind: "orbit", t: ["2022-02-27T13:00", "peak"], dur: 2.0, cut: true, council: 0,
        from: { at: [-780, 255], dist: 640, el: 44, az: -58, fov: 35 }, to: { at: [-800, 255], dist: 520, el: 40, az: -40, fov: 35 },
        title: ["20 hours", "in 2 seconds"] },
      // Night: low over the water past lit shopfronts, curving with the street.
      { kind: "fly", t: "2022-02-28T02:00", dur: 1.5, cut: true, fov: 66, tilt: 4, ahead: 30,
        path: [[-666, 122, 1.8], [-656, 120, 1.6], [-644, 116, 1.6], [-634, 118, 1.7], [-626, 122, 1.8], [-618, 124, 1.8]],
        title: "It rose all night." },
      // The same city at three peaks.
      { kind: "orbit", year: 2022, t: "peak", dur: 0.8, cut: true,
        from: { at: [250, -60], dist: 900, el: 42, az: -28, fov: 35 }, to: { at: [250, -60], dist: 860, el: 42, az: -26, fov: 35 }, title: "2022" },
      { kind: "orbit", year: 2011, t: "peak", dur: 0.8, cut: true,
        from: { at: [250, -60], dist: 860, el: 42, az: -26, fov: 35 }, to: { at: [250, -60], dist: 820, el: 42, az: -24, fov: 35 }, title: "2011" },
      { kind: "orbit", year: 1974, t: "peak", dur: 1.0, cut: true,
        from: { at: [250, -60], dist: 820, el: 42, az: -24, fov: 35 }, to: { at: [250, -60], dist: 770, el: 42, az: -22, fov: 35 }, title: "1974" },
      // Down toward the opening street, stopping just over its tree canopy (no drone gets through it), looking
      // along it.
      { kind: "fly", year: 2022, t: "peak", dur: 1.8, cut: true, ease: "out", fov: 72, tilt: 0, look: [-866, 232, 1.6],
        path: [[-880, 228, 200], [-872, 230, 130], [-866, 232, 80], [-863, 234, 45], [-862, 235, 30]],
        title: "Walk it yourself." },
      // The card, over the city.
      { kind: "orbit", t: "peak", dur: 2.2, cut: true,
        from: { ...OPENING, az: -48 }, to: { ...OPENING, az: -41 },
        card: { title: "Brisbane Floodlines", lines: ["Three floods, replayed in 3D.", "Walk any street. Link in the post."] } },
    ],
  },
  // About 70 s, portrait for LinkedIn: the flood at street level first, then the city it happened in, the flood
  // rising, walking into it, night, the check against Council's map, all three floods, and an invitation.
  showcase: {
    width: 1080, height: 1350, fps: 30, year: 2022,
    shots: [
      // 1. The hook: standing in the water at the peak, a street of shopfronts and towers.
      { kind: "walk", year: 2022, t: "peak", dur: 5, at: [-862.5, 242.5], yaw: 0.6, yawTo: 0.78, pitch: -0.06, cut: true,
        caption: ["South Brisbane, 28 February 2022", "The Brisbane River at its peak"] },
      // 2. The city, a day earlier.
      { kind: "orbit", t: "start+4.5h", rate: 300, dur: 6, cut: true,
        from: { ...OPENING, dist: 2100, az: -55 }, to: { ...OPENING, az: -38 },
        caption: ["Brisbane's city centre, in 3D", "Built from open data: LiDAR, OpenStreetMap, Council records"] },
      // 3. The Story Bridge, over the river at the tile's north-east corner.
      { kind: "orbit", t: "start+6h", rate: 300, dur: 6, cut: true,
        from: { at: [965, -850], dist: 500, el: 9, az: -72, fov: 42, lift: 40 }, to: { at: [965, -850], dist: 420, el: 12, az: -52, fov: 42, lift: 40 },
        caption: "The Story Bridge" },
      // 4. Queen's Wharf and its Sky Deck.
      { kind: "orbit", rate: 300, dur: 5, cut: true,
        from: { at: [-91, 215], dist: 420, el: 22, az: -100, fov: 38, lift: 60 }, to: { at: [-91, 215], dist: 330, el: 18, az: -60, fov: 38, lift: 60 },
        caption: ["Queen's Wharf and its Sky Deck", "Landmarks modelled by hand"] },
      // 5. Street life: along Queen Street Mall.
      { kind: "orbit", rate: 60, dur: 6, cut: true,
        from: { at: [-62, -290], dist: 55, el: 24, az: -49, fov: 50, lift: 1.5 }, to: { at: [-43, -306], dist: 52, el: 22, az: -49, fov: 50, lift: 1.5 },
        caption: ["Queen Street Mall", "People, shops and cafés, down to the street"] },
      // 6. Traffic at the lights on Edward Street.
      { kind: "orbit", rate: 60, dur: 5, cut: true,
        from: { at: [167, -345], dist: 72, el: 14, az: 30, fov: 45 }, to: { at: [167, -345], dist: 62, el: 13, az: 46, fov: 45 },
        caption: ["Edward Street", "Traffic, lights and signs"] },
      // 7. The flood rises over South Brisbane to meet Council's map of where it reached.
      { kind: "orbit", t: ["2022-02-27T13:00", "peak"], dur: 10, council: 2022, cut: true,
        from: { at: [-780, 255], dist: 600, el: 42, az: -56, fov: 35 }, to: { at: [-800, 260], dist: 520, el: 38, az: -36, fov: 35 },
        caption: ["Council's map of the 2022 flood, in black", "The model's water, replayed from the river gauges, rises to meet it"] },
      // 8. Down into it.
      { kind: "swoopIn", at: [-862.5, 242.5], yaw: 0.6, council: 0 },
      { kind: "walk", dur: 6, at: [-862.5, 242.5], to: [-864.2, 240], yaw: 0.6, yawTo: 0.45, pitch: -0.08, rate: 60,
        caption: "Walk into it, at street level" },
      // 9. Night: it rose through the night.
      { kind: "walk", t: "2022-02-28T02:00", rate: 30, dur: 5, at: [-622, 127], yaw: -1.6, yawTo: -1.35, pitch: -0.02, cut: true,
        caption: ["2 am, 28 February", "The river rose through the night"] },
      // 10. Three floods over the city: 2022, then 2011, then 1974.
      { kind: "orbit", year: 2022, t: "peak", dur: 3, council: 0, cut: true,
        from: { at: [250, -60], dist: 900, el: 42, az: -28, fov: 35 }, to: { at: [250, -60], dist: 880, el: 42, az: -25, fov: 35 }, caption: ["February 2022", "At the peak"] },
      { kind: "orbit", year: 2011, t: "peak", dur: 3, cut: true,
        from: { at: [250, -60], dist: 880, el: 42, az: -25, fov: 35 }, to: { at: [250, -60], dist: 860, el: 42, az: -22, fov: 35 }, caption: ["January 2011", "At the peak"] },
      { kind: "orbit", year: 1974, t: "peak", dur: 3.5, cut: true,
        from: { at: [250, -60], dist: 860, el: 42, az: -22, fov: 35 }, to: { at: [250, -60], dist: 840, el: 42, az: -19, fov: 35 }, caption: ["January 1974", "At the peak"] },
      // 11. The invitation.
      { kind: "orbit", year: 2022, t: "peak", dur: 5, cut: true, clock: false,
        from: { ...OPENING, az: -48 }, to: { ...OPENING, az: -40 },
        card: { title: "Brisbane Floodlines", lines: ["Three floods, replayed in 3D.", "Walk any street. Link in the post."] } },
    ],
  },
};
