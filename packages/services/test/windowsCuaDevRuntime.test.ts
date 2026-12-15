// Windows CUA 产品运行时解析的 reason 契约：资源根缺失（missing-runtime-root）与
// manifest 损坏（invalid-runtime-manifest）必须可区分，调用方据此决定日志级别。
// Bug 根因：旧代码把"未安装 CUA helper"的 ENOENT 也标成 invalid-runtime-manifest，
// 启动日志持续 error 级刷屏，无法区分可恢复的环境缺失与真实的资源损坏。
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resolveWindowsCuaRuntime,
  WindowsCuaDevRuntimeResolutionError,
} from "../src/cua-permission-broker/windowsCuaDevRuntime.js";

let tempRoot: string;

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), "zcode-cua-runtime-"));
});

afterEach(() => {
  rmSync(tempRoot, { force: true, recursive: true });
});

describe("resolveWindowsCuaRuntime packaged root", () => {
  it("资源根不存在时标 missing-runtime-root，而不是 invalid-runtime-manifest", async () => {
    const resourcesPath = realpathSync(tempRoot);
    // root = resolve(resourcesPath, "tools", "cua-helper)：该目录不存在，lstat 抛 ENOENT。
    rmSync(join(tempRoot, "tools"), { force: true, recursive: true });

    await expect(
      resolveWindowsCuaRuntime({
        platform: "win32",
        resourcesPath,
      }),
    ).rejects.toBeInstanceOf(WindowsCuaDevRuntimeResolutionError);
    await expect(
      resolveWindowsCuaRuntime({ platform: "win32", resourcesPath }),
    ).rejects.toMatchObject({
      reason: "missing-runtime-root",
    });
  });

  it("资源根存在但 manifest 损坏时仍标 invalid-runtime-manifest", async () => {
    const resourcesPath = realpathSync(tempRoot);
    const root = join(resourcesPath, "tools", "cua-helper");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "runtime-manifest.json"), "{ not valid json", "utf-8");

    await expect(
      resolveWindowsCuaRuntime({
        platform: "win32",
        resourcesPath,
      }),
    ).rejects.toBeInstanceOf(WindowsCuaDevRuntimeResolutionError);
    await expect(
      resolveWindowsCuaRuntime({ platform: "win32", resourcesPath }),
    ).rejects.toMatchObject({
      reason: "invalid-runtime-manifest",
    });
  });
});
