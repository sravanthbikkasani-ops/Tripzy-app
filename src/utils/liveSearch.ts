import { api } from "../services/api";

/* Mapping of the real /api/flights/search and /api/trains/search responses to the transport cards. Kept out of App.tsx so the client↔server contract is unit-tested. */
export const fmtTime = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");
export const fmtDur = (m?: number) => { const n = Math.round(Number(m) || 0); return n ? `${Math.floor(n / 60)}h ${String(n % 60).padStart(2, "0")}m` : ""; };
export const nextSaturdayIso = () => { const d = new Date(Date.now() + 5.5 * 36e5); d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7 || 7)); return d.toISOString().slice(0, 10); };
/* Live intercity search. Flights -> /api/flights/search (SerpApi), Trains -> /api/trains/search (RapidAPI IRCTC). Buses and cabs have no live provider. Real server errors propagate (never swallowed). */
export interface TransportOption { name: string; number: string; cls: string; dep: string; arr: string; duration: string; fare: number; boardingPoint: string; destDropPoint: string; note: string; live: true; offerId?: string }
export async function liveTransport(mode: string, { from, to, date, pax }: { from: string; to: string; date: string; pax: number | string }): Promise<TransportOption[] | null> {
  const n = Math.max(1, Math.min(9, Number(pax) || 1));
  if (mode === "Flights") {
    const r = await api.flightsSearch({ from, to, date, adults: n, cabin: "economy" });
    return (r.offers || []).map((o) => ({
      name: o.airline, number: o.flight_no, cls: `${o.cabin}${o.stops ? ` · ${o.stops} stop${o.stops > 1 ? "s" : ""}` : " · Non-stop"}${o.refundable ? " · Refundable" : ""}`,
      dep: fmtTime(o.depart_iso), arr: fmtTime(o.arrive_iso), duration: fmtDur(o.duration_min), fare: Math.round(o.fare.total / n),
      boardingPoint: `${from.split(",")[0]} Airport (${o.from_code})`, destDropPoint: `${to.split(",")[0]} Airport (${o.to_code})`, note: "Live fare (Google Flights via SerpApi)", live: true, offerId: o.offer_id,
    }));
  }
  if (mode === "Trains") {
    const r = await api.trainsSearch({ from, to, date, adults: n });
    const out: TransportOption[] = [];
    for (const t of r.trains || []) for (const c of t.classes || []) {
      if (!(c.fare?.total > 0)) continue;
      out.push({ name: t.name, number: t.train_no, cls: `${c.class_code} · ${c.status}`, dep: fmtTime(t.depart_iso), arr: fmtTime(t.arrive_iso), duration: fmtDur(t.duration_min), fare: Math.round(c.fare.total),
        boardingPoint: `${from.split(",")[0]} (${t.from_code})`, destDropPoint: `${to.split(",")[0]} (${t.to_code})`, note: `Live fare & availability: ${c.status}`, live: true });
    }
    return out;
  }
  return null;
}
