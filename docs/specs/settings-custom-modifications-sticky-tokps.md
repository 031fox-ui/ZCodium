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
- 当前收纳：两个吸顶开关、文件管理器快捷按钮开关、请求中断重试按钮开关、会话暂停按钮开关、思考块流式自动展开开关、工具摘要显示模式下拉（描述/指令/两者）、约数 token 显示开关、「子代理并行数量」下拉（见 `conversation-and-subagent-live-fixes-2026-12.md`）、辅助模型选择与失败退回开关、WebSearch / WebFetch 主会话开关（见下节）。
- 多数是纯 UI 展示偏好；需要影响 CLI 的三类经 Host 运行期偏好下发：子代理并行数量（每轮快照）、辅助模型/失败退回与 Web 工具开关（会话创建或冷恢复时固定）。

### 任务过程头部吸顶（`stickyWorkProcessHeaderEnabled`，默认 true）

- 展开某轮的「任务过程」后，若其内容比视口高、向下滚动使折叠条自然顶越过视口顶部，折叠条固定在视口顶部，随时可点它收起。
- 折叠条固定期间不越过所属轮次块的底部；块滚出后随之离开。
- 关闭开关后不再吸顶，退回普通文档流。

### 思考/工具块头部吸顶（`stickyExpandableBlockHeaderEnabled`，默认 true）

- 展开任一 reasoning / tool-call 块后，其标题栏（trigger）以同样方式在所属块内吸顶。
- 关闭开关后不吸顶。

### 文件管理器并排快捷按钮（`fileManagerQuickOpenEnabled`，默认 true）

- 右上角打开方式按钮组（`WorkspaceEditorButtonGroup`）中，文件管理器（Finder / 资源管理器等平台文件管理器条目）以独立图标按钮并排显示在当前编辑器按钮旁边，与打开方式同处一个按钮组。
- 点击外部文件管理器图标直接执行打开动作，不改变用户当前选定的默认编辑器偏好；该文件管理器不再在下拉菜单重复列出，菜单只保留其余打开方式。
- 若当前选中的默认编辑器本身就是文件管理器，或可用列表里除文件管理器外没有其他打开方式，不额外渲染第二个文件管理器按钮，避免重复图标。
- 远程工作区按既有可用性过滤：SSH / Docker 无文件管理器条目不显示；WSL 的 Explorer 可作为并排按钮。
- 关闭开关后恢复原有行为：文件管理器只出现在打开方式下拉菜单中（默认开启）。

### 输入框暂停/继续与请求错误重试按钮（`sessionPauseButtonEnabled` / `composerRetryButtonEnabled`，默认 true）

- 会话活跃时输入框右下角显示暂停按钮；暂停后变为继续。暂停在当前模型步骤（含工具调用）结束后、下一次模型请求前生效；暂停期间可输入提示词以 guide 插话并恢复，或不输入内容直接继续，会话不切轮。
- 模型请求错误/中断（`control.phase === "error"` 或 `control.lastError` 且非运行中）时输入框右下角显示重试按钮；点击后在当前对话历史上原样重发模型请求，不回退、不重发也不新增任何用户消息，再失败可再次点击。
- 行为与协议细节见 `composer-pause-retry.md`；关闭对应开关后不渲染按钮。

### 思考块流式自动展开（`autoExpandReasoningWhileStreaming`，默认 true）

- 开启时，模型正在思考（reasoning 行处于 streaming 状态）的思考块自动展开，实时显示思考正文；思考结束后该块自动折叠。
- 关闭时保持既有行为：流式与完成态都默认收起，只保留运行态文案，用户可手动展开。
- 与「完成自动折叠」的关系：完成折叠由 `autoCollapseKey` 在状态边界触发，与本开关正交；本开关只负责流式期间的初始展开。
- 用户手动操作优先：用户在流式期间手动收起后，本次流式内不再强制展开；一旦用户手动操作过，完成时也不再自动折叠（`shouldAutoCollapseReasoning` 已有的交互优先规则）。
- 切走再切回来：虚拟列表回收后重新挂载时，若该行仍在流式，组件以展开态初始化（不在挂载后再由副作用展开），避免先收起再展开的一帧闪烁。
- 仅影响会话时间线里的思考块渲染，不影响只读分享时间线（后者仍按 `autoCollapseKey` 默认收起）。

