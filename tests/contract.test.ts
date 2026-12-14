// @vitest-environment node
/**
 * Client <-> server contract: the REAL src/services/api.ts runs against the REAL api/* handlers
 * (only the upstream providers — Gemini, SerpApi, RapidAPI, Hotelbeds, Geoapify — are mocked).
 * If a payload or response shape drifts on either side these fail, instead of the app silently showing sample data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as plan from "../api/plan";
import * as routes from "../api/routes";
import * as hsearch from "../api/hotels/search";
import * as hcheck from "../api/hotels/checkrate";
import * as fsearch from "../api/flights/search";
import * as tsearch from "../api/trains/search";
import * as tpnr from "../api/trains/pnr";
import { api, ApiError, isPending } from "../src/services/api";
import { liveTransport } from "../src/utils/liveSearch";
import { geminiCache } from "../api/_lib/gemini";

const KEYS = ["GEMINI_API_KEY", "GEOAPIFY_API_KEY", "HOTELBEDS_API_KEY", "HOTELBEDS_SECRET", "SERPAPI_KEY", "RAPIDAPI_IRCTC_KEY", "RAPIDAPI_IRCTC_HOST"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => { geminiCache.clear(); });
beforeEach(() => KEYS.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; }));
afterEach(() => { KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]))); vi.unstubAllGlobals(); });

const R = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const DATE = new Date(Date.now() + 10 * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);
const DATE2 = new Date(Date.now() + 12 * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);
type Handler = (r: Request) => Promise<Response>;
const HANDLERS: Record<string, Handler> = {
  "/api/plan": plan.POST, "/api/routes": routes.POST, "/api/hotels/search": hsearch.POST, "/api/hotels/checkrate": hcheck.POST,
  "/api/flights/search": fsearch.POST, "/api/trains/search": tsearch.POST, "/api/trains/pnr": tpnr.GET as Handler,
};
/** Relative /api/* calls go to the real handlers; everything else is a mocked upstream. */
function wire(upstream: [RegExp, (url: string, init?: RequestInit) => Response][] = []) {
  const seen: { url: string; body?: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/api/")) {
      const path = url.split("?")[0]; const h = HANDLERS[path]; if (!h) return new Response("<html>spa</html>", { status: 200 });
      let body: any; try { body = init?.body ? JSON.parse(String(init.body)) : undefined; } catch { /* */ } // eslint-disable-line @typescript-eslint/no-explicit-any
      seen.push({ url, body });
      return h(new Request(`http://x${url}`, { method: init?.method ?? "GET", headers: init?.headers, body: init?.body as string | undefined }));
    }
    const hit = upstream.find(([re]) => re.test(url)); if (!hit) throw new Error(`unmocked upstream ${url}`);
    return hit[1](url, init);
  }));
  return seen;
}

describe("/api/plan generate mode (the in-app AI)", () => {
  const ok = { candidates: [{ content: { parts: [{ text: '{"hello":"world"}' }] } }] };
  it("planner / chips call the server; the key is a header on the server only", async () => {
    process.env.GEMINI_API_KEY = "g-secret-key-1"; let hdr: any; let body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    wire([[/generativelanguage/, (_u, i) => { hdr = i?.headers; body = JSON.parse(String(i?.body)); return R(ok); }]]);
    const r = await api.generate({ purpose: "agent", json: true, contents: [{ role: "user", parts: [{ text: "Optimize for budget" }] }] });
    expect(r.text).toBe('{"hello":"world"}'); expect(r.model).toMatch(/gemini/);
    expect(hdr["x-goog-api-key"]).toBe("g-secret-key-1"); expect(body.generationConfig.responseMimeType).toBe("application/json"); expect(body.contents[0].parts[0].text).toBe("Optimize for budget");
  });
  it("no key on the server -> pending (the UI says 'not connected on the server', not 'add VITE_ key')", async () => {
    wire(); await expect(api.generate({ purpose: "planner", contents: [{ role: "user", parts: [{ text: "x" }] }] })).rejects.toSatisfy((e) => isPending(e));
  });
  it("real Gemini errors reach the UI with status and message", async () => {
    process.env.GEMINI_API_KEY = "g-secret-key-1";
    wire([[/generativelanguage/, () => R({ error: { message: "API key not valid. Please pass a valid API key." } }, 400)]]);
    const e: any = await api.generate({ purpose: "planner", contents: [{ role: "user", parts: [{ text: "x" }] }] }).catch((x) => x); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(e).toBeInstanceOf(ApiError); expect(e.status).toBe(502); expect(e.message).toMatch(/Gemini 400.*API key not valid/); expect(e.message).not.toContain("g-secret-key-1");
  });
  it("falls through to the next model on 404/5xx and succeeds", async () => {
    process.env.GEMINI_API_KEY = "g-secret-key-1"; const tried: string[] = [];
    wire([[/generativelanguage/, (u) => { tried.push(u); return tried.length === 1 ? R({ error: { message: "gone" } }, 404) : R(ok); }]]);
    const r = await api.generate({ purpose: "stays", contents: [{ role: "user", parts: [{ text: "x" }] }] }); expect(r.text).toBe('{"hello":"world"}'); expect(tried).toHaveLength(2);
  });
  it("retries a 503 once on the same model before giving up on it", async () => {
    process.env.GEMINI_API_KEY = "g-secret-key-1"; let n = 0;
    wire([[/generativelanguage/, () => (++n === 1 ? R({ error: { message: "The model is overloaded." } }, 503) : R(ok))]]);
    const r = await api.generate({ purpose: "planner", contents: [{ role: "user", parts: [{ text: "x" }] }] }); expect(r.text).toBe('{"hello":"world"}'); expect(n).toBe(2);
  });
  it("validates input and blocks cross-site browser calls", async () => {
    process.env.GEMINI_API_KEY = "g-secret-key-1"; wire();
    await expect(api.generate({ purpose: "nope" as any, contents: [{ role: "user", parts: [{ text: "x" }] }] })).rejects.toMatchObject({ status: 400 }); // eslint-disable-line @typescript-eslint/no-explicit-any
    await expect(api.generate({ purpose: "planner", contents: [] })).rejects.toMatchObject({ status: 400 });
    await expect(api.generate({ purpose: "planner", contents: [{ role: "user", parts: [{ text: "x".repeat(41_000) }] }] })).rejects.toMatchObject({ status: 413 });
    const r = await plan.POST(new Request("http://x/api/plan", { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "cross-site" }, body: JSON.stringify({ task: "generate", purpose: "planner", contents: [{ role: "user", parts: [{ text: "x" }] }] }) }));
    expect(r.status).toBe(403);
  });
  it("the default TripPlan mode still works (task omitted)", async () => {
    wire(); const e = await api.plan({ prompt: "Goa" }).catch((x) => x); expect(isPending(e)).toBe(true);
  });
});

