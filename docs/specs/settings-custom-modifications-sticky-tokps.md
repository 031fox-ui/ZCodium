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
- 三个开关：两个吸顶开关 + 「子代理并行数量」下拉（后者见 `conversation-and-subagent-live-fixes-2026-12.md`）。
- 两个吸顶为纯 UI 展示偏好；子代理并行数量经 Host 子代理快照下发 CLI（每轮生效）。

### 任务过程头部吸顶（`stickyWorkProcessHeaderEnabled`，默认 true）

- 展开某轮的「任务过程」后，若其内容比视口高、向下滚动使折叠条自然顶越过视口顶部，折叠条固定在视口顶部，随时可点它收起。
- 折叠条固定期间不越过所属轮次块的底部；块滚出后随之离开。
- 关闭开关后不再吸顶，退回普通文档流。

### 思考/工具块头部吸顶（`stickyExpandableBlockHeaderEnabled`，默认 true）

- 展开任一 reasoning / tool-call 块后，其标题栏（trigger）以同样方式在所属块内吸顶。
- 关闭开关后不吸顶。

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

- `packages/shared/src/validationAppSettings.ts`：两个吸顶布尔的唯一 schema 默认值（完整 schema `.default(true)`、patch schema `.optional()`）。
- `packages/shared/src/protocol.ts`：`AppSettings` 两个可选布尔。
- `packages/ui/src/lib/settingsNavigation.ts` + `packages/ui/src/settings/settingsPageConfig.ts`：新增 `customModifications` 分区与顺序。
- `packages/ui/src/settings/AgentBehaviorSection.tsx`：分区 UI（`CustomModificationsSection` 内联在这里，arch 策略下不新增文件）。
- `packages/ui/src/SettingsPage.tsx`：读取两项、handler、渲染分区。
- `packages/ui/src/v4/SessionPane.tsx` + `conversationRowContext.ts`：`useSettings()` 读取 → `rowContext` 下行。
- `packages/ui/src/components/ui/collapsible.tsx`：`StickyExpandedHeaderProvider` + `useStickyExpandedHeader` + 纯函数 `computeStickyTranslateOffset`（同样内联）。
- 头部/块归属：任务过程 `ConversationTurnGroup.tsx`（`AssistantHistoryStatus` + 两处 `Collapsible` `data-sticky-block`）；思考 `reasoning.tsx`（`Reasoning` 根 + `ReasoningTrigger`）；工具 `ToolLayout.tsx`（根）+ `ToolSummaryRow.tsx`（trigger）。

## 验收

- 「Agent 能力」组首项为「自定义修改」，其内两个开关默认开启；个性化紧随其后。
- 展开长「任务过程」并向下滚动：折叠条吸附视口顶部且可直接点击收起；关闭设置后不吸顶。历史轮（虚拟行）同样生效。
- 展开长思考/工具块并滚动：标题栏吸附视口顶部；关闭设置后不吸顶。
- 底部指示器仅显示「⚡ xx tok/s」，无 ↑prefill 段；闪电为实心、颜色与同处文字一致。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与相关单测通过。

## 备注

- 只读分享时间线（`ConversationShareReadonlyTimeline`）本轮不接入吸顶，后续如需再补。
- 浅/深色主题下吸顶背景使用 `--color-background`，需目视确认遮挡正确。
