import { defineConfig, loadEnv } from "vite";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execSync } from "node:child_process";

// Binary data files go out gzipped beside the plain ones: Cloudflare compresses JSON, scripts and styles on the
// way, but not application/octet-stream. The page asks for the .gz and inflates it (panels.js fetchCbd). The plain
// files stay for the offline tools and tests. In dev the .gz is made on request from public/.
const GZIP = ["data/cbd/grid.bin"];
function gzipData() {
  let out = "dist";
  const gz = f => zlib.gzipSync(fs.readFileSync(f), { level: 9 });
  return {
    name: "gzip-data",
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const f = GZIP.find(f => req.url?.split("?")[0].endsWith("/" + f + ".gz"));
        if (!f) return next();
        res.setHeader("Content-Type", "application/gzip");
        res.end(gz(path.resolve(server.config.publicDir, f)));
      });
    },
    writeBundle() { for (const f of GZIP) fs.writeFileSync(path.join(out, f + ".gz"), gz(path.join(out, f))); },
  };
}

// The link preview (og:image, og:url) needs the site's full address, which is kept out of the public repo:
// set SITE_URL in .env.local (gitignored), e.g. SITE_URL=https://example.workers.dev. Without it the page
// keeps its title and description tags and has no preview image.
function sitePreview(url) {
  return {
    name: "site-preview",
    transformIndexHtml(html) {
      if (!url) return html;
      const base = url.replace(/\/+$/, "");
      const tags = `<meta property="og:url" content="${base}/">
<meta property="og:image" content="${base}/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Brisbane's CBD skyline in 3D at the 2022 flood peak, seen across the river from South Bank">
<meta name="twitter:image" content="${base}/og.jpg">`;
      return html.replace("<!-- site-preview -->", tags);
    },
  };
}

// Film mode (?film, dev server only): the page POSTs each finished video or still to /__film/save?file=<name>,
// written under film/ in the project (gitignored).
function filmSave() {
  return {
    name: "film-save",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__film/save", (req, res) => {
        const file = new URL(req.url, "http://x").searchParams.get("file") || "";
        if (req.method !== "POST" || !/^[\w-]+(\/[\w.-]+)?\.(mp4|png)$/.test(file)) { res.statusCode = 400; res.end("bad request"); return; }
        const dest = path.resolve(server.config.root, "film", file), parts = [];
        req.on("data", d => parts.push(d));
        req.on("end", () => {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, Buffer.concat(parts));
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ path: path.relative(server.config.root, dest) }));
        });
      });
    },
  };
}

// The version shown at the foot of the About drawer (src/ui/changes.js): when this build was made, in Brisbane time,
// and the commit it was made from, with a note if the working tree had changes not yet committed. Read when Vite
// starts, so the dev server shows the commit it started on.
function buildStamp(dev) {
  const git = a => { try { return execSync(`git ${a}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };
  const date = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  return { date, commit: git("rev-parse --short HEAD") || "unknown", dirty: !!git("status --porcelain --untracked-files=no"), dev };
}

// Static site: relative asset paths so dist/ works from any host or sub-folder.
export default defineConfig(({ mode, command }) => ({
  base: "./",
  define: { __BUILD__: JSON.stringify(buildStamp(command === "serve")) },
  build: { target: "esnext", chunkSizeWarningLimit: 2000 },
  worker: { format: "es" },
  // Not watched for changes: data and other checkouts. Worktrees link back to data-raw, so watching it kept a server busy for good.
  server: { port: 5173, strictPort: true, watch: { ignored: p => /^(data-raw|ideas|film|dist|\.claude|\.wrangler)([\\/]|$)/.test(path.relative(process.cwd(), p)) } },
  plugins: [sitePreview(loadEnv(mode, process.cwd(), "").SITE_URL), gzipData(), filmSave()],
}));
