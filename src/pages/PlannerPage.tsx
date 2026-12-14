import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bus, Building2, Car, ChevronDown, Clapperboard, Eye, Footprints, Landmark, Loader2, Plane, RefreshCw, Sparkles, Trash2, Train, Utensils } from "lucide-react";
import VoicePromptInput from "../components/VoicePromptInput";
import NammaYatriConciergeCard from "../components/NammaYatriConciergeCard";
import RouteMiniMap from "../components/RouteMiniMap";
import ProviderBadge, { PendingNotice } from "../components/ProviderBadge";
import RoomTour360 from "../components/RoomTour360";
import LandmarkAR from "../components/LandmarkAR";
import { FlightSearchPanel, HotelSearchPanel, TrainSearchPanel } from "../components/SearchPanels";
import { api, isPending } from "../services/api";
import type { SpeechLang, TransitLeg, TripPlan, TripStep, StayLeg } from "../shared/types/tripPlan";
import { fmtDate, fmtDur, fmtINR, fmtTime, isRide, removeStep, stayOf, swapStay, swapTransit, withRideDistance, withSteps } from "../utils/planLogic";

const TripTrailerPlayer = lazy(() => import("../components/TripTrailerPlayer"));
const VRJourneyViewer = lazy(() => import("../components/VRJourneyViewer"));

export interface PlannerDefaults { origin?: string; destination?: string; startISO?: string; nights?: number; travellers?: number; budget?: number }
interface Props { fallbackPlan?: TripPlan | null; initialPrompt?: string; defaults?: PlannerDefaults; onPlanChange?: (p: TripPlan) => void; onCheckout: (p: TripPlan) => void; onBack?: () => void }

const ICON: Record<string, ReactNode> = { train: <Train size={18} />, bus: <Bus size={18} />, flight: <Plane size={18} />, cab: <Car size={18} />, auto: <Car size={18} />, metro: <Train size={18} />, walk: <Footprints size={18} /> };
const iconOf = (s: TripStep) => (s.type === "transit_leg" ? ICON[s.mode] : s.type === "hotel_checkin" ? <Building2 size={18} /> : s.type === "dining" ? <Utensils size={18} /> : <Landmark size={18} />);
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const EDGE: Record<string, string> = { transit_leg: "border-l-blue-600", hotel_checkin: "border-l-indigo-600", dining: "border-l-orange-500", sightseeing: "border-l-teal-600" };
const PILL = "flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-blue-50";
const INPUT = "mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm text-slate-900";
type Panel = { id: string; mode: "transit" | "stay" } | null;
type Status = { kind: "ok" | "pending" | "error"; text: string } | null;

