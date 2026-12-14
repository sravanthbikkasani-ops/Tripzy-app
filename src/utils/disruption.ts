import { computeBuffers, fmtStamp, fmtTime, scheduleOf, schedulePatch } from "./buffers";

/**
 * Disruption recovery: pure helpers (no React, no network) shared by the traveler screen, the Admin Portal and the tests.
 *
 * Data lives on the booking row (`trip_bookings`). Every value is stored in its own column (see supabase-disruption.sql) AND mirrored under
 * `itinerary_json.disruption`, so an older database that hasn't had the migration yet still keeps the data (the app already strips unknown columns on a schema error).
 */
export type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const DISRUPTION_STATUSES = ["delayed", "cancelled", "rebooking_requested", "rebooked", "refund_requested", "refund_approved", "refund_rejected"] as const;
export type DisruptionStatus = (typeof DISRUPTION_STATUSES)[number];
/** Columns added by supabase-disruption.sql. They are optional for the client: a missing column never blocks a save (the mirror keeps the data). */
export const DISRUPTION_COLS = ["replacement_option", "live_lat", "live_lng", "fare_delta_inr", "rebooking_payment", "rebooking_requested_at", "replacement_ticket", "refund_requested_at", "refund_paid_amount", "refund_fee", "refund_est_net", "refund_approved_amount", "refund_reference_id", "refund_admin_note", "disruption_log"] as const;
/** Only an admin may move a booking into these (enforced by the database trigger in supabase-disruption.sql, and again in the UI). */
export const ADMIN_ONLY_STATUSES = ["rebooked", "refund_approved", "refund_rejected"] as const;
/** From which statuses the traveler may start a rebooking or a refund claim. */
export const TRAVELER_CAN_CHOOSE_FROM = ["delayed", "cancelled", "refund_rejected"] as const;
export const GATEWAY_FEE_PCT = 2.36; // Razorpay 2% + 18% GST on the fee; shown as an estimate, the admin confirms the final figure

const o = (x: unknown): Obj => (x && typeof x === "object" && !Array.isArray(x) ? (x as Obj) : {});
const a = (x: unknown): any[] => (Array.isArray(x) ? x : []); // eslint-disable-line @typescript-eslint/no-explicit-any
const num = (x: unknown): number | null => { if (x === null || x === undefined || x === "") return null; const n = Number(x); return Number.isFinite(n) ? n : null; };
const maybeJson = (x: unknown): unknown => { if (typeof x !== "string") return x; try { return JSON.parse(x); } catch { return x; } };

export type Path = "none" | "rebook" | "refund";
export const pathOf = (status?: string): Path => (status === "rebooking_requested" || status === "rebooked" ? "rebook" : status && status.startsWith("refund_") ? "refund" : "none");
export const isDisrupted = (status?: string) => !!status && (DISRUPTION_STATUSES as readonly string[]).includes(status);

export interface Badge { label: string; tone: "red" | "amber" | "blue" | "green" | "slate"; hint: string }
export function statusBadge(status?: string): Badge {
  switch (status) {
    case "delayed": return { label: "Delayed", tone: "amber", hint: "Your service is running late. Pick an alternate or claim a refund." };
    case "cancelled": return { label: "Cancelled", tone: "red", hint: "Your service was cancelled. Pick an alternate or claim a refund." };
    case "rebooking_requested": return { label: "Rebooking requested", tone: "blue", hint: "Tripzy ops is arranging your replacement." };
    case "rebooked": return { label: "Rebooked", tone: "green", hint: "Your replacement ticket is live." };
    case "refund_requested": return { label: "Pending Admin Approval", tone: "amber", hint: "Your refund request is waiting for Tripzy admin to review." };
    case "refund_approved": return { label: "Refund approved", tone: "green", hint: "Your refund has been approved." };
    case "refund_rejected": return { label: "Refund declined", tone: "red", hint: "Your refund was declined. You can still choose an alternate option." };
    case "confirmed": case "cab_assigned": return { label: "On schedule", tone: "green", hint: "No disruption on this booking." };
    default: return { label: String(status || "Monitoring").replace(/_/g, " "), tone: "slate", hint: "Tripzy is monitoring this booking." };
  }
}

export const STEP_LABELS = ["Alert Logged", "Choice Confirmed", "Ops Processing", "Unified QR Live"] as const;
export interface StepperState { labels: string[]; done: number; active: number; path: Path }
/** done = how many steps are complete, active = the step currently in progress (== done unless everything is complete). */
export function stepperFor(status?: string): StepperState {
  const path = pathOf(status); const labels: string[] = [...STEP_LABELS]; if (path === "refund") labels[3] = "Refund Settled";
  let done = 0;
  if (status === "delayed" || status === "cancelled") done = 1;
  else if (status === "rebooking_requested" || status === "refund_requested") done = 2;
  else if (status === "rebooked" || status === "refund_approved" || status === "refund_rejected") done = 4;
  return { labels, done, active: Math.min(done, 3), path };
}

