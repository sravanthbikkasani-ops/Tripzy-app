import type { DirectorInput, DirPoint } from "./videoDirector";
import { modelFor } from "../data/sampleTripData";

/** Maps the app's own trip object (journey legs, days[].stops, chosen stay, map route points) to the Director's input. Loosely typed on purpose: App.tsx builds trips in several shapes. */
export function appTripToDirector(trip: any, o: { dest: string; origin?: string; dates?: string; travellers?: number; stay?: any; routePoints?: { label: string; query?: string; ic?: string }[]; photos?: string[] }): DirectorInput { // eslint-disable-line @typescript-eslint/no-explicit-any
  const legs = [...(trip?.journey || []), ...(trip?.returnJourney || [])].map((j: any) => ({ mode: String(j.t || "").split(/[ ·(]/)[0] || "Travel", label: String(j.t || ""), detail: String(j.s || "") })); // eslint-disable-line @typescript-eslint/no-explicit-any
  const stops = (trip?.days || []).flatMap((d: any, di: number) => (d.stops || []).map((s: any) => ({ id: String(s.id || `${di}-${s.name}`), name: String(s.name), note: s.note ? String(s.note) : undefined, minutes: s.mins, day: di + 1, time: s.time }))); // eslint-disable-line @typescript-eslint/no-explicit-any
  const points: DirPoint[] = (o.routePoints || []).map((p) => ({ label: p.label, query: p.query, mode: /stay|hotel/i.test(`${p.label} ${p.ic}`) ? "stay" : /train|station|rail/i.test(`${p.label} ${p.ic}`) ? "train" : /home|pick/i.test(`${p.label} ${p.ic}`) ? "home" : "cab" }));
  return { title: String(trip?.title || `Trip to ${o.dest}`), origin: o.origin || "Home", destination: o.dest, dates: o.dates, travellers: o.travellers, legs, stops, points, hotel: o.stay ? { name: String(o.stay.name), area: o.stay.area, photos: o.stay.photos || [], panorama: o.stay.panorama || o.stay.panorama_url || undefined } : undefined, assets: { panoramas: [], photos: o.photos || [], glb: modelFor(o.dest) } };
}
