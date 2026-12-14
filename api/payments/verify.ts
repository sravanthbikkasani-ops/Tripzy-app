import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError, handle, json, readJson, requireEnv, text, upstream } from "../_lib/http.js";
import { receiptFor } from "./order.js";
import type { PaymentVerifyResponse } from "../../src/shared/types/tripPlan";

const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** POST /api/payments/verify — HMAC-SHA256(order_id|payment_id, key_secret) must equal razorpay_signature; order receipt must match the plan. */
export const POST = handle(async (req) => {
  const [keyId, secret] = requireEnv("Razorpay", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET");
  const b = await readJson(req, 5_000);
  const orderId = text(b.order_id, "order_id", 60), paymentId = text(b.razorpay_payment_id, "razorpay_payment_id", 60), sig = text(b.razorpay_signature, "razorpay_signature", 200), planId = text(b.plan_id, "plan_id", 80);
  if (!/^[A-Za-z0-9_]+$/.test(orderId) || !/^[A-Za-z0-9_]+$/.test(paymentId)) throw new HttpError(400, "Invalid payment identifiers.");
  const expected = createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  if (!safeEq(expected, sig)) return json({ verified: false, message: "We couldn't verify this payment. If money was debited it will be refunded automatically." } satisfies PaymentVerifyResponse);
  // The signature proves payment <-> order. Also make sure this order was created for THIS plan (blocks re-using a cheap order for another trip).
  const order = await upstream("Razorpay", `https://api.razorpay.com/v1/orders/${orderId}`, { headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}` } }, 15_000);
  if (order?.receipt !== receiptFor(planId)) return json({ verified: false, message: "This payment doesn't match the trip being booked. Please contact your concierge." } satisfies PaymentVerifyResponse);
  return json({ verified: true, booking_reference: `TRZ-${paymentId.replace(/^pay_/, "").slice(-8).toUpperCase()}` } satisfies PaymentVerifyResponse);
});
