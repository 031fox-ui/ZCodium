# 2026-12 会话交互与子代理实时性修复

## 背景

一批围绕会话时间线、子代理配置实时性和设置页详情的修复：

1. 子智能体会话底部渐变遮罩（CSS `mask-image`）只影响绘制、不拦截命中，离底时能点穿到后面的消息。
2. 工具调用摘要直接显示 `command`，模型写的 `description`（一句话说明在干什么）被忽略。
3. 工具结果输出框高度上限只有 5 行，阅读长输出困难。
4. 窗口/系统缩放（DPI）变化时视口高度改变会让时间线离开底部，只能手动划回。
5. 修改子代理模型只能重启应用才生效；自定义设置缺少「子代理并行数量」。
6. 编辑历史消息后重发仍使用被编辑轮的旧模型，不跟随底部模型选择器。
7. 会话轮末钩子图标弹层只显示事件名，看不到具体执行了哪个钩子。
8. 插件详情、子智能体、钩子设置的条目无法点击查看详情；内建设计技能缺中文描述。
9. 工具调用失败（非正常退出/报错）时摘要仍用普通灰色，无法一眼定位失败工具；编辑文件失败时文件名也不醒目。
10. 「添加上下文」（@ 面板）里的内置插件仍显示 manifest 英文名/描述（如 `Node Repl Host`）。
11. 回复语言提醒词没有明确要求工具调用短描述也使用目标语言。
12. 工具摘要只能固定优先描述，无法切换为显示指令或两者都显示；思考头部没有实时秒数；无法查看思考/读取的约数 token 量。
13. 工具摘要悬停时文字颜色不加深；官方 4.2 有整行加深反馈，本地缺失。
14. 失败时只有 edit/execute/MCP 的摘要文字变红；待办、读取、搜索、合并组等仍用普通灰色，MCP 摘要的服务器名/工具名也不红。
15. 读取与搜索工具块不能展开，看不到模型实际读到的文件内容 / grep 结果。
16. 终端块展开后会把模型写的描述隐藏，展开看命令时丢失上下文；待办摘要文字比同级工具摘要更淡。
17. 轮次结束/意外终止的「已工作 x 分 xx 秒」「已出错」只表达耗时/状态，看不出这轮执行了多少命令、读改了多少文件。

## 产品规则

### 底部吸底稳定性（zoom / viewport reflow）

- 处于跟随态（贴底）时，缩放、DPI 或面板布局引起的 reflow 不得撤销跟随：Chromium 会先按新布局重新钳制 `scrollTop` 并派发 `scroll`，再派发 `resize` / `ResizeObserver`。
- `handleScroll` 在用户输入、程序化滚动之外增加判定：`clientHeight` 与最近一次已账目视口高度不一致 ⇒ 该 scroll 是 reflow 产物，按「布局」来源处理（`isViewportGeometryReflow`）。
- 跟随中监听 `window.resize` / `visualViewport.resize`，一开始就登记布局 guard，让整批 reflow scroll 都按布局处理；最终由 scroll 容器的 ResizeObserver 重新贴底。
- 用户真实输入（wheel/touch/键盘/滚动条 pointer 意图）永远优先，不受上述规则影响。

### 底部遮罩拦截点击

- 时间线底部淡出遮罩区域在「离底、无 composer dock」时渲染一个与遮罩同高的透明拦截层（`data-v4-message-mask-guard`），只拦点击，滚轮/触摸仍冒泡。
- 层级低于回到底部按钮（z-30）与 composer dock（z-20）；贴底或存在 composer dock 时不渲染。
- 无 composer dock 的只读会话分支必须给「回到底部」按钮显式 `pointer-events-auto z-30`；该按钮与拦截层同为时间线根节点的 absolute 子元素，省略 z-index 时 DOM 靠后的拦截层（z-10）会盖住按钮。

### 工具调用摘要

- 执行工具（Bash 等）摘要行按设置 `toolCallSummaryMode` 显示：优先描述（默认，缺失回退指令）、指令、或 `描述 · 指令`；展开态仍显示真实命令。单条与合并组（execute-group）一致，主会话/子代理共用同一渲染路径。模式细节见 `settings-custom-modifications-sticky-tokps.md`。
- 工具调用失败（`toolCall.status === "failed"`）时摘要文字用 `text-destructive`：执行工具把描述/指令染红；编辑工具把文件名与所在路径一起染红，`+N/-N` 计数保持原色。类型标签、图标与固定前缀保持原色。
- 思考头部实时秒数与约数 token（`showApproxTokenCount`）同见上述设置 spec；读取工具与终端（execute、execute-group）摘要尾部追加 `≈ N tok`（与描述同色 `text-foreground-subtle`，不再以 `·` 分隔）。

