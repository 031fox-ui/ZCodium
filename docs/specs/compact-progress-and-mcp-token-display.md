# 压缩上下文进度与 MCP 结果 token 显示

## 背景

1. 压缩上下文时，会话里的 marker 只有「正在压缩上下文」状态文字，看不到摘要生成进度；完成后也看不到这次压缩请求的吞吐。
2. MCP 工具结果会整段发给模型，但摘要行不显示结果规模，用户无法判断一次 `MCP Documents · Read document` 往上下文里塞了多少 token。

## 产品规则

### 压缩进度（运行中）

- 压缩摘要请求的 text / reasoning 流式 chunk 不进入会话正文（历史约束）；CLI 在 `runCompactSummaryModelRequest` 内通过 `onStreamDelta` 把增量交给 `compact-active` 累计。
- 估算口径与 UI 约数 token 相同：按字符类校准（CJK 0.65、拉丁 0.23、空白 0.15、数字 0.35、标点 0.5、emoji 1）；流式只做逐字符累计。
- 每 500ms 节流发一条 `CompactStarted`（status=running，携带 `streamedOutputTokens`）：只走 live sink（`notifyEventSinks`），**不写事件日志、不写 part**。落盘会让冷恢复回放大量 running 事件，并污染按事件序列断言的压缩测试。
- 投影 `onCompactLifecycle` 以 operationId upsert 同一 marker row；进度字段缺失时保留旧值，retry 不清零。
- UI 在运行态「正在压缩上下文」后显示 `≈ N tok`（`text-foreground-subtle`），随进度事件递增。

### 压缩吞吐（完成后）

- 请求成功时用 provider usage 的真实 `outputTokens` 与解码时长计算平均 tok/s：解码时长 = 首个流式 delta → 请求结束；非流式回退拿不到首 chunk 时退回请求总时长（含 prefill）。
- 结果写入完成 payload：`outputTokens`、`generationDurationMs`、`tokensPerSecond`（均为可选字段）。
- 完成态同时持久化到 `context_compaction` timeline part 与 legacy compaction part，冷恢复后仍能显示吞吐。
- UI 成功态在「上下文已压缩」后先显示本次压缩的输出 `≈ N tok`，再显示 `⚡ N tok/s`（中间留一个间距），复用 assistant 回复的速度指示器样式（实心闪电 + `text-foreground-subtlest`，`[--lucide-filter:none]` 避免二次变淡）；失败、中断、跳过不显示。
- `≈ N tok` 读取 marker 的 `outputTokens`；仅有速度字段的旧快照只显示 `⚡ N tok/s`，不伪造 token 数。
- 终态事件必须排在所有进度事件之后（等待进度链清空），否则迟到的 running 事件会覆盖已完成的 marker。
- 所有新字段可选：旧 CLI / 旧快照缺省时 UI 不渲染后缀。

### MCP 结果 token

- MCP 工具摘要尾部显示 `≈ N tok`：对 `stringifyMcpResult(output)` 的文本使用与读取工具相同的 `estimateApproximateTokenCount` 口径，颜色（`text-foreground-subtle`）与窄宽度优先保留规则一致。
- 受 `showApproxTokenCount` 设置控制；关闭后 MCP 摘要不显示 tok 后缀。设置描述同步覆盖 MCP 工具结果。

## 验收场景

- 压缩运行中：marker 显示「正在压缩上下文 ≈ N tok」，约每 500ms 递增；完成后显示「上下文已压缩 ≈ N tok ⚡ N tok/s」。
- 旧会话（无进度/吞吐字段）：marker 正常显示，无后缀、不报错。
- MCP 成功结果：摘要尾部出现 `≈ N tok`；`showApproxTokenCount` 关闭后消失。

## 测试与验证

- `packages/ui/test/v4ConversationRowViewTimelineMarker.test.ts`：运行中 ≈ tok、完成 ≈ tok + ⚡ tok/s 顺序、旧快照仅 tok/s、无进度不渲染。
- `packages/ui/test/toolCallBlocks.test.ts`：MCP 摘要 ≈ tok 与设置关闭。
- `apps/zcode-cli/packages/core/tests/runtime-compact.test.ts`：压缩事件序列不因进度事件改变（进度不落盘）。
- `apps/zcode-cli/packages/bootstrap/tests`：product-projection / transcript-hydration / event-normalizer / cold-event-merge 回归。
- `pnpm typecheck`、CLI contracts/core/bootstrap/cli `tsc`、`pnpm lint`、`pnpm architecture:check --changed`。
