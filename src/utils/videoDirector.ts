/**
 * Autonomous Video Director. Turns a trip into a timeline of five kinds of scene and a spoken script, with no paid video generator:
 *   title · route-3d · panorama-360 · sightseeing · ar-3d
 * The script (opening line, one narration line per stop, closing call to action) is written by Gemini through /api/plan (task "generate"); if that is
 * unavailable the same structure is produced offline from the trip data, so the film always has a voice-over text.
 * Two cuts: "teaser" = exactly 15 s, "full" = 120 s or longer. Rendering is in filmRenderer.ts, sound in audioMixer.ts, export in filmExport.ts.
 */
import { isFoodStop } from "./stopMedia";
import type { TripPlan } from "../shared/types/tripPlan";

export type SceneType = "title" | "route-3d" | "panorama-360" | "sightseeing" | "ar-3d";
export const SCENE_TYPES: SceneType[] = ["title", "route-3d", "panorama-360", "sightseeing", "ar-3d"];
export type CutMode = "teaser" | "full";
export const TEASER_SECONDS = 15; export const FULL_MIN_SECONDS = 120;

export interface DirLeg { mode: string; label: string; detail?: string }
export interface DirPoint { label: string; mode?: string; lat?: number; lng?: number; query?: string; arrive?: string }
export interface DirStop { /** the stop's own picture, resolved for this exact landmark / dish (see stopMedia.ts) */ id: string; name: string; note?: string; minutes?: number; day?: number; time?: string; photoUrl?: string; videoClipUrl?: string }
export interface DirectorInput {
  title: string; origin: string; destination: string; dates?: string; travellers?: number;
  legs: DirLeg[]; stops: DirStop[]; points: DirPoint[];
  hotel?: { name: string; area?: string; photos?: string[]; panorama?: string };
  assets: { panoramas: string[]; photos: string[]; glb?: string; usdz?: string; hotelPhotos?: string[]; /** Geoapify route map (same-origin picture, cached on the server) */ routeMap?: string; /** nearest real street-level photo (Mapillary, same-origin copy) */ streetPhoto?: string };
}
/** One travel segment drawn as an animated map trace. km / mins are only set when both ends have coordinates (great-circle distance, typical speed for the mode), and are shown with "≈". */
export interface RouteLeg { mode: string; from: string; to: string; km?: number; mins?: number; /** open on the turning globe (long intercity legs only, at most MAX_GLOBES per film); otherwise the leg is a flat street / route map */ globe?: boolean }
/** The globe is a once-or-twice moment: only long-distance intercity journeys, never a local hop or a stop. */
export const MAX_GLOBES = 2; export const GLOBE_MIN_KM = 150;
export const wantsGlobe = (kind: string, km?: number) => kind === "flight" ? (km == null || km >= GLOBE_MIN_KM) : (kind === "train" || kind === "bus") && km != null && km >= GLOBE_MIN_KM;
export const haversineKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => { const r = Math.PI / 180; const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2; return 2 * 6371 * Math.asin(Math.sqrt(h)); };
export const legKind = (t: string): "train" | "flight" | "bus" | "cab" | "walk" | "stay" | "home" => (/flight|air|plane/i.test(t) ? "flight" : /train|rail|station|junction|express/i.test(t) ? "train" : /bus/i.test(t) ? "bus" : /walk/i.test(t) ? "walk" : /hotel|stay|resort/i.test(t) ? "stay" : /home|pickup/i.test(t) ? "home" : "cab");
export const roadFactor = (k: string) => (k === "flight" ? 1.05 : k === "train" ? 1.25 : 1.3);
export const speedKmh = (k: string) => (k === "flight" ? 650 : k === "train" ? 55 : k === "bus" ? 45 : k === "walk" ? 5 : 30);
export const fmtDur = (m: number) => (m >= 90 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, "0")} min` : `${Math.max(1, Math.round(m))} min`);
export interface Caption { kicker: string; title: string; line: string }
export interface Scene {
  id: string; type: SceneType; start: number; duration: number; narration: string; caption: Caption;
  /** image URLs for this scene (panorama = 2:1 equirectangular); videoClipUrl, when present, replaces the Ken Burns on a sightseeing scene */
  media: { image?: string; images?: string[]; videoClipUrl?: string; glb?: string; points?: DirPoint[]; yaw0?: number; leg?: RouteLeg; sample?: boolean; /** a real picture of this place (route map, street-level, hotel): never replaced by unrelated stock if it fails to load */ real?: boolean; /** no matching photo for this stop: the renderer draws a clean branded card instead of any other picture */ card?: boolean };
}
export interface Script { opening: string; closing: string; stops: Record<string, string>; legs: string; pano?: string; ar?: string; stay?: string; highlights?: string[]; source: "ai" | "offline" }
export interface Timeline { mode: CutMode; total: number; scenes: Scene[]; script: Script; title: string }

/* ------------------------------ script ------------------------------ */
const words = (s: string) => (s.trim() ? s.trim().split(/\s+/) : []);
/** Spoken seconds at ~2.6 words/s (a calm travel-film pace). */
export const speakSeconds = (s: string) => words(s).length / 2.6;
export const fitWords = (s: string, seconds: number) => { const max = Math.max(3, Math.floor((seconds - 0.6) * 2.6)); const w = words(s); return w.length <= max ? s.trim() : `${w.slice(0, max).join(" ").replace(/[,;:.-]+$/, "")}.`; };

const HIGHLIGHT_LINES = ["Slow mornings, great coffee and zero rush. Pure joy!", "Golden hours that make every photo look unreal!", "Flavours so good you will be dreaming about them for weeks!", "Wide open views that stop you in your tracks!", "Stories you will be telling for years to come!"];
/* ---- Trailer scriptwriter: story-first, high energy. Entirely separate from the calm planner voice. Narration NEVER carries prices, dates, times, durations, distances or room/bed details. ---- */
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const FORBID: RegExp[] = [
  /[₹$€£]|\b(?:rs|inr|usd|eur|rupees?|dollars?|euros?|bucks)\b|\b(?:price[ds]?|pricing|cost(?:s|ing)?|fares?|budget(?:s|ed)?|cheap(?:er|est)?|discounts?|offers?|deals?|per night|per person|per head|emi|taxes|inclusive of|save \d)\b/i,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH}|may)\\b|\\b(?:${MONTH}|may)\\s+\\d{1,2}\\b|\\b(?:${MONTH})\\b(?:\\s+20\\d{2})?|\\b20\\d{2}\\b|\\b\\d{1,4}[/-]\\d{1,2}[/-]\\d{1,4}\\b|\\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\\b`, "i"),
  /\b\d{1,2}[:.]\d{2}\s*(?:am|pm)?\b|\b\d{1,2}\s*(?:am|pm)\b/i,
  /\b\d+(?:\.\d+)?\s*(?:min(?:ute)?s?|hours?|hrs?|days?|nights?|km|kms|kilomet(?:er|re)s?|miles?|stars?)\b/i,
  /\b(?:beds?|bedrooms?|rooms?|(?:single|double|twin|king|queen)[- ]?(?:size|sized)?[- ]?(?:beds?|rooms?)|occupancy|check[- ]?(?:in|out)|sq\.?\s*ft|suites?)\b/i,
];
/** True when a narration line contains a price, date, clock time, duration / distance or room-and-bed detail. */
export const forbiddenInNarration = (t: string) => FORBID.some((r) => r.test(t));
/** Keeps only the clean sentences of `t`; falls back to `fallback` when nothing usable is left. */
export function cleanNarration(t: string, fallback: string): string {
  const keep = String(t || "").replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => x && !forbiddenInNarration(x));
  const out = keep.join(" ").replace(/\d+/g, (m) => (m === "360" ? "three-sixty" : m)).trim(); return words(out).length >= 3 ? out : fallback;
}
const pickN = <T,>(a: T[], i: number) => a[((i % a.length) + a.length) % a.length];
const VIBES: Record<string, string[]> = {
  beach: ["Salt air, golden light and the sound of the waves. Pure bliss!", "Toes in the sand, sunshine on your face. This is the holiday you dreamed of!"],
  water: ["Glide across glittering water and let every worry drift away!", "Calm, shimmering and impossibly beautiful. You will not want to leave!"],
  nature: ["Wide open views that make you stop, breathe and smile!", "Fresh air, green hills and a feeling of total freedom!"],
  heritage: ["Centuries of stories carved in stone. Prepare to be amazed!", "Walk through history and feel it come alive around you!"],
  food: ["Sizzling, spicy, absolutely irresistible. Come hungry!", "Every bite is a little celebration. Your taste buds will thank you!"],
  city: ["Colour, buzz and energy at every corner. You will love it!", "Lose yourself in the lively streets and discover something new at every turn!"],
};
export const vibeOf = (name: string) => { const t = name.toLowerCase(); return /beach|shore|coast|\bsea\b|bay\b/.test(t) ? "beach" : /lake|backwater|boat|river|dam\b|cruise/.test(t) ? "water" : /hill|trek|peak|point|falls|waterfall|forest|garden|park|valley|sunrise|sunset|cave|safari|sanctuary/.test(t) ? "nature" : /temple|fort|palace|ruin|museum|church|mosque|monument|tomb|heritage|gate|cathedral/.test(t) ? "heritage" : /cafe|café|restaurant|lunch|dinner|breakfast|biryani|thali|food|snack|market|dhaba|bakery|coffee/.test(t) ? "food" : "city"; };
const LEG_LINE: Record<string, string> = { train: "Hop on board and watch the countryside roll past your window!", flight: "Take off, and watch the whole world shrink beneath you!", bus: "Settle in, and let the road carry you towards the adventure!", cab: "A smooth ride, door to door, with nothing to worry about!", walk: "Lace up and stroll straight into the good stuff!", home: "It all begins the moment you step out of your front door!", stay: "And just like that, your home for the trip is waiting for you!" };

