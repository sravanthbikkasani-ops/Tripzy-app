import { HttpError, env, upstream } from "./http.js";
import { PERMANENT_TTL_MS, cached } from "./quota.js";

/**
 * Nearest REAL street-level picture (and real 360° capture when one exists) from Mapillary, one Graph API call per location, cached permanently.
 * Called only when the traveller clicks "360° & Photos" or "Generate Trip Video", never on page load.
 * Nothing is stitched or warped: a panorama is returned only when Mapillary marks the capture is_pano=true; otherwise `pano` is null and the app
 * shows the real photo gallery instead.
 */
export interface StreetImage { id: string; url: string; width?: number; captured_at?: number; distance_m: number; is_pano: boolean; page: string }
export interface StreetResponse { lat: number; lng: number; radius_m: number; pano: StreetImage | null; street: StreetImage | null; source: "mapillary" | "none"; attribution: string; note: string }
export const RADIUS_M = 75;
const metersBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => { const R = 6371000, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLn = (b.lng - a.lng) * r; const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
export const bboxAround = (lat: number, lng: number, m = RADIUS_M) => { const dLat = m / 111_320, dLng = m / (111_320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180))); return [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map((n) => Number(n.toFixed(6))).join(","); };
export const mapillaryConfigured = () => !!env("MAPILLARY_ACCESS_TOKEN");

async function live(lat: number, lng: number): Promise<StreetResponse> {
  const token = env("MAPILLARY_ACCESS_TOKEN"); if (!token) throw new HttpError(501, "Mapillary is not configured.");
  const d = await upstream("Mapillary", `https://graph.mapillary.com/images?access_token=${encodeURIComponent(token)}&fields=id,is_pano,thumb_2048_url,thumb_1024_url,captured_at,computed_geometry,width&bbox=${bboxAround(lat, lng)}&limit=40`, {}, 9_000);
  const items: StreetImage[] = (Array.isArray(d?.data) ? d.data : []).map((x: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const c = x?.computed_geometry?.coordinates; const url = String(x?.thumb_2048_url || x?.thumb_1024_url || "");
    return c && /^https:\/\//.test(url) ? { id: String(x.id), url, width: Number(x.width) || undefined, captured_at: Number(x.captured_at) || undefined, distance_m: Math.round(metersBetween({ lat, lng }, { lat: c[1], lng: c[0] })), is_pano: x.is_pano === true, page: `https://www.mapillary.com/app/?pKey=${encodeURIComponent(String(x.id))}` } : null;
  }).filter(Boolean).filter((x: StreetImage) => x.distance_m <= RADIUS_M).sort((a: StreetImage, b: StreetImage) => a.distance_m - b.distance_m);
  const pano = items.find((x) => x.is_pano) ?? null; const street = items.find((x) => !x.is_pano) ?? pano;
  return { lat, lng, radius_m: RADIUS_M, pano, street, source: items.length ? "mapillary" : "none", attribution: "Imagery via Mapillary (CC BY-SA 4.0)", note: pano ? "Real 360° capture from Mapillary." : items.length ? "No real 360° capture within 75 m: showing the nearest street-level photo." : "No Mapillary imagery within 75 m of this place." };
}
/** Permanent cache per ~11 m cell. A miss is cached too (30 days is plenty, but permanent keeps quota at zero); failures are never cached. */
export const streetImagery = (lat: number, lng: number): Promise<StreetResponse> => cached("street", { lat, lng }, () => live(lat, lng), { ttlMs: PERMANENT_TTL_MS });
