import { HttpError, clamp } from "./http.js";
import { geminiJson } from "./gemini.js";

/** POST /api/plan {mode:"disrupt"}: context-aware recovery when a service is delayed or cancelled. Gemini proposes, this file validates, and a deterministic fallback answers if Gemini can't. */
export interface DisruptRequest {
  kind: "delayed" | "cancelled"; delay_min?: number; service?: { mode?: string; name?: string; from?: string; to?: string; departure_iso?: string; arrival_iso?: string };
  itinerary?: { time?: string; title: string }[]; stay?: string; budget_inr?: number; fare_paid_inr?: number; now_iso?: string;
}
export interface DisruptOption { title: string; detail: string; extra_inr: number; kind: "next_service" | "later_service" | "cab" | "stay" | "other"; estimate: true }
export interface DisruptResponse { summary: string; options: DisruptOption[]; steps: string[]; source: "gemini" | "offline"; model?: string; disclaimer: string }

const KINDS = ["next_service", "later_service", "cab", "stay", "other"];
export const DISRUPT_SYSTEM = `You are Tripzy's disruption-recovery agent for travellers in India. A booked intercity service is delayed or cancelled. Return ONLY JSON matching the schema.
Think like an operations lead: protect the rest of the trip. Rules:
- Offer 2-4 concrete options, best first: (1) the next realistic service on the same route (same fare class, extra cost 0 or small), (2) a later same-day or next-morning alternative, (3) a door-to-door private cab if the distance is reasonable, (4) only if the new arrival is very late, extend or shift the first night's stay.
- extra_inr is the ESTIMATED fare difference versus the original ticket in whole rupees (0 if none). Never state a PNR, seat, platform, exact fare or exact timetable: you do not have live data. Say "usually", "around" and "to be confirmed by Tripzy ops".
- Respect the traveller's budget: prefer options that keep the extra cost small relative to the fare paid.
- "steps" are the downstream consequences: what moves on the traveller's day because of the new arrival (cab pickup, hotel check-in, the first planned stops). Skip or move stops that would fall outside opening hours (temples close mid-day, museums and forts ~17:00, markets late evening), keep neighbourhoods together, and never schedule anything before arrival + 90 minutes.
- Be calm and concrete. No invented place names.`;
const SCHEMA = { type: "OBJECT", properties: { summary: { type: "STRING" }, options: { type: "ARRAY", items: { type: "OBJECT", properties: { title: { type: "STRING" }, detail: { type: "STRING" }, extra_inr: { type: "INTEGER" }, kind: { type: "STRING", enum: KINDS } }, required: ["title", "detail", "extra_inr", "kind"] } }, steps: { type: "ARRAY", items: { type: "STRING" } } }, required: ["summary", "options", "steps"] };

const s = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export function parseDisruptRequest(b: Record<string, unknown>): DisruptRequest {
  const kind = b.kind === "cancelled" ? "cancelled" : b.kind === "delayed" ? "delayed" : null; if (!kind) throw new HttpError(400, 'kind must be "delayed" or "cancelled".');
  const sv = (b.service && typeof b.service === "object" ? b.service : {}) as Record<string, unknown>; const it = Array.isArray(b.itinerary) ? b.itinerary.slice(0, 12) : [];
  const num = (v: unknown, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? clamp(n, lo, hi) : undefined; };
  return { kind, delay_min: num(b.delay_min, 0, 1440), service: { mode: s(sv.mode, 20), name: s(sv.name, 80), from: s(sv.from, 80), to: s(sv.to, 80), departure_iso: s(sv.departure_iso, 40), arrival_iso: s(sv.arrival_iso, 40) },
    itinerary: it.map((x) => ({ time: s((x as Record<string, unknown>)?.time, 20), title: s((x as Record<string, unknown>)?.title, 80) })).filter((x) => x.title), stay: s(b.stay, 80), budget_inr: num(b.budget_inr, 0, 10_000_000), fare_paid_inr: num(b.fare_paid_inr, 0, 1_000_000), now_iso: s(b.now_iso, 40) };
}
const DISCLAIMER = "Suggestions, not bookings. Fares and timings are estimates; Tripzy ops confirms everything before it is booked.";
const prompt = (r: DisruptRequest) => [
  `Situation: the ${r.service?.mode || "intercity"} service${r.service?.name ? ` "${r.service.name}"` : ""}${r.service?.from ? ` from ${r.service.from}` : ""}${r.service?.to ? ` to ${r.service.to}` : ""} is ${r.kind}${r.kind === "delayed" && r.delay_min ? ` by about ${r.delay_min} minutes` : ""}.`,
  r.service?.departure_iso ? `Original departure: ${r.service.departure_iso}` : "", r.service?.arrival_iso ? `Original arrival: ${r.service.arrival_iso}` : "", r.now_iso ? `Now: ${r.now_iso}` : "",
  r.fare_paid_inr ? `Fare paid: INR ${r.fare_paid_inr}` : "", r.budget_inr ? `Total trip budget: INR ${r.budget_inr}` : "", r.stay ? `Stay: ${r.stay}` : "",
  r.itinerary?.length ? `Planned stops:\n${r.itinerary.map((x) => `- ${x.time ? x.time + " " : ""}${x.title}`).join("\n")}` : "",
].filter(Boolean).join("\n");

