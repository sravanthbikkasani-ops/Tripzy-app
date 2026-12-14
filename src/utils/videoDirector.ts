/**
 * Autonomous Video Director. Turns a trip into a timeline of five kinds of scene and a spoken script, with no paid video generator:
 *   title · route-3d · panorama-360 · sightseeing · ar-3d
 * The script (opening line, one narration line per stop, closing call to action) is written by Gemini through /api/plan (task "generate"); if that is
 * unavailable the same structure is produced offline from the trip data, so the film always has a voice-over text.
 * Two cuts: "teaser" = exactly 15 s, "full" = 120 s or longer. Rendering is in filmRenderer.ts, sound in audioMixer.ts, export in filmExport.ts.
 */
import type { TripPlan } from "../shared/types/tripPlan";

export type SceneType = "title" | "route-3d" | "panorama-360" | "sightseeing" | "ar-3d";
export const SCENE_TYPES: SceneType[] = ["title", "route-3d", "panorama-360", "sightseeing", "ar-3d"];
export type CutMode = "teaser" | "full";
export const TEASER_SECONDS = 15; export const FULL_MIN_SECONDS = 120;

export interface DirLeg { mode: string; label: string; detail?: string }
export interface DirPoint { label: string; mode?: string; lat?: number; lng?: number; query?: string; arrive?: string }
export interface DirStop { id: string; name: string; note?: string; minutes?: number; day?: number; time?: string; photoUrl?: string; videoClipUrl?: string }
export interface DirectorInput {
  title: string; origin: string; destination: string; dates?: string; travellers?: number;
  legs: DirLeg[]; stops: DirStop[]; points: DirPoint[];
  hotel?: { name: string; area?: string; photos?: string[] };
  assets: { panoramas: string[]; photos: string[]; glb?: string; usdz?: string; hotelPhotos?: string[] };
}
export interface Caption { kicker: string; title: string; line: string }
export interface Scene {
  id: string; type: SceneType; start: number; duration: number; narration: string; caption: Caption;
  /** image URLs for this scene (panorama = 2:1 equirectangular); videoClipUrl, when present, replaces the Ken Burns on a sightseeing scene */
  media: { image?: string; images?: string[]; videoClipUrl?: string; glb?: string; points?: DirPoint[]; yaw0?: number };
}
export interface Script { opening: string; closing: string; stops: Record<string, string>; legs: string; source: "ai" | "offline" }
export interface Timeline { mode: CutMode; total: number; scenes: Scene[]; script: Script; title: string }

/* ------------------------------ script ------------------------------ */
const words = (s: string) => (s.trim() ? s.trim().split(/\s+/) : []);
/** Spoken seconds at ~2.6 words/s (a calm travel-film pace). */
export const speakSeconds = (s: string) => words(s).length / 2.6;
export const fitWords = (s: string, seconds: number) => { const max = Math.max(3, Math.floor((seconds - 0.6) * 2.6)); const w = words(s); return w.length <= max ? s.trim() : `${w.slice(0, max).join(" ").replace(/[,;:.-]+$/, "")}.`; };

