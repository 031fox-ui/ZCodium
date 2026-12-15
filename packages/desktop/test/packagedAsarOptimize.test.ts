import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ASAR_UNPACK_NATIVE_GLOB, replaceAppAsarFromStaging } from "../scripts/app-asar-repack.mjs";
import { parseAsarListWithPackState } from "../scripts/desktop-native-package-policy.mjs";
import { optimizePackagedAsar } from "../scripts/packaged-asar-optimize.mjs";

const require = createRequire(import.meta.url);
const asarCliPath = resolve(
  dirname(require.resolve("@electron/asar/package.json")),
  "bin",
  "asar.js",
);

function runAsarCommand(args: string[]) {
  execFileSync(process.execPath, [asarCliPath, ...args]);
}

function runAsarCommandAndReadStdout(args: string[]): string {
  return execFileSync(process.execPath, [asarCliPath, ...args], { encoding: "utf8" });
}

function runTimedSync(_label: string, fn: () => unknown) {
  return fn();
}

async function runTimedAsync(_label: string, fn: () => Promise<unknown>) {
  return await fn();
}

function makeReplaceAppAsarFromStaging(targetPlatformKey: string) {
  return ({ sourceDir, appAsarPath }: { sourceDir: string; appAsarPath: string }) =>
    replaceAppAsarFromStaging({
      sourceDir,
      appAsarPath,
      targetPlatformKey,
      runAsarCommand,
    });
}

/** 解包 asar 到临时目录后读取文件，避免测试直接依赖 @electron/asar 的 header 结构。 */
function extractFile(appAsarPath: string, relativePath: string): string {
  const outDir = mkdtempSync(resolve(tmpdir(), "zcode-asar-read-"));
  try {
    runAsarCommand(["extract", appAsarPath, outDir]);
    return readFileSync(resolve(outDir, relativePath), "utf8");
  } finally {
    rmSync(outDir, { force: true, recursive: true });
  }
}

/**
 * 读取 asar 的 pack/unpack 清单。
 *
 * 不能用 `asar extract` 判断 unpack 规则：extract 会把 unpacked 文件一起写出来，
 * 看起来像是“native 又回到了 asar 内部”。`list --is-pack` 才是打包时的真实归属。
 */
function listAsarPackState(appAsarPath: string) {
  return parseAsarListWithPackState(runAsarCommandAndReadStdout(["list", "--is-pack", appAsarPath]));
}

/** 构造一个带 sourcemap 引用和 native 文件的源目录，并打包成 app.asar。 */
function seedAppAsar(rootDir: string): { appAsarPath: string; sourceDir: string } {
  const sourceDir = resolve(rootDir, "source");
  mkdirSync(resolve(sourceDir, "out/main"), { recursive: true });
  mkdirSync(resolve(sourceDir, "node_modules/node-pty/prebuilds/win32-x64"), { recursive: true });
  writeFileSync(
    resolve(sourceDir, "out/main/index.js"),
    "console.log('boot');\n//# sourceMappingURL=index.js.map\n",
  );
  writeFileSync(
    resolve(sourceDir, "node_modules/node-pty/prebuilds/win32-x64/pty.node"),
    "native",
  );

  const appAsarPath = resolve(rootDir, "app.asar");
  runAsarCommand([
    "pack",
    sourceDir,
    appAsarPath,
    "--unpack",
    ASAR_UNPACK_NATIVE_GLOB,
    "--unpack-dir",
    "node_modules/node-pty/prebuilds/win32-x64",
  ]);
  return { appAsarPath, sourceDir };
}

