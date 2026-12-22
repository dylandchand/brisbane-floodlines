// Which flood the site and the story open on: 2022, or 2011 with ?first=2011 (a choice being weighed, not the default).
// 2011 put water at twice as many doors, and the afternoon before its peak was sunny, so its map opens at 14:30 on
// 12 January, 13 hours before the peak. A shared link still opens on its own flood and moment.
export const FIRST = new URLSearchParams(location.search).get("first") === "2011" ? 2011 : 2022;
const AT = { 2011: "2011-01-12T14:30" };

// The moment the simple view opens a recording at (s into it), or null to leave it to panels.js leadIn.
export function firstMoment({ event, clock0 }) {
  const at = FIRST !== 2022 && +event === FIRST && AT[FIRST];
  return at ? (Date.parse(at + ":00+10:00") - clock0) / 1000 : null;
}

// The welcome card's first choice names the flood its story is of.
if (FIRST !== 2022) { const b = document.querySelector("#welcome .choice.story b"); if (b) b.textContent = `Follow the ${FIRST} flood`; }
