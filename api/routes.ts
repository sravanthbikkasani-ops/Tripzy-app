import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { geocode, geoProvider, route } from "./_lib/geo.js";
import { forecast } from "./_lib/weather.js";
import { trafficRoute } from "./_lib/tomtom.js";
import { streetImagery } from "./_lib/mapillary.js";
import { proxyImage, staticMap } from "./_lib/staticmap.js";
import type { LatLng, RouteResponse } from "../src/shared/types/tripPlan";

const MODES = ["drive", "walk", "transit", "auto"];
const point = (v: unknown, field: string): Promise<{ label: string; coords: LatLng }> | { label: string; coords: LatLng } => {
  if (typeof v === "string" && v.trim() && v.length <= 200) return geocode(v.trim());
  const o = v as Partial<LatLng> | undefined;
  if (o && Number.isFinite(o.lat) && Number.isFinite(o.lng) && Math.abs(o.lat!) <= 90 && Math.abs(o.lng!) <= 180) return { label: `${o.lat!.toFixed(5)}, ${o.lng!.toFixed(5)}`, coords: { lat: o.lat!, lng: o.lng! } };
  throw new HttpError(400, `${field} must be a place name or { lat, lng }.`);
};

/** POST /api/routes — exact distance, duration and polyline from Geoapify (OpenStreetMap data). */
export const POST = handle(async (req) => {
  const b = await readJson(req, 5_000); const mode = String(b.mode ?? "drive");
  if (!MODES.includes(mode)) throw new HttpError(400, `mode must be one of ${MODES.join(", ")}.`);
  /* TomTom is spent only where traffic changes a decision: purpose "eta" (cab pickup / buffer timeline) or "order" (3+ sightseeing stops). Plain map routes stay on Geoapify. */
  if (b.purpose === "order" || (Array.isArray(b.stops) && b.stops.length > 0)) {
    const stops = Array.isArray(b.stops) ? b.stops.slice(0, 12) : []; if (stops.length < 3) throw new HttpError(400, "stops needs 3 to 12 places (start, stops..., end).");
    const pts = await Promise.all(stops.map((s: unknown, i: number) => point(s, `stops[${i}]`))); const r = await trafficRoute(pts.map((p) => p.coords), "order");
    return json({ route: r, points: pts, order: r.order ?? pts.map((_, i) => i), optimised: !!r.order, provider: geoProvider() });
  }
  const [from, to] = await Promise.all([point(b.from, "from"), point(b.to, "to")]);
  if (b.purpose === "eta") { const r = await trafficRoute([from.coords, to.coords], "eta"); return json({ route: r, from, to, provider: geoProvider() }); }
  const r = await route(from.coords, to.coords, mode);
  return json({ route: r, from, to, provider: geoProvider() } satisfies RouteResponse);
});

/** GET /api/weather?lat=..&lng=.. (rewritten to /api/routes?action=weather: same serverless function, no new one) — free 5-day forecast, cached 2 h. */
export const GET = handle(async (req) => {
  const u = new URL(req.url); const lat = Number(u.searchParams.get("lat")), lng = Number(u.searchParams.get("lng")); const action = u.searchParams.get("action");
  const num = (k: string) => { const v = u.searchParams.get(k); return v === null || v === "" ? NaN : Number(v); };
  if (action === "street") { if (!u.searchParams.get("lat") || !u.searchParams.get("lng")) throw new HttpError(400, "lat and lng are required."); /* real street-level / 360° capture; the client calls this only after a click */
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new HttpError(400, "lat and lng are required."); return json(await streetImagery(lat, lng)); }
  if (action === "staticmap") { const f = { lat: num("flat"), lng: num("flng") }, t = { lat: num("tlat"), lng: num("tlng") };
    if (![f.lat, f.lng, t.lat, t.lng].every(Number.isFinite) || Math.abs(f.lat) > 90 || Math.abs(t.lat) > 90 || Math.abs(f.lng) > 180 || Math.abs(t.lng) > 180) throw new HttpError(400, "flat, flng, tlat and tlng are required.");
    const m = await staticMap(f, t); return new Response(Buffer.from(m.b64, "base64"), { status: 200, headers: { "Content-Type": m.type, "Cache-Control": "public, max-age=86400, s-maxage=604800", "Access-Control-Allow-Origin": "*" } }); }
  if (action === "img") return proxyImage(u.searchParams.get("u") ?? "");
  if (action !== "weather" || !u.searchParams.has("lat") || !u.searchParams.has("lng")) throw new HttpError(400, "Use /api/weather?lat=..&lng=..");
  return json(await forecast(lat, lng, Number(u.searchParams.get("days")) || 5));
});
