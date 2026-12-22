import { ExecuteCommand } from "@/ToolCallBlocks/renderers/ExecuteCommand.js";
import type { ToolCallSummaryMode } from "@zcode/shared";
import {
  bashOutputDisplaySchema,
  executionOutputPreviewSchema,
} from "@zcode/shared/zcode-protocol-v4";
import { ExecuteOutput } from "@/ToolCallBlocks/renderers/ExecuteOutput.js";
import { SquareTerminalIcon } from "lucide-react";
import { useCallback, useMemo } from "react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { estimateApproximateTokenCount, formatTokenCount } from "@/lib/tokenNumberFormat.js";
import { ToolSnapshotFieldNotice } from "@/ToolCallBlocks/ToolSnapshotFieldNotice.js";
import { ToolLayout } from "../ToolLayout.js";
import type { ToolCallBlockRenderContext } from "../shared.js";
import { isToolCallInputStreaming } from "../shared.js";

const EXECUTE_TOOL_ICON = <SquareTerminalIcon className="size-4 shrink-0 text-foreground-subtle" />;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getExecuteSecondaryText(input: unknown): string | undefined {
  if (typeof input === "string") {
    const trimmed = input.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  if (Array.isArray(input) && input.every((item) => typeof item === "string")) {
    const parts = input.map((item) => item.trim()).filter(Boolean);
    if (parts.length === 0) {
      return undefined;
    }

    const shellCommandIndex = parts.findIndex((part) => part === "-lc");
    if (shellCommandIndex >= 0 && parts[shellCommandIndex + 1]) {
      return parts[shellCommandIndex + 1];
    }

    return parts.join(" ");
  }

  if (typeof input !== "object" || input === null) {
    return undefined;
  }

  const record = input as Record<string, unknown>;
  const parsedCommand = record.parsed_cmd;
  if (Array.isArray(parsedCommand)) {
    for (const item of parsedCommand) {
      if (typeof item === "string") {
        const trimmed = item.trim();
        if (trimmed.length > 0) {
          return trimmed;
        }
        continue;
      }

      if (typeof item !== "object" || item === null) {
        continue;
      }

      const parsedRecord = item as Record<string, unknown>;
      if (typeof parsedRecord.cmd === "string" && parsedRecord.cmd.trim().length > 0) {
        return parsedRecord.cmd.trim();
      }
    }
  }

  for (const key of ["command", "cmd", "script", "parsed_cmd"] as const) {
    const candidate = record[key];
    if (typeof candidate !== "string") {
      continue;
    }

    const trimmed = candidate.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  return undefined;
}

export interface ExecuteSummaryParts {
  /** 摘要主文案：优先是模型的自然语言描述。 */
  primary: string;
  /** 主文案来自描述还是命令；命令在收起态用更淡的颜色。 */
  primaryKind: "description" | "command";
  /** 「描述 + 指令」模式下的命令尾段，渲染时连同「 · 」一起用淡色。 */
  command?: string;
}

export function getExecuteSummaryParts(
  input: unknown,
  mode: ToolCallSummaryMode = "description",
): ExecuteSummaryParts | undefined {
  const description =
    typeof input === "object" && input !== null && !Array.isArray(input)
      ? readFirstStringField(input as Record<string, unknown>, ["description"])
      : undefined;
  const command = getExecuteSecondaryText(input);
  if (mode === "command") {
    if (command) {
      return { primary: command, primaryKind: "command" };
    }
    return description ? { primary: description, primaryKind: "description" } : undefined;
  }
  if (mode === "both") {
    if (description && command) {
      return { primary: description, primaryKind: "description", command };
    }
    if (description) {
      return { primary: description, primaryKind: "description" };
    }
    return command ? { primary: command, primaryKind: "command" } : undefined;
  }
  return description
    ? { primary: description, primaryKind: "description" }
    : command
      ? { primary: command, primaryKind: "command" }
      : undefined;
}

/**
 * 摘要行文本：模型常给 Bash 写 description（一句话说明在干什么）。默认优先显示它，
 * 没有时再回退到真实命令；自定义修改可切换为优先命令，或「描述 · 命令」同时显示。
 * 展开态仍显示真实命令。
 */
export function getExecuteSummaryText(
  input: unknown,
  mode: ToolCallSummaryMode = "description",
): string | undefined {
  const parts = getExecuteSummaryParts(input, mode);
  if (!parts) {
    return undefined;
  }
  return parts.command ? `${parts.primary} · ${parts.command}` : parts.primary;
}

/** 收起态摘要：命令与「 · 」分隔符用更淡的层级，描述保持摘要正文色。 */
export function ExecuteSummaryContent({
  parts,
  failed,
}: {
  parts: ExecuteSummaryParts;
  failed: boolean;
}) {
  // 失败时整段文案改红，不再叠加淡色，避免命令段落回灰色。
  const faintClassName = failed ? undefined : "text-foreground-subtlest";
  return (
    <>
      {parts.primaryKind === "command" ? (
        <span className={faintClassName}>{parts.primary}</span>
      ) : (
        parts.primary
      )}
      {parts.command ? <span className={faintClassName}> · {parts.command}</span> : null}
    </>
  );
}

function readFirstStringField(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const candidate = record[key];
    if (typeof candidate !== "string") {
      continue;
    }

    const trimmed = candidate.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  return undefined;
}

function getExecuteContentParts(input: unknown): {
  executionCommand?: string;
} {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      return {};
    }

    const shellMatch = trimmed.match(
      /^(?:\/bin\/)?(?<tool>zsh|bash|sh)\s+-lc\s+(?<command>[\s\S]+)$/i,
    );
    if (shellMatch?.groups) {
      return {
        executionCommand: shellMatch.groups.command?.trim() || undefined,
      };
    }

    return {
      executionCommand: trimmed,
    };
  }

  if (Array.isArray(input) && input.every((item) => typeof item === "string")) {
    const parts = input.map((item) => item.trim()).filter(Boolean);
    if (parts.length === 0) {
      return {};
    }

    const shellCommandIndex = parts.findIndex((part) => part === "-lc");
    if (shellCommandIndex >= 0) {
      return {
        executionCommand: parts[shellCommandIndex + 1] || undefined,
      };
    }

    return {
      executionCommand: parts.slice(1).join(" ") || undefined,
    };
  }

  if (typeof input !== "object" || input === null) {
    return {};
  }

  const record = input as Record<string, unknown>;
  if (typeof record.command === "string" && record.command.trim().length > 0) {
    return getExecuteContentParts(record.command);
  }

  if (typeof record.cmd === "string" && record.cmd.trim().length > 0) {
    return getExecuteContentParts(record.cmd);
  }

  if (typeof record.script === "string" && record.script.trim().length > 0) {
    return getExecuteContentParts(record.script);
  }

  const parsedCommand = record.parsed_cmd;
  if (Array.isArray(parsedCommand)) {
    for (const item of parsedCommand) {
      if (typeof item === "string") {
        const parts = getExecuteContentParts(item);
        if (parts.executionCommand) {
          return parts;
        }
        continue;
      }

      if (typeof item !== "object" || item === null) {
        continue;
      }

      const parsedRecord = item as Record<string, unknown>;
      const executionCommand =
        typeof parsedRecord.cmd === "string" && parsedRecord.cmd.trim().length > 0
          ? parsedRecord.cmd.trim()
          : typeof parsedRecord.command === "string" && parsedRecord.command.trim().length > 0
            ? parsedRecord.command.trim()
            : typeof parsedRecord.script === "string" && parsedRecord.script.trim().length > 0
              ? parsedRecord.script.trim()
              : undefined;

      if (executionCommand) {
        return { executionCommand };
      }
    }
  }

  return {};
}

