// Koffi native runtime staging for the bundled CUA MCP server.
//
// The CUA server externalizes koffi because esbuild cannot bundle its
// platform-dispatching `.node` requires. The installed agent has no hoisted
// node_modules, so keep only the target binary beside the plugin.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

function resolveKoffiRoot(koffiPackageRoot) {
  const candidates = [
    resolve(koffiPackageRoot),
    resolve(koffiPackageRoot, "node_modules", "koffi"),
  ];
  const virtualStore = resolve(koffiPackageRoot, "..", "..", "..", "..", "node_modules", ".pnpm");
  candidates.push(resolve(virtualStore, "..", "koffi"));
  if (existsSync(virtualStore)) {
    for (const entry of readdirSync(virtualStore)) {
      if (entry.startsWith("koffi@"))
        candidates.push(resolve(virtualStore, entry, "node_modules", "koffi"));
    }
  }
  for (const candidate of candidates) {
    const packageJson = resolve(candidate, "package.json");
    if (!existsSync(packageJson)) continue;
    try {
      if (JSON.parse(readFileSync(packageJson, "utf8")).name === "koffi") return candidate;
    } catch {
      // Continue searching other installation locations.
    }
  }
  throw new Error(
    `[koffi-package-assets] cannot resolve installed koffi package from ${koffiPackageRoot}`,
  );
}

function koffiPlatformKey(targetPlatform) {
  return `${targetPlatform.os}_${targetPlatform.arch}`;
}

export function stageKoffiIntoBundledAgents({
  koffiPackageRoot,
  glmDir,
  targetPlatform,
  agentBundleGlmDir,
}) {
  if (!koffiPackageRoot || !glmDir || !targetPlatform?.os || !targetPlatform?.arch) {
    throw new Error(
      "[koffi-package-assets] koffiPackageRoot, glmDir and targetPlatform are required",
    );
  }
  const sourceRoot = resolveKoffiRoot(koffiPackageRoot);
  const platformKey = koffiPlatformKey(targetPlatform);
  const sourceNativeDir = resolve(sourceRoot, "build", "koffi", platformKey);
  if (!existsSync(resolve(sourceNativeDir, "koffi.node"))) {
    throw new Error(
      `[koffi-package-assets] missing target native addon: ${sourceNativeDir}/koffi.node`,
    );
  }

  // Bug 根因：koffi 只 stage 到 CUA 插件目录（resources/glm/packages/zcode-cua-plugin/
  // node_modules/koffi），而打包 Agent（resources/glm/zcode.cjs）的 import("koffi") 从
  // 自身目录向上解析，找不到嵌套在插件目录里的 koffi，导致 Job Object / 原生进程表在
  // 打包 Agent 里一直不可用。这里同时 stage 到 resources/glm/node_modules/koffi，让
  // Agent bundle 能解析到，保留 CUA 插件目录不变。
  const stagingTargets = [resolve(glmDir, "node_modules", "koffi")];
  if (agentBundleGlmDir) {
    stagingTargets.push(resolve(agentBundleGlmDir, "node_modules", "koffi"));
  }
  const stagedNativePaths = [];
  for (const targetRoot of stagingTargets) {
    rmSync(targetRoot, { recursive: true, force: true });
    mkdirSync(resolve(targetRoot, "build", "koffi", platformKey), { recursive: true });
    for (const file of ["index.js", "package.json", "index.d.ts"]) {
      cpSync(resolve(sourceRoot, file), resolve(targetRoot, file));
    }
    cpSync(
      resolve(sourceNativeDir, "koffi.node"),
      resolve(targetRoot, "build", "koffi", platformKey, "koffi.node"),
    );
    stagedNativePaths.push(resolve(targetRoot, "build", "koffi", platformKey, "koffi.node"));
  }
  return stagedNativePaths;
}

export function verifyStagedKoffi({
  resourcesDir,
  targetPlatform,
  pluginRelativePath = "packages/zcode-cua-plugin",
}) {
  const platformKey = koffiPlatformKey(targetPlatform);
  const pluginKoffiRoot = resolve(resourcesDir, "glm", pluginRelativePath, "node_modules", "koffi");
  const agentKoffiRoot = resolve(resourcesDir, "glm", "node_modules", "koffi");
  const expectedRoots = [pluginKoffiRoot, agentKoffiRoot];
  const problems = [];
  for (const koffiRoot of expectedRoots) {
    const nativePath = resolve(koffiRoot, "build", "koffi", platformKey, "koffi.node");
    if (!existsSync(nativePath) || !existsSync(resolve(koffiRoot, "index.js"))) {
      problems.push(`missing staged koffi runtime for ${platformKey}: ${nativePath}`);
    }
  }
  return problems;
}
