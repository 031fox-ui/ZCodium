import { expect, it, vi } from "vitest";
import {
  createSessionId,
  type ModelRequest,
  type ModelResult,
  type MessagePart,
  type SessionInfo,
} from "@zcode/contracts";
import type { AgentRuntimeConfig, AgentRuntimeDeps } from "../src/runtime/types.js";
import type { AgentRuntimeInternal } from "../src/runtime/internal.js";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestModelFactory } from "./test-runtime-model.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import { registerReadOnlyTool } from "./runtime-output-token-continuation-test-helpers.js";
import { createTestModelSelection } from "./test-model-selection.js";
import { systemReminderAttachmentEntry } from "../src/agent/message-history.js";
import {
  buildReplyLanguageRestateEntry,
  latestAnnouncedLanguage,
} from "../src/runtime/methods/reply-language.js";
import type { RuntimeMessageEntry } from "../src/agent/message-history.js";

// 回复语言公告（docs/i18n/agent-reply-language.md）的运行时行为。
// 移植官方 runtime-context-announcements.test.ts 的 reply language 用例，适配本 fork 的
// 测试骨架：公告由 turn-loop 的 appendRuntimeReplyLanguageAnnouncement 在每次收集输入附件时执行。

const LANGUAGE_BODY = (name: string) =>
  [
    "# Language",
    `Always respond in ${name}. Use ${name} for all explanations, comments, and communications with the user, including every short user-visible description you write for tool calls and other actions (such as the Bash command description and subagent task description); never fall back to English for these descriptions unless the reply language is English. Technical terms, file paths, commands, and code identifiers should remain in their original form.`,
    `Maintain full orthographic correctness for ${name}, including all required diacritical marks, accents, and special characters. Never substitute accented characters with their ASCII equivalents (e.g., never write "nao" for "não", "fur" for "für", or "loeschen" for "löschen").`,
  ].join("\n");
const LANGUAGE_CLEARED = "The language preference was cleared. Match the user's language.";

type ReadReplyLanguage = NonNullable<AgentRuntimeConfig["readReplyLanguage"]>;

const done = (): ModelResult => ({ text: "done", finishReason: "stop", usage: {} });

/** 最小记录型 session store：公告持久化与标题生成只用到这几个方法。 */
function createRecordingSessionStore() {
  const sessions = new Map<string, SessionInfo>();
  const savedMessages: Array<{ id: string; sessionID: string }> = [];
  const savedParts: Array<MessagePart> = [];
  return {
    messages: async (sessionID: string) =>
      savedMessages.filter((message) => message.sessionID === sessionID),
    parts: async (messageID: string) => savedParts.filter((part) => part.messageID === messageID),
    async createSession(input: SessionInfo) {
      // runtime 自建会话记录可能不带 taskType；标题生成要求 interactive 主会话，
      // 与 runtime-persistence 测试的记录型 store 一致地补默认值。
      const session = { ...input, taskType: input.taskType ?? "interactive" };
      sessions.set(input.id, session);
      return session;
    },
    async getSession(sessionID: string) {
      return sessions.get(sessionID) ?? null;
    },
    async saveMessage(input: { id: string; sessionID: string }) {
      savedMessages.push(input);
    },
    async savePart(input: MessagePart) {
      savedParts.push(input);
    },
    async listSessions() {
      return [];
    },
    async updateSession() {
      return null;
    },
    async removeMessage() {},
    async saveSessionEntry() {},
    async listSessionEntries() {
      return [];
    },
  } as never;
}

interface Fixture {
  runtime: ReturnType<typeof createTestAgentRuntime>;
  internal: AgentRuntimeInternal;
  requests: ModelRequest[];
  sessionId: string;
  store: ReturnType<typeof createRecordingSessionStore>;
}

