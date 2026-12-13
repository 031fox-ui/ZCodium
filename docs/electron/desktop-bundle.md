# Desktop 打包参数

`pnpm bundle:desktop` 现在支持通过参数指定目标操作系统和 CPU 架构，用来驱动不同平台的桌面端打包。

## 桌面 stdio Agent 字节码试验

`pnpm dev:desktop:bytecode` 复用普通 Dev 的完整构建，然后用当前安装的 Electron
Node 模式预编译 `apps/zcode-cli/packages/cli/dist/zcode.cjs`，生成同目录的
`zcode.bytecode.cjs` 加载器、`zcode.bytecode-<sha256>.jsc` 和
`zcode.bytecode-runtime-<sha256>.cjs`。普通 `pnpm dev:desktop` 继续运行 JS，
用于同一版本、同一工作负载下的 A/B 比较。仅重新生成字节码可执行
`pnpm build:desktop-agent:bytecode`（先确保普通 CLI bundle 已更新）。

构建/字节码格式由 desktop 构建脚本持有；入口选择仍由既有 Agent command resolver
持有。Dev 启动器通过 `ZCODE_DESKTOP_AGENT_BYTECODE=1` 向 Host 传递选项；它只影响
Electron 内的工作区 CLI bundle，不影响显式 Agent command、SSH/WSL 的原生 Agent
或正式打包流程。该变量不是 CLI 的产品功能参数，完整约定见
[Agent Server spec](../../apps/zcode-cli/docs/design/v2/zcode-protocol-agent-server.md)。

```text
Dev 构建 → 普通 zcode.cjs → 匹配的 Electron Node 编译 → 字节码 + 加载器
Host command resolver → Electron Node 加载器 → 原 app-server --stdio
                                         └→ 原 session/queue/stream owner
Host storage Worker → 普通 zcode.cjs --prepare-storage → 原存储启动门禁
```

加载器必须在执行 CLI 前校验 Electron/Node/V8、平台、架构、V8 缓存标识及字节码摘要；
不匹配、缺失或缓存拒绝必须报错，不能静默回退 JS。预编译禁止执行用户 CLI；加载器
不向 stdout 打印诊断，不改变 argv、cwd、模块相对路径或 stdio 生命周期。
存储准备 Worker 保留 JS 入口，避免不同 Electron 进程类型的 snapshot 不兼容；桌面
continuous、手机 replayable 的 owner/恢复边界保持原约定。

此试验使用等长 ASCII 空格占位，并关闭懒编译和字节码回收，尚未移除 V8 的源码引用。
不承诺堆占用下降，也不作为源码加密方案；普通 JS 仍留在开发目录用于对照与存储准备。
验收需覆盖 CommonJS/动态 import、argv/资源路径、动态生成函数的 toString、错误路径、
运行时不匹配/损坏、真实 stdio 握手和 EOF。对比记录运行时、bundle 摘要、启动耗时、
GC 后 heapUsed 和 RSS；用户截图的 Strings 分类不能直接等同于源码占用。

## 默认行为

不传参数时，保持现有默认值：`mac` + `arm64`。

```bash
pnpm bundle:desktop
```

## 显式指定目标平台

命名参数：

```bash
pnpm bundle:desktop -- --os mac --arch x64
pnpm bundle:desktop -- --os win --arch x64
pnpm bundle:desktop -- --os linux --arch arm64
```

位置参数：

```bash
pnpm bundle:desktop -- win arm64
```

## 支持值

- `os`: `mac` / `win` / `linux`
- `arch`: `x64` / `arm64`

同时兼容常见别名：`macos`、`darwin`、`windows`、`amd64`、`aarch64`。

## CI / 脚本场景

如果不方便传 CLI 参数，也可以使用环境变量：

```bash
ZCODE_TARGET_OS=linux ZCODE_TARGET_ARCH=x64 pnpm bundle:desktop

正式发版打包不再注入可配置的 generic update feed。新版客户端运行时使用服务端 manifest provider；`electron-builder` 的 generic `publish.url` 只保留本地占位，真实更新检查接口由默认 endpoint 或 `ZCODE_UPDATE_FEED_URL` 覆盖。
```

## 预检查

