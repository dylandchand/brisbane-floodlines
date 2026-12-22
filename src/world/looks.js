// Who the people on the footpaths are and what they wear (figure.js draws them; people.js moves them): all made up, by
// chance, from what a Brisbane street in summer would hold. Height, build, age, skin and hair vary together the way they do
// in people, so a group doesn't look cloned; what they put on goes with the day: hats, sunglasses, shorts and dresses in the
// sun, rain jackets and umbrellas in the rain, office clothes on some at any time.
import * as THREE from "three/webgpu";
import { BIT, STRIDE, pack } from "./figure.js";

const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const TOPS = ["#e9e7e0", "#dcd8cc", "#23262b", "#2c3a50", "#7e95ad", "#b7c4cd", "#55616a", "#8f3f39", "#4c6b52", "#c8b27a", "#c98f8c", "#5a525a", "#a5674a", "#4d7078", "#8d8c84", "#b09f84", "#20242b", "#cfcabd", "#9aa886", "#d3a7a0"].map(lin);
const DRESS = ["#2c3a50", "#a4473f", "#c98f8c", "#e4dfd2", "#4c6b52", "#23262b", "#c4a552", "#5a6f94", "#b9765a", "#7c8f7a"].map(lin);
const SHIRT = ["#ecebe6", "#d8e1ea", "#bccbdc", "#efeee9", "#e3d9dc", "#a9b7c6"].map(lin);
const DARKS = ["#1b1d22", "#262d39", "#3a3d42", "#4c4b48"].map(lin), BOTS = ["#1f2126", "#2b3547", "#3b4c67", "#51617a", "#6f6d66", "#9a8a71", "#34302b", "#c3bba9", "#444a44", "#5d6b78"].map(lin);
const SUITS = ["#23272f", "#2c3444", "#3d4046", "#51504d"].map(lin), RAINS = ["#c9a227", "#2a3d5c", "#9c3a32", "#2f5d56", "#5b6770", "#1f2429", "#7f8f4a"].map(lin);
const SHOES = ["#17150f", "#2a1d15", "#4a3222", "#1d1e22"].map(lin), TRAINERS = ["#c9c8c3", "#dcdad4", "#3a3d42", "#8b9097", "#a8a59d"].map(lin), HATS = ["#c9b68a", "#d9cdb0", "#26304a", "#dcdad2", "#4a4f3c"].map(lin);
const BAGS = ["#1d1b19", "#5b3a24", "#8a6a48", "#2f3a4a", "#4a4a48", "#6d2f2c"].map(lin), TOTES = ["#cfc7b2", "#a98659", "#d9d6cc"].map(lin), BROLLY = ["#15161a", "#15161a", "#1f2a40", "#5a1f24", "#2f4a42", "#8d9299", "#a88b3c"].map(lin);
// Skin with the hair that mostly goes with it: [skin, share, hair darkness 0 (black) … 1 (fair)].
const SKIN = [["#e2b596", 24, 0.75], ["#d6a585", 20, 0.6], ["#eac3a8", 12, 0.85], ["#cc9a76", 12, 0.3], ["#d9ae88", 14, 0.08], ["#b98660", 7, 0.1], ["#94623f", 6, 0.04], ["#6b452e", 3, 0.03], ["#4b3123", 2, 0.02]].map(([c, w, h]) => [lin(c), w, h]);
const HAIR = [[0.007, 0.006, 0.006], [0.02, 0.012, 0.008], [0.055, 0.03, 0.016], [0.12, 0.065, 0.03], [0.3, 0.19, 0.085]], GREY = [[0.2, 0.2, 0.2], [0.42, 0.42, 0.41], [0.1, 0.1, 0.1]], RED = [0.16, 0.045, 0.015];
const pick = (r, a) => a[Math.floor(r() * a.length) % a.length];
const within = (r, a, b) => a + (b - a) * (r() + r()) / 2;                 // most near the middle

