/**
 * Voice + music mixer on the Web Audio API.
 *   energy theme (mp3, or built-in synth)   ──► musicGain ─┐
 *   narration (Sarvam Bulbul via /api/speech, decoded)  ─► voiceGain ─┼─► master ─► speakers
 *                                                                      └─► MediaStreamAudioDestinationNode ─► MediaRecorder (the exported video's soundtrack)
 * The music ducks automatically while a narration clip plays and comes back afterwards.
 * Browser speechSynthesis is the last-resort voice for the live preview only: browsers cannot route it into a recording, so a downloaded file
 * carries the voice-over only when Sarvam audio was available (SARVAM_API_KEY configured).
 */
import { api } from "../services/api";

type AC = typeof AudioContext;
export const hasWebAudio = () => typeof window !== "undefined" && !!((window as unknown as { AudioContext?: AC }).AudioContext || (window as unknown as { webkitAudioContext?: AC }).webkitAudioContext);
const b64ToBuf = (b64: string) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
/** Gentle I–vi–IV–V pad in C (Hz). */
const CHORDS = [[130.81, 164.81, 196, 246.94], [110, 130.81, 164.81, 196], [87.31, 130.81, 174.61, 220], [98, 123.47, 146.83, 196]];
export const MUSIC_BASE = 0.2; export const MUSIC_DUCKED = 0.045;
export const THEME_URL = "/audio/tripzy-energy-theme.mp3"; const BAR_SEC = 2; // 120 bpm, 4/4

