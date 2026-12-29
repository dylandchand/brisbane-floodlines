// The gate: what a change must pass before it is merged, measured, against the limits in limits.json.
//
//   node tools/gate/gate.mjs [commit] [--base main] [--time] [--quick] [--only files,tests,site,time]
//
// It checks a commit in a copy of its own (.claude/worktrees/gate, and gate-base for the commit it is compared with), so
// work can go on meanwhile; the copies share this folder's packages. Four parts:
//   files  nothing private in what git holds, the model's files untouched, new packages pinned, CLAUDE.md's size
//   tests  names, build (and how much heavier the site got), solver, replay, Try it yourself
//   site   every story stop, the twelve views, a phone and WebGL 2 on foot: page errors
//   time   (--time) ms a frame at four places, and seconds to open both as built, the base and the change in turn, alone on the card
// --quick leaves out the solver's tests and the twelve views. The last result is kept in data-raw/gate/last.json.
import { spawn, execFileSync } from "node:child_process"; import path from "node:path"; import fs from "node:fs"; import { createServer, preview } from "vite";
import { open, sleep } from "../views/browser.mjs";

const args = process.argv.slice(2), opt = n => { const i = args.indexOf("--" + n); return i < 0 ? null : args[i + 1]; }, has = n => args.includes("--" + n);
const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const LIM = JSON.parse(fs.readFileSync(new URL("./limits.json", import.meta.url))), OUT = "data-raw/gate", t0 = Date.now();
const named = args.filter((a, i) => !a.startsWith("--") && !["--base", "--only"].includes(args[i - 1]));
const id = git("rev-parse", "--short", named[0] || "HEAD"), base = git("rev-parse", "--short", opt("base") || "main");
const only = opt("only")?.split(","), part = n => only ? only.includes(n) : n !== "time" || has("time");
const main = path.dirname(path.resolve(git("rev-parse", "--git-common-dir"))), results = [];
fs.mkdirSync(OUT, { recursive: true });
const say = (name, measured, allowed, ok, note = "") => { results.push({ name, measured, allowed, ok, note }); console.log(`${ok ? "pass" : "FAIL"}  ${name.padEnd(34)} ${String(measured).padEnd(12)} ${allowed === "" ? "" : "allowed " + allowed}${note ? "\n      " + note : ""}`); };

// A copy of a commit with this project's packages, and a server for it.
function copy(name, commit) {
  const G = path.join(main, ".claude", "worktrees", name);
  if (!fs.existsSync(G)) { git("worktree", "add", "--detach", G, commit); }
  for (const d of ["node_modules", "data-raw"]) if (!fs.existsSync(path.join(G, d)) && fs.existsSync(path.join(main, d))) fs.symlinkSync(path.join(main, d), path.join(G, d), "junction");
  execFileSync("git", ["-C", G, "checkout", "-q", "--detach", commit]);
  return G;
}
async function serve(G, port) {
  const s = await createServer({ root: G, configFile: path.join(G, "vite.config.js"), cacheDir: path.join(G, ".vite-gate"), logLevel: "error", server: { port, strictPort: true, hmr: false, watch: null, fs: { allow: [G, main] } } });
  await s.listen(); return s;
}
// Starting a dev server sets NODE_ENV to development for this whole program, and a build started from it would come out half a
// development one, which doesn't even open. So what is started here gets the setting as it was before.
const clean = () => { const e = { ...process.env }; delete e.NODE_ENV; return e; };
const run = (name, cmd, cwd) => new Promise(done => {
  let o = ""; const t = Date.now(), p = spawn(cmd, { shell: true, cwd, env: clean() });
  p.stdout.on("data", d => o += d); p.stderr.on("data", d => o += d);
  p.on("close", s => { say(name, Math.round((Date.now() - t) / 1000) + " s", "", !s, s ? o.trim().split("\n").slice(-12).join("\n      ") : ""); done(o); });
});

function files() {
  // Private things in the change's own lines: every commit of it, since a detail removed later is still published.
  const PRIVATE = [[/[\w.+-]+@(?!users\.noreply|anthropic\.com|\d)[\w-]+\.(com|net|org|au)\b/i, "an email address"], [/https?:\/\/[\w-]+\.[\w-]+\.workers\.dev/i, "a live address"],
    [/\b[A-Z]:[\\/]+Users[\\/]+\w+/, "a path on this computer"], [/\b(sk|ghp|gho|github_pat|AKIA|xox[bp])[-_A-Za-z0-9]{16,}/, "a key"], [/BEGIN [A-Z ]*PRIVATE KEY/, "a key"]];
  const found = []; let file = "";
  for (const l of git("log", "-p", "--no-color", "--format=commit %h%n%B", `${base}..${id}`, "--", ".", ":!package-lock.json").split("\n")) {
    if (l.startsWith("+++ ")) file = l.slice(6);
    else if (l.startsWith("+") || !/^[-@ ]|^(diff|index)/.test(l)) for (const [r, what] of PRIVATE) if (r.test(l) && !/noreply@/.test(l)) found.push(`${what} in ${file || "a commit message"}`);
  }
  say("private details", found.length, 0, !found.length, [...new Set(found)].slice(0, 6).join("; "));
  const model = git("diff", "--name-only", base, id, "--", ...LIM.modelFiles);
  say("model files changed", model ? model.split("\n").length : 0, 0, !model, model);
  const pkg = c => { const p = JSON.parse(git("show", `${c}:package.json`)); return { ...p.dependencies, ...p.devDependencies }; }, was = pkg(base), now = pkg(id);
  const loose = Object.entries(now).filter(([k, v]) => was[k] !== v && !/^\d/.test(v)).map(e => e.join(" "));
  say("new packages not pinned", loose.length, 0, !loose.length, loose.join(", "));
  const kb = Buffer.byteLength(execFileSync("git", ["show", `${id}:CLAUDE.md`])) / 1000;
  say("CLAUDE.md, KB", kb.toFixed(1), LIM.claudeKb, kb < LIM.claudeKb);
}

