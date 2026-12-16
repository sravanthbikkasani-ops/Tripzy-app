import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CheckRateRequest, CheckRateResponse, FlightSearchRequest, FlightSearchResponse, HotelSearchRequest, HotelSearchResponse,
  PaymentOrderRequest, PaymentOrderResponse, PaymentVerifyRequest, PaymentVerifyResponse, PlanRequest, PlanResponse, GenerateRequest, GenerateResponse,
  PnrStatus, ProviderPendingBody, RouteRequest, RouteResponse, SpeechLang, SttResponse, TrailerRenderRequest, TrailerRenderResponse,
  TrainSearchRequest, TrainSearchResponse, TtsRequest, TtsResponse, PartnerSubmissionMeta, PartnerSubmissionResponse,
} from "../shared/types/tripPlan";

/**
 * Typed REST client for the Tripzy backend.
 * Set VITE_API_BASE_URL (e.g. "https://api.tripzy.in") — leave empty to use same-origin "/api/*" (dev proxy / monolith).
 * Provider API keys (Gemini, Hotelbeds, RapidAPI, Geoapify, Sarvam, Razorpay secret) live ONLY on the backend.
 */
const BASE: string = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  readonly status: number;
  readonly body?: unknown;
  constructor(message: string, status: number, body?: unknown) { super(message); this.name = "ApiError"; this.status = status; this.body = body; }
}
/** The backend (or one of its upstream providers) is not configured yet. Not a fault: the UI shows a transparent status. */
export class ProviderPendingError extends Error {
  readonly provider: string;
  constructor(provider: string, message: string) { super(message); this.name = "ProviderPendingError"; this.provider = provider; }
}
export const isPending = (e: unknown): e is ProviderPendingError => e instanceof ProviderPendingError;

const isPendingBody = (b: unknown): b is ProviderPendingBody =>
  typeof b === "object" && b !== null && (b as { error?: string }).error === "provider_pending";

async function parse(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try { return JSON.parse(text); } catch { return text; }
}

/** The server tries up to five Gemini models (about 5.5 s each, 23 s total), so give it 25 s before the browser gives up. */
export interface StreetImage { id: string; url: string; width?: number; distance_m: number; is_pano: boolean; page: string }
export interface StreetResponse { lat: number; lng: number; pano: StreetImage | null; street: StreetImage | null; source: "mapillary" | "none"; attribution: string; note: string }
/** Geoapify route map picture, drawn once on the server and cached for good (the key never reaches the browser). */
export const staticMapUrl = (from: { lat: number; lng: number }, to: { lat: number; lng: number }) => `/api/routes?action=staticmap&flat=${from.lat.toFixed(4)}&flng=${from.lng.toFixed(4)}&tlat=${to.lat.toFixed(4)}&tlng=${to.lng.toFixed(4)}`;
/** Same-origin copy of a picture, for canvas drawing when the original host sends no CORS headers (allow-listed hosts only). */
export const proxiedImage = (url: string) => `/api/routes?action=img&u=${encodeURIComponent(url)}`;
export const PLAN_TIMEOUT_MS = 25_000;
async function request<T>(path: string, init: RequestInit & { json?: unknown; signal?: AbortSignal; timeoutMs?: number } = {}, provider = "Tripzy backend"): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? TIMEOUT_MS);
  init.signal?.addEventListener("abort", () => ctrl.abort());
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) { headers.set("Content-Type", "application/json"); body = JSON.stringify(init.json); }
  headers.set("Accept", "application/json");
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers, body, signal: ctrl.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new ApiError("The request timed out. Please try again.", 0);
    throw new ProviderPendingError(provider, "Tripzy backend is not reachable yet — connect your API server (VITE_API_BASE_URL).");
  } finally { clearTimeout(timer); }
  const data = await parse(res);
  if (isPendingBody(data)) throw new ProviderPendingError(data.provider, data.message);
  // A static host (Vercel/Netlify SPA rewrite) answers unknown /api/* paths with index.html and a 200: that is "no backend", not a result.
  if (res.ok && (typeof data === "string" || data === undefined) && !(init.method === "POST" && path.startsWith("/api/tts"))) throw new ProviderPendingError(provider, `${provider} is awaiting API configuration.`);
  // 404 / 501 on /api/* before the backend route exists = backend not connected for this feature
  if (res.status === 404 || res.status === 501) throw new ProviderPendingError(provider, `${provider} is awaiting API configuration.`);
  // Gateway/proxy failures (nothing listening behind /api) carry no JSON body; a real backend error does.
  if ([500, 502, 503, 504].includes(res.status) && (typeof data !== "object" || data === null)) throw new ProviderPendingError(provider, `${provider} is unreachable — connect your API server.`);
  if (!res.ok) {
    const msg = typeof data === "object" && data && "message" in data ? String((data as { message: unknown }).message) : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, data);
  }
  return data as T;
}

const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");

