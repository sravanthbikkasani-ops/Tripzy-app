import { api, proxiedImage, staticMapUrl } from "../services/api";
import { probeImage } from "./filmRenderer";
import type { DirectorInput } from "./videoDirector";

/**
 * The two map-based picture sources of the trip video (the third, real destination and hotel photos, comes with the plan).
 * Runs ONLY when the traveller clicks play / download on "Generate Trip Video". Both are cached on the server for good, so a second film for the
 * same trip costs zero Geoapify and zero Mapillary calls. Never throws: a missing source just means that frame is left out.
 *   routeMap     Geoapify static map of the route (the key stays on the server; the browser gets a same-origin picture)
 *   streetPhoto  nearest real street-level photo (Mapillary). A 360° capture is NOT drawn flat, because an unrolled panorama looks warped.
 */
const memo = new Map<string, Promise<string | undefined>>();
const once = (key: string, run: () => Promise<string | undefined>) => { const hit = memo.get(key); if (hit) return hit; const p = run().catch(() => undefined); memo.set(key, p); void p.then((v) => { if (!v) memo.delete(key); }); return p; };
export const clearFilmSources = () => memo.clear();
const has = (p: { lat?: number; lng?: number }): p is { lat: number; lng: number } => Number.isFinite(p.lat) && Number.isFinite(p.lng);

export async function gatherFilmSources(t: DirectorInput): Promise<{ routeMap?: string; streetPhoto?: string }> {
  const pts = t.points.filter(has) as { lat: number; lng: number; mode?: string }[]; const a = pts[0], b = [...pts].reverse().find((p) => p.mode === "stay") ?? pts[pts.length - 1];
  if (!a || !b) return {};
  const mapUrl = Math.abs(a.lat - b.lat) + Math.abs(a.lng - b.lng) > 0.001 ? staticMapUrl(a, b) : "";
  const [routeMap, streetPhoto] = await Promise.all([
    mapUrl ? once(`map|${mapUrl}`, async () => ((await probeImage(mapUrl, 20_000)) ? mapUrl : undefined)) : Promise.resolve(undefined),
    once(`street|${b.lat.toFixed(4)},${b.lng.toFixed(4)}`, async () => { const r = await api.street(b.lat, b.lng); const pic = r.street && !r.street.is_pano ? r.street : null; return pic ? proxiedImage(pic.url) : undefined; }),
  ]);
  return { ...(routeMap ? { routeMap } : {}), ...(streetPhoto ? { streetPhoto } : {}) };
}
