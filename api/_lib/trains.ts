import { cached } from "./quota.js";
import { HttpError, istIso, providerInfo, requireEnv, upstream } from "./http.js";
import type { FareBreakdown, PnrStatus, TrainClassAvailability, TrainResult, TrainSearchResponse } from "../../src/shared/types/tripPlan";

/**
 * RapidAPI "IRCTC" style API (host from RAPIDAPI_IRCTC_HOST, e.g. irctc1.p.rapidapi.com):
 *   /api/v1/searchStation, /api/v3/trainBetweenStations, /api/v1/checkSeatAvailability, /api/v3/getPNRStatus.
 * Responses are parsed defensively because vendors differ slightly in field names.
 */
const AVAIL_CALL_CAP = 12;   // RapidAPI plans are metered: availability (=fare) is fetched for at most this many train/class pairs per search
const CLASS_PREF = ["3A", "SL", "2A", "CC", "2S", "3E", "1A", "EC"];

async function rapid(path: string, signal?: AbortSignal): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const [key, host] = requireEnv("Indian Rail API", "RAPIDAPI_IRCTC_KEY", "RAPIDAPI_IRCTC_HOST");
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new HttpError(500, "RAPIDAPI_IRCTC_HOST is not a valid host name.");
  return upstream("Indian Rail API", `https://${host}${path}`, { headers: { "x-rapidapi-key": key, "x-rapidapi-host": host }, signal }, 20_000);
}
const num = (v: unknown): number => { const n = Number(String(v ?? "").replace(/[^\d.]/g, "")); return Number.isFinite(n) ? n : 0; };

async function stationCode(place: string): Promise<string> {
  const raw = place.trim(); if (/^[A-Za-z]{2,5}$/.test(raw) && raw === raw.toUpperCase()) return raw;
  const d = await rapid(`/api/v1/searchStation?query=${encodeURIComponent(raw.split(",")[0])}`);
  const hit = (d?.data ?? [])[0]; const code = hit?.code ?? hit?.station_code;
  if (!code) throw new HttpError(422, `We couldn't find a railway station for "${place}". Enter a station code such as SBC.`);
  return String(code).toUpperCase();
}

function fareOf(a: any, label: string): FareBreakdown { // eslint-disable-line @typescript-eslint/no-explicit-any
  const total = Math.round(num(a.total_fare ?? a.totalFare)); const ticket = Math.round(num(a.ticket_fare ?? a.base_fare ?? a.baseFare));
  const fees = [["Reservation charge", a.reservation_charge], ["Superfast charge", a.superfast_charge], ["Catering", a.catering_charge], ["Other charges", a.other_charge], ["Tatkal charge", a.tatkal_fare]]
    .map(([l, v]) => ({ label: String(l), amount: Math.round(num(v)) })).filter((x) => x.amount > 0);
  const gst = Math.round(num(a.gst ?? a.service_tax)); const taxes = gst > 0 ? [{ label: "GST", amount: gst }] : [];
  const base = ticket || Math.max(0, total - fees.reduce((n, f) => n + f.amount, 0) - gst);
  const drift = total - (base + fees.reduce((n, f) => n + f.amount, 0) + gst); if (total && Math.abs(drift) >= 1) fees.push({ label: "Other charges", amount: drift });
  return { base_fare: base, taxes, fees, total: total || base, cancellation_rules: [], provider: providerInfo("Indian Rail API", "live", `Per passenger, ${label}. Refund rules follow IRCTC norms and are confirmed by your concierge.`) };
}

export const searchTrains = (req: { from: string; to: string; date: string; adults?: number }): Promise<TrainSearchResponse> => cached("trains", req, () => searchTrainsLive(req), { shouldCache: (r) => r.trains.length > 0 });
async function searchTrainsLive(req: { from: string; to: string; date: string; adults?: number }): Promise<TrainSearchResponse> {
  const [from, to] = [await stationCode(req.from), await stationCode(req.to)];
  const d = await rapid(`/api/v3/trainBetweenStations?fromStationCode=${from}&toStationCode=${to}&dateOfJourney=${req.date}`);
  const rows: any[] = Array.isArray(d?.data) ? d.data : []; // eslint-disable-line @typescript-eslint/no-explicit-any
  let calls = 0;
  const trains: TrainResult[] = [];
  for (const t of rows.slice(0, 10)) {
    const dep = String(t.from_std ?? t.departure_time ?? "").slice(0, 5); const dur = String(t.duration ?? "").split(":").map(Number);
    if (!/^\d\d:\d\d$/.test(dep) || dur.length < 2 || dur.some(Number.isNaN)) continue;
    const durMin = dur[0] * 60 + dur[1]; const departMs = Date.parse(`${req.date}T${dep}:00+05:30`);
    const classes: TrainClassAvailability[] = [];
    const avail: string[] = (t.class_type ?? t.classes ?? []).map(String);
    for (const cls of CLASS_PREF.filter((c) => avail.includes(c)).slice(0, 2)) {
      if (calls >= AVAIL_CALL_CAP) break; calls++;
      try {
        const a = await rapid(`/api/v1/checkSeatAvailability?classType=${cls}&fromStationCode=${from}&toStationCode=${to}&trainNo=${encodeURIComponent(t.train_number)}&date=${req.date}&quota=GN`);
        const day = (Array.isArray(a?.data) ? a.data : [a?.data]).find(Boolean) ?? {};
        if (num(day.total_fare ?? day.totalFare) > 0) classes.push({ class_code: cls, status: String(day.current_status ?? day.availability ?? "Check availability"), fare: fareOf(day, cls) });
      } catch { /* quota / transient error: this class is simply not offered in the result */ }
    }
    trains.push({ train_no: String(t.train_number), name: String(t.train_name ?? ""), from_code: from, to_code: to, depart_iso: istIso(departMs), arrive_iso: istIso(departMs + durMin * 60_000), duration_min: durMin, runs_on: (t.run_days ?? []).map(String), classes });
  }
  return { trains, provider: providerInfo("Indian Rail API", "live", `Live schedules. Fares are fetched per passenger for up to ${AVAIL_CALL_CAP} train/class pairs per search (provider quota); other classes are not shown. Group fares: multiply by travellers.`) };
}

export async function pnrStatus(pnr: string): Promise<PnrStatus> {
  const d = await rapid(`/api/v3/getPNRStatus?pnrNumber=${pnr}`); const p = d?.data;
  if (!p) throw new HttpError(422, "We couldn't find that PNR. Check the number and try again.");
  return {
    pnr, train_no: String(p.TrainNo ?? p.train_number ?? ""), train_name: String(p.TrainName ?? p.train_name ?? ""), journey_date: String(p.Doj ?? p.date_of_journey ?? ""),
    chart_prepared: /prepared/i.test(String(p.ChartStatus ?? p.chart_status ?? "")) && !/not/i.test(String(p.ChartStatus ?? p.chart_status ?? "")),
    passengers: (p.PassengerStatus ?? p.passenger_status ?? []).map((x: any, i: number) => ({ no: Number(x.Number ?? x.number ?? i + 1), booking_status: String(x.BookingStatus ?? x.booking_status ?? ""), current_status: String(x.CurrentStatus ?? x.current_status ?? ""), coach: x.Coach ?? x.coach ?? undefined, berth: x.Berth ?? x.berth ?? undefined })), // eslint-disable-line @typescript-eslint/no-explicit-any
    provider: providerInfo("Indian Rail API", "live"),
  };
}
