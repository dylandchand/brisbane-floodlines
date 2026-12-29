// The short films on the way in (front.js): what each shows, its words, how long it runs, and the moment of the model it was taken from, so that
// anyone can go and stand there. `video` is null until a film has been made: its picture then moves slowly instead. Every figure is the model's
// recording's or the City gauge's (public/data/cbd/milestones.json, src/sim/validate.js); the pictures are of today's city, whichever flood it is.
//   go: { flood, at (Brisbane time), and either view: [x, z, distance, elevation, azimuth] from the air, or eye, look: [x, z, height] on foot }
const HERO = [-320, 110, 1140, 23, -19];
export const FILMS = [
  { id: "open", title: "The river comes up", secs: 20, video: null, when: "2:30 pm, 12 January 2011",
    lines: ["January 2011. The river is over its banks and still rising.", "Pink roofs mark buildings with water at the door."],
    go: { flood: 2011, at: "2011-01-12T14:30", view: HERO } },
  { id: "drain", title: "Up through the drains", secs: 20, video: null, when: "Merivale Street, South Brisbane",
    lines: ["No water has come over the ground to this street.", "The river has pushed back up the pipes and out of the gutters."],
    go: { flood: 2011, at: "2011-01-12T13:00", eye: [-885, 411, 1.4], look: [-882, 418.5, 0.1] } },
  { id: "road", title: "The first main road goes under", secs: 20, video: null, when: "Merivale Street, South Brisbane",
    lines: ["More than 15 cm of water lies along Merivale Street.", "Moving water that deep can float a small car."],
    go: { flood: 2011, at: "2011-01-12T15:40", eye: [-848, 463, 2.8], look: [-816, 518, 0.8] } },
  { id: "albert", title: "The night it peaked", secs: 20, video: null, when: "Albert Street, 2:20 am, 13 January 2011",
    lines: ["The small hours of 13 January 2011.", "Buildings with water at the door have lost their lights."],
    go: { flood: 2011, at: "2011-01-13T02:20", eye: [84, -105, 1.7], look: [146, -30, 2] } },
  { id: "peak", title: "The peak from above", secs: 20, video: null, when: "4 am, 13 January 2011",
    lines: ["The river tops out at 4.46 m at the City gauge.", "In the model, 151 buildings get water at the door."],
    go: { flood: 2011, at: "2011-01-13T06:00", view: [-400, 130, 1700, 38, -20] } },
  { id: "stand", title: "Standing in it", secs: 20, video: null, when: "South Brisbane, first light, 13 January 2011",
    lines: ["First light, an hour or so after the peak.", "This is the street at eye height."],
    go: { flood: 2011, at: "2011-01-13T05:20", eye: [-769.3, 176, 1.9], look: [-798, 126, 1.2] } },
  { id: "y1974", title: "Three floods, one city", secs: 24, video: null, when: "The same view in 1974, 2011 and 2022",
    lines: ["1974 reached 5.45 m, 2011 4.46 m and 2022 3.85 m.", "In the model: 261, 151 and 74 buildings with water at the door."],
    go: { flood: 1974, at: "1974-01-29T07:00", view: HERO } },
  { id: "down", title: "The water goes down", secs: 20, video: null, when: "South Brisbane, after the 2011 peak",
    lines: ["Low ground empties last.", "The mud is drawn for the look. The model only follows the water."],
    go: { flood: 2011, at: "2011-01-14T07:00", eye: [-834, 490, 2.2], look: [-884, 408, 0.7] } },
];
export const lengthOf = s => (s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ""}`.trim());
