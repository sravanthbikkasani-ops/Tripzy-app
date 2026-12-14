/**
 * Minimal Supabase Realtime client (Phoenix channel protocol v1) for `postgres_changes`. No SDK, no extra dependency; it speaks the
 * same WebSocket protocol as @supabase/supabase-js and uses the same public key the REST calls already use.
 * Row Level Security applies: a traveler only receives rows their policies let them read. The app keeps its 3 s polling as a safety net.
 * Postgres side (once): `alter publication supabase_realtime add table public.trip_bookings;` (see supabase-disruption.sql).
 */
export type RtState = "connecting" | "live" | "down";
export interface RtChange { type: "INSERT" | "UPDATE" | "DELETE"; table: string; record: Record<string, any>; old: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
export interface RtOptions {
  url: string; key: string; getToken?: () => string;
  /** channel name suffix; one channel per table so a missing optional table can't break the others */
  channel: string; table: string; event?: "INSERT" | "UPDATE" | "DELETE" | "*"; filter?: string; schema?: string;
  onChange: (c: RtChange) => void; onState?: (s: RtState, why?: string) => void; WS?: new (u: string) => WebSocketLike;
}
export interface WebSocketLike { readyState: number; send(d: string): void; close(): void; onopen: ((e?: unknown) => void) | null; onmessage: ((e: { data: unknown }) => void) | null; onclose: ((e?: unknown) => void) | null; onerror: ((e?: unknown) => void) | null }
export const wsUrl = (base: string, key: string) => `${base.replace(/^http/i, "ws").replace(/\/+$/, "")}/realtime/v1/websocket?apikey=${encodeURIComponent(key)}&vsn=1.0.0`;

export function subscribeRealtime(opt: RtOptions): { close: () => void } {
  const WSC = opt.WS ?? (typeof WebSocket !== "undefined" ? (WebSocket as unknown as new (u: string) => WebSocketLike) : null);
  if (!opt.url || !opt.key || !WSC) { opt.onState?.("down", "Realtime isn't available here"); return { close() { /* nothing to close */ } }; }
  let ws: WebSocketLike | null = null; let closed = false; let ref = 0; let hb: ReturnType<typeof setInterval> | undefined; let retry: ReturnType<typeof setTimeout> | undefined; let attempt = 0;
  const topic = `realtime:${opt.channel}`; const send = (event: string, payload: unknown, t = topic) => { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ topic: t, event, payload, ref: String(++ref), join_ref: "1" })); } catch { /* socket closing */ } };
  const cleanup = () => { if (hb) clearInterval(hb); hb = undefined; };
  const scheduleRetry = (why: string) => { cleanup(); if (closed) return; opt.onState?.("down", why); const wait = Math.min(15000, 800 * 2 ** Math.min(attempt++, 5)) + Math.floor(Math.random() * 300); retry = setTimeout(connect, wait); };
  function connect() {
    if (closed) return; opt.onState?.("connecting");
    try { ws = new WSC!(wsUrl(opt.url, opt.key)); } catch (e) { scheduleRetry(e instanceof Error ? e.message : "connect failed"); return; }
    ws.onopen = () => {
      attempt = 0; const tok = opt.getToken?.() || "";
      send("phx_join", { config: { broadcast: { ack: false, self: false }, presence: { key: "" }, postgres_changes: [{ event: opt.event ?? "UPDATE", schema: opt.schema ?? "public", table: opt.table, ...(opt.filter ? { filter: opt.filter } : {}) }], private: false }, ...(tok ? { access_token: tok } : {}) });
      hb = setInterval(() => send("heartbeat", {}, "phoenix"), 25000);
    };
    ws.onmessage = (e) => {
      let m: { event?: string; payload?: any }; try { m = JSON.parse(String(e.data)); } catch { return; } // eslint-disable-line @typescript-eslint/no-explicit-any
      if (m.event === "phx_reply" && m.payload?.status === "error") { opt.onState?.("down", String(m.payload?.response?.reason || "subscription refused")); return; }
      if (m.event === "phx_reply" && m.payload?.status === "ok" && Array.isArray(m.payload?.response?.postgres_changes)) { opt.onState?.("live"); return; }
      if (m.event === "system" && m.payload?.status === "error") { opt.onState?.("down", String(m.payload?.message || "subscription refused")); return; }
      if (m.event === "postgres_changes" && m.payload?.data) { const d = m.payload.data; opt.onChange({ type: d.type, table: d.table, record: d.record || {}, old: d.old_record || {} }); }
      if (m.event === "phx_close" || m.event === "phx_error") scheduleRetry("channel closed");
    };
    ws.onclose = () => scheduleRetry("connection closed"); ws.onerror = () => { /* onclose follows */ };
  }
  connect();
  return { close() { closed = true; cleanup(); if (retry) clearTimeout(retry); try { send("phx_leave", {}); ws?.close(); } catch { /* already closed */ } } };
}
