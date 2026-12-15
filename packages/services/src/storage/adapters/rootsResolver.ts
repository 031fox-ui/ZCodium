/**
 * 数据根解析：R1 = 家目录下的数据根（永远存在），R2 = 自定义数据存储路径下的数据根（仅当设置了且 ≠ 家目录）。
 * 路径来源由调用方注入（desktop host 传 homedir 与 getDataBaseDir），模块内不读环境变量。
 */
import { join, resolve } from "node:path";
import { ZCODE_DATA_ROOT_DIR_NAME } from "@zcode/shared";
import type { RootsResolverPort } from "../app/ports.js";
import type { StorageRootSpec } from "@zcode/shared";

/**
 * Bugfix：命名空间迁移（b95b5a87 用户可见命名统一 zcode → zcodium）把真实数据根
 * getZCodeDataRootDir() 改为 {dataBaseDir}/.zcodium，会话/技能/MCP/模型提供商全部落在这里，
 * 但本存储扫描器仍写死旧的 ".zcode"，导致资源管理器“存储”tab 显示并统计的是迁移前的陈旧目录，
 * 真正的 .zcodium 用量完全没被覆盖。这里改用共享常量 ZCODE_DATA_ROOT_DIR_NAME，与 paths.ts 的
 * getZCodeDataRootDir() 保持同一权威，不再本地硬编码，避免再次分叉。
 */
export const ZCODE_DATA_DIR_NAME = ZCODE_DATA_ROOT_DIR_NAME;

export function resolveStorageRoots(params: {
  homeDir: string;
  dataBaseDir: string;
}): StorageRootSpec[] {
  const home = resolve(params.homeDir);
  const dataBase = resolve(params.dataBaseDir);
  const hasCustomDataBaseDir = dataBase !== home;
  const roots: StorageRootSpec[] = [
    { id: "home", path: join(home, ZCODE_DATA_DIR_NAME), hasCustomDataBaseDir },
  ];
  if (hasCustomDataBaseDir) {
    roots.push({
      id: "dataBaseDir",
      path: join(dataBase, ZCODE_DATA_DIR_NAME),
      hasCustomDataBaseDir,
    });
  }
  return roots;
}

export function createStorageRootsResolver(params: {
  getHomeDir: () => string;
  getDataBaseDir: () => string;
}): RootsResolverPort {
  return {
    resolveRoots: async () =>
      resolveStorageRoots({ homeDir: params.getHomeDir(), dataBaseDir: params.getDataBaseDir() }),
  };
}
