import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildVideoTimeline, SCENE_TYPES, TEASER_SECONDS, wantsGlobe, MAX_GLOBES, FULL_MIN_SECONDS, type DirectorInput } from "../src/utils/videoDirector";
import { SAMPLE_TRIP, SAMPLE_ROUTE_POINTS } from "../src/data/sampleTripData";
import { appTripToDirector } from "../src/utils/tripToDirector";
import { findMedia, GET as mediaGET, clearMediaCache as srvMediaClear } from "../api/_lib/handlers/media";

const types = (tl: { scenes: { type: string }[] }) => new Set(tl.scenes.map((s) => s.type));
const tiny = (): DirectorInput => ({ ...SAMPLE_TRIP, stops: SAMPLE_TRIP.stops.slice(0, 1), assets: { ...SAMPLE_TRIP.assets, panoramas: [], photos: [], hotelPhotos: [] } });
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => srvMediaClear());

describe("AI Video Director", () => {
  it("teaser is exactly 15 s and contains all 5 scene types, back to back", async () => {
    const tl = await buildVideoTimeline(SAMPLE_TRIP, { mode: "teaser" });
    expect(tl.total).toBe(TEASER_SECONDS); expect([...types(tl)].sort()).toEqual(SCENE_TYPES.filter((t) => t !== "panorama-360").sort()); /* the film never fakes a 360° scene */
    let c = 0; for (const s of tl.scenes) { expect(s.start).toBeCloseTo(c, 5); expect(s.duration).toBeGreaterThan(0); c += s.duration; } expect(c).toBeCloseTo(15, 5);
  });
  it("full tour is at least 120 s with all 5 scene types, narration and a bottom caption on every scene", async () => {
    const tl = await buildVideoTimeline(SAMPLE_TRIP, { mode: "full" });
    expect(tl.total).toBeGreaterThanOrEqual(FULL_MIN_SECONDS); expect([...types(tl)].sort()).toEqual([...SCENE_TYPES].sort());
    expect(tl.scenes[0].type).toBe("title"); expect(tl.scenes.at(-1)!.narration.length).toBeGreaterThan(10);
    for (const s of tl.scenes) { expect(s.caption.title).toBeTruthy(); expect(s.media).toBeTruthy(); }
  });
  it("pads to 2 minutes even with one stop and zero photos or panoramas", async () => {
    const tl = await buildVideoTimeline(tiny(), { mode: "full" }); expect(tl.total).toBeGreaterThanOrEqual(120); expect([...types(tl)].sort()).toEqual(SCENE_TYPES.filter((t) => t !== "panorama-360").sort());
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

/* ---------------- v2: narration everywhere, real/fallback pictures, map-trace legs, 360 sweeps, music routing, API resilience ---------------- */
import { loadFilmAssets, picOf, SAFE_PHOTOS } from "../src/utils/filmRenderer";
import { FilmAudio } from "../src/utils/audioMixer";
import { matchesSchema, geminiGenerate, geminiCache } from "../api/_lib/gemini";
import { TtlCache } from "../api/_lib/cache";
import { fetchMedia, clearMediaCache } from "../src/utils/mediaClient";

const okUrl = (u?: string) => !!u && /^https:\/\/[^ ]+$/.test(u);
describe("every scene is voiced and has a real picture", () => {
  for (const mode of ["teaser", "full"] as const) it(`${mode}: non-empty narration on every scene, valid image URLs, narration fits its scene`, async () => {
    const tl = await buildVideoTimeline(SAMPLE_TRIP, { mode });
    for (const s of tl.scenes) { expect(s.narration.trim().length, `${s.id} ${s.type}`).toBeGreaterThan(2); expect(okUrl(s.media.image) || s.media.card === true || s.type === "route-3d", `${s.id} image or branded card`).toBe(true); expect(s.narration.split(/\s+/).length / 2.6).toBeLessThanOrEqual(s.duration + 0.01); }
    expect(tl.scenes[0].start).toBe(0); expect(tl.scenes.at(-1)!.start + tl.scenes.at(-1)!.duration).toBeCloseTo(tl.total, 1);
  });
  it("narration survives the thinnest trip (one stop, no photos, offline)", async () => { const tl = await buildVideoTimeline(tiny(), { mode: "full" }); expect(tl.scenes.every((s) => s.narration.trim().length > 2 && (okUrl(s.media.image) || s.media.card === true || s.type === "route-3d"))).toBe(true); });
});
describe("animated route-map trace scenes", () => {
  it("full tour has one trace per travel leg (Home → Boarding → Destination → Hotel) with mode and real distance", async () => {
    const tl = await buildVideoTimeline({ ...SAMPLE_TRIP, points: SAMPLE_ROUTE_POINTS }, { mode: "full" }); const legs = tl.scenes.filter((s) => s.media.leg);
    expect(legs.length).toBeGreaterThanOrEqual(3); expect(legs[0].media.leg!.from).toMatch(/Home|Vijayawada/); expect(legs.every((l) => l.media.points!.length === 2)).toBe(true);
    const long = legs.find((l) => (l.media.leg!.km ?? 0) > 400); expect(long, "Vijayawada → Bengaluru leg").toBeTruthy(); expect(long!.media.leg!.mins).toBeGreaterThan(60); expect(long!.caption.line).toMatch(/≈/);
    expect(tl.scenes.some((s) => s.type === "route-3d" && !s.media.leg)).toBe(true); // overview flyover is kept
  });
  it("legs without coordinates show no invented distance", async () => {
    const tl = await buildVideoTimeline({ ...SAMPLE_TRIP, points: [{ label: "Home" }, { label: "Station", mode: "train" }, { label: "Hotel", mode: "stay" }] }, { mode: "full" }); const l = tl.scenes.filter((s) => s.media.leg);
    expect(l.length).toBeGreaterThanOrEqual(2); expect(l.every((x) => x.media.leg!.km === undefined && !/≈/.test(x.caption.line))).toBe(true);
  });
  it("the 15 s teaser keeps one route scene and stays exactly 15 s", async () => { const tl = await buildVideoTimeline(SAMPLE_TRIP, { mode: "teaser" }); expect(tl.total).toBe(15); expect(tl.scenes.filter((s) => s.type === "route-3d")).toHaveLength(1); });
});
describe("3-source film: route map, real photos, street level; never a fake 360°", () => {
  it("no panorama scene is ever emitted, even when panoramas are supplied or missing", async () => {
    const withPan = await buildVideoTimeline({ ...SAMPLE_TRIP, assets: { ...SAMPLE_TRIP.assets, panoramas: ["https://upload.wikimedia.org/a.jpg"] } }, { mode: "full" }); const none = await buildVideoTimeline(tiny(), { mode: "full" });
    for (const tl of [withPan, none]) { expect(tl.scenes.some((x) => x.type === "panorama-360")).toBe(false); expect(tl.scenes.some((x) => x.media.sample)).toBe(false); }
  });
  it("adds a route-map frame and a street-level frame (both real, same-origin) only when they were fetched", async () => {
    const tl = await buildVideoTimeline(tiny(), { mode: "full", assets: { routeMap: "/api/routes?action=staticmap&flat=1&flng=2&tlat=3&tlng=4", streetPhoto: "/api/routes?action=img&u=x" } });
    const map = tl.scenes.find((x) => /THE ROUTE/.test(x.caption.kicker))!; const st = tl.scenes.find((x) => /STREET LEVEL/.test(x.caption.kicker))!;
    expect(map.media.real).toBe(true); expect(map.media.image).toMatch(/staticmap/); expect(map.caption.line).toMatch(/OpenStreetMap contributors · Powered by Geoapify/); expect(st.media.real).toBe(true); expect(st.caption.line).toMatch(/Mapillary/);
    const plain = await buildVideoTimeline(tiny(), { mode: "full" }); expect(plain.scenes.some((x) => /THE ROUTE|STREET LEVEL/.test(x.caption.kicker))).toBe(false);
    expect(tl.total).toBeGreaterThanOrEqual(120); for (const x of tl.scenes) expect(x.start).toBeGreaterThanOrEqual(0);
  });
  it("teaser stays exactly 15 s with the extra frames", async () => { const tl = await buildVideoTimeline(tiny(), { mode: "teaser", assets: { routeMap: "/m", streetPhoto: "/s" } }); expect(tl.total).toBe(TEASER_SECONDS); });
});
describe("film pictures are never blank", () => {
  it("failed or CORS-blocked images are replaced by a fallback photo, then an illustration", async () => {
    const tl = await buildVideoTimeline({ ...SAMPLE_TRIP, assets: { ...SAMPLE_TRIP.assets, photos: ["https://blocked.example/x.jpg"], panoramas: ["https://blocked.example/pano.jpg"] } }, { mode: "teaser" });
    const seen: { src: string; cors: string | null }[] = [];
    class FakeImg { crossOrigin: string | null = null; complete = false; naturalWidth = 0; onload: (() => void) | null = null; onerror: (() => void) | null = null; decoding = "";
      set src(v: string) { seen.push({ src: v, cors: this.crossOrigin }); setTimeout(() => { if (/blocked\.example/.test(v)) this.onerror?.(); else { this.complete = true; this.naturalWidth = 1600; this.onload?.(); } }, 0); } }
    vi.stubGlobal("Image", FakeImg); const A = await loadFilmAssets(tl, 500);
    expect(seen.every((x) => x.cors === "anonymous")).toBe(true); expect(seen.some((x) => SAFE_PHOTOS.includes(x.src))).toBe(true);
    for (const s of tl.scenes) if (s.media.image) { expect(A.images.get(s.media.image), s.media.image).toBeTruthy(); const pic = picOf(A, s.media.image, s.type === "panorama-360"); expect((pic as HTMLImageElement).naturalWidth || (pic as HTMLCanvasElement).width).toBeGreaterThan(0); }
  });
  it("when even the fallback fails an illustration is used (not null)", async () => {
    class Dead { crossOrigin: string | null = null; complete = false; naturalWidth = 0; onload: (() => void) | null = null; onerror: (() => void) | null = null; decoding = ""; set src(_: string) { setTimeout(() => this.onerror?.(), 0); } }
    vi.stubGlobal("Image", Dead); const tl = await buildVideoTimeline(SAMPLE_TRIP, { mode: "teaser" }); const A = await loadFilmAssets(tl, 500);
    expect([...A.images.values()].every((v) => !!v)).toBe(true); expect(picOf(A, "https://nope/x.jpg").width).toBeGreaterThan(100);
  });
});

/* ---- audio graph: one fixed theme (mp3 or synth), ducked under narration, routed to the recording destination ---- */
class Node_ { targets: Node_[] = []; gain = { value: 1, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }; frequency = { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }; buffer: unknown = null; loop = false; playbackRate = { value: 1 }; type = ""; started = 0; stream = { getAudioTracks: () => [{}] };
  connect(t: Node_) { this.targets.push(t); return t; } start() { this.started++; } stop() { /* */ } }
const reach = (from: Node_, to: Node_, seen = new Set<Node_>()): boolean => { if (from === to) return true; if (seen.has(from)) return false; seen.add(from); return from.targets.some((t) => reach(t, to, seen)); };
function fakeCtx() { const made: Node_[] = []; const mk = () => { const n = new Node_(); made.push(n); return n; }; const dest = new Node_(); const ctx = { state: "running", currentTime: 0, sampleRate: 44100, destination: new Node_(), resume: async () => undefined, close: async () => undefined, createGain: mk, createOscillator: mk, createBufferSource: mk, createBiquadFilter: mk, createMediaStreamDestination: () => dest, createBuffer: (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n), duration: n / 44100 }), decodeAudioData: vi.fn(async () => ({ duration: 16 })) }; return { ctx, dest, made }; }
describe("background music routing", () => {
  const setup = (themeOk: boolean) => { const f = fakeCtx(); vi.stubGlobal("AudioContext", function () { return f.ctx; }); vi.stubGlobal("fetch", vi.fn(async () => (themeOk ? new Response(new Uint8Array(8), { status: 200, headers: { "content-type": "audio/mpeg" } }) : new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })))); return f; };
  it("plays the fixed mp3 theme on a seamless loop and routes it into the recording destination", async () => {
    const f = setup(true); const a = new FilmAudio(); expect(await a.preloadTheme()).toBe(true); a.startMusic(); expect(a.musicSource).toBe("theme");
    const src = f.made.find((n) => n.loop)!; expect(src, "looping buffer source").toBeTruthy(); expect(src.started).toBe(1); expect(reach(src, f.dest), "theme → MediaStreamAudioDestinationNode").toBe(true); expect(reach(src, f.ctx.destination as unknown as Node_), "theme → speakers").toBe(true); a.close();
  });
  it("falls back to the built-in arpeggio + rhythm synth when the mp3 is missing, still routed to the recording", async () => {
    const f = setup(false); const a = new FilmAudio(); expect(await a.preloadTheme()).toBe(false); a.startMusic(); expect(a.musicSource).toBe("synth");
    const osc = f.made.filter((n) => n.type === "sine" || n.type === "triangle"); expect(osc.length).toBeGreaterThan(10); expect(osc.some((o) => reach(o, f.dest))).toBe(true); a.close();
  });
  it("ducks the music while narration plays, and muting the speakers never silences the recording", async () => {
    const f = setup(true); const a = new FilmAudio(); await a.preloadTheme(); a.startMusic(); const calls = (f.made.find((n) => n.loop)!.targets[0] as Node_).gain.setTargetAtTime; const before = calls.mock.calls.length;
    a.scheduleVoice({ duration: 3 } as AudioBuffer, 5); expect(calls.mock.calls.length).toBeGreaterThan(before); const vals = calls.mock.calls.map((c) => c[0] as number); expect(Math.min(...vals)).toBeLessThan(Math.max(...vals));
    a.setMuted(true); const master = f.made.find((n) => n.targets.includes(f.dest))!; expect(master, "master feeds the recording destination directly").toBeTruthy(); expect(reach(master, f.dest)).toBe(true); a.close();
  });
});

