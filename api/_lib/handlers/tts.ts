import { HttpError, handle, json, readJson, requireEnv, text, upstream, upstreamStatus } from "../http.js";
import type { TtsResponse } from "../../../src/shared/types/tripPlan";

const LANGS = ["en-IN", "hi-IN", "kn-IN", "ta-IN", "te-IN"];
const MAX_CHARS = 600; // keeps the base64 WAV response well under Vercel's ~4.5 MB response limit

/** Duration of a PCM WAV from its header (0 when it can't be read). */
export const wavSeconds = (b64: string): number => {
  try { const h = Buffer.from(b64.slice(0, 120), "base64"); if (h.toString("ascii", 0, 4) !== "RIFF") return 0; const byteRate = h.readUInt32LE(28); return byteRate ? Math.round(((Buffer.byteLength(b64, "base64") - 44) / byteRate) * 10) / 10 : 0; } catch { return 0; }
};

/** POST /api/tts — Sarvam Bulbul text-to-speech (Trip Trailer narration). Returns base64 WAV. */
export const POST = handle(async (req) => {
  const [key] = requireEnv("Sarvam text-to-speech", "SARVAM_API_KEY");
  const b = await readJson(req, 10_000);
  const t = text(b.text, "text", MAX_CHARS); const language = String(b.language ?? "en-IN");
  if (!LANGS.includes(language)) throw new HttpError(400, "Unsupported language.");
  const speaker = typeof b.speaker === "string" && /^[a-z_]{2,30}$/.test(b.speaker) ? b.speaker : "shubh";
  const call = (langField: "target_language_code" | "language_code") => upstream("Sarvam", "https://api.sarvam.ai/text-to-speech", {
    method: "POST", headers: { "api-subscription-key": key, "Content-Type": "application/json" }, body: JSON.stringify({ text: t, [langField]: language, speaker, model: "bulbul:v3" }),
  }, 30_000);
  let d: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { d = await call("target_language_code"); }
  catch (e) { if (upstreamStatus(e) === 400) d = await call("language_code"); else throw e; } // Sarvam's docs use both field names across versions
  const audio = String(d?.audios?.[0] ?? ""); if (!audio) throw new HttpError(502, "Sarvam returned no audio.");
  return json({ audio_base64: audio, mime: "audio/wav", duration_sec: wavSeconds(audio) || undefined } satisfies TtsResponse);
});
