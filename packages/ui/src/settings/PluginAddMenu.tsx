import { ChevronDown, Loader2, Plus, Settings, Sparkles } from "lucide-react";
import type { CreateTaskRequest } from "@/app-shell/types.js";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
import { usePluginCreator } from "@/hooks/usePluginCreator.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { setPendingSettingsSectionIntent } from "@/lib/settingsNavigation.js";
import { useOptionalTabStore } from "@/store/TabStoreProvider.js";

export function PluginAddMenu({
  onCreateTask,
  onAddMarketplace,
  testId,
  isWebRemoteControl = false,
}: {
  onCreateTask?: (request?: CreateTaskRequest) => void;
  onAddMarketplace: () => void;
  testId: string;
  isWebRemoteControl?: boolean;
}) {
  const { intl } = useZCodeIntl();
  const creator = usePluginCreator(onCreateTask, isWebRemoteControl);
  const openSettingsTab = useOptionalTabStore((state) => state.openSettingsTab);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="default" data-testid={testId}>
          {creator.busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
          {intl.formatMessage({ id: "pluginCreator.add" })}
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" data-testid="plugin-add-menu">
        {/* 第一位是官方插件入口：没有本地缓存时，用户不知道该去哪里打开官方市场。 */}
        <DropdownMenuItem
          data-testid="plugin-store-official-services-menu-item"
          onSelect={() => {
            // 设置页已打开时会通过事件即时切换到“Z.AI 服务”分区。
            setPendingSettingsSectionIntent("officialServices");
            openSettingsTab?.();
          }}
        >
          <Settings className="size-4" aria-hidden="true" />
          {intl.formatMessage({ id: "settings.plugins.store.openOfficialServicesSettings" })}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid="plugin-create-menu-item"
          disabled={creator.busy || !creator.available}
          onSelect={() => void creator.create()}
        >
          <Sparkles className="size-4" aria-hidden="true" />
          {intl.formatMessage({ id: "pluginCreator.create" })}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid="plugin-store-add-source-menu-item"
          onSelect={onAddMarketplace}
        >
          <Plus className="size-4" aria-hidden="true" />
          {intl.formatMessage({ id: "pluginCreator.addMarketplace" })}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
