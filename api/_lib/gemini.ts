import { HttpError, requireEnv, upstream, upstreamStatus } from "./http.js";
import { TtlCache, hashKey } from "./cache.js";

/**
 * Fallback cascade, fastest / most spare capacity first. A model that answers 503 (overloaded), 429 (rate limit), 404 (not available), any other 5xx,
 * an empty answer, or no answer within PER_MODEL_MS is skipped at once and the next one is tried; only when all five fail does the caller fall back to the offline planner.
 * Retired ids (gemini-2.0-flash, gemini-2.0-flash-lite, gemini-3-pro-preview) must not be added back. Edit this list when Google retires or adds a model.
 */
export const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-4-hydrogen"];
/** Tight per-attempt timeout so a stalled model fails fast. 5 x 5.5 s plus pauses stays under TOTAL_MS, which stays under the browser's 25 s limit. */
export const PER_MODEL_MS = 5_500, TOTAL_MS = 23_000, MAX_OUTPUT_TOKENS = 2_200;
/** The AI concierge briefing must finish inside Vercel's 10 s function limit: the two fastest models only, 900 tokens, and one hard 8.5 s deadline for the whole call. */
export const FAST = { totalMs: 8_500, maxTokens: 900, models: 2 } as const;
export interface GeminiOpts { json?: boolean; schema?: object; system?: string; fast?: boolean }

export interface GeminiContent { role: "user" | "model"; parts: { text: string }[] }

/** Turns an upstream failure into an HttpError whose MESSAGE carries Google's own explanation (shown to the user). */
export function formatGeminiError(e: unknown, st?: number): HttpError {
  if (!(e instanceof HttpError)) return new HttpError(502, "Gemini could not produce an answer right now.");
  st = st ?? upstreamStatus(e); const body = (e as { upstreamBody?: any }).upstreamBody; // eslint-disable-line @typescript-eslint/no-explicit-any
  const detail = String(body?.error?.message ?? (typeof body === "string" ? body : "")).replace(/\s+/g, " ").slice(0, 160);
  if (!st) return e; // timeout etc.: already has a clear message
  const out = st === 429 ? 429 : st >= 500 ? 503 : 502; // 400/401/403/404 surface as 502 so the client shows Google's own reason, never "provider pending"
  return new HttpError(out, `Gemini ${st}${detail ? `: ${detail}` : ""}`);
}

/**
 * One Gemini call with model fallback. 429/5xx get one short retry per model (the old browser code retried 503s too);
 * 400/401/403 stop immediately (another model won't fix a bad request or a bad key); 404 (retired model) moves on.
 */
export const geminiCache = new TtlCache<{ text: string; model: string }>(5 * 60_000, 60);
/** Cached (5 min) and de-duplicated: the same prompt asked twice, or at once, costs one Gemini call. */
export function geminiGenerate(contents: GeminiContent[], opts: GeminiOpts = {}): Promise<{ text: string; model: string }> {
  return geminiCache.get(hashKey({ contents, opts }), () => geminiCall(contents, opts));
}
async function geminiCall(contents: GeminiContent[], opts: GeminiOpts = {}): Promise<{ text: string; model: string }> {
  const [key] = requireEnv("Gemini planner", "GEMINI_API_KEY");
  const t0 = Date.now(); let last: unknown; const tried: string[] = [];
  const total = opts.fast ? FAST.totalMs : TOTAL_MS; const maxTokens = opts.fast ? FAST.maxTokens : MAX_OUTPUT_TOKENS;
  for (const model of opts.fast ? GEMINI_MODELS.slice(0, FAST.models) : GEMINI_MODELS) {
    const left = total - (Date.now() - t0); if (left < 1500) break; // not enough time for a useful attempt: answer now so the browser still gets a clean error
    try {
      const d = await upstream("Gemini", `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          ...(opts.system ? { systemInstruction: { parts: [{ text: opts.system }] } } : {}), contents,
          generationConfig: { ...(opts.json || opts.schema ? { responseMimeType: "application/json" } : {}), ...(opts.schema ? { responseSchema: opts.schema } : {}), temperature: 0.4, maxOutputTokens: maxTokens },
        }),
      }, Math.min(opts.fast ? left : PER_MODEL_MS, left)); // fast: the first model may use the whole 8.5 s deadline (an AbortController inside upstream() cuts the fetch there)
      const text = (d?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
      if (!text) { last = new HttpError(502, "Gemini returned an empty answer."); tried.push(`${model}:empty`); continue; }
      console.info(`[tripzy] Gemini answered with ${model} in ${Date.now() - t0} ms${tried.length ? ` (skipped ${tried.join(", ")})` : ""}`);
      return { text, model };
    } catch (e) {
      last = e; const st = upstreamStatus(e); tried.push(`${model}:${st ?? "timeout"}`);
      if (st === 401 || st === 403) throw formatGeminiError(e, st); // a bad key fails every model the same way
      // 503 / 429 / 404 / other 5xx / timeout / 400 for this model: go straight to the next one
    }
  }
  console.warn(`[tripzy] Gemini cascade exhausted (${tried.join(", ") || "no time left"}); the app will use its offline planner`);
  throw formatGeminiError(last ?? new HttpError(504, "Gemini took too long to answer. Please try again."));
}

/** Minimal JSON-schema check (type / required / properties / items / enum) so a well-formed but wrong-shaped answer is rejected instead of rendered. */
export function matchesSchema(v: any, schema: any): boolean { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!schema || typeof schema !== "object") return true; const t = String(schema.type ?? "").toLowerCase();
  if (schema.enum && !schema.enum.includes(v)) return false;
  if (t === "object") { if (!v || typeof v !== "object" || Array.isArray(v)) return false; for (const k of schema.required ?? []) if (!(k in v) || v[k] == null) return false; for (const [k, sub] of Object.entries(schema.properties ?? {})) if (k in v && v[k] != null && !matchesSchema(v[k], sub)) return false; return true; }
  if (t === "array") return Array.isArray(v) && (!schema.items || v.every((x: unknown) => matchesSchema(x, schema.items)));
  if (t === "string") return typeof v === "string"; if (t === "number" || t === "integer") return typeof v === "number" && Number.isFinite(v); if (t === "boolean") return typeof v === "boolean"; return true;
}
/** Structured JSON helper used by the Studio TripPlan builder. */
export async function geminiJson(system: string, user: string, schema: object): Promise<{ data: any; model: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text, model } = await geminiGenerate([{ role: "user", parts: [{ text: attempt ? `${user}\n\nReturn ONLY valid JSON that matches the schema exactly.` : user }] }], { schema, system });
    try { const data = JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, "")); if (matchesSchema(data, schema)) return { data, model }; } catch { /* retry once */ }
  }
  throw new HttpError(502, "Gemini returned JSON that does not match the expected shape. Please try again.");
}
