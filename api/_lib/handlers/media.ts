import { cached, resetQuotaCache } from "../quota.js";
import { HttpError, handle, json, upstream } from "../http.js";
import { findHotelPhotos } from "../hotelPhotos.js";

/**
 * GET /api/media/360-and-photos?city=Bengaluru[&limit=6]
 * (public URL; vercel.json rewrites it to /api/trailer/render?action=media so no new Vercel Function is added)
 *
 * Finds equirectangular 360° panoramas and sightseeing photos for a city on Wikimedia Commons (free licences, CORS-enabled, sent with the descriptive
 * User-Agent Wikimedia asks for), and ALWAYS returns something usable: when Commons has nothing for the city, a curated catalog (Pannellum's public demo
 * panoramas, Unsplash CDN scenery by place type) fills the gaps, so the viewer and the film are never blank. `sources` says which one you got.
 */
export const UA = "TripzyBot/1.0 (https://tripzy.vercel.app; travel planner preview; contact: support@tripzy.app) fetch/node";
export interface MediaItem { url: string; title: string; source: "wikimedia" | "catalog"; license?: string; credit?: string; page?: string; width?: number; height?: number }
export interface MediaResponse { city: string; panoramas: MediaItem[]; photos: MediaItem[]; hotel_photos: MediaItem[]; sources: { panoramas: "wikimedia" | "catalog"; photos: "wikimedia" | "catalog" }; note: string }

const BAD_FILE = /(\bmap\b|_map|locator|location|seal|logo|flag|emblem|coat_of|symbol|icon|diagram|chart|plan_of|\.svg|\.gif|\.pdf|\.tif|signature|portrait|poster|stamp|coin|newspaper|screenshot)/i;
const U = (id: string, w = 1600) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;
const kindOf = (c: string): "beach" | "hills" | "heritage" | "backwater" | "city" => /goa|beach|gokarna|pondicherry|puducherry|alibaug|varkala|kovalam|puri|andaman|mahabalipuram|vizag|visakhapatnam/i.test(c) ? "beach" : /kerala|alleppey|alappuzha|kumarakom|backwater/i.test(c) ? "backwater" : /fort|palace|jaipur|udaipur|hampi|agra|mysuru|mysore|warangal|temple|tirupati|varanasi|hyderabad|amaravati/i.test(c) ? "heritage" : /ooty|coorg|munnar|manali|shimla|darjeeling|wayanad|chikmagalur|yercaud|nandi|kodaikanal|araku|hills/i.test(c) ? "hills" : "city";
const CATALOG = {
  /** Equirectangular (2:1) demo panoramas hosted by Pannellum; CORS-enabled. Generic scenery, not specific to the city. */
  panoramas: [
    { url: "https://pannellum.org/images/alma.jpg", title: "Panorama (sample)" },
    { url: "https://pannellum.org/images/cerro-toco-0.jpg", title: "Panorama (sample)" },
    { url: "https://pannellum.org/images/jfk.jpg", title: "Panorama (sample)" },
  ],
  photos: {
    beach: ["photo-1512343879784-a960bf40e7f2", "photo-1507525428034-b723cf961d3e", "photo-1590050752117-238cb0fb12b1", "photo-1519046904884-53103b34b206", "photo-1473116763249-2faaef81ccda"],
    hills: ["photo-1441974231531-c6227db76b6e", "photo-1596422846543-75c6fc197f07", "photo-1470071459604-3b5ec3a7fe05", "photo-1469474968028-56623f02e42e", "photo-1500530855697-b586d89ba3ee", "photo-1433086966358-54859d0ed716"],
    backwater: ["photo-1602216056096-3b40cc0c9944", "photo-1506744038136-46273834b3fb", "photo-1501785888041-af3ef285b470"],
    heritage: ["photo-1599661046289-e31897846e41", "photo-1524492412937-b28074a5d7da", "photo-1564507592333-c60657eea523", "photo-1587474260584-136574528ed5", "photo-1477587458883-47145ed94245"],
    city: ["photo-1477959858617-67f85cf4f1df", "photo-1514565131-fce0801e5785", "photo-1449824913935-59a10b8d2000", "photo-1480714378408-67cf0d13bc1b", "photo-1444723121867-7a241cacace9"],
  },
  hotel: ["photo-1566073771259-6a8506099945", "photo-1520250497591-112f2f40a3f4", "photo-1571896349842-33c89424de2d", "photo-1582719508461-905c673771fd", "photo-1551882547-ff40c63fe5fa", "photo-1564501049412-61c2a3083791"],
};

