# 设置页对齐官方 4.2：浏览器控制与远程设备

## 背景

官方 ZCode 4.2（`zai-org/ZCode` 4.2.0）在设置页调整了基础分组的组织方式，并新增了若干设置项与行为。本仓库此前只同步了部分结构，缺少以下内容：

- 「常规」页顶部仍显示语言徽标（「系统默认」等），官方已移除。
- 侧边栏「远程设备」位置与图标与官方不一致：官方把它放在「电脑控制」之后，图标为 `HardDrive`。
- 「浏览器控制」缺少官方两项设置：「默认浏览器」与「打开方式（单击 HTML 文件时在内置浏览器中打开）」，以及对应的文件树单击行为。
- 官方的「默认浏览器」在选中 Chrome / Edge 时还会显示扩展连接状态、安装步骤、打开扩展目录与扩展页；此前本仓库未移植 Chrome 扩展桥接，缺少这些行为。
- 「远程设备」缺少官方「偏好设置」分区中的「隐藏项目行设备名」，且「新建连接」按钮仍在页面顶部。
- 「新建连接」弹窗缺少官方新增的部分能力。

## 产品规则

### 常规

- 「常规」页顶部不再渲染语言徽标；语言切换仍由侧边栏页脚与「外观」页承载。

### 侧边栏顺序与图标

- 基础分组顺序为：常规、外观、模型服务、浏览器控制、电脑控制、远程设备、键盘快捷键、工作区搜索范围。
- 「远程设备」图标使用 `HardDrive`，与官方一致；仅桌面端显示。

### 浏览器控制

- 「启用浏览器控制」开关之后新增「默认浏览器」下拉：`内置浏览器`（默认）/ `Google Chrome` / `Microsoft Edge`，持久化到本机 `AppSettings.browserUseDefaultBrowser`。
- 官方的 Chrome / Edge 选择会驱动浏览器扩展桥：用户在 Chrome/Edge 安装「ZCode 浏览器连接器」后，Main 通过 `127.0.0.1` WebSocket 建立扩展 backend，Host 把它与内置浏览器一起写入 discovery；扩展 descriptor 按握手元数据标注 `browserName`，「默认浏览器」设置写入 `defaultBrowserName`，CLI 选择只允许用户选中的浏览器，不会静默回退到内置浏览器或另一扩展。
- 扩展连接状态、安装步骤、打开扩展目录与扩展页均移植自官方，并遵守 ZCodium 无遥测约束：扩展与桥只监听回环地址，不采集或上报任何遥测，详见 `docs/browser-use/chrome-extension-backend-spec.md`。
- 新增「打开方式」分组，含开关「单击 HTML 文件时在内置浏览器中打开」，持久化到本机 `AppSettings.fileTreeHtmlClickOpensBrowser`（默认关闭）。
- 开关仅桌面端渲染，且固定读写本机 base host 设置，远端 workspace 下也不写到远端。

### 文件树单击行为

- 开启时：文件树单击本地 `.html` 文件在内置浏览器打开（复用现有 `createWorkspaceFileTreeHtmlBrowserUrl` 与 `onOpenBrowserUrl`）。
- 关闭时：沿用源码预览。
- 远端 workspace 文件、已删除（git deleted）虚拟文件始终走源码预览。
- 右键菜单「在浏览器中打开」始终保留，且不受该开关影响；右键「打开」始终打开源码预览。

### 远程设备

- 「偏好设置」分区新增「隐藏项目行设备名」开关，文案与官方一致；值为本地 UI 偏好，持久化到 localStorage（`hideProjectDeviceNames`），不写 Host、不跨设备同步。
- 项目行仅在桌面端隐藏设备名，悬停仍可通过 tooltip 查看；手机与完整身份详情保留设备名。
- 「+新建连接」按钮位置按官方 4.2：有连接线路或已识别设备时在页头提供；列表为空且无待处理线路时只在空态区底部提供。

### 新建连接弹窗

