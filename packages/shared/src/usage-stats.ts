/* eslint-disable max-lines -- Usage、Entitlement 与 Reset 的跨进程协议需要共享同一组 Account Access 字段和运行时 schema，暂时集中维护。 */
import { z } from "zod";

// 额度类型拆在 usage-quota.ts，见该文件头部说明；这里 re-export 保持既有 import 路径不变。
export * from "./usage-quota.js";
// 外部 API Key Provider 余额类型独立于官方套餐额度，见 provider-balance.ts 头部说明。
export * from "./provider-balance.js";
import type { UsageMcpQuotaSnapshot, UsageQuotaSnapshot } from "./usage-quota.js";
import type { ZCodeAccountAccess, ZCodeProviderAccountAccess } from "./zcode-protocol/index.js";

export const ESTIMATED_TOKEN_CHAR_DIVISOR = 3;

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

/** 思考块 token 的事实来源；provider 显示 `=`，derived 显示 `≈`。 */
export interface ReasoningTokenInfo {
  source: "provider" | "derived";
  tokens: number;
}

const nonNegativeInteger = (value: number | null | undefined): number | undefined => {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return undefined;
  }
  const integer = Math.round(value);
  return integer >= 0 ? integer : undefined;
};

/**
 * 解析思考块 token 事实：
 * 1. provider 已上报正数 reasoning token → 真实值；
 * 2. 否则用本步输出 token 减去非思考文本估算 → 派生值；
 * 3. 都不可用或无剩余（≤ 0）→ 返回 undefined，由 UI 回退到思考文本估算。
 * 0 与缺失同等视为“未上报”：思考行存在说明模型确有思考文本。
 */
export function resolveReasoningTokenInfo(input: {
  reasoningTokens?: number | null;
  outputTokens?: number | null;
  nonReasoningText?: string | null;
}): ReasoningTokenInfo | undefined {
  const reasoningTokens = nonNegativeInteger(input.reasoningTokens);
  if (reasoningTokens !== undefined && reasoningTokens > 0) {
    return { tokens: reasoningTokens, source: "provider" };
  }

  const outputTokens = nonNegativeInteger(input.outputTokens);
  if (outputTokens === undefined || outputTokens <= 0) {
    return undefined;
  }
  const nonReasoningTokens = estimateApproximateTokenCount(input.nonReasoningText ?? "");
  const derived = outputTokens - nonReasoningTokens;
  return derived > 0 ? { tokens: derived, source: "derived" } : undefined;
}

export type UsageStatsRange = "all" | "7d" | "30d";
export type CodingPlanUsageRange = "today" | "7d" | "30d" | "custom";
export type CodingPlanUsageGranularity = "hour" | "day";
export type CodingPlanUsageDetailMetric = "credits" | "usage";
export type CodingPlanUsageDetailSubject = "model" | "tool";

export interface UsageStatsRequest {
  range: UsageStatsRange;
  /** 使用统计数据源。App Usage 显式使用本地 session 聚合,Coding Plan 显式使用 monitor 接口。 */
  dataSource?: "local" | "monitor";
  /** 设置页可传入用户当前选中的 Z.AI / BigModel 来源，避免两边都配置时只隐式读取第一家。 */
  preferredProviderId?: string;
  /** Registry 静态访问类别，或调用边界已解析的动态账号访问上下文。 */
  accountAccess?: ZCodeProviderAccountAccess | ZCodeAccountAccess;
  /** 指定来源的场景必须命中 preferredProviderId,否则不允许回退到其它 provider 或本地聚合。 */
  requirePreferredProvider?: boolean;
  /** 是否允许 host 环境变量覆盖 provider key。默认允许,显式 provider 场景可关闭。 */
  allowEnvApiKey?: boolean;
  /**
   * 统计按调用端时区归桶。
   * UI 默认传入浏览器当前时区；缺省时 host 侧回退到系统时区。
   */
  timeZone?: string;
}

