// Fewer shaders to compile. Measured on 22 Dec 2026 (Chrome 159, D3D12): a first visit spent 50-80 s compiling, and most
// of that was the same work done again:
//   - three r187 writes a shader's helper functions (noise, hashes) in whatever order they were first used, under names
//     numbered by that order. The browser recognises a shader it has already compiled only by its exact text, so the kerb
//     skin's copy of the ground's shader, 133 KB and the same but for that order, compiled again for 3 s, and on a return visit
//     the browser's own cache missed the ones whose order had come out differently. standardForm() names each function by
//     its content and sorts them (WGSL doesn't mind the order), so the same shader always has the same text: 3 ms.
//   - the walk water's mirror and the glass's probe draw the city into one plain colour texture, the main view into three
//     (colour, normals, the ambient occlusion mask), so every material was compiled a second time for them. WebGPU lets a
//     shader write outputs its target doesn't have, so those passes now use the main view's shaders as they are
//     (reflectionMRT): their pixels are unchanged, the two extra outputs go nowhere.
//   - three's key for a shader it has written also holds the target's sample count and pictures, so the mirror didn't find the main
//     view's and wrote some eighty again, word for word (23 Dec 2026: 2.5 s of street level's wait). mainWritten() looks them up
//     under the key they'd have in the main view.
// WebGPU only: GLSL needs a function written before its use. ?opening=old leaves all of it out, to compare.
import * as THREE from "three/webgpu";

