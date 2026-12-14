import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square } from "lucide-react";
import { api, isPending } from "../services/api";
import type { SpeechLang } from "../shared/types/tripPlan";

export const SPEECH_LANGS: { code: SpeechLang; label: string }[] = [
  { code: "en-IN", label: "English" }, { code: "hi-IN", label: "हिन्दी" }, { code: "kn-IN", label: "ಕನ್ನಡ" }, { code: "ta-IN", label: "தமிழ்" }, { code: "te-IN", label: "తెలుగు" },
];

/* Minimal typings for the browser Web Speech API (not in lib.dom for all TS versions) */
interface SRAlt { transcript: string }
interface SRResult { isFinal: boolean; 0: SRAlt; length: number }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SRInstance {
  lang: string; continuous: boolean; interimResults: boolean; onresult: ((e: SREvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type SRCtor = new () => SRInstance;
const getSR = (): SRCtor | null => {
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

type MicState = "idle" | "recording" | "transcribing";
type Source = "sarvam" | "browser";

interface Props {
  value: string;
  onChange: (v: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  /** "full" = textarea + mic bar (planner). "mic" = just the mic + language controls to sit under an existing input. */
  variant?: "full" | "mic";
  language?: SpeechLang;
  onLanguageChange?: (l: SpeechLang) => void;
  rows?: number;
  disabled?: boolean;
}

/** Records speech, sends it to POST /api/stt (Sarvam saaras:v4), and live-transcribes with the browser as an instant fallback. */
export default function VoicePromptInput({ value, onChange, onSubmit, placeholder = "Describe your trip…", variant = "full", language, onLanguageChange, rows = 4, disabled }: Props) {
  const [lang, setLang] = useState<SpeechLang>(language ?? "en-IN");
  const [state, setState] = useState<MicState>("idle");
  const [secs, setSecs] = useState(0);
  const [interim, setInterim] = useState("");
  const [note, setNote] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const [source, setSource] = useState<Source | null>(null);

  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const recog = useRef<SRInstance | null>(null);
  const liveText = useRef("");
  const timer = useRef<number | null>(null);
  const valueRef = useRef(value); valueRef.current = value;
  const mounted = useRef(true);

  const append = useCallback((text: string) => {
    const t = text.trim(); if (!t) return;
    const cur = valueRef.current.trimEnd();
    onChange(cur ? `${cur} ${t}` : t);
  }, [onChange]);

  const cleanup = useCallback(() => {
    if (timer.current) { window.clearInterval(timer.current); timer.current = null; }
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    try { recog.current?.abort(); } catch { /* already stopped */ }
    recog.current = null;
  }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; cleanup(); }; }, [cleanup]);

  const setLanguage = (l: SpeechLang) => { setLang(l); onLanguageChange?.(l); };

  const finish = useCallback(async (blob: Blob | null) => {
    const live = liveText.current.trim();
    if (!mounted.current) return;
    if (!blob || blob.size < 800) { if (live) { append(live); setSource("browser"); } else setNote({ kind: "info", text: "I didn't catch anything. Tap the mic and try again." }); setState("idle"); return; }
    setState("transcribing");
    try {
      const r = await api.stt(blob, lang);
      if (!mounted.current) return;
      if (r.transcript.trim()) { append(r.transcript); setSource("sarvam"); setNote(null); }
      else if (live) { append(live); setSource("browser"); }
      else setNote({ kind: "info", text: "I didn't catch anything. Tap the mic and try again." });
    } catch (e) {
      if (!mounted.current) return;
      if (live) { append(live); setSource("browser"); setNote({ kind: "info", text: isPending(e) ? "Sarvam speech service isn't connected yet — used your browser's live transcription." : "Used your browser's live transcription." }); }
      else setNote({ kind: "error", text: isPending(e) ? "Voice transcription isn't connected yet, and this browser has no built-in speech recognition. Please type your trip." : e instanceof Error ? e.message : "Transcription failed." });
    } finally { if (mounted.current) { setState("idle"); setInterim(""); } }
  }, [append, lang]);

  const start = async () => {
    setNote(null); setInterim(""); liveText.current = ""; chunks.current = []; setSecs(0);
    if (!navigator.mediaDevices?.getUserMedia) {
      // No recorder at all: browser recognition only
      if (!getSR()) { setNote({ kind: "error", text: "This browser can't record audio. Please type your trip." }); return; }
    }
    let mic: MediaStream | null = null;
    if (navigator.mediaDevices?.getUserMedia) {
      try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
      catch (e) {
        const name = (e as DOMException).name;
        setNote({ kind: "error", text: name === "NotAllowedError" ? "Microphone permission is blocked. Allow it in your browser's site settings and try again." : name === "NotFoundError" ? "No microphone found on this device." : "Couldn't start the microphone." });
        return;
      }
    }
    stream.current = mic;
    const SR = getSR();
    if (SR) {
      try {
        const r = new SR(); r.lang = lang; r.continuous = true; r.interimResults = true;
        r.onresult = (e) => {
          let fin = ""; let tmp = "";
          for (let i = e.resultIndex; i < e.results.length; i++) { const res = e.results[i]; if (res.isFinal) fin += res[0].transcript; else tmp += res[0].transcript; }
          if (fin) liveText.current = `${liveText.current} ${fin}`.trim();
          setInterim(tmp);
        };
        r.onerror = () => { /* the recorder path still works */ };
        r.onend = () => { /* ends on stop */ };
        r.start(); recog.current = r;
      } catch { recog.current = null; }
    }
    if (mic && typeof MediaRecorder !== "undefined") {
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((m) => MediaRecorder.isTypeSupported?.(m));
      const rec = new MediaRecorder(mic, mime ? { mimeType: mime } : undefined);
      rec.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      rec.onstop = () => { const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" }); cleanup(); void finish(blob); };
      rec.start(); recorder.current = rec;
    } else { recorder.current = null; }
    setState("recording");
    timer.current = window.setInterval(() => setSecs((s) => s + 1), 1000);
  };

  const stop = () => {
    if (timer.current) { window.clearInterval(timer.current); timer.current = null; }
    try { recog.current?.stop(); } catch { /* ignore */ }
    if (recorder.current && recorder.current.state !== "inactive") { recorder.current.stop(); }
    else { cleanup(); void finish(null); }
  };

  const mmss = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  const busy = state !== "idle";

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={state === "recording" ? stop : start} disabled={disabled || state === "transcribing"} aria-label={state === "recording" ? "Stop recording" : "Start voice input"} aria-pressed={state === "recording"}
        className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white transition ${state === "recording" ? "bg-red-600" : "bg-blue-700 hover:bg-blue-800"} disabled:opacity-60`}>
        {state === "recording" && <span className="absolute inset-0 animate-ping rounded-full bg-red-500/60" aria-hidden />}
        <span className="relative">{state === "transcribing" ? <Loader2 size={18} className="animate-spin" /> : state === "recording" ? <Square size={16} fill="currentColor" /> : <Mic size={18} />}</span>
      </button>
      <label className="sr-only" htmlFor="voice-lang">Speech language</label>
      <select id="voice-lang" value={lang} disabled={busy} onChange={(e) => setLanguage(e.target.value as SpeechLang)} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-semibold text-slate-800">
        {SPEECH_LANGS.map((l) => <option key={l.code} value={l.code}>{l.label} ({l.code})</option>)}
      </select>
      <div role="status" aria-live="polite" className="min-w-0 text-xs font-semibold text-slate-600">
        {state === "recording" && <span className="flex items-center gap-1.5 text-red-600"><span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />Recording {mmss}{interim ? <span className="truncate font-normal text-slate-500"> · “{interim}”</span> : null}</span>}
        {state === "transcribing" && <span className="text-blue-700">Transcribing…</span>}
        {state === "idle" && source && !note && <span className="text-slate-500">{source === "sarvam" ? "Transcribed with Sarvam AI" : "Transcribed live in your browser"}</span>}
      </div>
    </div>
  );

  const noteEl = note && <p role={note.kind === "error" ? "alert" : "status"} className={`text-xs font-semibold ${note.kind === "error" ? "text-red-600" : "text-slate-600"}`}>{note.text}</p>;

  if (variant === "mic") return <div className="space-y-1.5">{controls}{noteEl}</div>;
  return (
    <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm focus-within:ring-2 focus-within:ring-blue-600/40">
      <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={rows} placeholder={placeholder} disabled={disabled}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSubmit?.(); }}
        aria-label="Trip prompt" className="w-full resize-none bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400" />
      {controls}{noteEl}
    </div>
  );
}