export interface CodingPlanUsageRequest {
  range: CodingPlanUsageRange;
  /** 自定义日期范围。仅 range=custom 时生效，按调用端自然日解释，最大 30 天。 */
  customStartDate?: string | null;
  customEndDate?: string | null;
  preferredProviderId: string;
  /** Registry 静态访问类别，或本次 Team 查询绑定的动态账号访问上下文。 */
  accountAccess: ZCodeProviderAccountAccess | ZCodeAccountAccess;
  timeZone?: string;
}

/** Highspeed 只读取普通 Pro/Max decode TPS，不触发完整 Coding Plan 用量聚合。 */
export interface CodingPlanRegularTpsRequest {
  preferredProviderId: string;
  /**
   * Registry 静态访问类别，或调用边界已解析的动态账号访问上下文。
   *
   * Bug 原因：此前该请求只带 organizationId/projectId，请求期鉴权靠 host 自行按 provider
   * 猜测账号。Provider 重构后 Coding Plan 授权统一由 accountAccess 解析（Team scope 也内含
   * 其中），缺失时 resolveAuthorization 必定返回 null，节省时间会静默不展示。
   */
  accountAccess: ZCodeProviderAccountAccess | ZCodeAccountAccess;
  timeZone?: string;
}

export interface UsageEntitlementRequest {
  /** 购买或领取完成后，使对应 Start Plan balance 短期缓存失效。 */
  invalidateBalanceCache?: boolean;
  /** 兼容旧调用方的提示；Coding Plan 权益必须查询订阅并返回摘要，不再允许仅用额度推断权益。 */
  includeSubscription?: boolean;
  /** 聊天输入区可传入当前选中的内置供应商,确保 BigModel/Z.AI 用量跟随模型选择。 */
  preferredProviderId?: string;
  /** 指定 Account Provider 的静态访问类别，或调用边界已解析的动态账号访问上下文。 */
  accountAccess?: ZCodeProviderAccountAccess | ZCodeAccountAccess;
  /** 当前模型已明确选中该内置供应商时，即使供应商列表里被隐藏也允许读取其 key。 */
  allowDisabledPreferredProvider?: boolean;
  /** 指定来源的场景必须命中 preferredProviderId,否则不允许回退到其它 provider。 */
  requirePreferredProvider?: boolean;
  /** 是否允许 host 环境变量覆盖 provider key。默认允许,显式 provider 场景可关闭。 */
  allowEnvApiKey?: boolean;
}

export interface UsageEntitlementSnapshot {
  generatedAt: number;
  /** 当前额度响应的服务端时间（毫秒）；与本地快照生成时间 generatedAt 分离。 */
  serverTime?: number;
  authenticated: boolean;
  unavailableReason?: "not_authenticated" | "not_configured" | "no_plan" | "unavailable";
  /** 无可用 Start Plan 时，保留明确过期原因用于展示。 */
  startPlanExpired?: boolean;
  /** 团队订阅明确失效的原因，仅与 no_plan 一起返回。 */
  teamPlanUnavailableReason?: "expired" | "unassigned";
  /** 当前 entitlement 查询对应的个人 / 团队上下文，用于设置页连接方式主判定。 */
  context?: UsageEntitlementContext | null;
  /** 当前用于查询 quota 的模型供应商信息。 */
  provider: UsageEntitlementProviderInfo | null;
  remaining: UsageEntitlementRemaining | null;
  subscription: UsageEntitlementSubscription | null;
  quota: UsageQuotaSnapshot | null;
  /**
   * ZCode 官方 Server MCP 的调用额度（`/api/v1/mcp/usage`）。
   * 与 quota 同一份快照下发，是为了继承 entitlement 已有的缓存 / in-flight 合并 / TTL 策略；
   * 拉取失败、未开通 Coding Plan、或该额度不属于本次查询的连接时一律为 null（可选数据面）。
   */
  mcpQuota?: UsageMcpQuotaSnapshot | null;
}

