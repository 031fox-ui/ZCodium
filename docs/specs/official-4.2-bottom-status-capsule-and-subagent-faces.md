# 会话底部状态胶囊与子代理身份头像（对齐官方 4.2）

## 背景

对照官方 ZCode 4.2，本仓库在会话实时反馈上落后三处：

1. 「工作中 + 计时」与状态胶囊仍嵌在时间线内；官方把状态胶囊移到了输入框上方（composer 状态行），时间线底部只保留「工作中 + 计时」。
2. 官方子代理在会话块、状态面板、侧边栏目录与「子代理会话」标签页都显示彩色工作流头像（完成勾选、失败状态），本仓库仍是通用机器人图标或纯文字。
3. 工具摘要描述与约数 token 的层级过暗；官方把描述（文件名、指令、标题）提到与文件名 chip 同色的 `text-foreground-subtle`，约数 token 同色且不再以 `·` 分隔。

本仓库协议缺少官方 4.2 的 `completedActivityCount`、`activitySummaryDismissed`、`endedSubagents` 等新字段，因此按现有字段降级计算，不引入新协议。

## 产品规则

### ChatLoading「工作中」计时

- 等待模型响应时，时间线底部 ChatLoading 展示 orb 动画 + 「工作中」+ 实时计时；不再只有旋转图标。
- 计时由 `formatRunningWorkDuration(durationMs, formatMessage, locale)` 格式化，按完整秒拆分（秒 / 分 + 秒），不做四舍五入提前跳秒。
- 本轮已有投影工时（`unit.workStatus.durationMs`）时，计时从其值续算（`initialElapsedMs`），不重新从 0 开始；`TurnChatLoadingSlot` 在 3 处渲染点统一传入该值。
- 计时随秒递增，组件卸载或轮次结束即停止。

### 状态胶囊位置与展开

- 状态面板从时间线上方移到 composer 的 `statusContent` 槽：位于错误横幅之后、输入壳（`chat-composer-input-surface`）之前，整行居中；容器带 `data-testid="composer-status-row"`。
- 错误横幅可见时状态行不渲染，错误优先。
- 状态面板存在时不再影响时间线正文列宽度与竖向让位（`SessionPane` 把 `statusPanelLayout` 固定为 `none`）。
- 胶囊按钮为 pill：`h-8 rounded-full`、`border-[0.5px] border-[var(--color-input-border)]`、`bg-[var(--color-input)]`、`shadow-sm backdrop-blur-md`。
- 展开卡从胶囊向上浮出：`absolute bottom-full start-1/2 z-30 mb-2 -translate-x-1/2 rtl:translate-x-1/2`，最大高度 `min(64dvh, 32rem)`，宽度 `w-80` 且不超出容器（`max-w-[calc(100cqw-2rem)]`）。
- `auto` 变体在窄容器隐藏展开卡，仅在 `@min-[1280px]/conversation:flex` 显示；`mini` / `panel` 变体保留原有语义。

### 摘要文案与计数

- 运行中兜底摘要显示「活跃中」（`chat.capsule.activity.running`），已结束兜底显示「已结束」（`chat.capsule.activity.finished`），失败时附加失败计数与 `CircleAlert`。
- 已结束活动计数 = 已结束子代理数 + 已结束工作流数 + 最近 bash 完成项数；失败数 = `backgroundWorks` 中 failed 的 bash/subagent + `workflowRuns` 中 errored 的数量。

### 子代理身份头像

- 颜色解析统一走 `resolveSubagentWorkflowColor(name, configuredColor?)`：优先配置色 `AgentColor`，否则按名字散列（`resolveSubagentColorFromName`），映射到 `SUBAGENT_WORKFLOW_COLOR` 九色。
- 会话块（`ToolCallBlocks/renderers/agent.tsx`）：`WorkflowAgentFace`（size-4）加彩色名称；状态映射 `pendingApproval`/`inputStreaming` → pending、`running` → running、`success` → done（显示完成勾选）、`error` → failed、其余 → pending。`context.showIcon === false` 时仍不显示头像。
- 状态面板子代理列表行首显示同一头像，运行中为 running，其余按状态展示；与名称颜色一致。
- 子智能体目录（`SubagentDirectorySidePane`）行首显示头像：success → done + 完成勾选、running → running、failed → failed、cancelled/lost → idle、waiting/blocked → 默认。
- 侧边栏「子代理会话」标签页图标改为 `SubagentSessionTabFace`：按该标签的配置色解析工作流头像（idle），替代通用 `BotIcon`。
- 头像是纯展示层：颜色优先读配置，配置缺失时由名字稳定散列，保证同一子代理在各处颜色一致。

### 工具摘要与约数 token

- 工具摘要描述（文件名、指令、标题）使用 `text-foreground-subtle`，与文件名 chip 同色；类别标签与图标保持 `text-foreground-subtlest`。
- 读取工具摘要尾部为 `≈ N tok`，与前文之间不再有 `·` 分隔，颜色同为 `text-foreground-subtle`。
- 思考头部完成后显示 `思考 · 持续了 N 秒 ≈ N tok`（开启约数 token 时），约数 token 同为 `text-foreground-subtle`。

### i18n

- 新增键只同步 `en-US` 与 `zh-CN`：`chat.loading.working`、`chat.capsule.activity.running`、`chat.capsule.activity.finished`、`chat.capsule.activity.failed`、`chat.capsule.activity.history`、`chat.capsule.activityLabel`；`fa` 不维护，缺失时回退键名。

## 验收场景

- 会话进行中：时间线底部出现 orb + 「工作中 0 秒」并逐秒递增；若本轮已累计工时则从该值续算。
- 状态胶囊出现在输入框上方居中；点击向上展开活动卡，窄容器（<1280px 容器查询）下只显示胶囊不显示展开卡；出现错误横幅时胶囊隐藏。
- 会话块内子代理行显示彩色头像 + 彩色名称；完成后头像带勾选徽标，失败为失败态；侧边栏子代理标签与目录行首颜色一致。
- 读取摘要显示 `读取 · 文件 ≈ N tok`（无 `·`，同色）；思考完成行显示 `思考 · 持续了 N 秒 ≈ N tok`。

## 测试

- `packages/ui/test/chatLoading.test.ts`：“底部显示「工作中 + 计时」”、“从投影工时续算计时”。
- `packages/ui/test/v4ConversationStatusPanel.test.ts`：胶囊文案、浮出定位、容器查询、`data-subagent-avatar`。
- `packages/ui/test/agentToolCallBlock.test.ts`：子代理头像与 `--wf-face-body` 颜色变量。
- `packages/ui/test/v4ConversationTurnGroup.test.ts`：ChatLoading 槽位断言。
- 验证命令：`pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与上述相关单测。
