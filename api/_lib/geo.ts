import { HttpError, requireEnv, upstream, providerInfo } from "./http.js";
import { cached } from "./quota.js";
import type { LatLng, RouteGeometry } from "../../src/shared/types/tripPlan";

const GEO = "https://api.geoapify.com/v1";

export const geocode = (place: string): Promise<{ label: string; coords: LatLng }> => cached("geocode", { place }, () => geocodeLive(place));
async function geocodeLive(place: string): Promise<{ label: string; coords: LatLng }> {
  const [key] = requireEnv("Geoapify routing", "GEOAPIFY_API_KEY");
  const d = await upstream("Geoapify", `${GEO}/geocode/search?text=${encodeURIComponent(place)}&filter=countrycode:in&limit=1&format=json&apiKey=${key}`, {}, 10_000);
  const r = d?.results?.[0];
  if (!r || typeof r.lat !== "number") throw new HttpError(422, `We couldn't find "${place}" on the map. Try a more specific place name.`);
  return { label: String(r.formatted ?? place), coords: { lat: r.lat, lng: r.lon } };
}

const MODE: Record<string, string> = { drive: "drive", auto: "drive", walk: "walk", transit: "transit" };

/** Exact road distance / time / polyline from Geoapify (OpenStreetMap data). */
export const route = (from: LatLng, to: LatLng, mode: string): Promise<RouteGeometry> => cached("route", { from, to, mode }, () => routeLive(from, to, mode));
async function routeLive(from: LatLng, to: LatLng, mode: string): Promise<RouteGeometry> {
  const [key] = requireEnv("Geoapify routing", "GEOAPIFY_API_KEY");
  const m = MODE[mode] ?? "drive";
  const d = await upstream("Geoapify", `${GEO}/routing?waypoints=${from.lat},${from.lng}|${to.lat},${to.lng}&mode=${m}&apiKey=${key}`, {}, 15_000);
  const f = d?.features?.[0]; const p = f?.properties;
  if (!f || typeof p?.distance !== "number") throw new HttpError(422, "No route was found between those places for this travel mode.");
  const lines: number[][][] = f.geometry?.type === "MultiLineString" ? f.geometry.coordinates : [f.geometry?.coordinates ?? []];
  let pts: [number, number][] = lines.flat().map(([lng, lat]) => [lat, lng] as [number, number]);
  if (pts.length > 400) { const step = Math.ceil(pts.length / 400); pts = pts.filter((_, i) => i % step === 0 || i === pts.length - 1); }
  const distance_km = Math.round(p.distance / 100) / 10; const duration_min = Math.max(1, Math.round((p.time ?? 0) / 60));
  return { distance_km, duration_min, polyline: pts, attribution: "© OpenStreetMap contributors",
    // aliases for API consumers that prefer these names
    ...({ distanceKm: distance_km, durationMinutes: duration_min } as object) } as RouteGeometry;
}
export const geoProvider = () => providerInfo("Geoapify + OpenStreetMap", "live");