/* ---- API resilience ---- */
describe("reliability helpers", () => {
  it("validates Gemini JSON against its schema", () => {
    const sc = { type: "object", required: ["a", "b"], properties: { a: { type: "string" }, b: { type: "array", items: { type: "number" } } } };
    expect(matchesSchema({ a: "x", b: [1, 2] }, sc)).toBe(true); expect(matchesSchema({ a: "x" }, sc)).toBe(false); expect(matchesSchema({ a: 1, b: [] }, sc)).toBe(false); expect(matchesSchema({ a: "x", b: ["1"] }, sc)).toBe(false);
  });
  it("TtlCache shares one in-flight call, caches successes, never caches failures", async () => {
    const c = new TtlCache<number>(1000); let n = 0; const mk = async () => { n++; await new Promise((r) => setTimeout(r, 5)); return 7; };
    const [x, y] = await Promise.all([c.get("k", mk), c.get("k", mk)]); expect([x, y, n]).toEqual([7, 7, 1]); await c.get("k", mk); expect(n).toBe(1);
    let m = 0; await expect(c.get("bad", async () => { m++; throw new Error("x"); })).rejects.toThrow(); await expect(c.get("bad", async () => { m++; throw new Error("x"); })).rejects.toThrow(); expect(m).toBe(2);
  });
  it("Gemini: identical prompts cost one upstream call; 429 moves straight to the next model", async () => {
    process.env.GEMINI_API_KEY = "k"; geminiCache.clear(); const urls: string[] = []; let hits = 0;
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { urls.push(String(u)); hits++; if (hits <= 2) return new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429, headers: { "content-type": "application/json" } }); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"ok\":1}" }] } }] }), { status: 200, headers: { "content-type": "application/json" } }); }));
    const q = [{ role: "user" as const, parts: [{ text: "hi" }] }]; const [a, b] = await Promise.all([geminiGenerate(q, { json: true }), geminiGenerate(q, { json: true })]);
    expect(a.text).toBe("{\"ok\":1}"); expect(b.text).toBe(a.text); expect(hits).toBe(3); expect(urls[0]).toMatch(/gemini-3\.5-flash-lite/); expect(urls[2]).toMatch(/gemini-3\.8-flash/); await geminiGenerate(q, { json: true }); expect(hits).toBe(3); delete process.env.GEMINI_API_KEY;
  }, 15000);
  it("client media fetch is cached and de-duplicated, and falls back to non-empty samples on error", async () => {
    clearMediaCache(); const f = vi.fn(async () => new Response(JSON.stringify({ city: "Goa", panoramas: [{ url: "https://upload.wikimedia.org/p.jpg", title: "p", source: "wikimedia" }], photos: [], hotel_photos: [], sources: { panoramas: "wikimedia", photos: "catalog" }, note: "" }), { status: 200, headers: { "content-type": "application/json" } })); vi.stubGlobal("fetch", f);
    const [a, b] = await Promise.all([fetchMedia("Goa"), fetchMedia("Goa")]); await fetchMedia("goa"); expect(f).toHaveBeenCalledTimes(1); expect(a.photos.length).toBeGreaterThan(0); expect(b.panoramas[0].url).toMatch(/wikimedia/);
    clearMediaCache(); vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); })); const c = await fetchMedia("Nowhere"); expect(c.panoramas.length).toBeGreaterThan(0); expect(c.photos.length).toBeGreaterThan(0); expect(c.note).toMatch(/sample/i);
  });
});

