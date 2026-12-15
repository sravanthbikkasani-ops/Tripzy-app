import { useEffect, useState } from "react";
import { api } from "../services/api";
import { AlertTriangle, Banknote, Loader2, MapPin, Upload } from "lucide-react";
import { bufferLines, buffersOf, computeBuffers, fmtStamp, fmtTime, fromLocalInput, relativeTo, schedulePatch, scheduleOf, toLocalInput, urgencyOf } from "../utils/buffers";
import { disruptionOf, refundDecisionPatch, refundSummary, rebookedPatch, statusBadge, buildSyncLines } from "../utils/disruption";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ago = (iso?: string | null) => { if (!iso) return ""; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return Number.isNaN(m) ? "" : m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const inr = (n: number) => "₹" + Number(n || 0).toLocaleString("en-IN");
const osm = (lat: number, lng: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;
const card = "rounded-2xl border border-slate-200/80 bg-white shadow-sm";
const field = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-[15px] text-slate-900 outline-none focus:border-blue-600";

/** Sits at the top of the Admin Desk queue. Rebooking requests first (oldest request first: they are waiting), then refund claims. */
export function UrgentQueue({ rows, onOpen, live }: { rows: Row[]; onOpen: (r: Row) => void; live: "live" | "connecting" | "down" }) {
  const rb = rows.filter((r) => r.status === "rebooking_requested").sort((x, y) => String(disruptionOf(x).rebooking_requested_at || "").localeCompare(String(disruptionOf(y).rebooking_requested_at || "")));
  const rf = rows.filter((r) => r.status === "refund_requested");
  if (!rb.length && !rf.length) return live === "live" ? <p data-testid="urgent-empty" className="px-1 text-[11px] font-semibold text-emerald-700">● Live. No urgent rebookings or refund claims right now.</p> : null;
  return (
    <section aria-label="Urgent Rebookings" data-testid="urgent-rebookings" className="space-y-2 rounded-2xl border-2 border-red-300 bg-red-50 p-2.5">
      <div className="flex items-center justify-between"><div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-red-800"><AlertTriangle size={14} /> Urgent Rebookings <span className="rounded-full bg-red-600 px-1.5 text-white" data-testid="urgent-count">{rb.length}</span></div><span className="text-[10px] font-bold text-slate-600">{live === "live" ? "● Live" : "Refreshing"}</span></div>
      {rb.map((r) => { const d = disruptionOf(r); return (
        <button key={r.booking_code} type="button" data-testid={`urgent-${r.booking_code}`} onClick={() => onOpen(r)} className="block w-full rounded-xl border border-red-200 bg-white p-2.5 text-left">
          <div className="flex justify-between gap-2"><b className="truncate text-slate-900">{r.traveler_name || "Traveler"}</b><span className="shrink-0 font-bold text-blue-700">{r.booking_code}</span></div>
          <div className="text-sm font-semibold text-slate-800">{d.replacement_option?.title || "Alternate option"}{d.fare_delta_inr ? ` · +${inr(d.fare_delta_inr)} paid` : " · no extra fare"}</div>
          <div className="flex items-center gap-2 text-[11px] text-slate-600"><span>Requested {ago(d.rebooking_requested_at)}</span>{d.live_lat !== null && d.live_lng !== null && <span className="flex items-center gap-0.5 font-semibold text-emerald-700"><MapPin size={11} /> live location</span>}</div>
        </button>); })}
      {rf.length > 0 && <div className="pt-1 text-[11px] font-extrabold uppercase tracking-wide text-amber-800">Refund claims awaiting approval ({rf.length})</div>}
      {rf.map((r) => { const d = disruptionOf(r); return (
        <button key={r.booking_code} type="button" data-testid={`refund-${r.booking_code}`} onClick={() => onOpen(r)} className="block w-full rounded-xl border border-amber-200 bg-white p-2.5 text-left">
          <div className="flex justify-between gap-2"><b className="truncate text-slate-900">{r.traveler_name || "Traveler"}</b><span className="shrink-0 font-bold text-blue-700">{r.booking_code}</span></div>
          <div className="text-sm text-slate-800">Estimated net refund {inr(d.refund_est_net ?? 0)} · requested {ago(d.refund_requested_at)}</div>
        </button>); })}
    </section>
  );
}

/** Inside the booking workspace: arrange the replacement (rebooked) or decide the refund. Nothing here runs without a click from a signed-in admin. */
export function DisruptionPanel({ row, save, upload, onSaved }: { row: Row; save: (patch: Row) => Promise<Row>; upload: (f: File, code: string, id: string) => Promise<string>; onSaved: (r: Row) => void }) {
  const d = disruptionOf(row); const st = String(row.status || ""); const code = String(row.booking_code || ""); const badge = statusBadge(st); const sum = refundSummary(row);
  const [f, setF] = useState({ pnr: "", carrier: "", departure: "", depLocal: "", arrLocal: "", pdf: "", note: "", shift: "0" }); const [busy, setBusy] = useState(""); const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [rf, setRf] = useState({ amount: String(d.refund_est_net ?? sum.net ?? ""), ref: "", note: "" });
  useEffect(() => { setRf((x) => ({ ...x, amount: x.amount || String(d.refund_est_net ?? sum.net ?? "") })); }, [d.refund_est_net]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = ["rebooking_requested", "rebooked", "refund_requested", "refund_approved", "refund_rejected", "delayed", "cancelled"].includes(st);
  if (!active && !d.log.length) return null;
  const run = async (key: string, make: () => Row) => { setBusy(key); setMsg(null); try { const saved = await save(make()); onSaved(saved); setMsg({ t: key === "rebook" ? "Marked rebooked. The traveler's QR and page updated live." : key === "approve" ? "Refund approved. The traveler's screen updated live." : "Refund declined. The traveler's screen updated live." }); } catch (e) { setMsg({ t: e instanceof Error ? e.message : "Couldn't save.", bad: true }); } finally { setBusy(""); } };
  const doUpload = async (file?: File | null) => { if (!file) return; setBusy("upload"); setMsg(null); try { const url = await upload(file, code, "rebook"); setF((x) => ({ ...x, pdf: url })); setMsg({ t: "Ticket PDF uploaded." }); } catch (e) { setMsg({ t: e instanceof Error ? e.message : "Upload failed.", bad: true }); } finally { setBusy(""); } };
  const preview = buildSyncLines(row, { departure: f.departure, shift_min: Number(f.shift), departure_iso: fromLocalInput(f.depLocal), arrival_iso: fromLocalInput(f.arrLocal) });
  return (
    <section className={`${card} space-y-3 p-3`} data-testid="disruption-panel" aria-label="Disruption desk">
      <div className="flex items-center justify-between"><h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900"><AlertTriangle size={16} className="text-red-600" /> Disruption desk</h3><span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800" data-testid="dp-status">{badge.label}</span></div>

      {(st === "rebooking_requested" || st === "rebooked") && (
        <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-2.5 text-sm text-slate-900">
          <div className="font-extrabold">Traveler chose: {d.replacement_option?.title || "-"}</div>
          {d.replacement_option?.detail && <div className="text-xs text-slate-700">{d.replacement_option.detail}</div>}
          <div className="text-xs">Fare difference {d.fare_delta_inr ? <b>{inr(d.fare_delta_inr)} paid</b> : "none"}{d.rebooking_payment?.payment_id && <> · Razorpay {d.rebooking_payment.test_mode === false ? "LIVE" : "Test Mode"} <span className="font-mono">{String(d.rebooking_payment.payment_id)}</span></>}</div>
          {d.live_lat !== null && d.live_lng !== null && <a className="flex items-center gap-1 text-xs font-bold text-blue-700 underline" target="_blank" rel="noreferrer" href={osm(d.live_lat, d.live_lng)}><MapPin size={12} /> Traveler's live location ({d.live_lat.toFixed(4)}, {d.live_lng.toFixed(4)})</a>}
        </div>)}
      {st === "rebooking_requested" && (
        <div className="space-y-2" data-testid="dp-rebook-form">
          <div className="text-xs font-extrabold uppercase tracking-wide text-slate-600">Book the replacement, then enter it here</div>
          <div className="grid grid-cols-2 gap-2"><label className="text-xs font-bold text-slate-700">New PNR / ticket no.<input aria-label="New PNR" className={field} value={f.pnr} onChange={(e) => setF({ ...f, pnr: e.target.value })} placeholder="e.g. 8421937650" /></label>
            <label className="text-xs font-bold text-slate-700">Carrier / service<input aria-label="Carrier" className={field} value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} placeholder="e.g. IndiGo 6E 214" /></label></div>
          <div className="grid grid-cols-2 gap-2"><label className="text-xs font-bold text-slate-700">New departure<input type="datetime-local" aria-label="New departure" className={field} value={f.depLocal} onChange={(e) => setF({ ...f, depLocal: e.target.value })} /></label>
            <label className="text-xs font-bold text-slate-700">New arrival (optional)<input type="datetime-local" aria-label="New arrival" className={field} value={f.arrLocal} onChange={(e) => setF({ ...f, arrLocal: e.target.value })} /></label></div>
          <div className="flex items-center gap-2"><label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-300 py-2 text-xs font-bold text-slate-700"><Upload size={14} /> {busy === "upload" ? "Uploading…" : f.pdf ? "PDF attached. Replace" : "Upload ticket PDF"}<input aria-label="Ticket PDF" type="file" accept="application/pdf" className="hidden" onChange={(e) => void doUpload(e.target.files?.[0])} /></label></div>
          <label className="block text-xs font-bold text-slate-700">Note to traveler (optional)<input aria-label="Note to traveler" className={field} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
          <div className="rounded-lg bg-slate-100 p-2 text-[11px] text-slate-700"><b>Will show under "Rest of your trip · synced":</b>{preview.map((l) => <div key={l}>• {l}</div>)}<div className="mt-0.5 text-slate-500">This tells the traveler what ops will re-time. It doesn't change the cab or hotel bookings by itself.</div></div>
          <button type="button" data-testid="dp-mark-rebooked" disabled={!!busy} onClick={() => run("rebook", () => { if (!f.pnr.trim()) throw new Error("Enter the new PNR / ticket number."); return rebookedPatch(row, { pnr: f.pnr, carrier: f.carrier, departure: f.departure, pdf_url: f.pdf, note: f.note, departure_iso: fromLocalInput(f.depLocal), arrival_iso: fromLocalInput(f.arrLocal) }); })} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 py-3 font-bold text-white disabled:opacity-50">{busy === "rebook" && <Loader2 size={16} className="animate-spin" />} Mark Rebooked & swap traveler's QR</button>
        </div>)}
      {st === "rebooked" && d.replacement_ticket && <div className="rounded-xl bg-emerald-50 p-2.5 text-sm text-emerald-950" data-testid="dp-rebooked-done">Rebooked · PNR <b className="font-mono">{String(d.replacement_ticket.pnr)}</b>{d.replacement_ticket.carrier ? ` · ${d.replacement_ticket.carrier}` : ""}</div>}

      {(st === "refund_requested" || st === "refund_approved" || st === "refund_rejected") && (
        <div className="space-y-2" data-testid="dp-refund">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-sm text-slate-900"><div className="flex items-center gap-1.5 font-extrabold"><Banknote size={15} /> Refund claim</div>
            <dl className="mt-1 space-y-0.5 text-xs"><div className="flex justify-between"><dt>Original paid</dt><dd className="font-bold">{inr(d.refund_paid_amount ?? sum.paid)}</dd></div><div className="flex justify-between"><dt>Operator/Gateway fee</dt><dd className="font-bold">− {inr(d.refund_fee ?? sum.fee)}</dd></div><div className="flex justify-between"><dt>Estimated net</dt><dd className="font-extrabold text-emerald-700">{inr(d.refund_est_net ?? sum.net)}</dd></div></dl></div>
          {st === "refund_requested" && (<>
            <div className="grid grid-cols-2 gap-2"><label className="text-xs font-bold text-slate-700">Approved amount (₹)<input aria-label="Approved amount" inputMode="numeric" className={field} value={rf.amount} onChange={(e) => setRf({ ...rf, amount: e.target.value.replace(/[^\d]/g, "") })} /></label>
              <label className="text-xs font-bold text-slate-700">Refund reference ID<input aria-label="Refund reference" className={field} value={rf.ref} onChange={(e) => setRf({ ...rf, ref: e.target.value })} placeholder="UPI / bank ref" /></label></div>
            <label className="block text-xs font-bold text-slate-700">Admin note (required to decline)<input aria-label="Admin note" className={field} value={rf.note} onChange={(e) => setRf({ ...rf, note: e.target.value })} /></label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" data-testid="dp-approve" disabled={!!busy} onClick={() => run("approve", () => refundDecisionPatch(row, { approve: true, amount: Number(rf.amount), reference: rf.ref, note: rf.note }))} className="rounded-xl bg-emerald-700 py-3 font-bold text-white disabled:opacity-50">{busy === "approve" ? "Saving…" : "Approve refund"}</button>
              <button type="button" data-testid="dp-reject" disabled={!!busy} onClick={() => run("reject", () => refundDecisionPatch(row, { approve: false, reference: rf.ref, note: rf.note }))} className="rounded-xl border-2 border-red-600 bg-white py-3 font-bold text-red-700 disabled:opacity-50">{busy === "reject" ? "Saving…" : "Decline"}</button></div>
            <p className="text-[11px] text-slate-500">Approving records the decision and shows it to the traveler. Send the money from your payment account yourself, then paste its reference here.</p></>)}
          {st === "refund_approved" && <div className="rounded-xl bg-emerald-50 p-2.5 text-sm text-emerald-950">Approved {inr(d.refund_approved_amount || 0)} · ref <span className="font-mono">{d.refund_reference_id}</span></div>}
          {st === "refund_rejected" && <div className="rounded-xl bg-red-50 p-2.5 text-sm text-red-900">Declined: {d.refund_admin_note}</div>}
        </div>)}
      {msg && <p role={msg.bad ? "alert" : "status"} data-testid="dp-msg" className={`text-sm font-bold ${msg.bad ? "text-red-700" : "text-emerald-700"}`}>{msg.t}</p>}
      {d.log.length > 0 && <ul className="space-y-0.5 border-t border-slate-200 pt-2 text-[11px] text-slate-700">{d.log.slice(-6).reverse().map((e, i) => <li key={e.at + i}><span className="font-semibold text-slate-500">{ago(e.at)}</span> · {e.text}</li>)}</ul>}
    </section>
  );
}

const TONE = { overdue: "border-red-400 bg-red-50 text-red-900", soon: "border-amber-400 bg-amber-50 text-amber-900", later: "border-slate-200 bg-white text-slate-800", none: "border-slate-200 bg-white text-slate-800" } as const;
/** Ops clock: the next T − 2h alerts and T − 15m dispatches (and any that are overdue), for bookings that still have a cab to send. */
export function DueSoon({ rows, onOpen, now }: { rows: Row[]; onOpen: (r: Row) => void; now: number }) {
  const items: { r: Row; kind: "alert" | "dispatch"; at: number }[] = [];
  for (const r of rows) { if (!["confirmed", "cab_assigned", "rebooked", "delayed", "rebooking_requested"].includes(String(r.status))) continue; const b = buffersOf(r); if (!b) continue; const dep = b.departure; if (dep === null || dep < now - 3 * 3600_000) continue;
    if (b.adminAlert !== null && b.adminAlert < now + 6 * 3600_000 && r.status !== "cab_assigned") items.push({ r, kind: "alert", at: b.adminAlert }); if (b.cabDispatch !== null && b.cabDispatch < now + 6 * 3600_000 && b.cabDispatch > now - 3 * 3600_000) items.push({ r, kind: "dispatch", at: b.cabDispatch }); }
  items.sort((x, y) => x.at - y.at); if (!items.length) return null;
  return (
    <section aria-label="Due soon" data-testid="due-soon" className="space-y-1.5 rounded-2xl border border-blue-200 bg-blue-50/60 p-2.5">
      <div className="text-xs font-extrabold uppercase tracking-wide text-blue-900">Due in the next 6 hours</div>
      {items.slice(0, 8).map((x) => { const u = urgencyOf(x.at, now); return (
        <button key={x.r.booking_code + x.kind} type="button" onClick={() => onOpen(x.r)} data-testid={`due-${x.kind}-${x.r.booking_code}`} data-urgency={u} className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-sm ${TONE[u]}`}>
          <span className="min-w-0 truncate"><b>{x.kind === "alert" ? "T − 2h alert" : "T − 15m dispatch"}</b> · {x.r.booking_code}</span><span className="shrink-0 font-mono text-xs font-bold">{fmtTime(x.at)} · {relativeTo(x.at, now)}</span></button>); })}
    </section>);
}
/** One line of times for a queue row. */
export function QueueTimes({ row, now }: { row: Row; now: number }) {
  const b = buffersOf(row); if (!b || b.departure === null) return null;
  return <div className="mt-1 flex flex-wrap gap-1 text-[10px] font-bold" data-testid={`qt-${row.booking_code}`}>{bufferLines(b).filter((l) => l.key !== "arrival").map((l) => <span key={l.key} data-urgency={urgencyOf(l.at, now)} className={`rounded-full border px-1.5 py-0.5 ${TONE[urgencyOf(l.at, now)]}`}>{l.key === "alert" ? "T−2h" : l.key === "dispatch" ? "T−15m" : "Pickup"} {fmtTime(l.at)}</span>)}{b.delayMin > 0 && <span className="rounded-full bg-amber-200 px-1.5 py-0.5 text-amber-950">+{b.delayMin} min delay</span>}</div>;
}

/** Operator workspace: the intercity times the buffer math runs on. Saving recomputes everything the traveler and the queue show. */
const ijOf = (row: Row): Row => { try { const j = row.itinerary_json; return (typeof j === "string" ? JSON.parse(j) : j) || {}; } catch { return {}; } };
export function SchedulePanel({ row, save, onSaved }: { row: Row; save: (patch: Row) => Promise<Row>; onSaved: (r: Row) => void }) {
  const sc = scheduleOf(row); const [f, setF] = useState({ dep: toLocalInput(sc.departure), arr: toLocalInput(sc.arrival), drive: sc.drive_min === null || sc.drive_min === undefined ? "" : String(sc.drive_min), delay: String(sc.delay_min || 0) });
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const ij = ijOf(row); const [addr, setAddr] = useState({ from: String(row.pickup_address || ij.pickup || ij.pickup_address || ""), to: String(row.boarding_station || ij.boarding || ij.boarding_station || "") }); const [eta, setEta] = useState<{ t: string; bad?: boolean } | null>(null); const [etaBusy, setEtaBusy] = useState(false);
  /* TomTom is called only here, when an admin presses the button: one traffic-aware drive time for the cab pickup. Server cache: 15 min. */
  const estimate = async () => { if (addr.from.trim().length < 3 || addr.to.trim().length < 3) { setEta({ t: "Enter the pickup address and the station first.", bad: true }); return; } setEtaBusy(true); setEta(null);
    try { const r = (await api.eta(addr.from.trim(), addr.to.trim())).route; setF((x) => ({ ...x, drive: String(Math.max(1, Math.round(r.duration_min))) })); setEta({ t: r.traffic_live ? `${Math.round(r.duration_min)} min with live traffic (${r.free_flow_min} min without) · Traffic by TomTom` : `${Math.round(r.duration_min)} min (no live traffic available: estimated from the road network)` }); }
    catch (e) { setEta({ t: e instanceof Error ? e.message : "Couldn't estimate the drive time.", bad: true }); } finally { setEtaBusy(false); } };
  useEffect(() => { const x = scheduleOf(row); setF({ dep: toLocalInput(x.departure), arr: toLocalInput(x.arrival), drive: x.drive_min === null || x.drive_min === undefined ? "" : String(x.drive_min), delay: String(x.delay_min || 0) }); }, [row.booking_code, row.status, row.intercity_departure, row.delay_min]); // eslint-disable-line react-hooks/exhaustive-deps
  const dep = fromLocalInput(f.dep), arr = fromLocalInput(f.arr);
  const prev = dep || arr ? computeBuffers({ departure: dep, arrival: arr, driveMin: f.drive === "" ? null : Number(f.drive), delayMin: Number(f.delay) || 0 }) : null; const lines = bufferLines(prev);
  const run = async () => { setBusy(true); setMsg(null); try { if (!dep && !arr) throw new Error("Enter the intercity departure and/or arrival time."); const saved = await save(schedulePatch(row, { departure: dep, arrival: arr, drive_min: f.drive === "" ? null : Number(f.drive), delay_min: Number(f.delay) || 0 })); onSaved(saved); setMsg({ t: "Schedule saved. The traveler's times and the queue updated." }); } catch (e) { setMsg({ t: e instanceof Error ? e.message : "Couldn't save.", bad: true }); } finally { setBusy(false); } };
  return (
    <section className={`${card} space-y-2 p-3`} data-testid="schedule-panel" aria-label="Schedule and buffers">
      <h3 className="text-sm font-extrabold text-slate-900">Schedule & buffers</h3>
      <div className="grid grid-cols-2 gap-2"><label className="text-xs font-bold text-slate-700">Intercity departure<input type="datetime-local" aria-label="Intercity departure" className={field} value={f.dep} onChange={(e) => setF({ ...f, dep: e.target.value })} /></label>
        <label className="text-xs font-bold text-slate-700">Intercity arrival<input type="datetime-local" aria-label="Intercity arrival" className={field} value={f.arr} onChange={(e) => setF({ ...f, arr: e.target.value })} /></label>
        <label className="text-xs font-bold text-slate-700">Drive time home → station (min)<input aria-label="Drive minutes" inputMode="numeric" className={field} value={f.drive} onChange={(e) => setF({ ...f, drive: e.target.value.replace(/[^\d]/g, "") })} placeholder="unknown = 45 assumed" /></label>
        <label className="text-xs font-bold text-slate-700">Delay announced (min)<input aria-label="Delay minutes" inputMode="numeric" className={field} value={f.delay} onChange={(e) => setF({ ...f, delay: e.target.value.replace(/[^\d]/g, "") })} /></label></div>
      <div className="space-y-1 rounded-lg border border-slate-200 p-2"><div className="grid grid-cols-2 gap-2"><input aria-label="Pickup address" className={field} value={addr.from} onChange={(e) => setAddr({ ...addr, from: e.target.value })} placeholder="Pickup address" /><input aria-label="Station" className={field} value={addr.to} onChange={(e) => setAddr({ ...addr, to: e.target.value })} placeholder="Station / airport" /></div>
        <button type="button" data-testid="eta-btn" disabled={etaBusy} onClick={estimate} className="w-full rounded-lg border border-blue-700 bg-blue-50 py-1.5 text-xs font-extrabold text-blue-800 disabled:opacity-50">{etaBusy ? "Checking traffic…" : "Estimate drive time with live traffic"}</button>
        {eta && <p role={eta.bad ? "alert" : "status"} data-testid="eta-msg" className={`text-xs font-bold ${eta.bad ? "text-red-700" : "text-emerald-700"}`}>{eta.t}</p>}</div>
      {lines.length > 0 && <ul className="rounded-lg bg-slate-100 p-2 text-xs text-slate-800" data-testid="schedule-preview">{lines.map((l) => <li key={l.key} className="flex justify-between gap-2"><span>{l.label}</span><span className="font-mono font-bold">{fmtStamp(l.at)}{l.was !== null && l.was !== l.at ? <span className="ml-1 text-slate-400 line-through">{fmtStamp(l.was)}</span> : null}</span></li>)}{prev?.warnings.map((w) => <li key={w} className="font-semibold text-amber-800">{w}</li>)}</ul>}
      <button type="button" data-testid="schedule-save" disabled={busy} onClick={run} className="w-full rounded-xl bg-blue-700 py-2.5 font-bold text-white disabled:opacity-50">{busy ? "Saving…" : "Save schedule"}</button>
      {msg && <p role={msg.bad ? "alert" : "status"} data-testid="schedule-msg" className={`text-sm font-bold ${msg.bad ? "text-red-700" : "text-emerald-700"}`}>{msg.t}</p>}
    </section>);
}
