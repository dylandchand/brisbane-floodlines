// The loading-screen flight's choice (src/ui/flightpick.js): size, line speed, codec, opt-outs.
// Run: node tests/flight-pick-test.mjs
import { pickFlight, measureRate, FLIGHT, H264, AV1 } from "../src/ui/flightpick.js";

// The shipped table is H.264 only; AV1 twins are added here to test that path too.
const twin = (f, tier, bytes) => ({ ...FLIGHT.find(e => e.file === f), file: f.replace(".mp4", ".av1.mp4"), codec: AV1, bytes });
const withAv1 = [...FLIGHT, twin("loader/flight-wide-hd.mp4", "hd", 4e6), twin("loader/flight-tall-hd.mp4", "hd", 4e6), twin("loader/flight-wide-qhd.mp4", "qhd", 11e6)];
const hw = { supported: true, smooth: true, powerEfficient: true };
const allGood = Object.fromEntries(withAv1.map(e => [e.file, hw]));
const noAv1 = FLIGHT;
const name = r => r.try[0]?.file.replace("loader/", "") ?? "none";

const cases = [
  ["2560×1440, fast, hardware AV1", { view: { w: 2560, h: 1440, dpr: 1 }, mbps: 200, decode: allGood, table: withAv1 }, "flight-wide-qhd.av1.mp4"],
  ["2560×1440, fast, no AV1 clips", { view: { w: 2560, h: 1440, dpr: 1 }, mbps: 200, decode: allGood, table: noAv1 }, "flight-wide-qhd.mp4"],
  ["2560×1300 window (browser bars), dpr 1", { view: { w: 2560, h: 1300, dpr: 1 }, mbps: 200, table: noAv1 }, "flight-wide-qhd.mp4"],
  ["1920×1080, fast", { view: { w: 1920, h: 1080, dpr: 1 }, mbps: 200, decode: allGood, table: noAv1 }, "flight-wide-hd.mp4"],
  ["1366×768 laptop", { view: { w: 1366, h: 768, dpr: 1 }, mbps: 200, table: noAv1 }, "flight-wide.mp4"],
  ["375×812 phone, dpr 3", { view: { w: 375, h: 812, dpr: 3 }, mbps: 50, decode: allGood, table: noAv1 }, "flight-tall-hd.mp4"],
  ["375×812 phone, dpr 3, hardware AV1", { view: { w: 375, h: 812, dpr: 3 }, mbps: 50, decode: allGood, table: withAv1 }, "flight-tall-hd.av1.mp4"],
  ["2560×1440 at 6 Mbit/s: 20 s rule", { view: { w: 2560, h: 1440, dpr: 1 }, mbps: 6, table: noAv1 }, "flight-wide-hd.mp4"],
  ["2560×1440 at 4 Mbit/s: 20 s rule", { view: { w: 2560, h: 1440, dpr: 1 }, mbps: 4, table: noAv1 }, "flight-wide.mp4"],
  ["2560×1440 at 1.5 Mbit/s: smallest within 40 s", { view: { w: 2560, h: 1440, dpr: 1 }, mbps: 1.5, table: noAv1 }, "flight-wide.mp4"],
  ["2560×1440 at 0.5 Mbit/s: nothing fits", { view: { w: 2560, h: 1440, dpr: 1 }, mbps: 0.5, table: noAv1 }, "none"],
  ["return visit, no measurement, no connection API", { view: { w: 2560, h: 1440, dpr: 1 }, table: noAv1 }, "flight-wide-qhd.mp4"],
  ["return visit, Chrome downlink 10 (its cap)", { view: { w: 2560, h: 1440, dpr: 1 }, conn: { effectiveType: "4g", downlink: 10 }, table: noAv1 }, "flight-wide-qhd.mp4"],
  ["return visit, downlink 3", { view: { w: 2560, h: 1440, dpr: 1 }, conn: { effectiveType: "4g", downlink: 3 }, table: noAv1 }, "flight-wide.mp4"],
  ["AV1 supported but not smooth → H.264", { view: { w: 1920, h: 1080, dpr: 1 }, mbps: 200, table: withAv1,
    decode: { ...allGood, "loader/flight-wide-hd.av1.mp4": { supported: true, smooth: false, powerEfficient: false } } }, "flight-wide-hd.mp4"],
  ["AV1 smooth but software → H.264", { view: { w: 1920, h: 1080, dpr: 1 }, mbps: 200, table: withAv1,
    decode: { ...allGood, "loader/flight-wide-hd.av1.mp4": { supported: true, smooth: true, powerEfficient: false } } }, "flight-wide-hd.mp4"],
  ["no decode answers: AV1 left out", { view: { w: 1920, h: 1080, dpr: 1 }, mbps: 200, table: withAv1 }, "flight-wide-hd.mp4"],
  ["H.264 1440p not smooth → HD", { view: { w: 2560, h: 1440, dpr: 1 }, mbps: 200, table: noAv1,
    decode: { "loader/flight-wide-qhd.mp4": { supported: true, smooth: false } } }, "flight-wide-hd.mp4"],
  ["data saver", { view: { w: 1920, h: 1080, dpr: 1 }, conn: { saveData: true, effectiveType: "4g", downlink: 10 } }, "none"],
  ["2g", { view: { w: 1920, h: 1080, dpr: 1 }, conn: { effectiveType: "slow-2g", downlink: 0.1 } }, "none"],
  ["reduced motion", { view: { w: 1920, h: 1080, dpr: 1 }, flags: { reducedMotion: true } }, "none"],
  ["?novideo", { view: { w: 1920, h: 1080, dpr: 1 }, flags: { noVideo: true } }, "none"],
  ["?video=sd on a 1440p screen", { view: { w: 2560, h: 1440, dpr: 1 }, mbps: 200, table: noAv1, flags: { force: "sd" } }, "flight-wide.mp4"],
  ["?video=qhd on a slow line", { view: { w: 1280, h: 720, dpr: 1 }, mbps: 1, table: noAv1, flags: { force: "qhd" } }, "flight-wide-qhd.mp4"],
  ["?video=qhd on a phone: tall has no qhd", { view: { w: 375, h: 812, dpr: 3 }, table: noAv1, flags: { force: "qhd" } }, "flight-tall-hd.mp4"],
];

