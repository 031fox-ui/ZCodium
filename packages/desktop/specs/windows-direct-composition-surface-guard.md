# Windows DirectComposition 画面错位防护

## 背景与根因

- Windows 上 Chromium 的 ANGLE Direct3D 11 后端通过 DirectComposition 呈现窗口内容。GPU 进程会为每个顶层窗口创建一个名为 `Intermediate D3D Window` 的子 HWND 承载实际画面；浏览器侧的布局、输入与命中测试仍以顶层窗口客户区为准。
- Chromium 的 `ChildWindowWin::Resize` 只使用 `SWP_NOMOVE` 调整该子窗口大小，从不复位位置。该子窗口在尺寸 / DPI / 窗口被外部程序远程调整的过程中被挪位后，后续 resize 会把旧偏移永久保留：表现为内容整体向左或向右偏移、一侧被窗口边缘裁掉、另一侧露出窗口底色，而鼠标点击仍命中原客户区中的真实控件位置。
- 已验证的同类问题：Chromium issue [580293057](https://issues.chromium.org/issues/580293057) 记录了相同症状，并确认对 `Intermediate D3D Window` 执行 `SetWindowPos(child, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)` 可立即恢复渲染。OpenUU 单应用远程窗口模式会持续对 ZCodium 顶层窗口调用 `SetWindowPos` 调整几何，是当前仓库环境中的稳定触发场景。

## 产品规则

- 仅 Windows 生效。主窗口在 `resize` / `resized` / `moved` / `show` / `restore` / `maximize` / `unmaximize` / 全屏切换以及显示器 DPI、工作区变化后，检查其 `Intermediate D3D Window` 子窗口左上角是否位于顶层窗口客户区原点。
- 偏移时只调用 `SetWindowPos` 把子窗口移回客户区原点，固定使用 `SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE`：不改变大小、层级和激活状态，不 reflow、不 reload renderer、不重建窗口。
- 子窗口不存在、koffi 或 `user32.dll` 不可用时静默跳过；首次加载失败只记录一条 warn，不影响窗口创建与用户操作。
- 该防护与既有 `attachWindowsWindowRepaint` 的全窗重绘兜底共存：`attachWindowsWindowRepaint` 负责补齐最后一帧重绘，本防护唯一负责原生子窗口位置复位。
- 不改渲染协议、不改 renderer、不引入平台分支到共享包。

## 所有权与接口

- `packages/desktop/src/main/desktopWindowsD3dSurfaceGuard.ts`：唯一 owner。负责延迟加载 koffi、绑定 `user32.dll`、计算子窗口相对客户区偏移、生命周期事件与定时重试。
- `createBrowserWindow`（`desktopWindowChrome.ts`）：在主窗口创建时挂载防护，并注入现有 `screen` 作为显示器指标事件源。
- `koffi` 作为 `@zcode/desktop` 的直接运行时依赖：主进程 bundle 继续将其外部化，`electron-builder.config.js` 现有 `asarUnpack: node_modules/koffi/**` 负责原生 `.node` 解包。
- 单元测试覆盖偏移判定、`SetWindowPos` 参数、非 Windows / 窗口销毁 / API 缺失等边界。

## 验收

- 单测：子窗口相对客户区原点偏移时，恰好调用一次 `SetWindowPos` 且参数为 `(child, null, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)`；无偏移时零调用；非 win32、窗口已销毁、koffi 加载失败时不抛错。
- 集成验证：在独立 Electron 测试窗口上手动把 `Intermediate D3D Window` 移离原点，触发防护后 `GetWindowRect` 恢复为与客户区原点对齐。
- OpenUU 单应用窗口模式连续拉伸 ZCodium 后，画面不再出现整体左右偏移与单侧底色条，点击位置与显示位置一致。
- `pnpm typecheck`、`pnpm lint` 与目标单测通过；重新打包后 `resources/app.asar.unpacked/node_modules/koffi` 存在且防护可加载。

