import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ADMIN_ONLY_STATUSES, DISRUPTION_COLS, DISRUPTION_STATUSES, appendLog, buildSyncLines, disruptionOf, distanceKm, logEntry, pathOf, reachability, rebookedPatch, rebookingPatch, refundDecisionPatch, refundRequestPatch, refundSummary, statusBadge, stepperFor, withMirror } from "../src/utils/disruption";
import { subscribeRealtime, wsUrl } from "../src/utils/realtime";
import type { WebSocketLike } from "../src/utils/realtime";

const row = (extra: object = {}) => ({ booking_code: "TZ-48213", status: "delayed", verified_amount: 5000, live_update_note: "Option 1: Next train — Departs 7 PM", itinerary_json: { journey: [{ t: "Doorstep Pickup", s: "x" }, { t: "Stay Check-in", s: "y" }], totalCost: 5200 }, ...extra });

describe("disruption helpers", () => {
  it("knows the seven statuses and which three only an admin may set", () => {
    expect([...DISRUPTION_STATUSES]).toEqual(["delayed", "cancelled", "rebooking_requested", "rebooked", "refund_requested", "refund_approved", "refund_rejected"]); expect([...ADMIN_ONLY_STATUSES]).toEqual(["rebooked", "refund_approved", "refund_rejected"]);
    expect(pathOf("rebooked")).toBe("rebook"); expect(pathOf("refund_requested")).toBe("refund"); expect(pathOf("delayed")).toBe("none");
  });
  it("4-step stepper follows the status", () => {
    const f = (s: string) => { const x = stepperFor(s); return [x.done, x.active]; };
    expect(stepperFor("delayed").labels).toEqual(["Alert Logged", "Choice Confirmed", "Ops Processing", "Unified QR Live"]); expect(f("delayed")).toEqual([1, 1]); expect(f("cancelled")).toEqual([1, 1]); expect(f("rebooking_requested")).toEqual([2, 2]); expect(f("refund_requested")).toEqual([2, 2]);
    expect(f("rebooked")).toEqual([4, 3]); expect(stepperFor("refund_approved").labels[3]).toBe("Refund Settled"); expect(f("confirmed")).toEqual([0, 0]);
  });
  it("badges: refund_requested reads 'Pending Admin Approval'", () => { expect(statusBadge("refund_requested").label).toBe("Pending Admin Approval"); expect(statusBadge("rebooked").tone).toBe("green"); expect(statusBadge("cancelled").tone).toBe("red"); });

  it("rebooking patch: rebooking_requested + replacement_option + live location + fare delta, mirrored in itinerary_json, ops note untouched", () => {
    const p = rebookingPatch(row(), { title: "Evening departure", detail: "7:30 PM", extra: 850 }, { lat: 12.97, lng: 77.59, payment: { payment_id: "pay_1", test_mode: true }, at: "2026-12-15T10:00:00.000Z" });
    expect(p).toMatchObject({ status: "rebooking_requested", fare_delta_inr: 850, live_lat: 12.97, live_lng: 77.59, replacement_option: { title: "Evening departure", extra: 850 }, rebooking_requested_at: "2026-12-15T10:00:00.000Z" });
    expect(p).not.toHaveProperty("live_update_note"); expect(p.itinerary_json.disruption.replacement_option.title).toBe("Evening departure"); expect(p.itinerary_json.journey.length).toBe(2); expect(p.disruption_log.length).toBe(2);
    expect(disruptionOf({ ...row(), ...p }).replacement_option?.title).toBe("Evening departure");
  });
  it("a missing column is harmless: the mirror inside itinerary_json is read back", () => {
    const p = rebookingPatch(row(), { title: "Cab", extra: 0 }, {}); const stripped: Record<string, unknown> = { ...row(), status: "rebooking_requested", itinerary_json: p.itinerary_json }; const d = disruptionOf(stripped);
    expect(d.replacement_option?.title).toBe("Cab"); expect(d.fare_delta_inr).toBe(0); expect(d.log.length).toBeGreaterThan(0);
  });
  it("a free option needs no payment; admin 'rebooked' writes the ticket, sync lines and QR log; the PNR is upper-cased", () => {
    const requested = { ...row({ status: "rebooking_requested" }), ...rebookingPatch(row(), { title: "Next train", extra: 0 }, {}) }; const p = rebookedPatch(requested, { pnr: "ab12cd", carrier: "IndiGo 6E 214", departure: "19:30", shift_min: 90 });
    expect(p.status).toBe("rebooked"); expect(p.replacement_ticket.pnr).toBe("AB12CD"); expect(p.replacement_ticket.sync.some((l: string) => /Doorstep Pickup: moved by 90 min later/.test(l))).toBe(true); expect(p.replacement_ticket.sync.some((l: string) => /hotel told/.test(l))).toBe(true);
    expect(p.disruption_log.map((l: { kind: string }) => l.kind)).toEqual(expect.arrayContaining(["ticket", "qr"])); expect(disruptionOf({ ...requested, ...p }).sync.length).toBeGreaterThan(0);
    expect(buildSyncLines({ itinerary_json: {} }, { departure: "", shift_min: 0 }).length).toBe(1);
  });
  it("refund summary: paid, gateway fee (only if paid through Razorpay), net", () => {
    const upi = refundSummary(row()); expect(upi).toMatchObject({ paid: 5000, fee: 0, net: 5000 }); const viaRp = refundSummary({ ...row(), rebooking_payment: { payment_id: "pay_1" } }); expect(viaRp.fee).toBe(118); expect(viaRp.net).toBe(5000 - 118); expect(viaRp.estimated).toBe(true);
    expect(refundSummary(row({ verified_amount: null, itinerary_json: { totalCost: 4000 } })).paid).toBe(4000);
  });
  it("claim refund -> refund_requested with the summary stored; never approves by itself", () => {
    const p = refundRequestPatch(row(), 5000, "2026-12-15T10:00:00.000Z"); expect(p).toMatchObject({ status: "refund_requested", refund_paid_amount: 5000, refund_fee: 0, refund_est_net: 5000 }); expect(p).not.toHaveProperty("refund_approved_amount"); expect(ADMIN_ONLY_STATUSES).not.toContain(p.status);
  });
  it("admin decision: approve needs amount + reference and can't exceed the paid amount; decline needs a reason", () => {
    const rq = { ...row({ status: "refund_requested" }) };
    expect(() => refundDecisionPatch(rq, { approve: true, amount: 4800, reference: "" })).toThrow(/reference/i); expect(() => refundDecisionPatch(rq, { approve: true, amount: 9000, reference: "UTR1" })).toThrow(/exceed/i); expect(() => refundDecisionPatch(rq, { approve: false, note: "" })).toThrow(/reason/i);
    const ok = refundDecisionPatch(rq, { approve: true, amount: 4800, reference: "UTR123", note: "Less gateway fee" }); expect(ok).toMatchObject({ status: "refund_approved", refund_approved_amount: 4800, refund_reference_id: "UTR123", refund_admin_note: "Less gateway fee" });
    const no = refundDecisionPatch(rq, { approve: false, note: "Already used" }); expect(no).toMatchObject({ status: "refund_rejected", refund_approved_amount: null, refund_admin_note: "Already used" });
  });
  it("log keeps the newest 40 entries; withMirror only mirrors disruption columns", () => { let l = [] as ReturnType<typeof appendLog>; for (let i = 0; i < 50; i++) l = appendLog(l, logEntry("x", "e" + i)); expect(l.length).toBe(40); expect(l[39].text).toBe("e49"); const m = withMirror(row(), { status: "x", live_lat: 1 }); expect(m.itinerary_json.disruption).toEqual({ live_lat: 1 }); });
  it("GPS reachability: distances and honest wording", () => {
    const blr = { lat: 12.9716, lng: 77.5946 }; expect(Math.round(distanceKm(blr, { lat: 13.0827, lng: 80.2707 }))).toBeGreaterThan(280); expect(reachability(null, blr).tone).toBe("slate");
    expect(reachability({ ...blr, accuracy: 20 }, { lat: 12.9726, lng: 77.5956 }).tone).toBe("green"); expect(reachability(blr, { lat: 13.1, lng: 77.7 }).tone).toBe("amber"); const far = reachability(blr, { lat: 15.5, lng: 73.8 }); expect(far.tone).toBe("red"); expect(far.detail).toMatch(/straight line/); expect(reachability(blr, null).tone).toBe("slate");
  });
});

