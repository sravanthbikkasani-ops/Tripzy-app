/**
 * Voice + music mixer on the Web Audio API.
 *   ambient music (generated, no files, no licences)  ──► musicGain ─┐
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
export const MUSIC_BASE = 0.16; export const MUSIC_DUCKED = 0.035;

export class FilmAudio {
  readonly ctx: AudioContext; readonly dest: MediaStreamAudioDestinationNode; private master: GainNode; private musicGain: GainNode; private voiceGain: GainNode;
  muted = false; musicOn = true; musicLevel = 1; private timer: ReturnType<typeof setInterval> | null = null; private chord = 0; private nodes: { stop: () => void }[] = []; private ducks = 0;
  private cache = new Map<string, AudioBuffer | null>();
  constructor() {
    const W = window as unknown as { AudioContext?: AC; webkitAudioContext?: AC }; const C = (W.AudioContext || W.webkitAudioContext)!; this.ctx = new C();
    this.master = this.ctx.createGain(); this.musicGain = this.ctx.createGain(); this.voiceGain = this.ctx.createGain(); this.dest = this.ctx.createMediaStreamDestination();
    this.musicGain.gain.value = MUSIC_BASE; this.voiceGain.gain.value = 1; this.musicGain.connect(this.master); this.voiceGain.connect(this.master); this.master.connect(this.ctx.destination); this.master.connect(this.dest);
  }
  resume() { return this.ctx.state === "suspended" ? this.ctx.resume() : Promise.resolve(); }
  setMuted(m: boolean) { this.muted = m; this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05); }
  setMusicOn(on: boolean) { this.musicOn = on; this.applyMusic(); }
  setMusicLevel(v: number) { this.musicLevel = Math.max(0, Math.min(1, v)); this.applyMusic(); }
  private applyMusic(at = this.ctx.currentTime) { const base = this.musicOn ? MUSIC_BASE * this.musicLevel * 2 : 0; this.musicGain.gain.setTargetAtTime(this.ducks > 0 ? Math.min(base, MUSIC_DUCKED * this.musicLevel * 2) : base, at, 0.25); }
  /** Music level while a voice clip plays: down at `from`, back up at `to` (AudioContext seconds). */
  duck(from: number, to: number) { const base = this.musicOn ? MUSIC_BASE * this.musicLevel * 2 : 0; const lo = Math.min(base, MUSIC_DUCKED * this.musicLevel * 2); this.musicGain.gain.setTargetAtTime(lo, from, 0.2); this.musicGain.gain.setTargetAtTime(base, to, 0.4); }
  startMusic() {
    this.stopMusic(); this.applyMusic(); const play = () => { const t = this.ctx.currentTime + 0.05; const c = CHORDS[this.chord++ % CHORDS.length]; const len = 7;
      for (const f of c) { const o = this.ctx.createOscillator(), o2 = this.ctx.createOscillator(), g = this.ctx.createGain(), lp = this.ctx.createBiquadFilter(); o.type = "sine"; o2.type = "triangle"; o.frequency.value = f; o2.frequency.value = f * 2.003; lp.type = "lowpass"; lp.frequency.value = 1100; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 2.2); g.gain.linearRampToValueAtTime(0.0001, t + len + 1.5); o.connect(g); o2.connect(g); g.connect(lp); lp.connect(this.musicGain); o.start(t); o2.start(t); o.stop(t + len + 1.6); o2.stop(t + len + 1.6); this.nodes.push({ stop: () => { try { o.stop(); o2.stop(); } catch { /* already stopped */ } } }); }
      if (this.nodes.length > 40) this.nodes.splice(0, 20); };
    play(); this.timer = setInterval(play, 6500);
  }
  stopMusic() { if (this.timer) clearInterval(this.timer); this.timer = null; this.nodes.forEach((n) => n.stop()); this.nodes = []; }
  /** Sarvam Bulbul narration, decoded. null when the provider is not configured or fails (caller falls back to captions / browser voice). */
  async loadVoice(text: string, language = "en-IN"): Promise<AudioBuffer | null> {
    const key = `${language}|${text}`; if (this.cache.has(key)) return this.cache.get(key)!; if (!text.trim()) return null;
    try { const r = await api.tts({ text: text.slice(0, 590), language: language as never }); if (!r.audio_base64) throw new Error("no audio"); const buf = await this.ctx.decodeAudioData(b64ToBuf(r.audio_base64)); this.cache.set(key, buf); return buf; }
    catch { this.cache.set(key, null); return null; }
  }
  /** Schedules a decoded clip at AudioContext time `when` and ducks the music around it. Returns a canceller. */
  scheduleVoice(buf: AudioBuffer, when: number) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.connect(this.voiceGain); s.start(when); this.duck(when - 0.15, when + buf.duration + 0.2); return () => { try { s.stop(); } catch { /* not started */ } }; }
  close() { this.stopMusic(); void this.ctx.close().catch(() => undefined); }
}
export function browserSpeak(text: string, lang = "en-IN") { try { const u = new SpeechSynthesisUtterance(text); u.lang = lang; u.rate = 0.98; window.speechSynthesis.speak(u); return true; } catch { return false; } }
export const browserSpeakStop = () => { try { window.speechSynthesis.cancel(); } catch { /* unsupported */ } };
