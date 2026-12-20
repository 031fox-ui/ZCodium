import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_SETTINGS_BACK_BUTTON,
  TID_SETTINGS_PAGE,
  TID_SETTINGS_PERSONALIZATION_CANCEL,
  TID_SETTINGS_PERSONALIZATION_EDITOR,
  TID_SETTINGS_PERSONALIZATION_SAVE,
  TID_SETTINGS_PERSONALIZATION_SIZE_HINT,
  TID_SETTINGS_SECTION_NAV,
  TID_TASK_SETTINGS_BUTTON,
  testId,
} from "@zcode/shared/test-ids";
import {
  DEFAULT_WORKSPACE,
  clearAppData,
  clickTestIdByDom,
  getE2EAppDataPaths,
  waitForWorkspaceApp,
} from "../../helpers/desktop-app.js";
import { sel } from "../../helpers/selectors.js";
import { prepareV4ConversationE2E } from "../../helpers/v4-conversation.js";

const PERSONALIZATION_INSTRUCTIONS = "E2E_PZ_INSTRUCTIONS 永远用中文回复，先给结论。";

/** 个性化编辑的文件就是 Agent 读取的 `~/.zcodium/AGENTS.md`；E2E 的 HOME 已指向隔离目录。 */
function personalizationAgentsFile(): string {
  return join(getE2EAppDataPaths().homeDir, ".zcodium", "AGENTS.md");
}

