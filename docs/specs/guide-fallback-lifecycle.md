# 插话（guide）回退与收尾

## 背景

`guide` 是插话投递语义，不是独立的队列或 turn。它必须先被当前 active turn 接纳；一旦当前
active work 不可 steer，或 active turn 以任何终态结束，尚未消费的 guide 不能继续以
`delivery=guide` 悬挂在队列/投影中。此前存在两条导致永久等待的链路：

1. `/compact` 等不可 steer active work 期间发送显式 guide，被写成 deferred
   `delivery=guide` 队列项；压缩结束没有 guide 收尾，UI 又按 `admitted=guide` 将其从
   队列面板隐藏，用户只看到永久“等待引导当前任务…”。
2. 正常请求运行中发送 guide 后模型请求出错（`TurnError`）：只有 `TurnCancelled` 会把
   pending guide 回退 queue，`TurnError` 直接清理 activeTurn 内存态；随后编辑/重试
   rewind 也不处理该项，新 turn 的 `pendingInputs` 为空，autoDrain 仍关闭，消息永久卡住。

产品状态空间与协议声明已规定：guide ineligible/compact/verifier 必须回退 CLI queue，
turn 终态后未消费 guide 也必须原地回退 queue。本 spec 记录实现必须维持的不变量与修复边界。
2026-12-25 起 guide 支持携带附件；旧记录中的 `guide.attachmentsUnsupported` 只作为历史兼容
读取，不再由新准入产生。

## 产品规则

### 0. 附件 guide 内联准入

- 常规 active turn 可 steer 且请求为 guide 时，带附件（含附件-only）与纯文本走同一
  `activeTurn.pendingInputs` 引导车道；不再因附件回退 queue。
- `attachments` 与 `intent.attachmentRefs` 同时随 pending input 保留。模型执行边界必须通过
  与普通用户输入相同的 `resolveTurnAttachments` 解析附件、写入持久 user message 的 file
  parts、在投影中生成带附件的 guided user row，并让同一 active turn 的下一次 provider
  request 收到附件内容。
- 附件-only guide 允许正文为空；`hasSteerInput` 必须接受附件-only 输入，drain 后正文与
  附件内容都进入下一 provider request。
- active turn 不可 steer、终态或 rewind 导致回退 queue 时，原文、附件、IDs 与 admission
  顺序仍须原样保留。
- 接口所有权：`packages/core/src/runtime/methods/prompt-admission.ts` 把附件透传给
  `steerTurn`；`steering.ts` 的 `steerTurn` / `drainPendingInput` 是唯一 pending 附件所有者；
  `packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-flow.ts` 与
  `zcode-protocol/v4-bridge.ts` 不预判附件回退。

### 1. 准入时不可 steer 的 guide 回退

- `admitPrompt` 在 busy 且无法 `steerTurn`（`activeTurn` 不存在或
  `activeTurn.steerable=false`）时，将显式 guide 请求按普通 `queue` 准入，而不是写成
  deferred guide。
- 保留同一 intent 的原文、附件、`sourceCommandId`、`queueItemId`、`clientId`、
  `admissionSeq`、`admittedAt`、ModelSelection/Mode 等字段；只把
  `admittedDelivery` 改为 `queue` 并记录 `fallbackReasonCode`：
  - active turn 不可 steer：`guide.turnNotSteerable`。
  - busy 但无 active turn：`guide.noActiveTurn`。
- 该输入直接进入普通 queue 投影（`delivery.admitted=queue`、`steer.state=fellBack`），
  不进入 `activeTurn.pendingInputs`，因此不会被 `firstInlineGuideIndex` 误认为可消费。
- compact 成功后由外层 autoDrain 正常提升；compact 失败/Stop 后进入 held queue，可在队列
  面板恢复或删除。

### 2. Turn 终态的 guide 收口

- 常规 turn 正常完成、取消或出错时，`activeTurn.pendingInputs` 中尚未消费的 guide 必须
  通过 `TurnSteerDeliveryChanged` 原地回退为 `queue`，保留同一 intent/IDs/FIFO，并设置
  fallbackReasonCode：
  - 无 tool batch 正常终态：`guide.noToolBoundary`（已有行为）。
  - Stop/取消/重写打断：`guide.turnInterrupted`（已有行为）。
  - `TurnError`：`guide.turnFailed`。
- 取消/出错终态与 compact 终态还会按事件投影收口仍标记为 guide 的 deferred/遗留项（历史
  或异常路径可能产生），不依赖它们是否存在于 `activeTurn.pendingInputs`；新准入已不再产生
  deferred guide，因此这条是兼容与防御性收口。
- 错误路径禁止用 `TurnSteerDiscarded` 丢弃已 accepted 的输入；`TurnError` 后队列保持
  `autoDrain=false`、`pauseReason="error"`，由用户显式继续恢复 FIFO。运行时的
  `queueAutoDrain` 与 `queueExternalDrainActive` 必须与投影事实同步，即使 activeTurn 已
  不存在，只要仍有 pending 输入就不得自动消费。
- `/compact` 终态同样执行上述投影级 guide 收口（成功 `guide.noToolBoundary`，失败
  `guide.turnFailed`，取消 `guide.turnInterrupted`）。

### 3. rewind / edit / retry 与队列

- edit/retry 先 preempt 当前 active work 再提交 branch cut；preempt 的取消终态已按规则 2
  把 pending guide 回退普通 queue。
