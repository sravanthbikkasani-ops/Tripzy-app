import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import SafeImg from "./SafeImg";
import MapCredits from "./MapCredits";
import { Badge360 } from "./Pannellum360Viewer";
import { api, proxiedImage } from "../services/api";
import { checkPanorama } from "../utils/filmRenderer";
import { fetchHotelPhotos, fetchMedia } from "../utils/mediaClient";
import { GROUP_LABEL, fromHotelPhotos, fromUrls, googlePanoLink, groupPhotos, type GalleryPhoto, type PhotoGroup, type PhotoSource } from "../utils/stayMedia";
import type { HotelPhoto } from "../shared/types/tripPlan";

const Viewer = lazy(() => import("./Pannellum360Viewer"));
export interface StayMediaProps { name: string; city: string; lat?: number; lng?: number; photos?: HotelPhoto[]; geocode?: (q: string) => Promise<{ lat: number; lng: number } | null>; onClose: () => void }
interface PanoState { url: string; credit: string; page?: string }

/**
 * "360° & Photos". Everything here runs only AFTER the click that opens it:
 *   1. nearest real 360° capture within 75 m (Mapillary, is_pano=true, cached for good on the server) -> interactive viewer;
 *   2. otherwise a clean gallery of REAL photos (Room / Exterior & Lobby / Dining) shown at their own aspect ratio, never warped or stitched,
 *      plus a link to the exterior in Google Street View.
 */
