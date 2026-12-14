import { useEffect, useRef, useState } from "react";

/**
 * Mobile AR with Google's <model-viewer>: WebXR on Android Chrome, Scene Viewer as the Android fallback, Quick Look on iPhone (needs the .usdz).
 * On a desktop, or a phone without AR, the same element is a rotatable 3D model and a plain note says where AR works.
 */
export default function ARTripViewer({ glb, usdz, poster, title = "3D model" }: { glb: string; usdz?: string; poster?: string; title?: string }) {
  const [loaded, setLoaded] = useState(false); const [canAr, setCanAr] = useState(false); const [fail, setFail] = useState(""); const ref = useRef<HTMLElement | null>(null);
  useEffect(() => { let dead = false; import("@google/model-viewer").then(() => { if (!dead) setLoaded(true); }).catch(() => { if (!dead) setFail("The 3D viewer could not be loaded."); }); return () => { dead = true; }; }, []);
  useEffect(() => {
    const el = ref.current as (HTMLElement & { canActivateAR?: boolean }) | null; if (!el || !loaded) return undefined;
    const onLoad = () => setCanAr(!!el.canActivateAR); const onErr = () => setFail("This 3D model failed to load (the file may be unreachable)."); el.addEventListener("load", onLoad); el.addEventListener("error", onErr); el.addEventListener("ar-status", onLoad);
    const h = setTimeout(onLoad, 1500); return () => { clearTimeout(h); el.removeEventListener("load", onLoad); el.removeEventListener("error", onErr); el.removeEventListener("ar-status", onLoad); };
  }, [loaded, glb]);
  const mobile = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
  return (
    <div data-testid="ar-viewer" className="overflow-hidden rounded-2xl bg-gradient-to-b from-slate-100 to-slate-200">
      {fail ? <div role="alert" className="p-6 text-sm text-slate-700">{fail}</div> : !loaded ? <div className="flex h-72 items-center justify-center text-sm font-bold text-slate-600">Loading 3D…</div> : (
        <model-viewer ref={ref as never} src={glb} ios-src={usdz} poster={poster} alt={title} ar ar-modes="webxr scene-viewer quick-look" ar-scale="auto" camera-controls auto-rotate shadow-intensity="1" touch-action="pan-y" style={{ width: "100%", height: "min(60vw, 380px)", minHeight: 260, background: "transparent" }}>
          <button slot="ar-button" type="button" className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-blue-700 px-5 py-2.5 text-sm font-extrabold text-white shadow-lg">View in your space (AR)</button>
        </model-viewer>
      )}
      <div className="px-3 py-2 text-[11px] text-slate-700">{canAr || mobile ? "Tap “View in your space” to place the model in your room (Android: WebXR / Scene Viewer, iPhone: Quick Look)." : "AR works on phones with ARCore or ARKit. On this screen you can drag to rotate the 3D model; open this page on your phone for AR."} <span className="text-slate-500">Demo model: replace with your landmark’s .glb.</span></div>
    </div>
  );
}
