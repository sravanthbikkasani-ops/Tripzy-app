import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import type { DirPoint } from "../utils/videoDirector";

export const OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/liberty"; // free vector tiles, no token
const COLORS: Record<string, string> = { train: "#6366f1", cab: "#f59e0b", flight: "#0ea5e9", bus: "#10b981", home: "#ec4899", stay: "#8b5cf6" };
/** Compass bearing from a to b */
export const bearing = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => { const r = Math.PI / 180; const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r); const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r); return ((Math.atan2(y, x) / r) + 360) % 360; };
/** Hours of flyover time for a leg: long legs are shown quickly (zoomed out), short ones slowly. */
export const kmBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => { const r = Math.PI / 180, R = 6371; const dLa = (b.lat - a.lat) * r, dLn = (b.lng - a.lng) * r; const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

/**
 * 3D door-to-door flyover with maplibre-gl on OpenFreeMap vector tiles: extruded buildings, the route (Home → Boarding Station → Destination Station → Hotel) as a coloured line,
 * a 60° pitched camera that flies point to point, and floating arrival-time cards. Places without coordinates are geocoded through the `resolve` callback.
 */
export default function MapLibre3DFlyover({ points, resolve }: { points: DirPoint[]; resolve?: (q: string) => Promise<{ lat: number; lng: number } | null> }) {
  const host = useRef<HTMLDivElement>(null); const mapRef = useRef<any>(null); const stopRef = useRef(false); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [err, setErr] = useState(""); const [ready, setReady] = useState(false); const [playing, setPlaying] = useState(false); const [at, setAt] = useState(-1);
  const [pts, setPts] = useState<(DirPoint & { lat: number; lng: number })[]>([]);
  useEffect(() => { let dead = false; (async () => { const out: (DirPoint & { lat: number; lng: number })[] = []; for (const p of points) { let { lat, lng } = p; if ((lat == null || lng == null) && resolve && p.query) { const c = await resolve(p.query).catch(() => null); if (c) { lat = c.lat; lng = c.lng; } } if (lat != null && lng != null) out.push({ ...p, lat, lng }); } if (!dead) setPts(out); })(); return () => { dead = true; }; }, [points, resolve]);

  useEffect(() => {
    if (!host.current || pts.length < 2) return undefined; let dead = false; let map: any; const markers: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    (async () => {
      try {
        const mod: any = await import("maplibre-gl"); const ml = mod.default?.Map ? mod.default : mod; try { const w: any = await import("maplibre-gl/dist/maplibre-gl-worker.mjs?url"); (ml.setWorkerUrl || mod.setWorkerUrl)?.(w.default); } catch { /* the bundled default worker is used */ } // Vite: the worker is emitted as its own asset and handed to MapLibre await import("maplibre-gl/dist/maplibre-gl.css"); if (dead || !host.current) return; // eslint-disable-line @typescript-eslint/no-explicit-any
        map = new ml.Map({ container: host.current, style: OPENFREEMAP_STYLE, center: [pts[0].lng, pts[0].lat], zoom: 5, pitch: 60, bearing: bearing(pts[0], pts[1]), attributionControl: { compact: true } }); mapRef.current = map;
        map.addControl(new ml.NavigationControl({ visualizePitch: true }), "top-right"); map.on("style.load", () => { try { map.setProjection({ type: "globe" }); } catch { /* flat map only */ } }); // globe at low zoom, flat street map once zoomed in
        map.on("error", (e: any) => { if (!dead && /style|tile|fetch|Failed|Network/i.test(String(e?.error?.message || ""))) setErr("Map tiles could not be loaded. Check your connection."); });
        map.on("load", () => {
          if (dead) return; const layers: any[] = map.getStyle()?.layers || []; // eslint-disable-line @typescript-eslint/no-explicit-any
          if (!layers.some((l) => l.type === "fill-extrusion")) { const vs = layers.find((l) => l["source-layer"] === "building"); if (vs) map.addLayer({ id: "tz-3d-buildings", type: "fill-extrusion", source: vs.source, "source-layer": "building", minzoom: 14, paint: { "fill-extrusion-color": "#cbd5e1", "fill-extrusion-height": ["coalesce", ["get", "render_height"], 12], "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0], "fill-extrusion-opacity": 0.85 } }); }
          const feats = pts.slice(0, -1).map((p, i) => ({ type: "Feature", properties: { c: COLORS[pts[i + 1].mode || "cab"] || "#f59e0b", dash: pts[i + 1].mode === "train" ? 1 : 0 }, geometry: { type: "LineString", coordinates: [[p.lng, p.lat], [pts[i + 1].lng, pts[i + 1].lat]] } }));
          map.addSource("tz-route", { type: "geojson", data: { type: "FeatureCollection", features: feats } });
          map.addLayer({ id: "tz-route-casing", type: "line", source: "tz-route", paint: { "line-color": "#ffffff", "line-width": 9, "line-opacity": 0.9 }, layout: { "line-cap": "round", "line-join": "round" } });
          map.addLayer({ id: "tz-route-line", type: "line", source: "tz-route", paint: { "line-color": ["get", "c"], "line-width": 5 }, layout: { "line-cap": "round", "line-join": "round" } });
          pts.forEach((p, i) => { const el = document.createElement("div"); el.className = "tz-card"; el.style.cssText = "background:#fff;border-radius:12px;padding:6px 10px;box-shadow:0 6px 18px rgba(15,23,42,.28);font:700 12px system-ui;color:#0f172a;max-width:190px;border-left:4px solid " + (COLORS[p.mode || "cab"] || "#2563eb") + ";opacity:.0;transition:opacity .5s"; el.dataset.i = String(i); el.innerHTML = `<div style="font-size:10px;color:#2563eb;letter-spacing:.08em">${i === 0 ? "START" : i === pts.length - 1 ? "ARRIVE" : "STOP " + i}${p.arrive ? " · " + p.arrive : ""}</div><div>${p.label.split("·").pop()!.trim().replace(/[<>&]/g, "")}</div>`; markers.push(new ml.Marker({ element: el, anchor: "bottom", offset: [0, -6] }).setLngLat([p.lng, p.lat]).addTo(map)); new ml.Marker({ color: COLORS[p.mode || "cab"] || "#2563eb", scale: 0.7 }).setLngLat([p.lng, p.lat]).addTo(map); });
          const b = new ml.LngLatBounds(); pts.forEach((p) => b.extend([p.lng, p.lat])); map.fitBounds(b, { padding: 60, pitch: 45, duration: 0 }); setReady(true);
        });
      } catch (e) { if (!dead) setErr(/webgl/i.test(String((e as Error)?.message)) ? "3D maps need WebGL, which this device does not provide." : `3D map could not start: ${(e as Error)?.message || "unknown error"}`); }
    })();
    return () => { dead = true; stopRef.current = true; try { map?.remove(); } catch { /* gone */ } mapRef.current = null; };
  }, [pts]);

  const showCard = (i: number) => { host.current?.querySelectorAll<HTMLElement>(".tz-card").forEach((c) => { c.style.opacity = Number(c.dataset.i) <= i ? "1" : "0"; }); };
  const fly = useCallback(async () => {
    const map = mapRef.current; if (!map || pts.length < 2) return; stopRef.current = false; setPlaying(true); showCard(-1);
    try { map.setProjection({ type: "globe" }); map.jumpTo({ center: [(pts[0].lng + pts[pts.length - 1].lng) / 2, (pts[0].lat + pts[pts.length - 1].lat) / 2], zoom: 1.3, pitch: 0, bearing: 0 }); await new Promise((r) => setTimeout(r, 700)); } catch { /* flat map only */ } // start on the globe, then glide down to the first stop
    for (let i = 0; i < pts.length; i++) { if (stopRef.current) break; setAt(i); const next = pts[i + 1]; const km = next ? kmBetween(pts[i], next) : 0;
      await new Promise<void>((res) => { map.once("moveend", () => res()); map.flyTo({ center: [pts[i].lng, pts[i].lat], zoom: i === 0 || i === pts.length - 1 || km < 40 ? 15.4 : 13.5, pitch: 60, bearing: next ? bearing(pts[i], next) : map.getBearing() + 50, duration: i === 0 ? 2200 : Math.min(7000, 2500 + km * 6), essential: true }); setTimeout(res, 9000); });
      showCard(i); await new Promise((r) => setTimeout(r, 900)); if (next && km > 40 && !stopRef.current) await new Promise<void>((res) => { map.once("moveend", () => res()); map.easeTo({ center: [(pts[i].lng + next.lng) / 2, (pts[i].lat + next.lat) / 2], zoom: Math.max(5, 9.5 - Math.log2(Math.max(1, km / 40))), pitch: 55, bearing: bearing(pts[i], next), duration: 2400 }); setTimeout(res, 3500); }); }
    setPlaying(false);
  }, [pts]); // eslint-disable-line react-hooks/exhaustive-deps
  const stop = () => { stopRef.current = true; mapRef.current?.stop?.(); setPlaying(false); };
  if (pts.length < 2 && !points.some((p) => p.query && p.lat == null)) return <div className="rounded-2xl bg-slate-100 p-6 text-sm text-slate-600">Add a start and an end point to see the route.</div>;
  return (
    <div data-testid="flyover" className="overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
      <div className="relative h-[60vw] max-h-[460px] min-h-[280px] w-full bg-slate-100">
        <div ref={host} className="absolute inset-0" />
        {pts.length < 2 && !err && <div className="absolute inset-0 flex items-center justify-center text-sm font-bold text-slate-600">Finding the places on the map…</div>}
        {err && <div role="alert" className="absolute inset-0 flex items-center justify-center bg-white/95 p-6 text-center text-sm text-slate-700">{err}</div>}
        {at >= 0 && pts[at] && playing && <div className="absolute left-3 top-3 rounded-xl bg-white/95 px-3 py-2 text-xs font-extrabold text-slate-900 shadow">{pts[at].arrive ? `${pts[at].arrive} · ` : ""}{pts[at].label.split("·").pop()!.trim()}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button type="button" disabled={!ready || !!err} onClick={playing ? stop : fly} data-testid="flyover-play" className="flex items-center gap-1 rounded-full bg-blue-700 px-4 py-2 text-xs font-extrabold text-white disabled:opacity-50">{playing ? <Pause size={14} /> : <Play size={14} />}{playing ? "Pause" : "Fly the route"}</button>
        <button type="button" disabled={!ready} onClick={() => { stop(); setAt(-1); showCard(-1); const b = pts.length ? [pts[0].lng, pts[0].lat] : undefined; if (b) mapRef.current?.flyTo({ center: b, zoom: 6, pitch: 60, duration: 1200 }); }} aria-label="Restart" className="rounded-full border border-slate-300 p-2 text-slate-700"><RotateCcw size={14} /></button>
        <span className="text-[11px] text-slate-600">{pts.map((p) => p.label.split("·").pop()!.trim().split(",")[0]).join(" → ")}</span>
      </div>
    </div>
  );
}
