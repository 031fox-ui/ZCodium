# 子智能体设置页对齐官方 4.2（作用域重构首个落地页）

## 背景

官方 4.2 的「User / 工作区 / 远程设备」作用域菜单不是子智能体页独有，而是统一地基
`packages/ui/src/settings-scope/`：Hooks、Plugins、MCP、Skills、Commands 与 Subagents
共用同一套 `useSettingsScope` / `PluginScopeMenu` / 设备分组菜单。本仓库此前 `settings-scope`
目录已随源码同步存在（约 99%，缺 `CONTRACT.md`），但无任何消费者；子智能体页仍用旧的
`useConfigWorkspaceTargets + useState` 平铺作用域。

本轮把**子智能体设置页**作为作用域重构的首个落地页对齐官方 4.2，并增补它依赖的横切地基；
其余设置分区保留旧的平铺作用域菜单，留待后续逐页同步。

## 本轮同步内容

- **settings-scope 地基**：补 `CONTRACT.md`；`architecture-policy.yaml` + `module.ts` 登记
  `settings-scope` 模块（requires：services/shared/ui/conversation-workspace-target/
  project-presentation/workspace-config-catalog）；`useSettingsScope` 适配本地
  `useConfigWorkspaceCatalog(){targets,loading}`。
- **子智能体页 `SubagentsSection.tsx`**：替换为官方 2006 行版本——设备分组作用域、远端
  「用户」scope（经 source-settings attachment）、离线 fail-closed、表单设备归属、
  内置模型三态（Default / Follow main model / 具体模型）、逐行并发操作态、#441 实时表单校验、
  工作流瓦片脸头像；保留本仓库对 general-purpose / Explore 描述的本地化。
- **`PluginScopeMenu`**：三态分派——传 `groups` 走官方设备分组版（子智能体页面级）；
  传 `workspaceOptions` 走官方平铺版（记忆页）；其余旧调用方走**保留的本地平铺旧版**，
  保证 Hooks/插件/各表单视觉与行为零变化。
- **store**：`subagentsStore` / `subagentsContextStore` 采用官方 authority 缓存判定、
  `refreshLoadedSubagentsStoreForWorkspace({scope})`、`refreshSubagentsStoreForRemoteWorkspaces`、
  4 参 `getSubagentsContextKey`；`useWorkspaceServices` 增可选 `{unscopedServices,forceUnscoped}`。
- **shared**：`subagents-types.ts` 增 `inheritParentModel`、`BUILT_IN_SUBAGENT_NAMES`、
  `BUILT_IN_MODEL_DEFAULTS_REVISION`、`parseBuiltInModelInheritParent`。
- **UI 组件**：`WorkflowAgentFace`/`workflow-face-motion`/`subagentColors` 采用官方版
  （新增 `idle` 状态、`AgentResultBadge`、`SubagentCollectionIcon`、`SUBAGENT_WORKFLOW_COLOR`）。
- **i18n**：en-US/zh-CN 新增 `settings.subagents.model.defaultBuiltIn(.tooltip)`、`followMain`、
  `settings.scope.{localDevice,deviceOffline,deviceConnecting,projects,searchProjects,noMatchingProjects}`、
  `settings.machine.unknownRemote`（fa 不维护，缺失回退键名）。
- **visual-judge 移除**（配合阶段A）：四款文档插件不再提供 `agents/visual-judge.md` 子代理。

## 审计结论

- **无遥测 / 无官方 CDN / 无官方云**：settings-scope、SubagentsSection、PluginScopeMenu、
  subagents store 均不引入遥测、不访问 `zcode.z.ai` 或任何官方云；远端「用户」仅经本机
  `source-settings` attachment 在 127.0.0.1 回环链路上读写。
- **审计有利**：内置模型「跟随主模型」（`inheritParentModel`）与 visual-judge 子代理移除，
  共同去掉了官方账号模型 / 外部 VLM 依赖，符合审计版定位。

## 偏离与后续

- **pluginManagementStore 未工厂化**：本轮仅给 `initialize` 增加可选 `authorityKey` 类型占位，
  未引入官方 `useScopedPluginManagementStore(pluginService)` 多实例工厂。子智能体页只用其读取
  插件 inventory，故按 workspace 缓存足够；**完整 authority keying 与工厂化留待同步 PluginsSection
  那一轮收口**，避免波及插件市场/插件管理等 13 个消费文件。
- **其余设置分区仍用本地旧平铺作用域菜单**：Hooks/Plugins/MCP/Skills/Commands/Memory 通过
  `PluginScopeMenu` 的 legacy 回退保持原状，后续逐页切换到 `groups` 设备分组。
- **单测退役**：官方已退役 `packages/ui/test/subagentsSection.test.ts`（改为 E2E SE-01..06/
  SE-INH/SE-REV 覆盖）。本仓库同步退役该 App 级测试；保留 E2E
  `packages/desktop/test/e2e/settings/settings-subagent-create-edit-persistence.test.ts`，
  并新增 `packages/ui/test/pluginScopeMenuDispatch.test.ts` 覆盖作用域菜单三态分派。

## 打包清单清理（补丁）

阶段A 移除 `agents/visual-judge.md` 时，以下打包/发布链路仍把它当必需资产，导致 `pnpm bundle:desktop` 失败；本补丁一并清理：

- `packages/desktop/scripts/prepare-agent-node-bundle.mjs`：四款文档插件 `requiredSeedPaths` 去掉 `agents/visual-judge.md`。
- `apps/zcode-cli/packages/cli/scripts/sea-official-plugin-assets.mjs`：同上，并把 documents/pdf/presentations/spreadsheets 版本对齐本地补丁版（0.2.2 / 0.2.4 / 0.2.4 / 0.2.3）。
- `packages/server/src/remote/zcodeAgentOfficialPluginAssets.ts`：远端部署资产清单去掉四个 `*-plugin/agents/visual-judge.md`。
- `presentations` 的 `description_i18n` 去掉“视觉验收评审 Agent”表述；`subagentsMentionProvider` 注释同步。
- 测试：`build-sea.test.mjs`、`sea-official-plugin-assets.test.mjs`、`core/subagent-effective-selection.test.ts` 去掉 visual-judge 断言/读取；E2E `SE-04`（依赖 `documents:visual-judge`）退役。

## 验证

- `pnpm typecheck`：通过。
- `pnpm architecture:check --changed`：通过（0 违规）。
- 相关单测：`pluginScopeMenuDispatch`、`pluginSettingsSection`、`workspaceCatalogContextStores`、
  `subagentsStore`、`settingsSubagentRowContent`、`subagentReasoningFieldInteraction`、
  `workflowAgentFace` 通过。
- `pnpm lint`、`pnpm fmt:check`：见提交说明（仓库既有大量与本轮无关的历史失败另行处理）。
