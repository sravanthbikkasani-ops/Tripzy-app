// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CACHE_TTL_MS, cacheBackend, cacheKey, cacheStats, cached, normalizeParams, resetQuotaCache } from "../api/_lib/quota";

const ENV = ["VITE_SUPABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]; const saved: Record<string, string | undefined> = {};
beforeEach(() => { ENV.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; }); resetQuotaCache(); });
afterEach(() => { ENV.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]))); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("2-hour API cache", () => {
  it("TTL is exactly two hours", () => { expect(CACHE_TTL_MS).toBe(7_200_000); });
  it("keys normalise: case, spacing, key order, empty values, coordinate noise", () => {
    expect(cacheKey("hotels", { destination: "  Goa ", adults: 2, extra: "", n: null })).toBe(cacheKey("hotels", { adults: 2, destination: "goa" }));
    expect(cacheKey("route", { from: { lat: 12.971599, lng: 77.594566 }, mode: "Drive" })).toBe(cacheKey("route", { mode: "drive", from: { lng: 77.59457, lat: 12.9716 } }));
    expect(cacheKey("route", { from: { lat: 12.9716 } })).not.toBe(cacheKey("route", { from: { lat: 12.9726 } })); expect(cacheKey("a", { x: 1 })).not.toBe(cacheKey("b", { x: 1 }));
    expect(normalizeParams({ apiKey: "SECRET", q: "Hi  There" })).toEqual({ q: "hi there" }); expect(cacheKey("m", { list: ["B", "a"] })).not.toBe(cacheKey("m", { list: ["a", "B"] }));
  });
  it("memory tier: the second identical call costs no upstream call; concurrent calls share one", async () => {
    const make = vi.fn(async () => ({ n: 1 })); const [a, b] = await Promise.all([cached("t", { q: "Goa" }, make), cached("t", { q: " goa " }, make)]); await cached("t", { q: "GOA" }, make);
    expect(make).toHaveBeenCalledTimes(1); expect(a).toEqual(b); expect(cacheStats.memHits).toBe(1); expect(cacheStats.misses).toBe(1);
  });
  it("expires after 2 hours, not before", async () => {
    vi.useFakeTimers(); const make = vi.fn(async () => Date.now()); const first = await cached("t", { q: 1 }, make); vi.advanceTimersByTime(CACHE_TTL_MS - 1000); expect(await cached("t", { q: 1 }, make)).toBe(first); expect(make).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000); const again = await cached("t", { q: 1 }, make); expect(make).toHaveBeenCalledTimes(2); expect(again).not.toBe(first);
  });
  it("failures are never cached and the next call retries; shouldCache can veto an empty answer", async () => {
    const make = vi.fn().mockRejectedValueOnce(new Error("429")).mockResolvedValueOnce({ ok: 1 }); await expect(cached("t", { q: 1 }, make)).rejects.toThrow("429"); expect(await cached("t", { q: 1 }, make)).toEqual({ ok: 1 }); expect(make).toHaveBeenCalledTimes(2);
    const empty = vi.fn(async () => ({ offers: [] as number[] })); await cached("s", { q: 1 }, empty, { shouldCache: (r) => r.offers.length > 0 }); await cached("s", { q: 1 }, empty, { shouldCache: (r) => r.offers.length > 0 }); expect(empty).toHaveBeenCalledTimes(2);
  });
  it("Supabase tier: a cold instance reads the shared row (api_cache) instead of calling the API; writes are upserts with a 2 h expiry", async () => {
    process.env.VITE_SUPABASE_URL = "https://x.supabase.co"; process.env.SUPABASE_SERVICE_ROLE_KEY = "svc"; expect(cacheBackend()).toBe("supabase");
    const store = new Map<string, any>(); const calls: { url: string; method: string; body?: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init: any = {}) => { const method = init.method || "GET"; calls.push({ url: String(u), method, body: init.body ? JSON.parse(init.body) : undefined });
      if (method === "POST") { const b = JSON.parse(init.body); store.set(b.cache_key, b); return new Response(null, { status: 201 }); } const k = decodeURIComponent(String(u).match(/cache_key=eq\.([^&]+)/)![1]); const row = store.get(k); return new Response(JSON.stringify(row && Date.parse(row.expires_at) > Date.now() ? [{ value: row.value }] : []), { status: 200 }); }));
    const make = vi.fn(async () => ({ city: "Goa", n: 3 })); await cached("media", { city: "Goa" }, make); expect(make).toHaveBeenCalledTimes(1);
    const post = calls.find((c) => c.method === "POST")!; expect(post.url).toBe("https://x.supabase.co/rest/v1/api_cache"); expect(post.body.namespace).toBe("media"); expect(Date.parse(post.body.expires_at) - Date.now()).toBeGreaterThan(CACHE_TTL_MS - 5000); expect(Date.parse(post.body.expires_at) - Date.now()).toBeLessThanOrEqual(CACHE_TTL_MS);
    resetQuotaCache(); /* a different serverless instance: memory is empty */ expect(await cached("media", { city: "goa" }, make)).toEqual({ city: "Goa", n: 3 }); expect(make).toHaveBeenCalledTimes(1); expect(cacheStats.dbHits).toBe(1);
  });
  it("Supabase unavailable (error, timeout, missing table): falls back to memory silently and stops asking for a minute", async () => {
    process.env.VITE_SUPABASE_URL = "https://x.supabase.co"; process.env.SUPABASE_SERVICE_ROLE_KEY = "svc"; const f = vi.fn(async () => new Response("relation api_cache does not exist", { status: 404 })); vi.stubGlobal("fetch", f);
    const make = vi.fn(async () => "v"); expect(await cached("t", { q: 1 }, make)).toBe("v"); expect(await cached("t", { q: 1 }, make)).toBe("v"); expect(make).toHaveBeenCalledTimes(1); expect(cacheStats.dbErrors).toBeGreaterThan(0); expect(cacheBackend()).toBe("memory");
    const calls = f.mock.calls.length; await cached("t", { q: 2 }, make); expect(f.mock.calls.length).toBe(calls); // circuit open: no more Supabase calls
    resetQuotaCache(); vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); })); expect(await cached("t", { q: 3 }, make)).toBe("v");
  });
  it("without Supabase configured it is memory-only and never calls fetch", async () => { const f = vi.fn(); vi.stubGlobal("fetch", f); expect(cacheBackend()).toBe("memory"); await cached("t", { q: 1 }, async () => 1); expect(f).not.toHaveBeenCalled(); });
});

describe("cache is wired into the external-API helpers (no CUG / net-rate logic added)", () => {
  it("every quota-sensitive helper goes through cached(); nothing touches net_rate or margins", async () => {
    const { readFileSync } = await import("node:fs");
    for (const [f, ns] of [["api/_lib/geo.ts", "geocode"], ["api/_lib/geo.ts", "route"], ["api/_lib/flights.ts", "flights"], ["api/_lib/trains.ts", "trains"], ["api/_lib/hotelbeds.ts", "hotels"], ["api/_lib/handlers/media.ts", "media"], ["api/_lib/weather.ts", "weather"]]) expect(readFileSync(f, "utf8"), `${f} ${ns}`).toContain(`cached("${ns}"`);
    for (const f of ["api/_lib/quota.ts", "api/_lib/weather.ts"]) expect(readFileSync(f, "utf8")).not.toMatch(/net_rate|markup|margin/i);
    expect(readFileSync("api/_lib/trains.ts", "utf8")).not.toMatch(/cached\("pnr/); // live PNR status is never cached
  });
});
