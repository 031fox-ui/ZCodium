import { useCallback, useEffect, useState } from "react";
import {
  REPLY_LANGUAGE_MAX_LENGTH,
  TID_SETTINGS_AGENT_ALWAYS_BACKGROUND_SWITCH,
  TID_SETTINGS_ASK_USER_QUESTION_AUTO_RESOLUTION_SWITCH,
  TID_SETTINGS_NATIVE_SEARCH_SWITCH,
  TID_SETTINGS_STICKY_EXPANDABLE_BLOCK_SWITCH,
  TID_SETTINGS_STICKY_WORK_PROCESS_SWITCH,
  TID_SETTINGS_SUBAGENT_MAX_PARALLEL_SELECT,
  TID_SETTINGS_TOOL_CALL_SUMMARY_MODE_SELECT,
  TID_SETTINGS_SHOW_APPROX_TOKEN_COUNT_SWITCH,
  type ToolCallSummaryMode,
  type ZCodeInteractionBehavior,
} from "@zcode/shared";
import { TID_SETTINGS_REPLY_LANGUAGE_INPUT } from "@zcode/shared/test-ids";
import { Input } from "@/components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { Switch } from "@/components/ui/switch.js";
import { toast } from "@/components/ui/toast.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useOptionalServices } from "@/hooks/useServices.js";
import { isImeComposingKeyEvent } from "@/lib/imeComposition.js";
import { logger } from "@/logger.js";
import { DynamicWorkflowModeSetting } from "@/settings/DynamicWorkflowModeSetting.js";
import { SettingsGroupCard, SettingsRow } from "@/settings/SettingsPageParts.js";

// 交互行为可选项与「常规」迁移前保持一致（queue 排队 / guide 引导）。
const ZCODE_INTERACTION_BEHAVIOR_OPTIONS: readonly ZCodeInteractionBehavior[] = ["queue", "guide"];

// 子代理并行数量候选：0 = 不限（默认，保持既有行为），其余为单会话同时运行上限。
const SUBAGENT_MAX_PARALLEL_VALUES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 8, 10];

// 工具调用摘要：description 优先模型简述（默认，保持既有行为），command 优先真实命令，both 两者都显示。
const TOOL_CALL_SUMMARY_MODES: readonly ToolCallSummaryMode[] = ["description", "command", "both"];

/**
 * 行为与工具分区（spec：docs/i18n/agent-reply-language.md、docs/ui/settings-sidebar-layout.md）。
 * 对齐官方 v4.2 的 AgentBehaviorSectionContent：把运行行为类设置从「常规」集中到这里。
 * 卡片1：增强 Find/Grep；卡片2：回复语言、交互行为、AskUserQuestion 自动解决、
 * Dynamic Workflow 用户模式、模型 IO 全量保留、显示思考、显示待办。
 */
