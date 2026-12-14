import { useCallback, useMemo, useState } from "react";
import { Loader2, Plane, Search, Train } from "lucide-react";
import { api, useAsync } from "../services/api";
import type { CancellationRule, FareBreakdown, FlightOffer, HotelOffer, HotelRoomRate, StayLeg, TrainClassAvailability, TrainResult, TransitLeg } from "../shared/types/tripPlan";
import { fmtDate, fmtDur, fmtINR, fmtTime } from "../utils/planLogic";
import ProviderBadge, { PendingNotice } from "./ProviderBadge";
import CabinBagAR from "./CabinBagAR";
import RoomTour360 from "./RoomTour360";

const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const nid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 9)}`;

export function CancellationList({ rules }: { rules: CancellationRule[] }) {
  if (!rules.length) return <p className="text-xs text-slate-500">Cancellation terms are confirmed by the provider before you pay.</p>;
  return <ul className="space-y-0.5 text-xs text-slate-600">{rules.map((r, i) => <li key={i}>{r.from_hours_before > 0 ? `Up to ${r.from_hours_before}h before` : "After that"}: <b>{r.refund_percent}% refund</b>{r.note ? ` · ${r.note}` : ""}</li>)}</ul>;
}
export function FareTable({ fare, extra = [] }: { fare: FareBreakdown; extra?: { label: string; amount: number }[] }) {
  const total = fare.base_fare + fare.taxes.reduce((n, t) => n + t.amount, 0) + fare.fees.reduce((n, t) => n + t.amount, 0) + extra.reduce((n, t) => n + t.amount, 0);
  return (
    <table className="w-full text-sm"><tbody>
      <tr><td className="py-0.5 text-slate-600">Base fare</td><td className="text-right font-semibold">{fmtINR(fare.base_fare)}</td></tr>
      {fare.taxes.map((t) => <tr key={t.label}><td className="py-0.5 text-slate-600">{t.label}</td><td className="text-right">{fmtINR(t.amount)}</td></tr>)}
      {[...fare.fees, ...extra].map((t) => <tr key={t.label}><td className="py-0.5 text-slate-600">{t.label}</td><td className="text-right">{fmtINR(t.amount)}</td></tr>)}
      <tr className="border-t border-slate-200"><td className="pt-1 font-extrabold">Total</td><td className="pt-1 text-right font-extrabold">{fmtINR(total)}</td></tr>
    </tbody></table>
  );
}
function Status({ s }: { s: ReturnType<typeof useAsync<never[], unknown>>["state"] }) {
  if (s.status === "loading") return <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 size={16} className="animate-spin" />Searching…</p>;
  if (s.status === "error") return <p role="alert" className="text-sm font-semibold text-red-600">{s.message}</p>;
  return null;
}

/* ================================== HOTELS ================================= */
export function offerToStay(o: HotelOffer, r: HotelRoomRate, ctx: { nights: number; rooms: number; checkin: string; checkout: string }): StayLeg {
  const tax = r.taxes.reduce((n, t) => n + t.amount, 0);
  return {
    id: nid("stay"), type: "hotel_checkin", title: `Check-in · ${o.name}`, subtitle: `${o.area ?? ""} · ${r.room_name}`, hotel_name: o.name, area: o.area, stars: o.stars, rating: o.rating, nights: ctx.nights, rooms: ctx.rooms,
    rate_key: r.rate_key, room_name: r.room_name, per_night: r.net_per_night, photos: o.photos, is_360_verified: o.is_360_verified, panorama_url: o.panorama_url, start_iso: new Date(`${ctx.checkin}T14:00:00+05:30`).toISOString(), end_iso: new Date(`${ctx.checkout}T11:00:00+05:30`).toISOString(),
    location: { label: `${o.name}, ${o.area ?? ""}`, coords: o.coords },
    fare: { base_fare: r.total - tax, taxes: r.taxes, fees: [], total: r.total, cancellation_rules: r.cancellation_rules, provider: { name: o.source === "hotelbeds" ? "Hotelbeds" : "Tripzy Direct", state: "live", fetched_at_iso: new Date().toISOString() } },
  };
}

export function HotelSearchPanel({ destination, checkin, checkout, adults, rooms, nights, fallback, onPick }: { destination: string; checkin: string; checkout: string; adults: number; rooms: number; nights: number; fallback?: StayLeg[]; onPick: (s: StayLeg) => void }) {
  const search = useAsync(useCallback((signal: AbortSignal) => api.hotelsSearch({ destination, checkin, checkout, adults, rooms }, signal), [destination, checkin, checkout, adults, rooms]));
  const check = useAsync(useCallback((key: string, signal: AbortSignal) => api.hotelsCheckRate({ rate_key: key }, signal), []));
  const [open, setOpen] = useState<string | null>(null);
  const [rated, setRated] = useState<{ offer: HotelOffer; rate: HotelRoomRate } | null>(null);
  const choose = async (offer: HotelOffer, rate: HotelRoomRate) => {
    setRated({ offer, rate }); const r = await check.run(rate.rate_key);
    if (r) { const merged: HotelRoomRate = { ...rate, total: r.total, taxes: r.taxes, cancellation_rules: r.cancellation_rules, rate_key: r.rate_key }; setRated({ offer, rate: merged }); }
  };
  const confirmed = check.state.status === "success" ? check.state.data : null;
  return (
    <section aria-label="Hotel search" className="space-y-3">
      <button type="button" onClick={() => void search.run()} className="flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white"><Search size={16} />Search hotels in {destination || "…"}</button>
      <Status s={search.state as never} />
      {search.state.status === "pending" && (
        <div className="space-y-2">
          <PendingNotice title={`${search.state.provider} awaiting API configuration`} message="Live Hotelbeds / Tripzy Direct rates will appear here once your backend is connected. Nothing below is a live quote." />
          {fallback && fallback.length > 0 && <div><div className="mb-1 text-xs font-extrabold uppercase text-slate-500">Planner estimates (not live)</div><div className="grid gap-2 sm:grid-cols-2">{fallback.map((s) => (
            <div key={s.id} className="rounded-xl border border-slate-200 bg-white p-3"><div className="font-bold text-slate-900">{s.hotel_name}</div><div className="text-xs text-slate-600">{s.area} · {s.room_name}</div><div className="mt-1 flex items-center justify-between"><b>{fmtINR(s.per_night)}</b><span className="text-xs text-slate-500">/night/room</span></div>{s.fare && <ProviderBadge provider={s.fare.provider} className="mt-1" />}<button type="button" onClick={() => onPick(s)} className="mt-2 w-full rounded-lg bg-slate-900 py-1.5 text-xs font-bold text-white">Use this stay</button></div>))}</div></div>}
        </div>
      )}
      {search.state.status === "success" && (
        <div className="space-y-3">
          <ProviderBadge provider={search.state.data.provider} />
          {search.state.data.offers.length === 0 && <p className="text-sm text-slate-600">No rooms available for these dates.</p>}
          {search.state.data.offers.map((o) => (
            <article key={o.hotel_code} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="flex items-start justify-between gap-2"><div><h4 className="font-extrabold text-slate-900">{o.name}</h4><p className="text-xs text-slate-600">{o.area} {o.stars ? `· ${o.stars}★` : ""}</p></div>{o.is_360_verified && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">360° verified</span>}</div>
              <button type="button" onClick={() => setOpen(open === o.hotel_code ? null : o.hotel_code)} className="mt-1 text-xs font-bold text-blue-700">{open === o.hotel_code ? "Hide room views" : "See room views"}</button>
              {open === o.hotel_code && <div className="mt-2"><RoomTour360 stay={offerToStay(o, o.rates[0] ?? ({ rate_key: "", room_code: "HAB", room_name: "Room", board: "", net_per_night: 0, taxes: [], total: 0, cancellation_rules: [] } as HotelRoomRate), { nights, rooms, checkin, checkout })} /></div>}
              <ul className="mt-2 space-y-2">{o.rates.map((r) => (
                <li key={r.rate_key} className="rounded-xl bg-slate-50 p-2.5"><div className="flex items-center justify-between gap-2"><div><div className="text-sm font-bold text-slate-900">{r.room_name}</div><div className="text-xs text-slate-600">{r.board} · {fmtINR(r.net_per_night)}/night</div></div><div className="text-right"><div className="font-extrabold">{fmtINR(r.total)}</div><div className="text-[10px] text-slate-500">incl. taxes, {nights} night{nights > 1 ? "s" : ""}</div></div></div>
                  <CancellationList rules={r.cancellation_rules} />
                  <button type="button" onClick={() => void choose(o, r)} className="mt-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-bold text-white">Check live rate</button></li>))}</ul>
            </article>))}
        </div>
      )}
      {rated && (
        <div role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm">
          {check.state.status === "loading" && <span className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" />Confirming the rate with the hotel (CheckRate)…</span>}
          {check.state.status === "pending" && <span>Rate confirmation is awaiting API configuration.</span>}
          {check.state.status === "error" && <span className="text-red-700">{check.state.message}</span>}
          {confirmed && <div className="space-y-1.5"><div className="font-bold">{confirmed.changed ? `Price updated to ${fmtINR(confirmed.total)}` : `Rate confirmed at ${fmtINR(confirmed.total)}`}</div><CancellationList rules={confirmed.cancellation_rules} />
            <button type="button" onClick={() => onPick(offerToStay(rated.offer, rated.rate, { nights, rooms, checkin, checkout }))} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white">Use {rated.offer.name} in my trip</button></div>}
        </div>
      )}
    </section>
  );
}

/* ================================== FLIGHTS ================================= */
export function flightToLeg(o: FlightOffer, from: string, to: string, seat?: string, bagLabel?: string, extras: { label: string; amount: number }[] = []): TransitLeg {
  const fees = [...o.fare.fees, ...extras]; const total = o.fare.base_fare + o.fare.taxes.reduce((n, t) => n + t.amount, 0) + fees.reduce((n, t) => n + t.amount, 0);
  return {
    id: nid("fl"), type: "transit_leg", mode: "flight", title: `${o.airline} ${o.flight_no}`, subtitle: [o.cabin, seat ? `Seat ${seat}` : "", bagLabel ?? ""].filter(Boolean).join(" · "), start_iso: o.depart_iso, end_iso: o.arrive_iso, duration_min: o.duration_min,
    from: { label: `${from} (${o.from_code})` }, to: { label: `${to} (${o.to_code})` }, operator: o.airline, service_no: o.flight_no, class_or_coach: o.cabin, cabin_bag_cm: o.cabin_bag_cm, fare: { ...o.fare, fees, total }, alt_key: "outbound",
  };
}

export function FlightSearchPanel({ from, to, date, adults, onPick }: { from: string; to: string; date: string; adults: number; onPick: (l: TransitLeg) => void }) {
  const search = useAsync(useCallback((signal: AbortSignal) => api.flightsSearch({ from, to, date, adults }, signal), [from, to, date, adults]));
  const [sel, setSel] = useState<string | null>(null);
  const [seat, setSeat] = useState<Record<string, string | null>>({});
  const [bag, setBag] = useState<Record<string, number | null>>({}); // nothing is pre-selected
  return (
    <section aria-label="Flight search" className="space-y-3">
      <button type="button" onClick={() => void search.run()} className="flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white"><Plane size={16} />Search flights {from && to ? `${from} → ${to}` : ""}</button>
      <Status s={search.state as never} />
      {search.state.status === "pending" && <PendingNotice title="Flight provider awaiting API configuration" message="Tripzy doesn't show made-up airline fares. Live in-app flight fares, seats and baggage appear here as soon as your flight provider is connected to POST /api/flights/search." />}
      {search.state.status === "success" && (
        <div className="space-y-3"><ProviderBadge provider={search.state.data.provider} />
          {search.state.data.offers.length === 0 && <p className="text-sm text-slate-600">No flights found for this date.</p>}
          {search.state.data.offers.map((o) => {
            const chosenSeat = o.seats.find((s) => s.seat === seat[o.offer_id]); const chosenBag = o.checked_baggage.find((b, i) => i === bag[o.offer_id]);
            const extras = [...(chosenSeat && chosenSeat.fee > 0 ? [{ label: `Seat ${chosenSeat.seat}`, amount: chosenSeat.fee }] : []), ...(chosenBag && chosenBag.fee > 0 ? [{ label: `Checked bag ${chosenBag.label}`, amount: chosenBag.fee }] : [])];
            return (
              <article key={o.offer_id} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
                <div className="flex items-center justify-between"><div><div className="font-extrabold text-slate-900">{o.airline} · {o.flight_no}</div><div className="text-xs text-slate-600">{fmtTime(o.depart_iso)} {o.from_code} → {fmtTime(o.arrive_iso)} {o.to_code} · {fmtDur(o.duration_min)} · {o.stops ? `${o.stops} stop` : "Non-stop"} · {fmtDate(o.depart_iso)}</div></div><button type="button" onClick={() => setSel(sel === o.offer_id ? null : o.offer_id)} className="text-xs font-bold text-blue-700">{sel === o.offer_id ? "Close" : "Fare & options"}</button></div>
                <div className="mt-1 flex items-center gap-2"><b>{fmtINR(o.fare.total)}</b><ProviderBadge provider={o.fare.provider} /><span className="text-[11px] text-slate-500">{o.refundable ? "Refundable" : "Non-refundable"}</span></div>
                {sel === o.offer_id && (
                  <div className="mt-3 space-y-3">
                    <FareTable fare={o.fare} extra={extras} /><CancellationList rules={o.fare.cancellation_rules} />
                    <fieldset><legend className="text-xs font-extrabold uppercase text-slate-500">Seat (optional)</legend>
                      <div className="mt-1 flex flex-wrap gap-1">{o.seats.map((s) => <button key={s.seat} type="button" disabled={!s.available} aria-pressed={seat[o.offer_id] === s.seat} onClick={() => setSeat((m) => ({ ...m, [o.offer_id]: m[o.offer_id] === s.seat ? null : s.seat }))} title={`${s.kind.replace("_", " ")} · ${s.fee ? fmtINR(s.fee) : "free"}`} className={`h-9 w-11 rounded-md border text-xs font-bold ${!s.available ? "border-slate-200 bg-slate-100 text-slate-300" : seat[o.offer_id] === s.seat ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 bg-white text-slate-800"}`}>{s.seat}</button>)}</div>
                      <p className="mt-0.5 text-[11px] text-slate-500">No seat is pre-selected. Skipping assigns a free seat at check-in.</p></fieldset>
                    <fieldset><legend className="text-xs font-extrabold uppercase text-slate-500">Checked baggage (optional)</legend>
                      <div className="mt-1 space-y-1">{o.checked_baggage.map((b, i) => <label key={b.label} className="flex items-center gap-2 text-sm"><input type="radio" name={`bag-${o.offer_id}`} checked={bag[o.offer_id] === i} onChange={() => setBag((m) => ({ ...m, [o.offer_id]: i }))} />{b.label} · {b.kg} kg · <b>{b.fee ? fmtINR(b.fee) : "Included"}</b></label>)}
                        {bag[o.offer_id] != null && <button type="button" onClick={() => setBag((m) => ({ ...m, [o.offer_id]: null }))} className="text-xs font-bold text-blue-700">Clear</button>}</div></fieldset>
                    <CabinBagAR limitCm={o.cabin_bag_cm} weightLimitKg={o.cabin_bag_kg} carrier={o.airline} />
                    <button type="button" onClick={() => onPick(flightToLeg(o, from, to, chosenSeat?.seat, chosenBag?.label, extras))} className="w-full rounded-lg bg-emerald-700 py-2 text-sm font-bold text-white">Add this flight to my trip</button>
                  </div>)}
              </article>);
          })}
        </div>
      )}
    </section>
  );
}

