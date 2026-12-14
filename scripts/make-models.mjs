// Generates the AR models used by CabinBagAR and LandmarkAR into public/models/*.glb (no external assets, no network).
// Run: node scripts/make-models.mjs
import { writeFileSync, mkdirSync } from "node:fs";

/* ---------- tiny geometry kit: every builder returns {p:[x,y,z...], n:[...], i:[...]} ---------- */
const merge = (parts) => { const p = [], n = [], i = []; for (const g of parts) { const o = p.length / 3; p.push(...g.p); n.push(...g.n); i.push(...g.i.map((k) => k + o)); } return { p, n, i }; };
const move = (g, x, y, z) => ({ ...g, p: g.p.map((v, k) => v + [x, y, z][k % 3]) });
function box(w, h, d) {
  const x = w / 2, y = h / 2, z = d / 2; const p = [], n = [], i = [];
  const faces = [[[0, 0, 1], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]], [[0, 0, -1], [x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z]], [[1, 0, 0], [x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z]],
    [[-1, 0, 0], [-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]], [[0, 1, 0], [-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]], [[0, -1, 0], [-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]]];
  for (const [nr, ...vs] of faces) { const o = p.length / 3; for (const v of vs) { p.push(...v); n.push(...nr); } i.push(o, o + 1, o + 2, o, o + 2, o + 3); }
  return { p, n, i };
}
function cylinder(r0, r1, h, seg = 24) { // r0 bottom, r1 top, base at y=0
  const p = [], n = [], i = []; const sl = Math.atan2(r0 - r1, h);
  for (let k = 0; k <= seg; k++) { const a = (k / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); const nx = c * Math.cos(sl), nz = s * Math.cos(sl), ny = Math.sin(sl); p.push(r0 * c, 0, r0 * s, r1 * c, h, r1 * s); n.push(nx, ny, nz, nx, ny, nz); }
  for (let k = 0; k < seg; k++) { const a = k * 2; i.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const cap = (r, y, up) => { const o = p.length / 3; p.push(0, y, 0); n.push(0, up ? 1 : -1, 0); for (let k = 0; k <= seg; k++) { const a = (k / seg) * Math.PI * 2; p.push(r * Math.cos(a), y, r * Math.sin(a)); n.push(0, up ? 1 : -1, 0); } for (let k = 0; k < seg; k++) up ? i.push(o, o + k + 2, o + k + 1) : i.push(o, o + k + 1, o + k + 2); };
  cap(r0, 0, false); if (r1 > 0) cap(r1, h, true);
  return { p, n, i };
}
function dome(r, seg = 28, rings = 12) { // upper hemisphere, base at y=0
  const p = [], n = [], i = [];
  for (let a = 0; a <= rings; a++) { const t = (a / rings) * (Math.PI / 2); for (let k = 0; k <= seg; k++) { const u = (k / seg) * Math.PI * 2; const x = Math.cos(t) * Math.cos(u), y = Math.sin(t), z = Math.cos(t) * Math.sin(u); p.push(r * x, r * y, r * z); n.push(x, y, z); } }
  for (let a = 0; a < rings; a++) for (let k = 0; k < seg; k++) { const q = a * (seg + 1) + k, w = q + seg + 1; i.push(q, q + 1, w, q + 1, w + 1, w); }
  return { p, n, i };
}
const wrapIdx = (g) => { // make winding outward for dome (generated counter-clockwise from outside)
  return g; };

/* ---------- minimal GLB writer ---------- */
function glb(meshes, name) { // meshes: [{geo, mat:{color:[r,g,b,a], metallic, rough, blend}}]
  const bin = []; const views = [], accs = [], prims = [], mats = [];
  const push = (arr, type) => { const buf = Buffer.from(type === "u16" ? Uint16Array.from(arr).buffer : Float32Array.from(arr).buffer); const off = bin.reduce((s, b) => s + b.length, 0); const pad = (4 - (buf.length % 4)) % 4; bin.push(Buffer.concat([buf, Buffer.alloc(pad)])); views.push({ buffer: 0, byteOffset: off, byteLength: buf.length, target: type === "u16" ? 34963 : 34962 }); return views.length - 1; };
  meshes.forEach((m, k) => {
    const g = m.geo; const vp = push(g.p, "f32"), vn = push(g.n, "f32"), vi = push(g.i, "u16");
    const xs = [0, 1, 2].map((a) => g.p.filter((_, q) => q % 3 === a));
    accs.push({ bufferView: vp, componentType: 5126, count: g.p.length / 3, type: "VEC3", min: xs.map((a) => Math.min(...a)), max: xs.map((a) => Math.max(...a)) });
    accs.push({ bufferView: vn, componentType: 5126, count: g.n.length / 3, type: "VEC3" });
    accs.push({ bufferView: vi, componentType: 5123, count: g.i.length, type: "SCALAR" });
    mats.push({ pbrMetallicRoughness: { baseColorFactor: m.mat.color, metallicFactor: m.mat.metallic ?? 0, roughnessFactor: m.mat.rough ?? 0.8 }, alphaMode: m.mat.blend ? "BLEND" : "OPAQUE", doubleSided: !!m.mat.blend });
    prims.push({ attributes: { POSITION: k * 3, NORMAL: k * 3 + 1 }, indices: k * 3 + 2, material: k });
  });
  const json = { asset: { version: "2.0", generator: "tripzy make-models" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }], meshes: [{ name, primitives: prims }], materials: mats, accessors: accs, bufferViews: views, buffers: [{ byteLength: Buffer.concat(bin).length }] };
  let js = Buffer.from(JSON.stringify(json)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const b = Buffer.concat(bin); const total = 12 + 8 + js.length + 8 + b.length; const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(total, 8);
  out.writeUInt32LE(js.length, 12); out.writeUInt32LE(0x4e4f534a, 16); js.copy(out, 20);
  const o = 20 + js.length; out.writeUInt32LE(b.length, o); out.writeUInt32LE(0x004e4942, o + 4); b.copy(out, o + 8);
  return out;
}

mkdirSync("public/models", { recursive: true });

/* ---- 1. Cabin bag envelope 55 × 35 × 25 cm, true 1:1 scale (metres), sitting on the floor ---- */
{
  const L = 0.55, H = 0.35 /* width */, D = 0.25; const t = 0.008;
  // axes: x = 55 cm (length), z = 35 cm (width), y = 25 cm (height) so the bag stands the way it sits in the overhead bin
  const W = { x: L, y: D, z: H };
  const solid = move(box(W.x, W.y, W.z), 0, W.y / 2, 0);
  const edges = []; const hx = W.x / 2, hy = W.y, hz = W.z / 2;
  for (const y of [0, hy]) for (const z of [-hz, hz]) edges.push(move(box(W.x + t, t, t), 0, y, z));
  for (const y of [0, hy]) for (const x of [-hx, hx]) edges.push(move(box(t, t, W.z + t), x, y, 0));
  for (const x of [-hx, hx]) for (const z of [-hz, hz]) edges.push(move(box(t, W.y + t, t), x, hy / 2, z));
  writeFileSync("public/models/cabin-bag-55x35x25.glb", glb([{ geo: solid, mat: { color: [0.2, 0.55, 1, 0.22], blend: true, rough: 0.4 } }, { geo: merge(edges), mat: { color: [0.05, 0.25, 0.8, 1], metallic: 0.1, rough: 0.5 } }], "CabinBag_55x35x25"));
}

/* ---- 2. Stylised miniature landmarks (generic shapes, ~25 cm tall; NOT scans of any specific monument) ---- */
const stone = { color: [0.93, 0.86, 0.74, 1], rough: 0.9 }, dark = { color: [0.74, 0.56, 0.38, 1], rough: 0.9 }, gold = { color: [0.95, 0.75, 0.2, 1], metallic: 0.6, rough: 0.35 };
{ // Domed mausoleum-style
  const base = move(box(0.2, 0.03, 0.2), 0, 0.015, 0), body = move(box(0.14, 0.09, 0.14), 0, 0.075, 0), drum = move(cylinder(0.05, 0.05, 0.03), 0, 0.12, 0), dm = move(dome(0.055), 0, 0.15, 0), fin = move(cylinder(0.004, 0, 0.03), 0, 0.205, 0);
  const mins = [[-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1]].map(([x, z]) => move(cylinder(0.011, 0.009, 0.14), x, 0.03, z));
  const caps = [[-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1]].map(([x, z]) => move(dome(0.011), x, 0.17, z));
  writeFileSync("public/models/landmark-dome.glb", glb([{ geo: merge([base, body, mins[0], mins[1], mins[2], mins[3]]), mat: stone }, { geo: merge([drum, dm, ...caps]), mat: stone }, { geo: fin, mat: gold }], "Landmark_Dome"));
}
{ // Gateway arch (two pillars, lintel, crown)
  const pl = [-0.07, 0.07].map((x) => move(box(0.045, 0.2, 0.06), x, 0.1, 0)), lintel = move(box(0.2, 0.04, 0.07), 0, 0.22, 0), top = move(box(0.14, 0.03, 0.055), 0, 0.255, 0);
  const doms = [-0.07, 0, 0.07].map((x) => move(dome(0.016), x, 0.27, 0)), base = move(box(0.24, 0.015, 0.1), 0, 0.0075, 0);
  writeFileSync("public/models/landmark-gateway.glb", glb([{ geo: merge([base, ...pl, lintel, top]), mat: dark }, { geo: merge(doms), mat: gold }], "Landmark_Gateway"));
}
{ // Tiered temple tower
  const tiers = []; let y = 0; for (let k = 0; k < 6; k++) { const w = 0.18 - k * 0.022; tiers.push(move(box(w, 0.032, w), 0, y + 0.016, 0)); y += 0.032; }
  const spire = move(cylinder(0.022, 0.0, 0.06), 0, y, 0), kalash = move(dome(0.012), 0, y + 0.058, 0), plat = move(box(0.24, 0.02, 0.24), 0, -0.0, 0);
  writeFileSync("public/models/landmark-temple.glb", glb([{ geo: merge([plat, ...tiers]), mat: dark }, { geo: merge([spire, kalash]), mat: gold }], "Landmark_Temple"));
}
console.log("models written to public/models");