function extractExecuteResultText(output: unknown): string | null {
  if (output == null) {
    return null;
  }

  if (typeof output === "string") {
    const trimmed = output.trim();
    return trimmed.length > 0 ? output : null;
  }

  if (Array.isArray(output)) {
    const pieces = output
      .map((item) => extractExecuteResultText(item))
      .filter((item): item is string => item != null);
    return pieces.length > 0 ? pieces.join("\n") : null;
  }

  if (isPlainRecord(output)) {
    const directText = readFirstStringField(output, [
      "output",
      "text",
      "content",
      "result",
      "stdout",
      "message",
    ]);
    if (directText) {
      return directText;
    }

    const rawOutput = output.rawOutput;
    if (rawOutput !== undefined) {
      const nestedText = extractExecuteResultText(rawOutput);
      if (nestedText) {
        return nestedText;
      }
    }

    const content = output.content;
    if (Array.isArray(content)) {
      const contentText = content
        .map((item) => {
          if (typeof item === "string") {
            return item.trim();
          }

          if (isPlainRecord(item)) {
            return (
              readFirstStringField(item, [
                "output",
                "text",
                "content",
                "result",
                "stdout",
                "message",
              ]) ?? ""
            );
          }

          return "";
        })
        .filter(Boolean)
        .join("\n");
      if (contentText.length > 0) {
        return contentText;
      }
    }
  }

  if (typeof output === "number" || typeof output === "boolean" || typeof output === "bigint") {
    return String(output);
  }

  return null;
}

