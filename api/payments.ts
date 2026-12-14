import { HttpError, handle } from "./_lib/http.js";
import { POST as order } from "./_lib/handlers/order.js";
import { POST as verify } from "./_lib/handlers/verify.js";

/**
 * One Vercel Function for both payment endpoints. Public URLs stay /api/payments/order and /api/payments/verify via
 * vercel.json rewrites -> /api/payments?action=order|verify. Falls back to the last path segment when ?action= is absent.
 * The request body is passed through untouched (the chosen handler reads and validates it).
 */
export const POST = handle(async (req) => {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? url.pathname.split("/").filter(Boolean).pop();
  if (action === "order") return order(req);
  if (action === "verify") return verify(req);
  throw new HttpError(400, "Unknown payments endpoint. Use /api/payments/order or /api/payments/verify.");
});
