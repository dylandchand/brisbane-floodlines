// What the walker (walk.mjs), the scan (scan.mjs) and the survey (survey.mjs, which lays out its own sheets) do with what they found: findings.json for the page to read (report.mjs), known.json,
// which remembers each finding by kind and place so that one met again counts up and isn't told as new, and sheets of six pictures.
import fs from "node:fs"; import sharp from "sharp";
const KNOWN = "data-raw/walker/known.json";
export async function keep({ out, run, commit, site = null, seed = null, t0, stops, found, sheets = true }) {
  const known = fs.existsSync(KNOWN) ? JSON.parse(fs.readFileSync(KNOWN, "utf8")) : {};
  for (const f of found) { const k = known[f.key]; f.first = k?.first ?? run; f.times = (k?.times ?? 0) + 1; known[f.key] = { ...k, first: f.first, last: run, times: f.times, text: f.text }; }
  fs.writeFileSync(KNOWN, JSON.stringify(known, null, 1));
  found.sort((a, b) => b.score - a.score || a.times - b.times);
  fs.writeFileSync(`${out}/findings.json`, JSON.stringify({ run, commit, site, seed, seconds: Math.round((Date.now() - t0) / 1000), stops, found }, null, 1));
  // Numbered as in stops, to look through.
  const all = stops.flatMap((s, i) => s.shots.map(f => ({ f, t: `${i + 1}  ${s.flood ?? ""} ${s.at?.replace("T", " ") ?? ""}  ${s.name}  ${s.card ?? ""}` }))), W = 800, H = 450;
  for (let k = 0; sheets && k * 6 < all.length; k++) {
    const part = all.slice(k * 6, k * 6 + 6), cells = [];
    for (const [i, { f, t }] of part.entries()) {
      const left = i % 2 * (W + 6), y = Math.floor(i / 2) * (H + 6);
      cells.push({ input: await sharp(`${out}/${f}`).resize(W, H, { fit: "contain", background: "#111" }).toBuffer(), left, top: y });
      cells.push({ input: Buffer.from(`<svg width="${W}" height="24"><rect width="${W}" height="24" fill="#000b"/><text x="8" y="17" font-family="Arial" font-size="14" fill="#fff">${t.replace(/[<&]/g, " ").slice(0, 110)}</text></svg>`), left, top: y + H - 24 });
    }
    await sharp({ create: { width: W * 2 + 6, height: Math.ceil(part.length / 2) * (H + 6), channels: 3, background: "#000" } }).composite(cells).jpeg({ quality: 82 }).toFile(`${out}/sheet-${k + 1}.jpg`);
  }
  console.log(`${stops.length} stops, ${found.length} findings (${found.filter(f => f.times === 1).length} new), ${Math.round((Date.now() - t0) / 1000)} s. ${out}`);
}
