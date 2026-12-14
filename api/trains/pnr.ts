import { HttpError, handle, json } from "../_lib/http.js";
import { pnrStatus } from "../_lib/trains.js";

/** GET /api/trains/pnr?pnr=1234567890 — live PNR status. */
export const GET = handle(async (req) => {
  const pnr = new URL(req.url).searchParams.get("pnr") ?? "";
  if (!/^\d{10}$/.test(pnr)) throw new HttpError(400, "A PNR is exactly 10 digits.");
  return json(await pnrStatus(pnr));
});
