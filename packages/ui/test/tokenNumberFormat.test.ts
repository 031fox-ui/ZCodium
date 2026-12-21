import { describe, expect, it } from "vitest";
import {
  createApproximateTokenCounter,
  estimateApproximateTokenCount,
  formatTokenCount,
} from "../src/lib/tokenNumberFormat.js";

describe("formatTokenCount", () => {
  it("groups thousands with separators", () => {
    expect(formatTokenCount(1234, "en-US")).toBe("1,234");
    expect(formatTokenCount(1_234_567, "en-US")).toBe("1,234,567");
  });

  it("keeps the same grouping under zh-CN", () => {
    expect(formatTokenCount(1234, "zh-CN")).toBe("1,234");
  });

  it("leaves counts below one thousand unchanged", () => {
    expect(formatTokenCount(999, "en-US")).toBe("999");
    expect(formatTokenCount(0, "en-US")).toBe("0");
  });

  it("returns empty string for non-finite input", () => {
    expect(formatTokenCount(Number.NaN)).toBe("");
  });
});

describe("estimateApproximateTokenCount", () => {
  it("counts CJK characters at the calibrated per-character rate", () => {
    expect(estimateApproximateTokenCount("你好世界")).toBe(3);
    expect(estimateApproximateTokenCount("中文".repeat(50))).toBe(65);
  });

  it("counts latin text and whitespace at calibrated rates", () => {
    expect(estimateApproximateTokenCount("abcd")).toBe(1);
    expect(estimateApproximateTokenCount("hello world")).toBe(2);
    expect(estimateApproximateTokenCount(" ".repeat(40))).toBe(6);
  });

  it("counts digits and punctuation as independent tokens", () => {
    expect(estimateApproximateTokenCount("12345678")).toBe(3);
    expect(estimateApproximateTokenCount("{}[],:")).toBe(3);
  });

  it("mixes CJK and latin text", () => {
    expect(estimateApproximateTokenCount("你好abcd")).toBe(2);
  });

  it("counts emoji and astral symbols as roughly one token each", () => {
    expect(estimateApproximateTokenCount("😀")).toBe(1);
    expect(estimateApproximateTokenCount("😀😀")).toBe(2);
  });

  it("recognises long base64 and hex runs instead of counting them as prose", () => {
    // 48 字符 base64：按 1.3 字符/token ≈ 36，而不是按拉丁字符约 11。
    expect(estimateApproximateTokenCount("SGVsbG8gd29ybGQh".repeat(3))).toBe(36);
    // 32 字符 hex：按 2 字符/token = 16。
    expect(estimateApproximateTokenCount("deadbeef".repeat(4))).toBe(16);
    // 纯小写长串不是 base64/hex，仍按拉丁字符计。
    expect(estimateApproximateTokenCount("xyz".repeat(14))).toBe(10);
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

  it("keeps emoji counts stable when a surrogate pair is split across chunks", () => {
    const counter = createApproximateTokenCounter();
    expect(counter.count("😀")).toBe(1);
    // 首尾拆开的代理项各自按 other 权重计，合计仍约等于一个 emoji。
    expect(counter.count("😀\uD83D")).toBe(2);
    expect(counter.count("😀😀")).toBe(2);
  });

  it("recounts from scratch when the text is replaced or shrinks", () => {
    const counter = createApproximateTokenCounter();
    expect(counter.count("abcd")).toBe(1);
    // 等长但尾部不同：必须重置全量，而不是当作追加处理。
    expect(counter.count("中文")).toBe(1);
    expect(counter.count("中文更多")).toBe(3);
    expect(counter.count("中文")).toBe(1);
  });

  it("returns zero for empty input and handles null", () => {
    const counter = createApproximateTokenCounter();
    expect(counter.count("")).toBe(0);
    expect(counter.count(undefined)).toBe(0);
    expect(counter.count(null)).toBe(0);
  });
});
