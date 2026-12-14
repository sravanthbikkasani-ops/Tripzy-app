import type { DiningStep, HotelPhoto, LatLng, ProviderInfo, SightseeingStep, StayLeg, TransitLeg, TransitMode, TripPlan, TripStep } from "../shared/types/tripPlan";
import { buildRideTask, computeTotals, rideFareBreakdown } from "./planLogic";

/** Loose shape of the trip object the existing Tripzy app already produces (Gemini or offline planner). */
export interface LegacyTrip {
  title?: string; subtitle?: string; nights?: number; rooms?: number; oneWay?: boolean; noStay?: boolean; note?: string; tips?: unknown;
  transfer?: { hop: number; label: string; auto: boolean };
  transportOptions?: { mode: string; name: string; cls?: string; duration?: string; totalFare: number; boardingPoint?: string; destDropPoint?: string; note?: string }[];
  selectedTransportIdx?: number;
  stayOptions?: { name: string; area?: string; type?: string; stars?: number; rating?: number; perNight: number; totalStay: number; roomType?: string; amenities?: string[] }[];
  selectedStayIdx?: number;
  days?: { title?: string; stops?: { id?: string; time?: string; mins?: number; cost?: number; name: string; note?: string; walk?: string; planB?: string }[] }[];
}
export interface AdapterOptions {
  pickup: string; dest: string; start: Date; end: Date; pax: number; budget?: number;
  /** supply real photos the host app already has (never invented here) */
  photoOf?: (name: string) => string | undefined;
}
const LEGACY: ProviderInfo = { name: "Tripzy offline planner", state: "estimate", message: "Estimated rates from Tripzy's built-in planner. Live provider prices appear once your backend is connected; exact taxes are confirmed at booking." };
const BENGALURU = /bengaluru|bangalore/i;
const MEAL = /\b(lunch|dinner|breakfast|brunch|cafe|café|restaurant|thali|meal|food|snack|eatery|dhaba|biryani)\b/i;
const MODE: Record<string, TransitMode> = { Trains: "train", Buses: "bus", Flights: "flight", Cabs: "cab" };
const CABIN_BAG: [number, number, number] = [55, 35, 25];

