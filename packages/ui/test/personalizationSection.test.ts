// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ISettingService } from "@zcode/services";
import { USER_INSTRUCTIONS_MAX_BYTES } from "@zcode/shared";
import {
  TID_SETTINGS_PERSONALIZATION_CANCEL,
  TID_SETTINGS_PERSONALIZATION_EDITOR,
  TID_SETTINGS_PERSONALIZATION_SIZE_HINT,
  TID_SETTINGS_PERSONALIZATION_SAVE,
} from "@zcode/shared/test-ids";

const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/i18n/IntlProvider.js", () => ({
  useZCodeIntl: () => ({
    locale: "zh-CN",
    intl: {
      formatMessage: ({ id }: { id: string }, values?: Record<string, string | number>) =>
        values
          ? `${id}:${Object.entries(values)
              .map(([key, value]) => `${key}=${value}`)
              .join(",")}`
          : id,
    },
  }),
}));

vi.mock("@/components/ui/toast.js", () => ({
  toast: (message: string) => toastMock(message),
}));

vi.mock("@/logger.js", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { PersonalizationSection } from "@/settings/PersonalizationSection.js";

type PersonalizationSettingService = Pick<
  ISettingService,
  "getUserInstructions" | "saveUserInstructions"
>;

function createService(
  content = "",
  overrides: Partial<PersonalizationSettingService> = {},
): PersonalizationSettingService {
  return {
    getUserInstructions: vi.fn(async () => ({ content, filePath: "~/.zcodium/AGENTS.md" })),
    saveUserInstructions: vi.fn(async () => undefined),
    ...overrides,
  };
}

function renderSection(
  service: PersonalizationSettingService,
  isDesktop = true,
) {
  render(createElement(PersonalizationSection, { settingService: service, isDesktop }));
}

function editor(): HTMLTextAreaElement {
  return screen.getByTestId(TID_SETTINGS_PERSONALIZATION_EDITOR) as HTMLTextAreaElement;
}

function saveButton(): HTMLButtonElement {
  return screen.getByTestId(TID_SETTINGS_PERSONALIZATION_SAVE) as HTMLButtonElement;
}

describe("PersonalizationSection", () => {
  afterEach(() => {
    cleanup();
    toastMock.mockClear();
  });

  it("桌面端渲染编辑器并回显已保存内容", async () => {
    const service = createService("已有指令");
    renderSection(service, true);

    await waitFor(() => {
      expect(editor().value).toBe("已有指令");
    });
  });

  it("保存后调用服务并提示成功", async () => {
    const service = createService("");
    renderSection(service, true);

    await waitFor(() => {
      expect(editor().disabled).toBe(false);
    });

    fireEvent.change(editor(), { target: { value: "新指令" } });
    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(service.saveUserInstructions).toHaveBeenCalledWith("新指令");
    });
    expect(toastMock).toHaveBeenCalledWith("settings.personalization.saved");
  });

  it("取消丢弃修改", async () => {
    const service = createService("基线");
    renderSection(service, true);

    await waitFor(() => {
      expect(editor().value).toBe("基线");
    });

    fireEvent.change(editor(), { target: { value: "临时修改" } });
    fireEvent.click(
      screen.getByTestId(TID_SETTINGS_PERSONALIZATION_CANCEL) as HTMLButtonElement,
    );

    await waitFor(() => {
      expect(editor().value).toBe("基线");
    });
    expect(service.saveUserInstructions).not.toHaveBeenCalled();
  });

  it("超过读取上限时阻断保存", async () => {
    const service = createService("");
    renderSection(service, true);

    await waitFor(() => {
      expect(editor().disabled).toBe(false);
    });

    fireEvent.change(editor(), { target: { value: "a".repeat(USER_INSTRUCTIONS_MAX_BYTES + 1) } });

    await waitFor(() => {
      expect(saveButton().disabled).toBe(true);
    });
    expect(screen.getByTestId(TID_SETTINGS_PERSONALIZATION_SIZE_HINT)).not.toBeNull();
    expect(service.saveUserInstructions).not.toHaveBeenCalled();
  });

  it("Web 远控只显示本地指引且不发起读写", () => {
    const service = createService("内容");
    renderSection(service, false);

    expect(screen.getByText("settings.personalization.localOnly")).not.toBeNull();
    expect(screen.queryByTestId(TID_SETTINGS_PERSONALIZATION_EDITOR)).toBeNull();
    expect(service.getUserInstructions).not.toHaveBeenCalled();
    expect(service.saveUserInstructions).not.toHaveBeenCalled();
  });
});
