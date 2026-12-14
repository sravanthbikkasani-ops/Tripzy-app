import { createHash } from "node:crypto";
import { HttpError, clamp, env, providerInfo, requireEnv, upstream } from "./http.js";
import { geocode } from "./geo.js";
import type { CancellationRule, CheckRateResponse, HotelOffer, HotelPhoto, HotelRoomRate, HotelSearchRequest, HotelSearchResponse } from "../../src/shared/types/tripPlan";

/** Preview deployments use Hotelbeds' test host (evaluation keys only work there); Production uses the live host. Change here if your contract differs. */
const host = () => (process.env.VERCEL_ENV === "production" ? "https://api.hotelbeds.com" : "https://api.test.hotelbeds.com");

/** Hotelbeds auth: X-Signature = SHA-256 hex of (apiKey + secret + unix-seconds). */
export function hotelbedsHeaders(now = Date.now()): Record<string, string> {
  const [key, secret] = requireEnv("Hotelbeds", "HOTELBEDS_API_KEY", "HOTELBEDS_SECRET");
  const ts = Math.floor(now / 1000);
  return { "Api-key": key, "X-Signature": createHash("sha256").update(key + secret + ts).digest("hex"), Accept: "application/json", "Content-Type": "application/json" };
}

const nightsBetween = (a: string, b: string) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 86400_000));

/** Hotelbeds cancellationPolicies [{amount, from}] -> refund rules: free until `from`, then (100 - penalty%) refund. */
export function cancellationRules(policies: { amount?: string | number; from?: string }[] | undefined, net: number, checkin: string, nonRefundable: boolean): CancellationRule[] {
  if (nonRefundable) return [{ from_hours_before: 0, refund_percent: 0, note: "Non-refundable rate" }];
  if (!policies?.length) return [];
  const rules: CancellationRule[] = []; const ci = Date.parse(`${checkin}T00:00:00+05:30`);
  const sorted = [...policies].filter((p) => p.from).sort((a, b) => Date.parse(a.from!) - Date.parse(b.from!));
  sorted.forEach((p, i) => {
    const hours = Math.max(0, Math.round((ci - Date.parse(p.from!)) / 3600_000));
    const pct = clamp(Math.round((Number(p.amount) / Math.max(net, 1)) * 100), 0, 100);
    if (i === 0) rules.push({ from_hours_before: hours, refund_percent: 100, note: "Free cancellation until this point" });
    rules.push({ from_hours_before: i + 1 < sorted.length ? Math.max(0, Math.round((ci - Date.parse(sorted[i + 1].from!)) / 3600_000)) : 0, refund_percent: 100 - pct, note: `${pct}% cancellation charge` });
  });
  return rules;
}

function assertInr(currency: unknown) {
  if (currency && currency !== "INR") throw new HttpError(502, `Hotelbeds returned prices in ${String(currency)}. Ask Hotelbeds to enable INR on your account — Tripzy never converts currency silently.`);
}

/** Splits `adults` over `rooms` into Hotelbeds occupancies (rooms grouped by identical adult count). */
export function occupancies(adults: number, rooms: number) {
  const r = Math.min(rooms, adults); const base = Math.floor(adults / r); const extra = adults % r;
  const occ: { rooms: number; adults: number; children: number }[] = [];
  if (extra) occ.push({ rooms: extra, adults: base + 1, children: 0 });
  if (r - extra) occ.push({ rooms: r - extra, adults: base, children: 0 });
  return occ;
}

async function photosFor(codes: number[]): Promise<Map<number, HotelPhoto[]>> {
  const out = new Map<number, HotelPhoto[]>(); if (!codes.length) return out;
  try {
    const d = await upstream("Hotelbeds Content", `${host()}/hotel-content-api/1.0/hotels?codes=${codes.join(",")}&fields=images&language=ENG&from=1&to=${codes.length}`, { headers: hotelbedsHeaders() }, 12_000);
    for (const h of d?.hotels ?? []) {
      const imgs = [...(h.images ?? [])].sort((a: any, b: any) => (a.visualOrder ?? 99) - (b.visualOrder ?? 99)).slice(0, 10); // eslint-disable-line @typescript-eslint/no-explicit-any
      out.set(h.code, imgs.map((i: any) => ({ url: `https://photos.hotelbeds.com/giata/bigger/${i.path}`, room_code: String(i.roomCode ?? i.type?.code ?? "GEN"), caption: i.type?.description?.content }))); // eslint-disable-line @typescript-eslint/no-explicit-any
    }
  } catch { /* photos are optional: offers still return */ }
  return out;
}

