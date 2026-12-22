// The clock as people here say it, one way for the whole page: Brisbane time (UTC+10 all year), "6:20 pm".
export const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const local = ms => new Date(ms + 10 * 3600e3);          // read it with the getUTC… methods
const NB = "\u00a0";                                             // the time never breaks from its am or pm
export const clock12 = d => { const h = d.getUTCHours(); return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")}${NB}${h < 12 ? "am" : "pm"}`; };
export const dayShort = d => `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
export const dayLong = d => `${d.getUTCDate()} ${MONTH[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
// "13 hours before the peak", from seconds still to go (negative once past).
export const AT_PEAK = 900;                      // s either side that still count as the peak
export function toPeak(s) {
  const a = Math.abs(s), side = s > 0 ? "before" : "after";
  if (a < AT_PEAK) return "the river's peak";
  if (a < 2700) return `half an hour ${side} the peak`;
  const h = Math.round(a / 3600);
  return h < 48 ? `${h === 1 ? "an hour" : `${h} hours`} ${side} the peak` : `${Math.round(h / 24)} days ${side} the peak`;
}
