import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import {
  ExecuteToolCallBlock,
  getExecuteSummaryParts,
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

describe("getExecuteSummaryParts", () => {
  it("marks the command as the faint primary when no description exists", () => {
    expect(getExecuteSummaryParts({ command: "npm install" })).toEqual({
      primary: "npm install",
      primaryKind: "command",
    });
    expect(getExecuteSummaryParts(SUMMARY_INPUT, "command")).toEqual({
      primary: "npm install",
      primaryKind: "command",
    });
  });

  it("keeps the description as primary and carries the command tail in both mode", () => {
    expect(getExecuteSummaryParts(SUMMARY_INPUT, "both")).toEqual({
      primary: "安装依赖",
      primaryKind: "description",
      command: "npm install",
    });
    // 描述缺失时，回退显示的命令仍按命令色，不冒充描述。
    expect(getExecuteSummaryParts({ command: "npm install" }, "both")).toEqual({
      primary: "npm install",
      primaryKind: "command",
    });
  });
});

function renderExecuteBlock({
  status = "completed",
  input = SUMMARY_INPUT,
  toolCallSummaryMode,
  raw = null,
  isRunning = false,
  statusLabel = "Completed",
  showApproxTokenCount,
  output,
}: {
  status?: string;
  input?: Record<string, unknown>;
  toolCallSummaryMode?: "description" | "command" | "both";
  raw?: unknown;
  isRunning?: boolean;
  statusLabel?: string;
  showApproxTokenCount?: boolean;
  output?: unknown;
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
            output: output ?? { stdout: "ok", exitCode: status === "failed" ? 1 : 0 },
            status,
            raw,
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
        isRunning,
        statusLabel,
        childToolList: null,
        forceOpen: false,
        canToggle: true,
        showIcon: true,
        ...(toolCallSummaryMode ? { toolCallSummaryMode } : {}),
        ...(showApproxTokenCount === undefined ? {} : { showApproxTokenCount }),
      }),
    ),
  );
}

describe("ExecuteToolCallBlock summary", () => {
  it("follows toolCallSummaryMode in the collapsed summary row", () => {
    expect(renderExecuteBlock()).toContain("安装依赖");
    expect(renderExecuteBlock({ toolCallSummaryMode: "command" })).toContain("npm install");
    const both = renderExecuteBlock({ toolCallSummaryMode: "both" });
    expect(both).toContain("安装依赖");
    expect(both).toContain(" · npm install");
  });

  it("renders the command and separator fainter than the description", () => {
    const both = renderExecuteBlock({ toolCallSummaryMode: "both" });
    expect(both).toContain('安装依赖<span class="text-foreground-subtlest"> · npm install</span>');
    // 只有描述时保持摘要正文色，不额外套淡色。
    expect(renderExecuteBlock()).not.toContain(
      '<span class="text-foreground-subtlest">安装依赖</span>',
    );
    // 没有描述、只显示命令时，命令本身就是淡色正文。
    expect(renderExecuteBlock({ input: { command: "npm install" } })).toContain(
      '<span class="text-foreground-subtlest">npm install</span>',
    );
  });

  it("renders only the summary text in red for failed calls", () => {
    const html = renderExecuteBlock({ status: "failed" });

    expect(html).toContain("text-destructive");
    expect(html).toContain("安装依赖");
    // 固定类别标签与图标不染红：红色只出现在摘要文字上。
    expect(html).not.toMatch(/tool-summary-kind-label[^"]*text-destructive/);
  });

  it("keeps failed command tails red instead of fainting them", () => {
    const html = renderExecuteBlock({ status: "failed", toolCallSummaryMode: "both" });

    expect(html).not.toContain('<span class="text-foreground-subtlest"> · npm install</span>');
    expect(html).toContain(" · npm install");
  });

  it("shows input writing before a streamed command starts executing", () => {
    const html = renderExecuteBlock({
      status: "pending",
      input: { command: "pnpm test" },
      raw: { v4Status: "inputStreaming" },
      isRunning: true,
      statusLabel: "等待中",
    });

    expect(html).toContain("正在书写");
    expect(html).not.toContain("正在执行");
    expect(html).toContain("pnpm test");
  });

  it("shows an approximate token count for the terminal result", () => {
    const html = renderExecuteBlock({
      output: { stdout: "command output line\n".repeat(40) },
    });

    expect(html).toContain("≈");
    expect(html).toContain("tok");
    expect(html).toContain('data-testid="execute-approx-token-count"');
    expect(
      renderExecuteBlock({
        output: { stdout: "command output line\n".repeat(40) },
        showApproxTokenCount: false,
      }),
    ).not.toContain("≈");
  });
});
