import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import {
  buildEditCodeViewerSource,
  EditToolCallBlock,
} from "../src/ToolCallBlocks/renderers/edit.js";
import {
  getEditKindLabelMessageId,
  renderFileChip,
  renderFilePath,
} from "../src/ToolCallBlocks/renderers.js";

describe("buildEditCodeViewerSource", () => {
  it("uses the real file path instead of the display directory", () => {
    const source = buildEditCodeViewerSource({
      path: "/Users/dev/Projects/z-code/packages/ui/src/i18n/locales/zh-CN.ts",
      actionLabel: "Edited",
      operationKind: "update",
      fileName: "zh-CN.ts",
      filePath: "/Users/dev/Projects/z-code/packages/ui/src/i18n/locales/",
      fileIconSrc: "/material-icons/typescript.svg",
      changeStat: { added: 1, removed: 0 },
      patch:
        "--- a/zh-CN.ts\n" +
        "+++ b/zh-CN.ts\n" +
        "@@ -513,2 +513,3 @@\n" +
        '   "chat.changeSummary.diffUnavailable": "暂时无法预览这份 Diff。",\n' +
        '+  "chat.changeSummary.openInSelectedApp": "在所选 App 中打开",\n' +
        '   "chat.changeSummary.rewind": "撤销",',
    });

    expect(source).toMatchObject({
      type: "patch",
      title: "zh-CN.ts",
      path: "/Users/dev/Projects/z-code/packages/ui/src/i18n/locales/zh-CN.ts",
    });
  });
});

describe("getEditKindLabelMessageId", () => {
  it("uses edit labels for update operations", () => {
    expect(getEditKindLabelMessageId(["update"], [], true)).toBe("chat.toolCall.edit.editing");
    expect(getEditKindLabelMessageId(["update"], [], false)).toBe("chat.toolCall.kind.edit");
  });

  it("uses stable terminal kinds for writes and deletes", () => {
    expect(getEditKindLabelMessageId(["write"], [], false)).toBe("chat.toolCall.kind.write");
    expect(getEditKindLabelMessageId(["delete"], [], false)).toBe("chat.toolCall.kind.delete");
  });

  it("shows input writing while the model is still streaming the tool arguments", () => {
    expect(getEditKindLabelMessageId(["update"], [], true, undefined, true)).toBe(
      "chat.toolCall.inputWriting",
    );
    expect(getEditKindLabelMessageId(["write"], [], true, undefined, true)).toBe(
      "chat.toolCall.inputWriting",
    );
  });
});

describe("renderFileChip failure color", () => {
  it.each([false, true])(
    "colors only the filename span when fileNameClassName is set (clickable=%s)",
    (clickable) => {
      const html = renderToStaticMarkup(
        renderFileChip({
          summary: {
            path: "/workspace/src/App.tsx",
            actionLabel: "Edited",
            operationKind: "update",
            fileName: "App.tsx",
            filePath: "/workspace/src/",
            fileIconSrc: "/material-icons/typescript.svg",
          },
          clickable,
          fileNameClassName: "text-destructive",
        }),
      );
      expect(html).toMatch(/<span class="[^"]*\btext-destructive\b[^"]*">App\.tsx<\/span>/);
      // 红色只加在文件名上，图标与路径不重复出现同一类名。
      expect(html.match(/text-destructive/gu)).toHaveLength(1);
    },
  );
});

describe("renderFilePath failure color", () => {
  it("replaces the default subtle color with the failure color", () => {
    const html = renderToStaticMarkup(
      renderFilePath("/workspace/docs/specs/a.md", "/workspace", "text-destructive"),
    );
    expect(html).toContain("text-destructive");
    expect(html).not.toContain("text-foreground-subtlest");
  });
});

const EDIT_SUMMARY = {
  path: "/workspace/docs/specs/settings-custom-modifications-sticky-tokps.md",
  actionLabel: "Edited" as const,
  operationKind: "update" as const,
  fileName: "settings-custom-modifications-sticky-tokps.md",
  filePath: "docs/specs/",
  fileIconSrc: "/material-icons/markdown.svg",
  changeStat: { added: 1, removed: 0 },
};

function renderEditBlock(status: string) {
  return renderToStaticMarkup(
    createElement(
      ZCodeIntlProvider,
      { initialLocale: "zh-CN" },
      createElement(EditToolCallBlock, {
        toolCallNode: {
          toolCall: {
            toolId: "tool-edit",
            kind: "edit",
            title: "编辑",
            input: { file_path: EDIT_SUMMARY.path },
            output: null,
            status,
            raw: null,
          },
          childToolCalls: [],
        },
        workspacePath: "/workspace",
        rawFileSummaries: [EDIT_SUMMARY],
        displayModel: {
          inlinePreview: { type: "none" },
          planResult: null,
          viewerSource: null,
          viewerLabelId: "codeViewer.viewCode",
          showSummaryFileLink: true,
          showInput: false,
          showOutput: true,
          showKind: false,
        },
        viewerSource: null,
        isRunning: false,
        statusLabel: "Completed",
        childToolList: null,
        canToggle: true,
        showIcon: true,
      }),
    ),
  );
}

describe("EditToolCallBlock failure color", () => {
  it("colors the file name and its path together, leaving the diff count alone", () => {
    const html = renderEditBlock("failed");

    expect(html).toContain("settings-custom-modifications-sticky-tokps.md");
    expect(html).toContain("docs/specs/");
    // 文件名与路径各一处 `text-destructive`；图标与 +1 计数不染红。
    expect(html.match(/text-destructive/gu)).toHaveLength(2);
  });

  it("keeps the normal subtle colors for completed edits", () => {
    const html = renderEditBlock("completed");

    expect(html).not.toContain("text-destructive");
    expect(html).toContain("text-foreground-subtle");
  });
});

describe("renderFileChip", () => {
  it.each([false, true])("uses the subtle filename color (clickable=%s)", (clickable) => {
    const html = renderToStaticMarkup(
      renderFileChip({
        summary: {
          path: "/workspace/src/App.tsx",
          actionLabel: "Edited",
          operationKind: "update",
          fileName: "App.tsx",
          filePath: "/workspace/src/",
          fileIconSrc: "/material-icons/typescript.svg",
        },
        clickable,
      }),
    );
    expect(html).toContain("text-foreground-subtle");
    expect(html).not.toMatch(/(?:class="[^"]* )text-foreground(?: |")/u);
  });
});
