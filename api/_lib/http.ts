/**
 * Shared helpers for the Tripzy Vercel Functions (Web-standard `Request` / `Response` handlers).
 *
 * Status-code contract with the React client (src/services/api.ts):
 *   - 501 or { error: "provider_pending" }  -> the UI shows a transparent "awaiting API configuration" state.
 *   - 404 is ALSO mapped to "pending" by the client, so application errors ("place not found") use 422, never 404.
 *   - 4xx/5xx with a JSON { message } body -> shown to the user as an error.
 */
export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly body?: unknown) { super(message); this.name = "HttpError"; }
}
/** A provider key is missing: not a fault, the UI says so plainly. */
export class PendingError extends Error {
  constructor(readonly provider: string, message?: string) { super(message ?? `${provider} is awaiting API configuration.`); this.name = "PendingError"; }
}

export const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
export const pendingResponse = (provider: string, message: string): Response => json({ error: "provider_pending", provider, message }, 501);

export const env = (name: string): string | undefined => { const v = process.env[name]; return v && v.trim() ? v.trim() : undefined; };

/** Returns the values or throws PendingError. Names of missing variables are logged server-side only. */
export function requireEnv(provider: string, ...names: string[]): string[] {
  const vals = names.map(env);
  const missing = names.filter((_, i) => !vals[i]);
  if (missing.length) { console.warn(`[tripzy] ${provider}: missing env ${missing.join(", ")}`); throw new PendingError(provider); }
  return vals as string[];
}

export const providerInfo = (name: string, state: "live" | "estimate" | "pending", message?: string) =>
  ({ name, state, ...(message ? { message } : {}), fetched_at_iso: new Date().toISOString() });

/** Wraps a handler: converts HttpError / PendingError into the JSON bodies the client understands and never leaks internals. */
export function handle(fn: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req) => {
    try { return await fn(req); }
    catch (e) {
      if (e instanceof PendingError) return pendingResponse(e.provider, e.message);
      if (e instanceof HttpError) return json(e.body ?? { message: e.message }, e.status);
      console.error("[tripzy] unhandled", e instanceof Error ? e.message : e);
      return json({ message: "Unexpected server error. Please try again." }, 500);
    }
  };
}

export async function readJson<T = Record<string, unknown>>(req: Request, maxBytes = 1_000_000): Promise<T> {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "Request body is too large.");
  try { const v = JSON.parse(text); if (typeof v !== "object" || v === null || Array.isArray(v)) throw 0; return v as T; }
  catch { throw new HttpError(400, "Request body must be a JSON object."); }
}

/** fetch + JSON with a timeout. Upstream failures become HttpError(502) WITHOUT the URL (it can contain API keys). */
export async function upstream(provider: string, url: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try { res = await fetch(url, { ...init, signal: ctrl.signal }); }
  catch (e) { throw new HttpError(504, `${provider} did not respond in time. Please try again.`, undefined); }
  finally { clearTimeout(t); }
  const text = await res.text();
  let data: unknown; try { data = text ? JSON.parse(text) : undefined; } catch { data = text; }
  if (!res.ok) {
    console.error(`[tripzy] ${provider} -> ${res.status}`, typeof data === "string" ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300));
    const err = new HttpError(502, `${provider} request failed (${res.status}).`); (err as HttpError & { upstreamStatus?: number; upstreamBody?: unknown }).upstreamStatus = res.status; (err as HttpError & { upstreamBody?: unknown }).upstreamBody = data; throw err;
  }
  return data;
}
export const upstreamStatus = (e: unknown): number | undefined => (e as { upstreamStatus?: number })?.upstreamStatus;

/* ---------- tiny validators ---------- */
export const text = (v: unknown, field: string, max = 200, required = true): string => {
  if (v === undefined || v === null || v === "") { if (required) throw new HttpError(400, `${field} is required.`); return ""; }
  if (typeof v !== "string") throw new HttpError(400, `${field} must be text.`);
  const s = v.trim(); if (s.length > max) throw new HttpError(400, `${field} is too long (max ${max} characters).`);
  if (required && !s) throw new HttpError(400, `${field} is required.`);
  return s;
};
export const int = (v: unknown, field: string, min: number, max: number, dflt?: number): number => {
  if ((v === undefined || v === null || v === "") && dflt !== undefined) return dflt;
  const n = Number(v); if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} must be a whole number between ${min} and ${max}.`);
  return n;
};
export const isoDate = (v: unknown, field: string, { notPast = true } = {}): string => {
  const s = text(v, field, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`)) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw new HttpError(400, `${field} must be a date like 2026-12-31.`);
  if (notPast && s < istToday()) throw new HttpError(400, `${field} is in the past.`);
  return s;
};
export const istToday = (): string => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number): string => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
export const istIso = (ms: number): string => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 19) + "+05:30";
export const istMs = (date: string, hhmm: string): number => Date.parse(`${date}T${hhmm}:00+05:30`);
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
