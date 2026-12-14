import { HttpError, requireEnv, upstream, upstreamStatus } from "./http.js";

/** Same model order the in-app planner always used; the first that answers wins. Edit here when Google retires a model. */
export const GEMINI_MODELS = ["gemini-3-flash-preview", "gemini-2.5-flash-lite", "gemini-2.0-flash"];
const PER_CALL_MS = 25_000, TOTAL_MS = 52_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface GeminiContent { role: "user" | "model"; parts: { text: string }[] }

/** Turns an upstream failure into an HttpError whose MESSAGE carries Google's own explanation (shown to the user). */
function describe(e: unknown): HttpError {
  if (!(e instanceof HttpError)) return new HttpError(502, "Gemini could not produce an answer right now.");
  const st = upstreamStatus(e); const body = (e as { upstreamBody?: any }).upstreamBody; // eslint-disable-line @typescript-eslint/no-explicit-any
  const detail = String(body?.error?.message ?? (typeof body === "string" ? body : "")).replace(/\s+/g, " ").slice(0, 160);
  if (!st) return e; // timeout etc.: already has a clear message
  const out = st === 429 ? 429 : st >= 500 ? 503 : 502;
  return new HttpError(out, `Gemini ${st}${detail ? `: ${detail}` : ""}`);
}

/**
 * One Gemini call with model fallback. 429/5xx get one short retry per model (the old browser code retried 503s too);
 * 400/401/403 stop immediately (another model won't fix a bad request or a bad key); 404 (retired model) moves on.
 */
export async function geminiGenerate(contents: GeminiContent[], opts: { json?: boolean; schema?: object; system?: string } = {}): Promise<{ text: string; model: string }> {
  const [key] = requireEnv("Gemini planner", "GEMINI_API_KEY");
  const t0 = Date.now(); let last: unknown;
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() - t0 > TOTAL_MS) throw describe(last ?? new HttpError(504, "Gemini took too long to answer. Please try again."));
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
        if (st === 400 || st === 401 || st === 403) throw describe(e);
        if (st === 429 || (st !== undefined && st >= 500) || st === undefined) { if (attempt === 0) { await sleep(700); continue; } }
        break; // 404 / exhausted retries: next model
      }
    }
  }
  throw describe(last);
}

/** Structured JSON helper used by the Studio TripPlan builder. */
export async function geminiJson(system: string, user: string, schema: object): Promise<{ data: any; model: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { text, model } = await geminiGenerate([{ role: "user", parts: [{ text: user }] }], { schema, system });
  try { return { data: JSON.parse(text), model }; } catch { throw new HttpError(502, "Gemini returned malformed JSON. Please try again."); }
}
