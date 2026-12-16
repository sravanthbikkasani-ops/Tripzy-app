/**
 * Draws one frame of the AI film onto a 2D canvas. Pure drawing: no React, no audio. Used live by the preview and again by the exporter, so what you see is what you download.
 * Scene looks:
 *   title         photo with slow zoom, dark wash and a big animated title block (left aligned, lower third)
 *   route-3d      tilted-plane flyover: perspective grid, extruded city blocks, the door-to-door line drawing itself, a camera that follows the head of the line
 *   panorama-360  equirectangular sweep: a 100° window slides around the full 360° image with seamless wrap
 *   sightseeing   Ken Burns photo (or a video clip when the stop has videoClipUrl)
 *   ar-3d         a turntable diorama: the stop's photo on a rotating card on a shadowed platform, with an AR badge
 * Every scene gets the same bottom caption bar. Nothing is ever centred over the middle of the frame.
 */
import { legKind, type Scene, type Timeline } from "./videoDirector";

export type Img = HTMLImageElement | HTMLVideoElement | ImageBitmap | null;
export type Pic = HTMLImageElement | HTMLCanvasElement;
export interface FilmAssets { images: Map<string, Pic | null>; videos: Map<string, HTMLVideoElement | null>; /** URLs of genuine equirectangular panoramas (≈2:1, ≤4096 wide). A panorama scene whose URL is not in here is drawn as an ordinary photo and labelled so. */ panoOk?: Set<string> }
/** Photos with open CORS (Wikimedia and Unsplash both send Access-Control-Allow-Origin: *). Used when a requested picture fails to load or taints the canvas. */
export const SAFE_PHOTOS = ["photo-1469474968028-56623f02e42e", "photo-1507525428034-b723cf961d3e", "photo-1477959858617-67f85cf4f1df", "photo-1524492412937-b28074a5d7da", "photo-1441974231531-c6227db76b6e", "photo-1566073771259-6a8506099945"].map((id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1600&q=80`);
export const SAFE_PANOS = ["https://pannellum.org/images/alma.jpg", "https://pannellum.org/images/cerro-toco-0.jpg"];
const hashStr = (t: string) => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return h >>> 0; };
const ILL = new Map<string, HTMLCanvasElement>();
/** A drawn destination scene (sky, sun, hills, skyline, water). Always available, so a failed photo is replaced by artwork, never by a flat coloured rectangle. */
export function illustration(seed: string, pano = false): HTMLCanvasElement {
  const key = `${pano ? "p" : "i"}|${seed}`; const hit = ILL.get(key); if (hit) return hit;
  const W = pano ? 2048 : 1280, H = pano ? 1024 : 720; const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); if (!x) return c;
  let h = hashStr(seed) || 1; const rnd = () => ((h = (Math.imul(h, 1664525) + 1013904223) >>> 0) / 4294967296); const pal = [["#fde68a", "#fb923c", "#7c3aed"], ["#bae6fd", "#38bdf8", "#1d4ed8"], ["#fecaca", "#f472b6", "#4338ca"], ["#d9f99d", "#34d399", "#0f766e"]][hashStr(seed) % 4];
  const sky = x.createLinearGradient(0, 0, 0, H * 0.7); sky.addColorStop(0, pal[2]); sky.addColorStop(0.6, pal[1]); sky.addColorStop(1, pal[0]); x.fillStyle = sky; x.fillRect(0, 0, W, H);
  x.fillStyle = "rgba(255,255,255,.9)"; x.beginPath(); x.arc(W * (0.2 + rnd() * 0.6), H * 0.3, H * 0.075, 0, 6.3); x.fill();
  x.fillStyle = "rgba(255,255,255,.35)"; for (let i = 0; i < 6; i++) { const cx = rnd() * W, cy = H * (0.12 + rnd() * 0.25); for (let k = 0; k < 4; k++) for (const o of [0, -W]) { x.beginPath(); x.ellipse(cx + k * 38 + o, cy + (k % 2) * 8, 60, 20, 0, 0, 6.3); x.fill(); } }
  const TAU = Math.PI * 2; // everything below repeats exactly every W px, so the panorama wraps without a seam
  for (let layer = 0; layer < 3; layer++) { x.fillStyle = `rgba(15,23,42,${0.25 + layer * 0.22})`; x.beginPath(); x.moveTo(0, H); const base = H * (0.55 + layer * 0.08); const k1 = 2 + layer + (hashStr(seed + layer) % 3), k2 = 5 + layer * 2, ph = rnd() * 6; for (let i = 0; i <= W; i += 8) x.lineTo(i, base - (Math.sin((TAU * k1 * i) / W + ph) * 0.65 + Math.sin((TAU * k2 * i) / W + ph * 2) * 0.35 + 1) * H * (0.07 - layer * 0.01)); x.lineTo(W, H); x.closePath(); x.fill(); }
  x.fillStyle = "rgba(15,23,42,.78)"; const first = 40 + rnd() * 40; let px = 0, bi = 0; while (px < W) { const last = W - px < 110; const bw = last ? W - px : 36 + rnd() * 60; const bh = bi === 0 || last ? H * 0.1 : H * (0.06 + rnd() * 0.16); x.fillRect(px, H * 0.8 - bh, bw, bh + H * 0.2); px += bw + (last ? 0 : 6); bi++; } void first;
  x.fillStyle = "rgba(251,191,36,.7)"; for (let i = 0; i < 90; i++) x.fillRect(rnd() * W, H * (0.66 + rnd() * 0.12), 4, 6);
  const w = x.createLinearGradient(0, H * 0.86, 0, H); w.addColorStop(0, "rgba(56,189,248,.55)"); w.addColorStop(1, "rgba(30,58,138,.9)"); x.fillStyle = w; x.fillRect(0, H * 0.86, W, H * 0.14);
  ILL.set(key, c); return c;
}
/** The picture for a URL: the loaded photo, or (failed / still loading) an illustration. Never null. */
export const picOf = (A: FilmAssets, url: string | undefined, pano = false): Pic => A.images.get(url || "") || illustration(url || "tripzy", pano);
export const FILM_W = 1280; export const FILM_H = 720;
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const iw = (i: any) => Number(i?.naturalWidth || i?.videoWidth || i?.width || 0); const ih = (i: any) => Number(i?.naturalHeight || i?.videoHeight || i?.height || 0); // eslint-disable-line @typescript-eslint/no-explicit-any

function cover(ctx: CanvasRenderingContext2D, img: any, x: number, y: number, w: number, h: number, zoom = 1, px = 0, py = 0) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const W = iw(img), H = ih(img); if (!W || !H) return false; const s = Math.max(w / W, h / H) * zoom; const dw = W * s, dh = H * s;
  const ox = (w - dw) / 2 + px * (dw - w) / 2, oy = (h - dh) / 2 + py * (dh - h) / 2; ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.drawImage(img, x + ox, y + oy, dw, dh); ctx.restore(); return true;
}
function wash(ctx: CanvasRenderingContext2D, W: number, H: number, a0: string, a1: string) { const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, a0); g.addColorStop(1, a1); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }

/** Bottom caption bar: kicker, title, one line. Fades in/out with the scene. */
function caption(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number) {
  const a = clamp(Math.min(local / 0.7, (sc.duration - local) / 0.5)); if (a <= 0) return;
  const bar = Math.round(H * 0.24); ctx.save(); ctx.globalAlpha = a;
  const g = ctx.createLinearGradient(0, H - bar - 40, 0, H); g.addColorStop(0, "rgba(2,6,23,0)"); g.addColorStop(0.35, "rgba(2,6,23,.72)"); g.addColorStop(1, "rgba(2,6,23,.92)"); ctx.fillStyle = g; ctx.fillRect(0, H - bar - 40, W, bar + 40);
  const pad = Math.round(W * 0.04); ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#7dd3fc"; ctx.font = `800 ${Math.round(H * 0.026)}px system-ui, sans-serif`; ctx.fillText(sc.caption.kicker.toUpperCase().split("").join(" "), pad, H - bar * 0.62);
  ctx.fillStyle = "#fff"; ctx.font = `900 ${Math.round(H * 0.056)}px system-ui, sans-serif`; ctx.fillText(fit(ctx, sc.caption.title, W - pad * 2), pad, H - bar * 0.62 + H * 0.066);
  ctx.fillStyle = "rgba(255,255,255,.86)"; ctx.font = `500 ${Math.round(H * 0.031)}px system-ui, sans-serif`; ctx.fillText(fit(ctx, sc.caption.line, W - pad * 2), pad, H - bar * 0.62 + H * 0.115);
  ctx.restore();
}
function fit(ctx: CanvasRenderingContext2D, s: string, max: number) { if (ctx.measureText(s).width <= max) return s; let t = s; while (t.length > 4 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1); return `${t}…`; }

/* ---- scene painters ---- */
function title(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets) {
  const p = local / sc.duration; const imgs = (sc.media.images?.length ? sc.media.images : [sc.media.image || ""]).map((u) => picOf(A, u)); const k = Math.min(imgs.length - 1, Math.floor(p * imgs.length)); const lp = p * imgs.length - k;
  wash(ctx, W, H, "#1e3a8a", "#0ea5e9"); cover(ctx, imgs[k] || imgs.find(Boolean), 0, 0, W, H, 1.04 + 0.08 * lp, (lp - 0.5) * 0.4, 0);
  ctx.fillStyle = "rgba(2,6,23,.45)"; ctx.fillRect(0, 0, W, H);
  const a = ease(clamp(local / 1.2)); ctx.save(); ctx.globalAlpha = a; ctx.translate(0, (1 - a) * 24); ctx.fillStyle = "#fff"; ctx.font = `900 ${Math.round(H * 0.09)}px system-ui, sans-serif`; ctx.textAlign = "left";
  const pad = Math.round(W * 0.05); const words = sc.caption.title.split(" "); let line = "", y = H * 0.3; for (const w of words) { const tt = line ? `${line} ${w}` : w; if (ctx.measureText(tt).width > W * 0.8 && line) { ctx.fillText(line, pad, y); y += H * 0.1; line = w; } else line = tt; } ctx.fillText(line, pad, y); ctx.restore();
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = "#38bdf8"; ctx.fillRect(pad, H * 0.18, W * 0.08 * a, 6); ctx.restore();
}
function route3d(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets) {
  const p = ease(clamp(local / (sc.duration * 0.92))); const pts = (sc.media.points || []).filter((q) => q.lat != null && q.lng != null);
  wash(ctx, W, H, "#0b1224", "#1e3a8a"); const bg = picOf(A, sc.media.image); if (bg) { ctx.globalAlpha = 0.18; cover(ctx, bg, 0, 0, W, H, 1.1); ctx.globalAlpha = 1; }
  // normalise points to a ground plane
  const lat = pts.map((q) => q.lat!), lng = pts.map((q) => q.lng!); const minLa = Math.min(...lat, 0), maxLa = Math.max(...lat, 1), minLn = Math.min(...lng, 0), maxLn = Math.max(...lng, 1);
  const gp = pts.length ? pts.map((q) => ({ x: ((q.lng! - minLn) / Math.max(1e-6, maxLn - minLn) - 0.5) * 2.2, z: ((maxLa - q.lat!) / Math.max(1e-6, maxLa - minLa) - 0.5) * 1.4 })) : [{ x: -1, z: 0 }, { x: 1, z: 0 }];
  // camera: tilted, follows the head of the line
  const head = (() => { const f = p * (gp.length - 1); const i = Math.min(gp.length - 2, Math.floor(f)); const t = f - i; return { x: gp[i].x + (gp[i + 1].x - gp[i].x) * t, z: gp[i].z + (gp[i + 1].z - gp[i].z) * t, i, t }; })();
  const cam = { x: head.x * 0.6, z: head.z * 0.6 }; const tilt = 0.9; const proj = (x: number, y: number, z: number) => { const dx = x - cam.x, dz = z - cam.z + 1.6; const sc2 = 1 / (1 + (dz + y * 0) * Math.sin(tilt) * 0.55); const sx = W / 2 + dx * W * 0.34 * sc2; const sy = H * 0.52 + (dz * Math.cos(tilt) * H * 0.3 - y * H * 0.22) * sc2 * 1.0; return { x: sx, y: sy, s: sc2 }; };
  ctx.strokeStyle = "rgba(125,211,252,.18)"; ctx.lineWidth = 1; for (let i = -8; i <= 8; i++) { let a = proj(i * 0.35, 0, -2.6), b = proj(i * 0.35, 0, 2.6); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); a = proj(-3, 0, i * 0.3); b = proj(3, 0, i * 0.3); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  // extruded city blocks (deterministic)
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); const blocks: { x: number; z: number; h: number }[] = []; for (let i = 0; i < 70; i++) blocks.push({ x: (rnd() - 0.5) * 5, z: (rnd() - 0.5) * 3.4, h: 0.05 + rnd() * 0.28 });
  blocks.sort((a, b) => a.z - b.z).forEach((b) => { const w = 0.09; const f = [proj(b.x - w, 0, b.z + w), proj(b.x + w, 0, b.z + w), proj(b.x + w, b.h, b.z + w), proj(b.x - w, b.h, b.z + w)]; const t = [proj(b.x - w, b.h, b.z - w), proj(b.x + w, b.h, b.z - w), proj(b.x + w, b.h, b.z + w), proj(b.x - w, b.h, b.z + w)]; ctx.fillStyle = "rgba(30,58,138,.8)"; ctx.beginPath(); f.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.fill(); ctx.fillStyle = "rgba(96,165,250,.55)"; ctx.beginPath(); t.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.fill(); });
  // the route line draws itself
  const MCOL: Record<string, string> = { train: "#818cf8", cab: "#fbbf24", flight: "#38bdf8", bus: "#34d399", home: "#f472b6", stay: "#c084fc" };
  for (let i = 0; i < gp.length - 1; i++) { const seg = clamp(p * (gp.length - 1) - i); if (seg <= 0) break; const a = proj(gp[i].x, 0.01, gp[i].z), bx = gp[i].x + (gp[i + 1].x - gp[i].x) * seg, bz = gp[i].z + (gp[i + 1].z - gp[i].z) * seg, b = proj(bx, 0.01, bz); ctx.strokeStyle = MCOL[pts[i + 1]?.mode || "cab"] || "#fbbf24"; ctx.lineWidth = 7; ctx.lineCap = "round"; if (pts[i + 1]?.mode === "train") ctx.setLineDash([16, 10]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]); }
  if (pts.length > 1 && p < 0.999) { const hp = proj(head.x, 0.02, head.z); const seg = Math.min(pts.length - 2, Math.floor(p * (pts.length - 1))); vehicle(ctx, legKind(`${pts[seg + 1].mode || ""} ${pts[seg + 1].label}`), hp.x, hp.y - 4, 0, 0.8); }
  // markers + arrival cards
  pts.forEach((q, i) => { const reached = p * (gp.length - 1) >= i - 0.001; const m = proj(gp[i].x, 0, gp[i].z); ctx.fillStyle = reached ? "#fff" : "rgba(255,255,255,.35)"; ctx.beginPath(); ctx.arc(m.x, m.y, 9, 0, 6.3); ctx.fill(); ctx.fillStyle = "#1d4ed8"; ctx.beginPath(); ctx.arc(m.x, m.y, 5, 0, 6.3); ctx.fill();
    if (reached) { const age = clamp((p * (gp.length - 1) - i) * 2.4); const lab = q.label.split("·").pop()!.trim().split(",")[0]; const txt = `${q.arrive ? `${q.arrive} · ` : ""}${lab}`; ctx.save(); ctx.globalAlpha = ease(age); ctx.font = "700 20px system-ui, sans-serif"; const tw = Math.min(360, ctx.measureText(txt).width + 28); const bx = Math.max(10, Math.min(W - tw - 10, m.x - tw / 2)), by = m.y - 54 - (1 - ease(age)) * 14; ctx.fillStyle = "rgba(255,255,255,.96)"; ctx.beginPath(); (ctx as any).roundRect?.(bx, by, tw, 34, 10); ctx.fill(); ctx.fillStyle = "#0f172a"; ctx.textAlign = "left"; ctx.fillText(fit(ctx, txt, tw - 22), bx + 12, by + 23); ctx.restore(); } });
}
const MODE_COL: Record<string, string> = { train: "#4f46e5", cab: "#d97706", flight: "#0284c7", bus: "#059669", walk: "#db2777", home: "#db2777", stay: "#7c3aed" };
/** A small vehicle icon (train / plane / cab / bus / walker) centred on (x, y), nose pointing along `ang`. */
function vehicle(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, ang: number, k = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(k, k); const col = MODE_COL[kind] || "#2563eb";
  ctx.fillStyle = "rgba(15,23,42,.25)"; ctx.beginPath(); ctx.ellipse(0, 20, 26, 7, 0, 0, 6.3); ctx.fill(); ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(0, 0, 26, 0, 6.3); ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = col; ctx.stroke();
  ctx.rotate(Math.abs(ang) > Math.PI / 2 ? ang + Math.PI : ang); if (Math.abs(ang) > Math.PI / 2) ctx.scale(1, -1); ctx.fillStyle = col;
  if (kind === "flight") { ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(4, -4); ctx.lineTo(-4, -17); ctx.lineTo(-8, -17); ctx.lineTo(-3, -3); ctx.lineTo(-13, -2); ctx.lineTo(-17, -8); ctx.lineTo(-19, -8); ctx.lineTo(-16, 0); ctx.lineTo(-19, 8); ctx.lineTo(-17, 8); ctx.lineTo(-13, 2); ctx.lineTo(-3, 3); ctx.lineTo(-8, 17); ctx.lineTo(-4, 17); ctx.lineTo(4, 4); ctx.closePath(); ctx.fill(); }
  else if (kind === "train") { ctx.beginPath(); ctx.moveTo(-17, -8); ctx.lineTo(8, -8); ctx.quadraticCurveTo(20, -7, 20, 2); ctx.lineTo(20, 8); ctx.lineTo(-17, 8); ctx.closePath(); ctx.fill(); ctx.fillRect(-17, 9, 37, 2.5); ctx.fillRect(-4, -13, 8, 3); ctx.fillStyle = "#fff"; for (let i = -3; i <= 1; i++) ctx.fillRect(i * 7 - 2, -5, 5, 5); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(-9, 10, 2.6, 0, 6.3); ctx.arc(9, 10, 2.6, 0, 6.3); ctx.fill(); }
  else if (kind === "bus") { ctx.beginPath(); (ctx as any).roundRect?.(-17, -9, 34, 18, 4); ctx.fill(); ctx.fillStyle = "#fff"; for (let i = -3; i <= 1; i++) ctx.fillRect(i * 7 - 1, -6, 5, 6); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(-9, 10, 3, 0, 6.3); ctx.arc(9, 10, 3, 0, 6.3); ctx.fill(); }
  else if (kind === "walk" || kind === "home" || kind === "stay") { ctx.beginPath(); ctx.arc(0, -9, 5, 0, 6.3); ctx.fill(); ctx.fillRect(-3, -3, 6, 13); }
  else { ctx.beginPath(); (ctx as any).roundRect?.(-17, -6, 34, 12, 5); ctx.fill(); ctx.beginPath(); ctx.moveTo(-8, -6); ctx.lineTo(-4, -12); ctx.lineTo(6, -12); ctx.lineTo(10, -6); ctx.closePath(); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillRect(-3, -10, 8, 4); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(-9, 7, 3.4, 0, 6.3); ctx.arc(9, 7, 3.4, 0, 6.3); ctx.fill(); }
  ctx.restore();
}
function pin(ctx: CanvasRenderingContext2D, x: number, y: number, col: string, label: string, grow: number, side: 1 | -1 = 1) {
  if (grow <= 0) return; ctx.save(); ctx.globalAlpha = clamp(grow); ctx.translate(x, y - (1 - clamp(grow)) * 14); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, -26, 15, Math.PI, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill(); ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(0, -26, 6, 0, 6.3); ctx.fill();
  ctx.font = "800 22px system-ui, sans-serif"; const t = fit(ctx, label, 300); const w = ctx.measureText(t).width + 26; const bx = side > 0 ? 24 : -24 - w; ctx.fillStyle = "rgba(255,255,255,.96)"; ctx.beginPath(); (ctx as any).roundRect?.(bx, -50, w, 36, 18); ctx.fill(); ctx.fillStyle = "#0f172a"; ctx.textAlign = "left"; ctx.fillText(t, bx + 13, -25); ctx.restore();
}
const mapBg = new Map<string, HTMLCanvasElement>();
/** Stylised street-map backdrop (parks, water, ring roads, grid), generated once per seed. */
function mapBackdrop(seed: string, W: number, H: number): HTMLCanvasElement {
  const hit = mapBg.get(seed); if (hit) return hit; const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); if (!x) return c; let h = hashStr(seed) || 1; const rnd = () => ((h = (Math.imul(h, 1664525) + 1013904223) >>> 0) / 4294967296);
  x.fillStyle = "#eef2f7"; x.fillRect(0, 0, W, H);
  x.fillStyle = "#d9efe0"; for (let i = 0; i < 5; i++) { x.beginPath(); x.ellipse(rnd() * W, rnd() * H, 90 + rnd() * 140, 50 + rnd() * 90, rnd() * 3, 0, 6.3); x.fill(); }
  x.fillStyle = "#bfe3f7"; x.beginPath(); x.moveTo(0, H * (0.55 + rnd() * 0.2)); for (let i = 0; i <= W; i += 40) x.lineTo(i, H * 0.62 + Math.sin(i / 160 + rnd()) * 60 + rnd() * 6); x.lineTo(W, H * 0.95); x.lineTo(0, H * 0.95); x.closePath(); x.globalAlpha = 0.65; x.fill(); x.globalAlpha = 1;
  x.strokeStyle = "#fff"; x.lineWidth = 9; for (let i = 0; i < 7; i++) { x.beginPath(); x.moveTo(0, rnd() * H); x.bezierCurveTo(W * 0.3, rnd() * H, W * 0.7, rnd() * H, W, rnd() * H); x.stroke(); }
  x.strokeStyle = "rgba(148,163,184,.45)"; x.lineWidth = 2; for (let i = 0; i < W; i += 56) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 40, H); x.stroke(); } for (let j = 0; j < H; j += 56) { x.beginPath(); x.moveTo(0, j); x.lineTo(W, j + 20); x.stroke(); }
  x.fillStyle = "rgba(100,116,139,.18)"; for (let i = 0; i < 90; i++) x.fillRect(rnd() * W, rnd() * H, 14 + rnd() * 26, 10 + rnd() * 18);
  mapBg.set(seed, c); return c;
}
/* ---- globe → map: each leg opens on a turning globe that locks onto the start, arcs to the next stop, then zooms down into the street map ---- */
const D2R = Math.PI / 180;
/** Orthographic projection of (lat, lng) onto a globe of radius R centred on (clat, clng). vis = on the visible hemisphere. */
export function ortho(lat: number, lng: number, clat: number, clng: number, R: number, cx: number, cy: number) {
  const la = lat * D2R, lo = (lng - clng) * D2R, c0 = clat * D2R; const cosc = Math.sin(c0) * Math.sin(la) + Math.cos(c0) * Math.cos(la) * Math.cos(lo);
  return { x: cx + R * Math.cos(la) * Math.sin(lo), y: cy - R * (Math.cos(c0) * Math.sin(la) - Math.sin(c0) * Math.cos(la) * Math.cos(lo)), vis: cosc > 0.02 };
}
const vec = (lat: number, lng: number) => [Math.cos(lat * D2R) * Math.cos(lng * D2R), Math.cos(lat * D2R) * Math.sin(lng * D2R), Math.sin(lat * D2R)];
/** Point at fraction t along the great-circle arc a→b (slerp). */
export function arcAt(a: { lat: number; lng: number }, b: { lat: number; lng: number }, t: number) {
  const u = vec(a.lat, a.lng), v = vec(b.lat, b.lng); const dot = Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])); const w = Math.acos(dot) || 1e-6; const k1 = Math.sin((1 - t) * w) / Math.sin(w), k2 = Math.sin(t * w) / Math.sin(w);
  const x = k1 * u[0] + k2 * v[0], y = k1 * u[1] + k2 * v[1], z = k1 * u[2] + k2 * v[2]; return { lat: Math.atan2(z, Math.hypot(x, y)) / D2R, lng: Math.atan2(y, x) / D2R };
}
const geoOf = (p: { lat?: number; lng?: number; label: string } | undefined, k: number) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : { lat: 8 + (hashStr(`${p?.label}a`) % 280) / 10, lng: 68 + (hashStr(`${p?.label}b`) % 280) / 10 + k }); // unknown places still get a plausible spot on the globe (only used for the intro animation, never shown as data)
let LAND: { lat: number; lng: number; r: number }[] | null = null;
const land = () => { if (LAND) return LAND; let h = 99; const rnd = () => ((h = (Math.imul(h, 1664525) + 1013904223) >>> 0) / 4294967296); LAND = []; for (let i = 0; i < 70; i++) { const la = -55 + rnd() * 120, lo = -180 + rnd() * 360; const n = 14 + Math.floor(rnd() * 14); for (let k = 0; k < n; k++) LAND.push({ lat: la + (rnd() - 0.5) * 16, lng: lo + (rnd() - 0.5) * 22, r: 0.008 + rnd() * 0.02 }); } return LAND; };
function globe(ctx: CanvasRenderingContext2D, W: number, H: number, A0: { lat: number; lng: number }, B0: { lat: number; lng: number }, g: number, local: number, col: string) {
  // g: 0 = whole globe in space, 1 = globe grown past the screen (handed over to the flat map). The camera turns from the globe's own spin onto the start, then glides along the arc.
  const e = ease(clamp(g)); const R = H * 0.34 * Math.pow(7, e); const cx = W * 0.5, cy = H * 0.42; const spin = (1 - clamp(g * 1.6)) * 70; const mid = arcAt(A0, B0, 0.35 * e);
  const clat = mid.lat * (0.4 + 0.6 * e) + 12 * (1 - e), clng = mid.lng - spin;
  const sp = ctx.createLinearGradient(0, 0, 0, H); sp.addColorStop(0, "#020617"); sp.addColorStop(1, "#0b1a3a"); ctx.fillStyle = sp; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#fff"; for (let i = 0; i < 70; i++) { const sx = (hashStr(`s${i}`) % 1000) / 1000 * W, sy = (hashStr(`t${i}`) % 1000) / 1000 * H; ctx.globalAlpha = 0.25 + (i % 5) * 0.12; ctx.fillRect(sx, sy, 2, 2); } ctx.globalAlpha = 1;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.3); ctx.clip(); const oc = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R); oc.addColorStop(0, "#38bdf8"); oc.addColorStop(0.7, "#1d4ed8"); oc.addColorStop(1, "#0b2a6b"); ctx.fillStyle = oc; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  ctx.fillStyle = "rgba(74,222,128,.78)"; for (const b of land()) { const q = ortho(b.lat, b.lng, clat, clng, R, cx, cy); if (!q.vis) continue; const rr = R * b.r; ctx.beginPath(); ctx.ellipse(q.x, q.y, rr * 1.2, rr, 0, 0, 6.3); ctx.fill(); }
  ctx.strokeStyle = "rgba(255,255,255,.16)"; ctx.lineWidth = 1; for (let la = -60; la <= 60; la += 30) { ctx.beginPath(); let on = false; for (let lo = -180; lo <= 180; lo += 6) { const q = ortho(la, lo, clat, clng, R, cx, cy); if (q.vis) { on ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); on = true; } else on = false; } ctx.stroke(); } for (let lo = -180; lo < 180; lo += 30) { ctx.beginPath(); let on = false; for (let la = -85; la <= 85; la += 5) { const q = ortho(la, lo, clat, clng, R, cx, cy); if (q.vis) { on ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); on = true; } else on = false; } ctx.stroke(); }
  const sh = ctx.createRadialGradient(cx + R * 0.3, cy + R * 0.2, R * 0.5, cx, cy, R * 1.02); sh.addColorStop(0, "rgba(2,6,23,0)"); sh.addColorStop(1, "rgba(2,6,23,.55)"); ctx.fillStyle = sh; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  // the great-circle arc grows from the start toward the next stop; pulsing dots mark both ends
  const draw = clamp(g * 1.5 + 0.15); ctx.lineCap = "round"; ctx.strokeStyle = "#fff"; ctx.lineWidth = Math.max(2, 5 * (1 - e) + 2); ctx.setLineDash([10, 8]); ctx.beginPath(); let on = false; for (let i = 0; i <= 48 * draw; i++) { const p = arcAt(A0, B0, i / 48); const q = ortho(p.lat, p.lng, clat, clng, R, cx, cy); if (q.vis) { on ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); on = true; } else on = false; } ctx.stroke(); ctx.setLineDash([]);
  for (const [P, c] of [[A0, "#22c55e"], [B0, col]] as const) { const q = ortho(P.lat, P.lng, clat, clng, R, cx, cy); if (!q.vis) continue; const pulse = 1 + 0.5 * Math.sin(local * 6); ctx.fillStyle = c; ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.arc(q.x, q.y, 14 * pulse, 0, 6.3); ctx.fill(); ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(q.x, q.y, 7, 0, 6.3); ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2.5; ctx.stroke(); }
  ctx.restore(); ctx.strokeStyle = "rgba(125,211,252,.55)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.3); ctx.stroke();
}
/** Animated route-map trace for one travel segment: self-drawing path, moving vehicle, waypoint pins and a distance / duration callout. */
function routeLeg(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets) {
  const lg = sc.media.leg!; const col = MODE_COL[lg.mode] || "#2563eb"; const useGlobe = !!lg.globe; const gDur = useGlobe ? Math.min(2.8, sc.duration * 0.34) : 0.0001; const g = useGlobe ? clamp(local / gDur) : 1; /* local hops, cabs and stops never show the globe */ const pa = sc.media.points?.[0], pb = sc.media.points?.[1];
  const GA = geoOf(pa ? { ...pa, label: pa.label || lg.from } : undefined, 0), GB = geoOf(pb ? { ...pb, label: pb.label || lg.to } : undefined, 3);
  if (g < 1) { globe(ctx, W, H, GA, GB, g, local, col); if (g > 0.55) { ctx.save(); ctx.globalAlpha = ease(clamp((g - 0.55) / 0.45)); ctx.drawImage(mapBackdrop(`${lg.from}|${lg.to}`, W, H), 0, 0); ctx.restore(); } }
  else ctx.drawImage(mapBackdrop(`${lg.from}|${lg.to}`, W, H), 0, 0);
  const mapT = Math.max(0, local - gDur * 0.75); const mapAlpha = ease(clamp((g - 0.55) / 0.45)); // everything below is the map layer: it fades in as the globe grows past the screen
  const a = { x: W * 0.16, y: H * 0.5 }, b = { x: W * 0.84, y: H * 0.3 }; const sway = (hashStr(lg.from + lg.to) % 2 ? 1 : -1) * H * 0.2; const c1 = { x: W * 0.4, y: H * 0.5 + sway }, c2 = { x: W * 0.62, y: H * 0.28 - sway * 0.5 };
  const bez = (t: number) => { const u = 1 - t; return { x: u ** 3 * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t ** 3 * b.x, y: u ** 3 * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t ** 3 * b.y }; };
  const p = ease(clamp(mapT / Math.max(1, sc.duration - gDur * 0.75 - 1.4))); const N = 90;
  // map layer: fades in under the globe and the camera eases in toward the moving marker, then back out at the end of the leg
  const hd = bez(p); const zoom = 1 + 0.28 * Math.sin(Math.PI * p) * mapAlpha; ctx.save(); ctx.globalAlpha = mapAlpha; ctx.translate(hd.x, hd.y); ctx.scale(zoom, zoom); ctx.translate(-hd.x, -hd.y);
  ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.setLineDash(lg.mode === "flight" ? [4, 16] : []); ctx.strokeStyle = "rgba(15,23,42,.14)"; ctx.lineWidth = 12; ctx.beginPath(); for (let i = 0; i <= N; i++) { const q = bez(i / N); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); } ctx.stroke();
  const draw = (w: number, st: string) => { ctx.strokeStyle = st; ctx.lineWidth = w; ctx.beginPath(); for (let i = 0; i <= Math.round(N * p); i++) { const q = bez(i / N); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); } ctx.stroke(); };
  draw(13, "#fff"); draw(8, col);
  if (lg.mode === "train") { /* railway: sleepers across the track, a second rail, and a three-carriage train that follows the engine */
    ctx.setLineDash([]); ctx.strokeStyle = "rgba(15,23,42,.55)"; ctx.lineWidth = 3; for (let i = 0; i <= Math.round(N * p); i += 2) { const q = bez(i / N), q2 = bez(Math.min(1, (i + 1) / N)); const an = Math.atan2(q2.y - q.y, q2.x - q.x) + Math.PI / 2; ctx.beginPath(); ctx.moveTo(q.x - Math.cos(an) * 9, q.y - Math.sin(an) * 9); ctx.lineTo(q.x + Math.cos(an) * 9, q.y + Math.sin(an) * 9); ctx.stroke(); }
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.beginPath(); for (let i = 0; i <= Math.round(N * p); i++) { const q = bez(i / N); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); } ctx.stroke();
    for (let c = 1; c <= 3; c++) { const tp = Math.max(0, p - c * 0.032); if (tp <= 0) break; const q = bez(tp), q2 = bez(Math.min(1, tp + 0.01)); vehicle(ctx, "train", q.x, q.y, Math.atan2(q2.y - q.y, q2.x - q.x), 0.8); }
  } else if (lg.mode === "bus") { /* highway: dashed centre line and a mile-marker dot every so often, the bus rolls with a gentle bounce */
    ctx.setLineDash([14, 18]); ctx.strokeStyle = "#fde68a"; ctx.lineWidth = 3; ctx.beginPath(); for (let i = 0; i <= Math.round(N * p); i++) { const q = bez(i / N); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); } ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = "#fff"; ctx.strokeStyle = col; ctx.lineWidth = 3; for (const f of [0.25, 0.5, 0.75]) if (p > f) { const q = bez(f); ctx.beginPath(); ctx.arc(q.x, q.y, 7, 0, 6.3); ctx.fill(); ctx.stroke(); }
  }
  ctx.restore();
  pin(ctx, a.x, a.y, "#16a34a", lg.from, ease(clamp(mapT / 0.6)), 1); pin(ctx, b.x, b.y, "#dc2626", lg.to, p > 0.9 ? ease((p - 0.9) * 10) : 0.0001 * 0, -1);
  const h = bez(p), h2 = bez(Math.min(1, p + 0.01)); const bob = Math.sin(local * (lg.mode === "bus" ? 9 : lg.mode === "train" ? 14 : 6)) * (lg.mode === "train" ? 1 : 2); vehicle(ctx, lg.mode, h.x, h.y + bob, Math.atan2(h2.y - h.y, h2.x - h.x), lg.mode === "bus" ? 1.35 : 1.15);
  // callout: distance / duration (only when real coordinates gave a distance)
  const mid = bez(0.5); const lines = [lg.mode === "cab" ? "Cab" : lg.mode[0].toUpperCase() + lg.mode.slice(1), ...(lg.km != null ? [`≈ ${Math.round(lg.km)} km`, `≈ ${lg.mins ? (lg.mins >= 90 ? `${Math.floor(lg.mins / 60)} h ${String(Math.round(lg.mins % 60)).padStart(2, "0")} min` : `${Math.max(1, Math.round(lg.mins))} min`) : ""}`] : [])]; const ca = ease(clamp((mapT - 0.8) / 0.7));
  ctx.save(); ctx.globalAlpha = ca; ctx.translate(mid.x, mid.y - 70 + (1 - ca) * 12); ctx.font = "800 24px system-ui, sans-serif"; const cw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 36; const chh = 18 + lines.length * 30; ctx.fillStyle = "#0f172a"; ctx.beginPath(); (ctx as any).roundRect?.(-cw / 2, -chh, cw, chh, 16); ctx.fill(); ctx.fillStyle = col; ctx.fillRect(-cw / 2 + 14, -chh + 10, 28, 4); ctx.fillStyle = "#fff"; ctx.textAlign = "center"; lines.forEach((l, i) => { ctx.fillStyle = i === 0 ? "#fff" : "#7dd3fc"; ctx.fillText(l, 0, -chh + 40 + i * 30); }); ctx.restore();
  ctx.restore();
  ctx.save(); ctx.fillStyle = "rgba(15,23,42,.8)"; ctx.beginPath(); (ctx as any).roundRect?.(22, 22, 176, 40, 20); ctx.fill(); ctx.fillStyle = "#fff"; ctx.font = "800 18px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillText(g < 0.6 ? "GLOBE VIEW" : lg.mode === "cab" || lg.mode === "walk" ? "STREET ROUTE" : "ROUTE MAP", 42, 49); ctx.restore();
  void A;
}
function pano(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets) {
  if (!A.panoOk?.has(sc.media.image || "")) { sight(ctx, sc, local, W, H, A, 0); ctx.save(); ctx.fillStyle = "rgba(15,23,42,.72)"; ctx.beginPath(); (ctx as any).roundRect?.(22, 22, 300, 40, 20); ctx.fill(); ctx.fillStyle = "#fff"; ctx.font = "800 18px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillText("PHOTO VIEW · NOT 360°", 40, 49); ctx.restore(); return; }
  const img = picOf(A, sc.media.image, true); wash(ctx, W, H, "#0f172a", "#1e293b");
  const Wp = iw(img), Hp = ih(img); const fov = 100; const sw = (Wp * fov) / 360; const yaw = ((sc.media.yaw0 || 0) + (local / sc.duration) * 150 + 360) % 360; const sx = (yaw / 360) * Wp; const sh = Math.min(Hp, sw * (H / W)); const sy = Math.max(0, (Hp - sh) / 2 - Hp * 0.04);
  const draw = (x0: number, w0: number, dx: number, dw: number) => { if (w0 > 0) ctx.drawImage(img as any, x0, sy, w0, sh, dx, 0, dw, H); };
  if (sx + sw <= Wp) draw(sx, sw, 0, W); else { const w1 = Wp - sx; const d1 = (w1 / sw) * W; draw(sx, w1, 0, d1); draw(0, sw - w1, d1, W - d1); }
  // 360 badge, top-right
  ctx.save(); ctx.fillStyle = "rgba(15,23,42,.72)"; ctx.beginPath(); (ctx as any).roundRect?.(W - 150, 22, 128, 42, 21); ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(W - 120, 43, 6, 0, 6.3); ctx.stroke(); ctx.beginPath(); ctx.ellipse(W - 120, 43, 15, 6.5, -0.44, 0, 6.3); ctx.stroke(); ctx.fillStyle = "#fff"; ctx.font = "800 20px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillText("360°", W - 96, 50); ctx.restore();
  // "360° VR VIEW" label (top-left) and a location hotspot pin that follows the sweep
  ctx.save(); ctx.fillStyle = "rgba(37,99,235,.92)"; ctx.beginPath(); (ctx as any).roundRect?.(22, 22, 214, 40, 20); ctx.fill(); ctx.fillStyle = "#fff"; ctx.font = "800 18px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillText("360° VR VIEW", 40, 49);
  const hx = W * (0.28 + 0.44 * ((Math.sin((local / sc.duration) * Math.PI * 2) + 1) / 2)), hy = H * 0.5; const lab = sc.caption.title.split(",")[0]; ctx.font = "800 22px system-ui, sans-serif"; const tw = ctx.measureText(lab).width;
  ctx.fillStyle = "rgba(255,255,255,.95)"; ctx.beginPath(); (ctx as any).roundRect?.(hx - tw / 2 - 40, hy - 24, tw + 62, 48, 24); ctx.fill(); ctx.fillStyle = "#2563eb"; ctx.beginPath(); ctx.arc(hx - tw / 2 - 16, hy, 9, 0, 6.3); ctx.fill(); ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(hx - tw / 2 - 16, hy, 3.5, 0, 6.3); ctx.fill(); ctx.fillStyle = "#0f172a"; ctx.fillText(lab, hx - tw / 2 + 2, hy + 8); ctx.restore();
}
/** Branded scene card for a stop with no verified photo: soft gradient, slow drifting glows and the Tripzy wordmark. The caption layer prints the stop's name and note on top. */
function brandCard(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number) {
  wash(ctx, W, H, "#1e3a8a", "#0ea5e9"); const t = local / Math.max(1, sc.duration);
  for (const [x, y, r, a] of [[0.2 + 0.06 * t, 0.3, 0.42, 0.18], [0.8 - 0.06 * t, 0.7, 0.5, 0.14], [0.55, 0.15 + 0.05 * t, 0.3, 0.1]]) { const g = ctx.createRadialGradient(W * x, H * y, 0, W * x, H * y, H * r); g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(1, "rgba(255,255,255,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
  ctx.save(); ctx.globalAlpha = 0.16; ctx.fillStyle = "#fff"; ctx.font = `900 ${Math.round(H * 0.2)}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.fillText("tripzy", W / 2, H * 0.58); ctx.restore();
}
function sight(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets, idx: number) {
  wash(ctx, W, H, "#1e3a8a", "#0ea5e9"); const clip = sc.media.videoClipUrl ? A.videos.get(sc.media.videoClipUrl) : null;
  if (clip && iw(clip)) { cover(ctx, clip, 0, 0, W, H, 1); return; }
  if (!sc.media.image) { brandCard(ctx, sc, local, W, H); return; } // no matching photo for this stop: a clean branded card, never someone else's picture
  const img = picOf(A, sc.media.image); const p = ease(local / sc.duration); const m = [[1, 1.14, -0.4, 0.4, 0.2, -0.2], [1.14, 1, 0.4, -0.4, -0.2, 0.2], [1.04, 1.16, 0.3, -0.3, -0.3, 0.3], [1.16, 1.03, -0.3, 0.3, 0.2, 0.0]][idx % 4];
  const L = (a: number, b: number) => a + (b - a) * p; cover(ctx, img, 0, 0, W, H, L(m[0], m[1]), L(m[2], m[3]), L(m[4], m[5]));
}
function ar3d(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets) {
  wash(ctx, W, H, "#111827", "#312e81"); const img = picOf(A, sc.media.image); const cx = W * 0.5, cy = H * 0.44; const ang = (local / sc.duration) * Math.PI * 1.4 - 0.3; const cw = W * 0.3 * Math.abs(Math.cos(ang)) + W * 0.02, chh = H * 0.42;
  // platform + shadow
  ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.beginPath(); ctx.ellipse(cx, cy + chh * 0.62, W * 0.2, H * 0.05, 0, 0, 6.3); ctx.fill(); const pg = ctx.createLinearGradient(0, cy + chh * 0.5, 0, cy + chh * 0.72); pg.addColorStop(0, "#6366f1"); pg.addColorStop(1, "#312e81"); ctx.fillStyle = pg; ctx.beginPath(); ctx.ellipse(cx, cy + chh * 0.55, W * 0.18, H * 0.045, 0, 0, 6.3); ctx.fill();
  ctx.save(); ctx.beginPath(); (ctx as any).roundRect?.(cx - cw / 2, cy - chh / 2, cw, chh, 18); ctx.clip(); if (!cover(ctx, img, cx - cw / 2, cy - chh / 2, cw, chh, 1.1, Math.sin(ang) * 0.4, 0)) { ctx.fillStyle = "#4338ca"; ctx.fillRect(cx - cw / 2, cy - chh / 2, cw, chh); } ctx.fillStyle = `rgba(255,255,255,${0.1 + 0.15 * Math.max(0, Math.sin(ang))})`; ctx.fillRect(cx - cw / 2, cy - chh / 2, cw, chh); ctx.restore();
  ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.lineWidth = 3; ctx.beginPath(); (ctx as any).roundRect?.(cx - cw / 2, cy - chh / 2, cw, chh, 18); ctx.stroke();
  // corner AR brackets + badge (top-right)
  ctx.strokeStyle = "#a5b4fc"; ctx.lineWidth = 4; const bx = W * 0.2, by = H * 0.1, bw = W * 0.6, bh = H * 0.56, L2 = 34; [[bx, by, 1, 1], [bx + bw, by, -1, 1], [bx, by + bh, 1, -1], [bx + bw, by + bh, -1, -1]].forEach(([x, y, sx, sy]) => { ctx.beginPath(); ctx.moveTo(x, y + sy * L2); ctx.lineTo(x, y); ctx.lineTo(x + sx * L2, y); ctx.stroke(); });
  ctx.fillStyle = "rgba(15,23,42,.72)"; ctx.beginPath(); (ctx as any).roundRect?.(W - 130, 22, 108, 42, 21); ctx.fill(); ctx.fillStyle = "#fff"; ctx.font = "800 20px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillText("3D · AR", W - 114, 50);
}

export const sceneIndexAt = (tl: Timeline, t: number) => { const k = tl.scenes.findIndex((s) => t >= s.start && t < s.start + s.duration); return k === -1 ? (t <= 0 ? 0 : tl.scenes.length - 1) : k; };
let offscreen: HTMLCanvasElement | null = null;
/** Paints the film at time `t` (seconds). Cross-dissolves the last 0.6 s of each scene into the next. */
export function paintFilm(ctx: CanvasRenderingContext2D, tl: Timeline, t: number, A: FilmAssets, W = FILM_W, H = FILM_H) {
  if (!tl.scenes.length) return; const idx = sceneIndexAt(tl, t); const sc = tl.scenes[idx]; const local = Math.max(0, Math.min(sc.duration, t - sc.start));
  paintInto(ctx, sc, idx, local, W, H, A); const left = sc.duration - local; const nx = tl.scenes[idx + 1];
  if (nx && left < 0.8) {
    offscreen = offscreen || document.createElement("canvas"); if (offscreen.width !== W) { offscreen.width = W; offscreen.height = H; } const o = offscreen.getContext("2d"); if (!o) return;
    paintInto(o, nx, idx + 1, 0, W, H, A); ctx.save(); ctx.globalAlpha = ease(1 - left / 0.8); ctx.drawImage(offscreen, 0, 0); ctx.restore();
  }
}
function paintInto(ctx: CanvasRenderingContext2D, s0: Scene, i: number, local: number, W: number, H: number, A: FilmAssets) { const s = s0.type === "panorama-360" && A.panoOk && !A.panoOk.has(s0.media.image || "") ? { ...s0, caption: { ...s0.caption, kicker: "PHOTO VIEW", line: "A photo of the area (no 360° capture found)" } } : s0; switch (s.type) { case "title": title(ctx, s, local, W, H, A); break; case "route-3d": if (s.media.leg) routeLeg(ctx, s, local, W, H, A); else route3d(ctx, s, local, W, H, A); break; case "panorama-360": pano(ctx, s, local, W, H, A); break; case "ar-3d": ar3d(ctx, s, local, W, H, A); break; default: sight(ctx, s, local, W, H, A, i); } caption(ctx, s, local, W, H); }

/** Loads every picture / clip the timeline needs. A failed load stores null and the painters fall back to a gradient, so a bad URL never breaks the film. */
export async function loadFilmAssets(tl: Timeline, timeoutMs = 12_000): Promise<FilmAssets> {
  const A: FilmAssets = { images: new Map(), videos: new Map() }; const urls = new Set<string>(); const clips = new Set<string>();
  for (const s of tl.scenes) { if (s.media.image) urls.add(s.media.image); s.media.images?.forEach((u) => urls.add(u)); if (s.media.videoClipUrl) clips.add(s.media.videoClipUrl); }
  const tryLoad = (u: string) => new Promise<HTMLImageElement | null>((res) => { if (typeof Image === "undefined") return res(null); const i = new Image(); i.crossOrigin = "anonymous"; i.decoding = "async"; let fin = false; const done = (ok: boolean) => { if (fin) return; fin = true; res(ok && i.complete && i.naturalWidth > 0 ? i : null); }; i.onload = () => done(true); i.onerror = () => done(false); setTimeout(() => done(false), timeoutMs); i.src = u; });
  const isPano = new Set(tl.scenes.filter((x) => x.type === "panorama-360" && x.media.image).map((x) => x.media.image!)); const real = new Set(tl.scenes.filter((x) => x.media.real && x.media.image).map((x) => x.media.image!));
  /** direct (crossOrigin anonymous) first; if the host sends no CORS headers, the same picture through our own domain (allow-listed hosts only) so the canvas never taints */
  const viaProxy = (u: string) => (/^https:\/\/(upload\.wikimedia\.org|photos\.hotelbeds\.com|[^/]*fbcdn\.net|[^/]*mapillary\.com|images\.unsplash\.com)\//.test(u) ? `/api/routes?action=img&u=${encodeURIComponent(u)}` : "");
  const loadReal = async (u: string) => (await tryLoad(u)) ?? (viaProxy(u) ? await tryLoad(viaProxy(u)) : null);
  /** photos: requested URL → a verified-CORS fallback photo → a drawn illustration. panoramas: requested URL → a curated genuine equirectangular panorama → an ordinary photo (flagged, drawn as a photo, never as a fake 360° ring). */
  A.panoOk = new Set();
  const loadImg = async (u: string) => {
    if (real.has(u)) { const got = await loadReal(u); A.images.set(u, got ?? illustration(u, false)); return; } // a real picture of THIS place: its own gradient/illustration if it fails, never unrelated stock
    if (isPano.has(u)) {
      { const c = await checkPanorama(u); if (c.ok) { const img = await tryLoad(c.url); if (img) { A.images.set(u, img); A.panoOk!.add(u); return; } } } // only the genuine panorama itself: no substitute 360°
      const ph = await tryLoad(SAFE_PHOTOS[hashStr(u) % SAFE_PHOTOS.length]); A.images.set(u, ph ?? illustration(u, false)); return;
    }
    let got = await loadReal(u); if (!got) { const alt = SAFE_PHOTOS[hashStr(u) % SAFE_PHOTOS.length]; if (alt !== u) got = await tryLoad(alt); } A.images.set(u, got ?? illustration(u, false));
  };
  const loadVid = (u: string) => new Promise<void>((res) => { const v = document.createElement("video"); v.crossOrigin = "anonymous"; v.muted = true; v.loop = true; v.playsInline = true; const done = (ok: boolean) => { A.videos.set(u, ok ? v : null); res(); }; v.oncanplay = () => done(true); v.onerror = () => done(false); setTimeout(() => done(false), timeoutMs); v.src = u; v.load(); });
  await Promise.all([...[...urls].map(loadImg), ...[...clips].map(loadVid)]); return A;
}

/** A drawn 360° "surroundings" panorama (2:1, wraps seamlessly) as a data URL, for viewers that need a URL. null when canvas is unavailable. */
export function panoramaDataUrl(seed: string): string | null { try { const c = illustration(seed, true); return c.getContext("2d") ? c.toDataURL("image/jpeg", 0.86) : null; } catch { return null; } }
/** True when the URL loads as a CORS-readable image (crossOrigin "anonymous", complete, naturalWidth > 0). Used before handing a picture to a canvas or a 360° viewer. */
export const probeImage = (url: string, ms = 9000): Promise<boolean> => new Promise((res) => { if (!url || typeof Image === "undefined") return res(false); const i = new Image(); i.crossOrigin = "anonymous"; let fin = false; const done = (ok: boolean) => { if (fin) return; fin = true; res(ok && i.complete && i.naturalWidth > 0); }; i.onload = () => done(true); i.onerror = () => done(false); setTimeout(() => done(false), ms); i.src = url; });

export const MAX_PANO_W = 4096; // WebGL-safe texture width on most phones and laptops
export interface PanoCheck { ok: boolean; url: string; w: number; h: number; resized: boolean }
/** Loads a candidate panorama with crossOrigin "anonymous" and accepts it only if it is a genuine equirectangular image (width ≈ 2 × height). Anything wider than 4096 px is resampled to 4096 × 2048 so the WebGL texture never fails. */
export const checkPanorama = (url: string, ms = 12000): Promise<PanoCheck> => new Promise((res) => {
  const bad: PanoCheck = { ok: false, url, w: 0, h: 0, resized: false }; if (!url || typeof Image === "undefined") return res(bad);
  const i = new Image(); i.crossOrigin = "anonymous"; let fin = false; const done = (r: PanoCheck) => { if (!fin) { fin = true; res(r); } };
  i.onerror = () => done(bad); setTimeout(() => done(bad), ms);
  i.onload = () => {
    const w = i.naturalWidth, h = i.naturalHeight; if (!(i.complete && w > 0 && h > 0)) return done(bad); if (Math.abs(w / h - 2) > 0.12 || w < 1024) return done({ ...bad, w, h }); // a flat photo, not a 360° capture
    if (w <= MAX_PANO_W) return done({ ok: true, url, w, h, resized: false });
    try { const c = document.createElement("canvas"); c.width = MAX_PANO_W; c.height = MAX_PANO_W / 2; const x = c.getContext("2d"); if (!x) throw new Error("no canvas"); x.drawImage(i, 0, 0, c.width, c.height); c.toBlob((b) => (b ? done({ ok: true, url: URL.createObjectURL(b), w: c.width, h: c.height, resized: true }) : done(bad)), "image/jpeg", 0.9); } catch { done(bad); }
  };
  i.src = url;
});
