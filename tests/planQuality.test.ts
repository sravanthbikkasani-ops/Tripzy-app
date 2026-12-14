import { describe, expect, it } from "vitest";
import { budgetNote, repairDay } from "../api/_lib/planQuality";
import { DISRUPT_SYSTEM, offlineDisrupt, parseDisruptRequest, validateDisrupt } from "../api/_lib/disrupt";

describe("repairDay", () => {
  it("removes repeats across days, keeps max 5, orders by time and removes overlaps", () => {
    const seen = new Set<string>();
    const items = [
      { kind: "sightseeing", title: "Amber Fort", time_hhmm: "10:00", duration_min: 120, category: "monument", area: "Amer" },
      { kind: "sightseeing", title: "Jal Mahal", time_hhmm: "10:30", duration_min: 30, category: "monument", area: "Amer" },
      { kind: "dining", title: "Lunch A", time_hhmm: "13:00", duration_min: 60, area: "Amer" },
      { kind: "dining", title: "Lunch B", time_hhmm: "13:30", duration_min: 60, area: "Amer" },
      { kind: "sightseeing", title: "Nahargarh", time_hhmm: "15:00", duration_min: 90, category: "monument", area: "Amer" },
      { kind: "sightseeing", title: "amber fort", time_hhmm: "16:00", duration_min: 30, category: "monument", area: "Amer" },
    ];
    const r = repairDay(items, { seen });
    expect(r.items.map((i) => i.title)).not.toContain("Lunch B");
    expect(r.items.filter((i) => i.title.toLowerCase() === "amber fort")).toHaveLength(1);
    for (let i = 1; i < r.items.length; i++) { const p = r.items[i - 1], c = r.items[i]; const m = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3)); expect(m(c.time_hhmm!)).toBeGreaterThanOrEqual(m(p.time_hhmm!) + (p.duration_min || 0)); }
    expect(repairDay([{ kind: "sightseeing", title: "Amber Fort", time_hhmm: "10:00" }], { seen }).items).toHaveLength(0);
  });
  it("moves a temple visit that is too early and drops one that would be closed; groups by area", () => {
    const r = repairDay([
      { kind: "sightseeing", title: "Museum X", time_hhmm: "07:00", category: "museum", duration_min: 60, area: "A" },
      { kind: "sightseeing", title: "Market Y", time_hhmm: "11:30", category: "market", duration_min: 60, area: "B" },
      { kind: "sightseeing", title: "Museum Z", time_hhmm: "13:00", category: "museum", duration_min: 60, area: "A" },
      { kind: "sightseeing", title: "Fort Late", time_hhmm: "20:00", category: "monument", duration_min: 60, area: "B" },
    ]);
    expect(r.items.find((i) => i.title === "Museum X")!.time_hhmm >= "10:00").toBe(true);
    expect(r.items.map((i) => i.title)).not.toContain("Fort Late");
    const areas = r.items.map((i) => i.area).join(""); expect(areas === "AAB" || areas === "BAA" || areas === "AA" || areas === "AAB").toBe(true);
    expect(r.fixes.length).toBeGreaterThan(0);
  });
  it("respects the last-day cut-off and never throws on junk", () => {
    expect(repairDay([{ title: "Late", kind: "sightseeing", time_hhmm: "12:30", category: "activity" }], { lastEndMin: 12 * 60 }).items).toHaveLength(0);
    expect(repairDay(null as never).items).toEqual([]);
    expect(repairDay([{ title: "" }, null as never, { title: "ok", time_hhmm: "bad" }]).items).toHaveLength(1);
  });
});
describe("budgetNote", () => {
  it("warns when over budget and says nothing without one", () => {
    expect(budgetNote(15000, 12000)).toMatch(/over your ₹12,000 budget/); expect(budgetNote(15000, 0)).toBeNull(); expect(budgetNote(11900, 12000)).toBeNull(); expect(budgetNote(8000, 12000)).toMatch(/spare/);
  });
});
describe("disrupt mode", () => {
  const req = parseDisruptRequest({ kind: "cancelled", service: { mode: "train", name: "Express" }, fare_paid_inr: 900, itinerary: [{ time: "10:00", title: "Fort" }] });
  it("parses and rejects bad kinds", () => { expect(req.kind).toBe("cancelled"); expect(() => parseDisruptRequest({ kind: "x" })).toThrow(); expect(parseDisruptRequest({ kind: "delayed", delay_min: 99999 }).delay_min).toBe(1440); });
  it("offline answer is deterministic, flagged as estimates, and has steps", () => { const r = offlineDisrupt(req); expect(r.source).toBe("offline"); expect(r.options.every((o) => o.estimate)).toBe(true); expect(r.options.length).toBeGreaterThanOrEqual(2); expect(r.steps.length).toBeGreaterThan(1); expect(r.disclaimer).toMatch(/estimates/); expect(offlineDisrupt({ ...req, service: { mode: "flight" } }).options.some((o) => o.kind === "cab")).toBe(false); });
  it("validates model output: strips PNR/seat claims, caps extras, dedupes, ranks next service first, falls back for steps", () => {
    const v = validateDisrupt({ summary: "s", options: [{ title: "Cab door to door", detail: "private cab", extra_inr: 2400, kind: "cab" }, { title: "Next train", detail: "usually 2 h later", extra_inr: 0, kind: "next_service" }, { title: "Bad one", detail: "PNR 123456 confirmed", extra_inr: 0, kind: "next_service" }, { title: "Next train", detail: "dup", extra_inr: 0, kind: "next_service" }, { title: "Silly", detail: "pricey", extra_inr: 9_000_000, kind: "bogus" }], steps: [] }, req)!;
    expect(v.options[0].title).toBe("Next train"); expect(v.options.map((o) => o.title)).not.toContain("Bad one"); expect(v.options.filter((o) => o.title === "Next train")).toHaveLength(1);
    expect(Math.max(...v.options.map((o) => o.extra_inr))).toBeLessThanOrEqual(50_000); expect(v.options.find((o) => o.title === "Silly")!.kind).toBe("other"); expect(v.steps.length).toBeGreaterThan(1);
    expect(validateDisrupt({ options: [] }, req)).toBeNull(); expect(validateDisrupt(null, req)).toBeNull();
  });
  it("prompt forbids invented live data", () => { expect(DISRUPT_SYSTEM).toMatch(/Never state a PNR/); });
});

