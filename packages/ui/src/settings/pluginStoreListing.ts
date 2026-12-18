import type {
  PluginStoreModeOrder,
  ZCodeAvailablePluginSummary,
  ZCodeInstalledPluginSummary,
  ZCodePluginInfo,
  ZCodePluginMarketplaceSummary,
  ZCodePluginStoreListing,
  ZCodePluginStoreRegion,
  OAuthProviderId,
} from "@zcode/shared";
import {
  sortPluginStoreEntries,
  compareDocumentPluginPriority,
  resolvePluginStoreCategory as resolveStoreCategory,
  FALLBACK_PLUGIN_STORE_CATEGORY as FALLBACK_CATEGORY,
  formatCanonicalPluginName,
  isPublicStoreMarketplaceId,
  resolveLocalizedText,
  resolvePluginDisplayName,
  ZCODE_OFFICIAL_PLUGIN_MARKETPLACE_ID,
  BIGMODEL_PROVIDER_ID,
  ZAI_CN_PROVIDER_ID,
  ZAI_PROVIDER_ID,
} from "@zcode/shared";
import { isExtensionEngineCompatible } from "@zcode/shared/extension-host";
import { DEFAULT_MARKETPLACE_ID } from "@/settings/recommendedPlugins.js";
import { pluginSearchMatches } from "@/settings/pluginSearch.js";

export {
  formatCanonicalPluginName,
  resolveLocalizedText,
  resolvePluginDisplayName,
} from "@zcode/shared";

export { isPublicStoreMarketplaceId };
export { isTrustedImageUrl } from "@/lib/trustedImageUrl.js";

/**
 * 内置插件的展示文案本地化。
 *
 * 为什么需要这张表：官方插件通常靠 marketplace listing 的 displayName_i18n /
 * description_i18n 本地化，但 node-repl-host 刻意没有 listing（它不进市场、不对用户
 * 露出，只承载 node_repl 运行时产物）。设置页仍会把它列在“内置”分组里，此时展示
 * 链路只能回退到 plugin.json 的英文 name/description。
 *
 * 这里按完整 Plugin ID 覆盖展示文案，不改 manifest、不生成 listing，避免把一个内部
 * 宿主插件变成市场条目。波斯语（fa-IR）保持冻结，不新增翻译。
 */
const OFFICIAL_BUILTIN_PLUGIN_LOCALIZATIONS: Readonly<
  Record<string, { name?: Record<string, string>; description?: Record<string, string> }>
> = {
  "node-repl-host@zcode-plugins-official": {
    name: {
      "zh-CN": "Node REPL 宿主",
    },
    description: {
      "zh-CN":
        "为 ZCode 官方能力提供共享的 node_repl 运行时宿主。非面向用户的插件：不携带技能，也不出现在任何市场列表中；Browser Use 与 Computer Use 会启用它，并各自贡献自己的技能、文档与运行时资产。",
    },
  },
};

export function resolveBuiltinPluginLocalizedName(
  pluginId: string,
  locale: string,
): string | undefined {
  return resolveLocalizedText(
    locale,
    undefined,
    OFFICIAL_BUILTIN_PLUGIN_LOCALIZATIONS[pluginId]?.name,
  );
}

export function resolveBuiltinPluginLocalizedDescription(
  pluginId: string,
  locale: string,
): string | undefined {
  return resolveLocalizedText(
    locale,
    undefined,
    OFFICIAL_BUILTIN_PLUGIN_LOCALIZATIONS[pluginId]?.description,
  );
}

/**
 * 仅在名称唯一时允许从目录条目回退解析 listing。
 * 能力协议的旧 payload 可能没有 pluginId；同名插件并存时继续按裸名称 join
 * 会把第三方条目的品牌和图标误挂到另一个 marketplace，安全降级为 slug 更可靠。
 */
