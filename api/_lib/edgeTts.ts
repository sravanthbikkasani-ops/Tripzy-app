/**
 * Free neural voices through Microsoft Edge's read-aloud service (msedge-tts). No API key, no quota to buy.
 * It is an unofficial endpoint: it can be slow, blocked or change without notice, so every caller treats a failure as "not available" and falls through
 * (Sarvam when configured, then the browser's speechSynthesis on the client). Set EDGE_TTS=off to disable it.
 */
export type EdgeStyle = "planner" | "trailer";
export const EDGE_VOICES: Record<string, Record<EdgeStyle, { voices: string[]; rate: string; pitch: string }>> = {
  "en-IN": { planner: { voices: ["en-IN-NeerjaNeural"], rate: "+0%", pitch: "+0Hz" }, trailer: { voices: ["en-IN-NeerjaExpressiveNeural", "en-US-AriaNeural"], rate: "+12%", pitch: "+8Hz" } },
  "hi-IN": { planner: { voices: ["hi-IN-SwaraNeural"], rate: "+0%", pitch: "+0Hz" }, trailer: { voices: ["hi-IN-SwaraNeural"], rate: "+10%", pitch: "+6Hz" } },
  "kn-IN": { planner: { voices: ["kn-IN-SapnaNeural"], rate: "+0%", pitch: "+0Hz" }, trailer: { voices: ["kn-IN-SapnaNeural"], rate: "+8%", pitch: "+5Hz" } },
  "ta-IN": { planner: { voices: ["ta-IN-PallaviNeural"], rate: "+0%", pitch: "+0Hz" }, trailer: { voices: ["ta-IN-PallaviNeural"], rate: "+8%", pitch: "+5Hz" } },
  "te-IN": { planner: { voices: ["te-IN-ShrutiNeural"], rate: "+0%", pitch: "+0Hz" }, trailer: { voices: ["te-IN-ShrutiNeural"], rate: "+8%", pitch: "+5Hz" } },
};
export type EdgeSynth = (text: string, voice: string, rate: string, pitch: string, timeoutMs: number) => Promise<Buffer>;
export const edgeEnabled = () => process.env.EDGE_TTS !== "off" && !process.env.VITEST;
let override: EdgeSynth | null = null;
export const setEdgeSynth = (fn: EdgeSynth | null) => { override = fn; };
export const edgeAvailable = () => !!override || edgeEnabled();

const realSynth: EdgeSynth = async (text, voice, rate, pitch, timeoutMs) => {
  const { MsEdgeTTS, OUTPUT_FORMAT } = await import("msedge-tts"); const tts = new MsEdgeTTS({ connectionTimeoutMs: Math.min(8000, timeoutMs), synthesisTimeoutMs: timeoutMs });
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3); const { audioStream } = tts.toStream(text, { rate, pitch }); const chunks: Buffer[] = [];
    await new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error("Edge TTS timed out")), timeoutMs); audioStream.on("data", (c: Buffer) => chunks.push(c)); audioStream.on("end", () => { clearTimeout(t); res(); }); audioStream.on("error", (e: Error) => { clearTimeout(t); rej(e); }); });
    const out = Buffer.concat(chunks); if (out.length < 200) throw new Error("Edge TTS returned no audio"); return out;
  } finally { try { tts.close(); } catch { /* already closed */ } }
};
/** MP3 bytes for `text`, or throws. Tries each voice of the style in order. */
export async function edgeSpeak(text: string, language: string, style: EdgeStyle, timeoutMs = 15_000): Promise<Buffer> {
  const cfg = (EDGE_VOICES[language] ?? EDGE_VOICES["en-IN"])[style]; const synth = override ?? realSynth; let last: unknown;
  for (const v of cfg.voices) { try { return await synth(text, v, cfg.rate, cfg.pitch, timeoutMs); } catch (e) { last = e; } }
  throw last instanceof Error ? last : new Error("Edge TTS failed");
}
