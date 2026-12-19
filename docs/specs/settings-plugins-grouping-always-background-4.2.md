# 设置页对齐官方 4.2：插件页文案与图标、工具分组归位、子智能体总在后台

## 背景

对照官方 ZCode 4.2（`remotes/official/main`，`82a618d4 chore: sync ZCode source v4.2.0`），本仓库设置页仍有三处未同步，且 CLI 子智能体“并行”实际未生效：

- 「插件」页「浏览插件」按钮沿用旧文案与独立 i18n key，官方已改为「浏览插件市场」（复用 `chat.plugins.browseMarketplace`）。
- 插件图标在 `PluginIcon` 内部被缩到容器的 2/3，且容器缺 `overflow-hidden`；`WorkspacePluginPreview` 又用 `[&>img]:size-4` 覆写图片尺寸，导致图标偏小、圆角不裁切。官方 4.2 图片铺满容器、由容器裁切圆角，调用方不覆写 img 尺寸。
- 「常规」页的「分组探索工具 / 分组终端命令 / 分组文件更改」应归入「行为与工具」页最底部，且三者默认关闭（原默认：探索/终端开，文件更改关）。
- 「行为与工具」缺失官方的「子智能体总在后台运行」开关。这条能力在官方 4.2 是 Agent 并行工作的基础：本地 Agent 默认前台执行，工具批次虽 `Promise.all` 并行，但父回合是屏障（`turn-tools` 里 `await executeTools`），必须等全部子代理结束才能继续；这就是“并行子代理看起来只有结束后才能继续”的根因。

## 产品规则

### 插件页

- 已安装列表头按钮与空状态主按钮文案均为「浏览插件市场 / Browse plugin marketplace」，统一走 `chat.plugins.browseMarketplace`；删除不再使用的 `settings.plugin.plugins.browse`（仅 en-US / zh-CN 清理，fa 不维护）。
- `PluginIcon`：`<span>` 容器补 `overflow-hidden`，`<img>` 用 `size-full object-contain` 铺满容器；圆角由容器裁切。
- `WorkspacePluginPreview` 缩略图与下拉项不再用 `[&>img]:size-4` 覆写图片尺寸，沿用 `PluginIcon` 的尺寸规则。

### 工具分组设置

- 三项「分组探索工具 / 分组终端命令 / 分组文件更改」从「常规」迁到「行为与工具」页最底部（独立卡片），props 与处理函数一并迁移。
- 三项默认值统一改为关闭：`validationAppSettings` 的 schema 默认与 UI 兜底常量（`conversationAssistantWorkItems`、`SettingsPage` 初值/读取 `?? false`、`SessionPane` 读取）保持一致，均 false。

### 子智能体总在后台运行（恢复官方 4.2）

- 新增设置键 `agentAlwaysBackgroundEnabled`（App settings schema `z.boolean().default(true)`；patch schema 可选）。
- 全链路：Host `resolveSessionRuntimePreferences` 读设置 → 协议 `zcodeSessionRuntimePreferencesResultSchema` → bootstrap `SessionStartupPreferences` / runtime-config `subagents.alwaysBackground` → core `resolveRuntimeAgentAlwaysBackground` 决定 Agent 工具形态。
- 语义：缺省开启。Agent 每次调用在后台启动，立即返回 `async_launched`，父回合不再被阻塞；完成结果在之后回合以通知送回。关闭时由模型选择：默认前台，模型要求时才后台（即旧的 `run_in_background` 形态）。
- 两套 Agent 输入 schema 并存：开启（缺省）时 `AgentInputSchema` 不含 `run_in_background`（非 strict，模型误传会被丢弃）；关闭时 `AgentInputWithBackgroundSchema` 含可选 `run_in_background`。工具描述 bullet 随形态切换。
- `workflow_child` 结构性禁用（`/expert` 节点只读一次回合回复，后台完成通知无读取方，结果会丢），不看开关。
- 仅对新建会话与冷恢复会话生效；已存在的 Runtime 保持原值。
- 两个工具注册入口（`helpers/runtime-tools.ts` 首次装配、`methods/embedded-search-branch.ts` 分支刷新）必须用同一 `resolveRuntimeAgentAlwaysBackground` 推导，否则刷新会把 Agent 换成另一种形态。

## 所有权与接口

- `packages/shared/src/validationAppSettings.ts`：`agentAlwaysBackgroundEnabled` 唯一 schema 默认值；三项 `toolGrouping*Enabled` 默认值来源。
- `packages/shared/src/protocol.ts`、`packages/shared/src/zcode-protocol/index.ts`：运行时偏好字段与解析边界（缺省 true）。
- `packages/shared/src/test-ids.ts`：`TID_SETTINGS_AGENT_ALWAYS_BACKGROUND_SWITCH`。
- `packages/services/src/node.ts`：Host `resolveSessionRuntimePreferences` 读设置并下发。
- `apps/zcode-cli/packages/bootstrap/src/app/runtime-config.ts`：`subagents.alwaysBackground` 透传；`zcode-protocol/server-operations.ts`：把 startupPreferences 写入 runtimeConfig 与 session record；`server-types.ts`：record 字段。
- `apps/zcode-cli/packages/contracts/src/tools/agent.ts`：两套 Agent 输入 schema；`interfaces/subagent.port.ts`：`SubagentLaunchRequest.alwaysBackground`。
- `apps/zcode-cli/packages/core/src/runtime/helpers/tool-allowlist.ts`：`resolveRuntimeAgentAlwaysBackground` 唯一推导；`tool/handlers/agent.ts`：`createAgentHandler(alwaysBackground)`、`createAgentToolEntry/createTaskToolEntry`；`subagent/runner.ts`：`launch` 的 always-background 分支；`runtime/types.ts`：`subagents.alwaysBackground`。
- `packages/ui/src/settings/AgentBehaviorSection.tsx`：开关 UI；`SettingsPage.tsx`：读写接线；`i18n/locales/{en-US,zh-CN}.ts`：文案。

## 审计

- 无遥测、无官方 CDN/云依赖；所有改动为本地设置与运行时行为，不下发任何用户数据。
- 新增的是官方本就有的本地开关，不引入外部服务。

## 已知未纳入

- 独立 CLI 的 `--agent-always-background on|off` 参数未移植：桌面端走设置项；独立 CLI（TUI/headless）因缺省 true 已默认后台运行，仅缺少显式关闭的命令行入口。后续如需按需关闭可补该 flag。
- data-sync / extension-slots 等大子系统仍未纳入（沿用既有偏差文档结论）。

## 验收

- 插件页按钮文案为「浏览插件市场」；插件图标铺满容器、圆角裁切，详情/卡片/列表/下拉各处大小与官方一致。
- 「行为与工具」页最底部出现三项工具分组开关；三项默认均为关闭，切换后可持久化并在会话中生效。
- 「行为与工具」出现「子智能体总在后台运行」开关，默认开启；关闭后模型可选前台/后台；重启恢复的会话沿用新值，活跃会话保持原值。
- 缺省（开关开）时派发多个子代理：父回合立即返回、子代理后台并行执行，完成后以通知送回；关闭后跑旧前台形态。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与相关单测通过（core 子代理/工具契约、shared 协议与 settings schema、UI 插件与设置）。