export function offlineScript(t: DirectorInput): Script {
  const dn = t.destination.split(",")[0].trim(); const stops: Record<string, string> = {};
  t.stops.forEach((s, i) => { const nm = s.name.split(",")[0].trim(); stops[s.id] = cleanNarration(`${i === 0 ? "First up," : i === t.stops.length - 1 ? "And the grand finale," : pickN(["Next,", "Then,", "Don't miss"], i)} ${nm}! ${pickN(VIBES[vibeOf(s.name)], i)}`, `${nm}! A moment you will never forget!`); });
  return {
    opening: `Get ready, because ${dn} is calling! Wild views, unforgettable flavours and moments you will be talking about for years. Let's go!`,
    legs: `Your adventure starts the second you step out the door. Every mile is planned, so all you have to do is enjoy the ride!`,
    pano: `Now spin all the way around and soak it in. A full three-sixty look at the world waiting for you in ${dn}!`,
    ar: `And you can even bring it home, placing a three-dimensional ${dn} right where you stand!`,
    stay: `And when the day winds down, a cosy place to rest, recharge and wake up ready to do it all again!`,
    highlights: HIGHLIGHT_LINES,
    stops, closing: `Your ${dn} story is just one tap away. Book it now, and let the adventure begin!`, source: "offline",
  };
}
type GenerateFn = (body: { purpose: "planner"; contents: { role: "user" | "model"; parts: { text: string }[] }[]; json?: boolean }) => Promise<{ text: string }>;
const scriptCache = new Map<string, { at: number; p: Promise<Script> }>();
export const clearScriptCache = () => scriptCache.clear();
/** Trailer script for a trip: cached 10 min and de-duplicated while in flight; 15 s timeout, then the offline trailer script. */
export function writeScript(t: DirectorInput, generate?: GenerateFn): Promise<Script> {
  if (!generate) return Promise.resolve(offlineScript(t));
  const key = JSON.stringify(["trailer-v2", t.destination, t.legs.map((l) => l.mode), t.stops.map((s) => [s.id, s.name])]); const hit = scriptCache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.p; const p = writeScriptUncached(t, generate); scriptCache.set(key, { at: Date.now(), p });
  void p.then((r) => { if (r.source !== "ai") scriptCache.delete(key); }); return p; // an offline result is not worth keeping: retry Gemini next time
}
async function writeScriptUncached(t: DirectorInput, generate: GenerateFn): Promise<Script> {
  const base = offlineScript(t); const dn = t.destination.split(",")[0].trim();
  // Only NAMES go to the model: no notes, prices, dates, times, hotel specs. Nothing it could read back verbatim.
  const prompt = `You are a world-class travel-trailer scriptwriter. Write the voice-over for a short, thrilling trailer film that makes people desperate to book this trip.
Style: high energy, vivid, sensory, second person ("you"), short punchy sentences, exclamation marks where they land. Sell the unforgettable views, the atmosphere, the food, the adventure and the feeling of discovery.
HARD RULES: never mention prices, money, budgets, fares or deals; never mention dates, months, weekdays, clock times, durations, distances or any numbers (say "three-sixty", never "360"); never mention rooms, beds, bed types, check-in or check-out or any booking details. Do not list facts; tell a story. No lines read like an itinerary.
Destination: ${dn}.\nTravel by: ${[...new Set(t.legs.map((l) => l.mode))].join(", ") || "train and cab"}.\nStops (use these names):\n${t.stops.slice(0, 10).map((s) => `- id ${s.id}: ${s.name.split(",")[0]}`).join("\n")}
Return ONLY JSON: {"opening":"<=28 words, a hook","legs":"<=22 words about the journey","pano":"<=22 words introducing a spinning full-circle view","ar":"<=22 words about placing a 3D model right where you stand","stay":"<=20 words about a cosy place to rest, no specs","closing":"<=24 words, a call to action to book now","highlights":["5 lines, <=14 words each, atmosphere and flavour"],"stops":{"<id>":"<=24 words each, vivid and specific to the place"}}`;
  try {
    const r = await Promise.race([generate({ purpose: "planner", contents: [{ role: "user", parts: [{ text: prompt }] }], json: true }), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("script timeout")), 15_000))]);
    const j = JSON.parse(String(r.text).replace(/^\s*```(?:json)?|```\s*$/g, "").trim()); const str = (x: unknown, d: string) => (typeof x === "string" && x.trim().length > 3 ? cleanNarration(x.trim().slice(0, 400), d) : d);
    const stops: Record<string, string> = {}; for (const s of t.stops) stops[s.id] = str(j?.stops?.[s.id], base.stops[s.id]);
    const hl = Array.isArray(j.highlights) ? j.highlights.map((x: unknown, i: number) => str(x, HIGHLIGHT_LINES[i % 5])).slice(0, 5) : HIGHLIGHT_LINES;
    return { opening: str(j.opening, base.opening), legs: str(j.legs, base.legs), pano: str(j.pano, base.pano!), ar: str(j.ar, base.ar!), stay: str(j.stay, base.stay!), highlights: hl.length ? hl : HIGHLIGHT_LINES, closing: str(j.closing, base.closing), stops, source: "ai" };
  } catch { return base; }
}

