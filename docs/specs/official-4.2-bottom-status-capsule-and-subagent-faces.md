# 会话底部状态胶囊与子代理身份头像（对齐官方 4.2）

## 背景

对照官方 ZCode 4.2，本仓库在会话实时反馈上落后三处：

1. 官方把状态面板移到输入框上方（composer 状态行），时间线底部只保留「工作中 + 计时」。本仓库试装后按视觉评审回退：状态面板保留右上角浮动，不进入 composer（见下方偏差记录）。
2. 官方子代理在会话块、状态面板、侧边栏目录与「子代理会话」标签页都显示彩色工作流头像（完成勾选、失败状态），本仓库仍是通用机器人图标或纯文字。
3. 工具摘要描述与约数 token 的层级过暗；官方把描述（文件名、指令、标题）提到与文件名 chip 同色的 `text-foreground-subtle`，约数 token 同色且不再以 `·` 分隔。

本仓库协议缺少官方 4.2 的 `completedActivityCount`、`activitySummaryDismissed`、`endedSubagents` 等新字段，因此按现有字段降级计算，不引入新协议。

### 偏差记录（2026-12-20 回退）

- 状态面板不移入 composer：撤销 `statusContent` 槽与 `composer-status-row`，恢复右上角浮动的 `ConversationStatusPanel`（`layoutMode` 取 `none` / `auto` / `inline`）；`SessionPane` 重新计算 `statusPanelLayout`，时间线正文的让位逻辑随之恢复。
- ChatLoading 图标回退旧版旋转加载（`LoaderIcon` + `animate-spin text-foreground-subtle`），「工作中 + 计时」保留。
- 运行中轮次顶部不再显示「工作中 x分x秒」：顶部历史状态条只在完成 / 中断 / 失败态出现，运行中只保留底部 ChatLoading 的计时，避免同一轮出现两个计时。
- 官方胶囊专用文案（`chat.capsule.activity.*`、`chat.capsule.activityLabel`）随回退删除，不再保留未使用的键。
- 思考折叠态与官方 4.2 对齐：「思考」、耗时与流式思考内容预览使用 `text-foreground-subtlest`，`≈ N tok` 使用 `text-foreground-subtle`；去掉「思考」与耗时之间、以及「思考」与流式内容之间的「 · 」分隔。

## 产品规则

### ChatLoading「工作中」计时

- 等待模型响应时，时间线底部 ChatLoading 展示旧版旋转加载图标 + 「工作中」+ 实时计时；图标沿用 `LoaderIcon`（`animate-spin`），不使用官方 orb 动画。
- 计时由 `formatRunningWorkDuration(durationMs, formatMessage, locale)` 格式化，按完整秒拆分（秒 / 分 + 秒），不做四舍五入提前跳秒。
- 本轮已有投影工时（`unit.workStatus.durationMs`）时，计时从其值续算（`initialElapsedMs`），不重新从 0 开始；`TurnChatLoadingSlot` 在 3 处渲染点统一传入该值。
- 计时随秒递增，组件卸载或轮次结束即停止。
- 运行中轮次的顶部历史状态条不渲染（`shouldShowHistoryStatus` 排除 `state === "running"`），同一轮只在底部显示一份计时。

### 状态面板位置与展开

- 状态面板保留在时间线右上角的浮动位置，不进入 composer，也不占用输入框上方空间。
- `layoutMode="inline"` 时固定在右上角（`absolute top-0 z-20 pt-4 right-4`）；`auto` / `none` 时整行右对齐，容器宽度 ≥1280px 时收进 `right-4`。
- 展开卡与旧版一致：从面板向下展开，受容器查询与视口高度约束；窄容器下 `auto` 变体只显示摘要，不显示展开卡。
- 错误横幅不再影响状态面板的显隐关系；面板是否出现仍只由会话状态内容决定。

### 摘要文案与计数

- 运行中兜底摘要沿用旧版口径：有子代理时显示「N 运行」类文案（`chat.statusPanel.runningAgentsValuePlural`），否则显示运行中工作数量；不引入官方「活跃中」胶囊文案。
- 已结束兜底显示「已结束的工作流 N」（`chat.statusPanel.endedWorkflows`），图标沿用 Workflow 域；官方「已结束 + 失败数」口径随胶囊回退一并撤销。

### 子代理身份头像

