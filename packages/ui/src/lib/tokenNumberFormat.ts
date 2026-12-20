export function formatCompactTokenNumber(
  locale: string,
  value: number,
  options: { maximumFractionDigits?: number } = {},
): string {
  if (!Number.isFinite(value)) {
    return "";
  }

  const maximumFractionDigits = options.maximumFractionDigits ?? 1;
  const absValue = Math.abs(value);

  // token 数值仍应走本地化 compact；中文展示万/亿，英文展示 K/M/B。
  // 之前为了修 Start Plan 的英文 long unit 误把所有 locale 都强制成 K/M/B。
  return new Intl.NumberFormat(locale || undefined, {
    notation: absValue >= 1_000 ? "compact" : "standard",
    maximumFractionDigits,
    minimumFractionDigits: 0,
  }).format(value);
}

export function formatModelContextWindowLabel(contextWindow: number, _locale = "en-US"): string {
  // 模型列表的容量 badge 是技术规格，不应随中文 locale 变成“万/亿”。
  return formatCompactTokenNumber("en-US", contextWindow);
}

const CJK_CHAR_PATTERN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/gu;

function countTokenChars(text: string): { cjk: number; other: number } {
  const cjk = text.match(CJK_CHAR_PATTERN)?.length ?? 0;
  return { cjk, other: Math.max(0, text.length - cjk) };
}

/**
 * 约计 token 数（不引入 tokenizer）：CJK 字符按 1 字 ≈ 1 token，其余按 4 字符 ≈ 1 token。
 * 只用于「≈ xx tok」这类粗略展示，不代表服务端 usage。
 */
export function estimateApproximateTokenCount(text: string | null | undefined): number {
  if (!text) {
    return 0;
  }
  const { cjk, other } = countTokenChars(text);
  return Math.round(cjk + other / 4);
}

export interface ApproximateTokenCounter {
  count(text: string | null | undefined): number;
}

/**
 * 增量估算器：流式文本只统计新追加的后缀，避免超长思考每个 chunk 都对累计全文重扫（O(n²)）。
 * 结果与 estimateApproximateTokenCount 一致；文本变短或尾部窗口对不上（替换/重试）时全量重算。
 */
export function createApproximateTokenCounter(): ApproximateTokenCounter {
  let lastText = "";
  let cjkCount = 0;
  let otherCount = 0;

  const total = () => Math.round(cjkCount + otherCount / 4);

  return {
    count(text) {
      const next = text ?? "";
      if (next === lastText) {
        return total();
      }

      // 追加判断只比较尾部小窗口，避免为了验证前缀再做一次 O(n) 比较。
      const windowStart = Math.max(0, lastText.length - 32);
      const appendOnly =
        next.length >= lastText.length &&
        next.slice(windowStart, lastText.length) === lastText.slice(windowStart);

      if (appendOnly) {
        const appended = countTokenChars(next.slice(lastText.length));
        cjkCount += appended.cjk;
        otherCount += appended.other;
      } else {
        const full = countTokenChars(next);
        cjkCount = full.cjk;
        otherCount = full.other;
      }

      lastText = next;
      return total();
    },
  };
}