export function StayMediaModal({ name, city, lat, lng, photos = [], geocode, onClose }: StayMediaProps) {
  const [busy, setBusy] = useState(true); const [pano, setPano] = useState<PanoState | null>(null); const [note, setNote] = useState(""); const [ll, setLl] = useState<{ lat: number; lng: number } | null>(Number.isFinite(lat) && Number.isFinite(lng) ? { lat: lat as number, lng: lng as number } : null);
  const [gallery, setGallery] = useState<GalleryPhoto[]>(() => fromHotelPhotos(photos)); const [src, setSrc] = useState<PhotoSource>(photos.length ? "hotel" : "none"); const [tab, setTab] = useState<PhotoGroup>("exterior"); const [idx, setIdx] = useState(0);
  useEffect(() => {
    const ac = new AbortController(); let live = true;
    (async () => {
      let at = ll; if (!at && geocode) { try { at = await geocode(`${name}, ${city}`); } catch { at = null; } if (live && at) setLl(at); }
      const street = at ? api.street(at.lat, at.lng, ac.signal).catch(() => null) : Promise.resolve(null);
      let pics = fromHotelPhotos(photos); let source: PhotoSource = pics.length ? "hotel" : "none";
      if (!pics.length) { const w = await fetchHotelPhotos(name, city, ac.signal).catch(() => []); if (w.length) { pics = fromUrls(w); source = "hotel"; } }
      if (!pics.length) { const m = await fetchMedia(city, ac.signal).catch(() => null); const real = (m?.photos || []).filter((p) => p.source === "wikimedia"); if (real.length) { pics = fromUrls(real.slice(0, 8), "exterior"); source = "destination"; } else if (m?.hotel_photos?.length) { pics = fromUrls(m.hotel_photos.slice(0, 6), "room"); source = "representative"; } }
      const s = await street; let p: PanoState | null = null;
      if (s?.pano) { for (const cand of [s.pano.url, proxiedImage(s.pano.url)]) { const c = await checkPanorama(cand); if (c.ok) { p = { url: c.url, credit: "Imagery via Mapillary (CC BY-SA 4.0)", page: s.pano.page }; break; } } }
      if (!live) return; setPano(p); setGallery(pics); setSrc(pics.length ? source : "none"); const g = groupPhotos(pics); setTab((["exterior", "room", "dining"] as PhotoGroup[]).find((k) => g[k].length) || "exterior");
      setNote(p ? "Real 360° capture within 75 m of this place." : s ? "No real 360° capture here, so you're seeing real photos instead." : "Street-level imagery isn't available right now, so you're seeing real photos instead."); setBusy(false);
    })();
    return () => { live = false; ac.abort(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => groupPhotos(gallery), [gallery]); const tabs = (["room", "exterior", "dining"] as PhotoGroup[]).filter((k) => groups[k].length); const list = groups[tab] || []; const cur = list[Math.min(idx, Math.max(0, list.length - 1))];
  const srcNote = src === "hotel" ? "Photos of this property." : src === "destination" ? "No photos of this exact property are available: showing real photos of the destination." : src === "representative" ? "No photos of this exact property are available: these are representative hotel photos, not this property." : "";
  return (
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-white" role="dialog" aria-modal="true" aria-label={`${name}: 360° and photos`} data-testid="stay-media">
      <div className="mx-auto max-w-3xl space-y-3 p-4">
        <div className="flex items-center justify-between gap-2"><div className="min-w-0"><div className="truncate text-base font-extrabold text-slate-900">{name}</div><div className="text-xs text-slate-600">{city} · 360° &amp; Photos</div></div>
          <button type="button" onClick={onClose} aria-label="Close" data-testid="stay-media-close" className="rounded-full bg-slate-100 p-2 text-slate-800"><X size={18} /></button></div>
        {busy && <p className="rounded-xl bg-slate-100 p-3 text-sm font-semibold text-slate-700" data-testid="stay-media-busy">Looking for a real 360° view and photos…</p>}
        {!busy && pano && <div data-testid="stay-pano"><Suspense fallback={<div className="h-64 rounded-xl bg-slate-100" />}><Viewer panoramas={[{ url: pano.url, label: "Street-level 360°", kind: "outdoor", credit: pano.credit }]} title={`${name} · 360°`} /></Suspense>
          <p className="mt-1 text-[11px] text-slate-600">{pano.credit}{pano.page && <> · <a href={pano.page} target="_blank" rel="noreferrer" className="font-bold text-blue-800 underline">open on Mapillary</a></>}</p></div>}
        {!busy && <p className="text-xs font-semibold text-slate-700" data-testid="stay-media-note">{note}</p>}
        {!busy && cur && <div data-testid="stay-gallery">
          <div className="mb-2 flex flex-wrap gap-1.5" role="tablist">{tabs.map((k) => (<button key={k} type="button" role="tab" aria-selected={tab === k} data-testid={`tab-${k}`} onClick={() => { setTab(k); setIdx(0); }} className={`rounded-full px-3 py-1.5 text-xs font-extrabold ${tab === k ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-800"}`}>{GROUP_LABEL[k]} ({groups[k].length})</button>))}</div>
          <div className="relative overflow-hidden rounded-2xl bg-slate-100"><SafeImg key={cur.url} src={cur.url} fallbacks={cur.fallbacks} alt={cur.caption || `${name} photo`} referrerPolicy="no-referrer" className="mx-auto block max-h-[60vh] w-full object-contain" fallbackClass="h-56" />
            {list.length > 1 && <><button type="button" aria-label="Previous photo" onClick={() => setIdx((idx - 1 + list.length) % list.length)} className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-slate-900"><ChevronLeft size={18} /></button><button type="button" aria-label="Next photo" onClick={() => setIdx((idx + 1) % list.length)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-slate-900"><ChevronRight size={18} /></button></>}
            <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold text-white">{Math.min(idx, list.length - 1) + 1} / {list.length}</span></div>
          {list.length > 1 && <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">{list.map((p, i) => (<button key={p.url} type="button" aria-label={`Photo ${i + 1}`} onClick={() => setIdx(i)} className={`h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 ${i === idx ? "border-blue-700" : "border-transparent"}`}><SafeImg src={p.url} fallbacks={p.fallbacks} alt="" className="h-full w-full object-cover" /></button>))}</div>}
          {srcNote && <p className="mt-1 text-[11px] font-semibold text-slate-600" data-testid="stay-src-note">{srcNote}</p>}</div>}
        {!busy && !cur && <p className="rounded-xl bg-slate-100 p-3 text-sm font-semibold text-slate-700" data-testid="stay-no-photos">No photos of this property are available yet. Your concierge can send some before you pay.</p>}
        {ll && <a href={googlePanoLink(ll.lat, ll.lng)} target="_blank" rel="noreferrer" data-testid="gmaps-pano" className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-3 py-1.5 text-xs font-extrabold text-slate-900">Open Exterior in Google Maps <ExternalLink size={12} /></a>}
        <MapCredits />
      </div>
    </div>
  );
}
/** The "360° & Photos" pill. The modal (and every network call behind it) only exists after it is clicked. */
export default function StayMediaButton(p: Omit<StayMediaProps, "onClose"> & { className?: string }) {
  const [open, setOpen] = useState(false); const { className = "", ...rest } = p;
  return (<><button type="button" data-testid="stay-360-btn" onClick={(e) => { e.stopPropagation(); setOpen(true); }} onKeyDown={(e) => e.stopPropagation()} className={`inline-flex items-center gap-1.5 rounded-full border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-extrabold text-blue-900 ${className}`}><Badge360 size={14} />360° &amp; Photos</button>
    {open && <StayMediaModal {...rest} onClose={() => setOpen(false)} />}</>);
}
