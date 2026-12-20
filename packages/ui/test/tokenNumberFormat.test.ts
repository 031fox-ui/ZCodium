import { describe, expect, it } from "vitest";
import { estimateApproximateTokenCount } from "../src/lib/tokenNumberFormat.js";

describe("estimateApproximateTokenCount", () => {
  it("counts CJK characters as one token each", () => {
    expect(estimateApproximateTokenCount("你好世界")).toBe(4);
  });

  it("counts non-CJK text at four characters per token (rounded)", () => {
    expect(estimateApproximateTokenCount("abcd")).toBe(1);
    expect(estimateApproximateTokenCount("abcde")).toBe(1);
    expect(estimateApproximateTokenCount("abcdef")).toBe(2);
  });

  it("mixes CJK and latin text", () => {
    expect(estimateApproximateTokenCount("你好abcd")).toBe(3);
  });

  it("returns zero for empty and missing input", () => {
    expect(estimateApproximateTokenCount("")).toBe(0);
    expect(estimateApproximateTokenCount(undefined)).toBe(0);
    expect(estimateApproximateTokenCount(null)).toBe(0);
  });
});
