import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { settingsResourceRowInteraction } from "../src/settings/settingsResourceRowInteraction.js";

const editableResourceRows = [
  "CommandCard.tsx",
  "HooksList.tsx",
  "McpServerList.tsx",
  "SubagentsSection.tsx",
] as const;

const defaultCursorResourceLists = [...editableResourceRows, "SkillsSection.tsx"] as const;

describe("settings resource row navigation", () => {
  it("removes dedicated edit icons from resource lists", async () => {
    for (const fileName of editableResourceRows) {
      const source = await readFile(
        new URL(`../src/settings/${fileName}`, import.meta.url),
        "utf8",
      );

      expect(source, fileName).not.toContain("<Pencil");
    }
  });

  it("makes editable rows keyboard accessible", async () => {
    for (const fileName of editableResourceRows) {
      const source = await readFile(
        new URL(`../src/settings/${fileName}`, import.meta.url),
        "utf8",
      );

      expect(source, fileName).toContain("settingsResourceRowInteraction");
    }

    const interactionSource = await readFile(
      new URL("../src/settings/settingsResourceRowInteraction.ts", import.meta.url),
      "utf8",
    );
    expect(interactionSource).toContain('role: "button"');
    expect(interactionSource).toContain("onKeyDown");
    expect(interactionSource).toContain('event.key === "Enter" || event.key === " "');
    expect(interactionSource).toContain("closest(INTERACTIVE_SELECTOR)");
  });

  it("ignores clicks from portal-rendered menu items outside the row DOM", () => {
    const onActivate = vi.fn();
    const onClick = settingsResourceRowInteraction(onActivate).onClick!;
    const makeEvent = (insideRow: boolean, closestMatch: unknown = null) =>
      ({
        target: { closest: () => closestMatch },
        currentTarget: { contains: () => insideRow },
      }) as unknown as Parameters<typeof onClick>[0];

    // 菜单项 role=menuitemradio 经 Portal 渲染在 row DOM 外，即使 React 事件冒泡到行也不能触发行激活。
    onClick(makeEvent(false));
    expect(onActivate).not.toHaveBeenCalled();

    // 行 DOM 内的普通点击才触发行激活。
    onClick(makeEvent(true));
    expect(onActivate).toHaveBeenCalledTimes(1);

    // 行内的按钮/开关等交互元素继续保持不触发行激活。
    onClick(makeEvent(true, {}));
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("keeps the default arrow cursor on clickable rows", async () => {
    for (const fileName of defaultCursorResourceLists) {
      const source = await readFile(
        new URL(`../src/settings/${fileName}`, import.meta.url),
        "utf8",
      );
      expect(source, fileName).not.toContain("cursor-pointer");
      expect(source, fileName).toContain("cursor-default");
      expect(source, fileName).toContain("hover:bg-hover");
    }
  });
});
