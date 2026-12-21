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

/**
 * 「≈ N tok」等精确 token 数的展示：整数按千分位分组（如 1234 → 1,234）。
 * 这些数字是本地估算或 marker 下发的整数，不显示小数；locale 缺省用运行环境默认区域。
 */
export function formatTokenCount(value: number, locale?: string): string {
  if (!Number.isFinite(value)) {
    return "";
  }
  return new Intl.NumberFormat(locale || undefined, {
    useGrouping: true,
    maximumFractionDigits: 0,
  }).format(value);
}

// 字符类权重按现代中文优化词表（GLM/Qwen）与现代 OpenAI 词表的实测比例校准：
// CJK 约 0.5–0.7 token/字，取 0.65；拉丁 ≈ 4.3 字符/token；空白段压缩；
// 数字按三位分组；标点/符号独立成 token 的比例高；emoji/星界符号约 1 token；
// 非拉丁文字（西里尔、阿拉伯等）按 0.5。只用于「≈ xx tok」，不代表服务商 usage。
// 以 0.01 token 为单位的整数累计：流式跨 chunk 求和不会因浮点顺序产生取整漂移。
const TOKEN_UNITS_PER_TOKEN = 100;
const TOKEN_UNITS = {
  base64: 75,
  cjk: 65,
  digit: 35,
  emoji: 100,
  hex: 50,
  latin: 23,
  otherLetter: 50,
  punctuation: 50,
  whitespace: 15,
} as const;

const OTHER_LETTER_PATTERN = /\p{L}/u;
// 长 base64/hex 串（哈希、图片、编码数据）按字符类累计会严重低估，一次性估算时整体识别。
const SPECIAL_RUN_PATTERN = /[A-Za-z0-9+/=]{24,}/g;

function isCjkCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x11ff) || // Hangul Jamo
    (codePoint >= 0x2e80 && codePoint <= 0x2eff) || // CJK Radicals
    (codePoint >= 0x3000 && codePoint <= 0x303f) || // CJK 标点
    (codePoint >= 0x3040 && codePoint <= 0x30ff) || // 假名
    (codePoint >= 0x3130 && codePoint <= 0x318f) || // Hangul Compatibility Jamo
    (codePoint >= 0x31f0 && codePoint <= 0x31ff) || // Katakana Extensions
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) || // CJK Extension A
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) || // CJK Unified Ideographs
    (codePoint >= 0xac00 && codePoint <= 0xd7af) || // Hangul Syllables
    (codePoint >= 0xf900 && codePoint <= 0xfaff) || // CJK Compatibility Ideographs
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) || // CJK Compatibility Forms
    (codePoint >= 0xff01 && codePoint <= 0xff60) || // Fullwidth Forms
    (codePoint >= 0xff61 && codePoint <= 0xff9f) || // Halfwidth Katakana
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) || // Fullwidth Signs
    (codePoint >= 0x20000 && codePoint <= 0x2fa1f) // CJK Extension B+
  );
}

function isWhitespaceCodePoint(codePoint: number): boolean {
  return (
    codePoint === 0x20 ||
    (codePoint >= 0x09 && codePoint <= 0x0d) ||
    codePoint === 0x00a0 ||
    codePoint === 0x1680 ||
    (codePoint >= 0x2000 && codePoint <= 0x200a) ||
    codePoint === 0x3000
  );
}

function isZeroWidthCodePoint(codePoint: number): boolean {
  return (
    codePoint === 0x180e ||
    (codePoint >= 0x200b && codePoint <= 0x200f) ||
    codePoint === 0x2060 ||
    codePoint === 0xfe0e ||
    codePoint === 0xfe0f
  );
}

