/**
 * Zero-delay buffer math. Deterministic and pure: the same inputs always give the same timestamps, everywhere (timeline, QR card,
 * driver / arrival views, Admin Ops queue, server). Times are absolute instants (epoch ms); only formatting uses Asia/Kolkata, so a trip
 * that crosses midnight, or a delay that pushes a pickup into the next day, can never wrap around by mistake.
 *
 *   Departure Cab Pickup = Intercity_Departure - Drive_Time - 30 min station buffer - 10 min driver arrival
 *   Arrival Cab Pickup   = Intercity_Arrival   + 15 min deboarding buffer
 *   T - 2h  Admin Alert  = Intercity_Departure - 2 h
 *   T - 15m Cab Dispatch = Departure_Cab_Pickup - 15 min
 */
export const MIN = 60_000;
export const STATION_BUFFER_MIN = 30, DRIVER_ARRIVAL_MIN = 10, DEBOARD_BUFFER_MIN = 15, ADMIN_ALERT_MIN = 120, DISPATCH_LEAD_MIN = 15;
/** Used only when the drive time is unknown. The result is flagged `driveAssumed` and shown as an estimate, never as a confirmed time. */
export const DEFAULT_DRIVE_MIN = 45;

export interface BufferInput { departure?: string | number | Date | null; arrival?: string | number | Date | null; driveMin?: number | null; delayMin?: number | null; arrivalDelayMin?: number | null }
export interface BufferTimes {
  departure: number | null; arrival: number | null; driveMin: number; driveAssumed: boolean; delayMin: number;
  departureCabPickup: number | null; arrivalCabPickup: number | null; adminAlert: number | null; cabDispatch: number | null;
  /** the same four, before any disruption delay was applied (null when there was no delay) */
  original: Pick<BufferTimes, "departureCabPickup" | "arrivalCabPickup" | "adminAlert" | "cabDispatch"> | null;
  warnings: string[];
}
const ms = (v: BufferInput["departure"]): number | null => { if (v === null || v === undefined || v === "") return null; const t = v instanceof Date ? v.getTime() : typeof v === "number" ? v : Date.parse(String(v)); return Number.isFinite(t) ? t : null; };
const wholeMin = (n: unknown): number | null => { const x = Number(n); return n === null || n === undefined || n === "" || !Number.isFinite(x) ? null : Math.round(x); };

function raw(dep: number | null, arr: number | null, drive: number) {
  const pickup = dep === null ? null : dep - (drive + STATION_BUFFER_MIN + DRIVER_ARRIVAL_MIN) * MIN;
  return { departureCabPickup: pickup, arrivalCabPickup: arr === null ? null : arr + DEBOARD_BUFFER_MIN * MIN, adminAlert: dep === null ? null : dep - ADMIN_ALERT_MIN * MIN, cabDispatch: pickup === null ? null : pickup - DISPATCH_LEAD_MIN * MIN };
}
export function computeBuffers(i: BufferInput): BufferTimes {
  const warnings: string[] = []; const dep0 = ms(i.departure), arr0 = ms(i.arrival); const dm = wholeMin(i.driveMin); const driveAssumed = dm === null || dm < 0; const drive = driveAssumed ? DEFAULT_DRIVE_MIN : dm!;
  if (driveAssumed && dep0 !== null) warnings.push(`Drive time unknown: assumed ${DEFAULT_DRIVE_MIN} min. Confirm the route to fix the pickup time.`);
  const delay = Math.max(0, wholeMin(i.delayMin) ?? 0); const arrDelay = Math.max(0, wholeMin(i.arrivalDelayMin) ?? delay);
  if (dep0 !== null && arr0 !== null && arr0 <= dep0) warnings.push("Arrival is not after departure. Check the two times.");
  const base = raw(dep0, arr0, drive); const dep = dep0 === null ? null : dep0 + delay * MIN; const arr = arr0 === null ? null : arr0 + arrDelay * MIN; const t = raw(dep, arr, drive);
  return { departure: dep, arrival: arr, driveMin: drive, driveAssumed, delayMin: delay, ...t, original: delay > 0 || (arrDelay > 0 && arr0 !== null) ? base : null, warnings };
}
/** After a delay is announced: same inputs, later times. Cancels nothing; a cancellation is handled by replacing the departure (rebooked). */
export const applyDelay = (i: BufferInput, delayMin: number): BufferInput => ({ ...i, delayMin: (wholeMin(i.delayMin) ?? 0) + Math.max(0, Math.round(delayMin)) });

const IST = "Asia/Kolkata";
const f = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, ...o }).format(new Date(t));
/** "03:15" (24 h, India time) */
export const fmtTime = (t: number | null): string => (t === null ? "-" : f(t, { hour: "2-digit", minute: "2-digit", hour12: false }).replace(/^24:/, "00:"));
/** "16 Dec, 03:15" */
export const fmtStamp = (t: number | null): string => (t === null ? "-" : `${f(t, { day: "numeric", month: "short" })}, ${fmtTime(t)}`);
/** "+1 day" when `t` falls on a later India calendar day than `ref` (so a 00:40 pickup before a 06:00 train is never mistaken for the same date) */
export const dayShift = (t: number | null, ref: number | null): number => { if (t === null || ref === null) return 0; const d = (x: number) => Date.parse(f(x, { year: "numeric", month: "2-digit", day: "2-digit" }).split("/").reverse().join("-") + "T00:00:00Z"); return Math.round((d(t) - d(ref)) / 864e5); };
export function relativeTo(t: number | null, now = Date.now()): string { if (t === null) return ""; const m = Math.round((t - now) / MIN); const a = Math.abs(m); const s = a >= 1440 ? `${Math.round(a / 1440)} d` : a >= 60 ? `${Math.floor(a / 60)} h ${a % 60 ? (a % 60) + " min" : ""}`.trim() : `${a} min`; return m >= 0 ? `in ${s}` : `${s} ago`; }
export type Urgency = "overdue" | "soon" | "later" | "none";
/** soon = within 30 minutes. Used to colour the Admin Ops queue chips. */
export const urgencyOf = (t: number | null, now = Date.now()): Urgency => (t === null ? "none" : t < now ? "overdue" : t - now <= 30 * MIN ? "soon" : "later");