/* ================================== TRAINS ================================== */
export function trainToLeg(t: TrainResult, c: TrainClassAvailability): TransitLeg {
  return { id: nid("trn"), type: "transit_leg", mode: "train", title: `${t.name} (${t.train_no})`, subtitle: `${c.class_code} · ${c.status}`, start_iso: t.depart_iso, end_iso: t.arrive_iso, duration_min: t.duration_min, from: { label: t.from_code }, to: { label: t.to_code }, operator: t.name, service_no: t.train_no, class_or_coach: c.class_code, fare: c.fare, cabin_bag_cm: undefined, alt_key: "outbound" };
}
export function TrainSearchPanel({ from, to, date, onPick }: { from: string; to: string; date: string; onPick: (l: TransitLeg) => void }) {
  const search = useAsync(useCallback((signal: AbortSignal) => api.trainsSearch({ from, to, date }, signal), [from, to, date]));
  const pnrCall = useAsync(useCallback((p: string, signal: AbortSignal) => api.trainsPnr(p, signal), []));
  const [pnr, setPnr] = useState("");
  const validPnr = useMemo(() => /^\d{10}$/.test(pnr), [pnr]);
  return (
    <section aria-label="Train search" className="space-y-3">
      <button type="button" onClick={() => void search.run()} className="flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white"><Train size={16} />Search trains {from && to ? `${from} → ${to}` : ""}</button>
      <Status s={search.state as never} />
      {search.state.status === "pending" && <PendingNotice title="Indian Rail API awaiting configuration" message="Live schedules and coach/berth availability appear here once your RapidAPI key is connected on the backend." />}
      {search.state.status === "success" && <div className="space-y-2"><ProviderBadge provider={search.state.data.provider} />{search.state.data.trains.map((t) => (
        <article key={t.train_no} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm"><div className="font-extrabold text-slate-900">{t.name} <span className="text-xs font-semibold text-slate-500">#{t.train_no}</span></div><div className="text-xs text-slate-600">{fmtTime(t.depart_iso)} {t.from_code} → {fmtTime(t.arrive_iso)} {t.to_code} · {fmtDur(t.duration_min)}</div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">{t.classes.map((c) => <div key={c.class_code} className="rounded-xl bg-slate-50 p-2"><div className="flex justify-between text-sm"><b>{c.class_code}</b><span className="font-semibold text-emerald-700">{c.status}</span></div><FareTable fare={c.fare} /><button type="button" onClick={() => onPick(trainToLeg(t, c))} className="mt-1 w-full rounded-lg bg-slate-900 py-1.5 text-xs font-bold text-white">Choose {c.class_code}</button></div>)}</div></article>))}</div>}
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <label className="text-xs font-extrabold uppercase text-slate-500" htmlFor="pnr">PNR status</label>
        <div className="mt-1 flex gap-2"><input id="pnr" inputMode="numeric" maxLength={10} value={pnr} onChange={(e) => setPnr(e.target.value.replace(/\D/g, ""))} placeholder="10-digit PNR" className={inputCls} /><button type="button" disabled={!validPnr} onClick={() => void pnrCall.run(pnr)} className="shrink-0 rounded-lg bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Check</button></div>
        <Status s={pnrCall.state as never} />
        {pnrCall.state.status === "pending" && <PendingNotice title="PNR lookup awaiting API configuration" message={pnrCall.state.message} />}
        {pnrCall.state.status === "success" && <div className="mt-2 text-sm"><b>{pnrCall.state.data.train_name}</b> · {pnrCall.state.data.journey_date} · chart {pnrCall.state.data.chart_prepared ? "prepared" : "not prepared"}<ul className="mt-1">{pnrCall.state.data.passengers.map((p) => <li key={p.no}>Passenger {p.no}: {p.current_status}{p.coach ? ` · ${p.coach}/${p.berth}` : ""}</li>)}</ul></div>}
      </div>
    </section>
  );
}
