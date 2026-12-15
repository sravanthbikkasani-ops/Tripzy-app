import { Suspense, lazy, useEffect, useState } from "react";
import { Box, Clapperboard, Map as MapIcon, Smartphone } from "lucide-react";
import type { DirectorInput } from "../utils/videoDirector";
import { fetchHotelPhotos, fetchMedia, toPanoItems, withHotelPhotos, withMedia, type MediaBundle, type MediaItemLite } from "../utils/mediaClient";
import { modelFor } from "../data/sampleTripData";
const Badge360 = ({ size = 16 }: { size?: number }) => (<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2" /><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-25 12 12)" /></svg>);

const AITripTrailer = lazy(() => import("./AITripTrailer"));
const Pannellum360Viewer = lazy(() => import("./Pannellum360Viewer"));
const MapLibre3DFlyover = lazy(() => import("./MapLibre3DFlyover"));
const ARTripViewer = lazy(() => import("./ARTripViewer"));
export type PreviewTab = "film" | "vr" | "route" | "ar";
const TABS: [PreviewTab, string, typeof Box][] = [["film", "AI Film", Clapperboard], ["vr", "360° VR", Box], ["route", "3D Route", MapIcon], ["ar", "Mobile AR", Smartphone]];

/**
 * Pre-booking immersive preview, shown once on the Confirm screen above the packing and safety details: AI Film · 360° VR · 3D Route Flyover · Mobile AR.
 * Nothing heavy loads until its tab is opened (maplibre, pannellum, model-viewer and the film engine are separate chunks).
 */
export default function TripImmersivePreview({ trip, resolve, onStudio, initialTab = "film", media: mediaIn }: { trip: DirectorInput; resolve?: (q: string) => Promise<{ lat: number; lng: number } | null>; onStudio?: () => void; initialTab?: PreviewTab; media?: MediaBundle }) {
  const [tab, setTab] = useState<PreviewTab>(initialTab); const [open, setOpen] = useState(false); const [media, setMedia] = useState<MediaBundle | null>(mediaIn ?? null); const dn = trip.destination.split(",")[0];
  useEffect(() => { if (!open || media) return undefined; const ac = new AbortController(); void fetchMedia(dn, ac.signal).then(setMedia); return () => ac.abort(); }, [open, dn, media]);
  const [hp, setHp] = useState<MediaItemLite[]>([]); const hName = trip.hotel?.name || ""; const hasOwn = !!trip.hotel?.photos?.length;
  useEffect(() => { if (!open || hasOwn || !hName) return undefined; const ac = new AbortController(); void fetchHotelPhotos(hName, dn, ac.signal).then(setHp); return () => ac.abort(); }, [open, hasOwn, hName, dn]);
  const enriched = withHotelPhotos(media ? withMedia(trip, media) : trip, hp);
  return (
    <section data-testid="immersive-preview" aria-label="Try your trip before you book" className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,.05),0_12px_28px_-16px_rgba(15,23,42,.28)]">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700"><Badge360 size={18} /></span>
        <div className="min-w-0 flex-1"><div className="text-sm font-extrabold text-slate-900">Try your trip before you book</div><div className="text-xs text-slate-600">Watch the film, look around in 360°, fly the route in 3D, or place a model in your room.</div></div>
        {!open && <button type="button" onClick={() => setOpen(true)} data-testid="immersive-open" className="rounded-full bg-blue-700 px-4 py-2 text-xs font-extrabold text-white">▶ Open preview</button>}
      </div>
      {open && (<div className="px-3 pb-3">
        <div role="tablist" aria-label="Preview modes" className="mb-2 flex flex-wrap gap-1.5">{TABS.map(([k, label, I]) => (<button key={k} role="tab" type="button" aria-selected={tab === k} data-testid={`tab-${k}`} onClick={() => setTab(k)} className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-extrabold ${tab === k ? "bg-blue-700 text-white" : "border border-slate-200 bg-white text-slate-800"}`}><I size={14} />{label}</button>))}</div>
        <Suspense fallback={<div className="flex aspect-video items-center justify-center rounded-2xl bg-slate-100 text-sm font-bold text-slate-600">Loading…</div>}>
          {tab === "film" && <AITripTrailer trip={enriched} resolve={resolve} />}
          {tab === "vr" && (media ? <Pannellum360Viewer panoramas={toPanoItems(media, trip.hotel?.panorama)} photos={enriched.assets.photos} title={`${dn} in 360°`} /> : <div className="flex aspect-video items-center justify-center rounded-2xl bg-slate-100 text-sm font-bold text-slate-600">Finding 360° views of {dn}…</div>)}
          {tab === "route" && <MapLibre3DFlyover points={trip.points} resolve={resolve} />}
          {tab === "ar" && <ARTripViewer glb={trip.assets.glb || modelFor(dn)} usdz={trip.assets.usdz} title={`${dn} 3D`} />}
        </Suspense>
        {media && tab !== "route" && <div className="mt-1.5 text-[10px] text-slate-500" data-testid="media-note">{media.note}</div>}
        {onStudio && <div className="mt-2"><button type="button" onClick={onStudio} data-testid="open-studio" className="rounded-full border border-blue-700 bg-white px-3.5 py-2 text-xs font-extrabold text-blue-800">Open Tripzy Studio · HD export, narration & AR</button></div>}
      </div>)}
    </section>
  );
}
