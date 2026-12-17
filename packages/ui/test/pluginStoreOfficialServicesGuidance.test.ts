import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StorePluginItem } from "../src/settings/pluginStoreListing.js";
import type { PluginStoreActions } from "../src/settings/PluginStoreCard.js";

function storeItem(overrides: Partial<StorePluginItem> = {}): StorePluginItem {
  const id = overrides.id ?? "lark-cli@zcode-plugins-official";
  const [name = "", marketplace = ""] = id.split("@");
  return {
    id,
    name,
    marketplace,
    installed: false,
    restorable: false,
    orphaned: false,
    ...overrides,
  };
}

function makeActions(overrides: Partial<PluginStoreActions> = {}): PluginStoreActions {
  return {
    onOpenDetail: () => {},
    onInstall: () => {},
    onUninstall: () => {},
    onUpdate: () => {},
    operationId: null,
    togglingPluginId: null,
    ...overrides,
  };
}

async function renderDetail(
  item: StorePluginItem,
  options: { officialServicesDisabled?: boolean; onOpen?: () => void } = {},
): Promise<string> {
  const { PluginStoreDetailView } = await import("../src/settings/PluginStoreDetailView.js");
  const { ZCodeIntlProvider } = await import("@/i18n/IntlProvider.js");
  return renderToStaticMarkup(
    createElement(
      ZCodeIntlProvider,
      { initialLocale: "zh-CN" },
      createElement(PluginStoreDetailView, {
        item,
        actions: makeActions(),
        onRetryDescribe: () => {},
        onUsePrompt: () => {},
        officialServicesDisabled: options.officialServicesDisabled,
        onOpenOfficialServicesSettings: options.onOpen ?? (() => {}),
      }),
    ),
  );
}

describe("plugin store official services guidance", () => {
  it("always shows the guidance banner for cached official CDN entries when services are off", async () => {
    const html = await renderDetail(storeItem(), { officialServicesDisabled: true });

    expect(html).toContain('data-testid="plugin-store-official-services-disabled"');
    // 文案里的“Z.AI 服务”是可点击的跳转入口。
    expect(html).toContain('data-testid="official-services-settings-link"');
    expect(html).toContain(">Z.AI 服务</button>");
  });

  it("never shows the guidance banner for built-in plugins", async () => {
    const html = await renderDetail(
      storeItem({ id: "documents@zcode-plugins-official", builtin: true }),
      {
        officialServicesDisabled: true,
      },
    );

    expect(html).not.toContain('data-testid="plugin-store-official-services-disabled"');
  });

  it("hides the banner while official services are enabled", async () => {
    const html = await renderDetail(storeItem(), { officialServicesDisabled: false });

    expect(html).not.toContain('data-testid="plugin-store-official-services-disabled"');
  });

  it("does not show the guidance for personal marketplace entries", async () => {
    const html = await renderDetail(storeItem({ id: "local@personal", marketplace: "personal" }), {
      officialServicesDisabled: true,
    });

    expect(html).not.toContain('data-testid="plugin-store-official-services-disabled"');
  });
});

describe("OfficialServicesMentionLink", () => {
  const policyMessage =
    "ZCodium 默认不连接官方平台，marketplace 功能未开启。可前往设置的“Z.AI 服务”里打开；反馈请访问 https://github.com/ZCodium-project/ZCodium/issues";

  it("turns the official services mention inside a policy error into a jump button", async () => {
    const { OfficialServicesMentionLink } =
      await import("../src/settings/PluginStoreDetailView.js");
    const html = renderToStaticMarkup(
      createElement(OfficialServicesMentionLink, {
        text: policyMessage,
        onOpenSettings: () => {},
      }),
    );

    expect(html).toContain('data-testid="official-services-settings-link"');
    expect(html).toContain(">Z.AI 服务</button>");
    expect(html).toContain("默认不连接官方平台");
    expect(html).toContain("功能未开启");
  });

  it("renders plain text when the mention is absent", async () => {
    const { OfficialServicesMentionLink } =
      await import("../src/settings/PluginStoreDetailView.js");
    const html = renderToStaticMarkup(
      createElement(OfficialServicesMentionLink, {
        text: "网络连接失败，请稍后重试",
        onOpenSettings: () => {},
      }),
    );

    expect(html).not.toContain("official-services-settings-link");
    expect(html).toBe("网络连接失败，请稍后重试");
  });

  it("supports the English mention for localized guidance", async () => {
    const { OfficialServicesMentionLink } =
      await import("../src/settings/PluginStoreDetailView.js");
    const html = renderToStaticMarkup(
      createElement(OfficialServicesMentionLink, {
        text: "Go to Settings → Z.AI services to enable it.",
        mention: "Z.AI services",
        onOpenSettings: () => {},
      }),
    );

    expect(html).toContain('data-testid="official-services-settings-link"');
    expect(html).toContain(">Z.AI services</button>");
  });
});
