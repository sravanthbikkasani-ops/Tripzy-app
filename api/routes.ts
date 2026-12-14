import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { geocode, geoProvider, route } from "./_lib/geo.js";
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
  const [from, to] = await Promise.all([point(b.from, "from"), point(b.to, "to")]);
  const r = await route(from.coords, to.coords, mode);
  return json({ route: r, from, to, provider: geoProvider() } satisfies RouteResponse);
});
