import { handle, int, isoDate, json, readJson, text } from "./_lib/http.js";
import { buildPlan } from "./_lib/planBuild.js";
import type { PlanRequest, PlanResponse } from "../src/shared/types/tripPlan";

const LANGS = ["en-IN", "hi-IN", "kn-IN", "ta-IN", "te-IN"];

/** POST /api/plan — Gemini structured itinerary -> TripPlan. Live fares/hotels are attached when those providers are configured. */
export const POST = handle(async (req) => {
  const b = await readJson(req, 20_000);
  const body: PlanRequest = {
    prompt: text(b.prompt, "prompt", 1500, false),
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