export interface LogEntry { at: string; kind: string; text: string }
export const logEntry = (kind: string, text: string, at = new Date().toISOString()): LogEntry => ({ at, kind, text: String(text).slice(0, 220) });
export const appendLog = (existing: unknown, ...entries: LogEntry[]): LogEntry[] => [...a(maybeJson(existing)).filter((x) => x && x.text), ...entries].slice(-40);

export interface Disruption {
  replacement_option: Obj | null; live_lat: number | null; live_lng: number | null; fare_delta_inr: number | null; rebooking_payment: Obj | null; rebooking_requested_at: string | null;
  replacement_ticket: Obj | null; refund_requested_at: string | null; refund_paid_amount: number | null; refund_fee: number | null; refund_est_net: number | null;
  refund_approved_amount: number | null; refund_reference_id: string; refund_admin_note: string; log: LogEntry[]; sync: string[];
}
/* NOTE: live_update_note is deliberately never touched here: Tripzy ops writes the backup options in it, and the page parses them. The activity log carries the story instead. */
/** Reads a booking row: a real column wins, then the copy mirrored in itinerary_json.disruption. */
export function disruptionOf(row: unknown): Disruption {
  const r = o(row); const m = o(o(r.itinerary_json).disruption); const pick = (k: string) => (r[k] !== undefined && r[k] !== null && r[k] !== "" ? r[k] : m[k]);
  const obj = (k: string) => { const v = maybeJson(pick(k)); return v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null; };
  const ticket = obj("replacement_ticket");
  return {
    replacement_option: obj("replacement_option"), live_lat: num(pick("live_lat")), live_lng: num(pick("live_lng")), fare_delta_inr: num(pick("fare_delta_inr")), rebooking_payment: obj("rebooking_payment"),
    rebooking_requested_at: pick("rebooking_requested_at") || null, replacement_ticket: ticket, refund_requested_at: pick("refund_requested_at") || null,
    refund_paid_amount: num(pick("refund_paid_amount")), refund_fee: num(pick("refund_fee")), refund_est_net: num(pick("refund_est_net")), refund_approved_amount: num(pick("refund_approved_amount")),
    refund_reference_id: String(pick("refund_reference_id") || ""), refund_admin_note: String(pick("refund_admin_note") || ""),
    log: a(maybeJson(pick("disruption_log"))).filter((x) => x && x.text) as LogEntry[], sync: a(ticket?.sync).map(String),
  };
}
/** Splits a patch into real columns + the same values mirrored under itinerary_json.disruption. */
export function withMirror(row: unknown, cols: Obj): Obj {
  const ij = o(o(row).itinerary_json); const mirror: Obj = { ...o(ij.disruption) };
  for (const k of DISRUPTION_COLS) if (k in cols) mirror[k] = cols[k];
  return { ...cols, itinerary_json: { ...ij, disruption: mirror } };
}

export interface RefundSummary { paid: number; fee: number; net: number; feeNote: string; estimated: boolean }
/** Original Paid Amount, Operator/Gateway Fee and Estimated Net Refund. The fee is an estimate until the admin confirms the final amount. */
export function refundSummary(row: unknown, paidOverride?: number | null): RefundSummary {
  const r = o(row); const d = disruptionOf(r); const ij = o(r.itinerary_json);
  const paid = Math.max(0, Math.round(paidOverride ?? num(r.verified_amount) ?? num(ij.verifiedAmount) ?? num(ij.totalCost) ?? 0));
  const viaGateway = !!d.rebooking_payment || !!o(ij.payment).razorpay_payment_id || r.payment_gateway === "razorpay";
  const fee = d.refund_fee ?? Math.round(viaGateway ? paid * (GATEWAY_FEE_PCT / 100) : 0);
  return { paid, fee: Math.min(fee, paid), net: Math.max(0, paid - Math.min(fee, paid)), feeNote: viaGateway ? `Payment gateway fee (about ${GATEWAY_FEE_PCT}%) is not returned by Razorpay. Operator fee ₹0 for a disruption.` : "No gateway fee on a UPI payment. Operator fee ₹0 for a disruption.", estimated: d.refund_fee === null };
}

