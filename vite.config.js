import { defineConfig, loadEnv } from "vite";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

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
<meta property="og:image:alt" content="A 3D model of Brisbane's CBD at the 2022 flood peak, the river high and buildings with water at the door marked pink">
<meta name="twitter:image" content="${base}/og.jpg">`;
      return html.replace("<!-- site-preview -->", tags);
    },
  };
}

// Static site: relative asset paths so dist/ works from any host or sub-folder.
export default defineConfig(({ mode }) => ({
  base: "./",
  build: { target: "esnext", chunkSizeWarningLimit: 2000 },
  worker: { format: "es" },
  server: { port: 5173, strictPort: true },
  plugins: [sitePreview(loadEnv(mode, process.cwd(), "").SITE_URL), gzipData()],
}));
