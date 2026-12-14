import { useEffect, useRef, useState } from "react";
import { LOCAL_MODELS } from "../data/sampleTripData";

const BACKUP_GLBS = [...LOCAL_MODELS];
/** Drag-to-rotate CSS 3D cube: the always-available fallback when WebGL / model-viewer / the .glb is unavailable. No WebGL, no network needed. */
function Cube({ photo }: { photo?: string }) {
  const [rot, setRot] = useState({ x: -18, y: 30 }); const drag = useRef<{ x: number; y: number } | null>(null); const auto = useRef(true);
  useEffect(() => { const h = setInterval(() => { if (auto.current) setRot((r) => ({ ...r, y: r.y + 0.8 })); }, 30); return () => clearInterval(h); }, []);
  const faces = ["translateZ(70px)", "rotateY(90deg) translateZ(70px)", "rotateY(180deg) translateZ(70px)", "rotateY(-90deg) translateZ(70px)", "rotateX(90deg) translateZ(70px)", "rotateX(-90deg) translateZ(70px)"];
  const bg = photo ? `url(${photo}) center/cover` : "linear-gradient(135deg,#2563eb,#7c3aed)";
  return (
    <div data-testid="ar-fallback" className="flex h-[260px] touch-none select-none items-center justify-center bg-gradient-to-b from-slate-100 to-slate-200" style={{ perspective: 600 }}
      onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY }; auto.current = false; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); }}
      onPointerMove={(e) => { if (!drag.current) return; const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y; drag.current = { x: e.clientX, y: e.clientY }; setRot((r) => ({ x: Math.max(-80, Math.min(80, r.x - dy * 0.6)), y: r.y + dx * 0.6 })); }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <div style={{ width: 140, height: 140, position: "relative", transformStyle: "preserve-3d", transform: `rotateX(${rot.x}deg) rotateY(${rot.y}deg)` }}>
        {faces.map((t, i) => <div key={i} style={{ position: "absolute", inset: 0, transform: t, background: bg, border: "2px solid rgba(255,255,255,.8)", borderRadius: 10, boxShadow: "inset 0 0 40px rgba(15,23,42,.25)", opacity: 0.96 }} />)}
      </div>
    </div>
  );
}

/**
 * Mobile AR with Google's <model-viewer>: WebXR on Android Chrome, Scene Viewer as the Android fallback, Quick Look on iPhone (needs the .usdz).
 * Never a dead screen: if the .glb fails, the next backup model is tried; if the viewer or WebGL is unavailable, a draggable 3D cube takes over, with plain guidance either way.
 */
export default function ARTripViewer({ glb, usdz, poster, title = "3D model" }: { glb: string; usdz?: string; poster?: string; title?: string }) {
  const models = [...new Set([glb, ...BACKUP_GLBS].filter(Boolean))]; const [mi, setMi] = useState(0);
  const [loaded, setLoaded] = useState(false); const [canAr, setCanAr] = useState(false); const [dead, setDead] = useState(false); const [ready, setReady] = useState(false); const [arMsg, setArMsg] = useState(""); const ref = useRef<HTMLElement | null>(null);
  useEffect(() => { let off = false; import("@google/model-viewer").then(() => { if (!off) setLoaded(true); }).catch(() => { if (!off) setDead(true); }); return () => { off = true; }; }, []);
  useEffect(() => {
    const el = ref.current as (HTMLElement & { canActivateAR?: boolean }) | null; if (!el || !loaded) return undefined; setReady(false);
    const onLoad = () => { setReady(true); setCanAr(!!el.canActivateAR); }; const onErr = () => { if (mi + 1 < models.length) setMi(mi + 1); else setDead(true); };
    el.addEventListener("load", onLoad); el.addEventListener("error", onErr); const onAr = (e: Event) => { setCanAr(!!el.canActivateAR); if ((e as CustomEvent<{ status?: string }>).detail?.status === "failed") setArMsg("AR could not start on this device or browser. You can still rotate and zoom the 3D model."); }; el.addEventListener("ar-status", onAr);
    const h = setTimeout(() => { if (!el.hasAttribute("data-ok")) { /* still loading after 15 s: try the next model */ if (mi + 1 < models.length) setMi(mi + 1); else setDead(true); } }, 15000);
    const mark = () => { el.setAttribute("data-ok", "1"); clearTimeout(h); }; el.addEventListener("load", mark);
    return () => { clearTimeout(h); el.removeEventListener("load", onLoad); el.removeEventListener("error", onErr); el.removeEventListener("load", mark); el.removeEventListener("ar-status", onAr); };
  }, [loaded, mi]); // eslint-disable-line react-hooks/exhaustive-deps
  const mobile = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
  return (
    <div data-testid="ar-viewer" className="overflow-hidden rounded-2xl bg-gradient-to-b from-slate-100 to-slate-200">
      {dead ? <Cube photo={poster} /> : !loaded ? <div className="flex h-72 items-center justify-center text-sm font-bold text-slate-600">Loading 3D…</div> : (
        <model-viewer key={models[mi]} ref={ref as never} src={models[mi]} ios-src={usdz} poster={poster} alt={title} ar ar-modes="webxr scene-viewer quick-look" ar-scale="auto" camera-controls auto-rotate shadow-intensity="1" touch-action="pan-y" style={{ width: "100%", height: "min(60vw, 380px)", minHeight: 260, background: "transparent" }}>
          <button slot="ar-button" type="button" className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-blue-700 px-5 py-2.5 text-sm font-extrabold text-white shadow-lg">View in your space (AR)</button>
        </model-viewer>
      )}
      <div className="px-3 py-2 text-[11px] text-slate-700" data-testid="ar-guide">
        {arMsg ? arMsg : dead ? "3D could not start on this device (no WebGL or the model is unreachable), so a simple 3D cube is shown: drag to rotate." : ready && (canAr || mobile) ? "Tap “View in your space (AR)” to place the model in your room (Android: WebXR / Scene Viewer, iPhone: Quick Look). Move your phone slowly so it can find the floor." : "Drag to rotate, pinch or scroll to zoom. AR needs a phone with ARCore (Android) or ARKit (iPhone): open this page there."}
      </div>
    </div>
  );
}
