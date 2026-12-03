import { describe, expect, it } from "vitest";
import {
  DEFAULT_EGRESS_IPV4_ENDPOINT,
  DEFAULT_EGRESS_IPV6_ENDPOINT,
  DEFAULT_MIHOMO_BINARY_PATH,
  resolveEgressProbeEnvConfig,
} from "./env";

const DEFAULT_OBSERVATION = { ttlMs: 24 * 60 * 60 * 1000, timeoutMs: 8000, concurrency: 4, maxNodes: 200 };

describe("resolveEgressProbeEnvConfig", () => {
  it("没有配置环境变量时使用默认值", () => {
    const config = resolveEgressProbeEnvConfig({});
    expect(config).toEqual({
      mihomoBinaryPath: DEFAULT_MIHOMO_BINARY_PATH,
      ipv4Endpoint: DEFAULT_EGRESS_IPV4_ENDPOINT,
      ipv6Endpoint: DEFAULT_EGRESS_IPV6_ENDPOINT,
      dataDir: "./data",
      geoipDatabasePath: "./data/geoip/dbip-country-lite.mmdb",
      observation: DEFAULT_OBSERVATION,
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
      observation: DEFAULT_OBSERVATION,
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

  it("允许部署时调整有效期、超时、并发与单次节点上限", () => {
    const config = resolveEgressProbeEnvConfig({
      SUBBOOST_EGRESS_RESULT_TTL_HOURS: "48",
      SUBBOOST_EGRESS_PROBE_TIMEOUT_MS: "15000",
      SUBBOOST_EGRESS_PROBE_CONCURRENCY: "2",
      SUBBOOST_EGRESS_MAX_NODES_PER_RUN: "50",
    });

    expect(config.observation).toEqual({
      ttlMs: 48 * 60 * 60 * 1000,
      timeoutMs: 15000,
      concurrency: 2,
      maxNodes: 50,
    });
  });

  it("非法数字回退到默认值", () => {
    const config = resolveEgressProbeEnvConfig({
      SUBBOOST_EGRESS_RESULT_TTL_HOURS: "0",
      SUBBOOST_EGRESS_PROBE_TIMEOUT_MS: "abc",
      SUBBOOST_EGRESS_PROBE_CONCURRENCY: "-1",
      SUBBOOST_EGRESS_MAX_NODES_PER_RUN: " ",
    });

    expect(config.observation).toEqual(DEFAULT_OBSERVATION);
  });
});
