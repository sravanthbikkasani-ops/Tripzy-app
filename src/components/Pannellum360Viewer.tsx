import { useCallback, useEffect, useRef, useState } from "react";
import { Glasses, Maximize2 } from "lucide-react";

export interface PanoItem { url: string; label: string; hotspots?: { label: string; yaw: number; pitch?: number }[]; credit?: string }
interface PnlmViewer { destroy(): void; getYaw(): number; getPitch(): number; getHfov(): number; setYaw(y: number, a?: boolean): void; setPitch(p: number, a?: boolean): void; lookAt(p: number, y: number, h?: number, a?: number | boolean): void; toggleFullscreen(): void; on(ev: string, cb: (e?: unknown) => void): void }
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

/**
 * Pannellum 360° viewer: drag with mouse or finger, device-orientation (gyro) on by default, fullscreen, hotspot pills along the bottom, and a Cardboard split view
 * (two synchronised copies side by side, one per eye; same image in both eyes, so no depth). A panorama that fails to load (CORS, 404) is skipped with a message.
 */
export default function Pannellum360Viewer({ panoramas, title = "360° view" }: { panoramas: PanoItem[]; title?: string }) {
  const [i, setI] = useState(0); const [vr, setVr] = useState(false); const [err, setErr] = useState(""); const [ready, setReady] = useState(false);
  const left = useRef<HTMLDivElement>(null); const right = useRef<HTMLDivElement>(null); const L = useRef<PnlmViewer | null>(null); const R = useRef<PnlmViewer | null>(null); const wrap = useRef<HTMLDivElement>(null);
  const cur = panoramas[Math.min(i, panoramas.length - 1)];
  const cfg = useCallback((p: PanoItem, onErr: (m: string) => void) => ({ type: "equirectangular", panorama: p.url, crossOrigin: "anonymous", autoLoad: true, orientationOnByDefault: true, showFullscreenCtrl: !vr, showZoomCtrl: !vr, compass: false, hfov: vr ? 85 : 100, mouseZoom: true, draggable: true, friction: 0.15, hotSpots: (p.hotspots || []).map((h) => ({ pitch: h.pitch ?? 0, yaw: h.yaw, type: "info", text: h.label })), strings: { loadingLabel: "Loading 360°…", loadButtonLabel: "Tap to load", genericWebGLError: "This device cannot show 360° (WebGL is unavailable).", webglError: "WebGL error", fileAccessError: "The panorama file could not be read.", malformedURLError: "Panorama address is invalid." }, onerror: onErr }), [vr]);
  useEffect(() => {
    let dead = false; setErr(""); setReady(false); let sync: ReturnType<typeof setInterval> | undefined;
    (async () => {
      try {
        const P = await loadPannellum(); if (dead || !left.current || !cur) return; const fail = (m: string) => { if (!dead) setErr(String(m || "This panorama could not be loaded.")); };
        L.current = P.viewer(left.current, cfg(cur, fail)); L.current.on("load", () => { if (!dead) setReady(true); }); L.current.on("error", (m) => fail(String(m)));
        if (vr && right.current) { R.current = P.viewer(right.current, { ...cfg(cur, fail), orientationOnByDefault: false, draggable: false, mouseZoom: false }); sync = setInterval(() => { try { if (L.current && R.current) { R.current.setYaw(L.current.getYaw(), false); R.current.setPitch(L.current.getPitch(), false); } } catch { /* mid-load */ } }, 40); }
      } catch (e) { if (!dead) setErr(e instanceof Error ? e.message : "360° viewer failed to start."); }
    })();
    return () => { dead = true; if (sync) clearInterval(sync); try { L.current?.destroy(); } catch { /* gone */ } try { R.current?.destroy(); } catch { /* gone */ } L.current = null; R.current = null; };
  }, [cur?.url, vr, cfg]); // eslint-disable-line react-hooks/exhaustive-deps
  const look = (yaw: number, pitch = 0) => { try { L.current?.lookAt(pitch, yaw, 90, 900); } catch { /* not ready */ } };
  const full = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void wrap.current?.requestFullscreen?.().catch(() => undefined); };
  if (!cur) return <div className="rounded-2xl bg-slate-100 p-6 text-sm text-slate-600">No 360° panorama is available for this place yet.</div>;
  return (
    <div ref={wrap} data-testid="pannellum-viewer" className="overflow-hidden rounded-2xl bg-slate-950 text-white">
      <div className="relative">
        <div className={`${vr ? "grid grid-cols-2 gap-1" : ""} h-[56vw] max-h-[460px] min-h-[240px] w-full`}>
          <div ref={left} className="h-full w-full" /> {vr && <div ref={right} className="h-full w-full" />}
        </div>
        <span className="pointer-events-none absolute right-3 top-3 flex items-center gap-1 rounded-full bg-slate-900/75 px-2.5 py-1 text-xs font-extrabold"><Badge360 size={15} />360°</span>
        {!ready && !err && <div className="absolute inset-0 flex items-center justify-center bg-slate-900/70 text-sm font-bold">Loading 360°…</div>}
        {err && <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900/90 p-4 text-center text-sm"><span>{err}</span>{panoramas.length > 1 && <button type="button" onClick={() => setI((i + 1) % panoramas.length)} className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-slate-900">Try another panorama</button>}</div>}
        <div className="absolute right-3 top-12 flex flex-col gap-2">
          <button type="button" onClick={() => setVr((v) => !v)} aria-pressed={vr} data-testid="vr-split" className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-extrabold ${vr ? "bg-white text-slate-900" : "bg-slate-900/75 text-white"}`}><Glasses size={14} />VR split</button>
          <button type="button" onClick={full} aria-label="Full screen" className="flex items-center gap-1 rounded-full bg-slate-900/75 px-3 py-1.5 text-xs font-extrabold"><Maximize2 size={14} />Full</button>
        </div>
        <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-1.5 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-8" data-testid="hotspot-pills">
          {panoramas.length > 1 && panoramas.map((p, k) => (<button key={p.url} type="button" onClick={() => setI(k)} aria-pressed={k === i} className={`rounded-full px-3 py-1 text-[11px] font-bold ${k === i ? "bg-white text-slate-900" : "bg-white/20 text-white"}`}>{p.label}</button>))}
          {(cur.hotspots || []).map((h) => (<button key={h.label + h.yaw} type="button" onClick={() => look(h.yaw, h.pitch)} className="rounded-full bg-sky-500/90 px-3 py-1 text-[11px] font-bold text-white">{h.label}</button>))}
        </div>
      </div>
      <div className="px-3 py-2 text-[11px] text-white/75">{title}: drag or tilt your phone to look around. {vr ? "Cardboard split view: same image in both eyes (no depth)." : ""} {cur.credit ? `· ${cur.credit}` : ""}</div>
    </div>
  );
}
