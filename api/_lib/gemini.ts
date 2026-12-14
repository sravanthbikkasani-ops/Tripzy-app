import { HttpError, requireEnv, upstream, upstreamStatus } from "./http.js";

/** Same model order the in-app planner already uses; the first that answers wins. Edit here when Google retires a model. */
export const GEMINI_MODELS = ["gemini-3-flash-preview", "gemini-2.5-flash-lite", "gemini-2.0-flash"];

export interface GeminiContent {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

function formatGeminiError(e: unknown, st?: number): string {
  const body = (e as { upstreamBody?: unknown } | null)?.upstreamBody;
  let detail = "";
  if (body && typeof body === "object") {
    const errObj = (body as { error?: { message?: unknown } }).error;
    if (errObj && typeof errObj.message === "string") {
      detail = errObj.message;
    } else if (typeof (body as { message?: unknown }).message === "string") {
      detail = (body as { message: string }).message;
    }
  }
  const base = e instanceof Error && e.message ? e.message : "Gemini request failed.";
  if (detail && !base.includes(detail)) {
    return st !== undefined ? `Gemini ${st}: ${detail}` : detail;
  }
  if (st !== undefined && !base.includes(String(st))) {
    return `Gemini ${st}: ${base}`;
  }
  return base;
}

export async function geminiJson(system: string, user: string, schema: object): Promise<{ data: any; model: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const [key] = requireEnv("Gemini planner", "GEMINI_API_KEY");
  let last: unknown;
  for (const model of GEMINI_MODELS) {
    try {
      const d = await upstream(
        "Gemini",
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.4, maxOutputTokens: 8192 },
          }),
        },
        45_000,
      );
      const txt = (d?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
      if (!txt) throw new HttpError(502, "Gemini returned an empty answer.");
      return { data: JSON.parse(txt), model };
    } catch (e) {
      last = e;
      const st = upstreamStatus(e);
      if (st === 400 || st === 401 || st === 403) break;
      continue;
    }
  }
  if (last instanceof HttpError) throw last;
  throw new HttpError(502, "Gemini could not produce a plan right now. Please try again.");
}

export async function geminiGenerate(
  contents: GeminiContent[],
  opts: { json?: boolean } = {},
): Promise<{ text: string; model: string }> {
  const [key] = requireEnv("Gemini planner", "GEMINI_API_KEY");
  let last: unknown;
  for (const model of GEMINI_MODELS) {
    let retried503 = false;
    while (true) {
      try {
        const d = await upstream(
          "Gemini",
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify({
              contents,
              ...(opts.json ? { generationConfig: { responseMimeType: "application/json" } } : {}),
            }),
          },
          45_000,
        );
        const text = (d?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
        if (!text) throw new HttpError(502, "Gemini returned an empty answer.");
        return { text, model };
      } catch (e) {
        last = e;
        const st = upstreamStatus(e);
        if (st === 400 || st === 401 || st === 403) {
          throw new HttpError(502, formatGeminiError(e, st));
        }
        if (st === 503 && !retried503) {
          retried503 = true;
          continue;
        }
        break;
      }
    }
  }
  if (last instanceof HttpError) throw last;
  throw new HttpError(502, "Gemini could not produce a plan right now. Please try again.");
}
