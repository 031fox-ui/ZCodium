// prepare:agent-bundle 的内容哈希缓存。
//
// 为什么需要：prepare-agent-node-bundle.mjs 过去每次都会完整重建 agent bundle——
// 17 次 pnpm/tsc 依赖构建 + esbuild 产出 zcode.cjs + 8 个官方插件 runtime 构建，
// 再把整棵 glm/ 目录 wip 掉重新 staging，实测约 258s。但 zcode.cjs 与官方插件 runtime
// 只依赖 agent 源码、官方插件源码、provider 配置、锁文件与少量构建期环境变量；
// 只要这些输入没变、上次产物仍完整，就没必要重建。
//
// 做法：对上述输入做一次 sha256 内容指纹，写进 stamp；下次运行先算指纹，
// 命中且产物齐全则整步跳过，否则删旧 stamp → 跑完整流水线 → 校验产物 → 原子写 stamp。
// 复用了 ensure-e2e-desktop-build.mjs 里已验证的跨进程锁/原子 stamp/命中判定原语。
//
// 维护契约（与 E2E_DESKTOP_BUILD_INPUTS 一致）：若新增会影响 zcode.cjs 或官方插件
// runtime 产物的输入路径/环境变量，必须同步加入下面的 *INPUT_ROOTS / ENV_NAMES，
// 否则缓存可能命中过期产物。逃生阀：ZCODE_FORCE_PREPARE_AGENT_BUNDLE=1 强制重建。

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import process from "node:process";
import {
  isE2EDesktopBuildCacheHit,
  withE2EDesktopBuildLock,
  writeE2EDesktopBuildStampAtomic,
} from "./ensure-e2e-desktop-build.mjs";

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

// 影响 zcode.cjs / 官方插件 runtime 产物的构建期环境变量。
export const AGENT_BUNDLE_ENV_NAMES = [
  "NODE_ENV",
  "ZCODE_ENV",
  "ZCODE_TARGET_OS",
  "ZCODE_TARGET_ARCH",
  "ZCODE_BOOTSTRAP_WITH_REMOTE",
  "ZCODE_E2E_COVERAGE",
  "ZCODE_CUA_HELPER_BUILD_ID",
  "ZCODE_DESKTOP_AGENT_BUILD_MODE",
  "ZCODE_CUA_DEV_MODE",
];

// 作为缓存键的源输入（相对 repoRoot）。目录会递归遍历；dist/node_modules 等产物目录除外。
export const AGENT_BUNDLE_INPUT_ROOTS = [
  // agent CLI 与官方插件的全部源码/脚本/清单（逐包递归，排除 dist 等产物）。
  "apps/zcode-cli/packages",
  "apps/zcode-cli/package.json",
  "apps/zcode-cli/pnpm-lock.yaml",
  "apps/zcode-cli/pnpm-workspace.yaml",
  "apps/zcode-cli/turbo.json",
  // 以原始 TS 形式内联进 zcode.cjs 的根 workspace 包。
  "packages/shared/src",
  "packages/shared/package.json",
  "packages/shared/tsconfig.json",
  "packages/provider/src",
  "packages/provider-node/src/zcode-builtin-release.ts",
  "packages/model-option-map/src",
  // provider 配置与选择逻辑。
  "config/provider/zcode-builtin.json",
  "config/provider/zcode-builtin.test.json",
  "scripts/builtin-provider-config.mjs",
  "scripts/third-party-notices.mjs",
  "scripts/build-desktop-agent-cli.mjs",
  // 构建/staging 流水线本身（脚本改动也必须使缓存失效）。
  "packages/desktop/scripts/prepare-agent-node-bundle.mjs",
  "packages/desktop/scripts/stage-agent-bundle.mjs",
  "packages/desktop/scripts/sharp-package-assets.mjs",
  "packages/desktop/scripts/koffi-package-assets.mjs",
  "packages/desktop/scripts/agent-bundle-cache.mjs",
  // 许可台账（随 bundle 一起产出）。
  "THIRD-PARTY-NOTICES.md",
  "third-party/inventory.json",
  // 依赖版本与打补丁。
  "patches",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  // 会影响 ZCODE_ENV 选择的环境文件（存在才纳入）。
  ".env",
  ".env.local",
  ".env.production",
  ".env.production.local",
  ".env.development",
  ".env.development.local",
];

// 递归遍历时跳过的目录名（构建产物/依赖缓存）与文件后缀。
const EXCLUDED_DIR_SEGMENTS = new Set([
  "node_modules",
  "dist",
  ".turbo",
  "coverage",
  ".venv",
  "__pycache__",
  ".git",
]);