const strip = (s: unknown) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 140);
export async function commons(query: string, width: number, keep: (w: number, h: number, name: string) => boolean, source = "Wikimedia Commons"): Promise<MediaItem[]> {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=30&gsrsearch=${encodeURIComponent(query)}&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=${width}&iiextmetadatafilter=LicenseShortName|Artist&origin=*`;
  const d = await upstream(source, url, { headers: { "User-Agent": UA, "Api-User-Agent": UA, Accept: "application/json" } }, 7_000);
  const pages = Object.values<any>(d?.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)); // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: MediaItem[] = [];
  for (const p of pages) {
    const ii = p?.imageinfo?.[0]; if (!ii || !/^image\/(jpeg|png)$/.test(String(ii.mime))) continue;
    const name = String(p.title ?? "").replace(/^File:/, ""); if (BAD_FILE.test(name)) continue;
    const w = Number(ii.width), h = Number(ii.height); if (!keep(w, h, name)) continue;
    const u = String(ii.thumburl || ii.url || ""); if (!/^https:\/\/upload\.wikimedia\.org\//.test(u)) continue;
    out.push({ url: u, title: name.replace(/\.[a-z]+$/i, "").replace(/_/g, " ").slice(0, 100), source: "wikimedia", license: strip(ii.extmetadata?.LicenseShortName?.value), credit: strip(ii.extmetadata?.Artist?.value), page: ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title)}`, width: w, height: h });
  }
  return out;
}
const dedupe = (a: MediaItem[]) => { const s = new Set<string>(); return a.filter((x) => (s.has(x.url) ? false : (s.add(x.url), true))); };

export const clearMediaCache = () => resetQuotaCache();
/** Cached 2 h per city (memory + Supabase `api_cache`) and de-duplicated while in flight (Commons is slow and rate-limited). Each Commons call has a 7 s timeout; any failure falls through to the curated catalog. */
export const findMedia = (city: string, limit = 6): Promise<MediaResponse> => cached("media", { city, limit }, () => findMediaUncached(city, limit), { shouldCache: (m) => ((m as MediaResponse).panoramas?.length ?? 0) + ((m as MediaResponse).photos?.length ?? 0) > 0 });
async function findMediaUncached(city: string, limit: number): Promise<MediaResponse> {
  const isPano = (w: number, h: number) => w >= 4000 && h > 0 && Math.abs(w / h - 2) < 0.08; // equirectangular is 2:1
  const isPhoto = (w: number, h: number) => w >= 1200 && h >= 700 && w / h < 2.2;
  const [p1, p2, ph1, ph2] = await Promise.allSettled([
    commons(`${city} 360 panorama equirectangular`, 4096, isPano), commons(`${city} spherical panorama`, 4096, isPano),
    commons(`${city} tourism landmark`, 1600, isPhoto), commons(`${city} temple OR fort OR palace OR beach OR lake OR garden`, 1600, isPhoto),
  ]);
  const got = (r: PromiseSettledResult<MediaItem[]>) => (r.status === "fulfilled" ? r.value : []);
  const wPan = dedupe([...got(p1), ...got(p2)]).slice(0, limit); const wPh = dedupe([...got(ph1), ...got(ph2)]).slice(0, limit * 2);
  const kind = kindOf(city);
  const catPh: MediaItem[] = CATALOG.photos[kind].map((id) => ({ url: U(id), title: `${kind} scenery (sample)`, source: "catalog" as const, license: "Unsplash License", credit: "Unsplash contributors" }));
  const catPan: MediaItem[] = CATALOG.panoramas.map((p) => ({ ...p, source: "catalog" as const, license: "CC BY-SA", credit: "pannellum.org demo" }));
  const panoramas = wPan.length ? wPan : catPan; const photos = wPh.length >= 3 ? wPh : [...wPh, ...catPh].slice(0, Math.max(limit, 6));
  return {
    city, panoramas, photos, hotel_photos: CATALOG.hotel.map((id) => ({ url: U(id, 1200), title: "Hotel interior (sample)", source: "catalog" as const, license: "Unsplash License", credit: "Unsplash contributors" })),
    sources: { panoramas: wPan.length ? "wikimedia" : "catalog", photos: wPh.length >= 3 ? "wikimedia" : "catalog" },
    note: wPan.length ? "Panoramas are 2:1 equirectangular images found on Wikimedia Commons." : "No equirectangular panorama for this city on Wikimedia Commons: showing sample panoramas, not the actual place.",
  };
}
export const GET = handle(async (req) => {
  const u = new URL(req.url); const hotelQ = (u.searchParams.get("hotel") ?? "").replace(/[^\p{L}\p{N} ,.'&-]/gu, "").trim().slice(0, 90);
  if (hotelQ.length >= 3) { const c = (u.searchParams.get("city") ?? "").replace(/[^\p{L}\p{N} ,.'-]/gu, "").trim().slice(0, 80).split(",")[0].trim(); return json(await findHotelPhotos(hotelQ.split(",")[0].trim(), c)); }
  const city = (u.searchParams.get("city") ?? "").replace(/[^\p{L}\p{N} ,.'-]/gu, "").trim().slice(0, 80);
  if (city.length < 2) throw new HttpError(400, "city is required.");
  const limit = Math.min(10, Math.max(1, Number(u.searchParams.get("limit")) || 6));
  return json(await findMedia(city.split(",")[0].trim(), limit));
});
