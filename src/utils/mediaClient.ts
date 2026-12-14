import type { DirectorInput } from "./videoDirector";
import { SAMPLE_PANORAMAS } from "../data/sampleTripData";
import { SAFE_PHOTOS } from "./filmRenderer";
import type { PanoItem } from "../components/Pannellum360Viewer";

export interface MediaItemLite { url: string; title: string; source: string; credit?: string; license?: string }
export interface MediaBundle { panoramas: MediaItemLite[]; photos: MediaItemLite[]; hotel_photos: MediaItemLite[]; sources: { panoramas: string; photos: string }; note: string }
const SAMPLE_BUNDLE = (): MediaBundle => ({ panoramas: SAMPLE_PANORAMAS.map((p) => ({ url: p.url, title: p.label, source: "catalog" })), photos: SAFE_PHOTOS.map((url, i) => ({ url, title: `Scenery ${i + 1} (sample)`, source: "catalog" })), hotel_photos: [], sources: { panoramas: "catalog", photos: "catalog" }, note: "Live media search is unavailable: showing sample panoramas and photos, not the actual place." });
const TTL = 10 * 60_000; const cache = new Map<string, { at: number; v: MediaBundle }>(); const inflight = new Map<string, Promise<MediaBundle>>();
export const clearMediaCache = () => { cache.clear(); inflight.clear(); };
/** GET /api/media/360-and-photos?city=… (Wikimedia Commons + curated catalog). Cached for 10 minutes and de-duplicated while in flight; 8 s timeout; never throws: any failure returns the sample bundle so nothing is blank. */
export function fetchMedia(city: string, signal?: AbortSignal): Promise<MediaBundle> {
  const key = city.trim().toLowerCase(); const hit = cache.get(key); if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.v); const live = inflight.get(key); if (live) return live;
  const run = (async () => {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 8000); signal?.addEventListener("abort", () => ac.abort(), { once: true });
    try {
      const r = await fetch(`/api/media/360-and-photos?city=${encodeURIComponent(city)}`, { signal: ac.signal }); const ct = r.headers.get("content-type") || "";
      if (!r.ok || !ct.includes("json")) throw new Error(String(r.status)); const d = await r.json() as MediaBundle; if (!Array.isArray(d.panoramas) || !Array.isArray(d.photos)) throw new Error("shape");
      const v: MediaBundle = { ...d, hotel_photos: d.hotel_photos || [], photos: d.photos.length ? d.photos : SAMPLE_BUNDLE().photos, panoramas: d.panoramas.length ? d.panoramas : SAMPLE_BUNDLE().panoramas }; cache.set(key, { at: Date.now(), v }); return v;
    } catch { return SAMPLE_BUNDLE(); } finally { clearTimeout(timer); inflight.delete(key); }
  })(); inflight.set(key, run); return run;
}
/** Genuine panoramas in priority order: the stay's own tour (property), then Wikimedia Commons equirectangulars of the area (outdoor), then generic sample scenery (flagged as not this place). */
export const toPanoItems = (m: MediaBundle, property?: string): PanoItem[] => [
  ...(property ? [{ url: property, label: "Inside the property", kind: "property" as const, credit: "Partner 360° tour" }] : []),
  ...m.panoramas.slice(0, 6).map((p, i): PanoItem => ({ url: p.url, label: (p.source === "wikimedia" ? p.title || `Outdoors ${i + 1}` : `Sample ${i + 1}`).slice(0, 28), kind: p.source === "wikimedia" ? "outdoor" : "sample", credit: p.source === "wikimedia" ? `${p.credit || "Wikimedia Commons"}${p.license ? ` (${p.license})` : ""}` : "pannellum.org demo", hotspots: p.source === "wikimedia" ? undefined : SAMPLE_PANORAMAS[i % SAMPLE_PANORAMAS.length].hotspots })),
];
export const withMedia = (t: DirectorInput, m: MediaBundle): DirectorInput => ({ ...t, assets: { ...t.assets, panoramas: m.panoramas.map((p) => p.url), photos: [...new Set([...(t.assets.photos || []), ...m.photos.map((p) => p.url), ...SAFE_PHOTOS])].slice(0, 24), hotelPhotos: t.assets.hotelPhotos?.length ? t.assets.hotelPhotos : m.hotel_photos.map((p) => p.url) } });

/* ---- Wikimedia Commons straight from the browser (free, no key): origin=* makes the API CORS-safe; Api-User-Agent identifies the app ---- */
const BAD_FILE = /(\bmap\b|_map|locator|location|seal|logo|flag|emblem|coat_of|symbol|icon|diagram|chart|plan_of|\.svg|\.gif|\.pdf|\.tif|signature|portrait|poster|stamp|coin|newspaper|screenshot)/i;
const commonsMem = new Map<string, Promise<string | null>>();
/** First real photo (≥ 1000 × 600, JPEG/PNG, not a map or logo) for a search on Commons, as an upload.wikimedia.org thumbnail URL. null when nothing fits or the call fails. */
export function commonsPhoto(query: string, width = 1200): Promise<string | null> {
  const key = `${query}|${width}`; const hit = commonsMem.get(key); if (hit) return hit;
  const p = (async () => {
    try {
      const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=20&gsrsearch=${encodeURIComponent(query)}&prop=imageinfo&iiprop=url%7Csize%7Cmime&iiurlwidth=${width}`;
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 7000); const r = await fetch(url, { headers: { "Api-User-Agent": "TripzyApp/1.0 (https://tripzy.vercel.app; support@tripzy.app)" }, signal: ctl.signal }); clearTimeout(t);
      if (!r.ok) return null; const d = await r.json(); const pages = Object.values<{ index?: number; title?: string; imageinfo?: { thumburl?: string; width: number; height: number; mime: string }[] }>(d?.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      for (const pg of pages) { const ii = pg.imageinfo?.[0]; if (!ii || !/^image\/(jpeg|png)$/.test(ii.mime) || BAD_FILE.test(String(pg.title))) continue; if (ii.width < 1000 || ii.height < 600 || ii.width / ii.height > 2.2) continue; if (ii.thumburl && /^https:\/\/upload\.wikimedia\.org\//.test(ii.thumburl)) return ii.thumburl; }
      return null;
    } catch { return null; }
  })(); commonsMem.set(key, p); void p.then((v) => { if (!v) commonsMem.delete(key); }); return p;
}
