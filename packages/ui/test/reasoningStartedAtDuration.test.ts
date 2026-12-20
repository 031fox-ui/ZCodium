// @vitest-environment jsdom
import type { IBroadcastService, IServiceAccessor } from "@zcode/services";
import type { IPlatformService } from "@zcode/shared";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { PlatformProvider } from "@/hooks/usePlatform.js";
import { ServiceProvider } from "@/hooks/useServices.js";
import { StoreProvider } from "@/store/StoreProvider.js";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "../src/components/ai-elements/reasoning.js";

const mockServices = {} as IServiceAccessor;
const mockPlatform = {
  reportTelemetryEvent: async () => {},
} as unknown as IPlatformService;
const mockBroadcastService: IBroadcastService = {
  send: async () => {},
  onMessage: () => ({ dispose: () => {} }),
};

function renderReasoning(startedAt: number) {
  return render(
    createElement(
      ZCodeIntlProvider,
      { initialLocale: "zh-CN" },
      createElement(
        ServiceProvider,
        { services: mockServices },
        createElement(
          PlatformProvider,
          { platform: mockPlatform },
          createElement(
            StoreProvider,
            { broadcastService: mockBroadcastService },
            createElement(
              Reasoning,
              { className: "w-full", defaultOpen: false, isStreaming: true, startedAt },
              createElement(ReasoningTrigger, { streamingText: "分析中" }),
              createElement(ReasoningContent, null, "分析中"),
            ),
          ),
        ),
      ),
    ),
  );
}

function triggerText(container: HTMLElement): string {
  return container.querySelector('[data-testid="chat-reasoning-trigger"]')?.textContent ?? "";
}

afterEach(cleanup);

describe("Reasoning startedAt", () => {
  it("重新挂载后从行创建时间续算，而不是从 1 秒重新计时", () => {
    // 行创建在 30 秒前：模拟切到别的会话再切回（虚拟列表重挂载）。
    const startedAt = Date.now() - 30_000;
    const first = renderReasoning(startedAt);
    expect(triggerText(first.container)).toMatch(/正在思考 3[01]秒/);
    first.unmount();

    const second = renderReasoning(startedAt);
    // 没有 startedAt 时这里会退化成「正在思考 1秒」，即用户反馈的时长重置。
    expect(triggerText(second.container)).toMatch(/正在思考 3[01]秒/);
  });
});
