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

/** 正文用独立标记，避免与头部流式摘要文案混淆。 */
const CONTENT_MARK = "思考正文标记";

function renderReasoning(
  startedAt: number,
  options: {
    autoExpandWhileStreaming?: boolean;
    isStreaming?: boolean;
    defaultOpen?: boolean;
  } = {},
) {
  const { autoExpandWhileStreaming, isStreaming = true, defaultOpen = false } = options;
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
              {
                className: "w-full",
                defaultOpen,
                isStreaming,
                startedAt,
                ...(autoExpandWhileStreaming !== undefined ? { autoExpandWhileStreaming } : {}),
              },
              createElement(ReasoningTrigger, { streamingText: "分析中" }),
              createElement(ReasoningContent, null, CONTENT_MARK),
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

function triggerExpanded(container: HTMLElement): string | null {
  return (
    container
      .querySelector('[data-testid="chat-reasoning-trigger"]')
      ?.getAttribute("aria-expanded") ?? null
  );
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

describe("Reasoning auto expand while streaming", () => {
  it("开启时流式期间以展开态挂载并渲染思考正文", () => {
    const view = renderReasoning(Date.now(), { autoExpandWhileStreaming: true });
    expect(triggerExpanded(view.container)).toBe("true");
    expect(view.container.textContent).toContain(CONTENT_MARK);
  });

  it("关闭时保持既有行为：流式期间仍默认收起", () => {
    const view = renderReasoning(Date.now());
    expect(triggerExpanded(view.container)).toBe("false");
    expect(view.container.textContent).not.toContain(CONTENT_MARK);
  });

  it("切走切回来后仍在流式时重新以展开态挂载", () => {
    const startedAt = Date.now() - 5_000;
    const first = renderReasoning(startedAt, { autoExpandWhileStreaming: true });
    expect(triggerExpanded(first.container)).toBe("true");
    first.unmount();

    // 虚拟列表回收后重挂载：初始展开态由挂载时的 isStreaming 决定，不依赖副作用补开。
    const second = renderReasoning(startedAt, { autoExpandWhileStreaming: true });
    expect(triggerExpanded(second.container)).toBe("true");
    expect(second.container.textContent).toContain(CONTENT_MARK);
  });

  it("思考完成后不因开关强制展开", () => {
    const view = renderReasoning(Date.now(), {
      autoExpandWhileStreaming: true,
      isStreaming: false,
    });
    expect(triggerExpanded(view.container)).toBe("false");
  });
});
