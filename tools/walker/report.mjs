// The site walker's page to read: node tools/walker/report.mjs [run]   (the last run, when left out)
//
// Puts what walk.mjs measured (findings.json) and what somebody saw in its pictures (seen.json, written by
// .claude/agents/site-walker.md) on one page, worst first, each with its picture, place and moment and how often it has
// been met: data-raw/walker/<run>/report.html, whole in one file.
//
// seen.json: [{ "stop": 3, "shot": "2011-foot-3-b.jpg", "score": 2, "text": "…", "key": "people behind flooded glass" }]
// key names the fault, in the same words each time it is met, so that repeats are counted and not told as new.
import fs from "node:fs"; import path from "node:path"; import sharp from "sharp";
const D = "data-raw/walker", runs = fs.readdirSync(D).filter(r => /^\d{8}-\d{4}$/.test(r) && fs.existsSync(`${D}/${r}/findings.json`)).sort();
const run = process.argv[2] || runs.at(-1), at = f => path.join(D, run, f), read = (f, d) => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : d;
const ENV = [".env.local", path.join("..", "..", "..", ".env.local")].find(f => fs.existsSync(f)), R0 = ENV && fs.readFileSync(ENV, "utf8").match(/^SITE_URL=(.+)$/m)?.[1].trim();
const R = read(at("findings.json")), HOME = (R0 || "http://localhost:5173").replace(/\/$/, "") + "/";   // where its links open
const NOTHING = "Nothing went wrong that it can measure: no errors, no long pauses, no press, drag or zoom that did nothing, nowhere it couldn’t walk away from, no picture too dark to read, no words cut off.";
const seen = read(at("seen.json"), []), KNOWN = `${D}/known.json`, known = read(KNOWN, {});
const looked = seen.map(s => {
  const stop = R.stops[s.stop - 1] || {}, key = "seen|" + s.key, k = known[key], again = k && k.last !== run;
  known[key] = { first: k?.first ?? run, last: run, times: (k?.times ?? 0) + (again || !k ? 1 : 0), text: s.text };
  return { ...stop, ...s, kind: "seen", first: known[key].first, times: known[key].times };
});
fs.writeFileSync(KNOWN, JSON.stringify(known, null, 1));
const all = [...R.found, ...looked].sort((a, b) => b.score - a.score || a.times - b.times), esc = t => String(t ?? "").replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const pic = async f => f && fs.existsSync(at(f)) ? `<img alt="" src="data:image/jpeg;base64,${(await sharp(at(f)).resize({ width: 900 }).jpeg({ quality: 74 }).toBuffer()).toString("base64")}">` : "";
const day = r => new Date(`${r.slice(0, 4)}-${r.slice(4, 6)}-${r.slice(6, 8)}T12:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "long" }), when = a => a ? new Date(a + ":00Z").toLocaleString("en-AU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const NAME = { 3: "A visitor would think the site is broken", 2: "A visitor would notice", 1: "Only if you look for it" };
const card = async f => {
  const stop = R.stops.find(s => s.name === f.name && s.at === f.at), img = await pic(f.shot || f.shots?.[0] || stop?.shots?.[1] || stop?.shots?.[0]);
  return `<article>${img}<div><h3>${esc(f.text)}</h3><p>${[esc(f.name), when(f.at), ].filter(Boolean).join(" · ")}</p><p class="s">${f.times > 1 ? `Met ${f.times} times since ${day(f.first)}` : "New"}${f.kind === "seen" ? ", seen in a picture" : ", measured"}</p>${f.link ? `<p class="s"><a href="${esc(HOME + f.link)}" title="${esc(`x ${f.x}, z ${f.z}`)}">${f.foot ? "Open the map there" : "Open this view"}</a></p>` : ""}</div></article>`;
};
const parts = []; for (const s of [3, 2, 1]) { const l = all.filter(f => f.score === s); if (l.length) parts.push(`<h2>${NAME[s]} <span>${l.length}</span></h2>` + (await Promise.all(l.map(card))).join("")); }
const foot = R.stops.filter(s => s.foot).length, air = R.stops.filter(s => s.name === "from the air").length, menu = R.stops.length - foot - air;
fs.writeFileSync(at("report.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Site walker, ${day(run)}</title><style>
:root{color-scheme:light dark;--ink:#13242e;--mute:#5b6b74;--line:#d9dccf;--bg:#fbfbf2}@media(prefers-color-scheme:dark){:root{--ink:#e8eef0;--mute:#9fb0b8;--line:#2b3d47;--bg:#0f1b22}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,"Segoe UI",sans-serif}main{max-width:900px;margin:0 auto;padding:40px 20px 80px}h1{font-size:30px;line-height:1.2;margin:0 0 8px}h2{font-size:18px;margin:44px 0 4px;padding-top:16px;border-top:1px solid var(--line)}h2 span{color:var(--mute);font-weight:400}
h3{font-size:16px;margin:0 0 4px}p{margin:0 0 4px}h1~p{max-width:66ch;margin-bottom:8px}.s{color:var(--mute);font-size:14px}article{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:20px;padding:20px 0}article+article{border-top:1px solid var(--line)}img{width:100%;border-radius:8px;display:block}a{color:inherit}@media(max-width:640px){article{grid-template-columns:1fr;gap:12px}}
</style><main><h1>What the site walker found</h1><p>${day(run)}. ${foot} places on foot, ${air} views from the air and ${menu} stops at the menu, in ${Math.max(1, Math.round(R.seconds / 60))} minutes. ${R.site ? "The live site." : `Code version ${R.commit}.`} ${seen.length || fs.existsSync(at("seen.json")) ? "Its pictures were looked through as well." : "Its pictures haven’t been looked through yet."}</p><p>${R.found.length ? `${R.found.length} of these were measured.` : NOTHING}</p>${parts.join("") || "<h2>Nothing found</h2>"}</main></html>`);
console.log(`${all.length} findings (${looked.length} seen, ${R.found.length} measured): ${at("report.html")}`);
