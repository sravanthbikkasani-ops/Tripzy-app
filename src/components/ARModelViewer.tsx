import { useEffect, useRef, useState } from "react";
import { Box, Smartphone } from "lucide-react";

let mvLoad: Promise<unknown> | null = null;
/** Registers the <model-viewer> custom element once (lazy: ~1 MB, only needed when an AR card is opened). */
export function loadModelViewer(): Promise<unknown> {
  if (typeof customElements !== "undefined" && customElements.get("model-viewer")) return Promise.resolve();
  if (!mvLoad) { mvLoad = import("@google/model-viewer"); mvLoad.catch(() => { mvLoad = null; }); }
  return mvLoad;
}

interface Props {
  src: string;
  iosSrc?: string;
  alt: string;
  /** "fixed" = true 1:1 size in AR (bag fit check); "auto" lets the user resize (miniatures) */
  arScale: "fixed" | "auto";
  height?: number;
  autoRotate?: boolean;
}
/** .glb → Android Scene Viewer / WebXR; iOS AR Quick Look gets the USDZ (model-viewer generates one from the glb when iosSrc is omitted). */
export default function ARModelViewer({ src, iosSrc, alt, arScale, height = 280, autoRotate }: Props) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => { let on = true; loadModelViewer().then(() => on && setReady(true)).catch(() => on && setFailed("3D viewer couldn't load. Check your connection.")); return () => { on = false; }; }, []);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const onErr = () => setFailed("This 3D model couldn't be loaded.");
    el.addEventListener("error", onErr); return () => el.removeEventListener("error", onErr);
  }, [ready]);
  if (failed) return <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{failed}</div>;
  if (!ready) return <div className="flex items-center justify-center rounded-xl bg-slate-100 text-sm text-slate-500" style={{ height }}><Box size={18} className="mr-2 animate-pulse" />Loading 3D…</div>;
  return (
    <model-viewer ref={ref as never} src={src} ios-src={iosSrc} alt={alt} ar ar-modes="webxr scene-viewer quick-look" ar-scale={arScale} ar-placement="floor" camera-controls auto-rotate={autoRotate ? "" : undefined}
      shadow-intensity="0.8" touch-action="pan-y" interaction-prompt="auto" style={{ width: "100%", height, background: "linear-gradient(180deg,#eef2ff,#f8fafc)", borderRadius: 16 }}>
      <button slot="ar-button" type="button" className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-blue-700 px-4 py-2 text-sm font-bold text-white shadow-lg"><Smartphone size={16} />View in your space</button>
    </model-viewer>
  );
}
