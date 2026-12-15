// auto-update 连续失败后的指数退避策略，抽成无 Electron 依赖的纯模块，便于单测钉住阶梯与封顶。
const AUTO_UPDATE_POLL_INTERVAL_MS = 15 * 60 * 1000;
const AUTO_UPDATE_BACKOFF_MAX_STEPS = 2;
const AUTO_UPDATE_BACKOFF_MAX_DELAY_MS = AUTO_UPDATE_POLL_INTERVAL_MS * 4;

// Bug 原因：更新源短暂不可用时，固定 15 分钟轮询会持续以 error 级刷屏，且反复冲击更新源。
// 连续失败后按指数退避拉长轮询间隔（15→30→60 分钟封顶），成功即复位。
export function resolveAutoUpdateBackoffDelayMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0;
  // 首次失败退到 30 分钟、第二次 60 分钟、之后封顶 60 分钟。
  const steps = Math.min(consecutiveFailures, AUTO_UPDATE_BACKOFF_MAX_STEPS);
  return Math.min(AUTO_UPDATE_POLL_INTERVAL_MS * 2 ** steps, AUTO_UPDATE_BACKOFF_MAX_DELAY_MS);
}
