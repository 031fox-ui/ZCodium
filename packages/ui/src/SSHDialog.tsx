/* eslint-disable max-lines -- 远程连接向导的状态编排暂集中在同一组件，后续有独立拆分计划。 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  createUuid,
  DEFAULT_REMOTE_ASSET_INSTALL_MODE,
  SOURCE_SERVER_INSTALL_REQUIRED_ERROR_CODE,
  type ConnectionProfile,
  type RemoteConnectionContext,
  type RemoteTarget,
  type RemoteWorkspaceSessionEntry,
  type SSHConfigAliasOption,
} from "@zcode/shared";
import {
  TID_SSH_CONNECT_TRIGGER,
  TID_SSH_DIALOG,
  TID_SSH_ERROR,
  TID_SSH_SUCCESS,
} from "@zcode/shared";
import type { ISourceServerManagementService } from "@zcode/services";
import { AlertTriangleIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogHeader } from "@/components/ui/dialog.js";
import { useCancelPendingRemoteConnection } from "@/hooks/useCancelPendingRemoteConnection.js";
import { useConfirmDialog } from "@/hooks/useConfirmDialog.js";
import { useRemoteConnectionForm } from "@/hooks/useRemoteConnectionForm.js";
import { useRemoteConnectionLogs } from "@/hooks/useRemoteConnectionLogs.js";
import { useSourceServerManagementSnapshot } from "@/hooks/useSourceServerManagementSnapshot.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { getErrorMessage } from "@/lib/errorMessage.js";
import {
  buildRemoteTarget,
  buildRemoteTargetFromProfile,
  collectRemoteFormFieldErrors,
  formatRemoteDraftPreview,
  getRemoteWizardStepCopy,
  withDefaultRemoteResourcePackages,
} from "@/lib/remoteConnectionWizard.js";
import {
  getRemoteConnectionCompletionDialogState,
  getRemoteConnectionDirectoryFailureState,
  isRemoteConnectionFlowActive,
  shouldResetRemoteConnectionOnOpen,
} from "@/lib/remoteConnectionDialogState.js";
import { logger } from "@/logger.js";
import {
  RemoteConnectionConnectingStep,
  RemoteConnectionDirectoryStep,
  RemoteConnectionSettingsStep,
  getRecentRemoteWorkspaceHistory,
} from "@/RemoteConnectionDialogContent.js";
import {
  RemoteConnectionWizardHeader,
  type RemoteWizardStep,
} from "@/RemoteConnectionWizardChrome.js";
import { RemoteConnectionSelection } from "@/remote-connection/RemoteConnectionSelection.js";
import { useRemoteWorkspaceSessionStore } from "@/store/remoteWorkspaceSessionStore.js";
import { useBaseWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import type { VariantProps } from "class-variance-authority";
import { buildRemoteConnectionProgress } from "@/remote-connection-flow/index.js";
import { usePublishRemoteConnectionProgress } from "@/remote-connection-flow/ui/RemoteConnectionProgress.js";
import type { AppSettingsConversationWorkspaceMap } from "@/remote/remoteWorkspaceProjection.js";

interface RemoteConnectionDialogProps {
  onConnect: (
    options: RemoteTarget,
    requestId?: string,
    context?: RemoteConnectionContext,
  ) => Promise<string>;
  onSelectProject: (sessionId: string, path: string, localWorkspacePath?: string) => Promise<void>;
  onCancelSession: (sessionId: string) => Promise<void>;
  localWorkspacePath?: string;
  trigger?: ReactNode;
  triggerVariant?: VariantProps<typeof buttonVariants>["variant"];
  triggerSize?: VariantProps<typeof buttonVariants>["size"];
  triggerClassName?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTriggerWhenClosed?: boolean;
  isWindowsDesktop?: boolean;
  remoteWorkspaceSessions?: RemoteWorkspaceSessionEntry[];
  onFlowActiveChange?: (active: boolean) => void;
  onFlowRequestIdChange?: (requestId: string | null) => void;
  preferredKind?: RemoteTarget["kind"];
  preferredWslDistro?: string;
  /** 从设置 › 远程设备进入时为设备管理入口：不显示步骤条，表单可切换连接类型并返回即关闭。 */
  completion?: "device-management";
  sourceManagement?: ISourceServerManagementService;
  remoteConversationWorkspaceBySourceServerId?: AppSettingsConversationWorkspaceMap;
}