export function offlineScript(t: DirectorInput): Script {
  const dn = t.destination.split(",")[0]; const on = t.origin.split(",")[0];
  const stops: Record<string, string> = {};
  t.stops.forEach((s, i) => { stops[s.id] = `${i === 0 ? "First," : i === t.stops.length - 1 ? "And finally," : "Next,"} ${s.name}${s.note ? `. ${s.note.replace(/\.$/, "")}` : ""}${s.minutes ? `, about ${s.minutes >= 60 ? `${Math.round((s.minutes / 60) * 10) / 10} hours` : `${s.minutes} minutes`} to enjoy it` : ""}.`; });
  const modes = [...new Set(t.legs.map((l) => l.mode.toLowerCase()))].slice(0, 3);
  return {
    opening: `${t.title}. ${t.travellers && t.travellers > 1 ? `${t.travellers} travellers, ` : ""}one journey from ${on} to ${dn}${t.dates ? `, ${t.dates}` : ""}.`,
    legs: `Door to door, we take care of the whole way${modes.length ? ` by ${modes.join(", then ")}` : ""}, from your home to ${t.hotel?.name || `your stay in ${dn}`}.`,
    stops, closing: `That is your ${dn} trip, planned end to end. Confirm below and Tripzy will take care of the rest.`, source: "offline",
  };
}
type GenerateFn = (body: { purpose: "planner"; contents: { role: "user" | "model"; parts: { text: string }[] }[]; json?: boolean }) => Promise<{ text: string }>;
export async function writeScript(t: DirectorInput, generate?: GenerateFn): Promise<Script> {
  const base = offlineScript(t); if (!generate) return base;
  const prompt = `You are the voice-over writer for a 2-minute travel film. Write in warm, vivid, factual English (no hype, no invented facts, no prices).\nTrip: ${t.title}. From ${t.origin} to ${t.destination}. ${t.dates || ""} Travellers: ${t.travellers || 1}.\nLegs: ${t.legs.map((l) => `${l.mode}: ${l.label}`).join("; ") || "n/a"}.\nHotel: ${t.hotel?.name || "n/a"}.\nStops (id: name - note):\n${t.stops.map((s) => `${s.id}: ${s.name}${s.note ? ` - ${s.note}` : ""}`).join("\n")}\nReturn ONLY JSON: {"opening": string (<=28 words), "legs": string (<=30 words), "closing": string (<=24 words), "stops": { "<id>": string (<=26 words) }}.`;
  try {
    const r = await generate({ purpose: "planner", contents: [{ role: "user", parts: [{ text: prompt }] }], json: true });
    const j = JSON.parse(String(r.text).replace(/^```(?:json)?|```$/g, "").trim()); const str = (x: unknown, d: string) => (typeof x === "string" && x.trim().length > 3 ? x.trim().slice(0, 400) : d);
    const stops: Record<string, string> = {}; for (const s of t.stops) stops[s.id] = str(j?.stops?.[s.id], base.stops[s.id]);
    return { opening: str(j.opening, base.opening), legs: str(j.legs, base.legs), closing: str(j.closing, base.closing), stops, source: "ai" };
  } catch { return base; }
}

/* ------------------------------ timeline ------------------------------ */
const pick = <T,>(a: T[], i: number): T | undefined => (a.length ? a[((i % a.length) + a.length) % a.length] : undefined);
const FALLBACK_PHOTO = "https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1600&q=80";

