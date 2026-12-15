// Bug 根因：reserveCreatedTask 写入的预留行 created_at=0、cli_created_at 为 NULL、
// meta_json 为默认 '{}'。旧 readPresentation 对每条这样的行都打"meta_json 非法"告警，
// 启动阶段为合法预留行刷屏。修复后：预留行（无 CLI 事实）直接返回降级 meta 不告警，
// 只有具备 CLI 事实的行 meta_json 非法才代表真实损坏，保留 warn。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveWorkspaceKey } from "@zcode/shared";
import { setDataBaseDir } from "#src/paths.js";
import { TaskIndexRepo } from "#src/session/taskIndexRepo.js";

let repo: TaskIndexRepo;
let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "zcode-task-index-reserved-"));
  setDataBaseDir(tempDir);
  repo = new TaskIndexRepo();
});

afterEach(async () => {
  repo.close();
  setDataBaseDir(null);
  // Windows 需要等待 SQLite 释放文件句柄，避免临时目录清理出现 EPERM。
  await new Promise((resolve) => setTimeout(resolve, 50));
  rmSync(tempDir, { recursive: true, force: true });
});

function getRepoDatabase(target: TaskIndexRepo): {
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
  };
} {
  return (
    target as unknown as {
      getDatabase(): {
        prepare(sql: string): {
          run(...params: unknown[]): unknown;
        };
      };
    }
  ).getDatabase();
}

const WORKSPACE_PATH = "/workspace/project";

async function insertReservedRow(taskId: string): Promise<void> {
  // 先触发并等待 ensureReady 初始化 SQLite，再直接写预留行（与 reserveCreatedTask 的 INSERT 一致）。
  await repo.listReconciliationRows({ workspacePath: WORKSPACE_PATH });
  getRepoDatabase(repo)
    .prepare(
      `INSERT INTO tasks(workspace_key,workspace_path,workspace_identity,task_id,created_at,updated_at,host_id,root_path,project_id,handoff_pending,execution_directories)
       VALUES(?,?,?,?,0,0,?,?,?,?,?)`,
    )
    .run(
      resolveWorkspaceKey({ workspacePath: WORKSPACE_PATH }),
      WORKSPACE_PATH,
      null,
      taskId,
      "local",
      WORKSPACE_PATH,
      null,
      0,
      null,
    );
}

describe("TaskIndexRepo 预留行 meta_json 告警降噪", () => {
  it("预留行（无 CLI 事实）读取不告警，返回降级 meta", async () => {
    await insertReservedRow("reserved-task");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const meta = await repo.getTaskMeta({
      workspacePath: WORKSPACE_PATH,
      taskId: "reserved-task",
    });

    expect(meta).toBeDefined();
    expect(meta!.title).toBe("");
    expect(meta!.createdAt).toBe(0);
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("读取 task index meta_json"),
      expect.anything(),
    );
    warnSpy.mockRestore();
  });

  it("有 CLI 事实的损坏行仍告警", async () => {
    await insertReservedRow("corrupt-task");
    // 模拟 CLI 已建立事实但 meta_json 非法：cli_created_at 非空、meta_json 非法 JSON。
    getRepoDatabase(repo)
      .prepare(
        `UPDATE tasks SET cli_created_at=123, meta_json='{ not valid json' WHERE workspace_key=? AND task_id=?`,
      )
      .run(resolveWorkspaceKey({ workspacePath: WORKSPACE_PATH }), "corrupt-task");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const meta = await repo.getTaskMeta({
      workspacePath: WORKSPACE_PATH,
      taskId: "corrupt-task",
    });

    expect(meta).toBeDefined();
    expect(meta!.title).toBe("");
    // 日志调用为 console.warn(前缀, 消息, details)：消息是第二个参数。
    // 损坏行无论是 schema 非法还是 JSON 解析失败，都会走到 warn 分支。
    expect(warnSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("读取 task index meta_json"),
      expect.anything(),
    );
    warnSpy.mockRestore();
  });
});
