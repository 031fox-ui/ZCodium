import { describe, expect, it, vi } from "vitest";
import { SessionEventType, type SessionEvent } from "@zcode/contracts";
import { sessionDebugSnapshotSchema } from "@zcode/shared";
import {
  observeSessionDebug,
  readSessionDebug,
  querySessionDebug,
} from "../src/zcode-protocol/session-debug.js";
import { onSessionEvent } from "../src/zcode-protocol/server-operations.js";

const record = () => ({ app: { sessionId: "session-1" } });
function event(id: number, overrides: Record<string, unknown> = {}): SessionEvent {
  return {
    id: `event-${id}`,
    sessionId: "session-1",
    traceId: "trace-1",
    turnId: "turn-1",
    sequenceNumber: id,
    timestamp: new Date(10_000),
    type: SessionEventType.ModelNetworkStatus,
    payload: {
      type: "model_request_completed",
      requestId: `request-${id}`,
      querySource: "main_turn",
      providerId: "provider",
      modelId: "model",
      transport: "sse",
      attempt: 1,
      maxAttempts: 3,
      timestamp: new Date(10_000).toISOString(),
      durationMs: 5000,
      timeToFirstContentMs: 2000,
      usage: { inputTokens: 1000, outputTokens: 120, cacheReadTokens: 800, reasoningTokens: 20 },
      requestHeaders: { authorization: "[redacted]" },
      responseHeaders: { "x-request-id": "upstream" },
      ...overrides,
    },
  } as SessionEvent;
}

