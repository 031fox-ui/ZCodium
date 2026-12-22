# 思考块 token：优先使用服务端真实 reasoning 用量

## 背景

思考块头部的 token 数过去始终由 UI 对思考文本做本地估算，统一显示 `≈ N tok`。部分 provider 会在一次模型请求完成后通过 usage 返回真实的 reasoning token 数（AI SDK 的 `outputTokenDetails.reasoningTokens` 归一化为 `ModelUsage.reasoningTokens`），但 V4 思考行没有携带这份事实，UI 无法区分“真实值”和“估算值”。

目标是在不改变读取、终端、MCP 工具现有 `≈ tok` 行为的前提下，让思考块按可用数据的精度展示：

| 优先级 | 数据条件 | 展示 |
| --- | --- | --- |
| 1 | 模型仍在流式输出 | 思考文本本地估算 `≈ N tok` |
| 2 | provider 上报真实 reasoning token（> 0） | 真实值 `= N tok` |
| 3 | 无 reasoning 用量，但有本步输出 token 与非思考文本 | `≈ max(0, 本步输出 token − 非思考文本估算) tok` |
| 4 | 以上都缺失或派生值 ≤ 0 | 思考文本本地估算 `≈ N tok` |

`showApproxTokenCount` 仍是唯一开关；关闭后思考头部不渲染任何 token 后缀。

## 所有权与事件顺序

token 事实的唯一所有者是 CLI 的 `ProductProjection` 产物（V4 reasoning row），UI 不自行缓存或聚合 usage。

```
core: model step 完成
  └─ ModelComplete { assistantMessageId, usage, reasoningTokenInfo? }
       ├─ reasoningTokenInfo.source = "provider"  // usage.reasoningTokens > 0
       └─ reasoningTokenInfo.source = "derived"   // outputTokens − 非思考文本估算
            │
            ▼
bootstrap: ProductProjection.onModelComplete
  └─ 找到 assistantResponseId === assistantMessageId 的最后一条 reasoning row
       └─ row.upserted { reasoningTokens, reasoningTokensSource }

cold: transcript hydration
  └─ assistantMessage.info.tokens { reasoning, output }
       └─ reasoning_end { reasoningTokenInfo? }
            └─ closeReasoningRow 写入同一组 row 字段

UI: ReasoningTrigger
  └─ streaming ? 文本估算 : row 上的 token 事实 ?? 文本估算
```

关键时序：

1. `reasoning_start / reasoning_delta / reasoning_end` 先把思考行从 `streaming` 收口为 `complete`。
2. 同一模型请求的 `ModelComplete` 在流结束后到达，此时 `usage` 才包含真实 reasoning token。
3. 投影用 `assistantMessageId === row.assistantResponseId` 精确定位该请求的思考行，只更新最后一条（多个 reasoning segment 共享一次请求级 usage，不能把总量重复写到每一行）。
4. 冷恢复不重放 `ModelComplete` 的 usage 账本，而是在合成 `reasoning_end` 时携带持久化 assistant message 的 token 事实，避免重复累计 turn usage。

## 字段与计算

### Reasoning row

`packages/shared/src/zcode-protocol-v4/rows.ts` 的 `reasoningRowSchema` 新增两个可选字段：

- `reasoningTokens?: number`：非负整数，真实或派生值。
- `reasoningTokensSource?: "provider" | "derived"`：`provider` 显示 `=`，`derived` 显示 `≈`。

两者均为 optional，旧桌面忽略未知字段、新桌面兼容旧 CLI 快照。

### provider 真实值

`usage.reasoningTokens` 为有限非负数且大于 0 时：

```ts
{ tokens: Math.round(usage.reasoningTokens), source: "provider" }
```

`0` 与缺失同等视为“没有 reasoning 数据”，进入派生分支；思考行存在说明模型确实产出了思考文本，provider 报 0 通常表示该口径未上报。

### 派生值

没有真实 reasoning 用量、且 `outputTokens > 0` 时：

```ts
derived = Math.round(outputTokens - estimateApproximateTokenCount(nonReasoningText))
```

- `nonReasoningText` = 本步模型可见正文 + 本步工具调用入参序列化（JSON），用换行连接。
- 正文与工具入参都是模型本次输出的非思考部分，从本步输出 token 中减掉后，余量近似思考消耗。
- `derived <= 0` 视为无法派生，回落到文本估算，不显示 0。

### 无数据

`reasoningTokens` 与 `reasoningTokensSource` 都不在 row 上时，UI 继续使用现有 `estimateApproximateTokenCount`（流式用 `createApproximateTokenCounter` 增量计数）估算思考文本。

### 估算器归属

概算实现从 `packages/ui/src/lib/tokenNumberFormat.ts` 下沉到 `packages/shared/src/usage-stats.ts`，UI 与 CLI core/bootstrap 共用同一组字符类权重；UI 原导入路径继续 re-export，避免改动既有调用点。

## UI 规则

- 流式态：即使 row 上已有 token 事实也忽略，按思考文本估算，显示 `≈ N tok`。
- 完成态：row 上有 token 事实时优先使用；`source === "provider"` 显示 `= N tok`，`source === "derived"` 显示 `≈ N tok`。
- 思考文本与 token 后缀颜色、间距、窄宽度规则不变：后缀 `text-foreground-subtle`，与“正在思考 / 思考 · 持续了 N 秒”标签同排。
- `showApproxTokenCount=false` 时不渲染后缀，也不触发派生/估算计算。

## 验收

- live：provider 返回 `reasoningTokens: 128`，完成态显示 `= 128 tok`；行上 `reasoningTokensSource="provider"`。
- live：provider 未返回 reasoning，`outputTokens` 与正文/工具入参可算，行上显示 `≈ 派生值 tok`。
- live：两者都缺失，完成态显示文本估算 `≈ N tok`，与改动前一致。
- cold：assistant message 持久化 `tokens.reasoning > 0` 时，重新打开会话仍显示 `= N tok`；`tokens.reasoning = 0` 且 `tokens.output > 0` 时显示派生 `≈`。
- 读取、终端、MCP 工具仍显示原有 `≈ tok`。

## 测试

- `packages/shared/test/reasoningTokenUsage.test.ts`：provider 优先、派生公式、0/负数/缺失回落。
- `packages/ui/test/reasoningLayout.test.ts`：`=`/`≈` 渲染、流式忽略 row 事实、无事实回退文本估算。
- `apps/zcode-cli/packages/bootstrap/tests/product-projection.test.ts`：`ModelComplete` 按 `assistantMessageId` 更新最后一条思考行。
- `apps/zcode-cli/packages/bootstrap/tests/transcript-hydration.test.ts`：冷恢复从持久化 `message.info.tokens` 合成 token 事实。

## 非目标

- 不为 UI 新增 usage RPC 或并发状态；token 事实只随 V4 row 下发。
- 不改变 turn header 的 `outputTokens` 累计账本，也不把派生值写回 usage。
- 不改变工具结果、压缩 marker 的真实/估算口径。
