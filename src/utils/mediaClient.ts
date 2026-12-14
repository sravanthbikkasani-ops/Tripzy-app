import type { DirectorInput } from "./videoDirector";
import { SAMPLE_PANORAMAS } from "../data/sampleTripData";
import type { PanoItem } from "../components/Pannellum360Viewer";

export interface MediaItemLite { url: string; title: string; source: string; credit?: string; license?: string }
export interface MediaBundle { panoramas: MediaItemLite[]; photos: MediaItemLite[]; hotel_photos: MediaItemLite[]; sources: { panoramas: string; photos: string }; note: string }
/** GET /api/media/360-and-photos?city=… (Wikimedia Commons + curated catalog). Never throws: on any failure the sample bundle is returned so the viewers are never blank. */
export async function fetchMedia(city: string, signal?: AbortSignal): Promise<MediaBundle> {
  try {
    const r = await fetch(`/api/media/360-and-photos?city=${encodeURIComponent(city)}`, { signal }); const ct = r.headers.get("content-type") || "";
    if (!r.ok || !ct.includes("json")) throw new Error(String(r.status)); const d = await r.json() as MediaBundle; if (!Array.isArray(d.panoramas) || !Array.isArray(d.photos)) throw new Error("shape");
    return d;
  } catch {
    return { panoramas: SAMPLE_PANORAMAS.map((p) => ({ url: p.url, title: p.label, source: "catalog" })), photos: [], hotel_photos: [], sources: { panoramas: "catalog", photos: "catalog" }, note: "Live media search is unavailable: showing sample panoramas, not the actual place." };
  }
}
export const toPanoItems = (m: MediaBundle): PanoItem[] => m.panoramas.slice(0, 6).map((p, i) => ({ url: p.url, label: (p.title || `View ${i + 1}`).slice(0, 28), credit: p.source === "wikimedia" ? `${p.credit || "Wikimedia Commons"}${p.license ? ` (${p.license})` : ""}` : "Sample panorama", hotspots: SAMPLE_PANORAMAS[i % SAMPLE_PANORAMAS.length].hotspots }));
export const withMedia = (t: DirectorInput, m: MediaBundle): DirectorInput => ({ ...t, assets: { ...t.assets, panoramas: m.panoramas.map((p) => p.url), photos: [...new Set([...(t.assets.photos || []), ...m.photos.map((p) => p.url)])], hotelPhotos: t.assets.hotelPhotos?.length ? t.assets.hotelPhotos : m.hotel_photos.map((p) => p.url) } });