### 摘要悬停加深（官方 4.2 对齐）

- 鼠标悬停工具摘要行、思考摘要行时，整行文字加深到 `foreground`；图标同步加深，箭头只改变透明度/旋转。
- 实现用 `.summary-hover-text:hover { -webkit-text-fill-color: var(--color-foreground) }`，而不是 `color`：思考运行态的扫光类把 `color` 设成 transparent，只有文字填充色能同时覆盖扫光与子元素自己的 `text-foreground-subtle/subtlest`。
- 身份色子代理名、失败行的 diff 计数/`≈ tok` 用 `data-summary-preserve-color` 保持自身颜色；正常悬停时固定小尾巴仍随整行加深。
- 只在 `@media (hover: hover)` 生效，触屏不引入常驻加深。
- 轮次底部「已工作 x 分 xx 秒 / 已出错 · 执行 N 个命令…」同样在悬停时整行加深（`transition-colors hover:text-foreground`），箭头随 `group-hover/history-message` 加深；高速模式的紫色时长保持自身颜色。
- 光标语义按是否导航区分：可展开/收起的工具摘要（如「终端」）保持默认箭头；真正跳转或打开侧边栏的条目（子代理、工作流、文件名 chip）显示手型。`renderFileChip({ clickable: true })` 补 `cursor-pointer`，`ToolSummaryRow` 的可展开分支保留 `cursor-default`。

### 失败摘要统一着色

- 所有通过 `ToolLayout` 声明 `showFailureStatus` 的工具摘要行，摘要正文（`primaryText`/`secondaryText`/文件名等）统一用 destructive 文字填充；失败行悬停仍保持红色。
- 类别标签（`工具摘要` 的固定前缀，如「终端」「MCP」「读取」）、图标、diff 计数与 `≈ tok` 保持原色；`data-summary-preserve-color` 是统一的保留色出口。
- MCP 失败时服务器名与工具名改红，`MCP` 类别标签与 `≈ tok` 不变。
- 合并组（execute-group / changes-group）在任一子调用失败时显示失败状态并染红汇总文字；CUA 组内联「失败」字样改红。

### 读取 / 搜索内容展开

- 读取块（`read`）摘要行可展开，展示模型实际读到的内容（协议里带行号的 model content）；失败时展示错误正文。
- 搜索块（`search`，含 grep/glob/列表查询）摘要行可展开，展示模型看到的结果文本；失败时展示错误正文。
- 两块只有存在可展示文本或错误时可展开；展开区限高 72（Tailwind `max-h-72`）并可滚动，不额外请求远端数据。
- 读取块的 `≈ N tok` 继续按同一份结果文本估算，展开前后口径一致。

### 终端摘要描述常显

- 终端（execute）块收起与展开都保留描述/命令摘要；展开后不再用 `hideSecondaryTextWhenOpen` 隐藏它，避免看完整命令时丢失模型写的动作说明。

### 流式入参的动作标签

- v4 `inputStreaming`（模型仍在写工具入参）期间，所有动作类工具（终端、编辑、读取、搜索、技能、会话上下文、消息、任务控制、提问、Node REPL、工作流执行类等）的类别标签统一显示「正在书写」，不再提前显示「正在执行 / 正在编辑 / 正在读取 / 正在搜索」等动作词。
- 稳定身份标签不替换：MCP、子代理类型、Goal、待办、查阅、CUA 应用名，以及终端/更改等合并组标题；这些词说明「这是什么」，不是「它正在做什么」。
- `inputStreaming` 结束、真正开始执行后恢复原动作标签；判定读 `toolCall.raw.v4Status`，不新增协议字段，历史快照与实时流共用同一路径。`ToolCallBlock` 用 `ToolInputWritingContext` 下发，`ToolLayout` 统一替换；身份类渲染器通过 `kindLabelMode="identity"` 退出替换。

### 轮次操作数量汇总

