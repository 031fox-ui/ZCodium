import { describe, expect, it, vi } from "vitest";
import { zcodeProtocolMethods } from "@zcode/shared";
import { offPeakSelectionView } from "./fixtures/offPeakSelection.js";

// session/readReplyLanguage：CLI→Host 反向请求，Host 从内存同步应答（docs/i18n/agent-reply-language.md）。
// 值是 Host 级的，不按 workspace 路由；未注入 resolveReplyLanguage 的 Host 一律回答 null。

const target = {
  workspacePath: "/test/reply-language",
  sessionId: "sess-reply-language",
  requestId: "reply-language-1",
};

async function setup(resolveReplyLanguage?: () => string | null) {
  let receive: ((request: unknown) => void) | undefined;
  const respond = vi.fn(async () => {});
  const respondError = vi.fn(async () => {});
  vi.resetModules();
  vi.doMock("../src/zcode-agent/zcodeAgentProcessManager.js", () => ({
    ZCodeAgentProcessManager: class {
      onRuntimeLifecycle() {
        return { dispose() {} };
      }
      onRuntimeRestarted() {
        return { dispose() {} };
      }
      markReady() {}
      disposeAll() {}
      async getClient() {
        return {
          request: vi.fn(),
          respond,
          respondError,
          transportKind: "stdio",
          onRequest(listener: typeof receive) {
            receive = listener;
            return { dispose() {} };
          },
          onNotification() {
            return { dispose() {} };
          },
          onClose() {
            return { dispose() {} };
          },
        };
      }
    },
  }));
  const { createZCodeAgentService } = await import("../src/zcode-agent/zcodeAgentService.js");
  const service = createZCodeAgentService({
    modelSelectionReadinessSource: { getView: async () => offPeakSelectionView() },
    ...(resolveReplyLanguage ? { resolveReplyLanguage } : {}),
  });
  await service.initialize(target);
  return {
    fire: (params: unknown) =>
      receive?.({
        id: "protocol-1",
        method: zcodeProtocolMethods.sessionReadReplyLanguage,
        params,
      }),
    respond,
    respondError,
  };
}

describe("zcodeAgentService session/readReplyLanguage", () => {
  it("answers the injected Host reply language from memory", async () => {
    const { fire, respond } = await setup(() => "Português (Brasil)");
    fire({ sessionId: target.sessionId });
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    expect(respond).toHaveBeenCalledWith("protocol-1", { language: "Português (Brasil)" });
  });

  it("answers null when the Host does not inject a reply language", async () => {
    const { fire, respond } = await setup();
    fire({ sessionId: target.sessionId });
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    expect(respond).toHaveBeenCalledWith("protocol-1", { language: null });
  });

  it("rejects invalid params with -32602", async () => {
    const { fire, respondError } = await setup(() => "简体中文");
    fire({});
    await vi.waitFor(() => expect(respondError).toHaveBeenCalled());
    expect(respondError).toHaveBeenCalledWith("protocol-1", {
      code: -32602,
      message: "Invalid reply language request",
    });
  });
});
