import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Player } from "@remotion/player";
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Download, Loader2, Mic2 } from "lucide-react";
import type { SpeechLang, TripPlan, TripStep } from "../shared/types/tripPlan";
import { api, isPending, useAsync } from "../services/api";
import { fmtDate, fmtDur, fmtINR, fmtTime } from "../utils/planLogic";
import { projectPolyline } from "./RouteMiniMap";
import { PendingNotice } from "./ProviderBadge";

export const FPS = 30;
const INTRO = 3 * FPS; const OUTRO = 4 * FPS;
export const stepFrames = (s: TripStep): number => (s.type === "transit_leg" ? 4.5 : s.type === "hotel_checkin" ? 5 : 4) * FPS;
export const trailerFrames = (steps: TripStep[]): number => INTRO + steps.reduce((n, s) => n + stepFrames(s), 0) + OUTRO;

/** Narration for one step, used by both the on-screen caption and Sarvam TTS. Always generated from the plan, so video = itinerary. */
export function narrationFor(s: TripStep): string {
  const when = `${fmtDate(s.start_iso)}, ${fmtTime(s.start_iso)}`;
  const pay = s.fare?.total ? ` ${fmtINR(s.fare.total)} paid upfront.` : "";
  if (s.type === "transit_leg") return `${when}. ${s.title}, from ${s.from.label} to ${s.to.label}${s.duration_min ? `, about ${fmtDur(s.duration_min)}` : ""}.${pay}`;
  if (s.type === "hotel_checkin") return `${when}. Check in at ${s.hotel_name}${s.area ? `, ${s.area}` : ""} for ${s.nights} night${s.nights > 1 ? "s" : ""}.${s.is_360_verified ? " This stay is 360 degree verified." : ""}${pay}`;
  return `${when}. ${s.title}.${pay}`;
}

export type TrailerProps = { plan: TripPlan; voice: Record<string, string>; [k: string]: unknown };
const GRAD: Record<TripStep["type"], string> = {
  transit_leg: "linear-gradient(160deg,#0b3b8f,#1d4ed8 60%,#38bdf8)", hotel_checkin: "linear-gradient(160deg,#312e81,#6d28d9 60%,#a78bfa)",
  sightseeing: "linear-gradient(160deg,#064e3b,#0d9488 60%,#5eead4)", dining: "linear-gradient(160deg,#7c2d12,#ea580c 60%,#fdba74)",
};
const KIND: Record<TripStep["type"], string> = { transit_leg: "TRAVEL", hotel_checkin: "STAY", sightseeing: "EXPLORE", dining: "DINE" };

function photoOf(s: TripStep): string | undefined {
  if (s.type === "hotel_checkin") return s.photos[0]?.url; if (s.type === "sightseeing" || s.type === "dining") return s.photo_url; return undefined;
}

function Scene({ step, voice }: { step: TripStep; voice?: string }) {
  const frame = useCurrentFrame(); const { fps, width, height } = useVideoConfig(); const vertical = height > width;
  const pop = spring({ frame, fps, config: { damping: 14 } });
  const fade = interpolate(frame, [0, 10], [0, 1], { extrapolateRight: "clamp" });
  const photo = photoOf(step);
  const route = step.type === "transit_leg" ? step.route : undefined;
  const proj = route ? projectPolyline(route.polyline, 520, 300, 18) : null;
  const pad = vertical ? 70 : 90;
  return (
    <AbsoluteFill style={{ background: GRAD[step.type], color: "#fff", fontFamily: "system-ui, sans-serif", opacity: fade }}>
      {photo && <Img src={photo} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.38 }} />}
      <AbsoluteFill style={{ background: "linear-gradient(180deg,rgba(0,0,0,.15),rgba(0,0,0,.65))" }} />
      <AbsoluteFill style={{ padding: pad, justifyContent: "flex-end", gap: vertical ? 26 : 16 }}>
        <div style={{ transform: `translateY(${(1 - pop) * 40}px)`, opacity: pop }}>
          <div style={{ fontSize: vertical ? 34 : 26, letterSpacing: 6, fontWeight: 800, opacity: 0.85 }}>{KIND[step.type]}{step.type === "hotel_checkin" && step.is_360_verified ? " · 360° VERIFIED" : ""}</div>
          <div style={{ fontSize: vertical ? 86 : 70, lineHeight: 1.05, fontWeight: 900, marginTop: 14 }}>{step.title}</div>
          {step.subtitle && <div style={{ fontSize: vertical ? 38 : 30, marginTop: 14, opacity: 0.9 }}>{step.subtitle}</div>}
        </div>
        {proj && (
          <svg viewBox="0 0 520 300" style={{ width: vertical ? "100%" : 520, height: "auto", background: "rgba(255,255,255,.14)", borderRadius: 28 }}>
            <path d={proj.d} fill="none" stroke="#fff" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={2000} strokeDashoffset={interpolate(frame, [0, 60], [2000, 0], { extrapolateRight: "clamp" })} />
            <circle cx={proj.start[0]} cy={proj.start[1]} r={11} fill="#86efac" /><circle cx={proj.end[0]} cy={proj.end[1]} r={11} fill="#fca5a5" />
          </svg>
        )}
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: vertical ? 40 : 32, fontWeight: 800 }}>
          <span style={{ background: "rgba(255,255,255,.2)", padding: "10px 24px", borderRadius: 999 }}>{fmtDate(step.start_iso)} · {fmtTime(step.start_iso)}</span>
          {step.duration_min ? <span style={{ background: "rgba(255,255,255,.2)", padding: "10px 24px", borderRadius: 999 }}>{fmtDur(step.duration_min)}</span> : null}
          {step.fare?.total ? <span style={{ background: "#fff", color: "#0f172a", padding: "10px 24px", borderRadius: 999 }}>{fmtINR(step.fare.total)} upfront</span> : <span style={{ background: "rgba(255,255,255,.2)", padding: "10px 24px", borderRadius: 999 }}>Pay at venue / free</span>}
        </div>
        {route && <div style={{ fontSize: 22, opacity: 0.75 }}>Route {route.distance_km.toFixed(1)} km · © OpenStreetMap contributors</div>}
      </AbsoluteFill>
      {voice && <Audio src={voice} />}
    </AbsoluteFill>
  );
}

