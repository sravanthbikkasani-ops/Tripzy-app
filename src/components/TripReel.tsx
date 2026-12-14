import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Pause, Play, RotateCcw } from "lucide-react";

/**
 * Trip Trailer: a smooth multi-scene video-style reel, no third-party video library and no render server.
 * - Every shot is a full-bleed photo with a slow Ken Burns move (zoom + pan, four different moves in rotation) and a cross-dissolve into the next shot.
 * - A shot may instead carry a `video` URL (an AI-generated or stock motion clip); it plays muted in the same frame, so generated motion scenes drop in without changes here.
 * - The running time is never under 2 minutes: short shot lists are padded with a "Highlights" pass (different moves), and each shot holds 6-14 s.
 * - Captions live in a low bar at the bottom of the frame (kicker, title, one line), never over the middle of the picture. Controls sit under the frame.
 */
export interface Shot { src?: string; video?: string; kicker: string; title: string; caption: string }
export const MIN_TOTAL_SECONDS = 120; const XFADE = 1.4;

/** Pads the list so the reel is at least `minTotal` seconds, and returns how long each shot holds. */
export function planReel(shots: Shot[], minTotal = MIN_TOTAL_SECONDS): { list: Shot[]; per: number; total: number } {
  const base = shots.length ? shots : [{ kicker: "TRIPZY", title: "Your trip", caption: "Add a destination to see its trailer." }];
  const list = [...base]; let i = 0;
  while (list.length < Math.ceil(minTotal / 8)) { const s = base[i % base.length]; list.push({ ...s, kicker: "HIGHLIGHTS", caption: s.caption }); i++; }
  const per = Math.min(14, Math.max(6, Math.ceil(minTotal / list.length)));
  return { list, per, total: list.length * per };
}
export const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** Four Ken Burns moves: [scale from, scale to, x from, x to, y from, y to] in % */
const MOVES: number[][] = [[1.0, 1.16, 0, -3, 0, -2], [1.16, 1.0, -3, 2, 2, 0], [1.05, 1.18, 3, -2, -2, 2], [1.18, 1.04, 2, -3, 0, 2]];
const move = (k: number, p: number) => { const m = MOVES[(((Number.isFinite(k) ? k : 0) % 4) + 4) % 4]; const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; const L = (a: number, b: number) => a + (b - a) * e; return `translate(${L(m[2], m[3])}%, ${L(m[4], m[5])}%) scale(${L(m[0], m[1])})`; };

