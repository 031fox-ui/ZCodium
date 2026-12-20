/* eslint-disable max-lines -- 共享能力外壳聚合 Scope，并承载 Plugin tabs 与独立 Commands 入口。 */
import {
  SettingsScopeBlockedNotice,
  SettingsScopeDeviceProvider,
  resolveSettingsScopeBlock,
  useSettingsScope,
} from "@/settings-scope/index.js";
import { PluginAddMenu } from "@/settings/PluginAddMenu.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Monitor, Plus, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { toast } from "@/components/ui/toast.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.js";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { TID_PLUGIN_STORE_BROWSE } from "@zcode/shared";
import type {
  ZCodeInstalledPluginSummary,
  ZCodePluginInfo,
  ZCodePluginScope,
  ZCodePluginUserConfigOption,
} from "@zcode/shared";
import type { IPluginManagementService, IServiceAccessor } from "@zcode/services";
import type { CreateTaskRequest } from "@/app-shell/types.js";
import {
  useBaseWorkspaceServices,
  useWorkspaceServicesResolution as useUnscopedServicesResolution,
} from "@/hooks/useWorkspaceServices.js";
import {
  useConfigWorkspaceServicesResolution as useWorkspaceServicesResolution,
  type ConfigWorkspaceTarget,
} from "@/workspace-config-catalog/index.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { McpSettingsSection } from "@/settings/McpSettingsSection.js";
import { SkillsSection } from "@/settings/SkillsSection.js";
import { CommandsSection } from "@/settings/CommandsSection.js";
import { SettingsSearchInput } from "@/settings/SettingsSearchInput.js";
import { SettingsResourceHeaderActions } from "@/settings/SettingsResourceHeaderActions.js";
import { PluginUninstallConfirmDialog } from "@/settings/PluginUninstallConfirmDialog.js";
import { PluginInstallEmptyState, PluginLoadingState } from "@/settings/PluginInstallEmptyState.js";
import {
  PluginDetailRow,
  PluginHookDetails,
  PluginWarningList,
} from "@/settings/InstalledPluginManagement.js";
import { PluginConfigControls } from "@/settings/PluginConfigControls.js";
import {
  PluginStoreAdvancedSection,
  PluginStoreDetailView,
} from "@/settings/PluginStoreDetailView.js";
import {
  PluginStoreCard,
  PluginUpdateAllButton,
  type PluginStoreActions,
} from "@/settings/PluginStoreCard.js";
import { SettingsBreadcrumbReporter } from "@/settings/SettingsHeaderBreadcrumb.js";
import {
  buildPluginConfigPatch,
  type PluginOptionDraftValue,
} from "@/settings/pluginConfigPatch.js";
import { formatRemoteSkillSyncTarget } from "@/settings/RemoteSkillSyncDialog.js";
import {
  buildPluginStoreTryMention,
  buildPluginStoreTryPrompt,
} from "@/settings/pluginStoreTryPrompt.js";
import {
  buildStoreItems,
  needsPluginUpdate,
  resolveItemDisplayName,
  resolveManagedPluginDisplay,
  resolvePluginDisplayName,
  updatePluginsSerially,
} from "@/settings/pluginStoreListing.js";
import { useScopedPluginManagementStore } from "@/store/pluginManagementStore.js";
import { useTabStore } from "@/store/TabStoreProvider.js";
import {
  filterPluginsByQuery,
  partitionPluginsForSettings,
  selectBuiltInPlugins,
  selectPluginsForScope,
} from "@/settings/pluginCapabilityProjection.js";
import {
  isComputerUseRemoteOrLinux,
  matchesComputerUseSearch,
  resolveComputerUseAvailability,
} from "@/settings/computerUseAvailability.js";
import { PluginScopeMenu, getPluginWorkspaceKey } from "@/settings/PluginScopeMenu.js";
import {
  RemoteSyncDialogs,
  shouldShowRemoteSyncActions,
  useRemoteSyncDialogIntent,
} from "@/settings/RemoteSyncActions.js";

type PluginTabTarget = "plugins" | "mcps" | "skills" | "commands";
type PluginTab = Exclude<PluginTabTarget, "commands">;

/** 按 Scope 隔离的插件 store 实例（每个服务一份）。 */
type PluginManagementStore = ReturnType<typeof useScopedPluginManagementStore>;

function normalizePluginTab(tab: PluginTabTarget): PluginTab {
  return tab === "commands" ? "plugins" : tab;
}

function getPluginTabCountClass(tab: PluginTabTarget, selectedTab: PluginTabTarget): string {
  return tab === selectedTab
    ? "text-ui-sm text-foreground-subtle"
    : "text-ui-sm text-foreground-subtlest";
}

type PluginScope =
  | { kind: "user"; key: "user" }
  | { kind: "workspace"; key: string; tab: ConfigWorkspaceTarget };

/** store 上下文指纹：路径、身份、缓存权威与配置层任一变化都表示列表已切到别的目标。 */
function pluginStoreContextKey(state: {
  workspacePath: string | null;
  workspaceIdentity: string | null;
  authorityKey: string | null;
  configScope: ZCodePluginScope | null;
}): string {
  return [state.workspacePath, state.workspaceIdentity, state.authorityKey, state.configScope].join(
    "\u0000",
  );
}

/**
 * 卸载流程：官方 `usePluginUninstall` 支持注入 store，本地版仍绑定全局单例。
 * 插件页已切到按 Scope 的独立 store，卸载必须写同一个 store：全局单例未初始化时
 * `runWorkspaceOperation` 读不到 workspacePath 会直接返回，卸载会静默失败；
 * 上下文不一致时还会把删除请求发到另一个项目的路径上。
 */
function useScopedPluginUninstall({
  store,
  pluginService,
  installedPlugins,
  plugins,
  activeOperations,
  onAfterUninstall,
}: {
  store: PluginManagementStore;
  pluginService: IPluginManagementService;
  installedPlugins: ZCodeInstalledPluginSummary[];
  plugins: ZCodePluginInfo[];
  activeOperations: ReadonlyArray<{ id: string }>;
  onAfterUninstall: () => Promise<void>;
}) {
  const uninstallPlugin = store((state) => state.uninstallPlugin);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const pendingPlugin = useMemo(() => {
    if (!pendingId) return null;
    return (
      installedPlugins.find((item) => item.id === pendingId) ??
      plugins.find((item) => item.id === pendingId) ??
      null
    );
  }, [installedPlugins, pendingId, plugins]);
  const uninstalling =
    pendingId !== null &&
    activeOperations.some((operation) => operation.id === `plugin:uninstall:${pendingId}`);
  const requestUninstall = useCallback((pluginId: string) => {
    setPendingId(pluginId);
  }, []);
  const cancelUninstall = useCallback(() => {
    setPendingId(null);
  }, []);
  const confirmUninstall = useCallback(async () => {
    if (!pendingId) return;
    await uninstallPlugin(pendingId, pluginService);
    if (store.getState().error) return;
    await onAfterUninstall();
    setPendingId(null);
  }, [onAfterUninstall, pendingId, pluginService, store, uninstallPlugin]);
  return {
    pendingPlugin,
    uninstalling,
    requestUninstall,
    cancelUninstall,
    confirmUninstall,
  };
}