/* ---------------- v3: story-first trailer narration, two voices, 360° exterior fallback, AR never dead ---------------- */
import { forbiddenInNarration, cleanNarration, offlineScript, clearScriptCache } from "../src/utils/videoDirector";
import { POST as ttsPOST, VOICES, clearTtsCache } from "../api/_lib/handlers/tts";
import { pickVoice, browserSpeak, PREFERRED_VOICES } from "../src/utils/audioMixer";
import { panoramaDataUrl, probeImage, illustration } from "../src/utils/filmRenderer";

const pricey: DirectorInput = { ...SAMPLE_TRIP, title: "Bengaluru weekend from ₹8,500, 12 Jan 2027", dates: "Fri 12 Jan 2027 – Sun 14 Jan 2027", hotel: { name: "Grand Residency · 2 king beds, deluxe room", area: "MG Road" },
  stops: SAMPLE_TRIP.stops.map((s, i) => ({ ...s, note: ["Entry ₹250 per person", "Opens 9:30 AM, closes 6 PM", "Book 3 days ahead, 2 hours inside", "Fare ₹40 by metro, 12 km away", "Rs. 1,200 for two"][i % 5], minutes: 90, time: "09:30 AM" })) };
describe("trailer narration is story-first: no prices, dates, times, durations or room/bed details", () => {
  for (const mode of ["teaser", "full"] as const) it(`${mode} (offline script)`, async () => {
    const tl = await buildVideoTimeline(pricey, { mode }); for (const s of tl.scenes) { expect(forbiddenInNarration(s.narration), `${s.id}: ${s.narration}`).toBe(false); expect(s.narration).not.toMatch(/[₹$€£]|\d{4}|\d:\d\d/); }
    expect(tl.script.opening).not.toMatch(/Bengaluru weekend from/); expect(tl.scenes.map((s) => s.narration).join(" ")).toMatch(/!/);
  });
  it("is lively: exclamations, second person, sensory wording, and a call to book at the end", async () => {
    const tl = await buildVideoTimeline(pricey, { mode: "full" }); const all = tl.scenes.map((s) => s.narration).join(" "); expect((all.match(/!/g) || []).length).toBeGreaterThan(8); expect(all).toMatch(/\byou(r)?\b/i);
    expect(tl.scenes.at(-1)!.narration).toMatch(/book/i); expect(new Set(tl.scenes.map((s) => s.narration)).size).toBeGreaterThan(tl.scenes.length * 0.7); // not the same line repeated
  });
  it("Gemini output that sneaks in prices / dates / beds is scrubbed sentence by sentence, with a lively fallback", async () => {
    clearScriptCache(); const bad = { opening: "Welcome, adventurers, to the trip of a lifetime! Rooms from ₹4,999 a night. Your trip starts on 12 January.", legs: "Check-in is at 2:00 PM, with 2 double beds waiting.", pano: "Spin around, three-sixty of pure magic!", ar: "Place a 3D model right where you stand!", stay: "Your deluxe room has a king bed.", closing: "Book now for just ₹1,000!", highlights: ["Only 500 rupees!", "Flavours that sing!"], stops: { st1: "Lalbagh blooms. Entry fee is ₹30. Stroll through a living garden!" } };
    const seen: string[] = []; const gen = vi.fn(async (b: { contents: { parts: { text: string }[] }[] }) => { seen.push(b.contents[0].parts[0].text); return { text: JSON.stringify(bad) }; });
    const tl = await buildVideoTimeline(pricey, { mode: "full", generate: gen as never }); expect(tl.script.source).toBe("ai");
    for (const s of tl.scenes) expect(forbiddenInNarration(s.narration), s.narration).toBe(false); expect(tl.scenes.find((s) => s.id === "s1")!.narration).toMatch(/Welcome, adventurers/); expect(tl.scenes.find((s) => /Lalbagh/.test(s.caption.title))!.narration).toMatch(/living garden/);
    const prompt = seen[0]; expect(prompt).not.toMatch(/₹|8,500|12 Jan|2027|\bking\b|deluxe|9:30|per person|\b250\b|Grand Residency/); expect(prompt).toMatch(/never mention prices/i); clearScriptCache();
  });
  it("cleanNarration + forbiddenInNarration catch the usual leaks and allow ordinary words", () => {
    for (const bad of ["Only ₹500!", "Just $20 a night", "On 5 March we leave", "Monday morning", "Leaves at 6:30 am", "About 2 hours of fun", "12 km away", "A king bed awaits", "Spacious room", "Check-in is easy", "Fares are low", "Great deal"]) expect(forbiddenInNarration(bad), bad).toBe(true);
    for (const ok of ["A single moment of calm!", "Walk through history and feel it come alive!", "Spin around in three-sixty!", "Mark your calendar for magic!"]) expect(forbiddenInNarration(ok), ok).toBe(false);
    expect(cleanNarration("Fun! Costs ₹50. More fun!", "x y z")).toBe("Fun! More fun!"); expect(cleanNarration("₹50.", "Fallback line here!")).toBe("Fallback line here!");
    expect(Object.values(offlineScript(pricey).stops).every((l) => !forbiddenInNarration(l))).toBe(true);
  });
});