export interface UsageEntitlementContext {
  scope: "personal" | "team";
  organizationId?: string | null;
  projectId?: string | null;
  displayName?: string | null;
  productId?: string | null;
}

export type PlanIdentityStatus = "coding_plan" | "start_plan" | "no_plan" | "unknown";

export interface PlanIdentitySnapshot {
  generatedAt: number;
  planStatus: PlanIdentityStatus;
  planProductId: string;
}

export interface UsageEntitlementRemaining {
  count: number;
  isShow: boolean;
  percentage?: number;
  nextResetTime?: number | null;
}

export interface UsageEntitlementProviderInfo {
  id: string;
  name: string;
}

export interface UsageEntitlementSubscription {
  identityType: "email" | "phoneNumber" | "unknown";
  identityMasked: string | null;
  details: UsageEntitlementSubscriptionDetail[];
}

export interface UsageEntitlementSubscriptionDetail {
  productId: string;
  productName: string;
  purchaseTime: string | null;
  beginTime: string | null;
  billingCycle?: string | null;
  renewTime?: string | null;
  expireTime: string | null;
  /** Start Plan balance 套餐下的权益生效时间；其他订阅类型可不提供。 */
  entitlements?: Array<{
    entitlementId: string;
    /** 服务端 entitlement show_name，用于待生效提示。 */
    showName?: string | null;
    effectiveTime: string | null;
  }>;
}

export interface UsageStatsSnapshot {
  range: UsageStatsRange;
  generatedAt: number;
  timeZone: string;
  estimatedTokenCharDivisor: number;
  summary: UsageStatsSummary;
  /** 按日期连续补齐后的日序列，空白日期会补 0，供趋势图直接使用。 */
  daily: UsageStatsDaySummary[];
  heatmap: UsageStatsHeatmap;
  models: UsageStatsModelUsage[];
  /**
   * 数据来源标识：用于 UI 识别供应商 monitor 接口或本地 session 聚合数据。
   * App Usage 显式读取本地 session 聚合；Coding Plan 显式读取当前 provider monitor。
   */
  source?: "bigmodel-monitor" | "local";
  /** 远端用量来源供应商，用于 UI 展示 BigModel / Z.AI 等来源。 */
  sourceProvider?: UsageEntitlementProviderInfo | null;
  /** 工具调用维度（仅 BigModel tool-usage 接口可用，本地聚合不填）。 */
  tools?: UsageStatsToolUsage[];
}

// ── App Usage（agent 数据库真实统计）────────────────────────────────
export const APP_USAGE_RANGES = ["all", "7d", "30d"] as const;
export type AppUsageRange = (typeof APP_USAGE_RANGES)[number];

export const appUsageFavoriteModelSchema = z.object({
  modelId: z.string().nullable(),
  totalTokens: z.number(),
  share: z.number(),
});

export const appUsageSummarySchema = z.object({
  totalTokens: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  reasoningTokens: z.number(),
  cacheCreationTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheHitRate: z.number(),
  totalSessions: z.number(),
  totalTurns: z.number(),
  toolCallCount: z.number(),
  toolErrorRate: z.number(),
  modelErrorRate: z.number(),
  avgTimeToFirstTokenMs: z.number().nullable(),
  avgTurnDurationMs: z.number().nullable(),
  activeDays: z.number(),
  currentStreakDays: z.number(),
  longestSessionMs: z.number(),
  longestStreakDays: z.number(),
  peakDayTokens: z.number(),
  favoriteModel: appUsageFavoriteModelSchema.nullable(),
});

export const appUsageHeatmapCellSchema = z.object({
  date: z.string(),
  level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  totalTokens: z.number(),
  turnCount: z.number(),
  toolCallCount: z.number(),
});

export const appUsageHeatmapWeekSchema = z.object({
  weekIndex: z.number(),
  days: z.array(appUsageHeatmapCellSchema.nullable()),
});