interface PluginsSectionProps {
  isDesktop?: boolean;
  isMacDesktop?: boolean;
  isWindowsDesktop?: boolean;
  isWebRemoteControl?: boolean;
  initialTab?: PluginTabTarget;
  initialScopeKey?: string;
  mode?: "plugin" | "market" | "mcp" | "skill" | "command";
  workspacePath?: string | null;
  workspaceIdentity?: string;
  onCreateTask?: (request?: CreateTaskRequest) => void;
  onOpenPluginStore: (returnScopeKey?: string, intent?: "add-marketplace") => void;
  showMarketplaceBreadcrumb?: boolean;
  /** 商店内「插件管理」视图：不再渲染面包屑，返回由外层容器负责。 */
  inMarketplace?: boolean;
  onScopeChange?: (scopeKey: string) => void;
  onOpenUi?: (item: import("@/settings/pluginStoreListing.js").StorePluginItem) => void;
}

function workspaceKey(tab: ConfigWorkspaceTarget): string {
  return getPluginWorkspaceKey(tab);
}

function PluginList({
  inMarketplace = false,
  onOpenUi,
  target,
  configScope,
  searchQuery,
  isDesktop,
  isMacDesktop,
  isWindowsDesktop,
  isWebRemoteControl,
  onAdd,
  onCreateTask,
  onDetailOpenChange,
  onOpenPluginStore,
  showMarketplaceBreadcrumb = false,
  onVisibleCountChange,
  unscopedServices,
  cacheAuthorityKey,
}: {
  inMarketplace?: boolean;
  onOpenUi?: PluginsSectionProps["onOpenUi"];
  target: ConfigWorkspaceTarget | null;
  configScope: ZCodePluginScope;
  searchQuery: string;
  isDesktop: boolean;
  isMacDesktop: boolean;
  isWindowsDesktop: boolean;
  isWebRemoteControl: boolean;
  onAdd?: () => void;
  onCreateTask?: (request?: CreateTaskRequest) => void;
  onDetailOpenChange?: (open: boolean) => void;
  onOpenPluginStore: (returnScopeKey?: string, intent?: "add-marketplace") => void;
  showMarketplaceBreadcrumb?: boolean;
  onVisibleCountChange?: (count: number) => void;
  /** 「用户」scope 的显式服务：本机为 base，远端为该设备的 source-settings attachment。 */
  unscopedServices?: IServiceAccessor;
  /** 远端「用户」的 renderer 缓存权威；本机沿用原有项目缓存 key（undefined）。 */
  cacheAuthorityKey?: string;
}) {
  const { intl, locale } = useZCodeIntl();
  const configServiceResolution = useWorkspaceServicesResolution(
    target?.workspacePath,
    target?.remoteSessionId,
    target?.workspaceIdentity,
    target?.remoteTarget,
  );
  // 「用户」由 Scope 显式给出服务（本机 base / 远端 source-settings），不按路径推断 Host：
  // 本机项目路径可能与远程 tab 路径相同，推断会把本机「用户」路由到远端。
  const unscopedServiceResolution = useUnscopedServicesResolution(
    target?.workspacePath,
    target?.remoteSessionId,
    target?.workspaceIdentity,
    target?.remoteTarget,
    {
      unscopedServices,
      forceUnscoped: Boolean(unscopedServices || cacheAuthorityKey),
    },
  );
  const targetServiceResolution =
    configScope === "user" && unscopedServices
      ? unscopedServiceResolution
      : configServiceResolution;
  const baseServices = useBaseWorkspaceServices();
  // Scope 可选择非激活 workspace，若继续从当前 ServiceProvider 取服务，
  // 会把 B 的路径发往 A 的 host。插件读写必须和 Scope target 共用同一服务解析结果。
  const { pluginManagementService } = targetServiceResolution.services;
  // 插件列表按 Scope 持有独立 store：全局单例只有一份状态，切换设备/项目会串缓存。
  const pluginStore = useScopedPluginManagementStore(pluginManagementService);
  const plugins = pluginStore((state) => state.plugins);
  const installedPlugins = pluginStore((state) => state.installedPlugins);
  const marketplaces = pluginStore((state) => state.marketplaces);
  const marketplaceAvailabilityKnown = pluginStore((state) => state.marketplaceAvailabilityKnown);
  const availablePlugins = pluginStore((state) => state.availablePlugins);
  const restorableBuiltins = pluginStore((state) => state.restorableBuiltins);
  const loading = pluginStore((state) => state.loading);
  const pluginDiagnostics = pluginStore((state) => state.diagnostics);
  const currentWorkspacePath = pluginStore((state) => state.workspacePath);
  const currentWorkspaceIdentity = pluginStore((state) => state.workspaceIdentity);
  const currentAuthorityKey = pluginStore((state) => state.authorityKey);
  const initialize = pluginStore((state) => state.initialize);
  const setEnabled = pluginStore((state) => state.setEnabled);
  const updatePlugin = pluginStore((state) => state.updatePlugin);
  const configurePlugin = pluginStore((state) => state.configurePlugin);
  const currentConfigScope = pluginStore((state) => state.configScope);
  const resetPluginConfig = pluginStore((state) => state.resetPluginConfig);
  const togglingPluginId = pluginStore((state) => state.togglingPluginId);
  const activeOperations = pluginStore((state) => state.activeOperations);
  const [selectedPluginId, setSelectedPluginId] = useState<string | null>(null);
  const [pluginOptionsDrafts, setPluginOptionsDrafts] = useState<
    Record<string, Record<string, PluginOptionDraftValue>>
  >({});
  // 设置页重构后只保留了 Plugin 管理列表，漏掉了旧版插件页的远端同步入口。
  // 同步目标必须沿用当前 Scope 的 target services，不能回退到激活 workspace 的 host。
  const connectedRemoteSyncTarget =
    targetServiceResolution.rpcReady &&
    shouldShowRemoteSyncActions({
      remoteSessionId: target?.remoteSessionId,
      remoteTarget: target?.remoteTarget,
      clientMode: isWebRemoteControl ? "web-remote-replayable" : "desktop-continuous",
      hasLocalSourceService: Boolean(baseServices.pluginSyncService),
    }) &&
    target?.workspacePath
      ? target.remoteTarget
      : null;
  // 设置页重构时只迁移了插件远程同步操作，遗漏了当前远端工作区提示，
  // 用户无法确认插件列表实际对应的是哪个远程目标。
  const remotePluginSyncTargetLabel = connectedRemoteSyncTarget
    ? formatRemoteSkillSyncTarget(connectedRemoteSyncTarget, target?.workspacePath ?? "")
    : "";
  const targetKey = target ? workspaceKey(target) : "";
  // 「用户」scope 的目标对象每次渲染都会重建（useSettingsScope 不缓存远端 home 目标），
  // 这里只取稳定字段：initialize effect 若依赖目标对象身份，父组件任意重渲染都会重拉列表。
  const targetWorkspacePath = target?.workspacePath;
  const targetWorkspaceIdentity = target?.workspaceIdentity;
  const pluginSyncTargetKey = target
    ? `${targetKey}\u0000${target.remoteSessionId?.trim() ?? ""}`
    : "";
  const { open: remotePluginSyncOpen, setOpen: setRemotePluginSyncOpen } =
    useRemoteSyncDialogIntent({
      rpcReady: targetServiceResolution.rpcReady,
      targetKey: pluginSyncTargetKey,
    });
  const storeKey = currentWorkspaceIdentity?.trim() || currentWorkspacePath || "";
  const storeMatchesTarget =
    storeKey === targetKey &&
    currentAuthorityKey === (cacheAuthorityKey?.trim() || null) &&
    currentConfigScope === configScope;
  const storeItemById = useMemo(
    () =>
      new Map(
        buildStoreItems({
          marketplaces,
          marketplaceAvailabilityKnown,
          availablePlugins,
          installedPlugins,
          plugins,
          restorableBuiltins,
        }).map((item) => [item.id, item]),
      ),
    [
      availablePlugins,
      installedPlugins,
      marketplaceAvailabilityKnown,
      marketplaces,
      plugins,
      restorableBuiltins,
    ],
  );
  const visiblePlugins = useMemo(() => {
    if (!storeMatchesTarget) return [];
    return filterPluginsByQuery(
      selectPluginsForScope(plugins, installedPlugins, configScope),
      searchQuery,
      storeItemById,
      locale,
    );
  }, [
    configScope,
    installedPlugins,
    locale,
    plugins,
    searchQuery,
    storeItemById,
    storeMatchesTarget,
  ]);
  const scopedPlugins = useMemo(
    () => (storeMatchesTarget ? selectPluginsForScope(plugins, installedPlugins, configScope) : []),
    [configScope, installedPlugins, plugins, storeMatchesTarget],
  );
  const builtInPluginIds = useMemo(
    () => new Set(selectBuiltInPlugins(plugins, installedPlugins).map((plugin) => plugin.id)),
    [installedPlugins, plugins],
  );
  const visiblePluginGroups = useMemo(
    () => partitionPluginsForSettings(visiblePlugins, builtInPluginIds),
    [builtInPluginIds, visiblePlugins],
  );
  const scopedPluginGroups = useMemo(
    () => partitionPluginsForSettings(scopedPlugins, builtInPluginIds),
    [builtInPluginIds, scopedPlugins],
  );
  const visibleBuiltInPlugins = visiblePluginGroups.builtIn;
  const visibleInstalledPlugins = visiblePluginGroups.installed;
  const installedPluginCount = scopedPluginGroups.installed.length;
  const computerUseAvailability = resolveComputerUseAvailability({
    isDesktop,
    isMacDesktop,
    isWindowsDesktop,
    remoteSessionId: target?.remoteSessionId,
    remoteTarget: target?.remoteTarget,
    workspaceIdentity: target?.workspaceIdentity,
  });
  const showUnavailableComputerUse = Boolean(
    configScope === "user" &&
    target &&
    !loading &&
    isComputerUseRemoteOrLinux(computerUseAvailability) &&
    matchesComputerUseSearch(searchQuery),
  );
  const hasEmptySearchResult = Boolean(
    target &&
    !loading &&
    searchQuery.trim() &&
    visibleInstalledPlugins.length === 0 &&
    visibleBuiltInPlugins.length === 0 &&
    !showUnavailableComputerUse,
  );
  const hideInstalledGroup = Boolean(searchQuery.trim() && visibleInstalledPlugins.length === 0);
  useEffect(() => {
    onVisibleCountChange?.(visibleInstalledPlugins.length + visibleBuiltInPlugins.length);
  }, [onVisibleCountChange, visibleBuiltInPlugins.length, visibleInstalledPlugins.length]);
  const refreshAfterPluginChange = useCallback(async () => {
    if (!targetWorkspacePath || !targetServiceResolution.rpcReady) return;
    await initialize({
      workspacePath: targetWorkspacePath,
      workspaceIdentity: targetWorkspaceIdentity,
      authorityKey: cacheAuthorityKey,
      configScope,
      pluginService: pluginManagementService,
    });
  }, [
    cacheAuthorityKey,
    configScope,
    initialize,
    pluginManagementService,
    targetWorkspaceIdentity,
    targetWorkspacePath,
    targetServiceResolution.rpcReady,
  ]);
  const handleSetEnabled = useCallback(
    async (pluginId: string, enabled: boolean) => {
      const plugin = plugins.find((candidate) => candidate.id === pluginId);
      const pluginLabel = plugin
        ? resolveManagedPluginDisplay(plugin, storeItemById.get(plugin.id), locale).name
        : pluginId;
      const succeeded = await setEnabled(pluginId, enabled, pluginManagementService, configScope);
      if (!succeeded) {
        toast(
          pluginStore.getState().error ??
            intl.formatMessage({ id: "settings.plugins.toggle.failed" }, { plugin: pluginLabel }),
          { variant: "warning" },
        );
        return;
      }
      const messageId =
        configScope === "workspace"
          ? enabled
            ? "settings.plugins.toggle.workspaceEnabled"
            : "settings.plugins.toggle.workspaceDisabled"
          : enabled
            ? "settings.plugins.toggle.enabled"
            : "settings.plugins.toggle.disabled";
      toast(intl.formatMessage({ id: messageId }, { plugin: pluginLabel }));
    },
    [
      configScope,
      intl,
      locale,
      pluginManagementService,
      pluginStore,
      plugins,
      setEnabled,
      storeItemById,
    ],
  );
  const handleResetPluginConfig = useCallback(
    async (pluginId: string) => {
      const plugin = plugins.find((candidate) => candidate.id === pluginId);
      const pluginLabel = plugin
        ? resolveManagedPluginDisplay(plugin, storeItemById.get(plugin.id), locale).name
        : pluginId;
      const restored = await resetPluginConfig(pluginId, pluginManagementService, "workspace");
      if (!restored) {
        toast(
          pluginStore.getState().error ??
            intl.formatMessage({ id: "settings.plugins.toggle.failed" }, { plugin: pluginLabel }),
          { variant: "warning" },
        );
        return;
      }
      toast(intl.formatMessage({ id: "settings.plugins.scope.restored" }, { plugin: pluginLabel }));
    },
    [intl, locale, pluginManagementService, pluginStore, plugins, resetPluginConfig, storeItemById],
  );
  const uninstall = useScopedPluginUninstall({
    store: pluginStore,
    pluginService: pluginManagementService,
    installedPlugins,
    plugins,
    activeOperations,
    onAfterUninstall: refreshAfterPluginChange,
  });
  const handleUpdatePlugin = useCallback(
    async (pluginId: string) => {
      await updatePlugin(pluginId, pluginManagementService);
      if (pluginStore.getState().error) return;
      await refreshAfterPluginChange();
    },
    [pluginManagementService, pluginStore, refreshAfterPluginChange, updatePlugin],
  );
  // 「全部更新」与已安装分组展示一致；guard 每轮读 store 当前状态，上下文变化即中止。
  const [updatingAll, setUpdatingAll] = useState(false);
  const updateAllItems = useMemo(
    () =>
      visibleInstalledPlugins.flatMap((plugin) => {
        const item = storeItemById.get(plugin.id);
        return item ? [item] : [];
      }),
    [storeItemById, visibleInstalledPlugins],
  );
  const handleUpdateAll = useCallback(
    async (pluginIds: string[]) => {
      if (updatingAll) return;
      setUpdatingAll(true);
      try {
        // 批量期间切换 Scope 时 store 会被新 Scope 重新 initialize：以点击时的 store 上下文为准，
        // 变化即中止（远端「用户」还要比对缓存权威）。
        const contextKeyAtStart = pluginStoreContextKey(pluginStore.getState());
        await updatePluginsSerially(
          pluginIds,
          async (pluginId) => {
            await updatePlugin(pluginId, pluginManagementService);
            return !pluginStore.getState().error;
          },
          {
            isCurrent: () => pluginStoreContextKey(pluginStore.getState()) === contextKeyAtStart,
            needsUpdate: (pluginId) => needsPluginUpdate(pluginStore.getState(), pluginId),
          },
        );
        await refreshAfterPluginChange();
      } finally {
        setUpdatingAll(false);
      }
    },
    [pluginManagementService, pluginStore, refreshAfterPluginChange, updatePlugin, updatingAll],
  );
  const selectedPlugin = plugins.find((plugin) => plugin.id === selectedPluginId) ?? null;
  // 插件自身 warning 诊断（如声明的技能路径扫描为空）：详情高级区展示，避免静默失败。
  const pluginWarningsForSelected = selectedPlugin
    ? pluginDiagnostics.filter(
        (diagnostic) =>
          diagnostic.pluginId === selectedPlugin.id && diagnostic.severity === "warning",
      )
    : [];
  const selectedStoreItem = selectedPluginId ? storeItemById.get(selectedPluginId) : undefined;
  const closeDetail = useCallback(() => {
    setSelectedPluginId(null);
    onDetailOpenChange?.(false);
  }, [onDetailOpenChange]);
  useEffect(() => {
    closeDetail();
  }, [closeDetail, targetKey]);
  useEffect(() => {
    if (selectedPluginId && !selectedPlugin) closeDetail();
  }, [closeDetail, selectedPlugin, selectedPluginId]);
  const setPluginOptionDraft = (
    pluginId: string,
    key: string,
    value: string | number | boolean,
  ) => {
    setPluginOptionsDrafts((current) => ({
      ...current,
      [pluginId]: { ...current[pluginId], [key]: value },
    }));
  };
  const getPluginOptionValue = (
    plugin: ZCodePluginInfo,
    key: string,
    option: ZCodePluginUserConfigOption,
  ): string | number | boolean => {
    const draft = pluginOptionsDrafts[plugin.id]?.[key];
    if (draft === null) return "";
    return (
      draft ??
      plugin.configuredOptions?.[key] ??
      option.default ??
      (option.type === "boolean" ? false : "")
    );
  };
  const savePluginOptions = async (plugin: ZCodePluginInfo) => {
    const { options, clearOptionKeys } = buildPluginConfigPatch(
      plugin,
      pluginOptionsDrafts[plugin.id] ?? {},
    );
    // 没有显式修改时不写入空的 Workspace 配置，避免无操作保存制造配置足迹。
    if (Object.keys(options).length === 0 && clearOptionKeys.length === 0) return;
    const configured = await configurePlugin(
      plugin.id,
      options,
      pluginManagementService,
      configScope,
      clearOptionKeys,
    );
    // 保存失败时保留用户输入和敏感字段清除意图，避免 RPC 错误后 UI 看起来像已提交。
    if (!configured) return;
    setPluginOptionsDrafts((current) => {
      const next = { ...current };
      delete next[plugin.id];
      return next;
    });
  };
  const actions: PluginStoreActions = useMemo(
    () => ({
      onOpenDetail: (pluginId) => {
        setSelectedPluginId(pluginId);
        onDetailOpenChange?.(true);
      },
      onOpenUi,
      onInstall: () => onOpenPluginStore(),
      onUninstall: uninstall.requestUninstall,
      onSetEnabled: (pluginId, enabled) => void handleSetEnabled(pluginId, enabled),
      onResetConfig:
        configScope === "workspace"
          ? (pluginId) => void handleResetPluginConfig(pluginId)
          : undefined,
      onUpdate: (pluginId) => void handleUpdatePlugin(pluginId),
      activeOperations,
      togglingPluginId,
    }),
    [
      configScope,
      handleResetPluginConfig,
      handleSetEnabled,
      handleUpdatePlugin,
      onDetailOpenChange,
      onOpenPluginStore,
      onOpenUi,
      activeOperations,
      togglingPluginId,
      uninstall.requestUninstall,
    ],
  );
  useEffect(() => {
    if (!targetWorkspacePath || !targetServiceResolution.rpcReady) return;
    void initialize({
      workspacePath: targetWorkspacePath,
      workspaceIdentity: targetWorkspaceIdentity,
      authorityKey: cacheAuthorityKey,
      configScope,
      pluginService: pluginManagementService,
    });
  }, [
    cacheAuthorityKey,
    configScope,
    initialize,
    pluginManagementService,
    targetWorkspaceIdentity,
    targetWorkspacePath,
    targetServiceResolution.rpcReady,
  ]);

  const renderPluginRows = (items: ZCodePluginInfo[]) => (
    <div className="grid grid-cols-1 gap-y-1">
      {items.map((plugin) => (
        <div key={plugin.id} data-testid="plugin-settings-plugin-row" data-plugin-id={plugin.id}>
          {/* 共用市场卡片，避免管理列表额外标签行和图标尺寸导致两处行高不一致（官方 4.2）。 */}
          <PluginStoreCard
            management
            item={
              storeItemById.get(plugin.id) ?? {
                id: plugin.id,
                name: plugin.name,
                marketplace: "",
                installed: true,
                restorable: false,
                orphaned: false,
                info: plugin,
              }
            }
            actions={actions}
            locale={locale}
          />
        </div>
      ))}
    </div>
  );

  const renderUnavailableComputerUse = () => (
    <div className="overflow-hidden rounded-xl bg-surface">
      <div className="flex min-w-0 items-center gap-3 px-4 py-3 text-foreground-subtle">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background text-foreground-subtle">
          <Monitor className="size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-ui-base font-medium text-foreground">
            {intl.formatMessage({ id: "settings.computerUse.title" })}
          </div>
          <div className="mt-0.5 text-ui-sm text-foreground-subtle">
            {intl.formatMessage({
              id:
                computerUseAvailability.kind === "local-linux"
                  ? "settings.computerUse.unsupported.linuxDescription"
                  : "settings.computerUse.unsupported.remoteDescription",
            })}
          </div>
        </div>
        <span className="shrink-0 rounded-md bg-background px-2 py-1 text-ui-xs font-medium text-foreground-subtle">
          {intl.formatMessage({ id: "settings.computerUse.unsupported.badge" })}
        </span>
      </div>
    </div>
  );

  if (selectedPlugin && selectedStoreItem && targetServiceResolution.rpcReady) {
    // 详情面包屑与实际展示名一致：无 listing 的内置插件（如 node-repl-host）走内置本地化表，
    // 不能回退到 manifest 的英文 slug。
    const pluginBreadcrumbLabel = resolveItemDisplayName(selectedStoreItem, locale);
    const pluginsBreadcrumbLabel = intl.formatMessage({
      id: "settings.plugins.title",
    });
    // Plugin 不打开仅含管理字段的简化弹窗：那会与插件商店详情形成两套内容模型，
    // 导致介绍、Hero、示例提示词与能力清单缺失。这里直接复用权威商店详情页，只注入已安装态高级配置。
    return (
      <section className="space-y-5">
        <Button variant="ghost" data-testid="plugin-settings-detail-back" onClick={closeDetail}>
          {intl.formatMessage({ id: "common.back" })}
        </Button>
        {!inMarketplace ? (
          <SettingsBreadcrumbReporter
            items={
              showMarketplaceBreadcrumb
                ? [
                    { label: pluginsBreadcrumbLabel, onSelect: closeDetail },
                    { label: pluginBreadcrumbLabel },
                  ]
                : [{ label: pluginBreadcrumbLabel }]
            }
            onSectionSelect={showMarketplaceBreadcrumb ? onOpenPluginStore : closeDetail}
          />
        ) : null}
        <PluginStoreDetailView
          item={selectedStoreItem}
          actions={actions}
          onRetryDescribe={() => {}}
          onUsePrompt={(item, prompt) => {
            if (!onCreateTask) return;
            onCreateTask({
              initialPrompt: buildPluginStoreTryPrompt({
                item,
                locale,
                prompt,
              }),
              initialPromptMention: buildPluginStoreTryMention({
                item,
                locale,
              }),
            });
          }}
          advanced={
            selectedPlugin.packageStatus === "missing" ? undefined : (
              <PluginStoreAdvancedSection>
                {pluginWarningsForSelected.length > 0 ? (
                  <div>
                    <div className="mb-2 text-ui-xs font-medium text-foreground">
                      {intl.formatMessage({
                        id: "settings.plugins.detail.warnings",
                      })}
                    </div>
                    <PluginWarningList warnings={pluginWarningsForSelected} />
                  </div>
                ) : null}
                <PluginDetailRow
                  label={intl.formatMessage({
                    id: "settings.plugins.detail.rootPath",
                  })}
                  value={selectedPlugin.rootPath}
                />
                {(selectedPlugin.hookDetails ?? []).length > 0 ? (
                  <PluginHookDetails hooks={selectedPlugin.hookDetails ?? []} />
                ) : null}
                <PluginConfigControls
                  getValue={getPluginOptionValue}
                  isOptionClearPending={(pluginId, key) =>
                    pluginOptionsDrafts[pluginId]?.[key] === null
                  }
                  onClearOption={(pluginId, key, clear) =>
                    setPluginOptionsDrafts((current) => {
                      const nextPluginDrafts = { ...current[pluginId] };
                      if (clear) nextPluginDrafts[key] = null;
                      else delete nextPluginDrafts[key];
                      return {
                        ...current,
                        [pluginId]: nextPluginDrafts,
                      };
                    })
                  }
                  onSave={(plugin) => void savePluginOptions(plugin)}
                  onSetDraft={setPluginOptionDraft}
                  activeOperations={activeOperations}
                  plugin={selectedPlugin}
                  scope={configScope}
                />
              </PluginStoreAdvancedSection>
            )
          }
        />
        <PluginUninstallConfirmDialog
          open={uninstall.pendingPlugin !== null}
          pluginName={
            uninstall.pendingPlugin
              ? resolvePluginDisplayName(
                  storeItemById.get(uninstall.pendingPlugin.id) ?? {
                    name: uninstall.pendingPlugin.name,
                  },
                  locale,
                )
              : ""
          }
          pending={uninstall.uninstalling}
          onCancel={uninstall.cancelUninstall}
          onConfirm={() => void uninstall.confirmUninstall()}
        />
      </section>
    );
  }

  return (
    <section className="space-y-6" aria-labelledby="plugin-installed-title">
      {hasEmptySearchResult ? (
        <EmptyState
          message={intl.formatMessage({
            id: "settings.plugin.plugins.empty",
          })}
        />
      ) : null}
      <div className={hideInstalledGroup ? "hidden" : "space-y-4"}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3
            id="plugin-installed-title"
            className="flex h-7 items-center gap-1.5 text-ui-base font-medium text-foreground"
          >
            {intl.formatMessage({ id: "settings.plugin.plugins.installed" })}
            <span className="text-ui-sm font-normal text-foreground-subtle">
              {visibleInstalledPlugins.length}
            </span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {connectedRemoteSyncTarget ? (
              <ControlHintTooltip
                title={intl.formatMessage({
                  id: "settings.plugins.remoteSync.open",
                })}
              >
                <Button
                  type="button"
                  variant="outline"
                  size="icon-md"
                  aria-label={intl.formatMessage({
                    id: "settings.plugins.remoteSync.open",
                  })}
                  onClick={() => setRemotePluginSyncOpen(true)}
                >
                  <UploadCloud className="size-3.5" aria-hidden="true" />
                </Button>
              </ControlHintTooltip>
            ) : null}
            <SettingsResourceHeaderActions onRefresh={() => void refreshAfterPluginChange()} />
            <PluginUpdateAllButton
              items={updateAllItems}
              actions={actions}
              pending={updatingAll}
              onUpdateAll={(pluginIds) => void handleUpdateAll(pluginIds)}
            />
            {configScope === "user" && onAdd ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  data-testid={TID_PLUGIN_STORE_BROWSE}
                  onClick={onAdd}
                >
                  {intl.formatMessage({ id: "chat.plugins.browseMarketplace" })}
                </Button>
                <PluginAddMenu
                  testId="plugin-settings-add"
                  onCreateTask={onCreateTask}
                  isWebRemoteControl={isWebRemoteControl}
                  onAddMarketplace={() => onOpenPluginStore(undefined, "add-marketplace")}
                />
              </>
            ) : null}
          </div>
        </div>
        {configScope === "workspace" && target ? (
          <div
            className="rounded-lg border border-border bg-card px-3 py-2 text-ui-sm text-foreground-subtle"
            data-testid="plugin-settings-workspace-scope-hint"
          >
            {intl.formatMessage({ id: "settings.plugins.scope.workspaceHint" })}
          </div>
        ) : null}
        {connectedRemoteSyncTarget ? (
          <div className="rounded-lg border border-border bg-card px-3 py-2 text-ui-base text-foreground-subtle">
            {intl.formatMessage(
              { id: "settings.plugins.remoteContext" },
              { target: remotePluginSyncTargetLabel },
            )}
          </div>
        ) : null}
        {!target ? (
          <EmptyState
            message={intl.formatMessage({
              id: "settings.plugin.noWorkspace",
            })}
          />
        ) : !targetServiceResolution.rpcReady ? (
          <PluginLoadingState label={intl.formatMessage({ id: "common.connecting" })} />
        ) : loading && visiblePlugins.length === 0 ? (
          <PluginLoadingState label={intl.formatMessage({ id: "common.loading" })} />
        ) : visibleInstalledPlugins.length > 0 ? (
          renderPluginRows(visibleInstalledPlugins)
        ) : installedPluginCount === 0 && !showUnavailableComputerUse ? (
          <PluginInstallEmptyState
            title={intl.formatMessage({
              id: "settings.plugin.plugins.emptyInstalledTitle",
            })}
            description={intl.formatMessage({
              id: "settings.plugin.plugins.emptyInstalledDescription",
            })}
            actions={
              onAdd ? (
                <Button type="button" variant="default" size="lg" onClick={onAdd}>
                  <Plus aria-hidden="true" data-icon="inline-start" />
                  {intl.formatMessage({
                    id: "chat.plugins.browseMarketplace",
                  })}
                </Button>
              ) : undefined
            }
          />
        ) : null}
      </div>
      {!hasEmptySearchResult && visibleBuiltInPlugins.length > 0 ? (
        <div className="space-y-4">
          <h3 className="flex h-7 items-center gap-1.5 text-ui-base font-medium text-foreground">
            {intl.formatMessage({ id: "settings.plugin.plugins.builtIn" })}
            <span className="text-ui-sm font-normal text-foreground-subtle">
              {visibleBuiltInPlugins.length}
            </span>
          </h3>
          {renderPluginRows(visibleBuiltInPlugins)}
        </div>
      ) : null}
      {showUnavailableComputerUse ? (
        <div className="space-y-4">
          <h3 className="flex h-7 items-center text-ui-base font-medium text-foreground">
            {intl.formatMessage({
              id: "settings.computerUse.unsupported.group",
            })}
          </h3>
          {renderUnavailableComputerUse()}
        </div>
      ) : null}
      <PluginUninstallConfirmDialog
        open={uninstall.pendingPlugin !== null}
        pluginName={
          uninstall.pendingPlugin
            ? resolvePluginDisplayName(
                storeItemById.get(uninstall.pendingPlugin.id) ?? {
                  name: uninstall.pendingPlugin.name,
                },
                locale,
              )
            : ""
        }
        pending={uninstall.uninstalling}
        onCancel={uninstall.cancelUninstall}
        onConfirm={() => void uninstall.confirmUninstall()}
      />
      <RemoteSyncDialogs
        canSyncSkills={false}
        canSyncMcp={false}
        canSyncPlugins={Boolean(connectedRemoteSyncTarget && target?.workspacePath)}
        skillOpen={false}
        mcpOpen={false}
        pluginOpen={remotePluginSyncOpen}
        onSkillOpenChange={() => {}}
        onMcpOpenChange={() => {}}
        onPluginOpenChange={setRemotePluginSyncOpen}
        localPluginSyncService={baseServices.pluginSyncService}
        remotePluginSyncService={targetServiceResolution.services.pluginSyncService}
        localZCodeAgentService={baseServices.zcodeAgentService}
        remoteZCodeAgentService={targetServiceResolution.services.zcodeAgentService}
        remoteTarget={connectedRemoteSyncTarget}
        skillWorkspacePath=""
        mcpWorkspacePath=""
        pluginWorkspacePath={target?.workspacePath ?? ""}
        pluginLocalWorkspacePath={target?.localWorkspacePath}
        workspaceIdentity={target?.workspaceIdentity}
        onSkillsSynced={() => {}}
        onMcpSynced={() => {}}
        onPluginsSynced={refreshAfterPluginChange}
      />
    </section>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-ui-base text-foreground-subtle">
      {message}
    </div>
  );
}

