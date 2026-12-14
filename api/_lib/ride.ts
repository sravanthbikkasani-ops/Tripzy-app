/** Server copy of src/utils/bengaluruRideFare.ts so ride escrow is re-priced server-side. Keep both in sync. */
import type { RideFareResult, RideKind } from "../../src/shared/types/tripPlan";
export const AUTO = { base: 30, baseKm: 2, perKm: 15, buffer: 20, night: 1.5 } as const;
export const MINI = { base: 75, baseKm: 4, perKm: 18, buffer: 30 } as const;
export const isNight = (t: string | number | Date): boolean => {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(new Date(t))) % 24;
  return h >= 22 || h < 5;
};
export function rideFare(kind: RideKind, distanceKm: number, pickup: string | number | Date): RideFareResult {
  const km = Math.max(0, Number.isFinite(distanceKm) ? distanceKm : 0);
  if (kind === "auto_rickshaw") {
    const extra = Math.max(0, km - AUTO.baseKm) * AUTO.perKm; const night = isNight(pickup); const mult = night ? AUTO.night : 1;
    return { kind, distanceKm: km, base: AUTO.base, extra_distance: Math.round(extra), pickup_buffer: AUTO.buffer, night_multiplier: mult as 1 | 1.5, is_night_fare: night, total: Math.round((AUTO.base + extra + AUTO.buffer) * mult) };
  }
  const extra = Math.max(0, km - MINI.baseKm) * MINI.perKm;
  return { kind, distanceKm: km, base: MINI.base, extra_distance: Math.round(extra), pickup_buffer: MINI.buffer, night_multiplier: 1, is_night_fare: false, total: Math.round(MINI.base + extra + MINI.buffer) };
}