- 首屏改为设备选择：搜索并列出已保存设备（含最近目录与连接状态）、SSH config Host、WSL 发行版、运行中容器，底部提供各类型「新建连接」入口；选中已保存设备/目标直接连接，缺少凭据的 SSH alias 回到表单补全。
- 步骤条按官方简化为「选择设备 → 连接 → 选择目录」三步；从设置 › 远程设备等设备管理入口（`completion: "device-management"`）不显示步骤条，直接进入默认 SSH 表单（提供连接类型分段切换与「从 SSH config 导入」），提交按钮文案为「添加并连接」，后端/关闭返回结束流程；该入口只发现当前类型候选，切换类型后再发现。
- 表单支持 `collectRemoteFormFieldErrors` 的内联字段错误与焦点定位；SSH 主机框支持粘贴 `user@host[:port]` / `ssh` 命令解析；关联 alias 以标签展示。
- 连接成功页展示已连接状态、设备名/线路名/版本，支持设备改名（`renameSource`）、最近远程目录快捷入口与「稍后选择」。
- 数据同步入口等依赖本仓库缺失服务的部分不渲染，不新增占位 UI；保留本仓库既有的技能/MCP/插件同步入口。

## 所有权与接口

- `packages/shared/src/protocol.ts` 与 `validationAppSettings.ts`：`fileTreeHtmlClickOpensBrowser`、`browserUseDefaultBrowser` 的唯一 schema 与默认值来源。
- `packages/shared/src/browser-use/backend.ts`：`browserUseDefaultBrowserSchema`、选项、默认值，以及扩展 `browserName` / `defaultBrowserName` / 扩展页 URL 常量。
- `packages/shared/src/platform.ts`：`ChromeExtensionBridgeStatus`、打开扩展目录 / 扩展页的平台接口，桌面端经 `IPlatformService` 暴露。
- `packages/desktop/src/main/browserView/chromeExtension/`：Chrome 扩展桥接、后端、连接、descriptor 与 IPC；唯一事实源在 Main，Host 只持有快照。
- `packages/desktop/src/host/browserControlMainBridge.ts`：合并 IAB 与扩展 descriptor，按默认浏览器设置写入 `defaultBrowserName`，并把扩展命令转发给 Main。
- `packages/ui/src/settings/DefaultBrowserSettings.tsx`：默认浏览器下拉与扩展连接行，经 `ISettingService` 读写本机设置、经 `IPlatformService` 读取桥接状态与打开目录/扩展页。
- `packages/ui/src/settings/FileTreeHtmlOpenSetting.tsx`：HTML 单击打开开关，同一服务读写。
- `packages/ui/src/workspace-file-tree/WorkspaceFileTreeRowView.tsx`：唯一决定单击行为的位置；设置值由 `WorkspaceFileTree` 从本机设置读出后逐层传入。
- `packages/ui/src/store/index.ts`：`hideProjectDeviceNames` 本地偏好 owner，localStorage 持久化并参与跨窗口广播。
- `packages/ui/src/project-sidebar/ProjectSidebarNode.tsx` 与 `ProjectNodeContent.tsx`：消费隐藏偏好渲染设备名。

## 验收

- 常规页无语言徽标；侧边栏「远程设备」位于「电脑控制」之后并使用 HardDrive 图标。
- 浏览器控制页在桌面端显示「默认浏览器」下拉与「打开方式」开关；切换后重启仍保持所选值。
- 默认浏览器选 Chrome/Edge 时显示扩展连接行：已连接显示「已连接」；未连接显示安装步骤、扩展页链接与扩展目录；端口占用时显示不可用，不提供打开目录入口。
- 安装扩展后，CLI 的默认浏览器与 URL 选择只会命中用户选中的扩展，不回退到内置浏览器或其他扩展。
- 开启 HTML 单击打开后，文件树单击本地 `.html` 进内置浏览器；关闭后进源码预览；远端 workspace 与右键菜单行为不受影响。
- 远程设备页「隐藏项目行设备名」开关生效：项目行不显示设备名，悬停可见；关闭后恢复。
- 「+新建连接」按钮按官方在有连接时位于页头、空列表时位于底部空态区，空列表时仍可新建。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed` 与相关单测通过。
