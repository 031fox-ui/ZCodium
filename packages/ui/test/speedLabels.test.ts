import { describe, expect, it } from "vitest";

import {
  findProducingRound,
  formatSpeedLabels,
  shouldStartSessionDebugPolling,
} from "@/v4/speedLabels.js";

const numberFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

function round(
  recordedAt: number,
  prefillDurationMs: number | null,
  generationDurationMs: number | null,
) {
  return { recordedAt, prefillDurationMs, generationDurationMs };
}

describe("findProducingRound", () => {
  it("行创建时间落在请求窗口内才命中", () => {
    // 请求窗口 = completedAt - (TTFT + 生成时长) → [5000, 10000]。
    const rounds = [round(10_000, 2000, 3000)];
    expect(findProducingRound(rounds, 6000)).toBe(rounds[0]);
    expect(findProducingRound(rounds, 10_000)).toBe(rounds[0]);
    expect(findProducingRound(rounds, 5000)).toBe(rounds[0]);
  });

  it("回填窗口/30 天外的旧行不再命中更晚的 round", () => {
    // 回归：没有上界时旧行会显示保留窗口内最老一轮的速度。
    const rounds = [round(10_000, 2000, 3000), round(20_000, 2000, 3000)];
    expect(findProducingRound(rounds, 1000)).toBeUndefined();
  });

  it("自己的 round 缺失时不拿下一轮的窗口", () => {
    // 下一轮请求 25s 才开始；这条行在 1s 创建，不在窗口内。
    const rounds = [round(30_000, 1000, 4000)];
    expect(findProducingRound(rounds, 1000)).toBeUndefined();
  });

  it("跳过已完成得更早的 round，命中覆盖该时刻的下一轮", () => {
    const rounds = [round(9000, 1000, 1000), round(12_000, 1000, 2000)];
    expect(findProducingRound(rounds, 9500)).toBe(rounds[1]);
  });

  it("窗口未知（拿不到 TTFT/生成时长）的 round 不参与归因", () => {
    const rounds = [round(10_000, null, null), round(20_000, 1000, 1000)];
    expect(findProducingRound(rounds, 15_000)).toBeUndefined();
    expect(findProducingRound(rounds, 19_000)).toBe(rounds[1]);
  });
});

describe("formatSpeedLabels", () => {
  it("有 prefill/decode 时返回两个标签", () => {
    const labels = formatSpeedLabels(
      { tokensPerSecond: 88.6, prefillTokensPerSecond: 1200.4 },
      numberFormat,
    );
    expect(labels.decodeLabel).toBe("88.6");
    expect(labels.prefillLabel).toBe("1,200.4");
  });

  it("prefill 为 null（全缓存直出/TTFT=0）时只显示 decode", () => {
    const labels = formatSpeedLabels(
      { tokensPerSecond: 88.6, prefillTokensPerSecond: null },
      numberFormat,
    );
    expect(labels.decodeLabel).toBe("88.6");
    expect(labels.prefillLabel).toBe(null);
  });

  it("无匹配轮（undefined）时两个标签都为 null", () => {
    const labels = formatSpeedLabels(undefined, numberFormat);
    expect(labels.decodeLabel).toBe(null);
    expect(labels.prefillLabel).toBe(null);
  });
});

describe("shouldStartSessionDebugPolling", () => {
  it("sessionId 与 workspacePath 齐全才启动", () => {
    expect(shouldStartSessionDebugPolling({ sessionId: "s", workspacePath: "/w" })).toBe(true);
  });

  it("workspacePath 缺席（缺陷 ② 回归：调用点未传 props 时轮询恒不启动）", () => {
    expect(shouldStartSessionDebugPolling({ sessionId: "s", workspacePath: undefined })).toBe(
      false,
    );
  });

  it("sessionId 缺席不启动", () => {
    expect(shouldStartSessionDebugPolling({ sessionId: null, workspacePath: "/w" })).toBe(false);
  });
});