### 工具摘要显示模式（`toolCallSummaryMode`，默认 `description`）

- `description`：优先显示模型写的 `input.description`，缺失时回退真实指令。
- `command`：总是显示真实指令，缺失时回退描述。
- `both`：`描述 · 指令`；缺一侧时只显示存在的一侧。
- 只影响摘要行文字；展开态仍显示真实命令。`getExecuteSummaryText(input, mode)` 是唯一实现，单条执行与合并组（execute-group）共用。

### token 数显示（`showApproxTokenCount`，默认 true）

- 思考块流式头部：`正在思考 N秒 · ≈ N tok`（秒数每秒刷新，收起/展开都显示）；完成后优先使用服务端真实 reasoning 用量，显示 `思考 · 持续了 N 秒 = N tok`。
- 真实 reasoning 用量缺失、但本步输出 token 可计算时，显示 `≈ max(0, 本步输出 token − 非思考文本估算) tok`；两者都缺失才回退思考文本估算。详见 `reasoning-token-usage-display.md`。
- 读取工具摘要尾部追加 `≈ N tok`（与描述同色 `text-foreground-subtle`，不再加分隔点）；窗口变窄时后缀 `shrink-0` 优先保留，前面的路径文本先收缩。
- MCP 工具摘要尾部同样追加 `≈ N tok`：结果整段发给模型，按 `stringifyMcpResult(output)` 的文本用同一概算口径估算，颜色/窄宽度规则与读取工具一致。
- 终端（execute）单条与合并组摘要尾部同样追加 `≈ N tok`：按模型可见结果文本估算；合并组累加各子命令结果。颜色/窄宽度规则与读取工具一致。
- 工具摘要描述（文件名、指令、标题）与文件名 chip 同色（`text-foreground-subtle`），比类别标签更醒目；类型标签与图标保持 `text-foreground-subtlest`。
- 概算口径（本地计算，不代表服务商 usage）：按字符类校准——CJK 0.65 token/字、拉丁 0.23、空白 0.15、数字 0.35、标点/符号 0.5、emoji/星界符号 1、非拉丁文字 0.5；一次性文本额外把 24 字符以上的 hex 串按 0.5、长 base64 按 0.75 计，避免哈希/编码数据被严重低估。
- 流式思考走增量计数（`createApproximateTokenCounter`）：只累计新追加字符的类权重，文本替换/回退时全量重算；避免超长思考每个 chunk 都重扫全文（O(n²)）。流式路径不识别跨 chunk 的长 base64/hex，完成态改用一次性估算。
- 压缩过程 marker 的实时 `≈ N tok` 在 CLI 用同一组权重估算（`compact-active.ts` 的 `approximateTokenUnits`），完成后仍以服务端真实 usage 为准。
- 关闭后思考头部、读取工具、终端与 MCP 工具都不渲染 tok 后缀。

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

- `packages/shared/src/validationAppSettings.ts`：吸顶布尔、`fileManagerQuickOpenEnabled`、`sessionPauseButtonEnabled`、`composerRetryButtonEnabled`、`autoExpandReasoningWhileStreaming`、`toolCallSummaryMode`、`showApproxTokenCount` 的唯一 schema 默认值（完整 schema `.default(...)`、patch schema `.optional()`）。
- `packages/shared/src/protocol.ts`：`AppSettings` 对应可选字段（`ToolCallSummaryMode` 类型也定义在这里）。
- `packages/ui/src/lib/settingsNavigation.ts` + `packages/ui/src/settings/settingsPageConfig.ts`：新增 `customModifications` 分区与顺序。
- `packages/ui/src/settings/AgentBehaviorSection.tsx`：分区 UI（`CustomModificationsSection` 内联在这里，arch 策略下不新增文件）。
- `packages/ui/src/SettingsPage.tsx`：读取各项、handler、渲染分区。
- `packages/ui/src/v4/SessionPane.tsx` + `conversationRowContext.ts`：`useSettings()` 读取 → `rowContext` 下行。
- `packages/ui/src/ToolCallBlocks.tsx` → `ToolCallBlockRenderContext`：把两项继续下发到各 renderer。
- `packages/ui/src/lib/tokenNumberFormat.ts`：`estimateApproximateTokenCount` 唯一概算实现。
- `packages/ui/src/lib/openWithEditors.ts`：`resolveQuickOpenFileManager` 决定是否在打开方式按钮组外并排显示文件管理器（含有无其他打开方式、当前是否为文件管理器的守卫）；`packages/ui/src/WorkspaceEditorButtonGroup.tsx` 经 `useSettings()` 读取开关并渲染独立图标按钮。
- `packages/ui/src/components/ui/collapsible.tsx`：`StickyExpandedHeaderProvider` + `useStickyExpandedHeader` + 纯函数 `computeStickyTranslateOffset`（同样内联）。
- `packages/ui/src/components/ai-elements/reasoning.tsx`：`Reasoning` 的 `autoExpandWhileStreaming` prop 与展开决策；`autoCollapseKey` 保留完成折叠职责。
- 头部/块归属：任务过程 `ConversationTurnGroup.tsx`（`AssistantHistoryStatus` + 两处 `Collapsible` `data-sticky-block`）；思考 `reasoning.tsx`（`Reasoning` 根 + `ReasoningTrigger`）；工具 `ToolLayout.tsx`（根）+ `ToolSummaryRow.tsx`（trigger）。

