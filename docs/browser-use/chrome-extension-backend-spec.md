# Chrome 扩展浏览器后端规格（ZCodium 移植版）

## 目标

把官方 ZCode 的「ZCode 浏览器连接器」Chrome/Edge 扩展与 Main 进程桥接移植进 ZCodium，使用户在系统 Chrome/Edge 中加载扩展后，Agent 的浏览器控制可以把该浏览器作为 backend，与内置浏览器（IAB）并列出现在 discovery 中。

## 遥测与隐私约束

ZCodium 是去除遥测的发行版，本移植必须遵守 `packages/desktop/specs/no-telemetry.md`：

- 官方扩展源码与桥接模块经审计，只包含本地回环通信，不包含 ARMS、OpenTelemetry、事件上报或任何外部数据收集。
- 扩展只连接 `http://127.0.0.1:<port>/ping` 与 `ws://127.0.0.1:<port>/zcode-browser-bridge/v1`，`manifest.json` 的 `host_permissions` 只声明 `http://127.0.0.1/*`。
- 桥接服务只监听 `127.0.0.1`，握手校验 Host/Origin，不向任何外部地址发送请求。
- 扩展本地只保存随机 `instanceId`（`chrome.storage.local`）与窗口/分组标识（`chrome.storage.session`），不包含用户内容或遥测。
- 回归保护：`packages/desktop/tests/no-telemetry.test.mjs` 扫描扩展资源与桥接源码，禁止外部 http/https 目标及遥测关键词。

## 架构与所有权

```text
Chrome/Edge + ZCode 浏览器连接器
        │ 127.0.0.1 WebSocket（/zcode-browser-bridge/v1）
        ▼
Main：ChromeExtensionBridgeServer（端口 47821-47824）
        │
        ├─ ChromeExtensionBrowserBackend：会话/tab/CDP 透传，唯一事实源
        ├─ descriptor：type=extension，metadata.browserName / provider
        └─ IPC：状态查询、打开扩展目录、打开扩展页
        │ Main → Host：browser-extension-backends-changed（descriptor 快照）
        ▼
Host：browserControlMainBridge
        ├─ list()：IAB descriptor + 扩展 descriptor，按设置写 defaultBrowserName
        └─ execute()：扩展 browserId 原样转发 Main，由 Main 校验代次与在线状态
        ▼
CLI/Agent：只选择用户默认浏览器对应的扩展，不静默回退
```

- Main 是扩展连接、会话、tab 与执行路由的唯一事实源；Host 只缓存 Main 推送的 descriptor 快照。
- IAB 身份仍由 Host 持有（`iab:${randomUUID()}`）；扩展 descriptor 的代次由 Main 管理，Host 不重复做过期裁决。
- 设置「默认浏览器」每次 discovery 现读，不缓存。设为 Chrome/Edge 时，Host 给所有 descriptor 写入 `defaultBrowserName`；CLI 的 `selectableBrowsers` 只保留 `metadata.browserName` 匹配该名称的扩展，找不到时返回可操作错误，不回退到 IAB 或其他浏览器。

## 连接与执行顺序

1. Main 启动后（E2E 除外）启动桥接并监听候选回环端口；若用户已加载过扩展，则把随包扩展同步到稳定目录（`browser-extension`），只对已安装目录执行版本对齐。
2. 用户在 Chrome/Edge 加载扩展后，扩展握手上报浏览器名与版本；Main 生成 descriptor 并通过 `HostMessageTypes.BrowserExtensionBackendsChanged` 广播给所有窗口 Host。
3. Host 的 discovery 返回 IAB + 在线扩展；设置默认浏览器后写入 `defaultBrowserName`。
4. Agent 选择浏览器时命中扩展 descriptor；命令经 Host 转发 Main，`ChromeExtensionBrowserBackend` 通过 CDP 执行，结果带 `backendType: "extension"` 的响应 meta。
5. 用户取消 Chrome 调试栏、断线或端口被占用时，对应扩展 descriptor 立即移除；Host 快照同步更新。

## 界面行为

「浏览器控制 › 默认浏览器」选中 Chrome/Edge 时，渲染 `ExtensionBrowserConnectionRow`：

- 已连接：显示「已连接」状态。
- 未连接：显示「未安装扩展」提示、安装步骤（扩展页地址可点击）、扩展目录路径与「打开扩展文件夹」。
- 端口被占用：显示不可用状态，隐藏打开目录与安装步骤。
- Web/手机端没有桌面桥接方法时不渲染该行。

## 与官方源码的适配差异

- ZCodium 的 `BrowserCommand` 协议没有 `openScope` / `releaseScope`，扩展后端移除这两个 `capability_unsupported` 分支，避免引用不存在的方法。
- 键盘事件统一走 CDP `Input.dispatchKeyEvent`；为兼容官方扩展视图，保留 `ControlledViewKeyInputEvent`、`dispatchKeysViaCdp` 与可选 `sendInputEvent` 接口形状，executor 不改变按键实现。
- `sanitizeBrowserMetaUrl` 统一放在 `browserCommandState.ts`，由 IAB 与扩展后端共用，`browserGuestManager` 保留再导出以兼容既有导入。
- IAB descriptor 的身份仍由 Host 创建，未迁移官方的 Main 侧 `getBackendIdentity`，以保持既有 Host/窗口生命周期不变。
