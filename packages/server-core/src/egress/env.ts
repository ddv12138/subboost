export const DEFAULT_MIHOMO_BINARY_PATH = "/usr/local/bin/mihomo";
export const DEFAULT_EGRESS_IPV4_ENDPOINT = "https://ipv4.icanhazip.com";
export const DEFAULT_EGRESS_IPV6_ENDPOINT = "https://ipv6.icanhazip.com";
export const DEFAULT_EGRESS_DATA_DIR = "./data";
export const GEOIP_DATABASE_FILE_NAME = "dbip-country-lite.mmdb";

export interface EgressProbeEnvConfig {
  mihomoBinaryPath: string;
  ipv4Endpoint: string;
  ipv6Endpoint: string;
  dataDir: string;
  geoipDatabasePath: string;
}

type EnvRecord = Record<string, string | undefined>;

function readEnv(env: EnvRecord, name: string, fallback: string): string {
  const value = env[name];
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed : fallback;
}

function trimTrailingSlash(value: string): string {
  return value.length > 1 ? value.replace(/\/+$/, "") : value;
}

/**
 * 读取出口探测相关的部署配置。
 *
 * 所有值都可以通过环境变量覆盖，未配置时使用镜像内置的默认值：
 * - `SUBBOOST_MIHOMO_PATH`：Mihomo 可执行文件路径
 * - `SUBBOOST_EGRESS_IPV4_ENDPOINT` / `SUBBOOST_EGRESS_IPV6_ENDPOINT`：公网 IP 查询地址
 * - `SUBBOOST_DATA_DIR`：数据目录，默认 `./data`
 * - `SUBBOOST_GEOIP_DB_PATH`：DB-IP Lite 数据库路径，默认 `<数据目录>/geoip/dbip-country-lite.mmdb`
 */
export function resolveEgressProbeEnvConfig(env: EnvRecord = process.env): EgressProbeEnvConfig {
  const dataDir = trimTrailingSlash(readEnv(env, "SUBBOOST_DATA_DIR", DEFAULT_EGRESS_DATA_DIR));
  return {
    mihomoBinaryPath: readEnv(env, "SUBBOOST_MIHOMO_PATH", DEFAULT_MIHOMO_BINARY_PATH),
    ipv4Endpoint: readEnv(env, "SUBBOOST_EGRESS_IPV4_ENDPOINT", DEFAULT_EGRESS_IPV4_ENDPOINT),
    ipv6Endpoint: readEnv(env, "SUBBOOST_EGRESS_IPV6_ENDPOINT", DEFAULT_EGRESS_IPV6_ENDPOINT),
    dataDir,
    geoipDatabasePath: readEnv(
      env,
      "SUBBOOST_GEOIP_DB_PATH",
      `${dataDir}/geoip/${GEOIP_DATABASE_FILE_NAME}`
    ),
  };
}
