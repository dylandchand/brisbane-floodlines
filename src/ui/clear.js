// Where the page's cards stand on screen, so what is pinned to the map (place names, flood-line tags, the pink-roof
// note) keeps clear of them instead of showing half behind one. Measured a few times a second, not each frame.
let rects = [], at = -1e9;
const shows = e => e.checkVisibility ? e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : e.offsetParent !== null;
export function cardRects() {
  const now = performance.now();
  if (now - at > 200) {
    at = now;
    rects = [...document.querySelectorAll(".hud .card, .hud .pill, .hud .attrib")].filter(shows).map(e => e.getBoundingClientRect()).filter(r => r.width > 2 && r.height > 2)
      .map(r => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom > innerHeight - 40 ? innerHeight : r.bottom }));   // nothing fits in the strip under the time bar
  }
  return rects;
}
// Whether a box (page pixels) touches a card, with a little room round it.
export const underCard = (x0, y0, x1, y1, pad = 4) => cardRects().some(r => x0 < r.right + pad && x1 > r.left - pad && y0 < r.bottom + pad && y1 > r.top - pad);