describe("flights: exact payload in, real offers out", () => {
  beforeEach(() => { process.env.SERPAPI_KEY = "serp"; });
  const g = { best_flights: [{ price: 4500, total_duration: 85, booking_token: "T1", flights: [{ airline: "IndiGo", flight_number: "6E 123", travel_class: "Economy", departure_airport: { id: "BLR", time: `${DATE} 06:05` }, arrival_airport: { id: "GOI", time: `${DATE} 07:30` }, extensions: [] }] }] };
  it("sends from/to/date/adults/cabin and maps to per-person cards", async () => {
    const seen = wire([[/serpapi/, () => R(g)]]);
    const list = (await liveTransport("Flights", { from: "Bengaluru, Karnataka", to: "Goa", date: DATE, pax: 3 }))!;
    expect(seen[0].body).toEqual({ from: "Bengaluru, Karnataka", to: "Goa", date: DATE, adults: 3, cabin: "economy" });
    expect(list).toHaveLength(1); expect(list[0]).toMatchObject({ name: "IndiGo", number: "6E 123", fare: 4500, dep: expect.stringMatching(/6:05/), live: true });
    expect(list[0].boardingPoint).toContain("BLR"); expect(list[0].duration).toBe("1h 25m");
  });
  it("unmapped city -> 422 with the real message (not 'sample options')", async () => {
    wire(); const e: any = await liveTransport("Flights", { from: "Atlantis", to: "Goa", date: DATE, pax: 1 }).catch((x) => x); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(e).toBeInstanceOf(ApiError); expect(e.status).toBe(422); expect(e.message).toMatch(/airport code/);
  });
  it("no key -> pending; upstream failure -> real 502 message", async () => {
    delete process.env.SERPAPI_KEY; wire(); expect(isPending(await liveTransport("Flights", { from: "BLR", to: "GOI", date: DATE, pax: 1 }).catch((x) => x))).toBe(true);
    process.env.SERPAPI_KEY = "serp"; wire([[/serpapi/, () => R({ error: "Invalid API key" }, 401)]]);
    const e: any = await liveTransport("Flights", { from: "BLR", to: "GOI", date: DATE, pax: 1 }).catch((x) => x); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(e.status).toBe(502); expect(e.message).toMatch(/SerpApi/);
  });
});

