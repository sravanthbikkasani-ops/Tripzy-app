import { HttpError, env, upstream } from "./http.js";
import { QUARTER_HOUR_MS, breakerUntil, cached, tripBreaker } from "./quota.js";
import type { LatLng, RouteGeometry } from "../../src/shared/types/tripPlan";

/**
 * Traffic-aware driving times. TomTom's free tier is 20,000 requests a month, so it is used ONLY where a real-time ETA changes a decision:
 *   - door-to-door cab pickup ETAs and the Zero-Delay buffer timeline (purpose "eta")
 *   - ordering several sightseeing stops (purpose "order", computeBestOrder=true when there are more than 2 points)
 * Identical queries are cached for 15 minutes. If TomTom is missing, rate-limited (429/403) or has no road at that point, the answer comes from
 * Geoapify (traffic=approximated) and then OSRM instead, and says which one it was. A 403/429 pauses TomTom until 00:00 UTC.
 */
export type TrafficSource = "tomtom" | "geoapify" | "osrm";
export interface TrafficRoute extends Omit<RouteGeometry, "attribution"> { attribution: string; source: TrafficSource; traffic_delay_min: number; free_flow_min: number; traffic_live: boolean; order?: number[] }
const km = (m: number) => Math.round(m / 100) / 10;
const thin = (pts: [number, number][]) => { if (pts.length <= 400) return pts; const s = Math.ceil(pts.length / 400); return pts.filter((_, i) => i % s === 0 || i === pts.length - 1); };

export const tomtomConfigured = () => !!env("TOMTOM_API_KEY");
async function viaTomTom(points: LatLng[], optimise: boolean): Promise<TrafficRoute> {
  const key = env("TOMTOM_API_KEY"); if (!key) throw new HttpError(501, "TomTom is not configured.");
  if (await breakerUntil("tomtom")) throw new HttpError(429, "TomTom is paused until its quota resets.");
  const loc = points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(":");
  const url = `https://api.tomtom.com/routing/1/calculateRoute/${loc}/json?key=${key}&traffic=true&computeTravelTimeFor=all&travelMode=car&routeType=fastest${optimise && points.length > 2 ? "&computeBestOrder=true" : ""}`;
  let d: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { d = await upstream("TomTom", url, {}, 9_000); } catch (e) { const st = (e as { upstreamStatus?: number }).upstreamStatus; if (st === 403 || st === 429) await tripBreaker("tomtom"); throw e; }
  const r = d?.routes?.[0]; const s = r?.summary; if (!r || typeof s?.lengthInMeters !== "number") throw new HttpError(422, "TomTom found no road route there.");
  const pts: [number, number][] = (r.legs ?? []).flatMap((l: any) => (l.points ?? []).map((p: any) => [p.latitude, p.longitude] as [number, number])); // eslint-disable-line @typescript-eslint/no-explicit-any
  const free = Math.round((s.noTrafficTravelTimeInSeconds ?? s.travelTimeInSeconds) / 60); const live = Math.round(s.travelTimeInSeconds / 60);
  const order = Array.isArray(d.optimizedWaypoints) && d.optimizedWaypoints.length ? [0, ...[...d.optimizedWaypoints].sort((a: any, b: any) => a.optimizedIndex - b.optimizedIndex).map((w: any) => w.providedIndex + 1), points.length - 1].filter((v, i, a) => a.indexOf(v) === i) : undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { distance_km: km(s.lengthInMeters), duration_min: Math.max(1, live), polyline: thin(pts), attribution: "Traffic by TomTom · © OpenStreetMap contributors", source: "tomtom", traffic_delay_min: Math.max(0, Math.round((s.trafficDelayInSeconds ?? 0) / 60)), free_flow_min: Math.max(1, free), traffic_live: true, order };
}
async function viaGeoapify(points: LatLng[]): Promise<TrafficRoute> {
  const key = env("GEOAPIFY_API_KEY"); if (!key) throw new HttpError(501, "Geoapify is not configured.");
  const d = await upstream("Geoapify", `https://api.geoapify.com/v1/routing?waypoints=${points.map((p) => `${p.lat},${p.lng}`).join("|")}&mode=drive&traffic=approximated&apiKey=${key}`, {}, 15_000);
  const f = d?.features?.[0]; const p = f?.properties; if (!f || typeof p?.distance !== "number") throw new HttpError(422, "No route was found.");
  const lines: number[][][] = f.geometry?.type === "MultiLineString" ? f.geometry.coordinates : [f.geometry?.coordinates ?? []];
  const mins = Math.max(1, Math.round((p.time ?? 0) / 60));
  return { distance_km: km(p.distance), duration_min: mins, polyline: thin(lines.flat().map(([lng, lat]) => [lat, lng] as [number, number])), attribution: "© OpenStreetMap contributors · Powered by Geoapify", source: "geoapify", traffic_delay_min: 0, free_flow_min: mins, traffic_live: false };
}
async function viaOsrm(points: LatLng[]): Promise<TrafficRoute> {
  const d = await upstream("OSRM", `https://router.project-osrm.org/route/v1/driving/${points.map((p) => `${p.lng},${p.lat}`).join(";")}?overview=full&geometries=geojson`, {}, 10_000);
  const r = d?.routes?.[0]; if (!r || typeof r.distance !== "number") throw new HttpError(422, "No route was found.");
  const mins = Math.max(1, Math.round(r.duration / 60));
  return { distance_km: km(r.distance), duration_min: mins, polyline: thin((r.geometry?.coordinates ?? []).map(([lng, lat]: number[]) => [lat, lng] as [number, number])), attribution: "© OpenStreetMap contributors", source: "osrm", traffic_delay_min: 0, free_flow_min: mins, traffic_live: false };
}
/** purpose "eta": 2 points. purpose "order": 3+ points, the first is the start and the last the end; the rest are re-ordered when TomTom answers. */
export function trafficRoute(points: LatLng[], purpose: "eta" | "order" = "eta"): Promise<TrafficRoute> {
  if (points.length < 2 || points.length > 12) return Promise.reject(new HttpError(400, "Give between 2 and 12 points."));
  return cached("traffic", { points, purpose }, async () => {
    const chain: (() => Promise<TrafficRoute>)[] = [() => viaTomTom(points, purpose === "order"), () => viaGeoapify(points), () => viaOsrm(points)]; let last: unknown;
    for (const step of chain) { try { return await step(); } catch (e) { last = e; } }
    throw last instanceof HttpError ? last : new HttpError(502, "No routing provider could answer right now.");
  }, { ttlMs: QUARTER_HOUR_MS });
}