/* ---------- patches the traveler writes ---------- */
export function rebookingPatch(row: unknown, opt: { title: string; detail?: string; extra?: number }, o2: { lat?: number | null; lng?: number | null; payment?: Obj | null; at?: string }): Obj {
  const at = o2.at || new Date().toISOString(); const d = disruptionOf(row); const delta = Math.max(0, Math.round(Number(opt.extra) || 0));
  const cols: Obj = {
    status: "rebooking_requested", replacement_option: { title: opt.title, detail: opt.detail || "", extra: delta }, fare_delta_inr: delta, rebooking_requested_at: at,
    live_lat: o2.lat ?? d.live_lat ?? null, live_lng: o2.lng ?? d.live_lng ?? null, rebooking_payment: o2.payment ?? null,
    disruption_log: appendLog(d.log, logEntry("choice", `Chose "${opt.title}"${delta ? ` (+₹${delta.toLocaleString("en-IN")} paid in Test Mode)` : " (no extra fare)"}`, at), logEntry("ops", "Request sent to Tripzy ops (Urgent Rebookings)", at)),
  };
  return withMirror(row, cols);
}
export function refundRequestPatch(row: unknown, paidOverride?: number | null, at = new Date().toISOString()): Obj {
  const s = refundSummary(row, paidOverride); const d = disruptionOf(row);
  return withMirror(row, { status: "refund_requested", refund_requested_at: at, refund_paid_amount: s.paid, refund_fee: s.fee, refund_est_net: s.net, disruption_log: appendLog(d.log, logEntry("refund", `Refund requested: ₹${s.net.toLocaleString("en-IN")} estimated net`, at), logEntry("ops", "Pending admin approval", at)) });
}
export const locationPatch = (row: unknown, lat: number, lng: number): Obj => withMirror(row, { live_lat: Number(lat.toFixed(6)), live_lng: Number(lng.toFixed(6)) });

