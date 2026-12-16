import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client"; import { act, createElement } from "react";
const J = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
const flush = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function mount(props: Record<string, unknown>) { const { default: C } = await import("../src/components/TrafficOrder"); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host); await act(async () => { root.render(createElement(C, props as never)); }); return host; }
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });
const days = [{ title: "Day 1", stops: [{ name: "A" }, { name: "B" }, { name: "C" }] }, { title: "Day 2", stops: [{ name: "D" }, { name: "E" }] }];
describe("best order with live traffic", () => {
  it("makes no call until pressed, and hides itself when no day has more than 2 stops", async () => {
    const calls: string[] = []; vi.stubGlobal("fetch", async (u: string) => { calls.push(u); return J({}); });
    const h = await mount({ days, city: "Goa", onChange: () => undefined }); await flush(); expect(calls).toHaveLength(0); expect(h.querySelector("[data-testid='traffic-order-btn']")).toBeTruthy();
    const h2 = await mount({ days: [days[1]], city: "Goa", onChange: () => undefined }); expect(h2.querySelector("[data-testid='traffic-order-btn']")).toBeNull();
  });
  it("one TomTom call per eligible day (3+ stops); applies the returned order; says so when the order is unchanged or traffic is unavailable", async () => {
    const bodies: { stops: string[] }[] = []; let optimised = true;
    vi.stubGlobal("fetch", async (_u: string, i: RequestInit) => { bodies.push(JSON.parse(String(i.body))); return J({ order: [0, 3, 1, 2, 4], optimised, route: { distance_km: 9, duration_min: 30, source: "tomtom" } }); });
    let got: { stops: { name: string }[] }[] | null = null; const h = await mount({ days, city: "Goa", stayName: "Sea View", onChange: (d: typeof got) => { got = d; } });
    await act(async () => { (h.querySelector("[data-testid='traffic-order-btn']") as HTMLElement).click(); }); await flush(80);
    expect(bodies).toHaveLength(1); expect(bodies[0].stops).toEqual(["Sea View, Goa", "A, Goa", "B, Goa", "C, Goa", "Sea View, Goa"]); expect(got![0].stops.map((s) => s.name)).toEqual(["C", "A", "B"]); expect(got![1].stops.map((s) => s.name)).toEqual(["D", "E"]); expect(h.textContent).toMatch(/Traffic by TomTom/);
    optimised = false; got = null; await act(async () => { (h.querySelector("[data-testid='traffic-order-btn']") as HTMLElement).click(); }); await flush(80); expect(got).toBeNull(); expect(h.textContent).toMatch(/isn't available right now/);
  });
});