export function PluginsSection({
  isDesktop = false,
  isMacDesktop = false,
  isWindowsDesktop = false,
  isWebRemoteControl = false,
  initialTab = "plugins",
  initialScopeKey,
  mode = "plugin",
  workspacePath,
  workspaceIdentity,
  onCreateTask,
  onOpenPluginStore,
  showMarketplaceBreadcrumb = false,
  inMarketplace = false,
  onScopeChange,
  onOpenUi,
}: PluginsSectionProps) {
  const { intl } = useZCodeIntl();
  const storeActiveWorkspacePath = useTabStore((state) => state.activeWorkspacePath);
  const storeActiveWorkspaceIdentity = useTabStore((state) => state.activeWorkspaceIdentity);
  const activeWorkspacePath = workspacePath ?? storeActiveWorkspacePath;
  const activeWorkspaceIdentity = workspaceIdentity ?? storeActiveWorkspaceIdentity ?? undefined;
  const handleScopeFallback = useCallback(() => {
    // 市场返回记录的是具体 workspace identity；目标已关闭或断连时，
    // 静默选中 User 会让用户误以为 Workspace 配置仍在展示，因此提示并显式切换。
    toast(intl.formatMessage({ id: "settings.plugin.scopeUnavailableFallback" }));
  }, [intl]);
  // Scope 状态唯一 owner：按设备分组、默认选中当前 workspace 所在设备的「用户」，
  // 远端「用户」经该设备的 source-settings attachment 读写，离线时 fail-closed。
  const scope = useSettingsScope({
    workspacePath: activeWorkspacePath,
    workspaceIdentity: activeWorkspaceIdentity,
    initialScopeKey,
    onFallback: handleScopeFallback,
  });
  const selectedScopeKey = scope.selectedScopeKey;
  // 分区与表单只看到选中设备的项目；设备内「用户」统一写作 "user"。
  const workspaceTabs = scope.deviceTargets;
  const localScopeKey = scope.toLocalScopeKey(selectedScopeKey);
  const userScope = scope.user;
  const userScopeTarget = userScope.status === "ready" ? userScope.target : null;
  const userScopeServices = userScope.status === "ready" ? userScope.unscopedServices : undefined;
  const userScopeAuthorityKey =
    userScope.status === "ready" ? userScope.cacheAuthorityKey : undefined;
  const fixedTab: PluginTabTarget | null =
    mode === "market"
      ? "plugins"
      : mode === "mcp"
        ? "mcps"
        : mode === "skill"
          ? "skills"
          : mode === "command"
            ? "commands"
            : null;
  const [interactiveTab, setInteractiveTab] = useState<PluginTab>(() =>
    normalizePluginTab(initialTab),
  );
  useEffect(() => setInteractiveTab(normalizePluginTab(initialTab)), [initialTab]);
  // 商店管理视图需要把当前 scope 回报给外层，切回商店时保持一致。
  useEffect(() => {
    onScopeChange?.(selectedScopeKey);
  }, [onScopeChange, selectedScopeKey]);
  const selectedTab = fixedTab ?? interactiveTab;
  const [searchQueries, setSearchQueries] = useState<Record<PluginTabTarget, string>>({
    plugins: "",
    mcps: "",
    skills: "",
    commands: "",
  });
  const [capabilityCounts, setCapabilityCounts] = useState<Record<PluginTabTarget, number>>({
    plugins: 0,
    mcps: 0,
    skills: 0,
    commands: 0,
  });
  const [mcpEditorOpen, setMcpEditorOpen] = useState(false);
  const [skillDetailOpen, setSkillDetailOpen] = useState(false);
  const [mcpFormScopeKey, setMcpFormScopeKey] = useState<string | null>(null);
  const [pluginDetailOpen, setPluginDetailOpen] = useState(false);
  const [commandEditorOpen, setCommandEditorOpen] = useState(false);
  const [commandFormScopeKey, setCommandFormScopeKey] = useState<string | null>(null);
  const activeSearchQuery = searchQueries[selectedTab];
  const selectedScope: PluginScope = useMemo(() => {
    const resolution = scope.resolution;
    return resolution.status === "ready" && resolution.kind === "workspace"
      ? { kind: "workspace", key: resolution.key, tab: resolution.target }
      : { kind: "user", key: "user" };
  }, [scope.resolution]);
  // 插件商店作用于当前 workspace 的 Host；只有选中当前 workspace 所在设备的「用户」时提供入口，
  // 否则在商店里安装会写到另一台设备。
  const marketplaceAvailable = selectedScope.kind === "user" && scope.isActiveWorkspaceDevice;
  const openPluginStoreForSelectedScope = useCallback(
    (_returnScopeKey?: string, intent?: "add-marketplace") => {
      // Workspace 是已安装 Plugin 的配置视图，不提供 Marketplace 入口；市场只在 User
      // 视图中负责 package/cache 生命周期。
      if (!marketplaceAvailable) return;
      onOpenPluginStore("user", intent);
    },
    [marketplaceAvailable, onOpenPluginStore],
  );
  const target = selectedScope.kind === "workspace" ? selectedScope.tab : userScopeTarget;
  const effectiveMcpScopeKey = mcpEditorOpen && mcpFormScopeKey ? mcpFormScopeKey : localScopeKey;
  const effectiveMcpWorkspace = workspaceTabs.find(
    (tab) => workspaceKey(tab) === effectiveMcpScopeKey,
  );
  // 编辑器锁定的 Workspace 断连后，回退 userScopeTarget 会把保存请求发到
  // 另一个项目。失效当帧先移除写入目标，随后 effect 关闭编辑器，避免配置写错位置。
  const mcpEditorWorkspaceMissing = Boolean(
    mcpEditorOpen && mcpFormScopeKey && mcpFormScopeKey !== "user" && !effectiveMcpWorkspace,
  );
  const mcpTarget = mcpEditorWorkspaceMissing ? null : (effectiveMcpWorkspace ?? userScopeTarget);
  const effectiveCommandScopeKey =
    commandEditorOpen && commandFormScopeKey ? commandFormScopeKey : localScopeKey;
  const effectiveCommandWorkspace = workspaceTabs.find(
    (tab) => workspaceKey(tab) === effectiveCommandScopeKey,
  );
  const commandEditorWorkspaceMissing = Boolean(
    commandEditorOpen &&
    commandFormScopeKey &&
    commandFormScopeKey !== "user" &&
    !effectiveCommandWorkspace,
  );
  const commandTarget = commandEditorWorkspaceMissing
    ? null
    : (effectiveCommandWorkspace ?? userScopeTarget);

  useEffect(() => {
    if (!mcpEditorWorkspaceMissing) return;
    setMcpEditorOpen(false);
    setMcpFormScopeKey(null);
  }, [mcpEditorWorkspaceMissing]);

  useEffect(() => {
    if (!commandEditorWorkspaceMissing) return;
    setCommandEditorOpen(false);
    setCommandFormScopeKey(null);
  }, [commandEditorWorkspaceMissing]);

  // 选中设备离线或 attachment 未就绪时不渲染任何列表：读写一律失败并提示，不显示旧快照。
  const scopeBlocked = resolveSettingsScopeBlock(scope, selectedScope.kind === "user");
  const blockedNotice = scopeBlocked ? (
    <SettingsScopeBlockedNotice state={scopeBlocked} device={scope.device} />
  ) : null;
  const selectedTargetKey = target ? workspaceKey(target) : "";

  const updatePluginCount = useCallback(
    (count: number) => {
      setCapabilityCounts((current) =>
        current.plugins === count ? current : { ...current, plugins: count },
      );
    },
    [selectedScope.key, selectedTargetKey],
  );
  const updateMcpCount = useCallback(
    (count: number) => {
      setCapabilityCounts((current) =>
        current.mcps === count ? current : { ...current, mcps: count },
      );
    },
    [selectedScope.key, selectedTargetKey],
  );
  const updateSkillCount = useCallback(
    (count: number) => {
      setCapabilityCounts((current) =>
        current.skills === count ? current : { ...current, skills: count },
      );
    },
    [selectedScope.key, selectedTargetKey],
  );
  const updateCommandCount = useCallback(
    (count: number) => {
      setCapabilityCounts((current) =>
        current.commands === count ? current : { ...current, commands: count },
      );
    },
    [selectedScope.key, selectedTargetKey],
  );
  const handleMcpEditorOpenChange = useCallback((open: boolean) => {
    setMcpEditorOpen(open);
    if (!open) setMcpFormScopeKey(null);
  }, []);

  return (
    <SettingsScopeDeviceProvider
      device={scope.device}
      userAvailable={scope.user.status !== "unavailable"}
    >
      <div className="space-y-6">
        {mode === "plugin" &&
        showMarketplaceBreadcrumb &&
        !pluginDetailOpen &&
        !mcpEditorOpen &&
        !skillDetailOpen ? (
          <SettingsBreadcrumbReporter
            items={[
              {
                label: intl.formatMessage({
                  id: "settings.plugins.title",
                }),
              },
            ]}
            onSectionSelect={openPluginStoreForSelectedScope}
          />
        ) : null}
        <Tabs
          value={selectedTab}
          onValueChange={(value) => {
            if (mode === "plugin") {
              setInteractiveTab(normalizePluginTab(value as PluginTabTarget));
            }
          }}
        >
          {!mcpEditorOpen && !pluginDetailOpen && !commandEditorOpen ? (
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <PluginScopeMenu
                  align="start"
                  groups={scope.groups}
                  selectedScopeKey={selectedScopeKey}
                  selectedDevice={scope.device}
                  triggerTestId="plugin-settings-scope-trigger"
                  userOptionTestId="plugin-settings-scope-user-option"
                  workspaceOptionTestIdPrefix="plugin-settings-scope-option"
                  onScopeKeyChange={scope.setSelectedScopeKey}
                />
                <div className="hidden h-4 w-px bg-border sm:block" aria-hidden="true" />
                {mode === "plugin" ? (
                  <TabsList variant="line" className="h-7 max-w-full gap-1 overflow-x-auto p-0">
                    <TabsTrigger
                      value="plugins"
                      className="h-7 flex-none rounded-full px-3 hover:bg-hover data-active:!bg-selected data-active:hover:!bg-hover after:hidden"
                    >
                      {intl.formatMessage({
                        id: "settings.plugin.tab.plugins",
                      })}
                      <span className={getPluginTabCountClass("plugins", selectedTab)}>
                        {capabilityCounts.plugins}
                      </span>
                    </TabsTrigger>
                    <TabsTrigger
                      value="mcps"
                      className="h-7 flex-none rounded-full px-3 hover:bg-hover data-active:!bg-selected data-active:hover:!bg-hover after:hidden"
                    >
                      {intl.formatMessage({
                        id: "settings.plugin.tab.mcps",
                      })}
                      <span className={getPluginTabCountClass("mcps", selectedTab)}>
                        {capabilityCounts.mcps}
                      </span>
                    </TabsTrigger>
                    <TabsTrigger
                      value="skills"
                      className="h-7 flex-none rounded-full px-3 hover:bg-hover data-active:!bg-selected data-active:hover:!bg-hover after:hidden"
                    >
                      {intl.formatMessage({
                        id: "settings.plugin.tab.skills",
                      })}
                      <span className={getPluginTabCountClass("skills", selectedTab)}>
                        {capabilityCounts.skills}
                      </span>
                    </TabsTrigger>
                  </TabsList>
                ) : (
                  <div
                    data-independent-capability-count="true"
                    className="flex h-7 items-center gap-1 px-3 text-ui-base font-medium text-foreground"
                  >
                    <span>
                      {intl.formatMessage({
                        id:
                          mode === "market"
                            ? "settings.plugin.tab.plugins"
                            : mode === "mcp"
                              ? "settings.plugin.tab.mcps"
                              : mode === "skill"
                                ? "settings.plugin.tab.skills"
                                : "settings.plugin.tab.commands",
                      })}
                    </span>
                    <span className="text-ui-sm text-foreground-subtle">
                      {mode === "market"
                        ? capabilityCounts.plugins
                        : mode === "mcp"
                          ? capabilityCounts.mcps
                          : mode === "skill"
                            ? capabilityCounts.skills
                            : capabilityCounts.commands}
                    </span>
                  </div>
                )}
              </div>
              <SettingsSearchInput
                data-testid="plugin-settings-search"
                containerClassName="w-full sm:ms-auto sm:w-64"
                clearLabel={intl.formatMessage({ id: "settings.search.clear" })}
                value={activeSearchQuery}
                onClear={() => {
                  setSearchQueries((current) => ({
                    ...current,
                    [selectedTab]: "",
                  }));
                }}
                onChange={(event) => {
                  const value = event.target.value;
                  setSearchQueries((current) => ({
                    ...current,
                    [selectedTab]: value,
                  }));
                }}
                placeholder={intl.formatMessage({
                  id:
                    selectedTab === "plugins"
                      ? "settings.plugin.plugins.searchPlaceholder"
                      : selectedTab === "mcps"
                        ? "settings.mcp.searchPlaceholder"
                        : selectedTab === "skills"
                          ? "settings.skills.searchPlaceholder"
                          : "settings.commands.searchPlaceholder",
                })}
              />
            </div>
          ) : null}
          {mode === "plugin" || mode === "market" ? (
            <TabsContent
              forceMount
              value="plugins"
              className={
                pluginDetailOpen
                  ? "data-[state=inactive]:hidden"
                  : "mt-6 data-[state=inactive]:hidden"
              }
            >
              {blockedNotice ?? (
                <PluginList
                  inMarketplace={inMarketplace}
                  onOpenUi={onOpenUi}
                  target={target}
                  configScope={selectedScope.kind === "user" ? "user" : "workspace"}
                  isDesktop={isDesktop}
                  isMacDesktop={isMacDesktop}
                  isWindowsDesktop={isWindowsDesktop}
                  isWebRemoteControl={isWebRemoteControl}
                  searchQuery={searchQueries.plugins}
                  onAdd={marketplaceAvailable ? openPluginStoreForSelectedScope : undefined}
                  onCreateTask={onCreateTask}
                  onDetailOpenChange={setPluginDetailOpen}
                  onOpenPluginStore={openPluginStoreForSelectedScope}
                  showMarketplaceBreadcrumb={showMarketplaceBreadcrumb}
                  onVisibleCountChange={updatePluginCount}
                  unscopedServices={selectedScope.kind === "user" ? userScopeServices : undefined}
                  cacheAuthorityKey={
                    selectedScope.kind === "user" ? userScopeAuthorityKey : undefined
                  }
                />
              )}
            </TabsContent>
          ) : null}
          {mode === "plugin" || mode === "mcp" ? (
            <TabsContent
              forceMount
              value="mcps"
              className={
                mcpEditorOpen ? "data-[state=inactive]:hidden" : "mt-6 data-[state=inactive]:hidden"
              }
            >
              {blockedNotice ??
                (mcpTarget ? (
                  <McpSettingsSection
                    workspacePath={mcpTarget.workspacePath}
                    workspaceIdentity={mcpTarget.workspaceIdentity}
                    remoteSessionId={mcpTarget.remoteSessionId}
                    remoteTarget={mcpTarget.remoteTarget}
                    localWorkspacePath={mcpTarget.localWorkspacePath}
                    isWebRemoteControl={isWebRemoteControl}
                    scopeFilter={effectiveMcpScopeKey === "user" ? "user" : "workspace"}
                    parentScopeKey={localScopeKey}
                    workspaceTabs={workspaceTabs}
                    searchQuery={searchQueries.mcps}
                    onVisibleCountChange={updateMcpCount}
                    onEditorOpenChange={handleMcpEditorOpenChange}
                    onFormScopeKeyChange={setMcpFormScopeKey}
                    onOpenPluginStore={
                      marketplaceAvailable ? openPluginStoreForSelectedScope : undefined
                    }
                    showMarketplaceBreadcrumb={showMarketplaceBreadcrumb}
                  />
                ) : (
                  <EmptyState
                    message={intl.formatMessage({
                      id: "settings.plugin.noWorkspace",
                    })}
                  />
                ))}
            </TabsContent>
          ) : null}
          {mode === "plugin" || mode === "skill" ? (
            <TabsContent forceMount value="skills" className="mt-6 data-[state=inactive]:hidden">
              {blockedNotice ??
                (target ? (
                  <SkillsSection
                    workspacePath={target.workspacePath}
                    workspaceIdentity={target.workspaceIdentity}
                    remoteSessionId={target.remoteSessionId}
                    remoteTarget={target.remoteTarget}
                    isWebRemoteControl={isWebRemoteControl}
                    scopeFilter={selectedScope.kind === "user" ? "user" : "workspace"}
                    searchQuery={searchQueries.skills}
                    onCreateTask={onCreateTask}
                    onDetailOpenChange={setSkillDetailOpen}
                    onOpenPluginStore={
                      marketplaceAvailable ? openPluginStoreForSelectedScope : undefined
                    }
                    showMarketplaceBreadcrumb={showMarketplaceBreadcrumb}
                    reportDetailBreadcrumb={mode === "plugin"}
                    onVisibleCountChange={updateSkillCount}
                  />
                ) : (
                  <EmptyState
                    message={intl.formatMessage({
                      id: "settings.plugin.noWorkspace",
                    })}
                  />
                ))}
            </TabsContent>
          ) : null}
          {mode === "command" ? (
            <TabsContent
              forceMount
              value="commands"
              className={
                commandEditorOpen
                  ? "data-[state=inactive]:hidden"
                  : "mt-6 data-[state=inactive]:hidden"
              }
            >
              {blockedNotice ??
                (commandTarget ? (
                  <CommandsSection
                    workspacePath={commandTarget.workspacePath}
                    workspaceIdentity={commandTarget.workspaceIdentity}
                    scopeFilter={effectiveCommandScopeKey === "user" ? "user" : "workspace"}
                    parentScopeKey={localScopeKey}
                    workspaceTabs={workspaceTabs}
                    searchQuery={searchQueries.commands}
                    onVisibleCountChange={updateCommandCount}
                    onEditorOpenChange={handleMcpEditorOpenChange}
                    onFormScopeKeyChange={setCommandFormScopeKey}
                  />
                ) : (
                  <EmptyState
                    message={intl.formatMessage({
                      id: "settings.plugin.noWorkspace",
                    })}
                  />
                ))}
            </TabsContent>
          ) : null}
        </Tabs>
      </div>
    </SettingsScopeDeviceProvider>
  );
}
