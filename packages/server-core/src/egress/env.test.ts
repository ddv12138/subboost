import { describe, expect, it } from "vitest";
import {
  DEFAULT_EGRESS_IPV4_ENDPOINT,
  DEFAULT_EGRESS_IPV6_ENDPOINT,
  DEFAULT_MIHOMO_BINARY_PATH,
  resolveEgressProbeEnvConfig,
} from "./env";

describe("resolveEgressProbeEnvConfig", () => {
  it("没有配置环境变量时使用默认值", () => {
    const config = resolveEgressProbeEnvConfig({});
    expect(config).toEqual({
      mihomoBinaryPath: DEFAULT_MIHOMO_BINARY_PATH,
      ipv4Endpoint: DEFAULT_EGRESS_IPV4_ENDPOINT,
      ipv6Endpoint: DEFAULT_EGRESS_IPV6_ENDPOINT,
      dataDir: "./data",
      geoipDatabasePath: "./data/geoip/dbip-country-lite.mmdb",
    });
  });

  it("允许覆盖可执行文件、探测地址、数据目录与数据库路径", () => {
    const config = resolveEgressProbeEnvConfig({
      SUBBOOST_MIHOMO_PATH: "/opt/mihomo/bin/mihomo",
      SUBBOOST_EGRESS_IPV4_ENDPOINT: "https://v4.example.com/ip",
      SUBBOOST_EGRESS_IPV6_ENDPOINT: "https://v6.example.com/ip",
      SUBBOOST_DATA_DIR: "/data/",
      SUBBOOST_GEOIP_DB_PATH: "/var/lib/geoip/country.mmdb",
    });
    expect(config).toEqual({
      mihomoBinaryPath: "/opt/mihomo/bin/mihomo",
      ipv4Endpoint: "https://v4.example.com/ip",
      ipv6Endpoint: "https://v6.example.com/ip",
      dataDir: "/data",
      geoipDatabasePath: "/var/lib/geoip/country.mmdb",
    });
  });

  it("空字符串回退到默认值", () => {
    const config = resolveEgressProbeEnvConfig({
      SUBBOOST_MIHOMO_PATH: "  ",
      SUBBOOST_EGRESS_IPV4_ENDPOINT: "",
      SUBBOOST_DATA_DIR: " ",
    });
    expect(config.mihomoBinaryPath).toBe(DEFAULT_MIHOMO_BINARY_PATH);
    expect(config.ipv4Endpoint).toBe(DEFAULT_EGRESS_IPV4_ENDPOINT);
    expect(config.geoipDatabasePath).toBe("./data/geoip/dbip-country-lite.mmdb");
  });
});
