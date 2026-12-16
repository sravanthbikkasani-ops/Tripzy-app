import { useState } from "react";
import { Route as RouteIcon } from "lucide-react";
import { api } from "../services/api";

interface Stop { id?: string; name: string; [k: string]: unknown }
interface Day { title?: string; stops: Stop[]; [k: string]: unknown }
/** Reorders each day's stops (3 or more) by live traffic. TomTom is called ONLY when this button is pressed: start = your stay, stops..., end = your stay. */
export default function TrafficOrder({ days, city, stayName, onChange }: { days: Day[]; city: string; stayName?: string; onChange: (d: Day[]) => void }) {
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const eligible = days.filter((d) => (d.stops || []).length > 2).length;
  const run = async () => {
    setBusy(true); setMsg(null); let moved = 0, optimised = 0, source = "";
    try {
      const out: Day[] = [];
      for (const d of days) {
        const stops = d.stops || []; if (stops.length < 3) { out.push(d); continue; }
        const base = (stayName || city).trim(); const names = stops.map((s) => `${s.name}, ${city}`);
        const r = await api.order([`${base}, ${city}`, ...names, `${base}, ${city}`]); source = r.route?.source || source;
        const mid = (r.order || []).slice(1, -1).map((i) => i - 1); const valid = r.optimised && mid.length === stops.length && new Set(mid).size === stops.length && mid.every((i) => i >= 0 && i < stops.length);
        if (valid) { optimised++; const next = mid.map((i) => stops[i]); if (next.some((s, k) => s !== stops[k])) moved++; out.push({ ...d, stops: next }); } else out.push(d);
      }
      if (moved) onChange(out);
      setMsg({ t: !optimised ? "Live-traffic ordering isn't available right now, so your order is unchanged." : moved ? `Reordered ${moved} day${moved > 1 ? "s" : ""} by live traffic · Traffic by TomTom` : "Your stops are already in the best order." });
    } catch (e) { setMsg({ t: e instanceof Error ? e.message : "Couldn't check traffic right now.", bad: true }); } finally { setBusy(false); }
  };
  if (!eligible) return null;
  return (<div className="mb-2 flex flex-wrap items-center gap-2" data-testid="traffic-order">
    <button type="button" disabled={busy} onClick={run} data-testid="traffic-order-btn" className="inline-flex items-center gap-1.5 rounded-full border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-extrabold text-blue-900 disabled:opacity-50"><RouteIcon size={14} />{busy ? "Checking traffic…" : "Best order with live traffic"}</button>
    {msg && <span role={msg.bad ? "alert" : "status"} data-testid="traffic-order-msg" className={`text-xs font-bold ${msg.bad ? "text-red-700" : "text-emerald-700"}`}>{msg.t}</span>}
  </div>);
}
