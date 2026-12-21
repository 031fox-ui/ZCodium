import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendConversationSelectionReference,
  buildPromptWithConversationSelections,
  clearConversationSelectionReferenceScope,
  dispatchConversationSelectionAdd,
  getConversationSelectionReferenceScope,
  getSentConversationSelections,
  parsePromptConversationSelections,
  recordSentConversationSelections,
  removeConversationSelectionReferenceFromScope,
  restoreConversationSelectionReferenceInScope,
  setConversationSelectionReferenceScope,
  type ConversationSelectionReference,
} from "../src/lib/conversationSelectionReference.js";
import {
  buildPromptWithWebElementContexts,
  parsePromptWebElementContexts,
  type WebElementContextComposerAttachment,
} from "../src/lib/webElementContext.js";

function reference(
  id: string,
  sourceRowId = 1,
  text = "selected text",
): ConversationSelectionReference {
  return {
    contentType: "assistant",
    id,
    sourceRowId,
    sourceSessionId: "parent-1",
    text,
  };
}

describe("conversation selection references", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("在 composer 挂载前先写入 session scope，首次打开不会丢引用", () => {
    vi.stubGlobal("window", new EventTarget());
    const nextReference = reference("ref-before-mount");

    expect(
      dispatchConversationSelectionAdd({
        targetSessionId: "child-before-mount",
        workspaceKey: "/workspace",
        reference: nextReference,
      }),
    ).toMatchObject({ ok: true, duplicate: false });
    expect(getConversationSelectionReferenceScope("child-before-mount", "/workspace")).toEqual([
      nextReference,
    ]);

    clearConversationSelectionReferenceScope("child-before-mount", "/workspace");
  });

  it("按来源与原文去重，同文不同 row 保留", () => {
    const first = appendConversationSelectionReference([], reference("ref-1"));
    expect(first).toMatchObject({ ok: true, duplicate: false });
    if (!first.ok) return;

    const duplicate = appendConversationSelectionReference(first.references, reference("ref-2"));
    expect(duplicate).toMatchObject({ ok: true, duplicate: true });

    const otherRow = appendConversationSelectionReference(first.references, reference("ref-3", 2));
    expect(otherRow).toMatchObject({ ok: true, duplicate: false });
    if (otherRow.ok) expect(otherRow.references).toHaveLength(2);
  });

  it("超限原子拒绝，不截断或修改已有引用", () => {
    const existing = [reference("ref-existing", 1, "a".repeat(8_000))];
    const rejected = appendConversationSelectionReference(
      existing,
      reference("ref-next", 2, "b".repeat(8_001)),
    );

    expect(rejected).toEqual({ ok: false, reason: "single" });
    expect(existing).toHaveLength(1);
    expect(existing[0]?.text).toHaveLength(8_000);
  });

  it("新发送只序列化 userselect text，并恢复可见正文与 chips", () => {
    const references = [reference("ref-1"), reference("ref-2", 2, "second")];
    const prompt = buildPromptWithConversationSelections("Explain this", references);

    expect(prompt).toBe(
      [
        "Explain this",
        "",
        "# userselect:",
        "```userselect",
        JSON.stringify([{ text: "selected text" }, { text: "second" }]),
        "```",
      ].join("\n"),
    );
    expect(prompt).not.toContain("sourceSessionId");
    expect(prompt).not.toContain("sourceRowId");
    expect(prompt).not.toContain("contentType");
    expect(prompt).not.toContain('"id"');
    expect(parsePromptConversationSelections(prompt)).toEqual({
      visibleContent: "Explain this",
      references: [{ text: "selected text" }, { text: "second" }],
    });
  });

  it("文件路径随选段往返，普通对话与无路径 Markdown 不发送内部来源", () => {
    const file = {
      id: "md",
      contentType: "markdown" as const,
      sourceKey: "identity",
      sourceTitle: "note",
      path: "C:\\docs\\a.md",
      text: "excerpt",
    };
    const prompt = buildPromptWithConversationSelections("Explain", [
      file,
      reference("msg"),
      { ...file, path: undefined },
    ]);
    expect(parsePromptConversationSelections(prompt)).toEqual({
      visibleContent: "Explain",
      references: [
        { path: file.path, text: "excerpt" },
        { text: "selected text" },
        { text: "excerpt" },
      ],
    });
    expect(prompt).not.toContain("identity");
    expect(
      buildPromptWithConversationSelections(
        "Explain",
        parsePromptConversationSelections(prompt).references,
      ),
    ).toBe(prompt);
  });

  it.each([42, "", "   ", null])("非法文件路径不吞掉原文：%s", (path) => {
    const prompt =
      "# userselect:\n```userselect\n" + JSON.stringify([{ path, text: "excerpt" }]) + "\n```";
    expect(parsePromptConversationSelections(prompt)).toEqual({
      visibleContent: prompt,
      references: [],
    });
  });

  it("继续只读解析旧 Conversation selections 完整结构块", () => {
    const references = [reference("legacy-ref")];
    const legacyPrompt = [
      "Explain legacy",
      "",
      "# Conversation selections:",
      "```zcode-conversation-selections",
      JSON.stringify(references),
      "```",
    ].join("\n");

    expect(parsePromptConversationSelections(legacyPrompt)).toEqual({
      visibleContent: "Explain legacy",
      references,
    });
  });

  it("与 Web element block 共存且按发送端顺序逐层解析", () => {
    const webContext: WebElementContextComposerAttachment = {
      id: "web-1",
      pageTitle: "Example",
      pageUrl: "https://example.com",
      selector: "#submit",
      tagName: "button",
      text: "Submit",
      workspacePath: "/workspace",
    };
    const selectionReferences = [reference("ref-1")];
    const prompt = buildPromptWithWebElementContexts(
      buildPromptWithConversationSelections("Explain both", selectionReferences),
      [webContext],
    );
    const webParsed = parsePromptWebElementContexts(prompt, {
      workspacePath: "/workspace",
    });
    const selectionParsed = parsePromptConversationSelections(webParsed.visibleContent);

    expect(webParsed.webElementContexts).toHaveLength(1);
    expect(selectionParsed).toEqual({
      visibleContent: "Explain both",
      references: [{ text: "selected text" }],
    });
  });

  it("注释条数不设上限，仍受原文总长约束", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      reference(`ref-${index}`, index + 1, "x"),
    );
    const last = many[11]!;
    const appended = appendConversationSelectionReference(many.slice(0, 11), last);
    expect(appended).toMatchObject({ ok: true, duplicate: false });
    if (appended.ok) expect(appended.references).toHaveLength(12);

    const overflow = appendConversationSelectionReference(
      [reference("total-a", 1, "a".repeat(8_000)), reference("total-b", 2, "b".repeat(8_000))],
      reference("total-c", 3, "c"),
    );
    expect(overflow).toEqual({ ok: false, reason: "total" });
  });

  it("同来源同文本再次写评论更新原条目，不带评论的重复不覆盖已有评论", () => {
    const base = reference("ref-base");
    const commented = { ...base, id: "ref-commented", comment: "为什么这样写？" };
    const first = appendConversationSelectionReference([base], commented);
    expect(first).toMatchObject({ ok: true, duplicate: true });
    if (!first.ok) return;
    expect(first.references).toHaveLength(1);
    expect(first.references[0]).toMatchObject({ id: "ref-base", comment: "为什么这样写？" });

    const updated = appendConversationSelectionReference(first.references, {
      ...base,
      id: "ref-updated",
      comment: "换成补充说明",
    });
    expect(updated).toMatchObject({ ok: true, duplicate: true });
    if (updated.ok) expect(updated.references[0]?.comment).toBe("换成补充说明");

    const bare = appendConversationSelectionReference(updated.ok ? updated.references : [], {
      ...base,
      id: "ref-bare",
    });
    expect(bare).toMatchObject({ ok: true, duplicate: true });
    if (bare.ok) expect(bare.references[0]?.comment).toBe("换成补充说明");
  });

  it("评论与 agent 随 userselect 块往返，空评论不序列化", () => {
    const prompt = buildPromptWithConversationSelections("Explain", [
      { ...reference("ref-1"), comment: "这里为什么用队列？", agent: "explore" },
      { ...reference("ref-2", 2, "second"), comment: "   " },
    ]);
    expect(prompt).toContain(
      JSON.stringify([
        { text: "selected text", agent: "explore", comment: "这里为什么用队列？" },
        { text: "second" },
      ]).replace(/^\[|\]$/g, ""),
    );
    expect(parsePromptConversationSelections(prompt)).toEqual({
      visibleContent: "Explain",
      references: [
        { text: "selected text", agent: "explore", comment: "这里为什么用队列？" },
        { text: "second" },
      ],
    });
  });

  it("删除注释可原位恢复，已发送注释只在带锚点时记录", () => {
    vi.stubGlobal("window", new EventTarget());
    const first = reference("ref-first", 1, "first");
    const second = reference("ref-second", 2, "second");
    setConversationSelectionReferenceScope("sent-session", "/workspace", [first, second]);

    const removed = removeConversationSelectionReferenceFromScope(
      "sent-session",
      "/workspace",
      "ref-first",
    );
    expect(removed?.index).toBe(0);
    expect(getConversationSelectionReferenceScope("sent-session", "/workspace")).toEqual([second]);
    expect(
      restoreConversationSelectionReferenceInScope("sent-session", "/workspace", removed!),
    ).toBe(true);
    expect(getConversationSelectionReferenceScope("sent-session", "/workspace")).toEqual([
      first,
      second,
    ]);

    const anchored = {
      ...second,
      anchor: { regionIndex: 0, start: 0, end: 6 },
    };
    recordSentConversationSelections("sent-session", "/workspace", [
      anchored,
      reference("ref-unanchored", 3, "plain"),
    ]);
    expect(getSentConversationSelections("sent-session", "/workspace")).toEqual([anchored]);

    clearConversationSelectionReferenceScope("sent-session", "/workspace");
    expect(getSentConversationSelections("sent-session", "/workspace")).toEqual([]);
  });
});
