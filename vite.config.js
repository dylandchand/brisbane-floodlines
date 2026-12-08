import { defineConfig } from "vite";

// Static site: relative asset paths so dist/ works from any host or sub-folder.
export default defineConfig({
  base: "./",
  build: { target: "esnext", chunkSizeWarningLimit: 2000 },
  worker: { format: "es" },
  server: { port: 5173, strictPort: true },
});