export const api = {
  /** Gemini — structured JSON itinerary */
  plan: (body: PlanRequest, signal?: AbortSignal) => request<PlanResponse>("/api/plan", { method: "POST", json: body, signal, timeoutMs: PLAN_TIMEOUT_MS }, "Gemini planner"),
  /** Gemini via the server (GEMINI_API_KEY never reaches the browser): free-form prompt in, text/JSON out. */
  /** The readiness briefing: server uses the fast models, 900 tokens and an 8.5 s deadline, so the browser gives up after 12 s and retries once. */
  brief: (body: Omit<GenerateRequest, "task" | "purpose">, signal?: AbortSignal) => request<GenerateResponse>("/api/plan", { method: "POST", json: { task: "generate", purpose: "briefing", ...body }, signal, timeoutMs: 12_000 }, "Gemini concierge"),
  generate: (body: Omit<GenerateRequest, "task">, signal?: AbortSignal) => request<GenerateResponse>("/api/plan", { method: "POST", json: { task: "generate", ...body }, signal, timeoutMs: PLAN_TIMEOUT_MS }, "Gemini planner"),
  /** Sarvam AI saaras:v4 speech-to-text */
  stt: (audio: Blob, language: SpeechLang, signal?: AbortSignal) => {
    const fd = new FormData();
    fd.append("audio", audio, `speech.${audio.type.includes("ogg") ? "ogg" : audio.type.includes("mp4") ? "m4a" : "webm"}`);
    fd.append("language", language);
    fd.append("model", "saaras:v4");
    return request<SttResponse>("/api/stt", { method: "POST", body: fd, signal }, "Sarvam speech-to-text");
  },
  /** Sarvam AI Indic text-to-speech (Trip Trailer narration) */
  tts: (body: TtsRequest, signal?: AbortSignal) => request<TtsResponse>("/api/tts", { method: "POST", json: body, signal }, "Sarvam text-to-speech"),
  /** Hotelbeds search (+ Tripzy Direct partners) */
  hotelsSearch: (body: HotelSearchRequest, signal?: AbortSignal) => request<HotelSearchResponse>("/api/hotels/search", { method: "POST", json: body, signal }, "Hotelbeds"),
  /** Hotelbeds CheckRate — required immediately before booking */
  hotelsCheckRate: (body: CheckRateRequest, signal?: AbortSignal) => request<CheckRateResponse>("/api/hotels/checkrate", { method: "POST", json: body, signal }, "Hotelbeds CheckRate"),
  flightsSearch: (body: FlightSearchRequest, signal?: AbortSignal) => request<FlightSearchResponse>("/api/flights/search", { method: "POST", json: body, signal }, "Flight provider"),
  trainsSearch: (body: TrainSearchRequest, signal?: AbortSignal) => request<TrainSearchResponse>("/api/trains/search", { method: "POST", json: body, signal }, "Indian Rail API"),
  trainsPnr: (pnr: string, signal?: AbortSignal) => request<PnrStatus>(`/api/trains/pnr?${qs({ pnr })}`, { signal }, "Indian Rail API"),
  /** Geoapify + OpenStreetMap routing */
  routes: (body: RouteRequest, signal?: AbortSignal) => request<RouteResponse>("/api/routes", { method: "POST", json: body, signal }, "Geoapify routing"),
  paymentsOrder: (body: PaymentOrderRequest, signal?: AbortSignal) => request<PaymentOrderResponse>("/api/payments/order", { method: "POST", json: body, signal }, "Razorpay"),
  /** Razorpay Test Mode checkout for a rebooking fare difference (same two endpoints, no extra serverless function). */
  rebookingOrder: (body: { booking_code: string; fare_delta_inr: number; option_title: string }, signal?: AbortSignal) => request<PaymentOrderResponse & { test_mode: boolean }>("/api/payments/order", { method: "POST", json: { purpose: "rebooking", ...body }, signal }, "Razorpay"),
  rebookingVerify: (body: { booking_code: string; order_id: string; razorpay_payment_id: string; razorpay_signature: string }, signal?: AbortSignal) => request<{ verified: boolean; message?: string; payment_id?: string; order_id?: string; amount_inr?: number; test_mode?: boolean }>("/api/payments/verify", { method: "POST", json: { purpose: "rebooking", ...body }, signal }, "Razorpay"),
  /** Free 5-day forecast (Open-Meteo through our server, cached 2 h). */
  disrupt: (body: Record<string, unknown>, signal?: AbortSignal) => request<{ summary: string; options: { title: string; detail: string; extra_inr: number; kind: string; estimate: true }[]; steps: string[]; source: "gemini" | "offline"; model?: string; disclaimer: string }>("/api/plan", { method: "POST", json: { mode: "disrupt", ...body }, signal, timeoutMs: PLAN_TIMEOUT_MS }, "Disruption assistant"),
  /** Mapillary: nearest real street-level / 360° capture. Only after a click ("360° & Photos", "Generate Trip Video"); the server caches it for good. */
  street: (lat: number, lng: number, signal?: AbortSignal) => request<StreetResponse>(`/api/routes?action=street&lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`, { signal, timeoutMs: 12_000 }, "Mapillary"),
  /** TomTom traffic ETA for a cab pickup / buffer timeline (falls back to Geoapify, then OSRM on the server). */
  eta: (from: string | { lat: number; lng: number }, to: string | { lat: number; lng: number }, signal?: AbortSignal) => request<{ route: { distance_km: number; duration_min: number; free_flow_min: number; traffic_delay_min: number; source: string; traffic_live: boolean; attribution: string } }>("/api/routes", { method: "POST", json: { from, to, purpose: "eta" }, signal }, "Traffic ETA"),
  /** 3 to 12 places (start, stops..., end); TomTom re-orders the middle ones when it can. */
  order: (stops: (string | { lat: number; lng: number })[], signal?: AbortSignal) => request<{ order: number[]; optimised: boolean; route: { distance_km: number; duration_min: number; source: string } }>("/api/routes", { method: "POST", json: { stops }, signal }, "Stop ordering"),
  weather: (lat: number, lng: number, signal?: AbortSignal) => request<{ days: { date: string; max_c: number; min_c: number; rain_pct: number; summary: string }[]; attribution: string }>(`/api/weather?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}`, { signal }, "Weather"),
  paymentsVerify: (body: PaymentVerifyRequest, signal?: AbortSignal) => request<PaymentVerifyResponse>("/api/payments/verify", { method: "POST", json: body, signal }, "Razorpay"),
  /** Tripzy Direct partner onboarding: property details + 2:1 equirectangular room panoramas (multipart) */
  partnerSubmit: (meta: PartnerSubmissionMeta, files: File[], signal?: AbortSignal) => {
    const fd = new FormData(); fd.append("meta", JSON.stringify(meta)); files.forEach((f, i) => fd.append(`panorama_${i}`, f, f.name));
    return request<PartnerSubmissionResponse>("/api/partner/properties", { method: "POST", body: fd, signal }, "Tripzy partner service");
  },
  /** Optional server-side Remotion render for the MP4 export button */
  trailerRender: (body: TrailerRenderRequest, signal?: AbortSignal) => request<TrailerRenderResponse>("/api/trailer/render", { method: "POST", json: body, signal }, "Trailer renderer"),
};

