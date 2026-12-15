/**
 * Two-hour response cache that protects external quotas (Geoapify, SerpApi, Hotelbeds, RapidAPI, Open-Meteo, Wikimedia).
 *
 *   1. memory (this serverless instance, with in-flight de-duplication)  ->  2. Supabase table `api_cache` (shared by every instance)  ->  3. the real API
 *
 * - Keys are normalised: object keys sorted, strings trimmed / lower-cased / whitespace-collapsed, coordinates rounded to 4 decimals (~11 m), empty values dropped.
 * - TTL is 2 hours everywhere. Failures are never cached. `shouldCache` can veto an answer (e.g. an empty search).
 * - If Supabase isn't configured or is slow/down, the app silently uses memory only (and stops asking Supabase for 60 s so users never wait on it).
 * - It stores exactly what the upstream API returned and never alters a price.
 */
import { createHash } from "node:crypto";
import { env } from "./http.js";

export const CACHE_TTL_MS = 2 * 60 * 60_000;
const MAX_MEM = 300, DB_TIMEOUT_MS = 1500, DB_COOLDOWN_MS = 60_000, MAX_VALUE_BYTES = 900_000;
type Stats = { memHits: number; dbHits: number; misses: number; dbErrors: number; dbWrites: number };
export const cacheStats: Stats = { memHits: 0, dbHits: 0, misses: 0, dbErrors: 0, dbWrites: 0 };

