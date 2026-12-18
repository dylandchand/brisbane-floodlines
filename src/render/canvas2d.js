// A canvas off the page for 2D work (decoding images, the walk mini-map). OffscreenCanvas where the browser has it,
// else a plain canvas element (WebKit before 16.4 has none; the kerb field and the mini-map failed there).
export const canvas2d = (w, h) => typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h)
  : Object.assign(document.createElement("canvas"), { width: w, height: h });
