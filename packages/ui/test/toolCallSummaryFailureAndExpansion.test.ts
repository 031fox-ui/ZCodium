import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { ToolLayout } from "@/ToolCallBlocks/ToolLayout.js";
import { extractToolCallOutputText } from "@/ToolCallBlocks/renderers.js";
import { ExecuteToolCallBlock } from "@/ToolCallBlocks/renderers/execute.js";
import { McpToolCallBlock } from "@/ToolCallBlocks/renderers/mcp.js";
import { ReadToolCallBlock } from "@/ToolCallBlocks/renderers/read.js";
import { SearchToolCallBlock } from "@/ToolCallBlocks/renderers/search.js";
import type { ToolCallBlockRenderContext } from "@/ToolCallBlocks/shared.js";

function createContext(
  overrides: Partial<ToolCallBlockRenderContext> &
    Pick<ToolCallBlockRenderContext, "toolCallNode" | "statusLabel">,
): ToolCallBlockRenderContext {
  const { toolCallNode, statusLabel, ...rest } = overrides;
  return {
    toolCallNode,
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
    statusLabel,
    childToolList: null,
    showIcon: true,
    ...rest,
  };
}

function renderWithIntl(node: ReturnType<typeof createElement>) {
  return renderToStaticMarkup(createElement(ZCodeIntlProvider, { initialLocale: "zh-CN" }, node));
}

function createToolCallNode(toolCall: {
  toolId: string;
  kind?: string;
  title?: string;
  input?: unknown;
  output?: unknown;
  status?: string;
  error?: string;
  raw?: unknown;
}) {
  return {
    toolCall: {
      toolId: toolCall.toolId,
      kind: toolCall.kind ?? toolCall.toolId,
      title: toolCall.title ?? toolCall.toolId,
      input: toolCall.input ?? {},
      output: toolCall.output,
      status: toolCall.status ?? "completed",
      error: toolCall.error,
      raw: toolCall.raw ?? {},
    },
    childToolCalls: [],
  };
}

describe("extractToolCallOutputText", () => {
  it("covers model-content strings, content block arrays and nested raw output", () => {
    expect(extractToolCallOutputText("1→const a = 1")).toBe("1→const a = 1");
    expect(
      extractToolCallOutputText({
        content: [
          { type: "text", text: "src/a.ts:12: needle" },
          { type: "text", text: "src/b.ts:3: needle" },
        ],
      }),
    ).toBe("src/a.ts:12: needle\nsrc/b.ts:3: needle");
    expect(extractToolCallOutputText({ rawOutput: { output: "raw text" } })).toBe("raw text");
    expect(extractToolCallOutputText(42)).toBe("42");
    expect(extractToolCallOutputText(undefined)).toBe("");
  });
});

describe("ToolLayout failure tone", () => {
  it("marks failed summary rows for central destructive text", () => {
    const failedHtml = renderWithIntl(
      createElement(ToolLayout, {
        toolId: "failed-summary",
        icon: createElement("span", { "aria-hidden": true }, "icon"),
        canToggle: false,
        kindLabel: "MCP",
        primaryText: "Run code",
        summaryTrailing: "≈ 36 tok",
        statusLabel: "失败",
        showFailureStatus: true,
        isRunning: false,
      }),
    );
    expect(failedHtml).toContain('data-summary-failed="true"');
    expect(failedHtml).toContain('data-summary-preserve-color="true"');
    expect(failedHtml).toContain("summary-hover-text");

    const completedHtml = renderWithIntl(
      createElement(ToolLayout, {
        toolId: "completed-summary",
        icon: createElement("span", { "aria-hidden": true }, "icon"),
        canToggle: false,
        kindLabel: "MCP",
        primaryText: "Run code",
        summaryTrailing: "≈ 36 tok",
        statusLabel: "完成",
        isRunning: false,
      }),
    );
    expect(completedHtml).not.toContain("data-summary-failed");
    expect(completedHtml).not.toContain("data-summary-preserve-color");
  });
});

describe("Read/Search expansion", () => {
  it("exposes the model-visible read content behind the summary row", () => {
    const html = renderWithIntl(
      createElement(
        ReadToolCallBlock,
        createContext({
          toolCallNode: createToolCallNode({
            toolId: "read-1",
            kind: "read",
            title: "Read App.tsx",
            input: { file_path: "/workspace/src/App.tsx" },
            output: "1→export const a = 1;\n2→export const b = 2;",
          }),
          statusLabel: "已读取",
          forceOpen: true,
        }),
      ),
    );

    expect(html).toContain("读取内容");
    expect(html).toContain("export const a = 1;");
    expect(html).toContain("read-expanded-content");
  });

  it("exposes grep/glob results behind the summary row", () => {
    const html = renderWithIntl(
      createElement(
        SearchToolCallBlock,
        createContext({
          toolCallNode: createToolCallNode({
            toolId: "search-1",
            kind: "search",
            title: "Find needle",
            input: { query: "needle" },
            output: "src/a.ts:12: needle\nsrc/b.ts:3: needle",
          }),
          statusLabel: "已搜索",
          forceOpen: true,
        }),
      ),
    );

    expect(html).toContain("搜索结果");
    expect(html).toContain("src/a.ts:12: needle");
    expect(html).toContain("search-expanded-content");
  });
});

describe("MCP failure summary", () => {
  it("colors the server and tool label while keeping the MCP kind label intact", () => {
    const html = renderWithIntl(
      createElement(
        McpToolCallBlock,
        createContext({
          toolCallNode: createToolCallNode({
            toolId: "mcp-1",
            kind: "mcp",
            title: "Run code",
            input: { code: "print(1)" },
            status: "failed",
            error: "boom",
            raw: {
              display: {
                kind: "mcp_tool",
                serverName: "Magpie",
                toolName: "Run code",
              },
            },
          }),
          statusLabel: "失败",
          errorText: "boom",
          forceOpen: true,
        }),
      ),
    );

    expect(html).toContain('data-summary-failed="true"');
    expect(html).toMatch(/<span class="text-destructive">Magpie<\/span>/u);
    expect(html).toMatch(/<span class="text-destructive">Run code<\/span>/u);
    expect(html).toMatch(/>MCP</u);
    expect(html).not.toMatch(/<span class="text-destructive">MCP<\/span>/u);
    expect(html).toContain("boom");
  });
});

describe("Execute summary", () => {
  it("keeps the model-written description visible after expanding", () => {
    const html = renderWithIntl(
      createElement(
        ExecuteToolCallBlock,
        createContext({
          toolCallNode: createToolCallNode({
            toolId: "execute-1",
            kind: "execute",
            title: "Run unit tests",
            input: { command: "pnpm test", description: "运行单元测试" },
            output: { stdout: "ok", exitCode: 0 },
          }),
          statusLabel: "已完成",
          forceOpen: true,
        }),
      ),
    );

    expect(html).toContain("运行单元测试");
    expect(html).toContain("pnpm test");
    expect(html).toContain("execute-detail");
  });
});
