import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { fetchMedia, toPanoItems, type MediaBundle } from "../utils/mediaClient";
import Pannellum360Viewer from "./Pannellum360Viewer";
import ARTripViewer from "./ARTripViewer";
import { modelFor, MODEL_USDZ } from "../data/sampleTripData";

/**
 * Full-screen "Try it before you go" for one destination or stay: genuine 360° (property tour → outdoor panorama → labelled photos) and Mobile AR.
 * Replaces the old photo-ring: unrelated flat photos are never stitched into a fake 360°.
 */
export default function DestinationImmersive({ title, photos = [], panorama, onClose }: { title: string; photos?: string[]; labels?: string[]; panorama?: string; onClose: () => void }) {
  const [tab, setTab] = useState<"vr" | "ar">("vr"); const [media, setMedia] = useState<MediaBundle | null>(null); const city = title.split(",")[0];
  useEffect(() => { let off = false; void fetchMedia(city).then((m) => { if (!off) setMedia(m); }); return () => { off = true; }; }, [city]);
  const pics = [...new Set([...photos, ...(media?.photos.map((p) => p.url) ?? [])])].slice(0, 12);
  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto bg-white p-3" role="dialog" aria-label={`${title} in 360, AR and VR`} data-testid="destination-immersive">
      <div className="mx-auto max-w-3xl space-y-3">
        <div className="flex items-center justify-between gap-2"><div className="text-lg font-extrabold text-slate-900">{title}</div><button type="button" onClick={onClose} aria-label="Close" className="rounded-full border border-slate-300 p-2 text-slate-700"><X size={18} /></button></div>
        <div role="tablist" className="flex gap-1.5">{([["vr", "360° VR"], ["ar", "Mobile AR"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} data-testid={`imm-tab-${k}`} type="button" onClick={() => setTab(k)} className={`rounded-full px-4 py-2 text-xs font-extrabold ${tab === k ? "bg-blue-700 text-white" : "border border-slate-200 bg-white text-slate-800"}`}>{l}</button>)}</div>
        {tab === "vr" && (media ? <Pannellum360Viewer panoramas={toPanoItems(media, panorama)} photos={pics} title={`${city} in 360°`} /> : <div className="flex h-60 items-center justify-center rounded-2xl bg-slate-100 text-sm font-bold text-slate-600">Looking for a real 360° capture of {city}…</div>)}
        {tab === "ar" && <ARTripViewer glb={modelFor(title)} usdz={MODEL_USDZ} poster={pics[0]} title={`${city} 3D`} />}
      </div>
    </div>
  );
}
