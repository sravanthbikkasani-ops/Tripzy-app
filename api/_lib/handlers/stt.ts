import { HttpError, handle, json, requireEnv, upstream, upstreamStatus } from "../http.js";
import type { SttResponse } from "../../../src/shared/types/tripPlan";

const LANGS = ["en-IN", "hi-IN", "kn-IN", "ta-IN", "te-IN"];
const MAX_BYTES = 4_000_000; // Vercel Functions reject request bodies above ~4.5 MB

/** POST /api/stt (multipart: audio, language, model) — Sarvam saaras:v4 transcription in the spoken language. */
export const POST = handle(async (req) => {
  const [key] = requireEnv("Sarvam speech-to-text", "SARVAM_API_KEY");
  let form: FormData; try { form = await req.formData(); } catch { throw new HttpError(400, "Send the recording as multipart form data."); }
  const audio = form.get("audio"); const language = String(form.get("language") ?? "en-IN");
  if (!(audio instanceof Blob) || audio.size === 0) throw new HttpError(400, "No audio was received.");
  if (audio.size > MAX_BYTES) throw new HttpError(413, "That recording is too large. Please keep it under 30 seconds.");
  if (!LANGS.includes(language)) throw new HttpError(400, "Unsupported language.");
  const fd = new FormData();
  fd.append("file", audio, (audio as File).name || "speech.webm"); fd.append("model", "saaras:v4"); fd.append("mode", "transcribe"); fd.append("language_code", language);
  let d: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { d = await upstream("Sarvam", "https://api.sarvam.ai/speech-to-text", { method: "POST", headers: { "api-subscription-key": key }, body: fd }, 30_000); }
  catch (e) { if (upstreamStatus(e) === 400) throw new HttpError(422, "We couldn't read that recording. Keep it under 30 seconds and try again."); throw e; }
  return json({ transcript: String(d?.transcript ?? "").trim(), language: (d?.language_code as SttResponse["language"]) || (language as SttResponse["language"]), model: "saaras:v4" } satisfies SttResponse);
});