import * as planFn from "../api/plan";
import { afterEach, vi } from "vitest";
describe("POST /api/plan mode:disrupt", () => {
  const post = (b: unknown) => new Request("http://x/api/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("answers offline when Gemini is down, and 400s a bad kind", async () => {
    process.env.GEMINI_API_KEY = "k"; vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const r = await planFn.POST(post({ mode: "disrupt", kind: "delayed", delay_min: 90, service: { mode: "train" } })); expect(r.status).toBe(200); const b = await r.json(); expect(b.source).toBe("offline"); expect(b.options.length).toBeGreaterThan(1);
    expect((await planFn.POST(post({ mode: "disrupt", kind: "nope" }))).status).toBe(400);
  });
  it("uses and validates a Gemini answer", async () => {
    process.env.GEMINI_API_KEY = "k"; const out = { summary: "Delay", options: [{ title: "Next express", detail: "usually 2 h later", extra_inr: 100, kind: "next_service" }, { title: "Cab", detail: "door to door", extra_inr: 2500, kind: "cab" }], steps: ["Cab pickup moves 2 h", "Hotel check-in moves to evening"] };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }), { status: 200 }));
    const b = await (await planFn.POST(post({ mode: "disrupt", kind: "cancelled", fare_paid_inr: 900 }))).json(); expect(b.source).toBe("gemini"); expect(b.options[0].title).toBe("Next express"); expect(b.options[0].estimate).toBe(true);
  });
});
