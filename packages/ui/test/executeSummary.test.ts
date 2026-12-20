import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import {
  ExecuteToolCallBlock,
  getExecuteSummaryText,
} from "../src/ToolCallBlocks/renderers/execute.js";

const SUMMARY_INPUT = { description: "安装依赖", command: "npm install" };

describe("getExecuteSummaryText", () => {
  it("defaults to the model description and falls back to the command", () => {
    expect(getExecuteSummaryText(SUMMARY_INPUT)).toBe("安装依赖");
    expect(getExecuteSummaryText(SUMMARY_INPUT, "description")).toBe("安装依赖");
    expect(getExecuteSummaryText({ command: "npm install" })).toBe("npm install");
  });

  it("can show the command only", () => {
    expect(getExecuteSummaryText(SUMMARY_INPUT, "command")).toBe("npm install");
    expect(getExecuteSummaryText({ description: "安装依赖" }, "command")).toBe("安装依赖");
  });

  it("can show description followed by the command", () => {
    expect(getExecuteSummaryText(SUMMARY_INPUT, "both")).toBe("安装依赖 · npm install");
    expect(getExecuteSummaryText({ command: "npm install" }, "both")).toBe("npm install");
    expect(getExecuteSummaryText({ description: "安装依赖" }, "both")).toBe("安装依赖");
  });
});

function renderExecuteBlock({
  status = "completed",
  input = SUMMARY_INPUT,
  toolCallSummaryMode,
}: {
  status?: string;
  input?: Record<string, unknown>;
  toolCallSummaryMode?: "description" | "command" | "both";
} = {}) {
  return renderToStaticMarkup(
    createElement(
      ZCodeIntlProvider,
      { initialLocale: "zh-CN" },
      createElement(ExecuteToolCallBlock, {
        toolCallNode: {
          toolCall: {
            toolId: "tool-execute",
            kind: "execute",
            title: "运行命令",
            input,
            output: { stdout: "ok", exitCode: status === "failed" ? 1 : 0 },
            status,
            raw: null,
          },
          childToolCalls: [],
        },
        workspacePath: "/workspace",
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
        rawFileSummaries: [],
        isRunning: false,
        statusLabel: "Completed",
        childToolList: null,
        forceOpen: false,
        canToggle: true,
        showIcon: true,
        ...(toolCallSummaryMode ? { toolCallSummaryMode } : {}),
      }),
    ),
  );
}

describe("ExecuteToolCallBlock summary", () => {
  it("follows toolCallSummaryMode in the collapsed summary row", () => {
    expect(renderExecuteBlock()).toContain("安装依赖");
    expect(renderExecuteBlock({ toolCallSummaryMode: "command" })).toContain("npm install");
    expect(renderExecuteBlock({ toolCallSummaryMode: "both" })).toContain("安装依赖 · npm install");
  });

  it("renders only the summary text in red for failed calls", () => {
    const html = renderExecuteBlock({ status: "failed" });

    expect(html).toContain("text-destructive");
    expect(html).toContain("安装依赖");
    // 固定类别标签与图标不染红：红色只出现在摘要文字上。
    expect(html).not.toMatch(/tool-summary-kind-label[^"]*text-destructive/);
  });
});
