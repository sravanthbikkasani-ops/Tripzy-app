import { HttpError, handle, int, isoDate, json, readJson, text } from "./_lib/http.js";
import { geminiGenerate, type GeminiContent } from "./_lib/gemini.js";
import { buildPlan } from "./_lib/planBuild.js";
import { disrupt, parseDisruptRequest } from "./_lib/disrupt.js";
import type { GenerateResponse, PlanRequest, PlanResponse } from "../src/shared/types/tripPlan";

const LANGS = ["en-IN", "hi-IN", "kn-IN", "ta-IN", "te-IN"];

const PURPOSES = ["planner", "agent", "stays", "transport", "briefing"];
const MAX_CHARS = 40_000;

/** task:"generate" — the in-app planner, agent chips, stay and transport suggestions all call Gemini through here, so GEMINI_API_KEY stays on the server. */
async function generate(b: Record<string, unknown>, req: Request): Promise<Response> {
  // Block other websites from spending our Gemini quota from a visitor's browser (curl can still call it: add Vercel Firewall rate limits).
  const site = req.headers.get("sec-fetch-site"); if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "This endpoint can only be used from the Tripzy app.");
  if (!PURPOSES.includes(String(b.purpose))) throw new HttpError(400, `purpose must be one of ${PURPOSES.join(", ")}.`);
  const raw = b.contents; if (!Array.isArray(raw) || raw.length < 1 || raw.length > 24) throw new HttpError(400, "contents must be 1-24 messages.");
  let chars = 0;
  const contents: GeminiContent[] = raw.map((m: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!m || (m.role !== "user" && m.role !== "model") || !Array.isArray(m.parts) || m.parts.length < 1 || m.parts.length > 4) throw new HttpError(400, "Each message needs a role (user/model) and 1-4 text parts.");
    return { role: m.role, parts: m.parts.map((p: any) => { if (typeof p?.text !== "string") throw new HttpError(400, "Parts must be text."); chars += p.text.length; return { text: p.text }; }) }; // eslint-disable-line @typescript-eslint/no-explicit-any
  });
  if (chars > MAX_CHARS) throw new HttpError(413, "That request is too long for the planner.");
  const { text: out, model } = await geminiGenerate(contents, { json: b.json === true, fast: b.purpose === "briefing" });
  return json({ text: out, model } satisfies GenerateResponse);
}

/** POST /api/plan — (default) Gemini structured itinerary -> TripPlan; (task:"generate") server-side Gemini proxy. Live fares/hotels are attached when those providers are configured. */
export const POST = handle(async (req) => {
  const b = await readJson(req, 120_000);
  if (b.task === "generate") return generate(b, req);
  if (b.mode === "disrupt") { const site = req.headers.get("sec-fetch-site"); if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "This endpoint can only be used from the Tripzy app."); return json(await disrupt(parseDisruptRequest(b))); }
  const body: PlanRequest = {
    prompt: text(b.prompt, "prompt", 20_000, false),
    language: LANGS.includes(String(b.language)) ? (b.language as PlanRequest["language"]) : undefined,
    origin: text(b.origin, "origin", 80, false) || undefined, destination: text(b.destination, "destination", 80, false) || undefined,
    start_date: b.start_date ? isoDate(b.start_date, "start_date") : undefined,
    nights: b.nights !== undefined ? int(b.nights, "nights", 1, 14) : undefined, travellers: b.travellers !== undefined ? int(b.travellers, "travellers", 1, 20) : undefined,
    budget: b.budget !== undefined ? int(b.budget, "budget", 0, 10_000_000) : undefined,
  };
  if (!body.prompt && !body.destination) return json({ message: "Tell me where you want to go." }, 400);
  const plan = await buildPlan(body);
  return json({ plan } satisfies PlanResponse);
});
