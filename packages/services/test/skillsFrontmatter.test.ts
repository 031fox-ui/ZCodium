import { describe, expect, it } from "vitest";
import { readFrontmatter } from "../src/skills/skillsService.js";

describe("skills frontmatter parsing", () => {
  it("keeps the full description when an unquoted value contains a YAML comment marker", () => {
    // 设计技能 html-ppt-hermes-cyber-terminal 的 description 未加引号且含「 — #0a0c10」。
    // 严格 YAML 会把 ` #` 当注释起点只留下半句；设置页应与 CLI/agent 一致保留整行。
    const parsed = readFrontmatter(
      [
        "---",
        "name: html-ppt-hermes-cyber-terminal",
        "description: 暗终端 honest-review deck — #0a0c10 黑底 + 56px 赛博网格",
        "---",
        "",
        "# Skill",
      ].join("\n"),
    );
    expect(parsed.description).toBe("暗终端 honest-review deck — #0a0c10 黑底 + 56px 赛博网格");
    expect(parsed.parseOk).toBe(false);
  });

  it("parses quoted descriptions through strict YAML", () => {
    const parsed = readFrontmatter(
      ["---", "name: sample", "description: 'Color #0a0c10 stays'", "---", ""].join("\n"),
    );
    expect(parsed.description).toBe("Color #0a0c10 stays");
    expect(parsed.parseOk).toBe(true);
  });

  it("keeps ordinary unquoted descriptions unchanged", () => {
    const parsed = readFrontmatter(
      ["---", "name: sample", "description: 普通技能描述", "---", ""].join("\n"),
    );
    expect(parsed.description).toBe("普通技能描述");
    expect(parsed.parseOk).toBe(true);
  });
});
