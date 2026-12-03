import { describe, expect, it, vi } from "vitest";
import { createGeoIpLookup, type GeoIpReader } from "./geoip";

function readerWith(records: Record<string, { country?: { iso_code?: string } } | null>): GeoIpReader {
  return {
    get(ip: string) {
      return records[ip] ?? null;
    },
  };
}

describe("createGeoIpLookup", () => {
  it("命中数据库时返回两位小写国家码", async () => {
    const lookup = createGeoIpLookup({
      databasePath: "/data/geoip/dbip-country-lite.mmdb",
      openReader: async () => readerWith({ "203.0.113.7": { country: { iso_code: "JP" } } }),
    });

    await expect(lookup.lookup("203.0.113.7")).resolves.toBe("jp");
  });

  it("数据库未命中时返回 null，不按节点名称猜测", async () => {
    const lookup = createGeoIpLookup({
      databasePath: "/data/geoip/dbip-country-lite.mmdb",
      openReader: async () => readerWith({}),
    });

    await expect(lookup.lookup("203.0.113.9")).resolves.toBeNull();
  });

  it("数据库文件缺失时返回 null 而不是抛错", async () => {
    const openReader = vi.fn(async () => {
      throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
    });
    const lookup = createGeoIpLookup({ databasePath: "/missing.mmdb", openReader });

    await expect(lookup.lookup("203.0.113.7")).resolves.toBeNull();
    await expect(lookup.lookup("203.0.113.8")).resolves.toBeNull();
    expect(openReader).toHaveBeenCalledTimes(1);
  });

  it("查询抛出异常时返回 null", async () => {
    const lookup = createGeoIpLookup({
      databasePath: "/data/geoip/dbip-country-lite.mmdb",
      openReader: async () => ({
        get() {
          throw new Error("invalid ip");
        },
      }),
    });

    await expect(lookup.lookup("not-an-ip")).resolves.toBeNull();
  });

  it("首次查询才打开数据库，reload 后重新打开", async () => {
    const openReader = vi.fn(async () => readerWith({ "203.0.113.7": { country: { iso_code: "US" } } }));
    const lookup = createGeoIpLookup({ databasePath: "/data/geoip/dbip-country-lite.mmdb", openReader });

    expect(openReader).not.toHaveBeenCalled();
    await lookup.lookup("203.0.113.7");
    await lookup.lookup("203.0.113.7");
    expect(openReader).toHaveBeenCalledTimes(1);

    lookup.reload();
    await lookup.lookup("203.0.113.7");
    expect(openReader).toHaveBeenCalledTimes(2);
  });

  it("非法国家码视为未知", async () => {
    const lookup = createGeoIpLookup({
      databasePath: "/data/geoip/dbip-country-lite.mmdb",
      openReader: async () => readerWith({ "203.0.113.7": { country: { iso_code: "JPN" } } }),
    });

    await expect(lookup.lookup("203.0.113.7")).resolves.toBeNull();
  });
});
