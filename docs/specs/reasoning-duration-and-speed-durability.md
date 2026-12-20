# 思考时长与模型速度的持久化

## 背景

- 用户反馈：思考块头部「持续了 N 秒」在切到别的会话再切回后重置。原因是完成态时长只来自 `Reasoning` 组件的本地开始时间；组件重新挂载（切会话、虚拟列表回收、冷恢复）后起点丢失，行上的 `durationMs` 从未被写入。
- 轮末「⚡ N tok/s」与压缩 marker 的平均 tok/s 来自内存 `ModelNetworkStatus` 观察（每会话最多 200 轮）。这些事件是 transient（turn 窗口保留），进程重启后速度全部消失；`model_usage` SQLite 表已持久化同一请求的耗时与 token，却只有写入接口、没有读取接口。

## 产品规则

### 思考时长是行的事实（P1）

- 投影收口 reasoning 行时（`reasoning_end` / `text_start` / turn 终态 / 中断 / 工具调用打断），把「收口事件时间 − 行创建时间」写入 `ReasoningRow.durationMs`；收口时间早于创建时间（时钟异常）时保留原值。
- 冷恢复（transcript hydration 合成事件）必须用持久化的 `ReasoningPart.time.start/end` 作为合成事件时间，禁止用重放时刻，否则重开会话会得到 0 秒或兜底文案。
- UI 流式计时以 `row.createdAt`（`startedAt` prop）为权威起点：组件卸载/虚拟列表回收后重新挂载从真实起点续算，而不是从 0 重新计时；完成态优先显示行上 `durationMs` 换算的秒数。
- 兼容性：`durationMs` 是官方 4.2 `reasoningRowSchema` 既有的可选字段；V4 行 schema 均为非 strict `z.object`，旧版本收到未知字段只剥离、不报错。不新增 part/事件类型，不改 legacy strict schema。

### 速度回填（P2）

- `sessionDebugSnapshotSchema` 保持 strict 且不新增字段；回填只填既有 round 字段，旧 Host 不会因为新字段拒绝整包。
- 查询 session-debug 时，若该会话在内存观察中还没有任何 round，则从 `model_usage` 读取最近 200 条 `query_source = 'main_turn'` 且 `status = 'completed'` 的记录，映射为 rounds 放入内存观察；之后的新事件继续追加，合并按 `eventKey` 去重并按 200 截断。
- 映射口径与实时观察一致：
  - `recordedAt = completed_at`（缺失回退 `started_at`），供 UI 按「row 创建之后首个完成的轮」归因；
  - `generationDurationMs = duration_ms - time_to_first_token_ms`（差值必须大于 0，否则 null）；
  - `tokensPerSecond = calculateOutputTps(output_tokens, generationDurationMs)`；
  - `prefillDurationMs = time_to_first_token_ms`；`prefillTokensPerSecond = input_tokens × 1000 ÷ TTFT`（TTFT 与 input 均大于 0，否则 null）；
  - `hitRate = cache_read_input_tokens ÷ input_tokens`；usage 字段按既有 round 结构映射。
- `UsageStorePort.listSessionModelUsage` 是可选方法：旧宿主/旧 CLI 不实现时按「无历史速度」降级，UI 没有数据就不渲染标签，不报错、不阻塞会话加载。
- 回填只影响展示；不新增持久化格式，`model_usage` 的 30 天保留策略不变（更早的轮次没有速度是预期行为）。
- 内存观察已有 round（本进程产生过请求）时不做回填，避免与实时数据重复。

### 速度归因窗口（回填后的必要守卫）

- UI 只接受「行创建时间落在该模型请求运行窗口内」的 round：`requestStart = recordedAt − (prefillDurationMs + generationDurationMs)`，要求 `requestStart ≤ createdAt ≤ recordedAt`。`prefillDurationMs` 是 TTFT，加上生成时长就是请求总耗时。
- 回填只覆盖最近 200 条主轮/30 天；窗口外的旧行必须不显示速度，不能命中保留窗口内最老的一轮。否则长会话重启后，所有超出回填范围的旧轮会显示同一个错误速度。
- 窗口未知（TTFT/生成时长缺失）的 round 不参与归因；这类 round 本来也没有可展示的 tok/s。
- 每条回复只有轮尾段渲染动作行，归因守卫只需覆盖轮尾 assistant 文本行。

## 数据流

```text
P1 实时：ModelStreaming(reasoning_start, ts) → row.createdAt
        ModelStreaming(reasoning_end, ts)   → closeReasoningRow(ts − createdAt) → row.durationMs → UI 秒数
P1 冷恢复：ReasoningPart.time.start/end → hydration 合成事件(ts=part.time.*) → 同上
P2 实时：ModelNetworkStatus(completed) → observeSessionDebug → 内存 rounds → UI ⚡ N tok/s
P2 冷启动：model_usage(completed, main_turn) → querySessionDebug 空窗回填 → 内存 rounds → UI ⚡ N tok/s
```

## 所有权与接口

- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/product-projection.ts`：`closeReasoningRow(state, closedAtMs)` 固化为行事实；所有收口调用传事件时间。
- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/transcript-hydration.ts`：`synthesizeReasoningPart` 用 `part.time` 作为合成事件时间。
- `packages/ui/src/components/ai-elements/reasoning.tsx`：`ReasoningProps.startedAt` 作为流式计时权威起点；`packages/ui/src/v4/ConversationRowView.tsx` 传 `row.createdAt` 并优先使用 `row.durationMs`。
- `apps/zcode-cli/packages/contracts/src/interfaces/session-store.port.ts`：`SessionModelUsageRow` 与可选 `UsageStorePort.listSessionModelUsage`。
- `apps/zcode-cli/packages/adapters/src/storage/session-store/repositories/usage.ts` + `sqlite-session-store.ts`：只读查询实现（参数化 SQL，倒序 + limit）。
- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/session-debug.ts`：空窗回填、去重合并；`querySessionDebug` 改为异步。
- `packages/ui/src/v4/speedLabels.ts`：`findProducingRound` 是速度归因的唯一实现（请求窗口守卫），`ConversationRowView.tsx` 只消费它。

## 验收

- 思考流式期间切到别的会话再切回：头部秒数从真实起点续算，不回到 1 秒。
- 完整跑完一轮思考后切换会话/重启应用再打开：完成态仍显示持久化的「持续了 N 秒」（冷恢复使用 `part.time`）。
- 重启 CLI 后打开历史会话：轮末速度标签从 `model_usage` 回填出现；超过 30 天的轮次没有速度标签。
- 长会话（超过 200 条主轮）重启后：回填窗口外的旧轮不显示速度，不出现所有旧轮显示同一个速度；窗口内的轮次显示自己的速度。
- 旧宿主（无 `listSessionModelUsage`）不会报错，只是没有历史速度；session-debug 快照仍通过 strict schema 校验。
- 本进程已有实时 round 时不触发回填，实时轮次与回填轮次不重复。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与相关单测通过。