describe("two voices: calm planner speech vs the exciting trailer narrator", () => {
  const wav = Buffer.concat([Buffer.alloc(44), Buffer.alloc(100)]).toString("base64");
  const hit = (okAt: (b: Record<string, unknown>) => boolean) => { const bodies: Record<string, unknown>[] = []; vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => { const b = JSON.parse(String(init?.body)); bodies.push(b); return okAt(b) ? new Response(JSON.stringify({ audios: [wav] }), { status: 200 }) : new Response(JSON.stringify({ error: "bad" }), { status: 400 }); })); return bodies; };
  const post = (b: unknown) => ttsPOST(new Request("http://x/api/speech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }));
  beforeEach(() => { process.env.SARVAM_API_KEY = "sv"; clearTtsCache(); });
  afterEach(() => { delete process.env.SARVAM_API_KEY; });
  it("planner (default) stays calm: shubh, no pace or pitch boost", async () => { const b = hit(() => true); const r = await post({ text: "Your train leaves early.", language: "en-IN" }); expect(r.status).toBe(200); expect(b[0]).toMatchObject({ speaker: VOICES.planner.speaker }); expect(b[0]).not.toHaveProperty("pace"); expect(b[0]).not.toHaveProperty("pitch"); });
  it("trailer is energetic: anushka at pace 1.1", async () => { const b = hit(() => true); const r = await post({ text: "Get ready!", language: "en-IN", style: "trailer" }); expect(r.status).toBe(200); expect(b[0]).toMatchObject({ speaker: "anushka", pace: 1.1 }); expect(VOICES.trailer.pitch).toBeGreaterThan(0); });
  it("when a model rejects a parameter it degrades gracefully: v3+pace → v2 with pitch → calm default", async () => {
    const b = hit((x) => x.model === "bulbul:v2"); const r = await post({ text: "Get ready!", language: "en-IN", style: "trailer" }); expect(r.status).toBe(200); const v2 = b.find((x) => x.model === "bulbul:v2")!; expect(v2).toMatchObject({ speaker: "anushka", pace: 1.1 }); expect(v2.pitch).toBeGreaterThan(0);
    clearTtsCache(); const c = hit((x) => x.speaker === "shubh"); expect((await post({ text: "Hello there!", language: "en-IN", style: "trailer" })).status).toBe(200); expect(c.at(-1)).toMatchObject({ speaker: "shubh" });
  });
  it("the two styles are cached separately", async () => { const b = hit(() => true); await post({ text: "Same words.", language: "en-IN" }); await post({ text: "Same words.", language: "en-IN", style: "trailer" }); expect(b.filter((x) => x.model).length).toBeGreaterThanOrEqual(2); expect(b.some((x) => x.speaker === "anushka")).toBe(true); });
  it("browser fallback: rate 1.12, pitch 1.15 and the warmest available voice for the trailer; calm for the planner", () => {
    const voices = [{ name: "Microsoft David", lang: "en-US" }, { name: "Samantha", lang: "en-US" }, { name: "Google UK English Female", lang: "en-GB" }];
    expect(pickVoice(voices)!.name).toBe("Google UK English Female"); expect(PREFERRED_VOICES[0]).toBe("Google US English"); expect(pickVoice([{ name: "Veena", lang: "en-IN" }, { name: "Rishi", lang: "en-IN" }])!.name).toBe("Rishi"); expect(pickVoice([{ name: "X", lang: "fr-FR" }, { name: "Y", lang: "en-GB" }])!.name).toBe("Y");
    const said: { rate: number; pitch: number; voice: unknown }[] = []; vi.stubGlobal("SpeechSynthesisUtterance", function (this: Record<string, unknown>, t: string) { this.text = t; });
    vi.stubGlobal("speechSynthesis", { getVoices: () => voices, speak: (u: { rate: number; pitch: number; voice: unknown }) => said.push(u), cancel: () => undefined });
    expect(browserSpeak("Go!", "en-IN", "trailer")).toBe(true); expect(browserSpeak("Details.", "en-IN", "planner")).toBe(true);
    expect(said[0].rate).toBe(1.12); expect(said[0].pitch).toBe(1.15); expect((said[0].voice as { name: string }).name).toBe("Google UK English Female"); expect(said[1].rate).toBeLessThan(1.05); expect(said[1].pitch).toBe(1);
  });
});

