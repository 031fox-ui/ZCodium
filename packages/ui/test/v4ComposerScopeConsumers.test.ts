// @vitest-environment jsdom
import { createElement, useEffect, type ComponentProps, type ReactNode } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEditor } from "lexical";
import type { ChatPromptEditor } from "@/prompt-editor/ChatPromptEditor.js";
import type { LexicalChatInputHandle } from "@/LexicalChatInput.js";
import { ConversationComposer, type ConversationComposerProps } from "@/v4/ConversationComposer.js";
import {
  captureV4ComposerDraftHandoff,
  stageV4ComposerDraftAttachments,
} from "@/v4/composer/composerDraftWorkspaceTransfer.js";
import {
  composerScopeKey,
  resolveComposerScope,
  type V4ComposerDraft,
} from "@/v4/composer/composerDraftStore.js";
import { useComposerAttachmentUploadStore } from "@/store/composerAttachmentUploadStore.js";
import { useZCodeSessionStore } from "@/store/zcodeSessionStore.js";

type EditorProps = ComponentProps<typeof ChatPromptEditor>;
const h = vi.hoisted(() => ({ editor: null as EditorProps | null, text: "", mounts: 0 }));
vi.mock("@/prompt-editor/ChatPromptEditor.js", () => ({
  ChatPromptEditor: (props: EditorProps) => {
    h.editor = props;
    useEffect(() => {
      h.mounts += 1;
    }, []);
    const api: LexicalChatInputHandle = {
      clear: () => {
        h.text = "";
      },
      focus: () => {},
      getEditorState: () => createEditor().getEditorState(),
      getMarkdown: () => h.text,
      getText: () => h.text,
      appendText: (text) => {
        h.text += text;
      },
      appendFileMention: () => {},
      prependMentionIfMissing: () => false,
      setMention: () => {},
      insertMention: () => {},
      setText: (text) => {
        h.text = text;
      },
      setTextWithPluginMentions: (text) => {
        h.text = text;
      },
      setEditorStateJson: () => {},
      setSkillMention: () => {},
      setSlashCommandMention: () => {},
    };
    if (props.inputApiRef) props.inputApiRef.current = api;
    return createElement(
      "div",
      { "data-testid": "editor" },
      (props as { submitControl?: ReactNode }).submitControl,
    );
  },
}));
vi.mock("@/hooks/usePlatform.js", () => ({
  usePlatform: () => ({ canSelectFilePath: true }),
  useOptionalPlatform: () => null,
}));
vi.mock("@/hooks/useServices.js", () => ({
  useServices: () => ({ promptAttachmentTransferService: {} }),
  useOptionalServices: () => null,
}));
vi.mock("@/hooks/useSettingService.js", () => ({ useSettings: () => ({ settings: null }) }));
vi.mock("@/i18n/IntlProvider.js", () => ({
  useZCodeIntl: () => ({
    locale: "zh-CN",
    intl: { formatMessage: ({ id }: { id: string }) => id },
  }),
}));
vi.mock("@/ControlHintTooltip.js", () => ({
  ControlHintTooltip: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/v4/composer/V4ComposerToolbar.js", () => ({
  V4ComposerModeSwitch: () => null,
  V4ComposerModelControls: () => null,
}));
vi.mock("@/v4/composer/V4ComposerCuaEntry.js", () => ({ V4ComposerCuaEntry: () => null }));
vi.mock("@/components/ui/dialog.js", () => {
  const Passthrough = ({ children }: { children?: ReactNode }) => children;
  return {
    Dialog: () => null,
    DialogClose: Passthrough,
    DialogContent: Passthrough,
    DialogDescription: Passthrough,
    DialogFooter: Passthrough,
    DialogHeader: Passthrough,
    DialogTitle: Passthrough,
  };
});
vi.mock("@/v4/composer/composerPromptContexts.js", () => ({
  serializeComposerPromptContexts: (text: string) => `${text}\n\nCONTEXT`,
  countComposerPromptContexts: () => 1,
}));

