// 子代理并行闸门单测：FIFO 排队、上限上调唤醒、取消出队与幂等释放。
import { describe, expect, it } from "vitest";
import { createSubagentSeatGate } from "../src/subagent/definitions.js";

const never = new AbortController().signal;

describe("subagent seat gate", () => {
  it("不限（0/undefined）时全部立即放行", async () => {
    const gate = createSubagentSeatGate(() => undefined);
    const first = await gate.acquire(never);
    const second = await gate.acquire(never);
    expect(gate.activeCount()).toBe(2);
    first();
    second();
    expect(gate.activeCount()).toBe(0);

    const zero = createSubagentSeatGate(() => 0);
    await zero.acquire(never);
    expect(zero.activeCount()).toBe(1);
  });

  it("超限时按 FIFO 排队，释放一个放行一个", async () => {
    const gate = createSubagentSeatGate(() => 1);
    const releaseFirst = await gate.acquire(never);
    const order: string[] = [];
    const second = gate.acquire(never).then((release) => {
      order.push("second");
      return release;
    });
    const third = gate.acquire(never).then((release) => {
      order.push("third");
      return release;
    });
    expect(gate.activeCount()).toBe(1);
    expect(order).toEqual([]);

    releaseFirst();
    const releaseSecond = await second;
    expect(order).toEqual(["second"]);
    expect(gate.activeCount()).toBe(1);

    releaseSecond();
    const releaseThird = await third;
    expect(order).toEqual(["second", "third"]);
    expect(gate.activeCount()).toBe(1);
    releaseThird();
    expect(gate.activeCount()).toBe(0);
  });

  it("上限上调后唤醒等待者，无需释放已有席位", async () => {
    let limit = 1;
    const gate = createSubagentSeatGate(() => limit);
    const releaseFirst = await gate.acquire(never);
    const second = gate.acquire(never);
    expect(gate.activeCount()).toBe(1);

    limit = 2;
    gate.notifyLimitChanged();
    const releaseSecond = await second;
    expect(gate.activeCount()).toBe(2);
    releaseFirst();
    releaseSecond();
    expect(gate.activeCount()).toBe(0);
  });

  it("等待中取消：出队并 reject，不占席位", async () => {
    const gate = createSubagentSeatGate(() => 1);
    const releaseFirst = await gate.acquire(never);
    const controller = new AbortController();
    const queued = gate.acquire(controller.signal);
    const reason = new Error("stop");
    controller.abort(reason);
    await expect(queued).rejects.toBe(reason);
    expect(gate.activeCount()).toBe(1);

    // 取消的等待者不占名额：释放后新请求可以立即取得席位。
    releaseFirst();
    const releaseRetry = await gate.acquire(never);
    expect(gate.activeCount()).toBe(1);
    releaseRetry();
    expect(gate.activeCount()).toBe(0);
  });

  it("已取消的 signal 直接拒绝；重复释放幂等", async () => {
    const gate = createSubagentSeatGate(() => 2);
    const controller = new AbortController();
    controller.abort(new Error("already aborted"));
    await expect(gate.acquire(controller.signal)).rejects.toThrow("already aborted");

    const release = await gate.acquire(never);
    expect(gate.activeCount()).toBe(1);
    release();
    release();
    expect(gate.activeCount()).toBe(0);
  });
});
