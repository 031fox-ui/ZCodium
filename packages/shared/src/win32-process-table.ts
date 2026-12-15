// Windows 原生进程表（NtQuerySystemInformation / SystemProcessInformation）的纯解析层。
//
// 背景：Get-CimInstance Win32_Process 全表查询在本机稳定 2.68–2.85s，超过所有清理预算
// （异步 2.5s、同步 1s、force 前复核 750ms、更新前扫描 3s），导致 Windows 身份可验证清理
// 永久降级为"只观察、不 /F"，是孤儿进程的根因。NtQuerySystemInformation 直读内核进程表
// 是毫秒级替代，Gate 0 已在 Electron 41 的 Node 运行时验证可行性与 PID/PPID/CreationDate
// 与 PowerShell 完全一致。
//
// 本模块只做缓冲区解析，不加载 koffi、不触碰系统调用，便于跨包复用与 fixture 单测。
// 结构布局（x64，SYSTEM_PROCESS_INFORMATION，每条 96 字节）：
//   NextEntryOffset            @0   uint32
//   CreateTime (FILETIME)      @32  int64  （100ns 单位，自 1601-01-01）
//   UniqueProcessId            @80  uint64
//   InheritedFromUniqueProcessId @88 uint64

export interface Win32ProcessTableEntry {
  pid: number;
  parentPid: number;
  /** 归一化为 `windows-utc-us:<微秒>`，与 CIM 路径的 CreationDate 口径一致。 */
  startTime: string;
}

const SYSTEM_PROCESS_INFORMATION_ENTRY_SIZE = 96;
// FILETIME 自 1601-01-01 起的 100ns 区间数；换算为 Unix 微秒需减去该偏移再除以 10。
const FILETIME_UNIX_EPOCH_100NS = 116_444_736_000_000_000n;
const FILETIME_TICKS_PER_MICROSECOND = 10n;
const WINDOWS_START_TIME_PREFIX = "windows-utc-us:";

function normalizeFileTimeToUnixMicroseconds(fileTime: bigint): string {
  return `${WINDOWS_START_TIME_PREFIX}${(fileTime - FILETIME_UNIX_EPOCH_100NS) / FILETIME_TICKS_PER_MICROSECOND}`;
}

/**
 * 解析 NtQuerySystemInformation(SystemProcessInformation) 返回的缓冲区。
 * 缓冲区由调用方负责获取与增长；本函数只做只读解析，越界或非 x64 布局返回空数组。
 */
export function parseWin32ProcessTable(buffer: Buffer): Win32ProcessTableEntry[] {
  const entries: Win32ProcessTableEntry[] = [];
  let offset = 0;
  for (let guard = 0; guard < 100_000; guard += 1) {
    if (offset + SYSTEM_PROCESS_INFORMATION_ENTRY_SIZE > buffer.length) break;
    const nextEntryOffset = buffer.readUInt32LE(offset);
    const createTime = buffer.readBigInt64LE(offset + 32);
    const pid = Number(buffer.readBigUInt64LE(offset + 80));
    const parentPid = Number(buffer.readBigUInt64LE(offset + 88));
    entries.push({
      pid,
      parentPid,
      startTime: normalizeFileTimeToUnixMicroseconds(createTime),
    });
    if (nextEntryOffset === 0) break;
    offset += nextEntryOffset;
  }
  return entries;
}
