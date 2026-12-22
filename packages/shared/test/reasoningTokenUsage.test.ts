import { describe, expect, it } from "vitest";
import { estimateApproximateTokenCount, resolveReasoningTokenInfo } from "../src/usage-stats.js";

describe("resolveReasoningTokenInfo", () => {
  it("provider 上报正数 reasoning token 时优先使用真实值", () => {
    expect(
      resolveReasoningTokenInfo({
        reasoningTokens: 128,
        outputTokens: 50,
        nonReasoningText: "这段文本不参与计算",
      }),
    ).toEqual({ tokens: 128, source: "provider" });
  });

  it("provider 未上报时用本步输出 token 减非思考文本估算", () => {
    const nonReasoningText = "hello world";
    const nonReasoningTokens = estimateApproximateTokenCount(nonReasoningText);
    expect(
      resolveReasoningTokenInfo({
        reasoningTokens: 0,
        outputTokens: nonReasoningTokens + 40,
        nonReasoningText,
      }),
    ).toEqual({ tokens: 40, source: "derived" });
  });

  it("reasoning token 缺失、输出 token 不足或派生值非正时返回 undefined", () => {
    expect(resolveReasoningTokenInfo({})).toBeUndefined();
    expect(resolveReasoningTokenInfo({ reasoningTokens: 0 })).toBeUndefined();
    expect(
      resolveReasoningTokenInfo({
        reasoningTokens: 0,
        outputTokens: 2,
        nonReasoningText: "hello world",
      }),
    ).toBeUndefined();
  });
});
