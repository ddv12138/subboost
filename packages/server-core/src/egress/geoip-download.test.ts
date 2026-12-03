import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  ensureGeoIpDatabase,
  formatGeoIpMonth,
  geoIpDownloadUrl,
  type GeoIpDownloadFileSystem,
} from "./geoip-download";

const DATABASE_PATH = "/data/geoip/dbip-country-lite.mmdb";
const NOW = Date.UTC(2026, 4, 18, 9, 30);

interface Harness {
  fs: GeoIpDownloadFileSystem;
  writes: Array<{ path: string; data: Uint8Array }>;
  fetchGzip: ReturnType<typeof vi.fn>;
}

function harness(
  options: {
    existingMtime?: number;
    payload?: Uint8Array;
    fetchError?: Error;
    writeError?: Error;
  } = {}
): Harness {
  const writes: Harness["writes"] = [];
  const fs: GeoIpDownloadFileSystem = {
    async stat() {
      return options.existingMtime === undefined ? null : { mtimeMs: options.existingMtime };
    },
    async writeFileAtomic(path, data) {
      if (options.writeError) throw options.writeError;
      writes.push({ path, data });
    },
  };
  const fetchGzip = vi.fn(async () => {
    if (options.fetchError) throw options.fetchError;
    return options.payload ?? gzipSync(Buffer.from("mmdb-bytes"));
  });
  return { fs, writes, fetchGzip };
}

describe("formatGeoIpMonth", () => {
  it("按 UTC 生成 YYYY-MM", () => {
    expect(formatGeoIpMonth(NOW)).toBe("2026-05");
  });
});

describe("geoIpDownloadUrl", () => {
  it("指向 DB-IP Lite 月度数据库", () => {
    expect(geoIpDownloadUrl("2026-05")).toBe(
      "https://download.db-ip.com/free/dbip-country-lite-2026-05.mmdb.gz"
    );
  });
});

describe("ensureGeoIpDatabase", () => {
  it("数据库缺失时下载并解压写入数据目录", async () => {
    const { fs, writes, fetchGzip } = harness();
    const result = await ensureGeoIpDatabase({
      databasePath: DATABASE_PATH,
      now: NOW,
      fileSystem: fs,
      fetchGzip,
    });

    expect(fetchGzip).toHaveBeenCalledWith(geoIpDownloadUrl("2026-05"));
    expect(result).toMatchObject({ ok: true, downloaded: true, month: "2026-05" });
    expect(writes).toHaveLength(1);
    expect(writes[0].path).toBe(DATABASE_PATH);
    expect(Buffer.from(writes[0].data).toString("utf8")).toBe("mmdb-bytes");
  });

  it("当月数据库已存在时跳过下载", async () => {
    const { fs, writes, fetchGzip } = harness({ existingMtime: Date.UTC(2026, 4, 2) });
    const result = await ensureGeoIpDatabase({
      databasePath: DATABASE_PATH,
      now: NOW,
      fileSystem: fs,
      fetchGzip,
    });

    expect(fetchGzip).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
    expect(result).toMatchObject({ ok: true, downloaded: false });
  });

  it("数据库来自上个月时重新下载", async () => {
    const { fs, writes, fetchGzip } = harness({ existingMtime: Date.UTC(2026, 3, 20) });
    const result = await ensureGeoIpDatabase({
      databasePath: DATABASE_PATH,
      now: NOW,
      fileSystem: fs,
      fetchGzip,
    });

    expect(fetchGzip).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(1);
    expect(result).toMatchObject({ ok: true, downloaded: true });
  });

  it("下载失败时保留上一版数据库且不写入文件", async () => {
    const { fs, writes, fetchGzip } = harness({
      existingMtime: Date.UTC(2026, 3, 20),
      fetchError: new Error("network unreachable"),
    });
    const result = await ensureGeoIpDatabase({
      databasePath: DATABASE_PATH,
      now: NOW,
      fileSystem: fs,
      fetchGzip,
    });

    expect(writes).toHaveLength(0);
    expect(result.ok).toBe(false);
    expect(result.downloaded).toBe(false);
    expect(result.error).toContain("network unreachable");
  });

  it("解压失败时不写入损坏文件", async () => {
    const { fs, writes } = harness({ payload: Buffer.from("not-gzip") });
    const result = await ensureGeoIpDatabase({
      databasePath: DATABASE_PATH,
      now: NOW,
      fileSystem: fs,
      fetchGzip: async () => Buffer.from("not-gzip"),
    });

    expect(writes).toHaveLength(0);
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  });
});
