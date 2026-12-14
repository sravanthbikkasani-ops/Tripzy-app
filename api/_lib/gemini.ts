import { HttpError, requireEnv, upstream, upstreamStatus } from "./http.js";
import { TtlCache, hashKey } from "./cache.js";

/**
 * Tried in order; the first that answers wins. A 404 means Google has retired that model id, so the next one is tried (cheap and fast).
 * "Gemini request failed (404)" on the preview deployment was this list going stale: gemini-2.0-flash was shut down on 1 Jun 2026 and
 * gemini-3-flash-preview was superseded. Ids below follow https://ai.google.dev/gemini-api/docs/deprecations; edit here when Google retires one.
 */
export const GEMINI_MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"];
const PER_CALL_MS = 25_000, TOTAL_MS = 52_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
export function geminiGenerate(contents: GeminiContent[], opts: { json?: boolean; schema?: object; system?: string } = {}): Promise<{ text: string; model: string }> {
  return geminiCache.get(hashKey({ contents, opts }), () => geminiCall(contents, opts));
}
async function geminiCall(contents: GeminiContent[], opts: { json?: boolean; schema?: object; system?: string } = {}): Promise<{ text: string; model: string }> {
  const [key] = requireEnv("Gemini planner", "GEMINI_API_KEY");
  const t0 = Date.now(); let last: unknown;
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() - t0 > TOTAL_MS) throw formatGeminiError(last ?? new HttpError(504, "Gemini took too long to answer. Please try again."));
      try {
        const d = await upstream("Gemini", `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            ...(opts.system ? { systemInstruction: { parts: [{ text: opts.system }] } } : {}), contents,
            generationConfig: { ...(opts.json || opts.schema ? { responseMimeType: "application/json" } : {}), ...(opts.schema ? { responseSchema: opts.schema } : {}), temperature: 0.4, maxOutputTokens: 8192 },
          }),
        }, PER_CALL_MS);
        const text = (d?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
        if (!text) { last = new HttpError(502, "Gemini returned an empty answer."); break; }
        return { text, model };
      } catch (e) {
        last = e; const st = upstreamStatus(e);
        if (st === 400 || st === 401 || st === 403) throw formatGeminiError(e, st);
        if (st === 429 || (st !== undefined && st >= 500) || st === undefined) { if (attempt === 0) { await sleep(600 + Math.floor(Math.random() * 300) + (st === 429 ? 600 : 0)); continue; } /* short backoff: ~0.6-0.9 s, ~1.2-1.5 s after a 429 */ }
        break; // 404 / exhausted retries: next model
      }
    }
  }
  throw formatGeminiError(last);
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