describe("trains + PNR", () => {
  beforeEach(() => { process.env.RAPIDAPI_IRCTC_KEY = "rk"; process.env.RAPIDAPI_IRCTC_HOST = "irctc1.p.rapidapi.com"; });
  it("one card per train/class with per-passenger fare and live status", async () => {
    const seen = wire([[/trainBetweenStations/, () => R({ data: [{ train_number: "12628", train_name: "Karnataka Express", from_std: "19:20", duration: "10:30", run_days: ["Mon"], class_type: ["SL", "3A"] }] })],
      [/checkSeatAvailability/, (u) => R({ data: [{ current_status: "AVAILABLE-0042", total_fare: /3A/.test(u) ? "1395" : "540", ticket_fare: "480" }] })]]);
    const list = (await liveTransport("Trains", { from: "SBC", to: "MAS", date: DATE, pax: 2 }))!;
    expect(seen[0].body).toMatchObject({ from: "SBC", to: "MAS", date: DATE });
    expect(list.map((o) => [o.number, o.cls.split(" ")[0], o.fare])).toEqual(expect.arrayContaining([["12628", "3A", 1395], ["12628", "SL", 540]]));
    expect(list[0].note).toMatch(/AVAILABLE/);
  });
  it("PNR is a GET with ?pnr=", async () => {
    wire([[/getPNRStatus/, () => R({ data: { Pnr: "1234567890", TrainNo: "12628", TrainName: "Karnataka Exp", Doj: "20-12-2026", ChartStatus: "Chart Not Prepared", PassengerStatus: [{ Number: 1, BookingStatus: "WL/12", CurrentStatus: "CNF" }] } })]]);
    const p = await api.trainsPnr("1234567890"); expect(p).toMatchObject({ pnr: "1234567890", train_no: "12628" }); expect(p.passengers[0].current_status).toBe("CNF");
  });
});

describe("hotels: search -> pick -> checkrate", () => {
  beforeEach(() => { process.env.HOTELBEDS_API_KEY = "hb"; process.env.HOTELBEDS_SECRET = "s"; process.env.GEOAPIFY_API_KEY = "geo"; });
  const avail = { hotels: { hotels: [{ code: 111, name: "Sea Breeze", categoryCode: "4EST", zoneName: "Calangute", latitude: "15.54", longitude: "73.76", currency: "INR", minRate: "7000", rooms: [{ code: "DBL", name: "Double", rates: [{ rateKey: "KEY|1", rateClass: "NOR", net: "7200.00", boardName: "ROOM ONLY", cancellationPolicies: [] }] }] }] } };
  const up: [RegExp, (u: string) => Response][] = [[/geocode/, () => R({ results: [{ lat: 15.5, lon: 73.8, formatted: "Goa" }] })], [/hotel-content-api/, () => R({ hotels: [] })], [/hotel-api\/1.0\/hotels$/, () => R(avail)], [/checkrates/, () => R({ hotel: { currency: "INR", checkIn: DATE, rooms: [{ rates: [{ rateKey: "NEW|1", net: "7500", rateClass: "NOR", cancellationPolicies: [] }] }] } })]];
  it("search payload + the exact fields App.tsx reads (rates[0].total/rate_key/room_name/board, hotel_code, photos[].url)", async () => {
    const seen = wire(up);
    const r = await api.hotelsSearch({ destination: "Goa", checkin: DATE, checkout: DATE2, adults: 2, rooms: 1 });
    expect(seen[0].body).toEqual({ destination: "Goa", checkin: DATE, checkout: DATE2, adults: 2, rooms: 1 });
    const o = r.offers[0]; const rate = o.rates[0];
    expect(o).toMatchObject({ hotel_code: "111", name: "Sea Breeze", stars: 4, source: "hotelbeds" }); expect(Array.isArray(o.photos)).toBe(true);
    expect(rate).toMatchObject({ rate_key: "KEY|1", total: 7200, room_name: "Double" }); expect(typeof rate.board).toBe("string");
    expect(Math.round(rate.total / 2 / 1)).toBe(3600); // per night for a 2-night stay, 1 room (what the stay card shows)
  });
  it("checkrate sends { rate_key } and returns the confirmed total", async () => {
    const seen = wire(up); const c = await api.hotelsCheckRate({ rate_key: "KEY|1" });
    expect(seen[0].body).toEqual({ rate_key: "KEY|1" }); expect(c).toMatchObject({ rate_key: "NEW|1", total: 7500 });
  });
  it("missing GEOAPIFY -> pending (this is why hotel search stays 'pending' until both Hotelbeds AND Geoapify are set)", async () => {
    delete process.env.GEOAPIFY_API_KEY; wire(up); expect(isPending(await api.hotelsSearch({ destination: "Goa", checkin: DATE, checkout: DATE2, adults: 2, rooms: 1 }).catch((x) => x))).toBe(true);
  });
});

describe("routes", () => {
  it("coordinates in, km/min out (what osrmLeg reads)", async () => {
    process.env.GEOAPIFY_API_KEY = "geo";
    const seen = wire([[/v1\/routing/, () => R({ features: [{ properties: { distance: 143_240, time: 10_380 }, geometry: { type: "LineString", coordinates: [[77.59, 12.97], [76.64, 12.3]] } }] })]]);
    const r = await api.routes({ from: { lat: 12.97, lng: 77.59 }, to: { lat: 12.3, lng: 76.64 }, mode: "drive" });
    expect(seen[0].body.mode).toBe("drive"); expect(r.route.distance_km).toBe(143.2); expect(r.route.duration_min).toBe(173);
  });
});
