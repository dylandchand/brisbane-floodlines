// Sending part of a buffer to the GPU. An attribute marked needsUpdate is sent whole, and instanced buffers are
// sized for the most instances they could hold: the trees' 44k clumps went over in full whenever the near set
// changed (19 MB in one frame, a 100 ms stall), and people, cars and debris each sent their whole buffer every
// frame. These send only the items given. a: a BufferAttribute or an InterleavedBuffer.
const width = a => (a.isInterleavedBuffer ? a.stride : a.itemSize);

// Items [0, n) (nothing when n is 0).
export function sendFirst(a, n) {
  if (!a || !(n > 0)) return;
  a.clearUpdateRanges();
  a.addUpdateRange(0, n * width(a));
  a.needsUpdate = true;
}

// Items [lo, hi] (inclusive), added to any range already set this frame.
export function sendRange(a, lo, hi) {
  if (!a || !(hi >= lo)) return;
  const w = width(a);
  a.addUpdateRange(lo * w, (hi - lo + 1) * w);
  a.needsUpdate = true;
}
