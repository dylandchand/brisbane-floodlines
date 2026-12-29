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
  { id: "open", story: true, title: "The river comes into the city", secs: 18, video: null, when: "2:30 pm, 12 January 2011",
    lines: ["By the afternoon the river is over its banks and still rising.", "A pink roof means water at the building's door."],
    go: { flood: 2011, at: "2011-01-12T14:30", view: HERO } },
  { id: "southbank", title: "South Bank goes under", secs: 20, video: null, when: "South Bank, 5 pm, 12 January 2011",
    lines: ["Close to a metre of water lies between the Arbour and the Wheel.", "The river keeps rising for another eleven hours."],
    go: { flood: 2011, at: "2011-01-12T17:00", eye: [-534, 372, 1.7], look: [-505, 318, 14] } },
  { id: "albert", story: true, title: "The night it peaked", secs: 18, video: null, when: "Albert Street, 2:20 am, 13 January 2011",
    lines: ["In the small hours, water lies across Albert Street.", "The dark buildings are drawn without power: they have water at the door."],
    go: { flood: 2011, at: "2011-01-13T02:20", eye: [120, -62, 1.8], look: [60, -134, 2.4] } },
  { id: "peak", story: true, title: "The peak", secs: 16, video: null, when: "4 am, 13 January 2011",
    lines: ["The river tops out at 4.46 m at the City gauge.", "At the worst, 151 buildings in the model have water at the door."],
    go: { flood: 2011, at: "2011-01-13T04:00", view: [-400, 130, 1700, 38, -20] } },
  { id: "stand", story: true, title: "How deep did it get?", secs: 18, video: null, when: "Melbourne Street, 6 am, 13 January 2011",
    lines: ["An hour after sunrise, two hours after the peak.", "Outside this old hotel the water is about 1.3 m deep: chest-deep for an adult."],
    go: { flood: 2011, at: "2011-01-13T06:00", eye: [-862, 266, 1.7], look: [-842, 218, 6.5] } },
  { id: "port", title: "The water's edge", secs: 20, video: null, when: "Edward Street, 6 am, 13 January 2011",
    lines: ["On this corner of the city centre the water is only ankle to shin deep.", "About 10 metres up the hill, the road is dry."],
    go: { flood: 2011, at: "2011-01-13T06:00", eye: [378, -108, 1.7], look: [384, -72, 2] } },
  { id: "y1974", title: "Three floods, one city", secs: 24, video: null, when: "The 1974 flood over today's city",
    lines: ["The river reached 5.45 m in 1974, 4.46 m in 2011 and 3.85 m in 2022.", "In the model that is 261, 151 and 74 buildings with water at the door."],
    go: { flood: 1974, at: "1974-01-29T07:00", view: HERO } },
];
export const MADE = FILMS.every(f => f.video);
// Where "Walk the streets" puts you: ankle-deep on Edward Street, about 10 m below dry road.
export const WALK = FILMS.find(f => f.id === "port").go;