// A 53-bit string hash (cyrb53), in base 36.
function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const AUTO = /\bfn\d+\b/g;                 // three's own numbered names
export function standardForm(code) {
  const fns = new Map(), re = /^fn (fn\d+) ?\(/gm;
  let rest = "", last = 0, first = -1, m;
  while ((m = re.exec(code))) {
    let i = code.indexOf("{", m.index), depth = 0;
    for (; i < code.length; i++) { const c = code.charCodeAt(i); if (c === 123) depth++; else if (c === 125 && --depth === 0) break; }
    if (i >= code.length || fns.has(m[1])) return code;      // not as expected: leave it alone
    fns.set(m[1], { text: code.slice(m.index, i + 1), name: null, out: null });
    rest += code.slice(last, m.index);
    if (first < 0) first = rest.length;
    last = i + 1; re.lastIndex = last;
  }
  if (!fns.size) return code;
  rest += code.slice(last);
  // Each function's name from its text, with the functions it calls named first (WGSL has no recursion).
  const nameOf = n => {
    const f = fns.get(n);
    if (!f) return n;
    if (f.name === null) {
      f.name = "";
      const body = f.text.replace(AUTO, k => (k === n ? "SELF" : nameOf(k))).replace(/\n\s*\n/g, "\n");
      f.name = "f_" + hash(body);
      f.out = body.replace(/\bSELF\b/g, f.name);
    }
    return f.name;
  };
  for (const n of fns.keys()) nameOf(n);
  const text = [...new Map([...fns.values()].map(f => [f.name, f.out])).values()].sort().join("\n");
  const fix = s => s.replace(AUTO, nameOf).replace(/\n\s*\n/g, "\n");
  return fix(rest.slice(0, first)) + "\n" + text + "\n" + fix(rest.slice(first));
}

// Every shader three writes from here on is put in standard form.
export function shareShaders(renderer) {
  const was = renderer.debug.onNodeBuilderCreated;
  renderer.debug.onNodeBuilderCreated = (builder, ro) => {
    was?.(builder, ro);
    const build = builder.buildCode;
    builder.buildCode = function () {
      build.call(this);
      if (this.vertexShader) this.vertexShader = standardForm(this.vertexShader);
      if (this.fragmentShader) this.fragmentShader = standardForm(this.fragmentShader);
    };
  };
}

// A shadow is only a shape, but three writes the caster's whole colour into its shader too (the last word on it is the colour's alpha), and then throws
// the answer away: the walls' rooms, shop signs and grain, 28 ms of text for one shadow, in the frame that walks down to the street (30 Dec 2026). So
// a material's colour is left out of its shadow, and one shader serves all those with the same shape of data. Kept: a material cut out by its colour's
// alpha (alphaTest), and the cuts and shapes said by nodes of their own (maskNode, maskShadowNode, positionNode). A colorNode that calls Discard()
// needs a maskShadowNode for its shadow. ?fullshadows: as three does it, to compare.
export function plainShadows(renderer) {
  const was = renderer._getShadowNodes, done = renderer._cacheShadowNodes;
  if (!was || !done) return;
  renderer._getShadowNodes = function (m) {
    const had = done.get(m);
    if (had && had.version === m.version) return had;
    if (m.alphaTest > 0 || this.shadowMap.transmitted) return was.call(this, m);
    const { colorNode, map } = m;
    m.colorNode = null; if (map) m.map = null;
    try { return was.call(this, m); } finally { m.colorNode = colorNode; if (map) m.map = map; }
  };
}

// The scene pass's outputs, for a target that has only the first: the same members in the same order, whatever the
// target's textures are called, and the material's own blending on it.
let refl = null;
function reflectionMRT(pass) {
  const main = pass.getMRT();
  if (refl?.main === main) return refl.node;
  const outputs = main.outputNodes, order = pass.renderTarget.textures.map(t => t.name).filter(n => outputs[n]);
  const node = new THREE.MRTNode({ ...outputs }), Struct = THREE.OutputStructNode.prototype;
  node.setup = function (builder) { this.members = order.map(n => outputs[n].convert("vec4")); return Struct.setup.call(this, builder); };
  node.getBlendMode = () => main.getBlendMode("output");
  refl = { main, node };
  return node;
}
// What the main view has written for the thing the mirror or the probe is about to draw, or undefined. Compared text by text for every
// object at street level: the same, or only in the outputs those passes don't have. Not the wide lines, which cover their edges by
// the number of samples. The side being drawn (two-sided see-through things are drawn twice) is in the key.
let mainState = null;
export function mainWritten(renderer, ro) {
  if (!refl || mainState === null || renderer.getMRT() !== refl.node || ro.material.isLine2NodeMaterial) return undefined;
  const c = ro.context;
  ro.context = { stateKey: mainState };
  try { return renderer._nodes.nodeBuilderCache.get(ro.getCacheKey()); } finally { ro.context = c; }
}
function shareWritten(renderer, scene, scenePass) {
  const N = renderer._nodes, get = N.getForRender;
  N.getForRender = function (ro, turn = null) {
    const d = this.get(ro);
    if (d.nodeBuilderState === undefined && ro.scene === scene) {
      const pass = scenePass();
      if (pass && renderer.getRenderTarget() === pass.renderTarget && renderer.getMRT() === pass.getMRT()) mainState = ro.context.stateKey;
      else { const had = mainWritten(renderer, ro); if (had) { had.usedTimes++; return d.nodeBuilderState = had; } }
    }
    return get.call(this, ro, turn);
  };
}
// Draws of the city into a texture that isn't the scene pass's (the mirror, the probe) go out with those outputs. Not the
// shadow maps (they set an override material) nor other scenes (the sky's bake, the post passes).
export function shareReflections(renderer, scene, scenePass) {
  if (!new URLSearchParams(location.search).has("rewrite")) shareWritten(renderer, scene, scenePass);
  const render = renderer.render;
  renderer.render = function (s, camera) {
    if (s !== scene || s.overrideMaterial || !this.getRenderTarget() || this.getMRT() || !scenePass()?.getMRT()) return render.call(this, s, camera);
    this.setMRT(reflectionMRT(scenePass()));
    try { return render.call(this, s, camera); } finally { this.setMRT(null); }
  };
  return () => reflectionMRT(scenePass());
}
