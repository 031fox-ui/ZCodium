# 自定义修改：折叠块展开时头部吸顶 + tok/s 指示器改造

## 背景

本仓库自研了一些官方 4.2 没有的界面增强。本次新增一个专属设置分区承载它们，并改造会话底部速率指示器：

1. 设置页「Agent 能力」分组新增「自定义修改」分区，作为该组**第一项**，收纳本仓库自研的界面增强开关。
2. 会话里每轮结束会把「任务过程」自动折叠。展开查看长内容后，折叠/展开的头部会随内容滚出顶部，想收起得先滚回顶部。新增「任务过程展开时头部吸顶」（默认开启）。
3. 思考（reasoning）、工具调用（tool call）等可折叠块同样存在「展开后标题栏滚走」的问题。新增「思考与工具块展开时头部吸顶」（默认开启）。
4. 每轮结束后底部的「↑xx tok/s ↓xx tok/s」中，↑（prefill 吞吐）无实际价值；↓（decode 平均输出 tok/s）有用。删除 ↑ 段，把 ↓ 换成实心闪电图标。

## 产品规则

### 自定义修改分区

- 位于「Agent 能力」分组首位，其后依次为个性化、行为与工具、…（`settingsPageConfig.ts` 的 `BASE_SETTINGS_SECTIONS` 顺序决定）。
- 当前收纳：两个吸顶开关、工具摘要显示模式下拉（描述/指令/两者）、约数 token 显示开关、「子代理并行数量」下拉（后者见 `conversation-and-subagent-live-fixes-2026-12.md`）。
- 它们都是纯 UI 展示偏好；只有子代理并行数量经 Host 子代理快照下发 CLI（每轮生效）。

### 任务过程头部吸顶（`stickyWorkProcessHeaderEnabled`，默认 true）

- 展开某轮的「任务过程」后，若其内容比视口高、向下滚动使折叠条自然顶越过视口顶部，折叠条固定在视口顶部，随时可点它收起。
- 折叠条固定期间不越过所属轮次块的底部；块滚出后随之离开。
- 关闭开关后不再吸顶，退回普通文档流。

### 思考/工具块头部吸顶（`stickyExpandableBlockHeaderEnabled`，默认 true）

- 展开任一 reasoning / tool-call 块后，其标题栏（trigger）以同样方式在所属块内吸顶。
- 关闭开关后不吸顶。

### 工具摘要显示模式（`toolCallSummaryMode`，默认 `description`）

- `description`：优先显示模型写的 `input.description`，缺失时回退真实指令。
- `command`：总是显示真实指令，缺失时回退描述。
- `both`：`描述 · 指令`；缺一侧时只显示存在的一侧。
- 只影响摘要行文字；展开态仍显示真实命令。`getExecuteSummaryText(input, mode)` 是唯一实现，单条执行与合并组（execute-group）共用。

### 约数 token 显示（`showApproxTokenCount`，默认 true）

- 思考块流式头部：`正在思考 N秒 · ≈ N tok`（秒数每秒刷新，收起/展开都显示）；完成后：`思考 · 持续了 N 秒 ≈ N tok`。
- 读取工具摘要尾部追加 `≈ N tok`（与描述同色 `text-foreground-subtle`，不再加分隔点）；窗口变窄时后缀 `shrink-0` 优先保留，前面的路径文本先收缩。
- MCP 工具摘要尾部同样追加 `≈ N tok`：结果整段发给模型，按 `stringifyMcpResult(output)` 的文本用同一概算口径估算，颜色/窄宽度规则与读取工具一致。
- 工具摘要描述（文件名、指令、标题）与文件名 chip 同色（`text-foreground-subtle`），比类别标签更醒目；类型标签与图标保持 `text-foreground-subtlest`。
- 概算口径（本地计算，不代表服务商 usage）：按字符类校准——CJK 0.65 token/字、拉丁 0.23、空白 0.15、数字 0.35、标点/符号 0.5、emoji/星界符号 1、非拉丁文字 0.5；一次性文本额外把 24 字符以上的 hex 串按 0.5、长 base64 按 0.75 计，避免哈希/编码数据被严重低估。
- 流式思考走增量计数（`createApproximateTokenCounter`）：只累计新追加字符的类权重，文本替换/回退时全量重算；避免超长思考每个 chunk 都重扫全文（O(n²)）。流式路径不识别跨 chunk 的长 base64/hex，完成态改用一次性估算。
- 压缩过程 marker 的实时 `≈ N tok` 在 CLI 用同一组权重估算（`compact-active.ts` 的 `approximateTokenUnits`），完成后仍以服务端真实 usage 为准。
- 关闭后思考头部、读取工具与 MCP 工具都不渲染 tok 后缀。

