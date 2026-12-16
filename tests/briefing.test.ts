import { describe, it, expect } from "vitest";
import { FAST, MAX_OUTPUT_TOKENS, TOTAL_MS } from "../api/_lib/gemini";
describe("briefing fast mode", () => { it("is well inside Vercel's 10 s and keeps the planner budget unchanged", () => { expect(FAST.totalMs).toBe(8_500); expect(FAST.totalMs).toBeLessThan(10_000); expect(FAST.maxTokens).toBeLessThanOrEqual(900); expect(FAST.models).toBeLessThanOrEqual(2); expect(MAX_OUTPUT_TOKENS).toBe(2_200); expect(TOTAL_MS).toBe(23_000); }); });