describe("360° always alive: exterior / surroundings fallback, never black", () => {
  it("the drawn surroundings panorama is 2:1 (equirectangular) and its URL helper never throws", () => { const c = illustration("Goa", true); expect(c.width / c.height).toBe(2); expect(() => panoramaDataUrl("Goa")).not.toThrow(); });
  it("probeImage demands crossOrigin anonymous + complete + naturalWidth > 0", async () => {
    const seen: (string | null)[] = []; class Ok { crossOrigin: string | null = null; complete = false; naturalWidth = 0; onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(u: string) { seen.push(this.crossOrigin); setTimeout(() => { if (/ok/.test(u)) { this.complete = true; this.naturalWidth = 4096; this.onload?.(); } else if (/zero/.test(u)) { this.complete = true; this.naturalWidth = 0; this.onload?.(); } else this.onerror?.(); }, 0); } }
    vi.stubGlobal("Image", Ok); expect(await probeImage("https://x/ok.jpg")).toBe(true); expect(await probeImage("https://x/zero.jpg")).toBe(false); expect(await probeImage("https://x/bad.jpg")).toBe(false); expect(seen.every((c) => c === "anonymous")).toBe(true);
  });
});

import { createRoot } from "react-dom/client"; import { act, createElement } from "react";
describe("Mobile AR never shows a dead screen", () => {
  it("falls back to a draggable 3D scene with guidance when model-viewer cannot load", async () => {
    vi.resetModules(); vi.doMock("@google/model-viewer", () => { throw new Error("no webgl"); }); const { default: AR } = await import("../src/components/ARTripViewer");
    const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await act(async () => { root.render(createElement(AR, { glb: "https://x/m.glb", title: "Test" })); await new Promise((r) => setTimeout(r, 50)); });
    expect(host.querySelector("[data-testid='ar-fallback']")).toBeTruthy(); expect(host.querySelector("[data-testid='ar-guide']")!.textContent).toMatch(/drag to rotate/i); await act(async () => root.unmount()); host.remove(); vi.doUnmock("@google/model-viewer");
  });
});

/* ---------------- v4: traveler ID rules + globe-to-map legs ---------------- */
import { DOMESTIC_ID_TYPES, idLabel, isInternationalDest, isInternationalTraveler, validateId, INTL_NOTE } from "../src/utils/travelerId";
import { ortho, arcAt } from "../src/utils/filmRenderer";
describe("traveler ID: flexible domestic, Passport Number for international", () => {
  it("domestic offers Passport, Driving Licence, Voter ID, Aadhaar; Aadhaar is not the only or default choice", () => { expect([...DOMESTIC_ID_TYPES]).toEqual(["Passport", "Driving Licence", "Voter ID", "Aadhaar"]); expect(idLabel(false, "Voter ID")).toBe("Voter ID number"); expect(idLabel(false)).toBe("ID number"); });
  it("detects international destinations, leaves Indian and unknown places domestic", () => {
    for (const d of ["Dubai, UAE", "Bangkok", "Bali, Indonesia", "Singapore", "Paris, France", "Colombo", "Kathmandu, Nepal", "Maldives"]) expect(isInternationalDest(d), d).toBe(true);
    for (const d of ["Goa", "Bengaluru, Karnataka", "Hampi", "Delhi", "Manali, Himachal Pradesh", "Ooty", "Some Village", "", "Paris, Texas, India"]) expect(isInternationalDest(d), d).toBe(false);
  });
  it("international trip or foreign national → Passport Number", () => { expect(idLabel(true)).toBe("Passport Number"); expect(isInternationalTraveler(true, "Indian")).toBe(true); expect(isInternationalTraveler(false, "Foreign national")).toBe(true); expect(isInternationalTraveler(false, "Indian")).toBe(false); expect(INTL_NOTE).toMatch(/passport/i); expect(INTL_NOTE).toMatch(/visa/i); });
  it("the ID is optional; a filled number is checked for its own type", () => {
    for (const t of ["", "Aadhaar", "Passport", "Driving Licence", "Voter ID"]) expect(validateId(t, "")).toBe("");
    expect(validateId("Aadhaar", "1234 5678 9012")).toBe(""); expect(validateId("Aadhaar", "123")).toMatch(/12 digits/); expect(validateId("Passport", "K1234567")).toBe(""); expect(validateId("Passport", "12")).toMatch(/passport/i);
    expect(validateId("Driving Licence", "KA01 20110012345")).toBe(""); expect(validateId("Voter ID", "ABC1234567")).toBe(""); expect(validateId("Voter ID", "A1")).toMatch(/voter/i);
    expect(validateId("Aadhaar", "K1234567", true)).toBe(""); expect(validateId("Aadhaar", "12", true)).toMatch(/passport/i); // international always validates as a passport
  });
});
describe("globe-to-map leg animation", () => {
  it("orthographic projection: centre point is the middle of the globe, far side is hidden", () => { const c = ortho(10, 80, 10, 80, 100, 500, 300); expect(c.x).toBeCloseTo(500); expect(c.y).toBeCloseTo(300); expect(c.vis).toBe(true); expect(ortho(10, -100, 10, 80, 100, 500, 300).vis).toBe(false); });
  it("great-circle arc runs from the start to the end", () => { const a = { lat: 16.5, lng: 80.6 }, b = { lat: 12.97, lng: 77.57 }; const s = arcAt(a, b, 0), e = arcAt(a, b, 1), m = arcAt(a, b, 0.5); expect(s.lat).toBeCloseTo(a.lat, 4); expect(e.lng).toBeCloseTo(b.lng, 4); expect(m.lat).toBeLessThan(a.lat); expect(m.lat).toBeGreaterThan(b.lat); });
  it("every travel leg of the full tour carries two endpoints so it can open on the globe", async () => { const tl = await buildVideoTimeline({ ...SAMPLE_TRIP, points: SAMPLE_ROUTE_POINTS }, { mode: "full" }); const legs = tl.scenes.filter((s) => s.media.leg); expect(legs.length).toBeGreaterThanOrEqual(3); expect(legs.every((l) => l.media.points!.length === 2 && l.duration >= 6)).toBe(true); });
});

