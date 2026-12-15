import { HttpError, env } from "./http.js";
import { PERMANENT_TTL_MS, cached } from "./quota.js";
import { route } from "./geo.js";
import type { LatLng } from "../../src/shared/types/tripPlan";

/**
 * The route map picture for the trip video and the trip page. The Geoapify key stays on the server: this fetches the picture once, stores it in
 * api_cache for good, and the browser receives plain image bytes from our own domain (so a <canvas> can draw it without tainting).
 */
export interface StaticMap { b64: string; type: string; bytes: number }
const r4 = (n: number) => Number(n.toFixed(4));
const thin = (pts: [number, number][], max = 60) => { if (pts.length <= max) return pts; const s = (pts.length - 1) / (max - 1); return Array.from({ length: max }, (_, i) => pts[Math.min(pts.length - 1, Math.round(i * s))]); };
export const staticMapUrl = (key: string, from: LatLng, to: LatLng, poly: [number, number][], w: number, h: number) => {
  const geometry = poly.length > 1 ? `&geometry=${encodeURIComponent(`polyline:${poly.map(([la, ln]) => `${ln.toFixed(4)},${la.toFixed(4)}`).join(",")};linewidth:6;linecolor:#2563eb;lineopacity:0.9`)}` : "";
  const marks = [[from, "#16a34a", "A"], [to, "#dc2626", "B"]].map(([p, c, t]) => `marker=${encodeURIComponent(`lonlat:${(p as LatLng).lng.toFixed(5)},${(p as LatLng).lat.toFixed(5)};color:${c};size:large;text:${t};textsize:small`)}`).join("&");
  return `https://maps.geoapify.com/v1/staticmap?style=osm-bright&width=${w}&height=${h}&format=jpeg&scaleFactor=1${geometry}&${marks}&apiKey=${key}`;
};
async function live(from: LatLng, to: LatLng, w: number, h: number): Promise<StaticMap> {
  const key = env("GEOAPIFY_API_KEY"); if (!key) throw new HttpError(501, "Geoapify is not configured.");
  let poly: [number, number][] = []; try { poly = thin((await route(from, to, "drive")).polyline); } catch { /* markers alone still make a useful map */ }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12_000);
  try {
    const r = await fetch(staticMapUrl(key, from, to, poly, w, h), { signal: ctl.signal }); if (!r.ok) throw new HttpError(502, `Geoapify static map failed (${r.status}).`);
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length < 1000 || buf.length > 600_000) throw new HttpError(502, "Geoapify static map was empty or too large.");
    return { b64: buf.toString("base64"), type: r.headers.get("content-type")?.split(";")[0] || "image/jpeg", bytes: buf.length };
  } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(504, "Geoapify static map did not respond in time."); } finally { clearTimeout(t); }
}
export const staticMap = (from: LatLng, to: LatLng, w = 1280, h = 720): Promise<StaticMap> => cached("staticmap", { from: { lat: r4(from.lat), lng: r4(from.lng) }, to: { lat: r4(to.lat), lng: r4(to.lng) }, w, h }, () => live(from, to, w, h), { ttlMs: PERMANENT_TTL_MS });

/** Hosts the canvas may need pictures from. Anything else is refused (no open proxy). */
export const IMAGE_HOSTS = [/^upload\.wikimedia\.org$/, /^photos\.hotelbeds\.com$/, /(^|\.)fbcdn\.net$/, /(^|\.)mapillary\.com$/, /^images\.unsplash\.com$/, /^maps\.geoapify\.com$/, /^pannellum\.org$/];
export const allowedImage = (u: string): URL | null => { try { const x = new URL(u); return x.protocol === "https:" && IMAGE_HOSTS.some((r) => r.test(x.hostname)) ? x : null; } catch { return null; } };
export async function proxyImage(u: string): Promise<Response> {
  const url = allowedImage(u); if (!url) throw new HttpError(400, "That picture host is not allowed.");
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9_000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "TripzyBot/1.0 (https://tripzy.vercel.app)" } }); const type = r.headers.get("content-type") || "";
    if (!r.ok || !/^image\/(jpeg|png|webp)/.test(type)) throw new HttpError(502, "The picture could not be loaded.");
    const buf = await r.arrayBuffer(); if (buf.byteLength > 4_000_000) throw new HttpError(413, "The picture is too large.");
    return new Response(buf, { status: 200, headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400, s-maxage=604800", "Access-Control-Allow-Origin": "*" } });
  } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(504, "The picture did not load in time."); } finally { clearTimeout(t); }
}
