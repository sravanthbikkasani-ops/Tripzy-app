import { HttpError, handle, int, json, readJson, requireEnv, text, upstream } from "../_lib/http.js";
import { serverTotals } from "../_lib/totals.js";
import type { PaymentOrderRequest, PaymentOrderResponse, TripPlan } from "../../src/shared/types/tripPlan";

export const receiptFor = (planId: string) => `tz_${planId.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 40);
const MAX_INR = 1_000_000;

/**
 * POST /api/payments/order — creates a Razorpay order.
 * The amount is RE-PRICED here from the plan (ride escrow is recomputed from distance + pickup time) and must match what the
 * client displayed. NOTE: fares inside the plan are still client-supplied; for a fully trust-minimised flow, store plans server-side
 * when you create them. Today the concierge model (every booking confirmed by a human before purchase) covers that gap.
 */
export const POST = handle(async (req) => {
  const [keyId, secret] = requireEnv("Razorpay", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET");
  const b = (await readJson(req, 1_500_000)) as unknown as Partial<PaymentOrderRequest>;
  const planId = text(b.plan_id, "plan_id", 80); int(b.plan_version, "plan_version", 0, 100000);
  const t = b.traveller; if (!t) throw new HttpError(400, "traveller is required.");
  const name = text(t.name, "name", 80), phone = text(t.phone, "phone", 20).replace(/\D/g, ""), email = text(t.email, "email", 120);
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, "Enter a valid 10-digit Indian mobile number.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  const plan = b.plan as TripPlan | undefined; if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) throw new HttpError(400, "plan with at least one step is required.");
  const totals = serverTotals(plan.steps); const amount = int(b.amount, "amount", 1, MAX_INR);
  if (Math.abs(totals.upfront_payable - amount) > 1) throw new HttpError(409, `The total changed to ₹${totals.upfront_payable.toLocaleString("en-IN")}. Please review your trip again.`);
  if (totals.upfront_payable < 1 || totals.upfront_payable > MAX_INR) throw new HttpError(422, "This amount can't be paid online. Please contact your concierge.");
  const amountPaise = totals.upfront_payable * 100; const receipt = receiptFor(planId);
  const o = await upstream("Razorpay", "https://api.razorpay.com/v1/orders", {
    method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: amountPaise, currency: "INR", receipt, notes: { plan_id: planId.slice(0, 80), plan_version: String(b.plan_version), traveller: name.slice(0, 60), phone, email } }),
  }, 20_000);
  if (!o?.id) throw new HttpError(502, "Razorpay did not return an order.");
  return json({ order_id: o.id, razorpay_key_id: keyId, amount: amountPaise, amount_paise: amountPaise, currency: "INR", receipt } satisfies PaymentOrderResponse & { amount: number } /* `amount` = paise, as Razorpay expects; `amount_paise` is the same value for the typed client */);
});