function tokenUnitsForCodePoint(codePoint: number): number {
  // 空白与零宽字符先判：U+3000 同时落在 CJK 标点区间。
  if (isWhitespaceCodePoint(codePoint)) return TOKEN_UNITS.whitespace;
  if (isZeroWidthCodePoint(codePoint)) return 0;
  if (isCjkCodePoint(codePoint)) return TOKEN_UNITS.cjk;
  if (codePoint > 0xffff) return TOKEN_UNITS.emoji;
  if (codePoint < 0x20 || codePoint === 0x7f) return 0;
  if (codePoint >= 0x30 && codePoint <= 0x39) return TOKEN_UNITS.digit;
  if ((codePoint >= 0x41 && codePoint <= 0x5a) || (codePoint >= 0x61 && codePoint <= 0x7a)) {
    return TOKEN_UNITS.latin;
  }
  if (codePoint < 0x7f) return TOKEN_UNITS.punctuation;
  if (OTHER_LETTER_PATTERN.test(String.fromCodePoint(codePoint))) {
    return TOKEN_UNITS.otherLetter;
  }
  return TOKEN_UNITS.punctuation;
}

function specialRunTokenUnits(run: string): number | null {
  // 纯 hex（长哈希）约 2 字符/token；优先于 base64，避免被 base64 规则吃掉。
  if (/^[0-9A-Fa-f]+$/.test(run)) return TOKEN_UNITS.hex;
  // base64 常见约 1.3 字符/token；要求 +/= 或大小写+数字混合，避免误判长标识符。
  if (/[+/=]/.test(run)) return TOKEN_UNITS.base64;
  if (run.length >= 32 && /[A-Z]/.test(run) && /[a-z]/.test(run) && /[0-9]/.test(run)) {
    return TOKEN_UNITS.base64;
  }
  return null;
}

function countSegmentUnits(segment: string): number {
  let units = 0;
  for (const char of segment) {
    units += tokenUnitsForCodePoint(char.codePointAt(0) ?? 0);
  }
  return units;
}

/**
 * 约计 token 数（不引入 tokenizer）。一次性文本会额外识别长 base64/hex 串；
 * 这是本地概算，只用于「≈ xx tok」展示，不代表服务端 usage。
 */
export function estimateApproximateTokenCount(text: string | null | undefined): number {
  if (!text) {
    return 0;
  }
  const specialRuns: Array<{ end: number; start: number; weight: number }> = [];
  for (const match of text.matchAll(SPECIAL_RUN_PATTERN)) {
    const start = match.index ?? 0;
    const weight = specialRunTokenUnits(match[0]);
    if (weight !== null) {
      specialRuns.push({ end: start + match[0].length, start, weight });
    }
  }
  let units = 0;
  let runIndex = 0;
  let index = 0;
  while (index < text.length) {
    const run = specialRuns[runIndex];
    if (run && index >= run.start) {
      units += (run.end - run.start) * run.weight;
      index = run.end;
      runIndex += 1;
      continue;
    }
    const codePoint = text.codePointAt(index) ?? 0;
    units += tokenUnitsForCodePoint(codePoint);
    index += codePoint > 0xffff ? 2 : 1;
  }
  return Math.round(units / TOKEN_UNITS_PER_TOKEN);
}

export interface ApproximateTokenCounter {
  count(text: string | null | undefined): number;
}

/**
 * 增量估算器：流式文本只累计新追加字符的类权重，避免每个 chunk 重扫全文（O(n²)）。
 * 流式路径不做长 base64/hex 识别（跨 chunk 需要额外状态）；这类内容主要出现在
 * 工具结果，由一次性估算处理。普通文本与 estimateApproximateTokenCount 结果一致；
 * 文本变短或尾部窗口对不上（替换/重试）时全量重算。
 */
export function createApproximateTokenCounter(): ApproximateTokenCounter {
  let lastText = "";
  let units = 0;

  return {
    count(text) {
      const next = text ?? "";
      if (next === lastText) {
        return Math.round(units / TOKEN_UNITS_PER_TOKEN);
      }

      // 追加判断只比较尾部小窗口，避免为了验证前缀再做一次 O(n) 比较。
      const windowStart = Math.max(0, lastText.length - 32);
      const appendOnly =
        next.length >= lastText.length &&
        next.slice(windowStart, lastText.length) === lastText.slice(windowStart);

      if (appendOnly) {
        // 代理对可能跨 chunk：孤立代理项按 other 权重各算 0.5，合计与 emoji 的 1 一致。
        units += countSegmentUnits(next.slice(lastText.length));
      } else {
        units = countSegmentUnits(next);
      }

      lastText = next;
      return Math.round(units / TOKEN_UNITS_PER_TOKEN);
    },
  };
}
