// Recorded runs: the model's water saved every few simulated minutes, so the page can play a whole flood as a
// timelapse instead of simulating it live. Written by tools/cbd/record.mjs, read by the page's player.
// Pure (no DOM): compression is passed in (zlib in Node, DecompressionStream in the browser).
//
// File: "FLRP", Uint32 header length, header JSON (UTF-8), then gzip blobs at the offsets the header lists:
// the dynamic cell list (Uint32, every non-held cell that is ever wetter than 5 mm), then one blob per chunk
// of `chunk` frames. A chunk holds, plane by plane:
//   peak   Uint8[N]       deepest water so far, at the chunk's first frame (depth code)
//   depth  Uint8[m][N]    depth code; first frame absolute, the rest as wrapping differences from the frame before
//   u, v   Int8[m][N]     cell velocity code (east, south), the same way
//   H      Int16[m][nn]   drain node levels in cm AHD, the same way (little-endian)
// Depth codes are a square-root scale to 8 m: h = 8·(b/255)² (0.5 cm resolution at 5 cm deep, 2 cm at 1 m,
// 5 cm at 6 m). Velocity codes are 0.05 m/s steps (±6.35 m/s; the model's drawing velocities stop at 6).
// River cells aren't stored: the player holds them from each frame's stage, as the model does.

export const DEPTH_MAX = 8, VEL_STEP = 0.05, WET_MIN = 0.005, MAGIC = "FLRP";
export const depthCode = h => (h <= 0 ? 0 : Math.min(255, Math.round(Math.sqrt(h / DEPTH_MAX) * 255)));
export const DEPTH = Float32Array.from({ length: 256 }, (_, b) => DEPTH_MAX * (b / 255) ** 2);
export const velCode = v => Math.max(-127, Math.min(127, Math.round(v / VEL_STEP)));

// Collects frames during a run, then writes the file. `held` marks cells the player rebuilds (the river).
export function replayWriter({ n, nn, held }) {
  const frames = [], maxh = new Float32Array(n);
  return {
    // h: depths (n), vel: interleaved velocities (2n), H: drain node levels (nn) or null; stats: per-frame figures.
    add(h, vel, H, stats) {
      const d = new Uint8Array(n), u = new Int8Array(n), v = new Int8Array(n);
      for (let c = 0; c < n; c++) {
        if (held[c]) continue;
        if (h[c] > maxh[c]) maxh[c] = h[c];
        d[c] = depthCode(h[c]);
        if (d[c]) { u[c] = velCode(vel[2 * c]); v[c] = velCode(vel[2 * c + 1]); }
      }
      const Hc = new Int16Array(nn);
      if (H) for (let k = 0; k < nn; k++) Hc[k] = Math.max(-32768, Math.min(32767, Math.round(H[k] * 100)));
      frames.push({ d, u, v, H: Hc, stats });
    },
    get count() { return frames.length; },
    // header: event fields (tile, grid, event, gauge, clock0, step, ...); gzip: (Uint8Array) → Uint8Array.
    encode(header, gzip, chunk = 12) {
      const cells = [];
      for (let c = 0; c < n; c++) if (!held[c] && maxh[c] > WET_MIN) cells.push(c);
      const N = cells.length, F = frames.length, blobs = [gzip(new Uint8Array(Uint32Array.from(cells).buffer))];
      const peak = new Uint8Array(N);
      for (let k0 = 0; k0 < F; k0 += chunk) {
        const m = Math.min(chunk, F - k0), out = new Uint8Array(N + 3 * m * N + 2 * m * nn);
        out.set(peak, 0);
        const dv = new DataView(out.buffer);
        for (let f = 0; f < m; f++) {
          const cur = frames[k0 + f], prev = f ? frames[k0 + f - 1] : null;
          for (let i = 0; i < N; i++) {
            const c = cells[i];
            out[N + f * N + i] = (cur.d[c] - (prev ? prev.d[c] : 0)) & 255;
            out[N + (m + f) * N + i] = (cur.u[c] - (prev ? prev.u[c] : 0)) & 255;
            out[N + (2 * m + f) * N + i] = (cur.v[c] - (prev ? prev.v[c] : 0)) & 255;
            if (cur.d[c] > peak[i]) peak[i] = cur.d[c];
          }
          const o = N + 3 * m * N + 2 * f * nn;
          for (let k = 0; k < nn; k++) dv.setInt16(o + 2 * k, (cur.H[k] - (prev ? prev.H[k] : 0)) << 16 >> 16, true);
        }
        blobs.push(gzip(out));
      }
      let off = 0;
      const at = blobs.map(b => { const r = [off, b.length]; off += b.length; return r; });
      const stat = key => frames.map(f => f.stats[key]);
      const head = new TextEncoder().encode(JSON.stringify({
        ...header, version: 1, frames: F, chunk, cells: N, nn, depthMax: DEPTH_MAX, velStep: VEL_STEP,
        stage: stat("stage"), toRiver: stat("toRiver"), toSurface: stat("toSurface"), fromSurface: stat("fromSurface"),
        // the land's water budget (solver.js budget()), m³ since the start: water on the land, from the river, unexplained
        ...(frames[0]?.stats.land != null ? { land: stat("land"), river: stat("river"), error: stat("error") } : {}),
        // the river's slope up and down from the gauge (m per km), where the gauges up and down the reach set it
        ...(frames[0]?.stats.up != null ? { up: stat("up"), down: stat("down") } : {}),
        blobs: at,
      }));
      const file = new Uint8Array(8 + head.length + off);
      file.set(new TextEncoder().encode(MAGIC), 0);
      new DataView(file.buffer).setUint32(4, head.length, true);
      file.set(head, 8);
      let p = 8 + head.length;
      for (const b of blobs) { file.set(b, p); p += b.length; }
      return file;
    },
  };
}

