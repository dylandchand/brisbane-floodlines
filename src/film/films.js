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
//   dur      seconds (not for swoops)
//   t        the flood's moment: "peak", "start", "end", seconds into the recording, or a Brisbane time
//            "2022-02-28T09:20", each with an optional "+2h" / "-30m"; [from, to] for a time-lapse over the shot.
//            Left out: the flood carries on from the last shot at `rate` flood seconds a film second (0: held).
//   year     switch flood (a cut)
//   council  Council's outline: a year, or 0 for none
//   cut      true: a hard cut (the scene settles unseen first, `pre` seconds, default 2)
//   caption  "Title" or ["Title", "a line under it"]; clock: false hides the date and river chip
//   card     { title, lines }: a closing card over the dimmed frame
//
// World metres: x east, z south, from the tile's middle. Places (from places.json and buildings.json):
//   Queen Street Mall (−55, −290) · King George Square and City Hall (−184, −400) · Edward Street signals
//   (167, −345) · Riverside and Riparian Plaza (435, −500) · Story Bridge, Kangaroo Point end (985, −330) ·
//   Queen's Wharf and the Sky Deck (−91, 215) · One William Street (−14, 329) · S Block (118, 578) ·
//   Botanic Gardens (403, 421) · South Bank (−529, 464) · QPAC (−620, 279) · GOMA (−875, −176) ·
//   Melbourne Street, South Brisbane (−862, 242) · Grey Street (−756, 191)

const OPENING = { at: [-60, -40], dist: 1848, el: 34.4, az: -42.4, fov: 35 };

export const FILMS = {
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