### 辅助模型 / 失败退回 / Web 工具开关（2026-12-21）

#### 辅助模型（`auxiliaryModelSelection`，缺省 = 跟随主模型）

- 存储值为 UI 模型选择器值 `custom:<providerId>:<modelId>`；选回「跟随主模型」写空串哨兵，Host 的 `normalizeSettingsPatch` 归一成删除。
- 作用范围：除**上下文压缩**外的全部辅助调用——WebFetch 摘要、WebSearch 的 provider-native 搜索请求、ReadSessionContext 抽取/综合、会话标题、记忆抽取/Dream/召回 selector。压缩保持主模型与完整输出预算。
- 辅助调用仍统一绑定 `auxiliaryModelOptions`（注册表最低推理档 + 5000 输出上限）；会话标题保持各自的 60s 超时与侧车事件记账。
- 子代理 runtime 继承该配置（调用级偏好）：子代理里的 WebFetch 摘要同样使用辅助模型。
- 会话标题优先级：`titleGeneration.modelSelection`（显式）> 辅助模型 >（闲时执行的普通选择 / 会话模型）；挂在闲时执行上的标题仍优先使用该执行的绑定与 `requestDependencies`。

#### 辅助模型失败退回主模型（`auxiliaryModelFallbackToMainEnabled`，默认 true）

- 开启时，辅助模型请求失败（非用户取消 / turn abort）用主模型对同一请求重试一次；每次退回记一条 `warn` 日志（含 provider/model 与 querySource）。
- 退回时把 `reasoningLevel` / `maxOutputTokens` 收敛到主模型的 optionSpecs：不支持的档位取主模型最低档，输出预算不超过主模型上限。
- `generateText` 整体失败即退回；`streamText` 只在**尚未吐出任何事件**时退回，避免已下发文本与主模型结果拼接成重复内容。
- 辅助模型创建失败（Provider/Model 已删除、缺推理档）：开启时直接使用主模型；关闭时把错误抛给调用方。
- 关闭开关后不退回，请求失败按各自调用点的既有错误处理暴露。

#### WebSearch / WebFetch 主会话开关（`webSearchEnabled` / `webFetchEnabled`，默认均 true）

- 只裁剪主会话（`interactive` / `fork` / `selection_side_chat`，且无 `parentSessionId`）的真实执行面：`getTools(model)` 过滤。
- 子代理（`subagent_child`）、工作流父/子会话、nested workflow 子会话不受开关影响；`getTools()` 无 Model 的枚举调用（持久化元数据、UI 列表、子代理 allowlist）也保持完整注册表。
- 不使用 `toolDisallowlist` 实现：该字段会被子代理 runtime 原样继承。
- WebSearch 仍要求实际执行模型支持 provider-native 搜索：辅助模型不支持时由主模型执行；主模型也不支持时工具不暴露（既有规则）。
- 生效时机沿用运行期偏好机制：会话创建时读取设置，已有 Runtime 不重读——旧对话重启（冷恢复）生效，新对话立即生效。

