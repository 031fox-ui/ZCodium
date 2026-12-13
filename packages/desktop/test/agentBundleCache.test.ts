import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  collectAgentBundleInputFiles,
  createAgentBundleFingerprint,
  ensureAgentBundleBuild,
} from "../scripts/agent-bundle-cache.mjs";

const ROOT = resolve(tmpdir(), `zcode-agent-bundle-cache-${process.pid}`);

afterEach(() => {
  rmSync(ROOT, { force: true, recursive: true });
});

function writeFile(relativePath: string, content: string) {
  const absolutePath = resolve(ROOT, relativePath);
  mkdirSync(resolve(absolutePath, ".."), { recursive: true });
  writeFileSync(absolutePath, content);
  return absolutePath;
}

describe("agent bundle cache fingerprint", () => {
  it("遍历输入源时跳过 dist / node_modules / .turbo 等产物目录", () => {
    writeFile("apps/zcode-cli/packages/foo/src/a.ts", "export const a = 1;\n");
    writeFile("apps/zcode-cli/packages/foo/dist/b.js", "built output\n");
    writeFile("apps/zcode-cli/packages/foo/node_modules/dep/index.js", "dep\n");
    writeFile("apps/zcode-cli/packages/foo/.turbo/cache.txt", "cache\n");
    writeFile("packages/shared/src/version.ts", "export const v = 1;\n");

    const files = collectAgentBundleInputFiles(ROOT).map((file) =>
      file.replaceAll("\\", "/").slice(ROOT.replaceAll("\\", "/").length + 1),
    );

    expect(files).toContain("apps/zcode-cli/packages/foo/src/a.ts");
    expect(files).toContain("packages/shared/src/version.ts");
    expect(files.some((file) => file.includes("/dist/"))).toBe(false);
    expect(files.some((file) => file.includes("/node_modules/"))).toBe(false);
    expect(files.some((file) => file.includes("/.turbo/"))).toBe(false);
  });

  it("相同输入得到相同指纹，源码或环境变化会改变指纹", () => {
    writeFile("packages/shared/src/a.ts", "export const value = 1;\n");
    const env = { ZCODE_ENV: "production" };

    const first = createAgentBundleFingerprint({ env, repoRoot: ROOT });
    const second = createAgentBundleFingerprint({ env, repoRoot: ROOT });
    expect(second).toBe(first);

    writeFile("packages/shared/src/a.ts", "export const value = 2;\n");
    const changedSource = createAgentBundleFingerprint({ env, repoRoot: ROOT });
    expect(changedSource).not.toBe(first);

    const changedEnv = createAgentBundleFingerprint({
      env: { ZCODE_ENV: "test" },
      repoRoot: ROOT,
    });
    expect(changedEnv).not.toBe(changedSource);
  });
});

describe("ensureAgentBundleBuild", () => {
  const platformKey = "test-key";
  const outputs = () => [resolve(ROOT, "out/zcode.cjs"), resolve(ROOT, "out/provider.json")];

  function seedSource() {
    writeFile("packages/shared/src/a.ts", "export const value = 1;\n");
  }

  function makeBuild() {
    const state = { calls: 0 };
    const build = () => {
      state.calls += 1;
      writeFile("out/zcode.cjs", "bundle\n");
      writeFile("out/provider.json", "{\"ok\":true}\n");
    };
    return { build, state };
  }

  it("首次未命中构建一次并写 stamp；再次命中跳过；force 强制重建", () => {
    seedSource();
    const { build, state } = makeBuild();

    const missResult = ensureAgentBundleBuild({
      build,
      requiredOutputs: outputs(),
      platformKey,
      repoRoot: ROOT,
      env: {},
    });
    expect(missResult.status).toBe("built");
    expect(state.calls).toBe(1);
    expect(statSync(resolve(ROOT, "out/zcode.cjs")).size).toBeGreaterThan(0);

    const hitResult = ensureAgentBundleBuild({
      build,
      requiredOutputs: outputs(),
      platformKey,
      repoRoot: ROOT,
      env: {},
    });
    expect(hitResult.status).toBe("hit");
    expect(state.calls).toBe(1);

    const forcedResult = ensureAgentBundleBuild({
      build,
      requiredOutputs: outputs(),
      platformKey,
      repoRoot: ROOT,
      env: {},
      force: true,
    });
    expect(forcedResult.status).toBe("built");
    expect(state.calls).toBe(2);
  });

  it("产物缺失时即使指纹相同也重建", () => {
    seedSource();
    const { build, state } = makeBuild();

    ensureAgentBundleBuild({ build, requiredOutputs: outputs(), platformKey, repoRoot: ROOT, env: {} });
    expect(state.calls).toBe(1);

    rmSync(resolve(ROOT, "out/zcode.cjs"), { force: true });
    const rebuilt = ensureAgentBundleBuild({
      build,
      requiredOutputs: outputs(),
      platformKey,
      repoRoot: ROOT,
      env: {},
    });
    expect(rebuilt.status).toBe("built");
    expect(state.calls).toBe(2);
  });

  it("stamp 原子写入，目录里不残留 .tmp 文件", () => {
    seedSource();
    const { build } = makeBuild();
    ensureAgentBundleBuild({ build, requiredOutputs: outputs(), platformKey, repoRoot: ROOT, env: {} });

    const stampDir = resolve(ROOT, "packages/desktop/.cache/agent-bundle", platformKey);
    const entries = readdirSync(stampDir);
    expect(entries).toContain("stamp.json");
    expect(entries.some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  it("构建抛错时不写 stamp", () => {
    seedSource();
    const failingBuild = () => {
      throw new Error("boom");
    };
    expect(() =>
      ensureAgentBundleBuild({
        build: failingBuild,
        requiredOutputs: outputs(),
        platformKey,
        repoRoot: ROOT,
        env: {},
      }),
    ).toThrow(/boom/u);

    const stampDir = resolve(ROOT, "packages/desktop/.cache/agent-bundle", platformKey);
    let entries: string[] = [];
    try {
      entries = readdirSync(stampDir);
    } catch {
      entries = [];
    }
    expect(entries).not.toContain("stamp.json");
  });
});