export async function searchHotels(req: HotelSearchRequest, opts: { maxOffers?: number } = {}): Promise<HotelSearchResponse> {
  const headers = hotelbedsHeaders(); // throws PendingError first when keys are missing
  const where = await geocode(req.destination);
  const nights = nightsBetween(req.checkin, req.checkout);
  const body = {
    stay: { checkIn: req.checkin, checkOut: req.checkout }, occupancies: occupancies(req.adults, req.rooms),
    geolocation: { latitude: where.coords.lat, longitude: where.coords.lng, radius: 15, unit: "km" },
    filter: { paymentType: "AT_WEB", ...(req.budget_per_night ? { maxRate: Math.round(req.budget_per_night * nights * req.rooms) } : {}) },
  };
  const d = await upstream("Hotelbeds", `${host()}/hotel-api/1.0/hotels`, { method: "POST", headers, body: JSON.stringify(body) }, 25_000);
  const hotels: any[] = d?.hotels?.hotels ?? []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const cap = opts.maxOffers ?? 20;
  const picked = hotels.filter((h) => h.rooms?.length).sort((a, b) => Number(a.minRate) - Number(b.minRate)).slice(0, cap);
  picked.forEach((h) => assertInr(h.currency));
  const photos = await photosFor(picked.map((h) => h.code));
  const offers: HotelOffer[] = picked.map((h) => {
    const rates: HotelRoomRate[] = [];
    for (const room of h.rooms) for (const r of room.rates ?? []) {
      const net = Number(r.net); if (!Number.isFinite(net)) continue;
      const atHotel = (r.taxes?.taxes ?? []).filter((t: any) => t.included === false && Number(t.amount) > 0).reduce((n: number, t: any) => n + Number(t.amount), 0); // eslint-disable-line @typescript-eslint/no-explicit-any
      rates.push({
        rate_key: r.rateKey, room_code: room.code, room_name: room.name,
        board: `${r.boardName ?? "Room only"}${atHotel ? ` · ₹${Math.round(atHotel).toLocaleString("en-IN")} local taxes payable at the hotel` : ""}`,
        net_per_night: Math.round(net / nights), taxes: [], total: Math.round(net), // taxes included in `net` are not added twice; pay-at-hotel taxes are NOT part of the upfront total
        cancellation_rules: cancellationRules(r.cancellationPolicies, net, req.checkin, r.rateClass === "NRF"),
      });
    }
    rates.sort((a, b) => a.total - b.total);
    const stars = parseInt(String(h.categoryCode ?? "").slice(0, 1), 10);
    return {
      hotel_code: String(h.code), name: h.name, area: h.zoneName ?? h.destinationName, stars: Number.isFinite(stars) ? stars : undefined,
      coords: h.latitude ? { lat: Number(h.latitude), lng: Number(h.longitude) } : undefined,
      photos: photos.get(h.code) ?? [], rates: rates.slice(0, 8), is_360_verified: false, source: "hotelbeds" as const,
    };
  }).filter((o) => o.rates.length);
  return { offers, provider: providerInfo("Hotelbeds", "live", "Live availability. Always CheckRate before booking.") };
}

/**
 * Hotelbeds CheckRate. `expected_total` is optional: the client does not send it today, so `changed` is only
 * reported when the caller supplies the price it last showed; otherwise the confirmed price is returned as-is.
 */
export async function checkRate(rateKey: string, expectedTotal?: number): Promise<CheckRateResponse> {
  const headers = hotelbedsHeaders();
  const d = await upstream("Hotelbeds CheckRate", `${host()}/hotel-api/1.0/checkrates`, { method: "POST", headers, body: JSON.stringify({ rooms: [{ rateKey }] }) }, 20_000);
  const h = d?.hotel; const rate = h?.rooms?.[0]?.rates?.[0];
  if (!rate) throw new HttpError(422, "This room is no longer available. Please search again.");
  assertInr(h.currency);
  const net = Number(rate.net);
  const atHotel = (rate.taxes?.taxes ?? []).filter((t: any) => t.included === false && Number(t.amount) > 0); // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    rate_key: rate.rateKey ?? rateKey, changed: expectedTotal !== undefined && Math.abs(Math.round(net) - expectedTotal) >= 1, total: Math.round(net),
    taxes: [], cancellation_rules: cancellationRules(rate.cancellationPolicies, net, String(h.checkIn ?? ""), rate.rateClass === "NRF"),
    provider: providerInfo("Hotelbeds CheckRate", "live", atHotel.length ? "Local taxes shown by the hotel are payable at the property." : "Rate confirmed with the supplier."),
  };
}
export const hotelbedsConfigured = () => !!(env("HOTELBEDS_API_KEY") && env("HOTELBEDS_SECRET"));
