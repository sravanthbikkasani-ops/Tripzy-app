import { useEffect, useState } from "react";
import { api } from "../services/api";

type Day = { date: string; max_c: number; min_c: number; rain_pct: number; summary: string };
/** 5-day forecast at the destination from Open-Meteo (free, through our cached /api/weather). Renders nothing if no real forecast could be fetched: no invented weather. */
export default function WeatherStrip({ place, geocode }: { place: string; geocode: (q: string) => Promise<{ lat: number; lng: number } | null> }) {
  const [days, setDays] = useState<Day[] | null>(null);
  useEffect(() => { let gone = false; setDays(null); const q = String(place || "").split(",")[0].trim(); if (!q) return undefined;
    void (async () => { try { const ll = await geocode(q); if (!ll || gone) return; const w = await api.weather(ll.lat, ll.lng); if (!gone) setDays(w.days.slice(0, 5)); } catch { /* weather is a bonus: stay quiet */ } })();
    return () => { gone = true; }; }, [place]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!days?.length) return null;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3" data-testid="weather-strip">
      <div className="text-xs font-bold text-slate-600">WEATHER IN {String(place).split(",")[0].toUpperCase()} · NEXT {days.length} DAYS</div>
      <div className="mt-1.5 grid grid-cols-5 gap-1 text-center">{days.map((d) => (<div key={d.date} className="rounded-lg bg-slate-50 px-1 py-1.5"><div className="text-[10px] font-bold text-slate-500">{new Date(d.date + "T12:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric" })}</div><div className="text-[11px] font-semibold text-slate-800">{d.summary}</div><div className="text-xs font-extrabold text-slate-900">{d.max_c}° <span className="font-semibold text-slate-500">{d.min_c}°</span></div><div className={`text-[10px] font-bold ${d.rain_pct >= 50 ? "text-blue-700" : "text-slate-500"}`}>{d.rain_pct}% rain</div></div>))}</div>
      <div className="mt-1 text-[9px] text-slate-400">Weather data by Open-Meteo.com</div>
    </div>);
}
