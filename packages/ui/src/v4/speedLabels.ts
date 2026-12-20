import type { SessionDebugSnapshot } from "@zcode/shared";

// 只依赖标签计算实际读取的两个字段：逻辑测试可直接构造字面量，
// 组件传入完整轮次对象亦天然兼容。
type ProducingRound = Pick<
  SessionDebugSnapshot["rounds"][number],
  "tokensPerSecond" | "prefillTokensPerSecond"
>;

// 归因只读取请求完成时刻与请求总耗时（prefill + generation）。
type AttributableRound = Pick<
  SessionDebugSnapshot["rounds"][number],
  "recordedAt" | "prefillDurationMs" | "generationDurationMs"
>;

/**
 * 归因守卫：行创建时间必须落在该模型请求的运行窗口内。
 * round 的 prefillDurationMs（TTFT）加 generationDurationMs 正好等于请求总耗时，
 * 由完成时刻倒推请求开始；窗口外的 round 属于更晚的轮次，不能再被旧行命中。
 * 历史上 `recordedAt >= createdAt` 没有上界：回填只覆盖最近 200 轮/30 天时，
 * 窗口外的旧行会错误显示最老一轮的速度。窗口未知的 round 不参与归因（无速度可展示）。
 */
export function findProducingRound<T extends AttributableRound>(
  rounds: readonly T[],
  createdAt: number,
): T | undefined {
  return rounds.find((round) => {
    if (round.recordedAt < createdAt) return false;
    const prefillDurationMs = round.prefillDurationMs;
    const generationDurationMs = round.generationDurationMs;
    if (
      prefillDurationMs === null ||
      prefillDurationMs === undefined ||
      generationDurationMs === null ||
      generationDurationMs === undefined
    ) {
      return false;
    }
    return createdAt >= round.recordedAt - (prefillDurationMs + generationDurationMs);
  });
}

export interface SpeedLabels {
  /** decode 吞吐（tokens/s）；无数据时 null（不渲染节点）。 */
  decodeLabel: string | null;
  /** prefill 吞吐（tokens/s）；TTFT=0（全缓存直出或未知）时 null——只显示 ↓ 是预期行为。 */
  prefillLabel: string | null;
}

export function formatSpeedLabels(
  round: ProducingRound | undefined,
  numberFormat: Intl.NumberFormat,
): SpeedLabels {
  const decodeLabel =
    round?.tokensPerSecond === null || round?.tokensPerSecond === undefined
      ? null
      : numberFormat.format(round.tokensPerSecond);
  const prefillLabel =
    round?.prefillTokensPerSecond === null || round?.prefillTokensPerSecond === undefined
      ? null
      : numberFormat.format(round.prefillTokensPerSecond);
  return { decodeLabel, prefillLabel };
}

/**
 * 轮询启动守卫（缺陷 ② 的回归面）：taskId 或 workspacePath 任一缺席即不启动——
 * 调用点未传 workspacePath 曾导致轮询恒不启动、速度展示从未生效（上游 PR #40 review 同源发现）。
 */
export function shouldStartSessionDebugPolling(params: {
  sessionId: string | null | undefined;
  workspacePath: string | null | undefined;
}): boolean {
  return Boolean(params.sessionId) && Boolean(params.workspacePath);
}
