import { describe, expect, it } from "vitest";
import { DEFAULT_DRIVE_MIN, MIN, applyDelay, bufferLines, buffersOf, computeBuffers, dayShift, delayFromNote, fmtStamp, fmtTime, relativeTo, scheduleOf, urgencyOf } from "../src/utils/buffers";

const IST = (s: string) => `${s}+05:30`; const t = (s: string) => Date.parse(IST(s));

describe("zero-delay buffer math", () => {
  it("exact formulas: pickup = dep - drive - 30 - 10; arrival = arr + 15; T-2h; T-15m", () => {
    const b = computeBuffers({ departure: IST("2026-12-16T18:00:00"), arrival: IST("2026-12-17T06:30:00"), driveMin: 50 });
    expect(b.departureCabPickup).toBe(t("2026-12-16T16:30:00")); // 18:00 - 50 - 30 - 10 = 16:30
    expect(b.arrivalCabPickup).toBe(t("2026-12-17T06:45:00")); expect(b.adminAlert).toBe(t("2026-12-16T16:00:00")); expect(b.cabDispatch).toBe(t("2026-12-16T16:15:00"));
    expect(b.driveAssumed).toBe(false); expect(b.warnings).toEqual([]); expect(b.original).toBeNull();
    expect(fmtTime(b.departureCabPickup)).toBe("16:30"); expect(fmtStamp(b.cabDispatch)).toMatch(/16 Dec, 16:15/);
  });
  it("midnight rollovers: an early train pulls the pickup and the alert into the previous day; a late arrival pushes the pickup into the next", () => {
    const b = computeBuffers({ departure: IST("2026-12-16T00:40:00"), arrival: IST("2026-12-16T23:50:00"), driveMin: 30 });
    expect(b.departureCabPickup).toBe(t("2026-12-15T23:30:00")); expect(b.adminAlert).toBe(t("2026-12-15T22:40:00")); expect(b.cabDispatch).toBe(t("2026-12-15T23:15:00")); // 00:40 - (30 + 30 + 10) min
    expect(b.arrivalCabPickup).toBe(t("2026-12-17T00:05:00")); expect(fmtTime(b.arrivalCabPickup)).toBe("00:05"); expect(dayShift(b.departureCabPickup, b.departure)).toBe(-1); expect(dayShift(b.arrivalCabPickup, b.arrival)).toBe(1);
    const lines = bufferLines(b); expect(lines.find((l) => l.key === "pickup")!.note).toMatch(/\(-1 day\)/); expect(lines.find((l) => l.key === "arrival")!.note).toMatch(/\(\+1 day\)/);
  });
  it("is timezone-proof: the same instant formats in India time whatever the server's zone", () => { expect(fmtTime(Date.parse("2026-12-16T12:00:00Z"))).toBe("17:30"); expect(fmtTime(Date.parse("2026-12-15T18:30:00Z"))).toBe("00:00"); });
  it("missing drive time: assumed (45 min) and clearly flagged; never silently exact", () => {
    for (const d of [undefined, null, NaN, -5, ""] as any[]) { const b = computeBuffers({ departure: IST("2026-12-16T10:00:00"), driveMin: d }); expect(b.driveAssumed).toBe(true); expect(b.driveMin).toBe(DEFAULT_DRIVE_MIN); expect(b.departureCabPickup).toBe(t("2026-12-16T10:00:00") - (45 + 40) * MIN); expect(b.warnings[0]).toMatch(/assumed/); }
    expect(bufferLines(computeBuffers({ departure: IST("2026-12-16T10:00:00") })).find((l) => l.key === "pickup")!.note).toMatch(/\(assumed\)/); expect(computeBuffers({ departure: IST("2026-12-16T10:00:00"), driveMin: 0 }).driveAssumed).toBe(false);
  });
  it("missing times: only what can be computed is returned, nothing is invented", () => {
    const none = computeBuffers({}); expect(none).toMatchObject({ departureCabPickup: null, arrivalCabPickup: null, adminAlert: null, cabDispatch: null }); expect(none.warnings).toEqual([]); expect(bufferLines(none)).toEqual([]); expect(bufferLines(null)).toEqual([]);
    const arrOnly = computeBuffers({ arrival: IST("2026-12-16T09:00:00") }); expect(arrOnly.arrivalCabPickup).toBe(t("2026-12-16T09:15:00")); expect(arrOnly.departureCabPickup).toBeNull(); expect(computeBuffers({ departure: "not a date" }).departure).toBeNull();
  });
  it("a disruption delay shifts all four times and keeps the originals so the page can show 'was'", () => {
    const base = { departure: IST("2026-12-16T18:00:00"), arrival: IST("2026-12-17T06:30:00"), driveMin: 50 }; const d = computeBuffers(applyDelay(base, 180));
    expect(d.departure).toBe(t("2026-12-16T21:00:00")); expect(d.departureCabPickup).toBe(t("2026-12-16T19:30:00")); expect(d.cabDispatch).toBe(t("2026-12-16T19:15:00")); expect(d.adminAlert).toBe(t("2026-12-16T19:00:00")); expect(d.arrivalCabPickup).toBe(t("2026-12-17T09:45:00"));
    expect(d.original!.departureCabPickup).toBe(t("2026-12-16T16:30:00")); const l = bufferLines(d).find((x) => x.key === "pickup")!; expect(l.was).toBe(t("2026-12-16T16:30:00")); expect(l.at).toBe(t("2026-12-16T19:30:00"));
    const twice = computeBuffers(applyDelay(applyDelay(base, 60), 30)); expect(twice.delayMin).toBe(90); expect(twice.departureCabPickup).toBe(t("2026-12-16T18:00:00")); // 16:30 + 90 min
    expect(computeBuffers({ ...base, delayMin: -30 }).delayMin).toBe(0); expect(computeBuffers({ ...base, delayMin: 0 }).original).toBeNull();
  });
  it("a delay that crosses midnight lands on the next calendar day", () => { const d = computeBuffers({ departure: IST("2026-12-16T22:30:00"), driveMin: 30, delayMin: 150 }); expect(d.departure).toBe(t("2026-12-17T01:00:00")); expect(d.departureCabPickup).toBe(t("2026-12-16T23:50:00")); expect(dayShift(d.departure, t("2026-12-16T22:30:00"))).toBe(1); });
  it("replacement ticket (rebooked) recomputes from the NEW departure, with the old delay cleared", () => { const b = computeBuffers({ departure: IST("2026-12-17T07:15:00"), arrival: IST("2026-12-17T18:00:00"), driveMin: 40 }); expect(b.departureCabPickup).toBe(t("2026-12-17T05:55:00")); expect(b.original).toBeNull(); });
  it("warns when arrival is not after departure", () => { expect(computeBuffers({ departure: IST("2026-12-16T10:00:00"), arrival: IST("2026-12-16T09:00:00"), driveMin: 20 }).warnings.join(" ")).toMatch(/not after/); });
  it("urgency + relative wording for the Admin Ops queue", () => { const now = t("2026-12-16T12:00:00"); expect(urgencyOf(now - MIN, now)).toBe("overdue"); expect(urgencyOf(now + 29 * MIN, now)).toBe("soon"); expect(urgencyOf(now + 31 * MIN, now)).toBe("later"); expect(urgencyOf(null, now)).toBe("none"); expect(relativeTo(now + 35 * MIN, now)).toBe("in 35 min"); expect(relativeTo(now - 125 * MIN, now)).toBe("2 h 5 min ago"); });
  it("reads the saved schedule from columns or the itinerary_json mirror; parses delay notes", () => {
    const row = { itinerary_json: { schedule: { departure: IST("2026-12-16T18:00:00"), drive_min: 50, delay_min: 60 } } }; expect(scheduleOf(row)).toMatchObject({ drive_min: 50, delay_min: 60 }); expect(buffersOf(row)!.departureCabPickup).toBe(t("2026-12-16T17:30:00"));
    expect(buffersOf({ intercity_departure: IST("2026-12-16T18:00:00"), drive_min: 20, itinerary_json: {} })!.driveMin).toBe(20); expect(buffersOf({ itinerary_json: {} })).toBeNull();
    expect(delayFromNote("Your train is delayed by 3 hours.")).toBe(180); expect(delayFromNote("Running 45 minutes late")).toBe(45); expect(delayFromNote("Delayed 1.5 hrs")).toBe(90); expect(delayFromNote("All good")).toBeNull();
  });
});