/* ---------------- v5: genuine 360° chain, local AR models, Edge TTS, Commons origin=*, ffmpeg script ---------------- */
import { checkPanorama, MAX_PANO_W } from "../src/utils/filmRenderer";
import { commonsPhoto } from "../src/utils/mediaClient";
import { LOCAL_MODELS, modelFor } from "../src/data/sampleTripData";
import { setEdgeSynth } from "../api/_lib/edgeTts";
import { readFileSync, existsSync, statSync } from "node:fs";

const dims = (map: Record<string, [number, number]>) => { class I { crossOrigin: string | null = null; complete = false; naturalWidth = 0; naturalHeight = 0; onload: (() => void) | null = null; onerror: (() => void) | null = null;
  set src(u: string) { setTimeout(() => { const d = map[u]; if (!d) return this.onerror?.(); this.complete = true; [this.naturalWidth, this.naturalHeight] = d; this.onload?.(); }, 0); } } vi.stubGlobal("Image", I); };
describe("Pannellum only gets genuine equirectangular panoramas", () => {
  it("accepts width ≈ 2 × height, rejects flat photos and tiny images, and reports unreadable files", async () => {
    dims({ "u/pano": [4000, 2000], "u/flat": [1600, 1067], "u/tiny": [800, 400], "u/almost": [4096, 2100] });
    expect((await checkPanorama("u/pano")).ok).toBe(true); expect((await checkPanorama("u/flat")).ok).toBe(false); expect((await checkPanorama("u/tiny")).ok).toBe(false); expect((await checkPanorama("u/almost")).ok).toBe(true); expect((await checkPanorama("u/missing")).ok).toBe(false);
  });
  it("keeps WebGL-safe sizes: images wider than 4096 px are resampled, others pass through untouched", async () => {
    dims({ "u/huge": [8000, 4000], "u/ok": [4096, 2048] }); expect(MAX_PANO_W).toBe(4096); const ok = await checkPanorama("u/ok"); expect(ok.resized).toBe(false); expect(ok.url).toBe("u/ok");
    const toBlob = vi.fn((cb: (b: Blob | null) => void) => cb(new Blob(["x"]))); const ctx = { drawImage: vi.fn() }; const real = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((t: string) => { if (t !== "canvas") return real(t); return { width: 0, height: 0, getContext: () => ctx, toBlob } as unknown as HTMLCanvasElement; }) as typeof document.createElement); (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:resized";
    const big = await checkPanorama("u/huge"); expect(big).toMatchObject({ ok: true, resized: true, w: 4096, h: 2048, url: "blob:resized" }); expect(ctx.drawImage).toHaveBeenCalled(); vi.restoreAllMocks();
  });
  it("viewer: with no genuine panorama it shows ordinary photos labelled 'not a 360° capture' (never a fake ring), and the chain is property → outdoor (no sample panoramas of other places)", async () => {
    dims({ "https://x/flat.jpg": [1600, 1000], "https://x/p.jpg": [1200, 800] }); const { default: V } = await import("../src/components/Pannellum360Viewer");
    const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await act(async () => { root.render(createElement(V, { panoramas: [{ url: "https://x/flat.jpg", label: "flat", kind: "outdoor" }], photos: ["https://x/p.jpg"], title: "Ooty" })); });
    for (let n = 0; n < 30 && !host.querySelector("[data-testid='pano-photo-fallback']"); n++) await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); 
    expect(host.querySelector("[data-testid='pano-photo-fallback']")).toBeTruthy(); expect(host.textContent).toMatch(/not a 360° capture/); expect(host.querySelector("[data-testid='hotspot-pills']")).toBeNull(); await act(async () => root.unmount()); host.remove();
    const { toPanoItems } = await import("../src/utils/mediaClient"); const items = toPanoItems({ panoramas: [{ url: "https://upload.wikimedia.org/a.jpg", title: "A", source: "wikimedia" }, { url: "https://pannellum.org/images/alma.jpg", title: "S", source: "catalog" }], photos: [], hotel_photos: [], sources: { panoramas: "x", photos: "x" }, note: "" }, "https://tour/hotel.jpg");
    expect(items.map((x) => x.kind)).toEqual(["property", "outdoor"]);
  });
  it("the film treats a non-panorama as a photo: honest badge, no fake 360° sweep", async () => {
    const { loadFilmAssets } = await import("../src/utils/filmRenderer"); dims({ "https://x/flat.jpg": [1600, 1000] }); const tl = await buildVideoTimeline({ ...SAMPLE_TRIP, assets: { ...SAMPLE_TRIP.assets, panoramas: ["https://x/flat.jpg"] } }, { mode: "teaser" });
    const A = await loadFilmAssets(tl, 300); expect(A.panoOk!.has("https://x/flat.jpg")).toBe(false); expect([...A.images.values()].every((v) => !!v)).toBe(true);
  });
});
describe("AR models ship in public/ so they never 404", () => {
  it("every local model exists and is a binary glTF", () => { for (const m of LOCAL_MODELS) { const f = `public${m}`; expect(existsSync(f), f).toBe(true); expect(statSync(f).size).toBeGreaterThan(1000); expect(readFileSync(f).subarray(0, 4).toString("ascii")).toBe("glTF"); } expect(LOCAL_MODELS).toContain(modelFor("Nandi Hills")); expect(modelFor("Goa beach")).toMatch(/^\/models\//); });
  it("the energizing theme is in public/audio", () => { expect(statSync("public/audio/tripzy-energy-theme.mp3").size).toBeGreaterThan(50_000); });
});
describe("Edge TTS: free neural voice first for the trailer, then Sarvam, then the browser", () => {
  const mp3 = Buffer.alloc(900, 1); const post = (b: unknown) => ttsPOST(new Request("http://x/api/speech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }));
  beforeEach(() => { clearTtsCache(); delete process.env.SARVAM_API_KEY; delete process.env.TTS_PROVIDER; }); afterEach(() => { setEdgeSynth(null); delete process.env.SARVAM_API_KEY; delete process.env.TTS_PROVIDER; });
  it("serves the trailer from Edge with no key at all, with an energetic prosody", async () => {
    const seen: string[][] = []; setEdgeSynth(async (_t, voice, rate, pitch) => { seen.push([voice, rate, pitch]); return mp3; }); const r = await post({ text: "Get ready!", language: "en-IN", style: "trailer" }); const j = await r.json();
    expect(r.status).toBe(200); expect(j).toMatchObject({ mime: "audio/mpeg", provider: "edge" }); expect(Buffer.from(j.audio_base64, "base64").length).toBe(900); expect(seen[0][0]).toMatch(/Expressive|Aria/); expect(parseInt(seen[0][1])).toBeGreaterThan(5); expect(parseInt(seen[0][2])).toBeGreaterThan(0);
  });
  it("planner speech stays calm (default rate and pitch)", async () => { const seen: string[][] = []; setEdgeSynth(async (_t, v, rate, pitch) => { seen.push([v, rate, pitch]); return mp3; }); await post({ text: "Your train leaves early.", language: "en-IN" }); expect(seen[0].slice(1)).toEqual(["+0%", "+0Hz"]); });
  it("when Edge fails it falls through to Sarvam; when both fail the client gets a clean error to use the browser voice", async () => {
    process.env.SARVAM_API_KEY = "sv"; setEdgeSynth(async () => { throw new Error("blocked"); }); const wavB64 = Buffer.concat([Buffer.alloc(44), Buffer.alloc(100)]).toString("base64");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ audios: [wavB64] }), { status: 200 }))); const r = await post({ text: "Go!", language: "en-IN", style: "trailer" }); expect(r.status).toBe(200); expect((await r.json()).provider).toBe("sarvam");
    clearTtsCache(); vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 }))); const bad = await post({ text: "Go again!", language: "en-IN", style: "trailer" }); expect(bad.status).toBeGreaterThanOrEqual(500);
  });
  it("with Edge unavailable and no Sarvam key it answers 'provider pending' (501) so the client uses the browser voice", async () => { const r = await post({ text: "Hi there", language: "en-IN", style: "trailer" }); expect(r.status).toBe(501); });
});
describe("Commons straight from the browser, and the ffmpeg helper", () => {
  it("queries with origin=* (CORS-safe), an Api-User-Agent, and returns only a real photo", async () => {
    const urls: string[] = []; const hdrs: Record<string, string>[] = []; vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => { urls.push(String(u)); hdrs.push(init?.headers as Record<string, string>); return new Response(JSON.stringify({ query: { pages: { a: { index: 1, title: "File:Nandi map.jpg", imageinfo: [{ mime: "image/jpeg", width: 2000, height: 1200, thumburl: "https://upload.wikimedia.org/map.jpg" }] }, b: { index: 2, title: "File:Nandi Hills sunrise.jpg", imageinfo: [{ mime: "image/jpeg", width: 3000, height: 2000, thumburl: "https://upload.wikimedia.org/nandi.jpg" }] } } } }), { status: 200 }); }));
    const u = await commonsPhoto("Nandi Hills landmark India test1"); expect(u).toBe("https://upload.wikimedia.org/nandi.jpg"); expect(urls[0]).toContain("origin=*"); expect(hdrs[0]["Api-User-Agent"]).toMatch(/Tripzy/);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); })); expect(await commonsPhoto("Nowhere landmark India test2")).toBeNull();
  });
  it("ships the optional local ffmpeg stitcher and a quiet dev proxy", () => { expect(readFileSync("scripts/stitch-ffmpeg.mjs", "utf8")).toMatch(/libx264/); expect(JSON.parse(readFileSync("package.json", "utf8")).scripts["film:mp4"]).toMatch(/stitch-ffmpeg/); const v = readFileSync("vite.config.ts", "utf8"); expect(v).toMatch(/proxy\.on\("error"/); expect(v).toMatch(/provider_pending/); });
});

