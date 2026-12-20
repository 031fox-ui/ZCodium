import type { AgentScope, Locale, SkillScope } from "@zcode/shared";
import type { IntlInstance } from "@/i18n/IntlProvider.js";

interface SkillDisplayCandidate {
  name: string;
  description: string;
  path: string;
  scope: SkillScope;
  pluginName?: string;
}

const OFFICIAL_BUILTIN_PLUGIN_NAMES = new Set([
  "android-emulator",
  "browser",
  "browser-use",
  "document-skills",
  "documents",
  "design",
  "pdf",
  "presentations",
  "spreadsheets",
  "ios-simulator",
  "skill-creator",
  "plugin-creator",
  "superpowers",
  "zcode-cua",
  "zcode-guide",
]);

const OFFICIAL_PLUGIN_PATH_MARKERS = [
  "/zcode-plugins-official/",
  "\\zcode-plugins-official\\",
  "/android-emulator-plugin/",
  "/browser-use-plugin/",
  "/document-skills-plugin/",
  "/documents-plugin/",
  "/design-plugin/",
  "/pdf-plugin/",
  "/presentations-plugin/",
  "/spreadsheets-plugin/",
  "/ios-simulator-plugin/",
  "/skill-creator-plugin/",
  "/plugin-creator-plugin/",
  "/superpowers-plugin/",
  "/zcode-cua-plugin/",
  "/zcode-guide-plugin/",
];

/**
 * 内建技能名称 → i18n 键。
 * 这是内建技能本地化描述的唯一来源：设置「技能」分区、插件详情页与 `$`/`/` 面板
 * 都通过它解析，避免多处维护同一映射产生分叉。覆盖官方插件随产品分发的全部内建技能
 * （办公、浏览器/电脑控制、可视化、开发工作流、诊断指南等）。
 *
 * AGENTS.md i18n 约束：不再维护波斯语（fa-IR）翻译。新增技能只需同步 en-US.ts 与
 * zh-CN.ts 两份 locale；fa-IR 下缺失的键由 resolveSkillDisplayDescription 回退到
 * skill.description（英文原文）。
 */
export const BUILT_IN_SKILL_DESCRIPTION_KEYS: Record<string, string> = {
  "android-dev": "settings.skills.builtIn.androidDev.description",
  brainstorming: "settings.skills.builtIn.brainstorming.description",
  "control-browser": "settings.skills.builtIn.controlBrowser.description",
  "computer-use": "settings.skills.builtIn.computerUse.description",
  "dispatching-parallel-agents":
    "settings.skills.builtIn.dispatchingParallelAgents.description",
  "diagnosing-commands": "settings.skills.builtIn.diagnosingCommands.description",
  "diagnosing-hooks": "settings.skills.builtIn.diagnosingHooks.description",
  "diagnosing-mcp": "settings.skills.builtIn.diagnosingMcp.description",
  "diagnosing-plugins": "settings.skills.builtIn.diagnosingPlugins.description",
  "diagnosing-skills": "settings.skills.builtIn.diagnosingSkills.description",
  "dynamic-workflows": "settings.skills.builtIn.dynamicWorkflows.description",
  docx: "settings.skills.builtIn.docx.description",
  "docx-viewer": "settings.skills.builtIn.docxViewer.description",
  design: "settings.skills.builtIn.design.description",
  "executing-plans": "settings.skills.builtIn.executingPlans.description",
  "finishing-a-development-branch":
    "settings.skills.builtIn.finishingADevelopmentBranch.description",
  "ios-dev": "settings.skills.builtIn.iosDev.description",
  pdf: "settings.skills.builtIn.pdf.description",
  "pdf-viewer": "settings.skills.builtIn.pdfViewer.description",
  pptx: "settings.skills.builtIn.pptx.description",
  "pptx-viewer": "settings.skills.builtIn.pptxViewer.description",
  "receiving-code-review": "settings.skills.builtIn.receivingCodeReview.description",
  "requesting-code-review": "settings.skills.builtIn.requestingCodeReview.description",
  "plugin-creator": "settings.skills.builtIn.pluginCreator.description",
  "restore-legacy-sessions": "settings.skills.builtIn.restoreLegacySessions.description",
  "skill-creator": "settings.skills.builtIn.skillCreator.description",
  "subagent-driven-development":
    "settings.skills.builtIn.subagentDrivenDevelopment.description",
  "systematic-debugging": "settings.skills.builtIn.systematicDebugging.description",
  "test-driven-development": "settings.skills.builtIn.testDrivenDevelopment.description",
  "using-git-worktrees": "settings.skills.builtIn.usingGitWorktrees.description",
  "using-superpowers": "settings.skills.builtIn.usingSuperpowers.description",
  "verification-before-completion":
    "settings.skills.builtIn.verificationBeforeCompletion.description",
  visualize: "settings.skills.builtIn.visualize.description",
  "web-gui-tester": "settings.skills.builtIn.webGuiTester.description",
  "writing-plans": "settings.skills.builtIn.writingPlans.description",
  "writing-skills": "settings.skills.builtIn.writingSkills.description",
  "zcode-configuration-guide":
    "settings.skills.builtIn.zcodeConfigurationGuide.description",
  xlsx: "settings.skills.builtIn.xlsx.description",
  "xlsx-viewer": "settings.skills.builtIn.xlsxViewer.description",
};

