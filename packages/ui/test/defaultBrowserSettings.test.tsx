// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => {
  const getChromeExtensionBridgeStatus = vi.fn(async () => ({
    listening: true,
    extensionDirectory: "/tmp/zcodium/browser-extension",
    browsers: [],
  }));
  const onChromeExtensionBridgeStatusChanged = vi.fn(() => () => {});
  const openChromeExtensionDirectory = vi.fn(async () => ({
    success: true,
    directory: "/tmp/zcodium/browser-extension",
  }));
  const openBrowserExtensionsPage = vi.fn(async () => ({
    result: "copied" as const,
    url: "chrome://extensions",
  }));
  return {
    getChromeExtensionBridgeStatus,
    onChromeExtensionBridgeStatusChanged,
    openChromeExtensionDirectory,
    openBrowserExtensionsPage,
  };
});

vi.mock("@/hooks/usePlatform.js", () => ({
  usePlatform: () => ({
    getChromeExtensionBridgeStatus: h.getChromeExtensionBridgeStatus,
    onChromeExtensionBridgeStatusChanged: h.onChromeExtensionBridgeStatusChanged,
    openChromeExtensionDirectory: h.openChromeExtensionDirectory,
    openBrowserExtensionsPage: h.openBrowserExtensionsPage,
  }),
}));
vi.mock("@/hooks/useSettingService.js", () => ({
  useSettings: () => ({
    settings: { browserUseDefaultBrowser: "chrome" },
    update: vi.fn(async () => {}),
  }),
}));
vi.mock("@/i18n/IntlProvider.js", () => ({
  useZCodeIntl: () => ({
    intl: { formatMessage: ({ id }: { id: string }) => id },
  }),
}));
vi.mock("@/components/ui/toast.js", () => ({ toast: vi.fn() }));

import { DefaultBrowserSettings } from "@/settings/DefaultBrowserSettings.js";

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  h.getChromeExtensionBridgeStatus.mockResolvedValue({
    listening: true,
    extensionDirectory: "/tmp/zcodium/browser-extension",
    browsers: [],
  });
});

afterEach(() => {
  cleanup();
});

function renderSettings() {
  return render(createElement(DefaultBrowserSettings));
}

describe("DefaultBrowserSettings extension connection", () => {
  it("shows a connected badge when the chosen Chrome extension is online", async () => {
    h.getChromeExtensionBridgeStatus.mockResolvedValue({
      listening: true,
      extensionDirectory: "/tmp/zcodium/browser-extension",
      browsers: [{ name: "Google Chrome", extensionVersion: "0.1.3" }],
    });

    renderSettings();

    const status = await screen.findByTestId("settings-browser-extension-status");
    expect(status.getAttribute("data-state")).toBe("connected");
    expect(status.textContent).toContain("settings.browser.otherBrowser.connected");
  });

  it("shows install steps and opens the synced extension folder when not installed", async () => {
    renderSettings();

    const status = await screen.findByTestId("settings-browser-extension-status");
    expect(status.getAttribute("data-state")).toBe("notInstalled");
    expect(screen.getByRole("button", { name: "settings.browser.otherBrowser.openFolder" })).toBeTruthy();
    expect(screen.getByTestId("settings-browser-extensions-page-link").textContent).toBe(
      "chrome://extensions",
    );

    fireEvent.click(screen.getByRole("button", { name: "settings.browser.otherBrowser.openFolder" }));
    await waitFor(() => {
      expect(h.openChromeExtensionDirectory).toHaveBeenCalledOnce();
    });
  });

  it("reports unavailable without an open-folder action when the bridge port is busy", async () => {
    h.getChromeExtensionBridgeStatus.mockResolvedValue({
      listening: false,
      extensionDirectory: "/tmp/zcodium/browser-extension",
      browsers: [],
    });

    renderSettings();

    const status = await screen.findByTestId("settings-browser-extension-status");
    expect(status.getAttribute("data-state")).toBe("unavailable");
    expect(
      screen.queryByRole("button", { name: "settings.browser.otherBrowser.openFolder" }),
    ).toBeNull();
    expect(
      screen.queryByTestId("settings-browser-extensions-page-link"),
    ).toBeNull();
  });
});