// Opens a recording. inflate: async (Uint8Array) → Uint8Array. Chunks are decoded on demand into absolute
// codes and cached (a few at a time).
export async function openReplay(buf, inflate, keep = 4) {
  const bytes = new Uint8Array(buf);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== MAGIC) throw new Error("not a flood recording");
  const hl = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + hl)));
  const base = 8 + hl, blob = i => bytes.subarray(base + header.blobs[i][0], base + header.blobs[i][0] + header.blobs[i][1]);
  const raw = await inflate(blob(0));
  const cells = new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const { cells: N, nn, chunk, frames: F } = header, cache = new Map(), pending = new Map(), failed = new Map();
  let run = null;                                   // peakTo's last answer

  async function decode(ci) {
    const r = await inflate(blob(ci + 1)), m = Math.min(chunk, F - ci * chunk);
    const dv = new DataView(r.buffer, r.byteOffset, r.byteLength);
    const peak = r.slice(0, N), d = [], u = [], v = [], H = [];
    for (let f = 0; f < m; f++) {
      const dd = new Uint8Array(N), uu = new Int8Array(N), vv = new Int8Array(N), hh = new Int16Array(nn);
      const pd = f ? d[f - 1] : null, pu = f ? u[f - 1] : null, pv = f ? v[f - 1] : null, ph = f ? H[f - 1] : null;
      for (let i = 0; i < N; i++) {
        dd[i] = r[N + f * N + i] + (pd ? pd[i] : 0);
        uu[i] = r[N + (m + f) * N + i] + (pu ? pu[i] : 0);
        vv[i] = r[N + (2 * m + f) * N + i] + (pv ? pv[i] : 0);
      }
      const o = N + 3 * m * N + 2 * f * nn;
      for (let k = 0; k < nn; k++) hh[k] = dv.getInt16(o + 2 * k, true) + (ph ? ph[k] : 0);
      d.push(dd); u.push(uu); v.push(vv); H.push(hh);
    }
    return { peak, d, u, v, H };
  }
  // A chunk that fails to decode (a damaged or cut-short file) isn't tried again on every frame: it is kept in
  // `failed` until ready() asks for it again (failure(k) says so for frame k).
  function load(ci) {
    if (ci < 0 || ci * chunk >= F) return null;
    if (cache.has(ci)) {                            // least recently used goes first: refresh this one
      const c = cache.get(ci); cache.delete(ci); cache.set(ci, c); return c;
    }
    if (!pending.has(ci) && !failed.has(ci)) {
      const p = decode(ci).then(c => {
        pending.delete(ci); cache.set(ci, c);
        while (cache.size > keep) cache.delete(cache.keys().next().value);
        return c;
      }, e => { pending.delete(ci); failed.set(ci, e); throw e; });
      p.catch(() => {});                            // frame() and prefetch() don't wait on it; ready() does
      pending.set(ci, p);
    }
    return null;
  }
  return {
    header, cells,
    duration: (F - 1) * header.step,
    // The decoded chunk holding frame k, or null while it decodes (it starts decoding now).
    chunkFor(k) { return load(Math.floor(k / chunk)); },
    // Resolves when frame k's chunk is ready; rejects if it can't be decoded (after one more try).
    async ready(k) { const ci = Math.floor(k / chunk); failed.delete(ci); load(ci); if (pending.has(ci)) await pending.get(ci); return cache.get(ci); },
    // Why frame k's chunk couldn't be decoded, or null.
    failure(k) { return failed.get(Math.floor(k / chunk)) || null; },
    prefetch(k) { load(Math.floor(k / chunk)); },
    // Frame k's codes: { d, u, v, H } (typed arrays over the dynamic cells and drain nodes), or null if not ready.
    frame(k) {
      const c = load(Math.floor(k / chunk));
      if (!c) return null;
      const f = k % chunk;
      return { d: c.d[f], u: c.u[f], v: c.v[f], H: c.H[f], peak: c.peak };
    },
    // The depth codes of a few dynamic cells (indices into `cells`) in every frame: Uint8Array[F × idx.length], frame
    // by frame. Each chunk is inflated once and only these cells' depth differences summed; the player's cache is
    // left alone. For a building's door over the whole flood (ui/watch.js): a few milliseconds a chunk.
    async series(idx) {
      const n = idx.length, out = new Uint8Array(F * n);
      for (let ci = 0; ci * chunk < F; ci++) {
        const r = await inflate(blob(ci + 1)), m = Math.min(chunk, F - ci * chunk);
        for (let a = 0; a < n; a++) {
          let d = 0;
          for (let f = 0; f < m; f++) { d = (d + r[N + f * N + idx[a]]) & 255; out[(ci * chunk + f) * n + a] = d; }
        }
      }
      return out;
    },
    // Deepest water each dynamic cell saw up to and including frame k (depth codes; the same array each time, good until the next
    // call), or null if not ready.
    peakTo(k) {
      const c = load(Math.floor(k / chunk));
      if (!c) return null;
      const on = run && run.c === c && run.k <= k, p = on ? run.p : c.peak.slice(), from = on ? run.k % chunk + 1 : 0;   // (carried on from the last one asked for)
      run = { c, k, p };
      for (let f = from; f <= k % chunk; f++) { const d = c.d[f]; for (let i = 0; i < N; i++) if (d[i] > p[i]) p[i] = d[i]; }
      return p;
    },
  };
}
