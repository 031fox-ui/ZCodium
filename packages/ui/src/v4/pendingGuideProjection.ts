import type { QueueItem, QueueState } from "@zcode/shared/zcode-protocol-v4";

export interface PendingGuideQueueProjection {
  pendingGuides: readonly QueueItem[];
  visibleQueue: QueueState;
}

/**
 * CLI 用同一份 queue fact 可靠承载 guide 与 future queue；旧 UI 直接渲染
 * queue.items，导致等待 model-step 注入的 guide 被误画成下一轮消息。这里只按权威
 * admitted delivery 分流展示，不复制、不改写 accepted input 状态。
 */
export function projectPendingGuideQueue(
  queue: QueueState,
  options?: { surfaceGuidesAsQueue?: boolean },
): PendingGuideQueueProjection {
  // 非可 steer 的常规 turn 期间（error/held/completed/compact 等）不存在可消费 guide 的
  // 当前轮；继续把 admitted=guide 项藏在待引导列表会让它失去继续/删除入口。
  if (options?.surfaceGuidesAsQueue === true) {
    return { pendingGuides: [], visibleQueue: queue };
  }
  const pendingGuides: QueueItem[] = [];
  const visibleItems: QueueItem[] = [];
  for (const item of queue.items) {
    if (item.delivery.admitted === "guide") {
      pendingGuides.push(item);
    } else {
      visibleItems.push(item);
    }
  }
  return {
    pendingGuides,
    visibleQueue:
      visibleItems.length === queue.items.length ? queue : { ...queue, items: visibleItems },
  };
}
