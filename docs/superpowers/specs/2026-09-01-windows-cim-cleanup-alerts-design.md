# Windows CIM 进程清理与告警降噪设计

## 目标

在 Windows 10 及以上环境中移除 WMIC 进程查询后端，进程表查询**原生优先**：优先用 koffi 直调
`NtQuerySystemInformation(SystemProcessInformation)`（毫秒级），失败再回退 PowerShell
`Get-CimInstance Win32_Process`，并将 Agent 进程清理的 error 告警收敛到最终重试失败，减少
`runtime process tree cleanup incomplete` 的误报警，同时保持 PID reuse 防护和 fail-closed 安全边界。

## 非目标

- 不改变 `transport_ready` / `functional_ready` 两阶段 Helper 启动协议。
- 不允许仅凭裸 PID 调用 `taskkill /PID /T /F`；仍由 Host 持有且确认存活的受管
  `ChildProcess` root 句柄属于独立所有权证据，不按裸 PID 处理。
- 不扩大 Windows 进程清理 deadline（Host 3.5s 预算不变）；原生后端只是把查询从秒级降到毫秒级。
- 不改变更新安装前资源锁扫描的 fail-open 语义（扫描超时预算由 3s 放宽到 6s）。

## 设计

### 原生进程表后端（native backend）

Get-CimInstance 全表查询在部分机器上稳定 2.68–2.85s，超过所有清理预算（异步 2.5s、同步 1s、
force 前复核 750ms、更新前扫描 3s），导致 Windows 身份可验证清理永久降级为"只观察、不 /F"，
是孤儿进程的根因。原生后端用 koffi 直调 `NtQuerySystemInformation(SystemProcessInformation=5)`，
读取内核进程表，毫秒级返回 `pid` / `parentPid` / `CreationDate`，解析口径与 CIM 一致
（`windows-utc-us:<微秒>`）。

- 共享解析层 `packages/shared/src/win32-process-table.ts` 只做缓冲区解析，不加载 koffi，便于
  跨包复用与 fixture 单测；x64 布局每条 96 字节，`NextEntryOffset@0`、`CreateTime@32`、
  `UniqueProcessId@80`、`InheritedFromUniqueProcessId@88`。
- services 侧 `windowsProcessListNative.ts` 动态加载 koffi，失败返回 `undefined`，绝不抛错，
  由 `windowsProcessListAsync` 回退 CIM；首次成功打一条 info 记录后端（`native` / `powershell` /
  `unavailable`）。
- 全表查询与逐 PID 身份复核都先走原生后端；原生不可用时才回退 CIM。
- 同步 CIM 分支（`processTreeSnapshot.ts` 的 `readWindowsProcessList`）在 Windows 生产路径不可达
  （Windows cleanup 走异步原生后端），已明确标记不可用，避免后人误以为调大 1s 超时能修问题。
- koffi 原生二进制需同时 stage 到 `resources/glm/node_modules/koffi`（供打包 Agent 的
  `import("koffi")` 解析）与 CUA 插件目录，并在 `asarUnpack` 中解包 app.asar 内的 koffi。

### CIM capability

Local Host 生命周期内维护 PowerShell/CIM 能力状态。首次全量 CIM 查询即完成真实能力确认并缓存结果，不额外启动一次探测进程；能力探测必须验证 `powershell.exe` 和 `Get-CimInstance Win32_Process` 的真实可调用性，而不是只检查可执行文件存在。

能力状态至少区分：

- `cim`：当前 Host 可执行 CIM 查询。
- `identity-unavailable`：PowerShell 不存在、被策略阻止或本轮查询不可用。

硬失败可以在 Host 生命周期内缓存；单次 timeout 不得永久污染后续 cleanup，仍需允许下一轮重试。

### Process snapshot and force verification

Agent cleanup 开始时执行一次异步全量进程表查询，**原生后端优先、CIM 回退**，按 PID 建立索引，
保存 `pid`、`parentPid` 和规范化的 `CreationDate`。后代只从本次快照和受管 root 生命周期推导。

Graceful 退出等待后，force 阶段仍须对快照中的已知 root/descendant 做定向身份复核（原生全表过滤
优先，CIM 逐 PID 回退）。后代只有 PID 与 CreationDate 同时匹配才允许执行 `taskkill /PID /T /F`；
查询失败、超时或身份不匹配时继续 fail-closed。root 另有一个受限例外：cleanup 未进入
`unverifiedRootOnly`，且 Host 持有的原始 `ChildProcess` 仍满足 `exitCode/signalCode` 均为 `null`、
句柄可发送信号并确认 PID 存活时，可仅对该 root 执行 graceful `/T` 或 deadline `/T /F` 兜底。
该例外不允许沿 root PID 重新发现或认领后代，也不允许把未复核后代加入 `/F` 目标。

MCP stdio 侧 `taskkill /T /F` 超时（`status=null`，execFile timeout）必须自证为 `status=timeout`，
与进程不存在（`status=128`）和 taskkill 非零退出（`status=code=N`）区分；超时且 root 仍存活时，
用原生进程表枚举后代逐个 `taskkill /PID /F`，避免留下孤儿。

```text
Host init
  -> process table backend (native first, CIM fallback)
  -> native / cim / identity-unavailable

Agent spawn
  -> one full process table snapshot (native or CIM)
  -> PID index + parent links + CreationDate

cleanup
  -> EOF + graceful taskkill
  -> targeted identity recheck (native full-table first, CIM per-pid fallback)
  -> exact match: taskkill /PID /T /F
  -> managed root handle still live: root-only /T /F fallback
  -> unavailable/mismatch descendant: no bare PID force, observe deadline
  -> unverifiedRootOnly: no handle fallback, observe deadline

MCP stdio taskkill
  -> status=timeout + root alive: native descendant enumeration, kill each
  -> status=128 / non-zero: self-identified, no silent "unknown"
```

### Alert policy

`cleanupManagedProcessWithRetry` 的第一次失败只记录可恢复的 `warn` 并保留原始错误；retry 成功时最终 cleanup 视为成功，不产生 error 告警。只有 retry 也失败时，才记录一次最终 `error`，并保留最终错误作为返回值。

## 验收标准

1. 代码和测试中不再启动 `wmic.exe`。
2. WMIC 不存在时不再产生 `wmic.exe ENOENT` warning。
3. PowerShell/CIM 可用时全量快照、定向身份复核和 force 行为保持正确。
4. `identityVerification: "unavailable"` / `unverifiedRootOnly` 路径仍 fail-closed，不发送裸
   PID `/F`；受管 live root 句柄例外只能作用于 root，不能扩散到未复核后代。
5. cleanup 第一次失败、retry 成功时不产生最终 error；两次失败只产生一次最终 error。
6. 相关 Windows 单测和 Agent process manager 单测通过。
7. 回归测试覆盖定向 CIM 复核失败时的受管 root-only `/F` 兜底，以及
   `unverifiedRootOnly` 下不发送任何 root `/F`。
