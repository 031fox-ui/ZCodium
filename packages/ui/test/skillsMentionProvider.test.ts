import { describe, expect, it } from "vitest";
import enUS from "../src/i18n/locales/en-US.js";
import zhCN from "../src/i18n/locales/zh-CN.js";
import { mapSkillsToMentionItemsForTest } from "../src/mentions/providers/skillsMentionProvider.js";
import type { IntlInstance } from "../src/i18n/IntlProvider.js";

// 用真实 locale 文件构造 intl，让测试覆盖「技能名 → i18n 键 → locale 值」的完整解析链路，
// 与运行时 useZCodeIntl 行为一致。
function intlFor(messages: Record<string, string>): IntlInstance {
  return {
    formatMessage: ({ id }: { id: string }) => messages[id] ?? id,
  };
}

describe("skills mention provider", () => {
  it("dedupes same-name skills for $ panel and prefers workspace source", () => {
    const items = mapSkillsToMentionItemsForTest([
      {
        id: "claude:user:review:a",
        name: "review",
        description: "user review",
        path: "/home/user/.claude/skills/review/SKILL.md",
        scope: "user",
      },
      {
        id: "claude:plugin:review:b",
        name: "review",
        description: "plugin review",
        path: "/home/user/.claude/plugins/review/skills/review/SKILL.md",
        scope: "plugin",
      },
      {
        id: "claude:workspace:review:c",
        name: "review",
        description: "workspace review",
        path: "/repo/.claude/skills/review/SKILL.md",
        scope: "workspace",
      },
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      label: "review",
      value: "review",
      description: "Workspace · workspace review",
      data: {
        scope: "workspace",
        path: "/repo/.claude/skills/review/SKILL.md",
      },
    });
  });

  it("$ panel displays the original frontmatter skill name without formatting", () => {
    const items = mapSkillsToMentionItemsForTest([
      {
        id: "claude:user:agent-browser:a",
        name: "agent-browser",
        description: "browser",
        path: "/home/user/.claude/skills/agent-browser/SKILL.md",
        scope: "user",
      },
    ]);

    expect(items[0]).toMatchObject({
      label: "agent-browser",
      value: "agent-browser",
      keywords: ["agent-browser", "browser", "user"],
    });
  });

  it("localizes bundled plugin skill descriptions for the $ panel", () => {
    const skill = {
      id: "builtin-pdf",
      name: "pdf",
      description: "专业 PDF 工具集",
      path: "/cache/zcode-plugins-official/document-skills/0.1.0/skills/pdf/SKILL.md",
      scope: "plugin" as const,
      pluginName: "document-skills",
    };

    expect(
      mapSkillsToMentionItemsForTest([skill], intlFor(enUS), "en-US")[0]?.description,
    ).toContain("Plugin · Professional PDF toolkit");
    expect(
      mapSkillsToMentionItemsForTest([skill], intlFor(zhCN), "zh-CN")[0]?.description,
    ).toContain("插件 · 专业的 PDF 工具集");
  });

  it("localizes the official Browser Use tester skill by plugin name", () => {
    const skill = {
      id: "builtin-web-gui-tester",
      name: "web-gui-tester",
      description: "frontmatter fallback",
      path: "/plugins/browser-use/skills/web-gui-tester/SKILL.md",
      scope: "plugin" as const,
      pluginName: "browser-use",
    };

    expect(
      mapSkillsToMentionItemsForTest([skill], intlFor(enUS), "en-US")[0]?.description,
    ).toContain("Plugin · Use the browser automation tooling");
    expect(
      mapSkillsToMentionItemsForTest([skill], intlFor(zhCN), "zh-CN")[0]?.description,
    ).toContain("插件 · 使用会话中可用的浏览器自动化工具");
  });
});
