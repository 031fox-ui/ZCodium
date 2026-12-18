import { describe, expect, it } from "vitest";
import { readSourceTextAsync } from "./readSourceText.js";

describe("plugin settings scope interaction", () => {
  it("explains workspace overrides and exposes a reset action", async () => {
    const source = await readSourceTextAsync(
      new URL("../src/settings/PluginsSection.tsx", import.meta.url),
    );
    const detailSource = await readSourceTextAsync(
      new URL("../src/settings/PluginStoreDetailView.tsx", import.meta.url),
    );

    // 官方 4.2 起管理列表复用市场卡片，行内不再渲染 scope 徽标；
    // Workspace 覆盖说明保留在分组提示，重置入口在详情页与卡片动作。
    expect(source).toContain('id: "settings.plugins.scope.workspaceHint"');
    expect(source).toContain('data-testid="plugin-settings-workspace-scope-hint"');
    expect(source).toContain("onResetConfig:");
    expect(source).toContain("handleResetPluginConfig(pluginId)");
    expect(detailSource).toContain('data-testid="plugin-store-reset-config"');
    expect(detailSource).toContain('id: "settings.plugins.scope.restoreUserDefault"');
    // 逐项投影不能退回单个全局 togglingPluginId，否则 A/B 并发会吞掉 A 的 busy。
    expect(detailSource).toContain("isItemBusy(item, actions)");
    expect(source).toContain("activeOperations");
  });

  it("allows a resource to override the compact default scope label", async () => {
    const source = await readSourceTextAsync(
      new URL("../src/settings/SettingsScopeBadge.tsx", import.meta.url),
    );

    expect(source).toContain("label?: string");
    expect(source).toContain("{label ?? intl.formatMessage({ id: `settings.scope.${scope}` })}");
  });
});