- 「已工作 x 分 xx 秒」「已处理」「已停止」「已出错」这一行后面追加本工作段的操作数量，例如「已工作 2 分 13 秒 · 执行 5 个命令 · 读取 3 个文件 · 修改 2 个文件」。没有可统计操作时只显示原时长/状态。
- 统计源是 `ConversationTurnWorkSegment.assistantWorkRows`（未经分组、折叠裁剪的工作行），不读 `flowItems` 或分组后的 render items；子代理内部操作不在父转录里，只计 Agent/Task 调用一次。
- 计数口径：
  - 命令：`shell` / `node-repl` 调用次数；失败与取消的调用也计（确实执行过）。
  - 读取：成功读取工具命中的去重文件路径；路径解析不到时按一次计。
  - 修改：成功写类工具（Edit/Write/ApplyPatch 等）命中的去重文件路径；失败/取消的写入不计。
  - 搜索：Grep/Glob 等本地搜索调用次数；WebSearch 归入网页。
  - 网页：WebFetch + WebSearch 调用次数。
  - 其他：子代理、MCP、技能、工作流等剩余工具调用；待办与提问不计。
- 分类复用 `resolveToolCallIdentity` 的 family；路径用词法归一（分隔符、`.`、`..`）去重，不访问文件系统。数量为 0 的类别不显示，类别之间用同一条 `·` 分隔。
- 只在主会话时间线实现；只读分享时间线尚未接入。

### 添加上下文插件本地化
- `@` 面板的插件条目与设置页共用同一解析：内置插件优先取 `resolveBuiltinPluginLocalizedName/Description`（如 `Node Repl Host` → 「Node REPL 宿主」），再回退 market listing 与 manifest 文案。无 market listing 的内置插件不再露出英文 manifest 描述。

### 回复语言覆盖工具调用描述

- 语言提醒词（system-reminder `language`）明确要求：解释、注释、沟通、以及为工具调用写的短动作描述都使用目标语言；技术术语、路径、命令与代码标识符保持原样。提醒词不引用具体界面文案，避免设备/场景相关的例子被误认为固定文案。

### 工具结果高度

- `ExecuteOutput` 高度上限 10lh（原 5lh 翻倍），短内容自适应，结束时保留阅读状态。

### 子代理配置实时生效

- CLI 创建时优先使用 Host 下发的子代理快照（`readSubagentRuntimeConfig`），Host 缺席才回退 CLI 磁盘 loader；`built-in-fallback` 不注入插件子代理。
- 每轮开始把 Host 快照装入 AgentRuntime（`loadAgentDefinitions`）：设置页修改子代理模型/启停后，已对话会话的下一轮即生效，不必重启。运行中的子代理保留生成时已解析的配置。

### 子代理并行数量（`subagentMaxParallel`，0 = 不限）

- 设置位于「自定义修改」分区，取值 0/1/2/3/4/5/6/8/10；0 表示不限，保持既有行为。
- Host 在每轮子代理快照里下发 `maxParallel`（0 时不带字段；ready schema 可选，兼容旧 Host）。
- CLI `createExploreSubagentPort` 持有 per-parent-session 席位闸门（`createSubagentSeatGate`）：前台与后台子代理都占用一个席位，直到该子代理执行真正结束（转后台不释放）；超限按 FIFO 排队，等待可被父 turn/工具取消；上限每次 acquire 现读快照 ⇒ 修改后下一轮生效，运行中的子代理不被中断。
- 上游未设置时不改变任何行为。

### 编辑消息重发跟随最新模型

- UI 在 `editUserQuery` 中携带 Composer 当前 `modelSelection`；CLI 的 canonical intent 重放优先采用它（旧客户端不传时回退历史轮 intent 的模型）。
- 加速 Provider 的 Selection 必须与同轮 `modelExecution` 成对，单独出现时不采用（沿用既有 highspeed 回退规则）。
- 模型切换消息沿用常规 `setModel` 的 pending marker：编辑期间切换模型后重发，marker 在重发轮开始时注入并渲染于这条编辑消息之前。

### 钩子详情

- 会话轮末钩子弹层首行显示执行安全名（`displayName`：插件名 · 脚本/可执行文件），次行显示事件与工具上下文，右侧保留来源、耗时与状态/阻断原因。
- 设置页钩子条目：插件 Hook、可导入 Hook 与只读（上游 zcode.json）Hook 点击打开详情弹窗（事件、匹配器、运行方式、命令、Shell、后台运行、超时时间、状态消息、来源文件、启用态）；可编辑 Hook 点击仍进入编辑表单（表单本身即完整详情）。
- 插件详情页的 hook 组件详情与钩子设置页条目详情的字段、顺序与文案完全一致：匹配器缺省显示「匹配全部」，运行方式显示本地化文案（Shell 命令/进程），超时时间按协议字段显示 `ms`/`s` 单位，来源统一为「来源文件」。

