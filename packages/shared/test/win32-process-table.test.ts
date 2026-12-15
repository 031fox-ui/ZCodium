import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { parseWin32ProcessTable } from "../src/win32-process-table.js";

const ENTRY_SIZE = 96;
const FILETIME_UNIX_EPOCH_100NS = 116_444_736_000_000_000n;

function fileTimeForUnixMicroseconds(microseconds: bigint): bigint {
  return FILETIME_UNIX_EPOCH_100NS + microseconds * 10n;
}

function writeEntry(
  buffer: Buffer,
  offset: number,
  nextEntryOffset: number,
  pid: number,
  parentPid: number,
  unixMicroseconds: bigint,
): void {
  buffer.writeUInt32LE(nextEntryOffset, offset);
  buffer.writeBigInt64LE(fileTimeForUnixMicroseconds(unixMicroseconds), offset + 32);
  buffer.writeBigUInt64LE(BigInt(pid), offset + 80);
  buffer.writeBigUInt64LE(BigInt(parentPid), offset + 88);
}

describe("parseWin32ProcessTable", () => {
  it("解析单条与多条进程记录，时间归一化为 windows-utc-us", () => {
    const buffer = Buffer.alloc(ENTRY_SIZE * 2);
    writeEntry(buffer, 0, ENTRY_SIZE, 100, 1, 1_700_000_000_000_000n);
    writeEntry(buffer, ENTRY_SIZE, 0, 200, 100, 1_700_000_001_000_000n);

    const entries = parseWin32ProcessTable(buffer);

    expect(entries).toEqual([
      { pid: 100, parentPid: 1, startTime: "windows-utc-us:1700000000000000" },
      { pid: 200, parentPid: 100, startTime: "windows-utc-us:1700000001000000" },
    ]);
  });

  it("缓冲区不足一条记录时返回空数组", () => {
    expect(parseWin32ProcessTable(Buffer.alloc(10))).toEqual([]);
    expect(parseWin32ProcessTable(Buffer.alloc(0))).toEqual([]);
  });

  it("NextEntryOffset 为 0 时在第一条后停止", () => {
    const buffer = Buffer.alloc(ENTRY_SIZE);
    writeEntry(buffer, 0, 0, 42, 0, 0n);
    const entries = parseWin32ProcessTable(buffer);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({ pid: 42, parentPid: 0, startTime: "windows-utc-us:0" });
  });
});
