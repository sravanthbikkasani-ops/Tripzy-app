import { cached } from "./quota.js";
import { HttpError, providerInfo, requireEnv, upstream } from "./http.js";
import { INDIA_CODES, toAirportCodes } from "./airports.js";
import type { FlightOffer, FlightSearchRequest, FlightSearchResponse } from "../../src/shared/types/tripPlan";

const CLASS = { economy: "1", premium: "2", business: "3" } as const;
const NOTE = "Live all-in fares from Google Flights via SerpApi (per-adult price × travellers). Tax split, fare rules, seat maps and baggage fees are not provided by this source — your concierge confirms them before booking. Cabin-bag size shown is the common 55×35×25 cm; confirm with the airline.";

/** "2026-12-20 06:05" (airport-local, India) -> ISO with +05:30. */
const isoIST = (s: string) => `${s.trim().replace(" ", "T")}:00+05:30`;

export const searchFlights = (req: FlightSearchRequest): Promise<FlightSearchResponse> => cached("flights", req, () => searchFlightsLive(req), { shouldCache: (r) => r.offers.length > 0 });
async function searchFlightsLive(req: FlightSearchRequest): Promise<FlightSearchResponse> {
  const [key] = requireEnv("Flight provider (SerpApi)", "SERPAPI_KEY");
  const dep = toAirportCodes(req.from), arr = toAirportCodes(req.to);
  if (!dep || !arr) throw new HttpError(422, `We can't map "${!dep ? req.from : req.to}" to an airport yet. Enter a 3-letter airport code such as BLR.`);
  const adults = Math.max(1, req.adults);
  // Query ONE adult: the per-person price is then unambiguous, and we multiply by travellers ourselves.
  const q = new URLSearchParams({ engine: "google_flights", departure_id: dep, arrival_id: arr, outbound_date: req.date, type: "2", adults: "1", travel_class: CLASS[req.cabin ?? "economy"], currency: "INR", hl: "en", gl: "in", api_key: key });
  let d: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { d = await upstream("SerpApi", `https://serpapi.com/search.json?${q}`, {}, 30_000); }
  catch (e) { throw e; }
  const groups: any[] = [...(d?.best_flights ?? []), ...(d?.other_flights ?? [])]; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!groups.length && d?.error && !/hasn't returned any results/i.test(String(d.error))) throw new HttpError(502, "The flight provider could not complete this search.");
  const offers: FlightOffer[] = [];
  for (const g of groups) {
    const segs: any[] = g.flights ?? []; if (!segs.length || typeof g.price !== "number") continue; // eslint-disable-line @typescript-eslint/no-explicit-any
    const first = segs[0], last = segs[segs.length - 1];
    if (!INDIA_CODES.has(first.departure_airport?.id) || !INDIA_CODES.has(last.arrival_airport?.id)) continue; // domestic only: times are airport-local and we only know IST
    const total = Math.round(g.price * adults);
    offers.push({
      offer_id: String(g.booking_token ?? `${first.flight_number}-${first.departure_airport?.time}`).slice(0, 400),
      airline: String(first.airline ?? "Airline"), flight_no: String(first.flight_number ?? ""),
      from_code: first.departure_airport.id, to_code: last.arrival_airport.id,
      depart_iso: isoIST(first.departure_airport.time), arrive_iso: isoIST(last.arrival_airport.time),
      duration_min: Number(g.total_duration ?? segs.reduce((n, s) => n + Number(s.duration ?? 0), 0)), stops: segs.length - 1,
      cabin: String(first.travel_class ?? "Economy"),
      fare: { base_fare: total, taxes: [], fees: [], total, cancellation_rules: [], provider: providerInfo("Google Flights via SerpApi", "live", "All-in fare; tax split not provided by source.") },
      cabin_bag_cm: [55, 35, 25], cabin_bag_kg: 7, checked_baggage: [], seats: [],
      refundable: (g.flights ?? []).some((s: any) => (s.extensions ?? []).some((x: string) => /refundable/i.test(x) && !/non-?refundable/i.test(x))), // eslint-disable-line @typescript-eslint/no-explicit-any
    });
    if (offers.length >= 15) break;
  }
  return { offers, provider: providerInfo("Google Flights via SerpApi", "live", NOTE) };
}
