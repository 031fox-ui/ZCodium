import { describe, expect, it } from "vitest";
import type { ToolCallRow } from "@zcode/shared/zcode-protocol-v4";
import type { IntlInstance } from "@/i18n/IntlProvider.js";
import enUS from "@/i18n/locales/en-US.js";
import zhCN from "@/i18n/locales/zh-CN.js";
import {
  collectAssistantOperationCounts,
  formatAssistantOperationSummary,
} from "@/v4/conversationAssistantWorkItems.js";

function createRow(
  overrides: Partial<ToolCallRow> & Pick<ToolCallRow, "rowId" | "toolName">,
): ToolCallRow {
  return {
    turnId: "turn-1",
    createdAt: 1_700_000_000_000,
    createdAtSeq: overrides.rowId,
    kind: "toolCall",
    toolCallId: `call-${overrides.rowId}`,
    status: "success",
    inputText: "",
    raw: {},
    ...overrides,
  } as ToolCallRow;
}

function createIntl(messages: Record<string, string>): IntlInstance {
  return {
    formatMessage(descriptor, values = {}) {
      const template = messages[descriptor.id] ?? descriptor.id;
      return template.replace(/\{(\w+)\}/gu, (_match, key: string) => String(values[key] ?? ""));
    },
  };
}

describe("assistant operation summary", () => {
  it("counts commands, unique read/write files, searches, web and other tools", () => {
    const rows = [
      createRow({ rowId: 1, toolName: "Bash", input: { command: "pnpm test" } }),
      createRow({ rowId: 2, toolName: "Bash", input: { command: "pnpm lint" } }),
      createRow({ rowId: 3, toolName: "Read", input: { file_path: "/workspace/src/a.ts" } }),
      createRow({ rowId: 4, toolName: "Read", input: { file_path: "/workspace/src/a.ts" } }),
      createRow({ rowId: 5, toolName: "Read", input: { file_path: "src/b.ts" } }),
      createRow({
        rowId: 6,
        toolName: "Edit",
        input: { file_path: "/workspace/src/a.ts" },
        display: {
          kind: "file_diffs",
          files: [{ path: "/workspace/src/a.ts" }, { path: "src/c.ts" }],
        },
      }),
      createRow({ rowId: 7, toolName: "Grep", input: { pattern: "needle" } }),
      createRow({ rowId: 8, toolName: "WebSearch", input: { query: "zcode" } }),
      createRow({ rowId: 9, toolName: "WebFetch", input: { url: "https://example.com" } }),
      createRow({ rowId: 10, toolName: "Agent", input: { prompt: "explore" } }),
      createRow({ rowId: 11, toolName: "TodoWrite", input: { todos: [] } }),
      createRow({ rowId: 12, toolName: "AskUserQuestion", input: { questions: [] } }),
    ];

    expect(collectAssistantOperationCounts(rows, "/workspace")).toEqual({
      commands: 2,
      reads: 2,
      changes: 2,
      searches: 1,
      web: 2,
      other: 1,
    });
  });

  it("dedupes relative and absolute paths and ignores unfinished calls", () => {
    const rows = [
      createRow({ rowId: 1, toolName: "Read", input: { file_path: "/workspace/src/a.ts" } }),
      createRow({ rowId: 2, toolName: "Read", input: { file_path: "src/../src/a.ts" } }),
      createRow({ rowId: 3, toolName: "Read", input: {}, status: "pendingApproval" }),
      createRow({ rowId: 4, toolName: "Bash", input: {}, status: "inputStreaming" }),
    ];

    expect(collectAssistantOperationCounts(rows, "/workspace")).toEqual({
      commands: 0,
      reads: 1,
      changes: 0,
      searches: 0,
      web: 0,
      other: 0,
    });
  });

  it("counts only successful file writes but keeps attempted commands and MCP calls", () => {
    const rows = [
      createRow({
        rowId: 1,
        toolName: "Write",
        input: { file_path: "/workspace/src/new.ts", content: "export {}" },
      }),
      createRow({
        rowId: 2,
        toolName: "Edit",
        status: "error",
        input: { file_path: "/workspace/src/rejected.ts" },
      }),
      createRow({ rowId: 3, toolName: "Bash", status: "error", input: { command: "false" } }),
      createRow({
        rowId: 4,
        toolName: "mcp__magpie__search",
        display: { kind: "mcp_tool", serverName: "magpie", toolName: "search" },
      }),
    ];

    expect(collectAssistantOperationCounts(rows, "/workspace")).toEqual({
      commands: 1,
      reads: 0,
      changes: 1,
      searches: 0,
      web: 0,
      other: 1,
    });
  });

  it("formats the same counts in zh-CN and en-US plural forms", () => {
    const counts = {
      commands: 1,
      reads: 2,
      changes: 2,
      searches: 1,
      web: 2,
      other: 1,
    };

    expect(formatAssistantOperationSummary(counts, createIntl(zhCN))).toBe(
      "执行 1 个命令 · 读取 2 个文件 · 修改 2 个文件 · 搜索 1 次 · 网页 2 次 · 其他工具 1 个",
    );
    expect(formatAssistantOperationSummary(counts, createIntl(enUS))).toBe(
      "Ran 1 command · Read 2 files · Changed 2 files · Searched 1 time · Fetched 2 pages · 1 other tool",
    );
    expect(
      formatAssistantOperationSummary(
        { commands: 0, reads: 0, changes: 0, searches: 0, web: 0, other: 0 },
        createIntl(zhCN),
      ),
    ).toBeNull();
  });
});
