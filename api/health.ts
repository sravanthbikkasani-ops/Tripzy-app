import { env, json } from "./_lib/http.js";
import { cacheBackend, cacheStats, CACHE_TTL_MS } from "./_lib/quota.js";

/** GET /api/health — liveness plus which providers are configured (booleans only; never values). */
export const GET = async (): Promise<Response> => json({
  ok: true, time: new Date().toISOString(), runtime: process.version,
  services: {
    gemini: !!env("GEMINI_API_KEY"), sarvam: !!env("SARVAM_API_KEY"), geoapify: !!env("GEOAPIFY_API_KEY"),
    hotelbeds: !!(env("HOTELBEDS_API_KEY") && env("HOTELBEDS_SECRET")), flights_serpapi: !!env("SERPAPI_KEY"),
    trains_rapidapi: !!(env("RAPIDAPI_IRCTC_KEY") && env("RAPIDAPI_IRCTC_HOST")), razorpay: !!(env("RAZORPAY_KEY_ID") && env("RAZORPAY_KEY_SECRET")),
    partner_storage: !!(env("VITE_SUPABASE_URL") && env("SUPABASE_SERVICE_ROLE_KEY")), weather_open_meteo: true, traffic_tomtom: !!env("TOMTOM_API_KEY"), street_mapillary: !!env("MAPILLARY_ACCESS_TOKEN"),
  },
  cache: { backend: cacheBackend(), ttl_minutes: CACHE_TTL_MS / 60000, ...cacheStats },
});