export function createAgentBundleFingerprint({ env = process.env, repoRoot = DEFAULT_REPO_ROOT } = {}) {
  const hash = createHash("sha256");
  // 纳入 Node 版本：不同运行时可能产出不同字节（esbuild 目标/内联行为）。
  hash.update(`node\0${process.versions.node}\0`);
  for (const envName of AGENT_BUNDLE_ENV_NAMES) {
    const isSet = Object.hasOwn(env, envName) && env[envName] !== undefined;
    hash.update(`${envName}\0${isSet ? "set" : "unset"}\0${isSet ? env[envName] : ""}\0`);
  }
  for (const file of collectAgentBundleInputFiles(repoRoot)) {
    hash.update(relative(repoRoot, file).replaceAll("\\", "/"));
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex");
}

export function collectAgentBundleInputFiles(repoRoot = DEFAULT_REPO_ROOT) {
  const files = [];
  for (const root of AGENT_BUNDLE_INPUT_ROOTS) {
    const absolutePath = resolve(repoRoot, root);
    if (!existsSync(absolutePath)) continue;
    const stats = statSync(absolutePath);
    if (stats.isDirectory()) walkDirectory(absolutePath, files);
    else if (stats.isFile()) files.push(absolutePath);
  }
  return files.sort((left, right) => left.localeCompare(right));
}

function walkDirectory(directory, out) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (EXCLUDED_DIR_SEGMENTS.has(entry.name)) continue;
    if (entry.name.endsWith(".pyc")) continue;
    const child = resolve(directory, entry.name);
    if (entry.isDirectory()) walkDirectory(child, out);
    else if (entry.isFile()) out.push(child);
  }
}

export function resolveAgentBundleCachePaths({ repoRoot = DEFAULT_REPO_ROOT, platformKey } = {}) {
  if (typeof platformKey !== "string" || platformKey.length === 0) {
    throw new Error("resolveAgentBundleCachePaths requires a platformKey");
  }
  const baseDir = resolve(repoRoot, "packages", "desktop", ".cache", "agent-bundle", platformKey);
  return {
    baseDir,
    stampPath: resolve(baseDir, "stamp.json"),
    lockPath: resolve(baseDir, "lock"),
  };
}

/**
 * 计算指纹、命中即跳过；未命中则执行 build() 并校验产物、原子写 stamp。
 * 指纹计算与命中判断都在跨进程锁内，避免并发 runner 重复构建或互相覆盖产物。
 */
export function ensureAgentBundleBuild({
  build,
  requiredOutputs,
  platformKey,
  repoRoot = DEFAULT_REPO_ROOT,
  env = process.env,
  force,
} = {}) {
  if (typeof build !== "function") {
    throw new Error("ensureAgentBundleBuild requires a build() function");
  }
  if (!Array.isArray(requiredOutputs) || requiredOutputs.length === 0) {
    throw new Error("ensureAgentBundleBuild requires a non-empty requiredOutputs array");
  }
  const { stampPath, lockPath } = resolveAgentBundleCachePaths({ repoRoot, platformKey });
  const forceBuild = force ?? env.ZCODE_FORCE_PREPARE_AGENT_BUNDLE === "1";

  return withE2EDesktopBuildLock({ lockPath, timeoutMs: 30 * 60_000 }, () => {
    const fingerprint = createAgentBundleFingerprint({ env, repoRoot });
    const short = fingerprint.slice(0, 12);
    if (
      !forceBuild &&
      isE2EDesktopBuildCacheHit({ fingerprint, outputs: requiredOutputs, stampPath })
    ) {
      console.log(`[prepare:agent-bundle][cache] hit ${short} (skip)`);
      return { fingerprint, status: "hit" };
    }

    console.log(`[prepare:agent-bundle][cache] miss ${short}`);
    // 构建一开始，旧 stamp 就不能再证明产物完整；先删，失败时保持无 stamp 让下一位重建。
    rmSync(stampPath, { force: true });
    build();
    const missingOutputs = requiredOutputs.filter((path) => !isOutputReady(path));
    if (missingOutputs.length > 0) {
      throw new Error(
        `agent bundle build is incomplete; missing required outputs:\n${missingOutputs.join("\n")}`,
      );
    }
    writeE2EDesktopBuildStampAtomic({ fingerprint, stampPath });
    return { fingerprint, status: "built" };
  });
}

function isOutputReady(path) {
  try {
    const stats = statSync(path);
    return stats.isFile() && stats.size > 0;
  } catch {
    return false;
  }
}
