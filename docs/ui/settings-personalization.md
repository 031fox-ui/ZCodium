# 设置页「个性化」（用户自定义指令）

## 背景

用户自定义指令（Personalization）：用户写一段全局指令，Agent 在后续所有会话中都遵守。
落点是设置页「Agent 能力」分组的第一项「个性化」，图标 `User`，点击后单层直达编辑器，
不经过列表入口 → 二级编辑页的跳转。

本功能由上游 ZCode 的同名能力移植而来，路径与命名按 ZCodium 的本机数据根调整：
本仓 CLI 读取的是 `~/.zcodium/AGENTS.md`，而非上游的 `~/.zcode/AGENTS.md`。

## 单一事实源：`~/.zcodium/AGENTS.md`

编辑器读写的文件就是 CLI 已有的用户级默认指令文件，不新增存储：

- CLI 侧 `apps/zcode-cli/packages/adapters/src/context/index.ts` 的 `resolveUserInstructions`
  已把 `{home}/.zcodium/AGENTS.md` 作为 `scope: "user"` 的指令源，与 workspace `AGENTS.md`
  一起注入每个会话的 Request User Context，读取上限 100KB，超出截断。
- 保存即生效于后续所有会话，无需协议或 CLI 改动；文件缺失或内容为空等价于未配置。
- home 解析必须与 CLI adapter 完全一致：`HOME || USERPROFILE || os.homedir()`。
  不使用 `ZCODE_DATA_BASE_DIR`，也不使用 `ZCODE_DESKTOP_HOME_DIR`（agent 子进程不认）。
  E2E 会把 `HOME`/`USERPROFILE` 指向隔离目录，链路天然一致。
- onboarding 的 CLAUDE.md 迁移（`packages/services/src/settings-sync/settingsSyncService.ts`）
  写同一个文件，两者共存：都只是对该文件的普通读写。

## 服务边界

- 能力挂在 `ISettingService`（`packages/services/src/setting/setting.ts`）：
  - `getUserInstructions(): Promise<UserInstructions>`，返回 `{ content, filePath }`，
    文件缺失时 `content` 为空串；
  - `saveUserInstructions(content: string): Promise<void>`，原子写回并按需创建 `~/.zcodium` 目录。
- **写入顺序由服务端保证**：`saveUserInstructions` 通过 `withFileLock`（进程内 FIFO + OS 文件锁）
  串行化同一文件上的写入与读取，并用 `atomicWritePrivateTextFile`（临时文件 `0600` 后 rename）
  保证单次替换完整、文件权限保持私有。`getUserInstructions` 也走同一锁，保存后立即重开不会读到旧内容。
  多 Host 跨实例并发写本文件暂无版本仲裁（当前桌面为单 Host，不构成现实路径）。
- **建目录在取锁之前**：`withFileLock` 先 `mkdir(dirname(path), { recursive: true })`，
  再 `acquireFileLock`（锁目录 `mkdir` 非递归），因此首次保存在 `~/.zcodium` 缺失时仍能成功。
- **字节上限与 Agent 读取一致**：共享常量 `USER_INSTRUCTIONS_MAX_BYTES`
  （`packages/shared/src/userInstructions.ts`，100KB，CLI adapter 使用同一常量）。
  `saveUserInstructions` 超限抛 `user_instructions_too_large`（稳定错误码，最终防线，
  防其他 RPC 调用方绕过 UI）；UI 显示 UTF-8 字节计数（`x KB / 100 KB`），超限阻断保存并提示，
  防止「保存成功但 Agent 静默截断」的误判。
- **仅桌面本地入口**渲染编辑器（`isDesktop`）：手机远控的 base services 可能归属远程 Source——
  `remoteWorkspaceServiceCollection` 会把远程 Source 的 `settingService` 注册进该 workspace 的服务集合，
  文件路径不是跨机器身份，编辑会写错机器。Web 端只显示「前往本地桌面端设置」的指引，不发起读写。
  桌面端激活远程 workspace 时编辑的仍是本机文件（远程 agent 的指令文件属于远端机器，本功能不覆盖）。

## UI 行为

- 侧栏「Agent 能力」组第一项，位于「记忆」之前。
- 外部布局：标题（设置页框架渲染）→ 说明（`text-ui-base text-foreground-subtle`，不显示「了解更多」入口）
  → 编辑器直接铺在页面背景上（无卡片包裹），编辑器下方是保存/取消操作区。
  编辑器用 `SettingsFormTextarea`（`border-input-border` 灰色框线，浅色主题下清晰可见）。
- **显式「保存/取消」**：保存（主按钮，仅脏态且未超限可用）+ 取消（ghost，丢弃修改恢复基线）；
  `Ctrl/Cmd+S` 与保存按钮等价（阻止浏览器保存对话框）。脏态显示「有未保存的修改」。
- **表单状态所有权在组件外的模块级 store**：草稿、基线、在途保存状态收口在
  `PersonalizationSection.tsx` 的模块级 zustand store，避免保存中切走分区导致组件卸载、
  草稿没有存活 owner 而无法重试。store 卸载不失活：重进分区时若文件内容仍等于基线则恢复草稿，
  文件被外部改动时文件优先。
- **双层失效边界**：`generation` 绑定 `settingService` 实例身份（连接边界），实例变化整体重置、
  旧连接在途回调失效；`loadRequestId` 标记每次读取（请求边界），迟到的旧读取不得覆盖已保存的基线。
- **读取态**：读取成功前编辑器禁用；读取失败展示失败文案与「重试」按钮，不得把读取失败当空文件
  建立草稿基线。首次进入文件不存在不是错误，textarea 为空、直接可编辑。
- 编辑器自然语言指令不用等宽字体。

## Owner 与时序

```text
设置页编辑器 ──保存──► ISettingService.saveUserInstructions
                       └─ withFileLock（进程内 FIFO + OS 锁）
                          └─ atomicWritePrivateTextFile(~/.zcodium/AGENTS.md, 0600)
设置页编辑器 ──读取──► ISettingService.getUserInstructions
                       └─ withFileLock ──读文件（缺失返回空串）
CLI 每会话 ──读取──► ~/.zcodium/AGENTS.md（注入 Request User Context，100KB 截断）
```

`~/.zcodium/AGENTS.md` 是用户自定义指令的唯一事实源；`setting.json` 不新增字段。

## 验证

- 服务单测（`packages/services/test/settingUserInstructions.test.ts`）：
  文件缺失时读取为空；保存落盘后读取一致；超限抛 `user_instructions_too_large`；
  目录缺失时保存可创建。
- E2E（`packages/desktop/test/e2e/settings/agent/settings-personalization.test.ts`）：
  - 「个性化」是「Agent 能力」组第一项；
  - 点击后直接出现编辑器（无二级页、无卡片）；
  - 首次进入时即使文件不存在也显示空编辑器；输入不创建文件，保存后才落盘；
  - 离开再进入分区内容回显（文件为唯一事实源）；取消丢弃修改、文件不变；
  - 清空并保存后文件内容被清空；
  - 超过 100KB 保存被阻断并提示，回到限内后保存恢复；
  - 未保存草稿跨分区切换存活；
  - 保存 in-flight 时切走分区、宿主持锁写入超时失败后，重进分区草稿恢复且重试保存成功。
- 代码检查：typecheck、lint、`pnpm architecture:check --changed`。