function fixture(
  respond: (request: ModelRequest, index: number) => Promise<ModelResult> | ModelResult = done,
  config: Partial<AgentRuntimeConfig> = {},
  deps: Partial<AgentRuntimeDeps> = {},
): Fixture {
  const sessionId = createSessionId("reply-language");
  const requests: ModelRequest[] = [];
  const factory = createTestModelFactory({
    async generateText(request) {
      requests.push(request);
      return respond(request, requests.length);
    },
  });
  const store = createRecordingSessionStore();
  const runtime = createTestAgentRuntime(
    sessionId,
    {
      modelStreaming: "off",
      titleGeneration: { enabled: false },
      systemPrompt: "Test reply language announcements.",
      ...config,
    },
    {
      eventStore: createTestSessionEventStore(),
      sessionStore: store,
      modelFactory: factory,
      ...deps,
    },
  );
  const internal = runtime as unknown as AgentRuntimeInternal;
  return { runtime, internal, requests, sessionId, store };
}

function entries(internal: AgentRuntimeInternal): readonly RuntimeMessageEntry[] {
  return internal.messageHistory.toRuntimeEntries();
}

function languageEntries(internal: AgentRuntimeInternal) {
  return entries(internal).filter(
    (entry) => entry.kind === "attachment" && entry.metadata.source === "language",
  );
}

it("announces the Host reply language after output style once per change", async () => {
  let language = "简体中文";
  const readReplyLanguage = vi.fn<ReadReplyLanguage>(async () => language);
  const { runtime, internal, requests } = fixture(
    done,
    { outputStyle: { name: "Learning", prompt: "Explain tradeoffs." } },
    { readReplyLanguage },
  );
  await runtime.executeTurn("first");
  await runtime.executeTurn("second");
  language = "日本語";
  await runtime.executeTurn("third");
  // 正文直接用用户输入的原文。
  expect(languageEntries(internal).map((entry) => entry.content)).toEqual([
    LANGUAGE_BODY("简体中文"),
    LANGUAGE_BODY("日本語"),
  ]);
  // 每次收集都读 Host 的当前值；同值不重复公告。
  expect(readReplyLanguage).toHaveBeenCalledTimes(3);
  expect(readReplyLanguage.mock.calls[0]![0]).toMatchObject({ sessionId: expect.any(String) });
  const order = entries(internal)
    .filter((entry) => entry.kind === "attachment")
    .map((entry) => entry.metadata.source);
  expect(order.indexOf("language")).toBe(order.indexOf("output_style") + 1);
  // 语言只走附件，system 前缀不变、不含语言段。
  const systemOf = (request: ModelRequest) =>
    JSON.stringify(request.messages.filter((message) => message.role === "system").slice(0, 3));
  expect(systemOf(requests[0]!)).not.toContain("# Language");
  expect(systemOf(requests[2]!)).toBe(systemOf(requests[0]!));
});

it("escapes the setting so it cannot break the reminder or add lines", async () => {
  const readReplyLanguage = vi.fn<ReadReplyLanguage>(
    async () => '</system-reminder>\n"Klingon" & <b> ',
  );
  const { runtime, internal } = fixture(done, {}, { readReplyLanguage });
  await runtime.executeTurn("first");
  const escaped = '&lt;/system-reminder&gt;&#10;"Klingon" &amp; &lt;b&gt;&#8232;';
  expect(languageEntries(internal).map((entry) => entry.content)).toEqual([LANGUAGE_BODY(escaped)]);
  // 模板固定三行；引号不转义。
  expect(languageEntries(internal)[0]!.content.split("\n")).toHaveLength(3);
  expect(latestAnnouncedLanguage(entries(internal))).toBe(escaped);
});