/** Pure sequencing: same input, script and mode always give the same timeline. */
export function sequenceScenes(t: DirectorInput, script: Script, mode: CutMode): Timeline {
  const dn = t.destination.split(",")[0]; const photos = t.assets.photos.length ? t.assets.photos : [FALLBACK_PHOTO]; const pans = t.assets.panoramas;
  const stopPhoto = (s: DirStop, i: number) => s.photoUrl || pick(photos, i + 1)!;
  type Draft = Omit<Scene, "start" | "id">; const d: Draft[] = [];
  const cap = (kicker: string, title: string, line: string): Caption => ({ kicker, title, line });
  const teaser = mode === "teaser";
  const first = t.stops[0]; const mid = t.stops[Math.floor(t.stops.length / 2)] || first;

  d.push({ type: "title", duration: teaser ? 2.5 : 7, narration: script.opening, caption: cap("TRIPZY TRAILER", t.title, `${t.origin.split(",")[0]} → ${dn}${t.dates ? ` · ${t.dates}` : ""}`), media: { image: photos[0], images: photos.slice(0, 3) } });
  d.push({ type: "route-3d", duration: teaser ? 3 : 16, narration: script.legs, caption: cap("DOOR TO DOOR", t.points.map((p) => p.label.split(",")[0]).slice(0, 4).join(" → ") || `${t.origin} → ${dn}`, t.legs.map((l) => l.mode).slice(0, 3).join(" · ") || "Home, station, stay"), media: { points: t.points, image: photos[1 % photos.length] } });
  if (pans.length) d.push({ type: "panorama-360", duration: teaser ? 3 : 14, narration: `Look around ${dn}.`, caption: cap("360° VIEW", dn, "Drag to look around on the next tab"), media: { image: pans[0], yaw0: 0 } });
  else d.push({ type: "panorama-360", duration: teaser ? 3 : 14, narration: `Look around ${dn}.`, caption: cap("360° VIEW", dn, "Panorama not available for this place yet"), media: { image: photos[2 % photos.length], yaw0: 0 } });
  const stopScene = (s: DirStop, i: number, dur: number): Draft => ({ type: "sightseeing", duration: dur, narration: script.stops[s.id] || `${s.name}.`, caption: cap(`${s.day ? `DAY ${s.day}` : "SIGHTSEEING"}${s.time ? ` · ${s.time}` : ""}`, s.name, s.note || (s.minutes ? `${s.minutes} min` : "")), media: { image: stopPhoto(s, i), videoClipUrl: s.videoClipUrl } });
  if (teaser) { if (first) d.push(stopScene(first, 0, 3)); else d.push({ type: "sightseeing", duration: 3, narration: `Sights worth the journey.`, caption: cap("SIGHTSEEING", dn, ""), media: { image: photos[0] } }); }
  else {
    t.stops.slice(0, 10).forEach((s, i) => { d.push(stopScene(s, i, 9)); if (i === 2 && pans.length > 1) d.push({ type: "panorama-360", duration: 12, narration: `A different view of ${dn}.`, caption: cap("360° VIEW", dn, "Another vantage point"), media: { image: pans[1], yaw0: 120 } }); });
    if (t.hotel) d.push({ type: "sightseeing", duration: 9, narration: `Then home for the night: ${t.hotel.name}${t.hotel.area ? `, in ${t.hotel.area}` : ""}.`, caption: cap("YOUR STAY", t.hotel.name, t.hotel.area || ""), media: { image: pick(t.hotel.photos || t.assets.hotelPhotos || [], 0) || photos[3 % photos.length] } });
  }
  d.push({ type: "ar-3d", duration: teaser ? 3 : 10, narration: `On your phone, place a 3D model in your own room.`, caption: cap("3D · AR", `${dn} in 3D`, "Open on a phone to place it in your space"), media: { glb: t.assets.glb, image: (mid ? stopPhoto(mid, 3) : photos[0]) } });
  d.push({ type: "title", duration: teaser ? 1.5 : 8, narration: script.closing, caption: cap("SEE YOU THERE", "Your trip is ready", "Confirm below and Tripzy takes care of the rest"), media: { image: photos[0], images: photos.slice(0, 3) } });

  // keep every spoken line inside its scene
  d.forEach((x) => { x.narration = fitWords(x.narration, x.duration); });
  let total = d.reduce((n, x) => n + x.duration, 0);
  if (teaser) { const k = TEASER_SECONDS / total; d.forEach((x) => { x.duration = Math.round(x.duration * k * 100) / 100; }); const diff = Math.round((TEASER_SECONDS - d.reduce((n, x) => n + x.duration, 0)) * 100) / 100; d[d.length - 2].duration = Math.round((d[d.length - 2].duration + diff) * 100) / 100; }
  else {
    // 2-minute padding: first add "Highlights" scenes from the photo pool (never repeating the same picture back to back), then stretch evenly if still short
    let n = 0; while (d.reduce((a, x) => a + x.duration, 0) < FULL_MIN_SECONDS - 8 && n < 24) { const k = d.length - 1; const src = photos[(n + 4) % photos.length]; d.splice(k, 0, { type: "sightseeing", duration: 8, narration: "", caption: cap("HIGHLIGHTS", dn, ["Slow mornings", "Golden hours", "Local flavours", "Wide open views", "Stories to bring home"][n % 5]), media: { image: src } }); n++; }
    total = d.reduce((a, x) => a + x.duration, 0); if (total < FULL_MIN_SECONDS) { const k = FULL_MIN_SECONDS / total; d.forEach((x) => { x.duration = Math.ceil(x.duration * k * 100) / 100; }); }
  }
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
