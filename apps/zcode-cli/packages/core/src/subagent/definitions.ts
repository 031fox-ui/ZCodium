import { normalizeAgentProfiles, type AgentProfile } from "./profile.js";
import type { TraceContext } from "@zcode/contracts";

export interface AgentDefinitionsSnapshot {
  readonly activeAgents: readonly Readonly<AgentProfile>[];
  /**
   * 自定义修改「子代理并行数量」上限：同一父会话同时运行的子代理数。缺席/0 ⇒ 不限。
   * 与 activeAgents 同来源（Host 每轮快照），启动期回退到 runtimeConfig.subagents.maxParallel。
   */
  readonly maxParallel?: number;
}

/** 同步读取已发布的内存快照；加载、覆盖和移除由提供方负责。 */
export type GetAgentDefinitions = () => AgentDefinitionsSnapshot;

export type LoadAgentDefinitions = (input: {
  signal: AbortSignal;
  traceContext: TraceContext;
}) => Promise<AgentDefinitionsSnapshot>;

/** 新父上下文替换快照；加载失败由 turn 收尾，不能吞掉断连错误后继续请求模型。 */
export function createTurnAgentDefinitions(
  getInitial: GetAgentDefinitions,
  load?: LoadAgentDefinitions,
) {
  let snapshot: AgentDefinitionsSnapshot | undefined;
  return {
    get: (): AgentDefinitionsSnapshot => snapshot ?? getInitial(),
    async prepare(input: Parameters<LoadAgentDefinitions>[0]): Promise<void> {
      if (!load) return;
      const next = await load(input);
      input.signal.throwIfAborted();
      snapshot = structuredClone(next);
    },
  };
}

export function createAgentDefinitionsReader(
  profiles: readonly AgentProfile[],
  options: Parameters<typeof normalizeAgentProfiles>[1] = {},
  limits: { maxParallel?: number } = {},
): GetAgentDefinitions {
  const snapshot: AgentDefinitionsSnapshot = {
    activeAgents: normalizeAgentProfiles(profiles, options),
    ...(limits.maxParallel !== undefined && limits.maxParallel > 0
      ? { maxParallel: limits.maxParallel }
      : {}),
  };
  return () => snapshot;
}

// 子代理并行闸门（纯内存，无 IO）：限制同一父会话内同时运行的子代理数量。
//
// 语义（自定义修改「子代理并行数量」）：
// - 上限由 getter 每次 acquire 时读取（Host 每轮快照下发的 maxParallel）。因此改设置只影响
//   下一次启动的子代理，正在运行的不被中断（用户要求「正在运行的不动」）。
// - getter 返回 0 / undefined / 非正数 ⇒ 不限，保持既有行为。
// - FIFO：同轮多个 Agent 调用按到达顺序排队，大 fan-out 不会饿死后来的调用。
// - 等待可被父 turn / 工具取消（signal abort 时出队并 reject）。

export interface SubagentSeatGate {
  /** 取得一个运行席位；resolve 的释放函数必须且只需调用一次（幂等）。 */
  acquire(signal: AbortSignal): Promise<() => void>;
  /** 上限被上调后调用：唤醒可以继续的等待者。 */
  notifyLimitChanged(): void;
  /** 当前持有席位的数量（观测/测试用）。 */
  activeCount(): number;
}

interface SeatWaiter {
  readonly onAbort: () => void;
  readonly reject: (reason: unknown) => void;
  readonly resolve: (release: () => void) => void;
  readonly signal: AbortSignal;
}

export function createSubagentSeatGate(getLimit: () => number | undefined): SubagentSeatGate {
  let active = 0;
  const waiters: SeatWaiter[] = [];

  const effectiveLimit = (): number | undefined => {
    const limit = getLimit();
    if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) return undefined;
    return Math.floor(limit);
  };
  const hasFreeSeat = (): boolean => {
    const limit = effectiveLimit();
    return limit === undefined || active < limit;
  };
  const createRelease = (): (() => void) => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
      pump();
    };
  };
  function pump(): void {
    while (waiters.length > 0 && hasFreeSeat()) {
      const waiter = waiters.shift()!;
      waiter.signal.removeEventListener("abort", waiter.onAbort);
      active += 1;
      waiter.resolve(createRelease());
    }
  }

  return {
    acquire(signal: AbortSignal): Promise<() => void> {
      if (signal.aborted) return Promise.reject(signal.reason);
      if (waiters.length === 0 && hasFreeSeat()) {
        active += 1;
        return Promise.resolve(createRelease());
      }
      return new Promise<() => void>((resolve, reject) => {
        const waiter: SeatWaiter = {
          onAbort: () => {
            const index = waiters.indexOf(waiter);
            if (index >= 0) waiters.splice(index, 1);
            reject(signal.reason);
          },
          reject,
          resolve,
          signal,
        };
        waiters.push(waiter);
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      });
    },
    notifyLimitChanged: pump,
    activeCount: () => active,
  };
}
