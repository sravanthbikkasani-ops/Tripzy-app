import { HttpError, handle, json, readJson, text } from "../_lib/http.js";
import { checkRate } from "../_lib/hotelbeds.js";

/** POST /api/hotels/checkrate — Hotelbeds CheckRate; must succeed immediately before any booking. */
export const POST = handle(async (req) => {
  const b = await readJson(req, 5_000); const key = text(b.rate_key, "rate_key", 2000);
  if (/\s/.test(key)) throw new HttpError(400, "rate_key is invalid.");
  const expected = b.expected_total !== undefined ? Number(b.expected_total) : undefined; // optional extra; the current client does not send it
  return json(await checkRate(key, Number.isFinite(expected) ? expected : undefined));
});
