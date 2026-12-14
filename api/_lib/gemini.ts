import { HttpError, requireEnv, upstream, upstreamStatus } from "./http.js";

/** Same model order the in-app planner already uses; the first that answers wins. Edit here when Google retires a model. */
export const GEMINI_MODELS = ["gemini-3-flash-preview", "gemini-2.5-flash-lite", "gemini-2.0-flash"];

export async function geminiJson(system: string, user: string, schema: object): Promise<{ data: any; model: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const [key] = requireEnv("Gemini planner", "GEMINI_API_KEY");
  let last: unknown;
  for (const model of GEMINI_MODELS) {
    try {
      const d = await upstream("Gemini", `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.4, maxOutputTokens: 8192 },
        }),
      }, 45_000);
      const txt = (d?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
      if (!txt) throw new HttpError(502, "Gemini returned an empty answer.");
      return { data: JSON.parse(txt), model };
    } catch (e) {
      last = e; const st = upstreamStatus(e);
      if (st === 400 || st === 401 || st === 403) break;      // bad request / bad key: another model won't help
      continue;                                               // 404 (retired model), 429, 5xx, timeout, bad JSON -> next model
    }
  }
  if (last instanceof HttpError) throw last;
  throw new HttpError(502, "Gemini could not produce a plan right now. Please try again.");
}