export const appUsageHeatmapSchema = z.object({
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  maxTokens: z.number(),
  weeks: z.array(appUsageHeatmapWeekSchema),
});

export const appUsageDailyModelItemSchema = z.object({
  modelId: z.string().nullable(),
  totalTokens: z.number(),
});

export const appUsageDailyModelUsageSchema = z.object({
  date: z.string(),
  models: z.array(appUsageDailyModelItemSchema),
});

export const appUsageModelUsageSchema = z.object({
  modelId: z.string().nullable(),
  totalTokens: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  requestCount: z.number(),
  share: z.number(),
});

export const appUsageToolUsageSchema = z.object({
  toolName: z.string(),
  callCount: z.number(),
  errorCount: z.number(),
  errorRate: z.number(),
  avgDurationMs: z.number().nullable(),
});

export const appUsageSnapshotSchema = z.object({
  range: z.enum(APP_USAGE_RANGES),
  generatedAt: z.number(),
  timeZone: z.string(),
  source: z.literal("agent-db"),
  summary: appUsageSummarySchema,
  heatmap: appUsageHeatmapSchema,
  dailyModelUsage: z.array(appUsageDailyModelUsageSchema),
  models: z.array(appUsageModelUsageSchema),
  tools: z.array(appUsageToolUsageSchema),
});

export type AppUsageSummary = z.infer<typeof appUsageSummarySchema>;
export type AppUsageHeatmapCell = z.infer<typeof appUsageHeatmapCellSchema>;
export type AppUsageHeatmapWeek = z.infer<typeof appUsageHeatmapWeekSchema>;
export type AppUsageHeatmap = z.infer<typeof appUsageHeatmapSchema>;
export type AppUsageDailyModelItem = z.infer<typeof appUsageDailyModelItemSchema>;
export type AppUsageDailyModelUsage = z.infer<typeof appUsageDailyModelUsageSchema>;
export type AppUsageModelUsage = z.infer<typeof appUsageModelUsageSchema>;
export type AppUsageToolUsage = z.infer<typeof appUsageToolUsageSchema>;
export type AppUsageFavoriteModel = z.infer<typeof appUsageFavoriteModelSchema>;
export type AppUsageSnapshot = z.infer<typeof appUsageSnapshotSchema>;

export interface AppUsageRequest {
  range: AppUsageRange;
  timeZone?: string;
}

export interface CodingPlanUsageSnapshot {
  range: CodingPlanUsageRange;
  rangeStartDate: string;
  rangeEndDate: string;
  generatedAt: number;
  sourceProvider: UsageEntitlementProviderInfo;
  quota: UsageQuotaSnapshot | null;
  activity: CodingPlanActivitySnapshot;
  detail: CodingPlanUsageDetailSnapshot;
  modelUsage: CodingPlanModelUsageSnapshot;
  toolUsage: CodingPlanToolUsageSnapshot;
  health: CodingPlanHealthSnapshot;
}

export interface CodingPlanActivitySnapshot {
  summary: CodingPlanActivitySummary;
  heatmap: AppUsageHeatmap;
}

export interface CodingPlanActivitySummary {
  totalTokens: number;
  peakDailyTokens: number;
  peakDailyTokensDate: string | null;
  totalUsageDurationMs: number;
  currentStreakDays: number;
  longestStreakDays: number;
  favoriteModelName: string | null;
}

export interface CodingPlanUsageDetailSnapshot {
  model: CodingPlanUsageDetailSummary;
  tool: CodingPlanUsageDetailSummary;
}

export interface CodingPlanUsageDetailSummary {
  cacheHitRate: number | null;
  cacheHitRateTrend: number | null;
  totalCredits: number;
  totalCreditsTrend: number | null;
  averageDailyCredits: number;
  averageDailyCreditsTrend: number | null;
}

export interface CodingPlanModelUsageSnapshot {
  xTime: string[];
  granularity: CodingPlanUsageGranularity;
  totalModelCallCount: number;
  totalTokensUsage: number;
  modelDataList: CodingPlanModelData[];
  modelSummaryList: CodingPlanModelSummary[];
}