describe("Gemini cascade: five current models, fail fast, then offline", () => {
  const q = [{ role: "user" as const, parts: [{ text: "plan" }] }]; const okBody = JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"ok\":1}" }] } }] });
  beforeEach(() => { process.env.GEMINI_API_KEY = "k"; geminiCache.clear(); }); afterEach(() => { delete process.env.GEMINI_API_KEY; vi.useRealTimers(); });
  it("uses exactly the five requested ids in order and none of the retired ones", async () => {
    const { GEMINI_MODELS, MAX_OUTPUT_TOKENS, PER_MODEL_MS, TOTAL_MS } = await import("../api/_lib/gemini");
    expect(GEMINI_MODELS).toEqual(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-4-hydrogen"]);
    expect(GEMINI_MODELS.some((m) => /gemini-2\.0|3-pro-preview/.test(m))).toBe(false); expect(MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(1800); expect(MAX_OUTPUT_TOKENS).toBeLessThanOrEqual(2400);
    expect(PER_MODEL_MS).toBeGreaterThanOrEqual(5000); expect(PER_MODEL_MS).toBeLessThanOrEqual(6000); expect(TOTAL_MS).toBeLessThan(25_000);
  });
  it("503, 429 and 404 each move to the next model without retrying the same one; the winner and the token cap are used", async () => {
    const seen: { url: string; max: number }[] = []; const codes = [503, 429, 404]; let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (u: string, init: RequestInit) => { seen.push({ url: String(u), max: JSON.parse(String(init.body)).generationConfig.maxOutputTokens }); const c = codes[n++]; return c ? new Response(JSON.stringify({ error: { message: "x" } }), { status: c, headers: { "content-type": "application/json" } }) : new Response(okBody, { status: 200, headers: { "content-type": "application/json" } }); }));
    const r = await geminiGenerate(q, { json: true }); expect(r.model).toBe("gemini-3.6-flash"); expect(seen.map((x) => x.url.match(/models\/([^:]+)/)![1])).toEqual(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"]); expect(seen.every((x) => x.max === 2200)).toBe(true);
  });
  it("a hung model is abandoned after about 5.5 s and the next one answers", async () => {
    vi.useFakeTimers(); let n = 0;
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => { n++; if (n === 1) return new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))); return Promise.resolve(new Response(okBody, { status: 200, headers: { "content-type": "application/json" } })); }));
    const p = geminiGenerate(q, { json: true }); await vi.advanceTimersByTimeAsync(5_600); const r = await p; expect(r.model).toBe("gemini-3.1-flash-lite"); expect(n).toBe(2);
  });
  it("when all five fail the error surfaces within the 25 s browser limit so the app can use the offline planner", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "overloaded" } }), { status: 503, headers: { "content-type": "application/json" } })));
    const t = Date.now(); await expect(geminiGenerate(q, { json: true })).rejects.toMatchObject({ status: 503 }); expect((globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(5); expect(Date.now() - t).toBeLessThan(2000);
  });
  it("the browser waits 25 s for /api/plan", async () => { const { PLAN_TIMEOUT_MS } = await import("../src/services/api"); expect(PLAN_TIMEOUT_MS).toBe(25_000); const src = readFileSync("src/services/api.ts", "utf8"); expect(src.match(/timeoutMs: PLAN_TIMEOUT_MS/g)!.length).toBe(3); expect(src).not.toMatch(/58_000/); });
});

