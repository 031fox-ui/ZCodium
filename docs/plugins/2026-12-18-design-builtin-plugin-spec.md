# 内置 design 插件接入规格（官方 4.2 同步，v0.8.0）

> 关联：官方 ZCode 4.2.0 新增内置内容型插件 `design`（v0.8.0）。本次把插件本体与注册点接入审计版，并保留审计立场下的偏离。

## 1. 背景与决策

`design` 是官方 4.2 新增的纯内容型插件：把"做设计"的请求变成写入工作区的 HTML 设计稿、可交互原型与 HTML 演示稿（默认目录 `原型/`）。技能路由 create / redesign / interact / check / catalog / design-system / image / motion，随包 12 份 references、74 个设计骨架、23 个品牌设计系统、11 条 craft 指南、8 个第三方子技能，以及 7 个随包脚本与一个 SessionStart hook（`design-rules`，每会话注入约 110 字节指针）。

**决策：加入插件本体，跳过"浏览器设计模式点选修改"。**

- 插件本体审计干净：运行时脚本只用 Node 内置模块，零网络调用、零遥测；`audit.mjs` 只探测本机已装 Playwright/Chromium，不安装。与审计版"不连官方 CDN、不连官方云"立场不冲突。
- 与分叉架构天然契合：走本地 seed 分片，不触 CDN/遥测；默认关闭，不改变现有用户行为。
- 填补功能空白：分叉有 `visualize`（对话内交互视图）与 `presentations`（.pptx），缺 HTML 设计稿/原型这条线。
- 代价可控：SEA 必需 seed 路径仅 22 项，体积主要在 5.6 MB 的 `design-resources/`（按需读取）。

**跳过项**：上游另有一个独立特性——浏览器"设计模式"点选修改（`packages/design-runtime` + UI + desktop preload bridge + 共享协议 + E2E），体量远大于插件本体，是"回写用户源文件"链路，需独立 spec 排期。插件自带降级路径，不实现它不影响本插件可用性。

## 2. 事实源与版本

| 事实源 | 值 |
| --- | --- |
| `packages/design-plugin/package.json` | `@zcode/design-plugin` 0.8.0 |
| `packages/design-plugin/.zcode-plugin/plugin.json` | 0.8.0，author `ZCode` |
| `official-plugin-definitions.ts` | 条目 `design` 0.8.0，`requiredSeedPaths = OFFICIAL_DESIGN_REQUIRED_SEED_PATHS` |
| `sea-official-plugin-assets.mjs` | 条目 `design` 0.8.0，`requiresRuntime: false` |

四处版本须保持一致（`build-sea.test.mjs` 的 "keeps SEA official plugin versions aligned" 机械对照 package / plugin manifest / SEA）。

## 3. 注册点（9 处）

1. `packages/design-plugin/` 插件本体（389 文件；排除官方 `test/` 76 文件与 `.claude-plugin/`）。
2. `official-plugin-definitions.ts`：`OFFICIAL_DESIGN_REQUIRED_SEED_PATHS`（22 项）+ 定义条目；`defaultEnabled` 不声明（默认关闭），图标用本地 `OFFICIAL_PLUGIN_ICON`（data: SVG），不取官方 CDN。
3. `sea-official-plugin-assets.mjs`：`requiresRuntime: false` + 22 项 `requiredSeedPaths`。
4. `packages/desktop/scripts/prepare-agent-node-bundle.mjs`：staging 条目（`requiresRuntime: false`）。
5. `packages/server/src/remote/zcodeAgentOfficialPluginAssets.ts`：包名 `design-plugin` + 22 条必需相对路径。
6. `packages/ui/src/lib/builtinSkillI18n.ts`：插件名 `design`、路径标记 `/design-plugin/`、技能描述键 `design`。
7. `packages/ui/src/i18n/locales/{en-US,zh-CN}.ts`：`settings.skills.builtIn.design.description`（fa 不补，回退显示键名）。
8. `.gitattributes` / `.oxfmtrc.json`：`design-resources/**` 按字节保真、格式检查忽略。
9. `pnpm-lock.yaml`：`apps/zcode-cli/packages/design-plugin: {}` importer。

## 4. 审计立场下的偏离

- 删除 `.claude-plugin/plugin.json`（分叉插件一律只有 `.zcode-plugin/`）。
- `plugin.json` 的 `author.name` 改为 `ZCode`；删除 `description_i18n`（EN 回退到 manifest，仅 zh-CN 覆盖走 listing）。
- listing 不设官方 CDN 图标，复用本地 `OFFICIAL_PLUGIN_ICON`。
- 改写 `references/image.md`：去除"需关联 Z.ai 账号 / Coding Plan / Seedream"引导，改为工具无关——生图由用户已装并启用的任意 image-generation 工具提供，缺失时降级到用户自有图片/工具取图/手绘 SVG，并明确标注为占位待替换。
- 不随包 `test/`（分叉 bundled 插件均不带测试目录）。

## 5. 第三方许可

`design-resources/` 含来自 8 个上游的 5.6 MB 内容（混合 Apache-2.0 / MIT），按 `third-party/SPEC.md` 登记：

- `third-party/copied-components.json` 追加 8 条（open-design design resources、html-ppt deck templates、Zara Zhang html-ppt deck templates、frontend-slides skill、gstack design skills、brand-guidelines skill、frontend-design skill、taste-skill），每条绑定上游 LICENSE 原文快照。
- `third-party/upstream/` 复制对应 8 份许可原文（按 sha256 命名）。
- 许可材料完整性与新鲜度由 `node scripts/licenses.mjs check` 核验；本次在 Windows 宿主上 `pnpm -r ls` 触发 EMFILE，属环境限制，需在具备文件句柄余量的环境重跑确认。

## 6. 验收

1. `build-sea.test.mjs` 的版本对齐用例通过（含 design）。
2. `bundled-plugins-resilience.test.ts` 全绿（design 随包 389 文件使单次 seed 从约 5s 升至约 7s，已为该重 seed 套件放宽 `testTimeout` 至 30s）。
3. `architecture:check --changed` 0 违规（design-resources 的源码文件经 upstream-snapshot 登记为官方原样豁免）。
4. `pnpm typecheck`、`pnpm lint` 通过。
5. 桌面/远端/SEA 三条 seed 链路均登记 design，启用后能 seed 出完整技能与资源。

## 7. 不在本次范围

- 浏览器"设计模式"点选修改（`packages/design-runtime` 等）：独立 spec。
- `official-plugin-runtime.test.ts` 的 1 个 Windows 路径分隔符失败为预存在环境问题，非本次引入。
