import { breakerUntil, cached, tripBreaker } from "./quota.js";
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

/** Currency handling. Hotelbeds quotes in the account's contract currency (often EUR). INR passes through; EUR/USD/GBP are converted on the server at a
 *  published reference rate (Frankfurter, ECB data, no key) which is cached for an hour so search and CheckRate agree, and the rate is disclosed in the provider note.
 *  If no rate can be fetched we refuse (502) rather than guess: Tripzy never converts with an invented number. */
export interface Fx { currency: string; rate: number; date?: string; note?: string }
let fxCache: { at: number; byCur: Record<string, Fx> } = { at: 0, byCur: {} };
export const resetFxCache = () => { fxCache = { at: 0, byCur: {} }; };
export async function fxToInr(currency: unknown): Promise<Fx> {
  const cur = String(currency || "INR").toUpperCase();
  if (cur === "INR") return { currency: "INR", rate: 1 };
  if (!/^[A-Z]{3}$/.test(cur)) throw new HttpError(502, `Hotelbeds returned prices in an unrecognised currency (${cur}).`);
  const hit = fxCache.byCur[cur]; if (hit && Date.now() - fxCache.at < 3600_000) return hit;
  try {
    const d = await upstream("Currency rates", `https://api.frankfurter.dev/v1/latest?base=${cur}&symbols=INR`, { headers: { Accept: "application/json" } }, 8_000);
    const rate = Number(d?.rates?.INR); if (!(rate > 1)) throw new Error("bad rate");
    const fx: Fx = { currency: cur, rate, date: String(d?.date ?? ""), note: `Hotelbeds quotes in ${cur}; shown in INR at 1 ${cur} = ₹${rate.toFixed(2)} (ECB reference rate${d?.date ? `, ${d.date}` : ""}). Your bank may apply its own rate if the supplier bills in ${cur}.` };
    fxCache = { at: fxCache.at && Date.now() - fxCache.at < 3600_000 ? fxCache.at : Date.now(), byCur: { ...fxCache.byCur, [cur]: fx } }; return fx;
  } catch {
    throw new HttpError(502, `Hotelbeds returned prices in ${cur} and the ${cur}→INR rate could not be fetched just now, so INR prices are not shown. Please try again in a minute (Tripzy never converts with a guessed rate).`);
  }
}

/** Splits `adults` over `rooms` into Hotelbeds occupancies (rooms grouped by identical adult count). */
export function occupancies(adults: number, rooms: number) {
  const r = Math.min(rooms, adults); const base = Math.floor(adults / r); const extra = adults % r;
  const occ: { rooms: number; adults: number; children: number }[] = [];
  if (extra) occ.push({ rooms: extra, adults: base + 1, children: 0 });
  if (r - extra) occ.push({ rooms: r - extra, adults: base, children: 0 });
  return occ;
}

const GIATA = "https://photos.hotelbeds.com/giata";
/** Hotelbeds image type codes -> the three gallery tabs. HAB = room; RES/BAR/BUF/COC = dining; everything else (GEN, COM, PIS, PLA, TER, ...) = exterior, lobby and facilities. */
export const photoGroup = (typeCode: unknown): "room" | "exterior" | "dining" => { const c = String(typeCode ?? "").toUpperCase(); return c === "HAB" || c === "ROO" ? "room" : ["RES", "BAR", "BUF", "COC", "DIN"].includes(c) ? "dining" : "exterior"; };
/** xl first, then bigger, then the standard size: the browser walks `fallbacks` on an image error. */
export const giataUrls = (path: string) => { const p = String(path).replace(/^\/+/, ""); return { url: `${GIATA}/xl/${p}`, fallbacks: [`${GIATA}/bigger/${p}`, `${GIATA}/${p}`] }; };
const trialError = () => Object.assign(new HttpError(503, "Hotelbeds trial quota is used up for today. Curated trial rates are shown; the exact rate is confirmed before payment."), { trial: true });
async function guardHotelbeds<T>(call: () => Promise<T>): Promise<T> {
  if (await breakerUntil("hotelbeds")) throw trialError();
  try { return await call(); } catch (e) { const st = (e as { upstreamStatus?: number }).upstreamStatus; if (st === 403 || st === 429) { await tripBreaker("hotelbeds"); throw trialError(); } throw e; }
}
async function photosFor(codes: number[]): Promise<Map<number, HotelPhoto[]>> {
  const out = new Map<number, HotelPhoto[]>(); if (!codes.length) return out;
  try {
    const d = await upstream("Hotelbeds Content", `${host()}/hotel-content-api/1.0/hotels?codes=${codes.join(",")}&fields=images&language=ENG&from=1&to=${codes.length}`, { headers: hotelbedsHeaders() }, 12_000);
    for (const h of d?.hotels ?? []) {
      const imgs = [...(h.images ?? [])].filter((i: any) => i?.path).sort((a: any, b: any) => (a.visualOrder ?? 99) - (b.visualOrder ?? 99)).slice(0, 14); // eslint-disable-line @typescript-eslint/no-explicit-any
      out.set(h.code, imgs.map((i: any) => ({ ...giataUrls(i.path), room_code: String(i.roomCode ?? i.type?.code ?? "GEN"), caption: i.type?.description?.content, group: photoGroup(i.type?.code), order: Number(i.visualOrder ?? 99) }))); // eslint-disable-line @typescript-eslint/no-explicit-any
    }
  } catch (e) { const st = (e as { upstreamStatus?: number }).upstreamStatus; if (st === 403 || st === 429) await tripBreaker("hotelbeds"); /* photos are optional: offers still return */ }
  return out;
}

