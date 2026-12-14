import { handle, int, isoDate, json, readJson, text } from "../_lib/http.js";
import { searchTrains } from "../_lib/trains.js";

/** POST /api/trains/search — trains between stations with per-passenger fares (RapidAPI IRCTC). */
export const POST = handle(async (req) => {
  const b = await readJson(req, 5_000);
  return json(await searchTrains({ from: text(b.from, "from", 80), to: text(b.to, "to", 80), date: isoDate(b.date, "date"), adults: b.adults ? int(b.adults, "adults", 1, 6) : 1 }));
});
