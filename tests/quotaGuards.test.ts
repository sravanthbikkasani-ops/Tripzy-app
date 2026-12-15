// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetBreakers, resetQuotaCache, nextUtcMidnight, breakerUntil } from "../api/_lib/quota";
import { trafficRoute } from "../api/_lib/tomtom";
import { bboxAround, streetImagery } from "../api/_lib/mapillary";
import { allowedImage, staticMapUrl } from "../api/_lib/staticmap";
import { giataUrls, photoGroup, searchHotels } from "../api/_lib/hotelbeds";
import * as routes from "../api/routes";

const J = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
let urls: string[] = [];
const stub = (h: (u: string, i?: RequestInit) => Response | Promise<Response>) => vi.stubGlobal("fetch", async (u: string, i?: RequestInit) => { urls.push(String(u)); return h(String(u), i); });
const ENV = ["TOMTOM_API_KEY", "MAPILLARY_ACCESS_TOKEN", "GEOAPIFY_API_KEY", "HOTELBEDS_API_KEY", "HOTELBEDS_SECRET", "SUPABASE_SERVICE_ROLE_KEY", "VITE_SUPABASE_URL"];
beforeEach(() => { urls = []; resetQuotaCache(); resetBreakers(); for (const k of ENV) delete process.env[k]; }); afterEach(() => vi.unstubAllGlobals());
const A = { lat: 12.97, lng: 77.59 }, B = { lat: 13.2, lng: 77.7 }, C = { lat: 13.0, lng: 77.6 };
const tt = { routes: [{ summary: { lengthInMeters: 41000, travelTimeInSeconds: 3000, noTrafficTravelTimeInSeconds: 2400, trafficDelayInSeconds: 600 }, legs: [{ points: [{ latitude: 12.97, longitude: 77.59 }, { latitude: 13.2, longitude: 77.7 }] }] }], optimizedWaypoints: [{ providedIndex: 0, optimizedIndex: 0 }] };

