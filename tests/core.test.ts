import { describe, it, expect, vi, afterEach } from "vitest";
import { calcAutoFare, calcMiniCabFare, isNightFare, triggerTimeFor } from "../src/utils/bengaluruRideFare";
import { computeTotals } from "../src/utils/planLogic";
import { api, ProviderPendingError, isPending } from "../src/services/api";
import { checkPanorama } from "../src/pages/PartnerUploadPage";
import { validTraveller } from "../src/pages/CheckoutPage";

const ist = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 20, h - 5, m - 30)); // IST wall-clock h:m
describe("auto fare", () => {
  it("2 km day = 30 + 0 + 20", () => expect(calcAutoFare({ distanceKm: 2, pickupTime: ist(12) }).total).toBe(50));
  it("2 km night = 50 x 1.5", () => { const r = calcAutoFare({ distanceKm: 2, pickupTime: ist(23) }); expect(r.total).toBe(75); expect(r.is_night_fare).toBe(true); });
  it("8 km day = 30 + 90 + 20", () => expect(calcAutoFare({ distanceKm: 8, pickupTime: ist(10) }).total).toBe(140));
  it("under base distance charges base only", () => expect(calcAutoFare({ distanceKm: 0.5, pickupTime: ist(10) }).total).toBe(50));
  it.each([[21, 59, false], [22, 0, true], [4, 59, true], [5, 0, false]])("boundary %i:%i night=%s", (h, m, e) => expect(isNightFare(ist(h, m))).toBe(e));
  it("mini cab 4 km = 75 + 30, never night-multiplied", () => { const r = calcMiniCabFare({ distanceKm: 4, pickupTime: ist(23) }); expect(r.total).toBe(105); expect(r.is_night_fare).toBe(false); });
  it("mini cab 10 km", () => expect(calcMiniCabFare({ distanceKm: 10, pickupTime: ist(12) }).total).toBe(75 + 108 + 30));
  it("trigger is T-15", () => expect(+ist(10) - +triggerTimeFor(ist(10))).toBe(15 * 60000));
});
const fare = (base: number, tax = 0, fee = 0) => ({ base_fare: base, fees: fee ? [{ label: "f", amount: fee }] : [], taxes: tax ? [{ label: "GST", amount: tax }] : [], total: base + tax + fee, currency: "INR", provider: { state: "estimate", source: "t" }, cancellation_rules: [] });
describe("computeTotals", () => {
  const ride: any = { id: "r", type: "transit_leg", title: "Auto", mode: "auto", ride_task: { escrow_amount: 140 } };
  const steps: any[] = [{ id: "a", type: "transit_leg", title: "Bus", mode: "bus", fare: fare(1000, 50) }, { id: "b", type: "hotel_checkin", title: "Hotel", fare: fare(2000, 240, 100) }, ride];
  it("fee is 3% of pre-tax non-ride only; rides pass through", () => {
    const t = computeTotals(steps);
    expect(t.subtotal).toBe(3100); expect(t.taxes).toBe(290); expect(t.ride_escrow).toBe(140); expect(t.tripzy_fee).toBe(93);
    expect(t.upfront_payable).toBe(3100 + 290 + 140 + 93);
    expect(t.lines.reduce((n, l) => n + l.amount, 0)).toBe(t.upfront_payable);
  });
  it("removing a step lowers total", () => expect(computeTotals(steps.slice(1)).upfront_payable).toBeLessThan(computeTotals(steps).upfront_payable));
  it("empty plan = 0", () => expect(computeTotals([]).upfront_payable).toBe(0));
});
describe("api pending mapping", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (r: () => Promise<any>) => vi.stubGlobal("fetch", vi.fn(r));
  const resp = (status: number, body: any) => ({ ok: status < 400, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body, text: async () => JSON.stringify(body) });
  it("404 -> pending", async () => { stub(async () => resp(404, {})); await expect(api.flightsSearch({} as any)).rejects.toBeInstanceOf(ProviderPendingError); });
  it("501 -> pending", async () => { stub(async () => resp(501, {})); expect(isPending(await api.trainsSearch({} as any).catch((e) => e))).toBe(true); });
  it("network failure -> pending", async () => { stub(async () => { throw new TypeError("fail"); }); expect(isPending(await api.routes({} as any).catch((e) => e))).toBe(true); });
  it("provider_pending body -> pending", async () => { stub(async () => resp(200, { error: "provider_pending", provider: "flights", message: "x" })); expect(isPending(await api.flightsSearch({} as any).catch((e) => e))).toBe(true); });
  it("500 is a real error, not pending", async () => { stub(async () => resp(500, { message: "boom" })); expect(isPending(await api.plan({} as any).catch((e) => e))).toBe(false); });
  it("200 passes data through", async () => { stub(async () => resp(200, { ok: 1 })); expect(await api.plan({} as any)).toEqual({ ok: 1 }); });
});
describe("validation", () => {
  it("panorama", () => { expect(checkPanorama(4096, 2048, 1e6)).toBeNull(); expect(checkPanorama(4000, 3000, 1e6)).toMatch(/2:1/); expect(checkPanorama(1024, 512, 1e6)).toMatch(/small/); expect(checkPanorama(4096, 2048, 30e6)).toMatch(/larger/); });
  it("traveller", () => { expect(validTraveller({ name: "A B", phone: "9876543210", email: "a@b.in" })).toEqual({ name: true, phone: true, email: true }); expect(validTraveller({ name: "", phone: "12345", email: "x" })).toEqual({ name: false, phone: false, email: false }); });
});
describe("SPA fallback", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("200 text/html from a static host is pending, not data", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => "<!doctype html><div id=root>" })));
    expect(isPending(await api.paymentsOrder({} as any).catch((e) => e))).toBe(true);
  });
});
describe("gateway failures", () => {
  afterEach(() => vi.unstubAllGlobals());
  const r = (status: number, text: string) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status, headers: new Headers(), text: async () => text })));
  it("empty 500 / 502 -> pending", async () => { r(500, ""); expect(isPending(await api.plan({} as any).catch((e) => e))).toBe(true); r(502, "Bad Gateway"); expect(isPending(await api.plan({} as any).catch((e) => e))).toBe(true); });
  it("JSON 500 stays an error", async () => { r(500, JSON.stringify({ message: "db down" })); const e = await api.plan({} as any).catch((x) => x); expect(isPending(e)).toBe(false); expect(e.message).toBe("db down"); });
});
