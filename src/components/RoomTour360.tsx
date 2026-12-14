import SafeImg from "./SafeImg";
import { useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, ImageOff } from "lucide-react";
import type { HotelPhoto, StayLeg } from "../shared/types/tripPlan";
import OsmAttribution from "./OsmAttribution";

interface PannellumViewer { destroy(): void; loadScene(id: string): void }
interface PannellumGlobal { viewer(el: HTMLElement, cfg: unknown): PannellumViewer }
declare global { interface Window { pannellum?: PannellumGlobal } }

let loader: Promise<PannellumGlobal> | null = null;
async function loadPannellum(): Promise<PannellumGlobal> {
  if (window.pannellum) return window.pannellum;
  if (!loader) {
    loader = (async () => {
      await import("pannellum/build/pannellum.css");
      // @ts-expect-error pannellum ships no typings; it registers window.pannellum
      await import("pannellum/build/pannellum.js");
      if (!window.pannellum) throw new Error("360° viewer failed to initialise");
      return window.pannellum;
    })();
    loader.catch(() => { loader = null; });
  }
  return loader;
}

/** Hotelbeds room-code groups (HAB = standard double, SUI = suite …) → readable names */
export function groupByRoomCode(photos: HotelPhoto[]): { code: string; name: string; photos: HotelPhoto[] }[] {
  const NAMES: Record<string, string> = { HAB: "Standard room", DBL: "Double room", SGL: "Single room", TWN: "Twin room", SUI: "Suite", FAM: "Family room", STD: "Room", APT: "Apartment" };
  const map = new Map<string, HotelPhoto[]>();
  for (const p of photos) { const k = (p.room_code || "HAB").toUpperCase().slice(0, 3); map.set(k, [...(map.get(k) ?? []), p]); }
  return [...map.entries()].map(([code, ps]) => ({ code, name: NAMES[code] ?? `Room ${code}`, photos: ps }));
}

function osmEmbed(lat: number, lng: number) {
  const d = 0.006; return `https://www.openstreetmap.org/export/embed.html?bbox=${lng - d}%2C${lat - d}%2C${lng + d}%2C${lat + d}&layer=mapnik&marker=${lat}%2C${lng}`;
}

function Panorama({ stay, onError }: { stay: StayLeg; onError: (m: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let viewer: PannellumViewer | null = null; let dead = false;
    const main = stay.panorama_url; if (!main || !host.current) return;
    (async () => {
      try {
        const p = await loadPannellum(); if (dead || !host.current) return;
        const scenes: Record<string, unknown> = {};
        const hs = stay.panorama_hotspots ?? [];
        scenes.main = { type: "equirectangular", panorama: main, title: stay.room_name ?? stay.hotel_name, hotSpots: hs.map((h) => ({ pitch: h.pitch, yaw: h.yaw, type: h.target_panorama_url ? "scene" : "info", text: h.label, sceneId: h.target_panorama_url ? `s-${h.id}` : undefined, cssClass: "tz-hotspot" })) };
        hs.filter((h) => h.target_panorama_url).forEach((h) => {
          scenes[`s-${h.id}`] = { type: "equirectangular", panorama: h.target_panorama_url, title: h.label, hotSpots: [{ pitch: -h.pitch, yaw: h.yaw + 180, type: "scene", text: "Back", sceneId: "main" }] };
        });
        viewer = p.viewer(host.current, { default: { firstScene: "main", autoLoad: true, sceneFadeDuration: 600, compass: true, showControls: true }, scenes });
      } catch (e) { if (!dead) onError(e instanceof Error ? e.message : "Could not open the 360° view"); }
    })();
    return () => { dead = true; try { viewer?.destroy(); } catch { /* viewer already gone */ } };
  }, [stay.panorama_url, stay.panorama_hotspots, stay.room_name, stay.hotel_name, onError]);
  return <div ref={host} role="application" aria-label={`360° tour of ${stay.room_name ?? stay.hotel_name}. Drag to look around.`} className="h-72 w-full overflow-hidden rounded-2xl bg-slate-900 sm:h-96" />;
}

/** 360° partner walkthrough for is_360_verified stays; otherwise a room-categorised 2D gallery (HAB / roomCode) + OSM neighbourhood map. */
export default function RoomTour360({ stay }: { stay: StayLeg }) {
  const [err, setErr] = useState<string | null>(null);
  const groups = useMemo(() => groupByRoomCode(stay.photos), [stay.photos]);
  const [active, setActive] = useState(0);
  const verified360 = stay.is_360_verified && !!stay.panorama_url && !err;
  const coords = stay.location?.coords;

  return (
    <section aria-label={`Room views · ${stay.hotel_name}`} className="space-y-3">
      {verified360 ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-sm font-extrabold text-emerald-800"><BadgeCheck size={16} />360° verified by Tripzy partner</div>
          <Panorama stay={stay} onError={setErr} />
          {(stay.panorama_hotspots?.length ?? 0) > 0 && <p className="text-xs text-slate-600">Tap a glowing doorway marker to step into the next room.</p>}
        </div>
      ) : (
        <>
          {err && <p role="alert" className="rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-900">{err}. Showing photos instead.</p>}
          {groups.length > 0 ? (
            <div>
              <div role="tablist" aria-label="Room categories" className="flex gap-1.5 overflow-x-auto pb-2">
                {groups.map((g, i) => <button key={g.code} role="tab" aria-selected={i === active} onClick={() => setActive(i)} className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${i === active ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-700"}`}>{g.name} ({g.photos.length})</button>)}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {groups[Math.min(active, groups.length - 1)].photos.map((p, i) => <figure key={p.url + i} className="m-0 overflow-hidden rounded-xl bg-slate-100"><SafeImg src={p.url} alt={p.caption ?? `${stay.hotel_name} ${groups[active].name}`} className="aspect-[4/3] w-full object-cover" /></figure>)}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl bg-slate-100 p-4 text-sm text-slate-600"><ImageOff size={18} />No room photos supplied by the provider for this property.</div>
          )}
        </>
      )}
      {coords && (
        <div>
          <div className="mb-1 text-xs font-extrabold uppercase text-slate-500">Neighbourhood</div>
          <iframe title={`Map around ${stay.hotel_name}`} src={osmEmbed(coords.lat, coords.lng)} loading="lazy" className="h-48 w-full rounded-xl border-0" />
          <OsmAttribution />
        </div>
      )}
    </section>
  );
}