### 所有权与接口（2026-12-21 增补）

- `packages/shared/src/validationAppSettings.ts`：四个新键的唯一 schema 默认值；`packages/shared/src/protocol.ts`：`AppSettings` 可选字段。
- `packages/shared/src/zcode-protocol/index.ts`：`zcodeSessionRuntimePreferencesResultSchema`（strict，只加 optional / default，兼容旧 Host）。
- `packages/services/src/node.ts`：`resolveSessionRuntimePreferences` 下发四项；`packages/services/src/setting/normalizeSettingsPatch.ts`：空串哨兵归一。
- `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server-operations.ts`：`SessionStartupPreferences`（fork 继承父值）、写入 `runtimeConfig.auxiliaryModel` / `webTools` 与 session record；`runtime-config.ts` 按注册表补辅助模型最低推理档。
- `apps/zcode-cli/packages/core/src/runtime/methods/auxiliary-model.ts`：`resolveAuxiliaryModel` 唯一解析与失败退回实现；`runtime/methods/tools.ts` 注入 `context.auxiliaryModel`，`tool/executor/call-runner.ts` 补默认状态出口。
- `apps/zcode-cli/packages/core/src/runtime/helpers/web-tools-policy.ts`：主会话判定与工具开关的唯一实现（`config.ts getTools` 消费）。
- `packages/ui/src/settings/AgentBehaviorSection.tsx` + `SettingsPage.tsx`：分区控件与读写；`packages/shared/src/test-ids.ts`：四个新 test id。

## 验收

- 「Agent 能力」组首项为「自定义修改」，其内两个吸顶开关、思考块流式自动展开开关与约数 token 开关默认开启，工具摘要模式默认「优先显示描述」；个性化紧随其后。
- 思考块流式自动展开开关开启时，模型思考期间思考块自动展开并实时显示正文，思考结束自动折叠；关闭后流式与完成态均默认收起。用户手动收起后本次流式不再被强制展开。
- 「自定义修改」内可见辅助模型选择（默认「跟随主模型」）、失败退回开关（默认开）、WebSearch 与 WebFetch 开关（默认开）；模型清单来自本机模型注册表。
- 设置辅助模型并新建会话后，WebFetch 摘要 / 会话标题 / ReadSessionContext / 记忆抽取使用所选模型；上下文压缩仍使用主模型；未设置时行为与改造前一致。
- 辅助模型请求失败且开关开启时，同一请求由主模型重试一次并留下 warn 日志；关闭开关后不再重试。
- 主会话关闭 WebSearch / WebFetch 后，新会话的工具面不含对应工具；子代理仍可用；旧会话冷恢复后生效。
- 仅 UI 偏好类的开关不影响 CLI；`pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与相关单测通过。
- 切换工具摘要模式后，Bash 等执行工具摘要按所选模式显示描述/指令/两者；合并组同样生效。
- 思考块流式时头部显示「正在思考 N秒」并逐秒递增；完成后显示「思考 · 持续了 N 秒 ≈ N tok」（开启约数 token 时）；读取工具与 MCP 工具摘要尾部出现「≈ N tok」，窄窗口下数字仍可见；关闭开关后 tok 后缀消失。
- 展开长「任务过程」并向下滚动：折叠条吸附视口顶部且可直接点击收起；关闭设置后不吸顶。历史轮（虚拟行）同样生效。
- 展开长思考/工具块并滚动：标题栏吸附视口顶部；关闭设置后不吸顶。
- 底部指示器仅显示「⚡ xx tok/s」，无 ↑prefill 段；闪电为实心、颜色与同处文字一致。
- 文件管理器并排开关默认开启：打开方式按钮组左侧出现文件管理器图标按钮，点击直接打开且不改变已选编辑器；当前编辑器为文件管理器或没有其他打开方式时不重复显示；关闭后仅保留下拉菜单入口。
- 请求中断重试按钮与暂停按钮开关默认开启：运行中显示暂停/继续按钮，错误中断态显示重试按钮；关闭开关后对应按钮隐藏。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与相关单测通过。

## 备注

- 只读分享时间线（`ConversationShareReadonlyTimeline`）本轮不接入吸顶，后续如需再补。
- 浅/深色主题下吸顶背景使用 `--color-background`，需目视确认遮挡正确。
