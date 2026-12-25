# 会话加载中输入与草稿

## 背景

打开会话后到首份 Snapshot 就绪之间，输入框此前被整体 `disabled`，用户不能查看或修改已有草稿，也不能提前起草下一条消息。发送本来由 `submissionReady` 单独门禁，加载态不应连带禁用编辑器。

## 合同

### 编辑与提交分离

- 会话 `connecting`（等待首份 Snapshot / Runtime materialization）或 Runtime 初始化中
  （`runtimeInitialization.status === "initializing"`）时：编辑器可编辑、可聚焦、可粘贴纯文本、
  可使用 mention/slash 插入。
- 加载中提交（发送按钮或 Enter）不直接 dispatch 命令：Composer 记录一次待发送意图，
  保留输入正文与当前 scope 草稿，发送按钮显示 pending 并阻止重复提交；会话与 Runtime
  就绪且正常发送门禁解除后，自动执行原有提交流程（冻结配置/附件/历史，ACK 后清空，失败恢复草稿）。
- 待发送期间仍可编辑，就绪后按当时草稿内容提交一次；等待期间清空正文、进入非加载类硬阻塞
  （`editingDisabled`、配额、queue 撤回、只读）或加载失败时取消等待并保留草稿。
- 待发送意图只属于当前会话/草稿 scope：切换 session/scope 时取消，不把旧意图发送到新会话；
  原草稿仍留在原 scope。
- 动作菜单（附件、插件、画板等）在加载中保持禁用，避免在附件传输与 Runtime 未就绪时产生半成品。
- 其他门禁（`draftRuntimeRebuilding`、queue 撤回等待 ACK、配额阻止提交）继续同时禁用编辑与发送，
  不得进入待发送。
- `ChatPromptEditor` 的 `disabled` 只表达“编辑器不可编辑”；动作菜单由 `actionMenuDisabled`
  单独控制。`LexicalChatInput` 在 `submitDisabled=true` 时把裸 Enter 退回换行，因此加载中仍可
  多行起草；允许待发送时 Enter 与发送按钮使用同一待发送入口。

### 草稿归属与切换

- 草稿按 `workspaceKey + scopeId`（`sessionId`，新任务为 `__draft__`）存放在 v4 composer draft store；每次正文变更立即写入当前 scope。
- 加载中输入的内容属于当前 `sessionId`。切换到另一会话时，旧 scope 的正文已按上述键落盘；新会话读取自己的草稿，不继承上一个会话的输入。
- 跨 workspace 的项目解绑只沿用既有 draft transfer，不把草稿带到无关会话。

### 晚到草稿

- 同一 scope 内如果草稿恢复晚于用户输入（例如首帧后 `requestAnimationFrame` 才回填），用户已经输入的正文优先，晚到草稿不得覆盖。
- 只有当前编辑器为空、或当前正文与待恢复草稿一致时才回填草稿。
- 真正的 scope/workspace 切换始终恢复目标草稿，即使编辑器里还留着上一个 scope 的文本；旧文本已在每次变更时写入旧 scope。
- 回填被跳过时不抢焦点；正常回填后仍把焦点交还编辑器。

## 状态与事件

```text
打开会话（sessionId 已知，snapshot=null / connecting / runtime initializing）
  ├─ 用户输入 ──> 立即写 sessionId scope 草稿
  ├─ 加载中发送/Enter ──> 待发送（保留草稿，pending spinner，阻止重复提交）
  │                       ├─ 切换会话/scope ──> 取消待发送；原草稿留在原 scope
  │                       ├─ 清空正文/硬阻塞/加载失败 ──> 取消待发送，草稿保留
  │                       └─ 会话与 Runtime 就绪，正常门禁满足 ──> 自动执行提交
  └─ 首份 Snapshot 到达
       ├─ 编辑器保持用户内容
       └─ 发送门禁解除（submissionReady=true）
```

## 验收

| ID | 场景 | 断言 |
| --- | --- | --- |
| CLE01 | 打开会话，仍在加载 | 输入框可编辑、可换行；有内容时可点击发送或 Enter 进入待发送 |
| CLE02 | 加载中输入后立即切到另一会话 | 旧会话草稿保留；新会话显示自己的草稿，不串内容 |
| CLE03 | 加载中输入后请求动画帧回填旧草稿 | 用户输入不被覆盖 |
| CLE04 | scope 切换且旧编辑器仍有文本 | 目标 scope 草稿正常恢复；旧文本已在切换前落盘 |
| CLE05 | queue 撤回等待 ACK / 运行期重建 / 配额阻止提交 | 编辑器与发送仍按原规则禁用，不进入待发送 |
| CLE06 | 加载中打开附件/插件动作菜单 | 菜单保持禁用，不发起上传 |
| CLE07 | 加载中输入并点击发送/Enter | 不立即 dispatch；按钮进入 pending，草稿仍在输入框与当前 scope |
| CLE08 | 等待发送期间会话与 Runtime 就绪 | 自动提交一次当前草稿；成功后按既有链路清空，失败/被阻止时按既有链路恢复 |
| CLE09 | 等待发送期间切换会话或清空正文 | 取消待发送，不向新会话自动发送；未清空时旧会话草稿仍在 |
| CLE10 | 等待发送期间进入配额/重建/只读/加载失败/加载错误态 | 取消待发送并保留草稿，不自动 dispatch |
| CLE11 | 等待发送期间 Runtime 初始化仍在进行 | 保持待发送；初始化失败则取消，不误发到旧快照 |