class FakeWS implements WebSocketLike {
  static all: FakeWS[] = []; readyState = 0; sent: any[] = []; onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null; constructor(public url: string) { FakeWS.all.push(this); }
  send(d: string) { this.sent.push(JSON.parse(d)); } close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); } push(o: unknown) { this.onmessage?.({ data: JSON.stringify(o) }); }
}
describe("Supabase Realtime client (postgres_changes)", () => {
  const mk = (extra: object = {}) => { FakeWS.all = []; const ch: any[] = []; const st: string[] = []; const sub = subscribeRealtime({ url: "https://abc.supabase.co", key: "KEY", channel: "trip-TZ-1", table: "trip_bookings", event: "UPDATE", filter: "booking_code=eq.TZ-1", onChange: (c) => ch.push(c), onState: (s) => st.push(s), WS: FakeWS as any, ...extra }); return { sub, ch, st, ws: () => FakeWS.all[FakeWS.all.length - 1] }; };
  it("opens wss://…/realtime/v1/websocket with the key and joins one postgres_changes UPDATE subscription filtered to the booking", () => {
    const { ws, st } = mk({ getToken: () => "JWT" }); expect(ws().url).toBe("wss://abc.supabase.co/realtime/v1/websocket?apikey=KEY&vsn=1.0.0"); expect(wsUrl("http://localhost:54321/", "k")).toBe("ws://localhost:54321/realtime/v1/websocket?apikey=k&vsn=1.0.0"); ws().open();
    const j = ws().sent[0]; expect(j).toMatchObject({ topic: "realtime:trip-TZ-1", event: "phx_join" }); expect(j.payload.config.postgres_changes).toEqual([{ event: "UPDATE", schema: "public", table: "trip_bookings", filter: "booking_code=eq.TZ-1" }]); expect(j.payload.access_token).toBe("JWT"); expect(st[0]).toBe("connecting");
  });
  it("goes live on the join reply, delivers UPDATE rows, and reports a refused subscription", () => {
    const { ws, ch, st } = mk(); ws().open(); ws().push({ event: "phx_reply", payload: { status: "ok", response: { postgres_changes: [{ id: 1 }] } } }); expect(st).toContain("live");
    ws().push({ event: "postgres_changes", payload: { ids: [1], data: { type: "UPDATE", table: "trip_bookings", record: { booking_code: "TZ-1", status: "rebooked" }, old_record: { status: "rebooking_requested" } } } }); expect(ch).toEqual([{ type: "UPDATE", table: "trip_bookings", record: { booking_code: "TZ-1", status: "rebooked" }, old: { status: "rebooking_requested" } }]);
    ws().push({ event: "system", payload: { status: "error", message: "Unable to subscribe to changes" } }); expect(st[st.length - 1]).toBe("down");
  });
  it("sends heartbeats, reconnects after a drop with backoff, and close() leaves cleanly", () => {
    vi.useFakeTimers(); const { ws, st, sub } = mk(); ws().open(); vi.advanceTimersByTime(25_100); expect(ws().sent.some((m) => m.event === "heartbeat" && m.topic === "phoenix")).toBe(true);
    const first = ws(); first.close(); expect(st[st.length - 1]).toBe("down"); vi.advanceTimersByTime(1500); expect(FakeWS.all.length).toBe(2); expect(st[st.length - 1]).toBe("connecting"); sub.close(); vi.advanceTimersByTime(60_000); expect(FakeWS.all.length).toBe(2); vi.useRealTimers();
  });
  it("without a key, URL or WebSocket it reports 'down' instead of throwing (polling keeps working)", () => { const st: string[] = []; const s = subscribeRealtime({ url: "", key: "", channel: "x", table: "t", onChange: () => undefined, onState: (x) => st.push(x) }); expect(st).toEqual(["down"]); expect(() => s.close()).not.toThrow(); });
});

