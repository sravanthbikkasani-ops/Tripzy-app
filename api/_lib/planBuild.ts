import { randomUUID } from "node:crypto";
import { addDays, clamp, istIso, istMs, istToday, providerInfo, env } from "./http.js";
import { geminiJson } from "./gemini.js";
import { geocode, route } from "./geo.js";
import { rideFare, isNight } from "./ride.js";
import { serverTotals } from "./totals.js";
import { PLANNER_SYSTEM, budgetNote, repairDay } from "./planQuality.js";
import { searchFlights } from "./flights.js";
import { searchTrains } from "./trains.js";
import { searchHotels, hotelbedsConfigured } from "./hotelbeds.js";
import type { FareBreakdown, FlightOffer, PlanRequest, StayLeg, TransitLeg, TripPlan, TripStep } from "../../src/shared/types/tripPlan";

/* ----------------------------- Gemini contract ---------------------------- */
const SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" }, origin: { type: "STRING" }, destination: { type: "STRING" }, nights: { type: "INTEGER" },
    transport_mode: { type: "STRING", enum: ["train", "flight", "bus", "cab"] },
    outbound_departure_hhmm: { type: "STRING" }, return_departure_hhmm: { type: "STRING" }, one_way: { type: "BOOLEAN" },
    estimated_intercity_hours: { type: "NUMBER" }, estimated_intercity_fare_per_person_inr: { type: "INTEGER" },
    hotel_area: { type: "STRING" }, estimated_hotel_per_night_inr: { type: "INTEGER" },
    days: { type: "ARRAY", items: { type: "OBJECT", properties: { items: { type: "ARRAY", items: { type: "OBJECT", properties: {
      kind: { type: "STRING", enum: ["sightseeing", "dining"] }, title: { type: "STRING" }, subtitle: { type: "STRING" }, area: { type: "STRING" }, time_hhmm: { type: "STRING" }, duration_min: { type: "INTEGER" },
      category: { type: "STRING", enum: ["monument", "nature", "museum", "temple", "market", "activity"] }, cuisine: { type: "STRING" }, ticket_required: { type: "BOOLEAN" }, plan_b: { type: "STRING" },
    }, required: ["kind", "title", "time_hhmm", "duration_min"] } } }, required: ["items"] } },
    notes: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["title", "origin", "destination", "nights", "transport_mode", "days", "estimated_intercity_fare_per_person_inr", "estimated_hotel_per_night_inr"],
};
const hhmm = (v: unknown, dflt: string) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : dflt);
const trim = (v: unknown, n: number) => String(v ?? "").slice(0, n);
const money = (v: unknown, lo: number, hi: number, dflt: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? clamp(n, lo, hi) : dflt; };
const nid = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;
const isBlr = (s: string) => /bengaluru|bangalore/i.test(s);

const fare = (total: number, state: "live" | "estimate", name: string, message: string): FareBreakdown =>
  ({ base_fare: total, taxes: [], fees: [], total, cancellation_rules: [], provider: providerInfo(name, state, message) });