### 设置页条目详情

- 插件详情（已安装弹窗与商店详情共用 `PluginComponentGroups`）：mcp/技能/命令/hooks/agents 条目可点击；弹窗显示类型徽标、完整名称、完整描述；有内建翻译时默认显示翻译，并提供贴合在一起、形似开关的「原文 / 翻译」分段切换；hook 条目在有 `hookDetails` 时补充与钩子设置页一致的字段。
- 技能设置页单条详情使用同一描述解析器与「原文 / 翻译」分段切换；内建双语技能（设计根技能）的「原文」收敛为纯英文，避免中英两段重复出现。
- 子智能体设置：不可编辑条目（内置/插件/工作区）点击查看只读详情（作用域、来源、状态、模型、工具、技能、权限模式、轮数、所属插件、文件路径、诊断、系统提示词）；可编辑用户条目点击仍进入表单。
- 内建设计插件 `design-resources` 的 82 个技能新增中文描述映射（`DESIGN_SKILL_DESCRIPTION_ZH`，仅 zh-CN；en-US/fa-IR 显示原文），加上由既有 i18n 键覆盖的设计根技能，插件详情列出的 83 个技能在中文界面全部有译文。
- 插件详情面包屑与列表/详情标题使用同一展示名解析：无 market listing 的内置插件（如 node-repl-host）显示「Node REPL 宿主」，不回退 manifest 英文名。
- 技能描述解析：未加引号且含 ` #` 的 frontmatter description（如设计技能里的 `— #0a0c10` 颜色码）在 Host 侧不再交给严格 YAML 当注释截断，改用整行宽松读取，与 CLI/agent 看到的描述一致。

### 设计插件钩子超时

- `design-plugin/hooks/hooks.json` 的 `timeoutMs` 由 5000 调整为 20000：与官方一致，但 Windows Git Bash 冷启动经常超过 5s，导致内置钩子超时；`onError: "allow"` 已保证失败不阻断，调高只减少误报。

## 所有权与接口

- 时间线：`packages/ui/src/v4/ConversationTimeline.tsx` 管滚动来源与 guard；`timelineScrollAnchor.ts` 提供纯函数 `isViewportGeometryReflow`。
- 遮罩拦截：`ConversationTimeline.tsx` 根节点底部透明层。
- 工具摘要：`ToolCallBlocks/renderers/execute.tsx` 的 `getExecuteSummaryText(input, mode)`，`execute-group.tsx` 复用；失败染红在同一文件（secondaryText）与 `edit.tsx`（`fileNameClassName`）/`renderers.tsx`（`renderFileChip`）完成。流式入参判定统一走 `renderers.tsx` 的 `isToolCallInputStreaming`（读 `raw.v4Status`）；`ToolCallBlock` 通过 `ToolLayout.tsx` 的 `ToolInputWritingContext` 下发，动作类标签由 `ToolLayout` 统一替换，身份类渲染器传 `kindLabelMode="identity"`。
- 摘要悬停与失败统一着色：`packages/ui/src/styles.css` 的 `.summary-hover-text` / `[data-summary-failed]`；`ToolLayout.tsx` 把 `showFailureStatus` 传给 `ToolSummaryRow.tsx`；固定小尾巴与身份色通过 `data-summary-preserve-color` 保留。轮次状态行悬停在 `v4/ConversationTurnGroup.tsx` 的 `AssistantHistoryStatus`；可点击文件 chip 的光标在 `ToolCallBlocks/renderers.tsx` 的 `renderFileChip`。
- 读取/搜索展开：`ToolCallBlocks/renderers/read.tsx`、`search.tsx`；结果文本由 `ToolCallBlocks/renderers.tsx` 的 `extractToolCallOutputText` 统一提取（经 `shared.tsx` 导出）。
- 轮次操作汇总：`v4/conversationAssistantWorkItems.ts` 的 `collectAssistantOperationCounts` / `formatAssistantOperationSummary` / `formatAssistantWorkOperations`（WeakMap 缓存按行派生结果）；`v4/ConversationTurnGroup.tsx` 的 `AssistantHistoryStatus` 渲染。
- 合并组失败：`execute-group.tsx` / `changes-group.tsx` 统计子调用失败并设置 `showFailureStatus`；`cua-group.tsx` 内联失败字样。
- 添加上下文本地化：`packages/ui/src/mentions/providers/pluginsMentionProvider.ts`（复用 `pluginStoreListing.ts` 的内置名/描述解析）。
- 回复语言：`apps/zcode-cli/packages/core/src/runtime/helpers/runtime-reminders.ts` 的 `buildLanguageReminderBody`；文档 `docs/i18n/agent-reply-language.md`。
- 子代理快照：Host `packages/services/src/node.ts`（`readSubagentRuntimeConfig` 合并设置）；CLI `bootstrap/app/create-app.ts`（启动快照 + 每轮 loader）；`core/subagent/definitions.ts` 的 `AgentDefinitionsSnapshot.maxParallel` 与同文件席位闸门 `createSubagentSeatGate`；`core/subagent/runner.ts` 前台/后台入口占用席位。
- 设置：`validationAppSettings.ts`（`subagentMaxParallel` 唯一默认值 0）、`protocol.ts`、`subagent-runtime-config.ts`（ready 快照可选 `maxParallel`）、`test-ids.ts`。
- 编辑重发：UI `SessionPane.handleEdit`；CLI `zcode-protocol-v4/commands/handlers/canonical-intent-replay.ts`。
- 钩子弹层：`ui/v4/ConversationHookDetailsAction.tsx`（数据来自 `HookExecutionProjection.displayName` 等既有安全字段，不新增命令/路径到 wire）。
- 设置详情：`ui/settings/PluginComponentGroups.tsx`、`PluginStoreDetailView.tsx`、`SubagentsSection.tsx`、`HooksList.tsx`、`SkillsSection.tsx`、`PluginsSection.tsx`（详情面包屑）；翻译映射并入 `ui/src/lib/builtinSkillI18n.ts`（`DESIGN_SKILL_DESCRIPTION_ZH` 与双语原文覆盖），`pluginBuiltInDescriptions.ts` 复用。

