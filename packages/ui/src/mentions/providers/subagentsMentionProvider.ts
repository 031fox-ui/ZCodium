import { useMemo } from "react";
import type { Locale, ZCodeProvider, AgentSummary } from "@zcode/shared";
import { useSubagents } from "@/hooks/useSubagents.js";
import { buildSubagentMentionMarkdown } from "@/mentions/mentionMarkdown.js";
import { filterMentionItemsWithOptions } from "@/mentions/mentionSearch.js";
import type { MentionCategoryResult, MentionItem } from "@/mentions/mentionTypes.js";
import { useZCodeIntl, type IntlInstance } from "@/i18n/IntlProvider.js";
import { resolveSubagentSourceLabel } from "@/lib/builtinSkillI18n.js";
import { resolveBuiltInSubagentDescription } from "@/settings/pluginBuiltInDescriptions.js";

type SubagentMentionInput = Pick<
  AgentSummary,
  "id" | "name" | "description" | "path" | "scope" | "source" | "enabled" | "modelSelection"
>;

function getSubagentSourcePriority(agent: SubagentMentionInput): number {
  if (agent.scope === "workspace") {
    return 0;
  }
  if (agent.source === "user") {
    return 1;
  }
  return 2;
}

export function mapSubagentsToMentionItemsForTest(
  agents: SubagentMentionInput[],
  intl?: IntlInstance,
  locale?: Locale,
): MentionItem[] {
  const uniqueAgentsByName = new Map<string, SubagentMentionInput>();
  for (const agent of agents) {
    if (!agent.enabled) {
      continue;
    }
    const key = agent.name.trim().toLowerCase();
    if (!key) {
      continue;
    }
    const current = uniqueAgentsByName.get(key);
    if (!current || getSubagentSourcePriority(agent) < getSubagentSourcePriority(current)) {
      uniqueAgentsByName.set(key, agent);
    }
  }

  return [...uniqueAgentsByName.values()].map((agent) => {
    const sourceLabel = resolveSubagentSourceLabel(agent.scope, agent.source, locale);
    // 内建子智能体（general-purpose / Explore / visual-judge）的描述在服务层或插件
    // Markdown frontmatter 中是英文，按名称映射到 i18n 键显示本地化描述；
    // 实际给到模型的 systemPrompt 不受影响。非内建子智能体沿用原始描述。
    const localizedDescription = intl
      ? resolveBuiltInSubagentDescription(agent.name, intl)
      : null;
    const model = agent.modelSelection
      ? `${agent.modelSelection.providerId}/${agent.modelSelection.modelId}`
      : undefined;
    return {
      id: `subagent:${agent.id}`,
      category: "subagents",
      label: agent.name,
      description: localizedDescription
        ? `${sourceLabel} · ${localizedDescription}`
        : agent.description
          ? `${sourceLabel} · ${agent.description}`
          : sourceLabel,
      value: agent.name,
      markdown: buildSubagentMentionMarkdown(agent.name),
      keywords: [
        agent.name,
        agent.description,
        agent.scope,
        agent.source,
        sourceLabel,
        model ?? "",
        agent.path,
      ],
      data: {
        path: agent.path,
        scope: agent.scope,
        source: agent.source,
        model,
      },
    } satisfies MentionItem;
  });
}

export function useSubagentsMentionProvider(
  workspacePath: string | null,
  provider: ZCodeProvider,
  query: string,
  enabled: boolean,
  emptyText: string,
  title: string,
): MentionCategoryResult {
  const { intl, locale } = useZCodeIntl();
  const { agents, loading, error } = useSubagents(workspacePath, provider);

  const allItems = useMemo(
    () => mapSubagentsToMentionItemsForTest(agents, intl, locale),
    [agents, intl, locale],
  );

  const items = useMemo(
    () =>
      filterMentionItemsWithOptions(allItems, query, {
        // Bugfix：subagent 候选通常数量很少，空 query 时也是执行入口。
        // 复用通用 mention 的 3 条预览会把第 4 个之后的 agent 藏起来，用户误以为没加载。
        requireQuery: false,
      }),
    [allItems, query],
  );

  return {
    items: enabled ? items : [],
    loading,
    error: error ? new Error(error) : null,
    emptyText,
    title,
  };
}
