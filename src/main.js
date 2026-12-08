// Entry point: build the view and controls, then run the frame loop.
import { advance } from "./solver.js";
import * as view from "./view.js";
import { app, initUI, readouts, sampleProbe, applyPaint } from "./ui.js";

const FRAME_BUDGET_MS = 12;   // solver time per frame; the rest is left for rendering

view.initView(document.getElementById("view"));
initUI();

let last = performance.now(), frames = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const fdt = Math.min(0.05, Math.max(0, now - last) / 1000);
  last = now;
  applyPaint();
  if (app.playing && fdt > 0) {
    const done = advance(app.speed * fdt, FRAME_BUDGET_MS);
    app.rate = app.rate * 0.9 + (done / fdt) * 0.1;
    sampleProbe();
    view.updateWater();
    view.placePin(app.probe);
  }
  view.render();
  if (++frames % 10 === 0) readouts();
}
requestAnimationFrame(frame);