describe("stop media matching, globe cap and mode animations", () => {
  const trip = (): any => ({ ...SAMPLE_TRIP, stops: [{ id: "a", name: "Charminar", note: "Iconic monument", day: 1 }, { id: "b", name: "Lunch at Shadab", note: "Famous Hyderabadi Mutton Biryani", day: 1 }, { id: "c", name: "Laad Bazaar", day: 1 }], assets: { ...SAMPLE_TRIP.assets, photos: ["https://example.com/taj-mahal.jpg"] } });
  it("a stop never borrows a pool photo: no own photo → food category photo (dine) or a branded card (explore)", async () => {
    const tl = await buildVideoTimeline(trip(), { mode: "full" }); const st = (n: string) => tl.scenes.find((s) => s.type === "sightseeing" && s.caption.title === n)!;
    expect(st("Charminar").media.card).toBe(true); expect(st("Charminar").media.image).toBeUndefined(); expect(st("Laad Bazaar").media.card).toBe(true);
    expect(st("Lunch at Shadab").media.image).toMatch(/images\.unsplash\.com/); expect(st("Lunch at Shadab").media.image).not.toMatch(/taj/);
  });
  it("a stop's own resolved photo is used and marked real", async () => {
    const t = trip(); t.stops[0].photoUrl = "https://upload.wikimedia.org/x/Charminar.jpg"; const tl = await buildVideoTimeline(t, { mode: "full" }); const c = tl.scenes.find((s) => s.caption.title === "Charminar")!;
    expect(c.media.image).toBe(t.stops[0].photoUrl); expect(c.media.real).toBe(true);
  });
  it("the globe appears at most twice, only on long intercity legs; local hops and stop transfers never", async () => {
    const pts = [{ label: "Home · Bengaluru", lat: 12.97, lng: 77.59, mode: "home" }, { label: "Kempegowda Airport", lat: 13.2, lng: 77.7, mode: "cab" }, { label: "Hyderabad Airport", lat: 17.24, lng: 78.43, mode: "flight" }, { label: "Hotel Hyderabad", lat: 17.36, lng: 78.47, mode: "stay" }, { label: "Back", lat: 12.97, lng: 77.59, mode: "flight" }];
    const tl = await buildVideoTimeline({ ...trip(), points: pts }, { mode: "full" }); const legs = tl.scenes.filter((s) => s.media.leg);
    const g = legs.filter((l) => l.media.leg!.globe); expect(g.length).toBeGreaterThanOrEqual(1); expect(g.length).toBeLessThanOrEqual(2); expect(g.every((l) => l.media.leg!.mode === "flight" && (l.media.leg!.km ?? 999) >= 150)).toBe(true);
    expect(legs.filter((l) => l.media.leg!.mode === "cab").every((l) => !l.media.leg!.globe)).toBe(true);
  });
  it("wantsGlobe: flights yes, intercity train/bus only when long, cabs never", () => { expect(wantsGlobe("flight", 560)).toBe(true); expect(wantsGlobe("train", 700)).toBe(true); expect(wantsGlobe("bus", 40)).toBe(false); expect(wantsGlobe("cab", 900)).toBe(false); expect(MAX_GLOBES).toBe(2); });
});
describe("player stays link-free", () => {
  it("the trailer and immersive preview contain no external links or street-view buttons", async () => { const fs = await import("node:fs"); for (const f of ["src/components/AITripTrailer.tsx", "src/components/TripImmersivePreview.tsx"]) { const t = fs.readFileSync(f, "utf8"); expect(t, f).not.toMatch(/<a\s|href=|google\.com\/maps|streetView|map_action=pano|window\.open/); } });
  it("train and bus legs have their own renderer branches", async () => { const fs = await import("node:fs"); const t = fs.readFileSync("src/utils/filmRenderer.ts", "utf8"); expect(t).toMatch(/lg\.mode === "train"/); expect(t).toMatch(/lg\.mode === "bus"/); });
});