export default function PlannerPage({ fallbackPlan, initialPrompt = "", defaults, onPlanChange, onCheckout, onBack }: Props) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [lang, setLang] = useState<SpeechLang>("en-IN");
  const [origin, setOrigin] = useState(defaults?.origin ?? "");
  const [dest, setDest] = useState(defaults?.destination ?? "");
  const [start, setStart] = useState(defaults?.startISO?.slice(0, 10) ?? "");
  const [nights, setNights] = useState(defaults?.nights ?? 3);
  const [pax, setPax] = useState(defaults?.travellers ?? 2);
  const [plan, setPlan] = useState<TripPlan | null>(fallbackPlan ?? null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [tab, setTab] = useState<"timeline" | "trailer" | "vr">("timeline");
  const [panel, setPanel] = useState<Panel>(null);
  const [tourFor, setTourFor] = useState<string | null>(null);
  const [arFor, setArFor] = useState<string | null>(null);
  const refined = useRef(new Set<string>());
  const [routeNote, setRouteNote] = useState<string | null>(null);

  useEffect(() => { if (!plan && fallbackPlan) setPlan(fallbackPlan); }, [fallbackPlan, plan]);
  useEffect(() => { if (plan) onPlanChange?.(plan); }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps

  const generate = async () => {
    if (!prompt.trim() && !dest.trim()) { setStatus({ kind: "error", text: "Tell me where you want to go, or type a destination." }); return; }
    setBusy(true); setStatus(null); setPanel(null);
    try {
      const r = await api.plan({ prompt: prompt.trim(), language: lang, origin: origin || undefined, destination: dest || undefined, start_date: start || undefined, nights, travellers: pax, budget: defaults?.budget });
      setPlan(r.plan); refined.current.clear(); setStatus({ kind: "ok", text: `Planned by ${r.plan.generated_by.name}.` });
    } catch (e) {
      if (isPending(e)) {
        if (fallbackPlan) { setPlan(fallbackPlan); setStatus({ kind: "pending", text: "Gemini planner isn't connected yet, so this itinerary comes from Tripzy's built-in offline planner. Prices are estimates, not live quotes." }); }
        else setStatus({ kind: "pending", text: `${(e as Error).message} Use "Plan New Trip" in the app to build a trip with the built-in planner, then open it here.` });
      } else setStatus({ kind: "error", text: e instanceof Error ? e.message : "Couldn't build your plan." });
    } finally { setBusy(false); }
  };

  /* Refine Bengaluru ride fares with a real routed distance once /api/routes is live. */
  useEffect(() => {
    if (!plan) return;
    let dead = false;
    const todo = plan.steps.filter((s): s is Extract<TripStep, { type: "transit_leg" }> & { ride_task: NonNullable<TransitLeg["ride_task"]> } => isRide(s) && s.fare?.provider.state === "estimate" && !refined.current.has(`${plan.id}:${s.id}`));
    if (!todo.length) return;
    (async () => {
      for (const s of todo) {
        refined.current.add(`${plan.id}:${s.id}`);
        try {
          const r = await api.routes({ from: s.ride_task.pickup.label, to: s.ride_task.drop.label, mode: "drive" });
          if (dead) return;
          setPlan((p) => p && withRideDistance({ ...p, steps: p.steps.map((x) => (x.id === s.id && x.type === "transit_leg" ? { ...x, route: r.route } : x)) }, s.id, r.route.distance_km, r.provider));
          setRouteNote(null);
        } catch (e) { if (!dead && isPending(e)) setRouteNote("Ride distances are estimated until Geoapify routing is connected. Fares update automatically once it is."); break; }
      }
    })();
    return () => { dead = true; };
  }, [plan?.id, plan?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = useMemo(() => {
    const m = new Map<string, TripStep[]>();
    (plan?.steps ?? []).forEach((s) => m.set(dayKey(s.start_iso), [...(m.get(dayKey(s.start_iso)) ?? []), s]));
    return [...m.entries()];
  }, [plan?.steps]);

  const markBooked = useCallback((legId: string, ref: string) => setPlan((p) => p && { ...p, steps: p.steps.map((s) => (s.id === legId && s.type === "transit_leg" && s.ride_task ? { ...s, ride_task: { ...s.ride_task, status: "booked", booking_reference: ref, booked_at_iso: new Date().toISOString() } } : s)) }), []);
  const pickTransit = (id: string, leg: TransitLeg) => { setPlan((p) => p && swapTransit(p, id, leg)); setPanel(null); };
  const pickStay = (stay: StayLeg) => { setPlan((p) => p && swapStay(p, stay)); setPanel(null); };
  const outboundId = plan?.steps.find((s) => s.type === "transit_leg" && !s.ride_task && s.alt_key === "outbound")?.id;
  /** A searched leg replaces the outbound leg, or is inserted at the front when the plan has none. */
  const useSearched = (leg: TransitLeg) => { setPlan((p) => { if (!p) return p; return outboundId ? swapTransit(p, outboundId, leg) : withSteps(p, [leg, ...p.steps]); }); setPanel(null); };
  const stayNights = (plan && stayOf(plan)?.nights) ?? nights;
  const city = (l: string) => l.split(",")[0];

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 pb-40 pt-4">
      <header className="flex items-center justify-between gap-2">
        <div><h1 className="text-2xl font-black text-slate-900">Tripzy Studio</h1><p className="text-sm text-slate-600">Door-to-door plans, built and booked inside Tripzy.</p></div>
        {onBack && <button type="button" onClick={onBack} className="rounded-full border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700">Back</button>}
      </header>

      <VoicePromptInput value={prompt} onChange={setPrompt} onSubmit={() => void generate()} language={lang} onLanguageChange={setLang} placeholder="e.g. 4 days in Goa from Bengaluru for 2, budget ₹25,000, beaches and good seafood…" />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <label className="col-span-1 text-xs font-bold text-slate-600">From<input value={origin} onChange={(e) => setOrigin(e.target.value)} className={INPUT} /></label>
        <label className="col-span-1 text-xs font-bold text-slate-600">To<input value={dest} onChange={(e) => setDest(e.target.value)} className={INPUT} /></label>
        <label className="text-xs font-bold text-slate-600">Start<input type="date" value={start} onChange={(e) => setStart(e.target.value)} className={INPUT} /></label>
        <label className="text-xs font-bold text-slate-600">Nights<input type="number" min={1} max={30} value={nights} onChange={(e) => setNights(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} className={INPUT} /></label>
        <label className="text-xs font-bold text-slate-600">Travellers<input type="number" min={1} max={20} value={pax} onChange={(e) => setPax(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} className={INPUT} /></label>
      </div>

      <button type="button" onClick={() => void generate()} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 py-3 text-base font-extrabold text-white disabled:opacity-60">
        {busy ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />}{busy ? "Planning…" : plan ? "Plan again" : "Build my trip"}
      </button>

      {status && (status.kind === "pending" ? <PendingNotice title="Planner status" message={status.text} /> : <p role={status.kind === "error" ? "alert" : "status"} className={`text-sm font-semibold ${status.kind === "error" ? "text-red-600" : "text-emerald-700"}`}>{status.text}</p>)}

      {plan && (
        <>
          <div className="flex flex-wrap items-center gap-2"><ProviderBadge provider={plan.generated_by} />{plan.notes?.map((n) => <span key={n} className="text-xs text-slate-600">{n}</span>)}</div>
          <div role="tablist" aria-label="Trip views" className="flex overflow-x-auto rounded-full border border-slate-300 bg-white p-0.5 text-sm font-bold">
            {([["timeline", "Timeline"], ["trailer", "Trip Trailer"], ["vr", "360° / VR"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex-1 whitespace-nowrap rounded-full px-4 py-1.5 ${tab === k ? "bg-blue-700 text-white" : "text-slate-700"}`}>{l}</button>))}
          </div>

          {tab === "trailer" && <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-slate-200" />}><TripTrailerPlayer plan={plan} language={lang} /></Suspense>}
          {tab === "vr" && <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-slate-200" />}><VRJourneyViewer plan={plan} /></Suspense>}

          {tab === "timeline" && (
            <div className="space-y-5">
              {routeNote && <p className="rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-900">{routeNote}</p>}
              {days.map(([k, steps], di) => (
                <section key={k} aria-label={`Day ${di + 1}`}>
                  <h2 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-slate-500">Day {di + 1} · {fmtDate(steps[0].start_iso)}</h2>
                  <ol className="space-y-3">
                    {steps.map((t) => (
                      <li key={t.id} data-step-id={t.id} className={`rounded-2xl border border-l-4 border-slate-200 bg-white p-4 shadow-sm ${EDGE[t.type]}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-extrabold text-blue-800">{fmtTime(t.start_iso)}{t.duration_min ? ` · ${fmtDur(t.duration_min)}` : ""}</span>
                          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">{isRide(t) ? `${fmtINR(t.ride_task.escrow_amount)} escrow` : t.fare?.total ? fmtINR(t.fare.total) : "Free / pay at venue"}</span>
                        </div>
                        <div className="mt-2 flex items-start gap-3">
                          <span className="mt-0.5 text-slate-500">{iconOf(t)}</span>
                          <div className="min-w-0 flex-1">
                            <h3 className="font-extrabold text-slate-900">{t.title}</h3>
                            {t.subtitle && <p className="text-xs text-slate-600">{t.subtitle}</p>}
                            {t.type === "transit_leg" && <p className="text-xs text-slate-500">{t.from.label} → {t.to.label}</p>}
                            {t.fare && <ProviderBadge provider={t.fare.provider} className="mt-1" />}
                            {t.type === "sightseeing" && t.plan_b && <p className="mt-1 text-[11px] text-amber-800">Plan B: {t.plan_b}</p>}
                          </div>
                        </div>
                        {t.type === "transit_leg" && t.route && <div className="mt-2"><RouteMiniMap route={t.route} /></div>}
                        {isRide(t) && <div className="mt-3"><NammaYatriConciergeCard task={t.ride_task} onBooked={markBooked} /></div>}

                        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                          {t.type === "transit_leg" && !t.ride_task && <button type="button" aria-label={`Change ${t.title}`} onClick={() => setPanel(panel?.id === t.id ? null : { id: t.id, mode: "transit" })} className={PILL}><RefreshCw size={12} />Change</button>}
                          {t.type === "hotel_checkin" && (<>
                            <button type="button" aria-label={`Swap ${t.hotel_name}`} onClick={() => setPanel(panel?.id === t.id ? null : { id: t.id, mode: "stay" })} className={PILL}><RefreshCw size={12} />Swap hotel</button>
                            <button type="button" onClick={() => setTourFor(tourFor === t.id ? null : t.id)} className={PILL}><Eye size={12} />{t.is_360_verified ? "360° room tour" : "Room photos"}<ChevronDown size={12} /></button>
                          </>)}
                          {t.type === "sightseeing" && <button type="button" onClick={() => setArFor(arFor === t.id ? null : t.id)} className={PILL}><Clapperboard size={12} />AR preview</button>}
                          <button type="button" aria-label={`Remove ${t.title}`} onClick={() => setPlan((p) => p && removeStep(p, t.id))} className="flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-600 hover:bg-red-100"><Trash2 size={12} />Remove</button>
                        </div>

                        {t.type === "hotel_checkin" && tourFor === t.id && <div className="mt-3"><RoomTour360 stay={t} /></div>}
                        {t.type === "sightseeing" && arFor === t.id && <div className="mt-3"><LandmarkAR step={t} /></div>}

                        {panel?.id === t.id && panel.mode === "stay" && t.type === "hotel_checkin" && (
                          <div className="mt-3 rounded-xl bg-slate-50 p-3"><HotelSearchPanel destination={plan.destination.label} checkin={t.start_iso.slice(0, 10)} checkout={(t.end_iso ?? t.start_iso).slice(0, 10)} adults={plan.travellers} rooms={plan.rooms} nights={stayNights} fallback={plan.alternatives.stays} onPick={pickStay} /></div>)}

                        {panel?.id === t.id && panel.mode === "transit" && t.type === "transit_leg" && (
                          <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-3">
                            {(plan.alternatives.transit[t.alt_key ?? "outbound"] ?? []).length > 0 && (
                              <div><div className="mb-1 text-xs font-extrabold uppercase text-slate-500">Planner alternatives (estimates)</div>
                                <div className="grid gap-2 sm:grid-cols-2">{(plan.alternatives.transit[t.alt_key ?? "outbound"] ?? []).map((x) => (
                                  <div key={x.id} className="rounded-xl border border-slate-200 bg-white p-3"><div className="font-bold text-slate-900">{x.title}</div><div className="text-xs text-slate-600">{x.subtitle}</div>
                                    <div className="mt-1 flex items-center justify-between"><b>{fmtINR(x.fare?.total ?? 0)}</b>{x.fare && <ProviderBadge provider={x.fare.provider} />}</div>
                                    <button type="button" onClick={() => pickTransit(t.id, x)} className="mt-2 w-full rounded-lg bg-slate-900 py-1.5 text-xs font-bold text-white">Use this</button></div>))}</div></div>)}
                            {(t.mode === "flight" || t.mode === "train" || t.mode === "bus" || t.mode === "cab") && (<>
                              <TrainSearchPanel from={city(plan.origin.label)} to={city(plan.destination.label)} date={t.start_iso.slice(0, 10)} onPick={(x) => (t.id === outboundId ? useSearched(x) : pickTransit(t.id, x))} />
                              <FlightSearchPanel from={city(plan.origin.label)} to={city(plan.destination.label)} date={t.start_iso.slice(0, 10)} adults={plan.travellers} onPick={(x) => (t.id === outboundId ? useSearched(x) : pickTransit(t.id, x))} />
                            </>)}
                          </div>)}
                      </li>))}
                  </ol>
                </section>))}
              {plan.steps.length === 0 && <p className="rounded-xl bg-slate-100 p-4 text-sm text-slate-600">Every step was removed. Build a new plan to start again.</p>}
            </div>)}

          <div className="fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-4xl border-t border-slate-200 bg-white p-3 shadow-[0_-4px_16px_rgba(0,0,0,.06)]">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase text-slate-500">Total payable upfront</div>
                <div aria-live="polite" data-testid="upfront-total" className="text-2xl font-black text-slate-900">{fmtINR(plan.totals.upfront_payable)}</div>
                <div className="text-[11px] text-slate-500">incl. taxes{plan.totals.ride_escrow ? ` and ${fmtINR(plan.totals.ride_escrow)} ride escrow` : ""}</div>
              </div>
              <button type="button" disabled={plan.steps.length === 0} onClick={() => onCheckout(plan)} className="rounded-xl bg-emerald-700 px-6 py-3 text-base font-extrabold text-white disabled:opacity-40">Review & pay</button>
            </div>
          </div>
        </>)}
    </div>
  );
}
