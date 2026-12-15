// @vitest-environment node
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as health from "../api/health";
import * as plan from "../api/plan";
import * as stt from "../api/voice";
import * as tts from "../api/voice";
import * as routes from "../api/routes";
import * as hsearch from "../api/hotels/search";
import * as hcheck from "../api/hotels/checkrate";
import { resetFxCache } from "../api/_lib/hotelbeds";
import { geminiCache } from "../api/_lib/gemini";
import { clearTtsCache as ttsClear } from "../api/_lib/handlers/tts";
import { clearMediaCache as mediaClear } from "../api/_lib/handlers/media";
import * as fsearch from "../api/flights/search";
import * as tsearch from "../api/trains/search";
import * as tpnr from "../api/trains/pnr";
import * as pord from "../api/payments";
import * as pver from "../api/payments";
import * as partner from "../api/partner/properties";
import * as trailer from "../api/trailer/render";
import { serverTotals } from "../api/_lib/totals";

const KEYS = ["GEMINI_API_KEY", "SARVAM_API_KEY", "GEOAPIFY_API_KEY", "HOTELBEDS_API_KEY", "HOTELBEDS_SECRET", "SERPAPI_KEY", "RAPIDAPI_IRCTC_KEY", "RAPIDAPI_IRCTC_HOST", "RAZORPAY_KEY_ID", "RAZORPAY_ALLOW_LIVE_REBOOKING", "RAZORPAY_KEY_SECRET", "VITE_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => { geminiCache.clear(); ttsClear(); mediaClear(); }); /* upstream caches are per-process: start each test cold */
beforeEach(() => KEYS.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; }));
afterEach(() => { KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]))); vi.unstubAllGlobals(); vi.useRealTimers(); });