/* ------------------------------ React hook -------------------------------- */
export type AsyncState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; data: T }
  | { status: "pending"; provider: string; message: string }
  | { status: "error"; message: string };

/** useAsync(fn).run(args) — cancels the previous call, maps ProviderPendingError to a first-class "pending" state */
export function useAsync<A extends unknown[], T>(fn: (...args: [...A, AbortSignal]) => Promise<T>) {
  const [state, setState] = useState<AsyncState<T>>({ status: "idle" });
  const ctrl = useRef<AbortController | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; ctrl.current?.abort(); }; }, []);
  const run = useCallback(async (...args: A): Promise<T | undefined> => {
    ctrl.current?.abort();
    const c = new AbortController(); ctrl.current = c;
    setState({ status: "loading" });
    try {
      const data = await fn(...args, c.signal);
      if (alive.current && ctrl.current === c) setState({ status: "success", data });
      return data;
    } catch (e) {
      if (!alive.current || ctrl.current !== c) return undefined;
      if (isPending(e)) setState({ status: "pending", provider: e.provider, message: e.message });
      else setState({ status: "error", message: e instanceof Error ? e.message : "Something went wrong" });
      return undefined;
    }
  }, [fn]); // eslint-disable-line react-hooks/exhaustive-deps
  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, run, reset };
}

/* ------------------------------ Razorpay modal ----------------------------- */
interface RazorpayResponse { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }
interface RazorpayOptions {
  key: string; amount: number; currency: string; order_id: string; name: string; description: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  handler: (r: RazorpayResponse) => void;
  modal?: { ondismiss?: () => void };
}
declare global { interface Window { Razorpay?: new (o: RazorpayOptions) => { open(): void; on(ev: string, cb: (r: unknown) => void): void } } }

let razorpayLoading: Promise<void> | null = null;
/** Loads Razorpay's embedded Checkout script once. Payment happens in a modal inside Tripzy; the page never navigates away. */
export function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  if (!razorpayLoading) {
    razorpayLoading = new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js"; s.async = true;
      s.onload = () => resolve(); s.onerror = () => { razorpayLoading = null; reject(new Error("Could not load the secure payment window. Check your connection.")); };
      document.head.appendChild(s);
    });
  }
  return razorpayLoading;
}
export function openRazorpay(opts: Omit<RazorpayOptions, "handler" | "modal">): Promise<RazorpayResponse> {
  return new Promise((resolve, reject) => {
    if (!window.Razorpay) { reject(new Error("Payment window not loaded")); return; }
    const rz = new window.Razorpay({ ...opts, handler: resolve, modal: { ondismiss: () => reject(new Error("Payment cancelled")) } });
    rz.on("payment.failed", () => reject(new Error("Payment failed. You have not been charged for a booking.")));
    rz.open();
  });
}