export const searchHotels = (req: HotelSearchRequest, opts: { maxOffers?: number } = {}): Promise<HotelSearchResponse> => { hotelbedsHeaders(); requireEnv("Geoapify routing", "GEOAPIFY_API_KEY"); /* throws PendingError first when keys are missing, before anything is cached */ return cached("hotels", { req, max: opts.maxOffers }, () => searchHotelsLive(req, opts), { shouldCache: (r) => r.offers.length > 0 }); };
async function searchHotelsLive(req: HotelSearchRequest, opts: { maxOffers?: number } = {}): Promise<HotelSearchResponse> {
  const headers = hotelbedsHeaders(); if (await breakerUntil("hotelbeds")) throw trialError(); // rate-limited: not one wasted call until 00:00 UTC
  const where = await geocode(req.destination);
  const nights = nightsBetween(req.checkin, req.checkout);
  const body = {
    stay: { checkIn: req.checkin, checkOut: req.checkout }, occupancies: occupancies(req.adults, req.rooms),
    geolocation: { latitude: where.coords.lat, longitude: where.coords.lng, radius: 15, unit: "km" },
    filter: { paymentType: "AT_WEB", ...(req.budget_per_night ? { maxRate: Math.round(req.budget_per_night * nights * req.rooms) } : {}) },
  };
  const d = await guardHotelbeds(() => upstream("Hotelbeds", `${host()}/hotel-api/1.0/hotels`, { method: "POST", headers, body: JSON.stringify(body) }, 25_000));
  const hotels: any[] = d?.hotels?.hotels ?? []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const cap = opts.maxOffers ?? 20;
  const picked = hotels.filter((h) => h.rooms?.length).sort((a, b) => Number(a.minRate) - Number(b.minRate)).slice(0, cap);
  const fxs = new Map<string, Fx>(); for (const h of picked) { const c = String(h.currency || d?.hotels?.currency || "INR").toUpperCase(); if (!fxs.has(c)) fxs.set(c, await fxToInr(c)); }
  const photos = await photosFor(picked.map((h) => h.code));
  const offers: HotelOffer[] = picked.map((h) => {
    const rates: HotelRoomRate[] = []; const k = fxs.get(String(h.currency || d?.hotels?.currency || "INR").toUpperCase())!.rate;
    for (const room of h.rooms) for (const r of room.rates ?? []) {
      const net0 = Number(r.net); if (!Number.isFinite(net0)) continue; const net = net0 * k;
      const atHotel = k * (r.taxes?.taxes ?? []).filter((t: any) => t.included === false && Number(t.amount) > 0).reduce((n: number, t: any) => n + Number(t.amount), 0); // eslint-disable-line @typescript-eslint/no-explicit-any
      rates.push({
        rate_key: r.rateKey, room_code: room.code, room_name: room.name,
        board: `${r.boardName ?? "Room only"}${atHotel ? ` · ₹${Math.round(atHotel).toLocaleString("en-IN")} local taxes payable at the hotel` : ""}`,
        net_per_night: Math.round(net / nights), taxes: [], total: Math.round(net), // taxes included in `net` are not added twice; pay-at-hotel taxes are NOT part of the upfront total
        cancellation_rules: cancellationRules(r.cancellationPolicies, net0, req.checkin, r.rateClass === "NRF"), // % is a ratio in the supplier currency, so it needs no conversion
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
  const conv = [...fxs.values()].find((f) => f.note)?.note;
  return { offers, provider: providerInfo("Hotelbeds", "live", `Live availability. Always CheckRate before booking.${conv ? ` ${conv}` : ""}`) };
}

/**
 * Hotelbeds CheckRate. `expected_total` is optional: the client does not send it today, so `changed` is only
 * reported when the caller supplies the price it last showed; otherwise the confirmed price is returned as-is.
 */
export async function checkRate(rateKey: string, expectedTotal?: number): Promise<CheckRateResponse> {
  const headers = hotelbedsHeaders();
  const d = await guardHotelbeds(() => upstream("Hotelbeds CheckRate", `${host()}/hotel-api/1.0/checkrates`, { method: "POST", headers, body: JSON.stringify({ rooms: [{ rateKey }] }) }, 20_000));
  const h = d?.hotel; const rate = h?.rooms?.[0]?.rates?.[0];
  if (!rate) throw new HttpError(422, "This room is no longer available. Please search again.");
  const fx = await fxToInr(h.currency); const net0 = Number(rate.net); const net = net0 * fx.rate;
  const atHotel = (rate.taxes?.taxes ?? []).filter((t: any) => t.included === false && Number(t.amount) > 0); // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    rate_key: rate.rateKey ?? rateKey, changed: expectedTotal !== undefined && Math.abs(Math.round(net) - expectedTotal) >= 1, total: Math.round(net),
    taxes: [], cancellation_rules: cancellationRules(rate.cancellationPolicies, net0, String(h.checkIn ?? ""), rate.rateClass === "NRF"),
    provider: providerInfo("Hotelbeds CheckRate", "live", `${atHotel.length ? "Local taxes shown by the hotel are payable at the property." : "Rate confirmed with the supplier."}${fx.note ? ` ${fx.note}` : ""}`),
  };
}
export const hotelbedsConfigured = () => !!(env("HOTELBEDS_API_KEY") && env("HOTELBEDS_SECRET"));