describe("session debug observation", () => {
  it("collects without a legacy chat subscription and reads provider request TPS", () => {
    const target = record();
    onSessionEvent(
      { v4Gateway: { ingest: vi.fn() } } as never,
      target as never,
      event(1, { responseBody: "debug-body-must-not-be-forwarded" }),
    );
    const snapshot = sessionDebugSnapshotSchema.parse(readSessionDebug(target));
    expect(snapshot.rounds[0]).toMatchObject({
      tokensPerSecond: 40,
      generationDurationMs: 3000,
      usage: { outputTokens: 120, reasoningTokens: 20 },
    });
    expect(snapshot.cache).toMatchObject({
      hitRateRequestCount: 1,
      totalInputTokens: 1000,
      totalCacheReadTokens: 800,
      hitRate: 0.8,
    });
    expect(snapshot.networkEntries[0]?.requestHeaders.authorization).toBe("[redacted]");
    expect(JSON.stringify(snapshot)).not.toContain("responseBody");
    expect(JSON.stringify(snapshot)).not.toContain("debug-body-must-not-be-forwarded");
  });

  it("deduplicates physical completions, excludes sidecars/failed attempts and isolates sessions", () => {
    const target = record();
    observeSessionDebug(target, event(1));
    observeSessionDebug(target, event(1));
    observeSessionDebug(target, event(2, { requestId: "request-1" }));
    observeSessionDebug(target, event(3, { querySource: "session_title" }));
    observeSessionDebug(
      target,
      event(4, { type: "model_request_failed", reason: "timeout", retryable: true }),
    );
    expect(readSessionDebug(target).rounds).toHaveLength(1);
    expect(readSessionDebug(target).cache?.hitRateRequestCount).toBe(1);
    expect(readSessionDebug(record()).rounds).toHaveLength(0);
    const child = { ...event(5), sessionId: "child" } as SessionEvent;
    observeSessionDebug(target, child);
    expect(readSessionDebug(target).rounds).toHaveLength(1);
  });

  it.each([undefined, 5000, 6000, Number.NaN])(
    "does not invent TPS for invalid first content time %s",
    (first) => {
      const target = record();
      observeSessionDebug(target, event(1, { timeToFirstContentMs: first }));
      expect(readSessionDebug(target).rounds[0]?.tokensPerSecond).toBeNull();
    },
  );

  it("querying cannot resume a cold session or alter activity", async () => {
    const target = { ...record(), updatedAt: 123 };
    const context = { sessions: new Map([["session-1", target]]), deps: {} };
    expect((await querySessionDebug(context as never, { sessionId: "session-1" })).rounds).toEqual(
      [],
    );
    expect(target.updatedAt).toBe(123);
    await expect(querySessionDebug(context as never, { sessionId: "cold" })).rejects.toThrow(
      "Session is not active",
    );
    expect(context.sessions.size).toBe(1);
  });

  it("backfills empty in-memory rounds from persisted main_turn usage exactly once", async () => {
    const target = record();
    const listSessionModelUsage = vi.fn(async () => [
      // 仓储按 started_at 倒序返回；回填后观察列表按时间正序。
      {
        id: "usage-2",
        logicalRequestId: "request-2",
        status: "completed",
        startedAt: 2000,
        completedAt: 9000,
        durationMs: 5000,
        timeToFirstTokenMs: 2000,
        inputTokens: 1000,
        outputTokens: 120,
        reasoningTokens: 20,
        cacheReadInputTokens: 800,
        computedTotalTokens: 1120,
      },
      {
        id: "usage-1",
        logicalRequestId: "request-1",
        status: "completed",
        startedAt: 1000,
        completedAt: 5000,
        durationMs: 4000,
        timeToFirstTokenMs: 1000,
        inputTokens: 500,
        outputTokens: 60,
      },
    ]);
    const context = {
      sessions: new Map([["session-1", target]]),
      deps: { sessionStore: { listSessionModelUsage } },
    };

    const snapshot = sessionDebugSnapshotSchema.parse(
      await querySessionDebug(context as never, { sessionId: "session-1" }),
    );

    expect(listSessionModelUsage).toHaveBeenCalledWith({
      sessionID: "session-1",
      querySource: "main_turn",
      limit: 200,
    });
    expect(snapshot.rounds).toHaveLength(2);
    expect(snapshot.rounds[0]).toMatchObject({
      eventKey: "usage:usage-1",
      requestId: "request-1",
      requestIndex: 1,
      recordedAt: 5000,
      generationDurationMs: 3000,
      tokensPerSecond: 20,
      prefillDurationMs: 1000,
      prefillTokensPerSecond: 500,
      hitRate: null,
      usage: { inputTokens: 500, outputTokens: 60, totalTokens: 560 },
    });
    expect(snapshot.rounds[1]).toMatchObject({
      eventKey: "usage:usage-2",
      requestIndex: 2,
      recordedAt: 9000,
      generationDurationMs: 3000,
      tokensPerSecond: 40,
      prefillTokensPerSecond: 500,
      hitRate: 0.8,
      usage: {
        inputTokens: 1000,
        outputTokens: 120,
        totalTokens: 1120,
        reasoningTokens: 20,
        cachedInputTokens: 800,
      },
    });

    // 已有回填结果后使用内存观察，不再逐秒读库。
    await querySessionDebug(context as never, { sessionId: "session-1" });
    expect(listSessionModelUsage).toHaveBeenCalledTimes(1);
  });

  it("does not backfill when the process already observed live rounds", async () => {
    const target = record();
    observeSessionDebug(target, event(1));
    const listSessionModelUsage = vi.fn(async () => []);
    const context = {
      sessions: new Map([["session-1", target]]),
      deps: { sessionStore: { listSessionModelUsage } },
    };

    const snapshot = await querySessionDebug(context as never, { sessionId: "session-1" });

    expect(snapshot.rounds).toHaveLength(1);
    expect(listSessionModelUsage).not.toHaveBeenCalled();
  });

  it("keeps live rounds that arrive while the backfill read is in flight", async () => {
    const target = record();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const listSessionModelUsage = vi.fn(async () => {
      await gate;
      return [
        {
          id: "usage-old",
          logicalRequestId: "request-old",
          status: "completed",
          startedAt: 1000,
          completedAt: 5000,
          durationMs: 4000,
          timeToFirstTokenMs: 1000,
          inputTokens: 500,
          outputTokens: 60,
        },
      ];
    });
    const context = {
      sessions: new Map([["session-1", target]]),
      deps: { sessionStore: { listSessionModelUsage } },
    };

    const pending = querySessionDebug(context as never, { sessionId: "session-1" });
    // 回填 await 期间实时事件已落进同一观察：合并时不能丢，也不能重复。
    observeSessionDebug(target, event(1));
    release();
    const snapshot = await pending;

    expect(snapshot.rounds.map((round) => round.eventKey)).toEqual([
      "usage:usage-old",
      "event-1",
    ]);
    expect(snapshot.rounds.map((round) => round.requestIndex)).toEqual([1, 2]);
    expect(snapshot.rounds[1]?.tokensPerSecond).toBe(40);
  });

  it("degrades to live-only data without a usage reader or when the read fails", async () => {
    const missingContext = { sessions: new Map([["session-1", record()]]), deps: {} };
    expect(
      (await querySessionDebug(missingContext as never, { sessionId: "session-1" })).rounds,
    ).toEqual([]);

    const failingContext = {
      sessions: new Map([["session-2", { app: { sessionId: "session-2" } }]]),
      deps: {
        sessionStore: {
          listSessionModelUsage: vi.fn(async () => {
            throw new Error("db down");
          }),
        },
      },
    };
    expect(
      (await querySessionDebug(failingContext as never, { sessionId: "session-2" })).rounds,
    ).toEqual([]);
  });

  it("keeps zero output but never adds reasoning to the TPS numerator", () => {
    const target = record();
    observeSessionDebug(target, event(1, { usage: { outputTokens: 0, reasoningTokens: 100 } }));
    expect(readSessionDebug(target).rounds[0]?.tokensPerSecond).toBe(0);
    observeSessionDebug(target, event(2, { usage: {} }));
    expect(readSessionDebug(target).rounds[1]?.tokensPerSecond).toBeNull();
  });

  it("keeps bounded rows while preserving the observation aggregate", () => {
    const target = record();
    for (let i = 1; i <= 250; i++) observeSessionDebug(target, event(i));
    expect(readSessionDebug(target).rounds).toHaveLength(200);
    expect(readSessionDebug(target).networkEntries).toHaveLength(100);
    expect(readSessionDebug(target).cache?.hitRateRequestCount).toBe(250);
    expect(readSessionDebug(target).rounds[0]?.requestIndex).toBe(51);
  });
});
