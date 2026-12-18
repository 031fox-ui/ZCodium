import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PluginStoreActions } from "../src/settings/PluginStoreCard.js";
import type { StorePluginItem } from "../src/settings/pluginStoreListing.js";

vi.mock("@/ControlHintTooltip.js", () => ({
  ControlHintTooltip: ({ children, title }: { children: ReactNode; title: string }) =>
    createElement("span", { "data-tooltip-title": title }, children),
}));

vi.mock("@/i18n/IntlProvider.js", () => ({
  useZCodeIntl: () => ({
    locale: "en-US",
    intl: {
      formatMessage: ({ id }: { id: string }) => id,
    },
  }),
}));

const actions: PluginStoreActions = {
  onOpenDetail: () => {},
  onInstall: () => {},
  onUninstall: () => {},
  onSetEnabled: () => {},
  onUpdate: () => {},
  operationId: null,
  togglingPluginId: null,
};

describe("PluginStoreListView installed entries", () => {
  it("shows each installed plugin display name on its market card", async () => {
    const item: StorePluginItem = {
      id: "example-plugin@zcode-plugins-official",
      name: "example-plugin",
      marketplace: "zcode-plugins-official",
      installed: true,
      restorable: false,
      orphaned: false,
      listing: { displayName: "Example Plugin", category: "developer-tools" },
      info: {
        id: "example-plugin@zcode-plugins-official",
        name: "example-plugin",
        marketplace: "zcode-plugins-official",
        enabled: false,
        source: "official",
        skillRootCount: 0,
        commandRootCount: 0,
        mcpServerNames: [],
        rootPath: "/builtin/example-plugin",
      },
    };
    const { PluginStoreListView } = await import("../src/settings/PluginStoreListView.js");
    const html = renderToStaticMarkup(
      createElement(PluginStoreListView, {
        items: [item],
        marketplaces: [],
        actions,
        loading: false,
        query: "",
        onQueryChange: () => {},
        segment: "public",
        onSegmentChange: () => {},
      }),
    );

    // 官方 4.2 移除了已安装横条；已安装插件以卡片网格展示，显示名在卡片标题行。
    expect(html).toContain('data-testid="plugin-store-card"');
    expect(html).toContain("Example Plugin");
    expect(html).toContain("py-4 first:pt-0 last:pb-0");
    expect(html).toContain("h-px bg-surface");
  });
});