export class FilmAudio {
  readonly ctx: AudioContext; readonly dest: MediaStreamAudioDestinationNode; private master: GainNode; private speakers: GainNode; private musicGain: GainNode; private voiceGain: GainNode;
  muted = false; musicOn = true; musicLevel = 1; private timer: ReturnType<typeof setInterval> | null = null; private chord = 0; private nodes: { stop: () => void }[] = []; private ducks = 0;
  private cache = new Map<string, AudioBuffer | null>();
  constructor() {
    const W = window as unknown as { AudioContext?: AC; webkitAudioContext?: AC }; const C = (W.AudioContext || W.webkitAudioContext)!; this.ctx = new C();
    this.master = this.ctx.createGain(); this.musicGain = this.ctx.createGain(); this.voiceGain = this.ctx.createGain(); this.dest = this.ctx.createMediaStreamDestination(); this.speakers = this.ctx.createGain();
    this.musicGain.gain.value = MUSIC_BASE; this.voiceGain.gain.value = 1; this.musicGain.connect(this.master); this.voiceGain.connect(this.master); this.master.connect(this.speakers); this.speakers.connect(this.ctx.destination); this.master.connect(this.dest); /* mute silences the speakers only, never the recording */
  }
  resume() { return this.ctx.state === "suspended" ? this.ctx.resume() : Promise.resolve(); }
  setMuted(m: boolean) { this.muted = m; this.speakers.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05); }
  setMusicOn(on: boolean) { this.musicOn = on; this.applyMusic(); }
  setMusicLevel(v: number) { this.musicLevel = Math.max(0, Math.min(1, v)); this.applyMusic(); }
  private applyMusic(at = this.ctx.currentTime) { const base = this.musicOn ? MUSIC_BASE * this.musicLevel * 2 : 0; this.musicGain.gain.setTargetAtTime(this.ducks > 0 ? Math.min(base, MUSIC_DUCKED * this.musicLevel * 2) : base, at, 0.25); }
  /** Music level while a voice clip plays: down at `from`, back up at `to` (AudioContext seconds). */
  duck(from: number, to: number) { const base = this.musicOn ? MUSIC_BASE * this.musicLevel * 2 : 0; const lo = Math.min(base, MUSIC_DUCKED * this.musicLevel * 2); this.musicGain.gain.setTargetAtTime(lo, from, 0.2); this.musicGain.gain.setTargetAtTime(base, to, 0.4); }
  /** Which soundtrack is playing: the fixed MP3 theme, or the built-in synthesizer when the file is missing / undecodable. */
  musicSource: "theme" | "synth" | "none" = "none"; private theme: AudioBuffer | null | undefined; private themeSrc: AudioBufferSourceNode | null = null; private noise: AudioBuffer | null = null;
  get hasTheme() { return !!this.theme; }
  /** Loads public/audio/tripzy-energy-theme.mp3 once (null when absent or undecodable → synth fallback). */
  async preloadTheme(url = THEME_URL): Promise<boolean> {
    if (this.theme !== undefined) return !!this.theme;
    try { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000); const r = await fetch(url, { signal: ctl.signal }); clearTimeout(t); const ct = r.headers.get("content-type") || ""; if (!r.ok || /text\/html/.test(ct)) throw new Error("missing"); this.theme = await this.ctx.decodeAudioData(await r.arrayBuffer()); } catch { this.theme = null; }
    return !!this.theme;
  }
  /** Starts the fixed theme (looped seamlessly start to finish) or, if unavailable, the synth arpeggio + rhythm. Both feed musicGain → master → speakers AND the recording destination. */
  startMusic() {
    this.stopMusic(); this.applyMusic();
    if (this.theme) { const src = this.ctx.createBufferSource(); src.buffer = this.theme; src.loop = true; src.connect(this.musicGain); src.start(); this.themeSrc = src; this.musicSource = "theme"; return; }
    this.musicSource = "synth"; const bar = () => this.synthBar(); bar(); this.timer = setInterval(bar, BAR_SEC * 1000 - 40);
  }
  private synthBar() {
    const c = this.ctx, t0 = c.currentTime + 0.06, root = [48, 55, 57, 53][this.chord % 4]; const chord = [[0, 4, 7], [-1, 2, 7], [0, 4, 9], [0, 5, 9]][this.chord++ % 4]; const hz = (m: number) => 440 * 2 ** ((m - 69) / 12); const beat = BAR_SEC / 4;
    const tone = (f: number, at: number, dur: number, vol: number, type: OscillatorType) => { const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + dur); o.connect(g); g.connect(this.musicGain); o.start(at); o.stop(at + dur + 0.05); this.nodes.push({ stop: () => { try { o.stop(); } catch { /* done */ } } }); };
    for (let k = 0; k < 16; k++) tone(hz(60 + chord[[0, 1, 2, 1][k % 4]] + (k % 8 >= 4 ? 12 : 0)), t0 + k * beat / 4, beat * 0.55, 0.22, k % 2 ? "triangle" : "sine"); // cheerful major arpeggio
    for (let k = 0; k < 8; k++) tone(hz(root), t0 + k * beat / 2, beat * 0.42, 0.45, "sine");
    for (let b = 0; b < 4; b++) { const o = c.createOscillator(), g = c.createGain(), at = t0 + b * beat; o.frequency.setValueAtTime(130, at); o.frequency.exponentialRampToValueAtTime(42, at + 0.14); g.gain.setValueAtTime(0.7, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22); o.connect(g); g.connect(this.musicGain); o.start(at); o.stop(at + 0.25); this.nodes.push({ stop: () => { try { o.stop(); } catch { /* done */ } } });
      if (!this.noise) { this.noise = c.createBuffer(1, Math.floor(c.sampleRate * 0.08), c.sampleRate); const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
      for (const off of [0, 0.5]) { const n = c.createBufferSource(), hp = c.createBiquadFilter(), hg = c.createGain(); n.buffer = this.noise; hp.type = "highpass"; hp.frequency.value = 7000; hg.gain.value = off ? 0.16 : 0.08; n.connect(hp); hp.connect(hg); hg.connect(this.musicGain); n.start(at + off * beat); } }
    if (this.nodes.length > 400) this.nodes.splice(0, 200);
  }
  stopMusic() { if (this.timer) clearInterval(this.timer); this.timer = null; try { this.themeSrc?.stop(); } catch { /* not started */ } this.themeSrc = null; this.nodes.forEach((n) => n.stop()); this.nodes = []; }
  /** Sarvam Bulbul narration, decoded. null when the provider is not configured or fails (caller falls back to captions / browser voice). */
  async loadVoice(text: string, language = "en-IN", style: "planner" | "trailer" = "trailer"): Promise<AudioBuffer | null> {
    const key = `${style}|${language}|${text}`; if (this.cache.has(key)) return this.cache.get(key)!; if (!text.trim()) return null;
    try { const r = await Promise.race([api.tts({ text: text.slice(0, 590), language: language as never, style }), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("tts timeout")), 14_000))]); if (!r.audio_base64) throw new Error("no audio"); const buf = await this.ctx.decodeAudioData(b64ToBuf(r.audio_base64)); this.cache.set(key, buf); return buf; }
    catch { this.cache.set(key, null); return null; }
  }
  /** Schedules a decoded clip at AudioContext time `when` and ducks the music around it. Returns a canceller. */
  scheduleVoice(buf: AudioBuffer, when: number, maxDur = Infinity) { const s = this.ctx.createBufferSource(); s.buffer = buf; const rate = buf.duration > maxDur ? Math.min(1.3, buf.duration / maxDur) : 1; s.playbackRate.value = rate; s.connect(this.voiceGain); s.start(when); this.duck(when - 0.15, when + buf.duration / rate + 0.2); return () => { try { s.stop(); } catch { /* not started */ } }; }
  close() { this.stopMusic(); void this.ctx.close().catch(() => undefined); }
}
/** Warm natural voices first, then any English voice; flat system defaults last. */
export const PREFERRED_VOICES = ["Google US English", "Google UK English Female", "Samantha", "Rishi", "Veena"];
export function pickVoice(voices: { name: string; lang: string }[], lang = "en-IN") {
  for (const n of PREFERRED_VOICES) { const v = voices.find((x) => x.name.toLowerCase().includes(n.toLowerCase())); if (v) return v; }
  return voices.find((x) => x.lang.toLowerCase() === lang.toLowerCase()) || voices.find((x) => /^en/i.test(x.lang)) || null;
}
/** Browser voice. style "trailer": exciting (rate 1.12, pitch 1.15). style "planner": calm and practical (rate 0.98, pitch 1). */
export function browserSpeak(text: string, lang = "en-IN", style: "planner" | "trailer" = "trailer") {
  try { const u = new SpeechSynthesisUtterance(text); u.lang = lang; u.rate = style === "trailer" ? 1.12 : 0.98; u.pitch = style === "trailer" ? 1.15 : 1; const v = pickVoice(window.speechSynthesis.getVoices() as unknown as { name: string; lang: string }[], lang); if (v) u.voice = v as unknown as SpeechSynthesisVoice; window.speechSynthesis.speak(u); return true; } catch { return false; }
}
export const browserSpeakStop = () => { try { window.speechSynthesis.cancel(); } catch { /* unsupported */ } };
