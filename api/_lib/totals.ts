/** Server copy of computeTotals (src/utils/planLogic.ts): used to re-price a plan before taking payment. */
import type { FareLine, TripStep, TripTotals } from "../../src/shared/types/tripPlan";
import { rideFare } from "./ride.js";
export const SERVICE_FEE_RATE = 0.03;
export function serverTotals(steps: TripStep[]): TripTotals {
  const lines: FareLine[] = []; let subtotal = 0, taxes = 0, ride = 0;
  for (const s of steps) {
    if (s.type === "transit_leg" && s.ride_task) {
      const r = s.ride_task; const amt = rideFare(r.ride_kind, r.distance_km, r.pickup_time_iso).total; // never trust a client-supplied ride amount
      ride += amt; lines.push({ label: `${s.title} (ride wallet escrow)`, amount: amt }); continue;
    }
    const f = s.fare; if (!f) continue;
    const base = Math.max(0, Math.round(f.base_fare + f.fees.reduce((n, x) => n + x.amount, 0))); subtotal += base;
    if (base > 0) lines.push({ label: s.title, amount: base });
    for (const t of f.taxes) { const a = Math.max(0, Math.round(t.amount)); taxes += a; if (a > 0) lines.push({ label: `${t.label} — ${s.title}`, amount: a }); }
  }
  const tripzy_fee = Math.round(subtotal * SERVICE_FEE_RATE); if (tripzy_fee > 0) lines.push({ label: "Tripzy service fee (3%)", amount: tripzy_fee });
  return { subtotal, taxes, ride_escrow: ride, tripzy_fee, upfront_payable: subtotal + taxes + ride + tripzy_fee, lines };
}