describe("shipping checks", () => {
  const sql = readFileSync("supabase-disruption.sql", "utf8");
  it("SQL adds every column, all statuses, the realtime publication and the admin-consent trigger", () => {
    for (const c of DISRUPTION_COLS) expect(sql, c).toContain(c); for (const s of DISRUPTION_STATUSES) expect(sql, s).toContain(`'${s}'`);
    expect(sql).toMatch(/alter publication supabase_realtime add table public\.trip_bookings/); expect(sql).toMatch(/replica identity full/); expect(sql).toMatch(/admin_users/); expect(sql).toMatch(/refund_approved_amount is distinct from old/); expect(sql).toMatch(/Only Tripzy admin can set status/);
  });
  it("the traveler screen never sets an admin-only status", () => { const src = readFileSync("src/components/DisruptionScreen.tsx", "utf8"); for (const s of ADMIN_ONLY_STATUSES) expect(src).not.toMatch(new RegExp(`status: "${s}"`)); const u = readFileSync("src/utils/disruption.ts", "utf8"); expect(u.match(/status: "(rebooked|refund_approved|refund_rejected)"/g)!.length).toBe(3); });
  it("function count stays at 12 and no new function was added for payments", () => { const v = JSON.parse(readFileSync("vercel.json", "utf8")); expect(Object.keys(v.functions).length).toBeLessThanOrEqual(12); });
});