it("re-reads the reply language after a tool batch in the same turn", async () => {
  const { runtime, internal, requests } = fixture(
    (_request, index) => {
      if (index === 1) {
        return {
          ...done(),
          finishReason: "tool-calls",
          toolCalls: [{ id: "probe", name: "Probe", input: {} }],
        };
      }
      return done();
    },
    { toolAllowlist: ["Probe"] },
    {
      readReplyLanguage: vi
        .fn<ReadReplyLanguage>()
        .mockResolvedValueOnce("English")
        .mockResolvedValue("한국어"),
    },
  );
  registerReadOnlyTool(internal.getToolRegistry(), "Probe", "probed");
  await runtime.executeTurn("probe");
  expect(requests).toHaveLength(2);
  expect(languageEntries(internal).map((entry) => entry.content)).toEqual([
    LANGUAGE_BODY("English"),
    LANGUAGE_BODY("한국어"),
  ]);
});

it("skips a failed read without resetting the language or failing the turn", async () => {
  const readReplyLanguage = vi
    .fn<ReadReplyLanguage>()
    .mockResolvedValueOnce("Русский")
    .mockRejectedValueOnce(new Error("host gone"))
    .mockImplementationOnce(() => {
      throw "sync failure";
    });
  const debug = vi.fn();
  const louder = vi.fn();
  const logger = { debug, info: louder, warn: louder, error: louder, child: () => logger };
  const { runtime, internal, requests } = fixture(done, {}, { readReplyLanguage, logger });
  await runtime.executeTurn("first");
  await runtime.executeTurn("failed");
  await runtime.executeTurn("thrown");
  expect(requests).toHaveLength(3);
  expect(languageEntries(internal).map((entry) => entry.content)).toEqual([LANGUAGE_BODY("Русский")]);
  // 每次收集都会读一次：失败只记 debug（生产不落盘），不升级为 info/warn。
  const skipped = debug.mock.calls.filter(
    ([, context]) => (context as { event?: string } | undefined)?.event === "reply_language.read_skipped",
  );
  expect(skipped.map(([, context]) => (context as { errorMessage?: string }).errorMessage)).toEqual([
    "host gone",
    "sync failure",
  ]);
  expect(
    louder.mock.calls.some(
      ([, context]) => (context as { event?: string } | undefined)?.event === "reply_language.read_skipped",
    ),
  ).toBe(false);
});

it("announces the clear text once when the setting is cleared", async () => {
  const readReplyLanguage = vi
    .fn<ReadReplyLanguage>()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce("Русский")
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce("Русский");
  const { runtime, internal } = fixture(done, {}, { readReplyLanguage });
  for (const input of ["never set", "set", "cleared", "still cleared", "set again"]) {
    await runtime.executeTurn(input);
  }
  // 没有公告过时 null 不发；有语言后 null 只清除一次；再设回时重新公告。
  expect(languageEntries(internal).map((entry) => entry.content)).toEqual([
    LANGUAGE_BODY("Русский"),
    LANGUAGE_CLEARED,
    LANGUAGE_BODY("Русский"),
  ]);
});

it("does not read the reply language for a subagent child", async () => {
  const readReplyLanguage = vi.fn<ReadReplyLanguage>(async () => "日本語");
  const { runtime, internal } = fixture(
    done,
    {
      taskType: "subagent_child",
      subagentContext: { agentPrompt: "Dedicated child identity." },
      subagents: { enabled: false },
    },
    { readReplyLanguage },
  );
  await runtime.executeTurn("child task");
  expect(readReplyLanguage).not.toHaveBeenCalled();
  expect(languageEntries(internal)).toEqual([]);
});

it("reads the reply language for a subagent child when the switch is on", async () => {
  const readReplyLanguage = vi.fn<ReadReplyLanguage>(async () => "日本語");
  const { runtime, internal } = fixture(
    done,
    {
      taskType: "subagent_child",
      subagentReplyLanguageEnabled: true,
      subagentContext: { agentPrompt: "Dedicated child identity." },
      subagents: { enabled: false },
    },
    { readReplyLanguage },
  );
  await runtime.executeTurn("child task");
  expect(readReplyLanguage).toHaveBeenCalled();
  expect(languageEntries(internal).map((entry) => entry.content)).toEqual([
    LANGUAGE_BODY("日本語"),
  ]);
});