/** Deterministic form of any JSON-able params. Same question, however it was typed -> same string. */
export function normalizeParams(v: unknown, key = ""): unknown {
  if (v === null || v === undefined) return undefined;
  if (typeof v === "string") { const s = v.trim().replace(/\s+/g, " "); return s === "" ? undefined : /^(apikey|key|token)$/i.test(key) ? undefined : s.toLowerCase(); }
  if (typeof v === "number") return Number.isFinite(v) ? (/^(lat|lng|lon|latitude|longitude)$/i.test(key) ? Math.round(v * 1e4) / 1e4 : v) : undefined;
  if (typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map((x) => normalizeParams(x, key)).filter((x) => x !== undefined);
  if (typeof v === "object") { const o: Record<string, unknown> = {}; for (const k of Object.keys(v as object).sort()) { const n = normalizeParams((v as Record<string, unknown>)[k], k); if (n !== undefined && !(Array.isArray(n) && n.length === 0)) o[k] = n; } return o; }
  return undefined;
}
export const cacheKey = (namespace: string, params: unknown): string => `${namespace}:${createHash("sha1").update(JSON.stringify(normalizeParams(params) ?? null)).digest("hex").slice(0, 32)}`;

const mem = new Map<string, { exp: number; v: unknown }>(); const flying = new Map<string, Promise<unknown>>();
let dbDownUntil = 0;
export const resetQuotaCache = () => { mem.clear(); flying.clear(); dbDownUntil = 0; for (const k of Object.keys(cacheStats) as (keyof Stats)[]) cacheStats[k] = 0; };
const dbBase = () => { const u = env("VITE_SUPABASE_URL") || env("SUPABASE_URL"); const k = env("SUPABASE_SERVICE_ROLE_KEY"); return u && k ? { url: `${u.replace(/\/+$/, "")}/rest/v1/api_cache`, key: k } : null; };
export const cacheBackend = (): "supabase" | "memory" => (dbBase() && Date.now() >= dbDownUntil ? "supabase" : "memory");
const withTimeout = async (url: string, init: RequestInit): Promise<Response> => { const c = new AbortController(); const t = setTimeout(() => c.abort(), DB_TIMEOUT_MS); try { return await fetch(url, { ...init, signal: c.signal }); } finally { clearTimeout(t); } };
const dbFail = () => { cacheStats.dbErrors++; dbDownUntil = Date.now() + DB_COOLDOWN_MS; };

async function dbGet(k: string): Promise<unknown | undefined> {
  const b = dbBase(); if (!b || Date.now() < dbDownUntil) return undefined;
  try {
    const r = await withTimeout(`${b.url}?cache_key=eq.${encodeURIComponent(k)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=value&limit=1`, { headers: { apikey: b.key, Authorization: `Bearer ${b.key}` } });
    if (!r.ok) { dbFail(); return undefined; } const rows = (await r.json()) as { value: unknown }[]; return rows[0] ? rows[0].value : undefined;
  } catch { dbFail(); return undefined; }
}
async function dbPut(k: string, ns: string, v: unknown, ttl: number): Promise<void> {
  const b = dbBase(); if (!b || Date.now() < dbDownUntil) return; let body: string; try { body = JSON.stringify({ cache_key: k, namespace: ns, value: v, expires_at: new Date(Date.now() + ttl).toISOString() }); } catch { return; } if (body.length > MAX_VALUE_BYTES) return;
  try { const r = await withTimeout(b.url, { method: "POST", headers: { apikey: b.key, Authorization: `Bearer ${b.key}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }, body }); if (!r.ok) dbFail(); else cacheStats.dbWrites++; } catch { dbFail(); }
}

export interface CachedOpts<V> { ttlMs?: number; shouldCache?: (v: V) => boolean }
/** Run `make` at most once per 2 h per normalised (namespace, params). Concurrent identical calls share one upstream request. */
export async function cached<V>(namespace: string, params: unknown, make: () => Promise<V>, opts: CachedOpts<V> = {}): Promise<V> {
  const ttl = opts.ttlMs ?? CACHE_TTL_MS; const k = cacheKey(namespace, params); const hit = mem.get(k);
  if (hit && hit.exp > Date.now()) { cacheStats.memHits++; return hit.v as V; }
  const live = flying.get(k); if (live) return live as Promise<V>;
  const p = (async () => {
    const fromDb = await dbGet(k); if (fromDb !== undefined) { cacheStats.dbHits++; remember(k, fromDb, ttl); return fromDb as V; }
    cacheStats.misses++; const v = await make(); // a throw propagates and is never cached
    if (!opts.shouldCache || opts.shouldCache(v)) { remember(k, v, ttl); await dbPut(k, namespace, v, ttl); } return v;
  })().finally(() => flying.delete(k));
  flying.set(k, p); return p;
}
function remember(k: string, v: unknown, ttl: number) { mem.set(k, { exp: Date.now() + ttl, v }); while (mem.size > MAX_MEM) mem.delete(mem.keys().next().value as string); }

export const PERMANENT_TTL_MS = 365 * 24 * 3600_000; /** "forever" for facts that don't change (a place's coordinates, the nearest street-level picture, a drawn route map) */
export const QUARTER_HOUR_MS = 15 * 60_000;

/* ---- circuit breaker: when a quota-capped API says "403 / 429", stop calling it until the quota resets. Stored in api_cache so every serverless instance agrees. ---- */
export const nextUtcMidnight = (now = Date.now()): number => Math.floor(now / 86_400_000) * 86_400_000 + 86_400_000; // 00:00 UTC = 05:30 IST
const breakers = new Map<string, number>();
export const resetBreakers = () => breakers.clear();
/** Epoch ms until which the API must not be called; 0 when it may be called. */
export async function breakerUntil(name: string): Promise<number> {
  const m = breakers.get(name); if (m && m > Date.now()) return m;
  const v = await dbGet(`breaker:${name}`) as { until?: number } | undefined; const u = Number(v?.until) || 0;
  if (u > Date.now()) { breakers.set(name, u); return u; } breakers.delete(name); return 0;
}
export async function tripBreaker(name: string, until = nextUtcMidnight()): Promise<number> {
  breakers.set(name, until); await dbPut(`breaker:${name}`, "breaker", { until, at: Date.now() }, Math.max(60_000, until - Date.now())); return until;
}
