#!/usr/bin/env node

import { readdir, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

const argv = process.argv.slice(2);

function readArg(name) {
  const index = argv.indexOf(name);
  if (index === -1) {
    return null;
  }
  return argv[index + 1] ?? null;
}

const artifactPath = readArg("--artifact-path");
if (!artifactPath) {
  throw new Error("Usage: audit-bundle-size.mjs --artifact-path <path-to-artifact>");
}

const absoluteArtifactPath = resolve(artifactPath);
const limitsMb = {
  default: 500,
  ".dmg": 500,
  ".zip": 500,
  ".exe": 500,
  ".appimage": 500,
  ".deb": 500,
  // 解包目录是未压缩的全量文件（Electron 运行时 + asar + 原生依赖），
  // 体积天然大于压缩安装包，上限单独放宽，避免 --dir 产物被安装包口径误拦。
  "directory (unpacked)": 800,
};

function formatMiB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

async function measureDirectorySize(dirPath) {
  // 解包目录产物（win-unpacked 等）没有单一文件，递归累计目录树实际体积，
  // 保证 --dir 构建的体积审计口径与安装包一致。
  const entries = await readdir(dirPath, { withFileTypes: true });
  let totalBytes = 0;
  for (const entry of entries) {
    const entryPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      totalBytes += await measureDirectorySize(entryPath);
      continue;
    }
    totalBytes += (await stat(entryPath)).size;
  }
  return totalBytes;
}

const artifactStat = await stat(absoluteArtifactPath);
let totalBytes;
let artifactType;
if (artifactStat.isDirectory()) {
  totalBytes = await measureDirectorySize(absoluteArtifactPath);
  artifactType = "directory (unpacked)";
} else {
  totalBytes = artifactStat.size;
  artifactType = extname(absoluteArtifactPath).toLowerCase();
}
const limit = limitsMb[artifactType] ?? limitsMb.default;
const sizeMiB = totalBytes / 1024 / 1024;

console.log(`Artifact: ${absoluteArtifactPath}`);
console.log(`Type: ${artifactType || "<no-extension>"}`);
console.log(`Size: ${formatMiB(totalBytes)}`);
console.log(`Limit: ${limit} MiB`);

if (sizeMiB > limit) {
  console.error("Bundle size audit failed:");
  console.error(`  - Artifact exceeds ${limit} MiB`);
  process.exit(1);
}
