import {
  ZCODE_REPLY_LANGUAGE_REQUEST_TIMEOUT_MS,
  zcodeProtocolMethods,
  zcodeSessionReadReplyLanguageResultSchema,
} from "@zcode/shared";
import type { SessionId, TraceContext } from "@zcode/contracts";
import type { ZCodeAppOptions } from "../app/types.js";
import { protocolTraceFromTraceContext, type ZCodeProtocolAgentServerContext } from "./server-types.js";

/**
 * 回复语言反向请求读者（docs/i18n/agent-reply-language.md）：
 * CLI 主线程每次收集输入附件时向 Host 读当前回复语言设置。
 * 有界超时（2s）与环境读取并发；请求失败原样抛出，由 runtime 跳过本次公告，不当作清除。
 * 值是 Host 级的，不带 workspace。
 */
export function createReplyLanguageReader(
  context: ZCodeProtocolAgentServerContext,
): NonNullable<ZCodeAppOptions["readReplyLanguage"]> {
  return async (input: {
    sessionId: SessionId;
    signal?: AbortSignal;
    traceContext: TraceContext;
  }): Promise<string | null> => {
    const result = await context.requestClient(
      zcodeProtocolMethods.sessionReadReplyLanguage,
      { sessionId: input.sessionId },
      zcodeSessionReadReplyLanguageResultSchema,
      {
        signal: input.signal,
        trace: protocolTraceFromTraceContext(input.traceContext),
        timeoutMs: ZCODE_REPLY_LANGUAGE_REQUEST_TIMEOUT_MS,
      },
    );
    return result.language;
  };
}
