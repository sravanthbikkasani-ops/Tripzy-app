import { useCallback, useEffect, useRef, useState } from "react";
import { Glasses, Maximize2 } from "lucide-react";
import { checkPanorama } from "../utils/filmRenderer";

export interface PanoItem { url: string; label: string; hotspots?: { label: string; yaw: number; pitch?: number }[]; credit?: string; /** property = this hotel / landmark's own tour; outdoor = surroundings / road capture of the area; sample = generic equirectangular scenery that is NOT this place */ kind?: "property" | "outdoor" | "sample" }
interface PnlmViewer { destroy(): void; getYaw(): number; getPitch(): number; lookAt(p: number, y: number, h?: number, a?: number | boolean): void; on(ev: string, cb: (e?: unknown) => void): void; setYaw(y: number, a?: boolean): void; setPitch(p: number, a?: boolean): void }
interface PnlmGlobal { viewer(el: HTMLElement, cfg: unknown): PnlmViewer }
const gl = () => (window as unknown as { pannellum?: PnlmGlobal }).pannellum;
let loader: Promise<PnlmGlobal> | null = null;
async function loadPannellum(): Promise<PnlmGlobal> {
  const g0 = gl(); if (g0) return g0;
  if (!loader) { loader = (async () => { await import("pannellum/build/pannellum.css"); // @ts-expect-error pannellum ships no typings; it registers window.pannellum
    await import("pannellum/build/pannellum.js"); const g1 = gl(); if (!g1) throw new Error("360° viewer failed to initialise"); return g1; })(); loader.catch(() => { loader = null; }); }
  return loader;
}
export const Badge360 = ({ size = 16 }: { size?: number }) => (<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2" /><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-25 12 12)" /></svg>);
const KIND_NOTE: Record<string, string> = { property: "360° tour of this property.", outdoor: "Outdoor / surroundings 360° of the area (no interior 360° tour is available).", sample: "Sample 360° scenery. It is NOT this place; no 360° capture of it was found." };

/**
 * Pannellum viewer with a strict priority chain, never a fake 360°:
 *  1. a genuine equirectangular tour of the property / landmark itself,
 *  2. a genuine outdoor / surroundings equirectangular panorama,
 *  3. otherwise ordinary photos, clearly labelled "not a 360° capture".
 * Candidates are accepted only if width ≈ 2 × height, CORS-readable (crossOrigin anonymous, complete, naturalWidth > 0), and are resampled to ≤ 4096 px wide for WebGL.
 * Drag, zoom, gyro, auto-pan, fullscreen, hotspots and a Cardboard split view (same image per eye, no depth).
 */
