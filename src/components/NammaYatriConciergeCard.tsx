import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, Copy, MapPin, Moon, ShieldCheck } from "lucide-react";
import type { NammaYatriBookingTask } from "../shared/types/tripPlan";
import { NIGHT_BADGE, formatInr, rideFareLines } from "../utils/bengaluruRideFare";
import { fmtDate, fmtTime } from "../utils/planLogic";

interface Props {
  task: NammaYatriBookingTask;
  /** called when the concierge confirms the manual booking */
  onBooked?: (leg_id: string, reference: string) => void;
  /** override "now" in tests */
  now?: () => number;
}

const CHECKLIST = [
  "Open the Namma Yatri app and sign in with the traveller's number",
  "Set pickup and drop exactly as shown below",
  "Choose the matching ride type and confirm the fare is within the upfront amount",
  "Book now, then paste the booking ID here",
];

export function msUntil(iso: string, now: number) { return new Date(iso).getTime() - now; }
export function countdown(ms: number): string {
  if (ms <= 0) return "now";
  const s = Math.floor(ms / 1000); const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(sec).padStart(2, "0")}s`;
}

/** T − 15 min manual Namma Yatri booking card for one ride leg (fare collected upfront into the Tripzy escrowed ride wallet). */
export default function NammaYatriConciergeCard({ task, onBooked, now = Date.now }: Props) {
  const [tick, setTick] = useState(now());
  const [ref, setRef] = useState(task.booking_reference ?? "");
  const [done, setDone] = useState(task.status === "booked");
  const [copied, setCopied] = useState("");
  const [ticks, setTicks] = useState<boolean[]>(CHECKLIST.map(() => false));
  useEffect(() => { const t = window.setInterval(() => setTick(now()), 1000); return () => window.clearInterval(t); }, [now]);

  const toTrigger = msUntil(task.trigger_time_iso, tick); const toPickup = msUntil(task.pickup_time_iso, tick);
  const windowOpen = toTrigger <= 0 && toPickup > 0; const missed = toPickup <= 0 && !done;
  const status = done ? "booked" : missed ? "missed" : windowOpen ? "window_open" : "scheduled";
  const paid = task.escrow_state === "paid_to_tripzy_escrowed_ride_wallet";
  const lines = useMemo(() => rideFareLines(task.fare), [task.fare]);
  const allTicked = ticks.every(Boolean);

  const copy = async (label: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(label); window.setTimeout(() => setCopied(""), 1500); } catch { setCopied(""); } };
  const coords = (c?: { lat: number; lng: number }) => (c ? `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}` : null);

  return (
    <section aria-label={`Namma Yatri booking · ${task.pickup.label} to ${task.drop.label}`} className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-slate-900 shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-wide text-amber-800">Namma Yatri · {task.ride_kind === "auto_rickshaw" ? "Auto Rickshaw" : "Mini Cab"}</div>
          <div className="text-lg font-extrabold">{formatInr(task.escrow_amount)}</div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {task.fare.is_night_fare && <span className="flex items-center gap-1 rounded-full bg-indigo-700 px-2.5 py-1 text-[11px] font-bold text-white"><Moon size={12} />{NIGHT_BADGE}</span>}
          <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${paid ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-800"}`}><ShieldCheck size={12} />{paid ? "Paid to Tripzy Escrowed Ride Wallet" : "Collected at checkout → Escrowed Ride Wallet"}</span>
        </div>
      </header>

      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        {([["Pickup", task.pickup], ["Drop", task.drop]] as const).map(([k, p]) => (
          <div key={k} className="rounded-xl bg-white/80 p-2.5">
            <dt className="flex items-center gap-1 text-[11px] font-bold uppercase text-slate-500"><MapPin size={12} />{k}</dt>
            <dd className="font-semibold">{p.label}</dd>
            {coords(p.coords) && <dd className="text-xs text-slate-500">{coords(p.coords)}</dd>}
            <button type="button" onClick={() => copy(k, p.label)} className="mt-1 flex items-center gap-1 text-[11px] font-bold text-blue-700"><Copy size={11} />{copied === k ? "Copied" : `Copy ${k.toLowerCase()}`}</button>
          </div>
        ))}
      </dl>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="flex items-center gap-1"><Clock size={14} />Pickup <b>{fmtTime(task.pickup_time_iso)}</b>, {fmtDate(task.pickup_time_iso)}</span>
        <span>Booking opens at <b>{fmtTime(task.trigger_time_iso)}</b> (T − 15 min)</span>
        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${status === "booked" ? "bg-emerald-600 text-white" : status === "window_open" ? "animate-pulse bg-red-600 text-white" : status === "missed" ? "bg-slate-700 text-white" : "bg-blue-100 text-blue-900"}`} role="status">
          {status === "booked" ? "Booked" : status === "window_open" ? "Book now — window open" : status === "missed" ? "Pickup time passed" : `Opens in ${countdown(toTrigger)}`}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-600">{task.distance_km.toFixed(1)} km · fare = {lines.map((l) => `${l.label} ${formatInr(l.amount)}`).join(" + ")}</p>

      {!done && (status === "window_open" || status === "scheduled") && (
        <div className="mt-3 rounded-xl bg-white p-3">
          <div className="text-xs font-extrabold uppercase text-slate-500">Manual booking checklist</div>
          <ul className="mt-1.5 space-y-1.5">
            {CHECKLIST.map((c, i) => (
              <li key={c}><label className="flex cursor-pointer items-start gap-2 text-sm"><input type="checkbox" checked={ticks[i]} disabled={status !== "window_open"} onChange={() => setTicks((t) => t.map((x, k) => (k === i ? !x : x)))} className="mt-0.5 h-4 w-4" /><span>{c}</span></label></li>
            ))}
          </ul>
          <div className="mt-2 flex gap-2">
            <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Namma Yatri booking ID" aria-label="Namma Yatri booking ID" disabled={status !== "window_open"} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100" />
            <button type="button" disabled={status !== "window_open" || !allTicked || ref.trim().length < 3} onClick={() => { setDone(true); onBooked?.(task.leg_id, ref.trim()); }} className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Mark booked</button>
          </div>
          {status === "scheduled" && <p className="mt-1.5 text-xs text-slate-500">The checklist unlocks at {fmtTime(task.trigger_time_iso)}. Your fare is already held in escrow.</p>}
        </div>
      )}
      {done && <p className="mt-3 flex items-center gap-1.5 text-sm font-bold text-emerald-800"><CheckCircle2 size={16} />Booked · reference {ref || task.booking_reference}</p>}
    </section>
  );
}