export function RemoteConnectionDialog({
  onConnect,
  onSelectProject,
  onCancelSession,
  localWorkspacePath,
  trigger,
  triggerVariant = "outline",
  triggerSize = "sm",
  triggerClassName,
  open: controlledOpen,
  onOpenChange,
  hideTriggerWhenClosed = false,
  isWindowsDesktop = false,
  remoteWorkspaceSessions = [],
  onFlowActiveChange,
  onFlowRequestIdChange,
  preferredKind,
  preferredWslDistro,
  completion,
  sourceManagement,
  remoteConversationWorkspaceBySourceServerId,
}: RemoteConnectionDialogProps) {
  const { intl } = useZCodeIntl();
  const confirmDialog = useConfirmDialog();
  const cancelPendingRemoteConnection = useCancelPendingRemoteConnection();
  const deviceManagement = completion === "device-management";
  const initialStepForOpen = useCallback((): RemoteWizardStep => {
    // 官方 addingDevice：设备管理入口没有指定目标时直接进默认 SSH 表单，不展示设备选择首屏。
    return preferredKind || deviceManagement ? "settings" : "device";
  }, [deviceManagement, preferredKind]);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [validationAttempt, setValidationAttempt] = useState(0);
  const [currentStep, setCurrentStep] = useState<RemoteWizardStep>(initialStepForOpen);
  const [connectedSessionId, setConnectedSessionId] = useState<string | null>(null);
  const [connectingRequestId, setConnectingRequestId] = useState<string | null>(null);
  const [pendingRemoteTarget, setPendingRemoteTarget] = useState<RemoteTarget | null>(null);
  const [selectingDirectory, setSelectingDirectory] = useState(false);
  const [activeProfileName, setActiveProfileName] = useState<string | undefined>(undefined);
  const [directoryPath, setDirectoryPath] = useState("");
  const selectingDirectoryRef = useRef(false);
  const screenRef = useRef<HTMLDivElement>(null);
  const { connectionLogs, resetConnectionLogs } = useRemoteConnectionLogs(connectingRequestId);
  const open = controlledOpen ?? uncontrolledOpen;
  const { snapshot, refresh: refreshSnapshot } = useSourceServerManagementSnapshot(
    sourceManagement,
    { enabled: open },
  );
  const {
    kind,
    host,
    port,
    username,
    sshAuthMethod,
    assetInstallMode,
    password,
    privateKeyPath,
    privateKeyPassphrase,
    wslDistro,
    wslUser,
    dockerContainer,
    manualDockerContainer,
    serverUrl,
    serverName,
    serverToken,
    serverWorkspacePath,
    sshConfigAliases,
    sshConfigAliasesLoading,
    sshConfigAliasesError,
    selectedSshConfigAlias,
    dockerAvailable,
    wslDistros,
    dockerContainers,
    availableKinds,
    setKind,
    setHost,
    setPort,
    setUsername,
    setSshAuthMethod,
    setAssetInstallMode,
    setPassword,
    setPrivateKeyPath,
    setPrivateKeyPassphrase,
    setWslDistro,
    setWslUser,
    setDockerContainer,
    setManualDockerContainer,
    setServerUrl,
    setServerName,
    setServerToken,
    setServerWorkspacePath,
    refreshDockerContainers,
    applySshConfigAlias,
    clearSelectedSshConfigAlias,
    currentRuntimeOptionsLoading,
    currentRuntimeOptionsError,
    discoveryLoading,
  } = useRemoteConnectionForm({
    open,
    isWindowsDesktop,
    preferredKind,
    preferredWslDistro,
    // 选择首屏需要一次发现全部类型候选；设备管理表单只发现当前类型，切换类型后再发现。
    discoverAll: !deviceManagement,
  });
  const directoryBrowserServices = useRemoteWorkspaceSessionStore((state) =>
    connectedSessionId ? (state.sessionsById[connectedSessionId]?.services ?? null) : null,
  );
  const progressSourceServerId = useRemoteWorkspaceSessionStore((state) =>
    connectedSessionId ? state.sessionsById[connectedSessionId]?.sourceServerId : undefined,
  );
  const recognizedServer = progressSourceServerId
    ? snapshot?.servers.find((server) => server.sourceServerId === progressSourceServerId)
    : undefined;
  const recognizedDeviceName = recognizedServer?.displayName;
  const recognizedDeviceVersion = recognizedServer?.lastSeenVersion;
  const recentRemoteDirectories = useMemo(() => {
    if (!progressSourceServerId || !snapshot) return [];
    return getRecentRemoteWorkspaceHistory(
      snapshot.workspaceHistory.filter((entry) => entry.sourceServerId === progressSourceServerId),
      remoteConversationWorkspaceBySourceServerId,
    )
      .slice(0, 6)
      .map((entry) => ({ path: entry.workspacePath }));
  }, [progressSourceServerId, snapshot, remoteConversationWorkspaceBySourceServerId]);
  const baseServices = useBaseWorkspaceServices();
  const flowSnapshot = useMemo(
    () => ({
      currentStep,
      loading,
      connectedSessionId,
    }),
    [connectedSessionId, currentStep, loading],
  );
  const flowActive = isRemoteConnectionFlowActive(flowSnapshot);

  useEffect(() => {
    onFlowActiveChange?.(flowActive);
  }, [flowActive, onFlowActiveChange]);

  // 打开后焦点跟随新屏移动；已聚焦在屏内时不抢焦点。
  useEffect(() => {
    if (!open) return;
    if (screenRef.current?.contains(document.activeElement)) return;
    screenRef.current
      ?.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled), [tabindex="0"]')
      ?.focus();
  }, [open, currentStep]);

  const updateConnectingRequestId = useCallback(
    (requestId: string | null) => {
      setConnectingRequestId(requestId);
      onFlowRequestIdChange?.(requestId);
    },
    [onFlowRequestIdChange],
  );

  const applyOpenState = (nextOpen: boolean) => {
    onOpenChange?.(nextOpen);
    if (controlledOpen === undefined) {
      setUncontrolledOpen(nextOpen);
    }
  };

  const resetFeedback = () => {
    setError("");
    setValidationAttempt(0);
  };

  const resetDraftFields = () => {
    setHost("");
    setPort("");
    setUsername("");
    setPassword("");
    setPrivateKeyPath("");
    setPrivateKeyPassphrase("");
    setWslDistro("");
    setWslUser("");
    setDockerContainer("");
    setManualDockerContainer("");
    setServerUrl("");
    setServerName("");
    setServerToken("");
    setServerWorkspacePath("");
    clearSelectedSshConfigAlias();
  };

  const resetDirectorySelectionState = useCallback(() => {
    selectingDirectoryRef.current = false;
    setSelectingDirectory(false);
  }, []);

  const handleCancelSession = useCallback(
    async (sessionId: string) => {
      try {
        await onCancelSession(sessionId);
      } catch (sessionError) {
        logger.warn("[SSHDialog] 释放未确认的远程 session 失败:", {
          sessionId,
          error: sessionError,
        });
      }
    },
    [onCancelSession],
  );

  const closeDialog = useCallback(
    (options?: { preserveSession?: boolean }) => {
      const sessionId = connectedSessionId;
      if (!options?.preserveSession && sessionId) {
        void handleCancelSession(sessionId);
      } else if (!options?.preserveSession && loading && currentStep === "connecting") {
        // 连接过程里 sessionId 尚未返回时，关闭弹窗会只重置 UI；这里补上显式取消，确保后台下载同步停止。
        void cancelPendingRemoteConnection(connectingRequestId ?? undefined);
      }
      resetFeedback();
      setLoading(false);
      resetDirectorySelectionState();
      resetConnectionLogs();
      setCurrentStep(initialStepForOpen());
      setConnectedSessionId(null);
      setPendingRemoteTarget(null);
      setActiveProfileName(undefined);
      setDirectoryPath("");
      updateConnectingRequestId(null);
      applyOpenState(false);
    },
    [
      cancelPendingRemoteConnection,
      connectedSessionId,
      connectingRequestId,
      currentStep,
      handleCancelSession,
      initialStepForOpen,
      loading,
      resetDirectorySelectionState,
      updateConnectingRequestId,
    ],
  );

  const confirmRemoteFlowDiscard = useCallback(async () => {
    if (currentStep === "connecting" && loading) {
      return confirmDialog({
        title: intl.formatMessage({ id: "remote.connectingConfirmTitle" }),
        description: intl.formatMessage({
          id: "remote.connectingConfirmDescription",
        }),
        confirmLabel: intl.formatMessage({ id: "remote.stopConnecting" }),
        cancelLabel: intl.formatMessage({ id: "common.cancel" }),
      });
    }
    if (!connectedSessionId) {
      return true;
    }
    return confirmDialog({
      title: intl.formatMessage({ id: "remote.connectedConfirmTitle" }),
      description: intl.formatMessage({
        id: "remote.connectedConfirmDescription",
      }),
      confirmLabel: intl.formatMessage({ id: "remote.leaveConnectedSession" }),
      cancelLabel: intl.formatMessage({ id: "common.cancel" }),
    });
  }, [confirmDialog, connectedSessionId, currentStep, intl, loading]);

  const handleCloseRequest = useCallback(async () => {
    const confirmed = await confirmRemoteFlowDiscard();
    if (!confirmed) {
      return;
    }
    closeDialog();
  }, [closeDialog, confirmRemoteFlowDiscard]);

  const progressActionsRef = useRef({
    resume: () => applyOpenState(true),
    cancel: handleCloseRequest,
  });
  progressActionsRef.current = { resume: () => applyOpenState(true), cancel: handleCloseRequest };
  const resumeProgress = useCallback(() => progressActionsRef.current.resume(), []);
  const cancelProgress = useCallback(() => progressActionsRef.current.cancel(), []);
  const connectionProgress = useMemo(
    () =>
      buildRemoteConnectionProgress({
        currentStep,
        loading,
        selectingDirectory,
        open,
        error,
        connectedSessionId,
        connectingRequestId,
        pendingRemoteTarget,
        connectionLogs,
        sourceServerId: progressSourceServerId,
        onResume: resumeProgress,
        onCancel: cancelProgress,
      }),
    [
      currentStep,
      loading,
      selectingDirectory,
      open,
      error,
      connectedSessionId,
      connectingRequestId,
      pendingRemoteTarget,
      connectionLogs,
      progressSourceServerId,
      resumeProgress,
      cancelProgress,
    ],
  );
  // 只发布脱敏展示；安装确认、离线资源、取消和目录 canonical bind 均继续由原路径处理。
  usePublishRemoteConnectionProgress(connectionProgress);

  const startRemoteConnection = async (target: RemoteTarget) => {
    const nextTarget = withDefaultRemoteResourcePackages(target);

    if (loading) {
      // React 还没来得及把按钮置 disabled 时，快速重复点击会启动多个 SSH host process。
      // 这里在事件入口再做一次并发保护，避免同一个 dialog 产生多条部署流并把上传进度混在一起。
      return;
    }

    setPendingRemoteTarget(nextTarget);
    setLoading(true);
    const requestId = createUuid();
    updateConnectingRequestId(requestId);
    resetFeedback();
    resetConnectionLogs();
    setCurrentStep("connecting");
    try {
      let sessionId: string;
      try {
        sessionId = await onConnect(nextTarget, requestId);
      } catch (failure) {
        // #68：R3 拒绝未经确认的新装是正确保护；旧向导丢弃该准入结果，导致导入后仍无法连接。
        // 只对明确的 install-required 请求用户授权，不对普通错误或 upgrade/busy 重试。
        if (
          (failure as { code?: unknown } | null)?.code !== SOURCE_SERVER_INSTALL_REQUIRED_ERROR_CODE
        )
          throw failure;
        const accepted = await confirmDialog({
          title: intl.formatMessage({ id: "remote.runtime.confirmTitle" }),
          description: intl.formatMessage({ id: "remote.runtime.confirmDescription" }),
          confirmLabel: intl.formatMessage({ id: "remote.runtime.confirmInstall" }),
          cancelLabel: intl.formatMessage({ id: "common.cancel" }),
        });
        if (!accepted) {
          setCurrentStep("settings");
          return;
        }
        const installRequestId = createUuid();
        updateConnectingRequestId(installRequestId);
        sessionId = await onConnect(nextTarget, installRequestId, {
          confirmSourceServerInstall: true,
        });
      }
      const completionState = getRemoteConnectionCompletionDialogState("success");
      setConnectedSessionId(sessionId);
      setCurrentStep(completionState.step);
      applyOpenState(completionState.open);
      refreshSnapshot();
    } catch (connectError) {
      const completionState = getRemoteConnectionCompletionDialogState("error");
      const errorMessage = getErrorMessage(connectError);
      setError(errorMessage);
      setCurrentStep(completionState.step);
      applyOpenState(completionState.open);
    } finally {
      setLoading(false);
    }
  };

  const formSnapshot = {
    kind,
    host,
    port,
    username,
    sshAuthMethod,
    assetInstallMode,
    selectedSshConfigAlias,
    password,
    privateKeyPath,
    privateKeyPassphrase,
    wslDistro,
    wslUser,
    dockerContainer,
    manualDockerContainer,
    serverUrl,
    serverName,
    serverToken,
    serverWorkspacePath,
  };
  const liveFieldErrors =
    validationAttempt > 0 ? collectRemoteFormFieldErrors(intl, formSnapshot) : [];

  const handleConnect = async () => {
    if (loading) {
      // React 还没来得及把按钮置 disabled 时，快速重复点击会启动多个 SSH host process。
      // 这里在事件入口再做一次并发保护，避免同一个 dialog 产生多条部署流并把上传进度混在一起。
      return;
    }

    const errors = collectRemoteFormFieldErrors(intl, formSnapshot);
    if (errors.length > 0) {
      // 必填项缺失属于表单校验，不应该和真实连接失败共用 destructive 错误样式。
      // 提交时递增消息内联错误，并把焦点移到第一个出错字段。
      setValidationAttempt((attempt) => attempt + 1);
      return;
    }

    const { target: nextTarget } = buildRemoteTarget(intl, formSnapshot);
    if (!nextTarget) {
      return;
    }

    resetFeedback();
    setPendingRemoteTarget(nextTarget);
    await startRemoteConnection(nextTarget);
  };

  const handleStartPendingRemoteConnection = useCallback(() => {
    if (!pendingRemoteTarget) {
      void handleConnect();
      return;
    }

    void startRemoteConnection(pendingRemoteTarget);
  }, [handleConnect, pendingRemoteTarget, startRemoteConnection]);

  const handleBackToConnection = useCallback(async () => {
    if (!connectedSessionId) {
      return;
    }

    resetFeedback();
    try {
      await onCancelSession(connectedSessionId);
      setConnectedSessionId(null);
      updateConnectingRequestId(null);
      resetConnectionLogs();
      setCurrentStep("settings");
    } catch (sessionError) {
      setError(getErrorMessage(sessionError));
    }
  }, [connectedSessionId, onCancelSession, updateConnectingRequestId]);

  const handleSelectDirectory = useCallback(
    async (path: string) => {
      if (!connectedSessionId || selectingDirectoryRef.current) {
        return;
      }

      // 选中远程目录后还要做 realpath、provider 同步、session 持久化和任务列表刷新。
      // 这些异步步骤之前没有独立的提交中状态，用户会看到按钮无响应；这里在入口设置状态并用 ref 防重复提交。
      selectingDirectoryRef.current = true;
      setSelectingDirectory(true);
      resetFeedback();
      try {
        await onSelectProject(connectedSessionId, path, localWorkspacePath);
        resetConnectionLogs();
        setCurrentStep(initialStepForOpen());
        setConnectedSessionId(null);
        setPendingRemoteTarget(null);
        setActiveProfileName(undefined);
        setDirectoryPath("");
        updateConnectingRequestId(null);
        applyOpenState(false);
      } catch (selectionError) {
        const failureState = getRemoteConnectionDirectoryFailureState({
          connectedSessionId,
          // 事件处理器只在失败时读取一次最新 snapshot，避免为了回调判断新增重复 Zustand 订阅。
          sessionStillRegistered: Boolean(
            useRemoteWorkspaceSessionStore.getState().sessionsById[connectedSessionId],
          ),
        });
        if (!failureState.connectedSessionId) {
          setConnectedSessionId(null);
          setCurrentStep(failureState.step);
          updateConnectingRequestId(null);
        }
        setError(getErrorMessage(selectionError));
      } finally {
        resetDirectorySelectionState();
      }
    },
    [
      connectedSessionId,
      initialStepForOpen,
      localWorkspacePath,
      onSelectProject,
      resetDirectorySelectionState,
      updateConnectingRequestId,
    ],
  );

  const openDialogAtInitialState = () => {
    resetFeedback();
    resetConnectionLogs();
    setCurrentStep(initialStepForOpen());
    setPendingRemoteTarget(null);
    setActiveProfileName(undefined);
    setDirectoryPath("");
    updateConnectingRequestId(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      if (shouldResetRemoteConnectionOnOpen(flowSnapshot)) {
        openDialogAtInitialState();
      }
      applyOpenState(true);
      return;
    }

    void handleCloseRequest();
  };

  const handleSelectProfile = (profile: ConnectionProfile, path?: string) => {
    resetFeedback();
    setDirectoryPath(path ?? "");
    setActiveProfileName(profile.displayName ?? profile.transport);
    void startRemoteConnection(buildRemoteTargetFromProfile(profile));
  };

  const handleSelectAlias = (alias: SSHConfigAliasOption) => {
    resetFeedback();
    setKind("ssh");
    applySshConfigAlias(alias);
    setActiveProfileName(alias.alias);
    const target: RemoteTarget = {
      kind: "ssh",
      host: alias.host?.trim() || alias.alias,
      username: alias.username?.trim() ?? "",
      port: alias.port,
      sshConfigAlias: alias.alias,
      privateKeyPath: alias.privateKeyPath,
      assetInstallMode: DEFAULT_REMOTE_ASSET_INSTALL_MODE,
    };
    // 别名缺少用户名或认证材料时回到表单补全，避免直接用不完整目标发起部署。
    if (!target.username || !target.privateKeyPath) {
      setCurrentStep("settings");
      return;
    }
    void startRemoteConnection(target);
  };

  const handleSelectTarget = (target: RemoteTarget) => {
    resetFeedback();
    setKind(target.kind);
    if (target.kind === "wsl") setWslDistro(target.distro ?? "");
    if (target.kind === "docker") setDockerContainer(target.container);
    setActiveProfileName(undefined);
    void startRemoteConnection(target);
  };

  const handleNewConnection = (nextKind: RemoteTarget["kind"]) => {
    resetFeedback();
    resetDraftFields();
    setActiveProfileName(undefined);
    setDirectoryPath("");
    setKind(nextKind);
    setCurrentStep("settings");
  };

  const handleKindChange = (nextKind: RemoteTarget["kind"]) => {
    if (nextKind === kind) return;
    resetFeedback();
    setPendingRemoteTarget(null);
    setActiveProfileName(undefined);
    setKind(nextKind);
  };

  const stepCopy = getRemoteWizardStepCopy(intl, currentStep, kind, {
    deviceName: recognizedDeviceName,
    lineName: activeProfileName,
    connectionReady: Boolean(connectedSessionId),
    hasError: Boolean(error && currentStep === "connecting"),
  });
  const settingsPreview =
    currentStep === "settings"
      ? { kind, target: formatRemoteDraftPreview(formSnapshot) }
      : undefined;

  return (
    <>
      {!hideTriggerWhenClosed ? (
        <Button
          type="button"
          variant={triggerVariant}
          size={triggerSize}
          onClick={() => {
            if (shouldResetRemoteConnectionOnOpen(flowSnapshot)) {
              openDialogAtInitialState();
            }
            applyOpenState(true);
          }}
          data-testid={TID_SSH_CONNECT_TRIGGER}
          className={triggerClassName}
        >
          {trigger ?? intl.formatMessage({ id: "remote.trigger" })}
        </Button>
      ) : null}
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="top-[10vh] flex max-h-[calc(90dvh-1rem)] w-[calc(100vw-2rem)] max-w-2xl translate-y-0 flex-col overflow-hidden rounded-2xl p-0"
        >
          <div data-testid={TID_SSH_DIALOG} className="flex min-h-0 flex-col overflow-hidden">
            <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden p-4 sm:gap-4 sm:p-6">
              <DialogHeader className="space-y-2">
                <RemoteConnectionWizardHeader
                  currentStep={currentStep}
                  deviceManagement={deviceManagement}
                  title={stepCopy.title}
                  description={stepCopy.description}
                  settingsPreview={settingsPreview}
                  onMinimize={
                    flowActive
                      ? () => {
                          // 连接慢时用户只能关闭弹窗，关闭会取消 pending 连接并丢失当前步骤。
                          // 这里把“收起”明确拆成仅隐藏 dialog，不重置状态、不取消后台连接，后续入口可恢复到当前步骤。
                          applyOpenState(false);
                        }
                      : undefined
                  }
                  onClose={() => {
                    // 关闭和收起的语义不同。关闭仍走确认和取消逻辑，避免已连接但未选目录的 session 泄漏。
                    void handleCloseRequest();
                  }}
                />
              </DialogHeader>

              {error && currentStep !== "connecting" ? (
                <div
                  data-testid={TID_SSH_ERROR}
                  // 统一改成 destructive 语义色对，避免 SSH/Docker 两种模式出现不同的错误视觉。
                  className="flex items-start gap-3 rounded-md bg-destructive-surface px-3 py-3 text-ui-sm text-destructive-surface-foreground"
                >
                  <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                  {error}
                </div>
              ) : null}

              <div ref={screenRef} className="flex w-full min-h-0 flex-col">
                {currentStep === "device" ? (
                  <RemoteConnectionSelection
                    snapshot={snapshot}
                    aliases={sshConfigAliases}
                    distros={wslDistros}
                    containers={dockerContainers}
                    availableKinds={availableKinds}
                    dockerAvailable={dockerAvailable}
                    loading={discoveryLoading}
                    discoveryError={sshConfigAliasesError || currentRuntimeOptionsError}
                    remoteConversationWorkspaceBySourceServerId={
                      remoteConversationWorkspaceBySourceServerId ?? {}
                    }
                    onSelectProfile={handleSelectProfile}
                    onSelectAlias={handleSelectAlias}
                    onSelectTarget={handleSelectTarget}
                    onNewConnection={handleNewConnection}
                  />
                ) : null}

                {currentStep === "settings" ? (
                  <RemoteConnectionSettingsStep
                    kind={kind}
                    availableKinds={deviceManagement ? availableKinds : undefined}
                    onKindChange={deviceManagement ? handleKindChange : undefined}
                    host={host}
                    port={port}
                    username={username}
                    sshAuthMethod={sshAuthMethod}
                    assetInstallMode={assetInstallMode}
                    password={password}
                    privateKeyPath={privateKeyPath}
                    privateKeyPassphrase={privateKeyPassphrase}
                    wslDistro={wslDistro}
                    wslUser={wslUser}
                    wslDistros={wslDistros}
                    dockerContainer={dockerContainer}
                    manualDockerContainer={manualDockerContainer}
                    serverUrl={serverUrl}
                    serverName={serverName}
                    serverToken={serverToken}
                    serverWorkspacePath={serverWorkspacePath}
                    dockerContainers={dockerContainers}
                    dockerAvailable={dockerAvailable}
                    sshConfigAliases={sshConfigAliases}
                    sshConfigAliasesLoading={sshConfigAliasesLoading}
                    sshConfigAliasesError={sshConfigAliasesError}
                    selectedSshConfigAlias={selectedSshConfigAlias}
                    currentRuntimeOptionsLoading={currentRuntimeOptionsLoading}
                    currentRuntimeOptionsError={currentRuntimeOptionsError}
                    remoteWorkspaceSessions={remoteWorkspaceSessions}
                    fieldErrors={liveFieldErrors}
                    validationAttempt={validationAttempt}
                    connectLabel={
                      deviceManagement
                        ? intl.formatMessage({ id: "remote.addAndConnect" })
                        : undefined
                    }
                    loading={loading}
                    onBack={() => {
                      if (deviceManagement) {
                        void handleCloseRequest();
                        return;
                      }
                      resetFeedback();
                      setCurrentStep("device");
                    }}
                    onHostChange={setHost}
                    onPortChange={setPort}
                    onUsernameChange={setUsername}
                    onSshAuthMethodChange={setSshAuthMethod}
                    onAssetInstallModeChange={setAssetInstallMode}
                    onPasswordChange={setPassword}
                    onPrivateKeyPathChange={setPrivateKeyPath}
                    onPrivateKeyPassphraseChange={setPrivateKeyPassphrase}
                    onWslDistroChange={setWslDistro}
                    onWslUserChange={setWslUser}
                    onDockerContainerChange={setDockerContainer}
                    onManualDockerContainerChange={setManualDockerContainer}
                    onServerUrlChange={setServerUrl}
                    onServerNameChange={setServerName}
                    onServerTokenChange={setServerToken}
                    onServerWorkspacePathChange={setServerWorkspacePath}
                    onDockerContainersRefresh={refreshDockerContainers}
                    onApplySshConfigAlias={applySshConfigAlias}
                    onClearSelectedSshConfigAlias={clearSelectedSshConfigAlias}
                    onConnect={() => {
                      void handleConnect();
                    }}
                  />
                ) : null}

                {currentStep === "connecting" ? (
                  <RemoteConnectionConnectingStep
                    kind={kind}
                    logs={connectionLogs}
                    errorMessage={error}
                    loading={loading}
                    onBack={() => {
                      void (async () => {
                        const confirmed = await confirmRemoteFlowDiscard();
                        if (!confirmed) {
                          return;
                        }

                        if (loading) {
                          await cancelPendingRemoteConnection(connectingRequestId ?? undefined);
                          setLoading(false);
                        }
                        resetFeedback();
                        updateConnectingRequestId(null);
                        setCurrentStep("settings");
                      })();
                    }}
                    onRetry={() => {
                      handleStartPendingRemoteConnection();
                    }}
                  />
                ) : null}

                {currentStep === "directory" ? (
                  <div data-testid={TID_SSH_SUCCESS} className="flex min-h-0 flex-col">
                    <RemoteConnectionDirectoryStep
                      directoryPath={directoryPath}
                      onDirectoryPathChange={setDirectoryPath}
                      services={directoryBrowserServices}
                      remoteTarget={pendingRemoteTarget}
                      localWorkspacePath={localWorkspacePath}
                      selecting={selectingDirectory}
                      deviceName={recognizedDeviceName}
                      profileName={activeProfileName}
                      deviceVersion={recognizedDeviceVersion}
                      onRenameDevice={
                        progressSourceServerId && sourceManagement
                          ? async (name: string) => {
                              await sourceManagement.renameSource(progressSourceServerId, name);
                              refreshSnapshot();
                            }
                          : undefined
                      }
                      quickOpenEntries={recentRemoteDirectories}
                      onSelect={(path) => {
                        void handleSelectDirectory(path);
                      }}
                      onBack={() => {
                        void (async () => {
                          const confirmed = await confirmRemoteFlowDiscard();
                          if (!confirmed) {
                            return;
                          }

                          await handleBackToConnection();
                        })();
                      }}
                      onCancel={() => {
                        void handleCloseRequest();
                      }}
                      onChooseLater={() => {
                        closeDialog();
                      }}
                      localSkillSyncService={baseServices.skillSyncService}
                      remoteSkillSyncService={directoryBrowserServices?.skillSyncService ?? null}
                      localMcpSyncService={baseServices.mcpSyncService}
                      remoteMcpSyncService={directoryBrowserServices?.mcpSyncService ?? null}
                      localPluginSyncService={baseServices.pluginSyncService}
                      remotePluginSyncService={directoryBrowserServices?.pluginSyncService ?? null}
                      localZCodeAgentService={baseServices.zcodeAgentService}
                      remoteZCodeAgentService={directoryBrowserServices?.zcodeAgentService ?? null}
                      onSkillsSynced={async () => undefined}
                      onMcpSynced={async () => undefined}
                      onPluginsSynced={async () => undefined}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export const SSHDialog = RemoteConnectionDialog;