const post = (url: string, body: unknown) => new Request(`http://x${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const R = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
type Call = { url: string; init?: RequestInit };
function mockFetch(routes: [RegExp, (c: Call) => Response][]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url: String(url), init }); const hit = routes.find(([re]) => re.test(String(url))); if (!hit) throw new Error(`unmocked ${url}`); return hit[1]({ url: String(url), init }); }));
  return calls;
}
const j = async (r: Response) => ({ status: r.status, body: await r.json() });
const DATE = new Date(Date.now() + 10 * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);
const DATE2 = new Date(Date.now() + 13 * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);

describe("health + pending mapping", () => {
  it("health reports booleans only", async () => { process.env.GEMINI_API_KEY = "secret-gem"; const r = await j(await health.GET()); expect(r.body.ok).toBe(true); expect(r.body.services.gemini).toBe(true); expect(JSON.stringify(r.body)).not.toContain("secret-gem"); });
  const cases: [string, () => Promise<Response>][] = [
    ["plan", () => plan.POST(post("/api/plan", { prompt: "Goa trip" }))],
    ["tts", () => tts.POST(post("/api/tts", { text: "hi", language: "en-IN" }))],
    ["routes", () => routes.POST(post("/api/routes", { from: "Bengaluru", to: "Mysuru", mode: "drive" }))],
    ["hotels", () => hsearch.POST(post("/api/hotels/search", { destination: "Goa", checkin: DATE, checkout: DATE2, adults: 2, rooms: 1 }))],
    ["checkrate", () => hcheck.POST(post("/api/hotels/checkrate", { rate_key: "abc" }))],
    ["flights", () => fsearch.POST(post("/api/flights/search", { from: "BLR", to: "GOI", date: DATE, adults: 1 }))],
    ["trains", () => tsearch.POST(post("/api/trains/search", { from: "SBC", to: "MAS", date: DATE }))],
    ["pnr", () => tpnr.GET(new Request("http://x/api/trains/pnr?pnr=1234567890"))],
    ["order", () => pord.POST(post("/api/payments/order", {}))],
    ["verify", () => pver.POST(post("/api/payments/verify", {}))],
    ["partner", () => partner.POST(new Request("http://x/api/partner/properties", { method: "POST", body: new FormData() }))],
    ["stt", () => stt.POST(new Request("http://x/api/stt", { method: "POST", body: new FormData() }))],
  ];
  it.each(cases)("%s without its keys -> 501 provider_pending (never a fake result)", async (_n, fn) => { const r = await j(await fn()); expect(r.status).toBe(501); expect(r.body.error).toBe("provider_pending"); expect(r.body.provider).toBeTruthy(); });
  it("trailer render is an honest pending stub", async () => { const r = await j(await trailer.POST(post("/api/trailer/render", { plan: { steps: [] }, aspect: "9:16", language: "en-IN" }))); expect(r.status).toBe(501); expect(r.body.provider).toBe("Trailer renderer"); });
  it("non-JSON body is a 400, not a crash", async () => { process.env.GEMINI_API_KEY = "k"; expect((await plan.POST(new Request("http://x/api/plan", { method: "POST", body: "nope" }))).status).toBe(400); });
});

describe("routes (Geoapify)", () => {
  beforeEach(() => { process.env.GEOAPIFY_API_KEY = "geo-key"; });
  it("returns exact km / minutes / polyline in both naming styles", async () => {
    const calls = mockFetch([[/geocode\/search/, (c) => R({ results: [{ lat: /Bengaluru/.test(decodeURIComponent(c.url)) ? 12.97 : 12.30, lon: /Bengaluru/.test(decodeURIComponent(c.url)) ? 77.59 : 76.64, formatted: "X" }] })],
      [/v1\/routing/, () => R({ features: [{ properties: { distance: 143_240, time: 10_380 }, geometry: { type: "MultiLineString", coordinates: [[[77.59, 12.97], [77.0, 12.6]], [[77.0, 12.6], [76.64, 12.3]]] } }] })]]);
    const r = await j(await routes.POST(post("/api/routes", { from: "Bengaluru", to: "Mysuru", mode: "auto" })));
    expect(r.status).toBe(200); expect(r.body.route.distance_km).toBe(143.2); expect(r.body.route.duration_min).toBe(173);
    expect(r.body.route.distanceKm).toBe(143.2); expect(r.body.route.durationMinutes).toBe(173);
    expect(r.body.route.polyline[0]).toEqual([12.97, 77.59]); expect(r.body.route.attribution).toBe("© OpenStreetMap contributors");
    expect(calls.some((c) => /mode=drive/.test(c.url))).toBe(true);
  });
  it("unknown place is 422 (404 would read as 'pending' in the client)", async () => {
    mockFetch([[/geocode/, () => R({ results: [] })]]);
    expect((await routes.POST(post("/api/routes", { from: "zzzz", to: "yyyy", mode: "drive" }))).status).toBe(422);
  });
  it("accepts coordinates and rejects a bad mode", async () => {
    mockFetch([[/v1\/routing/, () => R({ features: [{ properties: { distance: 5000, time: 600 }, geometry: { type: "LineString", coordinates: [[77.5, 12.9], [77.6, 12.95]] } }] })]]);
    expect((await routes.POST(post("/api/routes", { from: { lat: 12.9, lng: 77.5 }, to: { lat: 12.95, lng: 77.6 }, mode: "drive" }))).status).toBe(200);
    expect((await routes.POST(post("/api/routes", { from: "a", to: "b", mode: "teleport" }))).status).toBe(400);
  });
});

describe("hotels (Hotelbeds)", () => {
  beforeEach(() => { process.env.HOTELBEDS_API_KEY = "hb-key"; process.env.HOTELBEDS_SECRET = "hb-secret"; process.env.GEOAPIFY_API_KEY = "geo"; });
  const avail = (currency = "INR") => ({ hotels: { hotels: [
    { code: 111, name: "Sea Breeze", categoryCode: "4EST", zoneName: "Calangute", latitude: "15.54", longitude: "73.76", currency, minRate: "7000", rooms: [{ code: "DBL.ST", name: "Double Standard", rates: [{ rateKey: "KEY|1", rateClass: "NOR", net: "7200.00", boardName: "BED AND BREAKFAST", taxes: { taxes: [{ included: false, amount: "300.00" }] }, cancellationPolicies: [{ amount: "3600.00", from: `${DATE}T00:00:00+05:30` }] }, { rateKey: "KEY|2", rateClass: "NRF", net: "6000", boardName: "ROOM ONLY" }] }] },
  ] } });
  const mocks = (currency = "INR") => mockFetch([[/geocode/, () => R({ results: [{ lat: 15.5, lon: 73.8, formatted: "Goa" }] })], [/hotel-content-api/, () => R({ hotels: [{ code: 111, images: [{ path: "11/111/a.jpg", visualOrder: 1, roomCode: "DBL.ST", type: { code: "HAB", description: { content: "Room" } } }] }] })], [/hotel-api\/1.0\/hotels/, () => R(avail(currency))]]);
  it("signs with SHA-256(apiKey+secret+unixSeconds) and maps offers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const calls = mocks();
    const r = await j(await hsearch.POST(post("/api/hotels/search", { destination: "Goa", checkin: DATE, checkout: DATE2, adults: 2, rooms: 1 })));
    const ts = Math.floor(Date.parse("2026-12-14T10:00:00Z") / 1000); const hdr = (calls.find((c) => /hotel-api/.test(c.url))!.init!.headers as Record<string, string>);
    expect(hdr["X-Signature"]).toBe(createHash("sha256").update(`hb-keyhb-secret${ts}`).digest("hex")); expect(hdr["Api-key"]).toBe("hb-key");
    const body = JSON.parse(calls.find((c) => /hotel-api/.test(c.url))!.init!.body as string);
    expect(body.geolocation.latitude).toBe(15.5); expect(body.occupancies).toEqual([{ rooms: 1, adults: 2, children: 0 }]); expect(body.filter.paymentType).toBe("AT_WEB");
    const o = r.body.offers[0]; expect(o.name).toBe("Sea Breeze"); expect(o.stars).toBe(4); expect(o.source).toBe("hotelbeds");
    expect(o.rates[0].total).toBe(6000); expect(o.rates[0].cancellation_rules[0].refund_percent).toBe(0); // cheapest is the non-refundable rate
    const b = o.rates[1]; expect(b.total).toBe(7200); expect(b.net_per_night).toBe(2400); expect(b.taxes).toEqual([]); expect(b.board).toMatch(/payable at the hotel/);
    expect(b.cancellation_rules.map((x: any) => x.refund_percent)).toEqual([100, 50]);
    expect(o.photos[0]).toMatchObject({ url: "https://photos.hotelbeds.com/giata/xl/11/111/a.jpg", room_code: "DBL.ST", fallbacks: ["https://photos.hotelbeds.com/giata/bigger/11/111/a.jpg", "https://photos.hotelbeds.com/giata/11/111/a.jpg"] }); expect(r.body.provider.state).toBe("live");
  });
  it("EUR search: totals are converted, cancellation % unchanged, rate disclosed", async () => {
    resetFxCache(); const calls = mocks("EUR"); const base = globalThis.fetch as any;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (/frankfurter/.test(String(url)) ? R({ base: "EUR", date: "2026-12-14", rates: { INR: 100 } }) : base(url, init))));
    const r = await j(await hsearch.POST(post("/api/hotels/search", { destination: "Goa", checkin: DATE, checkout: DATE2, adults: 2, rooms: 1 })));
    expect(r.status).toBe(200); expect(r.body.offers[0].rates[0].total).toBe(600000); expect(r.body.offers[0].rates[1].cancellation_rules.map((x: any) => x.refund_percent)).toEqual([100, 50]);
    expect(r.body.provider.message).toMatch(/1 EUR = ₹100\.00/); void calls;
  });
  it("EUR with no obtainable rate is refused (never a guessed rate)", async () => {
    resetFxCache(); mocks("EUR"); const base = globalThis.fetch as any;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (/frankfurter/.test(String(url)) ? R({ message: "down" }, 500) : base(url, init))));
    const r = await j(await hsearch.POST(post("/api/hotels/search", { destination: "Goa", checkin: DATE, checkout: DATE2, adults: 2, rooms: 1 }))); expect(r.status).toBe(502); expect(r.body.message).toMatch(/INR/);
  });
  it("EUR checkrate converts the confirmed price", async () => {
    resetFxCache(); mockFetch([[/frankfurter/, () => R({ date: "2026-12-14", rates: { INR: 90 } })], [/checkrates/, () => R({ hotel: { currency: "EUR", checkIn: DATE, rooms: [{ rates: [{ rateKey: "N|1", net: "80", rateClass: "NOR" }] }] } })]]);
    const a = await j(await hcheck.POST(post("/api/hotels/checkrate", { rate_key: "KEY|1" }))); expect(a.body.total).toBe(7200); expect(a.body.provider.message).toMatch(/EUR/);
  });
  it("splits 5 adults over 3 rooms", async () => { const calls = mocks(); await hsearch.POST(post("/api/hotels/search", { destination: "Goa", checkin: DATE, checkout: DATE2, adults: 5, rooms: 3 })); expect(JSON.parse(calls.find((c) => /hotel-api/.test(c.url))!.init!.body as string).occupancies).toEqual([{ rooms: 2, adults: 2, children: 0 }, { rooms: 1, adults: 1, children: 0 }]); });
  it("validates dates", async () => { expect((await hsearch.POST(post("/api/hotels/search", { destination: "Goa", checkin: DATE2, checkout: DATE, adults: 2, rooms: 1 }))).status).toBe(400); expect((await hsearch.POST(post("/api/hotels/search", { destination: "Goa", checkin: "2020-01-01", checkout: "2020-01-03", adults: 2, rooms: 1 }))).status).toBe(400); });
  it("checkrate returns the confirmed price and flags changes when told the old one", async () => {
    mockFetch([[/checkrates/, () => R({ hotel: { currency: "INR", checkIn: DATE, rooms: [{ rates: [{ rateKey: "NEW|1", net: "7500", rateClass: "NOR", cancellationPolicies: [{ amount: "7500", from: `${DATE}T00:00:00+05:30` }] }] }] } })]]);
    const a = await j(await hcheck.POST(post("/api/hotels/checkrate", { rate_key: "KEY|1" }))); expect(a.body).toMatchObject({ rate_key: "NEW|1", total: 7500, changed: false });
    expect((await j(await hcheck.POST(post("/api/hotels/checkrate", { rate_key: "KEY|1", expected_total: 7200 })))).body.changed).toBe(true);
  });
  it("checkrate for a sold-out room is 422 (not 404)", async () => { mockFetch([[/checkrates/, () => R({ hotel: { rooms: [] } })]]); expect((await hcheck.POST(post("/api/hotels/checkrate", { rate_key: "x" }))).status).toBe(422); });
});

describe("flights (SerpApi google_flights)", () => {
  beforeEach(() => { process.env.SERPAPI_KEY = "serp"; });
  const g = { best_flights: [{ price: 4500, total_duration: 85, booking_token: "TOK1", flights: [{ airline: "IndiGo", flight_number: "6E 123", travel_class: "Economy", departure_airport: { id: "BLR", time: `${DATE} 06:05` }, arrival_airport: { id: "GOI", time: `${DATE} 07:30` }, extensions: ["Refundable fare"] }] }], other_flights: [{ price: 3900, total_duration: 200, flights: [{ airline: "X", flight_number: "X1", departure_airport: { id: "BLR", time: `${DATE} 05:00` }, arrival_airport: { id: "DXB", time: `${DATE} 09:00` } }] }] };
  it("queries one adult, multiplies by travellers, uses IST ISO times, skips non-domestic", async () => {
    const calls = mockFetch([[/serpapi\.com/, () => R(g)]]);
    const r = await j(await fsearch.POST(post("/api/flights/search", { from: "Bengaluru, Karnataka", to: "Goa, India", date: DATE, adults: 3 })));
    const q = new URL(calls[0].url).searchParams; expect(q.get("engine")).toBe("google_flights"); expect(q.get("departure_id")).toBe("BLR"); expect(q.get("arrival_id")).toBe("GOI,GOX"); expect(q.get("adults")).toBe("1"); expect(q.get("currency")).toBe("INR"); expect(q.get("type")).toBe("2");
    expect(r.body.offers).toHaveLength(1); const o = r.body.offers[0];
    expect(o).toMatchObject({ airline: "IndiGo", flight_no: "6E 123", from_code: "BLR", to_code: "GOI", depart_iso: `${DATE}T06:05:00+05:30`, stops: 0, refundable: true });
    expect(o.fare.total).toBe(13500); expect(o.fare.provider.state).toBe("live"); expect(o.seats).toEqual([]); expect(o.checked_baggage).toEqual([]); expect(r.body.provider.message).toMatch(/not provided/);
  });
  it("unknown city is a 422 with guidance", async () => { const r = await j(await fsearch.POST(post("/api/flights/search", { from: "Atlantis", to: "Goa", date: DATE, adults: 1 }))); expect(r.status).toBe(422); expect(r.body.message).toMatch(/airport code/); });
  it("'no results' from Google is an empty list, not an error", async () => { mockFetch([[/serpapi/, () => R({ error: "Google Flights hasn't returned any results for this query." })]]); const r = await j(await fsearch.POST(post("/api/flights/search", { from: "BLR", to: "GOI", date: DATE, adults: 1 }))); expect(r.status).toBe(200); expect(r.body.offers).toEqual([]); });
  it("upstream errors never leak the API key", async () => { mockFetch([[/serpapi/, () => R({ error: "Invalid API key" }, 401)]]); const r = await (await fsearch.POST(post("/api/flights/search", { from: "BLR", to: "GOI", date: DATE, adults: 1 }))).text(); expect(r).not.toContain("serp"); });
});

describe("trains (RapidAPI IRCTC)", () => {
  beforeEach(() => { process.env.RAPIDAPI_IRCTC_KEY = "rk"; process.env.RAPIDAPI_IRCTC_HOST = "irctc1.p.rapidapi.com"; });
  it("lists trains with itemised per-passenger fares", async () => {
    const calls = mockFetch([[/trainBetweenStations/, () => R({ data: [{ train_number: "12628", train_name: "Karnataka Express", from_std: "19:20", duration: "10:30", run_days: ["Mon"], class_type: ["SL", "3A", "1A"] }] })], [/checkSeatAvailability/, (c) => R({ data: [{ current_status: "AVAILABLE-0042", total_fare: /3A/.test(c.url) ? "1395" : "540", ticket_fare: /3A/.test(c.url) ? "1250" : "480", reservation_charge: "40", superfast_charge: "45", gst: "60" }] })]]);
    const r = await j(await tsearch.POST(post("/api/trains/search", { from: "SBC", to: "MAS", date: DATE })));
    expect(calls[0].init!.headers).toMatchObject({ "x-rapidapi-key": "rk", "x-rapidapi-host": "irctc1.p.rapidapi.com" });
    const t = r.body.trains[0]; expect(t).toMatchObject({ train_no: "12628", depart_iso: `${DATE}T19:20:00+05:30`, duration_min: 630 }); expect(t.arrive_iso).toMatch(/T05:50:00\+05:30$/);
    const c = t.classes.find((x: any) => x.class_code === "3A"); expect(c.fare.total).toBe(1395); expect(c.fare.base_fare).toBe(1250); expect(c.fare.taxes).toEqual([{ label: "GST", amount: 60 }]);
    expect(c.fare.base_fare + c.fare.taxes[0].amount + c.fare.fees.reduce((n: number, f: any) => n + f.amount, 0)).toBe(c.fare.total);
  });
  it("resolves city names to station codes", async () => { const calls = mockFetch([[/searchStation/, () => R({ data: [{ name: "KSR BENGALURU", code: "SBC" }] })], [/trainBetweenStations/, () => R({ data: [] })]]); await tsearch.POST(post("/api/trains/search", { from: "Bengaluru", to: "MAS", date: DATE })); expect(calls.find((c) => /trainBetween/.test(c.url))!.url).toContain("fromStationCode=SBC"); });
  it("PNR: validates, maps, and 422s unknown", async () => {
    expect((await tpnr.GET(new Request("http://x/api/trains/pnr?pnr=12"))).status).toBe(400);
    mockFetch([[/getPNRStatus/, () => R({ data: { Pnr: "1234567890", TrainNo: "12628", TrainName: "Karnataka Exp", Doj: "20-12-2026", ChartStatus: "Chart Not Prepared", PassengerStatus: [{ Number: 1, BookingStatus: "WL/12", CurrentStatus: "CNF", Coach: "B2", Berth: "33" }] } })]]);
    const r = await j(await tpnr.GET(new Request("http://x/api/trains/pnr?pnr=1234567890"))); expect(r.body).toMatchObject({ pnr: "1234567890", train_no: "12628", chart_prepared: false }); expect(r.body.passengers[0]).toMatchObject({ current_status: "CNF", coach: "B2" });
    mockFetch([[/getPNRStatus/, () => R({ status: false })]]); expect((await tpnr.GET(new Request("http://x/api/trains/pnr?pnr=1234567890"))).status).toBe(422);
  });
});

describe("payments (Razorpay)", () => {
  beforeEach(() => { process.env.RAZORPAY_KEY_ID = "rzp_test_ID"; process.env.RAZORPAY_KEY_SECRET = "rzp_secret"; });
  const fare = (n: number) => ({ base_fare: n, taxes: [], fees: [], total: n, cancellation_rules: [], provider: { name: "t", state: "live" } });
  const ridePickup = `${DATE}T10:00:00+05:30`;
  const steps = (rideEscrow = 140) => [{ id: "a", type: "transit_leg", title: "Train", mode: "train", fare: fare(1000) }, { id: "r", type: "transit_leg", title: "Auto", mode: "auto", ride_task: { ride_kind: "auto_rickshaw", distance_km: 8, pickup_time_iso: ridePickup, escrow_amount: rideEscrow } }];
  const body = (amount: number, s = steps()) => ({ plan_id: "plan_abc", plan_version: 1, amount, traveller: { name: "Test User", phone: "9876543210", email: "t@x.in" }, plan: { id: "plan_abc", steps: s } });
  it("re-prices server-side (ride escrow recomputed: 30+90+20=140) and creates the order", async () => {
    const expected = serverTotals(steps() as any).upfront_payable; expect(expected).toBe(1000 + 140 + 30);
    const calls = mockFetch([[/razorpay\.com\/v1\/orders/, () => R({ id: "order_123" })]]);
    const r = await j(await pord.POST(post("/api/payments/order", body(expected))));
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ order_id: "order_123", razorpay_key_id: "rzp_test_ID", currency: "INR", amount: 117000, amount_paise: 117000 }); expect(r.body).not.toHaveProperty("secret");
    const sent = JSON.parse(calls[0].init!.body as string); expect(sent.amount).toBe(117000); expect(sent.receipt).toBe("tz_plan_abc"); expect((calls[0].init!.headers as any).Authorization).toBe(`Basic ${Buffer.from("rzp_test_ID:rzp_secret").toString("base64")}`);
  });
  it("a tampered ride escrow cannot lower the price", async () => { const calls = mockFetch([[/orders/, () => R({ id: "o" })]]); const r = await j(await pord.POST(post("/api/payments/order", body(1000 + 1 + 30, steps(1))))); expect(r.status).toBe(409); expect(calls.length).toBe(0); });
  it("amount mismatch -> 409 and no order is created", async () => { const calls = mockFetch([[/orders/, () => R({ id: "o" })]]); expect((await pord.POST(post("/api/payments/order", body(1)))).status).toBe(409); expect(calls.length).toBe(0); });
  it("validates traveller", async () => { const b = body(1170); b.traveller.phone = "123"; expect((await pord.POST(post("/api/payments/order", b))).status).toBe(400); });
  const sig = (o: string, p: string) => createHmac("sha256", "rzp_secret").update(`${o}|${p}`).digest("hex");
  it("verify: valid HMAC + matching receipt -> verified with booking ref", async () => {
    mockFetch([[/orders\/order_123/, () => R({ id: "order_123", receipt: "tz_plan_abc" })]]);
    const r = await j(await pver.POST(post("/api/payments/verify", { order_id: "order_123", razorpay_payment_id: "pay_ABCD1234xyz", razorpay_signature: sig("order_123", "pay_ABCD1234xyz"), plan_id: "plan_abc" })));
    expect(r.body).toEqual({ verified: true, booking_reference: "TRZ-1234XYZ".replace("1234XYZ", "ABCD1234XYZ".slice(-8)) });
  });
  it("verify: forged signature -> verified:false (never a booking ref)", async () => { const r = await j(await pver.POST(post("/api/payments/verify", { order_id: "order_123", razorpay_payment_id: "pay_1", razorpay_signature: "0".repeat(64), plan_id: "plan_abc" }))); expect(r.body.verified).toBe(false); expect(r.body.booking_reference).toBeUndefined(); });
  it("verify: valid signature but order made for another plan -> verified:false", async () => { mockFetch([[/orders/, () => R({ receipt: "tz_other_plan" })]]); const r = await j(await pver.POST(post("/api/payments/verify", { order_id: "order_123", razorpay_payment_id: "pay_1", razorpay_signature: sig("order_123", "pay_1"), plan_id: "plan_abc" }))); expect(r.body.verified).toBe(false); });
  describe("rebooking fare difference (Disruption page, Test Mode only)", () => {
    const rb = (extra: object = {}) => post("/api/payments/order", { purpose: "rebooking", booking_code: "TZ-48213", fare_delta_inr: 850, option_title: "Evening departure", ...extra });
    it("creates a Test Mode order for exactly the fare difference, tagged to the booking", async () => {
      const calls = mockFetch([[/razorpay\.com\/v1\/orders/, () => R({ id: "order_rb1", receipt: "x" })]]); const r = await j(await pord.POST(rb()));
      expect(r.status).toBe(200); expect(r.body).toMatchObject({ order_id: "order_rb1", amount_paise: 85000, currency: "INR", test_mode: true }); const sent = JSON.parse(calls[0].init!.body as string);
      expect(sent.amount).toBe(85000); expect(sent.receipt).toMatch(/^rb_TZ48213_/); expect(sent.receipt.length).toBeLessThanOrEqual(40); expect(sent.notes).toMatchObject({ purpose: "rebooking", booking_code: "TZ-48213" });
    });
    it("refuses a LIVE key unless explicitly allowed; rejects bad amounts and codes", async () => {
      process.env.RAZORPAY_KEY_ID = "rzp_live_X"; const c = mockFetch([[/orders/, () => R({ id: "o" })]]); expect((await pord.POST(rb())).status).toBe(422); expect(c.length).toBe(0);
      process.env.RAZORPAY_ALLOW_LIVE_REBOOKING = "1"; expect((await pord.POST(rb())).status).toBe(200); delete process.env.RAZORPAY_ALLOW_LIVE_REBOOKING; process.env.RAZORPAY_KEY_ID = "rzp_test_ID";
      expect((await pord.POST(rb({ fare_delta_inr: 0 }))).status).toBe(400); expect((await pord.POST(rb({ fare_delta_inr: 50001 }))).status).toBe(400); expect((await pord.POST(rb({ booking_code: "../x;" }))).status).toBe(400);
    });
    const rsig = (o: string, p: string) => createHmac("sha256", "rzp_secret").update(`${o}|${p}`).digest("hex");
    const vb = (o = "order_rb1", p = "pay_RB1", code = "TZ-48213") => post("/api/payments/verify", { purpose: "rebooking", booking_code: code, order_id: o, razorpay_payment_id: p, razorpay_signature: rsig(o, p) });
    it("verify: signature + this booking's receipt + captured payment -> verified", async () => {
      mockFetch([[/orders\/order_rb1/, () => R({ id: "order_rb1", receipt: "rb_TZ48213_abc", status: "paid", amount: 85000, amount_paid: 85000, notes: { purpose: "rebooking" } })]]);
      expect((await j(await pver.POST(vb()))).body).toMatchObject({ verified: true, payment_id: "pay_RB1", amount_inr: 850, test_mode: true });
    });
    it("verify: another booking's order, an unpaid order or a forged signature -> verified:false", async () => {
      mockFetch([[/orders\/order_rb1/, () => R({ receipt: "rb_TZ48213_abc", status: "paid", amount: 85000, amount_paid: 85000, notes: { purpose: "rebooking" } })]]); expect((await j(await pver.POST(vb("order_rb1", "pay_RB1", "TZ-99999")))).body.verified).toBe(false);
      mockFetch([[/orders\/order_rb1/, () => R({ receipt: "rb_TZ48213_abc", status: "created", amount: 85000, amount_paid: 0, notes: { purpose: "rebooking" } })]]); expect((await j(await pver.POST(vb()))).body.verified).toBe(false);
      expect((await j(await pver.POST(post("/api/payments/verify", { purpose: "rebooking", booking_code: "TZ-48213", order_id: "order_rb1", razorpay_payment_id: "pay_RB1", razorpay_signature: "0".repeat(64) })))).body.verified).toBe(false);
    });
  });
});

describe("speech (Sarvam)", () => {
  beforeEach(() => { process.env.SARVAM_API_KEY = "sv"; });
  it("stt forwards audio with model saaras:v4, mode transcribe and the language", async () => {
    const calls = mockFetch([[/speech-to-text/, () => R({ transcript: " ನಮಸ್ಕಾರ ", language_code: "kn-IN" })]]);
    const fd = new FormData(); fd.append("audio", new Blob([new Uint8Array(2000)], { type: "audio/webm" }), "speech.webm"); fd.append("language", "kn-IN"); fd.append("model", "saaras:v4");
    const r = await j(await stt.POST(new Request("http://x/api/stt", { method: "POST", body: fd })));
    expect(r.body).toEqual({ transcript: "ನಮಸ್ಕಾರ", language: "kn-IN", model: "saaras:v4" });
    const sent = calls[0].init!.body as FormData; expect(sent.get("model")).toBe("saaras:v4"); expect(sent.get("mode")).toBe("transcribe"); expect(sent.get("language_code")).toBe("kn-IN"); expect((calls[0].init!.headers as any)["api-subscription-key"]).toBe("sv");
  });
  it("stt: empty audio 400, oversize 413, Sarvam 400 -> friendly 422", async () => {
    const mk = (blob?: Blob) => { const fd = new FormData(); if (blob) fd.append("audio", blob, "a.webm"); fd.append("language", "en-IN"); return new Request("http://x/api/stt", { method: "POST", body: fd }); };
    expect((await stt.POST(mk())).status).toBe(400); expect((await stt.POST(mk(new Blob([new Uint8Array(4_100_000)])))).status).toBe(413);
    mockFetch([[/speech/, () => R({ error: { message: "too long" } }, 400)]]); expect((await stt.POST(mk(new Blob([new Uint8Array(100)])))).status).toBe(422);
  });
  const wav = (sec: number) => { const rate = 22050 * 2; const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(rate, 28); return Buffer.concat([h, Buffer.alloc(rate * sec)]).toString("base64"); };
  it("tts returns base64 WAV + duration, retrying the other language field name on 400", async () => {
    let n = 0; const calls = mockFetch([[/text-to-speech/, (c) => { n++; const b = JSON.parse(c.init!.body as string); return "target_language_code" in b ? R({ error: "x" }, 400) : R({ audios: [wav(2)] }); }]]);
    const r = await j(await tts.POST(post("/api/tts", { text: "Welcome to Goa", language: "hi-IN" })));
    expect(n).toBe(2); expect(r.body).toMatchObject({ mime: "audio/wav", duration_sec: 2 }); expect(JSON.parse(calls[0].init!.body as string)).toMatchObject({ model: "bulbul:v3", speaker: "shubh" });
  });
  it("tts caps text length", async () => { expect((await tts.POST(post("/api/tts", { text: "x".repeat(601), language: "en-IN" }))).status).toBe(400); });
});

describe("partner portal (Supabase)", () => {
  beforeEach(() => { process.env.VITE_SUPABASE_URL = "https://proj.supabase.co"; process.env.SUPABASE_SERVICE_ROLE_KEY = "svc"; });
  const meta = { property_name: "Sea View", city: "Goa", address: "12 Beach Road, Calangute", contact_name: "Asha", contact_email: "a@b.in", contact_phone: "9876543210", rooms: [{ room_name: "Deluxe", room_code: "HAB", file_name: "a.jpg", width: 4096, height: 2048, hotspots: [] }] };
  const form = (m: unknown, files: [string, Blob][]) => { const fd = new FormData(); fd.append("meta", JSON.stringify(m)); files.forEach(([k, b]) => fd.append(k, b, "a.jpg")); return new Request("http://x/api/partner/properties", { method: "POST", body: fd }); };
  it("stores files in a private bucket and a row with the service key", async () => {
    const calls = mockFetch([[/storage\/v1\/object/, () => R({ Key: "ok" })], [/rest\/v1\/partner_properties/, () => R("", 201)]]);
    const r = await j(await partner.POST(form(meta, [["panorama_0", new Blob([new Uint8Array(500)], { type: "image/jpeg" })]])));
    expect(r.body.status).toBe("received"); expect(r.body.submission_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[0].url).toContain("/storage/v1/object/partner-panoramas/"); expect((calls[0].init!.headers as any).Authorization).toBe("Bearer svc");
    const row = JSON.parse(calls[1].init!.body as string); expect(row).toMatchObject({ property_name: "Sea View", status: "received", contact_phone: "9876543210" }); expect(row.rooms[0].storage_path).toContain(r.body.submission_id);
  });
  it("large-body flag raises the cap from ~4 MB to ~19 MB", async () => {
    process.env.VERCEL_SUPPORT_LARGE_REQUEST_BODY = "1"; mockFetch([[/storage/, () => R({})], [/rest\/v1/, () => R("", 201)]]);
    const big = new Blob([new Uint8Array(10_000_000)], { type: "image/jpeg" });
    expect((await partner.POST(form(meta, [["panorama_0", big]]))).status).toBe(200);
    expect((await partner.POST(form(meta, [["panorama_0", big], ["panorama_1", big]]))).status).toBe(413); delete process.env.VERCEL_SUPPORT_LARGE_REQUEST_BODY;
  });
  it("rejects non-images, bad phone, missing files and oversize bodies", async () => {
    expect((await partner.POST(form(meta, [["panorama_0", new Blob(["x"], { type: "application/pdf" })]]))).status).toBe(400);
    expect((await partner.POST(form({ ...meta, contact_phone: "1" }, [["panorama_0", new Blob(["x"], { type: "image/png" })]]))).status).toBe(400);
    expect((await partner.POST(form(meta, []))).status).toBe(400);
    expect((await partner.POST(form(meta, [["panorama_0", new Blob([new Uint8Array(4_400_000)], { type: "image/jpeg" })]]))).status).toBe(413);
  });
});

describe("plan (Gemini -> TripPlan)", () => {
  const skeleton = { title: "Goa getaway", origin: "Bengaluru, Karnataka", destination: "Goa, India", nights: 2, transport_mode: "train", outbound_departure_hhmm: "19:00", return_departure_hhmm: "17:00", one_way: false, estimated_intercity_hours: 11, estimated_intercity_fare_per_person_inr: 1200, hotel_area: "Calangute", estimated_hotel_per_night_inr: 2500,
    days: [{ items: [{ kind: "sightseeing", title: "Fort Aguada", time_hhmm: "09:00", duration_min: 90, category: "monument", ticket_required: false }] }, { items: [{ kind: "dining", title: "Fisherman's Wharf", time_hhmm: "13:00", duration_min: 60, cuisine: "Goan" }, { kind: "sightseeing", title: "Basilica of Bom Jesus", time_hhmm: "15:00", duration_min: 60, category: "temple", ticket_required: false }] }, { items: [{ kind: "sightseeing", title: "Anjuna Market", time_hhmm: "16:30", duration_min: 60, category: "market" }] }], notes: ["Carry sunscreen"] };
  const gem = (data: unknown) => [/generativelanguage/, () => R({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] })] as [RegExp, (c: Call) => Response];
  beforeEach(() => { process.env.GEMINI_API_KEY = "g-secret-key-1"; });
  it("builds a consistent plan with honest estimate labels and no invented hotel name", async () => {
    const calls = mockFetch([gem(skeleton)]);
    const r = await j(await plan.POST(post("/api/plan", { prompt: "3 days Goa", origin: "Bengaluru, Karnataka", destination: "Goa, India", start_date: DATE, nights: 2, travellers: 3, language: "en-IN" })));
    expect(r.status).toBe(200); const p = r.body.plan;
    expect((calls[0].init!.headers as any)["x-goog-api-key"]).toBe("g-secret-key-1"); expect(calls[0].url).not.toContain("g-secret-key-1"); // key travels in a header, never the URL
    expect(p.travellers).toBe(3); expect(p.rooms).toBe(2);
    const ts = p.steps.map((s: any) => Date.parse(s.start_iso)); expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    const out = p.steps.find((s: any) => s.alt_key === "outbound"); expect(out.fare).toMatchObject({ total: 3600 }); expect(out.fare.provider.state).toBe("estimate");
    const stay = p.steps.find((s: any) => s.type === "hotel_checkin"); expect(stay.hotel_name).toMatch(/to be confirmed/); expect(stay.fare.total).toBe(2500 * 2 * 2); expect(stay.fare.provider.state).toBe("estimate");
    expect(p.steps.find((s: any) => s.title === "Anjuna Market")).toBeUndefined(); // would overlap the 17:00 return: dropped
  });
  it("adds the Bengaluru Namma Yatri ride (estimate when routing is not configured) and totals match the ledger", async () => {
    mockFetch([gem(skeleton)]);
    const p = (await j(await plan.POST(post("/api/plan", { prompt: "x", origin: "Bengaluru", destination: "Goa", start_date: DATE, nights: 2, travellers: 2 })))).body.plan;
    const ride = p.steps.find((s: any) => s.ride_task); expect(ride).toBeTruthy(); expect(ride.fare.provider.state).toBe("estimate"); expect(ride.ride_task.status).toBe("scheduled");
    expect(Date.parse(ride.ride_task.pickup_time_iso) - Date.parse(ride.ride_task.trigger_time_iso)).toBe(15 * 60_000);
    expect(p.totals).toEqual(serverTotals(p.steps)); expect(p.totals.lines.reduce((n: number, l: any) => n + l.amount, 0)).toBe(p.totals.upfront_payable);
  });
  it("uses live flights when SerpApi is configured (and marks them live)", async () => {
    process.env.SERPAPI_KEY = "serp";
    mockFetch([gem({ ...skeleton, transport_mode: "flight" }), [/serpapi/, () => R({ best_flights: [{ price: 4000, total_duration: 90, flights: [{ airline: "IndiGo", flight_number: "6E 1", departure_airport: { id: "BLR", time: `${DATE} 08:00` }, arrival_airport: { id: "GOI", time: `${DATE} 09:30` } }] }] })]]);
    const p = (await j(await plan.POST(post("/api/plan", { prompt: "x", origin: "Bengaluru", destination: "Goa", start_date: DATE, nights: 2, travellers: 2 })))).body.plan;
    const out = p.steps.find((s: any) => s.alt_key === "outbound"); expect(out.title).toBe("IndiGo 6E 1"); expect(out.fare.total).toBe(8000); expect(out.fare.provider.state).toBe("live");
    expect(p.notes.join(" ")).toMatch(/from live providers/);
  });
  it("falls through retired/overloaded Gemini models, but stops on a bad key", async () => {
    let n = 0; mockFetch([[/generativelanguage/, () => { n++; return n === 1 ? R({ error: "gone" }, 404) : R({ candidates: [{ content: { parts: [{ text: JSON.stringify(skeleton) }] } }] }); }]]);
    expect((await plan.POST(post("/api/plan", { prompt: "x", destination: "Goa" }))).status).toBe(200); expect(n).toBe(2);
    geminiCache.clear(); let m = 0; mockFetch([[/generativelanguage/, () => { m++; return R({ error: "bad key" }, 403); }]]); expect((await plan.POST(post("/api/plan", { prompt: "x", destination: "Goa" }))).status).toBe(502); expect(m).toBe(1);
  });
  it("input validation", async () => { expect((await plan.POST(post("/api/plan", { prompt: "" }))).status).toBe(400); expect((await plan.POST(post("/api/plan", { prompt: "x".repeat(20_001) }))).status).toBe(400); expect((await plan.POST(post("/api/plan", { prompt: "x", nights: 99 }))).status).toBe(400); });
});

/* ---------------- Hobby-plan consolidation (<= 12 functions, URLs unchanged) ---------------- */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const vercel = JSON.parse(readFileSync("vercel.json", "utf8"));
const functionFiles = walk("api").filter((f) => f.endsWith(".ts") && !f.split("/").some((s) => s.startsWith("_")) && !f.endsWith("tsconfig.json"));

describe("Vercel Hobby function budget", () => {
  it("has at most 12 functions (underscore folders are not functions)", () => { expect(functionFiles.length).toBeLessThanOrEqual(12); });
  it("vercel.json `functions` lists only files that exist (a stale entry fails the deploy)", () => { for (const f of Object.keys(vercel.functions)) expect(existsSync(f), f).toBe(true); for (const f of functionFiles) expect(vercel.functions[f], `${f} needs maxDuration`).toBeTruthy(); });
  it("every /api URL the frontend calls resolves: real file or rewrite", () => {
    const src = readFileSync("src/services/api.ts", "utf8"); const urls = [...new Set([...src.matchAll(/["'`](\/api\/[a-z]+(?:\/[a-z]+)?)/g)].map((m) => m[1]))];
    expect(urls.length).toBeGreaterThanOrEqual(12);
    for (const u of urls) { const hasFile = existsSync(`${u.slice(1)}.ts`); const rw = vercel.rewrites.find((r: any) => r.source === u); expect(hasFile || rw, u).toBeTruthy(); if (rw) expect(existsSync(`${rw.destination.split("?")[0].slice(1)}.ts`), `${u} -> ${rw.destination}`).toBe(true); }
  });
  it("API rewrites come before the SPA fallback, which excludes /api", () => {
    const i = vercel.rewrites.findIndex((r: any) => r.destination === "/index.html"); expect(i).toBe(vercel.rewrites.length - 1);
    expect(new RegExp(`^${vercel.rewrites[i].source.replace(/^\//, "\\/")}$`).test("/api/stt")).toBe(false); expect(new RegExp(`^${vercel.rewrites[i].source.replace(/^\//, "\\/")}$`).test("/partner/upload")).toBe(true);
  });
});

