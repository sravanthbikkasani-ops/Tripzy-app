import { handle, int, isoDate, json, readJson, text, HttpError } from "../_lib/http.js";
import { searchHotels } from "../_lib/hotelbeds.js";

/** POST /api/hotels/search — Hotelbeds availability near the destination (SHA-256 X-Signature auth). */
export const POST = handle(async (req) => {
  const b = await readJson(req, 5_000);
  const checkin = isoDate(b.checkin, "checkin"); const checkout = isoDate(b.checkout, "checkout");
  if (checkout <= checkin) throw new HttpError(400, "checkout must be after checkin.");
  if (Date.parse(checkout) - Date.parse(checkin) > 30 * 86400_000) throw new HttpError(400, "Stays longer than 30 nights aren't supported.");
  const adults = int(b.adults, "adults", 1, 20), rooms = int(b.rooms, "rooms", 1, 10);
  return json(await searchHotels({ destination: text(b.destination, "destination", 120), checkin, checkout, adults, rooms: Math.min(rooms, adults), budget_per_night: b.budget_per_night ? int(b.budget_per_night, "budget_per_night", 100, 1_000_000) : undefined }));
});