export function resolveUniquePluginListingByName(
  plugins: readonly Pick<ZCodeAvailablePluginSummary, "name" | "listing">[],
  name: string,
): ZCodePluginStoreListing | undefined {
  const normalizedName = name.trim().toLocaleLowerCase();
  let match: ZCodePluginStoreListing | undefined;
  let count = 0;
  for (const plugin of plugins) {
    if (plugin.name.trim().toLocaleLowerCase() !== normalizedName) continue;
    count += 1;
    match = plugin.listing;
  }
  return count === 1 ? match : undefined;
}

/**
 * 商店条目：把 overview 的目录条目（listing/安装态）、运行时插件信息（启用态/组件）与
 * 已安装记录（更新徽标/安装时间）按 id join 成 UI 单一视图模型。
 */
export interface StorePluginItem {
  id: string;
  name: string;
  marketplace: string;
  installed: boolean;
  /** 已卸载的内置插件（可恢复）：安装按钮走 restoreBuiltin。 */
  restorable: boolean;
  /** 内置插件（随包 seed，非市场缓存）：官方服务关闭时不做引导横幅。 */
  builtin?: boolean;
  /** 已安装但原 marketplace 已移除；仍可运行和管理，但不能更新。 */
  orphaned: boolean;
  listing?: ZCodePluginStoreListing;
  summary?: ZCodeAvailablePluginSummary;
  /** 运行时信息（仅已发现的已安装插件有）：启用态、组件、manifest 回退字段。 */
  info?: ZCodePluginInfo;
  installedMeta?: ZCodeInstalledPluginSummary;
}

/**
 * 官方 CDN 缓存条目：来自官方市场、但不是随包内置 seed。
 * 官方服务关闭时，只有这类条目需要显示“去设置打开”的引导横幅；
 * 内置插件随包落盘、不依赖官方网络，不显示。
 */
export function isOfficialCachedStoreItem(
  item: Pick<StorePluginItem, "builtin" | "marketplace">,
): boolean {
  return !item.builtin && isPublicStoreMarketplaceId(item.marketplace);
}

// 市场和右侧推荐共用按插件的忙碌判定，避免安装一个插件时禁用整个推荐列表。
export function isItemBusy(
  item: StorePluginItem,
  actions: {
    activeOperations?: ReadonlyArray<{ id: string }>;
    /** 旧版单一操作 id；没有 activeOperations 时按它回退。 */
    operationId?: string | null;
    togglingPluginId: string | null;
  },
): boolean {
  const activeOperations =
    actions.activeOperations ?? (actions.operationId ? [{ id: actions.operationId }] : []);
  return (
    activeOperations.some(
      (operation) => operation.id === `plugin:install:${item.name}@${item.marketplace}`,
    ) ||
    activeOperations.some((operation) => operation.id === `plugin:restore:${item.id}`) ||
    activeOperations.some((operation) => operation.id === `plugin:uninstall:${item.id}`) ||
    activeOperations.some((operation) => operation.id === `plugin:update:${item.id}`) ||
    activeOperations.some((operation) => operation.id === `plugin:reset-config:${item.id}`) ||
    // 保存配置也是同插件写操作；漏掉它时恢复默认、更新可在保存期间被点击。
    activeOperations.some((operation) => operation.id === `plugin:configure:${item.id}`) ||
    actions.togglingPluginId === item.id
  );
}

export function isUiPluginItem(item: StorePluginItem): boolean {
  // 已安装清单优先于目录宣传；禁用仍保留经过校验的 surface 元数据。
  if (item.info) return Boolean(item.info.uiSurfaces?.length);
  return Boolean(
    (item.installedMeta?.componentTypes ?? item.summary?.componentTypes)?.includes("ui"),
  );
}

export type PluginUpdateStatus = NonNullable<ZCodeInstalledPluginSummary["updateStatus"]>;

export function isPluginUpdatePending(
  updateStatus: PluginUpdateStatus | undefined,
): updateStatus is Exclude<PluginUpdateStatus, "none"> {
  return updateStatus === "update-available" || updateStatus === "version-changed";
}

