// Windows 原生进程表后端：用 koffi 直调 NtQuerySystemInformation(SystemProcessInformation)，
// 替代 2.68–2.85s 的 Get-CimInstance Win32_Process 全表查询。
//
// 设计约束：
// - 绝不抛错：koffi 加载失败、ntdll 缺失、缓冲区增长超限都返回 undefined，由调用方回退 CIM。
// - 首次成功时打一条 info 记录后端选择（native / powershell / unavailable），便于日志验收。
// - 缓冲区解析复用 shared 的纯解析层，保持与 CIM 路径相同的 `windows-utc-us:` 时间口径。
import type * as Koffi from "koffi";
import { parseWin32ProcessTable } from "@zcode/shared/win32-process-table";
import { createServiceLogger } from "#src/logger/serviceLogger.js";
import type { ProcessIdentity } from "#src/process/processTreeTypes.js";

const logger = createServiceLogger("windows-process-list");

const SYSTEM_PROCESS_INFORMATION = 5;
const STATUS_INFORMATION_TOO_LARGE = 0xc000_0004;
const INITIAL_BUFFER_SIZE = 1 << 20;
const MAX_BUFFER_GROWTH_ATTEMPTS = 8;

export type WindowsProcessTableBackend = "native" | "powershell" | "unavailable";

interface NativeProcessTableApi {
  query(): Buffer;
}

let nativeApiPromise: Promise<NativeProcessTableApi | undefined> | undefined;
let nativeBackendReported = false;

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
          const status =
            querySystemInformation(SYSTEM_PROCESS_INFORMATION, buffer, size, returnLength) >>> 0;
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
    // koffi 或 ntdll 不可用时保持 CIM 回退，不影响其他平台。
    return undefined;
  }
}

/**
 * 读取 Windows 全量进程表（原生优先）。成功返回 ProcessIdentity[]，失败返回 undefined
 * 由调用方回退 CIM。首次成功打 info 记录后端，避免每次查询都产生日志噪音。
 */
export async function readWindowsProcessListNative(): Promise<ProcessIdentity[] | undefined> {
  if (process.platform !== "win32") return undefined;
  const api = await loadNativeProcessTableApi();
  if (!api) return undefined;
  try {
    const buffer = api.query();
    const entries = parseWin32ProcessTable(buffer);
    if (!nativeBackendReported) {
      nativeBackendReported = true;
      logger.info(undefined, "windows process table backend=native", { entries: entries.length });
    }
    return entries.map((entry) => ({
      parentPid: entry.parentPid,
      pid: entry.pid,
      startTime: entry.startTime,
    }));
  } catch {
    return undefined;
  }
}

/** 供测试与诊断重置后端上报状态。 */
export function __resetWindowsProcessListNativeForTest(): void {
  nativeApiPromise = undefined;
  nativeBackendReported = false;
}