export function TrailerComposition({ plan, voice }: TrailerProps) {
  const frame = useCurrentFrame(); const { width, height } = useVideoConfig(); const vertical = height > width;
  let at = INTRO;
  return (
    <AbsoluteFill style={{ background: "#020617" }}>
      <Sequence from={0} durationInFrames={INTRO}>
        <AbsoluteFill style={{ background: GRAD.transit_leg, color: "#fff", justifyContent: "center", padding: 90, fontFamily: "system-ui, sans-serif" }}>
          <div style={{ fontSize: vertical ? 40 : 30, letterSpacing: 8, fontWeight: 800, opacity: 0.8 }}>TRIPZY · DOOR TO DOOR</div>
          <div style={{ fontSize: vertical ? 110 : 88, fontWeight: 900, lineHeight: 1.02, marginTop: 20, opacity: interpolate(frame, [0, 15], [0, 1], { extrapolateRight: "clamp" }) }}>{plan.title}</div>
          <div style={{ fontSize: vertical ? 44 : 34, marginTop: 24, opacity: 0.9 }}>{fmtDate(plan.start_iso)} – {fmtDate(plan.end_iso)} · {plan.travellers} traveller{plan.travellers > 1 ? "s" : ""}</div>
        </AbsoluteFill>
      </Sequence>
      {plan.steps.map((s) => { const d = stepFrames(s); const from = at; at += d; return <Sequence key={s.id} from={from} durationInFrames={d}><Scene step={s} voice={voice[s.id]} /></Sequence>; })}
      <Sequence from={at} durationInFrames={OUTRO}>
        <AbsoluteFill style={{ background: GRAD.hotel_checkin, color: "#fff", justifyContent: "center", alignItems: "center", textAlign: "center", fontFamily: "system-ui, sans-serif", padding: 80 }}>
          <div style={{ fontSize: vertical ? 48 : 38, letterSpacing: 6, fontWeight: 800, opacity: 0.85 }}>TOTAL UPFRONT</div>
          <div style={{ fontSize: vertical ? 170 : 130, fontWeight: 900 }}>{fmtINR(plan.totals.upfront_payable)}</div>
          <div style={{ fontSize: vertical ? 38 : 30, opacity: 0.9 }}>{plan.steps.length} steps · taxes and fees included · pay securely inside Tripzy</div>
        </AbsoluteFill>
      </Sequence>
    </AbsoluteFill>
  );
}

const b64ToUrl = (b64: string, mime: string): string => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u], { type: mime })); };