// `rain`, `sun`, `night`: how the hour dresses people (people.js reads the weather and the clock). `role`: "staff" (a café's)
// or "sport" (a jogger). `pram`: the share pushing one; `kid`: the share who are children.
export function makeLook(r, { pram = 0, rain = false, sun = false, night = false, kid: young = 0, role = null } = {}) {
  const staff = role === "staff", sport = role === "sport", kid = !role && r() < young, years = kid ? 0 : r(), old = !role && years > 0.88, female = r() < 0.5, office = !kid && !role && !old && r() < 0.28;
  const s = kid ? 0.62 + r() * 0.2 : (female ? within(r, 0.865, 0.99) : within(r, 0.93, 1.085)) * (old ? 0.97 : 1), seed = r(), worn = new Set(), on = (...ks) => ks.forEach(k => worn.add(k)), offs = (...ks) => ks.forEach(k => worn.delete(k));
  // Build.
  const heavy = sport ? 0 : r() ** 1.8, girth = kid ? within(r, 0.94, 1.08) : (female ? 0.92 : 0.98) + heavy * 0.2 + (old ? 0.03 : 0);
  const belly = kid ? 0.12 : Math.min(1, heavy * (female ? 0.6 : 0.9) * (0.5 + r() * 0.6) + (old ? 0.18 : 0)), curve = !kid && female ? 0.45 + r() * 0.5 : 0, shoulders = kid ? 0.94 : female ? 0.9 + r() * 0.05 : 1 + r() * 0.07;
  let x = r() * 100, k = 0; while (k < SKIN.length - 1 && (x -= SKIN[k][1]) > 0) k++;
  const [skin, , fair] = SKIN[k], hair = old || (years > 0.72 && r() < 0.35) ? pick(r, GREY) : fair > 0.5 && r() < 0.05 ? RED : HAIR[Math.min(4, Math.floor(Math.max(0, fair * (0.35 + r() * 0.85)) * 4.6))];
  // Hair: cropped on most men, some bald; long, tied, a bun, a bob or short on women.
  const q = r();
  if (female) on(...(q < 0.36 ? ["crown", "long"] : q < 0.56 ? ["tight", "pony"] : q < 0.68 ? ["tight", "bun"] : q < 0.86 ? ["crown", "bob"] : q < 0.93 ? ["curly"] : ["short"]));
  else if (kid || q < 0.76) on("short"); else if (q < 0.85) on("curly"); else if (q < 0.89) on("tight", "bun");           // (else bald)
  const beard = female || kid ? 0 : r() < 0.38 ? 0.25 + r() * 0.6 : r() * 0.12;
  // Clothes.
  let top, bottom, second = pick(r, SUITS), shoe = pick(r, SHOES), pattern = 0, bag = 0, wet = null, bagCol = pick(r, BAGS);
  const hat = pick(r, HATS);
  if (office) {
    top = pick(r, SHIRT); bottom = pick(r, DARKS); on("collar", "belt");
    const suit = !rain && r() < (female ? 0.18 : 0.26);
    if (female && r() < 0.34) on("skirt", "legs"); else on("trousers");
    if (suit) on("suit", "coat"); else on(r() < 0.45 ? "tee" : "sleeves");
    if (!female && r() < (suit ? 0.6 : 0.16)) on("tie");
    if (r() < 0.16) pattern = 2;
    const b = r(); bag = b < 0.2 ? 1 : b < 0.4 ? 3 : b < 0.55 ? 4 : 0;
  } else if (staff) {
    top = lin(r() < 0.6 ? "#1c1e22" : "#e6e4dd"); bottom = pick(r, DARKS); second = lin(r() < 0.7 ? "#23262a" : "#4a3a2c"); on("trousers", "apron", "hem", r() < 0.5 ? "tee" : "sleeves");
  } else if (sport) {
    top = pick(r, TOPS); bottom = pick(r, DARKS); shoe = pick(r, TRAINERS); on("shorts", "legs", "hem", "tee"); if (r() < 0.25) on("cap");
  } else {
    const o = r(), warm = sun ? 0.52 : rain ? 0.24 : 0.36;
    let shorts = false;
    top = pick(r, TOPS); bottom = pick(r, BOTS);
    if (female && !old && o < (sun ? 0.26 : 0.15)) { top = bottom = pick(r, DRESS); on("skirt", "legs", "tee"); }            // a dress
    else {
      if (female && o < 0.36) on("skirt", "legs"); else if (r() < (kid ? 0.75 : old ? warm * 0.5 : warm)) { shorts = true; on("shorts", "legs"); } else on("trousers");
      on("hem", r() < (sun ? 0.93 : 0.8) ? "tee" : "sleeves"); if (r() < 0.2) on("collar");
      const z = r(); pattern = z < 0.06 ? 1 : z < 0.14 ? 2 : z < 0.21 ? 3 : 0;
    }
    if (r() < 0.62) shoe = pick(r, TRAINERS); else if (shorts && !plain && r() < 0.5) { shoe = skin; on("thongs"); }
    if (!rain && r() < (sun ? 0.24 : 0.07)) on(night || r() < 0.5 ? "cap" : "sunhat");
    const b = r(); bag = kid ? (b < 0.3 ? 3 : 0) : b < 0.13 ? 1 : b < 0.24 ? 2 : b < 0.36 ? 3 : b < (female ? 0.56 : 0.42) ? 4 : 0;
    if (bag === 2) bagCol = pick(r, TOTES);
  }
  const push = !kid && !old && !office && !role && r() < pram ? 1 : 0, umb = !kid && !role && r() < 0.62 ? 1 : 0;
  if (push) bag = 0;
  if (rain && !role && (!umb || push) && r() < 0.72) { wet = second = pick(r, RAINS); offs("tee", "sleeves", "collar", "tie", "suit"); on("rain", "coat"); }
  if (bag) on([null, "handbag", "handbag", "backpack", "shoulderbag"][bag]);
  if (push) on("pram");
  if (!worn.has("thongs")) on("laces");
  if (!kid && !staff && r() < (sun ? 0.4 : old ? 0.6 : 0.2)) { on("glasses"); if (sun && r() < 0.8) on("shades"); }
  if (old && !bag && !umb && r() < 0.3) on("stick");
  if (!worn.has("hem")) on("tucked");
  const bald = !["short", "tight", "curly", "crown"].some(h => worn.has(h));
  if (worn.has("sunhat") || worn.has("cap")) { offs("short", "curly", "crown", "bun"); if (!bald) on("tight"); }                 // hair lies flat under a hat
  let w1 = 0, w2 = 0;
  for (const n of worn) { const b = BIT[n]; if (b < 24) w1 |= 1 << b; else w2 |= 1 << (b - 24); }
  const g = new Float32Array(STRIDE);
  g[4] = s; g[7] = seed; g[28] = girth; g[29] = belly; g[30] = curve; g[31] = 1.03 * (0.8 + 0.2 * s) / s;
  g[32] = pack(top); g[33] = pack(bottom); g[34] = pack(skin); g[35] = pack(hair); g[36] = pack(shoe); g[37] = pack(push && !wet ? pick(r, SUITS) : second); g[38] = pack(bagCol); g[39] = pack(hat);
  g[40] = pattern + Math.min(0.95, beard); g[41] = shoulders;
  return { s, wide: Math.min(1, Math.max(0, girth - 0.96) * 2 + belly * 0.6 + curve * 0.25), kid, old, female, office, staff, wet: !!wet, bald, bag, umb, pram: push, age: old ? 0.45 + r() * 0.55 : 0, seed, w1, w2, brolly: pack(pick(r, BROLLY)), gpu: g };
}

