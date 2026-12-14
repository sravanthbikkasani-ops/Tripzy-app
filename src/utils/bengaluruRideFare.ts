import type { FareCalcInput, RideFareResult, RideKind, Inr } from "../shared/types/tripPlan";

/**
 * Bengaluru last-mile fare utility (Auto Rickshaw + Mini Cab).
 * Inputs come from Geoapify routing (`distanceKm`) and the scheduled pickup timestamp (`pickupTime`).
 *
 * Auto Rickshaw : ₹30 base (first 2.0 km) + ₹15 per extra km + ₹20 pickup buffer.
 *                 Night fare 10:00 PM–5:00 AM (IST): the whole calculated fare × 1.5.
 * Mini Cab      : ₹75 base (first 4.0 km) + ₹18 per extra km + ₹30 pickup buffer. No night multiplier.
 * Amounts are rounded to whole rupees only once, at the end.
 */
export const AUTO = { base: 30, baseKm: 2, perKm: 15, buffer: 20, nightMultiplier: 1.5 } as const;
export const MINI_CAB = { base: 75, baseKm: 4, perKm: 18, buffer: 30 } as const;
export const NAMMA_YATRI_TRIGGER_MIN = 15;
export const NIGHT_BADGE = "1.5x Night Fare (10 PM – 5 AM)";

const toDate = (t: Date | string | number): Date => (t instanceof Date ? t : new Date(t));

/** Hour (0–23) and minute of a timestamp on the Bengaluru wall clock, independent of the device time zone. */
export function istClock(t: Date | string | number): { hour: number; minute: number } {
  const d = toDate(t);
  if (Number.isNaN(d.getTime())) throw new RangeError("Invalid pickupTime");
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const num = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { hour: num("hour"), minute: num("minute") };
}

/** Night window is 22:00 (inclusive) → 05:00 (exclusive) */
export function isNightFare(pickupTime: Date | string | number): boolean {
  const { hour } = istClock(pickupTime);
  return hour >= 22 || hour < 5;
}

const cleanKm = (km: number): number => {
  if (!Number.isFinite(km) || km < 0) throw new RangeError("distanceKm must be a non-negative number");
  return km;
};

export function calcAutoFare({ distanceKm, pickupTime }: FareCalcInput): RideFareResult {
  const km = cleanKm(distanceKm);
  const extra = Math.max(0, km - AUTO.baseKm) * AUTO.perKm;
  const night = isNightFare(pickupTime);
  const mult = night ? AUTO.nightMultiplier : 1;
  const total = Math.round((AUTO.base + extra + AUTO.buffer) * mult);
  return { kind: "auto_rickshaw", distanceKm: km, base: AUTO.base, extra_distance: Math.round(extra), pickup_buffer: AUTO.buffer, night_multiplier: mult as 1 | 1.5, is_night_fare: night, total };
}

export function calcMiniCabFare({ distanceKm, pickupTime }: FareCalcInput): RideFareResult {
  const km = cleanKm(distanceKm);
  toDate(pickupTime); // validated for symmetry with auto
  const extra = Math.max(0, km - MINI_CAB.baseKm) * MINI_CAB.perKm;
  const total = Math.round(MINI_CAB.base + extra + MINI_CAB.buffer);
  return { kind: "mini_cab", distanceKm: km, base: MINI_CAB.base, extra_distance: Math.round(extra), pickup_buffer: MINI_CAB.buffer, night_multiplier: 1, is_night_fare: false, total };
}

export function calcRideFare(kind: RideKind, input: FareCalcInput): RideFareResult {
  return kind === "auto_rickshaw" ? calcAutoFare(input) : calcMiniCabFare(input);
}

/** T − 15 minutes: when the concierge opens the manual Namma Yatri booking window */
export function triggerTimeFor(pickupTime: Date | string | number): Date {
  return new Date(toDate(pickupTime).getTime() - NAMMA_YATRI_TRIGGER_MIN * 60_000);
}

export const formatInr = (n: Inr): string => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** Line items for a fare receipt */
export function rideFareLines(r: RideFareResult): { label: string; amount: Inr }[] {
  const lines = [{ label: `Base fare (first ${r.kind === "auto_rickshaw" ? AUTO.baseKm : MINI_CAB.baseKm} km)`, amount: r.base }];
  if (r.extra_distance > 0) lines.push({ label: `Extra distance (${(r.distanceKm - (r.kind === "auto_rickshaw" ? AUTO.baseKm : MINI_CAB.baseKm)).toFixed(1)} km)`, amount: r.extra_distance });
  lines.push({ label: "Pickup buffer", amount: r.pickup_buffer });
  if (r.is_night_fare) {
    const sub = r.base + r.extra_distance + r.pickup_buffer;
    lines.push({ label: NIGHT_BADGE, amount: r.total - sub });
  }
  return lines;
}
