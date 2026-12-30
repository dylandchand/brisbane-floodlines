// Where high banks of sandbags stand (sandbags.js fills these in), for the walker (camera/solids.js) and the people (people.js). On its own
// and importing nothing, as those two are loaded on the way to sandbags.js.
export const bags = {
  keepOff: () => false,   // (p, r): moves a circle at p ({ x, z }) clear of them, and says whether it had to
  at: () => false,        // (x, z): whether that is in among them
};
