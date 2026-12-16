// Windows DirectComposition 画面错位防护。
//
// 根因：Chromium 在 Windows 的 ANGLE Direct3D 11 后端下，由 GPU 进程创建一个
// "Intermediate D3D Window" 子 HWND 承载窗口内容。该子窗口在尺寸/DPI/外部程序
// 远程调整窗口的过程中可能被挪离客户区原点，而 Chromium 的 ChildWindowWin::Resize
// 只使用 SWP_NOMOVE 改大小，后续 resize 永远不会把它复位。结果是内容整体左右偏移、
// 单侧露出窗口底色，但浏览器布局与命中测试仍在原客户区，点击位置与画面不一致。
// 参考 Chromium issue 580293057：对子窗口执行 SetWindowPos(child, 0, 0) 可立即恢复。
import type { BrowserWindow } from "electron";
import type * as Koffi from "koffi";

const INTERMEDIATE_D3D_WINDOW_CLASS = "Intermediate D3D Window";
const SWP_NOSIZE = 0x0001;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const REPAIR_FLAGS = SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE;
const REPAIR_THROTTLE_MS = 200;
const REPAIR_TRAILING_MS = 150;

export interface WindowsD3dSurfaceRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface WindowsD3dSurfacePoint {
  x: number;
  y: number;
}

export interface WindowsD3dSurfaceRepairResult {
  corrected: boolean;
  offsetX: number;
  offsetY: number;
}

export interface WindowsD3dSurfaceApi {
  repair(parentHandle: bigint): WindowsD3dSurfaceRepairResult | undefined;
}

export interface WindowsD3dSurfaceGuardLogger {
  info?: (message: string, details?: unknown) => void;
  warn: (message: string, error?: unknown) => void;
}

export interface WindowsD3dSurfaceGuardWindow {
  isDestroyed(): boolean;
  getNativeWindowHandle(): Buffer;
  on(event: string, listener: () => void): unknown;
  once(event: string, listener: () => void): unknown;
}

export interface WindowsD3dSurfaceDisplayMetricsSource {
  on(event: "display-metrics-changed", listener: () => void): unknown;
  removeListener(event: "display-metrics-changed", listener: () => void): unknown;
}

export interface WindowsD3dSurfaceGuardOptions {
  /** 仅测试注入；默认使用 process.platform。 */
  platform?: NodeJS.Platform;
  logger?: WindowsD3dSurfaceGuardLogger;
  /** 仅测试注入；默认按 win32 延迟加载 koffi + user32。 */
  loadApi?: () => Promise<WindowsD3dSurfaceApi | undefined>;
  /** 主进程传入 Electron screen，用于 DPI / 工作区变化后的兜底检查。 */
  displayMetrics?: WindowsD3dSurfaceDisplayMetricsSource;
}

type FindWindowExW = (
  hWndParent: bigint,
  hWndChildAfter: unknown,
  className: string,
  windowName: null,
) => unknown;
type GetParent = (hWnd: unknown) => unknown;
type GetWindowRect = (hWnd: unknown, rect: Buffer) => boolean;
type ClientToScreen = (hWnd: unknown, point: Buffer) => boolean;
type SetWindowPos = (
  hWnd: unknown,
  hWndInsertAfter: null,
  x: number,
  y: number,
  width: number,
  height: number,
  flags: number,
) => boolean;

