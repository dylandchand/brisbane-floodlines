// Which loading-screen flight to fetch (ui/loader.js startFlight). Pure: no DOM, so tests/flight-pick-test.mjs runs
// it in Node. The rule, in order:
//   1. Opt-outs: reduced motion, ?novideo, a data saver or a 2g line: no video.
//   2. Shape: tall clips where the window is taller than wide by 10%, else wide.
//   3. Size: the clip is drawn with object-fit: cover, so it is stretched by the larger of the window's width and
//      height in device pixels over the clip's. The smallest clip stretched no more than 10% (`STRETCH`), else the
//      largest of that shape.
//   4. Codec: H.264 at 1440p only where the browser says it decodes it smoothly. An AV1 twin (where the table has
//      one; none ship now) only where it decodes smoothly and with the hardware (power efficient): software AV1
//      would compete with the shader compile for the processor. Without an answer, H.264 counts as fine, AV1 not.
//   5. Line: the clip must come down in `BUDGET` seconds (the rest of the load takes 30 s or more) at the
//      rate measured on the city's files; without a measurement (a return visit: they came from the cache), the
//      browser's downlink figure, else the line counts as fast. Chrome rounds downlink to at most 10 Mbit/s, so 10
//      means "10 or more" and counts as fast. Too slow: one size down, and so on; if even the smallest would take
//      over twice the budget, no video.
//   6. Forced: ?video=sd|hd|qhd (or ?sdvideo) skips 3 and 5, for testing.
// If the clip fails to fetch or play, one more try: an AV1 clip's H.264 twin, else the next size down.

// The clips in public/loader/. bytes are approximate (they set the bitrate given to the decode check and the time
// a download should take); entries can be added or removed here alone. tier orders sizes within a shape.
// H.264 only for now: the browser's AV1 encoder that film mode uses ignored its quality setting (December 2026).
// An AV1 twin is an entry with codec AV1 and the same shape and tier, e.g.
//   { file: "loader/flight-wide-hd.av1.mp4", shape: "wide", tier: "hd", w: 1920, h: 1080, codec: AV1, bytes: 4e6 },
export const SECONDS = 26.2;                       // the loop's length, for the bitrate
export const H264 = "avc1.640033", AV1 = "av01.0.13M.08";
export const FLIGHT = [
  { file: "loader/flight-wide.mp4", shape: "wide", tier: "sd", w: 1280, h: 720, codec: H264, bytes: 4.5e6 },
  { file: "loader/flight-tall.mp4", shape: "tall", tier: "sd", w: 720, h: 1280, codec: H264, bytes: 4.2e6 },
  { file: "loader/flight-wide-hd.mp4", shape: "wide", tier: "hd", w: 1920, h: 1080, codec: H264, bytes: 12e6 },
  { file: "loader/flight-tall-hd.mp4", shape: "tall", tier: "hd", w: 1080, h: 1920, codec: H264, bytes: 11.6e6 },
  { file: "loader/flight-wide-qhd.mp4", shape: "wide", tier: "qhd", w: 2560, h: 1440, codec: H264, bytes: 21.3e6 },
];
const TIERS = ["sd", "hd", "qhd"];
// BUDGET: a desktop first visit loads for 35–40 s with street level prepared under the stage (18 Dec 2026), and the
// city's files are in after a few, so a clip that takes 20 s still plays for half the wait; quality first.
export const STRETCH = 1.1, BUDGET = 20;

// What to ask navigator.mediaCapabilities.decodingInfo about a clip.
export const decodeQuery = e => ({ type: "file", video: {
  contentType: `video/mp4; codecs="${e.codec}"`, width: e.w, height: e.h, bitrate: Math.round(e.bytes * 8 / SECONDS), framerate: 30 } });

// Throughput, Mbit/s, from the city's downloads: [{ bytes, start, end }] in ms, only those that came over the network.
// They overlap (several at once share the line), so it is all their bytes over the union of their times. Transfers
// under 50 ms are left out (too short to time, or from the cache), and under 200 kB or 100 ms in all it says nothing.
export function measureRate(xfers) {
  const kept = xfers.filter(x => x.bytes > 0 && x.end - x.start >= 50).sort((a, b) => a.start - b.start);
  let bytes = 0, span = 0, s = -Infinity, e = -Infinity;
  for (const x of kept) {
    bytes += x.bytes;
    if (x.start > e) { if (e > s) span += e - s; s = x.start; e = x.end; } else e = Math.max(e, x.end);
  }
  if (e > s) span += e - s;
  return bytes >= 2e5 && span >= 100 ? bytes * 8 / 1e3 / span : null;
}

