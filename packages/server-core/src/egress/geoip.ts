/**
 * 本地 GeoIP 国家判定（DB-IP Lite MMDB，CC BY 4.0）。
 *
 * 数据来源：https://db-ip.com
 */

export interface GeoIpRecord {
  country?: { iso_code?: string | null } | null;
}

export interface GeoIpReader {
  get(ip: string): GeoIpRecord | null;
}

export type GeoIpReaderFactory = (databasePath: string) => Promise<GeoIpReader>;

export interface GeoIpLookupOptions {
  databasePath: string;
  /** 注入的数据库读取器，默认使用 maxmind 官方读取器。 */
  openReader?: GeoIpReaderFactory;
}

export interface GeoIpLookup {
  readonly databasePath: string;
  /** 返回两位小写国家码；数据库缺失、未命中或查询失败都返回 null。 */
  lookup(ip: string): Promise<string | null>;
  /** 数据库文件更新后丢弃缓存的读取器，下次查询重新打开。 */
  reload(): void;
}

const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/i;

export function normalizeCountryCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return COUNTRY_CODE_PATTERN.test(trimmed) ? trimmed.toLowerCase() : null;
}

async function openMaxmindReader(databasePath: string): Promise<GeoIpReader> {
  const maxmind = await import("maxmind");
  return (await maxmind.open(databasePath)) as unknown as GeoIpReader;
}

/**
 * 惰性打开 MMDB 数据库的国家查询器。
 *
 * 数据库文件缺失或内容不可读时只返回 null，不抛错、也不根据节点名称推断国家。
 */
export function createGeoIpLookup(options: GeoIpLookupOptions): GeoIpLookup {
  const openReader = options.openReader ?? openMaxmindReader;
  let readerPromise: Promise<GeoIpReader | null> | null = null;

  function getReader(): Promise<GeoIpReader | null> {
    if (!readerPromise) {
      readerPromise = openReader(options.databasePath).catch(() => null);
    }
    return readerPromise;
  }

  return {
    databasePath: options.databasePath,
    async lookup(ip: string) {
      if (typeof ip !== "string" || !ip.trim()) return null;
      const reader = await getReader();
      if (!reader) return null;
      try {
        const record = reader.get(ip.trim());
        return normalizeCountryCode(record?.country?.iso_code);
      } catch {
        return null;
      }
    },
    reload() {
      readerPromise = null;
    },
  };
}
