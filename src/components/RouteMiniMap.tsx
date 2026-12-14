import { useMemo } from "react";
import type { RouteGeometry } from "../shared/types/tripPlan";
import OsmAttribution from "./OsmAttribution";

/** Draws a Geoapify / OSM route polyline as a lightweight SVG (no tiles, no external requests). */
export function projectPolyline(poly: [number, number][], w: number, h: number, pad = 10): { d: string; start: [number, number]; end: [number, number] } | null {
  if (poly.length < 2) return null;
  const lats = poly.map((p) => p[0]); const lngs = poly.map((p) => p[1]);
  const minLa = Math.min(...lats), maxLa = Math.max(...lats), minLn = Math.min(...lngs), maxLn = Math.max(...lngs);
  const midLa = (minLa + maxLa) / 2; const kx = Math.cos((midLa * Math.PI) / 180);
  const spanX = Math.max((maxLn - minLn) * kx, 1e-6); const spanY = Math.max(maxLa - minLa, 1e-6);
  const s = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
  const ox = (w - spanX * s) / 2; const oy = (h - spanY * s) / 2;
  const pts = poly.map(([la, ln]) => [ox + (ln - minLn) * kx * s, h - (oy + (la - minLa) * s)] as [number, number]);
  return { d: pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" "), start: pts[0], end: pts[pts.length - 1] };
}

export default function RouteMiniMap({ route, width = 280, height = 110, label }: { route: RouteGeometry; width?: number; height?: number; label?: string }) {
  const p = useMemo(() => projectPolyline(route.polyline, width, height), [route, width, height]);
  if (!p) return null;
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label ?? `Route, ${route.distance_km.toFixed(1)} km`} className="w-full rounded-xl bg-slate-100">
        <path d={p.d} fill="none" stroke="#1d4ed8" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={p.start[0]} cy={p.start[1]} r={5} fill="#16a34a" /><circle cx={p.end[0]} cy={p.end[1]} r={5} fill="#dc2626" />
      </svg>
      <figcaption className="flex items-center justify-between pt-0.5 text-[11px] text-slate-600"><span>{route.distance_km.toFixed(1)} km · ~{Math.round(route.duration_min)} min</span><OsmAttribution /></figcaption>
    </figure>
  );
}
