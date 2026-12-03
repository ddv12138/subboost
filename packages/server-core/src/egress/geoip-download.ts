/**
 * DB-IP Lite 国家数据库的下载与月度更新。
 *
 * 数据库来源：https://db-ip.com （CC BY 4.0）。
 * 更新失败时保留上一版文件，绝不写入半成品；数据库缺失时查询侧返回未知国家。
 */

import { mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";

export const DBIP_DOWNLOAD_BASE_URL = "https://download.db-ip.com/free";

export function geoIpDownloadUrl(month: string): string {
  return `${DBIP_DOWNLOAD_BASE_URL}/dbip-country-lite-${month}.mmdb.gz`;
}

/** 返回 UTC 的 `YYYY-MM`，用于匹配 DB-IP 的月度文件命名。 */
export function formatGeoIpMonth(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = `${date.getUTCMonth() + 1}`.padStart(2, "0");
  return `${year}-${month}`;
}

function startOfMonthUtc(timestamp: number): number {
  const date = new Date(timestamp);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

export interface GeoIpDownloadFileSystem {
  stat(filePath: string): Promise<{ mtimeMs: number } | null>;
  writeFileAtomic(filePath: string, data: Uint8Array): Promise<void>;
}

export interface EnsureGeoIpDatabaseOptions {
  databasePath: string;
  now?: number;
  fetchGzip?: (url: string) => Promise<Uint8Array>;
  fileSystem?: GeoIpDownloadFileSystem;
}

export interface EnsureGeoIpDatabaseResult {
  ok: boolean;
  downloaded: boolean;
  databasePath: string;
  month: string;
  error?: string;
}

async function fetchGzipBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function defaultFileSystem(): GeoIpDownloadFileSystem {
  return {
    async stat(filePath) {
      try {
        const info = await stat(filePath);
        return { mtimeMs: info.mtimeMs };
      } catch {
        return null;
      }
    },
    async writeFileAtomic(filePath, data) {
      await mkdir(path.dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
      try {
        await writeFile(tempPath, data);
        await rename(tempPath, filePath);
      } catch (error) {
        await unlink(tempPath).catch(() => {});
        throw error;
      }
    },
  };
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string" && error.trim()) return error.trim();
  return "未知错误";
}

/**
 * 确保本地存在当月的 DB-IP Lite 国家数据库。
 *
 * - 当月文件已存在：直接返回，不发起网络请求；
 * - 文件缺失或来自往月：下载、解压后原子替换；
 * - 任何失败都保留原文件并返回 `ok: false` 与可读原因。
 */
export async function ensureGeoIpDatabase(
  options: EnsureGeoIpDatabaseOptions
): Promise<EnsureGeoIpDatabaseResult> {
  const now = options.now ?? Date.now();
  const month = formatGeoIpMonth(now);
  const fileSystem = options.fileSystem ?? defaultFileSystem();
  const fetchGzip = options.fetchGzip ?? fetchGzipBytes;
  const base = { databasePath: options.databasePath, month };

  const existing = await fileSystem.stat(options.databasePath).catch(() => null);
  if (existing && existing.mtimeMs >= startOfMonthUtc(now)) {
    return { ...base, ok: true, downloaded: false };
  }

  try {
    const compressed = await fetchGzip(geoIpDownloadUrl(month));
    const decompressed = gunzipSync(compressed);
    if (decompressed.length === 0) throw new Error("下载的数据库为空");
    await fileSystem.writeFileAtomic(options.databasePath, decompressed);
    return { ...base, ok: true, downloaded: true };
  } catch (error) {
    return { ...base, ok: false, downloaded: false, error: describeError(error) };
  }
}