const size = d => fs.readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
async function tests(G) {
  await Promise.all([
    run("names", "node tools/names.mjs", G),
    run("build", "npx vite build", G).then(() => { const mb = size(path.join(G, "dist")) / 1e6, b = +git("ls-tree", "-r", "-l", base, "--", "public").split("\n").reduce((s, l) => s + (+l.split(/\s+/)[3] || 0), 0) / 1e6, p = +git("ls-tree", "-r", "-l", id, "--", "public").split("\n").reduce((s, l) => s + (+l.split(/\s+/)[3] || 0), 0) / 1e6;
      say("data added to the site, MB", (p - b).toFixed(2), LIM.siteMb, p - b <= LIM.siteMb, `whole site ${mb.toFixed(1)} MB`); }),
    run("replay test", "node tests/replay-test.mjs", G), run("Try it yourself test", "node tests/tryit-test.mjs", G),
    ...(has("quick") ? [] : [run("solver test", "node tests/solver-test.mjs", G), run("flight and picking test", "node tests/flight-pick-test.mjs", G)]),
  ]);
}

const stand = (x, z, y, pitch = -0.05) => `(()=>{const F=window.__flood,w=F.walk.walker;F.hud.walkAt(${x},${z},${y},false,null);w.yaw=${y};w.pitch=${pitch};return 1})()`;
const street = p => p.until("!!window.__boot.steps.some(s=>/street ready|full facade ready/.test(s[0]))", 60);
async function visit(name, o, fn) {
  const p = await open({ limit: 170, ...o });
  try { if (!await p.ready(110)) throw new Error("never got ready"); await fn(p); const e = p.errors(); say(`${name}: page errors`, e.length, LIM.pageErrors, e.length <= LIM.pageErrors, e.slice(0, 3).join("\n      ")); }
  catch (e) { say(name, "failed", "", false, [e.message, ...p.errors().slice(0, 3)].join("\n      ")); } finally { await p.close(); }
}
async function site(url) {
  await Promise.all([
    visit("story", { url: `${url}/?novideo&quality=high#flood=2011&at=2011-01-12T14:30&council=0` }, async p => {
      const r = JSON.parse(await p.ev(`(async()=>JSON.stringify(await window.__storyCheck()??null))()`)), L = Array.isArray(r) ? r : r?.stops || Object.values(r || {}).flat(), f = L.filter(x => x && (x.ok === false || x.bad));
      say(`story stops failing, of ${L.length}`, f.length, LIM.storyStopsFailing, L.length > 0 && f.length <= LIM.storyStopsFailing, f.length ? JSON.stringify(f.slice(0, 4)) : "");
    }),
    ...[["phone", "quality=low", true], ["WebGL 2", "webgl&quality=high", false]].map(([n, q, phone]) => visit(n, { url: `${url}/?novideo&${q}#flood=2011&at=2011-01-13T04:00&council=0`, phone }, async p => {
      if (!phone) await street(p);
      let k = 0; for (const [x, z, y] of [[-850, 215, 2.6], [-70, -280, 0.4], [402, 417, 0]]) { await p.ev(stand(x, z, y)); await sleep(k ? 1800 : 4000); await p.shot(`${OUT}/${n.split(" ")[0].toLowerCase()}-${++k}.jpg`); }
    })),
    ...(has("quick") ? [] : [run("twelve views", `node tools/views/run.mjs --url ${url}`, process.cwd()).then(o => {
      const L = o.split("\n").map(l => /^(\S+) +(\d+\.\d)$/.exec(l.trim())).filter(Boolean).map(m => [m[1], +m[2]]).sort((a, b) => b[1] - a[1]), over = L.filter(v => v[1] > LIM.viewChanged);
      say("views to look at", over.length, "", true, `most changed: ${L.slice(0, 4).map(v => v.join(" ")).join(", ")} (look at data-raw/views/compare.jpg)`);
    })]),
  ]);
}

