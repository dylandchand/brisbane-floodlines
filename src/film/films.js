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
// Film-wide: width, height, fps, clock (false: no date chip), blur (moments averaged per frame for motion blur;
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

export const FILMS = {
  // The short one: about 15 s for a feed, an FPV drone through the city and the floods, fast cuts, big titles,
  // motion blur. fly shots take path: [[x, z, h above ground or water], ...], ease, ahead, tilt, bank, fov, look.
  teaser: {
    width: 1080, height: 1350, fps: 30, year: 2022, clock: false,
    blur: 8, shutter: 0.5, vignette: 0.22, grain: 2.5,
    shots: [
      // Skimming the flooded street at the peak, then pulling up over the blocks.
      { kind: "fly", year: 2022, t: "peak", dur: 1.3, cut: true, fov: 72, tilt: 0, look: [-951, 112, 0],
        path: [[-862.5, 242.5, 1.3], [-872, 229, 1.4], [-880, 217, 1.6]],
        title: ["Brisbane", "28 February 2022"] },
      { kind: "fly", t: "peak", dur: 1.7, ease: "inout", fov: 72, tilt: 0, look: [-935, 95, 0],
        path: [[-880, 217, 1.6], [-884, 208, 12], [-878, 190, 80], [-868, 168, 170]],
        title: ["The real flood,", "replayed in 3D"] },
      // Round the Sky Deck.
      { kind: "fly", t: "peak", dur: 1.5, cut: true, fov: 55, tilt: 0, look: [-88.5, 217.5, 92],
        path: [[-368.6, 142.4, 130], [-378.5, 217.5, 126], [-368.6, 292.6, 122]] },
      // Low along Queen Street Mall, the day before.
      { kind: "fly", t: "2022-02-27T11:00", dur: 1.4, cut: true, fov: 70, tilt: 10,
        path: [[-108, -252, 7], [-62, -290, 6.5], [-20, -325, 6]],
        title: "Every street. Every building." },
      // Over the river toward the Story Bridge.
      { kind: "fly", t: "peak", dur: 1.6, cut: true, fov: 64, tilt: 2, ease: "out",
        path: [[653, -695, 14], [740, -745, 12], [830, -797, 14]] },
      // Twenty hours of water over South Brisbane in two seconds.
      { kind: "orbit", t: ["2022-02-27T13:00", "peak"], dur: 2.0, cut: true, council: 0,
        from: { at: [-780, 255], dist: 640, el: 44, az: -58, fov: 35 }, to: { at: [-800, 255], dist: 520, el: 40, az: -40, fov: 35 },
        title: ["20 hours", "in 2 seconds"] },
      // Night: low over the water past lit shopfronts.
      { kind: "fly", t: "2022-02-28T02:00", dur: 1.4, cut: true, fov: 66, tilt: 4,
        path: [[-654, 131, 1.7], [-643, 131, 1.6], [-632, 131, 1.7]],
        title: "It rose all night." },
      // The same city at three peaks.
      { kind: "orbit", year: 2022, t: "peak", dur: 0.8, cut: true,
        from: { at: [250, -60], dist: 900, el: 42, az: -28, fov: 35 }, to: { at: [250, -60], dist: 860, el: 42, az: -26, fov: 35 }, title: "2022" },
      { kind: "orbit", year: 2011, t: "peak", dur: 0.8, cut: true,
        from: { at: [250, -60], dist: 860, el: 42, az: -26, fov: 35 }, to: { at: [250, -60], dist: 820, el: 42, az: -24, fov: 35 }, title: "2011" },
      { kind: "orbit", year: 1974, t: "peak", dur: 1.0, cut: true,
        from: { at: [250, -60], dist: 820, el: 42, az: -24, fov: 35 }, to: { at: [250, -60], dist: 770, el: 42, az: -22, fov: 35 }, title: "1974" },
      // Drop straight down into the opening street, landing on the film's first frame (so it loops).
      { kind: "fly", year: 2022, t: "peak", dur: 1.6, cut: true, ease: "ramp", fov: 72, tilt: 0, look: [-951, 112, 0],
        path: [[-871, 227, 260], [-868, 232, 120], [-866, 236, 30], [-864, 240, 6], [-862.5, 242.5, 1.3]],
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