/**
 * 目录里的这一版带扩展，且本 App 的插件 API 版本跑不了它（docs/plugins/plugin-publishing.md §3.2、§4.3）。
 * 用扩展进程加载清单时的同一个判断；范围写法不认识时也算不兼容（新版 App 可能认识）。
 * 没有扩展摘要（不带扩展，或旧 CLI 没给）时不挡，装上后由扩展进程判「版本不兼容」。
 */
export function isExtensionIncompatible(
  listing: Pick<ZCodePluginStoreListing, "extensionSummary"> | undefined,
): boolean {
  const range = listing?.extensionSummary?.engines.zcode;
  return range !== undefined && !isExtensionEngineCompatible(range);
}

/** 未安装条目要先更新 ZCode 才能装。卡片、详情页按钮与 handleInstall 共用这一个判断。 */
export function isStoreItemInstallBlocked(
  item: Pick<StorePluginItem, "installed" | "restorable" | "listing">,
): boolean {
  return !item.installed && !item.restorable && isExtensionIncompatible(item.listing);
}

/**
 * CLI 只按版本号报更新；目录最新版不兼容时 App 不提示更新（§4.3）。
 * 已装插件的 listing 来自目录最新版条目，所以这里看的是最新版的扩展摘要。
 */
export function hasInstallableUpdate(
  summary: Pick<ZCodeInstalledPluginSummary, "updateStatus" | "listing"> | undefined,
): boolean {
  return isPluginUpdatePending(summary?.updateStatus) && !isExtensionIncompatible(summary?.listing);
}

/**
 * 孤立插件可能保留删除来源前的 updateStatus；若各入口只判断该缓存状态，
 * 详情页会在菜单已禁用更新时仍显示更新按钮。更新能力必须同时满足“来源存在”和“有可装的更新”。
 */
export function canUpdatePluginItem(
  item: Pick<StorePluginItem, "installedMeta" | "orphaned"> | null | undefined,
): boolean {
  return Boolean(item && !item.orphaned && hasInstallableUpdate(item.installedMeta));
}

/**
 * 「全部更新」每轮读 store 判断是否仍需更新：updateStatus 要等 loadInto 结束才变 none，
 * 行内更新已发出但未结束时只能靠 activeOperations 识别，否则同一插件会并发两次 plugins/update。
 */
export function needsPluginUpdate(
  state: {
    installedPlugins: readonly Pick<
      ZCodeInstalledPluginSummary,
      "id" | "updateStatus" | "listing"
    >[];
    activeOperations: readonly { id: string }[];
  },
  pluginId: string,
): boolean {
  if (state.activeOperations.some((operation) => operation.id === `plugin:update:${pluginId}`)) {
    return false;
  }
  return hasInstallableUpdate(state.installedPlugins.find((plugin) => plugin.id === pluginId));
}

/**
 * 「全部更新」：逐个等待单插件更新，单个失败（含抛错）不中断后续插件。
 * guard 读 store 当前状态：批量耗时较长，期间用户可能切换 Scope 或在行内先更新了某个插件。
 * 上下文变化即中止，且不计入切换期间完成的那一个（runWorkspaceOperation 此时返回 false，但可能已落盘）。
 */
export async function updatePluginsSerially(
  pluginIds: readonly string[],
  update: (pluginId: string) => Promise<boolean>,
  guard: { isCurrent: () => boolean; needsUpdate: (pluginId: string) => boolean },
): Promise<{ succeeded: string[]; failed: string[]; aborted: boolean }> {
  const succeeded: string[] = [];
  const failed: string[] = [];
  for (const pluginId of pluginIds) {
    if (!guard.isCurrent()) return { succeeded, failed, aborted: true };
    if (!guard.needsUpdate(pluginId)) continue;
    const ok = await update(pluginId).catch(() => false);
    if (!guard.isCurrent()) return { succeeded, failed, aborted: true };
    (ok ? succeeded : failed).push(pluginId);
  }
  return { succeeded, failed, aborted: false };
}