export async function buildPlan(req: PlanRequest): Promise<TripPlan> {
  const pax = clamp(req.travellers ?? 2, 1, 20); const rooms = Math.max(1, Math.ceil(pax / 2));
  const start = req.start_date ?? addDays(istToday(), 7);
  const want = [
    `Trip request: ${req.prompt || `Trip to ${req.destination}`}`, req.origin ? `From: ${req.origin}` : "", req.destination ? `Destination: ${req.destination}` : "",
    `Start date: ${start}`, req.nights ? `Nights: ${req.nights}` : "", `Travellers: ${pax}`, req.budget ? `Total budget INR: ${req.budget}` : "", req.language ? `Traveller language: ${req.language}` : "",
  ].filter(Boolean).join("\n");
  const { data: g, model } = await geminiJson(PLANNER_SYSTEM, want, SCHEMA);

  const nights = clamp(Math.round(Number(req.nights ?? g.nights) || 3), 1, 14);
  const origin = trim(req.origin || g.origin, 80) || "Your city"; const destination = trim(req.destination || g.destination, 80);
  if (!destination) throw new Error("no destination");
  const end = addDays(start, nights);
  const mode = (["train", "flight", "bus", "cab"].includes(g.transport_mode) ? g.transport_mode : "train") as "train" | "flight" | "bus" | "cab";
  const oneWay = !!g.one_way;
  const notes: string[] = (Array.isArray(g.notes) ? g.notes : []).slice(0, 4).map((n: unknown) => trim(n, 160));
  const steps: TripStep[] = [];

  /* ---- intercity legs: live when a provider is configured, otherwise a clearly labelled Gemini estimate ---- */
  const estFare = money(g.estimated_intercity_fare_per_person_inr, 0, 200000, 1500) * pax;
  const estHours = clamp(Number(g.estimated_intercity_hours) || 8, 0.5, 40);
  const alternatives: TripPlan["alternatives"] = { transit: {}, stays: [] };
  const intercity = async (dateStr: string, from: string, to: string, key: "outbound" | "return", defaultHhmm: string): Promise<TransitLeg> => {
    const base = { id: nid(key === "outbound" ? "out" : "ret"), type: "transit_leg" as const, mode, from: { label: from }, to: { label: to }, alt_key: key };
    try {
      if (mode === "flight" && env("SERPAPI_KEY")) {
        const r = await searchFlights({ from, to, date: dateStr, adults: pax });
        const ok = r.offers.filter((o) => { const h = Number(o.depart_iso.slice(11, 13)); return h >= 5 && h <= 21; });
        const sorted = [...(ok.length ? ok : r.offers)].sort((a, b) => a.fare.total - b.fare.total); const pick: FlightOffer | undefined = sorted[0];
        if (pick) {
          alternatives.transit[key] = sorted.slice(1, 4).map((o) => ({ ...base, id: nid("alt"), title: `${o.airline} ${o.flight_no}`, subtitle: `${o.cabin} · ${o.stops ? `${o.stops} stop` : "Non-stop"}`, start_iso: o.depart_iso, end_iso: o.arrive_iso, duration_min: o.duration_min, operator: o.airline, service_no: o.flight_no, fare: o.fare, cabin_bag_cm: o.cabin_bag_cm }));
          return { ...base, title: `${pick.airline} ${pick.flight_no}`, subtitle: `${pick.cabin} · ${pick.stops ? `${pick.stops} stop` : "Non-stop"}`, start_iso: pick.depart_iso, end_iso: pick.arrive_iso, duration_min: pick.duration_min, operator: pick.airline, service_no: pick.flight_no, fare: pick.fare, cabin_bag_cm: pick.cabin_bag_cm };
        }
      }
      if (mode === "train" && env("RAPIDAPI_IRCTC_KEY") && env("RAPIDAPI_IRCTC_HOST")) {
        const r = await searchTrains({ from, to, date: dateStr });
        const cands = r.trains.flatMap((t) => t.classes.filter((c) => !/regret|not available|no room/i.test(c.status)).map((c) => ({ t, c }))).sort((a, b) => a.c.fare.total - b.c.fare.total);
        const mk = ({ t, c }: (typeof cands)[number]): TransitLeg => { const f = { ...c.fare, base_fare: c.fare.base_fare * pax, taxes: c.fare.taxes.map((x) => ({ ...x, amount: x.amount * pax })), fees: c.fare.fees.map((x) => ({ ...x, amount: x.amount * pax })), total: c.fare.total * pax }; return { ...base, id: nid("trn"), title: `${t.name} (${t.train_no})`, subtitle: `${c.class_code} · ${c.status}`, start_iso: t.depart_iso, end_iso: t.arrive_iso, duration_min: t.duration_min, operator: t.name, service_no: t.train_no, class_or_coach: c.class_code, from: { label: t.from_code }, to: { label: t.to_code }, fare: f }; };
        if (cands[0]) { alternatives.transit[key] = cands.slice(1, 4).map(mk); return mk(cands[0]); }
      }
    } catch { notes.push(`Live ${mode} fares were unavailable for ${dateStr}; showing an estimate instead.`); }
    const dep = istMs(dateStr, hhmm(key === "outbound" ? g.outbound_departure_hhmm : g.return_departure_hhmm, defaultHhmm));
    return { ...base, title: `${mode[0].toUpperCase()}${mode.slice(1)} to ${to.split(",")[0]}`, subtitle: "Estimated — exact service chosen at booking", start_iso: istIso(dep), end_iso: istIso(dep + estHours * 3600_000), duration_min: Math.round(estHours * 60),
      fare: fare(estFare, "estimate", "Gemini estimate", "Rough market estimate, not a quote. Your concierge confirms the exact fare before anything is booked."), ...(mode === "flight" ? { cabin_bag_cm: [55, 35, 25] as [number, number, number] } : {}) };
  };
  const [outbound, back, hotelRes] = await Promise.all([
    intercity(start, origin, destination, "outbound", "07:00"),
    oneWay ? Promise.resolve(null) : intercity(end, destination, origin, "return", "17:00"),
    (async () => {
      if (!hotelbedsConfigured() || !env("GEOAPIFY_API_KEY")) return null;
      try { return await searchHotels({ destination, checkin: start, checkout: end, adults: pax, rooms, budget_per_night: req.budget ? Math.round((req.budget * 0.4) / nights / rooms) : undefined }, { maxOffers: 10 }); }
      catch { notes.push("Live hotel rates were unavailable; showing an estimate instead."); return null; }
    })(),
  ]);

  /* ---- Bengaluru door-to-door: pickup ride via Namma Yatri concierge (Bengaluru only) ---- */
  const outStart = Date.parse(outbound.start_iso);
  if (isBlr(origin) && (mode === "flight" || mode === "train")) {
    const hub = mode === "flight" ? "Kempegowda International Airport, Bengaluru" : "KSR Bengaluru City Junction";
    const lead = (mode === "flight" ? 180 : 75) * 60_000; const pickup = outStart - lead - 25 * 60_000;
    let km = 10; let rt; let state: "live" | "estimate" = "estimate"; let msg = "Distance is estimated until Geoapify routing is configured.";
    try { if (env("GEOAPIFY_API_KEY")) { const [a, b] = await Promise.all([geocode(origin), geocode(hub)]); rt = await route(a.coords, b.coords, "drive"); km = rt.distance_km; msg = "Distance from the city centre; refined when your pickup address is confirmed."; } } catch { /* keep estimate */ }
    const kind = mode === "flight" ? "mini_cab" : "auto_rickshaw"; const rf = rideFare(kind, km, pickup); const id = nid("ride");
    steps.push({ id, type: "transit_leg", mode: kind === "mini_cab" ? "cab" : "auto", title: `Doorstep pickup · ${origin.split(",")[0]}`, subtitle: `${kind === "mini_cab" ? "Mini cab" : "Auto"} to ${mode === "flight" ? "airport" : "station"}${isNight(pickup) ? " · night fare" : ""}`, start_iso: istIso(pickup), duration_min: rt?.duration_min,
      from: { label: origin }, to: { label: hub }, route: rt, fare: fare(rf.total, state, "Tripzy ride fare", msg),
      ride_task: { leg_id: id, ride_kind: kind, pickup: { label: origin }, drop: { label: hub }, pickup_time_iso: istIso(pickup), trigger_time_iso: istIso(pickup - 15 * 60_000), distance_km: km, fare: rf, escrow_amount: rf.total, escrow_state: "awaiting_payment", status: "scheduled" } });
  }
  steps.push(outbound);

  /* ---- stay ---- */
  const arrive = outbound.end_iso ? Date.parse(outbound.end_iso) : outStart + estHours * 3600_000;
  const checkinMs = Math.max(arrive + 45 * 60_000, istMs(start, "12:00"));
  const area = trim(g.hotel_area, 60) || destination.split(",")[0];
  const offers = hotelRes?.offers ?? [];
  const best = [...offers].sort((a, b) => (Number(b.stars ?? 0) >= 3 ? 1 : 0) - (Number(a.stars ?? 0) >= 3 ? 1 : 0) || a.rates[0].total - b.rates[0].total)[0];
  const stayOf = (o: (typeof offers)[number]): StayLeg => { const r = o.rates[0]; return { id: nid("stay"), type: "hotel_checkin", title: `Check-in · ${o.name}`, hotel_name: o.name, area: o.area, stars: o.stars, nights, rooms, rate_key: r.rate_key, room_name: r.room_name, per_night: r.net_per_night, photos: o.photos, is_360_verified: o.is_360_verified, panorama_url: o.panorama_url, start_iso: istIso(checkinMs), end_iso: istIso(istMs(end, "11:00")),
    fare: { base_fare: r.total, taxes: [], fees: [], total: r.total, cancellation_rules: r.cancellation_rules, provider: providerInfo("Hotelbeds", "live", r.board) } }; };
  const stay: StayLeg = best ? stayOf(best) : {
    id: nid("stay"), type: "hotel_checkin", title: `Check-in · Stay in ${area}`, hotel_name: `Hotel in ${area} (to be confirmed)`, area, nights, rooms, per_night: money(g.estimated_hotel_per_night_inr, 300, 100000, 2500) * rooms, photos: [], is_360_verified: false,
    start_iso: istIso(checkinMs), end_iso: istIso(istMs(end, "11:00")),
    fare: fare(money(g.estimated_hotel_per_night_inr, 300, 100000, 2500) * rooms * nights, "estimate", "Gemini estimate", "Rough market estimate, not a quote. Tripzy confirms the property and exact rate before booking."),
  };
  alternatives.stays = offers.filter((o) => o !== best).slice(0, 4).map(stayOf);
  steps.push(stay);

  /* ---- sightseeing & dining ---- */
  const days: any[] = Array.isArray(g.days) ? g.days.slice(0, nights + 1) : []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const seenTitles = new Set<string>(); const fixLog: string[] = [];
  days.forEach((d, di) => {
    const date = addDays(start, di); let cursor = di === 0 ? checkinMs + 30 * 60_000 : 0; const dayStart = istMs(date, "00:00");
    const lastDay = di === nights; const backStart = back ? Date.parse(back.start_iso) : 0;
    const rep = repairDay(Array.isArray(d.items) ? d.items : [], { seen: seenTitles, firstStartMin: di === 0 ? Math.max(9 * 60, Math.ceil((checkinMs + 30 * 60_000 - dayStart) / 60_000 / 15) * 15) : 9 * 60, lastEndMin: lastDay && !oneWay ? Math.min(13 * 60, Math.max(10 * 60, Math.floor((backStart - 3 * 3600_000 - dayStart) / 60_000))) : 22 * 60 + 30 });
    fixLog.push(...rep.fixes);
    for (const it of rep.items as any[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
      let t = istMs(date, hhmm(it.time_hhmm, "10:00")); if (t < cursor) t = cursor;
      if (!oneWay && di === nights && back && t > Date.parse(back.start_iso) - 3 * 3600_000) continue; // never schedule over the return journey
      const dur = clamp(Math.round(Number(it.duration_min) || 60), 20, 360); cursor = t + dur * 60_000;
      const common = { id: nid(it.kind === "dining" ? "din" : "sight"), title: trim(it.title, 80), subtitle: trim(it.subtitle, 120) || undefined, start_iso: istIso(t), end_iso: istIso(cursor), duration_min: dur };
      steps.push(it.kind === "dining" ? { ...common, type: "dining", cuisine: trim(it.cuisine, 40) || undefined } : { ...common, type: "sightseeing", category: (["monument", "nature", "museum", "temple", "market", "activity"].includes(it.category) ? it.category : "activity"), ticket_required: !!it.ticket_required, plan_b: trim(it.plan_b, 120) || undefined });
    }
  });
  if (back) steps.push(back);
  if (fixLog.length) notes.push(`Tripzy tidied the day plans: ${[...new Set(fixLog)].slice(0, 3).join("; ")}.`);
  steps.sort((a, b) => Date.parse(a.start_iso) - Date.parse(b.start_iso));

  const bn = budgetNote(serverTotals(steps).upfront_payable, req.budget); if (bn) notes.push(bn);
  const live = steps.filter((s) => s.fare?.provider.state === "live").length; const est = steps.filter((s) => s.fare?.provider.state === "estimate").length;
  notes.push(`${live} priced item${live === 1 ? "" : "s"} from live providers, ${est} estimated. Sightseeing and meals are paid at the venue.`);
  return {
    id: nid("plan"), title: trim(g.title, 90) || `${nights + 1} days in ${destination.split(",")[0]}`, origin: { label: origin }, destination: { label: destination },
    start_iso: istIso(istMs(start, "00:00")), end_iso: istIso(istMs(end, "23:59")), travellers: pax, rooms, budget: req.budget, steps, alternatives, totals: serverTotals(steps),
    generated_by: providerInfo(`Gemini (${model})`, "live", "Itinerary generated by Gemini; prices are labelled per item."), notes, version: 1,
  };
}