describe("TomTom traffic routing: only for ETAs and stop ordering, cached 15 min, with fallbacks", () => {
  it("uses traffic=true&computeTravelTimeFor=all and caches identical queries", async () => {
    process.env.TOMTOM_API_KEY = "tt"; stub(() => J(tt));
    const r = await trafficRoute([A, B], "eta"); expect(r.source).toBe("tomtom"); expect(r.duration_min).toBe(50); expect(r.traffic_delay_min).toBe(10); expect(r.free_flow_min).toBe(40);
    expect(urls[0]).toMatch(/traffic=true/); expect(urls[0]).toMatch(/computeTravelTimeFor=all/); expect(urls[0]).not.toMatch(/computeBestOrder/);
    await trafficRoute([A, B], "eta"); expect(urls).toHaveLength(1);
  });
  it("computeBestOrder only for 3+ points and returns the order", async () => {
    process.env.TOMTOM_API_KEY = "tt"; stub(() => J({ ...tt, optimizedWaypoints: [{ providedIndex: 1, optimizedIndex: 0 }, { providedIndex: 0, optimizedIndex: 1 }] }));
    const r = await trafficRoute([A, B, C, A], "order"); expect(urls[0]).toMatch(/computeBestOrder=true/); expect(r.order).toEqual([0, 2, 1, 3]);
  });
  it("falls back to Geoapify (traffic=approximated), then OSRM; a 429 pauses TomTom for the rest of the day", async () => {
    process.env.TOMTOM_API_KEY = "tt"; process.env.GEOAPIFY_API_KEY = "g";
    stub((u) => u.includes("tomtom") ? J({}, 429) : J({ features: [{ properties: { distance: 40000, time: 2700 }, geometry: { type: "LineString", coordinates: [[77.59, 12.97], [77.7, 13.2]] } }] }));
    const r = await trafficRoute([A, B], "eta"); expect(r.source).toBe("geoapify"); expect(urls.some((u) => /traffic=approximated/.test(u))).toBe(true); expect(await breakerUntil("tomtom")).toBe(nextUtcMidnight());
    urls = []; await trafficRoute([A, C], "eta"); expect(urls.some((u) => u.includes("tomtom"))).toBe(false);
    delete process.env.GEOAPIFY_API_KEY; resetQuotaCache(); stub((u) => u.includes("osrm") ? J({ routes: [{ distance: 40000, duration: 2400, geometry: { coordinates: [[77.59, 12.97], [77.7, 13.2]] } }] }) : J({}, 500));
    expect((await trafficRoute([B, C], "eta")).source).toBe("osrm");
  });
  it("no key at all goes straight to the fallbacks without calling TomTom", async () => { stub(() => J({ routes: [{ distance: 1000, duration: 120, geometry: { coordinates: [[77.5, 12.9], [77.6, 12.95]] } }] })); const r = await trafficRoute([A, C], "eta"); expect(r.source).toBe("osrm"); expect(urls.some((u) => u.includes("tomtom"))).toBe(false); });
  it("/api/routes: map routes never touch TomTom; purpose eta / stops do", async () => {
    process.env.TOMTOM_API_KEY = "tt"; process.env.GEOAPIFY_API_KEY = "g"; stub((u) => u.includes("tomtom") ? J(tt) : J({ features: [{ properties: { distance: 5000, time: 600 }, geometry: { type: "LineString", coordinates: [[77.5, 12.9], [77.6, 12.95]] } }] }));
    const post = (b: unknown) => routes.POST(new Request("http://x/api/routes", { method: "POST", body: JSON.stringify(b) }));
    await post({ from: A, to: B }); expect(urls.some((u) => u.includes("tomtom"))).toBe(false);
    const eta = await (await post({ from: A, to: B, purpose: "eta" })).json(); expect(eta.route.source).toBe("tomtom");
    expect((await post({ stops: [A, B] })).status).toBe(400);
    const ord = await (await post({ stops: [A, B, C] })).json(); expect(Array.isArray(ord.order)).toBe(true);
  });
});
describe("Mapillary: one call per place, 75 m, panorama only when is_pano=true, cached for good", () => {
  const img = (id: string, pano: boolean, lat: number, lng: number) => ({ id, is_pano: pano, thumb_2048_url: `https://scontent.xx.fbcdn.net/${id}.jpg`, computed_geometry: { coordinates: [lng, lat] }, width: 4096 });
  it("prefers a genuine pano; otherwise the nearest street photo; ignores anything beyond 75 m", async () => {
    process.env.MAPILLARY_ACCESS_TOKEN = "mp"; stub(() => J({ data: [img("far", true, 12.9711, 77.5900), img("near", false, 12.97005, 77.59), img("pano", true, 12.9703, 77.59)] }));
    const r = await streetImagery(12.97, 77.59); expect(r.pano?.id).toBe("pano"); expect(r.street?.id).toBe("near"); expect(urls).toHaveLength(1); expect(urls[0]).toMatch(/graph\.mapillary\.com\/images/); expect(urls[0]).toMatch(/bbox=/);
    await streetImagery(12.97, 77.59); expect(urls).toHaveLength(1); // cached
  });
  it("no pano -> pano null (the app then shows the real photo gallery, never a stitched sphere); empty answer is cached too; failures are not", async () => {
    process.env.MAPILLARY_ACCESS_TOKEN = "mp"; stub(() => J({ data: [img("s1", false, 12.97, 77.59)] })); const r = await streetImagery(12.97, 77.59); expect(r.pano).toBeNull(); expect(r.street?.id).toBe("s1"); expect(r.note).toMatch(/No real 360/);
    stub(() => J({}, 500)); await expect(streetImagery(3, 4)).rejects.toBeTruthy(); stub(() => J({ data: [] })); expect((await streetImagery(3, 4)).source).toBe("none");
  });
  it("bbox is about 75 m and the endpoint needs coordinates and a token", async () => { const [w, s, e, n] = bboxAround(12.97, 77.59).split(",").map(Number); expect(Math.round((n - s) * 111320 / 2)).toBeGreaterThanOrEqual(74); expect(e).toBeGreaterThan(w);
    expect((await routes.GET(new Request("http://x/api/routes?action=street"))).status).toBe(400); expect((await routes.GET(new Request("http://x/api/routes?action=street&lat=12.9&lng=77.5"))).status).toBe(501); });
});
describe("static map + picture proxy", () => {
  it("builds a Geoapify URL with the route and A/B markers; the proxy only allows known picture hosts", () => {
    const u = staticMapUrl("K", A, B, [[12.97, 77.59], [13.2, 77.7]], 1280, 720); expect(u).toMatch(/maps\.geoapify\.com\/v1\/staticmap/); expect(u).toMatch(/geometry=polyline/); expect(u).toMatch(/marker=/);
    expect(allowedImage("https://upload.wikimedia.org/a.jpg")).toBeTruthy(); expect(allowedImage("https://scontent-bom1-1.xx.fbcdn.net/a.jpg")).toBeTruthy(); expect(allowedImage("https://evil.example.com/a.jpg")).toBeNull(); expect(allowedImage("http://upload.wikimedia.org/a.jpg")).toBeNull(); expect(allowedImage("https://upload.wikimedia.org.evil.com/a.jpg")).toBeNull();
  });
  it("the key never reaches the browser: the endpoint returns image bytes and a second request is free (permanent cache)", async () => {
    process.env.GEOAPIFY_API_KEY = "SECRETKEY"; const bytes = Buffer.alloc(5000, 7);
    stub((u) => u.includes("staticmap") ? new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg" } }) : J({ features: [{ properties: { distance: 5000, time: 600 }, geometry: { type: "LineString", coordinates: [[77.5, 12.9], [77.6, 12.95]] } }] }));
    const q = "http://x/api/routes?action=staticmap&flat=12.97&flng=77.59&tlat=13.2&tlng=77.7"; const r = await routes.GET(new Request(q)); expect(r.status).toBe(200); expect(r.headers.get("content-type")).toBe("image/jpeg"); expect(r.headers.get("content-type")).not.toMatch(/json/);
    const n = urls.length; await routes.GET(new Request(q)); expect(urls.length).toBe(n);
  });
});
describe("Hotelbeds: GIATA sizes, tabs, and the 403 circuit breaker", () => {
  it("xl first with bigger and standard fallbacks; room / dining / exterior groups", () => { const g = giataUrls("12/345/a.jpg"); expect(g.url).toBe("https://photos.hotelbeds.com/giata/xl/12/345/a.jpg"); expect(g.fallbacks).toEqual(["https://photos.hotelbeds.com/giata/bigger/12/345/a.jpg", "https://photos.hotelbeds.com/giata/12/345/a.jpg"]); expect([photoGroup("HAB"), photoGroup("RES"), photoGroup("GEN"), photoGroup("PIS")]).toEqual(["room", "dining", "exterior", "exterior"]); });
  it("a 403 trips the breaker until 00:00 UTC; later searches make ZERO Hotelbeds calls", async () => {
    Object.assign(process.env, { HOTELBEDS_API_KEY: "a", HOTELBEDS_SECRET: "b", GEOAPIFY_API_KEY: "g" });
    stub((u) => u.includes("geocode") ? J({ results: [{ lat: 12.9, lon: 77.5, formatted: "Bengaluru" }] }) : u.includes("hotelbeds") ? J({ error: "quota" }, 403) : J({}));
    const req = { destination: "Bengaluru", checkin: "2027-01-10", checkout: "2027-01-12", adults: 2, rooms: 1 };
    await expect(searchHotels(req)).rejects.toMatchObject({ status: 503, trial: true }); expect(await breakerUntil("hotelbeds")).toBe(nextUtcMidnight());
    const calls = urls.filter((u) => u.includes("hotelbeds")).length; expect(calls).toBe(1);
    await expect(searchHotels({ ...req, adults: 3 })).rejects.toMatchObject({ status: 503 }); expect(urls.filter((u) => u.includes("hotelbeds")).length).toBe(calls);
  });
});