export function resolveLocalizedList(
  locale: string,
  base: string[] | undefined,
  i18n: Record<string, string[]> | undefined,
): string[] | undefined {
  if (i18n) {
    const exact = i18n[locale];
    if (exact && exact.length > 0) return exact;
    const language = locale.split("-")[0];
    if (language) {
      const match = Object.entries(i18n).find(([key]) => key.split("-")[0] === language);
      if (match?.[1] && match[1].length > 0) return match[1];
    }
  }
  return base && base.length > 0 ? base : undefined;
}

export function formatCanonicalMarketplaceName(name: string, locale: string): string {
  return formatCanonicalPluginName(name, locale);
}

export function resolveItemDisplayName(item: StorePluginItem, locale: string): string {
  // 无 listing 的内置插件（如 node-repl-host）在详情页也只能回退到 manifest slug，
  // 先按完整 ID 查内置本地化表。
  return (
    resolveBuiltinPluginLocalizedName(item.id, locale) ?? resolvePluginDisplayName(item, locale)
  );
}

export function resolveItemDescription(item: StorePluginItem, locale: string): string | undefined {
  // 内置本地化表优先：这类插件没有 listing，manifest 只有英文描述，
  // 若先读 base 会让中文界面永远显示英文。
  const builtinDescription = resolveBuiltinPluginLocalizedDescription(item.id, locale);
  if (builtinDescription) return builtinDescription;
  const base =
    item.summary?.description ?? item.info?.description ?? item.installedMeta?.description;
  return resolveLocalizedText(locale, base, item.listing?.descriptionI18n);
}

/** 管理列表与商店复用完整 ID 关联的展示信息，避免英文 manifest 绕过本地化。 */
export function resolveManagedPluginDisplay(
  plugin: ZCodePluginInfo,
  item: StorePluginItem | undefined,
  locale: string,
): { name: string; description: string | undefined } {
  const matchingItem = item?.id === plugin.id ? item : undefined;
  // 无 listing 的内置插件（如 node-repl-host）只能回退到 manifest 英文文案，
  // 由内置本地化表按完整 ID 补上展示名与描述。
  const localizedName = resolveBuiltinPluginLocalizedName(plugin.id, locale);
  const localizedDescription = resolveBuiltinPluginLocalizedDescription(plugin.id, locale);
  return {
    name: localizedName ?? resolvePluginDisplayName(matchingItem ?? plugin, locale),
    description: matchingItem
      ? resolveItemDescription(matchingItem, locale)
      : (localizedDescription ?? plugin.description),
  };
}

/** 已知分类的 i18n 映射；未知分类原样展示。无分类 → "other" 区块（排最后）。 */
export const KNOWN_CATEGORY_LABEL_IDS: Record<string, string> = {
  "developer-tools": "settings.plugins.store.category.developerTools",
  productivity: "settings.plugins.store.category.productivity",
  utilities: "settings.plugins.store.category.utilities",
  legal: "settings.plugins.store.category.legal",
  template: "settings.plugins.store.category.template",
  finance: "settings.plugins.store.category.finance",
  other: "settings.plugins.store.category.other",
};

export {
  resolvePluginStoreCategory as resolveStoreCategory,
  FALLBACK_PLUGIN_STORE_CATEGORY as FALLBACK_CATEGORY,
  PLUGIN_STORE_CATEGORY_ORDER as KNOWN_CATEGORY_ORDER,
} from "@zcode/shared";

export interface StoreCategoryGroup {
  category: string;
  items: StorePluginItem[];
}

/** 个人分段的市场分组：marketplace 是排序键，title 是展示名。 */
export interface PersonalMarketplaceGroup {
  marketplace: string;
  title: string;
  items: StorePluginItem[];
}

const OFFICIAL_MARKETPLACE_ORDER = [
  ZCODE_OFFICIAL_PLUGIN_MARKETPLACE_ID,
  DEFAULT_MARKETPLACE_ID,
] as const;

/**
 * 市场源管理排序：官方源固定置顶；自定义源按最近刷新时间倒序，未刷新过的沉底。
 * 同一时间使用本地化名称稳定兜底，避免市场源顺序随持久化数组历史漂移。
 */