- 颜色解析统一走 `resolveSubagentWorkflowColor(name, configuredColor?)`：优先配置色 `AgentColor`，否则按名字散列（`resolveSubagentColorFromName`），映射到 `SUBAGENT_WORKFLOW_COLOR` 九色。
- 子代理目录与右上角状态面板的 Agent 行没有 `profileSnapshot`，必须先用 `findConfiguredSubagentColor(agents, subagentType)` 按名称或稳定 id 匹配工作区 Agent 配置色，再交给 `resolveSubagentWorkflowColor`；匹配不到才回退散列。内置 `general-purpose` 配置为蓝色、`Explore` 为青色，禁止只用散列取色（散列会把前者算成红色）。
- 会话块（`ToolCallBlocks/renderers/agent.tsx`）：`WorkflowAgentFace`（size-4）加彩色名称；状态映射 `pendingApproval`/`inputStreaming` → pending、`running` → running、`success` → done（显示完成勾选）、`error` → failed、其余 → pending。`context.showIcon === false` 时仍不显示头像。
- 状态面板子代理列表行首显示同一头像，运行中为 running，其余按状态展示；与名称颜色一致。
- 子智能体目录（`SubagentDirectorySidePane`）行首显示头像：success → done + 完成勾选、running → running、failed → failed、cancelled/lost → idle、waiting/blocked → 默认。
- 侧边栏「子代理会话」标签页图标改为 `SubagentSessionTabFace`：按该标签的配置色解析工作流头像（idle），替代通用 `BotIcon`。
- 头像是纯展示层：颜色优先读配置，配置缺失时由名字稳定散列，保证同一子代理在各处颜色一致。

### 工具摘要与约数 token

- 工具摘要描述（文件名、指令、标题）使用 `text-foreground-subtle`，与文件名 chip 同色；类别标签与图标保持 `text-foreground-subtlest`。
- 「描述 + 指令」模式下只把指令恢复为更淡的 `text-foreground-subtlest`：命令文字与「 · 」分隔符一起用淡色，描述保持 `text-foreground-subtle`；`command` 模式或描述缺失回退到命令时，命令同样用淡色。
- 失败调用整段摘要文字仍统一 `text-destructive`，命令段落不叠加淡色。
- 读取工具摘要尾部为 `≈ N tok`，与前文之间不再有 `·` 分隔，颜色同为 `text-foreground-subtle`。
- 思考头部完成后显示 `思考 · 持续了 N 秒 = N tok`（服务端上报真实 reasoning 用量时）或 `≈ N tok`（派生/估算值），token 同为 `text-foreground-subtle`。详见 `reasoning-token-usage-display.md`。

### i18n

- 新增键只同步 `en-US` 与 `zh-CN`：`chat.loading.working`；`fa` 不维护，缺失时回退键名。
- 官方胶囊专用键（`chat.capsule.activity.*`、`chat.capsule.activityLabel`）已随回退删除，不再保留。

## 验收场景

- 会话进行中：时间线底部出现旋转加载图标 + 「工作中 0 秒」并逐秒递增；若本轮已累计工时则从该值续算；顶部不再出现第二个「工作中 x分x秒」。
- 状态面板固定在时间线右上角；`auto` / `none` 下右对齐，容器宽度 ≥1280px 时收进 `right-4`；不再出现在输入框上方。
- 会话块内子代理行显示彩色头像 + 彩色名称；完成后头像带勾选徽标，失败为失败态；侧边栏子代理标签与目录行首颜色一致。
- 「描述 + 指令」模式下描述保持摘要正文色，命令与「 · 」分隔符更淡；失败时整段文字为红色。
- 读取摘要显示 `读取 · 文件 ≈ N tok`（无 `·`，同色）；思考完成行显示 `思考 · 持续了 N 秒 ≈ N tok`。

## 测试

- `packages/ui/test/chatLoading.test.ts`：“底部显示「工作中 + 计时」，图标沿用旧版旋转加载”、“从投影工时续算计时”。
- `packages/ui/test/subagentDirectorySidePane.test.ts`：目录行使用配置色（general-purpose 蓝、Explore 青），不落散列红/绿。
- `packages/ui/test/v4ConversationStatusPanel.test.ts`：右上角定位与布局模式、Agent 行配置色、`data-subagent-avatar`。
- `packages/ui/test/agentToolCallBlock.test.ts`：子代理头像与 `--wf-face-body` 颜色变量。
- `packages/ui/test/executeSummary.test.ts`：摘要模式、「描述 + 指令」下命令与分隔符的淡色、失败红色不叠加淡色。
- `packages/ui/test/v4ConversationTurnGroup.test.ts`：ChatLoading 槽位断言、运行中不渲染顶部历史状态。
- 验证命令：`pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与上述相关单测。