export interface CodingPlanModelData {
  modelName: string;
  sortOrder: number;
  tokensUsage: number[];
  creditsUsage?: number[];
  cachedInputTokensUsage?: number[];
  uncachedInputTokensUsage?: number[];
  outputTokensUsage?: number[];
  cachedInputCreditsUsage?: number[];
  uncachedInputCreditsUsage?: number[];
  outputCreditsUsage?: number[];
  totalTokens: number;
  totalCredits?: number;
}

export interface CodingPlanModelSummary {
  modelName: string;
  totalTokens: number;
  totalCredits?: number;
  sortOrder: number;
}

export interface CodingPlanToolUsageSnapshot {
  xTime: string[];
  granularity: CodingPlanUsageGranularity;
  toolDataList: CodingPlanToolData[];
  toolSummaryList: CodingPlanToolSummary[];
}

export interface CodingPlanToolData {
  toolCode: string;
  toolName: string;
  sortOrder: number;
  usageCount: number[];
  creditsUsage?: number[];
  totalUsageCount: number;
  totalCredits?: number;
}

export interface CodingPlanToolSummary {
  toolCode: string;
  toolName: string;
  totalUsageCount: number;
  totalCredits?: number;
  sortOrder: number;
}

export interface CodingPlanHealthSnapshot {
  xTime: string[];
  proMaxDecodeSpeed: number[];
  liteDecodeSpeed: number[];
}

export interface UsageStatsToolUsage {
  /** 工具内部代号：search-prime / web-reader / zread / search-mcp 等。 */
  toolCode: string;
  /** 用于展示的人类可读名称。 */
  displayName: string;
  totalCalls: number;
  /** 与 daily 同长度的按天调用次数，便于绘制趋势。 */
  dailyCalls: number[];
}

export interface UsageStatsSummary {
  totalSessions: number;
  totalMessages: number;
  totalCharacters: number;
  totalEstimatedTokens: number;
  activeDays: number;
  mostActiveDay: UsageStatsDaySummary | null;
  favoriteModel: UsageStatsFavoriteModel | null;
  longestSessionMs: number;
  longestStreakDays: number;
  currentStreakDays: number;
  firstActivityDate: string | null;
  lastActivityDate: string | null;
  peakHour: UsageStatsPeakHour | null;
}

export interface UsageStatsPeakHour {
  hour: number;
  totalEstimatedTokens: number;
  messageCount: number;
}

export interface UsageStatsFavoriteModel {
  modelId: string | null;
  totalCharacters: number;
  totalEstimatedTokens: number;
  share: number;
}

export interface UsageStatsDaySummary {
  date: string;
  label: string;
  totalCharacters: number;
  totalEstimatedTokens: number;
  sessionCount: number;
  messageCount: number;
  activityScore: number;
}

export interface UsageStatsHeatmap {
  startDate: string | null;
  endDate: string | null;
  maxActivityScore: number;
  weeks: UsageStatsHeatmapWeek[];
  monthLabels: UsageStatsHeatmapMonthLabel[];
}

export interface UsageStatsHeatmapWeek {
  weekIndex: number;
  days: Array<UsageStatsHeatmapCell | null>;
}

export interface UsageStatsHeatmapMonthLabel {
  weekIndex: number;
  date: string;
}

export interface UsageStatsHeatmapCell {
  date: string;
  level: 0 | 1 | 2 | 3 | 4;
  totalCharacters: number;
  totalEstimatedTokens: number;
  sessionCount: number;
  messageCount: number;
  activityScore: number;
}

export interface UsageStatsModelUsage {
  modelId: string | null;
  totalCharacters: number;
  totalEstimatedTokens: number;
  inputCharacters: number;
  inputEstimatedTokens: number;
  outputCharacters: number;
  outputEstimatedTokens: number;
  sessionCount: number;
  messageCount: number;
  share: number;
}
