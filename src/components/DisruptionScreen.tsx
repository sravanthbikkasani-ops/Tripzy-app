import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, Check, FileText, Loader2, MapPin, MessageCircle, Navigation, Radio, ShieldCheck, WifiOff } from "lucide-react";
import { api, isPending, loadRazorpay, openRazorpay } from "../services/api";
import { subscribeRealtime } from "../utils/realtime";
import type { RtState } from "../utils/realtime";
import { TRAVELER_CAN_CHOOSE_FROM, disruptionOf, locationPatch, rebookingPatch, reachability, refundRequestPatch, refundSummary, statusBadge, stepperFor, logEntry, appendLog } from "../utils/disruption";
import type { LogEntry } from "../utils/disruption";
import BufferCard from "./BufferCard";
import { bufferLines, computeBuffers, delayFromNote, fmtTime, scheduleOf } from "../utils/buffers";

type Opt = { title: string; detail?: string; extra?: number };
export interface DisruptionUI { Primary: (p: any) => ReactNode; Outline: (p: any) => ReactNode; IconBadge: (p: any) => ReactNode; LogoSvg: () => ReactNode; QrSvg: (p: any) => ReactNode; card: string; inr: (n: number) => string } // eslint-disable-line @typescript-eslint/no-explicit-any
export interface DisruptionProps {
  booking: any; code: string; trip: any; headline: string; options: Opt[]; steps: string[]; backupItinerary?: any[]; whatsapp: string; // eslint-disable-line @typescript-eslint/no-explicit-any
  supabaseUrl: string; supabaseKey: string; ui: DisruptionUI;
  /** saves a patch on the booking (Supabase PATCH); resolves with the saved row */
  save: (patch: Record<string, unknown>) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** merges a row received live (or from a refetch) into the app's booking state */
  merge: (row: Record<string, unknown>) => void; refetch: () => Promise<void>;
  /** optional: asks the AI agent for options when ops has not written any (labelled as suggestions) */
  suggest?: (req: Record<string, unknown>) => Promise<{ summary: string; options: { title: string; detail: string; extra_inr: number }[]; steps: string[]; source: string; disclaimer: string } | null>;
  geocode: (q: string) => Promise<{ lat: number; lng: number } | null>; qrValue: string; notify: (m: string) => void;
}
const TONE: Record<string, string> = { red: "bg-red-100 text-red-800 border-red-300", amber: "bg-amber-100 text-amber-900 border-amber-300", blue: "bg-blue-100 text-blue-800 border-blue-300", green: "bg-emerald-100 text-emerald-800 border-emerald-300", slate: "bg-slate-100 text-slate-700 border-slate-300" };
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };

export default function DisruptionScreen(p: DisruptionProps) {
  const { booking, code, trip, ui } = p; const { Primary, Outline, IconBadge, LogoSvg, QrSvg, card, inr } = ui;
  const st: string = booking?.status || ""; const d = disruptionOf(booking); const badge = statusBadge(st); const stepper = stepperFor(st);
  const [sel, setSel] = useState(0); const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [rt, setRt] = useState<RtState>("connecting"); const [flash, setFlash] = useState(""); const [showLog, setShowLog] = useState(false);
  const [pos, setPos] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null); const [gpsErr, setGpsErr] = useState(""); const [target, setTarget] = useState<{ lat: number; lng: number } | null>(null);
  const watchId = useRef<number | null>(null); const lastSent = useRef<{ lat: number; lng: number; t: number } | null>(null); const prevStatus = useRef(st); const bookingRef = useRef(booking); bookingRef.current = booking;
  const canChoose = (TRAVELER_CAN_CHOOSE_FROM as readonly string[]).includes(st); const locked = st === "rebooking_requested" || st === "refund_requested" || st === "rebooked" || st === "refund_approved";
  const [ai, setAi] = useState<{ summary: string; options: Opt[]; steps: string[]; source: string; disclaimer: string } | null>(null); const aiAsked = useRef(false);
  const rebookLocked = st === "rebooking_requested" || st === "rebooked"; const useAi = !rebookLocked && !p.options.length && !!ai; const opts: Opt[] = rebookLocked && d.replacement_option ? [d.replacement_option as Opt] : p.options.length ? p.options : useAi ? ai!.options : [{ title: "Next departure", detail: "", extra: 0 }]; const pick = Math.min(sel, opts.length - 1);

  useEffect(() => {
    if (aiAsked.current || !p.suggest || p.options.length || !(st === "delayed" || st === "cancelled")) return; aiAsked.current = true; const sc = scheduleOf(booking);
    p.suggest({ kind: st, delay_min: sc.delay_min || delayFromNote(String(booking?.live_update_note || "")) || undefined, service: { mode: trip?.mode, name: trip?.operator || trip?.carrier, from: trip?.from, to: trip?.to, departure_iso: sc.departure || undefined, arrival_iso: sc.arrival || undefined }, itinerary: (p.backupItinerary || []).slice(0, 8).map((x: any) => ({ time: x.time, title: x.title || x.name })), fare_paid_inr: Number(booking?.total_inr || booking?.amount_paid || 0) || undefined }) // eslint-disable-line @typescript-eslint/no-explicit-any
      .then((r) => { if (r?.options?.length) setAi({ summary: r.summary, options: r.options.map((o) => ({ title: o.title, detail: o.detail, extra: o.extra_inr })), steps: r.steps, source: r.source, disclaimer: r.disclaimer }); }).catch(() => undefined);
  }, [st]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- Supabase Realtime: the page and the Unified QR change the moment ops (or the database) flips the status ---- */
  const live = useCallback((rec: Record<string, unknown>) => { if (!rec || String(rec.booking_code || code).toUpperCase() !== code.toUpperCase()) return; p.merge(rec); }, [code]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!code) return undefined;
    const main = subscribeRealtime({ url: p.supabaseUrl, key: p.supabaseKey, channel: `trip-${code}`, table: "trip_bookings", event: "UPDATE", filter: `booking_code=eq.${code}`, onChange: (c) => live(c.record), onState: (s) => setRt(s) });
    /* second feed: `disruption_events` (written by the database trigger in supabase-disruption.sql). Any event for this booking refetches the row. A refusal here is ignored. */
    const tix = subscribeRealtime({ url: p.supabaseUrl, key: p.supabaseKey, channel: `events-${code}`, table: "disruption_events", event: "INSERT", filter: `booking_code=eq.${code}`, onChange: () => { void p.refetch(); }, onState: () => undefined });
    return () => { main.close(); tix.close(); };
  }, [code, p.supabaseUrl, p.supabaseKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // a status flip, from anywhere, is announced once
    if (prevStatus.current && prevStatus.current !== st) { const b = statusBadge(st); setFlash(`Status updated live: ${b.label}. ${b.hint}`); const t = setTimeout(() => setFlash(""), 7000); prevStatus.current = st; return () => clearTimeout(t); }
    prevStatus.current = st; return undefined;
  }, [st]);

  /* ---- live GPS (watchPosition) + reachability to the departure point ---- */
  const stopGps = useCallback(() => { if (watchId.current !== null && navigator.geolocation) navigator.geolocation.clearWatch(watchId.current); watchId.current = null; }, []);
  const startGps = useCallback(() => {
    if (!navigator.geolocation) { setGpsErr("This device can't share its location."); return; } if (watchId.current !== null) return; setGpsErr("");
    watchId.current = navigator.geolocation.watchPosition((g) => setPos({ lat: g.coords.latitude, lng: g.coords.longitude, accuracy: g.coords.accuracy }), (e) => { setGpsErr(e.code === 1 ? "Location permission was denied. Allow it in your browser to share where you are." : "Couldn't read your location right now."); stopGps(); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  }, [stopGps]);
  useEffect(() => { // start by itself only when permission was already granted; otherwise the traveler taps the button
    let gone = false; try { navigator.permissions?.query({ name: "geolocation" as PermissionName }).then((r) => { if (!gone && r.state === "granted") startGps(); }).catch(() => undefined); } catch { /* no Permissions API */ }
    return () => { gone = true; stopGps(); };
  }, [startGps, stopGps]);
  useEffect(() => { let gone = false; const q = String(trip?.boardingPoint || trip?.destDropPoint || ""); if (q) void p.geocode(q).then((v) => { if (!gone) setTarget(v); }).catch(() => undefined); return () => { gone = true; }; }, [trip?.boardingPoint]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // after a delay or cancellation, and while ops arranges the replacement, keep live_lat/live_lng fresh (at most once a minute and only if you moved ~50 m)
    if (!["delayed", "cancelled", "rebooking_requested"].includes(st) || !pos) return;
    const l = lastSent.current; const moved = !l || Math.hypot((pos.lat - l.lat) * 111000, (pos.lng - l.lng) * 111000 * Math.cos((pos.lat * Math.PI) / 180)) > 50; if (!moved || (l && Date.now() - l.t < 60000)) return;
    lastSent.current = { lat: pos.lat, lng: pos.lng, t: Date.now() }; void p.save(locationPatch(bookingRef.current, pos.lat, pos.lng)).catch(() => undefined);
  }, [pos, st]); // eslint-disable-line react-hooks/exhaustive-deps
  const reach = reachability(pos, target, String(trip?.boardingPoint || "the departure point"));

  /* ---- Accept Alternate Option: Razorpay Test Mode if there is a fare difference, then rebooking_requested ---- */
  const oneShotPosition = () => new Promise<{ lat: number; lng: number } | null>((res) => { if (pos) return res(pos); if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition((g) => res({ lat: g.coords.latitude, lng: g.coords.longitude }), () => res(null), { timeout: 6000, maximumAge: 30000 }); });
  const accept = async (o: Opt) => {
    if (!canChoose) return; setErr(""); setBusy("accept");
    try {
      let payment: Record<string, unknown> | null = null; const delta = Math.max(0, Math.round(Number(o.extra) || 0));
      if (delta > 0) {
        setBusy("pay");
        const order = await api.rebookingOrder({ booking_code: code, fare_delta_inr: delta, option_title: o.title }); await loadRazorpay();
        const r = await openRazorpay({ key: order.razorpay_key_id, amount: order.amount_paise, currency: order.currency, order_id: order.order_id, name: "Tripzy", description: `Fare difference · ${o.title}${order.test_mode ? " (TEST MODE)" : ""}`, prefill: { name: booking?.traveler_name || "", contact: String(booking?.phone || "").replace(/\D/g, "").slice(-10) }, theme: { color: "#1d4ed8" } });
        const ver = await api.rebookingVerify({ booking_code: code, order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature });
        if (!ver.verified) throw new Error(ver.message || "We couldn't verify your payment. If money was debited it will be refunded automatically.");
        payment = { order_id: ver.order_id || r.razorpay_order_id, payment_id: ver.payment_id || r.razorpay_payment_id, amount_inr: ver.amount_inr ?? delta, test_mode: ver.test_mode !== false, paid_at: new Date().toISOString() };
      }
      setBusy("save"); const where = await oneShotPosition();
      const saved = await p.save(rebookingPatch(booking, o, { lat: where?.lat, lng: where?.lng, payment }));
      p.merge(saved || {}); p.notify("Request sent. Tripzy ops is arranging your replacement.");
    } catch (e) {
      const m = e instanceof Error ? e.message : "Something went wrong."; const pending = isPending(e) || (e as { status?: number })?.status === 501;
      setErr(pending ? `Online payment isn't connected on this server, so the ${inr(Number(o.extra) || 0)} fare difference can't be paid here. Chat with Tripzy on WhatsApp and we'll sort it out.` : m);
    } finally { setBusy(""); }
  };
  /* ---- Claim Refund: asks the admin, never refunds by itself ---- */
  const claim = async () => {
    if (!canChoose) return; setErr(""); setBusy("refund");
    try { const saved = await p.save(refundRequestPatch(booking, booking?.verified_amount ?? null)); p.merge(saved || {}); p.notify("Refund requested. Pending admin approval."); }
    catch (e) { setErr("Couldn't send your refund request: " + (e instanceof Error ? e.message : "try again")); } finally { setBusy(""); }
  };
  const sum = refundSummary(booking, booking?.verified_amount ?? null);
  const log: LogEntry[] = useMemo(() => appendLog(d.log.length ? d.log : [logEntry("alert", st === "cancelled" ? "Cancellation detected" : st === "delayed" ? "Delay detected" : "Monitoring your trip", booking?.created_at || new Date(0).toISOString())]).slice().reverse(), [d.log, st, booking?.created_at]);
  /* zero-delay buffers: a delay shifts the cab pickup, dispatch and alerts; a replacement ticket recomputes them from the new departure */
  const sched = scheduleOf(booking); const noteDelay = st === "delayed" ? delayFromNote(String(booking?.live_update_note || "")) : null;
  const bufs = sched.departure || sched.arrival ? computeBuffers({ departure: sched.departure, arrival: sched.arrival, driveMin: sched.drive_min, delayMin: sched.delay_min || noteDelay || 0 }) : null;
  const shiftLines = bufferLines(bufs).filter((l) => l.was !== null && l.was !== l.at && (l.key === "pickup" || l.key === "arrival")).map((l) => `${l.key === "pickup" ? "Cab pickup" : "Arrival cab"} moved ${fmtTime(l.was)} → ${fmtTime(l.at)}`);
  const t = d.replacement_ticket; const chosen = d.replacement_option; const ref = String(t?.pnr || "").trim();
  const pnrMain = ref || (String(booking?.live_update_note || "").match(/PNR[:\s#-]*([A-Z0-9-]{4,})/i) || [])[1] || "";

  return (
    <div className="pb-8" data-testid="disruption-screen">
      <div className="flex items-center justify-between px-4 py-3"><LogoSvg /><span className="text-xs font-bold text-slate-700">{trip?.title} · {code}</span></div>
      <div className="space-y-3 px-4">
        {/* reference + live status */}
        <div className={`${card} p-3`} data-testid="dis-header">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Booking reference</div><div className="font-mono text-lg font-extrabold tracking-wider text-slate-900">{code}</div>{pnrMain && <div className="text-xs font-semibold text-slate-600">{ref ? "New PNR" : "PNR"} <span className="font-mono font-bold text-slate-900" data-testid="dis-pnr">{pnrMain}</span></div>}</div>
            <div className="flex flex-col items-end gap-1"><span data-testid="dis-status" data-status={st} className={`rounded-full border px-2.5 py-1 text-xs font-extrabold ${TONE[badge.tone]}`}>{badge.label}</span>
              <span data-testid="dis-live" data-state={rt} className={`flex items-center gap-1 text-[10px] font-bold ${rt === "live" ? "text-emerald-700" : "text-slate-500"}`}>{rt === "live" ? <><Radio size={11} className="animate-pulse" /> Live updates on</> : rt === "connecting" ? <><Loader2 size={11} className="animate-spin" /> Connecting…</> : <><WifiOff size={11} /> Refreshing every 3 s</>}</span></div>
          </div>
          <p className="mt-1.5 text-xs text-slate-600">{badge.hint}</p>
          {/* fulfilment stepper */}
          <ol className="mt-3 grid grid-cols-4 gap-1" data-testid="dis-stepper" aria-label="Fulfilment progress">
            {stepper.labels.map((l, i) => { const isDone = i < stepper.done; const isActive = !isDone && i === stepper.active && stepper.done > 0; return (
              <li key={l} data-step={i} data-state={isDone ? "done" : isActive ? "active" : "todo"} className="flex flex-col items-center text-center">
                <span className={`flex h-7 w-7 items-center justify-center rounded-full border-2 text-xs font-extrabold ${isDone ? "border-emerald-600 bg-emerald-600 text-white" : isActive ? "border-blue-700 bg-white text-blue-700 ring-4 ring-blue-100" : "border-slate-300 bg-white text-slate-400"}`}>{isDone ? <Check size={14} /> : isActive ? <Loader2 size={13} className="animate-spin" /> : i + 1}</span>
                <span className={`mt-1 text-[10px] font-bold leading-tight ${isDone ? "text-emerald-800" : isActive ? "text-blue-800" : "text-slate-500"}`}>{l}</span></li>); })}
          </ol>
        </div>
        {flash && <div role="status" data-testid="live-flash" className="rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-900">{flash}</div>}

        <div className={`rounded-2xl p-3 ${st === "cancelled" || st === "delayed" ? "bg-red-600 text-white" : "border border-amber-400 bg-amber-100 text-amber-950"}`}><div className="flex gap-2"><AlertTriangle size={20} className="shrink-0" /><div><div className="text-sm font-extrabold">Disruption rescue</div><p className="text-sm">{p.headline}</p></div></div><p className="mt-1 pl-7 text-xs">No action needed right now. Nothing is lost.</p></div>

        {/* live GPS */}
        <div className={`${card} p-3`} data-testid="dis-gps" data-tone={reach.tone}>
          <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-1.5 text-xs font-bold text-slate-600"><MapPin size={14} /> LIVE LOCATION · REACHABILITY</div>
            {watchId.current === null && !pos ? <button type="button" onClick={startGps} data-testid="gps-start" className="rounded-full bg-blue-700 px-3 py-1 text-xs font-bold text-white">Share my location</button> : <span className="text-[10px] font-bold text-emerald-700">● Live</span>}</div>
          <div className={`mt-2 rounded-xl border px-3 py-2 text-sm ${reach.tone === "green" ? TONE.green : reach.tone === "amber" ? TONE.amber : reach.tone === "red" ? TONE.red : TONE.slate}`}><div className="flex items-center gap-1.5 font-extrabold"><Navigation size={14} />{reach.headline}</div><div className="text-xs">{reach.detail}</div></div>
          {gpsErr && <p className="mt-1 text-xs font-semibold text-red-700">{gpsErr}</p>}
        </div>

        {bufs && <BufferCard buffers={bufs} title={st === "rebooked" ? "CAB & ALERT TIMES · NEW TICKET" : "CAB & ALERT TIMES · UPDATED"} />}

        {/* rebooked: replacement ticket + swapped Unified QR */}
        {st === "rebooked" && t && (
          <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-3" data-testid="dis-rebooked">
            <div className="flex items-center gap-2 text-sm font-extrabold text-emerald-900"><ShieldCheck size={18} /> Replacement ticket is live</div>
            <div className="mt-2 flex items-center gap-3"><div className="shrink-0 rounded-xl bg-white p-1.5"><QrSvg value={p.qrValue} size={112} /></div>
              <div className="min-w-0 text-sm text-emerald-950"><div>PNR <b className="font-mono" data-testid="dis-new-pnr">{t.pnr}</b></div>{t.carrier && <div>{t.carrier}</div>}{t.departure && <div className="text-xs">Departs {t.departure}</div>}{t.note && <div className="text-xs">{t.note}</div>}
                {t.pdf_url && /^https?:\/\//i.test(String(t.pdf_url)) && <a href={t.pdf_url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-blue-700 underline"><FileText size={13} /> Open ticket PDF</a>}</div></div>
          </div>)}
        {st === "rebooking_requested" && <div className="rounded-2xl border border-blue-300 bg-blue-50 p-3 text-sm text-blue-950" data-testid="dis-waiting"><div className="font-extrabold">Tripzy ops is arranging your replacement</div><p className="text-xs">You chose <b>{chosen?.title || "an alternate"}</b>{d.fare_delta_inr ? <> · {inr(d.fare_delta_inr)} paid{d.rebooking_payment?.test_mode !== false ? " (Razorpay Test Mode)" : ""}</> : " · no extra fare"}. This page and your QR update by themselves the moment the new ticket is ready.</p></div>}

        {/* refund states */}
        {(st === "refund_requested" || st === "refund_approved" || st === "refund_rejected") && (
          <div className={`rounded-2xl border-2 p-3 ${st === "refund_approved" ? "border-emerald-600 bg-emerald-50" : st === "refund_rejected" ? "border-red-400 bg-red-50" : "border-amber-400 bg-amber-50"}`} data-testid="dis-refund-state">
            <div className="text-sm font-extrabold text-slate-900">{st === "refund_requested" ? "Pending Admin Approval" : st === "refund_approved" ? "Refund approved" : "Refund declined"}</div>
            {st === "refund_requested" && <p className="text-xs text-slate-700">Tripzy admin reviews every refund before any money moves. Estimated net refund {inr(d.refund_est_net ?? sum.net)}.</p>}
            {st === "refund_approved" && <p className="text-sm text-emerald-950"><b data-testid="dis-approved-amt">{inr(d.refund_approved_amount || 0)}</b> approved · reference <span className="font-mono font-bold" data-testid="dis-refund-ref">{d.refund_reference_id}</span>{d.refund_admin_note && <span className="block text-xs">{d.refund_admin_note}</span>}</p>}
            {st === "refund_rejected" && <p className="text-xs text-red-900">{d.refund_admin_note || "The refund wasn't approved."} You can still choose an alternate option below.</p>}
          </div>)}

        {/* options */}
        {!(st === "refund_requested" || st === "refund_approved") && <div className="text-xs font-bold text-slate-600">{locked ? "YOUR CHOICE" : "RECOMMENDED & ALTERNATE OPTIONS FROM TRIPZY SUPPORT"}</div>}
        {opts.map((o, i) => { const chosenThis = rebookLocked; if (st === "refund_requested" || st === "refund_approved") return null; return (
          <button key={i} type="button" disabled={!canChoose} onClick={() => setSel(i)} data-testid={`dis-opt-${i}`} className={`block w-full rounded-2xl border-2 bg-white p-3 text-left ${pick === i && canChoose ? "border-blue-700" : chosenThis ? "border-emerald-600" : "border-slate-200"}`}>
            {i === 0 && <div className="text-xs font-bold text-blue-800">{useAi ? "AI suggestion · estimate, Tripzy ops confirms" : "Recommended by Tripzy AI · Best match"}</div>}{i > 0 && canChoose && <div className="text-[10px] font-bold text-slate-500">Alternate option</div>}
            <div className="flex items-center gap-3"><IconBadge text={`${o.title} ${o.detail || ""} ${trip?.mode || ""}`} size={40} /><div className="min-w-0 flex-1"><div className="font-extrabold text-slate-900">{o.title}</div><div className="text-xs text-slate-600">{o.detail}</div></div>
              <div className="text-right"><div className={`font-extrabold ${o.extra ? "text-amber-800" : "text-emerald-700"}`}>{o.extra ? "+" + inr(o.extra) : "₹0"}</div><div className="text-[10px] text-slate-500">Fare difference</div></div></div>
          </button>); })}

        {p.backupItinerary && p.backupItinerary.length > 0 && <div className={`${card} p-3`}><div className="mb-1 text-xs font-bold text-slate-600">LIVE BACKUP ITINERARY</div>{p.backupItinerary.map((x, i) => (<div key={i} className="flex gap-3 py-1.5 text-sm text-slate-900"><span className="w-20 shrink-0 text-xs font-bold text-blue-700">{x.time}</span><span>{x.title}{x.note ? ` · ${x.note}` : ""}</span></div>))}</div>}
        <div className="rounded-xl bg-slate-100 p-3 text-xs text-slate-800" data-testid="dis-synced"><div className="mb-1 font-bold">REST OF YOUR TRIP · SYNCED</div>{[...(st === "rebooked" && d.sync.length ? d.sync : useAi && ai!.steps.length ? ai!.steps : p.steps), ...(st === "rebooked" ? [] : shiftLines)].map((s) => (<div key={s} className="flex items-center gap-1.5 py-0.5"><Check size={13} className="text-emerald-700" />{s}</div>))}</div>

        {canChoose && <Primary onClick={() => accept(opts[pick])} disabled={!!busy} data-testid="accept-alt">{busy === "pay" ? "Opening secure payment…" : busy ? "Sending to Tripzy ops…" : `Accept Alternate Option${opts[pick]?.extra ? ` · pay ${inr(opts[pick].extra || 0)}` : ""}`}</Primary>}
        {canChoose && (opts[pick]?.extra || 0) > 0 && <p className="-mt-1 text-center text-[10px] font-semibold text-slate-500">Fare difference is charged through Razorpay <b>Test Mode</b>: no real money moves.</p>}

        {/* refund summary + claim */}
        {(canChoose || st === "refund_requested") && (
          <div className={`${card} p-3`} data-testid="dis-refund-summary">
            <div className="text-xs font-bold text-slate-600">REFUND SUMMARY</div>
            <dl className="mt-1 space-y-1 text-sm text-slate-900"><div className="flex justify-between"><dt>Original Paid Amount</dt><dd className="font-bold" data-testid="rf-paid">{inr(sum.paid)}</dd></div><div className="flex justify-between"><dt>Operator/Gateway Fee</dt><dd className="font-bold text-amber-800" data-testid="rf-fee">− {inr(sum.fee)}</dd></div><div className="flex justify-between border-t border-slate-200 pt-1"><dt className="font-extrabold">Estimated Net Refund</dt><dd className="font-extrabold text-emerald-700" data-testid="rf-net">{inr(sum.net)}</dd></div></dl>
            <p className="mt-1 text-[10px] text-slate-500">{sum.estimated ? "Estimate. " : ""}{sum.feeNote} Tripzy admin approves the final amount before anything is refunded.</p>
            {st === "refund_requested" ? <div className="mt-2 rounded-xl bg-amber-100 py-2 text-center text-sm font-extrabold text-amber-900" data-testid="rf-pending">Pending Admin Approval</div>
              : <Outline onClick={claim} disabled={!!busy || !sum.paid} data-testid="claim-refund">{busy === "refund" ? "Sending…" : "Claim Refund"}</Outline>}
            {!sum.paid && canChoose && <p className="mt-1 text-[10px] text-slate-500">No verified payment is recorded on this booking yet, so there is nothing to refund online. Ask Tripzy on WhatsApp.</p>}
          </div>)}
        {err && <p role="alert" className="text-sm font-bold text-red-700" data-testid="dis-error">{err}</p>}

        {/* activity log */}
        <div className={`${card} p-3`} data-testid="dis-log"><div className="flex items-center justify-between"><div className="text-xs font-bold text-slate-600">ACTIVITY LOG</div>{log.length > 4 && <button type="button" onClick={() => setShowLog((v) => !v)} className="text-[11px] font-bold text-blue-700 underline">{showLog ? "Show less" : `Show all ${log.length}`}</button>}</div>
          <ul className="mt-1 space-y-1">{(showLog ? log : log.slice(0, 4)).map((e, i) => (<li key={e.at + i} className="flex gap-2 text-xs text-slate-800"><span className="w-24 shrink-0 text-[10px] font-semibold text-slate-500">{when(e.at)}</span><span>{e.text}</span></li>))}</ul></div>
        <a target="_blank" rel="noreferrer" href={`https://wa.me/${p.whatsapp}?text=${encodeURIComponent("Hi Tripzy, I need help with my disrupted trip. Booking " + code)}`} className={`${card} flex items-center gap-3 p-3`}><span className="rounded-full bg-emerald-700 p-2 text-white"><MessageCircle size={18} /></span><div className="flex-1"><div className="font-bold text-slate-900">Chat on WhatsApp for Help</div><div className="text-xs text-slate-500">Talk to a Tripzy trip expert</div></div></a>
      </div>
    </div>
  );
}
