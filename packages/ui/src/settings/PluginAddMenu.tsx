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
  variant = "default",
  size = "default",
}: {
  onCreateTask?: (request?: CreateTaskRequest) => void;
  onAddMarketplace: () => void;
  testId: string;
  isWebRemoteControl?: boolean;
  /** 市场顶栏与相邻动作统一 secondary + lg；设置页插件区保持默认主按钮。 */
  variant?: "default" | "secondary";
  size?: "default" | "lg";
}) {
  const { intl } = useZCodeIntl();
  const creator = usePluginCreator(onCreateTask, isWebRemoteControl);
  const openSettingsTab = useOptionalTabStore((state) => state.openSettingsTab);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant={variant} size={size} data-testid={testId}>
          {creator.busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
          {intl.formatMessage({ id: "pluginCreator.add" })}
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" data-testid="plugin-add-menu">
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
        {/* 末位是官方服务入口：没有本地缓存时，用户可从这里直达“Z.AI 服务”开关。 */}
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