const at = (d: Date, hh: number, mm = 0): Date => { const x = new Date(d); x.setHours(hh, mm, 0, 0); return x; };
const addMin = (d: Date, m: number): Date => new Date(d.getTime() + m * 60_000);
export function parseDurationMin(s?: string): number {
  const h = Number(/(\d+)\s*h/i.exec(s ?? "")?.[1] ?? 0); const m = Number(/(\d+)\s*m/i.exec(s ?? "")?.[1] ?? 0);
  return h * 60 + m || 8 * 60;
}
function parseClock(s: string | undefined, fallback: [number, number]): [number, number] {
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(s ?? ""); if (!m) return fallback;
  let h = Number(m[1]); const mi = Number(m[2] ?? 0); const ap = (m[3] ?? "").toLowerCase();
  if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0; return h > 23 ? fallback : [h, mi];
}
let seq = 0; const nid = (p: string) => `${p}-${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const est = (label: string, base: number, taxes: { label: string; amount: number }[] = []) => ({ base_fare: Math.max(0, Math.round(base)), taxes, fees: [], total: Math.max(0, Math.round(base)) + taxes.reduce((n, t) => n + t.amount, 0), cancellation_rules: [], provider: { ...LEGACY, message: `${label}: ${LEGACY.message}` } });

function transitFromOption(o: NonNullable<LegacyTrip["transportOptions"]>[number], from: string, to: string, depart: Date, pax: number, legs: number, id?: string, altKey?: string): TransitLeg {
  const mode = MODE[o.mode] ?? "bus"; const dur = parseDurationMin(o.duration);
  const perLeg = Math.round(o.totalFare / Math.max(1, legs));
  return {
    id: id ?? nid("tr"), type: "transit_leg", mode, title: `${o.name} to ${to}`, subtitle: `${o.cls ?? ""}${o.cls ? " · " : ""}${o.duration ?? ""} · ${pax} traveller${pax > 1 ? "s" : ""}`.trim(),
    start_iso: depart.toISOString(), end_iso: addMin(depart, dur).toISOString(), duration_min: dur,
    from: { label: o.boardingPoint ?? from }, to: { label: o.destDropPoint ?? to }, operator: o.name, class_or_coach: o.cls,
    fare: est(`${o.mode} fare`, perLeg), cabin_bag_cm: mode === "flight" ? CABIN_BAG : undefined, alt_key: altKey,
  };
}

export function stayFromOption(s: NonNullable<LegacyTrip["stayOptions"]>[number], opts: { nights: number; rooms: number; start: Date; end: Date; photoOf?: AdapterOptions["photoOf"]; id?: string }): StayLeg {
  const gst = Math.round(s.totalStay * 0.12);
  const photo = opts.photoOf?.(s.name); const photos: HotelPhoto[] = photo ? [{ url: photo, room_code: "STD", caption: s.roomType ?? "Room" }] : [];
  return {
    id: opts.id ?? nid("stay"), type: "hotel_checkin", title: `Check-in · ${s.name}`, subtitle: `${s.area ?? ""} · ${s.roomType ?? "Standard Room"}`, hotel_name: s.name, area: s.area, stars: s.stars, rating: s.rating,
    nights: opts.nights, rooms: opts.rooms, per_night: s.perNight, room_name: s.roomType, photos, is_360_verified: false, amenities: s.amenities,
    start_iso: at(opts.start, 14).toISOString(), end_iso: at(opts.end, 11).toISOString(),
    fare: est("Hotel rate", s.totalStay, [{ label: "GST 12%", amount: gst }]), location: { label: `${s.name}, ${s.area ?? ""}` },
  };
}

/** Converts the app's existing trip into the shared TripPlan contract so the new modules render the very same itinerary. */
export function tripToPlan(t: LegacyTrip, o: AdapterOptions): TripPlan {
  const nights = Math.max(1, t.nights ?? 1); const rooms = Math.max(1, t.rooms ?? Math.ceil(o.pax / 2)); const oneWay = !!t.oneWay;
  const origin = o.pickup.split(",")[0] || "Home"; const dest = o.dest.split(",")[0] || t.subtitle || "Destination";
  const tr = t.transportOptions?.[t.selectedTransportIdx ?? 0]; const steps: TripStep[] = [];
  const legs = oneWay ? 1 : 2;
  const hop = t.transfer?.hop ?? 0; const hopMode: TransitMode = t.transfer?.auto === false ? "cab" : "auto";
  const bengaluru = BENGALURU.test(o.pickup);
  const rideStep = (title: string, from: string, to: string, when: Date, city: "origin" | "dest"): TransitLeg => {
    const id = nid("ride");
    const useRide = bengaluru && city === "origin" && tr && tr.mode !== "Cabs";
    if (useRide) {
      const kind = hopMode === "cab" ? "mini_cab" : "auto_rickshaw";
      const task = buildRideTask({ legId: id, kind, pickup: { label: from }, drop: { label: to }, pickupISO: when.toISOString(), distanceKm: 8 });
      return { id, type: "transit_leg", mode: hopMode, title, subtitle: "Last-mile ride · distance estimated until Geoapify routing is connected", start_iso: when.toISOString(), end_iso: addMin(when, 35).toISOString(), duration_min: 35, from: { label: from }, to: { label: to }, ride_task: task, fare: rideFareBreakdown(task.fare, { ...LEGACY, message: "Fare formula applied to an estimated 8 km. Exact distance comes from Geoapify." }) };
    }
    return { id, type: "transit_leg", mode: hopMode, title, subtitle: t.transfer?.label ?? "Local transfer", start_iso: when.toISOString(), end_iso: addMin(when, 30).toISOString(), duration_min: 30, from: { label: from }, to: { label: to }, fare: est("Local transfer", hop) };
  };

  const dep = at(o.start, 7, 0);
  if (tr && tr.mode !== "Cabs") steps.push(rideStep(`Doorstep pickup · ${origin}`, o.pickup, tr.boardingPoint ?? origin, addMin(dep, -60), "origin"));
  if (tr) {
    const leg = transitFromOption(tr, origin, dest, dep, o.pax, legs, undefined, "outbound");
    if (tr.mode === "Cabs") { leg.from = { label: o.pickup }; leg.to = { label: o.dest }; }
    steps.push(leg);
    if (tr.mode !== "Cabs") steps.push(rideStep(`Arrival transfer · ${dest}`, tr.destDropPoint ?? dest, t.noStay ? o.dest : "Your stay", new Date(leg.end_iso!), "dest"));
  }
  const arrival = steps.length ? new Date(steps[steps.length - 1].end_iso ?? dep.toISOString()) : dep;
  const stay = t.stayOptions?.[t.selectedStayIdx ?? 0];
  if (!t.noStay && stay) steps.push(stayFromOption(stay, { nights, rooms, start: o.start, end: o.end, photoOf: o.photoOf }));
  (t.days ?? []).forEach((d, di) => {
    const day = new Date(o.start); day.setDate(day.getDate() + di);
    (d.stops ?? []).forEach((s) => {
      const [h, m] = parseClock(s.time, [9 + di * 0, 30]);
      const start = at(day, h, m); const mins = Math.max(15, Number(s.mins) || 60);
      const base = { id: s.id ?? nid("stop"), title: s.name, subtitle: [s.note, s.walk].filter(Boolean).join(" · "), start_iso: start.toISOString(), end_iso: addMin(start, mins).toISOString(), duration_min: mins, fare: s.cost ? est("Entry / activity", s.cost) : undefined };
      if (MEAL.test(s.name)) steps.push({ ...base, type: "dining" } as DiningStep);
      else steps.push({ ...base, type: "sightseeing", category: "activity", ticket_required: !!s.cost, plan_b: s.planB } as SightseeingStep);
    });
  });
  void arrival;
  if (!oneWay && tr) {
    const back = at(o.end, 15, 0);
    if (tr.mode !== "Cabs") steps.push(rideStep(`Return pickup · ${dest}`, "Your stay", tr.destDropPoint ?? dest, addMin(back, -60), "dest"));
    const rl = transitFromOption(tr, dest, origin, back, o.pax, legs, undefined, "return");
    rl.title = `Return ${tr.name} to ${origin}`; rl.from = { label: tr.destDropPoint ?? dest }; rl.to = { label: tr.boardingPoint ?? origin };
    if (tr.mode === "Cabs") { rl.from = { label: dest }; rl.to = { label: o.pickup }; }
    steps.push(rl);
    if (tr.mode !== "Cabs") steps.push(rideStep(`Doorstep drop · ${origin}`, tr.boardingPoint ?? origin, o.pickup, new Date(rl.end_iso!), "origin"));
  }
  const alt = (key: string, from: string, to: string, when: Date): TransitLeg[] =>
    (t.transportOptions ?? []).filter((_, i) => i !== (t.selectedTransportIdx ?? 0)).map((x) => transitFromOption(x, from, to, when, o.pax, legs, undefined, key));
  const alternatives: TripPlan["alternatives"] = {
    transit: tr ? { outbound: alt("outbound", origin, dest, dep), ...(oneWay ? {} : { return: alt("return", dest, origin, at(o.end, 15)) }) } : {},
    stays: (t.stayOptions ?? []).filter((_, i) => i !== (t.selectedStayIdx ?? 0)).map((s) => stayFromOption(s, { nights, rooms, start: o.start, end: o.end, photoOf: o.photoOf })),
  };
  const noteText = typeof t.note === "string" && t.note ? [t.note] : [];
  return {
    id: nid("plan"), title: t.title ?? `${origin} → ${dest}`, origin: { label: o.pickup }, destination: { label: o.dest }, start_iso: o.start.toISOString(), end_iso: o.end.toISOString(),
    travellers: o.pax, rooms, budget: o.budget, steps, alternatives, totals: computeTotals(steps), generated_by: LEGACY, notes: noteText, version: 1,
  };
}
export type { LatLng };
