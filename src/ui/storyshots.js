// Where the camera stands at each stop of the flood story, for each flood: chosen by eye from pictures of that moment,
// one clear subject and the water in the open (story.js turns these into shots; camera/direct.js runs them). Nothing here
// is a figure: every number on a card comes from the recording at the stop's own moment.
//
// Places are world metres, x east and z south of the tile's middle.
//   an aerial: { at: [x, z], az, el, dist, to: { az, el, dist, at } }   looking at a spot: azimuth from south toward east
//              and elevation in degrees, metres away; `to`: what the slow move ends on (what it leaves out stays)
//   a street:  { eye: [x, z, h], look: [x, z, h], to: { eye, look } }   h metres over the ground; the eye is kept clear of
//              the water, however deep
//   miss:      only an azimuth, the side with the clearest look into the place (its spot comes from milestones.json)
//   mark:      [x, z] the spot the label points at
//   phone:     on a street, the aerial phones get instead: their water has no mirror in it, and by night or in shade it
//              reads as bare ground
//   secs:      how long the move takes
// The first card's moment, s into that flood's recording: daylight, before the peak.
const OPEN = { 2022: "2022-02-27T08:50", 2011: "2011-01-12T14:30", 1974: "1974-01-28T14:00" };
export const openMoment = ({ event, clock0 }) => (OPEN[event] ? (Date.parse(OPEN[event] + ":00+10:00") - clock0) / 1000 : 0);

const HERO = { at: [-320, 110], az: -19, el: 23, dist: 1140, to: { az: -13, el: 21, dist: 1040 }, secs: 16 };
const ALL = {
  open: HERO,
  first: { eye: [107.4, 616, 1.8], look: [98.5, 566, 0.9], to: { eye: [105, 606, 1.8], look: [98.5, 564, 0.8] }, secs: 12 },   // past the Captain Cook Bridge's pier at (108, 620)
  drain: { mark: [-882.5, 417.5], eye: [-885, 411, 1.4], look: [-882, 418.5, 0.1], to: { eye: [-886.2, 408, 1.9], look: [-876, 428, 0.3] }, secs: 14 },
  pipes: { at: [-865, 445], az: -120, el: 52, dist: 400 },
  rise: { mark: [-857.5, 437.5], at: [-942, 476], az: 178, el: 43, dist: 340, to: { az: 172, dist: 310 }, secs: 14 },
  ask: { at: [-20, 370], az: -108, el: 14, dist: 620, to: { az: -104, dist: 570 }, secs: 14 },
  peak: { at: [-400, 130], az: -20, el: 38, dist: 1700, to: { az: -16, dist: 1600 }, secs: 14 },
  stand: { mark: [-786, 148], eye: [-803, 122, 1.8], look: [-775, 167, 1.2], to: { eye: [-798, 130, 1.8], look: [-774, 168, 1.2] }, phone: { at: [-786, 148], az: -30, el: 60, dist: 220, to: { az: -24, dist: 205 }, secs: 14 }, secs: 14 },
  end: HERO,
  beside: { mark: [337.5, 102.5], at: [290, 60], az: 60, el: 50, dist: 420, to: { dist: 390 }, secs: 14 },
  road: { mark: [-822.5, 512.5], eye: [-848, 463, 2.8], look: [-816, 518, 0.8], to: { eye: [-844, 470, 2.4], look: [-816, 518, 0.8] }, secs: 14 },
  dark: { mark: [-862, 445], eye: [-834, 490, 2.4], look: [-884, 408, 0.9], to: { eye: [-838, 484, 2.2], look: [-884, 408, 0.9] }, phone: { at: [-862, 445], az: 178, el: 55, dist: 260, to: { az: 172, dist: 240 }, secs: 14 }, secs: 14 },
  down: { mark: [-862, 445], eye: [-834, 490, 2.2], look: [-884, 408, 0.7], to: { eye: [-838, 484, 2], look: [-884, 408, 0.7] }, secs: 14 },
};
const BY = {
  2022: {
    miss: { az: 60 },
    road: { ...ALL.road, phone: { at: [-822, 507], az: -30, el: 48, dist: 190, to: { az: -24, dist: 175 }, secs: 14 } },   // after dark
    down: { mark: [422.5, 412.5], eye: [425, 445, 1.9], look: [428, 350, 0.4], to: { eye: [425.5, 438, 1.8], look: [428, 350, 0.4] }, phone: { at: [422, 412], az: -30, el: 62, dist: 260, to: { az: -24, dist: 240 }, secs: 14 }, secs: 14 },
  },
  2011: {
    miss: { az: 150 },
    stand: { mark: [-786, 148], eye: [-769.3, 176, 1.9], look: [-798, 126, 1.2], to: { eye: [-773, 168, 1.9], look: [-800, 122, 1.3] }, phone: { at: [-786, 148], az: -30, el: 60, dist: 220, to: { az: -24, dist: 205 }, secs: 14 }, secs: 14 },
    dark: { mark: [262.5, 17.5], eye: [287, -18, 2.2], look: [240, 45, 1], to: { eye: [282, -11, 2.2], look: [240, 45, 1.1] }, phone: { at: [262, 17], az: -30, el: 50, dist: 210, to: { az: -24, dist: 195 }, secs: 14 }, secs: 14 },
  },
  1974: {
    miss: { az: 150 },
    stand: { mark: [-786, 148], eye: [-769.3, 176, 1.9], look: [-798, 126, 1.2], to: { eye: [-773, 168, 1.9], look: [-800, 122, 1.3] }, phone: { at: [-786, 148], az: -30, el: 60, dist: 220, to: { az: -24, dist: 205 }, secs: 14 }, secs: 14 },
  },
};
export const shotFor = (year, key) => (import.meta.env.DEV && window.__shots?.[key]) || BY[year]?.[key] || ALL[key];
