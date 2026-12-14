import { HttpError, handle, int, isoDate, json, readJson, text } from "../_lib/http.js";
import { searchFlights } from "../_lib/flights.js";

/** POST /api/flights/search — SerpApi `google_flights` engine, one-way, domestic India. */
export const POST = handle(async (req) => {
  const b = await readJson(req, 5_000); const cabin = b.cabin === undefined ? "economy" : String(b.cabin);
  if (!["economy", "premium", "business"].includes(cabin)) throw new HttpError(400, "cabin must be economy, premium or business.");
  return json(await searchFlights({ from: text(b.from, "from", 80), to: text(b.to, "to", 80), date: isoDate(b.date, "date"), adults: int(b.adults, "adults", 1, 9, 1), cabin: cabin as "economy" }));
});
