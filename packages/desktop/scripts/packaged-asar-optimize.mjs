import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  removeSourceMapFilesInDirectory,
  stripSourceMappingUrlCommentsInDirectory,
} from "./packaged-sourcemap-cleanup.mjs";

/**
 * 一次解包完成 app.asar 的全部收尾工作。
 *
 * 为什么合并：`afterPack` 过去把“注入 hoisted 运行时依赖”和“清理 sourceMappingURL”
 * 拆成两个独立步骤，各自完整 extract/pack 一次 app.asar。发布包里 asar 已达 300MB 量级，
 * 单次 extract+pack 约 130s，两次就是 260s 以上，占整个打包时间的三分之一。
 *
 * 两个步骤作用在同一份 asar 内容上、且顺序固定（先注入后清理），因此完全可以共用一次
 * 解包：extract 一次 → 注入缺失模块 → 清理 sourcemap → 有变化才 pack 一次。
 * 产物与“解包两次”字节级等价，只是少了中间那次磁盘往返。
 *
 * 保持短路：没有缺失模块、没有 sourcemap 引用、也没有裁剪结果时不重打包，
 * 避免在依赖已齐全的增量构建里白写一次 asar。
 */
export async function optimizePackagedAsar({
  appAsarPath,
  resourcesDir,
  resolveMissingRuntimeModules,
  injectRuntimeModules,
  pruneStagingDirectory = null,
  runAsarCommand,
  runTimedSync,
  runTimedAsync,
  replaceAppAsarFromStaging,
  logger = console,
}) {
  // 保持旧注入步骤的严格语义：afterPack 阶段 app.asar 不存在说明打包本身失败，
  // 静默跳过会让后续签名/校验拿到一个残缺产物。
  if (!existsSync(appAsarPath)) {
    throw new Error(`打包产物缺少 app.asar: ${appAsarPath}`);
  }

  const missingRuntimeModules = runTimedSync("afterPack:scan-missing-runtime-modules", () =>
    resolveMissingRuntimeModules(),
  );
  if (missingRuntimeModules.length > 0) {
    logger.log(`[afterPack] missing runtime modules count=${missingRuntimeModules.length}`);
  } else {
    // 依赖已齐全也必须继续走解包，因为 sourcemap 清理只能看到 asar 内部内容，
    // 没有比完整解包更便宜的预检手段。
    logger.log("[afterPack] runtime modules already complete, skip runtime module injection");
  }

  // CI 会把 TMPDIR 指到项目内 .tmp，构建脚本启动前可能清掉该目录；
  // 重写 asar 依赖 mkdtempSync，必须自己兜底创建父目录，否则后续签名阶段只看到 .app 消失。
  mkdirSync(tmpdir(), { recursive: true });
  const stagingDir = mkdtempSync(resolve(tmpdir(), "zcode-app-asar-"));
  try {
    runTimedSync("afterPack:asar-extract", () =>
      runAsarCommand(["extract", appAsarPath, stagingDir]),
    );

    if (missingRuntimeModules.length > 0) {
      runTimedSync("afterPack:copy-runtime-modules", () =>
        injectRuntimeModules(stagingDir, missingRuntimeModules),
      );
    }

    // 顺序必须保持“先注入、后清理”：注入的第三方包自身也可能带 sourceMappingURL，
    // 反过来先清理再注入会漏掉这些新写入的引用。
    const stripSummary = stripSourceMappingUrlCommentsInDirectory(stagingDir);
    const mapSummary = removeSourceMapFilesInDirectory(stagingDir);
    const pruneSummary = pruneStagingDirectory ? await pruneStagingDirectory(stagingDir) : null;

    if ((pruneSummary?.packagesRemoved ?? 0) > 0) {
      logger.log(
        `[afterPack] removed incompatible platform packages count=${pruneSummary.packagesRemoved}: ${pruneSummary.removedNames.join(", ")}`,
      );
    }
    if (stripSummary.referencesRemoved > 0 || mapSummary.filesRemoved > 0) {
      logger.log(
        `[afterPack] stripped sourceMappingURL references=${stripSummary.referencesRemoved} files=${stripSummary.filesChanged} maps=${mapSummary.filesRemoved}`,
      );
    }

    const needsRewrite =
      missingRuntimeModules.length > 0 ||
      stripSummary.referencesRemoved > 0 ||
      mapSummary.filesRemoved > 0 ||
      (pruneSummary?.packagesRemoved ?? 0) > 0;
    if (!needsRewrite) {
      logger.log("[afterPack] app.asar needs no rewrite");
    } else {
      await runTimedAsync("afterPack:asar-pack", () =>
        replaceAppAsarFromStaging({ sourceDir: stagingDir, appAsarPath }),
      );
    }
  } finally {
    rmSync(stagingDir, { force: true, recursive: true });
  }

  // asar 之外的资源（app.asar.unpacked / extraResources）不在解包范围内，单独就地清理。
  const resourceStripSummary = stripSourceMappingUrlCommentsInDirectory(resourcesDir);
  const resourceMapSummary = removeSourceMapFilesInDirectory(resourcesDir);
  logger.log(
    `[afterPack] resources sourcemap cleanup references=${resourceStripSummary.referencesRemoved} files=${resourceStripSummary.filesChanged} maps=${resourceMapSummary.filesRemoved}`,
  );
}
