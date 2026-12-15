import { cached } from "./quota.js";
import { upstream } from "./http.js";
import { UA, commons, type MediaItem } from "./handlers/media.js";

/**
 * Real photos of ONE named hotel, from free sources, in as few calls as possible:
 *   0 calls  Hotelbeds photos already inside the plan (the client uses these first and never asks us)
 *   1 call   Wikimedia Commons file search for "<hotel> <city>", kept only if the file name really contains the hotel's name
 *   +1 call  (only if Commons gave fewer than 3) the Wikipedia article image for the hotel, only if the article title matches
 * Nothing is returned unless it matches the hotel: a stranger's lobby is worse than an honest "no photo". Cached 24 h (photos do not change).
 */
export interface HotelPhotosResponse { hotel: string; city: string; photos: MediaItem[]; source: "wikimedia" | "wikipedia" | "none"; calls: number; note: string }
const STOP = new Set(["the", "a", "an", "and", "of", "by", "at", "in", "hotel", "hotels", "resort", "resorts", "inn", "suites", "suite", "stay", "stays", "residency", "homestay", "hostel"]);
const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
/** The distinctive words of a hotel name ("The Taj Mahal Palace, Mumbai" -> taj, mahal, mumbai-less). Generic words like "hotel" never count. */
export const nameTokens = (hotel: string): string[] => { const t = words(hotel).filter((w) => !STOP.has(w) && w.length > 1); return t.length ? t : words(hotel).filter((w) => w.length > 1); };
/** A file/article title matches when every distinctive word (at most the first 3) of the hotel name is in it. */
export const matchesHotel = (hotel: string, title: string): boolean => { const need = nameTokens(hotel).slice(0, 3); if (!need.length) return false; const have = new Set(words(title)); return need.every((w) => have.has(w)); };
const GENERIC_ONLY = (hotel: string) => words(hotel).every((w) => STOP.has(w) || w.length < 2) || (nameTokens(hotel).length === 1 && nameTokens(hotel)[0].length < 4);

async function wikipediaImage(hotel: string, city: string): Promise<MediaItem[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=0&gsrlimit=3&gsrsearch=${encodeURIComponent(`${hotel} ${city} hotel`)}&prop=pageimages&piprop=thumbnail&pithumbsize=1400&origin=*`;
  const d = await upstream("Wikipedia", url, { headers: { "User-Agent": UA, "Api-User-Agent": UA, Accept: "application/json" } }, 6_000);
  const pages = Object.values<any>(d?.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)); // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const p of pages) { const u = String(p?.thumbnail?.source || ""); if (matchesHotel(hotel, String(p.title)) && /^https:\/\/upload\.wikimedia\.org\//.test(u) && !/\.svg/i.test(u)) return [{ url: u, title: String(p.title).slice(0, 100), source: "wikimedia", license: "See Wikipedia", credit: "Wikipedia", page: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(p.title).replace(/ /g, "_"))}` }]; }
  return [];
}
async function live(hotel: string, city: string): Promise<HotelPhotosResponse> {
  let calls = 0; let photos: MediaItem[] = []; let source: HotelPhotosResponse["source"] = "none";
  if (!GENERIC_ONLY(hotel)) {
    try { calls++; const found = await commons(`${hotel} ${city}`, 1400, (w, h, name) => w >= 900 && h >= 500 && w / h < 2.2 && matchesHotel(hotel, name)); if (found.length) { photos = found.slice(0, 6); source = "wikimedia"; } } catch { /* try the next source */ }
    if (photos.length < 3) { try { calls++; const w = await wikipediaImage(hotel, city); if (w.length && !photos.some((p) => p.url === w[0].url)) { photos = [...photos, ...w]; source = source === "none" ? "wikipedia" : source; } } catch { /* optional */ } }
  }
  return { hotel, city, photos, source, calls, note: photos.length ? "Real photos of this hotel from Wikimedia (free licences)." : "No free photo of this exact hotel was found: nothing is shown instead of a look-alike." };
}
/** Only results with photos are cached for 24 h; a miss is retried after 2 h (a new file may have been uploaded, or Commons was just slow). */
export const findHotelPhotos = (hotel: string, city: string): Promise<HotelPhotosResponse> => cached("hotelphotos", { hotel, city }, () => live(hotel, city), { ttlMs: 24 * 3600_000, shouldCache: (r) => (r as HotelPhotosResponse).photos.length > 0 });
