import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Koffi from "koffi";
import {
  attachWindowsD3dSurfaceGuard,
  createWindowsD3dSurfaceApi,
  readWindowsNativeWindowHandle,
  type WindowsD3dSurfaceGuardWindow,
} from "../src/main/desktopWindowsD3dSurfaceGuard.js";

const REPAIR_FLAGS = 0x0015;

function createFakeUser32(options: {
  childRect: { left: number; top: number; right: number; bottom: number };
  topClientOrigin: { x: number; y: number };
  parentClientOrigin?: { x: number; y: number };
}) {
  const child = { kind: "child" };
  const parent = { kind: "parent" };
  const setWindowPos = vi.fn(() => true);
  const user32 = {
    func(signature: string) {
      if (signature.includes("FindWindowExW")) return () => child;
      if (signature.includes("GetParent")) return () => parent;
      if (signature.includes("GetWindowRect")) {
        return (_hWnd: unknown, buffer: Buffer) => {
          buffer.writeInt32LE(options.childRect.left, 0);
          buffer.writeInt32LE(options.childRect.top, 4);
          buffer.writeInt32LE(options.childRect.right, 8);
          buffer.writeInt32LE(options.childRect.bottom, 12);
          return true;
        };
      }
      if (signature.includes("ClientToScreen")) {
        return (hWnd: unknown, buffer: Buffer) => {
          const origin =
            hWnd === parent
              ? (options.parentClientOrigin ?? { x: 0, y: 0 })
              : options.topClientOrigin;
          buffer.writeInt32LE(origin.x, 0);
          buffer.writeInt32LE(origin.y, 4);
          return true;
        };
      }
      if (signature.includes("SetWindowPos")) return setWindowPos;
      throw new Error(`unexpected user32 signature: ${signature}`);
    },
  };
  const koffi = { load: vi.fn(() => user32) } as unknown as Pick<typeof Koffi, "load">;
  return { koffi, setWindowPos, child };
}

function createFakeWindow(): WindowsD3dSurfaceGuardWindow & {
  emit: (event: string) => void;
  isDestroyed: ReturnType<typeof vi.fn>;
} {
  const listeners = new Map<string, Set<() => void>>();
  const addListener = (event: string, listener: () => void) => {
    const set = listeners.get(event) ?? new Set();
    set.add(listener);
    listeners.set(event, set);
  };
  return {
    isDestroyed: vi.fn(() => false),
    getNativeWindowHandle: vi.fn(() => {
      const buffer = Buffer.alloc(8);
      buffer.writeBigUInt64LE(0x1234n);
      return buffer;
    }),
    on: vi.fn(addListener),
    once: vi.fn(addListener),
    emit(event: string) {
      for (const listener of listeners.get(event) ?? []) listener();
    },
  };
}