// The choice. view { w, h, dpr }; mbps measured or null; conn { saveData, effectiveType, downlink } or null;
// decode: file → { supported, smooth, powerEfficient } (missing: not asked); flags { reducedMotion, noVideo, force }.
// Returns { try: [entry, fallback?], why: [...] }; try is empty for no video.
export function pickFlight({ view, mbps = null, conn = null, decode = {}, flags = {}, table = FLIGHT }) {
  const why = [], none = r => ({ try: [], why: [...why, r] });
  if (flags.noVideo) return none("?novideo");
  if (flags.reducedMotion) return none("reduced motion");
  if (conn?.saveData) return none("data saver");
  if (/2g/.test(conn?.effectiveType || "")) return none(`${conn.effectiveType} line`);

  const shape = view.h > view.w * 1.1 ? "tall" : "wide";
  const W = view.w * (view.dpr || 1), H = view.h * (view.dpr || 1);
  const mine = table.filter(e => e.shape === shape);
  const tiers = TIERS.filter(t => mine.some(e => e.tier === t));
  if (!tiers.length) return none(`no ${shape} clips`);
  const stretch = t => { const e = mine.find(x => x.tier === t); return Math.max(W / e.w, H / e.h); };
  why.push(`${shape}, ${Math.round(W)} × ${Math.round(H)} px`);

  // The file for a tier: AV1 where the hardware decodes it smoothly, else H.264 (1440p only where smooth).
  const ok = (e, strict) => { const d = decode[e.file]; return d ? d.supported && (!strict || d.smooth) : true; };
  const fileFor = t => {
    const av1 = mine.find(e => e.tier === t && e.codec === AV1), h264 = mine.find(e => e.tier === t && e.codec === H264);
    const d = av1 && decode[av1.file];
    if (d?.supported && d.smooth && d.powerEfficient) return av1;
    if (av1) why.push(`${t} AV1 ${!d ? "not asked" : !d.supported ? "unsupported" : !d.smooth ? "not smooth" : "not hardware"}`);
    if (h264 && ok(h264, t === "qhd")) return h264;
    if (h264) why.push(`${t} H.264 ${decode[h264.file]?.supported ? "not smooth" : "unsupported"}`);
    return null;
  };

  let top, budgeted = true;
  const force = flags.force && TIERS.includes(flags.force) ? flags.force : null;
  if (force) {
    top = [...tiers].reverse().find(t => TIERS.indexOf(t) <= TIERS.indexOf(force)) || tiers[0];
    budgeted = false; why.push(`forced ${force}`);
  } else {
    top = tiers.find(t => stretch(t) <= STRETCH) || tiers.at(-1);
    why.push(`size ${top} (stretch ${stretch(top).toFixed(2)})`);
  }

  // The line: measured, else the browser's figure (Chrome's cap of 10 counts as fast), else fast.
  let rate = mbps;
  if (rate != null) why.push(`measured ${rate.toFixed(1)} Mbit/s`);
  else if (conn?.downlink > 0 && conn.downlink < 10) { rate = conn.downlink; why.push(`downlink ${rate} Mbit/s`); }
  else why.push("line taken as fast");
  const secs = e => rate ? e.bytes * 8 / 1e6 / rate : 0;

  const order = tiers.slice(0, tiers.indexOf(top) + 1).reverse();
  let pick = null;
  for (const t of order) {
    const e = fileFor(t);
    if (!e) continue;
    if (!budgeted || secs(e) <= BUDGET) { pick = e; break; }
    why.push(`${t} would take ${secs(e).toFixed(0)} s`);
    if (t === order.at(-1) && secs(e) <= BUDGET * 2) pick = e;   // the smallest, if within twice the budget
  }
  if (!pick) return none("nothing fits");
  why.push(`→ ${pick.file}`);

  // One more try if it fails: an AV1 clip's H.264 twin, else the next size down.
  let back = null;
  if (pick.codec === AV1) back = mine.find(e => e.tier === pick.tier && e.codec === H264);
  else { const lower = tiers[tiers.indexOf(pick.tier) - 1]; back = lower && mine.find(e => e.tier === lower && e.codec === H264); }
  return { try: back ? [pick, back] : [pick], why };
}