export function sortMarketplaceSources(
  marketplaces: readonly ZCodePluginMarketplaceSummary[],
  locale: string,
): ZCodePluginMarketplaceSummary[] {
  const officialRank = new Map(OFFICIAL_MARKETPLACE_ORDER.map((id, index) => [id, index]));
  return marketplaces.toSorted((left, right) => {
    const leftRank = officialRank.get(left.id);
    const rightRank = officialRank.get(right.id);
    if (leftRank !== undefined || rightRank !== undefined) {
      if (leftRank === undefined) return 1;
      if (rightRank === undefined) return -1;
      return leftRank - rightRank;
    }

    const leftAt = left.lastUpdated ?? "";
    const rightAt = right.lastUpdated ?? "";
    if (leftAt !== rightAt) return rightAt.localeCompare(leftAt);
    const byName = left.name.localeCompare(right.name, locale);
    return byName !== 0 ? byName : left.id.localeCompare(right.id, locale);
  });
}

/**
 * 个人分段市场分组排序：按 lastUpdated 倒序——最近刷新/添加的市场在最上，
 * 用户添加成功跳转过来第一眼就能看到；无 lastUpdated（官方 seed 未刷新过）的沉底，
 * 同刻或都缺失时按显示名字母序稳定兜底。ISO 时间串的字典序即时间序。
 */
export function sortPersonalMarketplaceGroups(
  groups: PersonalMarketplaceGroup[],
  marketplaces: readonly ZCodePluginMarketplaceSummary[],
  locale: string,
): PersonalMarketplaceGroup[] {
  const lastUpdatedById = new Map(
    marketplaces.flatMap((marketplace) =>
      marketplace.lastUpdated ? ([[marketplace.id, marketplace.lastUpdated]] as const) : [],
    ),
  );
  return groups.toSorted((left, right) => {
    const leftAt = lastUpdatedById.get(left.marketplace) ?? "";
    const rightAt = lastUpdatedById.get(right.marketplace) ?? "";
    // 空串字典序小于任何时间串，倒序比较自然把缺失时间沉底。
    if (leftAt !== rightAt) return rightAt.localeCompare(leftAt);
    return left.title.localeCompare(right.title, locale);
  });
}

/**
 * 把 overview 数据 join 成商店条目集合。
 * 条目宇宙 = availablePlugins ∪ restorableBuiltins ∪ 实际发现的插件包（覆盖 inline/孤儿插件）。
 */