如果只想确认最终会执行哪个目标组合，可以先跑 dry run：

```bash
pnpm bundle:desktop -- --os linux --arch x64 --dry-run
```

## CI 拆阶段打包

GitLab CI 里会先单独执行资源准备和桌面端 build，再调用 bundle 真正出安装包。
这时可以用下面两个参数跳过重复步骤：

```bash
pnpm bundle:desktop -- --os mac --arch arm64 --skip-prepare --skip-build
```

等价环境变量：

```bash
ZCODE_SKIP_PREPARE=1 ZCODE_SKIP_BUILD=1 pnpm bundle:desktop
```

`bundle.mjs` 自己负责 `prepare:runtime-assets`，构建阶段固定调用不含 prepare 的
`build:no-runtime-assets`。原因是 `packages/desktop` 的 `build` 脚本本身是
`prepare:runtime-assets && build:no-runtime-assets`，bundle 若再调一次 `build`，默认构建会把
agent bundle 完整重建两次（实测每次约 258s），同时让 `--skip-prepare` 静默失效。脚本序列由
`resolveBuildStepPlan()` 统一决定，并由 `packages/desktop/test/bundleBuildPlan.test.ts` 锁定：

| 调用 | 实际执行 | 说明 |
| --- | --- | --- |
| 默认 | `prepare:runtime-assets` + `build:no-runtime-assets` | prepare 只跑一次 |
| `--skip-prepare` | `build:no-runtime-assets` | 复用已有 runtime 产物 |
| `--skip-build` | `prepare:runtime-assets` | 只准备资源 |

`bundle.mjs` 还会在未显式设置时注入 `CSC_IDENTITY_AUTO_DISCOVERY=false`：本仓库没有可用的代码
签名证书，产物应为未签名态，显式关闭自动发现可让 macOS 跳过钥匙串身份探测。该变量不影响
Windows 的 `signing with signtool.exe` 日志——那行在证书检查之前就已打印，Windows 上本来就因
缺少证书而跳过签名。需要真正签名时由发布流水线覆盖该变量并配置证书。

## prepare:agent-bundle 内容哈希缓存

`prepare:agent-bundle`（`packages/desktop/scripts/prepare-agent-node-bundle.mjs`）过去每次都完整
重建 agent 运行时：17 次 pnpm/tsc 依赖构建 + esbuild 产出 `zcode.cjs` + 8 个官方插件 runtime
构建，再把整棵 `bundled-agents/<key>/glm/` 删除重拷，实测约 258s。

现在由 `packages/desktop/scripts/agent-bundle-cache.mjs` 做内容哈希缓存：对下列输入算一次 sha256
指纹，命中且产物齐全就整步跳过，否则重建。

- **缓存键**：`process.versions.node` + `AGENT_BUNDLE_ENV_NAMES`（`ZCODE_ENV`、`NODE_ENV`、
  `ZCODE_TARGET_OS`、`ZCODE_TARGET_ARCH`、`ZCODE_BOOTSTRAP_WITH_REMOTE`、`ZCODE_E2E_COVERAGE`、
  `ZCODE_CUA_HELPER_BUILD_ID`、`ZCODE_DESKTOP_AGENT_BUILD_MODE`、`ZCODE_CUA_DEV_MODE` 的
  set/unset + 值）+ `AGENT_BUNDLE_INPUT_ROOTS` 下所有源文件的相对路径与字节。
- **输入范围**：`apps/zcode-cli/packages`（递归，排除 `dist`/`node_modules`/`.turbo`/`coverage`/
  `.venv`/`__pycache__`）、`apps/zcode-cli` 的 `package.json`/锁文件/`turbo.json`、被内联进
  `zcode.cjs` 的 `packages/shared/src`、`packages/provider`、`packages/provider-node`、
  `packages/model-option-map`、`config/provider/*.json`、相关构建/staging 脚本、`THIRD-PARTY-NOTICES.md`、
  `third-party/inventory.json`、`patches`、根锁文件与存在的 `.env*`。
- **命中要求产物齐全**：`apps/zcode-cli/packages/cli/dist/zcode.cjs`、`glm/zcode.cjs`、
  `glm/.node-bundle-meta.json`、`glm/provider/zcode-builtin.json`、技能包与各官方插件的
  `requiredRuntimePaths`/`requiredSeedPaths`（由脚本里的官方插件清单直接派生）。
