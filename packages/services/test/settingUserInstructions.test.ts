import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { USER_INSTRUCTIONS_MAX_BYTES } from "@zcode/shared";
import { createSettingService } from "../src/setting/settingService.js";

/**
 * 个性化（用户自定义指令）服务端测试。
 * HOME 解析与 CLI adapter 一致（HOME || USERPROFILE || os.homedir()），
 * spec 见 docs/ui/settings-personalization.md。
 */
describe("settingService user instructions", () => {
  let homeDir: string;
  let originalHome: string | undefined;
  let originalUserProfile: string | undefined;

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), "zcodium-user-instructions-"));
    originalHome = process.env.HOME;
    originalUserProfile = process.env.USERPROFILE;
    process.env.HOME = homeDir;
    process.env.USERPROFILE = homeDir;
  });

  afterEach(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    if (originalUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = originalUserProfile;
    rmSync(homeDir, { recursive: true, force: true });
  });

  it("文件缺失时返回空内容与真实文件路径", async () => {
    const service = createSettingService();
    const result = await service.getUserInstructions();

    expect(result.content).toBe("");
    expect(result.filePath).toBe(join(homeDir, ".zcodium", "AGENTS.md"));
  });

  it("保存后读取内容一致", async () => {
    const service = createSettingService();
    const content = "永远用中文回复，先给结论。";

    await service.saveUserInstructions(content);
    const result = await service.getUserInstructions();

    expect(result.content).toBe(content);
    expect(result.filePath).toBe(join(homeDir, ".zcodium", "AGENTS.md"));
  });

  it("目录缺失时保存按需创建 ~/.zcodium", async () => {
    const service = createSettingService();
    await service.saveUserInstructions("first");

    const result = await service.getUserInstructions();

    expect(result.content).toBe("first");
  });

  it("超过 Agent 读取上限时抛稳定错误码且不落盘", async () => {
    const service = createSettingService();
    const content = "a".repeat(USER_INSTRUCTIONS_MAX_BYTES + 1);

    await expect(service.saveUserInstructions(content)).rejects.toMatchObject({
      code: "user_instructions_too_large",
    });
    const result = await service.getUserInstructions();

    expect(result.content).toBe("");
  });
});