export function createWindowsD3dSurfaceApi(
  koffi: Pick<typeof Koffi, "load">,
): WindowsD3dSurfaceApi {
  const user32 = koffi.load("user32.dll");
  const findWindowExW = user32.func(
    "void* __stdcall FindWindowExW(void* hWndParent, void* hWndChildAfter, const char16_t* lpszClass, const char16_t* lpszWindow)",
  ) as unknown as FindWindowExW;
  const getParent = user32.func("void* __stdcall GetParent(void* hWnd)") as unknown as GetParent;
  const getWindowRect = user32.func(
    "bool __stdcall GetWindowRect(void* hWnd, void* lpRect)",
  ) as unknown as GetWindowRect;
  const clientToScreen = user32.func(
    "bool __stdcall ClientToScreen(void* hWnd, void* lpPoint)",
  ) as unknown as ClientToScreen;
  const setWindowPos = user32.func(
    "bool __stdcall SetWindowPos(void* hWnd, void* hWndInsertAfter, int X, int Y, int cx, int cy, uint32 uFlags)",
  ) as unknown as SetWindowPos;

  const readWindowRect = (hWnd: unknown): WindowsD3dSurfaceRect | undefined => {
    const buffer = Buffer.alloc(16);
    if (!getWindowRect(hWnd, buffer)) return undefined;
    return {
      left: buffer.readInt32LE(0),
      top: buffer.readInt32LE(4),
      right: buffer.readInt32LE(8),
      bottom: buffer.readInt32LE(12),
    };
  };

  const readClientOrigin = (hWnd: unknown): WindowsD3dSurfacePoint | undefined => {
    const buffer = Buffer.alloc(8);
    if (!clientToScreen(hWnd, buffer)) return undefined;
    return { x: buffer.readInt32LE(0), y: buffer.readInt32LE(4) };
  };

  return {
    repair(parentHandle) {
      const child = findWindowExW(parentHandle, null, INTERMEDIATE_D3D_WINDOW_CLASS, null);
      if (!child) return undefined;

      // GetWindowRect 返回屏幕坐标；SetWindowPos 对子窗口使用父客户区坐标。
      // 正常情况下子窗口直接挂在顶层窗口下，目标就是 (0, 0)；保留 GetParent 计算
      // 以兼容 Chromium 未来把中间 D3D 窗口挂到隐藏父窗口的布局。
      const parent = getParent(child) ?? parentHandle;
      const childRect = readWindowRect(child);
      const topClientOrigin = readClientOrigin(parentHandle);
      const parentClientOrigin = readClientOrigin(parent);
      if (!childRect || !topClientOrigin || !parentClientOrigin) return undefined;

      const offsetX = childRect.left - topClientOrigin.x;
      const offsetY = childRect.top - topClientOrigin.y;
      if (offsetX === 0 && offsetY === 0) {
        return { corrected: false, offsetX, offsetY };
      }

      const corrected = setWindowPos(
        child,
        null,
        topClientOrigin.x - parentClientOrigin.x,
        topClientOrigin.y - parentClientOrigin.y,
        0,
        0,
        REPAIR_FLAGS,
      );
      return { corrected, offsetX, offsetY };
    },
  };
}

let apiPromise: Promise<WindowsD3dSurfaceApi | undefined> | undefined;

async function loadWindowsD3dSurfaceApi(): Promise<WindowsD3dSurfaceApi | undefined> {
  apiPromise ??= (async () => {
    try {
      const koffiModule = await import("koffi");
      const koffi = ("default" in koffiModule ? koffiModule.default : koffiModule) as typeof Koffi;
      return createWindowsD3dSurfaceApi(koffi);
    } catch {
      // koffi / user32 不可用时保持静默 no-op，不能影响窗口创建和其他平台。
      return undefined;
    }
  })();
  return apiPromise;
}

/** 供测试重置模块级 koffi 加载缓存。 */
export function __resetWindowsD3dSurfaceApiForTest(): void {
  apiPromise = undefined;
}

export function readWindowsNativeWindowHandle(
  targetWindow: Pick<WindowsD3dSurfaceGuardWindow, "getNativeWindowHandle">,
): bigint {
  const buffer = targetWindow.getNativeWindowHandle();
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return 0n;
  return buffer.length >= 8 ? buffer.readBigUInt64LE(0) : BigInt(buffer.readUInt32LE(0));
}

/**
 * 在主窗口生命周期内挂载 DirectComposition 子窗口位置防护。
 *
 * 只在 Windows 生效；resize 期间限流检查，resize/移动/显示/DPI 变化结束后补一次
 * 延迟检查，覆盖 DWM 与 Chromium 合成分步提交造成的瞬时错位。
 */
