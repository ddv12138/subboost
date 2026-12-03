import type { EgressObservationConfig } from "@subboost/core/egress/orchestrate";
import { DEFAULT_EGRESS_OBSERVATION_CONFIG } from "@subboost/core/egress/orchestrate";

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
  /** 出口结果有效期、单次探测超时、并发数与单次执行节点上限。 */
  observation: EgressObservationConfig;
}

type EnvRecord = Record<string, string | undefined>;

function readEnv(env: EnvRecord, name: string, fallback: string): string {
  const value = env[name];
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed : fallback;
}

function readPositiveNumber(env: EnvRecord, name: string, fallback: number): number {
  const raw = env[name];
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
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
 * - `SUBBOOST_EGRESS_RESULT_TTL_HOURS`：出口结果有效期（小时），默认 24
 * - `SUBBOOST_EGRESS_PROBE_TIMEOUT_MS`：每个地址族的探测超时（毫秒），默认 8000
 * - `SUBBOOST_EGRESS_PROBE_CONCURRENCY`：单次执行的并发探测数，默认 4
 * - `SUBBOOST_EGRESS_MAX_NODES_PER_RUN`：单次执行最多处理的节点数，默认 200
 */
export function resolveEgressProbeEnvConfig(env: EnvRecord = process.env): EgressProbeEnvConfig {
  const dataDir = trimTrailingSlash(readEnv(env, "SUBBOOST_DATA_DIR", DEFAULT_EGRESS_DATA_DIR));
  const ttlHours = readPositiveNumber(env, "SUBBOOST_EGRESS_RESULT_TTL_HOURS", 24);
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
    observation: {
      ttlMs: Math.round(ttlHours * 60 * 60 * 1000),
      timeoutMs: readPositiveNumber(
        env,
        "SUBBOOST_EGRESS_PROBE_TIMEOUT_MS",
        DEFAULT_EGRESS_OBSERVATION_CONFIG.timeoutMs
      ),
      concurrency: Math.floor(
        readPositiveNumber(
          env,
          "SUBBOOST_EGRESS_PROBE_CONCURRENCY",
          DEFAULT_EGRESS_OBSERVATION_CONFIG.concurrency
        )
      ),
      maxNodes: Math.floor(
        readPositiveNumber(
          env,
          "SUBBOOST_EGRESS_MAX_NODES_PER_RUN",
          DEFAULT_EGRESS_OBSERVATION_CONFIG.maxNodes
        )
      ),
    },
  };
}