/** Remotion Player mapped 1-to-1 from plan.steps — edit the plan and the video re-renders instantly. */
export default function TripTrailerPlayer({ plan, language = "en-IN" }: { plan: TripPlan; language?: SpeechLang }) {
  const [aspect, setAspect] = useState<"9:16" | "16:9">("9:16");
  const [voice, setVoice] = useState<Record<string, string>>({});
  const cache = useRef<Map<string, string>>(new Map());
  const [vState, setVState] = useState<{ kind: "idle" | "busy" | "done" | "pending" | "error"; msg?: string; done?: number }>({ kind: "idle" });
  const render = useAsync(useCallback((signal: AbortSignal) => api.trailerRender({ plan, aspect, language }, signal), [plan, aspect, language]));

  const dims = aspect === "9:16" ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 };
  const frames = useMemo(() => trailerFrames(plan.steps), [plan.steps]);
  const inputProps = useMemo<TrailerProps>(() => ({ plan, voice }), [plan, voice]);
  // drop voiceover for steps whose narration changed (edit → stale audio must not play)
  useEffect(() => { setVoice((v) => { const next: Record<string, string> = {}; for (const s of plan.steps) { const u = cache.current.get(`${language}|${narrationFor(s)}`); if (u && v[s.id] !== undefined) next[s.id] = u; } return Object.keys(next).length === Object.keys(v).length && Object.keys(v).every((k) => next[k] === v[k]) ? v : next; }); }, [plan.steps, language]);
  useEffect(() => () => { cache.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

  const genVoice = async () => {
    setVState({ kind: "busy", done: 0 }); const next: Record<string, string> = {}; let n = 0;
    try {
      for (const s of plan.steps) {
        const text = narrationFor(s); const key = `${language}|${text}`; let url = cache.current.get(key);
        if (!url) {
          const r = await api.tts({ text, language }); url = r.audio_url ?? (r.audio_base64 ? b64ToUrl(r.audio_base64, r.mime) : undefined);
          if (!url) throw new Error("Voiceover service returned no audio.");
          if (r.audio_base64) cache.current.set(key, url);
        }
        next[s.id] = url; setVState({ kind: "busy", done: ++n });
      }
      setVoice(next); setVState({ kind: "done" });
    } catch (e) { setVState(isPending(e) ? { kind: "pending", msg: e.message } : { kind: "error", msg: e instanceof Error ? e.message : "Voiceover failed" }); }
  };

  if (plan.steps.length === 0) return <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-600">Add steps to your plan to see its trailer.</p>;
  return (
    <section aria-label="Trip trailer" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Aspect ratio" className="flex overflow-hidden rounded-full border border-slate-300 text-xs font-bold">
          {(["9:16", "16:9"] as const).map((a) => <button key={a} type="button" aria-pressed={aspect === a} onClick={() => setAspect(a)} className={`px-3 py-1.5 ${aspect === a ? "bg-blue-700 text-white" : "bg-white text-slate-700"}`}>{a === "9:16" ? "Vertical 9:16" : "Wide 16:9"}</button>)}
        </div>
        <button type="button" onClick={() => void genVoice()} disabled={vState.kind === "busy"} className="flex items-center gap-1.5 rounded-full bg-slate-900 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60">{vState.kind === "busy" ? <Loader2 size={14} className="animate-spin" /> : <Mic2 size={14} />}{vState.kind === "busy" ? `Voiceover ${vState.done}/${plan.steps.length}` : "Add Sarvam voiceover"}</button>
        <button type="button" onClick={() => void render.run()} disabled={render.state.status === "loading"} className="flex items-center gap-1.5 rounded-full bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60">{render.state.status === "loading" ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}Export MP4</button>
      </div>
      <div className={`mx-auto overflow-hidden rounded-2xl bg-black shadow-lg ${aspect === "9:16" ? "max-w-[300px]" : "max-w-3xl"}`}>
        <Player component={TrailerComposition} inputProps={inputProps} durationInFrames={frames} fps={FPS} compositionWidth={dims.w} compositionHeight={dims.h} controls loop clickToPlay style={{ width: "100%" }} acknowledgeRemotionLicense />
      </div>
      <p className="text-xs text-slate-600">{plan.steps.length} steps · {Math.round(frames / FPS)}s · built from your itinerary, so edits update the video instantly.</p>
      {vState.kind === "pending" && <PendingNotice title="Voiceover awaiting API configuration" message={`${vState.msg ?? ""} The trailer plays with on-screen captions until Sarvam TTS is connected.`} />}
      {vState.kind === "error" && <p role="alert" className="text-xs font-semibold text-red-600">{vState.msg}</p>}
      {render.state.status === "pending" && <PendingNotice title="MP4 export awaiting render service" message="Your trailer plays in-app. Connect POST /api/trailer/render (Remotion server render) to enable MP4 download." />}
      {render.state.status === "error" && <p role="alert" className="text-xs font-semibold text-red-600">{render.state.message}</p>}
      {render.state.status === "success" && <p role="status" className="text-xs font-semibold text-emerald-700">Render {render.state.data.status}{render.state.data.download_url ? <> · <a href={render.state.data.download_url} download className="underline">Download MP4</a></> : null}</p>}
    </section>
  );
}