export function resolveSkillSourceLabel(scope: SkillScope, locale?: Locale): string {
  if (locale === "zh-CN") {
    if (scope === "workspace") return "工作区";
    if (scope === "plugin") return "插件";
    return "用户";
  }
  if (locale === "fa-IR") {
    if (scope === "workspace") return "فضای کاری";
    if (scope === "plugin") return "افزونه";
    return "کاربر";
  }
  if (scope === "workspace") return "Workspace";
  if (scope === "plugin") return "Plugin";
  return "User";
}

/**
 * 子智能体来源标签的本地化。
 * 与技能来源标签相比多一个 built-in（服务层硬编码的内建子智能体）。
 */
export function resolveSubagentSourceLabel(
  scope: AgentScope,
  source: "built-in" | "plugin" | "user" | undefined,
  locale?: Locale,
): string {
  if (locale === "zh-CN") {
    if (scope === "workspace") return "工作区";
    if (source === "plugin") return "插件";
    if (source === "built-in") return "内建";
    return "用户";
  }
  if (locale === "fa-IR") {
    if (scope === "workspace") return "فضای کاری";
    if (source === "plugin") return "افزونه";
    if (source === "built-in") return "ساخته‌شده";
    return "کاربر";
  }
  if (scope === "workspace") return "Workspace";
  if (source === "plugin") return "Plugin";
  if (source === "built-in") return "Built-in";
  return "User";
}

/**
 * 解析技能的本地化展示描述。仅官方插件随产品分发的内建技能走 i18n 键；
 * 其余技能（用户/工作区自建、第三方插件）沿用原始描述，由作者维护。
 * 实际给到模型的 SKILL.md 正文不受影响。
 */
export function resolveSkillDisplayDescription(
  skill: SkillDisplayCandidate,
  intl: IntlInstance,
): string {
  if (!isOfficialBuiltinSkill(skill)) {
    return skill.description;
  }
  const key = BUILT_IN_SKILL_DESCRIPTION_KEYS[skill.name];
  return key ? intl.formatMessage({ id: key }) : skill.description;
}

function isOfficialBuiltinSkill(skill: SkillDisplayCandidate): boolean {
  if (skill.scope !== "plugin") {
    return false;
  }
  const pluginName = skill.pluginName?.trim();
  if (pluginName && OFFICIAL_BUILTIN_PLUGIN_NAMES.has(pluginName)) {
    return true;
  }
  const normalizedPath = skill.path.replaceAll("\\", "/");
  return OFFICIAL_PLUGIN_PATH_MARKERS.some((marker) => normalizedPath.includes(marker));
}