- **stamp 位置**：`packages/desktop/.cache/agent-bundle/<platformKey>/stamp.json`（已被 `.cache`
  忽略）；跨进程写锁复用 `ensure-e2e-desktop-build.mjs`，构建前先删 stamp，产物校验通过后才原子写。
- **日志**：命中打印 `[prepare:agent-bundle][cache] hit <hash12> (skip)`，未命中打印 `miss <hash12>`。
- **维护契约**：新增任何影响 `zcode.cjs` 或官方插件 runtime 的输入路径/环境变量时，必须同步加入
  `AGENT_BUNDLE_INPUT_ROOTS` / `AGENT_BUNDLE_ENV_NAMES`，否则可能命中过期产物。逃生阀：
  `ZCODE_FORCE_PREPARE_AGENT_BUNDLE=1` 强制重建。

与 `--skip-prepare` 的区别：`--skip-prepare` 无条件跳过整个 prepare（假设外部已准备好产物）；
本缓存是幂等的，输入未变才跳过，输入变化仍会自动重建。

## 生产产物安全收口

- `packages/desktop/scripts/run-production-build.mjs` 必须为 `tsup` 和 `vite build` 显式注入
  `NODE_ENV=production`。
- 生产构建开始前必须清理 `out/main`、`out/host`、`out/preload`、`out/renderer` 和 dev ready
  markers，但保留 `out/metadata`。原因是 tsup 不会自动删除旧 chunk，历史未压缩产物会被
  `electron-builder` 的 `out/**/*` 重新带入安装包。
- `packages/desktop/tsup.config.ts` 在生产态必须对 `main`、`host`、`preload` 三组 Node 产物开启
  `minify`，关闭 `sourcemap`，并设置 `legalComments: "none"`，避免发布包保留源码注释或
  `sourceMappingURL=*.map` 入口。
- `packages/desktop/electron-builder.config.js` 的 `afterPack` 通过
  `packages/desktop/scripts/packaged-asar-optimize.mjs` 的 `optimizePackagedAsar()`，在**一次**
  `app.asar` 解包内完成运行时依赖注入与 sourcemap 清理，然后才按需重打包。原因是这两步作用在
  同一份 asar 内容上且顺序固定（先注入、后清理），过去各自完整 extract/pack 一次；发布包 asar
  已达 300MB 量级，单轮约 130s，合并后省掉一轮磁盘往返，产物字节级等价。
  - 清理范围仍是 asar 内部 + `app.asar.unpacked` / `extraResources`：前者随解包处理，后者就地清理。
  - 保持短路：没有缺失模块、没有 `sourceMappingURL` 引用、没有裁剪结果时不重打包。
  - 重打包复用 `replaceAppAsarFromStaging()`（先写 `.next`、校验 `.unpacked`、再 rename），
    unpack 规则固定为 `*.{node,dll,dylib,exe}` + `node_modules/node-pty/prebuilds/<key>`，
    `app.asar.unpacked` 的 native 不会被写回 asar。
  - electron-builder 的 `files` 裁剪只能覆盖主包文件；afterPack 运行时依赖注入、
    `app.asar.unpacked` 和 `extraResources` 仍可能重新带入第三方 sourcemap 尾注，所以这条清理链
    必须保留。
- `packages/desktop/scripts/bundle.mjs` 的 `requiredRuntimeModules`（产物机械校验）必须是
  `packages/desktop/electron-builder.config.js` 的 `REQUIRED_ASAR_RUNTIME_MODULES`（afterPack 注入）
  的子集。原因是校验只判断模块在不在 app.asar 里，真正把依赖闭包补进产物的是 afterPack 注入；
  只加校验不加注入时，没有任何环节负责补齐该模块的子依赖，只能等打包末尾失败。
  注入名单按 `package.json` 依赖闭包递归展开，已在产物里的模块会被跳过，重复登记不会改变产物。
- 开发态仍保留 tsup sourcemap，方便本地调试 main/host/preload；生产态不生成也不暴露 sourcemap。
