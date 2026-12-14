import { HttpError, upstream } from "./http.js";
import { cached } from "./quota.js";

export interface WeatherDay { date: string; max_c: number; min_c: number; rain_pct: number; summary: string }
export interface WeatherResponse { days: WeatherDay[]; source: "Open-Meteo"; attribution: string }
/** WMO weather codes -> plain words */
export const wmo = (c: number): string => (c === 0 ? "Clear" : c <= 2 ? "Partly cloudy" : c === 3 ? "Overcast" : c === 45 || c === 48 ? "Fog" : c >= 51 && c <= 57 ? "Drizzle" : c >= 61 && c <= 67 ? "Rain" : c >= 71 && c <= 77 ? "Snow" : c >= 80 && c <= 82 ? "Showers" : c >= 95 ? "Thunderstorm" : "Mixed");
/** Free, keyless forecast (Open-Meteo). Cached 2 h per ~1 km cell so repeat opens never spend quota. */
export const forecast = (lat: number, lng: number, days = 5): Promise<WeatherResponse> => cached("weather", { lat, lng, days }, () => forecastLive(lat, lng, days), { shouldCache: (r) => r.days.length > 0 });
async function forecastLive(lat: number, lng: number, days: number): Promise<WeatherResponse> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new HttpError(400, "lat and lng must be valid coordinates.");
  const d = await upstream("Open-Meteo", `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FKolkata&forecast_days=${Math.min(7, Math.max(1, days))}`, {}, 8_000);
  const t: string[] = d?.daily?.time ?? []; if (!t.length) throw new HttpError(422, "No forecast is available for that place.");
  return { days: t.map((date, i) => ({ date, max_c: Math.round(d.daily.temperature_2m_max?.[i] ?? 0), min_c: Math.round(d.daily.temperature_2m_min?.[i] ?? 0), rain_pct: Math.round(d.daily.precipitation_probability_max?.[i] ?? 0), summary: wmo(Number(d.daily.weather_code?.[i] ?? -1)) })), source: "Open-Meteo", attribution: "Weather data by Open-Meteo.com" };
}
