import {
  FileDisplayIcon,
  getFileDisplayPath,
  resolveFileDisplayDescriptor,
} from "@/lib/fileDisplay.js";
import { FlipMetricValue } from "@/components/ui/flip-metric-value.js";
import { getPathLeaf } from "@/lib/path.js";
import { inferEditOperation } from "@/ToolCallBlocks/fileSummaries.js";
import type {
  EditKindSource,
  EditKindLabelId,
  EditOperationKind,
  RawToolCallFileSummary,
} from "@/ToolCallBlocks/fileSummaryTypes.js";

/**
 * 提取工具结果的可见文本：模型可见内容在协议里是字符串（读取/搜索的 model content），
 * 历史记录与兜底路径也可能给 {output|text|content} 或 content 块数组。
 * 只做机械提取，不解析搜索结果或文件内容的语义。
 */
export function extractToolCallOutputText(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }
  if (typeof output === "number" || typeof output === "boolean" || typeof output === "bigint") {
    return String(output);
  }
  if (Array.isArray(output)) {
    return output
      .map((item) => extractToolCallOutputText(item))
      .filter((item) => item.length > 0)
      .join("\n");
  }
  if (typeof output !== "object" || output === null) {
    return "";
  }

  const record = output as Record<string, unknown>;
  for (const key of ["output", "text", "content", "result", "stdout", "message"] as const) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  if (Array.isArray(record.content)) {
    const contentText = extractToolCallOutputText(record.content);
    if (contentText.length > 0) {
      return contentText;
    }
  }
  const nested = record.rawOutput;
  if (nested !== undefined && nested !== output) {
    return extractToolCallOutputText(nested);
  }
  return "";
}

export function renderDiffCount(
  changeStat?: {
    added: number;
    removed: number;
  },
  options?: { animateInitial?: boolean },
) {
  if (!changeStat) {
    return null;
  }

  if (changeStat.added <= 0 && changeStat.removed <= 0) {
    return null;
  }

  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono leading-none tabular-nums">
      {changeStat.added > 0 ? (
        <span
          aria-label={`+${changeStat.added}`}
          className="inline-flex items-center text-diff-added"
          role="text"
          title={`+${changeStat.added}`}
        >
          +{/* 性能修复：投影已按秒给出真实统计，数字只做一次短翻页，不再逐行 rAF 追赶。 */}
          <FlipMetricValue
            value={String(changeStat.added)}
            animateInitial={options?.animateInitial}
          />
        </span>
      ) : null}
      {changeStat.removed > 0 ? (
        <span
          aria-label={`-${changeStat.removed}`}
          className="inline-flex items-center text-diff-removed"
          role="text"
          title={`-${changeStat.removed}`}
        >
          -
          <FlipMetricValue
            value={String(changeStat.removed)}
            animateInitial={options?.animateInitial}
          />
        </span>
      ) : null}
    </span>
  );
}

export function renderFileChip({
  summary,
  clickable = false,
  onClick,
  title,
  basePath,
  fileNameClassName,
}: {
  summary: RawToolCallFileSummary;
  clickable?: boolean;
  onClick?: () => void;
  title?: string;
  basePath?: string;
  /** 只给文件名着色（如失败态红色）；图标与路径保持原样。 */
  fileNameClassName?: string;
}) {
  const descriptor = resolveFileDisplayDescriptor(summary.path, {
    basePath,
  });
  const chipTitle = title ?? getFileDisplayPath(summary.path, basePath);
  const fileNameClass = fileNameClassName
    ? `min-w-0 truncate ${fileNameClassName}`
    : "min-w-0 truncate";
  const clickableFileNameClass = fileNameClassName
    ? fileNameClass
    : `${fileNameClass} text-foreground-subtle`;

  if (clickable) {
    return (
      <button
        type="button"
        className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 text-foreground-subtle hover:underline"
        title={chipTitle}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.stopPropagation();
          onClick?.();
        }}
      >
        <FileDisplayIcon src={descriptor.fileIconSrc} size={16} className="size-4 shrink-0" />
        <span className={clickableFileNameClass}>{getPathLeaf(summary.path)}</span>
      </button>
    );
  }

  return (
    <span
      className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-foreground-subtle"
      title={chipTitle}
    >
      <FileDisplayIcon src={descriptor.fileIconSrc} size={16} className="size-4 shrink-0" />
      <span className={fileNameClass}>{getPathLeaf(summary.path)}</span>
    </span>
  );
}

export function renderFilePath(
  path: string | null | undefined,
  basePath?: string,
  className?: string,
) {
  if (!path) {
    return null;
  }

  return (
    <span
      className={`min-w-0 truncate ${className ?? "text-foreground-subtlest"} @max-[360px]/conversation:hidden`}
    >
      {/* 窄会话流里父目录会与文件名争抢空间，Read/Edit 最终只剩动作标签和省略号。
          小容器隐藏次要路径，让文件名继续承担主识别信息。 */}
      {getFileDisplayPath(path, basePath)}
    </span>
  );
}

/**
 * 模型是否仍在流式书写工具入参（v4 `inputStreaming`）。
 * 此时调用还没真正开始，摘要动作标签不能提前显示「正在执行/正在编辑」。
 */
export function isToolCallInputStreaming(toolCall: { raw?: unknown }): boolean {
  const raw = toolCall.raw;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return false;
  }
  return (raw as { v4Status?: unknown }).v4Status === "inputStreaming";
}

export function getEditKindLabelMessageId(
  operationKinds: EditOperationKind[],
  actionLabels: Array<RawToolCallFileSummary["actionLabel"]>,
  isRunning: boolean,
  source?: EditKindSource,
  inputStreaming = false,
): EditKindLabelId {
  if (inputStreaming) {
    return "chat.toolCall.inputWriting";
  }

  const inferredOperation = inferEditOperation(operationKinds, actionLabels, source);

  if (inferredOperation === "write") {
    return isRunning ? "chat.toolCall.edit.writing" : "chat.toolCall.kind.write";
  }

  if (inferredOperation === "delete") {
    return isRunning ? "chat.toolCall.edit.deleting" : "chat.toolCall.kind.delete";
  }

  if (actionLabels.length === 0) {
    return isRunning ? "chat.toolCall.edit.editing" : "chat.toolCall.kind.edit";
  }

  return isRunning ? "chat.toolCall.edit.editing" : "chat.toolCall.kind.edit";
}

export function renderJoinedFileChips(
  summaries: RawToolCallFileSummary[],
  options: {
    clickable?: boolean;
    onClick?: (summary: RawToolCallFileSummary) => void;
    basePath?: string;
    /** 只给文件名着色（如失败态红色）；图标与路径保持原样。 */
    fileNameClassName?: string;
  } = {},
) {
  return (
    <div className="inline-flex min-w-0 items-center">
      {summaries.map((summary, index) => (
        <span key={summary.path} className="inline-flex min-w-0 items-center">
          {index > 0 ? (
            <span className="mx-1 text-foreground-subtlest" data-summary-preserve-color>
              ,
            </span>
          ) : null}
          {renderFileChip({
            summary,
            clickable: options.clickable,
            basePath: options.basePath,
            fileNameClassName: options.fileNameClassName,
            onClick: options.onClick ? () => options.onClick?.(summary) : undefined,
          })}
        </span>
      ))}
    </div>
  );
}
