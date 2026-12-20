import { useState } from "react";
import type { ZCodePluginComponentKind } from "@zcode/shared";
import { cn } from "@/components/lib/utils.js";
import { Badge } from "@/components/ui/badge.js";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { resolveSkillOriginalDescription } from "@/lib/builtinSkillI18n.js";
import { resolveBuiltInPluginComponentDescription } from "@/settings/pluginBuiltInDescriptions.js";

/** hook 组件明细：与协议 hookDetails 的子集对齐，只在调用方提供时展示。 */
export interface PluginComponentHookDetail {
  event: string;
  matcher?: string;
  type: "command" | "process";
  command: string;
  args?: string[];
  async?: boolean;
  shell?: true | string;
  /** 协议可能下发毫秒或秒，按存在字段展示对应单位。 */
  timeoutMs?: number;
  timeout?: number;
  statusMessage?: string;
  sourcePath: string;
}

/** 详情中单个组件项：名称（mono）+ 可选描述（次行）+ 可选 hook 明细。 */
export interface PluginComponentDisplayItem {
  name: string;
  description?: string;
  hookDetail?: PluginComponentHookDetail;
}

/** 一组同类组件：类型 + 权威数量 + 可展示的名称/描述列表。 */
export interface PluginComponentDisplayGroup {
  kind: ZCodePluginComponentKind;
  /** 权威数量：优先取协议计数，缺失时取 items.length。 */
  count: number;
  items: PluginComponentDisplayItem[];
}

/** 组件分组徽标配色：复用主题里已有的 Tailwind 调色板做轻量底色，深浅主题均正确。 */
const COMPONENT_BADGE_STYLES: Record<ZCodePluginComponentKind, string> = {
  agent: "bg-violet-500/15 text-violet-500 dark:text-violet-300",
  command: "bg-sky-500/15 text-sky-600 dark:text-sky-300",
  skill: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  hook: "bg-amber-500/15 text-amber-600 dark:text-amber-300",
  mcp: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
};

const COMPONENT_LABEL_IDS: Record<ZCodePluginComponentKind, string> = {
  agent: "settings.plugins.detail.component.agent",
  command: "settings.plugins.detail.component.command",
  skill: "settings.plugins.detail.component.skill",
  hook: "settings.plugins.detail.component.hook",
  mcp: "settings.plugins.detail.component.mcp",
};

/** 组件类型徽标：分组头与详情弹窗共用同一配色/文案。 */
export function PluginComponentKindBadge({ kind }: { kind: ZCodePluginComponentKind }) {
  const { intl } = useZCodeIntl();
  return (
    <Badge
      className={cn(
        "rounded-md border-transparent px-1.5 font-medium",
        COMPONENT_BADGE_STYLES[kind],
      )}
    >
      {intl.formatMessage({ id: COMPONENT_LABEL_IDS[kind] })}
    </Badge>
  );
}

/**
 * 共享的「组件分组 + 名称—描述两行体」渲染，供 marketplace 详情视图与已安装详情弹窗共用，
 * 保证两处呈现一致。每个组件项：首行 mono 名称，次行截断描述（无描述时只显示名称）。
 * 每一项都是可点击按钮，点开共享的详情弹窗查看完整名称、完整描述与 hook 明细。
 */
