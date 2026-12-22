import { readSourceText } from "./readSourceText.js";
import { describe, expect, it } from "vitest";

function readSource(relativePath: string): string {
  return readSourceText(new URL(relativePath, import.meta.url), "utf8");
}

const composerSource = readSource("../src/v4/ConversationComposer.tsx");
const sessionPaneSource = readSource("../src/v4/SessionPane.tsx");

describe("composer loading draft editing", () => {
  it("keeps the editor editable while a session is still connecting", () => {
    // connecting 只属于发送/Runtime 门禁，不能再塞进 editor 的 disabled。
    expect(sessionPaneSource).toContain("disabled={connecting || composerEditingDisabled}");
    expect(sessionPaneSource).toContain("editingDisabled={composerEditingDisabled}");
    expect(composerSource).toContain('disabled={editingDisabled || mode === "reject"}');
    expect(composerSource).toContain('actionMenuDisabled={disabled || mode === "reject"}');
    expect(composerSource).toContain("editingDisabled = disabled");
  });

  it("does not let a late draft overwrite text the user already typed", () => {
    expect(composerSource).toContain("shouldRestorePersistedDraft({");
    expect(composerSource).toContain("currentText: snapshotDraftOfEditor().text");
    expect(composerSource).toContain("draftText: draft?.text");
  });
});
