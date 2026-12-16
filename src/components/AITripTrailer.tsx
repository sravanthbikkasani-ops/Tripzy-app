import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Music, Pause, Play, Volume2, VolumeX, Film } from "lucide-react";
import { api } from "../services/api";
import { buildVideoTimeline, type CutMode, type DirectorInput, type Timeline } from "../utils/videoDirector";
import { FILM_H, FILM_W, loadFilmAssets, paintFilm, type FilmAssets } from "../utils/filmRenderer";
import { FilmAudio, hasWebAudio } from "../utils/audioMixer";
import { gatherFilmSources, gatherStopPhotos } from "../utils/filmSources";
import { canExport, exportFilm, startFilm, type Playing } from "../utils/filmPlayer";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/**
 * AI Film: the Video Director writes the script (Gemini via /api/plan, offline fallback), the canvas renders five scene types, the mixer adds Sarvam narration and ducked ambient music,
 * and "Download video" records the same canvas + audio with MediaRecorder (all in the browser, no paid video generator, no FFmpeg).
 */
export default function AITripTrailer({ trip, resolve, generate = (b: Parameters<typeof api.generate>[0]) => api.generate(b) }: { trip: DirectorInput; resolve?: (q: string) => Promise<{ lat: number; lng: number } | null>; generate?: Parameters<typeof buildVideoTimeline>[1] extends infer O ? O extends { generate?: infer G } ? G : never : never }) {
  const [mode, setMode] = useState<CutMode>("full"); const [busy, setBusy] = useState(""); const [tl, setTl] = useState<Timeline | null>(null); const [t, setT] = useState(0); const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false); const [music, setMusic] = useState(true); const [level, setLevel] = useState(0.5); const [exp, setExp] = useState(-1); const [note, setNote] = useState(""); const [voiceSrc, setVoiceSrc] = useState<"sarvam" | "browser" | "none">("none");
  const cv = useRef<HTMLCanvasElement>(null); const assets = useRef<FilmAssets | null>(null); const audio = useRef<FilmAudio | null>(null); const voices = useRef(new Map<string, AudioBuffer | null>()); const run = useRef<Playing | null>(null); const tRef = useRef(0);
  const key = useMemo(() => `${trip.title}|${trip.stops.map((s) => s.id).join(",")}|${trip.assets.panoramas.length}|${trip.assets.photos.length}`, [trip]);
  useEffect(() => () => { run.current?.stop(); audio.current?.close(); audio.current = null; }, []);
  useEffect(() => { run.current?.stop(); setPlaying(false); setTl(null); setT(0); tRef.current = 0; assets.current = null; voices.current = new Map(); }, [key, mode]);

  const ensureAudio = () => { if (!audio.current && hasWebAudio()) { try { audio.current = new FilmAudio(); audio.current.setMuted(muted); audio.current.setMusicOn(music); audio.current.setMusicLevel(level); } catch { audio.current = null; } } return audio.current; };
  const prepare = async (): Promise<Timeline | null> => {
    if (tl && assets.current) return tl; try {
      setBusy("Locating the route…"); let input = trip; if (resolve && trip.points.some((p) => p.lat == null && p.query)) { const pts = []; for (const p of trip.points) { if (p.lat == null && p.query) { const c = await Promise.race([resolve(p.query).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]); pts.push(c ? { ...p, lat: c.lat, lng: c.lng } : p); } else pts.push(p); } input = { ...trip, points: pts }; }
      setBusy("Fetching the route map and street view…"); const [mapSrc, stopPics] = await Promise.all([gatherFilmSources(input), gatherStopPhotos(input)]); input = { ...input, stops: input.stops.map((s) => (stopPics[s.id] ? { ...s, photoUrl: stopPics[s.id] } : s)) }; setBusy("Writing the script…"); const timeline = await buildVideoTimeline(input, { mode, generate, assets: mapSrc }); setBusy("Gathering pictures…"); const A = await loadFilmAssets(timeline);
      const a = ensureAudio(); if (a) await a.preloadTheme(); let src: "sarvam" | "browser" | "none" = typeof speechSynthesis !== "undefined" ? "browser" : "none";
      if (a) { const todo = timeline.scenes.filter((x) => x.narration.trim()); let done = 0; for (let k = 0; k < todo.length; k += 4) { const batch = todo.slice(k, k + 4); await Promise.all(batch.map(async (sc) => { voices.current.set(sc.id, await a.loadVoice(sc.narration)); done++; setBusy(`Recording the voice-over… ${done}/${todo.length}`); })); if (k === 0 && ![...voices.current.values()].some(Boolean)) break; } if ([...voices.current.values()].some(Boolean)) src = "sarvam"; }
      assets.current = A; setTl(timeline); setVoiceSrc(src); setBusy("");
      setNote(`${a?.hasTheme ? "Energy theme" : "Built-in music"} · ${timeline.script.source === "ai" ? "Script by Gemini" : "Script written offline (Gemini unavailable)"} · ${src === "sarvam" ? "neural voice-over (Edge / Sarvam)" : src === "browser" ? "upbeat browser voice in the preview only. The /api/speech voice service was unreachable, so the download will have music but no voice" : "captions only"}.`);
      requestAnimationFrame(() => { const c = cv.current; const ctx = c?.getContext("2d"); if (c && ctx) { c.width = FILM_W; c.height = FILM_H; paintFilm(ctx, timeline, 0.2, A); } }); return timeline;
    } catch (e) { setBusy(""); setNote(e instanceof Error ? e.message : "Could not prepare the film."); return null; }
  };
  const play = async (from = tRef.current >= (tl?.total || 1e9) - 0.1 ? 0 : tRef.current) => {
    const timeline = await prepare(); if (!timeline || !cv.current || !assets.current) return; run.current?.stop(); const a = ensureAudio();
    run.current = startFilm({ canvas: cv.current, tl: timeline, assets: assets.current, audio: a, voices: voices.current, browserVoice: typeof speechSynthesis !== "undefined", /* scenes without a Sarvam clip are spoken by the browser, so there is no silent stretch in the preview */ from, onTick: (x) => { tRef.current = x; setT(x); }, onEnd: () => { setPlaying(false); tRef.current = 0; setT(timeline.total); } }); setPlaying(true);
  };
  const pause = () => { run.current?.stop(); setPlaying(false); };
  const download = async () => {
    const timeline = await prepare(); if (!timeline || !assets.current) return; pause(); setExp(0); setNote("Recording your film in real time. Keep this tab open and visible…");
    try { const a = ensureAudio(); void a?.resume(); const r = await exportFilm(timeline, assets.current, a, voices.current, (p) => setExp(p)); const url = URL.createObjectURL(r.blob); const an = document.createElement("a"); an.href = url; an.download = `${(trip.title || "tripzy-trailer").replace(/[^\w]+/g, "-").slice(0, 40)}-${mode === "teaser" ? "teaser" : "film"}.${r.ext}`; document.body.appendChild(an); an.click(); an.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000); setNote(`Downloaded (${r.ext.toUpperCase()}, ${(r.blob.size / 1e6).toFixed(1)} MB). ${r.ext === "webm" ? "Want an MP4? Locally, run `npm run film:mp4 -- <file>` (needs ffmpeg). " : ""}${r.hasVoice ? "Includes voice-over and music." : "Music only: the voice service (/api/speech) was unavailable."}`); }
    catch (e) { setNote(e instanceof Error ? e.message : "Export failed."); } finally { setExp(-1); }
  };
  useEffect(() => { audio.current?.setMuted(muted); }, [muted]); useEffect(() => { audio.current?.setMusicOn(music); }, [music]); useEffect(() => { audio.current?.setMusicLevel(level); }, [level]);
  const total = tl?.total ?? (mode === "teaser" ? 15 : 120); const sc = tl?.scenes.find((s) => t >= s.start && t < s.start + s.duration);
  return (
    <div data-testid="ai-film" className="overflow-hidden rounded-2xl bg-slate-950 text-white">
      <div className="relative aspect-video w-full bg-slate-900">
        <canvas ref={cv} width={FILM_W} height={FILM_H} className="absolute inset-0 h-full w-full" aria-label="AI trip film" />
        {!tl && !busy && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-blue-800 to-indigo-900 p-4 text-center"><Film size={30} /><div className="text-sm font-extrabold">Your AI-directed trip film</div><div className="max-w-xs text-xs text-white/80">Route flyover, 360° views, sightseeing and a 3D / AR finale, with voice-over and music.</div></div>}
        {busy && <div className="absolute inset-0 flex items-center justify-center bg-slate-900/85 p-4 text-center text-sm font-bold" role="status">{busy}</div>}
        {exp >= 0 && <div className="absolute inset-x-0 top-0 h-1.5 bg-white/20"><div className="h-full bg-rose-500" style={{ width: `${Math.round(exp * 100)}%` }} /></div>}
        {!playing && !busy && exp < 0 && <button type="button" onClick={() => void play()} aria-label="Play film" data-testid="film-play" className="absolute left-1/2 top-[40%] flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-xl"><Play size={28} className="ml-1" /></button>}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button type="button" onClick={playing ? pause : () => void play()} aria-label={playing ? "Pause" : "Play"} className="rounded-full bg-white/15 p-2">{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <span className="text-[11px] font-bold tabular-nums text-white/80">{clock(t)} / {clock(total)}</span>
        <div className="flex rounded-full bg-white/10 p-0.5 text-[11px] font-extrabold" role="group" aria-label="Film length">{(["teaser", "full"] as CutMode[]).map((m) => (<button key={m} type="button" onClick={() => setMode(m)} aria-pressed={mode === m} data-testid={`cut-${m}`} className={`rounded-full px-3 py-1 ${mode === m ? "bg-white text-slate-900" : "text-white/80"}`}>{m === "teaser" ? "15 s teaser" : "2 min tour"}</button>))}</div>
        <button type="button" onClick={() => setMuted((m) => !m)} aria-pressed={muted} aria-label={muted ? "Unmute" : "Mute"} className="rounded-full bg-white/15 p-2">{muted ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
        <button type="button" onClick={() => setMusic((m) => !m)} aria-pressed={music} aria-label={music ? "Mute music" : "Unmute music"} title={music ? "Mute music" : "Unmute music"} data-testid="music-toggle" className={`rounded-full p-2 ${music ? "bg-white/15" : "bg-white/5 text-white/50 line-through"}`}><Music size={16} /></button>
        <input type="range" min={0} max={1} step={0.05} value={level} onChange={(e) => setLevel(Number(e.target.value))} aria-label="Music volume" className="h-1 w-20 accent-sky-400" />
        <button type="button" onClick={() => void download()} disabled={!canExport() || exp >= 0 || !!busy} data-testid="film-download" className="ml-auto flex items-center gap-1 rounded-full bg-rose-600 px-3.5 py-2 text-xs font-extrabold disabled:opacity-50"><Download size={14} />{exp >= 0 ? `Recording ${Math.round(exp * 100)}%` : "Download video"}</button>
      </div>
      {sc && <div className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-sky-200">Scene: {sc.type}</div>}
      {note && <div className="px-3 pb-3 text-[11px] text-white/75" data-testid="film-note">{note}</div>}
      {!canExport() && <div className="px-3 pb-3 text-[11px] text-amber-200">This browser cannot record video from a canvas, so downloading is unavailable here.</div>}
    </div>
  );
}