// ms a frame on the card at two places a visit. Base and change in turn, twice; the lower of each pair counts, since a busy card
// only ever adds.
const SPOTS = [["2011-01-12T14:30", [["Edward Street, day", 167, -345, 0.75], ["Queen Street Mall, day", -70, -280, 0.9]]], ["2022-02-28T02:00", [["river bank, night rain", -395, 640, 0.6], ["Edward Street, night rain", 167, -345, 0.75]]]];
async function timing(A, B) {
  const got = { [base]: {}, [id]: {} }, keep = (c, k, v) => { if (v > 0) got[c][k] = Math.min(got[c][k] ?? Infinity, v); };
  for (let r = 0; r < 2; r++) for (const [at, L] of SPOTS) for (const [c, url] of r ? [[id, B], [base, A]] : [[base, A], [id, B]]) {
    const p = await open({ url: `${url}/?novideo&quality=high&gputime#flood=${at.slice(0, 4)}&at=${at}&council=0`, quiet: true, limit: 120 });
    try {
      if (!await p.ready(60)) throw new Error("never got ready"); await p.ev(`window.__flood.setQuality("high"),1`); await street(p);
      for (const [n, x, z, y] of L) { await p.ev(stand(x, z, y, -0.2)); await sleep(3500);
        keep(c, n, +await p.ev(`(async()=>{const R=window.__flood.renderer,t=[];for(let i=0;i<48;i++){await new Promise(r=>requestAnimationFrame(r));const v=await R.resolveTimestampsAsync("render");if(v>0&&i>5)t.push(v)}t.sort((a,b)=>a-b);return t[t.length>>1]??0})()`)); }
    } catch (e) { say(`timing ${c} ${at}`, "failed", "", false, e.message); } finally { await p.close(); }
  }
  for (const k of SPOTS.flatMap(s => s[1].map(l => l[0]))) added(k, "ms", got[base][k], got[id][k], LIM.frameMs);
}
const added = (k, u, a, b, lim) => { if (!a || !b) say(k, "no figure", "", false); else say(`${k}, added ${u}`, (b - a).toFixed(2), lim, b - a <= lim, `${a.toFixed(2)} on ${base}, ${b.toFixed(2)} on ${id}`); };

// When the map and the street were ready on a first visit (a fresh browser each time) to the site as built: the dev server hands
// over every file by itself, which says little about a visitor's wait. A round to warm up, then the middle of five, in turn: a single visit
// varies by up to a second with whatever else the computer is doing.
async function opening(H, G) {
  await Promise.all([H, G].map(d => new Promise((done, no) => spawn("npx vite build", { shell: true, cwd: d, stdio: "ignore", env: clean() }).on("close", c => c ? no(new Error("no build in " + d)) : done()))));
  const S = await Promise.all([H, G].map((root, k) => preview({ root, configFile: false, logLevel: "error", build: { outDir: "dist" }, preview: { port: 5392 + k, strictPort: true } }))), got = { [base]: [], [id]: [] }, turn = [[base, 5392], [id, 5393]];
  const wrong = new Set();
  for (let r = 0; r < 6; r++) for (const [c, port] of r % 2 ? turn : [...turn].reverse()) {
    const p = await open({ url: `http://localhost:${port}/?novideo&quality=high#flood=2011&at=2011-01-12T14:30&council=0`, quiet: true, limit: 100 });
    try { if (!await p.ready(60)) throw new Error("never got ready"); await street(p); const s = JSON.parse(await p.ev("JSON.stringify(window.__boot.steps)")), when = q => s.find(x => q.test(x[0]))?.[1] / 1000; if (r) got[c].push([when(/^ready$/), when(/street ready/)]); }
    catch (e) { say(`opening ${c}`, "failed", "", false, [e.message, ...p.errors().slice(0, 3)].join("\n      ")); } finally { if (c === id) p.errors().forEach(e => wrong.add(e)); await p.close(); }
  }
  say("the site as built: page errors", wrong.size, LIM.pageErrors, wrong.size <= LIM.pageErrors, [...wrong].slice(0, 3).join("\n      "));
  const mid = (c, i) => got[c].map(v => v[i]).sort((a, b) => a - b)[got[c].length >> 1];
  added("map ready", "s", mid(base, 0), mid(id, 0), LIM.openS); added("street ready", "s", mid(base, 1), mid(id, 1), LIM.streetS);
  await Promise.all(S.map(s => s.close()));
}

console.log(`The gate: ${id} (${git("log", "-1", "--format=%s", id)}) against ${base}\n`);
if (part("files")) files();
const needs = part("tests") || part("site") || part("time"), G = needs && copy("gate", id);
const S = part("site") || part("time") ? await serve(G, 5390) : null;
await Promise.all([part("tests") && tests(G), part("site") && site("http://localhost:5390")]);
if (part("time")) { const H = copy("gate-base", base), T = await serve(H, 5391); await timing("http://localhost:5391", "http://localhost:5390"); await T.close(); await opening(H, G); }
await S?.close();
const bad = results.filter(r => !r.ok).length;
fs.writeFileSync(`${OUT}/last.json`, JSON.stringify({ commit: id, base, when: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), passed: !bad, results }, null, 1));
console.log(`\n${bad ? `NOT PASSED: ${bad} over the limit` : "PASSED"}  ${Math.round((Date.now() - t0) / 1000)} s`); process.exit(bad ? 1 : 0);
