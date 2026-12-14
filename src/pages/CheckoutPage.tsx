import { useMemo, useState } from "react";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import ProviderBadge, { PendingNotice } from "../components/ProviderBadge";
import CabinBagAR from "../components/CabinBagAR";
import { CancellationList, FareTable } from "../components/SearchPanels";
import { api, isPending, loadRazorpay, openRazorpay } from "../services/api";
import type { TravellerDetails, TripPlan } from "../shared/types/tripPlan";
import { computeTotals, fmtDate, fmtINR, fmtTime, isRide } from "../utils/planLogic";

interface Props { plan: TripPlan; onBack: () => void; onPaid?: (plan: TripPlan, bookingRef: string) => void }

export const validTraveller = (t: TravellerDetails) => ({
  name: t.name.trim().length >= 2, phone: /^[6-9]\d{9}$/.test(t.phone.replace(/\s|-/g, "")), email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t.email.trim()),
});

export default function CheckoutPage({ plan, onBack, onPaid }: Props) {
  const totals = useMemo(() => computeTotals(plan.steps), [plan.steps]);
  const [t, setT] = useState<TravellerDetails>({ name: "", phone: "", email: "" });
  const [agree, setAgree] = useState(false); // never pre-checked
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "pending" | "error"; title?: string; text: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const v = validTraveller(t); const formOk = v.name && v.phone && v.email && agree && plan.steps.length > 0;
  const rides = plan.steps.filter(isRide);
  const carry = plan.steps.filter((s) => s.type === "transit_leg" && (s.mode === "flight" || s.mode === "train"));
  const pending = plan.steps.filter((s) => s.fare?.provider.state !== "live").length;

  const pay = async () => {
    setTouched(true); if (!formOk) return;
    setBusy(true); setMsg(null);
    try {
      const order = await api.paymentsOrder({ plan_id: plan.id, plan_version: plan.version, amount: totals.upfront_payable, traveller: { ...t, phone: t.phone.replace(/\D/g, "") }, plan: { ...plan, totals } });
      await loadRazorpay();
      const r = await openRazorpay({ key: order.razorpay_key_id, amount: order.amount_paise, currency: order.currency, order_id: order.order_id, name: "Tripzy", description: plan.title, prefill: { name: t.name, email: t.email, contact: t.phone }, theme: { color: "#1d4ed8" } });
      const ver = await api.paymentsVerify({ order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature, plan_id: plan.id });
      if (!ver.verified) throw new Error(ver.message ?? "We couldn't verify your payment. If money was debited it will be refunded automatically.");
      const ref = ver.booking_reference ?? order.order_id; setDone(ref);
      onPaid?.({ ...plan, totals, steps: plan.steps.map((s) => (isRide(s) ? { ...s, ride_task: { ...s.ride_task, escrow_state: "paid_to_tripzy_escrowed_ride_wallet" } } : s)) }, ref);
    } catch (e) {
      if (isPending(e)) setMsg({ kind: "pending", title: "Payments awaiting configuration", text: "Secure checkout turns on once your backend is connected to Razorpay (POST /api/payments/order and /verify). You have not been charged." });
      else setMsg({ kind: "error", text: e instanceof Error ? e.message : "Payment failed. You have not been charged." });
    } finally { setBusy(false); }
  };

  if (done) return (
    <div className="mx-auto max-w-xl space-y-3 px-4 py-10 text-center"><CheckCircle2 size={56} className="mx-auto text-emerald-600" /><h1 className="text-2xl font-black text-slate-900">Payment received</h1>
      <p className="text-slate-700">Booking reference <b>{done}</b>. Your concierge confirms each booking and opens the ride bookings at T − 15 minutes.</p>
      {rides.length > 0 && <p className="text-sm text-slate-600">{fmtINR(totals.ride_escrow)} is held in your Tripzy Escrowed Ride Wallet.</p>}
      <button type="button" onClick={onBack} className="rounded-xl bg-blue-700 px-6 py-3 font-extrabold text-white">Back to my trip</button></div>
  );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 pb-32 pt-4">
      <header className="flex items-center justify-between"><h1 className="text-2xl font-black text-slate-900">Review & pay</h1><button type="button" onClick={onBack} className="rounded-full border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700">Back</button></header>
      {pending > 0 && <PendingNotice title="Some prices are estimates" message={`${pending} item${pending > 1 ? "s are" : " is"} priced from Tripzy's planner or awaiting a live provider. Your concierge confirms the exact amount before anything is booked; you can cancel free until then.`} />}

      <section aria-label="Fare ledger" className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-500">Itemised fare</h2>
        {plan.steps.filter((s) => s.fare || isRide(s)).map((s) => (
          <details key={s.id} className="rounded-xl bg-slate-50 p-2.5">
            <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm"><span className="min-w-0 truncate font-bold text-slate-900">{s.title}<span className="ml-1 text-xs font-normal text-slate-500">{fmtDate(s.start_iso)} {fmtTime(s.start_iso)}</span></span><b>{fmtINR(isRide(s) ? s.ride_task.escrow_amount : (s.fare?.total ?? 0))}</b></summary>
            {s.fare && <div className="mt-2 space-y-1.5"><ProviderBadge provider={s.fare.provider} /><FareTable fare={s.fare} /><CancellationList rules={s.fare.cancellation_rules} /></div>}
          </details>))}
        <table className="w-full text-sm"><tbody>
          <tr><td className="py-0.5 text-slate-600">Subtotal</td><td className="text-right">{fmtINR(totals.subtotal)}</td></tr>
          <tr><td className="py-0.5 text-slate-600">GST & taxes</td><td className="text-right">{fmtINR(totals.taxes)}</td></tr>
          {totals.ride_escrow > 0 && <tr><td className="py-0.5 text-slate-600">Ride wallet escrow (Namma Yatri, {rides.length} ride{rides.length > 1 ? "s" : ""})</td><td className="text-right">{fmtINR(totals.ride_escrow)}</td></tr>}
          <tr><td className="py-0.5 text-slate-600">Tripzy service fee (3% of subtotal)</td><td className="text-right">{fmtINR(totals.tripzy_fee)}</td></tr>
          <tr className="border-t border-slate-300"><td className="pt-1.5 text-base font-black">Total payable now</td><td data-testid="checkout-total" className="pt-1.5 text-right text-base font-black">{fmtINR(totals.upfront_payable)}</td></tr>
        </tbody></table>
        <p className="text-xs text-slate-500">No add-ons are pre-selected. Fees are listed above exactly as they will be charged.</p>
      </section>

      {rides.length > 0 && (
        <section aria-label="Ride escrow" className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-amber-900"><ShieldCheck size={16} />Escrowed Ride Wallet</h2>
          <p className="mt-0.5 text-sm text-slate-700">Auto and mini-cab fares are collected now and held for you. Fifteen minutes before each pickup, your concierge books the ride on Namma Yatri (manual booking, shown on your trip). Unused ride money is refunded.</p>
          <ul className="mt-2 space-y-1 text-sm">{rides.map((r) => <li key={r.id} className="flex justify-between gap-2"><span>{r.title} · {fmtTime(r.ride_task.pickup_time_iso)}{r.ride_task.fare.is_night_fare ? " · 1.5x night fare" : ""}</span><b>{fmtINR(r.ride_task.escrow_amount)}</b></li>)}</ul>
        </section>)}

      {carry.length > 0 && <section aria-label="Cabin baggage check" className="space-y-2"><h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-500">Check your cabin bag before you pay</h2>
        {carry.slice(0, 1).map((s) => <CabinBagAR key={s.id} limitCm={s.type === "transit_leg" && s.cabin_bag_cm ? s.cabin_bag_cm : undefined} carrier={s.type === "transit_leg" && s.mode === "flight" ? s.operator : "Train carry-on size guide"} />)}</section>}

      <section aria-label="Traveller details" className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-500">Lead traveller</h2>
        {([["name", "Full name (as on ID)", "text", "name"], ["phone", "Mobile number", "tel", "tel"], ["email", "Email", "email", "email"]] as const).map(([k, label, type, ac]) => (
          <label key={k} className="block text-xs font-bold text-slate-600">{label}
            <input type={type} autoComplete={ac} value={t[k]} onChange={(e) => setT((x) => ({ ...x, [k]: e.target.value }))} aria-invalid={touched && !v[k]} className={`mt-0.5 w-full rounded-lg border px-3 py-2 text-sm text-slate-900 ${touched && !v[k] ? "border-red-500" : "border-slate-300"}`} />
            {touched && !v[k] && <span role="alert" className="text-[11px] font-semibold text-red-600">{k === "phone" ? "Enter a valid 10-digit Indian mobile number." : k === "email" ? "Enter a valid email." : "Enter the traveller's name."}</span>}
          </label>))}
        <label className="flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4" /><span>I've reviewed the fares, taxes and cancellation rules above and agree to Tripzy's booking terms.</span></label>
        {touched && !agree && <span role="alert" className="text-[11px] font-semibold text-red-600">Please confirm to continue.</span>}
      </section>

      {msg && (msg.kind === "pending" ? <PendingNotice title={msg.title ?? "Awaiting configuration"} message={msg.text} /> : <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700">{msg.text}</p>)}

      <div className="fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-4xl border-t border-slate-200 bg-white p-3">
        <button type="button" onClick={() => void pay()} disabled={busy || plan.steps.length === 0} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 py-3.5 text-base font-extrabold text-white disabled:opacity-50">{busy && <Loader2 size={18} className="animate-spin" />}Pay {fmtINR(totals.upfront_payable)} securely</button>
        <p className="mt-1 text-center text-[11px] text-slate-500">Secure Razorpay window opens inside Tripzy. You never leave this page.</p>
      </div>
    </div>
  );
}
