// @vitest-environment jsdom
// 官方 4.2 设置同步（docs/specs/settings-official-4.2-parity.md）：
// 默认浏览器下拉、文件树 HTML 打开方式开关与隐藏项目行设备名的本地持久化/广播。
import { createElement, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IBroadcastService } from "@zcode/services";
import { createZCodeStore } from "@/store/index.js";

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  update: vi.fn(async (_patch: Record<string, unknown>) => {}),
  toast: vi.fn(),
  onValueChange: undefined as ((value: string) => void) | undefined,
}));

vi.mock("@/hooks/useSettingService.js", () => ({
  useSettings: () => ({ settings: mocks.settings, update: mocks.update }),
}));
vi.mock("@/components/ui/toast.js", () => ({ toast: mocks.toast }));
vi.mock("@/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/i18n/IntlProvider.js", () => ({
  useZCodeIntl: () => ({ intl: { formatMessage: ({ id }: { id: string }) => id } }),
}));
vi.mock("@/components/ui/select.js", () => ({
  Select: ({
    children,
    value,
    onValueChange,
  }: {
    children: ReactNode;
    value: string;
    onValueChange: (value: string) => void;
  }) => {
    mocks.onValueChange = onValueChange;
    return createElement("div", { "data-value": value, "data-testid": "select" }, children);
  },
  SelectTrigger: ({ children, ...props }: { children: ReactNode }) =>
    createElement("button", props, children),
  SelectValue: () => createElement("span"),
  SelectContent: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) =>
    createElement("div", { "data-testid": `option-${value}` }, children),
}));

import { DefaultBrowserSettings } from "@/settings/DefaultBrowserSettings.js";
import { FileTreeHtmlOpenSetting } from "@/settings/FileTreeHtmlOpenSetting.js";

function createBroadcastFixture() {
  let receive: Parameters<IBroadcastService["onMessage"]>[0] | undefined;
  const send = vi.fn(async () => {});
  const service: IBroadcastService = {
    send,
    acquireClaim: async () => ({ status: "unavailable" }),
    commitClaim: async () => {},
    releaseClaim: async () => {},
    tryClaim: async () => false,
    onMessage: (listener) => {
      receive = listener;
      return { dispose: () => {} };
    },
  };
  return { send, service, receive: () => receive };
}

beforeEach(() => {
  mocks.settings = { fileTreeHtmlClickOpensBrowser: false, browserUseDefaultBrowser: "iab" };
  mocks.update.mockReset();
  mocks.update.mockImplementation(async (patch: Record<string, unknown>) => {
    Object.assign(mocks.settings, patch);
  });
  mocks.toast.mockReset();
  mocks.onValueChange = undefined;
  localStorage.clear();
});

afterEach(cleanup);

describe("DefaultBrowserSettings", () => {
  it("默认选中内置浏览器并列出三个选项", () => {
    render(createElement(DefaultBrowserSettings));

    expect(screen.getByTestId("select").getAttribute("data-value")).toBe("iab");
    for (const option of ["iab", "chrome", "edge"]) {
      expect(screen.getByTestId(`option-${option}`)).toBeDefined();
    }
  });

  it("选择外部浏览器时通过设置服务持久化，非法值不提交", async () => {
    render(createElement(DefaultBrowserSettings));

    act(() => mocks.onValueChange?.("chrome"));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith({ browserUseDefaultBrowser: "chrome" }),
    );

    mocks.update.mockClear();
    act(() => mocks.onValueChange?.("safari"));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("保存失败时提示错误", async () => {
    mocks.update.mockRejectedValueOnce(new Error("boom"));
    render(createElement(DefaultBrowserSettings));

    act(() => mocks.onValueChange?.("edge"));
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith("settings.browser.otherBrowser.saveError"),
    );
  });
});

describe("FileTreeHtmlOpenSetting", () => {
  it("默认关闭，开启后写入本机设置", async () => {
    render(createElement(FileTreeHtmlOpenSetting));
    const toggle = screen.getByRole("switch", {
      name: "settings.browser.htmlClickOpensBrowser",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith({ fileTreeHtmlClickOpensBrowser: true }),
    );
  });

  it("设置值已开启时反映选中态", () => {
    mocks.settings = { fileTreeHtmlClickOpensBrowser: true };
    render(createElement(FileTreeHtmlOpenSetting));

    expect(
      screen
        .getByRole("switch", { name: "settings.browser.htmlClickOpensBrowser" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});

describe("hideProjectDeviceNames 本地偏好", () => {
  it("持久化到 localStorage 并跨窗口广播，收到广播不回播", () => {
    const { send, service, receive } = createBroadcastFixture();
    const store = createZCodeStore(service);
    expect(store.getState().hideProjectDeviceNames).toBe(false);

    store.getState().setHideProjectDeviceNames(true);
    expect(store.getState().hideProjectDeviceNames).toBe(true);
    expect(localStorage.getItem("zcode-hide-project-device-names")).toBe("true");
    expect(send).toHaveBeenCalledWith({
      channel: "state:hideProjectDeviceNames",
      payload: true,
    });
    send.mockClear();

    receive()?.({ channel: "state:hideProjectDeviceNames", payload: false });
    expect(store.getState().hideProjectDeviceNames).toBe(false);
    expect(localStorage.getItem("zcode-hide-project-device-names")).toBe("false");
    expect(send).not.toHaveBeenCalled();
  });

  it("新窗口从 localStorage 恢复上次选择", () => {
    localStorage.setItem("zcode-hide-project-device-names", "true");
    const { service } = createBroadcastFixture();
    const store = createZCodeStore(service);

    expect(store.getState().hideProjectDeviceNames).toBe(true);
  });
});
