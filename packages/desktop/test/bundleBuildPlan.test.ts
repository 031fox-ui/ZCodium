import { describe, expect, it } from "vitest";
import { resolveBuildStepPlan } from "../scripts/bundle.mjs";

// 回归：desktop 的 `build` 脚本本身包含 prepare:runtime-assets，
// bundle 曾经先跑一次 prepare 再跑 build，导致默认构建重建两次 agent bundle，
// 并且 --skip-prepare 静默失效。这里锁定 prepare 只由 bundle 决定、且只出现一次。
describe("resolveBuildStepPlan", () => {
  it("默认构建只 prepare 一次，并调用不含 prepare 的构建脚本", () => {
    const steps = resolveBuildStepPlan({ skipPrepare: false, skipBuild: false });
    expect(steps.filter((step) => step === "prepare:runtime-assets")).toHaveLength(1);
    expect(steps).toEqual(["prepare:runtime-assets", "build:no-runtime-assets"]);
    // 不能再出现包含 prepare 的 `build` 脚本，否则会重复重建 runtime assets。
    expect(steps).not.toContain("build");
  });

  it("--skip-prepare 时不执行 prepare，构建阶段仍然运行", () => {
    const steps = resolveBuildStepPlan({ skipPrepare: true, skipBuild: false });
    expect(steps).toEqual(["build:no-runtime-assets"]);
  });

  it("--skip-build 时只 prepare", () => {
    const steps = resolveBuildStepPlan({ skipPrepare: false, skipBuild: true });
    expect(steps).toEqual(["prepare:runtime-assets"]);
  });

  it("同时跳过时不做任何 pnpm 脚本调用", () => {
    expect(resolveBuildStepPlan({ skipPrepare: true, skipBuild: true })).toEqual([]);
  });
});