export interface Schedule { departure?: string | null; arrival?: string | null; drive_min?: number | null; delay_min?: number | null; arrival_delay_min?: number | null }
/** Reads the schedule an admin saved on a booking (column or the mirror inside itinerary_json.schedule). */
export function scheduleOf(row: unknown): Schedule {
  const r = (row && typeof row === "object" ? row : {}) as Record<string, any>; const m = (r.itinerary_json && typeof r.itinerary_json === "object" ? r.itinerary_json.schedule : null) || {}; // eslint-disable-line @typescript-eslint/no-explicit-any
  const pick = (k: string) => (r[`intercity_${k}`] ?? r[k] ?? m[k] ?? null);
  return { departure: pick("departure"), arrival: pick("arrival"), drive_min: wholeMin(r.drive_min ?? m.drive_min), delay_min: wholeMin(r.delay_min ?? m.delay_min), arrival_delay_min: wholeMin(r.arrival_delay_min ?? m.arrival_delay_min) };
}
export const buffersOf = (row: unknown): BufferTimes | null => { const s = scheduleOf(row); return s.departure || s.arrival ? computeBuffers({ departure: s.departure, arrival: s.arrival, driveMin: s.drive_min, delayMin: s.delay_min, arrivalDelayMin: s.arrival_delay_min }) : null; };
/** Parses "delayed by 3 hours" / "90 min late" style ops notes. */
export function delayFromNote(note: string): number | null { const m = /(?:delayed?(?:\s+by)?|running)\s*(?:about\s*)?(\d+(?:\.\d+)?)\s*(h(?:ou)?rs?|min(?:ute)?s?)/i.exec(note || ""); if (!m) return null; const n = Number(m[1]); return Math.round(/^h/i.test(m[2]) ? n * 60 : n); }
export interface BufferLine { key: "pickup" | "dispatch" | "alert" | "arrival"; label: string; at: number | null; was: number | null; note: string }
/** Rows ready to render (timeline, QR card, queue). Each carries the old time when a delay moved it. */
export function bufferLines(b: BufferTimes | null): BufferLine[] {
  if (!b) return [];
  const o = b.original; const day = (t: number | null) => { const d = dayShift(t, b.departure ?? b.arrival); return d ? ` (${d > 0 ? "+" : ""}${d} day)` : ""; };
  return [
    { key: "alert", label: "T − 2h Admin alert", at: b.adminAlert, was: o?.adminAlert ?? null, note: "Ops checks the ticket and the driver" },
    { key: "dispatch", label: "T − 15m Cab dispatch", at: b.cabDispatch, was: o?.cabDispatch ?? null, note: "Cab is sent to you" },
    { key: "pickup", label: "Cab pickup (home → station)", at: b.departureCabPickup, was: o?.departureCabPickup ?? null, note: `${b.driveMin} min drive${b.driveAssumed ? " (assumed)" : ""} + ${STATION_BUFFER_MIN} min at the station + ${DRIVER_ARRIVAL_MIN} min for the driver${day(b.departureCabPickup)}` },
    { key: "arrival", label: "Arrival cab pickup", at: b.arrivalCabPickup, was: o?.arrivalCabPickup ?? null, note: `${DEBOARD_BUFFER_MIN} min after you arrive${day(b.arrivalCabPickup)}` },
  ].filter((x) => x.at !== null) as BufferLine[];
}

export const SCHEDULE_COLS = ["intercity_departure", "intercity_arrival", "drive_min", "delay_min", "arrival_delay_min"] as const;
/** Columns + the same values mirrored in itinerary_json.schedule (an older database without the columns still keeps them). */
export function schedulePatch(row: unknown, s: Schedule): Record<string, unknown> {
  const r = (row && typeof row === "object" ? row : {}) as Record<string, any>; const ij = r.itinerary_json && typeof r.itinerary_json === "object" ? r.itinerary_json : {}; // eslint-disable-line @typescript-eslint/no-explicit-any
  const iso = (v: unknown) => { const t = ms(v as string); return t === null ? null : new Date(t).toISOString(); };
  const cols = { intercity_departure: iso(s.departure), intercity_arrival: iso(s.arrival), drive_min: wholeMin(s.drive_min), delay_min: Math.max(0, wholeMin(s.delay_min) ?? 0), arrival_delay_min: s.arrival_delay_min === null || s.arrival_delay_min === undefined ? null : Math.max(0, wholeMin(s.arrival_delay_min) ?? 0) };
  return { ...cols, itinerary_json: { ...ij, schedule: { departure: cols.intercity_departure, arrival: cols.intercity_arrival, drive_min: cols.drive_min, delay_min: cols.delay_min, arrival_delay_min: cols.arrival_delay_min } } };
}
/** <input type="datetime-local"> value (India time) <-> ISO instant */
export const toLocalInput = (iso: string | null | undefined): string => { const t = ms(iso); if (t === null) return ""; const p = new Intl.DateTimeFormat("sv-SE", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(t)); return p.replace(" ", "T").replace(/T24:/, "T00:"); };
export const fromLocalInput = (v: string): string | null => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? new Date(`${v}:00+05:30`).toISOString() : null);
