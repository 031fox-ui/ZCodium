// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useProviderAvailabilityLoginEntryGuard } from "@/root/useProviderAvailabilityLoginEntryGuard.js";

describe("useProviderAvailabilityLoginEntryGuard", () => {
  it("首次 Selection 读取失败结束启动等待且不伪装成无 Provider", async () => {
    const closeStartupLoginEntry = vi.fn();
    const { result } = renderHook(() =>
      useProviderAvailabilityLoginEntryGuard({
        user: null,
        isRestoringOAuthSession: false,
        providerFamilyDomain: "zai",
        modelSelectionView: null,
        modelSelectionError: new Error("registry unavailable"),
        refreshProviderState: vi.fn(async () => {}),
        readModelSelectionView: vi.fn(),
        closeStartupLoginEntry,
      }),
    );

    await waitFor(() => expect(result.current.startupCheckCompleted).toBe(true));
    expect(closeStartupLoginEntry).not.toHaveBeenCalled();
  });

  it("等待 Selection View 水合后再判断启动可用性", async () => {
    const closeStartupLoginEntry = vi.fn();
    const refreshProviderState = vi.fn(async () => {});
    const view = {
      revision: 1,
      providers: [
        {
          providerId: "registry-provider",
          config: { kind: "api" as const },
          models: [{ modelId: "registry-model", config: {} }],
        },
      ],
    };
    const { rerender } = renderHook(
      (props: { hydrated: boolean }) =>
        useProviderAvailabilityLoginEntryGuard({
          user: null,
          isRestoringOAuthSession: false,
          providerFamilyDomain: "zai",
          modelSelectionView: props.hydrated ? view : null,
          refreshProviderState,
          readModelSelectionView: async () => view,
          closeStartupLoginEntry,
        }),
      { initialProps: { hydrated: false } },
    );

    await Promise.resolve();
    expect(closeStartupLoginEntry).not.toHaveBeenCalled();

    rerender({ hydrated: true });

    await waitFor(() => expect(closeStartupLoginEntry).toHaveBeenCalledTimes(1));
    expect(refreshProviderState).not.toHaveBeenCalled();
  });

  it("未配置 provider 时启动只完成可用性检查，不打开配置 API 登录入口", async () => {
    const closeStartupLoginEntry = vi.fn();
    const emptyView = { revision: 1, providers: [] };
    const { result } = renderHook(() =>
      useProviderAvailabilityLoginEntryGuard({
        user: null,
        isRestoringOAuthSession: false,
        providerFamilyDomain: undefined,
        modelSelectionView: emptyView,
        refreshProviderState: vi.fn(async () => {}),
        readModelSelectionView: async () => emptyView,
        closeStartupLoginEntry,
      }),
    );

    // 主动关闭启动登录态只是守卫的清理动作；产品规则要求没有可用 provider 时
    // 直接进入工作区，由空草稿首页的 modelConfigMissing 横幅引导配置模型。
    await waitFor(() => expect(result.current.startupCheckCompleted).toBe(true));
    expect(closeStartupLoginEntry).toHaveBeenCalledTimes(1);
  });
});