export default function Pannellum360Viewer({ panoramas, photos = [], title = "360° view" }: { panoramas: PanoItem[]; photos?: string[]; title?: string }) {
  const [good, setGood] = useState<(PanoItem & { src: string })[] | null>(null); const [i, setI] = useState(0); const [vr, setVr] = useState(false); const [err, setErr] = useState(""); const [ready, setReady] = useState(false); const [ph, setPh] = useState(0); const [phBad, setPhBad] = useState<Record<string, boolean>>({});
  const left = useRef<HTMLDivElement>(null); const right = useRef<HTMLDivElement>(null); const L = useRef<PnlmViewer | null>(null); const R = useRef<PnlmViewer | null>(null); const wrap = useRef<HTMLDivElement>(null);
  const key = panoramas.map((p) => p.url).join("|");
  useEffect(() => {
    let dead = false; setGood(null); setI(0); const urls: string[] = [];
    (async () => {
      const order = { property: 0, outdoor: 1, sample: 2 } as const; const sorted = [...panoramas].slice(0, 8).sort((a, b) => order[a.kind ?? "outdoor"] - order[b.kind ?? "outdoor"]);
      const checks = await Promise.all(sorted.map((p) => checkPanorama(p.url).then((c) => ({ p, c }))));
      const ok = checks.filter((x) => x.c.ok).map((x) => { if (x.c.resized) urls.push(x.c.url); return { ...x.p, src: x.c.url }; }); if (!dead) setGood(ok);
    })();
    return () => { dead = true; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = good?.[Math.min(i, (good?.length || 1) - 1)];
  const cfg = useCallback((p: PanoItem & { src: string }, onErr: (m: string) => void) => ({ type: "equirectangular", panorama: p.src, crossOrigin: "anonymous", autoLoad: true, autoRotate: -4, autoRotateInactivityDelay: 5000, orientationOnByDefault: true, showFullscreenCtrl: !vr, showZoomCtrl: !vr, compass: false, hfov: vr ? 85 : 100, minHfov: 40, maxHfov: 120, mouseZoom: true, draggable: true, friction: 0.15, hotSpots: (p.hotspots || []).map((h) => ({ pitch: h.pitch ?? 0, yaw: h.yaw, type: "info", text: h.label })), strings: { loadingLabel: "Loading 360°…", loadButtonLabel: "Tap to load", genericWebGLError: "This device cannot show 360° (WebGL is unavailable).", webglError: "WebGL error", fileAccessError: "The panorama file could not be read.", malformedURLError: "Panorama address is invalid." }, onerror: onErr }), [vr]);
  useEffect(() => {
    if (!cur) return undefined; let dead = false; setErr(""); setReady(false); let sync: ReturnType<typeof setInterval> | undefined;
    (async () => {
      try {
        const P = await loadPannellum(); if (dead || !left.current) return; const fail = (m: string) => { if (!dead) setErr(String(m || "This panorama could not be loaded.")); };
        L.current = P.viewer(left.current, cfg(cur, fail)); L.current.on("load", () => { if (!dead) setReady(true); }); L.current.on("error", (m) => fail(String(m)));
        if (vr && right.current) { R.current = P.viewer(right.current, { ...cfg(cur, fail), orientationOnByDefault: false, autoRotate: 0, draggable: false, mouseZoom: false }); sync = setInterval(() => { try { if (L.current && R.current) { R.current.setYaw(L.current.getYaw(), false); R.current.setPitch(L.current.getPitch(), false); } } catch { /* mid-load */ } }, 40); }
      } catch (e) { if (!dead) setErr(e instanceof Error ? e.message : "360° viewer failed to start."); }
    })();
    return () => { dead = true; if (sync) clearInterval(sync); try { L.current?.destroy(); } catch { /* gone */ } try { R.current?.destroy(); } catch { /* gone */ } L.current = null; R.current = null; };
  }, [cur?.src, vr, cfg]); // eslint-disable-line react-hooks/exhaustive-deps
  const look = (yaw: number, pitch = 0) => { try { L.current?.lookAt(pitch, yaw, 90, 900); } catch { /* not ready */ } };
  const full = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void wrap.current?.requestFullscreen?.().catch(() => undefined); };

  if (good === null) return <div data-testid="pannellum-viewer" className="flex h-[56vw] max-h-[460px] min-h-[240px] items-center justify-center rounded-2xl bg-gradient-to-br from-slate-800 to-blue-900 text-sm font-bold text-white">Looking for a real 360° capture…</div>;
  if (!good.length) { // priority 3: honest photo fallback, never dressed up as 360°
    const pics = photos.filter((u) => !phBad[u]); const shown = pics[Math.min(ph, pics.length - 1)];
    return (
      <div data-testid="pano-photo-fallback" className="overflow-hidden rounded-2xl bg-slate-100">
        <div className="relative h-[56vw] max-h-[460px] min-h-[240px] w-full bg-gradient-to-br from-slate-200 to-slate-300">
          {shown ? <img src={shown} alt={title} onError={() => setPhBad((b) => ({ ...b, [shown]: true }))} className="absolute inset-0 h-full w-full object-cover" /> : <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm font-semibold text-slate-600">No photo is available here yet.</div>}
          <span className="absolute left-3 top-3 rounded-full bg-slate-900/80 px-3 py-1 text-[11px] font-extrabold text-white">PHOTO · not a 360° capture</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 text-[11px] text-slate-700">{pics.length > 1 && pics.map((u, k) => <button key={u} type="button" onClick={() => setPh(k)} aria-label={`Photo ${k + 1}`} className={`h-2.5 w-2.5 rounded-full ${k === ph ? "bg-blue-700" : "bg-slate-300"}`} />)}<span>No genuine 360° panorama (property or outdoor) was found for {title}, so ordinary photos are shown.</span></div>
      </div>
    );
  }
  return (
    <div ref={wrap} data-testid="pannellum-viewer" className="overflow-hidden rounded-2xl bg-slate-950 text-white">
      <div className="relative">
        <div className={`${vr ? "grid grid-cols-2 gap-1" : ""} h-[56vw] max-h-[460px] min-h-[240px] w-full`}>
          <div ref={left} className="h-full w-full bg-gradient-to-br from-slate-800 to-blue-900" /> {vr && <div ref={right} className="h-full w-full bg-gradient-to-br from-slate-800 to-blue-900" />}
        </div>
        {!ready && !err && <div className="absolute inset-0 flex items-center justify-center bg-slate-900/70 text-sm font-bold">Loading 360°…</div>}
        {err && <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900/90 p-4 text-center text-sm"><span>{err}</span>{good.length > 1 && <button type="button" onClick={() => setI((i + 1) % good.length)} className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-slate-900">Try another panorama</button>}</div>}
        <div className="absolute right-3 top-3 flex flex-col gap-2">
          <button type="button" onClick={() => setVr((v) => !v)} aria-pressed={vr} data-testid="vr-split" className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-extrabold ${vr ? "bg-white text-slate-900" : "bg-slate-900/75 text-white"}`}><Glasses size={14} />VR split</button>
          <button type="button" onClick={full} aria-label="Full screen" className="flex items-center gap-1 rounded-full bg-slate-900/75 px-3 py-1.5 text-xs font-extrabold"><Maximize2 size={14} />Full</button>
        </div>
        <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-1.5 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-8" data-testid="hotspot-pills">
          {good.length > 1 && good.map((p, k) => (<button key={p.src} type="button" onClick={() => setI(k)} aria-pressed={k === i} className={`rounded-full px-3 py-1 text-[11px] font-bold ${k === i ? "bg-white text-slate-900" : "bg-white/20 text-white"}`}>{p.label}</button>))}
          {(cur?.hotspots || []).map((h) => (<button key={h.label + h.yaw} type="button" onClick={() => look(h.yaw, h.pitch)} className="rounded-full bg-sky-500/90 px-3 py-1 text-[11px] font-bold text-white">{h.label}</button>))}
        </div>
      </div>
      <div className="px-3 py-2 text-[11px] text-white/80" data-testid="pano-note"><b>{KIND_NOTE[cur?.kind ?? "outdoor"]}</b> {title}: drag, pinch or tilt your phone to look around. {vr ? "VR split: the same image in both eyes (no depth). " : ""}{cur?.credit ? `· ${cur.credit}` : ""}</div>
    </div>
  );
}
