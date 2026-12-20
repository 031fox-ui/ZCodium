import { describe, expect, it } from "vitest";
import type { ZCodePluginComponentGroup, ZCodePluginInfo } from "@zcode/shared";
import {
  buildInstalledPluginDisplayGroups,
  matchHookDetailForComponent,
  toPluginComponentHookDetail,
} from "@/settings/pluginManagedResourceGroups.js";
import enUS from "@/i18n/locales/en-US.js";
import zhCN from "@/i18n/locales/zh-CN.js";

type HookDetail = NonNullable<ZCodePluginInfo["hookDetails"]>[number];

function makeHookDetail(overrides: Partial<HookDetail> = {}): HookDetail {
  return {
    command: "node hooks/format.js",
    event: "PreToolUse",
    runnable: true,
    sourcePath: "/cache/plugin/hooks/hooks.json",
    type: "command",
    ...overrides,
  };
}

function makePlugin(overrides: Partial<ZCodePluginInfo> = {}): ZCodePluginInfo {
  return {
    commandRootCount: 0,
    enabled: true,
    id: "superpowers@zcode-plugins-official",
    marketplace: "zcode-plugins-official",
    mcpServerNames: [],
    name: "superpowers",
    rootPath: "/cache/superpowers",
    skillCount: 2,
    skillRootCount: 1,
    source: "official",
    ...overrides,
  };
}

function makeComponents(): ZCodePluginComponentGroup[] {
  return [
    { kind: "skill", items: [{ name: "brainstorming", description: "Plan first" }] },
    {
      kind: "hook",
      items: [{ name: "PreToolUse" }, { name: "SessionStart" }, { name: "Unknown" }],
    },
  ];
}

describe("plugin component detail dialog", () => {
  describe("toPluginComponentHookDetail", () => {
    it("projects only the fields shown in the dialog and omits missing optionals", () => {
      expect(toPluginComponentHookDetail(makeHookDetail())).toEqual({
        command: "node hooks/format.js",
        event: "PreToolUse",
        sourcePath: "/cache/plugin/hooks/hooks.json",
        type: "command",
      });
    });

    it("keeps matcher, async and timeoutMs when present", () => {
      expect(
        toPluginComponentHookDetail(
          makeHookDetail({ async: true, matcher: "Bash", timeoutMs: 5000 }),
        ),
      ).toEqual({
        async: true,
        command: "node hooks/format.js",
        event: "PreToolUse",
        matcher: "Bash",
        sourcePath: "/cache/plugin/hooks/hooks.json",
        timeoutMs: 5000,
        type: "command",
      });
    });
  });

  describe("matchHookDetailForComponent", () => {
    it("matches by exact event name first", () => {
      const details = [makeHookDetail({ event: "PreToolUse" })];
      expect(matchHookDetailForComponent("PreToolUse", details)?.event).toBe("PreToolUse");
    });

    it("falls back to case-insensitive containment", () => {
      const details = [makeHookDetail({ event: "PreToolUse" })];
      expect(matchHookDetailForComponent("pre-tool-use", details)).toBeUndefined();
      expect(matchHookDetailForComponent("pretooluse", details)?.event).toBe("PreToolUse");
    });

    it("returns undefined when nothing matches or no details are supplied", () => {
      expect(matchHookDetailForComponent("SessionStart", [makeHookDetail()])).toBeUndefined();
      expect(matchHookDetailForComponent("PreToolUse", undefined)).toBeUndefined();
      expect(matchHookDetailForComponent("PreToolUse", [])).toBeUndefined();
    });
  });

  describe("buildInstalledPluginDisplayGroups hook mapping", () => {
    it("attaches hookDetail only to matching hook items", () => {
      const groups = buildInstalledPluginDisplayGroups(
        makePlugin({
          components: makeComponents(),
          hookDetails: [makeHookDetail({ event: "PreToolUse", timeoutMs: 1000 })],
        }),
      );
      const hookGroup = groups.find((group) => group.kind === "hook");
      const byName = Object.fromEntries(
        (hookGroup?.items ?? []).map((item) => [item.name, item.hookDetail]),
      );
      expect(byName.PreToolUse).toEqual({
        command: "node hooks/format.js",
        event: "PreToolUse",
        sourcePath: "/cache/plugin/hooks/hooks.json",
        timeoutMs: 1000,
        type: "command",
      });
      // 没有对应明细的事件不带 hookDetail，不伪造。
      expect(byName.SessionStart).toBeUndefined();
      expect(byName.Unknown).toBeUndefined();
    });

    it("never attaches hook details to non-hook groups", () => {
      const groups = buildInstalledPluginDisplayGroups(
        makePlugin({
          components: makeComponents(),
          hookDetails: [makeHookDetail({ event: "brainstorming" })],
        }),
      );
      const skillGroup = groups.find((group) => group.kind === "skill");
      expect(skillGroup?.items[0]?.hookDetail).toBeUndefined();
    });

    it("leaves hook items without detail when the plugin has no hookDetails", () => {
      const groups = buildInstalledPluginDisplayGroups(
        makePlugin({ components: makeComponents() }),
      );
      const hookGroup = groups.find((group) => group.kind === "hook");
      expect(hookGroup?.items.every((item) => item.hookDetail === undefined)).toBe(true);
    });
  });

  describe("componentDetail i18n keys", () => {
    const prefix = "settings.plugins.detail.componentDetail.";
    it("exist in both en-US and zh-CN", () => {
      const enKeys = Object.keys(enUS).filter((key) => key.startsWith(prefix));
      const zhKeys = Object.keys(zhCN).filter((key) => key.startsWith(prefix));
      expect(enKeys.length).toBeGreaterThan(0);
      expect(new Set(enKeys)).toEqual(new Set(zhKeys));
    });
  });
});