describe("merged dispatchers", () => {
  it("voice: ?type= works (as after the rewrite), path fallback works, unknown type is 400", async () => {
    process.env.SARVAM_API_KEY = "sv";
    mockFetch([[/text-to-speech/, () => R({ audios: [Buffer.from("RIFF" + "\0".repeat(60)).toString("base64")] })]]);
    const viaQuery = await tts.POST(new Request("http://x/api/voice?type=tts", { method: "POST", body: JSON.stringify({ text: "hello", language: "en-IN" }) }));
    expect(viaQuery.status).toBe(200); expect((await viaQuery.json()).mime).toBe("audio/wav");
    const viaPath = await tts.POST(new Request("http://x/api/tts", { method: "POST", body: JSON.stringify({ text: "hello", language: "en-IN" }) })); expect(viaPath.status).toBe(200);
    const bad = await j(await tts.POST(new Request("http://x/api/voice?type=nope", { method: "POST", body: "{}" }))); expect(bad.status).toBe(400);
    const none = await j(await tts.POST(new Request("http://x/api/voice", { method: "POST", body: "{}" }))); expect(none.status).toBe(400);
  });
  it("voice: a multipart STT body survives dispatch untouched", async () => {
    process.env.SARVAM_API_KEY = "sv"; const calls = mockFetch([[/speech-to-text/, () => R({ transcript: "namaste", language_code: "hi-IN" })]]);
    const fd = new FormData(); fd.append("audio", new Blob([new Uint8Array(500)], { type: "audio/webm" }), "s.webm"); fd.append("language", "hi-IN");
    const r = await j(await stt.POST(new Request("http://x/api/voice?type=stt", { method: "POST", body: fd }))); expect(r.body.transcript).toBe("namaste"); expect((calls[0].init!.body as FormData).get("language_code")).toBe("hi-IN");
  });
  it("payments: ?action= and path dispatch both reach order/verify with the JSON body intact", async () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_ID"; process.env.RAZORPAY_KEY_SECRET = "rzp_secret";
    const forged = { order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "0".repeat(64), plan_id: "p1" };
    for (const url of ["http://x/api/payments?action=verify", "http://x/api/payments/verify"]) { const r = await j(await pver.POST(new Request(url, { method: "POST", body: JSON.stringify(forged) }))); expect(r.status).toBe(200); expect(r.body.verified).toBe(false); }
    const o = await j(await pord.POST(new Request("http://x/api/payments?action=order", { method: "POST", body: JSON.stringify({ plan_id: "p1", plan_version: 1, amount: 5, traveller: { name: "A B", phone: "9876543210", email: "a@b.in" }, plan: { steps: [{ id: "a", type: "transit_leg", title: "t", mode: "train", fare: { base_fare: 1000, taxes: [], fees: [], total: 1000, cancellation_rules: [], provider: { name: "t", state: "live" } } }] } }) })));
    expect(o.status).toBe(409); // reached the real order handler (price check), not the dispatcher
    expect((await pord.POST(new Request("http://x/api/payments?action=refund", { method: "POST", body: "{}" }))).status).toBe(400);
  });
});
