import type {
  FareBreakdown, FareLine, Inr, NammaYatriBookingTask, ProviderInfo, RideFareResult, StayLeg, TransitLeg, TripPlan, TripStep, TripTotals,
} from "../shared/types/tripPlan";
import { calcRideFare, triggerTimeFor } from "./bengaluruRideFare";

export const SERVICE_FEE_RATE = 0.03;

export const isRide = (s: TripStep): s is TransitLeg & { ride_task: NammaYatriBookingTask } => s.type === "transit_leg" && !!s.ride_task;

/** Ride legs are collected as escrow and pass through at cost; everything else carries the 3 % Tripzy fee (on the pre-tax amount). */
export function computeTotals(steps: TripStep[]): TripTotals {
  const lines: FareLine[] = [];
  let subtotal = 0; let taxes = 0; let ride = 0;
  for (const s of steps) {
    if (isRide(s)) {
      const amt = s.ride_task.escrow_amount; ride += amt;
      lines.push({ label: `${s.title} (ride wallet escrow)`, amount: amt });
      continue;
    }
    const f = s.fare; if (!f) continue;
    const base = Math.max(0, Math.round(f.base_fare + f.fees.reduce((n, x) => n + x.amount, 0)));
    subtotal += base;
    if (base > 0) lines.push({ label: s.title, amount: base });
    for (const t of f.taxes) { const a = Math.max(0, Math.round(t.amount)); taxes += a; if (a > 0) lines.push({ label: `${t.label} — ${s.title}`, amount: a }); }
  }
  const tripzy_fee = Math.round(subtotal * SERVICE_FEE_RATE);
  if (tripzy_fee > 0) lines.push({ label: "Tripzy service fee (3%)", amount: tripzy_fee });
  return { subtotal, taxes, ride_escrow: ride, tripzy_fee, upfront_payable: subtotal + taxes + ride + tripzy_fee, lines };
}

export function withSteps(plan: TripPlan, steps: TripStep[]): TripPlan {
  const sorted = [...steps]; // order is the user's / planner's order; times are re-flowed by callers when needed
  return { ...plan, steps: sorted, totals: computeTotals(sorted), version: plan.version + 1 };
}

export const removeStep = (plan: TripPlan, id: string): TripPlan => withSteps(plan, plan.steps.filter((s) => s.id !== id));

/** Swap the hotel: keeps the check-in time and number of nights/rooms of the plan */
export function swapStay(plan: TripPlan, next: StayLeg): TripPlan {
  const i = plan.steps.findIndex((s) => s.type === "hotel_checkin");
  const keep = i >= 0 ? (plan.steps[i] as StayLeg) : null;
  const merged: StayLeg = { ...next, nights: keep?.nights ?? next.nights, rooms: keep?.rooms ?? next.rooms, start_iso: keep?.start_iso ?? next.start_iso, end_iso: keep?.end_iso ?? next.end_iso };
  const steps = i >= 0 ? plan.steps.map((s, k) => (k === i ? merged : s)) : [...plan.steps, merged];
  return withSteps(plan, steps);
}

/** Swap an intercity leg for an alternative, keeping its position and departure date */
export function swapTransit(plan: TripPlan, legId: string, next: TransitLeg): TripPlan {
  const i = plan.steps.findIndex((s) => s.id === legId);
  if (i < 0) return plan;
  const old = plan.steps[i] as TransitLeg;
  const dep = new Date(old.start_iso); const nd = new Date(next.start_iso);
  dep.setHours(nd.getHours(), nd.getMinutes(), 0, 0);
  const dur = next.duration_min ?? Math.max(0, (new Date(next.end_iso ?? next.start_iso).getTime() - nd.getTime()) / 60000);
  const merged: TransitLeg = { ...next, id: old.id, alt_key: old.alt_key ?? next.alt_key, start_iso: dep.toISOString(), end_iso: new Date(dep.getTime() + dur * 60000).toISOString() };
  return withSteps(plan, plan.steps.map((s, k) => (k === i ? merged : s)));
}

/** Re-price a Bengaluru ride leg after Geoapify returns the real route distance */
export function withRideDistance(plan: TripPlan, legId: string, distanceKm: number, provider: ProviderInfo): TripPlan {
  const steps = plan.steps.map((s) => {
    if (s.id !== legId || s.type !== "transit_leg" || !s.ride_task) return s;
    const t = s.ride_task;
    const fare: RideFareResult = calcRideFare(t.ride_kind, { distanceKm, pickupTime: t.pickup_time_iso });
    const ride_task: NammaYatriBookingTask = { ...t, distance_km: distanceKm, fare, escrow_amount: fare.total };
    return { ...s, ride_task, fare: rideFareBreakdown(fare, provider) };
  });
  return withSteps(plan, steps);
}

export function rideFareBreakdown(r: RideFareResult, provider: ProviderInfo): FareBreakdown {
  const sub = r.base + r.extra_distance + r.pickup_buffer;
  const fees: FareLine[] = [{ label: "Pickup buffer", amount: r.pickup_buffer }];
  if (r.is_night_fare) fees.push({ label: "1.5x Night Fare (10 PM – 5 AM)", amount: r.total - sub });
  return { base_fare: r.base + r.extra_distance, taxes: [], fees, total: r.total, cancellation_rules: [{ from_hours_before: 0, refund_percent: 100, note: "Refunded to the ride wallet if the ride is cancelled before the T − 15 booking window." }], provider };
}

export function buildRideTask(args: {
  legId: string; kind: "auto_rickshaw" | "mini_cab"; pickup: { label: string }; drop: { label: string }; pickupISO: string; distanceKm: number;
}): NammaYatriBookingTask {
  const fare = calcRideFare(args.kind, { distanceKm: args.distanceKm, pickupTime: args.pickupISO });
  return {
    leg_id: args.legId, ride_kind: args.kind, pickup: args.pickup, drop: args.drop, pickup_time_iso: args.pickupISO,
    trigger_time_iso: triggerTimeFor(args.pickupISO).toISOString(), distance_km: args.distanceKm, fare, escrow_amount: fare.total,
    escrow_state: "awaiting_payment", status: "scheduled",
  };
}

export const stepsOfType = <T extends TripStep["type"]>(plan: TripPlan, type: T) => plan.steps.filter((s): s is Extract<TripStep, { type: T }> => s.type === type);
export const stayOf = (plan: TripPlan): StayLeg | undefined => plan.steps.find((s): s is StayLeg => s.type === "hotel_checkin");
export const rideTasks = (plan: TripPlan): NammaYatriBookingTask[] => plan.steps.filter(isRide).map((s) => s.ride_task);

export const fmtINR = (n: Inr): string => `₹${Math.round(n).toLocaleString("en-IN")}`;
export const fmtTime = (iso: string): string => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
export const fmtDate = (iso: string): string => new Date(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
export const fmtDur = (min?: number): string => { if (!min && min !== 0) return ""; const h = Math.floor(min / 60); const m = Math.round(min % 60); return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`; };
