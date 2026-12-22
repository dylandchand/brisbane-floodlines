// npm run names (node tools/names.mjs [files]): names used in src that the file neither imports nor declares (the build says nothing; a shader draws black or the city doesn't load). 1 s.
// Reads the syntax tree; ignores scope, so a name declared anywhere in the file counts as known.
import fs from "node:fs"; import path from "node:path"; import { parseAst } from "rollup/parseAst";
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".js") ? [path.join(d, e.name)] : []);
const G = new Set([...Object.getOwnPropertyNames(globalThis), ..."window document navigator location history screen self top parent undefined arguments requestAnimationFrame cancelAnimationFrame requestIdleCallback cancelIdleCallback Image ImageData ImageBitmap createImageBitmap OffscreenCanvas HTMLElement HTMLCanvasElement Element Node SVGElement MutationObserver ResizeObserver IntersectionObserver PerformanceObserver Worker MessageChannel AudioContext webkitAudioContext OfflineAudioContext VideoEncoder VideoFrame VideoDecoder EncodedVideoChunk GPUBufferUsage GPUTextureUsage GPUShaderStage GPUMapMode getComputedStyle matchMedia addEventListener removeEventListener dispatchEvent devicePixelRatio innerWidth innerHeight localStorage sessionStorage alert confirm open close scrollTo FileReader File FontFace DOMParser XMLSerializer CustomEvent Event KeyboardEvent PointerEvent MouseEvent WheelEvent postMessage onmessage caches __BUILD__ __BUILT__ DecompressionStream CompressionStream CSS visualViewport scrollX scrollY isSecureContext crossOriginIsolated ClipboardItem Path2D Option DragEvent TouchEvent WebGL2RenderingContext WebGLRenderingContext".split(" ")]);
let bad = 0;
for (const f of process.argv.length > 2 ? process.argv.slice(2) : walk("src")) {
  const src = fs.readFileSync(f, "utf8"), known = new Set(), used = new Map(); let tree; try { tree = parseAst(src); } catch (e) { console.log(f, "can't be read:", e.message); bad++; continue; }
  const pat = n => { if (!n) return; if (n.type === "Identifier") known.add(n.name); else if (n.type === "ObjectPattern") for (const p of n.properties) pat(p.type === "RestElement" ? p.argument : p.value); else if (n.type === "ArrayPattern") n.elements.forEach(pat); else if (n.type === "AssignmentPattern") pat(n.left); else if (n.type === "RestElement") pat(n.argument); };
  const go = (n, up, key) => {
    if (!n || typeof n !== "object") return; if (Array.isArray(n)) { for (const c of n) go(c, up, key); return; } if (!n.type) return;
    if (/^Import(Specifier|DefaultSpecifier|NamespaceSpecifier)$/.test(n.type)) { known.add(n.local.name); return; }
    if (n.type === "VariableDeclarator") pat(n.id); if (/Function|Class/.test(n.type)) { if (n.id) known.add(n.id.name); (n.params || []).forEach(pat); } if (n.type === "CatchClause") pat(n.param);
    if (n.type === "Identifier") { if (!((up.type === "MemberExpression" && key === "property" && !up.computed) || (/^(Property|MethodDefinition|PropertyDefinition)$/.test(up.type) && key === "key" && !up.computed && !up.shorthand) || /^(LabeledStatement|BreakStatement|ContinueStatement|ExportSpecifier|MetaProperty)$/.test(up.type)) && !used.has(n.name)) used.set(n.name, n.start); return; }
    for (const k in n) if (k !== "type" && k !== "start" && k !== "end") go(n[k], n, k);
  }; go(tree, {}, "");
  for (const [k, at] of used) if (!known.has(k) && !G.has(k)) { bad++; console.log(`${f}:${src.slice(0, at).split("\n").length} uses ${k}, never imported or declared`); }
}
console.log(bad ? bad + " missing" : "none missing"); process.exit(bad ? 1 : 0);