export function buildStoreItems(input: {
  marketplaces: ZCodePluginMarketplaceSummary[];
  marketplaceAvailabilityKnown: boolean;
  availablePlugins: ZCodeAvailablePluginSummary[];
  installedPlugins: ZCodeInstalledPluginSummary[];
  plugins: ZCodePluginInfo[];
  restorableBuiltins: ZCodeAvailablePluginSummary[];
}): StorePluginItem[] {
  const infoById = new Map(input.plugins.map((plugin) => [plugin.id, plugin]));
  const metaById = new Map(input.installedPlugins.map((item) => [item.id, item]));
  const marketplaceIds = new Set(input.marketplaces.map((item) => item.id));
  const items = new Map<string, StorePluginItem>();

  for (const summary of input.availablePlugins) {
    const info = infoById.get(summary.id);
    items.set(summary.id, {
      id: summary.id,
      name: summary.name,
      marketplace: summary.marketplace,
      installed:
        info?.packageStatus === "missing" ? false : summary.installed || info !== undefined,
      restorable: false,
      builtin: summary.builtin === true,
      orphaned: false,
      ...(summary.listing ? { listing: summary.listing } : {}),
      summary,
      ...(info ? { info } : {}),
      ...(metaById.get(summary.id) ? { installedMeta: metaById.get(summary.id) } : {}),
    });
  }
  for (const summary of input.restorableBuiltins) {
    const existing = items.get(summary.id);
    if (existing) {
      // 内置卸载态同时存在于完整 Catalog 和 restorable 列表：只有没有实际
      // Marketplace ownership 时才覆盖为 restorable。若 installed/installedMeta/info
      // 已表明同名 CDN 插件归用户所有，必须保留 installed，避免详情页误显示 Restore。
      const hasMarketplaceOwnership =
        existing.installed || existing.installedMeta !== undefined || existing.info !== undefined;
      if (hasMarketplaceOwnership) continue;
      items.set(summary.id, {
        ...existing,
        installed: false,
        restorable: true,
        builtin: true,
        ...(existing.listing || summary.listing
          ? { listing: existing.listing ?? summary.listing }
          : {}),
        ...(existing.summary ? {} : { summary }),
      });
      continue;
    }
    items.set(summary.id, {
      id: summary.id,
      name: summary.name,
      marketplace: summary.marketplace,
      installed: false,
      restorable: true,
      builtin: true,
      orphaned: false,
      ...(summary.listing ? { listing: summary.listing } : {}),
      summary,
    });
  }
  // 运行时发现、但不在任何目录里的插件（inline、被移除市场的遗留安装）也要可见/可搜索。
  for (const info of input.plugins) {
    if (items.has(info.id)) continue;
    // 旧插件拆分/下架后，配置仍会生成缺包诊断；它不是可安装目录来源。
    // 保留原 plugins 给设置页诊断，但不凭此生成商店安装入口；有目录/恢复来源的条目已在上面保留。
    if (info.packageStatus === "missing") continue;
    items.set(info.id, {
      id: info.id,
      name: info.name,
      marketplace: info.marketplace,
      installed: true,
      restorable: false,
      // 运行时 source=official 即随包内置；cache/inline 不是内置 seed。
      builtin: info.source === "official",
      // 目录条目缺失不等于 Marketplace Source 已删除，overview 失败时来源状态也未知。
      // official/inline 插件不能由目录缺失推导成孤立安装。
      orphaned:
        input.marketplaceAvailabilityKnown &&
        info.source === "cache" &&
        !marketplaceIds.has(info.marketplace),
      info,
      ...(metaById.get(info.id) ? { installedMeta: metaById.get(info.id) } : {}),
    });
  }
  return [...items.values()];
}

/** 公开分段：Featured（CDN featured 名单按序）+ 分类聚合（无分类归 other，排最后）。 */
export function selectFeaturedItems(
  publicItems: StorePluginItem[],
  marketplaces: ZCodePluginMarketplaceSummary[],
): StorePluginItem[] {
  const byName = new Map<string, StorePluginItem>();
  for (const item of publicItems) {
    if (!byName.has(item.name)) byName.set(item.name, item);
  }
  const featured: StorePluginItem[] = [];
  const seen = new Set<string>();
  for (const marketplace of marketplaces) {
    if (!isPublicStoreMarketplaceId(marketplace.id)) continue;
    for (const name of marketplace.featured ?? []) {
      const item = byName.get(name);
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        featured.push(item);
      }
    }
  }
  return featured;
}

export function groupItemsByCategory(
  items: StorePluginItem[],
  locale: string,
  order?: PluginStoreModeOrder,
): StoreCategoryGroup[] {
  const groups = new Map<string, StorePluginItem[]>();
  const sorted = sortPluginStoreEntries(
    items,
    (item) => ({
      id: item.id,
      category: item.listing?.category,
      displayName: resolveItemDisplayName(item, locale),
    }),
    locale,
    order,
  );
  for (const item of sorted) {
    const category = resolveStoreCategory(item.listing?.category) ?? FALLBACK_CATEGORY;
    const group = groups.get(category) ?? [];
    group.push(item);
    groups.set(category, group);
  }
  return [...groups.entries()].map(([category, items]) => ({ category, items }));
}

export function storeItemMatches(item: StorePluginItem, keyword: string, locale: string): boolean {
  return pluginSearchMatches(
    keyword,
    [
      item.name,
      item.id,
      item.marketplace,
      resolveItemDisplayName(item, locale),
      resolveItemDescription(item, locale) ?? "",
      item.listing?.category ?? "",
      item.listing?.author ?? "",
    ],
    [item.name, item.listing?.displayName, ...Object.values(item.listing?.displayNameI18n ?? {})],
  );
}