describe("optimizePackagedAsar", () => {
  it("一次解包内完成运行时模块注入与 sourcemap 清理，并保留 native unpack 规则", async () => {
    const rootDir = mkdtempSync(resolve(tmpdir(), "zcode-asar-optimize-test-"));
    try {
      const { appAsarPath } = seedAppAsar(rootDir);
      const injectedModuleDir = resolve(rootDir, "injected/dep");
      mkdirSync(injectedModuleDir, { recursive: true });
      writeFileSync(
        resolve(injectedModuleDir, "index.js"),
        "module.exports = 1;\n//# sourceMappingURL=index.js.map\n",
      );

      await optimizePackagedAsar({
        appAsarPath,
        resourcesDir: resolve(rootDir, "resources"),
        resolveMissingRuntimeModules: () => [
          { moduleName: "dep", sourceModulePath: injectedModuleDir },
        ],
        injectRuntimeModules: (stagingDir, modules) => {
          for (const { moduleName, sourceModulePath } of modules) {
            const target = resolve(stagingDir, "node_modules", moduleName);
            mkdirSync(dirname(target), { recursive: true });
            cpSync(sourceModulePath, target, { recursive: true });
          }
        },
        runAsarCommand,
        runTimedSync,
        runTimedAsync,
        replaceAppAsarFromStaging: makeReplaceAppAsarFromStaging("win32-x64"),
      });

      // 注入的模块确实进了 asar，且它自带的 sourceMappingURL 也被同一次解包清理掉。
      expect(extractFile(appAsarPath, "node_modules/dep/index.js")).toBe("module.exports = 1;\n");
      // 原有文件的 sourcemap 引用同样被清理。
      expect(extractFile(appAsarPath, "out/main/index.js")).toBe("console.log('boot');\n");
      // native 仍按 unpack 规则留在 sidecar，而不是回到 asar 内部。
      expect(existsSync(`${appAsarPath}.unpacked`)).toBe(true);
      expect(
        existsSync(
          resolve(`${appAsarPath}.unpacked`, "node_modules/node-pty/prebuilds/win32-x64/pty.node"),
        ),
      ).toBe(true);
      expect(
        listAsarPackState(appAsarPath).find((entry) =>
          entry.path.endsWith("/node-pty/prebuilds/win32-x64/pty.node"),
        )?.packState,
      ).toBe("unpack");
    } finally {
      rmSync(rootDir, { force: true, recursive: true });
    }
  });

  it("无需注入且无 sourcemap 引用时不重打包，asar 保持原样", async () => {
    const rootDir = mkdtempSync(resolve(tmpdir(), "zcode-asar-optimize-noop-"));
    try {
      const sourceDir = resolve(rootDir, "source");
      mkdirSync(resolve(sourceDir, "out/main"), { recursive: true });
      writeFileSync(resolve(sourceDir, "out/main/index.js"), "console.log('boot');\n");
      const appAsarPath = resolve(rootDir, "app.asar");
      runAsarCommand(["pack", sourceDir, appAsarPath]);

      const before = readFileSync(appAsarPath);
      await optimizePackagedAsar({
        appAsarPath,
        resourcesDir: resolve(rootDir, "resources"),
        resolveMissingRuntimeModules: () => [],
        injectRuntimeModules: () => {
          throw new Error("不应在无缺失模块时注入");
        },
        runAsarCommand,
        runTimedSync,
        runTimedAsync,
        replaceAppAsarFromStaging: () => {
          throw new Error("不应在无变化时重打包");
        },
      });

      expect(readFileSync(appAsarPath).equals(before)).toBe(true);
    } finally {
      rmSync(rootDir, { force: true, recursive: true });
    }
  });

  it("裁剪跨平台包后即使无其他变化也会重打包", async () => {
    const rootDir = mkdtempSync(resolve(tmpdir(), "zcode-asar-optimize-prune-"));
    try {
      // 真实 app.asar 一定带 native sidecar（replaceAppAsarFromStaging 也要求 unpacked 存在），
      // 所以这里同样播一个 native 文件，保持与生产路径一致。
      const { appAsarPath } = seedAppAsar(rootDir);
      const sourceDir = resolve(rootDir, "source");
      mkdirSync(resolve(sourceDir, "node_modules/darwin-only"), { recursive: true });
      writeFileSync(resolve(sourceDir, "node_modules/darwin-only/index.js"), "module.exports = 1;");
      // 重新打包以带上 darwin-only 包。
      runAsarCommand([
        "pack",
        sourceDir,
        appAsarPath,
        "--unpack",
        ASAR_UNPACK_NATIVE_GLOB,
        "--unpack-dir",
        "node_modules/node-pty/prebuilds/win32-x64",
      ]);

      await optimizePackagedAsar({
        appAsarPath,
        resourcesDir: resolve(rootDir, "resources"),
        resolveMissingRuntimeModules: () => [],
        injectRuntimeModules: () => {},
        pruneStagingDirectory: (stagingDir) => {
          rmSync(resolve(stagingDir, "node_modules/darwin-only"), { recursive: true, force: true });
          return { packagesRemoved: 1, removedNames: ["darwin-only"] };
        },
        runAsarCommand,
        runTimedSync,
        runTimedAsync,
        replaceAppAsarFromStaging: makeReplaceAppAsarFromStaging("win32-x64"),
      });

      expect(listAsarPackState(appAsarPath).some((entry) => entry.path.includes("darwin-only"))).toBe(
        false,
      );
    } finally {
      rmSync(rootDir, { force: true, recursive: true });
    }
  });
});
