import { useCallback, useEffect, useState } from "react";
import { REPLY_LANGUAGE_MAX_LENGTH } from "@zcode/shared";
import { TID_SETTINGS_REPLY_LANGUAGE_INPUT } from "@zcode/shared/test-ids";
import { Input } from "@/components/ui/input.js";
import { toast } from "@/components/ui/toast.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { isImeComposingKeyEvent } from "@/lib/imeComposition.js";
import { logger } from "@/logger.js";
import { SettingsGroupCard, SettingsRow } from "@/settings/SettingsPageParts.js";

/**
 * 行为与工具分区（spec：docs/i18n/agent-reply-language.md）。
 * 目前只含 Agent 回复语言一行：单行输入框，失焦或回车保存（输入法组字中的回车不提交），
 * Esc 恢复已保存的值；保存前去掉首尾空格，值没变不发请求，空值表示清除。
 * 保存失败弹 toast 并把输入框恢复为已保存的值。
 * 只有 Desktop 本机（platform 提供 setReplyLanguage）显示输入框；Web 远控给本机指引。
 */
export function AgentBehaviorSection({
  replyLanguage,
}: {
  /** 设置快照里的已保存值；未设置时为 undefined。 */
  replyLanguage: string | undefined;
}) {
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

  if (!canEdit) {
    return (
      <p className="text-ui-base leading-6 text-foreground-subtle">
        {intl.formatMessage({ id: "settings.replyLanguageLocalOnly" })}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-ui-base leading-6 text-foreground-subtle">
        {intl.formatMessage({ id: "settings.agentBehaviorDescription" })}
      </p>
      <SettingsGroupCard>
        <SettingsRow
          label={intl.formatMessage({ id: "settings.replyLanguage" })}
          description={intl.formatMessage({ id: "settings.replyLanguageDescription" })}
          control={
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
          }
        />
      </SettingsGroupCard>
    </div>
  );
}