/* ------------------------------ timeline ------------------------------ */
const pick = <T,>(a: T[], i: number): T | undefined => (a.length ? a[((i % a.length) + a.length) % a.length] : undefined);
/** Equirectangular (2:1) fallbacks used when Commons has no panorama for the place. Generic scenery, flagged as a sample in the caption. */
export const FALLBACK_PANORAMAS = ["https://pannellum.org/images/alma.jpg", "https://pannellum.org/images/cerro-toco-0.jpg"];
const FALLBACK_PHOTO = "https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1600&q=80";

/** Pure sequencing: same input, script and mode always give the same timeline. */
export function sequenceScenes(t: DirectorInput, script: Script, mode: CutMode): Timeline {
  const dn = t.destination.split(",")[0]; const photos = t.assets.photos.length ? t.assets.photos : [FALLBACK_PHOTO]; const realPans = t.assets.panoramas.length > 0; const pans = realPans ? t.assets.panoramas : FALLBACK_PANORAMAS;
  /* A stop only ever shows ITS OWN picture (the Wikipedia/Commons photo resolved for this exact landmark or dish). Dine stops without one get a food-category photo; every other stop gets a branded card. Never a pool photo, so a Taj Mahal frame cannot land on a café. */
  const FOOD_CATEGORY = ["photo-1504674900247-0877df9cc836", "photo-1555939594-58d7cb561ad1", "photo-1414235077428-338989a2e8c0", "photo-1565299624946-b28f40a0ae38"].map((id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1600&q=80`);
  const stopMedia = (s: DirStop, i: number): { image?: string; real?: boolean; card?: boolean } => s.photoUrl ? { image: s.photoUrl, real: true } : isFoodStop(`${s.name} ${s.note || ""}`) ? { image: FOOD_CATEGORY[i % FOOD_CATEGORY.length] } : { card: true };
  const stopPhoto = (s: DirStop, i: number) => stopMedia(s, i).image;
  let globes = 0;
  type Draft = Omit<Scene, "start" | "id">; const d: Draft[] = [];
  const cap = (kicker: string, title: string, line: string): Caption => ({ kicker, title, line });
  const teaser = mode === "teaser";
  const first = t.stops[0]; const mid = t.stops[Math.floor(t.stops.length / 2)] || first;

  d.push({ type: "title", duration: teaser ? 2.5 : 7, narration: script.opening, caption: cap("TRIPZY TRAILER", t.title, `${t.origin.split(",")[0]} → ${dn}`), media: { image: photos[0], images: photos.slice(0, 3) } });
  if (t.assets.routeMap) d.push({ type: "sightseeing", duration: teaser ? 2.5 : 8, narration: script.legs, caption: cap("THE ROUTE", `${t.origin.split(",")[0]} → ${dn}`, "Map © OpenStreetMap contributors · Powered by Geoapify"), media: { image: t.assets.routeMap, real: true } });
  d.push({ type: "route-3d", duration: teaser ? 3 : 16, narration: script.legs, caption: cap("DOOR TO DOOR", t.points.map((p) => p.label.split(",")[0]).slice(0, 4).join(" → ") || `${t.origin} → ${dn}`, t.legs.map((l) => l.mode).slice(0, 3).join(" · ") || "Home, station, stay"), media: { points: t.points } });
  /* The film never fakes a 360°: a real street-level photo of the place (Mapillary) is shown as an ordinary, unwarped picture. With none, the scene is simply left out. */
  if (t.assets.streetPhoto) d.push({ type: "sightseeing", duration: teaser ? 3 : 9, narration: script.pano || `And here is what the streets of ${dn} actually look like.`, caption: cap("STREET LEVEL", dn, "Real street-level imagery via Mapillary"), media: { image: t.assets.streetPhoto, real: true } });
  // one animated map trace per travel segment (full tour): Home → Boarding Station → Destination Station → Hotel
  const legScene = (a: DirPoint, b: DirPoint, i: number, narr?: string): Draft => { const kind = legKind(`${b.mode || ""} ${b.label}`); const ok = a.lat != null && a.lng != null && b.lat != null && b.lng != null; const km = ok ? Math.round(haversineKm({ lat: a.lat!, lng: a.lng! }, { lat: b.lat!, lng: b.lng! }) * roadFactor(kind) * 10) / 10 : undefined; const mins = km != null ? km / speedKmh(kind) * 60 + (kind === "flight" ? 90 : 0) : undefined; const A1 = a.label.split("·").pop()!.trim().split(",")[0], B1 = b.label.split("·").pop()!.trim().split(",")[0];
    return { type: "route-3d", duration: 8, narration: LEG_LINE[kind] || LEG_LINE.cab, caption: cap(`TRAVEL · LEG ${i + 1}`, `${A1} → ${B1}`, km != null ? `≈ ${Math.round(km)} km · ≈ ${fmtDur(mins!)} by ${kind === "cab" ? "cab" : kind}` : `By ${kind === "cab" ? "cab" : kind}`), media: { points: [a, b], leg: { mode: kind, from: A1, to: B1, km, mins, ...(globes < MAX_GLOBES && wantsGlobe(kind, km) ? (globes++, { globe: true }) : {}) } } }; };
  if (!teaser) { const pp = t.points.length >= 2 ? t.points : [{ label: t.origin }, { label: t.destination }]; for (let i = 0; i < Math.min(4, pp.length - 1); i++) d.push(legScene(pp[i], pp[i + 1], i, undefined)); }
  const stopScene = (s: DirStop, i: number, dur: number): Draft => ({ type: "sightseeing", duration: dur, narration: script.stops[s.id] || `${s.name}.`, caption: cap(`${s.day ? `DAY ${s.day}` : "SIGHTSEEING"}${s.time ? ` · ${s.time}` : ""}`, s.name, s.note || (s.minutes ? `${s.minutes} min` : "")), media: { ...stopMedia(s, i), videoClipUrl: s.videoClipUrl } });
  if (teaser) { if (first) d.push(stopScene(first, 0, 3)); else d.push({ type: "sightseeing", duration: 3, narration: `Sights worth the journey.`, caption: cap("SIGHTSEEING", dn, ""), media: { image: photos[0] } }); }
  else {
    t.stops.slice(0, 10).forEach((s, i) => { if (i > 0 && i <= 3) d.push({ type: "route-3d", duration: 6, narration: cleanNarration(`Then a quick hop over to ${s.name.split(",")[0]}, and the next little adventure begins!`, "Then a quick hop, and the next adventure begins!"), caption: cap("TRANSFER", `${t.stops[i - 1].name.split(",")[0]} → ${s.name.split(",")[0]}`, "Local cab or auto between stops"), media: { points: [{ label: t.stops[i - 1].name }, { label: s.name }], leg: { mode: "cab", from: t.stops[i - 1].name.split(",")[0], to: s.name.split(",")[0] } } }); d.push(stopScene(s, i, 9)); if (i === 2 && realPans && pans.length > 1) d.push({ type: "panorama-360", duration: 12, narration: `And a second 360 degree view of ${dn}, from a different vantage point.`, caption: cap("360° VR VIEW", dn, "Another vantage point"), media: { image: pans[1], yaw0: 120 } }); });
    if (t.hotel) d.push({ type: "sightseeing", duration: 9, narration: script.stay || "And when the day winds down, a cosy place to rest and recharge!", caption: cap("YOUR STAY", t.hotel.name, t.hotel.area || ""), media: { image: pick(t.hotel.photos?.length ? t.hotel.photos : t.assets.hotelPhotos || [], 0) || photos[3 % photos.length], real: !!(t.hotel.photos?.length || t.assets.hotelPhotos?.length) } });
  }
  d.push({ type: "ar-3d", duration: teaser ? 3 : 10, narration: script.ar || "And you can even bring it home in three dimensions!", caption: cap("3D · AR", `${dn} in 3D`, "Open on a phone to place it in your space"), media: { glb: t.assets.glb, image: photos[0] } });
  d.push({ type: "title", duration: teaser ? 1.5 : 8, narration: script.closing, caption: cap("SEE YOU THERE", "Your trip is ready", "Confirm below and Tripzy takes care of the rest"), media: { image: photos[0], images: photos.slice(0, 3) } });

  // keep every spoken line inside its scene
  d.forEach((x) => { x.narration = cleanNarration(x.narration, "Get ready for something unforgettable!"); x.narration = fitWords(x.narration, x.duration); });
  let total = d.reduce((n, x) => n + x.duration, 0);
  if (teaser) { const k = TEASER_SECONDS / total; d.forEach((x) => { x.duration = Math.round(x.duration * k * 100) / 100; }); const diff = Math.round((TEASER_SECONDS - d.reduce((n, x) => n + x.duration, 0)) * 100) / 100; d[d.length - 2].duration = Math.round((d[d.length - 2].duration + diff) * 100) / 100; }
  else {
    // 2-minute padding: first add "Highlights" scenes from the photo pool (never repeating the same picture back to back), then stretch evenly if still short
    let n = 0; while (d.reduce((a, x) => a + x.duration, 0) < FULL_MIN_SECONDS - 8 && n < 24) { const k = d.length - 1; const src = photos[(n + 4) % photos.length]; d.splice(k, 0, { type: "sightseeing", duration: 8, narration: (script.highlights?.length ? script.highlights : HIGHLIGHT_LINES)[n % (script.highlights?.length || 5)], caption: cap("HIGHLIGHTS", dn, ["Slow mornings", "Golden hours", "Local flavours", "Wide open views", "Stories to bring home"][n % 5]), media: { image: src } }); n++; }
    total = d.reduce((a, x) => a + x.duration, 0); if (total < FULL_MIN_SECONDS) { const k = FULL_MIN_SECONDS / total; d.forEach((x) => { x.duration = Math.ceil(x.duration * k * 100) / 100; }); }
  }
  d.forEach((x) => { x.narration = cleanNarration(x.narration, "Get ready for something unforgettable!"); x.narration = fitWords(x.narration, x.duration); }); // every scene is voiced, from 0:00 to the last second
  let at = 0; const scenes: Scene[] = d.map((x, i) => { const sc: Scene = { ...x, id: `s${i + 1}`, start: Math.round(at * 100) / 100 }; at += x.duration; return sc; });
  return { mode, total: Math.round(at * 100) / 100, scenes, script, title: t.title };
}

/** The Director: writes the script (Gemini via /api/plan, offline fallback) then sequences the scenes. */
export async function buildVideoTimeline(input: DirectorInput | TripPlan, opts: { mode?: CutMode; generate?: GenerateFn; assets?: Partial<DirectorInput["assets"]> } = {}): Promise<Timeline> {
  const t = isTripPlan(input) ? fromTripPlan(input, opts.assets) : { ...input, assets: { ...input.assets, ...opts.assets } };
  const script = await writeScript(t, opts.generate); return sequenceScenes(t, script, opts.mode ?? "full");
}

/* ------------------------------ adapters ------------------------------ */
export const isTripPlan = (x: unknown): x is TripPlan => !!x && typeof x === "object" && Array.isArray((x as TripPlan).steps) && !!(x as TripPlan).destination;
export function fromTripPlan(p: TripPlan, assets: Partial<DirectorInput["assets"]> = {}): DirectorInput {
  const legs: DirLeg[] = []; const stops: DirStop[] = []; const points: DirPoint[] = [{ label: p.origin.label, mode: "home", lat: p.origin.coords?.lat, lng: p.origin.coords?.lng }];
  let hotel: DirectorInput["hotel"]; let sPhoto: string[] = [];
  for (const s of p.steps as any[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (s.type === "transit") { legs.push({ mode: s.mode, label: `${s.from.label} → ${s.to.label}`, detail: s.operator }); points.push({ label: s.to.label, mode: s.mode, lat: s.to.coords?.lat, lng: s.to.coords?.lng }); }
    else if (s.type === "hotel_checkin") { hotel = { name: s.hotel_name, area: s.area, photos: (s.photos || []).map((x: any) => x.url) }; points.push({ label: s.hotel_name, mode: "stay" }); sPhoto = hotel.photos || []; }
    else if (s.type === "sightseeing" || s.type === "dining") stops.push({ id: String(s.id || `st${stops.length + 1}`), name: String(s.title || s.name || "Stop"), note: s.subtitle || s.note || s.description, minutes: s.duration_min, photoUrl: s.photo_url, videoClipUrl: s.video_clip_url });
  }
  return { title: p.title, origin: p.origin.label, destination: p.destination.label, dates: `${p.start_iso?.slice(0, 10)} – ${p.end_iso?.slice(0, 10)}`, travellers: p.travellers, legs, stops, points, hotel, assets: { panoramas: [], photos: [], hotelPhotos: sPhoto, ...assets } };
}