## 验收

- 跟随态下缩放窗口/切换系统缩放：视图保持贴底，不出现需手动划回的离底状态。
- 子智能体会话离底时点击渐隐区不会命中后面消息；滚轮仍可滚动。
- Bash 调用带 description 时摘要按模式显示 description / 指令 / 两者，展开仍显示真实命令；结果框最高 10 行。
- 失败的工具调用摘要文字变红：执行工具染红描述或指令，编辑工具染红文件名与路径（`+N/-N` 不变）；类型标签与图标颜色不变。
- 悬停工具/思考摘要行时文字与图标加深；失败行悬停仍保持红色；子代理身份色与 `≈ tok` 不被覆盖。轮次「已工作/已出错」行悬停同样加深。
- 可展开工具摘要（终端等）悬停不改变光标；可跳转子代理/工作流/文件名 chip 悬停显示手型。
- 读取块展开能看到模型读到的文件文本（含行号），搜索块展开能看到 grep/glob 结果；无结果的失败卡片展开能看到错误正文。
- 终端块展开后描述/命令摘要仍显示；待办摘要标题使用 `text-foreground-subtle`。
- 模型流式书写工具入参时，所有动作类工具摘要显示「正在书写」；入参写完开始执行后恢复各自的「正在执行 / 正在编辑 / 正在读取 / 正在搜索」等标签，MCP、子代理类型等身份标签保持原样。
- 轮次结束/失败后，「已工作…」行后出现操作数量；同一文件多次读取/修改只计一次，失败写入不计入修改；无操作时只显示时长/状态。
- 在 `@` 面板搜索插件，`node-repl-host` 显示「Node REPL 宿主」及本地化描述（中文界面）。
- 选择目标回复语言后，提醒词包含「工具调用短动作描述也用该语言」，且不包含具体示例文案。
- 修改子代理模型（内置/插件）后，在已打开会话直接发下一条消息即用新模型；运行中的子代理不被中断。
- 「子代理并行数量」设为 N 后，下一轮起同一会话最多 N 个子代理同时运行，其余排队；改回不限后不再限制。
- 编辑历史消息、切换底部模型后重发：本轮用新模型，并在编辑消息之前出现模型切换标记。
- 钩子弹层能看到具体钩子名（插件 · 脚本）；设置页插件/只读钩子可点开详情。
- 插件详情的技能详情可切换原文/翻译；设计技能在中文下显示中文描述。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与相关单测通过。

## 风险与边界

- 席位闸门只在同一父会话内计数；跨会话不共享上限。
- 并行数量以「子代理执行结束」为释放点：后台子代理运行期间持续占位，长任务可能让后续子代理排队。
- 只读分享时间线不接入吸底与遮罩拦截修复。
- fa-IR 不维护：设计技能与新增 i18n 键在波斯语下回退原文/键名。