// What is put on, up or down from moment to moment. `plain`: the phones' coarse figure, with no fringe under a hood and no thongs
// (their straps aren't drawn).
let plain = false;
export const plainLooks = v => { plain = v; };
const A = (...ks) => ks.reduce((a, k) => a | 1 << BIT[k], 0), Z = (...ks) => ks.reduce((a, k) => a | 1 << (BIT[k] - 24), 0);
const HAIRS = A("short", "bob", "long", "pony", "curly", "bun", "sunhat", "cap"), CROWN = Z("crown"), TIGHT = A("tight"), LOADS = A("handbag", "backpack", "pram"), UMB = A("umbrella"), HOOD = A("hoodup"), DOWN = Z("hooddown"), STICK = Z("stick");
const HELD = { phone: [A("phone"), 0], cup: [0, Z("cup")], tray: [0, Z("tray")], paper: [0, Z("paper")] };
// The masks as worn now, into D at e: the umbrella up, a rain jacket's hood up, what is held ("phone", "cup", "tray", "paper"
// or null), and what is set down on sitting.
export function worn(L, D, e, up, hood, hold, sat) {
  let a = L.w1, b = L.w2;
  if (sat) { a &= ~LOADS; b &= ~STICK; }
  if (up) { a |= UMB; D[e + 39] = L.brolly; }
  if (L.wet) { if (hood && !up) { a = (a | HOOD) & ~HAIRS; b &= ~CROWN; if (!L.bald && !plain) a |= TIGHT; } else b |= DOWN; }
  if (hold) { a |= HELD[hold][0]; b |= HELD[hold][1]; }
  D[e + 5] = a; D[e + 6] = b;
}
