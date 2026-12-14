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
import type { Scene, Timeline } from "./videoDirector";

export type Img = HTMLImageElement | HTMLVideoElement | ImageBitmap | null;
export interface FilmAssets { images: Map<string, HTMLImageElement | null>; videos: Map<string, HTMLVideoElement | null> }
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
  const p = local / sc.duration; const imgs = (sc.media.images?.length ? sc.media.images : [sc.media.image || ""]).map((u) => A.images.get(u) || null); const k = Math.min(imgs.length - 1, Math.floor(p * imgs.length)); const lp = p * imgs.length - k;
  wash(ctx, W, H, "#1e3a8a", "#0ea5e9"); cover(ctx, imgs[k] || imgs.find(Boolean), 0, 0, W, H, 1.04 + 0.08 * lp, (lp - 0.5) * 0.4, 0);
  ctx.fillStyle = "rgba(2,6,23,.45)"; ctx.fillRect(0, 0, W, H);
  const a = ease(clamp(local / 1.2)); ctx.save(); ctx.globalAlpha = a; ctx.translate(0, (1 - a) * 24); ctx.fillStyle = "#fff"; ctx.font = `900 ${Math.round(H * 0.09)}px system-ui, sans-serif`; ctx.textAlign = "left";
  const pad = Math.round(W * 0.05); const words = sc.caption.title.split(" "); let line = "", y = H * 0.3; for (const w of words) { const tt = line ? `${line} ${w}` : w; if (ctx.measureText(tt).width > W * 0.8 && line) { ctx.fillText(line, pad, y); y += H * 0.1; line = w; } else line = tt; } ctx.fillText(line, pad, y); ctx.restore();
  ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = "#38bdf8"; ctx.fillRect(pad, H * 0.18, W * 0.08 * a, 6); ctx.restore();
}
function route3d(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets) {
  const p = ease(clamp(local / (sc.duration * 0.92))); const pts = (sc.media.points || []).filter((q) => q.lat != null && q.lng != null);
  wash(ctx, W, H, "#0b1224", "#1e3a8a"); const bg = A.images.get(sc.media.image || ""); if (bg) { ctx.globalAlpha = 0.18; cover(ctx, bg, 0, 0, W, H, 1.1); ctx.globalAlpha = 1; }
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
  // markers + arrival cards
  pts.forEach((q, i) => { const reached = p * (gp.length - 1) >= i - 0.001; const m = proj(gp[i].x, 0, gp[i].z); ctx.fillStyle = reached ? "#fff" : "rgba(255,255,255,.35)"; ctx.beginPath(); ctx.arc(m.x, m.y, 9, 0, 6.3); ctx.fill(); ctx.fillStyle = "#1d4ed8"; ctx.beginPath(); ctx.arc(m.x, m.y, 5, 0, 6.3); ctx.fill();
    if (reached) { const age = clamp((p * (gp.length - 1) - i) * 2.4); const lab = q.label.split("·").pop()!.trim().split(",")[0]; const txt = `${q.arrive ? `${q.arrive} · ` : ""}${lab}`; ctx.save(); ctx.globalAlpha = ease(age); ctx.font = "700 20px system-ui, sans-serif"; const tw = Math.min(360, ctx.measureText(txt).width + 28); const bx = Math.max(10, Math.min(W - tw - 10, m.x - tw / 2)), by = m.y - 54 - (1 - ease(age)) * 14; ctx.fillStyle = "rgba(255,255,255,.96)"; ctx.beginPath(); (ctx as any).roundRect?.(bx, by, tw, 34, 10); ctx.fill(); ctx.fillStyle = "#0f172a"; ctx.textAlign = "left"; ctx.fillText(fit(ctx, txt, tw - 22), bx + 12, by + 23); ctx.restore(); } });
}
function pano(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets) {
  const img = A.images.get(sc.media.image || ""); wash(ctx, W, H, "#0f172a", "#1e293b"); if (!img) return;
  const Wp = iw(img), Hp = ih(img); const fov = 100; const sw = (Wp * fov) / 360; const yaw = ((sc.media.yaw0 || 0) + (local / sc.duration) * 150 + 360) % 360; const sx = (yaw / 360) * Wp; const sh = Math.min(Hp, sw * (H / W)); const sy = Math.max(0, (Hp - sh) / 2 - Hp * 0.04);
  const draw = (x0: number, w0: number, dx: number, dw: number) => { if (w0 > 0) ctx.drawImage(img as any, x0, sy, w0, sh, dx, 0, dw, H); };
  if (sx + sw <= Wp) draw(sx, sw, 0, W); else { const w1 = Wp - sx; const d1 = (w1 / sw) * W; draw(sx, w1, 0, d1); draw(0, sw - w1, d1, W - d1); }
  // 360 badge, top-right
  ctx.save(); ctx.fillStyle = "rgba(15,23,42,.72)"; ctx.beginPath(); (ctx as any).roundRect?.(W - 150, 22, 128, 42, 21); ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(W - 120, 43, 6, 0, 6.3); ctx.stroke(); ctx.beginPath(); ctx.ellipse(W - 120, 43, 15, 6.5, -0.44, 0, 6.3); ctx.stroke(); ctx.fillStyle = "#fff"; ctx.font = "800 20px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillText("360°", W - 96, 50); ctx.restore();
}
function sight(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets, idx: number) {
  wash(ctx, W, H, "#1e3a8a", "#0ea5e9"); const clip = sc.media.videoClipUrl ? A.videos.get(sc.media.videoClipUrl) : null;
  if (clip && iw(clip)) { cover(ctx, clip, 0, 0, W, H, 1); return; }
  const img = A.images.get(sc.media.image || ""); const p = ease(local / sc.duration); const m = [[1, 1.14, -0.4, 0.4, 0.2, -0.2], [1.14, 1, 0.4, -0.4, -0.2, 0.2], [1.04, 1.16, 0.3, -0.3, -0.3, 0.3], [1.16, 1.03, -0.3, 0.3, 0.2, 0.0]][idx % 4];
  const L = (a: number, b: number) => a + (b - a) * p; cover(ctx, img, 0, 0, W, H, L(m[0], m[1]), L(m[2], m[3]), L(m[4], m[5]));
}
function ar3d(ctx: CanvasRenderingContext2D, sc: Scene, local: number, W: number, H: number, A: FilmAssets) {
  wash(ctx, W, H, "#111827", "#312e81"); const img = A.images.get(sc.media.image || ""); const cx = W * 0.5, cy = H * 0.44; const ang = (local / sc.duration) * Math.PI * 1.4 - 0.3; const cw = W * 0.3 * Math.abs(Math.cos(ang)) + W * 0.02, chh = H * 0.42;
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
  if (nx && left < 0.6) {
    offscreen = offscreen || document.createElement("canvas"); if (offscreen.width !== W) { offscreen.width = W; offscreen.height = H; } const o = offscreen.getContext("2d"); if (!o) return;
    paintInto(o, nx, idx + 1, 0, W, H, A); ctx.save(); ctx.globalAlpha = 1 - left / 0.6; ctx.drawImage(offscreen, 0, 0); ctx.restore();
  }
}
function paintInto(ctx: CanvasRenderingContext2D, s: Scene, i: number, local: number, W: number, H: number, A: FilmAssets) { switch (s.type) { case "title": title(ctx, s, local, W, H, A); break; case "route-3d": route3d(ctx, s, local, W, H, A); break; case "panorama-360": pano(ctx, s, local, W, H, A); break; case "ar-3d": ar3d(ctx, s, local, W, H, A); break; default: sight(ctx, s, local, W, H, A, i); } caption(ctx, s, local, W, H); }

