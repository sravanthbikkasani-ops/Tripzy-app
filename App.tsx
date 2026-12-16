// @ts-nocheck
import { resolveStopPhoto } from "./utils/stopMedia";
import DisruptionScreen from "./components/DisruptionScreen";
import { UrgentQueue, DisruptionPanel, SchedulePanel, DueSoon, QueueTimes } from "./components/AdminDisruption";
import { subscribeRealtime } from "./utils/realtime";
import BufferCard from "./components/BufferCard";
import WeatherStrip from "./components/WeatherStrip";
import { buffersOf, fmtStamp, fmtTime as fmtBufTime, schedulePatch as schedPatch, SCHEDULE_COLS } from "./utils/buffers";
import { DISRUPTION_COLS } from "./utils/disruption";
import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Plane, Train, Hotel, Car, Bus, Bell, Search, ChevronLeft, ChevronRight, Compass, Sparkles, Briefcase, User,
  Heart, MapPin, Locate, Clock, Check, Mic, Send, Phone, AlertTriangle, ExternalLink, MessageCircle, Copy, Loader2, Wifi,
  Coffee, Waves, Dumbbell, Wind, ParkingCircle, Flower2, Droplets, ArrowUpRight, X, RefreshCw, Navigation, Star, BedDouble, Ticket, Landmark, Utensils, Lock, LogOut, Upload, Plus, Save, Sun, Moon, Share2, ScanLine, GripVertical, Pencil, Trash2, ArrowLeftRight, CloudRain, Undo2, Home, ArrowRight, Glasses, Smartphone, Orbit, Eye, Camera, Footprints, Ship, TramFront, Film,
} from "lucide-react";
import { commonsPhoto, fetchMedia } from "./utils/mediaClient";
import { DOMESTIC_ID_TYPES, NATIONALITIES, INTL_NOTE, idLabel, isInternationalDest, isInternationalTraveler, validateId } from "./utils/travelerId";
import { appTripToDirector } from "./utils/tripToDirector";
import { DndContext, DragOverlay, PointerSensor, TouchSensor, closestCorners, useSensor, useSensors, useDroppable } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
/* Tripzy Studio modules (typed contracts live in ./shared/types/tripPlan). Heavy ones (Remotion, three, model-viewer, pannellum) load on demand. */
import VoicePromptInput from "./components/VoicePromptInput";
import { tripToPlan } from "./utils/tripAdapter";
import { api, ApiError, isPending } from "./services/api";
import StayMediaButton from "./components/StayMedia";
import MapCredits from "./components/MapCredits";
import TrafficOrder from "./components/TrafficOrder";
import { fmtTime, fmtDur, nextSaturdayIso, liveTransport } from "./utils/liveSearch";
const PlannerPage = React.lazy(() => import("./pages/PlannerPage"));
const CheckoutPage = React.lazy(() => import("./pages/CheckoutPage"));
const PartnerUploadPage = React.lazy(() => import("./pages/PartnerUploadPage"));
const Immersive360 = React.lazy(() => import("./components/Immersive360"));
const TripReel = React.lazy(() => import("./components/TripReel"));
const DestinationImmersive = React.lazy(() => import("./components/DestinationImmersive"));
const TripImmersivePreview = React.lazy(() => import("./components/TripImmersivePreview"));
const RoomTour360 = React.lazy(() => import("./components/RoomTour360"));
const VRCanvas = React.lazy(() => import("./components/VRCanvas"));

/* ---------- Configuration ---------- */
/* Config comes from Vite env vars (see .env.example). Nothing secret is hardcoded in this file. */
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "";
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const SERPAPI_KEY = import.meta.env.VITE_SERPAPI_KEY || ""; // optional: live hotel rates (Google Hotels engine); Gemini takes over automatically if SerpApi is empty or fails
const CONCIERGE_WHATSAPP = "916281203278";
const UPI_ID = "tripzy.pay@upi";

/* ---------- Supabase over plain fetch ---------- */
let demoMode = !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || SUPABASE_PUBLISHABLE_KEY.includes("[PASTE_");
const demoStore = {};
const REST = `${SUPABASE_URL}/rest/v1/trip_bookings`;
/* ---------- Transient server errors (HTTP 503 and friends): retry with backoff, then fall back with a friendly message ---------- */
const RETRY_STATUS = [408, 425, 429, 500, 502, 503, 504];
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
class HttpErr extends Error { constructor(message, status) { super(message); this.status = status; } }
/* Retries only on retryable HTTP statuses (network errors and aborts propagate untouched). Honors Retry-After. Returns the last response when retries run out. */
async function fetchRetry(url, init = {}, { tries = 3, base = 600, retryOn = RETRY_STATUS } = {}) {
  let r;
  for (let i = 0; i < tries; i++) {
    r = await fetch(url, init);
    if (!retryOn.includes(r.status) || i === tries - 1) return r;
    const ra = Number(r.headers && r.headers.get ? r.headers.get("retry-after") : 0);
    await sleepMs(ra > 0 && ra <= 8 ? ra * 1000 : base * 2 ** i + Math.random() * 250);
  }
  return r;
}
const friendlyHttp = (status) => (status === 503 || status === 502 || status === 504 ? `Tripzy's server is busy right now (HTTP ${status}). Please try again in a moment.` : status === 429 ? "Too many requests right now. Please wait a few seconds and try again." : `Server error (HTTP ${status}). Please try again.`);
/* Short, human-readable text for any thrown error (never raw HTML or JSON) */
const friendlyErr = (e) => {
  const st = e && e.status; const m = String((e && e.message) || "").replace(/\s+/g, " ").trim();
  if (st === 501) return "the AI planner isn't connected on the server yet (GEMINI_API_KEY)";
  if (st === 429) return `the AI is rate-limited right now${m ? ` (${m.slice(0, 140)})` : ""}`;
  if (st === 0 || /abort|timed? ?out|took too long/i.test(m)) return "the AI took too long to answer";
  if (st) return `the AI planner returned an error (HTTP ${st}${m ? `: ${m.slice(0, 160)}` : ""})`;
  return m ? `the AI planner failed (${m.slice(0, 160)})` : "the AI planner failed";
};

/* JSONB / array columns can arrive as null, a string or an object. These helpers make sure the UI never crashes on them. */
const arr = (x) => { if (Array.isArray(x)) return x; if (typeof x === "string" && x.trim().startsWith("[")) { try { const v = JSON.parse(x); return Array.isArray(v) ? v : []; } catch { return []; } } return []; };
const obj = (x) => { if (x && typeof x === "object" && !Array.isArray(x)) return x; if (typeof x === "string" && x.trim().startsWith("{")) { try { const v = JSON.parse(x); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } } return {}; };
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || "").trim()) ? String(u).trim() : "");
const normCode = (c) => String(c || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
const SEG_TYPES = ["cab", "auto", "train", "bus", "flight", "stay", "activity"];
const SEG_STATUSES = ["pending", "checking_availability", "confirmed", "waitlisted", "unavailable", "delayed", "completed"];
const segLabel = (x) => ({ pending: "Pending", checking_availability: "Checking Availability", confirmed: "Confirmed", waitlisted: "Waitlisted", unavailable: "Unavailable", delayed: "Delayed", completed: "Completed" }[x] || "Pending");
const segTone = (x) => (["confirmed", "completed"].includes(x) ? "bg-emerald-100 text-emerald-900" : x === "unavailable" ? "bg-red-100 text-red-800" : x === "delayed" ? "bg-orange-100 text-orange-900" : "bg-amber-100 text-amber-900");
const normSeg = (x, i) => { const o = obj(x); return { id: String(o.id ?? `S${String(i + 1).padStart(2, "0")}`), day: Math.max(1, Number(o.day) || 1), type: SEG_TYPES.includes(o.type) ? o.type : "activity", title: String(o.title || "Segment"), planned_info: String(o.planned_info || ""), status: SEG_STATUSES.includes(o.status) ? o.status : "pending", booking_details: String(o.booking_details || ""), pdf_url: safeUrl(o.pdf_url), ...(o.extra ? { extra: true } : {}) }; };
function normRow(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return r;
  const j = { ...obj(r.itinerary_json) };
  ["journey", "returnJourney"].forEach((k) => { if (k in j) j[k] = arr(j[k]).map((q) => { const o = obj(q); return { ...o, t: String(o.t ?? ""), s: String(o.s ?? "") }; }); });
  if ("breakdown" in j) j.breakdown = arr(j.breakdown).map((q) => { const o = obj(q); return { ...o, label: String(o.label ?? ""), amount: Number(o.amount) || 0 }; });
  ["transportOptions", "stayOptions", "items"].forEach((k) => { if (k in j) j[k] = arr(j[k]).map(obj); });
  ["stay", "chosenStay", "chosenTransport", "plannedTransport", "option"].forEach((k) => { if (k in j && !(j[k] && typeof j[k] === "object" && !Array.isArray(j[k]))) j[k] = null; });
  if ("progress" in j) { const pg = obj(j.progress); j.progress = { ...pg, done: arr(pg.done).filter((x) => typeof x === "string"), at: obj(pg.at) }; }
  j.days = arr(j.days).map((d) => ({ ...obj(d), stops: arr(obj(d).stops) }));
  j.passengers = arr(j.passengers).map((x) => obj(x));
  const seen = new Set();
  const segs = (arr(r.managed_segments).length ? arr(r.managed_segments) : arr(j.managed_segments)).map(normSeg).map((x, i) => { let id = x.id; while (seen.has(id)) id = `${x.id}-${i}`; seen.add(id); return id === x.id ? x : { ...x, id }; });
  const vs = arr(r.verified_segments).filter((x) => typeof x === "string");
  if (vs.length) { const pg = obj(j.progress); j.progress = { ...pg, done: [...new Set([...arr(pg.done), ...vs])], at: obj(pg.at) }; }
  return { ...r, itinerary_json: j, managed_segments: segs, approved_plan_summary: String(r.approved_plan_summary || j.approved_plan_summary || ""), verified_segments: vs, custom_pdfs: arr(r.custom_pdfs), local_transfers: arr(r.local_transfers) };
}
/* Admin session (Supabase Auth over REST). While signed in, every request carries the admin's access token instead of the public key. */
const AUTH = { token: "" };
const authHeaders = (extra = {}) => ({ apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${AUTH.token || SUPABASE_PUBLISHABLE_KEY}`, ...extra });
const OPTIONAL_COLS = ["managed_segments", "approved_plan_summary", "verified_segments", "custom_pdfs", "local_transfers", "verified_amount", ...DISRUPTION_COLS, ...SCHEDULE_COLS]; // mirrored inside itinerary_json, so a missing column never blocks a save
async function sb(method, query = "", body) {
  const send = (b) => fetchRetry(REST + query, { method, headers: authHeaders({ "Content-Type": "application/json", Prefer: "return=representation" }), body: b ? JSON.stringify(b) : undefined }, { tries: 3, base: 500, retryOn: [429, 502, 503, 504] });
  let r = await send(body);
  if (r.status === 401 && AUTH.token) {
    const t401 = await r.clone().text();
    if (/JWT|PGRST30|expired/i.test(t401)) { AUTH.token = ""; try { sessionStorage.removeItem(ADMIN_KEY); } catch {} try { window.dispatchEvent(new Event("tripzy-admin-expired")); } catch {} r = await send(body); }
  }
  if (!r.ok && body && !Array.isArray(body) && OPTIONAL_COLS.some((k) => k in body)) {
    const txt = await r.clone().text();
    if (/PGRST204|schema cache|column/i.test(txt)) { const slim = { ...body }; OPTIONAL_COLS.forEach((k) => delete slim[k]); r = await send(slim); }
  }
  if (!r.ok) { if (r.status >= 500) throw new HttpErr(friendlyHttp(r.status), r.status); throw new Error((await r.text()) || "HTTP " + r.status); }
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function dbCall(method, query, body, demoFn) {
  if (!demoMode) {
    try { const d = await sb(method, query, body); return normRow(Array.isArray(d) ? d[0] || null : d); }
    catch (e) { if (!(e instanceof TypeError)) throw e; demoMode = true; }
  }
  return normRow(demoFn());
}
const dbInsert = (row) => dbCall("POST", "", row, () => (demoStore[row.booking_code] = { ...row }));
/* Direct lookup by normalized code: always asks Supabase (never trusts cached device data) */
const dbGet = (c0) => { const c = normCode(c0); return dbCall("GET", `?booking_code=ilike.${encodeURIComponent(c)}&select=*&limit=1`, undefined, () => demoStore[c] || null); };
const dbPatch = async (c0, p) => {
  const c = normCode(c0);
  const r = await dbCall("PATCH", `?booking_code=eq.${encodeURIComponent(c)}`, p, () => (demoStore[c] = { ...(demoStore[c] || {}), ...p }));
  if (!r) throw new Error("Update was not saved (booking not found or not allowed).");
  return r;
};
/* ----- Admin auth + desk data (REST equivalents of supabase.auth.signInWithPassword / signOut / from('admin_users')) ----- */
const ADMIN_KEY = "tripzy_admin_session";
const escLike = (v) => String(v || "").replace(/[\\%_]/g, (m) => "\\" + m);
async function adminSignIn(email, password) {
  let r; try { r = await fetchRetry(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) }, { tries: 3, base: 500, retryOn: [502, 503, 504] }); }
  catch { throw new Error("Can't reach the server. Check your connection."); }
  const j = await r.json().catch(() => ({}));
  if (r.status >= 500) throw new HttpErr(friendlyHttp(r.status), r.status);
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.msg || j.message || "Invalid email or password");
  return { token: j.access_token, email: j.user?.email || email };
}
async function adminSignOut() {
  const t = AUTH.token; AUTH.token = "";
  try { sessionStorage.removeItem(ADMIN_KEY); } catch {}
  if (t) { try { await fetch(`${SUPABASE_URL}/auth/v1/logout`, { method: "POST", headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${t}` } }); } catch {} }
}
async function isAdminEmail(email, token) {
  if (/[*%]/.test(email)) return false;
  const r = await fetchRetry(`${SUPABASE_URL}/rest/v1/admin_users?select=email&email=ilike.${encodeURIComponent(escLike(email))}&limit=1`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` } }, { tries: 3, base: 500, retryOn: [429, 502, 503, 504] });
  if (!r.ok) throw new HttpErr(r.status >= 500 ? friendlyHttp(r.status) : (await r.text()) || "HTTP " + r.status, r.status);
  return arr(await r.json())[0]?.email ? true : false;
}
async function restoreAdmin() {
  let st = null; try { st = JSON.parse(sessionStorage.getItem(ADMIN_KEY) || "null"); } catch {}
  if (!st?.token || !st?.email) return null;
  try {
    const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${st.token}` } });
    if (!u.ok) throw new Error("expired");
    if (!(await isAdminEmail(st.email, st.token))) throw new Error("not admin");
    AUTH.token = st.token; return { email: st.email, token: st.token };
  } catch { try { sessionStorage.removeItem(ADMIN_KEY); } catch {} return null; }
}
async function adminList() {
  const go2 = async (q) => { const r = await fetchRetry(REST + q, { headers: authHeaders() }, { tries: 3, base: 500, retryOn: [429, 502, 503, 504] }); if (!r.ok) throw new HttpErr(r.status >= 500 ? friendlyHttp(r.status) : (await r.text()) || "HTTP " + r.status, r.status); return arr(await r.json()).map(normRow); };
  try { return await go2("?select=*&order=created_at.desc&limit=300"); }
  catch (e) { if (/created_at/i.test(e.message)) return go2("?select=*&limit=300"); throw e; }
}
async function adminGet(code) {
  const r = await fetchRetry(`${REST}?booking_code=ilike.${encodeURIComponent(normCode(code))}&select=*&limit=1`, { headers: authHeaders() }, { tries: 3, base: 500, retryOn: [429, 502, 503, 504] });
  if (!r.ok) throw new HttpErr(r.status >= 500 ? friendlyHttp(r.status) : (await r.text()) || "HTTP " + r.status, r.status);
  return normRow(arr(await r.json())[0] || null);
}
async function adminPatch(code, patch) {
  const rows = await sb("PATCH", `?booking_code=eq.${encodeURIComponent(code)}`, patch);
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row) throw new Error("Not saved. This account isn't allowed to update bookings (check the admin policies).");
  return normRow(row);
}
async function uploadVaultPdf(file, code, segId) {
  if (!file || !/pdf$/i.test(file.type || "") && !/\.pdf$/i.test(file.name || "")) throw new Error("Choose a PDF file.");
  if (file.size > 10 * 1024 * 1024) throw new Error("PDF is larger than 10 MB.");
  const path = `${normCode(code)}/${String(segId).replace(/[^\w-]/g, "_")}-${Date.now()}.pdf`;
  const r = await fetchRetry(`${SUPABASE_URL}/storage/v1/object/ticket-vault/${path}`, { method: "POST", headers: authHeaders({ "Content-Type": "application/pdf", "x-upsert": "true" }), body: file }, { tries: 3, base: 600, retryOn: [429, 502, 503, 504] });
  if (!r.ok) throw new HttpErr(r.status >= 500 ? friendlyHttp(r.status) : (await r.text().catch(() => "")) || "Upload failed (" + r.status + ")", r.status);
  return `${SUPABASE_URL}/storage/v1/object/public/ticket-vault/${path}`;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {}
  try { const ta = document.createElement("textarea"); ta.value = t; ta.style.position = "fixed"; ta.style.opacity = "0"; document.body.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); document.body.removeChild(ta); return ok; } catch { return false; }
}

const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
async function dbMulti(codes) {
  if (!codes.length) return [];
  if (!demoMode) {
    try { return arr(await sb("GET", `?booking_code=in.(${codes.map((x) => encodeURIComponent(normCode(x))).join(",")})&select=*`)).map(normRow); }
    catch (e) { if (!(e instanceof TypeError)) return []; demoMode = true; }
  }
  return codes.map((c) => demoStore[c]).filter(Boolean).map(normRow);
}

const FARE_NOTE = "Final fare & seat availability confirmed by Tripzy before payment.";

const STATUS_NOTE = {
  pending_payment: "Awaiting UPI payment confirmation",
  verifying_availability: FARE_NOTE,
  awaiting_payment: "Exact fare confirmed by Tripzy. Pay the verified fare via UPI to lock your seats.",
  payment_verifying: "Payment submitted — Tripzy team is verifying & issuing your tickets",
  confirmed: "Booking confirmed. Your tickets and passes are ready in the wallet below.",
  cab_assigned: "Your doorstep transfer has been assigned. The driver will contact you shortly.",
  completed: "Trip completed. Thank you for travelling with Tripzy!",
  cancelled: "This booking was cancelled. Any refund returns to your original payment source.",
  delayed: "Your bus is delayed by about 3 hours.\nOption 1: Next express bus at 11:30 PM - same fare\nOption 2: Evening AC sleeper at 9:45 PM - +₹850\nOption 3: Private cab, door to door - +₹2,400",
};

/* ---------- Photos (Unsplash, with fallback) ---------- */
const U = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=80`;
const HOTEL_IMGS = ["photo-1566073771259-6a8506099945", "photo-1520250497591-112f2f40a3f4", "photo-1571896349842-33c89424de2d", "photo-1582719508461-905c673771fd", "photo-1551882547-ff40c63fe5fa", "photo-1564501049412-61c2a3083791", "photo-1542314831-068cd1dbfeeb", "photo-1445019980597-93fa8acb246c", "photo-1578683010236-d716f9a3f461", "photo-1455587734955-081b22074882", "photo-1518733057094-95b53143d2a7", "photo-1496417263034-38ec4f0b665a", "photo-1611892440504-42a792e24d32", "photo-1590490360182-c33d57733427", "photo-1582719478250-c89cae4dc85b", "photo-1566665797739-1674de7a421a", "photo-1631049307264-da0ec9d70304", "photo-1618773928121-c32242e63f39", "photo-1584132967334-10e028bd69f7", "photo-1522771739844-6a9f6d5f14af", "photo-1540518614846-7eded433c457", "photo-1590381105924-c72589b9ef3f"].map(U);
/* Card photo: the property's OWN photo when the listing has one (Hotelbeds / Google Hotels), else a distinct interior from the pool. idx = position in the visible list, so consecutive cards never repeat a photo. */
const stayImg = (s, idx = 0, pool = HOTEL_IMGS) => { const n = pool.length; const own = s?.photo || (Array.isArray(s?.photos) ? s.photos[0] : ""); const alt = Array.isArray(s?.photoObjs) ? (s.photoObjs[0]?.fallbacks || []) : []; const pick = [0, 1].map((k) => pool[(idx + k * 11) % n]); return own ? [own, ...alt, ...pick] : pick; };
/* "View Room Visuals": up to 4 views per hotel. Own listing photos first; remaining slots come from a hotel-specific walk through the pool (different start and step per hotel), so two hotels never show the same gallery. */
const hotelGallery = (o, idx = 0) => {
  const n = HOTEL_IMGS.length; const step = [5, 7, 3, 9].find((k) => k % 2 === 1 && k % 11 !== 0 && n % k !== 0) || 5; const own = arr(o?.photos);
  return [0, 1, 2, 3].map((i) => { const k = (idx + i * step) % n; const real = !!own[i]; const px = (w) => HOTEL_IMGS[k].replace("w=900", `w=${w}`);
    return real ? { real, src: [own[i], px(900)], thumb: [own[i], px(240)], label: `Property photo ${i + 1}` } : { real, src: [px(900), HOTEL_IMGS[(k + 1) % n]], thumb: [px(240)], label: STAY_VIEW_LABELS[i] }; });
};
/* Theme-matched fallback photos (used when a spot has no photo of its own; PhotoImg falls through to the gradient if a URL fails). */
const KIND_IMG = {
  beach: [U("photo-1512343879784-a960bf40e7f2"), U("photo-1507525428034-b723cf961d3e")],
  hills: [U("photo-1626621341517-bbf3d9990a23"), U("photo-1596422846543-75c6fc197f07")],
  ruins: [U("photo-1477587458883-47145ed94245"), U("photo-1561361513-2d000a50f0dc")],
  backwater: [U("photo-1602216056096-3b40cc0c9944")],
};

/* ---------- Real, subject-matched destination photographs ----------
   Every destination maps to the Wikipedia articles of its actual landmarks (e.g. Tirupati -> Venkateswara Temple, Tirumala; Mysuru -> Mysore Palace). The lead photograph of
   each article is fetched from Wikipedia's public REST API (CORS-enabled, freely licensed Wikimedia Commons images) and cached on the device. Maps, logos, flags and SVGs are
   rejected, and a global claim table guarantees that no two cards ever show the same photo: if a photo is already used by another card, the next landmark's photo is used.
   No illustrations or vector placeholders: while a photo loads, or if none can be found, the card shows a plain colour tile with the place name. */
const DEST_WIKI = {
  "Goa": ["Calangute", "Baga", "Palolem"], "Kerala": ["Kerala_backwaters", "Alappuzha", "Kumarakom"], "Manali & Kasol": ["Manali,_Himachal_Pradesh", "Rohtang_Pass", "Kasol"],
  "Jaipur & Udaipur": ["Hawa_Mahal", "City_Palace,_Udaipur", "Amber_Fort"], "Varanasi & Rishikesh": ["Dashashwamedh_Ghat", "Varanasi", "Laxman_Jhula"], "Gokarna": ["Om_Beach", "Kudle_Beach", "Gokarna,_Karnataka"],
  "Coorg": ["Abbey_Falls", "Madikeri", "Kodagu_district"], "Darjeeling": ["Darjeeling_Himalayan_Railway", "Happy_Valley_Tea_Estate", "Darjeeling"], "Kashmir": ["Dal_Lake", "Gulmarg", "Pahalgam"],
  "Spiti Valley": ["Key_Monastery", "Chandratal_Lake", "Spiti_Valley"], "Pondicherry": ["Promenade_Beach", "Auroville", "Puducherry"], "Hampi": ["Virupaksha_Temple,_Hampi", "Vittala_Temple", "Hampi"],
  "Munnar": ["Eravikulam_National_Park", "Mattupetty_Dam", "Munnar"], "Ooty & Coonoor": ["Nilgiri_Mountain_Railway", "Ooty", "Coonoor"], "Indore & Ujjain": ["Mahakaleshwar_Jyotirlinga", "Rajwada", "Lal_Bagh_Palace"],
  "Leh & Ladakh": ["Pangong_Tso", "Leh_Palace", "Thiksey_Monastery"], "Nandi Hills": ["Nandi_Hills", "Skandagiri"], "Mysuru": ["Mysore_Palace", "Chamundi_Hills", "Brindavan_Gardens,_Mysore"],
  "Sakleshpur": ["Manjarabad_Fort", "Bisle_Ghat", "Sakleshpur"], "Yercaud": ["Yercaud_Lake", "Shevaroy_Hills", "Yercaud"], "Chikmagalur": ["Mullayanagiri", "Baba_Budangiri", "Chikmagalur"],
  "Ooty": ["Ooty_Lake", "Ooty", "Doddabetta"], "Wayanad": ["Edakkal_Caves", "Banasura_Sagar_Dam", "Soochipara_Falls", "Wayanad_district"], "Lonavala": ["Bhushi_Dam", "Karla_Caves", "Lonavala"],
  "Alibaug": ["Kolaba_Fort", "Kashid_Beach", "Alibag"], "Mahabaleshwar": ["Venna_Lake", "Mahabaleshwar", "Pratapgad"], "Matheran": ["Neral–Matheran_Hill_Railway", "Matheran"],
  "Rishikesh": ["Laxman_Jhula", "Ram_Jhula", "Rishikesh"], "Jaipur": ["Hawa_Mahal", "Amber_Fort", "Jaipur"], "Agra": ["Taj_Mahal", "Agra_Fort", "Fatehpur_Sikri"], "Neemrana": ["Neemrana_Fort", "Neemrana"],
  "Srisailam": ["Mallikarjuna_Temple,_Srisailam", "Srisailam_Dam", "Srisailam"], "Ananthagiri Hills": ["Ananthagiri_Hills", "Ananthagiri,_Vikarabad_district"], "Warangal": ["Warangal_Fort", "Thousand_Pillar_Temple", "Ramappa_Temple"],
  "Nagarjuna Sagar": ["Nagarjuna_Sagar_Dam", "Nagarjunakonda", "Nagarjuna_Sagar"], "Mahabalipuram": ["Shore_Temple", "Pancha_Rathas", "Mahabalipuram"], "Yelagiri": ["Jalagamparai_Falls", "Yelagiri"],
  "Tirupati": ["Venkateswara_Temple,_Tirumala", "Kapila_Theertham", "Tirupati"],
};
/* Photographs you specified (Wikimedia Commons file names). Served through Special:FilePath, which resolves the correct storage path itself (several of the hashed /a/ab/ folders in the supplied thumb URLs do not match their file names and cannot exist). If a file is missing or fails to load, the card falls back to the Wikipedia landmark photos below. */
const PIN_FILES = { "Mysuru": "Mysore_Palace_Morning.jpg", "Tirupati": "Tirumala_090615.jpg", "Coorg": "Abbey_Falls,_Coorg.jpg", "Wayanad": "Banasura_Sagar_Dam_Wayanad.jpg", "Chikmagalur": "Mullayanagiri_Peak_Chikmagalur.jpg", "Yercaud": "Yercaud_Lake.jpg", "Nandi Hills": "Nandi_Hills_sunrise.jpg", "Ooty": "Ooty_Lake_boating.jpg", "Ooty & Coonoor": "Ooty_Lake_boating.jpg", "Munnar": "Munnar_hillstation_kerala.jpg", "Hampi": "Hampi_virupaksha_temple.jpg", "Gokarna": "Om_Beach_Gokarna.jpg", "Goa": "Palolem_beach_goa.jpg", "Pondicherry": "Promenade_Beach_Pondicherry.jpg", "Varkala": "Varkala_cliff_beach.jpg", "Manali & Kasol": "Manali_City.jpg", "Kashmir": "Dal_Lake_Hazratbal_Srinagar.jpg", "Spiti Valley": "Key_Monastery_Spiti_Valley.jpg", "Leh & Ladakh": "Pangong_Tso_Lake_Ladakh.jpg" };
const pinUrl = (name) => (PIN_FILES[name] ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(PIN_FILES[name])}?width=800` : "");
const wikiTitlesOf = (name) => DEST_WIKI[name] || [String(name).split(/[,&]/)[0].trim().replace(/ /g, "_")];
const BAD_WIKI_IMG = /(\bmap\b|_map|locator|location|seal|logo|flag|emblem|coat_of|symbol|icon|diagram|chart|\.svg|\.gif|\.webm|signature)/i;
const wikiMem = new Map(); const wikiClaim = new Map(); const wikiByName = new Map();
function wikiImage(title) {
  if (wikiMem.has(title)) return wikiMem.get(title);
  const key = `tzwp3_${title}`; const hit = lsGet(key, null); if (hit?.u) { const r = Promise.resolve(hit.u); wikiMem.set(title, r); return r; }
  const p = fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, { headers: { Accept: "application/json" } })
    .then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!d || d.type === "disambiguation") return null;
      const thumb = d.thumbnail?.source || ""; const orig = d.originalimage?.source || ""; const base = decodeURIComponent((orig || thumb).split("/").pop() || "");
      if (!(thumb || orig) || BAD_WIKI_IMG.test(base)) return null;
      return thumb ? thumb.replace(/\/\d+px-/, "/900px-") : orig;
    }).catch(() => null).then((u) => { if (u) lsSet(key, { u }); else wikiMem.delete(title); return u; });
  wikiMem.set(title, p); return p;
}
/* one photo per card: tries the destination's landmarks in order, skips photos another card already shows or that fail to load */
const KIND_FALLBACK = { beach: ["photo-1512343879784-a960bf40e7f2", "photo-1507525428034-b723cf961d3e", "photo-1590050752117-238cb0fb12b1", "photo-1519046904884-53103b34b206", "photo-1473116763249-2faaef81ccda"], hills: ["photo-1441974231531-c6227db76b6e", "photo-1596422846543-75c6fc197f07", "photo-1470071459604-3b5ec3a7fe05", "photo-1469474968028-56623f02e42e", "photo-1500530855697-b586d89ba3ee", "photo-1433086966358-54859d0ed716", "photo-1501785888041-af3ef285b470"], backwater: ["photo-1602216056096-3b40cc0c9944", "photo-1506744038136-46273834b3fb", "photo-1501785888041-af3ef285b470"], ruins: ["photo-1599661046289-e31897846e41", "photo-1524492412937-b28074a5d7da", "photo-1564507592333-c60657eea523", "photo-1587474260584-136574528ed5", "photo-1477587458883-47145ed94245"] };
function DestPhoto({ name, titles, alt = "", kind = "hills" }) {
  const [url, setUrl] = useState(""); const [bad, setBad] = useState(0); const badRef = useRef(new Set());
  useEffect(() => {
    let dead = false;
    (async () => {
      const pin = pinUrl(name); if (pin && !badRef.current.has(pin)) { const o0 = wikiClaim.get(pin); if (!o0 || o0 === name) { wikiClaim.set(pin, name); setUrl(pin); return; } }
      for (const t of titles) {
        const u = await wikiImage(t); if (dead) return; if (!u || badRef.current.has(u)) continue;
        const owner = wikiClaim.get(u); if (owner && owner !== name) continue;
        wikiClaim.set(u, name); wikiByName.set(name, u); setUrl(u); return;
      }
      const cu = await commonsPhoto(`${String(name).split(/[&,]/)[0].trim()} ${kind === "beach" ? "beach" : kind === "hills" ? "hill station" : kind === "backwater" ? "backwaters" : "landmark"} India`); if (dead) return; // Wikimedia Commons directly (origin=*, no key)
      if (cu && !badRef.current.has(cu) && (!wikiClaim.get(cu) || wikiClaim.get(cu) === name)) { wikiClaim.set(cu, name); setUrl(cu); return; }
      const pool = (KIND_FALLBACK[kind] || KIND_FALLBACK.hills).map(U); const h0 = strHash(name);
      for (let k = 0; k < pool.length; k++) { const u = pool[(h0 + k) % pool.length]; if (badRef.current.has(u)) continue; const o = wikiClaim.get(u); if (o && o !== name) continue; wikiClaim.set(u, name); setUrl(u); return; }
      for (let k = 0; k < pool.length; k++) { const u = pool[(h0 + k) % pool.length]; if (!badRef.current.has(u)) { setUrl(u); return; } } // pool exhausted by other cards: reuse rather than leave a blank gradient
      const { illustration } = await import("./utils/filmRenderer"); if (dead) return; try { setUrl(illustration(String(name)).toDataURL("image/jpeg", 0.85)); } catch { setUrl(""); } // last resort: a drawn scene, never an empty gradient
    })();
    return () => { dead = true; };
  }, [name, titles.join("|"), bad]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!url) return null;
  return <img key={url} src={url} alt={alt || name} loading="lazy" decoding="async" onError={() => { badRef.current.add(url); if (wikiClaim.get(url) === name) wikiClaim.delete(url); setBad((x) => x + 1); }} className="absolute inset-0 h-full w-full object-cover" />;
}
/* every distinct, loadable landmark photo of a destination, for the 360° / AR / VR preview ring */
async function destPhotos(name) { const urls = []; if (pinUrl(name)) urls.push(pinUrl(name)); for (const t of wikiTitlesOf(name)) { const u = await wikiImage(t); if (u && !urls.includes(u)) urls.push(u); } return urls.slice(0, 5); }
/* Trending destinations. lat/lng + primary mode drive the live "starting fare" (see realStartingFare). */
const DEST = [
  { name: "Goa", nights: 3, tagline: "Beachside escape", lat: 15.4909, lng: 73.8278, mode: "Flights", kind: "beach", img: [U("photo-1512343879784-a960bf40e7f2"), U("photo-1507525428034-b723cf961d3e")] },
  { name: "Kerala", nights: 2, tagline: "Backwater retreat", lat: 9.4981, lng: 76.3388, mode: "Trains", kind: "backwater", img: U("photo-1602216056096-3b40cc0c9944") },
  { name: "Manali & Kasol", nights: 4, tagline: "Snow peaks & valleys", lat: 32.2396, lng: 77.1887, mode: "Buses", ghat: true, kind: "hills", img: U("photo-1626621341517-bbf3d9990a23") },
  { name: "Jaipur & Udaipur", nights: 4, tagline: "Palaces & lakes", lat: 26.9124, lng: 75.7873, mode: "Trains", kind: "ruins", img: U("photo-1477587458883-47145ed94245") },
  { name: "Varanasi & Rishikesh", nights: 4, tagline: "Ghats & Ganga aarti", lat: 25.3176, lng: 82.9739, mode: "Trains", kind: "ruins", img: U("photo-1561361513-2d000a50f0dc") },
  { name: "Gokarna", nights: 2, tagline: "Cliffs & quiet beaches", lat: 14.5479, lng: 74.3188, mode: "Buses", kind: "beach", img: [U("photo-1590050752117-238cb0fb12b1"), U("photo-1507525428034-b723cf961d3e")] },
  { name: "Coorg", nights: 2, tagline: "Coffee hills & mist", lat: 12.4244, lng: 75.7382, mode: "Buses", ghat: true, kind: "hills", img: U("photo-1596422846543-75c6fc197f07") },
  { name: "Darjeeling", nights: 4, tagline: "Tea gardens & Kanchenjunga", lat: 27.041, lng: 88.2663, mode: "Flights", ghat: true, kind: "hills" },
  { name: "Kashmir", nights: 5, tagline: "Dal Lake & Himalayan meadows", lat: 34.0837, lng: 74.7973, mode: "Flights", ghat: true, kind: "hills" },
  { name: "Spiti Valley", nights: 6, tagline: "Cold desert & monasteries", lat: 32.2276, lng: 78.071, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Pondicherry", nights: 3, tagline: "French quarter & promenade", lat: 11.9416, lng: 79.8083, mode: "Buses", kind: "beach" },
  { name: "Hampi", nights: 3, tagline: "Boulders & Vijayanagara ruins", lat: 15.335, lng: 76.46, mode: "Buses", kind: "ruins" },
  { name: "Munnar", nights: 3, tagline: "Tea estates in the clouds", lat: 10.0889, lng: 77.0595, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Ooty & Coonoor", nights: 3, tagline: "Nilgiri toy train & tea hills", lat: 11.4102, lng: 76.695, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Indore & Ujjain", nights: 3, tagline: "Street food & Mahakal temple", lat: 22.7196, lng: 75.8577, mode: "Trains", kind: "ruins" },
  { name: "Leh & Ladakh", nights: 6, tagline: "High passes & blue lakes", lat: 34.1526, lng: 77.577, mode: "Flights", ghat: true, kind: "hills" },
];
const DEST_BG = {
  Goa: "from-teal-400 via-cyan-600 to-blue-900", Kerala: "from-emerald-400 via-green-700 to-emerald-950", "Manali & Kasol": "from-sky-300 via-indigo-500 to-slate-900",
  "Jaipur & Udaipur": "from-rose-300 via-orange-500 to-red-900", "Varanasi & Rishikesh": "from-amber-300 via-orange-600 to-indigo-950",
  Gokarna: "from-sky-400 via-cyan-700 to-slate-900", Coorg: "from-lime-400 via-green-700 to-teal-950",
  Darjeeling: "from-emerald-300 via-teal-600 to-slate-900", Kashmir: "from-sky-200 via-blue-500 to-indigo-950", "Spiti Valley": "from-amber-200 via-stone-500 to-slate-900",
  Pondicherry: "from-yellow-300 via-sky-500 to-blue-900", Hampi: "from-orange-300 via-amber-600 to-stone-900", Munnar: "from-green-300 via-emerald-600 to-teal-950",
  "Ooty & Coonoor": "from-lime-300 via-green-600 to-slate-900", "Indore & Ujjain": "from-orange-300 via-red-500 to-purple-950", "Leh & Ladakh": "from-cyan-200 via-indigo-500 to-slate-950",
};
const WEEKEND_BG = { beach: "from-teal-400 via-cyan-600 to-blue-900", hills: "from-lime-400 via-green-700 to-teal-950", ruins: "from-amber-300 via-orange-600 to-indigo-950", backwater: "from-emerald-400 via-green-700 to-emerald-950" };
/* Weekend getaways: real coordinates; the Explore screen keeps only spots within 300 road-km of the traveller, closest first. */
const WEEKEND_SPOTS = [
  // Bengaluru hub
  { name: "Nandi Hills", nights: 1, tagline: "Sunrise above the clouds", lat: 13.3702, lng: 77.6835, mode: "Cabs", kind: "hills" },
  { name: "Mysuru", nights: 2, tagline: "Palaces, silk & Chamundi Hills", lat: 12.2958, lng: 76.6394, mode: "Trains", kind: "ruins" },
  { name: "Sakleshpur", nights: 2, tagline: "Coffee estates & Manjarabad fort", lat: 12.9419, lng: 75.785, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Yercaud", nights: 2, tagline: "Quiet Shevaroy hill lake town", lat: 11.7753, lng: 78.2093, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Chikmagalur", nights: 2, tagline: "Mullayanagiri & coffee trails", lat: 13.3161, lng: 75.772, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Coorg", nights: 2, tagline: "Coffee hills & misty viewpoints", lat: 12.4244, lng: 75.7382, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Ooty", nights: 2, tagline: "Nilgiri lakes & tea gardens", lat: 11.4102, lng: 76.695, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Wayanad", nights: 2, tagline: "Waterfalls, caves & spice forests", lat: 11.6854, lng: 76.132, mode: "Buses", ghat: true, kind: "hills" },
  // Mumbai / Pune hub
  { name: "Lonavala", nights: 1, tagline: "Monsoon ghats & lake views", lat: 18.7546, lng: 73.4062, mode: "Trains", ghat: true, kind: "hills" },
  { name: "Alibaug", nights: 2, tagline: "Beaches & sea forts by ferry", lat: 18.6414, lng: 72.8722, mode: "Cabs", kind: "beach" },
  { name: "Mahabaleshwar", nights: 2, tagline: "Strawberry farms & valley points", lat: 17.9237, lng: 73.6586, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Matheran", nights: 1, tagline: "Car-free hill station", lat: 18.9866, lng: 73.2672, mode: "Cabs", ghat: true, kind: "hills" },
  // Delhi NCR hub
  { name: "Rishikesh", nights: 2, tagline: "Ganga rafting & yoga ghats", lat: 30.0869, lng: 78.2676, mode: "Buses", kind: "ruins" },
  { name: "Jaipur", nights: 2, tagline: "Pink City forts & bazaars", lat: 26.9124, lng: 75.7873, mode: "Trains", kind: "ruins" },
  { name: "Agra", nights: 1, tagline: "Taj Mahal & Mughal forts", lat: 27.1767, lng: 78.0081, mode: "Trains", kind: "ruins" },
  { name: "Neemrana", nights: 1, tagline: "Fort-palace stay in the Aravallis", lat: 27.9876, lng: 76.388, mode: "Cabs", kind: "ruins" },
  // Hyderabad hub
  { name: "Srisailam", nights: 1, tagline: "Temple & Nallamala forest dam", lat: 16.074, lng: 78.868, mode: "Buses", kind: "hills" },
  { name: "Ananthagiri Hills", nights: 1, tagline: "Forest trails near Vikarabad", lat: 17.3, lng: 77.87, mode: "Cabs", kind: "hills" },
  { name: "Warangal", nights: 1, tagline: "Kakatiya fort & Thousand Pillar temple", lat: 17.9689, lng: 79.5941, mode: "Trains", kind: "ruins" },
  { name: "Nagarjuna Sagar", nights: 1, tagline: "Giant dam & Buddhist island", lat: 16.575, lng: 79.311, mode: "Buses", kind: "backwater" },
  // Chennai hub
  { name: "Mahabalipuram", nights: 1, tagline: "Shore temples & beach cafes", lat: 12.6208, lng: 80.1932, mode: "Cabs", kind: "beach" },
  { name: "Pondicherry", nights: 2, tagline: "French quarter & promenade", lat: 11.9416, lng: 79.8083, mode: "Buses", kind: "beach" },
  { name: "Yelagiri", nights: 1, tagline: "Lake, orchards & paragliding", lat: 12.583, lng: 78.636, mode: "Buses", ghat: true, kind: "hills" },
  { name: "Tirupati", nights: 1, tagline: "Venkateswara temple & Tirumala hills", lat: 13.6288, lng: 79.4192, mode: "Trains", ghat: true, kind: "ruins" },
];

function festiveFor(d) {
  if (!d || isNaN(d)) return null; const m = d.getMonth() + 1, day = d.getDate();
  if ((m === 12 && day >= 20) || (m === 1 && day <= 5)) return "Christmas / New Year";
  if (m === 1 && day >= 12 && day <= 17) return "Sankranti / Pongal";
  if (m === 3 && day >= 18 && day <= 25) return "Holi";
  if (m === 10 || m === 11) return "Diwali / Chhath";
  return null;
}
function FestiveBadge({ date }) {
  const f = festiveFor(date);
  return f ? <div className="flex items-center gap-2 rounded-xl border border-amber-500 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950"><AlertTriangle size={14} className="shrink-0" />Peak Festive Window — Dynamic Surge & Limited Seats<span className="ml-auto shrink-0 font-medium">{f}</span></div> : null;
}
async function resolvePlace(q) {
  const t = (q || "").trim(); if (!/^\d{6}$/.test(t)) return t;
  try {
    const r = await (await fetchRetry(`https://nominatim.openstreetmap.org/search?format=json&limit=1&addressdetails=1&countrycodes=in&postalcode=${t}`, {}, { tries: 2, base: 700, retryOn: [429, 502, 503, 504] })).json(); const a = r[0]?.address || {};
    const name = [a.suburb || a.village || a.town || a.city || a.county, a.state_district || a.city, a.state].filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i).slice(0, 2).join(", ");
    return name || t;
  } catch { return t; }
}
const verifiedOf = (b) => {
  if (!b) return null; const v = b.verified_amount ?? b.quoted_amount ?? b.itinerary_json?.verified_amount;
  if (v != null && v !== "" && !isNaN(Number(v))) return Number(v);
  const m = (b.live_update_note || "").match(/(?:verified|exact)[^₹\d]{0,40}₹\s*([\d,]+)/i); return m ? Number(m[1].replace(/,/g, "")) : null;
};
function PhotoImg({ src, alt = "" }) {
  const list = (Array.isArray(src) ? src : [src]).filter(Boolean); const [i, setI] = useState(0);
  if (i >= list.length) return null;
  return <img key={i} src={list[i]} alt={alt} onError={() => setI((x) => x + 1)} className="absolute inset-0 h-full w-full object-cover" />;
}
const Orbit360 = ({ size = 14 }) => (<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2" /><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-25 12 12)" /></svg>);
const KIND_TINT = { beach: "from-sky-400 to-cyan-700", backwater: "from-emerald-500 to-teal-800", hills: "from-lime-500 to-emerald-800", ruins: "from-amber-500 to-orange-800" };
function Img({ src, kind = "beach", cls = "", children }) {
  return (
    <div className={`relative overflow-hidden bg-slate-300 ${cls}`}>
      <div className={`absolute inset-0 bg-gradient-to-br ${KIND_TINT[kind] || KIND_TINT.hills}`} />
      {src && <PhotoImg src={src} />}
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
      {children}
    </div>
  );
}
const iconFor = (txt = "") => {
  const t = txt.toLowerCase();
  if (/\bcab|pickup|shuttle|taxi|auto\b|\bhome\b|transfer|drive/.test(t)) return [Car, "bg-amber-100 text-amber-800"];
  if (/flight|plane|airport|airlines|airways/.test(t)) return [Plane, "bg-sky-100 text-sky-800"];
  if (/train|rail|3ac|2ac|1ac|express rail|superfast/.test(t)) return [Train, "bg-violet-100 text-violet-800"];
  if (/\bbus|sleeper|volvo|express/.test(t)) return [Bus, "bg-emerald-100 text-emerald-800"];
  if (/hotel|stay|check-in|check-out|hostel|homestay|room|resort|villa/.test(t)) return [BedDouble, "bg-indigo-100 text-indigo-800"];
  if (/ticket|entry|pass/.test(t)) return [Ticket, "bg-rose-100 text-rose-800"];
  if (/lunch|dinner|breakfast|food|market|thali|cafe|eatery|restaurant|coffee|skewer/.test(t)) return [Utensils, "bg-orange-100 text-orange-800"];
  if (/temple|fort|palace|monument|viewpoint|heritage|ruins|museum|walk|beach|hill/.test(t)) return [Landmark, "bg-teal-100 text-teal-800"];
  if (/fee|support|tripzy/.test(t)) return [MessageCircle, "bg-slate-200 text-slate-800"];
  return [MapPin, "bg-blue-100 text-blue-800"];
};
function IconBadge({ text, size = 44 }) {
  const [I, c] = iconFor(text);
  return <span className={`flex shrink-0 items-center justify-center rounded-2xl ${c}`} style={{ width: size, height: size }}><I size={Math.round(size * 0.5)} strokeWidth={2.25} /></span>;
}
const BK = ["Doorstep Transfer (Auto / Cab)", "Intercity Transport", "Stay / Hotel", "Entry Passes & Activities", "Tripzy Service Fee"];
/* ---------- Hotels: real properties, photos, locking ---------- */
const STAY_PHOTO_IDS = ["photo-1611892440504-42a792e24d32", "photo-1590490360182-c33d57733427", "photo-1582719478250-c89cae4dc85b", "photo-1566665797739-1674de7a421a"];
const STAY_VIEW_LABELS = ["Bedroom interior", "Washroom / Suite", "Property exterior", "View / Dining"];
const stayPhoto = (id, w = 640) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=70`;
const STAY_TYPES = ["Hotel", "Resort", "Homestay", "Cottage", "Hostel"];
/* Market floors for ESTIMATED rates only (never applied to live Hotelbeds / Google Hotels prices): a private hotel room in Goa is not ₹350. */
const CITY_RATE_X = { goa: 1.35, mumbai: 1.5, delhi: 1.3, "new delhi": 1.3, bengaluru: 1.2, bangalore: 1.2, udaipur: 1.3, jaipur: 1.1, kochi: 1.1, pondicherry: 1.2, puducherry: 1.2, manali: 1.15, darjeeling: 1.05, shimla: 1.1, mysuru: 1.0, hyderabad: 1.15, chennai: 1.1, kolkata: 1.05, agra: 1.0, varanasi: 1.0, rishikesh: 1.0, ooty: 1.1, munnar: 1.1, coorg: 1.15 };
const TIER_FLOOR = { Hostel: 900, Homestay: 1300, Cottage: 1500, Hotel: { 1: 1100, 2: 1300, 3: 2000, 4: 4000, 5: 8500 }, Resort: { 1: 1800, 2: 2200, 3: 3200, 4: 5500, 5: 11000 } };
function rateFloor(type, stars, cityText) {
  const t = String(cityText || "").toLowerCase(); const key = Object.keys(CITY_RATE_X).find((c) => t.includes(c)); const x = key ? CITY_RATE_X[key] : 1;
  const b = TIER_FLOOR[type]; const base = typeof b === "number" ? b : (b?.[Math.min(5, Math.max(1, stars))] || 2000); return Math.round((base * x) / 50) * 50;
}
function cleanStay(s, nights, rooms, area0 = "") {
  const rating = Math.min(5, Math.max(1, Number(s?.rating) || 4.2));
  const stars = Math.min(5, Math.max(1, Math.round(Number(s?.stars) || (rating >= 4.6 ? 5 : rating >= 4.2 ? 4 : 3))));
  let perNight = Math.max(0, Math.round(Number(s?.perNight) || 0)); let totalStay = Math.max(0, Math.round(Number(s?.totalStay) || 0));
  const nn = Math.max(1, nights || 1); const rr = Math.max(1, rooms || 1);
  if (!perNight && totalStay) perNight = Math.round(totalStay / (nn * rr));
  const typeC = STAY_TYPES.find((x) => x.toLowerCase() === String(s?.type || "").toLowerCase()) || "Hotel"; const liveRate = s?.source === "hotelbeds" || s?.source === "serpapi"; const est = !liveRate && !s?.custom;
  if (est) { const fl = rateFloor(typeC, Number(s?.stars) || 3, `${area0} ${s?.area || ""}`); if (perNight < fl) { if (!nights && totalStay && perNight) totalStay = Math.round((totalStay * fl) / perNight); perNight = fl; if (nights) totalStay = 0; } }
  if (nights) totalStay = perNight * nn * rr;
  const am = Array.isArray(s?.amenities) ? s.amenities : String(s?.amenities || "").split(/[|,]/);
  const amenities = am.map((x) => String(x).trim()).filter(Boolean).slice(0, 6);
  return {
    name: String(s?.name || "").trim(), area: scrub(s?.area || area0), type: STAY_TYPES.find((x) => x.toLowerCase() === String(s?.type || "").toLowerCase()) || "Hotel",
    stars, perNight, totalStay, rating: Math.round(rating * 10) / 10, roomType: String(s?.roomType || "Standard Room"),
    amenities: amenities.length ? amenities : ["Free Wi-Fi", "AC Room", "24h Reception"], note: scrub(s?.note || "Clean rooms, verified location"), custom: !!s?.custom,
    photos: (Array.isArray(s?.photos) ? s.photos : []).map(String).filter((u) => /^https:\/\//.test(u)).slice(0, 6), source: String(s?.source || ""), est, reviews: Math.max(0, Math.round(Number(s?.reviews) || 0)),
    ...(s?.panorama ? { panorama: String(s.panorama) } : {}), ...(Number.isFinite(s?.lat) && Number.isFinite(s?.lng) ? { lat: Number(s.lat), lng: Number(s.lng) } : {}), ...(Array.isArray(s?.photoObjs) && s.photoObjs.length ? { photoObjs: s.photoObjs.slice(0, 14) } : {}), ...(s?.rateKey ? { rateKey: String(s.rateKey), hotelCode: String(s.hotelCode || ""), liveTotal: Math.round(Number(s.liveTotal) || 0) } : {}),
  };
}
/* Well-known properties for offline planning: [name, area, type, stars, ₹ per room per night (estimate), rating, room category, amenities] */
const REAL_STAYS = {
  goa: [["Zostel Goa", "Anjuna", "Hostel", 3, 1300, 4.3, "Private Room", "Free Wi-Fi|Common Lounge|Cafe"], ["Hotel Mandovi", "Panaji", "Hotel", 3, 3200, 4.0, "Standard AC Room", "Free Wi-Fi|River View|Restaurant"], ["Novotel Goa Resort & Spa", "Candolim", "Resort", 4, 6800, 4.4, "Superior Room", "Pool|Breakfast|Spa|Free Wi-Fi"], ["Alila Diwa Goa", "Majorda", "Resort", 5, 11500, 4.7, "Deluxe Room", "Pool|Spa|Breakfast|Garden View"], ["Taj Fort Aguada Resort & Spa", "Sinquerim", "Resort", 5, 17500, 4.7, "Sea View Room", "Beachfront|Pool|Spa|Fine Dining"]],
  manali: [["Zostel Manali", "Old Manali", "Hostel", 3, 1200, 4.4, "Private Room", "Free Wi-Fi|Common Lounge|Mountain View"], ["Johnson Lodge & Spa", "Old Manali Road", "Hotel", 4, 5200, 4.3, "Cottage Room", "Spa|Breakfast|Garden|Free Wi-Fi"], ["Snow Valley Resorts", "Manali", "Resort", 4, 5800, 4.2, "Deluxe Room", "Restaurant|Room Heater|Free Wi-Fi"], ["Span Resort & Spa", "Kullu-Manali Highway", "Resort", 4, 8800, 4.5, "Riverside Cottage", "River View|Spa|Breakfast|Bonfire"], ["The Himalayan", "Hadimba Road, Manali", "Hotel", 4, 9500, 4.5, "Valley View Room", "Mountain View|Spa|Restaurant|Heater"]],
  jaipur: [["Hotel Pearl Palace", "Hathroi Fort, Ajmer Road", "Hotel", 3, 1900, 4.5, "Heritage Room", "Rooftop Restaurant|Free Wi-Fi|AC Room"], ["Hotel Arya Niwas", "Sansar Chandra Road", "Hotel", 3, 3400, 4.2, "Standard AC Room", "Garden|Restaurant|Free Wi-Fi"], ["Alsisar Haveli", "Sansar Chandra Road", "Hotel", 4, 6800, 4.5, "Heritage Room", "Heritage Haveli|Pool|Breakfast"], ["Samode Haveli", "Gangapole", "Hotel", 5, 9500, 4.6, "Heritage Suite", "Heritage Haveli|Pool|Fine Dining"], ["Fairmont Jaipur", "Kukas, Amer Road", "Resort", 5, 12500, 4.7, "Fairmont Room", "Pool|Spa|Fine Dining|Free Wi-Fi"]],
  ooty: [["Fortune Resort Sullivan Court", "Ooty", "Resort", 4, 5200, 4.2, "Superior Room", "Restaurant|Garden|Free Wi-Fi"], ["Sterling Ooty Elk Hill", "Elk Hill, Ooty", "Resort", 4, 6200, 4.3, "Valley View Room", "Valley View|Breakfast|Kids Play Area"], ["Savoy Hotel", "Sylks Road, Ooty", "Hotel", 5, 9500, 4.6, "Heritage Cottage", "Heritage Property|Garden|Fine Dining"]],
  munnar: [["Tea County Munnar (KTDC)", "Munnar", "Resort", 4, 6500, 4.3, "Deluxe Room", "Tea Estate View|Restaurant|Garden"], ["Windermere Estate", "Pothamedu, Munnar", "Resort", 4, 9500, 4.6, "Cottage Room", "Plantation View|Breakfast|Bonfire"]],
  pondicherry: [["The Promenade", "Goubert Salai (Beach Road)", "Hotel", 4, 7500, 4.4, "Sea View Room", "Beachfront|Rooftop Cafe|Free Wi-Fi"], ["Hotel de l'Orient", "Rue Romain Rolland, White Town", "Hotel", 4, 8200, 4.5, "Heritage Room", "Heritage Property|Courtyard Cafe|Free Wi-Fi"], ["Le Dupleix", "White Town", "Hotel", 4, 9000, 4.5, "Heritage Room", "Heritage Property|Pool|Restaurant"]],
  udaipur: [["Lake Pichola Hotel", "Chandpole, Lake Pichola", "Hotel", 3, 4500, 4.2, "Lake View Room", "Lake View|Rooftop Restaurant|Free Wi-Fi"], ["Jagat Niwas Palace Hotel", "Lal Ghat, Lake Pichola", "Hotel", 3, 5500, 4.4, "Heritage Room", "Heritage Haveli|Lake View|Restaurant"], ["Trident Udaipur", "Haridasji Ki Magri", "Hotel", 5, 9800, 4.6, "Lake View Room", "Lake View|Pool|Spa|Breakfast"]],
  varanasi: [["Ganges View Hotel", "Assi Ghat", "Hotel", 3, 3600, 4.3, "Ganga View Room", "Ghat View|Restaurant|Free Wi-Fi"], ["Taj Ganges", "Nadesar Palace Grounds", "Hotel", 5, 11500, 4.6, "Deluxe Room", "Pool|Spa|Fine Dining|Free Wi-Fi"], ["BrijRama Palace", "Darbhanga Ghat", "Hotel", 5, 21000, 4.8, "Heritage Suite", "Ghat Front|Heritage Palace|Fine Dining"]],
  kodaikanal: [["Villa Retreat", "Coaker's Walk Road, Kodaikanal", "Hotel", 4, 5800, 4.3, "Valley View Room", "Valley View|Restaurant|Garden"], ["The Carlton", "Lake Road, Kodaikanal", "Hotel", 4, 9200, 4.5, "Lake View Room", "Lake View|Restaurant|Spa"]],
  tirupati: [["Hotel Bhimas Deluxe", "Tilak Road, Tirupati", "Hotel", 3, 2600, 4.0, "Deluxe AC Room", "Restaurant|Free Wi-Fi|AC Room"], ["Fortune Select Grand Ridge", "Tirupati", "Hotel", 4, 5600, 4.4, "Superior Room", "Pool|Breakfast|Free Wi-Fi"]],
  mysuru: [["Royal Orchid Metropole", "JLB Road, Mysuru", "Hotel", 4, 6200, 4.3, "Deluxe Room", "Heritage Building|Pool|Breakfast"], ["Lalitha Mahal Palace Hotel", "Chamundi Hill foothills, Mysuru", "Hotel", 5, 14500, 4.6, "Palace Room", "Heritage Palace|Pool|Fine Dining"]],
};
const STAY_ALIAS = { puducherry: "pondicherry", pondy: "pondicherry", mysore: "mysuru", "north goa": "goa", "south goa": "goa", "old manali": "manali", tirumala: "tirupati" };
const stayKeyOf = (short) => { const s = String(short || "").toLowerCase(); return Object.keys(REAL_STAYS).find((k) => s.includes(k)) || Object.entries(STAY_ALIAS).find(([a]) => s.includes(a))?.[1] || null; };
/* Real, named properties for the destination (offline). Falls back to clearly-descriptive local picks when no curated list exists. */
function makeStays(short, nights, rooms, tier = 1, capPN = 0, student = false) {
  const key = stayKeyOf(short); const base = [650, 1200, 2000][tier] || 1200; const r50 = (n) => Math.max(350, Math.round(n / 50) * 50);
  const real = (key ? REAL_STAYS[key] : []).map(([name, area, type, stars, perNight, rating, roomType, am]) => ({ name, area, type, stars, perNight, rating, roomType, amenities: am.split("|"), note: "Estimated rate · Tripzy confirms exact price before payment" }));
  const local = [
    [`Budget guesthouse near ${short} bus stand`, "Bus stand area", "Hotel", 3, 0.6, 3.9, "Standard Room"], [`Student hostel dorm in ${short}`, "City centre", "Hostel", 2, 0.45, 4.0, "Dorm Bed / Private Room"],
    [`Family homestay in ${short} old town`, "Old town", "Homestay", 3, 0.9, 4.4, "Homestay Room"], [`Comfort hotel near ${short} railway station`, "Railway station area", "Hotel", 3, 1.2, 4.1, "Deluxe AC Room"], [`Cottage stay on the outskirts of ${short}`, "Outskirts", "Cottage", 4, 1.8, 4.5, "Cottage Room"],
  ].map(([name, area, type, stars, k, rating, roomType]) => ({ name, area, type, stars, perNight: r50(base * k), rating, roomType, amenities: ["Free Wi-Fi", "AC Room", "24h Reception"], note: "Local pick · exact property confirmed by Tripzy concierge" }));
  let list = real.length >= 4 ? real : [...real, ...local.slice(0, Math.max(0, 5 - real.length))];
  if (student && list.filter((x) => /Hostel|Homestay/.test(x.type)).length < 2) list = [...list, ...local.filter((x) => /Hostel|Homestay/.test(x.type) && !list.some((y) => y.name === x.name))];
  // Tight budget and no named property fits: add the two cheapest local picks, priced inside the allowance
  if (capPN > 0 && !list.some((x) => x.perNight <= capPN)) list = [...list, ...local.slice(0, 2).map((x) => ({ ...x, perNight: Math.max(350, Math.min(x.perNight, Math.floor(capPN / 50) * 50)) }))];
  return list.map((x) => cleanStay(x, nights, rooms, short)).sort((a, b) => a.perNight - b.perNight);
}
/* Default hotel: best rated one that fits the money left; otherwise the cheapest (or the middle one when the budget is flexible) */
const pickStay = (list, cap, student = false) => {
  if (!list.length) return 0;
  if (student) { // students: best-rated hostel / homestay / guest house inside the allowance and a student-range nightly rate
    let bi = -1; list.forEach((x, i) => { if (x.totalStay <= cap && x.perNight <= 2500 && /Hostel|Homestay/.test(x.type) && (bi < 0 || x.rating > list[bi].rating)) bi = i; });
    if (bi >= 0) return bi;
  }
  if (!Number.isFinite(cap)) return Math.floor((list.length - 1) / 2);
  let bi = -1; list.forEach((x, i) => { if (x.totalStay <= cap && (bi < 0 || x.rating > list[bi].rating)) bi = i; });
  return bi >= 0 ? bi : list.reduce((b, x, i, a) => (x.totalStay < a[b].totalStay ? i : b), 0);
};
/* The AI's own pick when the traveler names no mode: rail/bus for value, flights only when the land route is very long */
const bestModeIdx = (opts, { km = 0, student = false, budget = 0 } = {}) => {
  if (!opts.length) return 0;
  const at = (m) => opts.findIndex((o) => o.mode === m); const hrs = (d) => { const m = String(d || "").match(/(\d+)\s*h/i); return m ? Number(m[1]) : 0; };
  const fl = at("Flights"); const tr = at("Trains"); let order;
  if (km > 1200) {
    // Very long routes: a flight only when the budget permits (students: only when it costs about the same as the train)
    if (fl >= 0 && (!student || tr < 0 || opts[fl].totalFare <= opts[tr].totalFare * 1.2)) return fl;
    order = student ? ["Trains", "Buses", "Cabs"] : ["Trains", "Buses", "Cabs"];
  } else if (km > 0 && km < 300) order = student ? ["Buses", "Trains", "Cabs"] : ["Buses", "Cabs", "Trains"];
  else if (km >= 300) {
    // High budgets can fly on medium routes too: flight must use well under a third of the budget
    if (fl >= 0 && !student && budget > 0 && km >= 600 && opts[fl].totalFare <= budget * 0.3) return fl;
    order = student ? ["Trains", "Buses", "Cabs"] : ["Trains", "Buses", "Flights", "Cabs"];
  } else {
    if (fl >= 0 && !student && opts.some((o) => (o.mode === "Trains" || o.mode === "Buses") && hrs(o.duration) >= 20)) return fl;
    order = student ? ["Trains", "Buses", "Cabs"] : ["Trains", "Buses", "Flights", "Cabs"];
  }
  for (const m of [...order, "Trains", "Buses", "Cabs", "Flights"]) { const i = at(m); if (i >= 0) return i; }
  return 0;
};
/* Lock a hotel as the Fixed Stay: updates stay, check-in step, 3% service fee and total */
function fixStayIn(t, idx) {
  const opt = t.stayOptions?.[idx]; if (!opt || t.noStay) return t;
  const journey = (t.journey || []).map((j) => (/check-in/i.test(j.t) ? { ...j, s: `${opt.name} (${opt.area}) · ${inr(opt.perNight)}/night` } : j));
  return priceTrip({ ...t, selectedStayIdx: idx, selectedStayFixed: true, stay: { name: opt.name, area: opt.area, type: opt.type, perNight: opt.perNight, roomType: opt.roomType }, journey });
}
function normalizeTrip(t) {
  const amt = [0, 0, 0, 0, 0];
  (t.breakdown || []).forEach((b) => {
    const l = String(b.label || "");
    const i = /entry|pass|activit|sight/i.test(l) ? 3 : /hotel|stay|hostel|homestay|lodg/i.test(l) ? 2 : /cab|shuttle|taxi|auto\b|pickup|transfer/i.test(l) ? 0 : /tax|fee|service|gst|tripzy/i.test(l) ? 4 : 1;
    amt[i] += Math.max(0, Number(b.amount) || 0);
  });
  if (t.noStay) {
    amt[2] = 0;
    amt[3] = 0;
  }
  if (!amt[4]) amt[4] = Math.round(amt.reduce((a, b) => a + b, 0) * 0.03);
  const gone = (x) => /check-in|hotel check|hotel stay/i.test(x || "");
  let journey = (Array.isArray(t.journey) ? t.journey : []).map((j) => ({ t: scrub(j?.t || ""), s: scrub(j?.s || "") }));
  let returnJourney = t.oneWay ? [] : (Array.isArray(t.returnJourney) ? t.returnJourney : []).map((j) => ({ t: scrub(j?.t || ""), s: scrub(j?.s || "") }));
  let days = (Array.isArray(t.days) ? t.days : []).map((d) => ({
    title: String(d?.title || "Day"),
    stops: (Array.isArray(d?.stops) ? d.stops : []).map((x) => ({ time: String(x?.time || ""), mins: Number(x?.mins) || 60, cost: Number(x?.cost) || 0, ...(x?.id ? { id: String(x.id) } : {}), name: String(x?.name || "Stop"), note: String(x?.note || ""), walk: String(x?.walk || ""), zone: String(x?.zone || "").slice(0, 80), planB: scrub(String(x?.planB || x?.plan_b || "")) })),
  }));
  const transportOptions = (Array.isArray(t.transportOptions) ? t.transportOptions : []).map((tr) => ({
    mode: ["Flights", "Trains", "Buses", "Cabs"].includes(tr?.mode) ? tr.mode : "Buses",
    name: scrub(tr?.name || "Intercity Express"),
    cls: scrub(tr?.cls || "Standard"),
    duration: String(tr?.duration || "Overnight"),
    totalFare: Math.max(0, Math.round(Number(tr?.totalFare) || 0)),
    boardingPoint: String(tr?.boardingPoint || t.boardingPoint || ""),
    destDropPoint: String(tr?.destDropPoint || t.destDropPoint || ""),
    note: scrub(tr?.note || "Estimated fare for all travelers"),
  }));
  const stayOptions = t.noStay ? [] : (Array.isArray(t.stayOptions) ? t.stayOptions : []).map((x) => cleanStay(x, Number(t.nights) || 0, Math.max(1, Number(t.rooms) || 1), t.subtitle || "")).filter((x) => x.name);
  if (t.noStay) {
    journey = journey.filter((j) => !gone(j.t) && !/stops & entry/i.test(j.t));
    days = [];
  }
  const selTrIdx = Math.min(Math.max(0, Number(t.selectedTransportIdx) || 0), Math.max(0, transportOptions.length - 1));
  const selStayIdx = Math.min(Math.max(0, Number(t.selectedStayIdx) || 0), Math.max(0, stayOptions.length - 1));
  if (transportOptions[selTrIdx]) {
    amt[1] = transportOptions[selTrIdx].totalFare;
  }
  if (!t.noStay && stayOptions[selStayIdx]) {
    amt[2] = stayOptions[selStayIdx].totalStay;
  }
  const baseSum = amt[0] + amt[1] + amt[2] + amt[3];
  amt[4] = Math.round(baseSum * 0.03);
  return priceTrip({
    ...t,
    title: String(t.title || "Your trip"),
    tips: normTips(t.tips),
    subtitle: String(t.subtitle || ""),
    mode: transportOptions[selTrIdx]?.mode || t.mode || "Buses",
    boardingPoint: transportOptions[selTrIdx]?.boardingPoint || String(t.boardingPoint || ""),
    destDropPoint: transportOptions[selTrIdx]?.destDropPoint || String(t.destDropPoint || ""),
    avgTransit: String(t.avgTransit || "25 min"),
    oneWay: !!t.oneWay,
    transportOptions,
    selectedTransportIdx: selTrIdx,
    stayOptions,
    selectedStayIdx: selStayIdx,
    selectedStayFixed: !t.noStay && !!t.selectedStayFixed,
    breakdown: BK.map((label, i) => ({ label, amount: amt[i] })),
    totalCost: baseSum + amt[4],
    journey,
    returnJourney,
    days,
  });
}

/* ---------- Offline QR code generator: real, scannable QR (byte mode, error-correction L, versions 1-20) ---------- */
const QR_ECC = [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28];
const QR_BLK = [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];
const qrRaw = (v) => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };
const qrCap = (v) => Math.floor(qrRaw(v) / 8) - QR_ECC[v] * QR_BLK[v];
const gfMul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; };
const rsDivisor = (deg) => { const r = new Array(deg).fill(0); r[deg - 1] = 1; let root = 1; for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { r[j] = gfMul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; } root = gfMul(root, 2); } return r; };
const rsRemainder = (data, div) => { const r = div.map(() => 0); for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= gfMul(c, f); }); } return r; };
function qrEncode(text) {
  const bytes = Array.from(new TextEncoder().encode(text)); let ver = 0;
  for (let v = 1; v <= 20; v++) { if (4 + (v < 10 ? 8 : 16) + 8 * bytes.length <= qrCap(v) * 8) { ver = v; break; } }
  if (!ver) throw new Error("QR payload too long");
  const bits = []; const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  const capBits = qrCap(ver) * 8; put(0, Math.min(4, capBits - bits.length)); put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capBits; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = []; for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data.push(b); }
  const nb = QR_BLK[ver]; const el = QR_ECC[ver]; const raw = Math.floor(qrRaw(ver) / 8); const ns = nb - (raw % nb); const sl = Math.floor(raw / nb);
  const div = rsDivisor(el); const blocks = []; let k = 0;
  for (let i = 0; i < nb; i++) { const d = data.slice(k, k + sl - el + (i < ns ? 0 : 1)); k += d.length; const e = rsRemainder(d, div); if (i < ns) d.push(0); blocks.push(d.concat(e)); }
  const all = []; for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== sl - el || j >= ns) all.push(b[i]); });
  const size = ver * 4 + 17; const m = Array.from({ length: size }, () => new Array(size).fill(false)); const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, v) => { m[y][x] = v; fn[y][x] = true; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); const x = cx + dx; const y = cy + dy; if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4); } };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const pos = [];
  if (ver > 1) { const n = Math.floor(ver / 7) + 2; const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2; const rest = []; for (let q = size - 7; rest.length < n - 1; q -= step) rest.unshift(q); pos.push(6, ...rest); }
  for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const bit = (x, i) => ((x >>> i) & 1) !== 0;
  const drawFormat = (mk) => {
    const d = (1 << 3) | mk; let rem = d; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537); const f = ((d << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) set(8, i, bit(f, i)); set(8, 7, bit(f, 6)); set(8, 8, bit(f, 7)); set(7, 8, bit(f, 8)); for (let i = 9; i < 15; i++) set(14 - i, 8, bit(f, i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(f, i)); for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(f, i)); set(8, size - 8, true);
  };
  drawFormat(0);
  if (ver >= 7) { let rem = ver; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25); const vb = (ver << 12) | rem; for (let i = 0; i < 18; i++) { const c = bit(vb, i); const a = size - 11 + (i % 3); const b = Math.floor(i / 3); set(a, b, c); set(b, a, c); } }
  let bi = 0;
  for (let right = size - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) { const x = right - j; const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert; if (!fn[y][x] && bi < all.length * 8) { m[y][x] = ((all[bi >>> 3] >>> (7 - (bi & 7))) & 1) === 1; bi++; } } }
  const mask = (mk) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { if (fn[y][x]) continue; let inv; switch (mk) { case 0: inv = (x + y) % 2 === 0; break; case 1: inv = y % 2 === 0; break; case 2: inv = x % 3 === 0; break; case 3: inv = (x + y) % 3 === 0; break; case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break; case 5: inv = ((x * y) % 2) + ((x * y) % 3) === 0; break; case 6: inv = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break; default: inv = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; } if (inv) m[y][x] = !m[y][x]; } };
  const penalty = () => {
    let p = 0;
    for (let pass = 0; pass < 2; pass++) for (let a = 0; a < size; a++) { let run = 1; for (let b = 1; b < size; b++) { const cur = pass ? m[b][a] : m[a][b]; const prev = pass ? m[b - 1][a] : m[a][b - 1]; if (cur === prev) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) { const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3; }
    let dark = 0; m.forEach((r) => r.forEach((v) => { if (v) dark++; })); return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
  };
  let best = 0; let bestP = Infinity;
  for (let mk = 0; mk < 8; mk++) { drawFormat(mk); mask(mk); const pp = penalty(); mask(mk); if (pp < bestP) { bestP = pp; best = mk; } }
  drawFormat(best); mask(best);
  return { size, m };
}
const qrCache = new Map();
function QrSvg({ value, size = 96 }) {
  const v = String(value ?? ""); let q = qrCache.get(v);
  if (!q) { try { q = qrEncode(v); if (qrCache.size > 40) qrCache.clear(); qrCache.set(v, q); } catch { q = null; } }
  if (q) {
    let d = ""; for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.m[y][x]) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return (
      <svg viewBox={`0 0 ${q.size + 8} ${q.size + 8}`} width={size} height={size} shapeRendering="crispEdges" className="shrink-0 rounded-lg border border-slate-200 bg-white" role="img" aria-label="Journey QR code">
        <rect width={q.size + 8} height={q.size + 8} fill="#ffffff" /><path d={d} fill="#0f172a" />
      </svg>
    );
  }
  const cells = 21; let h = 2166136261;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619);
  const finder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= cells - 7) || (r >= cells - 7 && c < 7);
  const finderBit = (r, c) => { const lr = r < 7 ? r : r >= cells - 7 ? r - (cells - 7) : -1; const lc = c < 7 ? c : c >= cells - 7 ? c - (cells - 7) : -1; return lr === 0 || lr === 6 || lc === 0 || lc === 6 || (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4); };
  const rects = [];
  for (let r = 0; r < cells; r++) for (let c = 0; c < cells; c++) { const on = finder(r, c) ? finderBit(r, c) : (((h ^ (r * 31 + c * 17)) >>> ((r + c) % 16)) & 1) === 1; if (on) rects.push(<rect key={`${r}-${c}`} x={c + 2} y={r + 2} width="1" height="1" fill="#0f172a" />); }
  return (<svg viewBox={`0 0 ${cells + 4} ${cells + 4}`} width={size} height={size} className="shrink-0 rounded-lg border border-slate-200 bg-white" aria-label="Pass QR code"><rect width={cells + 4} height={cells + 4} fill="#ffffff" />{rects}</svg>);
}

/* ---------- Master Journey Pass: sequential legs, compressed QR payload, trip-end rules ---------- */
const LIVE_STATUSES = ["confirmed", "cab_assigned", "rebooked"];
const isLiveBooking = (r) => !!r && LIVE_STATUSES.includes(r.status);
function segmentsOf(j) {
  if (!j) return [];
  const kind = j.kind; const segs = [];
  const hasT = kind === "stay" ? false : kind === "bundle" ? !!j.hasTransport : true;
  const hasS = kind === "stay" ? true : kind === "transport" ? false : kind === "bundle" ? !!j.hasStay : !j.noStay && !!(j.stay || j.stayOptions?.length);
  if (hasT) segs.push({ k: "pickup", label: "Doorstep pickup" }, { k: "transit", label: `${j.mode ? (/^buses$/i.test(j.mode) ? "Bus" : String(j.mode).replace(/s$/, "")) : "Intercity"} transit` });
  if (hasS) segs.push({ k: "stay", label: `Stay${j.stay?.name ? " · " + j.stay.name : ""}` });
  if (kind === "plan" && !j.noStay && j.days?.some((d) => d.stops?.length)) segs.push({ k: "activities", label: "Activities & entry" });
  if (hasT && !j.oneWay && j.returnJourney?.length) segs.push({ k: "return", label: "Return journey" });
  return segs;
}
function tripEnded(r) {
  if (!r) return false; const j = r.itinerary_json || {}; const segs = segmentsOf(j);
  if (["completed", "cancelled"].includes(r.status)) return true;
  if (segs.length && (j.progress?.done || []).filter((k) => segs.some((x) => x.k === k)).length >= segs.length) return true;
  return !!j.endISO && Date.now() > new Date(j.endISO).getTime() + 2 * 864e5;
}
function masterPayload(bcode, j, row) {
  const segs = segmentsOf(j); const done = (j?.progress?.done || []).filter((k) => segs.some((x) => x.k === k));
  const cut = (x, n) => String(x || "").replace(/[|"\\]/g, "").slice(0, n);
  const o = { v: 1, c: bcode, d: cut(j?.destination || j?.subtitle, 24), m: cut(j?.mode, 8), s: segs.map((x) => x.k[0]).join(""), k: done.length, t: Math.round(Number(j?.totalCost) || 0), b: cut(j?.boardingPoint, 32), h: cut(j?.stay?.name, 28), a: (j?.days || []).slice(0, 3).map((d) => cut(d.title, 22)) };
  const rt = obj(obj(obj(row?.itinerary_json).disruption).replacement_ticket); const rt2 = obj(typeof row?.replacement_ticket === "string" ? (() => { try { return JSON.parse(row.replacement_ticket); } catch { return {}; } })() : row?.replacement_ticket);
  const pnrNew = cut(rt2.pnr || rt.pnr, 12); if (row?.status === "rebooked" && pnrNew) { o.r = pnrNew; o.x = 1; }
  const len = (x) => new TextEncoder().encode(`TZ1|${bcode}|${JSON.stringify(x)}`).length;
  for (const key of ["a", "b", "h", "m"]) { if (len(o) <= 400) break; delete o[key]; }
  return `TZ1|${bcode}|${JSON.stringify(o)}`;
}
const vaultOf = (r) => {
  const b = r || {};
  const base = [["Doorstep pickup", b.cab_pdf_url], ["Outbound ticket", b.transit_pdf_url], ["Stay voucher", b.stay_pdf_url], ["Activity pass", b.activity_pdf_url], ["Return ticket", b.return_transit_pdf_url], ["Return drop", b.return_cab_pdf_url]].filter(([, u]) => u).map(([name, url]) => ({ id: `${b.booking_code}-${name}`, name, url, code: b.booking_code, custom: false }));
  const fromSegs = arr(b.managed_segments).filter((x) => x && x.pdf_url).map((x) => ({ id: `${b.booking_code}-${x.id}`, name: String(x.title || "Ticket"), url: x.pdf_url, code: b.booking_code, custom: false }));
  const fromCustom = arr(b.custom_pdfs).map((x, k) => ({ id: `${b.booking_code}-cp${k}`, name: String(obj(x).name || "Ticket"), url: safeUrl(obj(x).url), code: b.booking_code, custom: false })).filter((x) => x.url);
  return [...base, ...fromSegs, ...fromCustom];
};

/* Unified cart: transport + stay become ONE order with itemised lines and a single 3% Tripzy service fee */
function unifyCart(items, fallbackDest = "") {
  const order = { transport: 0, stay: 1 }; const list = [...items].sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));
  const t = list.find((i) => i.kind === "transport"); const sy = list.find((i) => i.kind === "stay"); const first = t || sy || {};
  const taxOf = (i) => Math.max(0, Math.min(Number(i.tax) || 0, Number(i.amount) || 0)); // GST already inside an item's amount
  const base = list.reduce((n, i) => n + (Number(i.amount) || 0) - taxOf(i), 0); const gst = list.reduce((n, i) => n + taxOf(i), 0);
  const fee = Math.round(base * 0.03); // service fee on the pre-tax subtotal only (no tax-on-tax)
  const lines = [...list.map((i) => ({ label: i.label || i.title, amount: (Number(i.amount) || 0) - taxOf(i) })), ...(gst > 0 ? [{ label: "GST (12% on stays)", amount: gst }] : []), { label: "Tripzy service fee (3%)", amount: fee }]; const dest0 = sy?.destination || t?.destination || fallbackDest;
  const starts = list.map((i) => i.startISO).filter(Boolean).sort(); const ends = list.map((i) => i.endISO).filter(Boolean).sort();
  return {
    kind: list.length > 1 ? "bundle" : first.kind, hasTransport: !!t, hasStay: !!sy, noStay: !sy,
    title: list.length > 1 ? `Trip bundle · ${String(dest0).split(",")[0]}` : first.title, subtitle: list.map((i) => i.title).join(" + "),
    destination: dest0, dates: first.dates, travelers: first.travelers, totalCost: lines.reduce((n, b) => n + b.amount, 0), mode: t?.mode, option: t?.option, boardingPoint: t?.boardingPoint || sy?.boardingPoint || "", stay: sy?.stay, oneWay: t ? !!t.oneWay : true,
    breakdown: lines,
    journey: list.flatMap((i) => i.journey || []), returnJourney: t?.returnJourney || [], days: [], startISO: starts[0], endISO: ends[ends.length - 1],
    items: list.map(({ journey, returnJourney, ...r }) => r),
  };
}
/* In-app master scanner: live camera viewfinder (getUserMedia + BarcodeDetector where the browser has it) and a desktop simulate button */
function MasterScanner({ onClose, onDetect, onSimulate, msg, busy, options, value, onPick }) {
  const vref = useRef(null); const [cam, setCam] = useState("starting");
  const detectRef = useRef(onDetect); detectRef.current = onDetect;
  useEffect(() => {
    let stream = null; let timer = null; let alive = true;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setCam("unsupported"); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = vref.current; if (v) { v.srcObject = stream; try { await v.play(); } catch { /* autoplay blocked */ } }
        setCam("live");
        if ("BarcodeDetector" in window) {
          const det = new window.BarcodeDetector({ formats: ["qr_code"] });
          timer = setInterval(async () => { try { const r = await det.detect(vref.current); if (r?.[0]?.rawValue) detectRef.current(r[0].rawValue); } catch { /* frame not ready */ } }, 700);
        }
      } catch { if (alive) setCam("denied"); }
    })();
    return () => { alive = false; if (timer) clearInterval(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/80" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-3xl bg-white p-4" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between"><div className="text-base font-extrabold text-slate-900">Master Scanner</div><button type="button" onClick={onClose} aria-label="Close scanner" className="rounded-full bg-slate-100 p-1.5 text-slate-700"><X size={18} /></button></div>
        {options?.length > 1 && (<select className="mb-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" value={value} onChange={(e) => onPick(e.target.value)}>{options.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}</select>)}
        <div className="relative h-64 min-h-[240px] w-full overflow-hidden rounded-2xl bg-black">
          <video ref={vref} muted playsInline className="absolute inset-0 h-full w-full object-cover" />
          <div className="pointer-events-none absolute inset-8 rounded-2xl border-4 border-white/80" />
          <div className="absolute inset-x-0 bottom-0 bg-black/60 px-3 py-1.5 text-center text-[11px] font-semibold text-white">
            {cam === "starting" ? "Starting camera…" : cam === "live" ? ("BarcodeDetector" in window ? "Point at a Master Journey QR" : "Camera on · this browser cannot decode QR live, use Simulate below") : cam === "denied" ? "Camera permission blocked · use Simulate below" : "No camera available · use Simulate below"}
          </div>
        </div>
        {msg && <p className="mt-2 rounded-xl bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-900">{msg}</p>}
        <button type="button" disabled={busy} onClick={onSimulate} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-800 py-3 font-bold text-white disabled:opacity-60">{busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}Simulate Scan / Verify Next Leg</button>
      </div>
    </div>
  );
}
/* In-app PDF preview: fetched into a blob and shown in an iframe so travelers never leave the app */
function PdfPreview({ doc, onClose }) {
  const [src, setSrc] = useState(""); const [blobbed, setBlobbed] = useState(false);
  useEffect(() => {
    let alive = true; let obj = "";
    (async () => {
      try { const r = await fetch(doc.url); if (!r.ok) throw new Error("HTTP " + r.status); const b = await r.blob(); obj = URL.createObjectURL(new Blob([b], { type: "application/pdf" })); if (alive) { setSrc(obj); setBlobbed(true); } }
      catch { if (alive) { setSrc(doc.url); setBlobbed(false); } }
    })();
    return () => { alive = false; if (obj) URL.revokeObjectURL(obj); };
  }, [doc.url]);
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70" onClick={onClose}>
      <div className="flex max-h-[94vh] w-full max-w-md flex-col rounded-t-3xl bg-white p-4" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between gap-2"><div className="min-w-0 truncate text-base font-extrabold text-slate-900">{doc.name}</div>
          <div className="flex shrink-0 items-center gap-2">{/^https?:\/\//i.test(String(doc.url || "")) && <a href={doc.url} target="_blank" rel="noreferrer" data-testid="pdf-open-tab" className="rounded-full border border-slate-400 px-3 py-1 text-xs font-bold text-slate-700">Open in new tab</a>}{blobbed && <a href={src} download={`${doc.name.replace(/[^\w-]+/g, "_")}.pdf`} className="rounded-full border border-blue-700 px-3 py-1 text-xs font-bold text-blue-800">Save</a>}
            <button type="button" onClick={onClose} aria-label="Close preview" className="rounded-full bg-slate-100 p-1.5 text-slate-700"><X size={18} /></button></div></div>
        <div className="relative h-[70vh] min-h-[320px] w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
          <div className="absolute inset-0 flex items-center justify-center text-slate-500"><Loader2 className="animate-spin" /></div>
          {src && <iframe title={doc.name} src={src} className="absolute inset-0 h-full w-full border-0" />}
        </div>
      </div>
    </div>
  );
}
/* Unified ticket & PDF vault drawer */
function MasterCard({ bcode, j, row, onScan, tracking, compact }) {
  const segs = segmentsOf(j); const done = arr(obj(obj(j).progress).done).filter((k) => segs.some((x) => x.k === k)); const nextSeg = segs.find((x) => !done.includes(x.k)); const ended = tripEnded(row);
  const pct = segs.length ? Math.round((done.length / segs.length) * 100) : 0; const [note, setNote] = useState("");
  const share = async () => {
    const url = `${window.location.origin}${window.location.pathname}?code=${encodeURIComponent(bcode)}`;
    try { if (navigator.share) { await navigator.share({ title: "My Tripzy trip " + bcode, text: "Open my trip on Tripzy", url }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
    setNote((await copyText(url)) ? "Link copied" : "Couldn't copy the link"); setTimeout(() => setNote(""), 2200);
  };
  return (
    <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-blue-900 via-blue-800 to-indigo-900 text-white shadow-xl shadow-blue-900/30">
      <div className="p-4 pb-3">
        <div className="flex items-center justify-between gap-2 text-[10px] font-bold tracking-[0.16em] text-blue-200"><span>TRIPZY · MASTER JOURNEY PASS</span><span className="font-mono text-[11px] tracking-widest text-white">{bcode}</span></div>
        <div className="mt-2 truncate text-lg font-extrabold">{obj(j).title || obj(j).destination || "Your trip"}</div>
        <div className="mt-1 flex items-center justify-between text-xs text-blue-100"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${tracking ? "bg-emerald-400/25 text-emerald-100" : "bg-white/15 text-blue-100"}`}>{tracking ? "Live tracking on" : ended ? "Trip ended · tracking stopped" : "Tracking starts when confirmed"}</span><span>{done.length}/{segs.length} legs verified</span></div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/20"><div role="progressbar" aria-label="Legs verified" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-full rounded-full bg-gradient-to-r from-emerald-300 to-emerald-500 transition-all duration-500" style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="relative h-0"><div className="mx-6 border-t-2 border-dashed border-white/40" /><span className="tz-notch absolute -left-3 -top-3 h-6 w-6 rounded-full" /><span className="tz-notch absolute -right-3 -top-3 h-6 w-6 rounded-full" /></div>
      <div className="p-4 pt-4">
        <div className={compact ? "flex items-center gap-3" : "flex flex-col items-center gap-3"}>
          <div className="shrink-0 rounded-2xl p-2" style={{ background: "#ffffff" }}><QrSvg value={masterPayload(bcode, j, row)} size={compact ? 92 : 192} /></div>
          {compact
            ? <div className="min-w-0 flex-1 text-sm"><div className="text-[11px] font-bold text-blue-200">{ended ? "ALL DONE" : "NEXT LEG"}</div><div className="truncate font-extrabold">{nextSeg ? nextSeg.label : "Every leg verified"}</div></div>
            : <p className="text-center text-[11px] text-blue-200">One QR for the whole trip. Show it at pickup, boarding, check-in and entry. Each scan checks off the next leg.</p>}
        </div>
        {!compact && (
          <ol className="mt-3 space-y-1.5">
            {segs.map((x, i) => { const ok = done.includes(x.k); const cur = !!nextSeg && x.k === nextSeg.k && !ended; return (
              <li key={x.k} className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-sm ${ok ? "bg-emerald-400/20 text-emerald-100" : cur ? "bg-amber-300/25 font-bold text-white" : "bg-white/10 text-blue-100"}`}>
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${ok ? "bg-emerald-400 text-emerald-950" : cur ? "bg-amber-300 text-amber-950" : "bg-white/25 text-white"}`}>{ok ? "✓" : i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{x.label}</span><span className="text-[11px] font-bold">{ok ? "Verified" : cur ? "Next" : "Pending"}</span></li>); })}
          </ol>)}
        <div className="mt-3 flex gap-2">
          {onScan && <button type="button" onClick={onScan} className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3 font-bold" style={{ background: "#ffffff", color: "#1e3a8a" }}><ScanLine size={18} />Scan Pass</button>}
          <button type="button" onClick={share} className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/15 py-3 font-bold text-white"><Share2 size={18} />Share Link</button>
        </div>
        {note && <p role="status" className="mt-2 text-center text-xs font-bold text-emerald-200">{note}</p>}
      </div>
    </div>
  );
}
function VaultDrawer({ docs, open, setOpen, onOpen, onUpload, title = "Ticket & PDF Vault" }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between text-left"><span className="font-extrabold text-slate-900">{title} ({docs.length})</span><ChevronRight size={18} className={`text-slate-500 transition ${open ? "rotate-90" : ""}`} /></button>
      {open && (
        <div className="mt-2 space-y-2">
          {!docs.length && <p className="text-xs text-slate-500">Tickets issued by Tripzy appear here once your booking is confirmed. You can also add your own PDFs.</p>}
          {docs.map((d) => (
            <button key={d.id} type="button" onClick={() => onOpen(d)} className="flex w-full items-center gap-3 rounded-xl bg-blue-50 px-3 py-2.5 text-left"><Ticket size={18} className="shrink-0 text-blue-800" /><span className="min-w-0 flex-1 truncate text-sm font-bold text-blue-900">{d.name}{d.code ? <span className="font-medium text-slate-500"> · {d.code}</span> : null}</span><span className="shrink-0 text-xs font-bold text-blue-800">Preview</span></button>
          ))}
          <label className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border-2 border-dashed border-blue-300 py-2.5 text-sm font-bold text-blue-800">+ Upload Custom Ticket PDF
            <input type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = ""; }} /></label>
        </div>
      )}
    </div>
  );
}

function sampleStays(city) {
  return [["Grand Hotel", "City Centre", "Hotel", 4.4, 1820, 4200, ["4+ Stars", "Pool"]], ["Heritage Homestay", "Old Town", "Homestay", 4.6, 410, 2400, ["4+ Stars"]],
    ["Backpackers Hostel", "Station Road", "Hostel", 4.1, 960, 650, ["Budget"]], ["Seaview Residency", "Beach Road", "Hotel", 4.3, 1330, 3600, ["4+ Stars", "Beachfront", "Pool"]],
    ["Student Stay Dorm", "University Area", "Hostel", 3.9, 520, 450, ["Budget"]], ["Lakeside Villa", "Outskirts", "Homestay", 4.7, 280, 5200, ["4+ Stars", "Pool"]],
  ].map(([n, area, type, rating, reviews, price, tags]) => ({ name: `${city} ${n}`, area, type, rating, reviews, price, tags, about: `A ${type.toLowerCase()} in ${area}, ${city}.` }));
}
function sampleTransport(mode, from, to) {
  const T = {
    Flights: [["Morning Jet", "TZ-512", "06:15 AM", "07:50 AM", "1h 35m", 4900, "Economy"], ["Daylight Express", "TZ-807", "09:40 AM", "11:20 AM", "1h 40m", 5600, "Economy"], ["Afternoon Air", "TZ-311", "01:05 PM", "02:40 PM", "1h 35m", 4300, "Economy"], ["Evening Flyer", "TZ-823", "07:30 PM", "09:10 PM", "1h 40m", 4700, "Economy"]],
    Trains: [["Overnight Express", "12627", "09:30 PM", "06:10 AM", "8h 40m", 780, "Sleeper"], ["Day Intercity", "12610", "06:00 AM", "01:30 PM", "7h 30m", 520, "2S / CC"], ["Superfast Rail", "22692", "10:15 PM", "07:45 AM", "9h 30m", 1150, "3A"]],
    Buses: [["Club Class Sleeper", "", "09:30 PM", "06:00 AM", "8h 30m", 1100, "AC Sleeper"], ["Multi-Axle Volvo", "", "08:45 PM", "05:30 AM", "8h 45m", 950, "AC Sleeper"], ["Express Sleeper", "", "10:00 PM", "06:45 AM", "8h 45m", 850, "Non-AC Sleeper"], ["Prime Seater", "", "09:15 PM", "05:45 AM", "8h 30m", 700, "AC Seater"]],
    Cabs: [["Hatchback (Swift / WagonR)", "", "On demand", "On demand", "Door to door", 2800, "4 seats"], ["Sedan (Dzire / Etios)", "", "On demand", "On demand", "Door to door", 3400, "4 seats"], ["SUV (Ertiga / Innova)", "", "On demand", "On demand", "Door to door", 4800, "6-7 seats"]],
  }[mode];
  const place = { Flights: "Airport", Trains: "Railway Station", Buses: "Bus Stand", Cabs: "doorstep" }[mode];
  return T.map(([name, number, dep, arr, duration, fare, cls]) => ({ name, number, operator: name, dep, arr, duration, fare, cls, boardingPoint: `${from} ${place}` }));
}

/* ---------- Helpers ---------- */
const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");
const LS_KEY = "tripzy_booking_code";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dlabel = (d) => `${d.getDate()} ${MON[d.getMonth()]}`;

/* All Gemini calls go through POST /api/plan (GEMINI_API_KEY lives on the server, never in the browser). Real server errors keep their message and status. */
let LAST_AI_MODEL = ""; /* which Gemini model produced the latest live answer (shown as a small tag) */
async function gemini(contents, { json = false, purpose = "planner" } = {}) {
  try {
    const r = await api.generate({ purpose, contents, json });
    LAST_AI_MODEL = r.model || LAST_AI_MODEL;
    return r.text;
  } catch (e) {
    if (isPending(e)) throw new HttpErr(e.message || "AI planner is not connected on the server", 501);
    if (e instanceof ApiError) throw new HttpErr(e.message, e.status);
    throw e;
  }
}

const getPosition = () => new Promise((res, rej) => {
  if (!navigator.geolocation) return rej(new Error("none"));
  navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), rej, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
});

/* ---------- OpenStreetMap: directions links, Nominatim geocoding, OSRM road legs (free, no API key) ---------- */
const osmPin = (lat, lng, z = 17) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=${z}/${lat}/${lng}`;
const osmEmbed = ({ lat, lng }, d = 0.02) => `https://www.openstreetmap.org/export/embed.html?bbox=${(lng - d).toFixed(5)}%2C${(lat - d * 0.6).toFixed(5)}%2C${(lng + d).toFixed(5)}%2C${(lat + d * 0.6).toFixed(5)}&layer=mapnik&marker=${lat}%2C${lng}`;
/* Reusable OpenStreetMap embed: never blank or collapsed. Regional map while the exact spot is unknown, marker view once coordinates resolve, plus an always-visible external link */
const REGION_EMBED = "https://www.openstreetmap.org/export/embed.html?bbox=77.55,12.90,77.65,13.05&layer=mapnik";
const regionEmbed = (c) => (c && Number.isFinite(c.lat) && Number.isFinite(c.lng) ? `https://www.openstreetmap.org/export/embed.html?bbox=${(c.lng - 0.15).toFixed(4)},${(c.lat - 0.1).toFixed(4)},${(c.lng + 0.15).toFixed(4)},${(c.lat + 0.1).toFixed(4)}&layer=mapnik` : REGION_EMBED);
const fitEmbed = (pts) => { const la = pts.map((p) => p.lat); const lo = pts.map((p) => p.lng); const pad = 0.15; const w = Math.max(...lo) - Math.min(...lo); const h = Math.max(...la) - Math.min(...la); return `https://www.openstreetmap.org/export/embed.html?bbox=${(Math.min(...lo) - w * pad - 0.02).toFixed(4)},${(Math.min(...la) - h * pad - 0.02).toFixed(4)},${(Math.max(...lo) + w * pad + 0.02).toFixed(4)},${(Math.max(...la) + h * pad + 0.02).toFixed(4)}&layer=mapnik`; };
/* Loads by itself on mount: regional map first, then the exact marker (or a fitted view of several points) as soon as coordinates are known. No external links. */
function MapEmbed({ coords = null, query = "", region = null, fit = null, title = "Map", cls = "h-72" }) {
  const [auto, setAuto] = useState(undefined); // undefined = looking up, null = not found
  useEffect(() => {
    if (coords || !query) return undefined; let alive = true; setAuto(undefined);
    geoCode(query).then((c) => { if (alive) setAuto(c || null); }).catch(() => { if (alive) setAuto(null); });
    return () => { alive = false; };
  }, [query, !!coords]);
  const c = coords || auto || null; const looking = !c && !!query && auto === undefined;
  const src = fit && fit.length >= 2 ? fitEmbed(fit) : c ? osmEmbed(c) : regionEmbed(region);
  const [loaded, setLoaded] = useState("");
  return (
    <div className={`relative min-h-[280px] w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 ${cls}`}>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-slate-500"><MapPin size={28} /><span className="text-xs font-semibold">OpenStreetMap</span></div>
      <iframe key={src} title={title} src={src} onLoad={() => setLoaded(src)} className="absolute inset-x-0 top-0 w-full border-0" style={{ height: "calc(100% + 34px)" }} />
      <a data-testid="osm-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="absolute bottom-1 left-1 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">© OpenStreetMap contributors</a>
      {looking || loaded !== src ? (
        <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-bold text-slate-800 shadow"><Loader2 size={12} className="animate-spin text-blue-700" />{looking ? "Locating exact spot…" : "Loading map…"}</span>
      ) : null}
    </div>
  );
}

const COORD_RE = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;
/* Reads coordinates out of "lat, lng", OpenStreetMap pin links (mlat/mlon) and older ?q=lat,lng links */
function parseLatLng(str) {
  const t = String(str || "");
  const m = t.match(/[?&]mlat=(-?\d+(?:\.\d+)?)&mlon=(-?\d+(?:\.\d+)?)/) || t.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/) || t.match(COORD_RE);
  if (!m) return null; const lat = Number(m[1]); const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
const geoCache = new Map(); let geoChain = Promise.resolve();
/* Nominatim forward geocoding, serialised at 1 request/second as the usage policy asks, cached for the session */
function geoCode(q0) {
  if (COORD_RE.test(String(q0 || ""))) return Promise.resolve(parseLatLng(q0));
  const q = String(q0 || "").replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  if (q.length < 3) return Promise.resolve(null); /* never look up one or two typed letters */
  if (geoCache.has(q)) return Promise.resolve(geoCache.get(q));
  const run = async () => {
    if (geoCache.has(q)) return geoCache.get(q);
    const tries = [q, q.split(",").slice(-2).join(",").trim()].filter((x, i, a) => x && a.indexOf(x) === i);
    for (const t of tries) {
      await new Promise((r) => setTimeout(r, 1100));
      try {
        const r = await (await fetchRetry(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(t)}`, {}, { tries: 2, base: 700, retryOn: [429, 502, 503, 504] })).json();
        if (r?.[0]) { const v = { lat: Number(r[0].lat), lng: Number(r[0].lon) }; geoCache.set(q, v); return v; }
      } catch { /* try the next form */ }
    }
    geoCache.set(q, null); return null;
  };
  const p = geoChain.then(run, run); geoChain = p.catch(() => null); return p;
}
let routesDown = false; /* set once /api/routes reports "not configured", so we stop asking for this session */
/* OSRM public demo server: road distance & time between two points */
async function osrmLeg(a, b) {
  /* Primary: our own /api/routes (Geoapify, GEOAPIFY_API_KEY on the server). If it is not configured or fails, fall back to the public OSRM demo server (still real road data). */
  if (!routesDown) try { const r = await api.routes({ from: { lat: a.lat, lng: a.lng }, to: { lat: b.lat, lng: b.lng }, mode: "drive" }); if (r?.route?.distance_km > 0) return { km: r.route.distance_km, mins: r.route.duration_min }; } catch (e) { if (isPending(e)) routesDown = true; else console.warn("Tripzy: /api/routes failed, using OSRM:", e?.message); }
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await (await fetchRetry(`https://router.project-osrm.org/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false&steps=false`, { signal: ctrl.signal }, { tries: 2, base: 700, retryOn: [429, 502, 503, 504] })).json();
    if (r.code !== "Ok" || !r.routes?.[0]) throw new Error("no route");
    return { km: r.routes[0].distance / 1000, mins: r.routes[0].duration / 60 };
  } finally { clearTimeout(t); }
}
const fmtLeg = (l) => (l ? `${l.km >= 10 ? Math.round(l.km) : l.km.toFixed(1)} km · ${l.mins >= 60 ? `${Math.floor(l.mins / 60)}h ${Math.round(l.mins % 60)}m` : `${Math.max(1, Math.round(l.mins))} min`} by road` : "");

/* ---------- Hybrid hotel data: SerpApi (Google Hotels, live INR rates) first, Gemini AI as automatic fallback ---------- */
const serp = { until: 0, why: "" };
const TRIAL_PILL = "Curated trial rates · Exact rate confirmed before payment";
const hotelCache = new Map();
const istTomorrowIso = () => new Date(Date.now() + 5.5 * 36e5 + 864e5).toISOString().slice(0, 10);
const isoDay = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
async function serpHotels({ dest, ci, nights, pax, pageToken, student }) {
  const tomorrow = new Date(Date.now() + 864e5); tomorrow.setHours(0, 0, 0, 0);
  const start = ci && new Date(ci) > tomorrow ? new Date(ci) : tomorrow; // Google Hotels only prices future dates
  const end = new Date(start.getTime() + Math.max(1, nights) * 864e5);
  const short = String(dest).split(",")[0].trim();
  const params = new URLSearchParams({ engine: "google_hotels", q: student ? `Hostels and budget stays in ${short}, India` : `Hotels in ${short}, India`, check_in_date: isoDay(start), check_out_date: isoDay(end), adults: String(Math.min(2, Math.max(1, pax))), currency: "INR", gl: "in", hl: "en", api_key: SERPAPI_KEY });
  if (student) params.set("sort_by", "3"); // lowest price first
  if (pageToken) params.set("next_page_token", pageToken);
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 15000);
  let r;
  try { r = await fetchRetry(`https://serpapi.com/search.json?${params}`, { signal: ctrl.signal }, { tries: 2, base: 700, retryOn: [500, 502, 503, 504] }); }
  catch (e) { serp.until = Date.now() + 10 * 60e3; serp.why = "SerpApi unreachable"; throw e; }
  finally { clearTimeout(timer); }
  let d = null; try { d = await r.json(); } catch { /* not JSON */ }
  if (!r.ok || !d || d.error) {
    const msg = String(d?.error || `SerpApi HTTP ${r.status}`);
    if (r.status >= 500) { serp.until = Date.now() + 2 * 60e3; serp.why = `SerpApi busy (HTTP ${r.status})`; throw new HttpErr(serp.why, r.status); }
    if ([401, 403, 429].includes(r.status) || /limit|run out|exceed|invalid|plan|quota|searches/i.test(msg)) { serp.until = Date.now() + 6 * 3600e3; serp.why = msg; }
    throw new Error(msg);
  }
  const nn = Math.max(1, nights);
  const list = (Array.isArray(d.properties) ? d.properties : []).map((p) => {
    const pn = Math.round(Number(p.rate_per_night?.extracted_lowest) || (p.total_rate?.extracted_lowest ? Number(p.total_rate.extracted_lowest) / nn : 0));
    const label = `${p.type || ""} ${p.name || ""}`;
    const photos = (p.images || []).map((i) => i?.original_image || i?.thumbnail).filter(Boolean);
    return {
      name: String(p.name || "").trim(), area: p.nearby_places?.[0]?.name ? `Near ${p.nearby_places[0].name}` : short,
      type: /hostel|dorm/i.test(label) ? "Hostel" : /resort/i.test(label) ? "Resort" : /homestay|guest\s?house|bed and breakfast|villa|apartment|cottage/i.test(label) ? "Homestay" : "Hotel",
      stars: Number(p.extracted_hotel_class) || parseInt(p.hotel_class, 10) || 0, rating: Number(p.overall_rating) || 4, perNight: pn,
      roomType: /vacation/i.test(p.type || "") ? "Entire Property" : "Standard Room", amenities: (p.amenities || []).slice(0, 6),
      note: `Live rate from Google Hotels${p.reviews ? ` · ${Number(p.reviews).toLocaleString("en-IN")} reviews` : ""}`, photos, reviews: p.reviews, source: "serpapi",
    };
  }).filter((x) => x.name && x.perNight > 0);
  if (!list.length || (list.length < 3 && !pageToken)) throw new Error("SerpApi returned too few priced hotels");
  return { list, next: d.serpapi_pagination?.next_page_token || "" };
}
async function geminiHotels({ dest, nights, rooms, maxPN = 0, exclude = [], student = false }) {
  const short = String(dest).split(",")[0].trim();
  const raw = await gemini([{ role: "user", parts: [{ text: `List ${exclude.length ? 6 : 10} real, currently operating places to stay in ${dest}, India (hotels, resorts, homestays, cottages, hostels) with their real property names and real neighbourhoods. ${exclude.length ? `Do NOT repeat: ${exclude.join("; ")}. ` : ""}Never invent generic names such as City Comfort Inn. ${student ? "The traveler is a college student on a tight budget: prioritise backpacker hostels, dorms, university or guest houses and affordable homestays, and avoid anything above ₹2,500 per night. " : ""}Prices are realistic INR per room per night (one room per 2 travelers); mix budget to premium${maxPN ? `, with at least 3 priced at or below ₹${maxPN} per night` : ""}. Return ONLY a JSON array: [{"name":string,"area":string,"type":"Hotel"|"Resort"|"Homestay"|"Cottage"|"Hostel","stars":number (1-5),"rating":number (3.5-4.9),"reviews":number,"perNight":number,"roomType":string,"amenities":string[] (3-5),"note":string}]` }] }], { json: true });
  const arr = JSON.parse(raw.replace(/```json|```/g, "").trim());
  const seen = new Set(exclude.map((x) => x.toLowerCase()));
  const list = (Array.isArray(arr) ? arr : []).map((x) => cleanStay({ ...x, source: "gemini" }, nights, rooms, short)).filter((x) => x.name && x.perNight > 0 && !seen.has(x.name.toLowerCase()));
  if (list.length < (exclude.length ? 1 : 3)) throw new Error("Gemini returned too few hotels");
  return list;
}
/* Never throws: SerpApi -> Gemini -> built-in list, so the stay screens always render */
async function fetchHotels({ dest, ci, nights, pax, rooms, maxPN = 0, exclude = [], pageToken = "", student = false }) {
  const short = String(dest).split(",")[0].trim(); const key = `${short}|${isoDay(ci || new Date())}|${nights}|${pax}|${pageToken}|${exclude.length}|${student ? "s" : ""}`;
  const hit = hotelCache.get(key); if (hit && Date.now() - hit.at < 30 * 60e3) return hit.v;
  const seen = new Set(exclude.map((x) => x.toLowerCase())); let out = null; let liveNote = null;
  /* 1) Hotelbeds through /api/hotels/search (HOTELBEDS_* + GEOAPIFY_API_KEY live on the server). Real errors are reported, never hidden. */
  if (!exclude.length) {
    try {
      const tmr = istTomorrowIso(); const inD = isoDay(ci || new Date()); const checkin = inD < tmr ? tmr : inD;
      const nn = Math.max(1, Math.round(nights) || 1); const checkout = new Date(Date.parse(`${checkin}T00:00:00Z`) + nn * 864e5).toISOString().slice(0, 10);
      const rr = Math.max(1, Math.min(Number(rooms) || 1, Number(pax) || 1));
      const r = await api.hotelsSearch({ destination: String(dest), checkin, checkout, adults: Math.max(1, Math.min(20, Number(pax) || 1)), rooms: rr });
      const list = (r.offers || []).filter((o) => o.rates?.length).map((o) => {
        const rate = o.rates[0];
        return cleanStay({ name: o.name, area: o.area || short, type: "Hotel", stars: o.stars, rating: o.rating || 0, perNight: Math.round(rate.total / nn / rr), liveTotal: rate.total, roomType: rate.room_name, amenities: [rate.board].filter(Boolean),
          photos: (o.photos || []).map((p) => p.url), photoObjs: o.photos || [], lat: o.coords?.lat, lng: o.coords?.lng, panorama: o.is_360_verified ? o.panorama_url : undefined, note: `Live rate from Hotelbeds · ${rate.board}`, source: "hotelbeds", rateKey: rate.rate_key, hotelCode: o.hotel_code }, nights, rooms, short);
      }).filter((x) => x.name && x.perNight > 0 && !seen.has(x.name.toLowerCase()));
      if (list.length) out = { list, source: "hotelbeds", next: "" };
      else liveNote = { kind: "info", text: `Hotelbeds has no available rooms near ${short} for these dates. Showing other sources below.` };
    } catch (e) {
      liveNote = isPending(e) ? { kind: "pending", text: `Live Hotelbeds search isn't connected on the server yet (${e.message}). Showing estimates below.` } : { kind: "trial", text: TRIAL_PILL }; /* any live-search failure (403 quota, 502, network) is shown as a calm trial-rates pill, never a red error */
    }
  }
  if (!out && SERPAPI_KEY && Date.now() >= serp.until && (!exclude.length || pageToken)) {
    try {
      const r = await serpHotels({ dest, ci, nights, pax, pageToken, student });
      const list = r.list.map((x) => cleanStay(x, nights, rooms, short)).filter((x) => !seen.has(x.name.toLowerCase()));
      if (!list.length) throw new Error("no new hotels");
      out = { list, source: "serpapi", next: r.next };
    } catch (e) { console.warn("Tripzy: SerpApi unavailable, falling back to Gemini:", e?.message); }
  }
  if (!out) {
    try { out = { list: await geminiHotels({ dest, nights, rooms, maxPN, exclude, student }), source: "gemini", next: "" }; }
    catch (e) { console.warn("Tripzy: Gemini hotels unavailable, using built-in list:", e?.message); out = { list: makeStays(short, nights, rooms, 1, maxPN, student).map((x) => ({ ...x, source: "offline" })).filter((x) => !seen.has(x.name.toLowerCase())), source: "offline", next: "" }; }
  }
  if (liveNote) out = { ...out, liveNote };
  if (out.source !== "offline" && !(liveNote && (liveNote.kind === "error" || liveNote.kind === "trial"))) hotelCache.set(key, { at: Date.now(), v: out });
  return out;
}

/* Street-level reverse geocoding so "Starting from" captures house/road/locality/city/PIN for exact pickup */
async function reverseGeocode({ lat, lng }) {
  try {
    const r = await fetchRetry(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`, {}, { tries: 2, base: 700, retryOn: [429, 502, 503, 504] });
    const d = await r.json();
    const a = d.address || {};
    const street = [a.house_number, a.building, a.road || a.pedestrian || a.residential].filter(Boolean).join(" ");
    const area = a.neighbourhood || a.suburb || a.quarter || a.city_district || a.town || a.village;
    const city = a.city || a.state_district || a.county;
    const pin = a.postcode;
    const parts = [street, area, city, a.state, pin].filter(Boolean).filter((p, i, arr) => arr.indexOf(p) === i);
    if (parts.length >= 2) return parts.join(", ");
    if (d.display_name) return d.display_name.split(",").slice(0, 4).join(",").trim();
  } catch (e) { /* fall through */ }
  try {
    const d = await (await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`)).json();
    const parts = [d.locality, d.city, d.principalSubdivision, d.postcode].filter(Boolean).filter((p, i, a) => a.indexOf(p) === i);
    if (parts.length) return parts.join(", ");
  } catch (e) { /* fall through */ }
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

const NO_STAY_RE = /\b(?:no|without)\s+(?:hotel|room|stay|lodging|accommodation)s?\b|\bstay(?:ing)?\s+at\s+home\b|\bown\s+(?:stay|place|room|accommodation)\b|\bgoing\s+home\b|\bhome\s+trip\b/i;
const ONE_WAY_RE = /\b(?:no|don'?t\s+want|without|skip|exclude)\s+(?:return|back)\b|\bone[\s-]?way\b|\bonly\s+(?:going|outbound)\b/i;
const LONG_RE = /delhi|uttar pradesh|\bup\b|lucknow|varanasi|kanpur|agra|noida|bihar|patna|gaya|rajasthan|jaipur|udaipur|jodhpur|assam|guwahati|kolkata|west bengal|odisha|bhubaneswar|punjab|amritsar|chandigarh|manali|kasol|shimla|rishikesh|haridwar|dehradun|kashmir|srinagar|ladakh|gujarat|ahmedabad|jharkhand|ranchi|madhya pradesh|bhopal|indore|haryana/i;

/* Multi-mode fallback generator: offers Train, Bus, Flight, and Cab options within budget */

/* ---------- Budget-aware planning helpers ---------- */
const BRAND_RE = /\b(?:IRCTC|Red\s?Bus|KSRTC|APSRTC|TSRTC|VRL|SRS|IndiGo|Air\s?India(?:\s?Express)?|Akasa(?:\s?Air)?|SpiceJet|Vistara|Uber|Ola|Rapido|Make\s?My\s?Trip|Goibibo|Airavat|ixigo|Cleartrip|Yatra)\b/gi;
const scrub = (x) => String(x ?? "").replace(BRAND_RE, "Express").replace(/\b(Express)(\s+Express)+\b/gi, "Express").replace(/\s{2,}/g, " ").trim();
const MODE_PREF = [
  ["Flights", /\b(?:flight|flights|fly|flying|plane|airplane)\b/i],
  ["Trains", /\b(?:train|trains|rail|railway|rajdhani|vande\s?bharat)\b/i],
  ["Cabs", /\b(?:cab|cabs|taxi|private\s+car|self[\s-]?drive)\b/i],
  ["Buses", /\b(?:bus|buses|volvo|sleeper\s+bus)\b/i],
];
const preferredMode = (wish) => {
  const w = String(wish || "");
  const hit = MODE_PREF.map(([m, re]) => [m, w.search(re)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1])[0];
  return hit ? hit[0] : null;
};
const MODE_PLACE = { Flights: "Airport", Trains: "Railway Station", Buses: "Bus Stand", Cabs: "Doorstep" };

/* Recompute doorstep transfer, stay, activities, 3% Tripzy service fee and total from the current selections */
function priceTrip(t) {
  const bd = (t.breakdown || []).map((b) => ({ ...b, amount: Number(b.amount) || 0 }));
  while (bd.length < 5) bd.push({ label: BK[bd.length], amount: 0 });
  const tr = t.transportOptions?.[t.selectedTransportIdx || 0];
  const st = t.stayOptions?.[t.selectedStayIdx || 0];
  if (tr) bd[1].amount = tr.totalFare;
  if (t.transfer && tr) bd[0].amount = tr.mode === "Cabs" ? 0 : t.transfer.hop * (t.oneWay ? 2 : 4); // 2 local hops one-way (home→boarding, drop→stay), 4 round-trip
  if (t.noStay) { bd[2].amount = 0; bd[3].amount = 0; } else if (st) bd[2].amount = st.totalStay;
  bd.forEach((b) => { b.amount = Math.max(0, Math.round(Number(b.amount) || 0)); });
  const base = bd[0].amount + bd[1].amount + bd[2].amount + bd[3].amount;
  bd[4].amount = Math.round(base * 0.03);
  return { ...t, breakdown: bd, totalCost: bd.reduce((sum, item) => sum + item.amount, 0) };
}

/* Door-to-door legs for the chosen transport option (outbound + return) */
function legsFor(opt, c) {
  const cab = opt.mode === "Cabs"; const first = (x) => String(x || "").split(",")[0];
  const out = cab ? [
    { t: `Private Cab Pickup · ${c.city}`, s: `Door-to-door ${opt.name} from ${c.pickup} · no separate transfer needed` },
    { t: `${opt.name} to ${c.short}`, s: `${opt.cls} (${opt.duration})` },
    { t: c.noStay ? `Arrival & Home Drop in ${c.short}` : `Arrival in ${c.short}`, s: `Cab drops you directly at ${c.noStay ? c.dest : "your stay"}` },
  ] : [
    { t: `Doorstep Pickup · ${c.city}`, s: `${c.label} from ${c.pickup} to ${first(opt.boardingPoint)} · ${inr(c.hop)}` },
    { t: `${opt.name} to ${c.short}`, s: `Boards at ${opt.boardingPoint} · ${opt.cls} (${opt.duration})` },
    { t: c.noStay ? `Arrival & Home Drop in ${c.short}` : `Arrival Transfer in ${c.short}`, s: (c.noStay ? `${c.label} from ${opt.destDropPoint} directly to ${c.dest}` : `${c.label} from ${opt.destDropPoint} to your selected stay`) + ` · ${inr(c.hop)}` },
  ];
  const ret = c.oneWay ? [] : cab ? [
    { t: `Return Cab Pickup from ${c.short}`, s: "Cab collects you for the drive home" },
    { t: `Return ${opt.name} to ${c.city}`, s: `${opt.cls} (${opt.duration})` },
    { t: `Doorstep Drop in ${c.city}`, s: "Cab drops you at your door" },
  ] : [
    { t: `Return Pickup from ${c.short}`, s: `${c.label} from your stay/drop to ${opt.destDropPoint} · ${inr(c.hop)}` },
    { t: `Return ${opt.name} to ${c.city}`, s: `Boards at ${opt.destDropPoint} · ${opt.cls}` },
    { t: `Doorstep Drop in ${c.city}`, s: `${c.label} from ${first(opt.boardingPoint)} to your home · ${inr(c.hop)}` },
  ];
  return { out, ret };
}
const legCtxOf = (t, pickup, dest) => ({
  pickup, dest, city: String(pickup || "Home").split(",")[0], short: String(t.subtitle || dest || "your destination").split(",")[0] || "your destination",
  oneWay: !!t.oneWay, noStay: !!t.noStay, hop: t.transfer?.hop || 0, label: t.transfer?.label || "Auto / Metro Feeder",
});
/* Rewrite the intercity legs of journey / returnJourney for the selected transport */
function withLegs(t, pickup, dest) {
  const opt = t.transportOptions?.[t.selectedTransportIdx || 0]; if (!opt) return t;
  const { out, ret } = legsFor(opt, legCtxOf(t, pickup, dest));
  const j = t.journey || [];
  const journey = j.length >= 3 ? [...out, ...j.slice(3)] : [...out, ...j.slice(out.length)];
  return { ...t, mode: opt.mode, boardingPoint: opt.boardingPoint, destDropPoint: opt.destDropPoint, journey, returnJourney: t.oneWay ? [] : ret };
}

const STUDENT_RE = /\b(student|students|college|backpack(?:er|ers|ing)?|hostel|dorm)\b/i;
const kmBetween = (a, b) => { const R = 6371; const r = (x) => (x * Math.PI) / 180; const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const BENGALURU = { lat: 12.9716, lng: 77.5946 };
/* Starting fare from the traveller's location (GPS, or Bengaluru until GPS locks), by each spot's primary mode. */
function realStartingFare(spot, roadKm) {
  const km = Math.max(0, Number(roadKm) || 0); const mode = spot.mode;
  let fare;
  if (mode === "Trains") fare = Math.max(85, Math.round((km * 0.95) / 10) * 10);
  else if (mode === "Buses") fare = Math.max(210, Math.round((km * (spot.ghat ? 3.2 : 1.65)) / 10) * 10);
  else if (mode === "Flights") fare = Math.max(3200, Math.round((2200 + km * 2.1) / 100) * 100);
  else fare = Math.max(900, Math.round((km * 18) / 50) * 50);
  return { mode, fare, label: `${String(mode).toUpperCase()} FROM ₹${fare.toLocaleString("en-IN")}` };
}
const roadKmTo = (from, spot) => Math.round(kmBetween(from, { lat: spot.lat, lng: spot.lng }) * 1.28);
/* Make AI output respect the traveler's Total Budget: drop options that cannot fit, pick sensible defaults, trim activities */
function fitToBudget(t0, ctx) {
  const B = Number(ctx.budget) || 0; const { pax, nights, fb } = ctx; const rooms = Math.ceil(pax / 2);
  let t = priceTrip(t0); const notes = [];
  if (t.days?.length && !t.noStay) {
    const sum = t.days.reduce((n, d) => n + d.stops.reduce((m, x) => m + (x.cost || 0), 0), 0);
    t = priceTrip({ ...t, breakdown: t.breakdown.map((b, i) => (i === 3 ? { ...b, amount: sum } : b)) });
  }
  if (!B) {
    const pref0 = preferredMode(ctx.wish); const i0 = pref0 ? t.transportOptions.findIndex((o) => o.mode === pref0) : -1;
    const i1 = i0 >= 0 ? i0 : (ctx.km || ctx.student) ? bestModeIdx(t.transportOptions, { km: ctx.km, student: ctx.student }) : -1;
    if (i1 >= 0) t = priceTrip({ ...t, selectedTransportIdx: i1 });
    if (!t.noStay && t.stayOptions?.length) { const sorted = [...t.stayOptions].sort((a, b) => a.perNight - b.perNight); const si = pickStay(sorted, Infinity, ctx.student); t = { ...t, stayOptions: sorted, selectedStayIdx: si, selectedStayFixed: false, stay: { name: sorted[si].name, area: sorted[si].area, type: sorted[si].type, perNight: sorted[si].perNight, roomType: sorted[si].roomType } }; }
    return withLegs(priceTrip(t), ctx.pickup, ctx.dest);
  }
  const cheapStay = (t.stayOptions || []).reduce((bi, x, i, a) => (x.totalStay < a[bi].totalStay ? i : bi), 0);
  const total = (x, ti, si) => priceTrip({ ...x, selectedTransportIdx: ti, selectedStayIdx: si }).totalCost;
  const aiFirst = t.transportOptions[0];
  let fit = t.transportOptions.filter((_, i) => total(t, i, cheapStay) <= B);
  if (fit.length < 2 && fb?.transportOptions) {
    const have = new Set(fit.map((o) => o.mode));
    fb.transportOptions.forEach((o) => { if (!have.has(o.mode) && total({ ...t, transportOptions: [o] }, 0, cheapStay) <= B) { fit.push(o); have.add(o.mode); } });
  }
  if (!fit.length) fit = [...t.transportOptions].sort((a, b) => a.totalFare - b.totalFare).slice(0, 2);
  fit = fit.sort((a, b) => a.totalFare - b.totalFare).slice(0, 4);
  const pref = preferredMode(ctx.wish);
  if (pref && !fit.some((o) => o.mode === pref)) notes.push(`${pref} don't fit your ${inr(B)} budget for ${pax} traveler${pax > 1 ? "s" : ""}, so these are the best within-budget options.`);
  const aiIdx = fit.indexOf(aiFirst);
  const prefIdx = pref ? fit.findIndex((o) => o.mode === pref) : -1;
  const ruleIdx = bestModeIdx(fit, { km: ctx.km, student: ctx.student, budget: B });
  const ti = prefIdx >= 0 ? prefIdx : (ctx.km || ctx.student) ? ruleIdx : aiIdx >= 0 ? aiIdx : ruleIdx;
  t = { ...t, transportOptions: fit, selectedTransportIdx: ti };
  if (!t.noStay) {
    const cur = priceTrip(t);
    const headroom = Math.floor(B / 1.03 - (cur.breakdown[0].amount + cur.breakdown[1].amount + cur.breakdown[3].amount));
    let stays = [...(t.stayOptions || [])];
    if (!stays.length || !stays.some((x) => x.totalStay <= headroom && x.perNight > 0)) stays = [...stays, ...makeStays(ctx.short, nights, rooms, 1, Math.floor(Math.max(headroom, 0) / (nights * rooms)), ctx.student).filter((x) => !stays.some((y) => y.name.toLowerCase() === x.name.toLowerCase()))];
    stays.sort((x, y) => x.perNight - y.perNight);
    const si = pickStay(stays, headroom, ctx.student);
    if (stays[si].totalStay > headroom) notes.push(`Every hotel listed costs more than the ${inr(Math.max(headroom, 0))} left for your stay, so the cheapest is pre-selected. Check the "over" tags or ask the Assistant for a cheaper option.`);
    t = { ...t, stayOptions: stays, selectedStayIdx: si, selectedStayFixed: false, stay: { name: stays[si].name, area: stays[si].area, type: stays[si].type, perNight: stays[si].perNight, roomType: stays[si].roomType } };
  }
  t = priceTrip(t);
  if (t.totalCost > B && t.days?.some((d) => d.stops.length)) {
    const entry = t.breakdown[3].amount; const k = entry ? Math.max(0, entry - Math.ceil((t.totalCost - B) / 1.03)) / entry : 1;
    const days = t.days.map((d) => ({ ...d, stops: d.stops.map((x) => ({ ...x, cost: Math.floor((x.cost * k) / 10) * 10 })) }));
    const sum = days.reduce((n, d) => n + d.stops.reduce((m, x) => m + x.cost, 0), 0);
    t = priceTrip({ ...t, days, breakdown: t.breakdown.map((b, i) => (i === 3 ? { ...b, amount: sum } : b)) });
    notes.push("Activity spend was trimmed to stay within your budget.");
  }
  notes.push(t.totalCost <= B ? `Planned within your ${inr(B)} budget (est. ${inr(t.totalCost)}).` : `Cheapest plan found is about ${inr(t.totalCost)}, above your ${inr(B)} budget. Try fewer travelers${t.noStay ? "" : " or fewer nights"}.`);
  return withLegs({ ...t, note: [t.note, ...notes].filter(Boolean).join(" ") }, ctx.pickup, ctx.dest);
}

/* Apply an AI-chat suggestion (stop / stay / transport) to a trip. Pure, so the chat card can preview the budget impact. */
function applySugToTrip(t, sug, c) {
  const short = String(c.dest || "").split(",")[0] || "your destination"; const city = String(c.pickup || "").split(",")[0] || "Home";
  const rooms = Math.ceil((c.pax || 1) / 2); const B = Number(c.budget) || 0;
  const done = (nt, msg) => {
    const priced = priceTrip(nt); const over = B > 0 && priced.totalCost > B;
    return { ok: true, over, trip: priced, msg: `${msg} New total ${inr(priced.totalCost)}${B ? (over ? ` — ${inr(priced.totalCost - B)} over your ${inr(B)} budget.` : ` — within your ${inr(B)} budget.`) : "."}` };
  };
  const nights = c.nights || 1;
  if (sug.kind === "stay") {
    if (t.noStay) return { ok: false, msg: "This plan is a home journey with no stay. Turn off Going Home / Own Stay and rebuild to add a hotel." };
    const perNight = Math.max(0, Math.round(Number(sug.perNight) || (Number(sug.cost) || 1500) / (nights * rooms)));
    const name = String(sug.name || "").trim() || `Stay in ${short}`;
    const opt = cleanStay({ name, area: sug.area || short, type: sug.type || "Hotel", stars: sug.stars, rating: Number(sug.rating) || 4.5, perNight, roomType: sug.roomType, amenities: sug.amenities, note: sug.note || "Added via Tripzy Assistant" }, nights, rooms, short);
    const have = (t.stayOptions || []).findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
    const opts = have >= 0 ? t.stayOptions.map((x, i) => (i === have ? { ...x, ...opt, rating: x.rating || opt.rating } : x)) : [...(t.stayOptions || []), opt];
    const idx = have >= 0 ? have : opts.length - 1;
    return done(fixStayIn({ ...t, stayOptions: opts }, idx), `Fixed Stay · ${name} (${inr(opts[idx].totalStay)}).`);
  }
  if (sug.kind === "transport") {
    const mode = ["Flights", "Trains", "Buses", "Cabs"].includes(sug.mode) ? sug.mode : "Trains";
    const place = MODE_PLACE[mode]; const have = (t.transportOptions || []).findIndex((o) => o.mode === mode); const base = have >= 0 ? t.transportOptions[have] : null;
    const opt = {
      mode, name: scrub(sug.name) || base?.name || `${mode.slice(0, -1)} Express`, cls: base?.cls || (mode === "Flights" ? "Economy" : mode === "Trains" ? "3AC / Sleeper" : mode === "Cabs" ? "Door-to-Door" : "AC Sleeper"),
      duration: base?.duration || "Scheduled", totalFare: Math.max(0, Math.round(Number(sug.cost) || base?.totalFare || 1200)),
      boardingPoint: base?.boardingPoint || (mode === "Cabs" ? c.pickup : `${city} ${place}`), destDropPoint: base?.destDropPoint || (mode === "Cabs" ? c.dest : `${short} ${place}`),
      note: scrub(sug.note) || base?.note || "Updated via Tripzy Assistant",
    };
    const opts = have >= 0 ? t.transportOptions.map((o, i) => (i === have ? opt : o)) : [...(t.transportOptions || []), opt];
    const nt = withLegs({ ...t, transportOptions: opts, selectedTransportIdx: have >= 0 ? have : opts.length - 1 }, c.pickup, c.dest);
    return done(nt, `Transport switched to ${opt.name} (${inr(opt.totalFare)}).`);
  }
  const stops = t.days?.[0]?.stops || [];
  if (!stops.length) return { ok: false, msg: "There are no sightseeing stops to replace in this plan." };
  const i = Math.min(Math.max((Number(sug.replaces) || 2) - 1, 0), stops.length - 1); const cost = Math.max(0, Math.round(Number(sug.cost) || 0));
  const days = t.days.map((d, di) => (di !== 0 ? d : { ...d, stops: d.stops.map((x, k) => (k === i ? { ...x, name: scrub(sug.name) || x.name, note: scrub(sug.note) || x.note, walk: sug.walk || x.walk, cost } : x)) }));
  return done(repriceDays(t, days), `Stop ${i + 1} replaced with ${scrub(sug.name) || stops[i].name}.`);
}

/* ======================= Itinerary board + Traveling AI Agent (helpers) ======================= */
let SID_N = 0;
const newSid = () => `st${Date.now().toString(36)}${(++SID_N).toString(36)}`;
/* Every stop needs a stable unique id so cards can be dragged between days */
function ensureIds(t) {
  if (!t || !Array.isArray(t.days)) return t;
  const seen = new Set(); let dirty = false;
  const days = t.days.map((d) => ({ ...d, stops: arr(d?.stops).map((s) => { let id = s?.id; if (!id || seen.has(id)) { id = newSid(); dirty = true; } seen.add(id); return id === s.id ? s : { ...s, id }; }) }));
  return dirty ? { ...t, days } : t;
}
const parseClock = (s) => {
  const m = String(s || "").match(/(\d{1,2})(?::(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?/); if (!m) return null;
  let h = Number(m[1]); const mi = Number(m[2] || 0); const ap = (m[3] || "").toLowerCase().replace(/\./g, "");
  if (h > 24 || mi > 59) return null; if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0; return h * 60 + mi;
};
const fmtClock = (mins) => { const m = ((Math.round(mins) % 1440) + 1440) % 1440; let h = Math.floor(m / 60); const mm = m % 60; const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${ap}`; };
const walkMins = (w) => { const m = String(w || "").match(/(\d+)\s*(?:min|m\b)/i); return m ? Number(m[1]) : null; };
/* Lay the stops of one day end to end from `start`, keeping meal times sensible */
/* Stable neighbourhood clustering: zones keep the order in which they first appear; stops without a zone stay put. */
function groupByZone(stops) {
  const zs = [...new Set(arr(stops).map((x) => x.zone).filter(Boolean))]; if (zs.length < 2) return arr(stops);
  const out = []; const seen = new Set(); arr(stops).forEach((x) => { if (!x.zone) { out.push(x); return; } if (seen.has(x.zone)) return; seen.add(x.zone); arr(stops).filter((y) => y.zone === x.zone).forEach((y) => out.push(y)); }); return out;
}
/* Transit between two consecutive stops when we know their zones: same neighbourhood is short, a different one is a real hop. Estimate, not a routed time. */
function legMinsFor(prev, s) { const base = walkMins(s.walk) ?? 20; if (prev?.zone && s.zone) return prev.zone === s.zone ? Math.min(base, 15) : Math.max(base, 30); return base; }
function retimeStops(stops, start = 540) {
  let t = start;
  return arr(stops).map((s0, i, all) => {
    const s = i > 0 && all[i - 1]?.zone && s0.zone ? { ...s0, walk: `${legMinsFor(all[i - 1], s0)} min` } : s0;
    if (i > 0) t += Math.max(5, legMinsFor(all[i - 1], s));
    const name = String(s.name || ""); const meal = MEAL_RE.test(name);
    if (meal && /lunch/i.test(name) && t < 720) t = 750; else if (meal && /dinner/i.test(name) && t < 1140) t = 1170;
    const mins = Math.max(15, Math.round(Number(s.mins) || 60)); const out = { ...s, time: fmtClock(t), mins };
    t += mins; return out;
  });
}
const dayStartOf = (stops) => { const c = parseClock(arr(stops)[0]?.time); return c == null ? 540 : c; };
/* Keep the live budget in step with the cards: Entry & activities = sum of all stop costs */
function repriceDays(trip, days) {
  const base = priceTrip(trip); const sum = days.reduce((n, d) => n + arr(d.stops).reduce((m, x) => m + (Math.max(0, Number(x.cost)) || 0), 0), 0);
  return priceTrip({ ...trip, days, breakdown: base.breakdown.map((b, i) => (i === 3 ? { ...b, amount: sum } : b)) });
}
/* After a drag: recalculate the sequence and timings of every day, then the budget */
function rebuildTrip(trip, days, starts) {
  return repriceDays(trip, days.map((d, i) => ({ ...d, stops: retimeStops(d.stops, starts?.[i] ?? dayStartOf(d.stops)) })));
}
const sameOrder = (a, b) => a.length === b.length && a.every((d, i) => d.stops.length === b[i].stops.length && d.stops.every((s, k) => s.id === b[i].stops[k].id));

/* Conflict & gap detection (runs locally, no AI needed). Also sent to the agent so it can fix them. */
const ATTRACTION_RE = /\b(fort|palace|museum|monument|gallery|zoo|aquarium|temple|park|garden|sanctuary)\b/i;
function analyzeTrip(trip, ctx = {}) {
  const out = []; const B = Number(ctx.budget) || 0; const total = Number(trip?.totalCost) || 0;
  if (B > 0 && total > B) {
    const stays = arr(trip.stayOptions); const cheapStay = stays.length ? Math.min(...stays.map((x) => x.totalStay)) : 0; const curStay = !trip.noStay ? stays[trip.selectedStayIdx || 0]?.totalStay || 0 : 0;
    const trs = arr(trip.transportOptions); const cheapTr = trs.length ? Math.min(...trs.map((x) => x.totalFare)) : 0; const curTr = trs[trip.selectedTransportIdx || 0]?.totalFare || 0;
    const save = Math.max(0, curStay - cheapStay) + Math.max(0, curTr - cheapTr);
    out.push({ type: "budget", text: `Over budget by ${inr(total - B)}.${save > 0 ? ` Switching to the cheapest listed stay and transport would save about ${inr(Math.round(save * 1.03))}.` : " Try removing paid stops or fewer nights."}` });
  } else if (B > 0 && total > B * 0.92) out.push({ type: "budget", text: `Within budget, but only ${inr(B - total)} of headroom is left.` });
  arr(trip.days).forEach((d, di) => {
    const stops = arr(d.stops); if (!stops.length) return; const n = di + 1;
    const spans = stops.map((s, i) => { const st = parseClock(s.time); return { s, st, en: st == null ? null : st + (Number(s.mins) || 60), i }; });
    const active = stops.reduce((m, s) => m + (Number(s.mins) || 60) + (walkMins(s.walk) ?? 15), 0);
    if (active > 11 * 60 || stops.length > 6) out.push({ type: "warning", text: `Day ${n} is overly packed (${stops.length} stops, about ${Math.round(active / 60)} h). Move a stop to another day or ask the agent to make it less rushed.` });
    for (let i = 1; i < spans.length; i++) { const p = spans[i - 1], c = spans[i]; if (p.en != null && c.st != null && p.en > c.st) { out.push({ type: "warning", text: `Day ${n}: "${p.s.name}" runs into "${c.s.name}" (overlapping times).` }); break; } }
    const first = spans.find((x) => x.st != null); const lastEnd = [...spans].reverse().find((x) => x.en != null);
    if (!stops.some((s) => MEAL_RE.test(s.name || "")) && lastEnd && first && lastEnd.en - first.st > 5 * 60) out.push({ type: "warning", text: `Day ${n} has no meal break. Add a lunch or dinner stop.` });
    spans.forEach((x) => { if (x.st != null && x.st >= 18 * 60 + 30 && ATTRACTION_RE.test(x.s.name || "") && !MEAL_RE.test(x.s.name || "")) out.push({ type: "warning", text: `Day ${n}: "${x.s.name}" starts at ${x.s.time}. Most attractions close by 6 PM, so check opening hours or move it earlier.` }); });
    if (!trip.noStay && di === 0 && first && first.st < 13 * 60) out.push({ type: "tip", text: `Hotel check-in is usually 2:00 PM, but Day 1 starts at ${first.s.time}. Ask for early check-in or leave your bags at the front desk.` });
    if (!trip.noStay && !trip.oneWay && di === arr(trip.days).length - 1 && lastEnd && lastEnd.en > 12 * 60) out.push({ type: "tip", text: `Check-out is usually 11:00 AM. Store your luggage at the hotel if you sightsee on the last day.` });
  });
  return out;
}

/* ---------- Traveling AI Agent ---------- */
const AGENT_CHIPS = ["Optimize for budget", "Add hidden gems", "Make it less rushed", "Cheaper transport", "Rainy day backup"];
const CHIP_PROMPTS = {
  "Optimize for budget": "Optimize my plan for budget: find the biggest savings (hotel, intercity transport, paid stops), apply the swaps in place, and keep the trip within my budget without ruining the experience.",
  "Add hidden gems": "Add one or two lesser-known local hidden gems to the days that have room (cluster them near existing stops, respect opening hours and my budget). Edit the plan in place.",
  "Make it less rushed": "Make my itinerary less rushed: remove or move stops so no day is packed, keep realistic travel time between stops and a proper meal break. Edit the plan in place.",
  "Cheaper transport": "Find a cheaper intercity transport option for my route that still works door to door, and switch to it. Explain the saving and any trade-off in time.",
  "Rainy day backup": "Add a Plan B for every outdoor stop (an indoor or covered alternative nearby) and add monsoon / rain tips and a packing checklist. Do not change the main plan.",
};
const AGENT_ACTION_TYPES = ["SWAP_HOTEL", "OPTIMIZE_BUDGET", "ADD_STOP", "REMOVE_STOP", "UPDATE_STOP", "REORDER_ROUTE", "UPDATE_TRANSPORT", "FIX_CONFLICT", "ADD_BACKUP", "INFO"];
const ALERT_TYPES = ["warning", "budget", "weather", "packing", "safety", "etiquette", "backup", "tip"];
const AGENT_SYSTEM = `You are Tripzy Agent, a complete, stateful travel agent for trips inside India. You EDIT the traveler's CURRENT itinerary in place; you never regenerate it from scratch.
You are given the live trip state (it already contains any manual drag-and-drop changes the traveler just made) as JSON under TRIP STATE. Treat that state as the single source of truth.

WHAT YOU HANDLE
1) Door-to-door multi-modal routing: local cab/metro/auto -> intercity train/flight/bus/cab -> destination cab -> hotel -> daily stops -> return. Never remove a leg of this chain unless the trip is one-way or own-stay.
2) Active budget enforcement and price transparency: all costs are TOTAL INR for all travelers (including local transit, entry fees and estimated taxes; Tripzy adds a 3% service fee). Keep trip_total within budget_inr when one is set. Flag every over-budget item and proactively propose and APPLY cheaper swaps (cheaper real hotel, cheaper transport mode, a free alternative to a paid stop).
3) Logical pacing, geography and opening hours: cluster nearby attractions on the same day, order stops geographically, keep realistic travel time between stops (transit_mins), 3 to 5 stops per day for a Balanced pace (fewer if Relaxed), respect typical opening hours (most sights 9 AM to 6 PM, markets in the evening) and meal breaks (lunch 12:30 to 2:30 PM, dinner 7:30 to 9:30 PM).
4) Conflict and gap detection: find and fix hotel check-in (about 2 PM) and check-out (about 11 AM) gaps, tight transfers or layovers, overlapping times, overly packed days and missing meals. Fix them automatically with FIX_CONFLICT or warn the traveler. detected_issues in TRIP STATE lists problems already found.
5) Proactive context: season and weather for the travel month, a tailored packing checklist, local safety, scam and etiquette tips, and Plan B backup options (indoor alternatives if it rains or a stop is closed).
6) Conversational editing: apply exactly what the traveler asks for. Keep the "id" of every unchanged item. Only change what the request needs, plus conflicts you must fix as a result.

HARD RULES
- Return ONLY valid JSON, no markdown, no prose outside JSON.
- Hotels must be REAL properties that exist in the destination with real neighbourhoods. Never invent a hotel. Never mention booking or operator brands (no IRCTC, RedBus, IndiGo, Uber, Ola, MakeMyTrip etc.); use descriptive names such as "Overnight Sleeper Bus".
- Keep every item of the itinerary that you do not change, in the same order, with the same id. New items get a new unique id that starts with "new-".
- updated_itinerary must be the COMPLETE itinerary (every item, not only the changed ones). If the traveler only asks a question or you change nothing, set updated_itinerary to null.
- To change the hotel, edit the item with category "stay" (real hotel name in title, total INR in cost, per_night, area in location). To change transport, edit the item with category "intercity_transport" (mode one of Trains, Buses, Flights, Cabs; descriptive name; total INR fare in cost).
- Never leave a day empty and never delete the whole plan.

RESPONSE FORMAT (JSON object)
{
 "agent_message": string (short, friendly, concrete: what you built, fixed or recommend, with rupee amounts),
 "actions_taken": [{"type": "SWAP_HOTEL"|"OPTIMIZE_BUDGET"|"ADD_STOP"|"REMOVE_STOP"|"UPDATE_STOP"|"REORDER_ROUTE"|"UPDATE_TRANSPORT"|"FIX_CONFLICT"|"ADD_BACKUP"|"INFO", "target": string, "detail": string}],
 "alerts_and_tips": [{"type": "warning"|"budget"|"weather"|"packing"|"safety"|"etiquette"|"backup"|"tip", "text": string, "items": [string] (only for packing checklists)}],
 "updated_itinerary": null OR [{"id": string, "phase": "outbound"|"day"|"return"|"stay", "day": number, "time_slot": string (e.g. "09:30 AM"), "title": string, "category": "local_transfer"|"intercity_transport"|"stay"|"activity"|"meal", "cost": number, "duration_mins": number, "transit_mins": number, "location": string, "lat": number|null, "lng": number|null, "note": string, "plan_b": string (optional), "mode": string (transport only), "per_night": number (stay only)}]
}`;
const catOfStop = (s) => (MEAL_RE.test(s?.name || "") ? "meal" : "activity");
/* Trip -> flat, card-ready itinerary the agent reads and returns */
function toAgentItinerary(t) {
  const out = []; const tr = arr(t.transportOptions)[t.selectedTransportIdx || 0]; const st = !t.noStay ? arr(t.stayOptions)[t.selectedStayIdx || 0] : null; const lastDay = Math.max(1, arr(t.days).length);
  arr(t.journey).forEach((j, i) => {
    if (/stops & entry|check-in|hotel stay/i.test(j.t)) return; const inter = i === 1 && tr;
    out.push({ id: `out-${i}`, phase: "outbound", day: 1, time_slot: "", title: j.t, category: inter ? "intercity_transport" : "local_transfer", cost: inter ? tr.totalFare : 0, location: j.s, ...(inter ? { mode: tr.mode, name: tr.name, duration: tr.duration } : {}) });
  });
  if (st) out.push({ id: "stay-0", phase: "stay", day: 1, time_slot: "02:00 PM check-in", title: st.name, category: "stay", cost: st.totalStay, per_night: st.perNight, location: st.area });
  arr(t.days).forEach((d, di) => arr(d.stops).forEach((s) => out.push({ id: s.id, phase: "day", day: di + 1, time_slot: s.time, title: s.name, category: catOfStop(s), cost: s.cost || 0, duration_mins: s.mins, transit_mins: walkMins(s.walk), location: s.note || "", lat: s.lat ?? null, lng: s.lng ?? null, ...(s.planB ? { plan_b: s.planB } : {}) })));
  if (!t.oneWay) arr(t.returnJourney).forEach((j, i) => out.push({ id: `ret-${i}`, phase: "return", day: lastDay, time_slot: "", title: j.t, category: i === 1 ? "intercity_transport" : "local_transfer", cost: 0, location: j.s }));
  return out;
}
function normalizeAgent(raw) {
  const o = obj(raw); const up = (x) => String(x || "INFO").toUpperCase().replace(/[^A-Z_]/g, "_");
  const actions = arr(o.actions_taken).map((a) => (typeof a === "string" ? { type: up(a), target: "", detail: "" } : { type: AGENT_ACTION_TYPES.includes(up(obj(a).type)) ? up(obj(a).type) : "INFO", target: scrub(obj(a).target || ""), detail: scrub(obj(a).detail || obj(a).description || "") })).slice(0, 12);
  const alerts = normTips(o.alerts_and_tips);
  return { agent_message: scrub(o.agent_message || o.reply || ""), actions_taken: actions, alerts_and_tips: alerts, updated_itinerary: Array.isArray(o.updated_itinerary) ? o.updated_itinerary : null };
}
function normTips(list) {
  return arr(list).map((a) => (typeof a === "string" ? { type: "tip", text: scrub(a), items: [] } : { type: ALERT_TYPES.includes(String(obj(a).type).toLowerCase()) ? String(obj(a).type).toLowerCase() : "tip", text: scrub(obj(a).text || obj(a).message || ""), items: arr(obj(a).items).map((x) => scrub(String(x))).filter(Boolean).slice(0, 25) })).filter((a) => a.text || a.items.length).slice(0, 16);
}
/* Merge the agent's complete itinerary back into the trip: stops (days), the chosen hotel and the chosen intercity transport */
function applyAgentItinerary(t, items, ctx) {
  const list = arr(items).filter((x) => x && typeof x === "object"); if (!list.length) return { trip: t, changed: false };
  const stopsIn = list.filter((x) => x.phase === "day" || (!x.phase && /^(activity|meal|sightseeing|attraction|food|experience|stop)$/i.test(String(x.category || ""))));
  let nt = t; const oldById = new Map(arr(t.days).flatMap((d) => arr(d.stops)).map((s) => [s.id, s]));
  const before = JSON.stringify([t.days, t.selectedStayIdx, t.selectedTransportIdx, t.totalCost]);
  const stayIn = list.find((x) => String(x.category) === "stay");
  if (stayIn && !t.noStay && stayIn.title) {
    const cur = arr(t.stayOptions)[t.selectedStayIdx || 0]; const nm = scrub(String(stayIn.title)).trim();
    if (nm && (!cur || nm.toLowerCase() !== String(cur.name).toLowerCase())) {
      const rooms = Math.ceil((ctx.pax || 1) / 2); const perNight = Number(stayIn.per_night) || Math.round((Number(stayIn.cost) || 0) / Math.max(1, (ctx.nights || 1) * rooms)) || cur?.perNight || 1500;
      const r = applySugToTrip(nt, { kind: "stay", name: nm, area: stayIn.location || "", perNight, cost: Number(stayIn.cost) || 0, note: "Chosen by Tripzy Agent" }, ctx); if (r.ok) nt = r.trip;
    }
  }
  const trIn = list.find((x) => String(x.category) === "intercity_transport" && x.phase !== "return");
  if (trIn) {
    const cur = arr(t.transportOptions)[t.selectedTransportIdx || 0]; const mode = ["Flights", "Trains", "Buses", "Cabs"].find((m) => m.toLowerCase() === String(trIn.mode || "").toLowerCase());
    const fare = Math.max(0, Math.round(Number(trIn.cost) || 0));
    if (mode && cur && (mode !== cur.mode || (fare > 0 && Math.abs(fare - cur.totalFare) > 1))) {
      const r = applySugToTrip(nt, { kind: "transport", mode, name: scrub(trIn.name || trIn.title || ""), cost: fare || cur.totalFare, note: "Chosen by Tripzy Agent" }, ctx); if (r.ok) nt = r.trip;
    }
  }
  if (nt.days?.length && !nt.noStay && stopsIn.length) { /* guard: an answer without stops never wipes the plan */
    const maxDay = Math.min(14, Math.max(nt.days.length, ...stopsIn.map((x) => Math.round(Number(x.day)) || 1)));
    const byDay = Array.from({ length: maxDay }, () => []); const seen = new Set();
    stopsIn.forEach((x) => {
      const di = Math.min(maxDay, Math.max(1, Math.round(Number(x.day)) || 1)) - 1; let id = String(x.id || ""); if (!id || seen.has(id)) id = newSid(); seen.add(id); const old = oldById.get(id);
      const tm = Number(x.transit_mins);
      byDay[di].push({ id, time: String(x.time_slot || old?.time || ""), mins: Math.max(15, Math.round(Number(x.duration_mins ?? x.mins) || old?.mins || 60)), cost: Math.max(0, Math.round(Number(x.cost) || 0)), name: scrub(String(x.title || old?.name || "Stop")).slice(0, 120), note: scrub(String(x.note || old?.note || x.location || "")).slice(0, 200), walk: Number.isFinite(tm) && x.transit_mins != null ? `${Math.max(0, Math.round(tm))} min` : old?.walk || "", planB: scrub(String(x.plan_b || old?.planB || "")).slice(0, 200), zone: String(x.zone || old?.zone || "").slice(0, 80), ...(Number.isFinite(Number(x.lat)) && x.lat != null ? { lat: Number(x.lat), lng: Number(x.lng) } : {}) });
    });
    const days = byDay.map((stops, i) => {
      const parsed = stops.map((s) => parseClock(s.time)); const ok = stops.length > 0 && parsed.every((p) => p != null) && parsed.every((p, k) => k === 0 || p >= parsed[k - 1]);
      return { title: nt.days[i]?.title || `Day ${i + 1}`, stops: ok ? stops.map((s, k) => ({ ...s, time: fmtClock(parsed[k]) })) : retimeStops(stops, dayStartOf(nt.days[i]?.stops || stops)) };
    });
    nt = repriceDays(nt, days);
  } else nt = priceTrip(nt);
  const changed = JSON.stringify([nt.days, nt.selectedStayIdx, nt.selectedTransportIdx, nt.totalCost]) !== before;
  return { trip: nt, changed };
}
/* Offline agent: deterministic versions of the five quick actions, used when the AI is unavailable */
function offlineAgent(trip, label, ctx) {
  const B = Number(ctx.budget) || 0; const short = String(ctx.dest || "").split(",")[0] || "the destination"; const actions = []; const alerts = []; let t = trip; let msg = "";
  const trs = arr(t.transportOptions);
  if (label === "Cheaper transport" || label === "Optimize for budget") {
    if (trs.length) {
      const ci = trs.reduce((bi, x, i, a) => (x.totalFare < a[bi].totalFare ? i : bi), 0); const cur = t.selectedTransportIdx || 0;
      if (ci !== cur && trs[ci].totalFare < trs[cur].totalFare) { const saved = trs[cur].totalFare - trs[ci].totalFare; t = withLegs(priceTrip({ ...t, selectedTransportIdx: ci }), ctx.pickup, ctx.dest); actions.push({ type: "UPDATE_TRANSPORT", target: trs[ci].name, detail: `${trs[cur].mode} to ${trs[ci].mode}, saves ${inr(saved)}` }); }
      else if (label === "Cheaper transport") msg = "Your current transport is already the cheapest option listed for this route.";
    }
  }
  if (label === "Optimize for budget") {
    const stays = arr(t.stayOptions);
    if (!t.noStay && stays.length) { const si = stays.reduce((bi, x, i, a) => (x.totalStay < a[bi].totalStay ? i : bi), 0); const cur = t.selectedStayIdx || 0; if (si !== cur && stays[si].totalStay < stays[cur].totalStay) { const saved = stays[cur].totalStay - stays[si].totalStay; t = { ...fixStayIn(t, si), selectedStayFixed: !!t.selectedStayFixed }; actions.push({ type: "SWAP_HOTEL", target: stays[si].name, detail: `saves ${inr(saved)}` }); } }
    let days = arr(t.days).map((d) => ({ ...d, stops: [...arr(d.stops)] })); let guard = 0;
    while (B > 0 && repriceDays(t, days).totalCost > B && guard++ < 20) {
      let best = null; days.forEach((d, di) => d.stops.forEach((s, si) => { if ((s.cost || 0) > 0 && !MEAL_RE.test(s.name) && (!best || s.cost > best.c)) best = { di, si, c: s.cost, n: s.name }; }));
      if (!best) break; days[best.di].stops.splice(best.si, 1); actions.push({ type: "REMOVE_STOP", target: best.n, detail: `saves ${inr(best.c)}` });
    }
    t = rebuildTrip(t, days); if (!actions.length && !msg) msg = "I could not find a cheaper option from the listed hotels, transport and stops.";
  }
  if (label === "Make it less rushed") {
    const days = arr(t.days).map((d) => { const stops = [...arr(d.stops)]; let g = 0; while (stops.length > 2 && g++ < 10 && (stops.length > 4 || stops.reduce((m, s) => m + (Number(s.mins) || 60) + (walkMins(s.walk) ?? 15), 0) > 9 * 60)) { let k = -1; for (let i = stops.length - 1; i >= 0; i--) if (!MEAL_RE.test(stops[i].name)) { k = i; break; } if (k < 0) break; actions.push({ type: "FIX_CONFLICT", target: stops[k].name, detail: "removed to ease the day" }); stops.splice(k, 1); } return { ...d, stops }; });
    t = rebuildTrip(t, days); if (!actions.length) msg = "No day is overloaded, so I left your plan as it is.";
  }
  if (label === "Add hidden gems") {
    if (!arr(t.days).length) msg = "This plan has no sightseeing days, so there is nowhere to add a hidden gem.";
    else { const days = t.days.map((d, i) => { actions.push({ type: "ADD_STOP", target: `Day ${i + 1}`, detail: "free hidden-gem walk" }); return { ...d, stops: [...arr(d.stops), { id: newSid(), time: "", mins: 60, cost: 0, name: `Hidden gem walk: local lanes and market in ${short}`, note: "Quiet neighbourhood loop away from the tourist crowds", walk: "15 min", planB: "If it rains, stop at a nearby cafe or covered market." }] }; }); t = rebuildTrip(t, days); }
  }
  if (label === "Rainy day backup") {
    const days = arr(t.days).map((d) => ({ ...d, stops: arr(d.stops).map((s) => (s.planB ? s : { ...s, planB: MEAL_RE.test(s.name) ? "If it rains, eat indoors at a nearby restaurant." : ATTRACTION_RE.test(s.name) ? "If it is closed or raining, visit a nearby museum, gallery or covered market." : "If it rains, swap for a nearby museum, cafe or covered market." })) }));
    actions.push({ type: "ADD_BACKUP", target: "All stops", detail: "indoor Plan B added" }); t = repriceDays(t, days);
    alerts.push({ type: "weather", text: "Check the forecast the evening before. Allow extra travel time on wet roads.", items: [] }, { type: "packing", text: "Rain-ready packing checklist", items: ["Light rain jacket or poncho", "Compact umbrella", "Quick-dry clothes", "Waterproof bag cover", "Non-slip footwear", "Power bank and phone pouch"] });
  }
  const moved = repriceDays(t, arr(t.days)); const total = priceTrip(moved).totalCost; t = moved;
  const message = actions.length ? `Done (offline planner): ${actions.slice(0, 3).map((a) => `${a.type.replace(/_/g, " ").toLowerCase()} ${a.target}`.trim()).join("; ")}. New total ${inr(total)}${B ? (total <= B ? `, within your ${inr(B)} budget.` : `, still ${inr(total - B)} over your ${inr(B)} budget.`) : "."}` : msg || "Nothing to change right now.";
  return { trip: t, agent_message: message, actions_taken: actions, alerts_and_tips: alerts };
}
async function runAgent({ message, trip, ctx, history, issues }) {
  const stays = arr(trip.stayOptions); const trs = arr(trip.transportOptions);
  const state = {
    trip_context: { destination: ctx.dest, starting_from: ctx.pickup, dates: ctx.dates, start_date: ctx.startISO, nights: ctx.nights, travelers: ctx.pax, group: ctx.group, pace: ctx.pace, own_stay_no_hotel: !!trip.noStay, one_way: !!trip.oneWay, traveler_wishes: String(ctx.wish || "").slice(0, 8000) },
    budget_inr: ctx.budget || null, trip_total_estimate_inr: trip.totalCost, over_budget_by_inr: ctx.budget > 0 ? Math.max(0, trip.totalCost - ctx.budget) : 0,
    cost_breakdown: arr(trip.breakdown).map((b) => ({ label: b.label, amount: b.amount })),
    transport_options: trs.map((o, i) => ({ mode: o.mode, name: o.name, total_fare: o.totalFare, duration: o.duration, selected: i === (trip.selectedTransportIdx || 0) })),
    stay_options: stays.slice(0, 12).map((o, i) => ({ name: o.name, area: o.area, per_night: o.perNight, total_stay: o.totalStay, selected: i === (trip.selectedStayIdx || 0) })),
    detected_issues: issues.map((x) => x.text), itinerary: toAgentItinerary(trip),
  };
  const chat = arr(history).filter((x) => x && x.t).slice(-6).map((x) => `${x.r === "me" ? "Traveler" : "Agent"}: ${String(x.t).slice(0, 300)}`).join("\n");
  const contents = [
    { role: "user", parts: [{ text: `${AGENT_SYSTEM}\n\nTRIP STATE:\n${JSON.stringify(state).slice(0, 12000)}` }] },
    { role: "model", parts: [{ text: '{"agent_message":"Ready. I will edit your current plan in place.","actions_taken":[],"alerts_and_tips":[],"updated_itinerary":null}' }] },
    { role: "user", parts: [{ text: `${chat ? `RECENT CHAT:\n${chat}\n\n` : ""}TRAVELER REQUEST: ${message}` }] },
  ];
  const raw = await gemini(contents, { json: true });
  const res = normalizeAgent(JSON.parse(raw.replace(/```json|```/g, "").trim()));
  if (!res.agent_message && !res.updated_itinerary && !res.alerts_and_tips.length) throw new Error("Empty agent answer");
  return res;
}
/* Season-aware starter tips when the AI is unavailable */
function offlineTips(ci, short) {
  const m = ci instanceof Date && !Number.isNaN(ci.getTime()) ? ci.getMonth() : new Date().getMonth(); const season = m >= 5 && m <= 8 ? "monsoon" : m >= 2 && m <= 4 ? "hot" : "cool";
  const weather = season === "monsoon" ? `Expect rain in ${short} at this time of year. Keep indoor Plan B options handy and allow extra travel time.` : season === "hot" ? `Expect hot days in ${short}. Sightsee early morning or late afternoon and rest at midday.` : `Pleasant, cooler weather is likely in ${short}. Carry a light layer for early mornings and evenings.`;
  const items = ["ID proof for every traveler", "Phone charger and power bank", "Reusable water bottle", "Basic medicines and sanitiser", season === "monsoon" ? "Light rain jacket and compact umbrella" : season === "hot" ? "Sunscreen, cap and sunglasses" : "Light jacket or shawl", "Comfortable walking shoes"];
  return [
    { type: "weather", text: weather, items: [] }, { type: "packing", text: "Packing checklist", items },
    { type: "safety", text: "Use metered or pre-paid taxis, keep a copy of your ID, and never share OTPs or card PINs with strangers.", items: [] },
    { type: "etiquette", text: "Dress modestly at temples and remove footwear where asked. Ask before photographing people.", items: [] },
  ];
}

/* A destination card "fits" when its starting fare is within 40% of the traveler budget (the transport share) */
function fitsDest(pr, budget) { const B = Number(budget) || 0; const n = Number(String(String(pr).match(/₹\s*([\d,]+)/)?.[1] || "").replace(/,/g, "")); return B > 0 && n > 0 && n <= B * 0.4; }
function sampleTrip(dest, pickup, nights = 3, o = {}) {
  const short = dest.split(",")[0] || "your destination";
  const city = (pickup || "Bengaluru").split(",")[0];
  const B = Number(o.budget) || 0;
  const noStay = !!o.noStay;
  const oneWay = !!o.oneWay;
  const pax = Math.max(1, Number(o.pax) || 1);
  const wish = String(o.wish || "");
  const legs = oneWay ? 1 : 2;
  const hops = oneWay ? 2 : 4; // local transfer hops
  const per = (B || 8000) / pax;
  const km = Number(o.km) || 0; const student = !!o.student;
  const tier = student || per <= 3000 ? 0 : per <= 7000 ? 1 : 2;
  const longHaul = km ? km > 700 : LONG_RE.test(dest) && !LONG_RE.test(pickup || "");
  const bl = /bengaluru|bangalore/i.test(city);
  const rooms = Math.ceil(pax / 2);
  const d = km > 0 ? km : (longHaul ? 1400 : 450); // road km used for distance-based fares
  const cabsNeeded = pax > 4 ? Math.ceil(pax / 6) : Math.ceil(pax / 4); const ratePerKm = pax > 4 ? 19 : 14;

  const railHub = bl ? "KSR Bengaluru Railway Station (SBC)" : `${city} Railway Station`;
  const busHub = bl ? "Majestic (Kempegowda) Bus Stand, Bengaluru" : `${city} Bus Stand`;
  const airHub = bl ? "Kempegowda Airport (BLR)" : `${city} Airport`;

  const autoMode = (B && B < 4500) || pax <= 1;
  const hop = autoMode ? Math.min(180, 60 + 40 * pax) : Math.min(850, 450 + 50 * pax);
  const label = autoMode ? "Auto / Metro Feeder" : "Private Cab";
  const rt = oneWay ? "One-way" : "Round-trip";

  const allModes = [
    { mode: "Trains", name: longHaul ? "Superfast 3AC / Sleeper Rail" : "Intercity Express Train", cls: per >= 5000 ? "3AC Sleeper" : "Sleeper / CC", duration: longHaul ? "28h 30m" : "7h 45m", totalFare: Math.max(120, Math.round((d * (per >= 5000 ? 1.8 : 0.95)) / 10) * 10) * legs * pax, boardingPoint: railHub, destDropPoint: `${short} Railway Station`, note: `Direct rail connection · ${rt} for ${pax}` },
    { mode: "Buses", name: tier >= 1 ? "Multi-Axle AC Sleeper Bus" : "Express Sleeper / Seater Bus", cls: tier >= 1 ? "AC Sleeper" : "Non-AC Sleeper", duration: longHaul ? "32h 00m" : "8h 30m", totalFare: Math.max(220, Math.round((d * (tier >= 1 ? 2.1 : 1.5)) / 10) * 10) * legs * pax, boardingPoint: busHub, destDropPoint: `${short} Bus Stand`, note: `Overnight comfort · ${rt} for ${pax}` },
    { mode: "Flights", name: "Direct Economy Flight", cls: "Economy", duration: longHaul ? "2h 35m" : "1h 15m", totalFare: Math.max(3200, Math.round((2200 + d * 2.1) / 100) * 100) * legs * pax, boardingPoint: airHub, destDropPoint: `${short} Airport`, note: `Fastest arrival · ${rt} for ${pax}` },
    { mode: "Cabs", name: pax > 4 ? "Private SUV (6-Seater)" : "Private AC Sedan", cls: "Door-to-Door", duration: longHaul ? "Multi-day drive" : "6h 30m", totalFare: Math.max(1200, Math.round((d * ratePerKm) / 50) * 50) * legs * cabsNeeded, boardingPoint: pickup, destDropPoint: dest, note: cabsNeeded > 1 ? `${cabsNeeded} private vehicles directly from your doorstep` : "Private vehicle directly from your doorstep" },
  ];

  const pool = student && !(km > 1200) ? allModes.filter((m) => m.mode !== "Flights") : allModes; // students fly only on very long routes
  // Keep only options that fit the budget together with transfers, a minimum stay and a minimum activity spend
  const nDays = Math.max(1, Math.min(nights, 4));
  const minStay = noStay ? 0 : 450 * nights * rooms;
  const minEntry = noStay ? 0 : Math.round(([100, 250, 500][tier] * pax) / 10) * 10;
  const need = (m) => Math.round((m.totalFare + (m.mode === "Cabs" ? 0 : hop * hops) + minStay + minEntry) * 1.03);
  const fitting = B ? pool.filter((m) => need(m) <= B) : [...pool];
  let options = fitting;
  if (B && fitting.length < 2) {
    const extra = pool.filter((m) => !fitting.includes(m)).sort((a, b) => a.totalFare - b.totalFare);
    options = [...fitting, ...extra].slice(0, 2);
  }
  options = [...options].sort((a, b) => a.totalFare - b.totalFare);

  // Honour an explicitly requested mode (train / flight / bus / cab) when it fits the budget
  const pref = preferredMode(wish);
  const prefIdx = pref ? options.findIndex((m) => m.mode === pref) : -1;
  const selectedTransportIdx = prefIdx >= 0 ? prefIdx : bestModeIdx(options, { km, student, budget: B });
  const chosenTr = options[selectedTransportIdx];
  const cab = chosenTr.mode === "Cabs" ? 0 : hop * hops;
  const transfer = { hop, label, auto: autoMode };

  const notes = [];
  if (pref && prefIdx < 0) notes.push(`${pref} don't fit your ${inr(B)} budget for ${pax} traveler${pax > 1 ? "s" : ""}, so these are the best within-budget options.`);
  if (noStay) notes.push("Going home / own stay: hotel cost is ₹0 and no hotel check-in is included.");

  const ctx = { pickup, dest, city, short, oneWay, noStay, hop, label };
  const lg = legsFor(chosenTr, ctx);
  const finish = (t) => {
    const priced = priceTrip(t);
    if (B) notes.push(priced.totalCost <= B ? `Planned within your ${inr(B)} budget (est. ${inr(priced.totalCost)}).` : `Cheapest plan for ${pax} traveler${pax > 1 ? "s" : ""} is about ${inr(priced.totalCost)}, above your ${inr(B)} budget. Try fewer travelers${noStay ? "" : ", fewer nights, or a home stay"}.`);
    return { ...priced, note: notes.join(" ") };
  };
  const common = { subtitle: short, avgTransit: noStay ? "20 min" : "25 min", mode: chosenTr.mode, oneWay, noStay, transfer, boardingPoint: chosenTr.boardingPoint, destDropPoint: chosenTr.destDropPoint, transportOptions: options, selectedTransportIdx, returnJourney: lg.ret, nights, rooms };

  if (noStay) {
    return finish({
      ...common, title: `${oneWay ? "One-Way" : "Round-Trip"} Home Journey · ${short}`, stayOptions: [],
      breakdown: [["Doorstep transfer", cab], ["Intercity transport", chosenTr.totalFare], ["Stay", 0], ["Entry & activities", 0], ["Tripzy service fee", 0]].map(([l, amount]) => ({ label: l, amount })),
      journey: lg.out, days: [],
    });
  }

  const cleanedWish = wish
    .replace(/plan my (?:trip|journey)|i want to (?:see|visit|go to)|and other attractions|i need stay also|i don't want return journey|no return|one way|by train|by flight|by bus|by cab/gi, "")
    .split(/,|\band\b|\n/)
    .map((x) => x.trim())
    .filter((x) => x.length > 2);
  const fallbackPlaces = cleanedWish.length ? cleanedWish : [`${short} Heritage Point`, `${short} Scenic View`, `${short} Local Market`];
  const entryCap = B ? Math.round(B * 0.18) : Infinity;
  const baseStop = ([150, 350, 700][tier] * pax) / (nDays * 2);
  const stopCost = Math.max(0, Math.floor(Math.min(baseStop, entryCap / (nDays * 2)) / 10) * 10);
  const days = Array.from({ length: nDays }, (_, d) => {
    const spot = fallbackPlaces[d % fallbackPlaces.length];
    return {
      title: d === 0 ? `Arrive & ${spot}` : `${spot} · Day ${d + 1}`,
      stops: [
        { time: "09:30 AM", mins: 150, cost: stopCost, name: spot, note: "" },
        { time: "01:30 PM", mins: 60, cost: stopCost, name: `Lunch near ${spot}`, note: "Local regional restaurant", walk: "5 min walk" },
      ],
    };
  });
  const entry = stopCost * nDays * 2;
  const capTotal = B ? Math.floor(B / 1.03 - chosenTr.totalFare - cab - entry) : 0;
  const stayOptions = makeStays(short, nights, rooms, tier, B ? Math.floor(Math.max(capTotal, 0) / (nights * rooms)) : 0, student);
  const selectedStayIdx = pickStay(stayOptions, B ? capTotal : Infinity, student);
  const chosenStay = stayOptions[selectedStayIdx];
  return finish({
    ...common, title: `${nDays}-Day ${short} Trip`, stayOptions, selectedStayIdx,
    stay: { name: chosenStay.name, area: chosenStay.area, type: chosenStay.type, perNight: chosenStay.perNight, roomType: chosenStay.roomType },
    breakdown: [["Doorstep transfer", cab], ["Intercity transport", chosenTr.totalFare], ["Stay", chosenStay.totalStay], ["Entry & activities", entry], ["Tripzy service fee", 0]].map(([l, amount]) => ({ label: l, amount })),
    journey: [...lg.out, { t: `Stay Check-in (${nights} nights)`, s: `${chosenStay.name} · Select any option below` }], days,
  });
}

/* ---------- Static data ---------- */
const CATS = [["Flights", Plane, "bg-sky-100 text-sky-700"], ["Trains", Train, "bg-slate-200 text-slate-700"], ["Hotels", Hotel, "bg-orange-100 text-orange-700"], ["Cabs", Car, "bg-amber-100 text-amber-700"], ["Buses", Bus, "bg-emerald-100 text-emerald-700"]];
const AMEN = [["Pool", Droplets], ["Wi-Fi", Wifi], ["Breakfast", Coffee], ["Beach access", Waves], ["Spa", Flower2], ["Parking", ParkingCircle], ["Gym", Dumbbell], ["Air-con", Wind]];
const BUILD_STEPS = ["Reading your destinations & preferences", "Finding transport & stays within budget", "Matching door-to-door connections…", "Calculating exact fare estimates"];

/* ---------- Small UI ---------- */
const card = "rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,.05),0_12px_28px_-16px_rgba(15,23,42,.28)]";
const inp = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-[15px] text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20";
const grad = "bg-gradient-to-r from-blue-600 to-indigo-600 text-white";
const Btn = ({ cls = "", ...p }) => <button {...p} className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3.5 font-bold transition active:scale-[.98] disabled:opacity-50 ${cls}`} />;
const Primary = (p) => <Btn {...p} cls={`${grad} ${p.cls || ""}`} />;
const Outline = (p) => <Btn {...p} cls={`border-2 border-blue-600 bg-white text-blue-700 ${p.cls || ""}`} />;
const Fld = ({ label, children, right }) => (<label className="block"><span className="flex justify-between text-xs font-bold text-slate-600"><span>{label}</span>{right}</span>{children}</label>);
const Toggle = ({ on, set }) => (<button type="button" role="switch" aria-checked={on} onClick={() => set(!on)} className={`h-7 w-12 shrink-0 rounded-full p-0.5 transition ${on ? "bg-blue-600" : "bg-slate-300"}`}><span className={`block h-6 w-6 rounded-full bg-white shadow transition ${on ? "translate-x-5" : ""}`} /></button>);
const Round = ({ onClick, children, label }) => (<button onClick={onClick} aria-label={label} className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-900 shadow-sm">{children}</button>);
const ThemeCtx = React.createContext({ dark: false, toggle: () => {} });
const Bar = ({ title, sub, onBack, right }) => (
  <div className="sticky z-20 flex items-center gap-2 bg-white px-3 py-3" style={{ top: 0 }}>
    {onBack && <Round onClick={onBack} label="Back"><ChevronLeft size={20} /></Round>}
    <div className="min-w-0 flex-1 text-center"><div className="truncate text-base font-extrabold text-slate-900">{title}</div>{sub && <div className="truncate text-xs text-slate-500">{sub}</div>}</div>
    <div className="flex min-w-9 items-center justify-end gap-2">{right}</div>
  </div>
);

/* Previous vector wordmark, used on inner screens */
const LogoSvg = ({ dark: darkProp, height = 40 }) => {
  const ctx = React.useContext(ThemeCtx); const dark = darkProp ?? ctx?.dark;
  return (
  <div className="inline-flex items-center select-none" aria-label="tripzy">
    <svg height={height} width={Math.round(height * 3.2)} viewBox="0 0 185 56" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="tzRocket" x1="115" y1="34" x2="174" y2="5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={dark ? "#38bdf8" : "#1d4ed8"} />
          <stop offset="100%" stopColor="#0ea5e9" />
        </linearGradient>
      </defs>
      <text x="2" y="42" fill={dark ? "#f8fafc" : "#1d4ed8"} fontFamily="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" fontWeight="900" fontSize="42" letterSpacing="-2">
        tripzy
      </text>
      <path d="M107 37 C124 34, 138 25, 149 16" stroke="url(#tzRocket)" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M145 13 L177 4 L161 27 L155 19 L145 13 Z" fill="url(#tzRocket)" />
      <path d="M155 19 L177 4 L158 22 L155 19 Z" fill={dark ? "#bae6fd" : "#1e3a8a"} opacity="0.45" />
    </svg>
  </div>
  );
};

/* Official Tripzy logo (wordmark + paper plane, tagline removed), embedded so no extra file is needed */
const LOGO_SRC = "data:image/png;base64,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";
const Logo = ({ height = 40 }) => {
  const { dark } = React.useContext(ThemeCtx);
  if (dark) return <LogoSvg dark height={height} />; // transparent vector wordmark: no white box on dark backgrounds
  return (
    <div className="inline-flex items-center select-none" aria-label="tripzy">
      <img src={LOGO_SRC} alt="Tripzy" height={height} style={{ height, width: "auto" }} draggable={false} />
    </div>
  );
};

/* ---------- App ---------- */
/* ======================= Draggable itinerary cards ======================= */
const itemCard = "rounded-2xl border p-4 mb-3 shadow-sm transition-all duration-200 hover:shadow-md border-l-4";
const TINT = { /* white editorial cards: a coloured spine says what kind of stop it is */
  transit: "bg-white border-slate-200 border-l-sky-500 tzc-transit",
  stay: "bg-white border-slate-200 border-l-violet-500 tzc-stay",
  food: "bg-white border-slate-200 border-l-orange-500 tzc-food",
  sight: "bg-white border-slate-200 border-l-emerald-500 tzc-sight",
};
const KIND_LABEL = { transit: ["Travel", "text-sky-700"], stay: ["Stay", "text-violet-700"], food: ["Dine", "text-orange-700"], sight: ["Explore", "text-emerald-700"] };
/* Distinct, recognisable symbol per transport mode (used on the confirm card, itinerary legs and the map) */
const MODE_STYLE = { flight: [Plane, "bg-sky-100 text-sky-700", "Flight"], train: [Train, "bg-indigo-100 text-indigo-700", "Train"], metro: [TramFront, "bg-fuchsia-100 text-fuchsia-700", "Metro"], bus: [Bus, "bg-emerald-100 text-emerald-700", "Bus"], cab: [Car, "bg-amber-100 text-amber-800", "Cab / Auto"], stay: [BedDouble, "bg-violet-100 text-violet-700", "Stay"], walk: [Footprints, "bg-slate-200 text-slate-700", "Walk"], ferry: [Ship, "bg-cyan-100 text-cyan-700", "Ferry"], place: [MapPin, "bg-rose-100 text-rose-700", "Place"] };
const modeKey = (t) => { const x = String(t || "").toLowerCase(); return /flight|airport|\bair\b|plane|boarding|indigo|vistara|akasa/.test(x) ? "flight" : /metro/.test(x) ? "metro" : /train|rail|irctc|express|vande|station|\bpnr\b|rajdhani|shatabdi/.test(x) ? "train" : /ferry|boat|ship/.test(x) ? "ferry" : /\bbus\b|volvo|sleeper|redbus|ksrtc|apsrtc|tsrtc/.test(x) ? "bus" : /cab|taxi|auto|ride|\bcar\b|drive|pickup|pick-up|transfer|doorstep|uber|ola|namma/.test(x) ? "cab" : /hotel|resort|stay|check-in|check-out|hostel|homestay|villa/.test(x) ? "stay" : /walk|foot/.test(x) ? "walk" : "place"; };
function ModeIcon({ text, size = 42, label = false }) {
  const [I, c, nm] = MODE_STYLE[modeKey(text)];
  return <span className="inline-flex flex-col items-center gap-0.5"><span title={nm} aria-label={nm} className={`flex shrink-0 items-center justify-center rounded-2xl ${c}`} style={{ width: size, height: size }}><I size={Math.round(size * 0.5)} strokeWidth={2.25} /></span>{label && <span className="text-[10px] font-bold text-slate-600">{nm}</span>}</span>;
}
/* Small photo for a stop. Real photo when Wikipedia has one for that exact place, otherwise a category photo; an icon tile shows underneath so there is never an empty box. */
const STOP_POOL = { food: ["photo-1504674900247-0877df9cc836", "photo-1555939594-58d7cb561ad1", "photo-1414235077428-338989a2e8c0", "photo-1565299624946-b28f40a0ae38"], sight: ["photo-1469474968028-56623f02e42e", "photo-1500530855697-b586d89ba3ee", "photo-1501785888041-af3ef285b470", "photo-1477587458883-47145ed94245", "photo-1506744038136-46273834b3fb"] };
const strHash = (t) => [...String(t)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
const stopTitleOf = (name) => String(name || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/^(visit|explore|see|enjoy|sunset at|sunrise at|morning at|evening at|walk (?:to|around|through)|stroll (?:at|through)|drive to|trek to|boat ride at)\s+/i, "").replace(/\s*[-–—,:|].*$/, "").trim();
const wikiStopMem = new Map();
function wikiStopThumb(name) {
  const t = stopTitleOf(name); if (t.length < 4) return Promise.resolve(null); if (wikiStopMem.has(t)) return wikiStopMem.get(t);
  const key = `tzws1_${t}`; const hit = lsGet(key, null); if (hit?.u !== undefined) { const r0 = Promise.resolve(hit.u || null); wikiStopMem.set(t, r0); return r0; }
  const words = t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !["temple", "beach", "market", "local", "visit", "view", "point", "park", "fort"].includes(w) || /temple|beach|fort|palace|falls/.test(w));
  const p = fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/ /g, "_"))}`, { headers: { Accept: "application/json" } }).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || d.type === "disambiguation" || !(d.thumbnail?.source || d.originalimage?.source)) return null;
    const ttl = String(d.title || "").toLowerCase(); if (!words.some((w) => ttl.includes(w))) return null; // article must really be about this place
    const base = decodeURIComponent((d.originalimage?.source || d.thumbnail.source).split("/").pop() || ""); if (BAD_WIKI_IMG.test(base)) return null;
    return d.thumbnail?.source ? d.thumbnail.source.replace(/\/\d+px-/, "/640px-") : d.originalimage.source;
  }).catch(() => null).then((u) => { lsSet(key, { u: u || "" }); return u; });
  wikiStopMem.set(t, p); return p;
}
/** Which picture theme matches this stop's own wording (beach, temple/fort, hills, backwater, café/food, city) so even the fallback photo is about the same kind of place. */
const stopTheme = (text) => { const t = String(text || "").toLowerCase(); return /beach|shore|coast|sea\b|surf|bay\b/.test(t) ? "beach" : /lake|backwater|boat|river|dam\b|canal|houseboat|cruise/.test(t) ? "backwater" : /hill|trek|peak|view ?point|ghat|falls|waterfall|forest|garden|park|valley|sunrise|sunset|cave|sanctuary|safari/.test(t) ? "hills" : /temple|fort|palace|ruin|museum|church|mosque|monument|tomb|heritage|gate|stupa|cathedral|basilica/.test(t) ? "ruins" : /cafe|café|restaurant|lunch|dinner|breakfast|biryani|thali|street food|dhaba|bakery|food|snack|eatery|brunch|coffee/.test(t) ? "food" : "city"; };
const THEME_POOL = { ...KIND_FALLBACK, food: STOP_POOL.food, city: ["photo-1477959858617-67f85cf4f1df", "photo-1514565131-fce0801e5785", "photo-1449824913935-59a10b8d2000", "photo-1480714378408-67cf0d13bc1b"] };
function StopThumb({ name, kind = "sight", ic, size = 64, note = "" }) {
  const [src, setSrc] = useState(""); const [failed, setFailed] = useState(false);
  useEffect(() => {
    let dead = false; setFailed(false); setSrc("");
    if (kind === "transit") return undefined;
    const pool = (kind === "stay" ? HOTEL_IMGS : (THEME_POOL[stopTheme(`${name} ${ic || ""}`)] || STOP_POOL.sight)).map(U); const fallback = pool[strHash(name) % pool.length];
    if (kind === "stay") { setSrc(fallback); return undefined; }
    setSrc(fallback); // category photo first (instant); then the landmark's own picture, or for a dine stop the dish itself (never the restaurant name)
    resolveStopPhoto(name, note, kind).then((u) => { if (!dead && u) setSrc(u); });
    return () => { dead = true; };
  }, [name, kind]);
  return (
    <span className="relative flex shrink-0 overflow-hidden rounded-xl bg-slate-100" style={{ width: size, height: size }}>
      <span className="absolute inset-0 flex items-center justify-center">{kind === "transit" ? <ModeIcon text={`${name} ${ic || ""}`} size={size} /> : <IconBadge text={`${name} ${ic || ""}`} size={size} />}</span>
      {src && !failed && kind !== "transit" && <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="absolute inset-0 h-full w-full object-cover" style={{ imageRendering: "auto" }} />}
    </span>
  );
}
const accentOf = (t) => (/check-in|check-out|hotel|resort|hostel|stay\b|homestay|villa/i.test(t) ? "stay" : /lunch|dinner|breakfast|cafe|café|restaurant|thali|food|meal|snack|brunch|eatery|dhaba|biryani/i.test(t) ? "food" : "sight");
const gripPill = "tzp mt-0.5 flex shrink-0 cursor-grab touch-none items-center justify-center rounded-lg bg-white/80 px-1 py-2 text-slate-500 hover:bg-slate-200 hover:text-slate-800 active:cursor-grabbing";
const actBtn = "tzp flex items-center justify-start gap-1 rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-bold text-slate-700 transition-colors hover:bg-blue-50 hover:text-blue-700";
const actDanger = "flex items-center justify-start gap-1 rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-600 transition-colors hover:bg-red-100";
const actRow = "mt-2.5 flex flex-wrap gap-1.5 border-t border-black/5 pt-2.5";
const actCol = "flex shrink-0 flex-col items-stretch gap-1.5 self-start";
const FILLER = /^\s*(suggested from your trip preferences|local cab\s*\/\s*auto transfer|suggested (for|by) you|recommended for you)\s*\.?\s*$/i;
const realText = (t) => String(t || "").split(" · ").map((x) => x.trim()).filter((x) => x && !FILLER.test(x)).join(" · ");
const pillTime = "rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-extrabold text-blue-800";
const pillCost = "rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700";
function StopView({ s, handle, overlay, onSwap, onRemove, editing, setEditing, form, setForm, onSave, n, last }) {
  const kd = accentOf(`${s.name} ${s.note || ""}`); const acc = TINT[kd]; const [kl, kc] = KIND_LABEL[kd];
  return (
    <div data-stop-id={s.id} className={`${itemCard} !p-3.5 sm:!p-4 ${acc} ${overlay ? "!shadow-2xl scale-[1.02] ring-2 ring-blue-500/60" : ""}`}>
      <div className="flex items-start gap-3">
        {n != null && <div className="flex flex-col items-center self-stretch"><span data-testid="stop-node" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-700 text-[11px] font-extrabold text-white ring-4 ring-blue-50">{n}</span>{!last && <span className="mt-1 w-px flex-1 bg-slate-200" />}</div>}
        <span className="shrink-0 max-sm:hidden"><StopThumb name={s.name} note={s.note} kind={kd} size={72} /></span><span className="shrink-0 sm:hidden"><StopThumb name={s.name} note={s.note} kind={kd} size={80} /></span>
        <div className="min-w-0 flex-1">
          <div className={`text-[10px] font-extrabold uppercase tracking-[.14em] ${kc}`}>{kl} · {s.mins} min</div>
          <div className="font-extrabold leading-snug text-slate-900">{s.name}</div>
          {(() => { const sub = realText([s.note, s.walk].filter(Boolean).join(" · ")); return sub ? <div className="text-xs text-slate-600">{sub}</div> : null; })()}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5"><span className={pillTime}>{s.time || "Time TBD"}</span><span className={pillCost}>{s.cost ? inr(s.cost) : "Free"}</span></div>
          {s.planB && <div className="mt-1.5 flex items-start gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-900 tzd-bg-amber-500-15 tzd-text-amber-200"><CloudRain size={12} className="mt-0.5 shrink-0" /><span><b>Plan B:</b> {s.planB}</span></div>}
        </div>
        {!overlay && !editing ? (
          <div className={actCol} data-testid="stop-actions">
            <button type="button" onClick={onSwap} aria-label={`Swap ${s.name}`} className={actBtn}><ArrowLeftRight size={12} />Swap</button>
            <button type="button" onClick={() => setEditing(true)} aria-label={`Edit ${s.name}`} className={actBtn}><Pencil size={12} />Edit</button>
            <button type="button" onClick={onRemove} aria-label={`Remove ${s.name}`} className={actDanger}><Trash2 size={12} />Remove</button>
          </div>) : null}
        {handle}
      </div>
      {!overlay && editing && (
        <div className="mt-2 space-y-1.5">
          <input aria-label="Stop name" className={inp + " !mt-0"} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Stop name" />
          <div className="grid grid-cols-2 gap-2">
            <input aria-label="Duration in minutes" className={inp + " !mt-0"} inputMode="numeric" value={form.mins} onChange={(e) => setForm({ ...form, mins: e.target.value.replace(/\D/g, "") })} placeholder="Minutes" />
            <input aria-label="Cost in rupees" className={inp + " !mt-0"} inputMode="numeric" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value.replace(/\D/g, "") })} placeholder="Cost (₹)" />
          </div>
          <div className="flex gap-2"><button type="button" onClick={() => setEditing(false)} className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 tzd-border-slate-600 tzd-text-slate-200">Cancel</button><button type="button" onClick={onSave} className="flex-1 rounded-xl bg-blue-800 py-2 text-xs font-bold text-white">Save stop</button></div>
        </div>)}
    </div>
  );
}
function SortableStop({ s, onPatch, onRemove, onSwap, zoneHead, n, last }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: s.id });
  const [editing, setEditing] = useState(!!s.fresh); const [form, setForm] = useState({ name: s.name, mins: String(s.mins), cost: String(s.cost || 0) });
  const handle = <button ref={setActivatorNodeRef} type="button" aria-label={`Drag to reorder ${s.name}`} title="Drag the card to reorder" className={gripPill}><GripVertical size={18} /></button>;
  const drag = editing ? {} : { ...attributes, ...listeners }; /* the WHOLE card is the drag target (mouse: move 6px; touch: press and hold briefly so scrolling still works) */
  return (
    <div ref={setNodeRef} {...drag} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.35 : 1, cursor: editing ? "auto" : "grab" }}>
      {zoneHead && <div data-zone-head className="mb-1.5 mt-1 flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wide text-blue-800 tzd-text-blue-300"><MapPin size={12} />{zoneHead}</div>}
      <StopView s={s} n={n} last={last} handle={handle} editing={editing} setEditing={setEditing} form={form} setForm={setForm} onSwap={() => onSwap(s)} onRemove={() => onRemove(s.id)}
        onSave={() => { onPatch(s.id, { name: form.name.trim() || s.name, mins: Math.max(15, Number(form.mins) || s.mins), cost: Math.max(0, Number(form.cost) || 0), fresh: false }); setEditing(false); }} />
    </div>
  );
}
function DayColumn({ di, children, empty }) {
  const { setNodeRef, isOver } = useDroppable({ id: `day-${di}` });
  return <div ref={setNodeRef} className={`rounded-2xl transition ${isOver ? "bg-blue-50 tzd-bg-blue-500-10" : ""}`}>{children}{empty && <div className="rounded-xl border-2 border-dashed border-slate-300 px-3 py-4 text-center text-xs font-semibold text-slate-500 tzd-border-slate-600 tzd-text-slate-400">No stops yet. Drop a card here or add one.</div>}</div>;
}
const locateStop = (list, id) => (String(id).startsWith("day-") ? Number(String(id).slice(4)) : list.findIndex((d) => d.stops.some((s) => s.id === id)));
/* Drag-and-drop board: reorder stops inside a day or move them between days. Works with mouse, pen and touch. */
function DayBoard({ days, labels, onChange, onSwap, showZones }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }));
  const [draft, setDraft] = useState(null); const [activeId, setActiveId] = useState(null);
  const view = draft || days; const activeStop = activeId ? view.flatMap((d) => d.stops).find((s) => s.id === activeId) : null;
  const onDragStart = ({ active }) => { setActiveId(active.id); setDraft(days.map((d) => ({ ...d, stops: [...d.stops] }))); };
  const onDragOver = ({ active, over }) => {
    if (!over) return;
    setDraft((prev) => {
      const cur = prev || days; const a = locateStop(cur, active.id); const o = locateStop(cur, over.id); if (a < 0 || o < 0 || a === o) return prev;
      const moving = cur[a].stops.find((s) => s.id === active.id); const overStops = cur[o].stops; const overIdx = overStops.findIndex((s) => s.id === over.id);
      let idx = overStops.length; if (overIdx >= 0) { const tr = active.rect.current.translated; idx = overIdx + (tr && tr.top > over.rect.top + over.rect.height / 2 ? 1 : 0); }
      return cur.map((d, k) => (k === a ? { ...d, stops: d.stops.filter((s) => s.id !== active.id) } : k === o ? { ...d, stops: [...d.stops.slice(0, idx), moving, ...d.stops.slice(idx)] } : d));
    });
  };
  const onDragEnd = ({ active, over }) => {
    const cur = draft || days; let next = cur;
    if (over) { const a = locateStop(cur, active.id); const o = locateStop(cur, over.id); if (a >= 0 && a === o) { const from = cur[a].stops.findIndex((s) => s.id === active.id); const to = String(over.id).startsWith("day-") ? cur[a].stops.length - 1 : cur[a].stops.findIndex((s) => s.id === over.id); if (to >= 0 && from !== to) next = cur.map((d, k) => (k === a ? { ...d, stops: arrayMove(d.stops, from, to) } : d)); } }
    setDraft(null); setActiveId(null); if (!sameOrder(days, next)) onChange(next);
  };
  const patch = (id, p) => onChange(days.map((d) => ({ ...d, stops: d.stops.map((s) => (s.id === id ? { ...s, ...p } : s)) })));
  const remove = (id) => onChange(days.map((d) => ({ ...d, stops: d.stops.filter((s) => s.id !== id) })));
  const add = (di) => onChange(days.map((d, k) => (k === di ? { ...d, stops: [...d.stops, { id: newSid(), time: "", mins: 60, cost: 0, name: "New stop", note: "", walk: "15 min", fresh: true }] } : d)));
  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => { setDraft(null); setActiveId(null); }}>
      <div className="space-y-4">
        {view.map((d, di) => (
          <div key={di} data-day={di}>
            <div className="mb-1.5 mt-1 flex items-center justify-between gap-2"><div className="text-xs font-extrabold uppercase tracking-wide text-slate-500 tzd-text-slate-400">{labels[di]}</div>
              <button type="button" onClick={() => add(di)} aria-label={`Add a stop to day ${di + 1}`} className="flex items-center gap-1 rounded-full border border-blue-700 px-2.5 py-0.5 text-[11px] font-bold text-blue-700 tzd-border-blue-400 tzd-text-blue-300"><Plus size={12} />Add stop</button></div>
            <SortableContext items={d.stops.map((s) => s.id)} strategy={verticalListSortingStrategy}>
              <DayColumn di={di} empty={!d.stops.length}>
                {d.stops.map((s, si) => <SortableStop key={s.id} n={si + 1} last={si === d.stops.length - 1} s={s} zoneHead={showZones && s.zone && s.zone !== d.stops[si - 1]?.zone ? s.zone : ""} onPatch={patch} onRemove={remove} onSwap={(x) => onSwap(x, di)} />)}
              </DayColumn>
            </SortableContext>
          </div>))}
      </div>
      <DragOverlay>{activeStop ? <StopView s={activeStop} overlay handle={<span className={gripPill}><GripVertical size={18} /></span>} /> : null}</DragOverlay>
    </DndContext>
  );
}
/* Fixed-order cards for the door-to-door chain and the stay */
function LegCard({ text, title, sub, meta, badge, onSwap, onEdit, onRemove, handle, swapLabel = "Swap" }) {
  const acc = TINT[/check-in|check-out|hotel|resort|hostel|your stay/i.test(`${title} ${meta || ""} ${text}`) ? "stay" : "transit"];
  return (
    <div className={`${itemCard} ${acc}`}>
      {(meta || badge) && <div className="flex items-center justify-between gap-2">{meta ? <span className={pillTime}>{meta}</span> : <span />}{badge && <span className={pillCost}>{badge}</span>}</div>}
      <div className={`${meta || badge ? "mt-2 " : ""}flex items-start gap-2`}>
        {handle}
        <ModeIcon text={`${text} ${title} ${meta || ""}`} size={44} />
        <div className="min-w-0 flex-1"><div className="font-extrabold text-slate-900">{title}</div>{realText(sub) ? <div className="text-xs text-slate-600">{realText(sub)}</div> : null}</div>
        {(onSwap || onEdit || onRemove) && <div className={actCol} data-testid="stop-actions">{onSwap && <button type="button" onClick={onSwap} aria-label={`${swapLabel} ${title}`} className={actBtn}><ArrowLeftRight size={12} />{swapLabel}</button>}{onEdit && <button type="button" onClick={onEdit} aria-label={`Edit ${title}`} className={actBtn}><Pencil size={12} />Edit</button>}{onRemove && <button type="button" onClick={onRemove} aria-label={`Remove ${title}`} className={actDanger}><Trash2 size={12} />Remove</button>}</div>}
      </div>
    </div>
  );
}
/* One draggable transport / stay card. Reordering is a display preference only; bookings and budget are untouched. */
function SortableLeg({ id, label, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const handle = <button ref={setActivatorNodeRef} {...attributes} {...listeners} type="button" aria-label={`Drag to reorder ${label}`} title="Drag to reorder" className={gripPill}><GripVertical size={18} /></button>;
  return <div ref={setNodeRef} data-leg-id={id} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.35 : 1 }}>{children(handle)}</div>;
}
function LegList({ ids, onReorder, labelOf, render }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }));
  const onDragEnd = ({ active, over }) => { if (!over || active.id === over.id) return; const from = ids.indexOf(active.id), to = ids.indexOf(over.id); if (from < 0 || to < 0) return; onReorder(arrayMove(ids, from, to)); };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {ids.map((id) => (<SortableLeg key={id} id={id} label={labelOf(id)}>{(handle) => render(id, handle)}</SortableLeg>))}
      </SortableContext>
    </DndContext>
  );
}

/* ---------- AI Trip Concierge & Readiness Briefing (shown only AFTER the trip is finalized) ----------
   What to carry / what not to carry / safety & local rules / step-by-step timeline. The AI (via /api/plan) tailors it to destination, dates and transport;
   emergency numbers and the mode-based restricted-items baseline are fixed facts (never AI-invented), so the briefing is useful even if the AI call fails. */
const EMERGENCY = [["National emergency", "112"], ["Police", "100"], ["Ambulance", "108"], ["Fire", "101"], ["Women helpline", "1091"], ["Tourist helpline (24x7)", "1363"], ["Railway helpline", "139"]];
const RESTRICTED = {
  Flights: [["Power banks & spare lithium batteries in checked bags", "Keep them in your cabin bag; airlines do not allow them in the hold."], ["Liquids, gels & aerosols over 100 ml in cabin bag", "Pack larger bottles in checked baggage."], ["Knives, scissors, razor blades, tools in cabin bag", "Sharp objects go in checked baggage only."], ["Lighters, matches, flammable liquids, gas, fireworks", "Prohibited on aircraft."]],
  Trains: [["Petrol, kerosene, gas cylinders, matches, fireworks, acids", "Inflammable, explosive and corrosive goods are prohibited on trains."], ["Leaking or loosely packed food and liquids", "Pack in sealed boxes to avoid spills in shared coaches."]],
  Buses: [["Flammables, fireworks and strong-smelling goods", "Not allowed on buses; bulky items may need to go in the luggage hold."]],
  Cabs: [["Fragile items loose in the boot", "Keep valuables and documents with you, not in the boot."]],
};
const mondayName = (d) => ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getMonth()];
function baseBriefing({ dest, start, end, nights, modes, stops }) {
  const short = String(dest || "your destination").split(",")[0]; const m = start instanceof Date && !isNaN(start) ? start.getMonth() : new Date().getMonth(); const season = m >= 5 && m <= 8 ? "monsoon" : m >= 2 && m <= 4 ? "hot" : "cool";
  const hills = /manali|kasol|kashmir|spiti|leh|ladakh|darjeeling|munnar|ooty|coorg|shimla|nainital|mussoorie|yelagiri|wayanad|hill/i.test(short); const snow = /manali|kasol|kashmir|spiti|leh|ladakh|gulmarg|auli/i.test(short) && (m >= 10 || m <= 2);
  const temple = /tirupati|varanasi|rishikesh|ujjain|srisailam|madurai|rameswaram|puri|ayodhya|temple/i.test(short); const beach = /goa|gokarna|pondicherry|alibaug|mahabalipuram|kovalam|andaman|varkala|beach/i.test(short);
  const carry = [["Government photo ID for every traveler", "Needed at check-in, hotels and often at the station or airport."], ["Printed or offline copy of your Tripzy booking code and QR", "Works even without network."], ["Phone, charger and power bank", "Keep the power bank in your cabin bag."], ["Basic medicines, ORS and sanitiser", "Carry prescriptions with the original strips."], ["Reusable water bottle", "Refill instead of buying plastic."], ["Comfortable walking shoes", "Most itineraries involve a lot of walking."]];
  if (season === "monsoon") carry.push(["Light rain jacket / compact umbrella", `Rain is likely around ${mondayName(start || new Date())}.`], ["Quick-dry clothes and a waterproof pouch", "Protect phone, tickets and documents."]); else if (season === "hot") carry.push(["Sunscreen, cap and sunglasses", "Midday heat can be intense."], ["Light cotton clothes and an electrolyte sachet", "Stay hydrated."]); else carry.push(["A light jacket or shawl", "Mornings and evenings can be cool."]);
  if (hills) carry.push(["Warm layer and a windcheater", "Hill weather changes quickly."], ["Motion-sickness tablets", "Ghat roads are winding."]);
  if (snow) carry.push(["Heavy woollens, thermals, gloves and snow-grip shoes", "Sub-zero temperatures are likely."], ["Lip balm and moisturiser", "Dry cold air."]);
  if (beach) carry.push(["Swimwear, flip-flops and a quick-dry towel", "Beach and water activities."], ["Reef-safe sunscreen", "Strong coastal sun."]);
  if (temple) carry.push(["Modest clothing covering shoulders and knees", "Required at most temples."], ["Socks or easy-to-remove footwear", "Shoes come off at the entrance."]);
  const notCarry = []; for (const md of modes) for (const [item, why] of RESTRICTED[md] || []) notCarry.push({ item, why });
  notCarry.push({ item: "Original documents you won't need (keep photocopies instead)", why: "Lowers the damage if a bag is lost." }, { item: "Large amounts of cash and unnecessary jewellery", why: "Carry what you need; use UPI or cards." }, { item: "Single-use plastic and drones without permission", why: "Plastic is banned in many protected areas and drone use needs permission in India." });
  if (temple) notCarry.push({ item: "Leather items and large bags", why: "Often not allowed inside temples; check the temple's own rules." });
  const safety = [`Share your live plan and Tripzy booking code with one trusted person at home.`, "Use metered or pre-paid taxis and app-based cabs; avoid unmarked vehicles at night.", "Never share OTPs, card PINs or UPI PINs with anyone, including people claiming to be staff.", "Keep valuables in a zipped cross-body bag; watch bags in crowds, stations and markets."];
  if (hills) safety.push("Avoid driving ghat roads after dark and in heavy rain; follow local road-closure advisories.");
  if (beach) safety.push("Swim only where lifeguards are present and obey red-flag warnings.");
  if (season === "monsoon") safety.push("Keep to marked trails; avoid waterfalls, rivers and viewpoints during heavy rain.");
  if (season === "hot") safety.push("Avoid long outdoor activity between noon and 4 pm; drink water regularly.");
  if (temple) safety.push("Follow temple dress code and queue rules; photography may be restricted inside.");
  safety.push("Photograph people only after asking, and respect local customs and signage.");
  const tl = []; const dayOf = (k) => { const d = new Date((start instanceof Date && !isNaN(start) ? start : new Date()).getTime() + k * 864e5); return dlabel(d); };
  const lead = modes.includes("Flights") ? "Reach the airport about 2 hours before departure and keep your ID ready." : modes.includes("Trains") ? "Reach the station about 45 minutes early; check your coach and platform on the board." : modes.includes("Buses") ? "Be at the boarding point 30 minutes early; confirm the bus number with the operator." : "Be ready at your pickup point 10 minutes before the pickup time.";
  tl.push({ when: "1-2 days before", title: "Get ready", detail: "Confirm your booking details, download your tickets and QR offline, charge devices, and pack using the checklist above." });
  tl.push({ when: `Departure · ${dayOf(0)}`, title: "Leave for the journey", detail: lead });
  tl.push({ when: `Arrival · ${dayOf(0)}`, title: `Arrive in ${short}`, detail: "Take a pre-paid or app cab to your stay; hotel check-in is usually after noon, so ask the front desk to hold bags if you arrive early." });
  (stops || []).slice(0, 6).forEach((st, i) => tl.push({ when: `Day ${i + 1} · ${dayOf(i)}`, title: st.title, detail: st.detail }));
  tl.push({ when: `Return · ${end instanceof Date && !isNaN(end) ? dlabel(end) : dayOf(Math.max(1, nights || 1))}`, title: "Check out and head back", detail: "Check out by the stated time, do a room sweep for chargers and documents, and leave early for your return transport." });
  return { carry, notCarry, safety, timeline: tl };
}
const parseBriefJson = (t) => { const j = JSON.parse(String(t).replace(/```json|```/g, "").trim()); return j && typeof j === "object" ? j : {}; };
const dedupeBy = (l, f) => { const seen = new Set(); return l.filter((x) => { const k = f(x).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };
const BRIEF_FALLBACK_NOTE = "Quick-readiness checklist loaded for your route and transport mode. Tap Retry AI anytime for custom tips.";
function ReadinessBriefing({ id, dest, start, end, nights, pax, modes, stops, notes }) {
  const sig = `${dest}|${start instanceof Date ? isoDay(start) : start}|${end instanceof Date ? isoDay(end) : end}|${(modes || []).join(",")}|${pax}`; const key = `tzbrief_${id}`;
  const [data, setData] = useState(() => { const c = lsGet(key, null); return c && c.sig === sig ? c.data : null; }); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [ticked, setTicked] = useState(() => lsGet(`${key}_ticks`, {}));
  const base = React.useMemo(() => baseBriefing({ dest, start, end, nights, modes: modes || [], stops }), [sig]); // eslint-disable-line
  const run = async (force) => {
    if (busy || (data && !force)) return; setBusy(true); setErr("");
    const short = String(dest).split(",")[0]; const fmt = (d) => (d instanceof Date && !isNaN(d) ? isoDay(d) : String(d || ""));
    const prompt = `Tripzy concierge for India. Trip is FINAL. Destination ${dest}; ${fmt(start)} to ${fmt(end)} (${nights || 1} night(s)); ${pax || 1} traveler(s); transport ${(modes || []).join(", ") || "n/a"}; stops: ${(stops || []).slice(0, 5).map((x) => x.title).join("; ") || "n/a"}. Use the real season for that month.\nReturn ONLY compact JSON, every item ONE short line (max 12 words), no markdown, no phone numbers: {"whatToCarry":[6-8 strings],"whatNotToCarry":[4-5 strings],"safetyRules":[4-5 strings for ${short}],"stepByStep":[5-6 strings like "When: action"],"emergencyContacts":[2-3 local help points for ${short} without numbers]}`;
    const ask = () => api.brief({ contents: [{ role: "user", parts: [{ text: prompt }] }], json: true });
    try {
      let r; try { r = await ask(); } catch (e1) { const timeout = !isPending(e1) && !(e1 instanceof ApiError && e1.status >= 400 && e1.status < 500 && e1.status !== 429); if (!timeout) throw e1; await new Promise((ok) => setTimeout(ok, 700)); r = await ask(); /* one automatic background retry; the standard checklist stays on screen meanwhile */ }
      LAST_AI_MODEL = r.model || LAST_AI_MODEL; const j = parseBriefJson(r.text);
      const strs = (a, n) => (Array.isArray(a) ? a.map((x) => (typeof x === "string" ? x : x && (x.item || x.title) ? String(x.item || x.title) : "")).map((x) => x.replace(/\s+/g, " ").trim().slice(0, n)).filter(Boolean) : []);
      const ai = { carry: strs(j.whatToCarry || j.carry, 90).map((item) => ({ item, why: "" })), notCarry: strs(j.whatNotToCarry || j.not_carry, 110).map((item) => ({ item, why: "" })), safety: strs(j.safetyRules || j.safety, 160),
        timeline: strs(j.stepByStep || j.timeline, 200).map((t) => { const m = /^(.{2,40}?)\s*(?::|—|-)\s+(.+)$/.exec(t); return m ? { when: m[1], title: m[2].slice(0, 80), detail: "" } : { when: "", title: t.slice(0, 80), detail: "" }; }), help: strs(j.emergencyContacts, 120).filter((t) => !/\d{4,}/.test(t)).slice(0, 3) };
      if (!ai.carry.length && !ai.timeline.length) throw new Error("The AI returned an empty briefing.");
      const merged = { ai: true, carry: dedupeBy([...ai.carry, ...base.carry.map(([item, why]) => ({ item, why }))], (x) => x.item).slice(0, 16), notCarry: dedupeBy([...base.notCarry, ...ai.notCarry], (x) => x.item).slice(0, 14), safety: dedupeBy([...ai.safety, ...base.safety], (x) => x).slice(0, 12), timeline: ai.timeline.length >= 4 ? ai.timeline : base.timeline, help: ai.help };
      setData(merged); lsSet(key, { sig, data: merged });
    } catch (e) { setErr(e && e.status === 501 ? "AI tips need the server's Gemini key. Your standard checklist is ready below." : BRIEF_FALLBACK_NOTE); }
    setBusy(false);
  };
  useEffect(() => { run(false); /* eslint-disable-next-line */ }, [sig]);
  const view = data || { ai: false, carry: base.carry.map(([item, why]) => ({ item, why })), notCarry: base.notCarry, safety: base.safety, timeline: base.timeline };
  const tick = (k) => setTicked((t) => { const n = { ...t, [k]: !t[k] }; lsSet(`${key}_ticks`, n); return n; });
  const [openSec, setOpenSec] = useState({}); /* every section starts collapsed and opens on click */
  const Sec = ({ k, title, children }) => (<div className="mt-2 rounded-xl border border-slate-200 tzd-border-slate-700" data-testid={`brief-${k}`}>
    <button type="button" onClick={() => setOpenSec((o) => ({ ...o, [k]: !o[k] }))} aria-expanded={!!openSec[k]} className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-extrabold uppercase tracking-wide text-blue-800 tzd-text-blue-300">{title}<ChevronRight size={16} className={`shrink-0 transition-transform ${openSec[k] ? "rotate-90" : ""}`} /></button>
    {openSec[k] && <div className="space-y-1 px-3 pb-3">{children}</div>}</div>);
  const done = view.carry.filter((x) => ticked[x.item]).length;
  return (
    <div className={`${card} space-y-1 p-4 tzd-border-slate-700 tzd-bg-slate-900`} data-testid="readiness-briefing">
      <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900"><Sparkles size={16} className="text-blue-700" />AI Trip Concierge &amp; Readiness Briefing</div>
        <button type="button" onClick={() => run(true)} disabled={busy} className="rounded-lg border border-blue-700 px-2 py-1 text-[11px] font-bold text-blue-800 disabled:opacity-50">{busy ? "Preparing…" : data ? "Refresh" : "Retry AI"}</button></div>
      <p className="text-xs text-slate-600">Tailored to {String(dest).split(",")[0]}, your dates and {(modes || []).join(" + ") || "your transport"}.</p>
      <p data-testid="brief-source" className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${data?.ai ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>{data?.ai ? `Live AI briefing (Gemini${LAST_AI_MODEL ? " · " + LAST_AI_MODEL : ""})` : "Standard checklist · offline fallback, not AI-tailored"}</p>
      {busy && !data && <p className="text-xs font-semibold text-blue-800">Your concierge is preparing the AI briefing… showing the standard one meanwhile.</p>}
      {err && <p data-testid="brief-note" className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700">{err}</p>}
      <Sec k="carry" title={<>What to carry · {done}/{view.carry.length} packed</>}>

      <ul className="space-y-1">{view.carry.map((x) => (<li key={x.item}><label className="flex items-start gap-2 text-sm font-semibold text-slate-900"><input type="checkbox" checked={!!ticked[x.item]} onChange={() => tick(x.item)} className="mt-1 h-4 w-4 shrink-0 accent-blue-700" /><span className={ticked[x.item] ? "line-through opacity-60" : ""}>{x.item}{x.why && <span className="block text-xs font-normal text-slate-600">{x.why}</span>}</span></label></li>))}</ul>
      
      </Sec>
      <Sec k="notcarry" title={<>What not to carry</>}>

      <ul className="space-y-1">{view.notCarry.map((x) => (<li key={x.item} className="rounded-lg bg-red-50 px-3 py-1.5 text-sm text-red-900 tzd-bg-red-500-15 tzd-text-red-200"><span className="font-bold">{x.item}</span>{x.why && <span className="block text-xs">{x.why}</span>}</li>))}</ul>
      <p className="text-[11px] text-slate-500">Rules change. Confirm the latest baggage and prohibited-item rules with your airline, IRCTC or operator before you travel.</p>
      
      </Sec>
      <Sec k="safety" title={<>Safety guidelines &amp; local rules</>}>

      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-900">{view.safety.map((x) => <li key={x}>{x}</li>)}</ul>
      
      </Sec>
      <Sec k="steps" title={<>Step-by-step: departure to return</>}>

      <ol className="space-y-2">{view.timeline.map((x, i) => (<li key={i} className="flex gap-3"><span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-700 text-xs font-extrabold text-white">{i + 1}</span><span className="text-sm text-slate-900"><span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">{x.when}</span><span className="font-bold">{x.title}</span>{x.detail && <span className="block text-xs text-slate-600">{x.detail}</span>}</span></li>))}</ol>
      
      </Sec>
      <Sec k="emergency" title={<>Emergency contacts</>}>

      <div className="grid grid-cols-2 gap-2">{EMERGENCY.map(([l, n]) => (<a key={l} href={`tel:${n}`} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"><span className="block text-slate-600">{l}</span><span className="text-base font-extrabold text-blue-800">{n}</span></a>))}
        {(data?.help || []).length > 0 && <ul data-testid="brief-help" className="col-span-2 list-disc rounded-lg bg-slate-50 py-2 pl-7 pr-3 text-xs text-slate-800">{data.help.map((h) => <li key={h}>{h} <span className="text-slate-500">(confirm on arrival)</span></li>)}</ul>}
        <a href={`https://wa.me/${CONCIERGE_WHATSAPP}`} target="_blank" rel="noreferrer" className="col-span-2 rounded-lg bg-emerald-600 px-3 py-2 text-center text-sm font-extrabold text-white">Tripzy concierge on WhatsApp</a></div>
      </Sec>
    </div>
  );
}
/* While planning, only plan-shaping alerts show. Packing, safety, weather and etiquette move to the post-confirmation briefing. */
const briefModes = (j) => { const t = j || {}; const l = [t.chosenTransport?.mode, t.plannedTransport?.mode, t.transportOptions?.[t.selectedTransportIdx || 0]?.mode, t.mode, ...(Array.isArray(t.items) ? t.items.map((i) => i?.mode) : [])].filter((x) => RESTRICTED[x]); return [...new Set(l)]; };
const briefStops = (j) => (Array.isArray(j?.days) ? j.days : []).map((d) => ({ title: String(d?.title || "").slice(0, 60), detail: arr(d?.stops).slice(0, 4).map((x) => x?.name).filter(Boolean).join(" · ") })).filter((x) => x.title);
const PLAN_ALERTS = ["warning", "budget", "backup"];
const ALERT_STYLE = { warning: "bg-amber-50 text-amber-900 tzd-bg-amber-500-15 tzd-text-amber-200", budget: "bg-red-50 text-red-800 tzd-bg-red-500-15 tzd-text-red-200", weather: "bg-sky-50 text-sky-900 tzd-bg-sky-500-15 tzd-text-sky-200", packing: "bg-emerald-50 text-emerald-900 tzd-bg-emerald-500-15 tzd-text-emerald-200", safety: "bg-rose-50 text-rose-900 tzd-bg-rose-500-15 tzd-text-rose-200", etiquette: "bg-indigo-50 text-indigo-900 tzd-bg-indigo-500-15 tzd-text-indigo-200", backup: "bg-violet-50 text-violet-900 tzd-bg-violet-500-15 tzd-text-violet-200", tip: "bg-blue-50 text-blue-900 tzd-bg-blue-500-15 tzd-text-blue-200" };
const ALERT_LABEL = { warning: "Heads-up", budget: "Budget", weather: "Weather", packing: "Packing", safety: "Safety", etiquette: "Local etiquette", backup: "Plan B", tip: "Tip" };
function AlertList({ alerts }) {
  const [ticked, setTicked] = useState({});
  if (!alerts.length) return null;
  return (
    <div className="space-y-2">
      {alerts.map((a, i) => (
        <div key={i} className={`rounded-xl px-3 py-2 text-xs ${ALERT_STYLE[a.type] || ALERT_STYLE.tip}`}>
          <div className="font-extrabold uppercase tracking-wide">{ALERT_LABEL[a.type] || "Tip"}</div>
          {a.text && <div className="mt-0.5 font-medium">{a.text}</div>}
          {a.items?.length > 0 && <ul className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">{a.items.map((it) => (<li key={it}><label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={!!ticked[it]} onChange={() => setTicked((x) => ({ ...x, [it]: !x[it] }))} className="h-3.5 w-3.5 accent-blue-700" /><span className={ticked[it] ? "line-through opacity-60" : ""}>{it}</span></label></li>))}</ul>}
        </div>))}
    </div>
  );
}
function AgentChips({ onPick, busy }) {
  return <div className="flex flex-wrap gap-2">{AGENT_CHIPS.map((c) => (<button key={c} type="button" disabled={busy} onClick={() => onPick(c)} className="flex items-center gap-1 rounded-full border border-blue-700 bg-white px-3 py-1.5 text-xs font-bold text-blue-800 disabled:opacity-50 tzd-border-blue-400 tzd-bg-slate-900 tzd-text-blue-200"><Sparkles size={12} />{c}</button>))}</div>;
}

function TripzyInner() {
  const [screen, setScreen] = useState(() => (typeof window !== "undefined" && /^\/partner\/upload\/?$/.test(window.location.pathname) ? "partner" : "explore"));
  const [studioPlan, setStudioPlan] = useState(null);
  const [hist, setHist] = useState([]);
  const [msg, setMsg] = useState("");
  const [demo, setDemo] = useState(demoMode);
  const sync = () => setDemo(demoMode);
  const addCode = (c) => setCodes((prev) => { const n = [c, ...prev.filter((x) => x !== c)].slice(0, 30); lsSet("tripzy_codes", n); return n; });

  // plan inputs
  const [dest, setDest] = useState("Goa, India");
  const [pickup, setPickup] = useState("Bengaluru, Karnataka");
  const [coords, setCoords] = useState(null);
  const [locating, setLocating] = useState(false);
  const [ci, setCi] = useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 7); return d; });
  const [co, setCo] = useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 10); return d; });
  const [adults, setAdults] = useState("2");
  const [wish, setWish] = useState("Beachside sunrise walks, local coastal thali spots, and scenic rides. Skip tourist traps.");
  const [budget, setBudget] = useState("20000");
  const [pace, setPace] = useState("Balanced");
  const [group, setGroup] = useState("Friends");
  // Travelers drives Travel Group: 1 traveler = Solo (selector hidden); 2+ never shows Solo
  useEffect(() => { const n = Number(adults) || 0; if (n <= 1) { if (group !== "Solo") setGroup("Solo"); } else if (group === "Solo") setGroup(n === 2 ? "Couple" : "Friends"); }, [adults]); // eslint-disable-line
  const [byHood, setByHood] = useState(true);
  const [homeStay, setHomeStay] = useState(false);
  const [oneWay, setOneWay] = useState(false);

  // trip data
  const [trip, setTrip] = useState(() => normalizeTrip(sampleTrip("Goa, India", "Bengaluru, Karnataka", 3, { budget: 20000, pax: 2 })));
  useEffect(() => { setStudioPlan(null); }, [trip]); // a rebuilt / edited app trip refreshes Studio
  const studioFallback = React.useMemo(() => {
    if (screen !== "studio" || !trip) return null;
    try { return tripToPlan(trip, { pickup, dest, start: ci, end: co || new Date(+ci + 864e5 * Math.max(1, trip.nights || 1)), pax: Math.max(1, Number(adults) || 1), budget: Number(budget) || undefined, photoOf: (n) => { const x = stayImg({ name: n }); return Array.isArray(x) ? x[0] : x; } }); } catch { return null; }
  }, [screen, trip, pickup, dest, ci, co, adults, budget]); // eslint-disable-line
  const [stay, setStay] = useState(null);
  const [inspectStay, setInspectStay] = useState(null); const [galIdx, setGalIdx] = useState(0); const [moreBusy, setMoreBusy] = useState(false); const hotelTok = useRef("");
  const [cartItems, setCartItems] = useState([]); const [scanner, setScanner] = useState(null); const [scanMsg, setScanMsg] = useState(""); const [scanBusy, setScanBusy] = useState(false); const lastScan = useRef(0);
  const [pdfDoc, setPdfDoc] = useState(null); const [vaultOpen, setVaultOpen] = useState(true); const [customPdfs, setCustomPdfs] = useState(() => lsGet("tripzy_custom_pdfs", []).map((x) => ({ id: x.id, name: x.name, url: x.dataUrl, code: x.code, custom: true })));
  const [livePos, setLivePos] = useState(null); const lastPush = useRef(0);
  const [geo, setGeo] = useState({}); const [legInfo, setLegInfo] = useState([]); const [mapBusy, setMapBusy] = useState(false); const [liveAddr, setLiveAddr] = useState(""); const [boardGeo, setBoardGeo] = useState(undefined); const [staysSrc, setStaysSrc] = useState("");
  const [customOpen, setCustomOpen] = useState(false); const [cName, setCName] = useState(""); const [cArea, setCArea] = useState(""); const [cRate, setCRate] = useState("");
  const [chips, setChips] = useState({ price: true, stars: false, beach: false, pool: false, budget: false });
  const [email, setEmail] = useState(""); const [phone, setPhone] = useState(""); const [paxList, setPaxList] = useState([]);
  const [dark, setDark] = useState(false); /* Always boots in White / Light mode: prefers-color-scheme and any stored "dark" flag are ignored. Dark only when the traveller switches it on during this session. */
  useEffect(() => { try { document.documentElement.classList.remove("dark"); document.documentElement.style.colorScheme = "light"; if (localStorage.getItem("tripzy_theme") === "dark") localStorage.setItem("tripzy_theme", "light"); } catch { /* storage blocked */ } }, []);
  const setTheme = useCallback((v) => { setDark(!!v); try { localStorage.setItem("tripzy_theme", v ? "dark" : "light"); } catch { /* storage blocked */ } }, []);
  const toggleTheme = useCallback(() => setDark((d) => { const n = !d; try { localStorage.setItem("tripzy_theme", n ? "dark" : "light"); } catch { /* storage blocked */ } return n; }), []);
  useEffect(() => { try { document.body.style.backgroundColor = dark ? "#020617" : ""; document.documentElement.style.colorScheme = dark ? "dark" : "light"; document.documentElement.classList.toggle("dark", dark); } catch { /* no DOM */ } }, [dark]);
  const [admin, setAdmin] = useState(null); const [adminModal, setAdminModal] = useState(false); const [activeCode, setActiveCode] = useState(""); const [lookBusy, setLookBusy] = useState(false);
  const [gst, setGst] = useState(false); const [gstin, setGstin] = useState("");
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [city, setCity] = useState("Goa"); const [cityIn, setCityIn] = useState("");
  const [stayPool, setStayPool] = useState(HOTEL_IMGS); const [stays, setStays] = useState([]); const [staysBusy, setStaysBusy] = useState(false); const [staysNote, setStaysNote] = useState(null);
  const [search, setSearch] = useState(""); const [moreOpen, setMoreOpen] = useState({ trending: 0, weekend: 0 }); const [vw, setVw] = useState(() => (typeof window !== "undefined" ? window.innerWidth : 1024)); useEffect(() => { const h = () => setVw(window.innerWidth); window.addEventListener("resize", h); return () => window.removeEventListener("resize", h); }, []); const [immersive, setImmersive] = useState(null); const [xrStay, setXrStay] = useState(null);
  const [tm, setTm] = useState("Buses"); const [tFrom, setTFrom] = useState("Bengaluru"); const [tTo, setTTo] = useState("Goa");
  const [tDate, setTDate] = useState(() => new Date(Date.now() + 864e5).toISOString().slice(0, 10)); const [tRet, setTRet] = useState(""); const [tPax, setTPax] = useState("2");
  const [tRes, setTRes] = useState([]); const [tBusy, setTBusy] = useState(false); const [tNote, setTNote] = useState(null);
  const [cart, setCart] = useState(null);
  const [codes, setCodes] = useState(() => lsGet("tripzy_codes", []));
  const [saved, setSaved] = useState(() => lsGet("tripzy_saved", []));
  const [myTrips, setMyTrips] = useState([]);
  const [bkSel, setBkSel] = useState(0); const [offlineMaps, setOfflineMaps] = useState(true); const [reminders, setReminders] = useState(true); const [draftCode, setDraftCode] = useState(""); const [lock, setLock] = useState(false);
  const [code, setCode] = useState(() => { try { return localStorage.getItem(LS_KEY) || ""; } catch { return ""; } });
  const [booking, setBooking] = useState(null);
  const [lookup, setLookup] = useState(""); const [lastSeen, setLastSeen] = useState("");

  // map node selector
  const [mapIdx, setMapIdx] = useState(0);
  const [pick, setPick] = useState(() => { const a = new Date(); a.setHours(0, 0, 0, 0); a.setDate(a.getDate() + 7); const b = new Date(a); b.setDate(b.getDate() + 3); return { ci: a, co: b }; });

  // build
  const [bStep, setBStep] = useState(0); const cancelled = useRef(false);

  // chat
  const [chat, setChat] = useState([
    { r: "me", t: "Any quiet local breakfast spot within a 10-minute walk of our first stop?" },
    { r: "ai", t: "Here is a great neighborhood eatery 6 minutes away with quick service and authentic local breakfast:", sug: { kind: "stop", name: "Spice Route Local Kitchen", note: "Authentic breakfast · 5 min wait", walk: "6 min walk", cost: 250, replaces: 2 } }]);
  const [chatText, setChatText] = useState(""); const [chatBusy, setChatBusy] = useState(false); const chatEnd = useRef(null);
  const [legOrder, setLegOrder] = useState({ out: [], ret: [] });
  const [hiddenLegs, setHiddenLegs] = useState([]);
  const [agentNotes, setAgentNotes] = useState([]);


  const nights = Math.max(1, Math.round(((co || ci) - ci) / 864e5));
  const dates = `${dlabel(ci)}–${co ? dlabel(co) : ""}`;
  const go = (s) => { setHist((h) => [...h, screen]); setScreen(s); setMsg(""); window.scrollTo?.(0, 0); };
  const back = () => { const h = [...hist]; const p = h.pop() || "explore"; setHist(h); setScreen(p); setMsg(""); };
  const jump = (s) => { setHist([]); setScreen(s); setMsg(""); };

  /* ---- Active plan draft: auto-saved (itinerary, hotel, custom transport, reordered stops, edits, form) and restorable ---- */
  const DRAFT_KEY = "tripzy_active_plan_v1";
  const readDraft = () => { try { const a = sessionStorage.getItem(DRAFT_KEY) || localStorage.getItem(DRAFT_KEY); const d = a ? JSON.parse(a) : null; return d && d.v === 1 && d.trip && arr(d.trip.days).length ? d : null; } catch { return null; } };
  const [draft, setDraft] = useState(() => readDraft()); const [draftOn, setDraftOn] = useState(false); // draftOn: a plan was built or resumed in this session (the untouched sample trip is never saved)
  const planLive = draftOn && ["itinerary", "map", "confirm", "chat"].includes(screen) && !!trip && arr(trip.days).length > 0;
  useEffect(() => {
    if (!planLive) return;
    const h = setTimeout(() => {
      const d = { v: 1, savedAt: Date.now(), screen: screen === "chat" || screen === "confirm" ? "itinerary" : screen, form: { dest, pickup, adults, wish, budget, pace, group, byHood, homeStay, oneWay, ci: +ci, co: co ? +co : 0 }, trip };
      try { const j = JSON.stringify(d); try { sessionStorage.setItem(DRAFT_KEY, j); } catch {} localStorage.setItem(DRAFT_KEY, j); } catch {}
      setDraft(d);
    }, 400);
    return () => clearTimeout(h);
  }, [planLive, trip, dest, pickup, adults, wish, budget, pace, group, byHood, homeStay, oneWay, ci, co]); // eslint-disable-line
  const clearDraft = () => { setDraftOn(false); try { sessionStorage.removeItem(DRAFT_KEY); localStorage.removeItem(DRAFT_KEY); } catch {} setDraft(null); };
  const resumeDraft = () => {
    const d = draft || readDraft(); if (!d) return; const f = d.form || {};
    if (f.dest) setDest(f.dest); if (f.pickup) setPickup(f.pickup); if (f.adults) setAdults(String(f.adults)); setWish(f.wish ?? ""); if (f.budget != null) setBudget(String(f.budget));
    if (f.pace) setPace(f.pace); if (f.group) setGroup(f.group); setByHood(f.byHood !== false); setHomeStay(!!f.homeStay); setOneWay(!!f.oneWay);
    if (f.ci) setCi(new Date(f.ci)); if (f.co) setCo(new Date(f.co));
    setTrip(normalizeTrip(d.trip)); setDraftOn(true); setHist(["explore", "plan"]); setScreen(d.screen === "map" ? "itinerary" : (d.screen || "itinerary")); setMsg("");
  };
  /* ---- Browser Back: closes only the top-most sub-view (Room Visuals, 360 preview), then steps screens (Plan Ready -> planner form, Route Map -> itinerary). The draft is never wiped. ---- */
  const layers = (inspectStay != null ? 1 : 0) + (immersive ? 1 : 0) + (xrStay ? 1 : 0);
  const pushed = useRef({ screens: 0, layers: 0 }); const ignorePop = useRef([]); const popClosed = useRef(0); // ignorePop: expiry times of programmatic history moves whose popstate we must not act on
  const quietGo = (n) => { const exp = Date.now() + 1200; ignorePop.current.push(exp); /* history.go(n) fires ONE popstate */ try { window.history.go(n); } catch { ignorePop.current.length = 0; } };
  useEffect(() => { // a screen change made by go()/back() mirrors into the browser history
    const want = hist.length; const have = pushed.current.screens;
    if (want > have) { for (let i = have; i < want; i++) { try { window.history.pushState({ tz: 1 }, ""); } catch {} } }
    else if (want < have) quietGo(want - have);
    pushed.current.screens = want;
  }, [hist.length]);
  useEffect(() => {
    const have = pushed.current.layers;
    if (layers > have) { for (let i = have; i < layers; i++) { try { window.history.pushState({ tz: 1, layer: i + 1 }, ""); } catch {} } }
    else if (layers < have) { if (popClosed.current > 0) popClosed.current -= 1; else quietGo(layers - have); }
    pushed.current.layers = layers;
  }, [layers]);
  const popRef = useRef(null);
  popRef.current = () => {
    ignorePop.current = ignorePop.current.filter((t) => t > Date.now()); if (ignorePop.current.length) { ignorePop.current.shift(); return; }
    if (pushed.current.layers > 0) { popClosed.current += 1; if (xrStay) setXrStay(null); else if (immersive) setImmersive(null); else setInspectStay(null); return; }
    if (hist.length) { pushed.current.screens = hist.length - 1; const h = [...hist]; const p = h.pop(); setHist(h); setScreen(p); setMsg(""); }
  };
  useEffect(() => { const f = () => popRef.current && popRef.current(); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f); }, []);
  const st = booking?.status || "confirmed";
  const note = booking?.live_update_note || "Your Tripzy team has confirmed your itinerary. Boarding passes will appear here.";
  const confirmed = st === "confirmed" || st === "cab_assigned";
  const bcode = code || "TZ-48213";
  const act = booking?.itinerary_json?.journey ? booking.itinerary_json : trip;
  const cartNow = cart || { ...trip, kind: "plan", destination: dest, dates };
  const paxN = Math.min(12, Math.max(1, Math.round(Number(cartNow.travelers || adults)) || 1));
  const tripIntl = isInternationalDest(`${cartNow.destination || ""} ${dest || ""}`); const blankPax = { name: "", age: "", gender: "", nationality: "Indian", idType: "", idNumber: "" };
  const paxAt = (i) => ({ ...blankPax, ...(paxList[i] || {}) });
  const setPax = (i, k, v) => setPaxList((l) => { const n = Array.from({ length: paxN }, (_, x) => ({ ...blankPax, ...(l[x] || {}) })); n[i] = { ...n[i], [k]: v }; return n; });
  const phone10 = String(phone).replace(/\D/g, "").slice(-10);
  const checkPax = () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return "Enter a valid email for the lead traveler.";
    if (phone10.length !== 10) return "Enter the lead traveler's 10-digit mobile number.";
    for (let i = 0; i < paxN; i++) {
      const x = paxAt(i); const who = paxN > 1 ? `Traveler ${i + 1}: ` : "";
      if (x.name.trim().length < 2) return who + "enter the full name as on the ID.";
      const age = Number(x.age); if (!(age >= 1 && age <= 120)) return who + "enter a valid age.";
      if (!x.gender) return who + "select a gender.";
      const e = validateId(x.idType, x.idNumber, isInternationalTraveler(tripIntl, x.nationality)); if (e) return who + e; // the ID is optional: only a filled-in number is checked
    }
    return "";
  };

  const livePinStr = coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : "";
  const livePinQuery = coords ? `${coords.lat},${coords.lng}` : pickup;
  const liveBoarding = booking?.boarding_point || act.boardingPoint || pickup;
  const liveReturnBoarding = booking?.return_boarding_point || act.destDropPoint || `${dest.split(",")[0]} Bus Stand / Station`;

  useEffect(() => {
    const h = (e) => { console.warn("Tripzy: handled rejection", e.reason); e.preventDefault?.(); };
    window.addEventListener("unhandledrejection", h); return () => window.removeEventListener("unhandledrejection", h);
  }, []);

  /* GPS at "Starting from" with full street-level address resolution */
  const locateMe = async (opts) => {
    const auto = opts === true;
    setLocating(true); setMsg("");
    try {
      const c = await getPosition();
      const addr = await reverseGeocode(c);
      setCoords(c);
      setPickup(addr);
      if (!auto) setMsg("Exact street pickup & GPS coordinates locked.");
      return { c, addr };
    } catch {
      try {
        if (auto) throw new Error("auto: GPS only");
        const d = await (await fetch("https://api.bigdatacloud.net/data/reverse-geocode-client?localityLanguage=en")).json();
        if (d.latitude == null) throw new Error("no ip location");
        const c = { lat: d.latitude, lng: d.longitude };
        const addr = await reverseGeocode(c);
        setCoords(c);
        setPickup(addr);
        setMsg("Browser GPS was blocked, so network location was used. Edit street/landmark if needed.");
        return { c, addr };
      } catch {
        if (!auto) setMsg("Allow location permission in your browser or type your exact pickup address.");
        return null;
      }
    } finally {
      setLocating(false);
    }
  };

  /* Hotels: lock a Fixed Stay, unlock it, add a custom one, or load more real properties */
  const rooms = Math.max(1, Math.ceil((Number(adults) || 1) / 2));
  const fixStay = (idx) => { setTrip((t) => fixStayIn(t, idx)); setInspectStay(null); setMsg(""); };
  const unfixStay = () => setTrip((t) => ({ ...t, selectedStayFixed: false }));
  const addCustomStay = () => {
    const nm = cName.trim(); const rate = Math.round(Number(cRate) || 0);
    if (!nm || rate <= 0) { setMsg("Type your hotel name and its rate per night."); return; }
    const short = (trip.subtitle || dest).split(",")[0];
    const opt = cleanStay({ name: nm, area: cArea.trim() || short, type: "Hotel", stars: 3, rating: 4, perNight: rate, roomType: "Room as per your booking", amenities: ["Your own choice"], note: "Custom hotel added by you · Tripzy confirms availability", custom: true }, nights, rooms, short);
    setTrip((t) => { const opts = [...(t.stayOptions || []), opt]; return fixStayIn({ ...t, stayOptions: opts }, opts.length - 1); });
    setCName(""); setCArea(""); setCRate(""); setCustomOpen(false); setMsg("");
  };
  const loadMoreHotels = async () => {
    if (moreBusy || trip.noStay) return;
    if ((trip.stayOptions || []).some((x) => x.source === "hotelbeds")) { setMsg("These are all the live Hotelbeds stays available for your dates."); return; }
    setMoreBusy(true); setMsg("");
    const short = (trip.subtitle || dest).split(",")[0]; const have = (trip.stayOptions || []).map((x) => x.name);
    const seen = new Set(have.map((x) => x.toLowerCase()));
    let fresh = [];
    try {
      const r = await fetchHotels({ dest, ci, nights, pax: Math.max(1, Number(adults) || 1), rooms, exclude: have, pageToken: hotelTok.current, student: group === "Student" || STUDENT_RE.test(wish) });
      hotelTok.current = r.next || ""; fresh = r.list.filter((x) => !seen.has(x.name.toLowerCase()));
    } catch {
      fresh = makeStays(short, nights, rooms, 1).filter((x) => !seen.has(x.name.toLowerCase()));
    }
    if (!fresh.length) { setMsg("No more new hotels found for this destination right now."); setMoreBusy(false); return; }
    setTrip((t) => { const sel = t.stayOptions?.[t.selectedStayIdx || 0]; const opts = [...(t.stayOptions || []), ...fresh]; const si = Math.max(0, opts.findIndex((x) => x === sel)); return priceTrip({ ...t, stayOptions: opts, selectedStayIdx: si }); });
    setMoreBusy(false);
  };

  /* Build trip via Gemini */
  const build = async () => {
    if (!dest.trim() || !pickup.trim()) { setMsg("Add a destination and starting pickup location."); return; }
    cancelled.current = false; setBStep(0); go("building");
    const timer = setInterval(() => setBStep((s) => Math.min(s + 1, 3)), 2200);
    const d0 = await resolvePlace(dest); if (d0 !== dest) setDest(d0);
    const bnum = Number(budget) || 0;
    const noStay = homeStay || NO_STAY_RE.test(wish);
    const isOneWay = oneWay || ONE_WAY_RE.test(wish);
    const pax = Math.min(12, Math.max(1, Math.round(Number(adults)) || 1));
    const autoMode = (bnum && bnum < 4500) || pax <= 1;

    const student = group === "Student" || STUDENT_RE.test(wish);
    // Road distance (Nominatim + haversine) decides the transport band: <300 km, 300-1200 km, >1200 km
    const km = await Promise.race([
      Promise.all([geoCode(coords ? `${coords.lat},${coords.lng}` : pickup), geoCode(d0)]).then(([a, b]) => (a && b ? Math.round(kmBetween(a, b) * 1.3) : 0)).catch(() => 0),
      new Promise((r) => setTimeout(() => r(0), 7000)),
    ]);
    const fb0 = sampleTrip(d0, pickup, nights, { budget: bnum, noStay, oneWay: isOneWay, pax, wish, km, student });
    const legs0 = isOneWay ? 1 : 2; const hops0 = isOneWay ? 2 : 4; const rooms0 = Math.ceil(pax / 2);
    const maxTr = bnum ? Math.max(0, Math.floor(bnum / 1.03 - fb0.transfer.hop * hops0 - (noStay ? 0 : 450 * nights * rooms0 + 200))) : 0;
    const maxStayTot = bnum && !noStay ? Math.max(0, Math.floor(bnum / 1.03 - fb0.transfer.hop * hops0 - Math.min(...fb0.transportOptions.map((o) => o.totalFare)) - 200)) : 0;
    const hotelsP = noStay ? Promise.resolve(null) : fetchHotels({ dest: d0, ci, nights, pax, rooms: rooms0, maxPN: maxStayTot ? Math.floor(maxStayTot / (nights * rooms0)) : 0, student });
    const band = km > 1200 ? "VERY LONG route (over 1200 km): suggest a domestic flight ONLY if the total budget clearly permits it (the flight fare for all travelers must still leave enough for stay and food); otherwise use a 3AC / Sleeper train." : km >= 300 ? "MEDIUM-TO-LONG route (300-1200 km): recommend Sleeper, 3AC or 2AC trains as the best balance of cost and comfort, with AC sleeper buses as the cheaper alternative; a flight only when the budget is high." : km > 0 ? "SHORT route (under 300 km): prioritise AC buses, cabs or local trains." : "Estimate the road distance yourself and apply these bands: under 300 km AC buses, cabs or local trains; 300-1200 km Sleeper / 3AC / 2AC trains; over 1200 km or high budgets a domestic flight only if the budget permits.";
    const rules = [
      `TRANSPORT SELECTION by distance${km ? ` (route is about ${km} km by road)` : ""}: ${band} Always give realistic INR fares for the chosen mode.`,
      "TRAVEL-AGENT QUALITY: cluster nearby attractions on the same day and order stops geographically; put a realistic travel time in each stop's \"walk\" (for example \"15 min by auto\"); respect opening hours (most sights 9 AM to 6 PM) and meal breaks (lunch 12:30-2:30 PM); 3 to 5 stops per day; give every outdoor stop a short indoor \"planB\"; add \"tips\" with the weather for the travel month, a tailored packing checklist (type packing, with items), and local safety, scam and etiquette notes.",
      "GROUNDING: name only real, well-known places, markets, dishes and eateries that exist in that city; if unsure whether a specific eatery exists, name the dish and the neighbourhood instead. Give concrete picks (a named dish, a named lane, a named viewpoint), never \"explore local cuisine\". Never place two meals in one meal window, never return to a neighbourhood you already left that day, and never schedule a temple, fort or museum outside its usual hours.",
      "BUDGET OPTIMIZATION: keep transport + stay + food/activities + the 3% service fee within the budget, split realistically (roughly 30-40% intercity transport, 25-35% stay, 20-30% food and local activities, the rest buffer).",
      student ? "STUDENT TRIP (tight college budget): stays must be budget hostels, backpacker dorms, university guest houses or affordable homestays, never hotels above a standard student range. Transport must be Sleeper / 3AC trains, state-transport or economy sleeper buses (descriptive names only) or shared cabs, and avoid flights unless the distance is massive and the fare matches the train cost. Activities and food: affordable street food, local eateries, free or low-cost sightseeing (nature trails, monuments, beaches, student discounts); no fine dining or tourist traps. Tailor the plan for a young, active group." : "",
      bnum ? `STRICT total budget ₹${bnum} (the traveler's hard limit): the sum of ALL costs (doorstep transfer + intercity transport + stay + activities + 3% Tripzy service fee) MUST stay within ₹${bnum}. Every transportOptions[].totalFare must be at most ₹${maxTr} (fare for ALL ${pax} traveler${pax > 1 ? "s" : ""}, ${isOneWay ? "one-way" : "round trip"}).${noStay ? "" : ` Hotels are priced separately.`} Never offer a transport mode that cannot fit.` : "",
      `TRANSPORT IS DECIDED BY YOU FROM THE TRAVELER'S REQUEST. The traveler has no transport picker. Read "${wish}": if it names a mode (train, flight, AC sleeper bus, private cab) plan exactly that mode as transportOptions[0]. If no mode is named, make transportOptions[0] the best mode that fits the budget (rail or bus for tight budgets, flights only when the budget clearly allows or the route is very long). Also include 2-3 other within-budget modes after it so the Tripzy Assistant can switch later.`,
      noStay
        ? "IMPORTANT: The traveler is going home or staying at their own place. Do NOT include any hotel stay, sightseeing stops, or food stops—only transit legs. Stay cost = 0, Entry & activities = 0, days = [], stayOptions = []."
        : `Include EVERY specific place mentioned in the user's wishes ("${wish}") in the day-by-day itinerary in a logical geographical route order! Return "stayOptions" as an empty array []: hotels are fetched separately from live rate data.`,
      isOneWay
        ? "IMPORTANT: The user explicitly does NOT want a return journey (one-way trip only). Set returnJourney = [] and calculate intercity transport for ONE-WAY only."
        : `Include a 3-step "returnJourney" bringing the traveler back from "${d0}" to "${pickup}" on ${co ? dlabel(co) : "the return date"}.`,
      `Doorstep transfer: use ${autoMode ? "an Auto / Metro Feeder (₹60-₹180 per hop)" : "a Private Cab (₹450-₹850 per hop)"}.`,
      festiveFor(ci) ? "Peak festive window: include realistic surge pricing." : "",
      "All prices are estimates in ₹. NEVER mention third-party operator or booking brand names (no IRCTC, RedBus, KSRTC, APSRTC, VRL, SRS, IndiGo, Air India, Akasa, SpiceJet, Vistara, Uber, Ola, Rapido, MakeMyTrip, Goibibo); use descriptive names such as Overnight Sleeper Bus or Superfast Rail.",
    ].filter(Boolean).join(" ");

    const prompt = `You are ${student ? "Tripzy Student, an expert budget-travel planner for college students and backpackers in India" : "Tripzy, an intelligent, budget-conscious Indian travel planner and logistics expert"}. Plan a customized ${isOneWay ? "ONE-WAY" : "ROUND-TRIP"} itinerary starting from exact pickup "${pickup}"${coords ? ` (GPS ${coords.lat}, ${coords.lng})` : ""} to "${d0}", dates ${dates} (${nights} nights), ${pax} travelers, ${group}, pace ${pace}, total budget ₹${budget || "flexible"}.
User's exact request: "${wish}"
${rules}
${byHood ? `NEIGHBORHOOD GROUPING: put the neighborhood/zone of every stop in "zone" (e.g. "North Goa · Baga–Calangute–Anjuna", "South Goa · Palolem–Agonda", "Old Mysuru · Palace & Market"). Keep stops of the same zone consecutive within a day so the traveler never zig-zags across town, and make "walk" the realistic transit time from the previous stop.` : ""}
Return ONLY valid JSON matching this exact schema:
{
  "title": string,
  "subtitle": string,
  "totalCost": number,
  "avgTransit": string,
  "boardingPoint": string,
  "destDropPoint": string,
  "transportOptions": [{"mode": "Trains"|"Buses"|"Flights"|"Cabs", "name": string, "cls": string, "duration": string, "totalFare": number, "boardingPoint": string, "destDropPoint": string, "note": string}],
  "stayOptions": [],
  "breakdown": [{"label": string, "amount": number}],
  "journey": [{"t": string, "s": string}],
  "returnJourney": [{"t": string, "s": string}],
  "days": [{"title": string, "stops": [{"time": string, "mins": number, "cost": number, "name": string, "note": string, "walk": string, "zone": string, "planB": string}]}],
  "tips": [{"type": "weather"|"packing"|"safety"|"etiquette"|"backup"|"tip", "text": string, "items": [string]}]
}`;

    let t; let live = null;
    let aiWarning = "";
    try {
      const [raw, live0] = await Promise.all([gemini([{ role: "user", parts: [{ text: prompt }] }], { json: true }), hotelsP.catch(() => null)]);
      live = live0;
      t = JSON.parse(raw.replace(/```json|```/g, "").trim());
      if (!t.journey || !t.breakdown || (!noStay && !t.days?.length)) throw new Error("Incomplete AI JSON");
      if (!t.transportOptions?.length) t.transportOptions = fb0.transportOptions;
      if (byHood) t.days = arr(t.days).map((d) => ({ ...d, stops: groupByZone(arr(d.stops)) }));
      if (!noStay) t.stayOptions = live?.list?.length ? live.list : fb0.stayOptions;
      t.noStay = noStay;
      t.oneWay = isOneWay;
      t.transfer = fb0.transfer;
      t.selectedTransportIdx = 0;
      t.selectedStayIdx = 0;
      t.selectedStayFixed = false;
      t.nights = nights; t.rooms = rooms0;
      t.subtitle = t.subtitle || d0.split(",")[0];
      if (isOneWay) t.returnJourney = [];
      t = normalizeTrip(t);
      t = fitToBudget(t, { budget: bnum, pax, nights, wish, pickup, dest: d0, short: d0.split(",")[0], fb: fb0, km, student });
    } catch (err) {
      aiWarning = friendlyErr(err);
      live = live || await hotelsP.catch(() => null);
      t = normalizeTrip(fb0);
      if (!noStay && live?.list?.length) t = fitToBudget(normalizeTrip({ ...fb0, note: "", stayOptions: live.list, selectedStayIdx: 0, selectedStayFixed: false }), { budget: bnum, pax, nights, wish, pickup, dest: d0, short: d0.split(",")[0], fb: fb0, km, student });
      t.note = `${t.note ? t.note + " " : ""}Because ${aiWarning}, Tripzy's offline budget planner built this plan. Tap Build Trip again later for an AI-tailored version.`;
    }
    clearInterval(timer);
    if (cancelled.current) return;
    if (live?.liveNote?.kind === "error") t.note = `${t.note ? t.note + " " : ""}${live.liveNote.text}`;
    hotelTok.current = live?.next || ""; t.travelers = pax;
    setTrip(t); setDraftOn(true); setBStep(4);
    setAgentNotes(t.tips?.length ? t.tips : offlineTips(ci, t.subtitle || d0.split(",")[0]));
    setChat([{ r: "ai", t: `Your ${t.subtitle || d0} itinerary is ready. Pick a hotel from the list, drag stops to reorder them, tap a quick action, or type here (for example "switch to train") to change transport or stops.` }]);
    setTimeout(() => { if (!cancelled.current) { setHist(["explore", "plan"]); setScreen("itinerary"); } }, 500);
  };

  /* Booking */
  const newCode = () => "TZ-" + String(Math.floor(10000 + Math.random() * 90000));
  const toPayment = async () => {
    const bad = checkPax(); if (bad) { setMsg(bad); return; }
    setMsg(""); setSaving(true);
    let c = newCode(); for (let i = 0; i < 6; i++) { let hit = null; try { hit = await dbGet(c); } catch { hit = null; } if (!hit) break; c = newCode(); }
    setSaving(false); setDraftCode(c); go("payment");
  };
  const requestQuote = async () => {
    const c = draftCode || newCode();
    if (booking && booking.booking_code === c) { go("trip"); return; }
    setSaving(true); setMsg("");
    const stayRaw = cartNow.noStay ? null : (cartNow.stayOptions?.[cartNow.selectedStayIdx] || cartNow.stay || null);
    const chosenStay = stayRaw ? { ...stayRaw, fixed: !!cartNow.selectedStayFixed, nights, rooms } : null;
    const chosenTransport = cartNow.transportOptions?.[cartNow.selectedTransportIdx] || null;
    const row = {
      booking_code: c, traveler_name: paxAt(0).name.trim() || "Sample Traveler", phone: "+91 " + (phone10 || "00000 00000"),
      pickup_location: coords ? `${pickup} (${osmPin(coords.lat, coords.lng)})` : pickup,
      boarding_point: chosenTransport?.boardingPoint || cartNow.boardingPoint || "",
      return_boarding_point: cartNow.oneWay ? "" : (chosenTransport?.destDropPoint || cartNow.destDropPoint || ""),
      destination: cartNow.destination || dest, dates: cartNow.dates || dates, travelers_count: String(paxN), budget: String(cartNow.kind === "plan" ? budget : cartNow.totalCost),
      itinerary_json: { ...cartNow, chosenTransport, plannedTransport: chosenTransport, chosenStay, stay: chosenStay, selectedStayFixed: !!cartNow.selectedStayFixed, selectedTransportIdx: cartNow.selectedTransportIdx ?? 0, selectedStayIdx: cartNow.selectedStayIdx ?? 0, startISO: cartNow.startISO || isoDay(ci), endISO: cartNow.endISO || isoDay(co || ci), budgetTarget: Number(budget) || 0, estimated: true, lockToken: lock ? 99 : 0 }, status: "verifying_availability",
      live_update_note: lock ? "Quote requested with a ₹99 refundable lock-in token. Final fare & seat availability confirmed by Tripzy before payment." : STATUS_NOTE.verifying_availability,
    };
    /* Passenger manifest + auto-generated management segments + readable approved plan, saved at the exact moment of booking */
    const ij = row.itinerary_json; const passengers = Array.from({ length: paxN }, (_, i) => { const x = paxAt(i); return { index: i + 1, lead: i === 0, name: x.name.trim(), age: Number(x.age), gender: x.gender, nationality: x.nationality, international: isInternationalTraveler(tripIntl, x.nationality), id_type: isInternationalTraveler(tripIntl, x.nationality) ? "Passport" : x.idType, id_number: x.idNumber.replace(/\s+/g, "").toUpperCase(), ...(i === 0 ? { phone: row.phone, email: email.trim() } : {}) }; });
    ij.passengers = passengers; ij.contact = { phone: row.phone, email: email.trim() }; ij.userNotes = cartNow.kind === "plan" ? wish : ""; ij.returnBoardingPoint = row.return_boarding_point || "";
    const managed = buildSegments(c, ij);
    const summary = planSummary(c, ij, managed, { destination: row.destination, dates: row.dates, travelers: row.travelers_count, pickup: row.pickup_location, boarding: row.boarding_point, returnBoarding: row.return_boarding_point, notes: ij.userNotes });
    ij.managed_segments = managed; ij.approved_plan_summary = summary; row.managed_segments = managed; row.approved_plan_summary = summary;
    try { await dbInsert(row); } catch (e) { setSaving(false); setMsg("Couldn't save your request: " + e.message); return; }
    setSaving(false); sync(); setBooking(normRow(row)); setCode(c); addCode(c); setDraftCode(""); setCartItems([]);
    try { localStorage.setItem(LS_KEY, c); } catch {}
    go("trip");
  };
  const pay = async () => {
    setSaving(true);
    const patch = { status: "payment_verifying", live_update_note: "Payment submitted — Tripzy team is verifying & issuing your tickets" };
    try { if (code) await dbPatch(code, patch); } catch (e) { setSaving(false); setMsg("Couldn't update your booking: " + e.message); return; }
    setSaving(false); sync(); setBooking((b) => ({ ...(b || {}), ...patch })); go("trip");
  };
  const loadBooking = useCallback(async (c0) => {
    const c = (c0 || "").trim().toUpperCase(); if (!c) return null;
    let d = null; try { d = await dbGet(c); } catch { return null; }
    sync(); if (!d) return null;
    setBooking(d); setCode(c); addCode(c); if (d.itinerary_json?.journey?.length) setTrip(d.itinerary_json); if (d.last_seen_at) setLastSeen(d.last_seen_at);
    try { localStorage.setItem(LS_KEY, c); } catch {}
    return d;
  }, []);
  useEffect(() => { let deep = ""; try { deep = new URLSearchParams(window.location.search).get("code") || ""; } catch { /* no URL */ } if (!deep && code && !booking) loadBooking(code); /* eslint-disable-next-line */ }, []);

  /* Poll every 3 s (Trip details, Disruption, Map) */
  useEffect(() => {
    if (!code || !["trip", "alert", "map", "trips"].includes(screen)) return;
    const id = setInterval(async () => { try { const d = await dbGet(code); if (d) setBooking((b) => ({ ...(b || {}), ...d })); } catch {} }, 3000);
    return () => clearInterval(id);
  }, [code, screen]);

  /* Live tracking is gated to confirmed bookings only (status confirmed / cab_assigned) and stops automatically when the trip ends */
  const tracking = !!code && isLiveBooking(booking) && !tripEnded(booking);
  const checkIn = useCallback(async (silent) => {
    if (!code) { if (!silent) setMsg("Book a trip first, then you can check in."); return; }
    if (!tracking) { if (!silent) setMsg(isLiveBooking(booking) ? "Your trip is complete, so live tracking has stopped." : "Live tracking starts once Tripzy confirms your booking."); return; }
    let c; try { c = await getPosition(); } catch { if (!silent) setMsg("Allow location access to check in."); return; }
    try {
      const iso = new Date().toISOString(); const loc = osmPin(c.lat, c.lng);
      setLivePos(c); lastPush.current = Date.now();
      await dbPatch(code, { current_location: loc, last_seen_at: iso });
      setLastSeen(iso); setBooking((b) => (b ? { ...b, current_location: loc, last_seen_at: iso } : b)); if (!silent) setMsg("Location shared with Tripzy Support.");
    } catch { if (!silent) setMsg("Couldn't reach Tripzy to share your location. Try again in a moment."); }
  }, [code, tracking, booking]);
  useEffect(() => {
    if (!tracking) { setLivePos(null); return undefined; }
    let wid = null;
    if (navigator.geolocation?.watchPosition) {
      wid = navigator.geolocation.watchPosition(async (pos) => {
        const c = { lat: pos.coords.latitude, lng: pos.coords.longitude }; setLivePos(c);
        if (Date.now() - lastPush.current < 30000) return; lastPush.current = Date.now();
        const iso = new Date().toISOString(); const loc = osmPin(c.lat, c.lng);
        try { await dbPatch(code, { current_location: loc, last_seen_at: iso }); setLastSeen(iso); setBooking((b) => (b ? { ...b, current_location: loc, last_seen_at: iso } : b)); } catch { /* retry on next fix */ }
      }, () => {}, { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
    }
    const id = setInterval(() => checkIn(true), 60000); // heartbeat while stationary
    return () => { if (wid !== null) navigator.geolocation.clearWatch(wid); clearInterval(id); };
  }, [tracking, code]);

  /* Master journey: verify the next pending leg (scanner or simulate) and sync progress to Supabase */
  const verifyNext = async (row) => {
    if (!row) return { ok: false, msg: "No booking selected. Load a booking first." };
    if (!isLiveBooking(row)) return { ok: false, msg: "Legs can only be verified once the booking is confirmed." };
    const j = row.itinerary_json || {}; const segs = segmentsOf(j); const done = (j.progress?.done || []).filter((k) => segs.some((x) => x.k === k));
    const next = segs.find((x) => !done.includes(x.k)); if (!next) return { ok: false, msg: "All legs are already verified. Journey complete." };
    const nj = { ...j, progress: { done: [...done, next.k], at: { ...(j.progress?.at || {}), [next.k]: new Date().toISOString() } } };
    try { await dbPatch(row.booking_code, { itinerary_json: nj }); } catch (e) { return { ok: false, msg: "Couldn't sync to Tripzy: " + e.message }; }
    const upd = (b) => (b && b.booking_code === row.booking_code ? { ...b, itinerary_json: nj } : b);
    setBooking(upd); setMyTrips((l) => l.map(upd)); sync();
    const left = segs.length - done.length - 1; const after = segs.find((x) => ![...done, next.k].includes(x.k));
    return { ok: true, msg: `Verified: ${next.label}.${left > 0 ? ` Next: ${after.label}.` : " Journey complete. Live tracking has stopped."}` };
  };
  const rowFor = async (c) => { if (!c) return null; if (booking?.booking_code === c) return booking; const t = myTrips.find((x) => x.booking_code === c); if (t) return t; try { return await dbGet(c); } catch { return null; } };
  const runVerify = async (c) => { setScanBusy(true); const r = await verifyNext(await rowFor(c)); setScanMsg(r.msg); setScanBusy(false); };
  const onQrDetected = (text) => {
    if (Date.now() - lastScan.current < 4000 || !String(text).startsWith("TZ1|")) return; lastScan.current = Date.now();
    const c = String(text).split("|")[1]; setScanner((x) => ({ ...(x || {}), code: c })); runVerify(c);
  };
  const openScanner = (c) => { setScanMsg(""); setScanner({ code: c || code || myTrips[0]?.booking_code || "" }); };
  const uploadPdf = (file) => uploadPdfFor(file, code);
  const uploadPdfFor = (file, forCode) => {
    if (!file || file.type !== "application/pdf") { setMsg("Choose a PDF file."); return; }
    if (file.size > 8 * 1024 * 1024) { setMsg("That PDF is over 8 MB."); return; }
    const rd = new FileReader();
    rd.onload = () => {
      const item = { id: "c" + Date.now(), name: file.name.replace(/\.pdf$/i, ""), dataUrl: String(rd.result), code: forCode || "" };
      setCustomPdfs((l) => { const nl = [...l, { id: item.id, name: item.name, url: item.dataUrl, code: item.code, custom: true }]; lsSet("tripzy_custom_pdfs", nl.filter((x) => x.url.length < 1.4e6).map((x) => ({ id: x.id, name: x.name, dataUrl: x.url, code: x.code }))); return nl; });
      setMsg("PDF added to your vault.");
    };
    rd.readAsDataURL(file);
  };

  /* Chat: modify stops, swap hotels, or switch transport mode, always previewing the budget impact */
  useEffect(() => { chatEnd.current?.scrollIntoView?.({ behavior: "smooth" }); }, [chat]);
  const chatCtx = { dest, pickup, nights, pax: Math.max(1, Number(adults) || 1), budget: Number(budget) || 0 };
  const agentCtx = { ...chatCtx, dates, startISO: isoDay(ci), group, pace, wish };
  useEffect(() => { const n = ensureIds(trip); if (n !== trip) setTrip(n); }, [trip]);
  /* After any drag, add, edit or remove: re-sequence the day, recalculate timings and sync the live budget */
  const commitDays = (days) => setTrip((t) => rebuildTrip(t, days, arr(t.days).map((d) => dayStartOf(d.stops))));
  const askAgent = (text) => { go("chat"); sendChat(text); };
  const undoAgent = (i) => { const u = chat[i]?.agent?.undo; if (!u) return; setTrip(u); setChat((x) => x.map((mm, k) => (k === i ? { ...mm, agent: { ...mm.agent, undo: null, undone: true, changed: false } } : mm))); };
  const sendChat = async (text) => {
    const m = (text ?? chatText).trim(); if (!m || chatBusy) return;
    setChatText(""); setChatBusy(true);
    const next = [...chat, { r: "me", t: m }]; setChat(next);
    const B = chatCtx.budget; const cur = priceTrip(trip);
    const stayRoom = B && !trip.noStay ? Math.max(0, Math.floor(B / 1.03 - (cur.breakdown[0].amount + cur.breakdown[1].amount + cur.breakdown[3].amount))) : 0;
    const trRoom = B ? Math.max(0, Math.floor(B / 1.03 - (cur.breakdown[0].amount + cur.breakdown[2].amount + cur.breakdown[3].amount))) : 0;
    const label = AGENT_CHIPS.includes(m) ? m : null; const issues = analyzeTrip(trip, chatCtx);
    try {
      /* Stateful agent: the CURRENT itinerary (including manual drag-and-drop edits) is sent on every request and edited in place */
      const res = await runAgent({ message: CHIP_PROMPTS[m] || m, trip, ctx: agentCtx, history: chat, issues });
      const ap = applyAgentItinerary(trip, res.updated_itinerary, agentCtx);
      if (ap.changed) setTrip(ap.trip);
      if (res.alerts_and_tips.length) setAgentNotes(res.alerts_and_tips);
      setChat((x) => [...x, { r: "ai", t: res.agent_message || (ap.changed ? "I updated your plan." : "Your plan already looks good."), agent: { actions: res.actions_taken, alerts: res.alerts_and_tips, undo: ap.changed ? trip : null, total: ap.trip.totalCost, changed: ap.changed } }]);
    } catch (err) {
      const errNote = friendlyErr(err);
      if (label) {
        const off = offlineAgent(trip, label, agentCtx); const changed = JSON.stringify([off.trip.days, off.trip.selectedStayIdx, off.trip.selectedTransportIdx]) !== JSON.stringify([trip.days, trip.selectedStayIdx, trip.selectedTransportIdx]);
        if (changed) setTrip(off.trip); if (off.alerts_and_tips.length) setAgentNotes(off.alerts_and_tips);
        setChat((x) => [...x, { r: "ai", t: off.agent_message, agent: { actions: off.actions_taken, alerts: off.alerts_and_tips, undo: changed ? trip : null, total: off.trip.totalCost, changed, offline: true, errNote } }]);
        setChatBusy(false); return;
      }
      setChat((x) => [...x, { r: "ai", t: `The AI assistant couldn't answer: ${errNote}. Here's a quick offline suggestion instead.`, errNote }]);
      const short = dest.split(",")[0]; const rooms = Math.ceil(chatCtx.pax / 2);
      const wantsStay = /hotel|stay|room|resort|homestay|hostel|lodge/i.test(m);
      const tMode = preferredMode(m) || (/transport|switch|travel by/i.test(m) ? "Trains" : null);
      if (wantsStay && !trip.noStay) {
        const cheap = /cheap|budget|low|afford|less|save/i.test(m); const beach = /beach|sea|coast|shore/i.test(m);
        const cap = stayRoom ? Math.floor(stayRoom / (nights * rooms)) : Infinity; const curName = trip.stayOptions?.[trip.selectedStayIdx || 0]?.name;
        const pool = makeStays(short, nights, rooms, 1).filter((x) => x.name !== curName && x.perNight <= cap);
        const pickFrom = (beach ? pool.filter((x) => /beach|sea|coast|shore/i.test(x.area + " " + x.amenities.join(" "))) : []).concat(pool);
        const pick = (cheap ? pool[0] : pickFrom[0]) || [...makeStays(short, nights, rooms, 1)].sort((a, b) => a.perNight - b.perNight)[0];
        setChat((x) => [...x, { r: "ai", t: cheap ? `Here is a cheaper stay option in ${short}:` : beach ? `Here is a stay close to the beach in ${short}:` : `Here is another stay option in ${short}:`, sug: { kind: "stay", name: pick.name, area: pick.area, type: pick.type, stars: pick.stars, rating: pick.rating, roomType: pick.roomType, amenities: pick.amenities, note: pick.note, perNight: pick.perNight, cost: pick.perNight * nights * rooms } }]);
      } else if (wantsStay) {
        setChat((x) => [...x, { r: "ai", t: "This plan is a home journey with no stay. Turn off Going Home / Own Stay and rebuild to add a hotel." }]);
      } else if (tMode) {
        const alt = sampleTrip(dest, pickup, nights, { budget: 0, noStay: !!trip.noStay, oneWay: !!trip.oneWay, pax: chatCtx.pax, wish: "" }).transportOptions.find((o) => o.mode === tMode);
        setChat((x) => [...x, { r: "ai", t: `We can switch your intercity travel to ${tMode}:`, sug: { kind: "transport", mode: tMode, name: alt?.name || `${tMode.slice(0, -1)} Express`, area: short, note: alt?.note || `${trip.oneWay ? "One-way" : "Round-trip"} estimate`, cost: alt?.totalFare || 1500 } }]);
      } else {
        setChat((x) => [...x, { r: "ai", t: `Here is a helpful local option near ${short}:`, sug: trip.days?.length ? { kind: "stop", name: `Local eatery near ${short}`, note: "Short wait, regional menu", walk: "7 min walk", cost: 300, replaces: 2 } : null }]);
      }
    }
    setChatBusy(false);
  };

  const applySuggestion = (sug) => {
    const r = applySugToTrip(trip, sug, chatCtx);
    if (!r.ok) { setMsg(r.msg); return; }
    setTrip(r.trip); setMsg(r.msg);
  };

  const roomOf = (n = "") => (n.match(/Room\s*(\d+)/i) || [])[1];

  /* My Trips / Profile data */
  useEffect(() => {
    if (!["trips", "profile"].includes(screen)) return; let alive = true;
    dbMulti(codes).then((r) => { if (alive) { setMyTrips(r); sync(); } }).catch(() => {});
    return () => { alive = false; };
  }, [screen, codes]);

  /* Stays via Gemini */
  const openStays = async (c, nav = true) => {
    const cc = await resolvePlace(c); if (!cc) return;
    setCity(cc); setStaysBusy(true); setStaysNote(null); setStays([]); if (nav) go("stays");
    let list;
    try {
      const pax = Math.min(12, Math.max(1, Math.round(Number(adults)) || 1));
      const r = await fetchHotels({ dest: cc, ci, nights, pax, rooms: Math.max(1, Math.ceil(pax / 2)) });
      if (r.source === "offline") throw Object.assign(new Error("offline"), { liveNote: r.liveNote });
      setStaysSrc(r.source); setStaysNote(r.liveNote || null);
      list = r.list.map((x) => ({ name: x.name, area: x.area || cc, type: x.type, rating: x.rating, reviews: x.reviews || 120, price: x.perNight, photo: x.photos?.[0] || "",
        tags: [x.stars >= 4 || x.rating >= 4.5 ? "4+ Stars" : "", /beach|sea\b|shore/i.test(`${x.name} ${x.area} ${x.amenities.join(" ")}`) ? "Beachfront" : "", /pool/i.test(x.amenities.join(" ")) ? "Pool" : "", x.perNight <= 1500 ? "Budget" : ""].filter(Boolean), about: x.note || "", source: x.source, rateKey: x.rateKey, liveTotal: x.liveTotal, stars: x.stars }));
    } catch (e) { list = sampleStays(cc); setStaysNote(e?.liveNote || { kind: "pending", text: "Showing sample stays: live hotel search returned nothing." }); setStaysSrc(""); }
    setStays(list); setStaysBusy(false);
    /* stays with no picture of their own (trial / estimate rates) get REAL photos of the destination (Wikimedia, free) instead of generic stock; only after the user opened this city's stays */
    if (list.some((x) => !(x.photos || []).length)) void fetchMedia(cc).then((m) => { const real = (m.photos || []).filter((p) => p.source === "wikimedia").map((p) => p.url); if (real.length >= 2) setStayPool(real.slice(0, 12)); });
  };
  useEffect(() => { if (screen === "stays" && !stays.length && !staysBusy) openStays(city, false); /* eslint-disable-next-line */ }, [screen]);
  const toggleSave = (n) => setSaved((p) => { const x = p.includes(n) ? p.filter((y) => y !== n) : [...p, n]; lsSet("tripzy_saved", x); return x; });
  const addToCart = (item) => {
    const next = [...cartItems.filter((i) => i.kind !== item.kind), item]; setCartItems(next); setCart(unifyCart(next, dest)); go("cart");
  };
  const removeFromCart = (kind) => { const next = cartItems.filter((i) => i.kind !== kind); setCartItems(next); setCart(next.length ? unifyCart(next, dest) : null); };
  const bookStay = async (sd0) => {
    let sd = sd0;
    if (sd0.source === "hotelbeds" && sd0.rateKey) {
      /* Hotelbeds rules: CheckRate before booking. The confirmed price replaces the search price. */
      setMsg("Confirming the live rate with Hotelbeds…");
      try {
        const c = await api.hotelsCheckRate({ rate_key: sd0.rateKey });
        const per = Math.round(c.total / Math.max(1, nights) / Math.max(1, Math.min(rooms, Number(adults) || 1)));
        sd = { ...sd0, price: per, liveTotal: c.total, rateKey: c.rate_key || sd0.rateKey };
        setStays((l) => l.map((x) => (x.name === sd0.name ? { ...x, price: per, liveTotal: c.total, rateKey: sd.rateKey } : x)));
        setMsg(per !== sd0.price ? `Price updated to ${inr(c.total)} total (was ${inr(sd0.liveTotal || sd0.price * nights * rooms)}). Rate confirmed with Hotelbeds.` : `Rate confirmed with Hotelbeds: ${inr(c.total)} total, taxes included.`);
      } catch (e) {
        setMsg(isPending(e) ? `Couldn't confirm the live rate: ${e.message}` : `Couldn't confirm this room: ${e?.message || "unknown error"}${e?.status ? ` (HTTP ${e.status})` : ""}. Please search again.`); return;
      }
    }
    const live = sd.source === "hotelbeds" && sd.liveTotal > 0;
    const room = live ? sd.liveTotal : sd.price * nights * rooms; const tax = live ? 0 : Math.round(room * 0.12);
    addToCart({ kind: "stay", title: sd.name, label: `${sd.name} × ${nights} night${nights > 1 ? "s" : ""} × ${rooms} room${rooms > 1 ? "s" : ""}`, subtitle: `${sd.area}, ${city} · ${nights} nights · ${rooms} room${rooms > 1 ? "s" : ""}`, amount: room + tax, tax, preTaxAmount: room, destination: city, dates, travelers: adults, startISO: isoDay(ci), endISO: isoDay(co || ci),
      boardingPoint: `${sd.name}, ${sd.area}, ${city}`, stay: { name: sd.name, area: sd.area, type: sd.type, perNight: sd.price, rooms },
      journey: [{ t: `Check-in at ${sd.name}`, s: `${sd.area}, ${city}` }, { t: `${nights} nights from ${dlabel(ci)}`, s: "Room ready and paid for" }, { t: `Check-out ${co ? dlabel(co) : ""}`, s: "Free cancellation until 48 hrs before" }] });
  };

  /* Transport via Gemini */
  const openTransport = (mode, from, to) => {
    setTm(mode); setTFrom(from || pickup.split(",")[0] || "Bengaluru"); if (to) setTTo(to); setTRes([]); go("transport");
  };
  const searchTransport = async () => {
    const tFromRaw = tFrom, tToRaw = tTo;
    if (!tFromRaw.trim() || !tToRaw.trim()) { setMsg("Enter an origin and a destination."); return; }
    setMsg(""); setTBusy(true); setTNote(null); setTRes([]);
    const [fromR, toR] = await Promise.all([resolvePlace(tFromRaw), resolvePlace(tToRaw)]);
    const date = tDate || nextSaturdayIso();
    let list = null; let note = null;
    if (tm === "Flights" || tm === "Trains") {
      try {
        list = await liveTransport(tm, { from: fromR, to: toR, date, pax: tPax });
        if (!list.length) { note = { kind: "info", text: `No live ${tm.toLowerCase()} found from ${fromR.split(",")[0]} to ${toR.split(",")[0]} on ${date}. Try another date or nearby city.` }; list = []; }
        else note = { kind: "live", text: tm === "Flights" ? "Live fares from Google Flights (via SerpApi). Fare shown per person." : "Live fares and seat availability from Indian Railways data. Fare shown per person." };
      } catch (e) {
        list = null;
        note = isPending(e)
          ? { kind: "pending", text: `Live ${tm.toLowerCase()} search isn't connected on the server yet (${e.message}). Showing estimates below.` }
          : { kind: "error", text: `Live ${tm.toLowerCase()} search failed: ${e.message || "unknown error"}${e.status ? ` (HTTP ${e.status})` : ""}. Showing estimates below.` };
      }
    }
    if (list === null) {
      /* Buses / cabs (no live provider), or a failed live search: AI-estimated options through /api/plan, then a static sample */
      try {
        const t = await gemini([{ role: "user", parts: [{ text: `List 5 realistic ${tm} options from ${fromR} to ${toR} on ${date} for ${tPax} traveler(s) in India. Do NOT use brand names like IndiGo, Air India, IRCTC, RedBus, KSRTC, APSRTC, VRL, or SRS—use clean descriptive service names like Morning Express, Overnight Sleeper, Multi-Axle Volvo, Superfast Rail. Fares in INR (per person; cabs per day per vehicle), realistic departure/arrival times and durations. Return ONLY a JSON array: [{"name":string,"number":string,"operator":string,"dep":string,"arr":string,"duration":string,"fare":number,"cls":string,"boardingPoint":string}]` }] }], { json: true, purpose: "transport" });
        const arr = JSON.parse(t.replace(/```json|```/g, "").trim());
        if (!Array.isArray(arr) || !arr.length) throw new Error("The AI returned an unexpected answer.");
        list = arr.map((o) => ({ ...o, name: scrub(o.name), cls: scrub(o.cls || ""), fare: Math.round(Number(o.fare)) || 1000, number: o.number || "" }));
        if (!note) note = { kind: "estimate", text: `No live ${tm.toLowerCase()} data source is connected. These are AI-estimated times and fares.` };
      } catch (e) {
        list = sampleTransport(tm, fromR, toR);
        const why = isPending(e) || e?.status === 501 ? "the AI planner isn't connected on the server" : friendlyErr(e);
        note = note ? { ...note, text: `${note.text} (AI estimate also unavailable: ${why}; using a fixed sample.)` } : { kind: "error", text: `Showing a fixed sample: ${why}.` };
      }
    }
    setTRes(list); setTNote(note); setTBusy(false);
  };
  useEffect(() => { if (screen === "transport" && !tRes.length && !tBusy) searchTransport(); /* eslint-disable-next-line */ }, [screen]);
  const cabDays = tm === "Cabs" && tRet && tDate ? Math.max(1, Math.round((new Date(tRet) - new Date(tDate)) / 864e5)) : 1;
  const bookTransport = (o) => {
    const base = tm === "Cabs" ? o.fare * cabDays : o.fare * (Number(tPax) || 1);
    setDest(tTo); setAdults(tPax);
    addToCart({ kind: "transport", mode: tm, title: `${o.name}${o.number ? " " + o.number : ""}`, label: tm === "Cabs" ? `${o.name} × ${cabDays} day(s)` : `${o.name} × ${tPax} traveler(s)`, subtitle: `${tFrom} → ${tTo} · ${tDate || "Flexible"}`, amount: base, destination: tTo, dates: tDate, travelers: tPax, startISO: tDate || isoDay(ci), endISO: tRet || tDate || isoDay(co || ci),
      boardingPoint: o.boardingPoint || `${tFrom} ${tm.slice(0, -1)} stop`, option: o, oneWay: !tRet,
      journey: [{ t: `Doorstep Transfer, ${tFrom}`, s: "Auto / metro feeder or cab to the boarding point" }, { t: `${o.name} ${o.number || ""}`.trim(), s: `${o.dep} → ${o.arr} · ${o.duration}` }, { t: `Arrive ${tTo}`, s: o.cls || "On time" }],
      returnJourney: tRet ? [{ t: `Return Pickup in ${tTo}`, s: "Transfer to boarding point" }, { t: `Return ${o.name}`, s: `On ${tRet}` }, { t: `Doorstep Drop in ${tFrom}`, s: "Home drop included" }] : [] });
  };

  /* Dynamic waypoints list for Route Map */
  const routePoints = (() => {
    const pts = [
      { label: "Pickup (Live GPS)", addr: pickup + (livePinStr ? ` (${livePinStr})` : ""), query: livePinQuery, ic: "pickup cab" },
      { label: "Boarding Point", addr: liveBoarding, query: liveBoarding, ic: `${act.mode || ""} bus` },
    ];
    (act.days || []).forEach((d) => {
      (d.stops || []).forEach((s) => {
        if (s.name && !/lunch|dinner|breakfast|coffee|thali/i.test(s.name)) {
          pts.push({ label: s.name, addr: `${s.name}, ${dest.split(",")[0]}`, query: `${s.name}, ${dest}`, ic: "temple heritage" });
        }
      });
    });
    pts.push({ label: "Destination", addr: dest, query: dest, ic: "hotel stay" });
    if (!act.oneWay && (act.returnJourney?.length > 0)) {
      pts.push({ label: "Return Drop", addr: pickup, query: livePinQuery, ic: "cab home" });
    }
    return pts;
  })();

  /* OpenStreetMap: geocode every route point with Nominatim, then get road legs from OSRM */
  const routeKey = routePoints.map((x) => x.query).join("|");
  useEffect(() => {
    if (screen !== "map") return; let alive = true;
    (async () => {
      setMapBusy(true); const g = {};
      for (const pt of routePoints) { const c = await geoCode(pt.query); if (!alive) return; if (c) { g[pt.query] = c; setGeo((x) => ({ ...x, [pt.query]: c })); } }
      const out = await Promise.all(routePoints.slice(0, -1).map(async (pt, i) => { const a = g[pt.query]; const b = g[routePoints[i + 1].query]; if (!a || !b) return null; try { return await osrmLeg(a, b); } catch { return null; } }));
      if (alive) { setLegInfo(out); setMapBusy(false); }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line
  }, [screen, routeKey]);
  /* Live GPS check-in: parse the saved coordinates and reverse-geocode them with Nominatim; resolve the boarding point for directions */
  useEffect(() => {
    if (!["trip", "map"].includes(screen)) return; const ll = livePos || parseLatLng(booking?.current_location); if (!ll) { setLiveAddr(""); return; }
    let alive = true; reverseGeocode(ll).then((a) => { if (alive) setLiveAddr(a || `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}`); }).catch(() => {});
    return () => { alive = false; };
  }, [screen, booking?.current_location]);
  useEffect(() => {
    if (screen !== "trip" || !liveBoarding) return; let alive = true;
    setBoardGeo(undefined); geoCode(liveBoarding).then((c) => { if (alive) setBoardGeo(c || null); }); return () => { alive = false; };
  }, [screen, liveBoarding]);
  const LiveLoc = () => (liveAddr ? <div className="rounded-xl bg-white/80 px-3 py-2 text-xs text-slate-800"><b>Live location (OpenStreetMap):</b> {liveAddr}</div> : null);

  const autoLoc = useRef(false);
  useEffect(() => { if (screen === "plan" && !coords && !autoLoc.current) { autoLoc.current = true; locateMe(true); } /* eslint-disable-next-line */ }, [screen]);
  const BudgetCard = () => {
    const bnum = Number(budget) || 0;
    const over = bnum > 0 && trip.totalCost > bnum;
    return (
      <div className="space-y-2"><FestiveBadge date={ci} />
        <div className={`${card} p-4`}><div className="mb-2 font-extrabold text-slate-900">Budget breakdown</div>
          {trip.breakdown.filter((x) => !trip.noStay || x.amount > 0).map((x) => (
            <div key={x.label} className="flex items-center gap-3 py-1.5"><IconBadge text={x.label} size={34} />
              <span className="flex-1 text-sm text-slate-800">{x.label}</span><span className="text-sm font-bold text-slate-900">{inr(x.amount)}</span></div>))}
          <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 font-extrabold text-slate-900"><span>Total Estimate</span><span className={`text-lg ${over ? "text-amber-700" : "text-blue-800"}`}>Estimated Total: {inr(trip.totalCost)}</span></div>
          {over && <p className="mt-1 text-xs font-semibold text-amber-800">Slightly above your {inr(bnum)} target — pick a lower-cost transport or stay option above to fit inside budget.</p>}
          <p className="mt-1 text-[11px] text-slate-600">{FARE_NOTE}</p></div></div>
    );
  };
  const Nav = () => (
    <nav className="fixed bottom-0 left-1/2 z-30 flex w-full max-w-md md:max-w-4xl -translate-x-1/2 justify-around border-t border-slate-200 bg-white pt-2" style={{ paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom))" }}>
      {[["Explore", Compass, "explore"], ["AI Plan", Sparkles, "plan"], ["My Trips", Briefcase, "trips"], ["Profile", User, "profile"]].map(([l, I, s]) => (
        <button key={s} onClick={() => jump(s)} className={`flex w-20 flex-col items-center gap-0.5 text-xs ${screen === s ? "font-bold text-blue-700" : "text-slate-600"}`}>
          <span className={`rounded-full px-4 py-1 ${screen === s ? "bg-blue-100" : ""}`}><I size={20} /></span>{l}</button>))}
    </nav>
  );
  const PickupBox = () => (
    <Fld label="Starting from (Exact Doorstep Pickup)">
      <div className="relative"><input className={inp + " pr-11"} value={pickup} onChange={(e) => { setPickup(e.target.value); setCoords(null); }} placeholder="House/Building, Street, Area, City, PIN" />
        <button type="button" onClick={() => locateMe()} aria-label="Use current live GPS" className="absolute right-1.5 top-2 rounded-lg p-2 text-blue-700">{locating ? <Loader2 size={20} className="animate-spin" /> : <Locate size={20} />}</button></div>
      {coords ? (
        <span className="mt-1 block text-xs font-medium text-emerald-700">Live GPS pin locked ({livePinStr}). Add flat/landmark if needed.</span>
      ) : (
        <span className="mt-1 block text-xs text-slate-500">Tap the GPS icon on the right to fetch your live street location.</span>
      )}
    </Fld>
  );
  const Err = () => msg ? <p className="px-4 text-sm font-medium text-blue-800">{msg}</p> : null;

  /* ---------- Screens ---------- */
  const S = {};
  const ResumeBanner = () => {
    if (!draft || draft.trip == null) return null; const nm = draft.trip.subtitle || draft.form?.dest || "your trip"; const when = new Date(draft.savedAt || Date.now()).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return (<div data-testid="resume-banner" className="mx-auto mt-3 flex w-full max-w-6xl flex-wrap items-center gap-2 rounded-2xl border border-blue-300 bg-blue-50 px-4 py-3 text-blue-900 md:w-[calc(100%-2rem)]">
      <div className="min-w-0 flex-1"><div className="text-sm font-extrabold">Resume Your Active Plan</div><div className="truncate text-xs text-blue-800">{nm} · saved {when} · your edits are kept</div></div>
      <button type="button" onClick={resumeDraft} className="rounded-xl bg-blue-800 px-4 py-2 text-xs font-extrabold text-white">Resume</button>
      <button type="button" onClick={clearDraft} aria-label="Discard saved plan" className="rounded-xl border border-blue-300 bg-white px-3 py-2 text-xs font-bold text-blue-800">Discard</button></div>);
  };
  S.explore = () => {
    const resumeEl = ResumeBanner();
    const m = search.match(/^(.+?)\s+(?:to|→|-)\s+(.+)$/i);
    const target = m ? m[2].trim() : search.trim();
    const cat = (l) => (l === "Hotels" ? openStays(search.trim() ? target : "Goa") : openTransport(l, m?.[1]?.trim(), m?.[2]?.trim()));
    const chip = "rounded-full border border-blue-700 bg-white px-3 py-1.5 text-xs font-bold text-blue-800";
    return (
      <div className="pb-24">
        <div className="flex items-center justify-between px-4 py-3"><Logo /><div className="flex items-center gap-2"><Round onClick={() => jump("trip")} label="Notifications"><Bell size={18} /></Round></div></div>
        {resumeEl}
        <div className="w-full">
        <div data-testid="cat-row" className="mx-auto flex max-w-5xl flex-wrap justify-center gap-x-4 gap-y-3 px-5 py-2 md:flex-nowrap md:justify-between md:gap-x-10 lg:gap-x-16">
          {CATS.map(([l, I, c]) => (<button key={l} onClick={() => cat(l)} className="flex w-[27%] flex-col items-center gap-1.5 text-xs font-semibold text-slate-900 md:w-auto md:text-sm"><span className={`rounded-full p-4 md:p-5 ${c}`}><I size={22} /></span>{l}</button>))}
        </div>
        <div className={`${card} mx-4 mt-3 flex items-center gap-2 px-3`}><Search size={18} className="text-slate-500" />
          <input className="w-full py-3.5 text-[15px] text-slate-900 outline-none placeholder:text-slate-500" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search.trim() && openStays(target)} placeholder="Where to? Any Indian city, town or PIN code" /></div>
        {search.trim() && (
          <div className="flex flex-wrap gap-2 px-4 pt-2">
            <button className={chip} onClick={() => openStays(target)}>Stays in {target}</button>
            <button className={chip} onClick={() => { setDest(target); go("plan"); }}>Plan with AI</button>
            {m && ["Buses", "Trains", "Flights"].map((md) => (<button key={md} className={chip} onClick={() => openTransport(md, m[1].trim(), m[2].trim())}>{md} {m[1].trim()} → {m[2].trim()}</button>))}
          </div>)}
        </div>
        {(() => {
          const here = coords || BENGALURU; const originCity = (coords ? (pickup.split(",")[0] || "your location") : "Bengaluru").trim();
          const trending = DEST.map((d) => { const rk = roadKmTo(here, d); return { ...d, rk, fare: realStartingFare(d, rk) }; });
          const weekend = WEEKEND_SPOTS.map((d) => { const rk = roadKmTo(here, d); return { ...d, rk, fare: realStartingFare(d, rk) }; }).filter((d) => d.rk <= 300).sort((a, b) => a.rk - b.rk);
          const gridCls = "mx-auto grid w-full max-w-6xl grid-cols-2 items-stretch gap-2.5 px-3 pb-3 pt-3 sm:gap-4 sm:px-4 lg:grid-cols-4";
          /* 4 cards per section by default (2 rows of 2 on mobile, 1 row of 4 on laptop). "+ More" reveals 4 more at a time, and the list is floored to a multiple of 4, so neither layout ever ends on an orphan card. */
          const STEP = 4; const floor4 = (n) => (n >= STEP ? n - (n % STEP) : n - (n % 2)); const shown = (list, k) => list.slice(0, Math.min(STEP * (1 + (moreOpen[k] || 0)), floor4(list.length)));
          const MoreBtn = ({ k, total }) => { const all = floor4(total), vis = Math.min(STEP * (1 + (moreOpen[k] || 0)), all); if (all <= STEP) return null; const done = vis >= all; return (<button type="button" onClick={() => setMoreOpen((m) => ({ ...m, [k]: done ? 0 : (m[k] || 0) + 1 }))} aria-expanded={!done || vis > STEP} aria-label={done ? "Show fewer" : `Show ${Math.min(STEP, all - vis)} more`} data-testid={`more-${k}`} className="col-span-full inline-flex items-center justify-center gap-1 justify-self-center rounded-full border border-blue-700 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-800 shadow-sm">{done ? "Show less" : "+ More"}</button>); };
          const pv360 = (d, e) => { e?.stopPropagation?.(); setImmersive({ title: d.name, photos: [] }); };
          const cardShell = (d, onOpen, children) => (<div key={d.name} role="button" tabIndex={0} data-dest-card={d.name} onClick={onOpen} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())} className={cardCls(d.name, d.kind)}>{children}</div>);
          const cardCls = (n, kind) => `relative block h-48 w-full cursor-pointer overflow-hidden rounded-2xl bg-gradient-to-br text-left sm:h-64 ${DEST_BG[n] || WEEKEND_BG[kind] || "from-sky-400 to-blue-900"}`;
          return (<>
            <div className="mx-auto w-full max-w-6xl px-4 pt-6"><h2 className="text-xl font-extrabold text-slate-900">Trending Destinations</h2><p className="text-sm text-slate-500">Your next great Indian escape. Fares are estimates from {originCity}.</p></div>
            <div className={gridCls}>
              {shown(trending, "trending").map((d) => (
                cardShell(d, () => openStays(d.name), <>
                  <DestPhoto name={d.name} titles={wikiTitlesOf(d.name)} kind={d.kind} />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/30 to-transparent" />
                  <span className="absolute left-2 top-2 rounded-full bg-white/20 px-2 py-0.5 text-[9px] font-extrabold tracking-wide text-white ring-1 ring-white/50 backdrop-blur sm:left-3 sm:top-3 sm:px-3 sm:py-1 sm:text-[10px]">{d.nights} NIGHTS</span>
                  <div className="absolute inset-x-2 bottom-2 text-white sm:inset-x-3 sm:bottom-3">
                    <div className="line-clamp-2 break-words text-base font-black leading-tight tracking-tight sm:text-xl">{d.name.toUpperCase()}</div>
                    <div className="line-clamp-1 text-[11px] font-semibold leading-tight text-white sm:text-sm">{d.tagline}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 sm:mt-2 sm:gap-1.5"><span className="inline-block rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold ring-1 ring-white/40 backdrop-blur sm:px-2.5 sm:py-1 sm:text-xs">{d.fare.label}</span>
                      {fitsDest(d.fare.label, budget) && <span className="inline-block rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-white sm:px-2.5 sm:py-1 sm:text-xs">Fits budget</span>}</div>
                    <span className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-xl bg-white py-1.5 text-xs font-extrabold text-blue-800 sm:mt-2 sm:text-sm">Explore stays <ChevronRight size={14} /></span>
                  </div></>)))}
              <MoreBtn k="trending" total={trending.length} />
            </div>
            <div className="mx-auto w-full max-w-6xl px-4 pt-6">
              <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-extrabold text-slate-900">Weekend Getaways</h2><span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">Within 300 km</span></div>
              <p className="text-sm text-slate-500">Quick 1–2 day escapes within 300 km of {originCity}</p>
            </div>
            {weekend.length === 0 && <p className="mx-auto w-full max-w-6xl px-4 py-4 text-sm text-slate-600">No curated getaways within 300 km of {originCity} yet. Try Trending Destinations above, or search any place.</p>}
            <div className={gridCls}>
              {shown(weekend, "weekend").map((d) => (
                cardShell(d, () => { setDest(d.name); go("plan"); }, <>
                  <DestPhoto name={d.name} titles={wikiTitlesOf(d.name)} kind={d.kind} />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/30 to-transparent" />
                  <span className="absolute left-2 top-2 rounded-full bg-white/20 px-2 py-0.5 text-[9px] font-extrabold tracking-wide text-white ring-1 ring-white/50 backdrop-blur sm:left-3 sm:top-3 sm:px-3 sm:py-1 sm:text-[10px]">{d.nights} {d.nights > 1 ? "NIGHTS" : "NIGHT"}</span>
                  <span className="absolute right-2 top-2 rounded-full bg-black/55 px-1.5 py-0.5 text-[9px] font-extrabold text-white backdrop-blur sm:right-3 sm:top-3 sm:px-2.5 sm:py-1 sm:text-[10px]">{d.rk} km · ~{Math.max(1, Math.round(d.rk / (d.ghat ? 40 : 50)))}h</span>
                  <div className="absolute inset-x-2 bottom-2 text-white sm:inset-x-3 sm:bottom-3">
                    <div className="line-clamp-2 break-words text-base font-black leading-tight tracking-tight sm:text-xl">{d.name.toUpperCase()}</div>
                    <div className="line-clamp-1 text-[11px] font-semibold leading-tight text-white sm:text-sm">{d.tagline}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 sm:mt-2 sm:gap-1.5"><span className="inline-block rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold ring-1 ring-white/40 backdrop-blur sm:px-2.5 sm:py-1 sm:text-xs">{d.fare.label}</span>
                      {fitsDest(d.fare.label, budget) && <span className="inline-block rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-white sm:px-2.5 sm:py-1 sm:text-xs">Fits budget</span>}</div>
                    <span className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-xl bg-white py-1.5 text-xs font-extrabold text-blue-800 sm:mt-2 sm:text-sm">Plan this trip <ChevronRight size={14} /></span>
                  </div></>)))}
              <MoreBtn k="weekend" total={weekend.length} />
            </div>
            <div className="mx-auto w-full max-w-6xl px-4 pb-6 pt-2"><MapCredits /></div>
          </>);
        })()}
      </div>
    );
  };

  S.stays = () => {
    const f = stays.filter((x) => (!chips.stars || x.tags.includes("4+ Stars") || x.rating >= 4.5) && (!chips.beach || x.tags.includes("Beachfront")) && (!chips.pool || x.tags.includes("Pool")) && (!chips.budget || x.tags.includes("Budget") || x.price <= 2500))
      .sort((a, b) => (chips.price ? a.price - b.price : b.reviews - a.reviews));
    return (
      <div>
        <div className="w-full">
        <div className="flex items-center gap-2 px-3 py-3"><Round onClick={back} label="Back"><ChevronLeft size={20} /></Round>
          <div className="flex-1"><div className="font-extrabold text-slate-900">{city}</div><div className="text-xs text-slate-500">{dates} · {nights} nights · {adults} Adults · {rooms} Room{rooms > 1 ? "s" : ""}</div></div>
          <button onClick={() => { setPick({ ci, co }); go("dates"); }} className="rounded-full border border-slate-300 px-4 py-1.5 text-sm font-bold text-slate-900">Edit</button></div>
        <div className="flex gap-2 px-3 pb-2"><input className={inp + " mt-0"} value={cityIn} onChange={(e) => setCityIn(e.target.value)} onKeyDown={(e) => e.key === "Enter" && openStays(cityIn, false)} placeholder="Search another city" />
          <button onClick={() => openStays(cityIn, false)} className={`${grad} rounded-xl px-4 font-bold`}>Go</button></div>
        <div className="flex gap-2 overflow-x-auto px-3 pb-2">
          {[["price", chips.price ? "Price ✓" : "Price"], ["stars", "4+ Stars"], ["beach", "Beachfront"], ["pool", "Pool"], ["budget", "Budget"]].map(([k, l]) => (
            <button key={k} onClick={() => setChips((c) => ({ ...c, [k]: !c[k] }))} className={`shrink-0 rounded-full border px-4 py-1.5 text-sm font-semibold ${chips[k] ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 bg-white text-slate-900"}`}>{l}</button>))}</div>
        <p className="px-4 py-2 text-xs text-slate-600">{staysBusy ? `Finding stays in ${city}…` : `${f.length} of ${stays.length} stays in ${city} · ${chips.price ? "Price low to high" : "Popular first"}`}</p>
        <p className="px-4 pb-1 text-[11px] text-slate-600">{staysSrc === "hotelbeds" ? "Live rates from Hotelbeds, taxes included. The final price is re-checked when you book." : staysSrc === "serpapi" ? "Live nightly rates from Google Hotels (via SerpApi)." : staysSrc === "gemini" ? "AI-estimated rates." : "Prices are estimates."} The exact rate is confirmed by Tripzy before payment.</p>
        {staysNote?.kind === "trial" && <p data-testid="trial-pill" className="mx-4 mb-2 inline-block rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700">{staysNote.text}</p>}
        {staysNote && staysNote.kind !== "trial" && <p className={`mx-4 mb-2 rounded-lg px-3 py-2 text-xs font-semibold ${staysNote.kind === "error" ? "bg-red-100 text-red-900" : staysNote.kind === "info" ? "bg-blue-100 text-blue-900" : "bg-amber-100 text-amber-900"}`}>{staysNote.text}</p>}
        {staysBusy && <div className="flex justify-center py-12"><Loader2 size={32} className="animate-spin text-blue-700" /></div>}
        {!staysBusy && !f.length && <p className="px-4 py-8 text-center text-sm text-slate-600">No stays match these filters. Turn one off.</p>}
        </div>
        <div className="mx-auto grid w-full max-w-6xl grid-cols-2 gap-3 px-3 pb-6 md:grid-cols-3 md:gap-4 md:px-4 lg:grid-cols-4">
          {f.map((x, fi) => (
            <div key={x.name} role="button" tabIndex={0} onClick={() => { setStay(x); go("detail"); }} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setStay(x); go("detail"); } }} className="block w-full cursor-pointer overflow-hidden rounded-2xl border border-slate-200 bg-white text-left">
              <Img src={stayImg(x, fi, stayPool)} kind={x.tags.includes("Beachfront") ? "beach" : "hills"} cls="h-44"><span className="absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-bold text-white">{x.type}</span>
                <div className="absolute inset-x-3 bottom-2 text-white"><div className="font-extrabold">{x.name}</div><div className="text-xs">{x.area} · {x.reviews.toLocaleString("en-IN")} reviews</div></div></Img>
              <div className="p-3"><div className="flex flex-wrap gap-1">{x.tags.map((t) => <span key={t} className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-900">{t}</span>)}<span className="rounded-md bg-emerald-600 px-1.5 py-0.5 text-xs font-bold text-white">{x.rating}</span></div>
                <div className="mt-2"><StayMediaButton name={x.name} city={city} lat={x.lat} lng={x.lng} photos={x.photoObjs} geocode={geoCode} /></div>
                <div className="mt-2 flex items-end justify-between"><span className="text-xs font-bold text-emerald-700">Free cancellation</span><span className="text-right text-lg font-extrabold text-blue-800">{inr(x.price)}<span className="text-xs font-medium text-slate-500"> /night</span><div className="text-[11px] font-medium text-slate-500">{inr(x.price * nights * rooms)} for {nights} night{nights > 1 ? "s" : ""}{rooms > 1 ? ` · ${rooms} rooms` : ""}</div></span></div></div>
            </div>))}
        </div>
      </div>
    );
  };

  S.detail = () => {
    const sd = stay || stays[0] || sampleStays(city)[0]; const liveRate = sd.source === "hotelbeds" && sd.liveTotal > 0; const room = liveRate ? sd.liveTotal : sd.price * nights * rooms; const total = liveRate ? room : room + Math.round(room * 0.12);
    const am = AMEN.filter(([l]) => (l !== "Pool" || sd.tags.includes("Pool")) && (l !== "Beach access" || sd.tags.includes("Beachfront")));
    return (
      <div className="pb-24">
        <Img src={stayImg(sd, 0, stayPool)} kind={sd.tags.includes("Beachfront") ? "beach" : "hills"} cls="h-64">
          <div className="absolute left-3 top-3"><Round onClick={back} label="Back"><ChevronLeft size={20} /></Round></div>
          <div className="absolute right-3 top-3"><Round onClick={() => toggleSave(sd.name)} label="Save"><Heart size={18} className={saved.includes(sd.name) ? "fill-red-600 text-red-600" : ""} /></Round></div>
          {(sd.photos || []).length > 1 && <span className="absolute bottom-3 right-3 rounded-full bg-black/70 px-2.5 py-1 text-xs font-bold text-white">{(sd.photos || []).length} photos</span>}</Img>
        <div className="space-y-4 p-4">
          <div className="flex items-start justify-between gap-2"><div><h1 className="text-xl font-extrabold text-slate-900">{sd.name}</h1><p className="text-sm text-slate-600">{sd.area}, {city} · {sd.type}</p></div>
            <span className="flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-sm font-bold text-white"><Star size={12} />{sd.rating}</span></div>
          <StayMediaButton name={sd.name} city={city} lat={sd.lat} lng={sd.lng} photos={sd.photoObjs} geocode={geoCode} className="!px-4 !py-2 !text-sm" />
          <div><h2 className="mb-2 font-extrabold text-slate-900">Amenities</h2>
            <div className="grid grid-cols-4 gap-3">{am.map(([l, I]) => (<div key={l} className="flex flex-col items-center gap-1 text-center text-xs text-slate-700"><span className="rounded-xl bg-blue-100 p-3 text-blue-700"><I size={18} /></span>{l}</div>))}</div></div>
          <div><h2 className="mb-1 font-extrabold text-slate-900">About</h2><p className="text-sm text-slate-600">{sd.about || `A well-reviewed ${sd.type.toLowerCase()} in ${sd.area}.`}</p></div>
        </div>
        <div className="pb-24"><Err /></div>
        <div className="fixed bottom-0 left-1/2 z-30 flex w-full max-w-md md:max-w-4xl -translate-x-1/2 items-center justify-between border-t border-slate-200 bg-white px-4 py-3">
          <div><div className="text-xl font-extrabold text-slate-900">{inr(total)}</div><div className="text-xs text-slate-600">{nights} night{nights > 1 ? "s" : ""} · {rooms} room{rooms > 1 ? "s" : ""} · incl. taxes</div></div>
          <button onClick={() => bookStay(sd)} className={`${grad} rounded-xl px-8 py-3 font-bold`}>Book Now</button></div>
      </div>
    );
  };

  S.dates = () => {
    const tap = (d) => setPick((p) => (!p.ci || (p.ci && p.co) ? { ci: d, co: null } : d > p.ci ? { ci: p.ci, co: d } : { ci: d, co: null }));
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const n = pick.ci && pick.co ? Math.max(1, Math.round((pick.co - pick.ci) / 864e5)) : 0;
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const months = [0, 1, 2].map((k) => new Date(today0.getFullYear(), today0.getMonth() + k, 1)); // current month + next 2
    const addD = (k) => new Date(today0.getFullYear(), today0.getMonth(), today0.getDate() + k);
    const wkd = (7 - today0.getDay() + 5) % 7 || 7; // next Friday
    const quick = (a, b) => setPick({ ci: addD(a), co: addD(b) });
    const Month = ({ mo }) => {
      const yr = mo.getFullYear(); const m = mo.getMonth(); const first = new Date(yr, m, 1).getDay(); const days = new Date(yr, m + 1, 0).getDate();
      return (<div className="px-4"><div className="py-2 font-extrabold text-slate-900">{MONTHS[m]} {yr}</div>
        <div className="grid grid-cols-7 gap-y-1 text-center text-sm">
          {Array.from({ length: first }).map((_, i) => <div key={"b" + i} />)}
          {Array.from({ length: days }).map((_, i) => {
            const d = new Date(yr, m, i + 1); const past = d < today0; const on = (pick.ci && +d === +pick.ci) || (pick.co && +d === +pick.co); const mid = pick.ci && pick.co && d > pick.ci && d < pick.co;
            return <button key={i} disabled={past} onClick={() => tap(d)} className={`h-9 ${past ? "text-slate-300" : ""} ${on ? "rounded-full bg-blue-700 font-bold text-white" : mid ? "bg-blue-100 text-blue-900" : "text-slate-900"}`}>{i + 1}</button>;
          })}</div></div>);
    };
    return (
      <div className="pb-24">
        <div className="flex items-center justify-between px-3 py-3"><Round onClick={back} label="Close"><X size={18} /></Round><span className="font-extrabold text-slate-900">Select dates</span>
          <button onClick={() => setPick({ ci: null, co: null })} className="text-sm font-bold text-blue-700">Reset</button></div>
        <div className="flex gap-2 overflow-x-auto px-3 pb-3">{[["Any Weekend", wkd, wkd + 2], ["Next Week", 7, 11], ["Next Month", 30, 34]].map(([l, a, b]) => (<button key={l} onClick={() => quick(a, b)} className="shrink-0 rounded-full border border-slate-300 px-4 py-1.5 text-sm font-semibold text-slate-900">{l}</button>))}</div>
        <div className="mx-4 mb-3 flex items-center justify-between rounded-xl border border-slate-200 p-3 text-sm"><div><div className="text-xs text-slate-500">Departure</div><b className="text-slate-900">{pick.ci ? pick.ci.toDateString().slice(0, 10) : "Select"}</b></div>→
          <div className="text-right"><div className="text-xs text-slate-500">Return</div><b className="text-slate-900">{pick.co ? pick.co.toDateString().slice(0, 10) : "Select"}</b></div></div>
        <div className="grid grid-cols-7 px-4 text-center text-xs font-bold text-slate-500">{"SMTWTFS".split("").map((d, i) => <div key={i}>{d}</div>)}</div>
        {months.map((mo) => <Month key={+mo} mo={mo} />)}
        <div className="fixed bottom-0 left-1/2 z-30 w-full max-w-md md:max-w-4xl -translate-x-1/2 border-t border-slate-200 bg-white p-3">
          <Primary disabled={!n} onClick={() => { setCi(pick.ci); setCo(pick.co); back(); }}>Confirm Dates · {n} nights</Primary></div>
      </div>
    );
  };

  S.plan = () => (
    <div className="flex min-h-screen flex-col justify-between pb-28">
      <Bar title="Plan New Trip" onBack={back} right={<button onClick={() => { setWish(""); setDest(""); setBudget(""); }} className="text-sm font-bold text-blue-700">Reset</button>} />
      <div className="w-full flex-1 space-y-3 px-4">
        {ResumeBanner()}
        <div data-testid="welcome-banner" className="rounded-2xl bg-gradient-to-r from-blue-800 to-indigo-600 px-4 py-3 text-white shadow-sm"><div className="text-base font-extrabold">Welcome to Tripzy! You dream it, we make it.</div><div className="text-xs font-medium text-blue-100">Describe your trip in as much detail as you like.</div></div>
        {PickupBox()}
        <Fld label="Destination (City, Region or Multiple Stops)"><input className={inp} value={dest} onChange={(e) => setDest(e.target.value)} placeholder="Tirupati, Vizag, Goa, Ongole…" /></Fld>
        <Fld label="Dates"><button onClick={() => { setPick({ ci, co }); go("dates"); }} className={inp + " text-left"}>{dates}</button></Fld>
        <FestiveBadge date={ci} />
        <div className="grid grid-cols-2 gap-3">
          <Fld label="Travelers"><input type="number" min="1" className={inp} value={adults} onChange={(e) => setAdults(e.target.value)} /></Fld>
          <Fld label="Total Budget (₹)"><input type="number" inputMode="numeric" min="0" className={inp} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="e.g., 10000" /></Fld></div>
        <Fld label="What do you want to experience?" right={<button onClick={() => setWish("Plan my trip by train, I want to see Srikalahasti, Kanipakam, Vizag beach, I need stay also, I don't want return journey.")} className="font-bold text-blue-700">Try sample</button>}>
          <div className="mt-1 rounded-xl border-2 border-blue-600 p-2"><textarea rows={5} className="min-h-[120px] w-full resize-y text-[15px] leading-relaxed text-slate-900 outline-none" value={wish} onChange={(e) => setWish(e.target.value)} placeholder="Day-by-day wishes, must-see places, food, budget style, who is travelling… as long as you like." />
            <div className="flex items-center justify-between text-xs text-slate-500"><span /><VoicePromptInput variant="mic" value={wish} onChange={(v) => setWish(String(v))} /></div></div></Fld>
        <div className="flex flex-wrap items-center gap-2" data-testid="trip-controls">
          {(() => { const pill = (on) => `inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition ${on ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 bg-white text-slate-900"}`; const ow = oneWay || ONE_WAY_RE.test(wish); const hs = homeStay || NO_STAY_RE.test(wish); return (<>
            <button type="button" aria-pressed={ow} title="One-way trip: no return journey" onClick={() => setOneWay(!ow)} className={pill(ow)}><ArrowRight size={12} />One-Way</button>
            <button type="button" aria-pressed={hs} title="Going home: transit only, no hotel" onClick={() => setHomeStay(!hs)} className={pill(hs)}><Home size={12} />Going Home</button>
            <button type="button" aria-pressed={hs} title="Own stay: you already have a place to stay, stay cost is ₹0" onClick={() => setHomeStay(!hs)} className={pill(hs)}><BedDouble size={12} />Own Stay</button>
            <button type="button" aria-pressed={byHood} title="Cluster each day's stops by neighborhood" onClick={() => setByHood(!byHood)} className={pill(byHood)}><MapPin size={12} />By neighborhood</button></>); })()}
          <label className="ml-auto inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">Pace
            <select aria-label="Pace" className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-900" value={pace} onChange={(e) => setPace(e.target.value)}>{["Relaxed", "Balanced", "Packed"].map((x) => <option key={x}>{x}</option>)}</select></label>
        </div>
        {Number(adults) > 1 && <div><div className="text-xs font-bold text-slate-600">Travel Group</div>
          <div className="mt-1 grid grid-cols-4 gap-1.5">{["Couple", "Family", "Friends", "Student"].map((g) => (<button key={g} onClick={() => setGroup(g)} className={`rounded-full border py-2 text-xs font-semibold ${group === g ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 text-slate-900"}`}>{g}</button>))}</div></div>}
        <Err />
      </div>
      <div className="fixed bottom-[68px] left-1/2 z-30 w-full max-w-md md:max-w-4xl -translate-x-1/2 border-t border-slate-200 bg-white px-4 pb-2 pt-2.5 shadow-sm"><button type="button" onClick={() => setImmersive({ title: String(dest || "Your destination"), photos: [] })} aria-label={`Open ${String(dest || "destination").split(",")[0]} in 360° VR`} data-testid="open-360" className="absolute -top-14 right-4 flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-blue-800 shadow-lg"><Orbit360 size={22} /></button><Primary onClick={build}>Build Trip →</Primary></div>
    </div>
  );

  S.building = () => (
    <div className="flex min-h-[85vh] flex-col px-5 pb-6">
      <div className="flex items-center gap-3 py-3"><Round onClick={() => { cancelled.current = true; back(); }} label="Close"><X size={18} /></Round><span className="font-extrabold text-slate-900">{dest.split(",")[0]}</span></div>
      <h1 className="mt-4 text-3xl font-extrabold text-slate-900">Building your custom plan</h1>
      <p className="mt-2 text-slate-600">Matching transport options, budget stays, and transfers.</p>
      <div className="mt-4 text-right text-xs font-semibold text-slate-500">Step {Math.min(bStep + 1, 4)} of 4</div>
      <div className="mt-1 h-1.5 rounded-full bg-slate-200"><div className="h-full rounded-full bg-blue-700 transition-all" style={{ width: `${Math.min(bStep + 1, 4) * 25}%` }} /></div>
      <ul className="mt-5 space-y-3">{BUILD_STEPS.map((s, i) => (<li key={s} className={`flex items-center gap-3 text-sm ${i <= bStep ? "font-semibold text-slate-900" : "text-slate-500"}`}>
        <span className={`flex h-6 w-6 items-center justify-center rounded-full ${i < bStep || bStep === 4 ? "bg-emerald-600 text-white" : i === bStep ? "border-2 border-blue-700" : "border border-slate-300"}`}>{(i < bStep || bStep === 4) && <Check size={14} />}</span>{s}</li>))}</ul>
      {bStep >= 1 && <div className={`${card} mt-6 p-3`}><div className="text-xs font-bold text-emerald-700">Route ready</div><div className="font-bold text-slate-900">{trip.title}</div></div>}
      <div className="mt-auto pt-10"><button onClick={() => { cancelled.current = true; back(); }} className="w-full rounded-xl border-2 border-slate-300 py-3.5 font-bold text-slate-900">Cancel Generation</button></div>
    </div>
  );

  S.chat = () => (
    <div className="flex flex-col" style={{ height: "100dvh" }}>
      <div className="flex items-center gap-2 px-3 py-3"><Round onClick={back} label="Back"><ChevronLeft size={20} /></Round><div className="flex-1 text-center"><div className="font-extrabold text-slate-900">Tripzy Assistant</div><div className="text-xs text-slate-500">{dest.split(",")[0]}</div></div><span className="w-9" /></div>
      <div className="mx-3 flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800"><span>● Synced · {inr(trip.totalCost)} total</span><button onClick={() => { go("itinerary"); }}>View plan</button></div>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 leading-relaxed md:mx-auto md:w-full md:max-w-3xl">
        {chat.map((m, i) => (<div key={i}>
          <div className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-[15px] leading-relaxed ${m.r === "me" ? "ml-auto bg-blue-700 text-white" : "bg-slate-100 text-slate-900 tzd-bg-slate-800 tzd-text-slate-100"}`}>{m.t}</div>
          {m.agent && (
            <div className={`${card} mt-2 space-y-2 p-3 tzd-border-slate-700 tzd-bg-slate-900`}>
              {m.agent.actions.length > 0 && <div className="flex flex-wrap gap-1.5">{m.agent.actions.map((a, k) => (<span key={k} title={a.detail} className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-extrabold text-blue-900 tzd-bg-blue-500-20 tzd-text-blue-200">{a.type.replace(/_/g, " ")}{a.target ? ` · ${a.target}` : ""}</span>))}</div>}
              {m.agent.actions.some((a) => a.detail) && <ul className="space-y-0.5 text-[11px] text-slate-600 tzd-text-slate-300">{m.agent.actions.filter((a) => a.detail).map((a, k) => <li key={k}>• {a.detail}</li>)}</ul>}
              <AlertList alerts={arr(m.agent.alerts).filter((a) => PLAN_ALERTS.includes(a.type))} />
              {m.agent.errNote && <div className="rounded-md bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-900">The AI planner returned an error: {m.agent.errNote}. I applied the offline planner instead.</div>}
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-700 tzd-text-slate-200"><span>{m.agent.undone ? "Change undone" : m.agent.changed ? `Plan updated · total ${inr(m.agent.total)}${m.agent.offline ? " · offline planner" : ""}` : "No changes made"}</span>
                {m.agent.undo && <button type="button" onClick={() => undoAgent(i)} className="flex items-center gap-1 rounded-full border border-slate-300 px-2.5 py-1 text-[11px] font-bold tzd-border-slate-600"><Undo2 size={12} />Undo</button>}</div>
            </div>)}
          {m.sug && (() => {
            const pv = applySugToTrip(trip, m.sug, chatCtx);
            return (
              <div className={`${card} mt-2 p-3`}>
                <div className="text-xs font-bold text-emerald-700">● {m.sug.note || "Suggested update"}</div>
                <div className="mt-1 flex items-start gap-3">
                  {m.sug.kind !== "transport" && <StopThumb name={m.sug.name} kind={m.sug.kind === "stay" ? "stay" : accentOf(`${m.sug.name} ${m.sug.note || ""}`) === "food" ? "food" : "sight"} size={72} />}
                  <div className="min-w-0 flex-1">
                <div className="font-extrabold text-slate-900">{m.sug.name}</div>
                <div className="text-xs text-slate-600">{m.sug.kind === "transport" ? `${m.sug.mode} · ` : ""}{m.sug.area || m.sug.walk || ""} · {inr(m.sug.cost)}{m.sug.kind === "stay" && m.sug.perNight ? ` (${inr(m.sug.perNight)}/night)` : ""}</div>
                  </div>
                </div>
                {pv.ok
                  ? <div className={`mt-1 text-xs font-bold ${pv.over ? "text-amber-700" : "text-emerald-700"}`}>New trip total {inr(pv.trip.totalCost)}{chatCtx.budget ? (pv.over ? ` · ${inr(pv.trip.totalCost - chatCtx.budget)} over budget` : " · within budget") : ""}</div>
                  : <div className="mt-1 text-xs font-bold text-amber-700">{pv.msg}</div>}
                <div className="mt-2 flex gap-2">
                  {m.sug.kind === "stop" && <button onClick={() => go("map")} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-900">Map</button>}
                  <button onClick={() => applySuggestion(m.sug)} className={`${grad} flex-1 rounded-xl py-2.5 text-sm font-bold`}>
                    {m.sug.kind === "stay" ? "Select This Stay" : m.sug.kind === "transport" ? "Switch Transport" : `Replace Stop ${m.sug.replaces || 2}`}
                  </button>
                </div>
              </div>
            );
          })()}
        </div>))}
        {msg && <p className="text-xs font-semibold text-emerald-800">{msg}</p>}
        {chatBusy && <Loader2 size={18} className="animate-spin text-slate-500" />}<div ref={chatEnd} />
      </div>
      <div className="space-y-3 border-t border-slate-200 p-4 md:mx-auto md:w-full md:max-w-3xl">
        <Outline cls="!py-2.5" onClick={() => { go("itinerary"); }}>View updated plan →</Outline>
        <AgentChips onPick={(c) => sendChat(c)} busy={chatBusy} />
        <div className="flex flex-wrap gap-2">{["Suggest a cheaper hotel", "Find a hotel near the beach", "Switch to train instead"].map((c) => (<button key={c} onClick={() => sendChat(c)} className="flex-1 rounded-xl border border-slate-300 px-2 py-2 text-xs font-semibold text-slate-900">{c}</button>))}</div>
        <div className="flex gap-2"><input className={inp + " mt-0"} value={chatText} onChange={(e) => setChatText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendChat()} placeholder="Ask for a cheaper hotel, switch to train/flight, or swap stops…" />
          <button onClick={() => sendChat()} className={`${grad} rounded-xl px-4 font-bold`} aria-label="Send"><Send size={16} /></button></div>
      </div>
    </div>
  );

  S.itinerary = () => {
    const J = trip.journey || [];
    const RJ = trip.oneWay ? [] : (trip.returnJourney || []);
    const T = ensureIds(trip); const curStay = !trip.noStay ? trip.stayOptions?.[trip.selectedStayIdx || 0] : null;
    const issues = analyzeTrip(trip, chatCtx);
    const totalStops = trip.days.reduce((n, x) => n + x.stops.length, 0);
    const row = (key, text, title, sub, meta, last) => (
      <div key={key} className="flex gap-3">
        <div className="flex flex-col items-center"><IconBadge text={text} size={40} />{!last && <span className="mt-1 w-0.5 flex-1 bg-slate-200" />}</div>
        <div className="min-w-0 flex-1 pb-5 pt-0.5">{meta && <div className="text-xs font-bold text-blue-700">{meta}</div>}<div className="font-extrabold text-slate-900">{title}</div><div className="text-xs text-slate-600">{sub}</div></div>
      </div>);
    const label = (t) => <div className="mb-2 mt-1 text-xs font-extrabold uppercase tracking-wide text-slate-500">{t}</div>;
    return (
      <div className="pb-44">
        <Bar title={trip.subtitle || dest.split(",")[0]} onBack={back} right={<button onClick={() => { setMapIdx(0); go("map"); }} aria-label="Open map"><ArrowUpRight size={20} className="text-slate-900" /></button>} />
        <div className="space-y-3 px-4">
          <div className={`${card} flex items-center gap-3 p-3`}><IconBadge text={trip.noStay ? "bus train transfer" : "temple heritage"} size={52} />
            <div><div className="text-xs font-bold text-emerald-700">{trip.oneWay ? "One-Way Plan" : "Round-Trip Plan"} · Ready</div><div className="font-extrabold text-slate-900">{trip.title}</div><div className="text-xs text-slate-600">{dates} · {adults} Traveler{Number(adults) > 1 ? "s" : ""}</div></div></div>
          {trip.note && <p className="rounded-lg bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-900">{trip.note}</p>}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className={`${card} p-2`}><div className="text-sm font-extrabold text-slate-900">{trip.noStay ? "Transit Only" : `${totalStops} Stops`}</div><div className="text-[11px] text-slate-500">{trip.oneWay ? "One-Way" : "Round-Trip"}</div></div>
            <div className={`${card} p-2`}><div className="text-sm font-extrabold text-slate-900">~{inr(trip.totalCost)}</div><div className="text-[11px] text-slate-500">Estimated fare</div></div>
            <div className={`${card} p-2`}><div className="text-sm font-extrabold text-slate-900">{trip.avgTransit || "22 min"}</div><div className="text-[11px] text-slate-500">Avg transit</div></div>
          </div>

          <div className={`${card} space-y-2 p-3 tzd-border-slate-700 tzd-bg-slate-900`}>
            <div className="text-xs font-extrabold uppercase tracking-wide text-blue-800 tzd-text-blue-300">Ask the Agent · one tap edits your plan</div>
            <AgentChips onPick={askAgent} busy={chatBusy} />
          </div>
          {(() => {
            const B = Number(budget) || 0;
            const projS = (i) => priceTrip({ ...trip, selectedStayIdx: i }).totalCost;
            const curTr = trip.transportOptions?.[trip.selectedTransportIdx || 0];
            const curSt = !trip.noStay ? trip.stayOptions?.[trip.selectedStayIdx || 0] : null;
            const fixed = !!trip.selectedStayFixed && !!curSt;
            const tsTotal = (curTr?.totalFare || 0) + (curSt?.totalStay || 0);
            const overTS = B > 0 && tsTotal > B; const overAll = B > 0 && trip.totalCost > B;
            const chip = (total) => (B > 0 ? (total <= B
              ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">Fits budget</span>
              : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">+{inr(total - B)} over</span>) : null);
            const kindOf = (t) => (/beach|sea/i.test(t) ? "beach" : /hostel|homestay/i.test(t) ? "hills" : "backwater");
            return (
              <>
                {B > 0 && (
                  <div className={`rounded-xl border-2 px-3 py-2 text-xs font-bold ${overTS ? "border-red-500 bg-red-50 text-red-800" : overAll ? "border-amber-500 bg-amber-50 text-amber-900" : "border-emerald-500 bg-emerald-50 text-emerald-900"}`}>
                    Transport + Stay {inr(tsTotal)} · Trip total {inr(trip.totalCost)} of your {inr(B)} target
                    {overTS ? " — transport and stay alone exceed your budget. Pick a cheaper hotel below or ask the Assistant for cheaper transport." : overAll ? " — slightly over target. A cheaper hotel below can bring it back." : " — within budget."}
                  </div>
                )}
                {curTr && (
                  <div className={`${card} flex items-center gap-3 p-3`}>
                    <IconBadge text={curTr.mode} size={38} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-extrabold uppercase tracking-wide text-blue-800">AI-planned transport</div>
                      <div className="truncate text-sm font-extrabold text-slate-900">{curTr.mode} · {curTr.name}</div>
                      <div className="text-[11px] text-slate-500">{curTr.cls} · {curTr.duration} · {inr(curTr.totalFare)}</div>
                    </div>
                    <button type="button" onClick={() => go("chat")} className="shrink-0 rounded-full border border-blue-700 px-2.5 py-1 text-[11px] font-bold text-blue-700">Change in chat</button>
                  </div>
                )}
                {!trip.noStay && trip.stayOptions?.length > 0 && (
                  <div className={`${card} space-y-2 p-3`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wide text-blue-800">Choose Your Stay · {trip.stayOptions.length} hotels</span>
                      <button type="button" disabled={moreBusy} onClick={loadMoreHotels} className="flex shrink-0 items-center gap-1 rounded-full border border-blue-700 px-2.5 py-1 text-[11px] font-bold text-blue-700 disabled:opacity-60">
                        {moreBusy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}Load More Hotels
                      </button>
                    </div>
                    {fixed && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border-2 border-emerald-600 bg-emerald-50 px-3 py-2">
                        <span className="flex min-w-0 items-center gap-1.5 text-sm font-extrabold text-emerald-900"><Check size={16} className="shrink-0" /><span className="truncate">Fixed Stay · {curSt.name}</span></span>
                        <button type="button" onClick={unfixStay} className="shrink-0 text-xs font-bold text-blue-700 underline">Change Hotel</button>
                      </div>
                    )}
                    <div id="stay-picker" className="flex flex-row flex-nowrap items-stretch gap-4 overflow-x-auto pb-2 snap-x snap-mandatory md:flex-wrap md:overflow-visible">
                      {trip.stayOptions.map((opt, idx) => {
                        const selected = idx === (trip.selectedStayIdx || 0); const isFixed = fixed && selected; const locked = fixed && !selected;
                        return (
                          <div key={opt.name + idx} className={`flex w-64 shrink-0 snap-start flex-col overflow-hidden rounded-2xl border-2 bg-white text-slate-900 md:w-[calc(33.333%-0.75rem)] md:shrink lg:w-[calc(25%-0.75rem)] tzd-bg-slate-900 ${isFixed ? "border-emerald-600" : selected ? "border-blue-700" : "border-slate-200"} ${locked ? "opacity-60" : ""}`}>
                            <button type="button" onClick={() => { setGalIdx(0); setInspectStay(idx); }} className="block w-full text-left" aria-label={`View room visuals of ${opt.name}`}>
                              <Img src={hotelGallery(opt, idx)[0].src} kind={kindOf(opt.type + " " + opt.area)} cls="h-44 w-full">
                                <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-bold text-slate-900">{opt.type}{opt.source === "serpapi" || opt.source === "hotelbeds" ? " · Live rate" : opt.est ? " · Est." : ""}</span>
                                {isFixed && <span className="absolute right-2 top-2 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">Fixed</span>}
                                <span className="absolute bottom-2 left-2 flex items-center gap-1 text-[11px] font-bold text-white"><Star size={12} className="fill-amber-300 text-amber-300" />{opt.stars}-star · {opt.rating}</span>
                              </Img>
                            </button>
                            <div className="space-y-1 p-3">
                              <div className="min-h-[2.5rem] text-sm font-extrabold leading-tight text-slate-900">{opt.name}</div>
                              <div className="flex items-center gap-1 text-xs text-slate-600"><MapPin size={12} className="shrink-0" /><span className="truncate">{opt.area}</span></div>
                              <div className="text-[11px] text-slate-500">{opt.type}{opt.custom ? " · Added by you" : ""} · {opt.roomType}</div>
                              {arr(opt.amenities).length > 0 && <div className="flex flex-wrap gap-1">{arr(opt.amenities).slice(0, 4).map((am) => <span key={am} className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-900 tzd-bg-blue-500-15 tzd-text-blue-200">{am}</span>)}</div>}
                              <div className="flex items-end justify-between pt-1">
                                <div><div className="text-sm font-extrabold text-blue-800">{inr(opt.perNight)}<span className="text-[10px] font-bold text-slate-500">/night</span></div><div className="text-[10px] text-slate-500">{inr(opt.totalStay)} · {nights} night{nights > 1 ? "s" : ""}{rooms > 1 ? ` · ${rooms} rooms` : ""}</div></div>
                                {!isFixed && chip(projS(idx))}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><button type="button" onClick={() => { setGalIdx(0); setInspectStay(idx); }} className="text-xs font-bold text-blue-700 underline">View Room Visuals</button><button type="button" onClick={() => { const gl = hotelGallery(opt, idx); setImmersive({ title: opt.name, photos: gl.map((g) => g.src[0]), labels: gl.map((g) => g.label), panorama: opt.panorama }); }} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700"><Orbit360 size={13} />360° / AR / VR</button></div>
                              <button type="button" disabled={locked} onClick={() => fixStay(idx)} className={`w-full rounded-xl py-2 text-sm font-bold ${isFixed ? "bg-emerald-600 text-white" : locked ? "bg-slate-200 text-slate-500" : "bg-blue-800 text-white"}`}>
                                {isFixed ? "Fixed ✓" : locked ? "Tap Change Hotel first" : "Select Hotel"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {!customOpen && <button type="button" onClick={() => setCustomOpen(true)} data-testid="custom-hotel" className="inline-flex shrink-0 snap-start items-center gap-1 self-center whitespace-nowrap rounded-full border border-blue-700 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800">+ Custom Hotel</button>}
                    </div>
                    {customOpen && (
                      <div className="space-y-1.5 rounded-2xl border border-blue-300 bg-blue-50/50 p-3">
                        <div className="text-xs font-extrabold text-blue-800">+ Custom Hotel</div>
                        <div className="grid gap-1.5 sm:grid-cols-3">
                          <input className={inp} value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Hotel name" />
                          <input className={inp} value={cArea} onChange={(e) => setCArea(e.target.value)} placeholder="Area (optional)" />
                          <input className={inp} inputMode="numeric" value={cRate} onChange={(e) => setCRate(e.target.value.replace(/\D/g, ""))} placeholder="Rate per night (₹)" /></div>
                        <div className="flex gap-2"><button type="button" onClick={() => setCustomOpen(false)} className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">Cancel</button><button type="button" onClick={addCustomStay} className="flex-1 rounded-xl bg-blue-800 py-2 text-xs font-bold text-white">Add & Fix Hotel</button></div>
                      </div>)}
                    {trip.stayOptions.some((x) => x.source === "hotelbeds" || x.source === "serpapi") && <p className="text-[10px] text-slate-500">{trip.stayOptions.some((x) => x.source === "hotelbeds") ? "Live rates from Hotelbeds, taxes included. The price is re-checked when you book." : "Live nightly rates and photos from Google Hotels (via SerpApi)."}</p>}
                    <Err />
                  </div>
                )}
                {inspectStay != null && !trip.noStay && trip.stayOptions?.[inspectStay] && (() => {
                  const o = trip.stayOptions[inspectStay]; const gal = hotelGallery(o, inspectStay); const isSel = inspectStay === (trip.selectedStayIdx || 0); const isFixedHere = fixed && isSel; const lockedHere = fixed && !isSel;
                  return (
                    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60" onClick={() => setInspectStay(null)}>
                      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4" onClick={(e) => e.stopPropagation()}>
                        <div className="mb-2 flex items-start justify-between gap-2">
                          <div><div className="text-base font-extrabold text-slate-900">{o.name}</div><div className="flex items-center gap-1 text-xs text-slate-600"><MapPin size={12} />{o.area} · {o.type} · {o.stars}-star · ★ {o.rating}</div></div>
                          <button type="button" onClick={() => setInspectStay(null)} aria-label="Close" className="rounded-full bg-slate-100 p-1.5 text-slate-700"><X size={18} /></button>
                        </div>
                        <div className="mb-1 text-xs font-extrabold uppercase tracking-wide text-slate-500">Room & Property Visuals</div>
                        <Img src={gal[galIdx].src} kind="backwater" cls="h-48 w-full rounded-2xl">
                          <span className="absolute bottom-2 left-3 text-sm font-bold text-white">{gal[galIdx].label}</span>
                        </Img>
                        <button type="button" onClick={() => setImmersive({ title: o.name, photos: gal.map((g) => g.src[0]), labels: gal.map((g) => g.label), panorama: o.panorama })} data-testid="try-before-use" className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-700 to-blue-700 py-2.5 text-sm font-extrabold text-white"><Orbit360 size={16} />Try It Before Use — AR / VR / 360°</button>
                        {o.panorama && <button type="button" onClick={() => setXrStay({ hotel_name: o.name, room_name: o.roomType || "Room", panorama_url: o.panorama, is_360_verified: true, photos: [] })} data-testid="partner-360" className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-700 bg-white py-2 text-xs font-extrabold text-indigo-800">Partner 360° tour + headset VR (WebXR)</button>}
                        <div className="mt-2 grid grid-cols-4 gap-2">
                          {gal.map((g, gi) => (
                            <button key={gi} type="button" onClick={() => setGalIdx(gi)} aria-label={g.label} className={`overflow-hidden rounded-xl border-2 ${gi === galIdx ? "border-blue-700" : "border-transparent"}`}>
                              <Img src={g.thumb} kind="backwater" cls="h-14 w-full" />
                              <div className="bg-white py-0.5 text-center text-[9px] font-bold leading-tight text-slate-700">{g.label}</div>
                            </button>
                          ))}
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                          <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-[11px] text-slate-500">Room category</div><div className="font-extrabold text-slate-900">{o.roomType}</div></div>
                          <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-[11px] text-slate-500">Nightly rate</div><div className="font-extrabold text-blue-800">{inr(o.perNight)}/night</div></div>
                          <div className="col-span-2 rounded-xl bg-slate-50 p-2.5"><div className="text-[11px] text-slate-500">Total stay · {nights} night{nights > 1 ? "s" : ""}{rooms > 1 ? ` · ${rooms} rooms` : ""}</div><div className="flex items-center justify-between"><span className="font-extrabold text-slate-900">{inr(o.totalStay)}</span>{!isFixedHere && chip(projS(inspectStay))}</div></div>
                        </div>
                        <div className="mt-3 text-xs font-extrabold uppercase tracking-wide text-slate-500">Amenities</div>
                        <div className="mt-1 flex flex-wrap gap-1.5">{o.amenities.map((a) => <span key={a} className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-900">{a}</span>)}</div>
                        {o.note && <p className="mt-2 text-xs text-slate-600">{o.note}</p>}
                        {gal.some((g) => !g.real) && <p className="mt-1 text-[10px] text-slate-500">{o.photos?.length ? "Views without a listing photo show a similar interior." : "This listing has no property photos yet, so these are interiors of a similar room."}</p>}
                        <button type="button" disabled={lockedHere} onClick={() => fixStay(inspectStay)} className={`mt-3 w-full rounded-xl py-3 font-bold ${isFixedHere ? "bg-emerald-600 text-white" : lockedHere ? "bg-slate-200 text-slate-500" : "bg-blue-800 text-white"}`}>
                          {isFixedHere ? "Fixed ✓ — Close" : lockedHere ? "Tap Change Hotel first" : "Select & Fix This Hotel"}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </>
            );
          })()}

          <div className="pt-2">
            {label(`Outbound Journey & Stay · ${dlabel(ci)}`)}
            {(() => {
              const outItems = {};
              J.filter((j) => !/stops & entry/i.test(j.t)).forEach((j, i) => { outItems[`out-${i}-${j.t}`] = { kind: "leg", j, i }; });
              if (!trip.noStay && curStay) outItems["stay"] = { kind: "stay" };
              const base = Object.keys(outItems);
              const ids = [...legOrder.out.filter((x) => base.includes(x)), ...base.filter((x) => !legOrder.out.includes(x))].filter((x) => !hiddenLegs.includes(x));
              const hid = base.filter((x) => hiddenLegs.includes(x)).length;
              const hide = (id) => setHiddenLegs((h) => [...h, id]);
              return (<>
                <LegList ids={ids} onReorder={(o) => setLegOrder((p) => ({ ...p, out: o }))} labelOf={(id) => (id === "stay" ? "your stay" : outItems[id].j.t)}
                  render={(id, handle) => {
                    const it = outItems[id];
                    if (it.kind === "stay") return (<LegCard handle={handle} text={`${curStay.name} ${curStay.type} hotel`} title={curStay.name} sub={`${curStay.area} · ${inr(curStay.perNight)}/night · ${inr(curStay.totalStay)} total · ${nights} night${nights > 1 ? "s" : ""}`} meta={`Your stay · Check-in · ${dlabel(ci)}`} badge={inr(curStay.totalStay)} swapLabel="Swap hotel"
                      onSwap={() => document.getElementById("stay-picker")?.scrollIntoView({ behavior: "smooth", block: "center" })} onEdit={() => { setCustomOpen(true); document.getElementById("stay-picker")?.scrollIntoView({ behavior: "smooth", block: "center" }); }} onRemove={() => hide(id)} />);
                    const { j, i } = it;
                    return (<LegCard handle={handle} text={`${j.t} ${j.s} ${i === 1 ? trip.mode || "" : ""}`} title={j.t} sub={j.s} meta={/check-in/i.test(j.t) ? `Check-in · ${dlabel(ci)}` : `Transit · ${dlabel(ci)}`} badge={/check-in/i.test(j.t) ? null : "Transit"} onSwap={i === 1 ? () => askAgent("Cheaper transport") : null} swapLabel="Swap transport" onRemove={() => hide(id)} />);
                  }} />
                {hid > 0 && <button type="button" onClick={() => setHiddenLegs((h) => h.filter((x) => !base.includes(x)))} className="mb-3 text-xs font-bold text-blue-700 underline tzd-text-blue-300">{hid} card{hid > 1 ? "s" : ""} hidden from this view · Restore</button>}
              </>);
            })()}
            {!trip.noStay && T.days.length > 0 && (
              <div className="mt-3">
                <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-500 tzd-text-slate-400"><GripVertical size={14} className="shrink-0" />Drag any card (mouse, or press and hold on touch) to reorder stops or move them to another day. Order, timings, transit legs and your budget update automatically.</p>
                <TrafficOrder days={T.days} city={dest.split(",")[0]} stayName={curStay?.name} onChange={commitDays} />
                <DayBoard days={T.days} labels={T.days.map((d, di) => `Day ${di + 1} · ${dlabel(new Date(ci.getTime() + di * 864e5))} · ${d.title}`)} onChange={commitDays} showZones={byHood}
                  onSwap={(s, di) => askAgent(`Swap "${s.name}" on day ${di + 1} for a similar alternative nearby that fits my budget.`)} />
              </div>)}
            {RJ.length > 0 && (
              <div className="mt-3">
                {label(`Return Journey · ${co ? dlabel(co) : "Return"}`)}
                {(() => {
                  const retItems = {}; RJ.forEach((j, i) => { retItems[`ret-${i}-${j.t}`] = j; });
                  const base = Object.keys(retItems);
                  const ids = [...legOrder.ret.filter((x) => base.includes(x)), ...base.filter((x) => !legOrder.ret.includes(x))].filter((x) => !hiddenLegs.includes(x));
                  const hid = base.filter((x) => hiddenLegs.includes(x)).length;
                  return (<>
                    <LegList ids={ids} onReorder={(o) => setLegOrder((p) => ({ ...p, ret: o }))} labelOf={(id) => retItems[id].t}
                      render={(id, handle) => { const j = retItems[id]; return <LegCard handle={handle} text={`${j.t} ${j.s}`} title={j.t} sub={j.s} meta={`Return · ${co ? dlabel(co) : ""}`} badge="Transit" onRemove={() => setHiddenLegs((h) => [...h, id])} />; }} />
                    {hid > 0 && <button type="button" onClick={() => setHiddenLegs((h) => h.filter((x) => !base.includes(x)))} className="mb-3 text-xs font-bold text-blue-700 underline tzd-text-blue-300">{hid} card{hid > 1 ? "s" : ""} hidden from this view · Restore</button>}
                  </>);
                })()}
              </div>)}
          </div>
          {BudgetCard()}
          {(() => { const plan = [...issues, ...agentNotes].filter((a) => PLAN_ALERTS.includes(a.type)); return plan.length > 0 && (
            <div className={`${card} mt-3 space-y-2 p-3 tzd-border-slate-700 tzd-bg-slate-900`}>
              <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-blue-800 tzd-text-blue-300"><Sparkles size={14} />Tripzy Agent insights</div>
              <AlertList alerts={plan} />
            </div>); })()}
          <p className="mt-3 rounded-xl bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900 tzd-bg-blue-500-15 tzd-text-blue-200">Packing list, safety guidelines and step-by-step instructions appear in your AI Trip Concierge briefing once you confirm the trip.</p>
        </div>
        <div className="fixed bottom-0 left-1/2 z-30 w-full max-w-md md:max-w-4xl -translate-x-1/2 space-y-2 border-t border-slate-200 bg-white p-3">
          <div className="flex gap-2"><button onClick={() => go("plan")} className="w-24 rounded-xl border border-slate-300 py-3 font-bold text-slate-900">Adjust</button><Outline onClick={() => { setMapIdx(0); go("map"); }}>Open Route Map</Outline></div>
          <Primary onClick={() => { setCart(null); go("confirm"); }}>Confirm & Proceed →</Primary></div>
      </div>
    );
  };

  S.confirm = () => {
    const RJ = trip.oneWay ? [] : (trip.returnJourney || []);
    const chosenTr = trip.transportOptions?.[trip.selectedTransportIdx];
    const chosenSt = trip.stayOptions?.[trip.selectedStayIdx];
    return (
      <div className="pb-6"><Bar title="Confirm Your Trip" onBack={back} />
        <div className="space-y-3 px-4">
          <div data-testid="confirm-card" className={`${card} overflow-hidden`}>
            <div className="bg-gradient-to-r from-blue-700 to-indigo-700 px-4 py-3 text-white">
              <div className="text-[10px] font-extrabold uppercase tracking-[.16em] text-sky-200">{trip.oneWay ? "One-way plan" : "Round-trip plan"} · ready to confirm</div>
              <div className="font-black leading-snug">{trip.title}</div>
              <div className="text-xs text-white/85">{trip.subtitle} · {dates} · {adults} Traveler{Number(adults) > 1 ? "s" : ""} · {group}</div></div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-100 px-4 py-3">
              {[...new Set([...trip.journey, ...RJ].map((j) => modeKey(`${j.t} ${j.s} ${trip.mode || ""}`)))].filter((k) => k !== "place").map((k) => (<span key={k} className="flex items-center gap-1.5 text-xs font-bold text-slate-700"><ModeIcon text={k === "stay" ? "hotel" : k === "cab" ? "cab" : k} size={30} />{MODE_STYLE[k][2]}</span>))}
              <span className="ml-auto text-sm font-black text-blue-800">~{inr(trip.totalCost)}</span></div>
            <div className="space-y-1 px-4 py-3">
              {chosenTr && <div className="flex items-center gap-2 text-xs font-bold text-slate-800"><ModeIcon text={chosenTr.mode} size={26} /><span className="min-w-0 flex-1 truncate">{chosenTr.mode} — {chosenTr.name}</span><span className="text-blue-800">{inr(chosenTr.totalFare)}</span></div>}
              {chosenSt && !trip.noStay && <div className="flex items-center gap-2 text-xs font-bold text-slate-800"><ModeIcon text="hotel stay" size={26} /><span className="min-w-0 flex-1 truncate">{trip.selectedStayFixed ? "Fixed stay" : "Planned stay"} · {chosenSt.name}</span><span className="text-emerald-800">{inr(chosenSt.totalStay)}</span></div>}</div>
          </div>
          {[["Outbound journey · " + dlabel(ci), trip.journey, true], ...(RJ.length ? [["Return journey · " + (co ? dlabel(co) : "Return"), RJ, false]] : [])].map(([ttl, legs, isOut]) => (
            <div key={ttl} className={`${card} p-4`}><div className="mb-2 font-extrabold text-slate-900">{ttl}</div>
              {legs.map((j, i) => (<div key={i} className="flex gap-3">
                <div className="flex flex-col items-center"><ModeIcon text={`${j.t} ${j.s} ${isOut && i === 1 ? trip.mode || "" : ""}`} size={42} label />{i < legs.length - 1 && <span className="my-1 w-px flex-1 bg-slate-200" />}</div>
                <div className="min-w-0 flex-1 pb-3 pt-1"><div className="text-sm font-bold text-slate-900">{j.t}</div><div className="text-xs text-slate-600">{j.s}</div></div></div>))}</div>))}
          {BudgetCard()}
          {(() => {
            const modeWord = /flight|air/i.test(trip.mode || "") ? "airport" : /bus/i.test(trip.mode || "") ? "bus stand" : "railway station"; const dn0 = String(trip.subtitle || dest).split(",")[0];
            const d2d = [{ label: `Home · ${pickup}`, query: pickup, ic: "home pickup" }, { label: `Boarding Station · ${liveBoarding || pickup}`, query: `${String(liveBoarding || pickup).split(",")[0]} ${modeWord}`, ic: "train station" }, { label: `Destination Station · ${dn0}`, query: `${dn0} ${modeWord}`, ic: "train station" }, ...(chosenSt && !trip.noStay ? [{ label: `Hotel · ${chosenSt.name}`, query: `${chosenSt.name}, ${dn0}`, ic: "hotel stay" }] : [])];
            const input = appTripToDirector(trip, { dest: trip.subtitle || dest, origin: pickup, dates, travellers: Number(adults) || 1, stay: chosenSt && !trip.noStay ? { ...chosenSt, photos: arr(chosenSt.photos) } : undefined, routePoints: d2d });
            return Lazy(<TripImmersivePreview trip={input} resolve={geoCode} onStudio={() => go("studio")} />);
          })()}
          <ReadinessBriefing id={`draft_${trip.subtitle || dest}_${isoDay(ci)}`} dest={trip.subtitle || dest} start={ci} end={co || new Date(+ci + 864e5 * Math.max(1, trip.nights || 1))} nights={trip.nights || nights} pax={adults} modes={briefModes({ ...trip, mode: chosenTr?.mode })} stops={briefStops(trip)} />
          <div className={`${card} flex items-center justify-between p-3`}><span className="text-sm font-bold text-slate-900">Free cancellation until {dlabel(new Date(ci.getTime() - 7 * 864e5))}</span><span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-900">Included</span></div>
          <Primary onClick={() => go("passenger")}>Proceed to Payment →</Primary></div></div>
    );
  };

  S.cart = () => {
    const c = cartItems.length ? unifyCart(cartItems, dest) : null;
    return (
      <div className="pb-28"><Bar title="Your Cart" sub="Transport + stay in one checkout" onBack={back} />
        <div className="space-y-3 px-4">
          {!c && <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">Your cart is empty. Add a ticket or a stay below.</p>}
          {c && cartItems.map((i) => (
            <div key={i.kind} className={`${card} flex items-start gap-3 p-3`}><IconBadge text={i.kind === "stay" ? "hotel stay" : `${i.mode || ""} bus`} size={44} />
              <div className="min-w-0 flex-1"><div className="text-xs font-bold text-blue-700">{i.kind === "stay" ? "Stay" : i.mode}</div><div className="truncate font-extrabold text-slate-900">{i.title}</div><div className="text-xs text-slate-600">{i.subtitle}</div>
                <button type="button" onClick={() => removeFromCart(i.kind)} className="mt-1 text-xs font-bold text-red-700 underline">Remove</button></div>
              <div className="shrink-0 text-right font-extrabold text-blue-800">{inr(i.amount)}</div></div>))}
          <div className="grid grid-cols-2 gap-2"><Outline cls="!py-2.5 !text-sm" onClick={() => go("transport")}>+ Add transport</Outline><Outline cls="!py-2.5 !text-sm" onClick={() => openStays(city, true)}>+ Add stay</Outline></div>
          {c && (
            <div className={`${card} p-4`}><div className="mb-2 font-extrabold text-slate-900">Itemised cost</div>
              {c.breakdown.map((b) => (<div key={b.label} className="flex justify-between py-1 text-sm text-slate-700"><span>{b.label}</span><span className="font-bold text-slate-900">{inr(b.amount)}</span></div>))}
              <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-slate-900"><span>Total</span><span>{inr(c.totalCost)}</span></div>
              <p className="mt-1 text-[11px] text-slate-500">One 3% Tripzy service fee covers the whole order. The final price is confirmed by Tripzy before payment.</p></div>)}
        </div>
        {c && <div className="fixed bottom-0 left-1/2 z-30 w-full max-w-md md:max-w-4xl -translate-x-1/2 border-t border-slate-200 bg-white p-3"><Primary onClick={() => { setCart(c); go("passenger"); }}>Continue to Passenger Details →</Primary></div>}
      </div>
    );
  };

  S.passenger = () => (
    <div className="pb-8"><Bar title="Passenger Details" sub={`Step 2 of 3 · ${paxN} traveler${paxN > 1 ? "s" : ""} · no sign-up needed`} onBack={back} />
      <div className="space-y-3 px-4">
        <div className={`${card} space-y-2 p-3`}><div className="font-extrabold text-slate-900">Lead traveler contact</div>
          <Fld label="Email"><input type="email" className={inp} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></Fld>
          <div className="flex gap-2"><Fld label="Code"><input className={inp + " w-16"} value="+91" readOnly /></Fld><div className="flex-1"><Fld label="Mobile number"><input inputMode="tel" className={inp} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" /></Fld></div></div></div>
        {Array.from({ length: paxN }, (_, i) => { const x = paxAt(i); return (
          <div key={i} className={`${card} space-y-2 p-3`}>
            <div className="flex justify-between font-extrabold text-slate-900">Traveler {i + 1}<span className="text-xs font-medium text-slate-500">{i === 0 ? "Lead traveler" : "Co-traveler"}</span></div>
            <Fld label="Full name (as on ID)"><input aria-label={`Traveler ${i + 1} full name`} className={inp} value={x.name} onChange={(e) => setPax(i, "name", e.target.value)} placeholder="First and last name" /></Fld>
            <div className="grid grid-cols-2 gap-2">
              <Fld label="Age"><input aria-label={`Traveler ${i + 1} age`} inputMode="numeric" className={inp} value={x.age} onChange={(e) => setPax(i, "age", e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="24" /></Fld>
              <Fld label="Gender"><select aria-label={`Traveler ${i + 1} gender`} className={inp} value={x.gender} onChange={(e) => setPax(i, "gender", e.target.value)}><option value="">Select</option><option>Male</option><option>Female</option><option>Other</option></select></Fld></div>
            {(() => { const intl = isInternationalTraveler(tripIntl, x.nationality); return (<>
              <Fld label="Nationality"><select aria-label={`Traveler ${i + 1} nationality`} className={inp} value={x.nationality} onChange={(e) => setPax(i, "nationality", e.target.value)}>{NATIONALITIES.map((t) => <option key={t}>{t}</option>)}</select></Fld>
              {intl ? (
                <div data-testid="id-international"><Fld label="Passport Number (optional now)"><input aria-label={`Traveler ${i + 1} passport number`} className={inp + " uppercase"} value={x.idNumber} onChange={(e) => setPax(i, "idNumber", e.target.value)} placeholder="Passport number" /></Fld><p className="mt-1 text-[11px] text-slate-500">{INTL_NOTE}</p></div>
              ) : (
                <div className="grid grid-cols-2 gap-2" data-testid="id-domestic">
                  <Fld label="ID type (optional)"><select aria-label={`Traveler ${i + 1} ID type`} className={inp} value={x.idType} onChange={(e) => setPax(i, "idType", e.target.value)}><option value="">Select ID</option>{DOMESTIC_ID_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Fld>
                  <Fld label={idLabel(false, x.idType)}><input aria-label={`Traveler ${i + 1} ID number`} className={inp + " uppercase"} value={x.idNumber} disabled={!x.idType} onChange={(e) => setPax(i, "idNumber", e.target.value)} placeholder={x.idType ? (x.idType === "Aadhaar" ? "12 digits" : "ID number") : "Pick an ID type first"} /></Fld></div>
              )}</>); })()}
          </div>); })}
        <p className="px-1 text-[11px] text-slate-500">ID details are optional while planning. Used only by Tripzy to book your tickets and stay. Operators see it on the secure admin desk.</p>
        <div className={`${card} p-3`}><div className="flex items-center justify-between"><div><div className="font-extrabold text-slate-900">Add GST / PAN for invoice</div><div className="text-xs text-slate-500">Optional · for business bookings</div></div><Toggle on={gst} set={setGst} /></div>
          {gst && <Fld label="GSTIN"><input className={inp} value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="22AAAAA0000A1Z5" /></Fld>}</div>
        <Err />
        <Primary disabled={saving} onClick={toPayment}>{saving && <Loader2 size={18} className="animate-spin" />}Continue to Payment →</Primary></div></div>
  );

  S.payment = () => {
    const verified = booking?.status === "awaiting_payment"; const vAmt = verifiedOf(booking);
    const amount = verified ? vAmt || cartNow.totalCost : lock ? 99 : 0;
    const upi = `upi://pay?pa=${UPI_ID}&pn=Tripzy&am=${amount}&tn=${bcode}&cu=INR`;
    const qr = (
      <div className={`${card} flex flex-col items-center p-4`}>
        <QrSvg size={170} value={upi} />
        <div className="mt-3 flex w-full items-center justify-between rounded-xl bg-slate-100 px-3 py-2"><span className="font-mono text-sm text-slate-900">{UPI_ID}</span>
          <button onClick={() => { navigator.clipboard?.writeText(UPI_ID)?.catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1500); }} aria-label="Copy UPI ID" className="text-blue-700">{copied ? <Check size={18} /> : <Copy size={18} />}</button></div>
        <p className="mt-2 text-xs text-slate-600">Add {bcode} in the payment note.</p></div>);
    return (
      <div className="pb-8"><Bar title={verified ? "Pay Verified Fare" : "Request Exact Quote"} onBack={back} />
        <div className="space-y-3 px-4">
          <FestiveBadge date={ci} />
          {verified ? (<>
            <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-4 text-center"><div className="text-xs font-bold text-emerald-800">Exact verified fare</div><div className="text-3xl font-extrabold text-slate-900">{inr(amount)}</div><div className="text-xs text-slate-600">{bcode} · estimate was ~{inr(cartNow.totalCost)}</div></div>
            {qr}<Err />
            <Primary disabled={saving} onClick={pay}>{saving && <Loader2 size={18} className="animate-spin" />}I Have Completed Payment</Primary>
            <button onClick={() => go("timeout")} className="w-full text-center text-sm font-bold text-blue-700 underline">Simulate Timeout</button>
          </>) : (<>
            <div className={`${card} p-4`}><div className="mb-2 flex justify-between font-extrabold text-slate-900"><span>Order summary</span><span className="text-blue-700">{draftCode || bcode}</span></div>
              {cartNow.breakdown.filter((b) => !cartNow.noStay || b.amount > 0).map((b) => (<div key={b.label} className="flex justify-between py-1 text-sm text-slate-700"><span>{b.label}</span><span className="font-semibold text-slate-900">{inr(b.amount)}</span></div>))}
              <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 font-extrabold text-slate-900"><span>Estimated Total</span><span className="text-blue-800">{inr(cartNow.totalCost)}</span></div>
              <p className="mt-1 text-[11px] text-slate-600">{FARE_NOTE}</p></div>
            <div className="rounded-2xl bg-blue-50 p-3 text-sm text-slate-900"><b>No payment yet.</b> Tripzy checks exact seat availability and confirms your final fare first. Once verified, you can pay directly via UPI on Your Trip Details.</div>
            <div className={`${card} flex items-center justify-between gap-3 p-3`}><div><div className="text-sm font-bold text-slate-900">Add ₹99 refundable lock-in token</div><div className="text-xs text-slate-600">Optional. Helps hold seats while we confirm. Default is a ₹0 request.</div></div><Toggle on={lock} set={setLock} /></div>
            {lock && qr}<Err />
            <Primary disabled={saving} onClick={requestQuote}>{saving && <Loader2 size={18} className="animate-spin" />}Request Exact Quote & Lock Seats</Primary>
          </>)}
        </div></div>
    );
  };

  S.timeout = () => (
    <div className="flex min-h-[85vh] flex-col px-5 pb-6">
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <span className="rounded-full bg-amber-100 p-5 text-amber-700"><Clock size={34} /></span>
        <h1 className="mt-4 text-2xl font-extrabold text-slate-900">Your UPI payment timed out</h1>
        <p className="mt-2 text-sm text-slate-600">Your booking is safe. If any amount was debited, it will be refunded automatically to your account.</p>
        <div className={`${card} mt-5 w-full p-4 text-left`}><div className="text-xs text-slate-500">Booking attempted</div><div className="font-extrabold text-slate-900">{cartNow.title}</div><div className="text-sm text-slate-500">{cartNow.subtitle} · {dates} · {adults} Adults</div>
          <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-sm"><span className="text-slate-600">Amount</span><b className="text-slate-900">{inr(cartNow.totalCost)}</b></div></div>
        <p className="mt-3 text-sm text-slate-600">Need help? <a className="font-bold text-blue-700" href={`https://wa.me/${CONCIERGE_WHATSAPP}`} target="_blank" rel="noreferrer">Contact Tripzy Support</a></p></div>
      <div className="space-y-2"><Primary onClick={() => { setScreen("payment"); }}>Retry Payment</Primary><Outline onClick={() => { setScreen("payment"); }}>Choose Another Payment Method</Outline></div>
    </div>
  );

  S.trip = () => {
    const stLabel = { pending_payment: "Awaiting payment", verifying_availability: "Confirming exact fare", awaiting_payment: "Verified: ready to pay", payment_verifying: "Verifying payment", confirmed: "Booking confirmed", cab_assigned: "Transfer assigned", delayed: "Trip delayed", completed: "Trip completed", cancelled: "Booking cancelled" }[st] || String(st).replace(/_/g, " ");
    const tone = st === "delayed" || st === "cancelled" ? "bg-red-600 text-white" : ["pending_payment", "verifying_availability", "payment_verifying"].includes(st) ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900";
    const steps = ["verifying_availability", "awaiting_payment", "payment_verifying", "confirmed", "cab_assigned"]; const idx = steps.indexOf(st);
    const J = act.journey || []; const RJ = act.oneWay ? [] : (act.returnJourney || []); const vAmt = verifiedOf(booking);
    const pnr = (note.match(/PNR[:\s#-]*([A-Z0-9-]{4,})/i) || [])[1]; const seat = (note.match(/Seat[:\s#-]*([A-Z0-9]+)/i) || [])[1];
    const cab = (note.match(/\b(?:Cab|Driver|Auto)\b[^.\n]*/i) || [])[0]; const room = roomOf(note);

    const cabText = booking?.cab_details || cab || "";
    const transitText = booking?.transit_details || [pnr && `PNR ${pnr}`, seat && `Seat ${seat}`].filter(Boolean).join(" · ");
    const stayText = booking?.stay_details || (room ? `Room ${room} assigned` : "");
    const actText = booking?.activity_details || "";
    const retTransitText = booking?.return_transit_details || "";
    const retCabText = booking?.return_cab_details || "";

    const buf = buffersOf(booking);
    const passes = [
      {
        k: "Outbound Doorstep Pickup",
        t: `Pickup${buf?.departureCabPickup ? " " + fmtStamp(buf.departureCabPickup) : ""}: ${booking?.pickup_location || pickup}`,
        d: (buf?.cabDispatch ? `Cab dispatched at ${fmtBufTime(buf.cabDispatch)} (T − 15m) · ops alert ${fmtBufTime(buf.adminAlert)} (T − 2h). ` : "") + (cabText || `Transfer to ${liveBoarding} · Auto / Cab details & OTP unlock 2 hrs before pickup`),
        ok: !!cabText || st === "cab_assigned",
        qr: `TRIPZY|${bcode}|OUTBOUND_CAB|${cabText || livePinQuery}`,
        pdf: booking?.cab_pdf_url || "",
      },
    ];
    if (act.kind !== "stay") {
      passes.push({
        k: act.mode ? `Outbound ${act.mode.slice(0, -1)} Ticket` : "Outbound Intercity Ticket",
        t: `Boards at ${liveBoarding}`,
        d: transitText || "PNR & seat details issued after confirmation",
        ok: !!transitText || confirmed,
        qr: `TRIPZY|${bcode}|OUTBOUND_TKT|${transitText || liveBoarding}`,
        pdf: booking?.transit_pdf_url || "",
      });
    }
    if (buf?.arrivalCabPickup) passes.push({ k: "Arrival Cab Pickup", t: `At the station ${fmtStamp(buf.arrivalCabPickup)}`, d: "Your driver meets you 15 min after the service arrives (deboarding buffer)", ok: confirmed, qr: `TRIPZY|${bcode}|ARRIVAL_CAB|${new Date(buf.arrivalCabPickup).toISOString()}`, pdf: "" });
    if (act.kind === "stay" || (!act.noStay && act.breakdown?.some((b) => /stay|hotel/i.test(b.label) && b.amount > 0))) {
      passes.push({
        k: "Stay Voucher",
        t: act.stay?.name || J.find((j) => /check-in/i.test(j.t))?.t || "Stay Voucher",
        d: stayText || "Show this QR or voucher at check-in",
        ok: !!stayText || confirmed,
        qr: `TRIPZY|${bcode}|STAY|${stayText || act.stay?.name || ""}`,
        pdf: booking?.stay_pdf_url || "",
      });
    }
    const stop = act.days?.[0]?.stops?.[0];
    if (stop && !act.noStay) {
      passes.push({
        k: "Monument / Entry Pass",
        t: stop.name,
        d: actText || stop.note || "Entry ticket",
        ok: !!actText || confirmed,
        qr: `TRIPZY|${bcode}|ENTRY|${actText || stop.name}`,
        pdf: booking?.activity_pdf_url || "",
      });
    }
    if (!act.oneWay && RJ.length > 0) {
      passes.push({
        k: act.mode ? `Return ${act.mode.slice(0, -1)} Ticket` : "Return Intercity Ticket",
        t: `Boards at ${liveReturnBoarding}`,
        d: retTransitText || "Return PNR & seat details issued after confirmation",
        ok: !!retTransitText || confirmed,
        qr: `TRIPZY|${bcode}|RETURN_TKT|${retTransitText || liveReturnBoarding}`,
        pdf: booking?.return_transit_pdf_url || "",
      });
      passes.push({
        k: "Return Doorstep Drop",
        t: `Drop to ${booking?.pickup_location || pickup}`,
        d: retCabText || "Home drop vehicle details unlock 2 hrs before arrival",
        ok: !!retCabText || st === "cab_assigned",
        qr: `TRIPZY|${bcode}|RETURN_CAB|${retCabText || livePinQuery}`,
        pdf: booking?.return_cab_pdf_url || "",
      });
    }

    return (
      <div className="pb-24"><Bar title="Your Trip Details" onBack={back} right={<button onClick={() => loadBooking(code)} aria-label="Refresh"><RefreshCw size={18} className="text-slate-900" /></button>} />
        <div className="space-y-3 px-4">
          <div className="flex gap-2"><input className={inp + " mt-0 uppercase"} value={lookup} onChange={(e) => setLookup(e.target.value)} placeholder="Find a trip: TZ-48213" />
            <button onClick={async () => { const d = await loadBooking(lookup); setMsg(d ? "Trip loaded." : "No trip found for that code."); }} className={`${grad} rounded-xl px-4 font-bold`}>Find</button></div>
          <div className={`rounded-xl px-3 py-2.5 ${tone}`}><div className="font-extrabold">{stLabel}</div><div className="text-xs">{act.title} · {act.subtitle} · {bcode}</div></div>
          {st === "delayed" && <button onClick={() => go("alert")} className="flex w-full items-center gap-2 rounded-full bg-red-600 px-3 py-2 text-left text-sm font-bold text-white"><AlertTriangle size={16} className="shrink-0" />Trip delayed — Tap for backup options<ChevronRight size={16} className="ml-auto shrink-0" /></button>}
          <div className="flex gap-1">{steps.map((s2, i) => <div key={s2} className={`h-1.5 flex-1 rounded-full ${i <= idx ? "bg-blue-700" : "bg-slate-200"}`} />)}</div>
          {(() => {
            const ll = livePos || parseLatLng(booking?.current_location);
            return (
              <div className={`${card} space-y-2 p-3`}>
                <div className="text-sm font-extrabold text-slate-900">{ll ? "Your live location" : "Outbound boarding point"}</div>
                <MapEmbed title="Trip map" cls="h-64" coords={ll} query={liveBoarding} region={coords} />
              </div>
            );
          })()}
          <div className="rounded-2xl border-2 border-blue-700 bg-blue-50 p-3"><div className="text-xs font-bold text-blue-800">Latest from Tripzy Support</div><p className="mt-1 whitespace-pre-wrap text-sm text-slate-900">{note}</p>
            <div className="mt-2 rounded-xl bg-white/80 p-2 text-xs text-slate-800">
              <div><b>Outbound Boarding:</b> {liveBoarding}</div>
              {!act.oneWay && <div className="mt-0.5"><b>Return Boarding:</b> {liveReturnBoarding}</div>}
              {act.chosenTransport && <div className="mt-0.5"><b>Selected Mode:</b> {act.chosenTransport.mode} ({act.chosenTransport.name})</div>}
              {act.stay?.name && <div className="mt-0.5"><b>Selected Stay:</b> {act.stay.name}</div>}
            </div>
          </div>
          {st === "awaiting_payment" && (
            <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-3"><div className="text-xs font-bold text-emerald-800">Exact verified fare</div>
              <div className="text-3xl font-extrabold text-slate-900">{vAmt ? inr(vAmt) : "Awaiting amount"}</div>
              <p className="text-xs text-slate-600">Confirmed by Tripzy{act.totalCost ? ` · estimate was ~${inr(act.totalCost)}` : ""}.</p>
              <Primary cls="mt-2" onClick={() => go("payment")}>Pay Verified Fare via UPI</Primary></div>)}
          <MasterCard bcode={bcode} j={act} row={booking} tracking={tracking} onScan={() => openScanner(code)} /><BufferCard row={booking} /><WeatherStrip place={String(act.destination || booking?.destination || "")} geocode={geoCode} />
          <VaultDrawer docs={[...vaultOf(booking), ...customPdfs.filter((c) => !c.code || c.code === bcode)]} open={vaultOpen} setOpen={setVaultOpen} onOpen={setPdfDoc} onUpload={uploadPdf} />
          <ReadinessBriefing id={bcode} dest={act.subtitle || act.destination || booking?.destination || dest} start={act.startISO ? new Date(act.startISO) : ci} end={act.endISO ? new Date(act.endISO) : co} nights={act.nights || nights} pax={act.travelers || booking?.travelers_count || adults} modes={briefModes(act)} stops={briefStops(act)} />
          {arr(booking?.managed_segments).length > 0 && (<><div className="pt-1 font-extrabold text-slate-900">Your trip, step by step</div><SegmentList segs={booking.managed_segments} onOpen={setPdfDoc} startISO={act.startISO} /></>)}
          {!arr(booking?.managed_segments).length && <div className="pt-1 font-extrabold text-slate-900">Ticket details</div>}
          {!arr(booking?.managed_segments).length && passes.map((x) => (
            <div key={x.k + x.t} className={`${card} p-3`}><div className="flex items-center justify-between gap-2"><div className="text-xs font-bold text-blue-700">{x.k}</div><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${x.ok ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-900"}`}>{x.ok ? "Ready" : "Pending"}</span></div>
              <div className="font-extrabold text-slate-900">{x.t}</div><div className="text-sm text-slate-600">{x.d}</div></div>))}
          <div className="grid grid-cols-2 gap-2">
            <Outline cls="!py-2.5 !text-sm" onClick={() => { setMapIdx(0); go("map"); }}><MapPin size={16} />Route Map</Outline>
            <Primary cls={`!py-2.5 !text-sm ${tracking ? "" : "opacity-60"}`} onClick={() => checkIn(false)}><Locate size={16} />{tracking ? "Live Check-In" : "Check-In locked"}</Primary></div>
          {lastSeen && <div className="text-center text-xs font-semibold text-slate-600">Last checked in at {fmtTime(lastSeen)}</div>}
          <LiveLoc />
          <a target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-lg bg-emerald-700 py-2 text-sm font-bold text-white" href={`https://wa.me/${CONCIERGE_WHATSAPP}?text=${encodeURIComponent("Hi Tripzy Support! Sharing my live trip location for booking " + bcode)}`}><MessageCircle size={16} />Share Live Location on WhatsApp</a>
          {st !== "delayed" && <button onClick={() => go("alert")} className="w-full text-center text-xs font-bold text-red-700 underline">Disruption & backup options</button>}
          <Err />
          <div className="pt-1 font-extrabold text-slate-900">Outbound journey</div>
          {J.slice(0, 4).map((j, i) => (
            <div key={i} className={`${card} flex items-center gap-3 p-3`}><IconBadge text={`${j.t} ${j.s} ${i === 1 ? act.mode || "" : ""}`} size={44} /><div><div className="font-extrabold text-slate-900">{j.t}</div><div className="text-sm text-slate-600">{j.s}</div></div></div>))}
          {!act.oneWay && RJ.length > 0 && (
            <>
              <div className="pt-1 font-extrabold text-slate-900">Return journey</div>
              {RJ.map((j, i) => (
                <div key={"r" + i} className={`${card} flex items-center gap-3 p-3`}><IconBadge text={`${j.t} ${j.s}`} size={44} /><div><div className="font-extrabold text-slate-900">{j.t}</div><div className="text-sm text-slate-600">{j.s}</div></div></div>))}
            </>
          )}
          {demo && (<div className="rounded-2xl border border-dashed border-amber-500 p-3"><div className="mb-2 text-xs font-bold text-amber-800">Demo: simulate Tripzy updates</div>
            <div className="grid grid-cols-2 gap-2">{[["verifying_availability", STATUS_NOTE.verifying_availability, {}], ["awaiting_payment", `Exact fare verified: ₹${Math.round((act.totalCost || 3000) * 0.97 / 10) * 10}. Pay via UPI to lock your seats.`, { verified_amount: Math.round((act.totalCost || 3000) * 0.97 / 10) * 10 }], ["confirmed", "Booking confirmed! Tickets issued.", { transit_details: "PNR TZ48213 · Seat 12" }], ["cab_assigned", "Doorstep transfer assigned.", { cab_details: "Auto KA01 AB 1234 · Driver Ravi: 98765 43210" }], ["delayed", STATUS_NOTE.delayed, {}]].map(([s2, n2, extra]) => (
              <button key={s2} className="rounded-lg bg-amber-100 px-2 py-2 text-xs font-bold text-amber-900" onClick={async () => { const p = { status: s2, live_update_note: n2, ...extra }; try { if (code) await dbPatch(code, p); } catch { /* demo only */ } setBooking((b) => ({ ...(b || {}), ...p })); }}>{s2}</button>))}</div></div>)}
        </div>
      </div>
    );
  };

  S.alert = () => {
    const bk = act.backup || {};
    const parsed = note.split("\n").map((l) => l.trim().match(/^(?:option\s*\d*|alt(?:ernate)?\s*\d*|[-•*])\s*[:.)-]\s*(.+)$/i)).filter(Boolean).map((m) => {
      const [t, ...d] = m[1].split(/\s+[—-]\s+/); const x = (m[1].match(/\+\s*₹\s*([\d,]+)/) || [])[1];
      return { title: t.trim(), detail: d.join(" · "), extra: x ? Number(x.replace(/,/g, "")) : 0 };
    });
    const fallback = [{ title: `Next ${act.mode ? act.mode.slice(0, -1).toLowerCase() : "departure"}`, detail: "Departs in about 2.5 hours · same fare", extra: 0 }, { title: "Evening departure", detail: "Departs 7:30 PM", extra: 850 }, { title: "Private cab, door to door", detail: "Leaves from your doorstep", extra: 2400 }];
    const opts = bk.options?.length ? bk.options : parsed.length ? parsed : fallback;
    const sel = Math.min(bkSel, opts.length - 1);
    const headline = note.split("\n").filter((l) => !/^\s*(option|alt|[-•*])/i.test(l)).join(" ").trim() || "Your trip was disrupted. Tripzy Support has backup options ready.";
    const steps = bk.steps?.length ? bk.steps : (act.journey || []).slice(0, 4).map((j, i) => `${j.t}: ${i === 1 ? "rescheduled to match your backup" : "kept in sync"}`);
    return (
      <DisruptionScreen
        booking={booking} code={bcode} trip={act} headline={headline} options={opts} steps={steps} backupItinerary={bk.itinerary} whatsapp={CONCIERGE_WHATSAPP}
        supabaseUrl={SUPABASE_URL} supabaseKey={SUPABASE_PUBLISHABLE_KEY}
        ui={{ Primary, Outline, IconBadge, LogoSvg, QrSvg, card, inr }}
        save={async (patch) => { if (!code) throw new Error("Open your booking first."); const r = await dbPatch(code, patch); sync(); return r; }}
        merge={(row) => setBooking((b) => normRow({ ...(b || {}), ...row }))}
        refetch={async () => { if (!code) return; const d = await dbGet(code); if (d) setBooking((b) => ({ ...(b || {}), ...d })); }}
        suggest={(rq) => api.disrupt(rq).catch(() => null)} geocode={geoCode} qrValue={masterPayload(bcode, act, booking)} notify={setMsg}
      />
    );
  };

  S.profile = () => (
    <div className="pb-24"><Bar title="Profile & Settings" />
      <div className="space-y-3 px-4">
        <div className={`${card} flex items-center gap-3 p-4`}><span className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-100 text-lg font-extrabold text-blue-800">SB</span><div><div className="font-extrabold text-slate-900">Sravanth Bikkasani</div><div className="text-xs font-bold text-blue-700">Tripzy · {demo ? "Demo mode" : "Synced"}</div></div></div>
        <div className="grid grid-cols-3 gap-2 text-center">{[[myTrips.length || codes.length, "Trips"], [new Set(myTrips.map((t) => t.destination).filter(Boolean)).size, "Destinations"], [saved.length, "Saved spots"]].map(([a, b]) => (<div key={b} className={`${card} p-3`}><div className="text-xl font-extrabold text-slate-900">{a}</div><div className="text-xs text-slate-500">{b}</div></div>))}</div>
        {saved.length > 0 && <div className={`${card} p-3`}><div className="mb-1 text-xs font-bold text-slate-500">Saved spots</div>{saved.map((n) => <div key={n} className="flex items-center justify-between py-1 text-sm text-slate-900">{n}<button onClick={() => toggleSave(n)} aria-label="Remove"><Heart size={16} className="fill-red-600 text-red-600" /></button></div>)}</div>}
        <div className="pt-2 font-extrabold text-slate-900 tzd-text-slate-100">Partners</div>
        <button type="button" onClick={() => go("partner")} className={`${card} flex w-full items-center justify-between p-3.5 text-left text-sm font-semibold text-slate-900`}>Partner portal · list your property with 360° rooms<ChevronRight size={16} /></button>
        <div className="pt-2 font-extrabold text-slate-900 tzd-text-slate-100">Appearance</div>
        <div className={`${card} flex items-center justify-between gap-3 p-3.5 tzd-border-slate-700 tzd-bg-slate-900`}>
          <div className="min-w-0"><div className="text-sm font-bold text-slate-900 tzd-text-slate-100">Light / Dark Mode</div><div className="text-xs text-slate-500 tzd-text-slate-400">Saved on this device. Follows your system until you choose.</div></div>
          <div role="group" aria-label="Appearance" className="flex shrink-0 rounded-full bg-slate-100 p-0.5 tzd-bg-slate-800">
            <button type="button" aria-pressed={!dark} onClick={() => setTheme(false)} className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold ${!dark ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"}`}><Sun size={14} />Light</button>
            <button type="button" aria-pressed={dark} onClick={() => setTheme(true)} className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold ${dark ? "bg-slate-700 text-white shadow-sm" : "text-slate-600"}`}><Moon size={14} />Dark</button>
          </div>
        </div>
        <div className="pt-2 font-extrabold text-slate-900">Travel Preferences</div>
        <div className={`${card} divide-y divide-slate-200`}>
          <button onClick={() => setPace((x) => ({ Relaxed: "Balanced", Balanced: "Packed", Packed: "Relaxed" }[x] || "Balanced"))} className="flex w-full justify-between p-3.5 text-left text-sm text-slate-900">Default Travel Pace<b className="text-blue-700">{pace} ›</b></button>
          <div className="flex justify-between p-3.5 text-sm text-slate-900">Budget Currency<b className="text-blue-700">INR (₹)</b></div>
          <div className="flex items-center justify-between p-3.5 text-sm text-slate-900">Auto-Download Offline Maps<Toggle on={offlineMaps} set={setOfflineMaps} /></div>
          <div className="flex items-center justify-between p-3.5 text-sm text-slate-900">Trip Reminders & Transit Alerts<Toggle on={reminders} set={setReminders} /></div></div>
        <button onClick={() => { lsSet("tripzy_codes", []); try { localStorage.removeItem(LS_KEY); } catch {} setCodes([]); setMyTrips([]); setCode(""); setBooking(null); jump("explore"); }} className="w-full rounded-xl border-2 border-red-300 py-3 font-bold text-red-700">Sign Out</button>
      </div></div>
  );

  const Lazy = (el) => <React.Suspense fallback={<div className="p-10 text-center text-sm text-slate-500">Loading…</div>}>{el}</React.Suspense>;
  S.studio = () => Lazy(<PlannerPage fallbackPlan={studioPlan || studioFallback} initialPrompt={wish} defaults={{ origin: pickup, destination: dest, startISO: ci.toISOString(), nights, travellers: Math.max(1, Number(adults) || 1), budget: Number(budget) || undefined }} onPlanChange={(p) => setStudioPlan(p)} onCheckout={(p) => { setStudioPlan(p); go("studioPay"); }} onBack={back} />);
  S.studioPay = () => (studioPlan ? Lazy(<CheckoutPage plan={studioPlan} onBack={back} onPaid={(p) => setStudioPlan(p)} />) : S.studio());
  S.partner = () => Lazy(<PartnerUploadPage onBack={() => { try { if (window.location.pathname.startsWith("/partner")) window.history.replaceState(null, "", "/"); } catch {} jump("explore"); }} />);

  S.map = () => {
    return (
      <div className="pb-24"><Bar title="Route Map" sub={`${routePoints.length} Stops · ${pickup.split(",")[0]} → ${dest.split(",")[0]}`} onBack={back} />
        <div className="space-y-3 px-4">
          <div className="flex gap-2 overflow-x-auto">
            <button onClick={() => setMapIdx(-1)} className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-bold ${mapIdx === -1 ? "border-blue-700 bg-blue-700 text-white" : "border-slate-200 bg-white text-slate-900 shadow-sm"}`}>All stops</button>
            {routePoints.map((pt, i) => (
              <button key={pt.label + i} onClick={() => setMapIdx(i)} className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-bold ${mapIdx === i ? "border-blue-700 bg-blue-700 text-white" : "border-slate-200 bg-white text-slate-900 shadow-sm"}`}>{i + 1}. {pt.label}</button>
            ))}
          </div>
          {(() => {
            const all = mapIdx < 0; const sel = routePoints[Math.min(Math.max(mapIdx, 0), routePoints.length - 1)] || routePoints[0];
            const fit = all ? routePoints.map((x) => geo[x.query]).filter(Boolean) : null;
            return <div data-testid="map-card" className={`${card} overflow-hidden p-1.5`}><div className="overflow-hidden rounded-xl"><MapEmbed title="Route Map" coords={all ? null : geo[sel.query] || null} query={all ? "" : sel.query} fit={fit} region={coords} /></div></div>;
          })()}
          <MapCredits className="!text-left" />
          <Fld label="Starting pickup address (live GPS)"><input className={inp} value={pickup} onChange={(e) => { setPickup(e.target.value); setCoords(null); }} /></Fld>
          <Primary cls="!py-2.5 !text-sm" onClick={async () => { await locateMe(); setMapIdx(0); }}>
            {locating ? <Loader2 size={16} className="animate-spin" /> : <Locate size={16} />}Update Live Starting GPS Pin
          </Primary>
          <Err />
          <div className={`${card} p-4`} data-testid="route-timeline"><div className="mb-3 text-[10px] font-extrabold uppercase tracking-[.16em] text-slate-500">Complete route · {routePoints.length} points</div>
            {routePoints.map((pt, i) => (
              <div key={pt.label + i} className="flex gap-3">
                <div className="flex flex-col items-center"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-700 text-[11px] font-extrabold text-white ring-4 ring-blue-50">{i + 1}</span>{routePoints[i + 1] && <span className="my-1 w-px flex-1 border-l-2 border-dashed border-blue-200" />}</div>
                <div className="min-w-0 flex-1 pb-4">
                  <button type="button" onClick={() => { setMapIdx(i); window.scrollTo?.({ top: 0, behavior: "smooth" }); }} className="flex w-full items-center gap-3 rounded-xl text-left"><StopThumb name={pt.label} kind={/stay|hotel|check/i.test(`${pt.label} ${pt.ic}`) ? "stay" : /pick|home|station|airport|bus|train|transfer|cab|drop/i.test(`${pt.label} ${pt.ic}`) ? "transit" : "sight"} ic={pt.ic} size={56} />
                    <span className="min-w-0 flex-1"><span className="block text-[10px] font-extrabold uppercase tracking-[.14em] text-blue-700">{i === 0 ? "Start" : i === routePoints.length - 1 ? "End" : "Stop"}</span><span className="block truncate text-sm font-extrabold text-slate-900">{pt.label}</span><span className="block truncate text-xs text-slate-600">{pt.addr}</span></span></button>
                  {routePoints[i + 1] && (
                    <div className="mt-2 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
                      <span className="text-[11px] font-bold text-slate-700">→ {routePoints[i + 1].label}{legInfo[i] ? <span className="font-medium text-slate-600"> · ≈ {fmtLeg(legInfo[i])}</span> : null}</span>
                      <button type="button" onClick={() => { setMapIdx(i + 1); window.scrollTo?.({ top: 0, behavior: "smooth" }); }} className="ml-auto shrink-0 rounded-full border border-blue-700 bg-white px-2.5 py-1 text-[11px] font-bold text-blue-800">Show on map</button></div>)}
                </div>
              </div>))}</div>
          <Btn cls="bg-emerald-700 text-white" onClick={() => checkIn(false)}>📍 Check In / Share Live Location</Btn>
          {lastSeen && <div className="text-center text-xs font-semibold text-slate-600">Last checked in at {fmtTime(lastSeen)}</div>}
          <LiveLoc />
        </div></div>
    );
  };

  S.transport = () => (
    <div className="pb-24"><Bar title="Search & Book" sub={tm} onBack={back} />
      <div className="space-y-3 px-4">
        <div className="flex gap-2 overflow-x-auto">{CATS.filter((c) => c[0] !== "Hotels").map(([l, I]) => (<button key={l} onClick={() => { setTm(l); setTRes([]); }} className={`flex shrink-0 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-bold ${tm === l ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 text-slate-900"}`}><I size={14} />{l}</button>))}</div>
        <div className="grid grid-cols-2 gap-3"><Fld label="Origin"><input className={inp} value={tFrom} onChange={(e) => setTFrom(e.target.value)} /></Fld><Fld label="Destination"><input className={inp} value={tTo} onChange={(e) => setTTo(e.target.value)} /></Fld></div>
        <div className="grid grid-cols-2 gap-3"><Fld label="Date"><input type="date" className={inp} value={tDate} onChange={(e) => setTDate(e.target.value)} /></Fld><Fld label="Travelers"><input type="number" min="1" className={inp} value={tPax} onChange={(e) => setTPax(e.target.value)} /></Fld></div>
        {tm === "Cabs" && <Fld label="Return date (optional, fare × days)"><input type="date" min={tDate} className={inp} value={tRet} onChange={(e) => setTRet(e.target.value)} /></Fld>}
        <Primary disabled={tBusy} onClick={searchTransport}>{tBusy ? <Loader2 size={18} className="animate-spin" /> : <Search size={18} />}Search {tm}</Primary>
        <Err />
        <FestiveBadge date={tDate ? new Date(tDate) : null} />
        {tNote && <p className={`rounded-lg px-3 py-2 text-xs font-semibold ${tNote.kind === "live" ? "bg-emerald-100 text-emerald-900" : tNote.kind === "error" ? "bg-red-100 text-red-900" : tNote.kind === "info" ? "bg-blue-100 text-blue-900" : "bg-amber-100 text-amber-900"}`}>{tNote.text}</p>}
        {!tBusy && tRes.length > 0 && <p className="text-xs text-slate-600">{tRes.every((o) => o.live) ? "Live fares." : "Estimated times and fares."} {FARE_NOTE}</p>}
        {tRes.map((o, i) => {
          const base = tm === "Cabs" ? o.fare * cabDays : o.fare * (Number(tPax) || 1);
          return (
            <button key={i} onClick={() => bookTransport(o)} className={`${card} block w-full p-3 text-left`}>
              <div className="flex items-start justify-between gap-2"><div><div className="font-extrabold text-slate-900">{o.name} {o.number}</div><div className="text-xs text-slate-600">{o.cls}</div></div>
                <div className="text-right"><div className="text-lg font-extrabold text-blue-800">{o.live ? "" : "~"}{inr(o.fare)}</div><div className="text-[11px] text-slate-500">{o.live ? "Live Fare" : "Estimated Fare"} · {tm === "Cabs" ? "per day" : "per person"}</div></div></div>
              <div className="mt-2 flex items-center justify-between text-sm font-bold text-slate-900"><span>{o.dep}</span><span className="text-xs font-medium text-slate-500">{o.duration}</span><span>{o.arr}</span></div>
              <div className="mt-2 text-xs font-bold text-emerald-700">{o.live ? "Total" : "Estimated total ~"}{inr(base)}{tm === "Cabs" && cabDays > 1 ? ` for ${cabDays} days` : ""} · tap to book</div>
            </button>);
        })}
      </div></div>
  );

  const doLookup = async (c0) => {
    const clean = normCode(c0); if (!clean) { setMsg("Enter your booking code, for example TZ-48213."); return; }
    setLookBusy(true); setMsg(""); let d = null; try { d = await loadBooking(clean); } catch { d = null; }
    setLookBusy(false);
    if (d) { setActiveCode(d.booking_code); setLookup(""); } else setMsg(`No trip found for ${clean}. Check the code on your confirmation and try again.`);
  };
  /* Share links: ?code=TZ-12345 opens that trip on page load (always fetched fresh from Supabase) */
  useEffect(() => {
    let c = ""; try { c = normCode(new URLSearchParams(window.location.search).get("code") || ""); } catch { /* no URL */ }
    if (!c) return;
    (async () => { let d = null; try { d = await loadBooking(c); } catch { d = null; } setHist(["explore"]); setScreen("trips"); if (d) setActiveCode(d.booking_code); else { setLookup(c); setMsg(`No trip found for ${c}. Check the link or code and try again.`); } })();
    /* eslint-disable-next-line */
  }, []);
  S.trips = () => {
    const sel = booking && activeCode && String(booking.booking_code).toUpperCase() === activeCode.toUpperCase() ? booking : null;
    const sj = sel ? obj(sel.itinerary_json) : {};
    return (
      <div className="pb-24"><Bar title="My Trips" sub="No sign-up. Your booking code is your key" onBack={sel ? () => setActiveCode("") : undefined} />
        <div className="space-y-3 px-4">
          {!sel && (<>
            <div className={`${card} space-y-2 p-4`}><div className="font-extrabold text-slate-900">Find your trip</div>
              <div className="flex gap-2"><input aria-label="Booking code" className={inp + " mt-0 uppercase"} value={lookup} onChange={(e) => setLookup(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") doLookup(lookup); }} placeholder="TZ-48213" />
                <button type="button" disabled={lookBusy} onClick={() => doLookup(lookup)} className={`${grad} rounded-xl px-4 font-bold disabled:opacity-50`}>{lookBusy ? "…" : "Find"}</button></div>
              <p className="text-xs text-slate-600">Enter the code from your confirmation (TZ-XXXXX) to see tickets, live updates and PDFs on any device.</p></div>
            <Err />
            {myTrips.length > 0 && <div className="pt-1 font-extrabold text-slate-900">Recent on this device</div>}
            {myTrips.map((t) => (
              <button key={t.booking_code} type="button" onClick={() => doLookup(t.booking_code)} className={`${card} block w-full p-4 text-left`}>
                <div className="flex justify-between"><b className="text-slate-900">{obj(t.itinerary_json).title || t.destination || "Trip"}</b><span className="font-bold text-blue-700">{t.booking_code}</span></div>
                <div className="text-sm text-slate-600">{t.destination} · {t.dates} · {t.travelers_count} traveler(s)</div>
                <span className="mt-2 inline-block rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-900">{prettySt(t.status)}</span></button>))}
            {!myTrips.length && <p className="py-4 text-center text-sm text-slate-600">Booked with Tripzy before? Enter your code above. New here? Plan a trip from Explore.</p>}
          </>)}
          {sel && (<>
            <div className={`${card} p-4`}>
              <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-extrabold text-slate-900">{sj.title || sel.destination}</div><div className="text-sm text-slate-600">{sel.destination} · {sel.dates} · {sel.travelers_count} traveler(s)</div></div><span className="shrink-0 font-bold text-blue-700">{sel.booking_code}</span></div>
              <span className="mt-2 inline-block rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-900">{prettySt(sel.status)}</span>
              {sel.live_update_note && <p className="mt-2 rounded-xl bg-blue-50 p-2 text-sm text-slate-900">{sel.live_update_note}</p>}
              {sel.status === "awaiting_payment" && <Primary cls="mt-3" onClick={() => go("payment")}>Pay Verified Fare via UPI</Primary>}
            </div>
            <div className="font-extrabold text-slate-900">Your trip, step by step</div>
            {arr(sel.managed_segments).length ? <SegmentList segs={sel.managed_segments} onOpen={setPdfDoc} startISO={sj.startISO} /> : <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">Tripzy is preparing your step-by-step plan. It appears here as soon as each booking is confirmed.</p>}
            <MasterCard compact bcode={sel.booking_code} j={sj} row={sel} tracking={isLiveBooking(sel) && !tripEnded(sel)} onScan={() => openScanner(sel.booking_code)} /><BufferCard compact row={sel} />
            <VaultDrawer title="PDF Vault" docs={[...vaultOf(sel), ...customPdfs.filter((c) => !c.code || c.code === sel.booking_code)]} open={vaultOpen} setOpen={setVaultOpen} onOpen={setPdfDoc} onUpload={(f) => uploadPdfFor(f, sel.booking_code)} />
            <ReadinessBriefing id={sel.booking_code} dest={sj.subtitle || sj.destination || sel.destination || dest} start={sj.startISO ? new Date(sj.startISO) : ci} end={sj.endISO ? new Date(sj.endISO) : co} nights={sj.nights || nights} pax={sj.travelers || sel.travelers_count || adults} modes={briefModes(sj)} stops={briefStops(sj)} />
            <Outline onClick={() => go("trip")}>Open full trip details</Outline>
            <Err />
          </>)}
        </div></div>
    );
  };

  const doAdminSignOut = useCallback(async (note) => { await adminSignOut(); setAdmin(null); setScreen("explore"); setHist([]); setMsg(typeof note === "string" ? note : ""); }, []);
  S.admin = () => (admin
    ? <AdminDesk admin={admin} onSignOut={doAdminSignOut} openPdf={setPdfDoc} />
    : <div className="px-6 py-16 text-center"><Lock className="mx-auto text-slate-400" /><p className="mt-3 text-sm text-slate-700">The Admin Desk is for Tripzy operators.</p><div className="mt-4"><Primary onClick={() => setAdminModal(true)}>Admin Sign-In</Primary></div></div>);
  useEffect(() => { const h = () => { setAdmin(null); setMsg("Admin session expired. Sign in again."); }; window.addEventListener("tripzy-admin-expired", h); return () => window.removeEventListener("tripzy-admin-expired", h); }, []);
  useEffect(() => { let alive = true; restoreAdmin().then((a) => { if (alive && a) setAdmin(a); }); return () => { alive = false; }; }, []);
  const showNav = ["explore", "plan", "trips", "profile"].includes(screen);
  return (
    <ThemeCtx.Provider value={{ dark, toggle: toggleTheme }}>
    <div className={`tz-root mx-auto min-h-screen max-w-md md:max-w-none bg-slate-50 font-sans text-slate-900 ${dark ? "tz-dark dark" : ""}`}>
      <style>{`html{scroll-behavior:smooth;-webkit-tap-highlight-color:transparent}button{touch-action:manipulation}
.tz-notch{background:#fff}
.tz-dark{color-scheme:dark;color:#e2e8f0}
.tz-dark.tz-root{background-color:#020617}
.tz-dark .tz-notch{background:#020617}
.tz-dark .bg-white{background-color:#0f172a}
.tz-dark .bg-white\/90{background-color:rgba(15,23,42,.9)}
.tz-dark .bg-slate-50{background-color:#0b1224}
.tz-dark .bg-slate-100{background-color:#1e293b}
.tz-dark .bg-slate-200{background-color:#334155}
.tz-dark .border-slate-100,.tz-dark .border-slate-200{border-color:#1e293b}
.tz-dark .border-slate-300{border-color:#334155}
.tz-dark .divide-slate-100>:not([hidden])~:not([hidden]){border-color:#1e293b}
.tz-dark .ring-white{--tw-ring-color:#020617}
.tz-dark .text-slate-900,.tz-dark .text-slate-800{color:#f1f5f9}
.tz-dark .text-slate-700{color:#cbd5e1}
.tz-dark .text-slate-600{color:#a3b2c8}
.tz-dark .text-slate-500,.tz-dark .text-slate-400{color:#8b9bb3}
.tz-dark .bg-blue-50{background-color:rgba(37,99,235,.16)}
.tz-dark .bg-blue-100{background-color:rgba(37,99,235,.26)}
.tz-dark .text-blue-900,.tz-dark .text-blue-800,.tz-dark .text-blue-700{color:#93c5fd}
.tz-dark .bg-emerald-50,.tz-dark .bg-emerald-100{background-color:rgba(16,185,129,.18)}
.tz-dark .text-emerald-900,.tz-dark .text-emerald-800,.tz-dark .text-emerald-700{color:#6ee7b7}
.tz-dark .bg-amber-50,.tz-dark .bg-amber-100{background-color:rgba(245,158,11,.18)}
.tz-dark .text-amber-950,.tz-dark .text-amber-900,.tz-dark .text-amber-800{color:#fcd34d}
.tz-dark .bg-red-50,.tz-dark .bg-red-100{background-color:rgba(239,68,68,.18)}
.tz-dark .text-red-800,.tz-dark .text-red-700{color:#fca5a5}
.tz-dark .bg-orange-100{background-color:rgba(249,115,22,.2)}
.tz-dark .bg-sky-100{background-color:rgba(14,165,233,.2)}
.tz-dark .text-sky-700{color:#7dd3fc}
.tz-dark .text-orange-900{color:#fdba74}
.tz-dark input,.tz-dark textarea,.tz-dark select{background-color:#0f172a;color:#f1f5f9;border-color:#334155}
.tz-dark input::placeholder,.tz-dark textarea::placeholder{color:#64748b}
.tz-dark .shadow-sm,.tz-dark .shadow{box-shadow:0 1px 3px rgba(0,0,0,.5)}
.tz-dark .tzc-transit{background-image:linear-gradient(to right,rgba(23,37,84,.6),#0f172a);border-color:rgba(30,64,175,.6)}
.tz-dark .tzc-stay{background-image:linear-gradient(to right,rgba(30,27,75,.6),#0f172a);border-color:rgba(55,48,163,.6)}
.tz-dark .tzc-food{background-image:linear-gradient(to right,rgba(67,20,7,.5),#0f172a);border-color:rgba(154,52,18,.5)}
.tz-dark .tzc-sight{background-image:linear-gradient(to right,rgba(4,47,46,.5),#0f172a);border-color:rgba(17,94,89,.5)}
.tz-dark .tzp{background-color:rgba(30,41,59,.8);color:#e2e8f0}.tz-dark .tzp:hover{background-color:rgba(37,99,235,.28);color:#bfdbfe}
.tz-dark .border-black\/5{border-color:rgba(255,255,255,.08)}
.tz-dark .border-slate-200\/90{border-color:#334155}
.tz-dark .border-l-blue-600{border-left-color:#2563eb}.tz-dark .border-l-indigo-600{border-left-color:#4f46e5}.tz-dark .border-l-teal-600{border-left-color:#0d9488}.tz-dark .border-l-indigo-500{border-left-color:#6366f1}.tz-dark .border-l-orange-500{border-left-color:#f97316}.tz-dark .border-l-teal-500{border-left-color:#14b8a6}
.tz-dark .bg-emerald-50{background-color:rgba(16,185,129,.16)}.tz-dark .text-emerald-700{color:#6ee7b7}.tz-dark .text-blue-800{color:#93c5fd}
/* dark-mode accents (independent of Tailwind darkMode config) */
.tz-dark .tzd-bg-amber-500-15{background-color:rgba(245,158,11,0.15)}
.tz-dark .tzd-bg-blue-500-10{background-color:rgba(59,130,246,0.1)}
.tz-dark .tzd-bg-blue-500-15{background-color:rgba(59,130,246,0.15)}
.tz-dark .tzd-bg-blue-500-20{background-color:rgba(59,130,246,0.2)}
.tz-dark .tzd-bg-emerald-500-15{background-color:rgba(16,185,129,0.15)}
.tz-dark .tzd-bg-indigo-500-15{background-color:rgba(99,102,241,0.15)}
.tz-dark .tzd-bg-red-500-15{background-color:rgba(239,68,68,0.15)}
.tz-dark .tzd-bg-rose-500-15{background-color:rgba(244,63,94,0.15)}
.tz-dark .tzd-bg-sky-500-15{background-color:rgba(14,165,233,0.15)}
.tz-dark .tzd-bg-slate-800{background-color:#1e293b}
.tz-dark .tzd-bg-slate-900{background-color:#0f172a}
.tz-dark .tzd-bg-violet-500-15{background-color:rgba(139,92,246,0.15)}
.tz-dark .tzd-border-blue-400{border-color:#60a5fa}
.tz-dark .tzd-border-blue-500-50{border-color:rgba(59,130,246,0.5)}
.tz-dark .tzd-border-slate-600{border-color:#475569}
.tz-dark .tzd-border-slate-700{border-color:#334155}
.tz-dark .tzd-i-border-red-500-40{border-color:rgba(239,68,68,0.4) !important}
.tz-dark .tzd-i-text-red-300{color:#fca5a5 !important}
.tz-dark .tzd-text-amber-200{color:#fde68a}
.tz-dark .tzd-text-blue-200{color:#bfdbfe}
.tz-dark .tzd-text-blue-300{color:#93c5fd}
.tz-dark .tzd-text-emerald-200{color:#a7f3d0}
.tz-dark .tzd-text-indigo-200{color:#c7d2fe}
.tz-dark .tzd-text-red-200{color:#fecaca}
.tz-dark .tzd-text-rose-200{color:#fecdd3}
.tz-dark .tzd-text-sky-200{color:#bae6fd}
.tz-dark .tzd-text-slate-100{color:#f1f5f9}
.tz-dark .tzd-text-slate-200{color:#e2e8f0}
.tz-dark .tzd-text-slate-300{color:#cbd5e1}
.tz-dark .tzd-text-slate-400{color:#94a3b8}
.tz-dark .tzd-text-slate-500{color:#64748b}
.tz-dark .tzd-text-violet-200{color:#ddd6fe}`}</style>
      {demo && <div className="bg-amber-100 px-3 py-1 text-center text-xs font-semibold text-amber-900">Demo mode: bookings are kept on this device only</div>}
      <main className={`${["explore", "stays", "admin"].includes(screen) ? "" : "w-full md:mx-auto md:max-w-4xl md:px-6"} ${screen === "chat" ? "" : "pb-0"}`}>{(S[screen] || S.explore)()}</main>
      {screen !== "admin" && screen !== "chat" && (
        <footer className={`mx-auto flex items-center justify-center gap-3 px-4 pt-1 text-[11px] text-slate-400 ${showNav ? "pb-20" : "pb-3"}`}>
          {admin ? (<><button type="button" onClick={() => go("admin")} className="flex items-center gap-1 font-bold text-slate-600"><Lock size={12} />Admin Desk</button><button type="button" onClick={() => doAdminSignOut()} className="flex items-center gap-1 text-slate-500"><LogOut size={12} />Sign out</button></>)
            : (<button type="button" onClick={() => setAdminModal(true)} aria-label="Admin" className="flex items-center gap-1"><Lock size={12} />Admin</button>)}
        </footer>)}
      {immersive && Lazy(<DestinationImmersive title={immersive.title} photos={immersive.photos || []} panorama={immersive.panorama} onClose={() => setImmersive(null)} />)}
      {xrStay && <div className="fixed inset-0 z-[85] overflow-y-auto bg-white p-4"><div className="mx-auto max-w-2xl space-y-3"><div className="flex items-center justify-between"><div className="font-extrabold text-slate-900">{xrStay.hotel_name} · 360° / VR</div><button type="button" aria-label="Close 360 tour" onClick={() => setXrStay(null)} className="rounded-full border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-800">Close</button></div>{Lazy(<RoomTour360 stay={xrStay} />)}{Lazy(<VRCanvas panoramaUrl={xrStay.panorama_url} />)}</div></div>}
      {adminModal && <AdminSignIn onClose={() => setAdminModal(false)} onSuccess={(a) => { setAdmin(a); setAdminModal(false); go("admin"); }} />}
      {scanner && <MasterScanner onClose={() => setScanner(null)} onDetect={onQrDetected} onSimulate={() => runVerify(scanner.code)} msg={scanMsg} busy={scanBusy} value={scanner.code} onPick={(c) => { setScanMsg(""); setScanner({ code: c }); }}
        options={[...new Map([booking, ...myTrips].filter(Boolean).map((x) => [x.booking_code, { code: x.booking_code, label: `${x.booking_code} · ${x.itinerary_json?.title || x.destination || ""}` }])).values()]} />}
      {pdfDoc && <PdfPreview doc={pdfDoc} onClose={() => setPdfDoc(null)} />}
      {showNav && <Nav />}
    </div>
    </ThemeCtx.Provider>
  );
}

/* ---------- Managed segments & approved plan summary (generated when a booking is submitted) ---------- */
/* Admin Desk only manages things someone has to book: travel, stays and paid / ticketed sightseeing. Meals, cafes and free walks stay in the traveler's day plan only. */
const MEAL_RE = /breakfast|lunch|dinner|brunch|thali|caf[eé]|coffee|eatery|restaurant|food|snack|meal|kitchen|dhaba/i;
const TICKET_RE = /\b(fort|forts|fortress|palace|palaces|museum|museums|parks?|safari|zoo|aquarium|monuments?|cruise|ferry|boat|boating|ropeway|sanctuary|gardens?)\b/i;
const costOf = (v) => { const n = Number(String(v ?? "").replace(/[^\d.]/g, "")); return n > 0 ? n : 0; };
const isTicketed = (title, note, cost) => !MEAL_RE.test(String(title || "")) && (costOf(cost) > 0 || TICKET_RE.test(`${title || ""} ${note || ""}`));
/* Older bookings were saved with every stop as an activity: hide meals / free walks unless an admin already worked on that row */
const bookableSegs = (list) => arr(list).filter((x) => { const o = obj(x); if (o.type !== "activity") return true; if (o.extra || o.booking_details || o.pdf_url || (o.status && o.status !== "pending")) return true; if (MEAL_RE.test(String(o.title || ""))) return false; return /₹\s*[1-9]/.test(String(o.planned_info || "")) || TICKET_RE.test(`${o.title || ""} ${o.planned_info || ""}`); });
const STAY_RE = /check-?in|check-?out|\bstay\b|hotel|resort|hostel|homestay|room ready|nights? from/i;
const modeType = (m) => (/flight|plane|air/i.test(m || "") ? "flight" : /train|rail/i.test(m || "") ? "train" : /bus/i.test(m || "") ? "bus" : /cab|taxi/i.test(m || "") ? "cab" : "");
const nightsOf = (j) => {
  const n = Number(j?.chosenStay?.nights || j?.stay?.nights || j?.nights); if (n > 0) return n;
  const a = new Date(j?.startISO), b = new Date(j?.endISO); const d = Math.round((b - a) / 864e5); return d > 0 ? d : 1;
};
const dayDate = (iso, n) => { const d = new Date(iso); if (isNaN(d)) return ""; d.setDate(d.getDate() + n - 1); return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }); };
function buildSegments(code, jRaw) {
  const j = obj(jRaw); const out = []; const mt = modeType(j.mode || j.chosenTransport?.mode);
  const push = (day, type, title, info) => out.push({ day: Math.max(1, day), type, title: String(title || "").trim().slice(0, 120) || "Segment", planned_info: String(info || "").trim(), status: "pending", booking_details: "", pdf_url: "" });
  const sy = !j.noStay ? (j.chosenStay || j.stay) : null; const hasStay = !!(sy && sy.name);
  const days = arr(j.days); const nights = nightsOf(j); const span = (() => { const d = Math.round((new Date(j.endISO) - new Date(j.startISO)) / 864e5); return d > 0 ? d : 0; })();
  const retDay = Math.max(1, days.length, hasStay ? nights + 1 : span + 1);
  const localType = j.transfer?.auto ? "auto" : "cab";
  const classify = (t) => (/cab|taxi/i.test(t) ? "cab" : /auto|rickshaw|metro|feeder/i.test(t) ? "auto" : /doorstep|pick-?up|transfer|drop/i.test(t) ? localType : mt || "bus");
  let stayDone = false;
  const addStay = () => {
    if (stayDone || !hasStay) return; stayDone = true;
    push(1, "stay", `Stay · ${sy.name}`, [sy.area, sy.type, `${nights} night${nights > 1 ? "s" : ""}`, `${j.chosenStay?.rooms || j.rooms || 1} room(s)`, (() => { const it = arr(j.items).find((i) => i.kind === "stay") || j; return it.startISO && it.endISO ? `${it.startISO} → ${it.endISO}` : ""; })()].filter(Boolean).join(" · "));
  };
  const walk = (list, day, ret) => arr(list).forEach((x) => {
    const t = String(obj(x).t || ""), sub = String(obj(x).s || ""); if (!t) return;
    if (STAY_RE.test(t)) { if (!ret) addStay(); return; }
    if (/^arriv/i.test(t) && out.length) { const l = out[out.length - 1]; l.planned_info = [l.planned_info, sub ? `${t} · ${sub}` : t].filter(Boolean).join(" · "); return; }
    const type = classify(t); const boarding = (type === mt && mt) ? (ret ? j.returnBoardingPoint || "" : j.boardingPoint || "") : "";
    push(day, type, t, [sub, boarding ? `Boarding: ${boarding}` : ""].filter(Boolean).join(" · "));
  });
  walk(j.journey, 1, false); addStay();
  days.forEach((d, di) => {
    const stops = arr(obj(d).stops); if (!stops.length) return;
    const places = stops.map((x) => obj(x).name).filter((n) => n && !MEAL_RE.test(n));
    if (places.length > 1) push(di + 1, localType, `Local ${localType === "auto" ? "auto" : "cab"} · Day ${di + 1}`, places.slice(0, 5).join(" → "));
    stops.forEach((x) => { const o = obj(x); if (!isTicketed(o.name, `${o.note || ""} ${o.walk || ""}`, o.cost)) return; push(di + 1, "activity", o.name || "Entry / Ticket", [o.time, o.mins ? `${o.mins} min` : "", costOf(o.cost) ? `₹${costOf(o.cost)}` : "", o.note, o.walk].filter(Boolean).join(" · ")); });
  });
  if (!j.oneWay) walk(j.returnJourney, retDay, true);
  return out.map((x, i) => ({ ...x, order: i })).sort((a, b) => a.day - b.day || a.order - b.order).map(({ order, ...x }, i) => ({ id: `${code}-S${String(i + 1).padStart(2, "0")}`, ...x }));
}
function planSummary(code, jRaw, segs, o = {}) {
  const j = obj(jRaw); const L = []; const tr = j.chosenTransport; const sy = !j.noStay ? (j.chosenStay || j.stay) : null;
  L.push(`TRIPZY APPROVED PLAN · ${code}`, j.title || j.subtitle || o.destination || "Trip", [o.destination, o.dates, o.travelers ? `${o.travelers} traveler(s)` : ""].filter(Boolean).join(" · "));
  if (o.pickup) L.push(`Pickup: ${o.pickup}`);
  if (j.boardingPoint || o.boarding) L.push(`Boarding point: ${j.boardingPoint || o.boarding}`);
  if (!j.oneWay && o.returnBoarding) L.push(`Return boarding point: ${o.returnBoarding}`);
  if (tr) L.push(`Transport: ${[j.mode || tr.mode, tr.name, tr.number].filter(Boolean).join(" · ")}${tr.dep ? ` · ${tr.dep} → ${tr.arr || ""}` : ""}`);
  if (sy?.name) L.push(`Stay: ${sy.name}${sy.area ? ` (${sy.area})` : ""} · ${nightsOf(j)} night(s)`);
  if (j.totalCost) L.push(`Estimated total: ₹${Math.round(Number(j.totalCost)).toLocaleString("en-IN")}`);
  const byDay = {}; const addLine = (d, line) => { (byDay[d] = byDay[d] || []).push(line); };
  arr(segs).filter((x) => x.type !== "activity").forEach((x) => addLine(x.day, `- [${x.type.toUpperCase()}] ${x.title}${x.planned_info ? " — " + x.planned_info : ""}`));
  arr(j.days).forEach((d, di) => arr(obj(d).stops).forEach((st) => { const q = obj(st); const info = [q.mins ? `${q.mins} min` : "", costOf(q.cost) ? `₹${costOf(q.cost)}` : "", q.note, q.walk].filter(Boolean).join(" · "); addLine(di + 1, `- [${isTicketed(q.name, `${q.note || ""} ${q.walk || ""}`, q.cost) ? "TICKET" : "PLAN"}] ${[q.time, q.name].filter(Boolean).join(" ")}${info ? " — " + info : ""}`); }));
  Object.keys(byDay).map(Number).sort((a, b) => a - b).forEach((d) => {
    L.push("", `DAY ${d}${j.startISO && dayDate(j.startISO, d) ? " · " + dayDate(j.startISO, d) : ""}`);
    byDay[d].forEach((line) => L.push(line));
  });
  if (o.notes) L.push("", `Traveler notes: ${o.notes}`);
  return L.join("\n");
}
const TYPE_NAME = { cab: "Cab", auto: "Auto", train: "Train", bus: "Bus", flight: "Flight", stay: "Stay", activity: "Entry / Ticket" };
const sortSegs = (list) => arr(list).map((x, i) => ({ x, i })).sort((a, b) => (Number(a.x.day) || 1) - (Number(b.x.day) || 1) || a.i - b.i).map((q) => q.x);
/* Traveler-facing journey timeline: connected line, glowing status dots, monospace PNR / driver boxes, PDF actions */
const DOT = { confirmed: ["bg-emerald-500", "rgba(16,185,129,.8)"], completed: ["bg-emerald-500", "rgba(16,185,129,.8)"], unavailable: ["bg-red-500", "rgba(239,68,68,.8)"], delayed: ["bg-orange-500", "rgba(249,115,22,.8)"] };
function SegmentList({ segs, onOpen, startISO }) {
  const list = sortSegs(bookableSegs(segs)); if (!list.length) return null;
  return (
    <ol className="relative ml-3 space-y-3 border-l-2 border-slate-200 pl-5">
      {list.map((x) => { const [dot, glow] = DOT[x.status] || ["bg-amber-400", "rgba(251,191,36,.8)"]; return (
        <li key={x.id} className="relative">
          <span aria-hidden="true" className={`absolute -left-[29px] top-4 h-3.5 w-3.5 rounded-full ring-4 ring-white ${dot}`} style={{ boxShadow: `0 0 12px 3px ${glow}` }} />
          <div className={`${card} p-3`}>
            <div className="flex items-start gap-3"><IconBadge text={`${x.type} ${x.title}`} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2"><span className="text-xs font-bold text-blue-700">Day {x.day}{startISO && dayDate(startISO, x.day) ? ` · ${dayDate(startISO, x.day)}` : ""} · {TYPE_NAME[x.type] || "Item"}</span><span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${segTone(x.status)}`}>{segLabel(x.status)}</span></div>
                <div className="font-extrabold text-slate-900">{x.title}</div>
                {x.planned_info && <div className="text-sm text-slate-600">{x.planned_info}</div>}
                {x.booking_details && <div className="mt-1.5 whitespace-pre-wrap rounded-lg bg-slate-900 px-2.5 py-2 font-mono text-[13px] leading-snug text-emerald-300">{x.booking_details}</div>}
                {x.pdf_url && (
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => onOpen && onOpen({ id: x.id, name: x.title, url: x.pdf_url, custom: false })} className="rounded-lg bg-blue-800 px-3 py-1.5 text-xs font-bold text-white">View Ticket PDF</button>
                    <a href={x.pdf_url} download target="_blank" rel="noreferrer" className="rounded-lg border border-blue-800 px-3 py-1.5 text-xs font-bold text-blue-800">Save</a>
                  </div>)}
              </div></div>
          </div>
        </li>); })}
    </ol>
  );
}

/* ---------- Admin: sign-in modal + Admin Desk (visible only to verified admins; no public sign-up) ---------- */
function AdminSignIn({ onClose, onSuccess }) {
  const [email, setEmail] = useState(""); const [pw, setPw] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const submit = async (e) => {
    e?.preventDefault?.(); if (!email.trim() || !pw) { setErr("Enter your admin email and password."); return; }
    setBusy(true); setErr("");
    try {
      const sess = await adminSignIn(email.trim(), pw); AUTH.token = sess.token;
      let ok = false;
      try { ok = await isAdminEmail(sess.email, sess.token); } catch (e2) { await adminSignOut(); setErr("Couldn't verify admin access: " + String(e2.message).slice(0, 120)); setBusy(false); return; }
      if (!ok) { await adminSignOut(); setErr("Unauthorized admin account"); setBusy(false); return; }
      try { sessionStorage.setItem(ADMIN_KEY, JSON.stringify({ token: sess.token, email: sess.email })); } catch {}
      setBusy(false); onSuccess({ email: sess.email, token: sess.token });
    } catch (e3) { setErr(e3.message || "Sign-in failed"); setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="w-full max-w-md space-y-3 rounded-t-3xl bg-white p-5 sm:rounded-3xl" aria-label="Admin sign in">
        <div className="flex items-center justify-between"><div className="flex items-center gap-2 text-lg font-extrabold text-slate-900"><Lock size={18} />Admin Sign-In</div><button type="button" onClick={onClose} aria-label="Close" className="rounded-full bg-slate-100 p-1.5 text-slate-700"><X size={18} /></button></div>
        <p className="text-xs text-slate-600">For Tripzy operators only. Travelers never need an account: they use their booking code.</p>
        <Fld label="Admin email"><input type="email" autoComplete="username" className={inp} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ops@tripzy.in" /></Fld>
        <Fld label="Password"><input type="password" autoComplete="current-password" className={inp} value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password" /></Fld>
        {err && <p role="alert" className="text-sm font-bold text-red-700">{err}</p>}
        <Primary type="submit" disabled={busy}>{busy && <Loader2 size={18} className="animate-spin" />}Sign In</Primary>
      </form>
    </div>
  );
}
const ADMIN_STATUSES = ["verifying_availability", "awaiting_payment", "payment_verifying", "confirmed", "cab_assigned", "delayed", "completed", "cancelled", "rebooking_requested", "rebooked", "refund_requested", "refund_approved", "refund_rejected"];
const FILTER_STATUSES = ["all", ...ADMIN_STATUSES];
const prettySt = (x) => String(x || "").replace(/_/g, " ");
function manifestText(row) {
  const ij = row.itinerary_json; const P = arr(ij.passengers); const L = [`PASSENGERS · ${row.booking_code} · ${row.destination || ""} · ${row.dates || ""}`];
  if (!P.length) L.push(`1. ${row.traveler_name || "Lead traveler"} (details not collected for this older booking)`);
  P.forEach((x, i) => L.push(`${i + 1}. ${x.name || ""} | Age ${x.age || "-"} | ${x.gender || "-"} | ${x.id_type || "ID"}: ${x.id_number || "-"}`));
  L.push(`Lead phone: ${P[0]?.phone || row.phone || "-"}`, `Lead email: ${P[0]?.email || obj(ij.contact).email || "-"}`);
  return L.join("\n");
}
function Operator({ row, liveRow, onBack, onSaved, openPdf, onExpired }) {
  const ij = row.itinerary_json; const code = row.booking_code;
  const generated = !row.managed_segments.length;
  const [segs, setSegs] = useState(() => (row.managed_segments.length ? bookableSegs(row.managed_segments) : buildSegments(code, ij)));
  const [status, setStatus] = useState(row.status || "verifying_availability"); const [note, setNote] = useState(row.live_update_note || ""); const [fare, setFare] = useState(() => { const v = verifiedOf(row); return v == null ? "" : String(v); });
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const [bad, setBad] = useState(false); const [upId, setUpId] = useState(""); const [copied, setCopied] = useState("");
  const P = arr(ij.passengers); const said = (m, isBad) => { setMsg(m); setBad(!!isBad); };
  useEffect(() => { if (liveRow?.status) setStatus(liveRow.status); }, [liveRow?.status]); /* a status that changed live (traveler request, other admin) shows here at once */
  const upd = (id, patch) => setSegs((l) => l.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const summaryNow = row.approved_plan_summary || planSummary(code, ij, generated ? segs : buildSegments(code, ij), { destination: row.destination, dates: row.dates, travelers: row.travelers_count, pickup: row.pickup_location, boarding: row.boarding_point, returnBoarding: row.return_boarding_point, notes: ij.userNotes });
  const save = async (segOverride) => {
    const list = (segOverride || segs).map(normSeg); const fareNum = fare === "" ? null : Number(String(fare).replace(/,/g, ""));
    if (fare !== "" && !(fareNum > 0)) { said("Enter a valid verified fare in rupees.", true); return false; }
    if (status === "awaiting_payment" && fareNum == null) { said("Enter the verified fare before asking the traveler to pay.", true); return false; }
    setBusy(true); said("");
    try {
      const fresh = await adminGet(code); const base = fresh ? fresh.itinerary_json : ij;
      const patch = { status, live_update_note: note, managed_segments: list, approved_plan_summary: summaryNow, ...(fareNum != null ? { verified_amount: fareNum } : {}), itinerary_json: { ...base, managed_segments: list, approved_plan_summary: summaryNow, ...(fareNum != null ? { verified_amount: fareNum } : {}) } };
      const saved = await adminPatch(code, patch); setBusy(false); said("Saved. The traveler sees this within 3 seconds."); onSaved(saved); return true;
    } catch (e) { setBusy(false); if (/JWT|PGRST30|expired/i.test(e.message)) { onExpired && onExpired(); return false; } said("Save failed: " + String(e.message).slice(0, 160), true); return false; }
  };
  const addExtra = () => setSegs((l) => [...l, { id: `${code}-X${Date.now().toString(36)}`, day: Math.max(1, ...l.map((x) => x.day)), type: "cab", title: "Extra transfer", planned_info: "", status: "pending", booking_details: "", pdf_url: "", extra: true }]);
  const upload = async (seg, file) => {
    if (!file) return; setUpId(seg.id); said("");
    try { const url = await uploadVaultPdf(file, code, seg.id); const next = segs.map((x) => (x.id === seg.id ? { ...x, pdf_url: url } : x)); setSegs(next); setUpId(""); await save(next); }
    catch (e) { setUpId(""); said("Upload failed: " + String(e.message).slice(0, 160), true); }
  };
  const byDay = {}; sortSegs(segs).forEach((x) => { (byDay[x.day] = byDay[x.day] || []).push(x); });
  const planDays = Object.keys(byDay).map(Number).sort((a, b) => a - b);
  const sel = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900";
  return (
    <div className="pb-4">
      <Bar title={code} sub={`${row.traveler_name || "Traveler"} · ${row.destination || ""}`} onBack={onBack} />
      <div className="space-y-3 px-4">
        <DisruptionPanel row={liveRow || row} save={(patch) => adminPatch(code, patch)} upload={uploadVaultPdf} onSaved={(r) => { setStatus(r.status); onSaved(r); }} />
        <SchedulePanel row={liveRow || row} save={(patch) => adminPatch(code, patch)} onSaved={(r) => onSaved(r)} />
        <div className={`${card} p-3 text-sm text-slate-800`}>
          <div className="flex items-center justify-between"><b className="text-slate-900">{ij.title || row.destination}</b><span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-900">{prettySt(row.status)}</span></div>
          <div className="mt-1 text-xs text-slate-600">{row.dates} · {row.travelers_count} traveler(s) · budget ₹{row.budget || "-"}</div>
          <div className="mt-1 text-xs"><b>Pickup:</b> {row.pickup_location || "-"}</div>
          <div className="text-xs"><b>Boarding:</b> {row.boarding_point || ij.boardingPoint || "-"}{!ij.oneWay && row.return_boarding_point ? ` · Return: ${row.return_boarding_point}` : ""}</div>
          {ij.userNotes && <div className="mt-1 text-xs"><b>Traveler notes:</b> {ij.userNotes}</div>}
        </div>

        <div className="pt-1 font-extrabold text-slate-900">Approved AI Plan</div>
        {planDays.length ? planDays.map((d) => (
          <div key={d} className={`${card} p-3`}>
            <div className="mb-1 text-sm font-extrabold text-blue-800">Day {d}{ij.startISO && dayDate(ij.startISO, d) ? ` · ${dayDate(ij.startISO, d)}` : ""}</div>
            {byDay[d].map((x) => (<div key={x.id} className="flex gap-2 border-t border-slate-100 py-1.5 first:border-t-0"><span className="mt-0.5 h-fit shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700">{x.type}</span><div className="min-w-0 text-sm"><div className="font-bold text-slate-900">{x.title}</div>{x.planned_info && <div className="text-xs text-slate-600">{x.planned_info}</div>}</div></div>))}
          </div>)) : <p className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm text-slate-800">{summaryNow}</p>}
        <details className={`${card} p-3`}><summary className="cursor-pointer text-sm font-bold text-slate-900">Plain-text plan summary</summary>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-slate-800">{summaryNow}</pre>
          <button type="button" onClick={async () => { setCopied((await copyText(summaryNow)) ? "plan" : "fail"); setTimeout(() => setCopied(""), 1800); }} className="mt-2 rounded-lg border border-blue-800 px-3 py-1.5 text-xs font-bold text-blue-800">{copied === "plan" ? "Copied" : "Copy plan"}</button></details>

        <div className="flex items-center justify-between pt-1"><div className="font-extrabold text-slate-900">Passenger Manifest ({P.length || 1})</div>
          <button type="button" onClick={async () => { setCopied((await copyText(manifestText(row))) ? "pax" : "fail"); setTimeout(() => setCopied(""), 1800); }} className="flex items-center gap-1 rounded-lg bg-blue-800 px-3 py-1.5 text-xs font-bold text-white"><Copy size={14} />{copied === "pax" ? "Copied" : copied === "fail" ? "Copy failed" : "Copy All Passengers"}</button></div>
        <div className={`${card} divide-y divide-slate-100`}>
          {P.length ? P.map((x, i) => (
            <div key={i} className="p-3 text-sm"><div className="flex justify-between font-bold text-slate-900"><span>{i + 1}. {x.name || "-"}</span><span className="text-xs text-slate-600">{x.age || "-"} yrs · {x.gender || "-"}</span></div>
              <div className="text-xs text-slate-700">{x.id_type || "ID"}: <b className="select-all">{x.id_number || "-"}</b></div></div>))
            : <div className="p-3 text-sm text-slate-700">{row.traveler_name || "Lead traveler"} · {row.phone || "-"}<div className="text-xs text-slate-500">Full passenger details were not collected for this older booking.</div></div>}
          <div className="p-3 text-xs text-slate-800"><b>Lead phone:</b> {P[0]?.phone || row.phone || "-"} · <b>Email:</b> {P[0]?.email || obj(ij.contact).email || "-"}</div>
        </div>

        <div className="flex items-center justify-between pt-1"><div className="font-extrabold text-slate-900">Trip Segments ({segs.length})</div><button type="button" onClick={addExtra} className="flex items-center gap-1 rounded-lg border border-blue-800 px-3 py-1.5 text-xs font-bold text-blue-800"><Plus size={14} />Add Extra Transfer</button></div>
        {generated && <p className="rounded-xl bg-amber-50 p-2 text-xs text-amber-900">This booking has no saved segments yet, so they were generated from its plan. Save to keep them.</p>}
        {sortSegs(segs).map((x) => (
          <div key={x.id} className={`${card} space-y-2 p-3`}>
            <div className="flex items-center gap-2"><span className="text-xs font-bold text-blue-700">Day</span>
              <input type="number" min="1" aria-label="Day" value={x.day} onChange={(e) => upd(x.id, { day: Math.max(1, Number(e.target.value) || 1) })} className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-sm text-slate-900" />
              <select aria-label="Type" value={x.type} onChange={(e) => upd(x.id, { type: e.target.value })} className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900">{SEG_TYPES.map((t) => <option key={t} value={t}>{TYPE_NAME[t]}</option>)}</select>
              <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${segTone(x.status)}`}>{segLabel(x.status)}</span></div>
            <input aria-label="Title" className={inp + " !mt-0"} value={x.title} onChange={(e) => upd(x.id, { title: e.target.value })} />
            {x.extra ? <input aria-label="Planned info" className={inp + " !mt-0"} value={x.planned_info} onChange={(e) => upd(x.id, { planned_info: e.target.value })} placeholder="Route, time or notes" /> : x.planned_info && <p className="text-xs text-slate-600">{x.planned_info}</p>}
            <select aria-label="Segment status" value={x.status} onChange={(e) => upd(x.id, { status: e.target.value })} className={sel}>{SEG_STATUSES.map((t) => <option key={t} value={t}>{segLabel(t)}</option>)}</select>
            <textarea aria-label="Booking details" rows={2} className={inp + " !mt-0"} value={x.booking_details} onChange={(e) => upd(x.id, { booking_details: e.target.value })} placeholder="PNR, coach/seat, cab/auto number, driver phone, OTP or live note" />
            <div className="flex flex-wrap items-center gap-2">
              {x.pdf_url && <><button type="button" onClick={() => openPdf({ id: x.id, name: x.title, url: x.pdf_url })} className="rounded-lg bg-blue-800 px-3 py-1.5 text-xs font-bold text-white">View PDF</button><button type="button" onClick={() => upd(x.id, { pdf_url: "" })} className="text-xs font-bold text-red-700 underline">Remove PDF</button></>}
              <label className="flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-800"><Upload size={14} />{upId === x.id ? "Uploading…" : x.pdf_url ? "Replace PDF" : "Upload PDF"}<input type="file" accept="application/pdf" className="hidden" disabled={!!upId} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; upload(x, f); }} /></label>
              {x.extra && <button type="button" onClick={() => setSegs((l) => l.filter((y) => y.id !== x.id))} className="ml-auto text-xs font-bold text-red-700 underline">Remove</button>}
            </div>
          </div>))}

        <div className="pt-1 font-extrabold text-slate-900">Global Trip Controls</div>
        <div className={`${card} space-y-2 p-3`}>
          <Fld label="Booking status"><select aria-label="Booking status" value={status} onChange={(e) => setStatus(e.target.value)} className={sel}>{(ADMIN_STATUSES.includes(status) ? ADMIN_STATUSES : [status, ...ADMIN_STATUSES]).map((t) => <option key={t} value={t}>{prettySt(t)}</option>)}</select></Fld>
          <Fld label="Verified fare (₹) shown to the traveler for payment"><input inputMode="numeric" aria-label="Verified fare" className={inp} value={fare} onChange={(e) => setFare(e.target.value)} placeholder="e.g. 5200" /></Fld>
          <Fld label="Live update note (traveler sees this)"><textarea aria-label="Live update note" rows={3} className={inp} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Booking confirmed. Cab arrives 30 min before departure." /></Fld>
        </div>
        {msg && <p role="status" className={`text-sm font-bold ${bad ? "text-red-700" : "text-emerald-700"}`}>{msg}</p>}
      </div>
      <div className="sticky bottom-0 z-30 mt-3 border-t border-slate-200 bg-white p-3"><Primary disabled={busy} onClick={() => save()}>{busy ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}Save All Changes</Primary></div>
    </div>
  );
}
const NEEDS_ACTION = ["verifying_availability", "payment_verifying", "delayed", "rebooking_requested", "refund_requested"];
function AdminDesk({ admin, onSignOut, openPdf }) {
  const [rows, setRows] = useState(null); const [err, setErr] = useState(""); const [q, setQ] = useState(""); const [fs, setFs] = useState("all"); const [sel, setSel] = useState(null);
  const load = useCallback(async () => {
    try { setErr(""); setRows(await adminList()); }
    catch (e) { if (/JWT|PGRST30|expired/i.test(e.message)) { onSignOut("Session expired. Please sign in again."); return; } setErr("Couldn't load bookings: " + String(e.message).slice(0, 140)); setRows((r) => r || []); }
  }, [onSignOut]);
  useEffect(() => { load(); }, [load]);
  /* Supabase Realtime: new rebooking requests and refund claims appear in Urgent Rebookings the moment the traveler sends them */
  const [rt, setRt] = useState("connecting"); const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNowTick(Date.now()), 30000); return () => clearInterval(id); }, []);
  useEffect(() => {
    const sub = subscribeRealtime({ url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY, getToken: () => AUTH.token, channel: "admin-desk", table: "trip_bookings", event: "*", onState: setRt,
      onChange: (c) => { const rec = c.record; if (!rec || !rec.booking_code) return; setRows((l) => { const cur = arr(l); const i = cur.findIndex((x) => x.booking_code === rec.booking_code); if (i < 0) return c.type === "DELETE" ? cur : [normRow(rec), ...cur]; const next = cur.slice(); next[i] = normRow({ ...cur[i], ...rec }); return next; }); } });
    return () => sub.close();
  }, []);
  useEffect(() => { if (sel) return undefined; const id = setInterval(load, 10000); return () => clearInterval(id); }, [load, sel]);
  const needle = q.trim().toLowerCase(); const all = arr(rows);
  const list = all.filter((r) => (fs === "all" || r.status === fs) && (!needle || [r.booking_code, r.traveler_name].some((v) => String(v || "").toLowerCase().includes(needle))));
  const kpi = [["Total", all.length, "text-slate-900"], ["Needs Action", all.filter((r) => NEEDS_ACTION.includes(r.status)).length, "text-amber-700"], ["Confirmed", all.filter((r) => ["confirmed", "cab_assigned"].includes(r.status)).length, "text-emerald-700"]];
  return (
    <div className="pb-10">
      <Bar title="Admin Desk" sub={admin.email} right={<button type="button" onClick={() => onSignOut()} aria-label="Sign out" className="text-slate-700"><LogOut size={18} /></button>} />
      <div className="grid grid-cols-3 gap-2 px-4">
        {kpi.map(([label, n, tone]) => (<div key={label} className={`${card} px-3 py-2.5 text-center`}><div className={`text-2xl font-black leading-none ${tone}`}>{rows === null ? "–" : n}</div><div className="mt-1 text-[11px] font-bold text-slate-500">{label}</div></div>))}
      </div>
      <div className="mt-3 lg:grid lg:grid-cols-12 lg:items-start lg:gap-4 lg:px-4">
        <section aria-label="Booking queue" className={`${sel ? "hidden lg:block" : ""} space-y-3 px-4 lg:col-span-4 lg:px-0`}>
          <div className="flex gap-2"><input aria-label="Search bookings" className={inp + " !mt-0"} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search booking code or traveler name" /><button type="button" onClick={load} aria-label="Refresh" className="shrink-0 rounded-xl border border-slate-300 px-3 text-slate-700"><RefreshCw size={16} /></button></div>
          <select aria-label="Filter by status" value={fs} onChange={(e) => setFs(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900">{FILTER_STATUSES.map((t) => <option key={t} value={t}>{t === "all" ? "All statuses" : prettySt(t)}</option>)}</select>
          <UrgentQueue rows={all} live={rt} onOpen={(r) => setSel(r)} />
          <DueSoon rows={all} now={nowTick} onOpen={(r) => setSel(r)} />
          {err && <p className="text-sm font-bold text-red-700">{err}</p>}
          {rows === null && <p className="py-8 text-center text-sm text-slate-600"><Loader2 className="mx-auto animate-spin" /></p>}
          {rows !== null && !list.length && !err && <p className="py-8 text-center text-sm text-slate-600">No bookings match.</p>}
          <div className="space-y-2 lg:max-h-[70vh] lg:overflow-y-auto lg:pr-1">
            {list.map((r) => (
              <button key={r.booking_code} type="button" onClick={() => setSel(r)} className={`${card} block w-full p-3 text-left ${sel && sel.booking_code === r.booking_code ? "ring-2 ring-blue-600" : ""}`}>
                <div className="flex justify-between gap-2"><b className="truncate text-slate-900">{r.traveler_name || "Traveler"}</b><span className="shrink-0 font-bold text-blue-700">{r.booking_code}</span></div>
                <div className="text-sm text-slate-600">{r.destination || "-"} · {r.dates || "-"} · {r.travelers_count || 1} traveler(s)</div>
                <QueueTimes row={r} now={nowTick} />
                <div className="mt-1 flex items-center justify-between"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${NEEDS_ACTION.includes(r.status) ? "bg-amber-100 text-amber-900" : ["confirmed", "cab_assigned", "completed"].includes(r.status) ? "bg-emerald-100 text-emerald-900" : r.status === "cancelled" ? "bg-red-100 text-red-800" : "bg-blue-100 text-blue-900"}`}>{prettySt(r.status)}</span><span className="text-[11px] text-slate-500">{r.created_at ? new Date(r.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</span></div>
              </button>))}
          </div>
        </section>
        <section aria-label="Operator workspace" className={`${sel ? "" : "hidden lg:block"} lg:col-span-8`}>
          {sel
            ? <Operator key={sel.booking_code} row={sel} liveRow={all.find((x) => x.booking_code === sel.booking_code)} onBack={() => { setSel(null); load(); }} onSaved={(r) => { setRows((l) => arr(l).map((x) => (x.booking_code === r.booking_code ? r : x))); setSel(r); }} openPdf={openPdf} onExpired={() => onSignOut("Session expired. Please sign in again.")} />
            : <div className={`${card} flex min-h-[320px] flex-col items-center justify-center gap-2 p-8 text-center`}><Briefcase className="text-slate-400" /><div className="font-extrabold text-slate-900">Select a booking</div><p className="max-w-xs text-sm text-slate-600">Pick a booking from the queue to see its plan, passengers and segments here.</p></div>}
        </section>
      </div>
    </div>
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err) { console.error("Tripzy crashed:", err); }
  render() {
    if (this.state.failed) {
      return (
        <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 bg-white p-8 text-center">
          <h1 className="text-xl font-extrabold text-slate-900">Something went wrong</h1>
          <p className="text-sm text-slate-600">Your bookings are safe. Reload to continue.</p>
          <button onClick={() => window.location.reload()} className="rounded-xl bg-blue-700 px-6 py-3 font-bold text-white">Reload Tripzy</button>
        </div>);
    }
    return this.props.children;
  }
}

export default function TripzyApp() {
  return <ErrorBoundary><TripzyInner /></ErrorBoundary>;
}