/* ---------- patches the admin writes ---------- */
export interface RebookInput { pnr: string; carrier: string; departure: string; pdf_url?: string; note?: string; shift_min?: number; /** exact new departure / arrival instants (ISO): the buffer times are recomputed from these */ departure_iso?: string | null; arrival_iso?: string | null }
/** "REST OF YOUR TRIP · SYNCED": what moves downstream when the departure changes. Written by ops, shown to the traveler; it is not an automatic booking change. */
export function buildSyncLines(row: unknown, input: Pick<RebookInput, "departure" | "shift_min" | "departure_iso" | "arrival_iso">): string[] {
  const j = o(o(row).itinerary_json); const shift = Math.round(Number(input.shift_min) || 0); const lines: string[] = [];
  if (input.departure_iso) { // exact: recompute the zero-delay buffers from the new ticket
    const sc = scheduleOf(row); const bt = computeBuffers({ departure: input.departure_iso, arrival: input.arrival_iso ?? null, driveMin: sc.drive_min });
    lines.push(`Cab pickup moved to ${fmtStamp(bt.departureCabPickup)} (dispatched at ${fmtTime(bt.cabDispatch)}) to match your new ticket`);
    if (bt.arrivalCabPickup !== null) lines.push(`Arrival cab will be at the station at ${fmtStamp(bt.arrivalCabPickup)}`);
    if (a(j.journey).some((s) => /check-?in|stay|hotel/i.test(String(o(s).t || "")))) lines.push(`Stay check-in: hotel told about your new arrival${bt.arrival !== null ? ` (${fmtStamp(bt.arrival)})` : ""}`);
    lines.push(`Tripzy ops alert for the new departure: ${fmtStamp(bt.adminAlert)}`); return lines.slice(0, 5);
  }
  const when = input.departure ? ` (new departure ${input.departure})` : ""; const sh = shift ? ` by ${Math.abs(shift)} min ${shift > 0 ? "later" : "earlier"}` : "";
  for (const s of a(j.journey)) { const t = String(o(s).t || ""); if (/pickup|cab|transfer|drop/i.test(t)) lines.push(`${t}: ${shift ? "moved" + sh : "re-timed"} to match your new ticket${when}`); else if (/check-?in|stay|hotel/i.test(t)) lines.push(`${t}: hotel told about your new arrival${when}`); }
  if (!lines.length) lines.push(`Your cab and hotel check-in are re-timed to your new departure${when}`);
  return lines.slice(0, 5);
}
export function rebookedPatch(row: unknown, input: RebookInput, at = new Date().toISOString()): Obj {
  const d = disruptionOf(row); const pnr = String(input.pnr || "").trim().toUpperCase().slice(0, 20);
  const sc = scheduleOf(row); const depIso = input.departure_iso ? new Date(input.departure_iso).toISOString() : null; const arrIso = input.arrival_iso ? new Date(input.arrival_iso).toISOString() : null;
  const ticket = { pnr, carrier: String(input.carrier || "").slice(0, 60), departure: String(input.departure || (depIso ? fmtStamp(Date.parse(depIso)) : "")).slice(0, 60), departure_iso: depIso, arrival_iso: arrIso, pdf_url: input.pdf_url || "", note: String(input.note || "").slice(0, 200), sync: buildSyncLines(row, input), issued_at: at };
  const sched = depIso ? schedulePatch(row, { departure: depIso, arrival: arrIso, drive_min: sc.drive_min, delay_min: 0, arrival_delay_min: null }) : null; // the new ticket replaces the old schedule and clears the delay
  const base = withMirror(row, { status: "rebooked", replacement_ticket: ticket, ...(sched ? { intercity_departure: sched.intercity_departure, intercity_arrival: sched.intercity_arrival, drive_min: sched.drive_min, delay_min: 0, arrival_delay_min: null } : {}), disruption_log: appendLog(d.log, logEntry("ticket", `Replacement booked by Tripzy ops. PNR ${pnr}`, at), logEntry("qr", "Unified QR updated with the new ticket", at)) });
  if (sched) base.itinerary_json = { ...base.itinerary_json, schedule: (sched.itinerary_json as Obj).schedule };
  return base;
}
export interface RefundDecision { approve: boolean; amount?: number | null; reference?: string; note?: string }
export function refundDecisionPatch(row: unknown, dec: RefundDecision, at = new Date().toISOString()): Obj {
  const d = disruptionOf(row); const note = String(dec.note || "").trim().slice(0, 300);
  if (!dec.approve) { if (!note) throw new Error("Add a short reason before declining a refund."); return withMirror(row, { status: "refund_rejected", refund_approved_amount: null, refund_reference_id: String(dec.reference || "").slice(0, 60), refund_admin_note: note, disruption_log: appendLog(d.log, logEntry("refund", `Refund declined by Tripzy admin: ${note}`, at)) }); }
  const amount = Math.round(Number(dec.amount)); const ref = String(dec.reference || "").trim().slice(0, 60);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter the approved refund amount.");
  const paid = refundSummary(row).paid; if (paid && amount > paid) throw new Error(`The approved amount can't exceed the paid amount (₹${paid.toLocaleString("en-IN")}).`);
  if (!ref) throw new Error("Enter the refund reference ID (UPI or bank reference).");
  return withMirror(row, { status: "refund_approved", refund_approved_amount: amount, refund_reference_id: ref, refund_admin_note: note, disruption_log: appendLog(d.log, logEntry("refund", `Refund approved: ₹${amount.toLocaleString("en-IN")} · ref ${ref}`, at)) });
}

/* ---------- live location ---------- */
export const distanceKm = (a1: { lat: number; lng: number }, b: { lat: number; lng: number }): number => { const R = 6371, rad = Math.PI / 180; const dLat = (b.lat - a1.lat) * rad, dLng = (b.lng - a1.lng) * rad; const h = Math.sin(dLat / 2) ** 2 + Math.cos(a1.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))); };
export interface Reach { tone: "green" | "amber" | "red" | "slate"; headline: string; detail: string }
/** Straight-line check against the departure point. It says so, so nobody mistakes it for a route ETA. */
export function reachability(pos: { lat: number; lng: number; accuracy?: number } | null, target: { lat: number; lng: number } | null, targetName = "the departure point"): Reach {
  if (!pos) return { tone: "slate", headline: "Location not shared yet", detail: "Share your live location so Tripzy ops can see whether you can reach the new departure." };
  const acc = pos.accuracy ? ` (±${Math.round(pos.accuracy)} m)` : "";
  if (!target) return { tone: "slate", headline: "Live location is on", detail: `Tripzy ops can see where you are${acc}. The departure point couldn't be located on the map.` };
  const km = distanceKm(pos, target); const d = km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(km < 10 ? 1 : 0)} km`; const mins = Math.max(1, Math.round((km / 25) * 60));
  if (km <= 2) return { tone: "green", headline: "You can easily reach it", detail: `${d} from ${targetName} in a straight line${acc}.` };
  if (km <= 30) return { tone: "amber", headline: "Reachable, plan your time", detail: `${d} from ${targetName} in a straight line, roughly ${mins} min at city speeds${acc}.` };
  return { tone: "red", headline: "Far from the departure point", detail: `${d} from ${targetName} in a straight line${acc}. Consider the door-to-door cab option.` };
}
