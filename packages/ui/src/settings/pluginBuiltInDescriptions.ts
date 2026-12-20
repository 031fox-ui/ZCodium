import type { IntlInstance } from "@/i18n/IntlProvider.js";
import type { Locale, ZCodePluginComponentKind } from "@zcode/shared";
import {
  BUILT_IN_SKILL_DESCRIPTION_KEYS,
  DESIGN_SKILL_DESCRIPTION_ZH,
} from "@/lib/builtinSkillI18n.js";

/**
 * 内建命令名称 → i18n 键。
 * 内建命令的描述来自 CLI 协议目录（BUILTIN_ZCODE_SLASH_COMMAND_HELP_ENTRIES 的英文 summary）
 * 或插件命令 Markdown frontmatter（英文原文），按名称映射到 i18n 键。
 * 覆盖协议内建命令（goal/workflow/compact/init）与插件随产品分发的命令（android-dev/ios-dev/restore-legacy-sessions）。
 */
export const BUILT_IN_COMMAND_DESCRIPTION_KEYS: Record<string, string> = {
  goal: "chat.slash.builtIn.command.goal.description",
  workflow: "chat.slash.builtIn.command.workflow.description",
  compact: "chat.slash.builtIn.command.compact.description",
  init: "chat.slash.builtIn.command.init.description",
  "restore-legacy-sessions":
    "settings.plugins.builtIn.command.restoreLegacySessions.description",
  "android-dev": "settings.plugins.builtIn.command.androidDev.description",
  "ios-dev": "settings.plugins.builtIn.command.iosDev.description",
};

/**
 * 按命令名解析内建命令的本地化描述。非内建命令返回 null，由调用方沿用原始描述。
 */
export function resolveBuiltInCommandDescription(
  name: string,
  intl: IntlInstance,
): string | null {
  const key = BUILT_IN_COMMAND_DESCRIPTION_KEYS[name];
  if (key) {
    return intl.formatMessage({ id: key });
  }
  return null;
}

/**
 * 按子智能体名称解析内建子智能体的本地化描述。
 * 覆盖 general-purpose / Explore（服务层硬编码英文）。非内建子智能体返回 null。
 * 实际给到模型的 systemPrompt 不受影响。
 *
 * 注意：官方 4.2 起文档插件不再提供 visual-judge 子代理，审计版已同步移除，
 * 因此不再映射 visual-judge 描述。
 */
export function resolveBuiltInSubagentDescription(
  agentName: string,
  intl: IntlInstance,
): string | null {
  if (agentName === "general-purpose") {
    return intl.formatMessage({
      id: "settings.subagents.builtIn.generalPurpose.description",
    });
  }
  if (agentName === "Explore") {
    return intl.formatMessage({
      id: "settings.subagents.builtIn.explore.description",
    });
  }
  return null;
}

/**
 * 插件详情页的组件描述映射：内建插件随产品分发的技能、命令、子智能体，
 * 其描述来自英文 SKILL.md / Markdown frontmatter，设置页插件详情直接原样展示。
 * 按名称 + 类型映射到 i18n 键显示本地化描述；实际给到模型的提示词不受影响。
 * 非内建组件沿用原始描述，由插件作者维护，不在此翻译。
 *
 * 设计插件 design-resources 的技能不在 i18n 键表里，走 DESIGN_SKILL_DESCRIPTION_ZH 的
 * 独立中文映射（仅 zh-CN；en-US/fa-IR 显示原始英文描述）。
 *
 * 插件子智能体的 name 格式为「插件名:子智能体名」，按后缀匹配内建映射。
 */
export function resolveBuiltInPluginComponentDescription(
  name: string,
  kind: ZCodePluginComponentKind,
  intl: IntlInstance,
  locale?: Locale,
): string | null {
  if (kind === "skill") {
    const key = BUILT_IN_SKILL_DESCRIPTION_KEYS[name];
    if (key) {
      return intl.formatMessage({ id: key });
    }
    if (locale === "zh-CN") {
      return DESIGN_SKILL_DESCRIPTION_ZH[name] ?? null;
    }
  }
  if (kind === "agent") {
    return resolveBuiltInSubagentDescription(name, intl);
  }
  if (kind === "command") {
    return resolveBuiltInCommandDescription(name, intl);
  }
  return null;
}
