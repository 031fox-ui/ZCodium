import { type TraceContext } from "@zcode/contracts";
import {
  systemReminderAttachmentEntry,
  type RuntimeAttachmentEntry,
  type RuntimeMessageEntry,
} from "../../agent/message-history.js";
import {
  buildLanguageReminderBody,
  LANGUAGE_CLEARED_REMINDER,
  languageOfReminderBody,
} from "../helpers/runtime-reminders.js";
import { commitTurnRequestEntries } from "./turn-output-token-continuation.js";
import { persistRuntimeReminderMessage } from "./runtime-reminder-persistence.js";
import { buildProjectionAnchor } from "./projection-anchor.js";
import type { AgentRuntimeInternal } from "../internal.js";
import type { TurnRequestState } from "./turn-loop-state.js";
import { querySourceForTask } from "./turn-model-step-usage.js";
import { traceContextToLogContext } from "../deps.js";
import type { Model } from "../deps.js";

/**
 * 回复语言公告（docs/i18n/agent-reply-language.md）：
 * - 语言不进 system prompt，以 `language` 输入附件（system reminder）宣告；
 * - 与历史中最近一次公告不同才追加；没有设置（null）且最近一次是语言时发清除公告；
 * - 读取失败是暂时的，只跳过本次公告，不当作清除（否则下次读到同一语言会重复公告）；
 * - 只对主线程（main_turn）宣告，每次收集输入附件都向 Host 读当前值，不缓存。
 */

/**
 * 读取 Host 的回复语言设置。
 * null 是没有设置；undefined 是不读（非主线程、端口缺失）或读取失败，只跳过本次公告。
 * 返回的 promise 不会 reject（docs/i18n/agent-reply-language.md）。
 */
export async function readCurrentReplyLanguage(
  runtime: AgentRuntimeInternal,
  traceContext: TraceContext,
  signal?: AbortSignal,
): Promise<string | null | undefined> {
  const read = runtime.readReplyLanguage;
  // 主线程恒读；子代理仅在「回复语言对子代理生效」开关打开时读（随父会话快照继承）；
  // workflow 子运行始终不读。见 docs/i18n/agent-reply-language.md。
  const readsReplyLanguage =
    querySourceForTask(runtime.config.taskType) === "main_turn" ||
    (runtime.config.taskType === "subagent_child" &&
      runtime.config.subagentReplyLanguageEnabled === true);
  if (!read || !readsReplyLanguage) return undefined;
  try {
    // await 同时接住端口的同步 throw 与 reject。
    return await read({ sessionId: runtime.sessionId, signal, traceContext });
  } catch (error) {
    // 每次收集输入附件都会读一次，与消息流同量级：只记 debug，生产不落盘。
    runtime.logger?.debug("Reply language read skipped", {
      ...traceContextToLogContext(traceContext),
      event: "reply_language.read_skipped",
      module: "core.runtime",
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

/** 历史中最近一条 language 公告（按顺序反向扫描，只看 attachment 条目）。 */
function latestLanguageAttachment(
  entries: readonly RuntimeMessageEntry[],
): RuntimeAttachmentEntry | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.kind !== "attachment" || entry.metadata.source !== "language") continue;
    return entry;
  }
  return undefined;
}

/**
 * 收集输入附件时追加回复语言公告（顺序在 output_style 之后、tool search 之前）。
 * 值变化才公告；清空且最近一次是语言时发清除公告；读取失败跳过。
 */
export async function appendRuntimeReplyLanguageAnnouncement(
  runtime: AgentRuntimeInternal,
  state: TurnRequestState,
  model: Model,
  traceContext: TraceContext,
  signal?: AbortSignal,
): Promise<void> {
  const replyLanguage = await readCurrentReplyLanguage(runtime, traceContext, signal);
  const previous = latestLanguageAttachment(state.entries)?.content;
  const language = replyLanguage
    ? buildLanguageReminderBody(replyLanguage)
    : replyLanguage === null && previous !== undefined
      ? LANGUAGE_CLEARED_REMINDER
      : undefined;
  if (language === undefined || language === previous) return;
  // 公告正文必须先落盘再提交到权威历史；失败不能让后续请求误判为已公告。
  const messageId = await persistRuntimeReminderMessage.call(
    runtime,
    systemReminderAttachmentEntry("language", language),
    traceContext,
    {
      model,
      anchor: buildProjectionAnchor(traceContext, "synthetic"),
    },
  );
  if (messageId) runtime.latestConversationMessageId = messageId;
  commitTurnRequestEntries(runtime, state, [
    systemReminderAttachmentEntry("language", language),
  ]);
}

/**
 * compact 后重述回复语言：保留段已有 language 公告时不重复；最近一次是清除公告时不重述
 * （清除语义已表达，重述无意义）；历史里没有语言公告时不重述，由下一次请求的输入附件收集补上。
 * compaction 不向 Host 读回复语言，只用历史。
 */
export function buildReplyLanguageRestateEntry(
  preCompactEntries: readonly RuntimeMessageEntry[],
  keptEntries: readonly RuntimeMessageEntry[],
): RuntimeAttachmentEntry | undefined {
  if (latestLanguageAttachment(keptEntries)) return undefined;
  const latest = latestLanguageAttachment(preCompactEntries);
  if (!latest || latest.content === LANGUAGE_CLEARED_REMINDER) return undefined;
  return systemReminderAttachmentEntry("language", latest.content);
}

/**
 * 历史中最近一次回复语言公告的语言（已转义，标题生成用）；
 * 没有公告或最近一次是清除时为 undefined。
 */
export function latestAnnouncedLanguage(
  entries: readonly RuntimeMessageEntry[],
): string | undefined {
  const latest = latestLanguageAttachment(entries);
  return latest ? languageOfReminderBody(latest.content) : undefined;
}