/** Checks and cleans whatever the model returned. Returns null if it can't be used. */
export function validateDisrupt(d: any, r: DisruptRequest): Omit<DisruptResponse, "source" | "model" | "disclaimer"> | null { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!d || typeof d !== "object" || !Array.isArray(d.options)) return null; const seen = new Set<string>(); const cap = Math.max(5000, Math.round((r.fare_paid_inr || 2000) * 4));
  let options: DisruptOption[] = d.options.map((o: any) => ({ title: s(o?.title, 80), detail: s(o?.detail, 180), extra_inr: clamp(Math.round(Number(o?.extra_inr) || 0), 0, Math.min(50_000, cap)), kind: (KINDS.includes(o?.kind) ? o.kind : "other") as DisruptOption["kind"], estimate: true as const })) // eslint-disable-line @typescript-eslint/no-explicit-any
    .filter((o: DisruptOption) => o.title.length >= 4 && o.detail.length >= 4 && !/\b(PNR|seat\s*\d|platform\s*\d)/i.test(`${o.title} ${o.detail}`) && !seen.has(o.title.toLowerCase()) && (seen.add(o.title.toLowerCase()), true)).slice(0, 4);
  if (!options.length) return null;
  const cheapest = Math.min(...options.map((o) => o.extra_inr)); // best first: a same-route next service stays on top unless it costs a lot more than the cheapest option
  options = [...options].sort((a, b) => (a.kind === "next_service" && a.extra_inr <= cheapest + 500 ? 0 : 1) - (b.kind === "next_service" && b.extra_inr <= cheapest + 500 ? 0 : 1) || a.extra_inr - b.extra_inr);
  const steps: string[] = (Array.isArray(d.steps) ? d.steps : []).map((x: unknown) => s(x, 140)).filter((x: string) => x.length > 3).slice(0, 6);
  return { summary: s(d.summary, 220) || `Your service is ${r.kind}. Here are the best ways to keep your trip on track.`, options, steps: steps.length >= 2 ? steps : fallbackSteps(r) };
}
function fallbackSteps(r: DisruptRequest): string[] {
  const late = r.kind === "delayed" && r.delay_min ? `${r.delay_min >= 60 ? Math.round((r.delay_min / 60) * 10) / 10 + " h" : r.delay_min + " min"}` : "";
  const base = (r.itinerary ?? []).slice(0, 3).map((x) => `${x.title}: ${late ? `pushed back about ${late}` : "re-timed after your new arrival"}`);
  return [...base, "Cab pickup and hotel check-in are re-timed by Tripzy ops once your new service is confirmed"].slice(0, 5);
}
/** Deterministic answer when Gemini is unavailable. Fares are percentage-of-fare estimates and say so. */
export function offlineDisrupt(r: DisruptRequest): DisruptResponse {
  const mode = (r.service?.mode || "").toLowerCase(); const fare = r.fare_paid_inr || 0; const flight = /flight|air/.test(mode); const noun = flight ? "flight" : /bus/.test(mode) ? "bus" : /train|rail/.test(mode) ? "train" : "service";
  const options: DisruptOption[] = [
    { title: `Next available ${noun}`, detail: `Usually the next departure on this route, same class. Tripzy ops confirms seats before booking.`, extra_inr: flight ? Math.round(Math.max(1500, fare * 0.25) / 50) * 50 : 0, kind: "next_service", estimate: true },
    { title: "Evening departure", detail: "A later same-day option if the next one is full. Fare difference is an estimate.", extra_inr: Math.round(Math.max(flight ? 1200 : 600, fare * 0.12) / 50) * 50, kind: "later_service", estimate: true },
    { title: "Private cab, door to door", detail: "Leaves from your doorstep, no tickets needed. Price is an estimate until the route is confirmed.", extra_inr: flight ? 0 : 2400, kind: "cab", estimate: true },
  ];
  if (flight) options.pop(); // no door-to-door cab alternative for a flight
  return { summary: r.kind === "cancelled" ? "Your service was cancelled. Pick a replacement or ask for a refund." : `Your service is delayed${r.delay_min ? ` by about ${r.delay_min} minutes` : ""}. You can wait it out or switch.`, options, steps: fallbackSteps(r), source: "offline", disclaimer: DISCLAIMER };
}
export async function disrupt(r: DisruptRequest): Promise<DisruptResponse> {
  try {
    const { data, model } = await geminiJson(DISRUPT_SYSTEM, prompt(r), SCHEMA); const v = validateDisrupt(data, r);
    if (v) return { ...v, source: "gemini", model, disclaimer: DISCLAIMER };
  } catch (e) { if (e instanceof HttpError && (e.status === 401 || e.status === 403)) { /* key problem: still answer offline */ } }
  return offlineDisrupt(r);
}