export default function TripReel({ title, shots, autoPlay = false, minSeconds = MIN_TOTAL_SECONDS }: { title: string; shots: Shot[]; autoPlay?: boolean; minSeconds?: number }) {
  const { list, per, total } = useMemo(() => planReel(shots, minSeconds), [shots, minSeconds]);
  const [playing, setPlaying] = useState(autoPlay); const [clock, setClock] = useState(0); const [bad, setBad] = useState<Record<number, boolean>>({});
  const t = useRef(0); const raf = useRef(0); const last = useRef(0); const box = useRef<HTMLDivElement>(null);
  const layer = useRef<(HTMLDivElement | null)[]>([]); const cap = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(0);

  const paint = useCallback(() => {
    const k = Math.min(list.length - 1, Math.floor(t.current / per)); const p = (t.current - k * per) / per; const toEnd = per - (t.current - k * per);
    const a = layer.current[0], b = layer.current[1]; const cur = k % 2 === 0 ? a : b; const nxt = k % 2 === 0 ? b : a;
    if (cur) { cur.style.opacity = "1"; cur.style.transform = move(k, p); cur.dataset.k = String(k); }
    if (nxt) { const fadeIn = toEnd < XFADE && k + 1 < list.length; nxt.style.opacity = fadeIn ? String(1 - toEnd / XFADE) : "0"; nxt.style.transform = move(k + 1, fadeIn ? 0 : 0); nxt.dataset.k = String(k + 1); }
    if (cap.current) { const intoShot = t.current - k * per; cap.current.style.opacity = String(Math.min(1, intoShot / 0.6, toEnd / 0.6)); }
    setIdx((v) => (v === k ? v : k));
  }, [list.length, per]);

  useEffect(() => {
    if (!playing) return; last.current = performance.now();
    const tick = () => { const now = performance.now(); const dt = Math.min(0.25, (now - last.current) / 1000); last.current = now; t.current += dt; if (t.current >= total) { t.current = total - 0.001; setPlaying(false); paint(); setClock(total); return; } paint(); raf.current = requestAnimationFrame(tick); };
    raf.current = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf.current);
  }, [playing, total, paint]);
  useEffect(() => { const h = setInterval(() => setClock(t.current), 500); return () => clearInterval(h); }, []);
  useEffect(() => { paint(); }, [paint, idx]);

  const seek = (s: number) => { t.current = Math.max(0, Math.min(total - 0.001, s)); paint(); setClock(t.current); };
  const shotAt = (k: number) => list[Math.min(list.length - 1, Math.max(0, k))];
  const render = (k: number, slot: number) => {
    const s = shotAt(k); const key = `${slot}-${k}`;
    if (s.video) return <video key={key} src={s.video} muted loop playsInline autoPlay className="absolute inset-0 h-full w-full object-cover" onError={() => setBad((m) => ({ ...m, [k]: true }))} />;
    if (s.src && !bad[k]) return <img key={key} src={s.src} alt="" draggable={false} loading="eager" decoding="async" onError={() => setBad((m) => ({ ...m, [k]: true }))} className="absolute inset-0 h-full w-full object-cover" />;
    return <div key={key} className="absolute inset-0 bg-gradient-to-br from-blue-700 via-indigo-700 to-sky-500" />;
  };
  // slot A shows even shots, slot B odd shots; the next shot is mounted ahead of time so the dissolve never waits for a download
  const cur = shotAt(idx); const nxtK = Math.min(list.length - 1, idx + 1);
  const aK = idx % 2 === 0 ? idx : nxtK; const bK = idx % 2 === 0 ? nxtK : idx;
  const [fs, setFs] = useState(false);
  useEffect(() => { const f = () => setFs(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  const toggleFs = () => { const el = box.current?.parentElement; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen(); else void el.requestFullscreen?.().catch(() => undefined); };

  return (
    <div role="region" aria-label={`Trip trailer: ${title}`} data-testid="trip-reel" className="overflow-hidden rounded-2xl bg-slate-950 text-white">
      <div ref={box} className={`relative w-full overflow-hidden bg-slate-900 ${fs ? "h-[calc(100vh-3.5rem)]" : "aspect-video"}`}>
        <div ref={(el) => { layer.current[0] = el; }} className="absolute inset-0 will-change-transform" style={{ opacity: 1 }}>{render(aK, 0)}</div>
        <div ref={(el) => { layer.current[1] = el; }} className="absolute inset-0 will-change-transform" style={{ opacity: 0 }}>{render(bK, 1)}</div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/85 via-black/45 to-transparent" />
        <div ref={cap} data-testid="reel-caption" className="pointer-events-none absolute inset-x-0 bottom-0 px-4 pb-3 pt-6 text-left transition-opacity duration-300 sm:px-6">
          <div className="text-[10px] font-extrabold uppercase tracking-[.2em] text-sky-200 sm:text-xs">{cur.kicker}</div>
          <div className="truncate text-base font-black leading-tight sm:text-xl">{cur.title}</div>
          <div className="line-clamp-1 text-[11px] text-white/85 sm:text-sm">{cur.caption}</div>
        </div>
        {!playing && <button type="button" onClick={() => { if (t.current >= total - 0.01) seek(0); setPlaying(true); }} aria-label="Play trailer" className="absolute left-1/2 top-[42%] flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-xl"><Play size={28} className="ml-1" /></button>}
      </div>
      <div className="flex items-center gap-2 px-3 py-2">
        <button type="button" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Play"} className="rounded-full bg-white/15 p-2">{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <button type="button" onClick={() => { seek(0); setPlaying(true); }} aria-label="Restart" className="rounded-full bg-white/15 p-2"><RotateCcw size={16} /></button>
        <input type="range" min={0} max={total} step={0.5} value={clock} aria-label="Seek" onChange={(e) => seek(Number(e.target.value))} className="h-1 flex-1 accent-sky-400" />
        <span className="w-[5.5rem] text-right text-[11px] font-bold tabular-nums text-white/80">{fmtClock(clock)} / {fmtClock(total)}</span>
        <button type="button" onClick={toggleFs} aria-label="Full screen" className="rounded-full bg-white/15 p-2"><Maximize2 size={16} /></button>
      </div>
    </div>
  );
}