async function readAgentsFile(): Promise<string | null> {
  try {
    return await readFile(personalizationAgentsFile(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function openSettingsSection(sectionId: string) {
  await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON, { timeout: 15000 });
  await $(sel(TID_SETTINGS_PAGE)).waitForDisplayed({ timeout: 15000 });
  await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, sectionId), {
    timeout: 15000,
    timeoutMsg: `设置页没有出现分区入口：${sectionId}`,
  });
}

describe("设置页个性化（自定义指令）E2E", () => {
  before(async () => {
    await rm(personalizationAgentsFile(), { force: true });
  });

  after(async () => {
    await clearAppData();
  });

  beforeEach(async () => {
    const back = $(sel(TID_SETTINGS_BACK_BUTTON));
    if (await back.isDisplayed()) await back.click();
    await prepareV4ConversationE2E({ skipProvider: true });
    await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30000);
  });

  it("PZ-00: 「自定义修改」是「Agent 能力」组的第一项，个性化紧随其后", async () => {
    await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON, { timeout: 15000 });
    await $(sel(TID_SETTINGS_PAGE)).waitForDisplayed({ timeout: 15000 });

    const groupSections = await browser.execute(() => {
      const group = document.querySelector(
        '[aria-labelledby="settings-sidebar-group-agentCapabilities"]',
      );
      if (!group) return null;
      return Array.from(group.querySelectorAll<HTMLElement>("[data-testid]")).map(
        (item) => item.dataset.testid ?? "",
      );
    });
    expect(groupSections).not.toBeNull();
    expect(groupSections?.[0]).toContain("customModifications");
    expect(groupSections?.[1]).toContain("personalization");
    expect(groupSections?.some((id) => id.includes("memory"))).toBe(true);
  });

  it("PZ-01: 点击个性化直达编辑器，保存后落盘 AGENTS.md", async () => {
    await openSettingsSection("personalization");

    const editor = $(sel(TID_SETTINGS_PERSONALIZATION_EDITOR));
    await editor.waitForDisplayed({
      timeout: 15000,
      timeoutMsg: "点击个性化分区后没有直接出现编辑器",
    });
    expect(await readAgentsFile()).toBeNull();
    expect(await editor.getValue()).toBe("");
    await editor.setValue(PERSONALIZATION_INSTRUCTIONS);
    expect(await readAgentsFile()).toBeNull();
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, {
      timeout: 15000,
      timeoutMsg: "个性化保存按钮没有出现",
    });
    await browser.waitUntil(async () => (await readAgentsFile()) === PERSONALIZATION_INSTRUCTIONS, {
      timeout: 15000,
      timeoutMsg: "保存后没有把内容写入 ~/.zcodium/AGENTS.md",
    });
  });

  it("PZ-02: 文件是唯一事实源，重新进入回显且取消丢弃修改", async () => {
    const seeded = "E2E_PZ_SEEDED 回显校验";
    await writeFile(personalizationAgentsFile(), seeded);

    await openSettingsSection("personalization");
    const editor = $(sel(TID_SETTINGS_PERSONALIZATION_EDITOR));
    await editor.waitForDisplayed({ timeout: 15000 });
    await browser.waitUntil(async () => (await editor.getValue()) === seeded, {
      timeout: 15000,
      timeoutMsg: "进入分区后没有回显 AGENTS.md 的既有内容",
    });

    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).isEnabled()).toBe(false);
    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_CANCEL)).isEnabled()).toBe(false);

    await editor.setValue("E2E_PZ_DISCARDED");
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_CANCEL, { timeout: 15000 });
    await browser.waitUntil(async () => (await editor.getValue()) === seeded, {
      timeout: 15000,
      timeoutMsg: "取消后没有恢复到已保存内容",
    });
    expect(await readAgentsFile()).toBe(seeded);

    await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "general"), { timeout: 15000 });
    await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "personalization"), {
      timeout: 15000,
    });
    await editor.waitForDisplayed({ timeout: 15000 });
    await browser.waitUntil(async () => (await editor.getValue()) === seeded, {
      timeout: 15000,
      timeoutMsg: "重新进入分区后没有回显 AGENTS.md 的内容",
    });
  });

  it("PZ-03: 清空并保存后文件内容被清空", async () => {
    await writeFile(personalizationAgentsFile(), "E2E_PZ_TO_CLEAR");

    await openSettingsSection("personalization");
    const editor = $(sel(TID_SETTINGS_PERSONALIZATION_EDITOR));
    await editor.waitForDisplayed({ timeout: 15000 });
    await browser.waitUntil(async () => (await editor.getValue()) === "E2E_PZ_TO_CLEAR", {
      timeout: 15000,
    });

    await editor.click();
    await browser.keys([process.platform === "darwin" ? "Meta" : "Control", "a"]);
    await browser.keys("Backspace");
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await browser.waitUntil(async () => (await readAgentsFile()) === "", {
      timeout: 15000,
      timeoutMsg: "清空保存后 AGENTS.md 内容没有被清空",
    });
  });

  it("PZ-04: 超过 Agent 读取上限（100KB）的内容被阻断保存并提示", async () => {
    await writeFile(personalizationAgentsFile(), "E2E_PZ_SIZE_BASE");

    await openSettingsSection("personalization");
    const editor = $(sel(TID_SETTINGS_PERSONALIZATION_EDITOR));
    await editor.waitForDisplayed({ timeout: 15000 });
    await browser.waitUntil(async () => (await editor.getValue()) === "E2E_PZ_SIZE_BASE", {
      timeout: 15000,
    });

    const oversized = `${"z".repeat(50 * 1024)}${"中".repeat(25 * 1025)}`;
    await browser.execute(
      (editorTestId: string, text: string) => {
        const textarea = document.querySelector<HTMLTextAreaElement>(
          `[data-testid="${editorTestId}"]`,
        )!;
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        )!.set!;
        setter.call(textarea, text);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      },
      TID_SETTINGS_PERSONALIZATION_EDITOR,
      oversized,
    );
    await $(sel(TID_SETTINGS_PERSONALIZATION_SIZE_HINT)).waitForDisplayed({
      timeout: 15000,
      timeoutMsg: "超限提示没有出现",
    });
    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).isEnabled()).toBe(false);
    expect(await readAgentsFile()).toBe("E2E_PZ_SIZE_BASE");

    await editor.click();
    await browser.keys([process.platform === "darwin" ? "Meta" : "Control", "a"]);
    await browser.keys("Backspace");
    await editor.setValue("E2E_PZ_SIZE_OK");
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await browser.waitUntil(async () => (await readAgentsFile()) === "E2E_PZ_SIZE_OK", {
      timeout: 15000,
      timeoutMsg: "回到限内后保存没有恢复",
    });
  });

  it("PZ-05: 未保存草稿跨分区切换存活", async () => {
    await writeFile(personalizationAgentsFile(), "E2E_PZ5_BASE");

    await openSettingsSection("personalization");
    const editor = $(sel(TID_SETTINGS_PERSONALIZATION_EDITOR));
    await editor.waitForDisplayed({ timeout: 15000 });
    await browser.waitUntil(async () => (await editor.getValue()) === "E2E_PZ5_BASE", {
      timeout: 15000,
    });

    await editor.setValue("E2E_PZ5_DRAFT");
    await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "general"), { timeout: 15000 });
    await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "personalization"), {
      timeout: 15000,
    });
    await editor.waitForDisplayed({ timeout: 15000 });
    await browser.waitUntil(async () => (await editor.getValue()) === "E2E_PZ5_DRAFT", {
      timeout: 15000,
      timeoutMsg: "切走再切回后未保存草稿没有存活",
    });
    expect(await readAgentsFile()).toBe("E2E_PZ5_BASE");
  });
});
