// MCP stdio 侧的 Windows 原生进程表：用 koffi 直调 NtQuerySystemInformation，
// 替代 taskkill 超时后无法枚举后代的 CIM 路径。复用 shared 的纯解析层，保持
// `windows-utc-us:` 时间口径与 services 侧一致。
//
// 设计约束：绝不抛错——koffi/ntdll 不可用时返回 undefined，由调用方回退到
// taskkill /T /F 或 fail-closed 观察，不影响其他平台。
import type * as Koffi from "koffi";
import { parseWin32ProcessTable, type Win32ProcessTableEntry } from "@zcode/shared/win32-process-table";

const SYSTEM_PROCESS_INFORMATION = 5;
const STATUS_INFORMATION_TOO_LARGE = 0xc000_0004;
const INITIAL_BUFFER_SIZE = 1 << 20;
const MAX_BUFFER_GROWTH_ATTEMPTS = 8;

export type { Win32ProcessTableEntry };

interface NativeProcessTableApi {
  query(): Buffer;
}

let nativeApiPromise: Promise<NativeProcessTableApi | undefined> | undefined;

async function loadNativeProcessTableApi(): Promise<NativeProcessTableApi | undefined> {
  nativeApiPromise ??= createNativeProcessTableApi();
  return nativeApiPromise;
}

async function createNativeProcessTableApi(): Promise<NativeProcessTableApi | undefined> {
  try {
    const koffiModule = await import("koffi");
    const koffi = ("default" in koffiModule ? koffiModule.default : koffiModule) as typeof Koffi;
    const ntdll = koffi.load("ntdll.dll");
    const querySystemInformation = ntdll.func(
      "int __stdcall NtQuerySystemInformation(int SystemInformationClass, void *SystemInformation, uint32 SystemInformationLength, uint32 *ReturnLength)",
    );
    return {
      query() {
        let size = INITIAL_BUFFER_SIZE;
        for (let attempt = 0; attempt < MAX_BUFFER_GROWTH_ATTEMPTS; attempt += 1) {
          const buffer = Buffer.alloc(size);
          const returnLength = Buffer.alloc(4);
          const status = querySystemInformation(
            SYSTEM_PROCESS_INFORMATION,
            buffer,
            size,
            returnLength,
          ) >>> 0;
          if (status === 0) return buffer;
          if (status === STATUS_INFORMATION_TOO_LARGE) {
            size = Math.max(size * 2, returnLength.readUInt32LE(0) + 65_536);
            continue;
          }
          throw new Error(`NtQuerySystemInformation failed: 0x${status.toString(16)}`);
        }
        throw new Error("NtQuerySystemInformation buffer growth exceeded");
      },
    };
  } catch {
    return undefined;
  }
}

/**
 * 读取 Windows 全量进程表。成功返回条目数组，失败返回 undefined（koffi/ntdll 不可用）。
 */
export async function readWindowsProcessTableEntries(): Promise<
  Win32ProcessTableEntry[] | undefined
> {
  if (process.platform !== "win32") return undefined;
  const api = await loadNativeProcessTableApi();
  if (!api) return undefined;
  try {
    return parseWin32ProcessTable(api.query());
  } catch {
    return undefined;
  }
}

/** 供测试重置原生 API 缓存。 */
export function __resetWindowsProcessTableForTest(): void {
  nativeApiPromise = undefined;
}