export function ExecuteToolCallBlock(context: ToolCallBlockRenderContext) {
  const { intl, locale } = useZCodeIntl();
  const { toolCallNode, isRunning, statusLabel, errorText, isOfficeMode = false } = context;
  const { toolCall } = toolCallNode;
  const inputWriting = isToolCallInputStreaming(toolCall);
  const summaryParts = useMemo(
    () => getExecuteSummaryParts(toolCall.input, context.toolCallSummaryMode),
    [toolCall.input, context.toolCallSummaryMode],
  );
  const contentParts = getExecuteContentParts(toolCall.input);
  const outputText = extractExecuteResultText(toolCall.output);
  // 终端结果整段发给模型：与读取/MCP 同一概算口径；设置关闭时不计算。
  const approxTokens = useMemo(
    () => (context.showApproxTokenCount === false ? 0 : estimateApproximateTokenCount(outputText)),
    [context.showApproxTokenCount, outputText],
  );
  const rawOutputText = isPlainRecord(toolCall.raw)
    ? extractExecuteResultText(toolCall.raw.rawOutput)
    : null;
  const outputDisplay = useMemo(() => {
    if (!isPlainRecord(toolCall.raw)) return undefined;
    const parsed = bashOutputDisplaySchema.safeParse(toolCall.raw.display);
    return parsed.success ? parsed.data : undefined;
  }, [toolCall.raw]);
  const resultText = outputDisplay?.output ?? outputText ?? rawOutputText;
  const outputPreview = useMemo(() => {
    if (!isRunning || !isPlainRecord(toolCall.raw)) return undefined;
    const parsed = executionOutputPreviewSchema.safeParse(toolCall.raw.outputPreview);
    return parsed.success ? parsed.data : undefined;
  }, [isRunning, toolCall.raw]);
  const failureVisibleText =
    toolCall.status === "failed" ? (errorText ?? resultText ?? undefined) : undefined;
  const secondaryTextNode = useMemo(
    // 收起态 command 属于摘要正文，使用 UI sans 与同一行文案保持一致；
    // 展开后的完整命令仍保留 font-mono，便于阅读和复制技术内容。
    // 失败时只把描述/命令文字改红：图标与左侧类别标签（固定文本）保持原色。
    () =>
      summaryParts ? (
        <code
          className={`truncate font-sans${toolCall.status === "failed" ? " text-destructive" : ""}`}
        >
          <ExecuteSummaryContent parts={summaryParts} failed={toolCall.status === "failed"} />
        </code>
      ) : undefined,
    [summaryParts, toolCall.status],
  );
  const renderContent = useCallback(
    () => (
      <div
        data-testid="execute-detail"
        className="space-y-3 mb-2 rounded-xl border border-border bg-panel px-4 py-3"
      >
        <div className="space-y-1">
          <div className="flex items-start gap-2 font-sans text-ui-base text-foreground">
            <ExecuteCommand
              key={contentParts.executionCommand}
              command={contentParts.executionCommand}
            />
          </div>
        </div>

        {context.isPermissionPreview ? null : outputPreview || failureVisibleText || resultText ? (
          <ExecuteOutput
            text={outputPreview?.fullText ?? failureVisibleText ?? resultText ?? ""}
            running={isRunning}
          />
        ) : (
          !isRunning && (
            <div className="space-y-1">
              <p className="font-mono text-ui-base text-foreground-subtle">
                {intl.formatMessage({
                  id: "chat.toolCall.execute.noOutput",
                })}
              </p>
            </div>
          )
        )}
      </div>
    ),
    [
      contentParts.executionCommand,
      context.isPermissionPreview,
      failureVisibleText,
      intl,
      isRunning,
      resultText,
      outputPreview,
    ],
  );

  return (
    <>
      <ToolLayout
        toolId={toolCall.toolId}
        icon={EXECUTE_TOOL_ICON}
        showIcon={context.showIcon !== false}
        canToggle={!isOfficeMode && (context.canToggle ?? true)}
        forceOpen={!isOfficeMode && (context.forceOpen ?? false)}
        kindLabel={
          (isOfficeMode
            ? intl.formatMessage({
                id: isRunning
                  ? "chat.toolCall.execute.running"
                  : "chat.toolCall.execute.conciseCompleted",
              })
            : context.kindLabelOverride) ??
          intl.formatMessage({
            id: inputWriting
              ? "chat.toolCall.inputWriting"
              : isRunning
                ? "chat.toolCall.execute.running"
                : "chat.toolCall.kind.terminal",
          })
        }
        sourceLabel={context.sourceLabel}
        primaryText={
          isOfficeMode || summaryParts
            ? null
            : (toolCall.title ??
              toolCall.kind ??
              intl.formatMessage({ id: "chat.toolCall.execute.execute" }))
        }
        secondaryText={isOfficeMode ? undefined : secondaryTextNode}
        summaryTrailing={
          approxTokens > 0 ? (
            <span
              className="shrink-0 whitespace-nowrap text-foreground-subtle"
              data-testid="execute-approx-token-count"
            >
              ≈ {formatTokenCount(approxTokens, locale)} tok
            </span>
          ) : undefined
        }
        statusLabel={statusLabel}
        statusTooltip={isOfficeMode ? undefined : failureVisibleText}
        showFailureStatus={toolCall.status === "failed"}
        isRunning={isRunning}
        title={isOfficeMode ? undefined : toolCall.title}
        renderContent={renderContent}
      />
      {!isOfficeMode ? (
        <ToolSnapshotFieldNotice
          refs={toolCall.snapshotRefs ?? []}
          onLoadFullToolCallFields={
            context.onLoadFullToolCallFields
              ? () => context.onLoadFullToolCallFields?.(toolCall.toolId)
              : undefined
          }
        />
      ) : null}
      {/* <pre className="text-[8px]">{JSON.stringify(toolCall, null, 2)}</pre> */}
    </>
  );
}