- rewind 不清空普通 queue（既有规则）；如果事件投影中仍残留标记为 guide 的记录（旧版本
  遗留或非标准调用），rewind 在发出 `RewindTriggered` 前将同一 intent 原地回退为普通
  queue，不丢弃、不改变 ID/顺序。重试后的新 turn 不会把该消息重新当作旧 turn 的 inline
  guide。

### 4. UI 展示与暂停边界

- 只有存在可 steer 的常规 active turn（`phase=running/prewarming`、`canStop`，且
  `activeWorks` 不含 `compact`/`goalVerifier`）时，才把 `delivery.admitted=guide` 的项从
  普通队列面板分流到时间线待引导列表。
- 处于 error/held/completed 或 compact 等非可 steer 状态时，guide 项回到普通队列面板，
  用户可继续、删除或立即发送，不能永久隐藏。
- 暂停按钮只在常规 turn 上显示；`compact`/`goalVerifier` active work 期间不渲染暂停按钮，
  避免写入不会被读取的暂停门或迫使插话落入不可 steer 路径。

### 5. 准入账本

- v4-bridge 的 `resolveInputCommandForAdmission` 对 `sendText`/`sendGoalCommand` 读取并
  保留 `payload.requestedDelivery`，使准入前 `session_input` 记录的 requested 与用户请求
  一致。
- `TurnSteerQueued` / `TurnSteerDeliveryChanged` 事件仍以真实 admission/fallback 结果
  幂等更新同一账本记录（kind/delivery/intent/reason），最终以 Core 事件为准。

## 状态所有者与事件顺序

```text
UI sendText(requestedDelivery=guide)
  → app.admitPrompt
      ├─ activeTurn.steerable → steerTurn（含 attachments）→ activeTurn.pendingInputs
      └─ 不可 steer → enqueueDeferredInput(delivery=queue, intent.admitted=queue, fallbackReason)
            → append TurnSteerQueued(delivery=queue)
            → Core 事件账本/ProductProjection 更新同一项

activeTurn 终态 (TurnComplete/TurnCancelled/TurnError/Compact*)
  → fallbackPendingGuidesToQueue(activeTurn)           ┐
  → fallbackProjectedPendingGuidesToQueue(projection)  ├─ 幂等：只剩 admitted=guide 的项
  → append TurnSteerDeliveryChanged(admitted=queue)    ┘
  → append 终态事件（错误路径随后关闭 autoDrain）

edit/retry rewind
  → preempt → 取消终态按上表回退 guide
  → rewindConversationToMessage → 对残留 guide 再执行投影级回退
  → append RewindTriggered（只截断 transcript rows，不清理普通 queue）
```

## 接口与所有权

- `apps/zcode-cli/packages/core/src/runtime/methods/prompt-admission.ts`：可 steer 的附件
  guide 透传 attachments 给 `steerTurn`；不可 steer 的 busy guide 直接按 queue 准入并写入
  回退原因；不再生成 deferred guide。
- `apps/zcode-cli/packages/core/src/runtime/methods/steering.ts`：`steerTurn` /
  `drainPendingInput` 继续独占 pending 附件消费；`fallbackPendingGuidesToQueue` 扩展失败原因；新增
  `fallbackProjectedPendingGuidesToQueue` 按事件投影幂等回退遗留 guide；事件均由 Core 独占
  写入。
- `apps/zcode-cli/packages/core/src/runtime/methods/{turn,compact,rewind-message}.ts`：在终态/
  重写边界调用回退收口；`turn.ts` 同步运行时机与投影的 autoDrain 事实。
- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/v4-bridge.ts`：准入命令解析保留
  `requestedDelivery`。
- `packages/ui/src/v4/{pendingGuideProjection,SessionPane,ConversationComposer}.tsx`：仅在
  可 steer 常规 turn 隐藏待引导项；非活跃/held 时显示在队列面板；compact/verifier 隐藏
  暂停按钮。
- `docs/conversation-product-state-space.md`、`docs/conversation-protocol-declaration.md`
  的既有 guide 回退条款继续作为上位规范。

## 验收

0. 运行中发送带附件（含附件-only）的 guide：`TurnSteerQueued(admitted=guide)` 保留完整
   `attachmentRefs`；不进入普通 queue；完整 tool result batch 后 drain 为 guided user row，
   持久化 file parts，下一 provider request 收到附件内容。
1. compact 期间发送显式 guide：不进入 pending guide 列表，而是普通队列项；compact 成功
   后被自动提升发送，失败/Stop 后显示在队列面板且可继续/删除。
2. 请求运行中发送 guide → 模型请求 `TurnError`：事件出现 `TurnSteerDeliveryChanged` 且
   `fallbackReasonCode=guide.turnFailed`，`TurnError` 后队列为 error-paused、guide 项以
   `admitted=queue` 可见；不出现 `TurnSteerDiscarded`。
3. 接 2 编辑/重试并 rewind：队列项仍保留（不随旧分支丢弃、不自动消费），重试新 turn
   可以按普通 queue 恢复发送，不出现永久“等待引导当前任务…”。
4. 旧投影/异常路径残留的 admitted=guide 项：Turn 终态或 rewind 后转为普通 queue，ID、
   文本、附件与 admission 顺序不变；历史 `guide.attachmentsUnsupported` 记录可兼容读取。
5. UI：error/held/compact 状态下 guide 项显示在普通队列面板；常规 active turn 才显示
   待引导列表；compact/goalVerifier 期间不显示暂停按钮。
6. v4 准入账本对 `requestedDelivery=guide` 的 sendText 记录 requested=guide，Core 事件到
   达后收敛为真实 admitted/fallback；附件 guide 不再预写附件回退原因。
7. `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与新增/相关单测通过。
