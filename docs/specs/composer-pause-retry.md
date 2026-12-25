# 输入框暂停/继续与请求错误重试

## 背景

会话运行时，用户需要在不取消当前轮次的前提下观察过程并插入补充提示词；模型请求中断/失败后，用户需要原地重试，而不必重新输入原问题。两项能力都在输入框右下角提供，并分别由「自定义修改」中的开关控制（默认开启）。

## 产品规则

### 请求中断重试（`composerRetryButtonEnabled`，默认 true）

- 仅当当前会话处于请求中断/失败态（`control.phase === "error"` 或 `control.lastError !== null`，且当前不可停止）时，在输入框右下角发送按钮旁显示「重试」按钮。
- 点击重试是继续当前请求，不是重发用户消息：服务端只在当前 canonical 历史（含失败前已提交的 assistant / tool 消息）上原样重发上一模型请求，不执行 rewind、不截断对话、不重复写入或展示上一条用户输入。
- 重发轮不新增任何用户消息（可见或 model-only 合成输入都不写）；`TurnStarted` 用 model-only 只让投影从 error 回到 running，不生成 userInput 行。失败前已提交的工具结果、文件改动与上下文原样保留。
- provider 请求与失败请求逐条一致：前缀缓存可命中、消息块顺序不变。`output_style` 等非幂等 per-turn 注入在重发轮按「最近一条同源附件正文相同则跳过」去重，连续重试不会累积重复附件。
- 重试后如果再次失败，按钮重新出现，可再次点击；连续多次重试同样走同一条 `retryLastTurn` 命令，每次都从同一份 canonical 历史重发。
- 重试是 CAS 命令（携带 `baseRevision`/`baseLogEpoch`）；点击期间按钮进入 pending 禁用态，失败 ACK 不吞掉按钮。
- 运行中、正常完成、草稿态不显示该按钮。关闭开关后不渲染该按钮，协议命令仍保留。

### 会话暂停/继续（`sessionPauseButtonEnabled`，默认 true）

- 会话活跃（`control.canStop`）且当前是可暂停的常规 turn 时，输入框右下角显示「暂停」按钮；暂停后同一位置按钮变为「继续」。`compact` / `goalVerifier` active work 期间不显示暂停按钮（它们不经过常规循环暂停门）。
- guide 在不可 steer / 终态 / rewind 时的回退与收口见 [guide-fallback-lifecycle.md](guide-fallback-lifecycle.md)；暂停期间发送的 guide 同样遵守回退规则。
- 点击暂停只写入当前 active turn 的暂停请求并发出 `TurnPausedChanged { paused: true }` 事件；当前模型步骤（含工具调用）继续跑完，在下一步模型请求开始前的循环边界挂起，不进入下一步。
- 挂起期间不产生 `TurnComplete`/`TurnStarted`，active turn 的 `steerable` 保持为 true，轮次、耗时与上下文连续，不切换 product turn。
- 暂停期间仍可输入提示词并发送：
  - 发送强制使用 `requestedDelivery: "guide"` 作为插话；
  - 只有 `sendText` 返回 accepted（插话已被接受）后才发送 `setTurnPaused { paused: false }` 恢复；
  - 发送被拒绝/失败时保持暂停并保留草稿；
  - 恢复后循环边界先 drain 该 guide，再发起下一次模型请求。
- 暂停期间不输入内容、直接点击「继续」：只发送 `setTurnPaused { paused: false }`，清掉暂停标志并唤醒等待门，会话像从未暂停一样继续。
- 用户 Stop/abort 必须唤醒暂停等待并走正常取消收口；下一轮 TurnStarted / TurnComplete / TurnError 都会清空暂停状态。
- 暂停状态只存在于当前 active turn 与实时投影：`TurnPausedChanged` 是瞬态事件，冷恢复 replay 忽略它，不把历史会话标成暂停。

## 状态所有者与事件顺序

```
UI Composer (SessionPane 注入 props)
        │ setTurnPaused { paused: true }
        ▼
V4 CommandInbox ──► native session-flow handler ──► app.setTurnPaused
        │                                              │
        │                                              ▼
        │                              Core runtime activeTurn.paused = true
        │                              append TurnPausedChanged(paused=true)
        │                                              │
        │                                              ▼
        │                              V4 ProductProjection control.turnPaused = true
        │
        │ 模型当前步骤 / 工具批次继续完成
        │
        ▼
runRegularTurnLoop 边界: waitWhileTurnPaused()
        │  （暂停期间 UI 发送提示词）
        │ sendText(requestedDelivery=guide) ──► admitPrompt → steerTurn(pendingInputs)
        │ sendText ACK accepted 后 UI 发送 setTurnPaused { paused: false }
        ▼
activeTurn.paused = false → append TurnPausedChanged(paused=false) → 唤醒等待门
        ▼
drainInlineGuideForNextRequest() 消费插话 → 构建下一次模型请求
```

重试链路：