describe("desktopWindowsD3dSurfaceGuard", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves a displaced Intermediate D3D Window back to the client origin", () => {
    const { koffi, setWindowPos, child } = createFakeUser32({
      childRect: { left: 120, top: 40, right: 900, bottom: 640 },
      topClientOrigin: { x: 0, y: 0 },
    });

    const result = createWindowsD3dSurfaceApi(koffi).repair(0x1234n);

    expect(result).toEqual({ corrected: true, offsetX: 120, offsetY: 40 });
    expect(setWindowPos).toHaveBeenCalledTimes(1);
    expect(setWindowPos).toHaveBeenCalledWith(child, null, 0, 0, 0, 0, REPAIR_FLAGS);
  });

  it("does not touch an already aligned Intermediate D3D Window", () => {
    const { koffi, setWindowPos } = createFakeUser32({
      childRect: { left: 0, top: 0, right: 1366, bottom: 806 },
      topClientOrigin: { x: 0, y: 0 },
    });

    const result = createWindowsD3dSurfaceApi(koffi).repair(0x1234n);

    expect(result).toEqual({ corrected: false, offsetX: 0, offsetY: 0 });
    expect(setWindowPos).not.toHaveBeenCalled();
  });

  it("converts the target origin into the intermediate parent client coordinates", () => {
    const { koffi, setWindowPos, child } = createFakeUser32({
      childRect: { left: 10, top: 20, right: 900, bottom: 640 },
      topClientOrigin: { x: 0, y: 0 },
      parentClientOrigin: { x: 10, y: 20 },
    });

    const result = createWindowsD3dSurfaceApi(koffi).repair(0x1234n);

    expect(result).toEqual({ corrected: true, offsetX: 10, offsetY: 20 });
    expect(setWindowPos).toHaveBeenCalledWith(child, null, -10, -20, 0, 0, REPAIR_FLAGS);
  });

  it("reads 64-bit and 32-bit native window handles", () => {
    const handle64 = Buffer.alloc(8);
    handle64.writeBigUInt64LE(0x1234_5678_9abcn);
    expect(readWindowsNativeWindowHandle({ getNativeWindowHandle: () => handle64 })).toBe(
      0x1234_5678_9abcn,
    );

    const handle32 = Buffer.alloc(4);
    handle32.writeUInt32LE(0x1234_5678);
    expect(readWindowsNativeWindowHandle({ getNativeWindowHandle: () => handle32 })).toBe(
      0x1234_5678n,
    );
    expect(
      readWindowsNativeWindowHandle({
        getNativeWindowHandle: () => Buffer.alloc(0),
      }),
    ).toBe(0n);
  });

  it("repairs on window geometry events and cleans up on close", async () => {
    vi.useFakeTimers();
    const repair = vi.fn(() => ({
      corrected: true,
      offsetX: -120,
      offsetY: 0,
    }));
    const logger = { info: vi.fn(), warn: vi.fn() };
    const win = createFakeWindow();
    const displayMetrics = { on: vi.fn(), removeListener: vi.fn() };

    attachWindowsD3dSurfaceGuard(win, {
      platform: "win32",
      logger,
      loadApi: async () => ({ repair }),
      displayMetrics,
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(repair).toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      "[desktop-window] repaired displaced DirectComposition surface",
      { offsetX: -120, offsetY: 0 },
    );

    repair.mockClear();
    win.emit("resized");
    await vi.advanceTimersByTimeAsync(200);
    expect(repair).toHaveBeenCalled();

    const displayListener = displayMetrics.on.mock.calls[0]?.[1] as (() => void) | undefined;
    expect(displayListener).toBeTypeOf("function");
    repair.mockClear();
    displayListener?.();
    await vi.advanceTimersByTimeAsync(200);
    expect(repair).toHaveBeenCalled();

    repair.mockClear();
    win.emit("closed");
    win.emit("resized");
    await vi.advanceTimersByTimeAsync(200);
    expect(repair).not.toHaveBeenCalled();
    expect(displayMetrics.removeListener).toHaveBeenCalledWith(
      "display-metrics-changed",
      displayListener,
    );
  });

  it("skips work on non-Windows platforms", () => {
    const win = createFakeWindow();
    const loadApi = vi.fn(async () => undefined);

    attachWindowsD3dSurfaceGuard(win, { platform: "darwin", loadApi });

    expect(win.on).not.toHaveBeenCalled();
    expect(win.once).not.toHaveBeenCalled();
    expect(loadApi).not.toHaveBeenCalled();
  });

  it("reports a missing native API once without breaking the window", async () => {
    vi.useFakeTimers();
    const logger = { warn: vi.fn() };
    const win = createFakeWindow();

    attachWindowsD3dSurfaceGuard(win, {
      platform: "win32",
      logger,
      loadApi: async () => undefined,
    });
    await vi.advanceTimersByTimeAsync(500);
    win.emit("resized");
    await vi.advanceTimersByTimeAsync(500);

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("does not call the native API after the window is destroyed", async () => {
    vi.useFakeTimers();
    const repair = vi.fn(() => ({ corrected: true, offsetX: 10, offsetY: 0 }));
    const win = createFakeWindow();

    attachWindowsD3dSurfaceGuard(win, {
      platform: "win32",
      loadApi: async () => ({ repair }),
    });
    win.isDestroyed.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(200);

    expect(repair).not.toHaveBeenCalled();
  });
});
