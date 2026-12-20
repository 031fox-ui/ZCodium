import { describe, expect, it } from "vitest";
import {
  createApproximateTokenCounter,
  estimateApproximateTokenCount,
} from "../src/lib/tokenNumberFormat.js";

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

describe("createApproximateTokenCounter", () => {
  const LONG_REASONING = `${"中文思考".repeat(200)}\n${"step by step ".repeat(300)}\n最后一段`;

  it("matches the full estimate while the text streams in chunks", () => {
    const counter = createApproximateTokenCounter();
    for (let index = 1; index <= LONG_REASONING.length; index += 17) {
      const prefix = LONG_REASONING.slice(0, index);
      expect(counter.count(prefix)).toBe(estimateApproximateTokenCount(prefix));
    }
    expect(counter.count(LONG_REASONING)).toBe(estimateApproximateTokenCount(LONG_REASONING));
  });

  it("recounts from scratch when the text is replaced or shrinks", () => {
    const counter = createApproximateTokenCounter();
    expect(counter.count("abcd")).toBe(1);
    // 等长但尾部不同：必须重置全量，而不是当作追加处理。
    expect(counter.count("中文")).toBe(2);
    expect(counter.count("中文更多")).toBe(4);
    expect(counter.count("中文")).toBe(2);
  });

  it("returns zero for empty input and handles null", () => {
    const counter = createApproximateTokenCounter();
    expect(counter.count("")).toBe(0);
    expect(counter.count(undefined)).toBe(0);
    expect(counter.count(null)).toBe(0);
  });
});