```
UI 重试按钮（control.phase=error / lastError，且非 running）
        │ retryLastTurn {} (CAS)
        ▼
native fork-edit-retry handler
        │ host.resolveLatestRetryTarget(sessionId)
        │   → ProductProjection 只校验最新 turnHeader 为 failed，不解析/重发 user row
        ▼
app.retryInterruptedRequest
        │ → Core runtime.retryInterruptedRequest()
        │   executeTurn("", { skipInputRecord: true, assistantParentMessageId,
        │                      reuseCommittedRequest: true, inputVisibility: "model-only" })
        ▼
沿用当前 canonical 消息历史原样重发上一模型请求（零新增用户消息）
```

重发轮的身份取舍：

- 失败轮已经终态收口，重发是一个新的 model-only turn：`TurnStarted.messageId` 用新 id 建立独立重试轮，assistant / tool 行的 parent 指回失败轮的真实触发消息。
- 因为没有持久 user 消息作为轮起点，冷恢复的 transcript hydration 会把重发轮 assistant 并入上一个用户轮：内容不丢，仅轮分组与 footer 汇总和 live 不同。这是「零隐藏消息」的代价；不采用持久 model-only carrier，避免冷恢复把它重新注入模型历史。
- 上下文压缩仍按阈值执行：未达阈值时重发请求与失败轮逐条一致；达到阈值时以压缩后的历史重发（从上下文超限错误恢复所必需），此时缓存会在压缩点之后失效。

## 接口与所有权

- `packages/shared/src/zcode-protocol-v4/command.ts`：新增 `retryLastTurn: {}`（CAS 集合）与 `setTurnPaused: { paused: boolean }`（非 CAS，运行流中可直接裁决）。
- `packages/shared/src/zcode-protocol-v4/snapshot.ts`：`SessionControl` 增加可选 `turnPaused?: boolean`（实时派生，客户端缺省按 false）。
- `apps/zcode-cli/packages/contracts/src/events/session.events.ts`：新增 `TurnPausedChanged: "turn_paused_changed"` 及 `{ paused: boolean }` payload。
- `apps/zcode-cli/packages/core/src/runtime/methods/steering.ts`：`setTurnPaused` 唯一写入 `activeTurn.paused` 并 append 事件；resume 时唤醒等待者。`types.ts` 的 `ActiveTurnSteeringState` 持有 `paused` 与等待门。
- `apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts`：循环边界 `waitWhileTurnPaused`；恢复后 `drainInlineGuideForNextRequest`。当前步骤完成后才挂起，不打断模型流或工具。
- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/product-projection.ts`：消费 `TurnPausedChanged` 更新 `control.turnPaused`；TurnStarted/Complete/Error 清空；冷恢复忽略；新增 `resolveLatestRetryTarget()`。
- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-flow.ts`：`setTurnPaused` handler → `app.setTurnPaused`。
- `apps/zcode-cli/packages/core/src/runtime/methods/turn.ts`：新增 `retryInterruptedRequest`；解析失败轮触发消息作为 assistant parent，`skipInputRecord + reuseCommittedRequest` 原样重发，零新增用户消息。
- `apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts`：`reuseCommittedRequest` 轮跳过重复的 `output_style` 公告，保证重试请求与失败请求逐条一致。
- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/fork-edit-retry.ts`：`retryLastTurn` handler 只校验错误态，调用 app 的原样重发入口；不复用 retryTurn 的 rewind/重发原语。
- `apps/zcode-cli/packages/bootstrap/src/app/{input-facade,types}.ts`：`retryInterruptedRequest` 委托 Core 新入口；不写任何用户消息、不注入续跑指令。
- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/product-projection.ts`：`resolveLatestRetryTarget` 只要求最新 turnHeader 为 failed，不依赖 realUser canonical editTarget。
- `packages/ui/src/v4/{SessionPane,ConversationComposer}.tsx`：读取 `useSettings()`；按钮、暂停发送 guide + 恢复顺序、重试调用。
- `packages/ui/src/settings/AgentBehaviorSection.tsx` + `packages/ui/src/SettingsPage.tsx` + shared settings schema/protocol/i18n/test-ids：两个默认开启的「自定义修改」开关。

## 验收

- 模型请求出错后，输入框右下角出现重试按钮；点击后发出 `retryLastTurn` 并在当前历史原样重发模型请求，不重发也不新增任何用户消息、不截断对话、不丢已完成工具结果；连续失败可再次点击。
- 重发轮不产生 userInput 行；失败轮之前已经提交的 assistant / tool 消息仍进入下一次 provider request；连续重试的请求与首次失败请求逐条一致（含 `output_style` 不重复），前缀缓存与消息块顺序不变。
- 会话运行中右下角出现暂停按钮；点击后当前步骤/工具结束即挂起，界面显示「继续」，不再发起下一次模型请求，且会话未结束、计时连续。
- 暂停中发送提示词：先以 guide 插话且 ACK accepted，再自动恢复；恢复后的下一次请求包含该提示词。
- 暂停中不输入内容点继续：恢复后续跑，无多余事件/轮次切换。
- 两个开关默认开启；关闭后对应按钮不显示；设置页「自定义修改」可切换并持久化。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与新增/相关单测通过。
