// The short films on the way in (front.js): what each shows, its words, how long it runs, and the moment of the model it was taken from, so that
// anyone can go and stand there. In the order they happened; `story` marks the five that play one after another. `video` ({ wide, tall }) is null
// until a film has been made: its picture then moves slowly instead, and the page says pictures, not films. Every figure is the recordings' or the City
// gauge's (public/data/cbd/milestones.json, sim/validate.js), and the places and times are the flood story's (ui/storyshots.js, ui/story.js).
//   go: { flood, at (Brisbane time), and either view: [x, z, distance, elevation, azimuth] from the air, or eye, look: [x, z, height] on foot }
const HERO = [-320, 110, 1140, 23, -19];
export const FILMS = [
  { id: "drain", story: true, title: "Up through the drains", secs: 20, video: null, when: "Merivale Street, 8:20 am, 12 January 2011",
    lines: ["This street is about 400 m from the river, and no water has come over the ground.", "The river has pushed back up the pipes and out of the drains."],
    go: { flood: 2011, at: "2011-01-12T08:20", eye: [-886.2, 408, 1.9], look: [-876, 428, 0.3] } },
  { id: "road", title: "The first main road goes under", secs: 20, video: null, when: "Merivale Street, 8:40 am, 12 January 2011",
    lines: ["Merivale Street has more than 15 cm of water along it.", "Moving water that deep can float a small car."],
    go: { flood: 2011, at: "2011-01-12T08:40", eye: [-844, 470, 2.4], look: [-816, 518, 0.8] } },
  { id: "open", story: true, title: "The river comes into the city", secs: 18, video: null, when: "2:30 pm, 12 January 2011",
    lines: ["By the afternoon the river is over its banks and still rising.", "A pink roof means water at the building's door."],
    go: { flood: 2011, at: "2011-01-12T14:30", view: HERO } },
  { id: "albert", story: true, title: "The night it peaked", secs: 18, video: null, when: "Albert Street, 2:20 am, 13 January 2011",
    lines: ["In the small hours, water lies across Albert Street.", "The dark buildings are drawn without power: they have water at the door."],
    go: { flood: 2011, at: "2011-01-13T02:20", eye: [84, -105, 1.7], look: [146, -30, 2] } },
  { id: "peak", story: true, title: "The peak", secs: 16, video: null, when: "4 am, 13 January 2011",
    lines: ["The river tops out at 4.46 m at the City gauge.", "At the worst, 151 buildings in the model have water at the door."],
    go: { flood: 2011, at: "2011-01-13T04:00", view: [-400, 130, 1700, 38, -20] } },
  { id: "stand", story: true, title: "How deep did it get?", secs: 18, video: null, when: "South Brisbane, first light, 13 January 2011",
    lines: ["First light, an hour or so after the peak.", "Along this street the water is close to a metre and a half deep."],
    go: { flood: 2011, at: "2011-01-13T05:20", eye: [-773, 168, 1.9], look: [-800, 122, 1.3] } },
  { id: "down", title: "The water goes down", secs: 20, video: null, when: "South Brisbane, 3:40 pm, 13 January 2011",
    lines: ["The river is falling, but low ground empties last.", "The mud is drawn for the look. The model only follows the water."],
    go: { flood: 2011, at: "2011-01-13T15:40", eye: [-838, 484, 2], look: [-884, 408, 0.7] } },
  { id: "y1974", title: "Three floods, one city", secs: 24, video: null, when: "The 1974 flood over today's city",
    lines: ["The river reached 5.45 m in 1974, 4.46 m in 2011 and 3.85 m in 2022.", "In the model that is 261, 151 and 74 buildings with water at the door."],
    go: { flood: 1974, at: "1974-01-29T07:00", view: HERO } },
];
export const MADE = FILMS.every(f => f.video);
// Where "Walk the streets" puts you: Queen Street Mall, which stayed dry in 2011, looking up the mall.
export const MALL = { flood: 2011, at: "2011-01-12T12:30", eye: [-70, -280, 1.7], look: [-20, -323, 2.4] };