let failed = false;
for (const [label, input, want] of cases) {
  const r = pickFlight(input), got = name(r), ok = got === want;
  if (!ok) failed = true;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${got}${ok ? "" : ` (wanted ${want})`}\n       ${r.why.join("; ")}`);
}

// Fallbacks: AV1 falls back to its H.264 twin, H.264 to the next size down, the smallest to nothing.
const fb = (input, want) => {
  const got = pickFlight(input).try.map(e => e.file.replace("loader/", "")).join(" → ");
  const ok = got === want;
  if (!ok) failed = true;
  console.log(`${ok ? "ok  " : "FAIL"} fallback: ${got}${ok ? "" : ` (wanted ${want})`}`);
};
fb({ view: { w: 2560, h: 1440, dpr: 1 }, mbps: 200, decode: allGood, table: withAv1 }, "flight-wide-qhd.av1.mp4 → flight-wide-qhd.mp4");
fb({ view: { w: 2560, h: 1440, dpr: 1 }, mbps: 200, table: noAv1 }, "flight-wide-qhd.mp4 → flight-wide-hd.mp4");
fb({ view: { w: 1280, h: 720, dpr: 1 }, mbps: 200 }, "flight-wide.mp4");

// Line speed: union of overlapping transfers; short and tiny ones left out.
const near = (a, b) => a != null && Math.abs(a - b) < 1e-6;
const rateCases = [
  ["one 1 MB file over 1 s", [{ bytes: 1e6, start: 0, end: 1000 }], 8],
  ["two 1 MB files side by side over 1 s", [{ bytes: 1e6, start: 0, end: 1000 }, { bytes: 1e6, start: 0, end: 1000 }], 16],
  ["two 1 MB files one after the other", [{ bytes: 1e6, start: 0, end: 1000 }, { bytes: 1e6, start: 2000, end: 3000 }], 8],
  ["cached (all under 50 ms)", [{ bytes: 1e6, start: 0, end: 5 }, { bytes: 6e5, start: 10, end: 20 }], null],
  ["too few bytes", [{ bytes: 1e5, start: 0, end: 200 }], null],
];
for (const [label, x, want] of rateCases) {
  const got = measureRate(x), ok = want == null ? got == null : near(got, want);
  if (!ok) failed = true;
  console.log(`${ok ? "ok  " : "FAIL"} rate, ${label}: ${got == null ? "none" : got.toFixed(2) + " Mbit/s"}`);
}

// The tables: every AV1 clip has an H.264 clip at each of its sizes.
for (const e of withAv1) if (e.codec === AV1 && !withAv1.some(h => h.codec === H264 && h.shape === e.shape && h.tier === e.tier)) { failed = true; console.log(`FAIL ${e.file} has no H.264 twin`); }

if (failed) { console.log("\nFLIGHT PICK TEST FAILED"); process.exit(1); }
console.log("\nFlight pick: all cases pass.");