const p = resolveComposerScope("p");
const q = resolveComposerScope("q");
const draft: V4ComposerDraft = { text: "P", mode: "build", updatedAt: 0 };
function props(scope = p): ConversationComposerProps {
  return {
    snapshot: null,
    sessionId: null,
    draftMode: true,
    workspacePath: "/same",
    composerDraft: draft,
    rootDraftScopeKey: composerScopeKey(scope),
    updateComposerContent: vi.fn(),
    replaceComposerDraft: vi.fn(),
    createSubmissionFromComposer: () => ({
      mode: "build",
      planEnabled: false,
      modelSelection: { providerId: "p", modelId: "m", options: { reasoningLevel: "high" } },
    }),
    onSendText: vi.fn<ConversationComposerProps["onSendText"]>(async () => "sent"),
    onStop: vi.fn(),
    onSelectModel: vi.fn(),
    onSelectThought: vi.fn(),
    onSwitchMode: vi.fn(),
    attachmentPut: vi.fn(),
    autoFocusEnabled: false,
  };
}
const frames = new Map<number, FrameRequestCallback>();
let frameSequence = 0;
function flushFrames() {
  act(() => {
    const current = [...frames.values()];
    frames.clear();
    current.forEach((callback) => callback(0));
  });
}
beforeEach(() => {
  localStorage.clear();
  h.text = "";
  h.mounts = 0;
  h.editor = null;
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++frameSequence;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  useZCodeSessionStore.setState({ workspaces: {} });
  useComposerAttachmentUploadStore.setState({ scopes: {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useComposerAttachmentUploadStore.setState({ scopes: {} });
});

describe("ZUP05 实际 Composer 项目 scope 消费者", () => {
  it("同 cwd 两项目切换复用同一编辑器，正文和附件各自恢复，reader 读取未防抖的当前文本", () => {
    useZCodeSessionStore.getState().startDraft("/same", undefined, undefined, { projectId: "p" });
    const focus = useZCodeSessionStore.getState().getWorkspaceState("/same").draftFocusVersion;
    stageV4ComposerDraftAttachments("/same", undefined, focus, {
      sourceWorkspaceKey: "/source",
      draft: { text: "P" },
      attachments: [
        {
          id: "file",
          filename: "p.txt",
          mimeType: "text/plain",
          sizeBytes: 1,
          localPath: "/same/p.txt",
        },
      ],
    });
    const original = props();
    const view = render(createElement(ConversationComposer, original));
    flushFrames();
    act(() => {
      h.text = "P live";
      h.editor!.onChange?.("P live");
    });
    expect(captureV4ComposerDraftHandoff("/same")).toMatchObject({
      draft: { text: "P live" },
      attachments: [{ filename: "p.txt" }],
    });
    view.rerender(
      createElement(ConversationComposer, { ...props(q), composerDraft: { ...draft, text: "Q" } }),
    );
    flushFrames();
    expect(h.text).toBe("Q");
    expect(captureV4ComposerDraftHandoff("/same").attachments).toEqual([]);
    expect(h.mounts).toBe(1);
    view.rerender(createElement(ConversationComposer, original));
    flushFrames();
    expect(captureV4ComposerDraftHandoff("/same").attachments).toMatchObject([
      { filename: "p.txt" },
    ]);
  });

  it("发送冻结原始正文，不把上下文增强后的协议文本当作恢复正文；迟到成功不清新项目", async () => {
    let accepted!: () => void;
    const send = vi.fn(
      () =>
        new Promise<"sent">((resolve) => {
          accepted = () => resolve("sent");
        }),
    );
    const view = render(createElement(ConversationComposer, { ...props(), onSendText: send }));
    flushFrames();
    await act(async () => {
      h.text = "  hello  ";
      h.editor!.onChange?.("  hello  ");
      h.editor!.onSubmit?.("  hello  ");
      await Promise.resolve();
    });
    expect(send).toHaveBeenCalledWith(
      "hello\n\nCONTEXT",
      expect.objectContaining({ submittedDraftText: "hello" }),
    );
    view.rerender(
      createElement(ConversationComposer, {
        ...props(q),
        composerDraft: { ...draft, text: "Q next" },
      }),
    );
    flushFrames();
    await act(async () => accepted());
    expect(h.text).toBe("Q next");
    expect(h.mounts).toBe(1);
  });

  it("运行中显示暂停/继续按钮；错误中断态显示重试按钮且受开关控制", async () => {
    type Snapshot = NonNullable<ConversationComposerProps["snapshot"]>;
    const makeSnapshot = (control: Partial<Snapshot["control"]>, mode = "startNow") =>
      ({
        protocolVersion: 1,
        sessionId: "s1",
        logEpoch: "epoch-1",
        seq: 1,
        revision: 2,
        control: {
          phase: "running",
          sessionEnded: false,
          canStop: true,
          stopState: "stoppable",
          stopTargetKind: "assistant",
          activeWorks: [],
          lastError: null,
          apiRetry: null,
          turnPaused: false,
          ...control,
        },
        availability: {},
        inputRouting: { mode },
        meta: { title: "", titleSource: "default" },
        config: {
          provider: "p",
          model: "m",
          thought: "",
          thoughtLevels: [],
          followupMode: "queue",
          mode: "build",
        },
        modelTransition: null,
        usage: { contextWindow: null, cumulative: {} },
        queue: { items: [], autoDrain: true },
        pendingInteractions: [],
        pendingCommands: [],
        backgroundWorks: [],
        subagents: { revision: 0, childSessionIds: [], running: [], endedTotal: 0 },
        goal: null,
        plan: null,
        workspaceHookAdmission: null,
        rows: { window: [], totalCount: 0, firstRowId: null },
      }) as unknown as Snapshot;

    const onTogglePause = vi.fn().mockResolvedValue(undefined);
    const onRetry = vi.fn().mockResolvedValue(undefined);
    const baseProps = {
      ...props(),
      sessionId: "s1",
      draftMode: false,
      composerDraft: undefined,
      onTogglePause,
      pauseEnabled: true,
      onRetry,
      retryEnabled: true,
    };
    const view = render(
      createElement(ConversationComposer, {
        ...baseProps,
        snapshot: makeSnapshot({}),
      }),
    );
    flushFrames();
    const pauseButton = view.container.querySelector(
      '[data-testid="v4-composer-pause"]',
    ) as HTMLButtonElement | null;
    expect(pauseButton).not.toBeNull();
    expect(pauseButton?.getAttribute("aria-label")).toBe("chat.pause");
    await act(async () => pauseButton!.click());
    expect(onTogglePause).toHaveBeenCalledTimes(1);

    view.rerender(
      createElement(ConversationComposer, {
        ...baseProps,
        snapshot: makeSnapshot({ turnPaused: true }),
      }),
    );
    const resumeButton = view.container.querySelector(
      '[data-testid="v4-composer-pause"]',
    ) as HTMLButtonElement | null;
    expect(resumeButton?.getAttribute("aria-label")).toBe("chat.resume");

    view.rerender(
      createElement(ConversationComposer, {
        ...baseProps,
        snapshot: makeSnapshot({
          stopTargetKind: "compact",
          activeWorks: [{ kind: "compact", startedAt: 1 }],
        }),
      }),
    );
    expect(view.container.querySelector('[data-testid="v4-composer-pause"]')).toBeNull();

    const errorSnapshot = makeSnapshot({
      phase: "error",
      canStop: false,
      stopState: "idle",
      stopTargetKind: "unknown",
      lastError: {
        code: "fault.provider.rateLimited",
        message: "rate limited",
        recoverable: true,
        at: 1,
        source: "provider",
        traceId: "trace-1",
      },
    });
    view.rerender(
      createElement(ConversationComposer, {
        ...baseProps,
        snapshot: errorSnapshot,
      }),
    );
    const retryButton = view.container.querySelector(
      '[data-testid="v4-composer-retry"]',
    ) as HTMLButtonElement | null;
    expect(retryButton).not.toBeNull();
    await act(async () => retryButton!.click());
    expect(onRetry).toHaveBeenCalledTimes(1);

    view.rerender(
      createElement(ConversationComposer, {
        ...baseProps,
        snapshot: errorSnapshot,
        retryEnabled: false,
      }),
    );
    expect(view.container.querySelector('[data-testid="v4-composer-retry"]')).toBeNull();
  });
});

function loadedSnapshot(sessionId = "s1"): NonNullable<ConversationComposerProps["snapshot"]> {
  return {
    protocolVersion: 1,
    sessionId,
    logEpoch: "epoch-1",
    seq: 1,
    revision: 2,
    control: {
      phase: "completedSuccess",
      sessionEnded: true,
      canStop: false,
      stopState: "idle",
      stopTargetKind: "unknown",
      activeWorks: [],
      lastError: null,
      apiRetry: null,
      turnPaused: false,
    },
    availability: {},
    inputRouting: { mode: "startNow" },
    meta: { title: "", titleSource: "default" },
    config: {
      provider: "p",
      model: "m",
      thought: "",
      thoughtLevels: [],
      followupMode: "queue",
      mode: "build",
    },
    modelTransition: null,
    usage: { contextWindow: null, cumulative: {} },
    queue: { items: [], autoDrain: true },
    pendingInteractions: [],
    pendingCommands: [],
    backgroundWorks: [],
    subagents: { revision: 0, childSessionIds: [], running: [], endedTotal: 0 },
    goal: null,
    plan: null,
    workspaceHookAdmission: null,
    rows: { window: [], totalCount: 0, firstRowId: null },
  } as unknown as NonNullable<ConversationComposerProps["snapshot"]>;
}

function loadingComposerProps(
  overrides: Partial<ConversationComposerProps> = {},
): ConversationComposerProps {
  return {
    ...props(),
    sessionId: "s1",
    draftMode: false,
    composerDraft: { text: "", mode: "build", updatedAt: 0 },
    disabled: true,
    editingDisabled: false,
    submissionReady: false,
    sessionSendGate: "loading",
    ...overrides,
  };
}

describe("会话加载中的待发送队列", () => {
  it("加载中提交进入待发送，会话就绪后自动发送一次", async () => {
    let accepted!: (value: "sent") => void;
    const send = vi.fn(
      () =>
        new Promise<"sent">((resolve) => {
          accepted = resolve;
        }),
    );
    const view = render(
      createElement(ConversationComposer, loadingComposerProps({ onSendText: send })),
    );
    flushFrames();
    await act(async () => {
      h.text = "加载中提前发送";
      h.editor!.onChange?.("加载中提前发送");
    });
    expect(h.editor!.submitDisabled).toBe(false);

    await act(async () => {
      h.editor!.onSubmit?.("加载中提前发送");
      await Promise.resolve();
    });
    expect(send).not.toHaveBeenCalled();
    expect(h.editor!.submitting).toBe(true);
    expect(h.text).toBe("加载中提前发送");

    view.rerender(
      createElement(
        ConversationComposer,
        loadingComposerProps({
          snapshot: loadedSnapshot(),
          disabled: false,
          submissionReady: true,
          sessionSendGate: "ready",
          onSendText: send,
        }),
      ),
    );
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith(
      "加载中提前发送\n\nCONTEXT",
      expect.objectContaining({ submittedDraftText: "加载中提前发送" }),
    );
    await act(async () => accepted("sent"));
    await waitFor(() => expect(h.text).toBe(""));
    expect(h.editor!.submitting).toBe(false);
  });

  it("等待期间切换会话会取消待发送，不把旧意图发给新会话", async () => {
    const send = vi.fn(async () => "sent" as const);
    const view = render(
      createElement(ConversationComposer, loadingComposerProps({ onSendText: send })),
    );
    flushFrames();
    await act(async () => {
      h.text = "旧会话待发送";
      h.editor!.onChange?.("旧会话待发送");
      h.editor!.onSubmit?.("旧会话待发送");
      await Promise.resolve();
    });
    expect(h.editor!.submitting).toBe(true);

    view.rerender(
      createElement(
        ConversationComposer,
        loadingComposerProps({
          sessionId: "s2",
          snapshot: loadedSnapshot("s2"),
          disabled: false,
          submissionReady: true,
          sessionSendGate: "ready",
          onSendText: send,
        }),
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(send).not.toHaveBeenCalled();
    expect(h.editor!.submitting).toBe(false);
  });

  it("加载失败或阻塞时取消待发送并保留草稿", async () => {
    const send = vi.fn(async () => "sent" as const);
    const view = render(
      createElement(ConversationComposer, loadingComposerProps({ onSendText: send })),
    );
    flushFrames();
    await act(async () => {
      h.text = "失败后保留";
      h.editor!.onChange?.("失败后保留");
      h.editor!.onSubmit?.("失败后保留");
      await Promise.resolve();
    });
    expect(h.editor!.submitting).toBe(true);

    view.rerender(
      createElement(
        ConversationComposer,
        loadingComposerProps({
          snapshot: loadedSnapshot(),
          disabled: false,
          submissionReady: true,
          sessionSendGate: "blocked",
          onSendText: send,
        }),
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(send).not.toHaveBeenCalled();
    expect(h.editor!.submitting).toBe(false);
    expect(h.text).toBe("失败后保留");
  });

  it("其他硬阻塞期间即使加载门禁存在也不会排队", async () => {
    const send = vi.fn(async () => "sent" as const);
    render(
      createElement(
        ConversationComposer,
        loadingComposerProps({
          editingDisabled: true,
          onSendText: send,
        }),
      ),
    );
    flushFrames();
    await act(async () => {
      h.text = "不可编辑";
      h.editor!.onChange?.("不可编辑");
    });
    expect(h.editor!.submitDisabled).toBe(true);
    await act(async () => {
      h.editor!.onSubmit?.("不可编辑");
      await Promise.resolve();
    });
    expect(send).not.toHaveBeenCalled();
    expect(h.editor!.submitting).toBe(false);
  });
});