### 吸顶实现（技术约束）

- V4 时间线用虚拟列表 + `transform: translateY` 定位每轮（`ConversationTimeline.tsx`），transform 祖先会让原生 `position: sticky` 失效。
- 因此用 JS 滚动补偿：`useStickyExpandedHeader` 在滚动时按 `computeStickyTranslateOffset` 计算 `translateY`，夹在所属块上下边界内；吸顶时给头部加 `bg-background` + `relative z-20` 遮挡下方内容。
- 仅在「展开且开关开启」时挂 scroll/resize/ResizeObserver 监听；头部、块分别以 `setHeaderRef` 与 `data-sticky-block` 关联。

### tok/s 指示器（`ConversationRowView.tsx` 的 `ConversationAssistantTextActions`）

- 删除 `↑{prefill} tok/s`（prefill 吞吐）段。
- `↓` 前缀改为实心闪电（lucide `ZapIcon`，`fill=currentColor strokeWidth=0`），后接 `{decode} tok/s`（decode 平均输出吞吐）。
- 图标颜色沿用该处既有 `text-foreground-subtlest`（currentColor 继承），不使用 emoji。
- `formatSpeedLabels` 计算事实源不变（仍产出两项，仅 UI 不再渲染 prefill）。

## 所有权与接口

- `packages/shared/src/validationAppSettings.ts`：吸顶布尔、`toolCallSummaryMode`、`showApproxTokenCount` 的唯一 schema 默认值（完整 schema `.default(...)`、patch schema `.optional()`）。
- `packages/shared/src/protocol.ts`：`AppSettings` 对应可选字段（`ToolCallSummaryMode` 类型也定义在这里）。
- `packages/ui/src/lib/settingsNavigation.ts` + `packages/ui/src/settings/settingsPageConfig.ts`：新增 `customModifications` 分区与顺序。
- `packages/ui/src/settings/AgentBehaviorSection.tsx`：分区 UI（`CustomModificationsSection` 内联在这里，arch 策略下不新增文件）。
- `packages/ui/src/SettingsPage.tsx`：读取各项、handler、渲染分区。
- `packages/ui/src/v4/SessionPane.tsx` + `conversationRowContext.ts`：`useSettings()` 读取 → `rowContext` 下行。
- `packages/ui/src/ToolCallBlocks.tsx` → `ToolCallBlockRenderContext`：把两项继续下发到各 renderer。
- `packages/ui/src/lib/tokenNumberFormat.ts`：`estimateApproximateTokenCount` 唯一概算实现。
- `packages/ui/src/components/ui/collapsible.tsx`：`StickyExpandedHeaderProvider` + `useStickyExpandedHeader` + 纯函数 `computeStickyTranslateOffset`（同样内联）。
- 头部/块归属：任务过程 `ConversationTurnGroup.tsx`（`AssistantHistoryStatus` + 两处 `Collapsible` `data-sticky-block`）；思考 `reasoning.tsx`（`Reasoning` 根 + `ReasoningTrigger`）；工具 `ToolLayout.tsx`（根）+ `ToolSummaryRow.tsx`（trigger）。

## 验收

- 「Agent 能力」组首项为「自定义修改」，其内两个吸顶开关与约数 token 开关默认开启，工具摘要模式默认「优先显示描述」；个性化紧随其后。
- 切换工具摘要模式后，Bash 等执行工具摘要按所选模式显示描述/指令/两者；合并组同样生效。
- 思考块流式时头部显示「正在思考 N秒」并逐秒递增；完成后显示「思考 · 持续了 N 秒 ≈ N tok」（开启约数 token 时）；读取工具与 MCP 工具摘要尾部出现「≈ N tok」，窄窗口下数字仍可见；关闭开关后 tok 后缀消失。
- 展开长「任务过程」并向下滚动：折叠条吸附视口顶部且可直接点击收起；关闭设置后不吸顶。历史轮（虚拟行）同样生效。
- 展开长思考/工具块并滚动：标题栏吸附视口顶部；关闭设置后不吸顶。
- 底部指示器仅显示「⚡ xx tok/s」，无 ↑prefill 段；闪电为实心、颜色与同处文字一致。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与相关单测通过。

## 备注

- 只读分享时间线（`ConversationShareReadonlyTimeline`）本轮不接入吸顶，后续如需再补。
- 浅/深色主题下吸顶背景使用 `--color-background`，需目视确认遮挡正确。
