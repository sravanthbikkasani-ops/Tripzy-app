import { HttpError, env, handle, json, readJson, requireEnv, text, upstream, upstreamStatus } from "../http.js";
import { TtlCache, hashKey } from "../cache.js";
import { edgeAvailable, edgeSpeak } from "../edgeTts.js";
import type { TtsResponse } from "../../../src/shared/types/tripPlan";

const LANGS = ["en-IN", "hi-IN", "kn-IN", "ta-IN", "te-IN"];
const MAX_CHARS = 600;
/** Two separate voices. planner = calm and practical (reading plan details). trailer = the exciting travel-film narrator: expressive speaker, lively pace, slight upward pitch. */
export const VOICES = { planner: { speaker: "shubh", pace: 1.0, pitch: 0 }, trailer: { speaker: "anushka", pace: 1.1, pitch: 0.15 } } as const; // keeps the base64 WAV response well under Vercel's ~4.5 MB response limit

/** Duration of a PCM WAV from its header (0 when it can't be read). */
export const wavSeconds = (b64: string): number => {
  try { const h = Buffer.from(b64.slice(0, 120), "base64"); if (h.toString("ascii", 0, 4) !== "RIFF") return 0; const byteRate = h.readUInt32LE(28); return byteRate ? Math.round(((Buffer.byteLength(b64, "base64") - 44) / byteRate) * 10) / 10 : 0; } catch { return 0; }
};

const ttsCache = new TtlCache<TtsResponse>(10 * 60_000, 120);
export const clearTtsCache = () => ttsCache.clear();
/** POST /api/tts — Sarvam Bulbul text-to-speech (Trip Trailer narration). Returns base64 WAV. */
export const POST = handle(async (req) => {
  const sarvamKey = env("SARVAM_API_KEY"); const forced = (env("TTS_PROVIDER") ?? "auto").toLowerCase(); // auto | edge | sarvam
  const useEdge = forced !== "sarvam" && edgeAvailable(); const useSarvam = forced !== "edge" && !!sarvamKey;
  if (!useEdge && !useSarvam) requireEnv("Sarvam text-to-speech", "SARVAM_API_KEY"); // throws the usual "provider pending" 501: the client then uses the browser voice
  const b = await readJson(req, 10_000);
  const t = text(b.text, "text", MAX_CHARS); const language = String(b.language ?? "en-IN");
  if (!LANGS.includes(language)) throw new HttpError(400, "Unsupported language.");
  const style = b.style === "trailer" ? "trailer" : "planner";
  const speaker = typeof b.speaker === "string" && /^[a-z_]{2,30}$/.test(b.speaker) ? b.speaker : VOICES[style].speaker;
  const out = await ttsCache.get(hashKey([t, language, speaker, style, forced]), async () => {
    const viaEdge = async (): Promise<TtsResponse & { provider: string }> => ({ audio_base64: (await edgeSpeak(t, language, style)).toString("base64"), mime: "audio/mpeg", provider: "edge" });
    const viaSarvam = async (): Promise<TtsResponse & { provider: string }> => {
      const v = VOICES[style];
      // Attempts in order; only a 400 (unsupported speaker / parameter for that model) moves to the next one. Sarvam's models differ: bulbul:v2 takes pitch, bulbul:v3 does not.
      const attempts: { model: string; speaker: string; extra: Record<string, number> }[] = style === "trailer"
        ? [{ model: "bulbul:v3", speaker, extra: { pace: v.pace } }, { model: "bulbul:v2", speaker, extra: { pace: v.pace, pitch: v.pitch } }, { model: "bulbul:v3", speaker: VOICES.planner.speaker, extra: {} }]
        : [{ model: "bulbul:v3", speaker, extra: {} }];
      const call = (m: { model: string; speaker: string; extra: Record<string, number> }, langField: "target_language_code" | "language_code") => upstream("Sarvam", "https://api.sarvam.ai/text-to-speech", {
        method: "POST", headers: { "api-subscription-key": sarvamKey!, "Content-Type": "application/json" }, body: JSON.stringify({ text: t, [langField]: language, speaker: m.speaker, model: m.model, ...m.extra }),
      }, 20_000);
      let d: any; let last: unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
      for (const m of attempts) {
        try { try { d = await call(m, "target_language_code"); } catch (e) { if (upstreamStatus(e) === 400) d = await call(m, "language_code"); else throw e; } break; } // Sarvam's docs use both field names across versions
        catch (e) { last = e; if (upstreamStatus(e) !== 400) throw e; }
      }
      if (d === undefined) throw last;
      const audio = String(d?.audios?.[0] ?? ""); if (!audio) throw new HttpError(502, "Sarvam returned no audio.");
      return { audio_base64: audio, mime: "audio/wav", duration_sec: wavSeconds(audio) || undefined, provider: "sarvam" };
    };
    // Free Edge voices first for the exciting trailer; the calm planner prefers Sarvam when it is configured. Either falls through to the other, then to the browser voice on the client.
    const order = [...(style === "trailer" ? [useEdge && viaEdge, useSarvam && viaSarvam] : [useSarvam && viaSarvam, useEdge && viaEdge])].filter(Boolean) as (() => Promise<TtsResponse & { provider: string }>)[];
    let last: unknown; for (const run of order) { try { return await run(); } catch (e) { last = e; } }
    throw last instanceof HttpError ? last : new HttpError(502, "No speech provider could voice this line.");
  });
  return json(out);
});
