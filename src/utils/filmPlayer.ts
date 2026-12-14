/** Real-time film playback (preview and export share it): paints frames on a canvas, schedules narration + music through FilmAudio. */
import { FILM_H, FILM_W, paintFilm, sceneIndexAt, type FilmAssets } from "./filmRenderer";
import { browserSpeak, browserSpeakStop, type FilmAudio } from "./audioMixer";
import type { Timeline } from "./videoDirector";

export interface PlayOpts { canvas: HTMLCanvasElement; tl: Timeline; assets: FilmAssets; audio?: FilmAudio | null; voices?: Map<string, AudioBuffer | null>; browserVoice?: boolean; from?: number; onTick?: (t: number) => void; onEnd?: () => void }
export interface Playing { stop: () => void; time: () => number }
export function startFilm(o: PlayOpts): Playing {
  const { canvas, tl, assets, audio } = o; canvas.width = FILM_W; canvas.height = FILM_H; const ctx = canvas.getContext("2d")!; const from = o.from ?? 0; const t0 = performance.now() - from * 1000; let raf = 0, stopped = false; const cancels: (() => void)[] = []; const timers: ReturnType<typeof setTimeout>[] = [];
  if (audio) { void audio.resume(); audio.startMusic(); const base = audio.ctx.currentTime; for (const sc of tl.scenes) { const at = sc.start + 0.3 - from; if (at < -0.2 || !sc.narration) continue; const buf = o.voices?.get(sc.id); if (buf) cancels.push(audio.scheduleVoice(buf, base + Math.max(0, at), sc.duration - 0.45)); else if (o.browserVoice) timers.push(setTimeout(() => { if (!stopped) browserSpeak(sc.narration, "en-IN", "trailer"); }, Math.max(0, at) * 1000)); } }
  const tick = () => { if (stopped) return; const t = (performance.now() - t0) / 1000; const idx = sceneIndexAt(tl, t); const sc = tl.scenes[idx]; const v = sc?.media.videoClipUrl ? assets.videos.get(sc.media.videoClipUrl) : null; if (v && v.paused) void v.play().catch(() => undefined);
    paintFilm(ctx, tl, Math.min(t, tl.total - 0.001), assets); o.onTick?.(Math.min(t, tl.total)); if (t >= tl.total) { stop(); o.onEnd?.(); return; } raf = requestAnimationFrame(tick); };
  const stop = () => { stopped = true; cancelAnimationFrame(raf); cancels.forEach((c) => c()); timers.forEach(clearTimeout); browserSpeakStop(); audio?.stopMusic(); assets.videos.forEach((v) => { try { v?.pause(); } catch { /* ignore */ } }); };
  raf = requestAnimationFrame(tick); return { stop, time: () => (performance.now() - t0) / 1000 };
}

export const pickRecorderMime = () => { const c = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]; return typeof MediaRecorder === "undefined" ? "" : c.find((m) => MediaRecorder.isTypeSupported(m)) || ""; };
export const canExport = () => typeof MediaRecorder !== "undefined" && typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype;
/**
 * Client-side export: plays the film once in real time into an offscreen canvas and records canvas.captureStream() + the mixed audio stream with MediaRecorder.
 * No server, no FFmpeg. Takes as long as the film runs (15 s / 2 min+); the tab must stay open and visible.
 * Returns a Blob (WebM, or MP4 on browsers that record MP4). `hasVoice` tells the UI whether narration made it into the file.
 */
export async function exportFilm(tl: Timeline, assets: FilmAssets, audio: FilmAudio | null, voices: Map<string, AudioBuffer | null>, onProgress?: (p: number) => void): Promise<{ blob: Blob; mime: string; ext: string; hasVoice: boolean }> {
  if (!canExport()) throw new Error("This browser cannot record video from a canvas. Try Chrome, Edge, Firefox or Safari 14.1+.");
  const canvas = document.createElement("canvas"); canvas.width = FILM_W; canvas.height = FILM_H; const stream = (canvas as HTMLCanvasElement & { captureStream: (fps?: number) => MediaStream }).captureStream(30);
  if (audio) { const tr = audio.dest.stream.getAudioTracks()[0]; if (tr) stream.addTrack(tr); }
  const mime = pickRecorderMime(); const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 5_000_000 }); const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((res, rej) => { rec.onstop = () => res(); rec.onerror = () => rej(new Error("Recording failed.")); });
  rec.start(500);
  await new Promise<void>((resolve) => { const p = startFilm({ canvas, tl, assets, audio, voices, browserVoice: false, onTick: (t) => onProgress?.(Math.min(1, t / tl.total)), onEnd: () => resolve() }); void p; });
  await new Promise((r) => setTimeout(r, 400)); rec.stop(); await done;
  const type = rec.mimeType || mime || "video/webm"; const hasVoice = [...voices.values()].some(Boolean);
  return { blob: new Blob(chunks, { type }), mime: type, ext: /mp4/.test(type) ? "mp4" : "webm", hasVoice };
}
