import { afterEach, describe, expect, it, vi } from "vitest";
import { buildVideoTimeline, SCENE_TYPES, TEASER_SECONDS, FULL_MIN_SECONDS, type DirectorInput } from "../src/utils/videoDirector";
import { SAMPLE_TRIP, SAMPLE_ROUTE_POINTS } from "../src/data/sampleTripData";
import { appTripToDirector } from "../src/utils/tripToDirector";
import { findMedia, GET as mediaGET } from "../api/_lib/handlers/media";

const types = (tl: { scenes: { type: string }[] }) => new Set(tl.scenes.map((s) => s.type));
const tiny = (): DirectorInput => ({ ...SAMPLE_TRIP, stops: SAMPLE_TRIP.stops.slice(0, 1), assets: { ...SAMPLE_TRIP.assets, panoramas: [], photos: [], hotelPhotos: [] } });
afterEach(() => vi.unstubAllGlobals());

describe("AI Video Director", () => {
  it("teaser is exactly 15 s and contains all 5 scene types, back to back", async () => {
    const tl = await buildVideoTimeline(SAMPLE_TRIP, { mode: "teaser" });
    expect(tl.total).toBe(TEASER_SECONDS); expect([...types(tl)].sort()).toEqual([...SCENE_TYPES].sort());
    let c = 0; for (const s of tl.scenes) { expect(s.start).toBeCloseTo(c, 5); expect(s.duration).toBeGreaterThan(0); c += s.duration; } expect(c).toBeCloseTo(15, 5);
  });
  it("full tour is at least 120 s with all 5 scene types, narration and a bottom caption on every scene", async () => {
    const tl = await buildVideoTimeline(SAMPLE_TRIP, { mode: "full" });
    expect(tl.total).toBeGreaterThanOrEqual(FULL_MIN_SECONDS); expect([...types(tl)].sort()).toEqual([...SCENE_TYPES].sort());
    expect(tl.scenes[0].type).toBe("title"); expect(tl.scenes.at(-1)!.narration.length).toBeGreaterThan(10);
    for (const s of tl.scenes) { expect(s.caption.title).toBeTruthy(); expect(s.media).toBeTruthy(); }
  });
  it("pads to 2 minutes even with one stop and zero photos or panoramas", async () => {
    const tl = await buildVideoTimeline(tiny(), { mode: "full" }); expect(tl.total).toBeGreaterThanOrEqual(120); expect([...types(tl)].sort()).toEqual([...SCENE_TYPES].sort());
    expect(tl.scenes.some((s) => /HIGHLIGHTS/i.test(s.caption.kicker))).toBe(true);
  });
  it("uses Gemini output when /api/plan answers, and falls back offline when it throws", async () => {
    const ok = vi.fn(async () => ({ opening: "Welcome to Bengaluru.", closing: "Book it now.", legs: "Train then cab.", stops: { st1: "Lalbagh." } }));
    const a = await buildVideoTimeline(SAMPLE_TRIP, { mode: "teaser", generate: ok as never }); expect(ok).toHaveBeenCalled();
    const bad = await buildVideoTimeline(SAMPLE_TRIP, { mode: "full", generate: (async () => { throw new Error("503"); }) as never });
    expect(bad.script.source).toBe("offline"); expect(bad.total).toBeGreaterThanOrEqual(120); expect(bad.scenes[0].narration.length).toBeGreaterThan(5); expect(a.total).toBe(15);
  });
  it("honours an optional videoClipUrl on a stop", async () => {
    const t = { ...SAMPLE_TRIP, stops: SAMPLE_TRIP.stops.map((s, i) => (i === 1 ? { ...s, videoClipUrl: "https://x/clip.mp4" } : s)) };
    const tl = await buildVideoTimeline(t, { mode: "full" }); expect(tl.scenes.some((s) => s.media.videoClipUrl === "https://x/clip.mp4")).toBe(true);
  });
  it("accepts a TripPlan", async () => {
    const plan = { title: "Mysuru weekend", origin: { label: "Bengaluru" }, destination: { label: "Mysuru" }, travellers: 2, start_iso: "2026-12-20T08:00", end_iso: "2026-12-21T20:00", steps: [{ type: "transit", mode: "train", from: { label: "Bengaluru" }, to: { label: "Mysuru" }, operator: "Shatabdi" }, { type: "sightseeing", id: "p", title: "Palace", description: "Lit up" }] } as never;
    const tl = await buildVideoTimeline(plan, { mode: "teaser" }); expect(tl.total).toBe(15);
  });
  it("sample trip carries the 4 door-to-door points with coordinates and a glb", () => {
    expect(SAMPLE_ROUTE_POINTS).toHaveLength(4); expect(SAMPLE_ROUTE_POINTS.every((p) => typeof p.lat === "number" && p.arrive)).toBe(true); expect(SAMPLE_TRIP.assets.glb).toMatch(/\.glb$/);
  });
  it("maps the app's trip shape", () => {
    const d = appTripToDirector({ title: "T", journey: [{ t: "Train · 12627", s: "overnight" }], days: [{ stops: [{ id: "a", name: "Lalbagh", note: "garden" }] }] }, { dest: "Bengaluru, Karnataka", routePoints: [{ label: "Home", ic: "home" }, { label: "Hotel · X", ic: "hotel stay" }] });
    expect(d.stops[0].name).toBe("Lalbagh"); expect(d.legs[0].mode).toBe("Train"); expect(d.points.map((p) => p.mode)).toEqual(["home", "stay"]);
  });
});