export function PluginComponentGroups({
  groups,
  className,
}: {
  groups: PluginComponentDisplayGroup[];
  className?: string;
}) {
  const { intl, locale } = useZCodeIntl();
  const [selected, setSelected] = useState<{
    kind: ZCodePluginComponentKind;
    item: PluginComponentDisplayItem;
  } | null>(null);
  return (
    <>
      <div className={cn("space-y-3", className)}>
        {groups.map((group) => (
          <div key={group.kind} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <PluginComponentKindBadge kind={group.kind} />
              <span className="text-ui-xs text-foreground-subtle">
                {intl.formatMessage(
                  { id: "settings.plugins.detail.items" },
                  { count: String(group.count) },
                )}
              </span>
            </div>
            {group.items.length > 0 ? (
              <ul className="space-y-1">
                {group.items.map((item) => (
                  <li key={item.name}>
                    <button
                      type="button"
                      aria-label={intl.formatMessage(
                        { id: "settings.plugins.detail.componentDetail.open" },
                        { name: item.name },
                      )}
                      className="w-full min-w-0 rounded-md bg-surface px-2 py-1.5 text-start transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-input-border-focused"
                      onClick={() => setSelected({ kind: group.kind, item })}
                    >
                      <div className="truncate font-mono text-ui-xs text-foreground">
                        {item.name}
                      </div>
                      {item.description ? (
                        <div className="mt-0.5 line-clamp-2 text-ui-xs leading-snug text-foreground-subtle">
                          {resolveBuiltInPluginComponentDescription(item.name, group.kind, intl, locale) ??
                            item.description}
                        </div>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </div>
      <PluginComponentDetailDialog
        kind={selected?.kind ?? null}
        item={selected?.item ?? null}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      />
    </>
  );
}

/**
 * 单个组件的详情弹窗：类型徽标 + 完整名称（mono，可换行）+ 完整描述（不截断）。
 * 内建组件存在本地化描述时默认显示翻译，并提供「原文 / 翻译」切换；否则只显示原文。
 * hook 类型在调用方提供明细时额外列出 event/matcher/type/command/async/timeoutMs/sourcePath。
 */
export function PluginComponentDetailDialog({
  kind,
  item,
  open,
  onOpenChange,
}: {
  kind: ZCodePluginComponentKind | null;
  item: PluginComponentDisplayItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { intl } = useZCodeIntl();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100vh-3rem)] w-[min(560px,calc(100vw-2rem))] max-w-none overflow-y-auto"
        data-testid="plugin-component-detail-dialog"
      >
        <DialogTitle className="sr-only">
          {intl.formatMessage({ id: "settings.plugins.detail.componentDetail.title" })}
        </DialogTitle>
        {kind && item ? (
          // key 按组件重置本地状态（原文/翻译切换），换组件时不会沿用上一个的选择。
          <PluginComponentDetailBody key={`${kind}:${item.name}`} kind={kind} item={item} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PluginComponentDetailBody({
  kind,
  item,
}: {
  kind: ZCodePluginComponentKind;
  item: PluginComponentDisplayItem;
}) {
  const { intl, locale } = useZCodeIntl();
  const localized = resolveBuiltInPluginComponentDescription(item.name, kind, intl, locale);
  // 「原文」对双语内建技能收敛为纯英文，避免切到原文时中英两段同时出现。
  const original =
    kind === "skill"
      ? resolveSkillOriginalDescription(item)
      : (item.description ??
        intl.formatMessage({ id: "settings.plugins.detail.componentDetail.noDescription" }));
  const [showOriginal, setShowOriginal] = useState(false);
  const hasToggle = localized !== null && localized !== original;
  const description = hasToggle && !showOriginal ? localized : original;
  const hookDetail = item.hookDetail;

  return (
    <div className="min-w-0 space-y-4 pr-8">
      <div className="min-w-0 space-y-2">
        <PluginComponentKindBadge kind={kind} />
        <div className="break-words font-mono text-ui-base text-foreground">{item.name}</div>
      </div>

      {hasToggle ? (
        <DescriptionLanguageToggle showOriginal={showOriginal} onChange={setShowOriginal} />
      ) : null}

      <p
        className="whitespace-pre-wrap break-words text-ui-base text-foreground-subtle"
        data-testid="plugin-component-detail-description"
      >
        {description ||
          intl.formatMessage({ id: "settings.plugins.detail.componentDetail.noDescription" })}
      </p>

      {hookDetail ? (
        <dl
          className="space-y-2 border-t border-border pt-3"
          data-testid="plugin-component-hook-detail"
        >
          {/* 字段与文案和「钩子设置页」条目详情保持一致，避免同一钩子两处说法不同。 */}
          <ComponentDetailRow
            label={intl.formatMessage({ id: "settings.hooks.event" })}
            value={hookDetail.event}
          />
          <ComponentDetailRow
            label={intl.formatMessage({ id: "settings.hooks.matcher" })}
            value={
              hookDetail.matcher?.trim()
                ? hookDetail.matcher
                : intl.formatMessage({ id: "settings.hooks.matchAll" })
            }
          />
          <ComponentDetailRow
            label={intl.formatMessage({ id: "settings.hooks.type" })}
            value={intl.formatMessage({ id: `settings.hooks.type.${hookDetail.type}` })}
          />
          <ComponentDetailRow
            label={intl.formatMessage({ id: "settings.hooks.command" })}
            value={[hookDetail.command, ...(hookDetail.args ?? [])].join(" ")}
          />
          {hookDetail.shell ? (
            <ComponentDetailRow
              label={intl.formatMessage({ id: "settings.hooks.shell" })}
              value={
                hookDetail.shell === true
                  ? intl.formatMessage({ id: "settings.hooks.shellPlaceholder" })
                  : hookDetail.shell
              }
            />
          ) : null}
          {hookDetail.async ? (
            <ComponentDetailRow
              label={intl.formatMessage({ id: "settings.hooks.async" })}
              value={intl.formatMessage({ id: "settings.hooks.enabled" })}
            />
          ) : null}
          {hookDetail.timeoutMs !== undefined || hookDetail.timeout !== undefined ? (
            <ComponentDetailRow
              label={intl.formatMessage({ id: "settings.hooks.timeout" })}
              value={
                hookDetail.timeoutMs !== undefined
                  ? `${hookDetail.timeoutMs}ms`
                  : `${hookDetail.timeout}s`
              }
            />
          ) : null}
          {hookDetail.statusMessage?.trim() ? (
            <ComponentDetailRow
              label={intl.formatMessage({ id: "settings.hooks.statusMessage" })}
              value={hookDetail.statusMessage}
            />
          ) : null}
          <ComponentDetailRow
            label={intl.formatMessage({ id: "settings.hooks.sourcePath" })}
            value={hookDetail.sourcePath}
          />
        </dl>
      ) : null}
    </div>
  );
}

/**
 * 「原文 / 翻译」分段开关：两个选项收在同一个胶囊容器里，当前项实心高亮；
 * 插件组件详情与技能详情共用，保证两处切换控件外观一致。
 */
export function DescriptionLanguageToggle({
  showOriginal,
  onChange,
}: {
  showOriginal: boolean;
  onChange: (showOriginal: boolean) => void;
}) {
  const { intl } = useZCodeIntl();
  const options = [
    { id: "settings.descriptionLanguage.original", original: true },
    { id: "settings.descriptionLanguage.translated", original: false },
  ] as const;
  return (
    <div
      className="inline-flex items-center rounded-full border border-border bg-surface p-0.5"
      role="group"
      aria-label={intl.formatMessage({ id: "settings.descriptionLanguage.toggleLabel" })}
    >
      {options.map((option) => {
        const active = option.original === showOriginal;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            className={cn(
              "rounded-full px-2.5 py-0.5 text-ui-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-input-border-focused",
              active
                ? "bg-foreground text-background"
                : "text-foreground-subtle hover:text-foreground",
            )}
            onClick={() => onChange(option.original)}
          >
            {intl.formatMessage({ id: option.id })}
          </button>
        );
      })}
    </div>
  );
}

function ComponentDetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid min-w-0 grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-3">
      <dt className="text-ui-xs text-foreground-subtle">{label}</dt>
      <dd className="min-w-0 break-all font-mono text-ui-xs text-foreground">{value}</dd>
    </div>
  );
}