/** Loads every picture / clip the timeline needs. A failed load stores null and the painters fall back to a gradient, so a bad URL never breaks the film. */
export async function loadFilmAssets(tl: Timeline, timeoutMs = 12_000): Promise<FilmAssets> {
  const A: FilmAssets = { images: new Map(), videos: new Map() }; const urls = new Set<string>(); const clips = new Set<string>();
  for (const s of tl.scenes) { if (s.media.image) urls.add(s.media.image); s.media.images?.forEach((u) => urls.add(u)); if (s.media.videoClipUrl) clips.add(s.media.videoClipUrl); }
  const loadImg = (u: string) => new Promise<void>((res) => { const i = new Image(); i.crossOrigin = "anonymous"; i.decoding = "async"; const done = (ok: boolean) => { A.images.set(u, ok ? i : null); res(); }; i.onload = () => done(true); i.onerror = () => done(false); setTimeout(() => done(false), timeoutMs); i.src = u; });
  const loadVid = (u: string) => new Promise<void>((res) => { const v = document.createElement("video"); v.crossOrigin = "anonymous"; v.muted = true; v.loop = true; v.playsInline = true; const done = (ok: boolean) => { A.videos.set(u, ok ? v : null); res(); }; v.oncanplay = () => done(true); v.onerror = () => done(false); setTimeout(() => done(false), timeoutMs); v.src = u; v.load(); });
  await Promise.all([...[...urls].map(loadImg), ...[...clips].map(loadVid)]); return A;
}