export function attachWindowsD3dSurfaceGuard(
  targetWindow: WindowsD3dSurfaceGuardWindow | BrowserWindow,
  options: WindowsD3dSurfaceGuardOptions = {},
): void {
  if ((options.platform ?? process.platform) !== "win32") return;

  // 真实 BrowserWindow 一定具备这些能力；部分单测 mock 只实现窗口基础方法，
  // 缺少 once / getNativeWindowHandle 时直接跳过，避免把测试 mock 当成真实窗口。
  const candidate = targetWindow as Partial<WindowsD3dSurfaceGuardWindow>;
  if (
    typeof candidate.on !== "function" ||
    typeof candidate.once !== "function" ||
    typeof candidate.isDestroyed !== "function" ||
    typeof candidate.getNativeWindowHandle !== "function"
  ) {
    return;
  }

  const guardWindow = candidate as WindowsD3dSurfaceGuardWindow;
  const loadApi = options.loadApi ?? loadWindowsD3dSurfaceApi;
  let disposed = false;
  let loggedFailure = false;
  let repairInFlight = false;
  let repairQueued = false;
  let lastThrottledRepairAt = 0;
  let trailingTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  const reportFailure = (message: string, error?: unknown) => {
    if (loggedFailure) return;
    loggedFailure = true;
    options.logger?.warn(message, error);
  };

  const repair = async () => {
    if (disposed || guardWindow.isDestroyed()) return;
    if (repairInFlight) {
      repairQueued = true;
      return;
    }

    repairInFlight = true;
    try {
      const api = await loadApi();
      if (!api) {
        reportFailure(
          "[desktop-window] DirectComposition surface guard unavailable (koffi/user32)",
        );
        return;
      }
      if (disposed || guardWindow.isDestroyed()) return;

      const handle = readWindowsNativeWindowHandle(guardWindow);
      if (handle === 0n) return;

      const result = api.repair(handle);
      if (result?.corrected) {
        options.logger?.info?.("[desktop-window] repaired displaced DirectComposition surface", {
          offsetX: result.offsetX,
          offsetY: result.offsetY,
        });
      }
    } catch (error) {
      reportFailure("[desktop-window] DirectComposition surface repair failed", error);
    } finally {
      repairInFlight = false;
      if (repairQueued && !disposed) {
        repairQueued = false;
        scheduleRepair(0);
      }
    }
  };

  const scheduleRepair = (delayMs: number) => {
    if (disposed) return;
    const timer = setTimeout(() => {
      pendingTimers.delete(timer);
      void repair();
    }, delayMs);
    pendingTimers.add(timer);
  };

  const scheduleBurst = (force = false) => {
    if (disposed) return;
    const now = Date.now();
    if (force || now - lastThrottledRepairAt >= REPAIR_THROTTLE_MS) {
      lastThrottledRepairAt = now;
      scheduleRepair(0);
    }
    // 连续 resize 时总会保留一个尾部检查，避免最后一次事件后不再触发。
    if (trailingTimer !== null) {
      clearTimeout(trailingTimer);
      pendingTimers.delete(trailingTimer);
    }
    const timer = setTimeout(() => {
      pendingTimers.delete(timer);
      if (trailingTimer === timer) trailingTimer = null;
      scheduleRepair(0);
    }, REPAIR_TRAILING_MS);
    trailingTimer = timer;
    pendingTimers.add(timer);
  };

  guardWindow.on("resize", () => scheduleBurst());
  guardWindow.on("resized", () => scheduleBurst(true));
  guardWindow.on("moved", () => scheduleBurst(true));
  guardWindow.on("show", () => scheduleBurst(true));
  guardWindow.on("restore", () => scheduleBurst(true));
  guardWindow.on("maximize", () => scheduleBurst(true));
  guardWindow.on("unmaximize", () => scheduleBurst(true));
  guardWindow.on("enter-full-screen", () => scheduleBurst(true));
  guardWindow.on("leave-full-screen", () => scheduleBurst(true));

  const onDisplayMetricsChanged = () => scheduleBurst(true);
  // Electron 的 screen 一定有 on/removeListener；这里做能力检测仅为兼容单测里的
  // 部分 BrowserWindow mock（它们只 mock 窗口，不提供服务端 screen 事件）。
  const displayMetrics = options.displayMetrics;
  const canSubscribeDisplayMetrics =
    typeof displayMetrics?.on === "function" &&
    typeof displayMetrics?.removeListener === "function";
  if (canSubscribeDisplayMetrics) {
    displayMetrics.on("display-metrics-changed", onDisplayMetricsChanged);
  }

  guardWindow.once("closed", () => {
    disposed = true;
    for (const timer of pendingTimers) clearTimeout(timer);
    pendingTimers.clear();
    if (canSubscribeDisplayMetrics) {
      displayMetrics.removeListener("display-metrics-changed", onDisplayMetricsChanged);
    }
  });

  // 创建完成即校准一次，覆盖恢复窗口尺寸 / 首帧 surface 初始化。
  scheduleBurst(true);
}