/**
 * 已安装图标条排序：官方文档插件优先，其余内置/inline 按名称稳定排序；
 * 市场安装插件随后按安装时间倒序，同一时间再按名称排序。
 */
export function sortInstalledStripItems(
  items: StorePluginItem[],
  locale: string,
): StorePluginItem[] {
  return items.toSorted((left, right) => {
    const documentPriority = compareDocumentPluginPriority(left.id, right.id);
    if (documentPriority !== 0) return documentPriority;

    const leftIsBuiltin = Boolean(left.info && left.info.source !== "cache");
    const rightIsBuiltin = Boolean(right.info && right.info.source !== "cache");
    if (leftIsBuiltin !== rightIsBuiltin) return leftIsBuiltin ? -1 : 1;

    const compareByName = () =>
      resolveItemDisplayName(left, locale).localeCompare(
        resolveItemDisplayName(right, locale),
        locale,
      );
    if (leftIsBuiltin) return compareByName();

    const leftAt = left.installedMeta?.installedAt ?? "";
    const rightAt = right.installedMeta?.installedAt ?? "";
    if (leftAt !== rightAt) return rightAt.localeCompare(leftAt);
    return compareByName();
  });
}

/** 商店分段：公开（官方）/ 社区（社区发布）/ 个人（自定义市场源）。 */
export type PluginStoreSegment = "public" | "community" | "personal";

/**
 * 按条目来源与发布方类型解析所属分段。非官方市场的条目归个人；
 * 官方市场里 publisherType 为 community 的归社区，其余归公开。
 */
export function resolvePluginStoreSegment(item: StorePluginItem): PluginStoreSegment {
  if (!isPublicStoreMarketplaceId(item.marketplace)) return "personal";
  return item.listing?.publisherType === "community" ? "community" : "public";
}

/**
 * 插件商店的登录区域（docs/plugin-marketplace-ui-ux.md「按登录区域定向展示」）。
 * - `cn` / `global`：已知区域，按条目 regions 过滤。
 * - `none`：确认未登录或其他渠道，不过滤。
 * - `unknown`：登录信息读取中或读取失败，隐藏带 regions 的条目。
 */
export type PluginLoginRegion = ZCodePluginStoreRegion | "none" | "unknown";

/**
 * 从 useOAuth 的读取状态派生商店区域。`zai` 是海外入口；`zai_cn` 是国内入口，旧渠道 `bigmodel` 也算国内。
 *
 * Bug 根因：activeProvider 初值是 null，读回前和读取失败时也是 null；早期实现把这些 null 都当成
 * 未登录不过滤，首屏和读取失败时定向插件会闪出，营销跳转也可能打开被隐藏插件的详情。
 * 修法：读取中或读取失败返回 unknown，只有读取成功且为 null 才算确认未登录（none）。
 */
export function resolvePluginLoginRegion(input: {
  activeProvider: OAuthProviderId | null;
  loading: boolean;
  readFailed: boolean;
}): PluginLoginRegion {
  if (input.loading || input.readFailed) return "unknown";
  if (input.activeProvider === ZAI_PROVIDER_ID) return "global";
  if (input.activeProvider === ZAI_CN_PROVIDER_ID || input.activeProvider === BIGMODEL_PROVIDER_ID)
    return "cn";
  return "none";
}

/**
 * 商店浏览列表是否显示该条目。已安装的插件（installed 或有运行时 info）始终显示，避免已装插件从商店里消失；
 * 条目没声明 regions 时都显示；区域为 none 时不过滤；区域未知时不能断定条目属于本区域，隐藏带 regions 的条目。
 */
export function isPluginVisibleForLoginRegion(
  item: Pick<StorePluginItem, "installed" | "info" | "listing">,
  region: PluginLoginRegion,
): boolean {
  if (item.installed || item.info) return true;
  const regions = item.listing?.regions;
  if (!regions || region === "none") return true;
  return region !== "unknown" && regions.includes(region);
}