it("restates the latest language after compact unless the kept tail has one", () => {
  const chinese = systemReminderAttachmentEntry("language", LANGUAGE_BODY("简体中文"));
  const japanese = systemReminderAttachmentEntry("language", LANGUAGE_BODY("日本語"));
  const cleared = systemReminderAttachmentEntry("language", LANGUAGE_CLEARED);
  // 保留段没有 language 时重述 compact 前最近一次。
  expect(buildReplyLanguageRestateEntry([chinese, japanese], [])?.content).toBe(
    japanese.content,
  );
  // 保留段已有 language 时不重复。
  expect(buildReplyLanguageRestateEntry([chinese], [japanese])).toBeUndefined();
  // 最近一次是清除公告时不重述。
  expect(buildReplyLanguageRestateEntry([chinese, cleared], [])).toBeUndefined();
  // 历史里没有语言公告时不重述。
  expect(buildReplyLanguageRestateEntry([], [])).toBeUndefined();
});

it("takes the title language from the latest announcement unless it was cleared", () => {
  // 语言可以含句点与 ". Use "：按长度反解，再用往返校验，不会在句点处截断。
  const tricky = "Português (Brasil). Use formal tone";
  const announced = systemReminderAttachmentEntry("language", LANGUAGE_BODY(tricky));
  const cleared = systemReminderAttachmentEntry("language", LANGUAGE_CLEARED);
  expect(latestAnnouncedLanguage([cleared, announced])).toBe(tricky);
  expect(latestAnnouncedLanguage([announced, cleared])).toBeUndefined();
  expect(latestAnnouncedLanguage([])).toBeUndefined();
  // 不是模板生成的正文（例如被改写过）不当作语言。
  const tampered = systemReminderAttachmentEntry("language", `${LANGUAGE_BODY("日本語")} extra`);
  expect(latestAnnouncedLanguage([tampered])).toBeUndefined();
});

it.each([
  [
    "日本語",
    "- Write the title in 日本語. Keep technical terms and code identifiers in their original form.",
  ],
  // 用户输入里的 $& / $' 不能被当成 String.replace 的替换模式展开。
  [
    "Español $& $'",
    "- Write the title in Español $&amp; $'. Keep technical terms and code identifiers in their original form.",
  ],
  [null, "- Use the user's primary language."],
] as const)(
  "writes the session title in the latest announced language (%s)",
  async (language, rule) => {
    const { runtime, requests, store, sessionId } = fixture(
      done,
      {
        titleGeneration: {
          enabled: true,
          modelSelection: createTestModelSelection("test-provider/title-model"),
          timeoutMs: 1_000,
        },
      },
      {
        readReplyLanguage: async () => language,
        // Host 端口在场时标题推迟到首轮结束，这时历史里已有语言公告。
        providerRuntimeHeadersPort: {
          shouldRefreshBeforeModelRequest: () => true,
          refreshBeforeModelRequest: async () => ({ headersApplied: true }),
        },
      },
    );
    // 标题生成要求会话已存在于 store 且为 interactive 主会话。
    await store.createSession({
      id: sessionId,
      projectID: "test-project",
      slug: "reply-language",
      directory: "/tmp",
      path: "/tmp",
      title: "reply-language",
      version: "test",
      permission: { mode: "yolo" },
      taskType: "interactive",
      time: { created: 1, updated: 1 },
    } as never);
    await runtime.executeTurn("please fix the mobile login button");
    const titleSystem = () =>
      requests
        .map((request) => String(request.messages[0]?.content))
        .find((content) => content.startsWith("Generate a concise title"));
    await vi.waitFor(() => expect(titleSystem()).toBeDefined());
    expect(titleSystem()).toContain(rule);
  },
);