const commonsBody = (items: { t: string; w: number; h: number }[]) => ({ query: { pages: Object.fromEntries(items.map((x, i) => [i, { title: x.t, imageinfo: [{ mime: "image/jpeg", thumburl: `https://upload.wikimedia.org/thumb/${i}.jpg`, url: `https://upload.wikimedia.org/${i}.jpg`, width: x.w, height: x.h, descriptionurl: "https://commons.wikimedia.org/x", extmetadata: { LicenseShortName: { value: "CC BY" }, Artist: { value: "A" } } }] }])) } });
const stubFetch = (body: unknown, ok = true) => { const calls: { url: string; init?: RequestInit }[] = []; vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => { calls.push({ url: String(u), init }); return new Response(JSON.stringify(body), { status: ok ? 200 : 500, headers: { "content-type": "application/json" } }); })); return calls; };
describe("GET /api/media/360-and-photos", () => {
  it("returns Wikimedia panoramas and photos with a descriptive User-Agent", async () => {
    const calls = stubFetch(commonsBody([{ t: "File:Bengaluru pano.jpg", w: 8000, h: 4000 }, { t: "File:Lalbagh.jpg", w: 3000, h: 2000 }]));
    const r = await findMedia("Bengaluru", 4); expect(r.sources.panoramas).toBe("wikimedia"); expect(r.panoramas[0].url).toMatch(/^https:\/\/upload\.wikimedia\.org\//);
    const h = new Headers(calls[0].init?.headers as HeadersInit); expect(h.get("user-agent")).toMatch(/^TripzyBot\//);
  });
  it("never returns blank lists when Commons is empty or down", async () => {
    stubFetch({ query: { pages: {} } }); const a = await findMedia("Nowhere", 4); expect(a.panoramas.length).toBeGreaterThan(0); expect(a.photos.length).toBeGreaterThan(2); expect(a.sources.panoramas).toBe("catalog");
    stubFetch({}, false); const b = await findMedia("Nowhere", 4); expect(b.panoramas.length).toBeGreaterThan(0); expect(b.hotel_photos.length).toBeGreaterThan(0);
  });
  it("rejects a missing city with 400", async () => { const r = await mediaGET(new Request("https://x.test/api/media/360-and-photos?city=")); expect(r.status).toBe(400); });
  it("answers 200 JSON for a valid city", async () => { stubFetch({ query: { pages: {} } }); const r = await mediaGET(new Request("https://x.test/api/media/360-and-photos?city=Goa")); expect(r.status).toBe(200); expect((await r.json()).city).toBe("Goa"); });
});