export function AgentBehaviorSection({
  replyLanguage,
  nativeSearchEnhancementsEnabled,
  onNativeSearchEnhancementsEnabledChange,
  zcodeInteractionBehavior,
  onZCodeInteractionBehaviorChange,
  askUserQuestionAutoResolutionEnabled = true,
  onAskUserQuestionAutoResolutionEnabledChange = async () => {},
  modelIoFullRetentionEnabled = false,
  onModelIoFullRetentionEnabledChange = async () => {},
  messageStreamShowReasoning,
  onMessageStreamShowReasoningChange,
  messageStreamShowTodos,
  onMessageStreamShowTodosChange,
  toolGroupingExploreEnabled,
  toolGroupingTerminalEnabled,
  toolGroupingChangesEnabled,
  onToolGroupingExploreEnabledChange,
  onToolGroupingTerminalEnabledChange,
  onToolGroupingChangesEnabledChange,
  agentAlwaysBackgroundEnabled,
  onAgentAlwaysBackgroundEnabledChange,
}: {
  /** 设置快照里的已保存回复语言；未设置时为 undefined。 */
  replyLanguage: string | undefined;
  nativeSearchEnhancementsEnabled: boolean;
  onNativeSearchEnhancementsEnabledChange: (enabled: boolean) => Promise<void>;
  zcodeInteractionBehavior: ZCodeInteractionBehavior;
  onZCodeInteractionBehaviorChange: (behavior: ZCodeInteractionBehavior) => Promise<void>;
  askUserQuestionAutoResolutionEnabled?: boolean;
  onAskUserQuestionAutoResolutionEnabledChange?: (enabled: boolean) => Promise<void>;
  modelIoFullRetentionEnabled?: boolean;
  onModelIoFullRetentionEnabledChange?: (enabled: boolean) => Promise<void>;
  messageStreamShowReasoning: boolean;
  onMessageStreamShowReasoningChange: (enabled: boolean) => Promise<void>;
  messageStreamShowTodos: boolean;
  onMessageStreamShowTodosChange: (enabled: boolean) => Promise<void>;
  toolGroupingExploreEnabled: boolean;
  toolGroupingTerminalEnabled: boolean;
  toolGroupingChangesEnabled: boolean;
  onToolGroupingExploreEnabledChange: (enabled: boolean) => Promise<void>;
  onToolGroupingTerminalEnabledChange: (enabled: boolean) => Promise<void>;
  onToolGroupingChangesEnabledChange: (enabled: boolean) => Promise<void>;
  agentAlwaysBackgroundEnabled: boolean;
  onAgentAlwaysBackgroundEnabledChange: (enabled: boolean) => Promise<void>;
}) {
  const { intl } = useZCodeIntl();
  const hasServices = Boolean(useOptionalServices());

  return (
    <div className="space-y-4">
      <p className="text-ui-base leading-6 text-foreground-subtle">
        {intl.formatMessage({ id: "settings.agentBehavior.description" })}
      </p>

      <SettingsGroupCard>
        <SettingsRow
          label={intl.formatMessage({ id: "settings.nativeSearchEnhancements" })}
          description={intl.formatMessage({ id: "settings.nativeSearchEnhancementsDescription" })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.nativeSearchEnhancements" })}
              checked={nativeSearchEnhancementsEnabled}
              data-testid={TID_SETTINGS_NATIVE_SEARCH_SWITCH}
              onCheckedChange={(checked) => {
                void onNativeSearchEnhancementsEnabledChange(checked);
              }}
            />
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.agentAlwaysBackground" })}
          description={intl.formatMessage({ id: "settings.agentAlwaysBackgroundDescription" })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.agentAlwaysBackground" })}
              checked={agentAlwaysBackgroundEnabled}
              data-testid={TID_SETTINGS_AGENT_ALWAYS_BACKGROUND_SWITCH}
              onCheckedChange={(checked) => {
                void onAgentAlwaysBackgroundEnabledChange(checked);
              }}
            />
          }
        />
      </SettingsGroupCard>

      <SettingsGroupCard>
        <ReplyLanguageRow replyLanguage={replyLanguage} />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.zcodeInteractionBehavior" })}
          description={intl.formatMessage({ id: "settings.zcodeInteractionBehaviorDescription" })}
          control={
            <Select
              value={zcodeInteractionBehavior}
              onValueChange={(value) => {
                void onZCodeInteractionBehaviorChange(value as ZCodeInteractionBehavior);
              }}
            >
              <SelectTrigger size="lg" className="w-[260px] min-w-0 justify-between">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ZCODE_INTERACTION_BEHAVIOR_OPTIONS.map((behavior) => (
                  <SelectItem key={behavior} value={behavior}>
                    {intl.formatMessage({
                      id: `settings.zcodeInteractionBehavior.option.${behavior}`,
                    })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.askUserQuestionAutoResolution" })}
          description={intl.formatMessage({
            id: "settings.askUserQuestionAutoResolutionDescription",
          })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.askUserQuestionAutoResolution" })}
              checked={askUserQuestionAutoResolutionEnabled}
              data-testid={TID_SETTINGS_ASK_USER_QUESTION_AUTO_RESOLUTION_SWITCH}
              onCheckedChange={(checked) => {
                void onAskUserQuestionAutoResolutionEnabledChange(checked);
              }}
            />
          }
        />
        {/* docs/dynamic-workflow/launch.md「The user's choice」：服务端未提供时整行不渲染。 */}
        {hasServices ? <DynamicWorkflowModeSetting /> : null}
        <SettingsRow
          label={intl.formatMessage({ id: "settings.modelIoFullRetention" })}
          description={intl.formatMessage({ id: "settings.modelIoFullRetentionDescription" })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.modelIoFullRetention" })}
              checked={modelIoFullRetentionEnabled}
              onCheckedChange={(checked) => {
                void onModelIoFullRetentionEnabledChange(checked);
              }}
            />
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.messageStreamShowReasoning" })}
          description={intl.formatMessage({ id: "settings.messageStreamShowReasoningDescription" })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.messageStreamShowReasoning" })}
              checked={messageStreamShowReasoning}
              onCheckedChange={(checked) => {
                void onMessageStreamShowReasoningChange(checked);
              }}
            />
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.messageStreamShowTodos" })}
          description={intl.formatMessage({ id: "settings.messageStreamShowTodosDescription" })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.messageStreamShowTodos" })}
              checked={messageStreamShowTodos}
              onCheckedChange={(checked) => {
                void onMessageStreamShowTodosChange(checked);
              }}
            />
          }
        />
      </SettingsGroupCard>

      <SettingsGroupCard>
        <SettingsRow
          label={intl.formatMessage({ id: "settings.toolGroupingExplore" })}
          description={intl.formatMessage({
            id: "settings.toolGroupingExploreDescription",
          })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.toolGroupingExplore" })}
              checked={toolGroupingExploreEnabled}
              onCheckedChange={(checked) => {
                void onToolGroupingExploreEnabledChange(checked);
              }}
            />
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.toolGroupingTerminal" })}
          description={intl.formatMessage({
            id: "settings.toolGroupingTerminalDescription",
          })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.toolGroupingTerminal" })}
              checked={toolGroupingTerminalEnabled}
              onCheckedChange={(checked) => {
                void onToolGroupingTerminalEnabledChange(checked);
              }}
            />
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.toolGroupingChanges" })}
          description={intl.formatMessage({
            id: "settings.toolGroupingChangesDescription",
          })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.toolGroupingChanges" })}
              checked={toolGroupingChangesEnabled}
              onCheckedChange={(checked) => {
                void onToolGroupingChangesEnabledChange(checked);
              }}
            />
          }
        />
      </SettingsGroupCard>
    </div>
  );
}

/**
 * 回复语言行（spec：docs/i18n/agent-reply-language.md）。单行输入框，失焦或回车保存
 * （输入法组字中的回车不提交），Esc 恢复已保存的值；保存前去掉首尾空格，值没变不发请求，
 * 空值表示清除。保存失败弹 toast 并恢复已保存的值。只有 Desktop 本机（platform 提供
 * setReplyLanguage）显示输入框；Web 远控给本机指引。
 */
function ReplyLanguageRow({ replyLanguage }: { replyLanguage: string | undefined }) {
  const { intl } = useZCodeIntl();
  const platform = usePlatform();
  const canEdit = typeof platform.setReplyLanguage === "function";

  // 草稿与已保存值分离：保存失败时能把输入框恢复成已保存的值，不丢用户输入前可回退。
  const savedValue = replyLanguage ?? "";
  const [draft, setDraft] = useState(savedValue);
  const [saving, setSaving] = useState(false);

  // 已保存值变化（保存成功后的设置广播、外部修改后刷新）时同步草稿，
  // 避免输入框停留在旧值上与设置事实不一致。
  useEffect(() => {
    setDraft(savedValue);
  }, [savedValue]);

  const save = useCallback(async () => {
    const value = draft.trim();
    if (value === savedValue) {
      setDraft(savedValue);
      return;
    }
    setSaving(true);
    try {
      await platform.setReplyLanguage!(value);
      // 保存成功后的设置广播会刷新快照，草稿随 savedValue 同步；这里先对齐，
      // 避免广播延迟时输入框显示未保存的旧草稿。
      setDraft(value);
    } catch (error) {
      // 写盘失败：内存与各 Host 保持旧值，输入框恢复已保存的值，让用户可修正后重试。
      logger.warn("[AgentBehaviorSection] 保存回复语言失败", {
        error: error instanceof Error ? error.message : String(error),
      });
      toast(intl.formatMessage({ id: "settings.replyLanguageSaveError" }));
      setDraft(savedValue);
    } finally {
      setSaving(false);
    }
  }, [draft, intl, platform, savedValue]);

  return (
    <SettingsRow
      label={intl.formatMessage({ id: "settings.replyLanguage" })}
      description={intl.formatMessage({ id: "settings.replyLanguageDescription" })}
      control={
        canEdit ? (
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              // 输入法组字中的回车是候选确认，不是提交，不能触发保存。
              if (event.key === "Enter" && !isImeComposingKeyEvent(event)) {
                event.preventDefault();
                if (!saving) {
                  void save();
                }
                return;
              }
              if (event.key === "Escape") {
                // Esc 恢复已保存的值，不写盘，也不关闭设置页。
                setDraft(savedValue);
              }
            }}
            onBlur={() => {
              if (!saving) {
                void save();
              }
            }}
            maxLength={REPLY_LANGUAGE_MAX_LENGTH}
            disabled={saving}
            spellCheck={false}
            placeholder={intl.formatMessage({ id: "settings.replyLanguagePlaceholder" })}
            aria-label={intl.formatMessage({ id: "settings.replyLanguage" })}
            data-testid={TID_SETTINGS_REPLY_LANGUAGE_INPUT}
            className="w-full text-ui-base"
          />
        ) : (
          <p className="text-ui-base leading-6 text-foreground-subtle">
            {intl.formatMessage({ id: "settings.replyLanguageLocalOnly" })}
          </p>
        )
      }
    />
  );
}

/**
 * 自定义修改分区（spec：docs/specs/settings-custom-modifications-sticky-tokps.md）。
 * Agent 能力组的第一项：收纳本仓库自研的界面增强开关，目前是两处「展开时头部吸顶」。
 * 纯 UI 展示偏好，默认开启；唯一 schema 默认值见 packages/shared/src/validationAppSettings.ts。
 */
export function CustomModificationsSection({
  stickyWorkProcessHeaderEnabled,
  onStickyWorkProcessHeaderEnabledChange,
  stickyExpandableBlockHeaderEnabled,
  onStickyExpandableBlockHeaderEnabledChange,
  subagentMaxParallel,
  onSubagentMaxParallelChange,
  toolCallSummaryMode,
  onToolCallSummaryModeChange,
  showApproxTokenCount,
  onShowApproxTokenCountChange,
}: {
  stickyWorkProcessHeaderEnabled: boolean;
  onStickyWorkProcessHeaderEnabledChange: (enabled: boolean) => Promise<void>;
  stickyExpandableBlockHeaderEnabled: boolean;
  onStickyExpandableBlockHeaderEnabledChange: (enabled: boolean) => Promise<void>;
  subagentMaxParallel: number;
  onSubagentMaxParallelChange: (value: number) => Promise<void>;
  toolCallSummaryMode: ToolCallSummaryMode;
  onToolCallSummaryModeChange: (value: ToolCallSummaryMode) => Promise<void>;
  showApproxTokenCount: boolean;
  onShowApproxTokenCountChange: (enabled: boolean) => Promise<void>;
}) {
  const { intl } = useZCodeIntl();

  return (
    <div className="space-y-4">
      <p className="text-ui-base leading-6 text-foreground-subtle">
        {intl.formatMessage({ id: "settings.customModifications.description" })}
      </p>
      <SettingsGroupCard>
        <SettingsRow
          label={intl.formatMessage({ id: "settings.stickyWorkProcessHeader" })}
          description={intl.formatMessage({ id: "settings.stickyWorkProcessHeaderDescription" })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.stickyWorkProcessHeader" })}
              checked={stickyWorkProcessHeaderEnabled}
              data-testid={TID_SETTINGS_STICKY_WORK_PROCESS_SWITCH}
              onCheckedChange={(checked) => {
                void onStickyWorkProcessHeaderEnabledChange(checked);
              }}
            />
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.stickyExpandableBlockHeader" })}
          description={intl.formatMessage({
            id: "settings.stickyExpandableBlockHeaderDescription",
          })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.stickyExpandableBlockHeader" })}
              checked={stickyExpandableBlockHeaderEnabled}
              data-testid={TID_SETTINGS_STICKY_EXPANDABLE_BLOCK_SWITCH}
              onCheckedChange={(checked) => {
                void onStickyExpandableBlockHeaderEnabledChange(checked);
              }}
            />
          }
        />
        {/* 0 = 不限，保持既有行为；非 0 时同一会话最多同时运行该数量的子代理。 */}
        <SettingsRow
          label={intl.formatMessage({ id: "settings.subagentMaxParallel" })}
          description={intl.formatMessage({ id: "settings.subagentMaxParallelDescription" })}
          control={
            <Select
              value={String(subagentMaxParallel)}
              onValueChange={(value) => {
                void onSubagentMaxParallelChange(Number(value));
              }}
            >
              <SelectTrigger
                aria-label={intl.formatMessage({ id: "settings.subagentMaxParallel" })}
                className="w-24"
                data-testid={TID_SETTINGS_SUBAGENT_MAX_PARALLEL_SELECT}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUBAGENT_MAX_PARALLEL_VALUES.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {value === 0
                      ? intl.formatMessage({ id: "settings.subagentMaxParallelUnlimited" })
                      : String(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.toolCallSummaryMode" })}
          description={intl.formatMessage({ id: "settings.toolCallSummaryModeDescription" })}
          control={
            <Select
              value={toolCallSummaryMode}
              onValueChange={(value) => {
                void onToolCallSummaryModeChange(value as ToolCallSummaryMode);
              }}
            >
              <SelectTrigger
                aria-label={intl.formatMessage({ id: "settings.toolCallSummaryMode" })}
                className="w-32"
                data-testid={TID_SETTINGS_TOOL_CALL_SUMMARY_MODE_SELECT}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TOOL_CALL_SUMMARY_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {intl.formatMessage({ id: `settings.toolCallSummaryMode.${mode}` })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <SettingsRow
          label={intl.formatMessage({ id: "settings.showApproxTokenCount" })}
          description={intl.formatMessage({ id: "settings.showApproxTokenCountDescription" })}
          control={
            <Switch
              aria-label={intl.formatMessage({ id: "settings.showApproxTokenCount" })}
              checked={showApproxTokenCount}
              data-testid={TID_SETTINGS_SHOW_APPROX_TOKEN_COUNT_SWITCH}
              onCheckedChange={(checked) => {
                void onShowApproxTokenCountChange(checked);
              }}
            />
          }
        />
      </SettingsGroupCard>
    </div>
  );
}
