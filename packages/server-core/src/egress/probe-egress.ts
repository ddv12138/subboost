/**
 * 出口探测的应用层入口：准备 GeoIP 数据库、启动 Mihomo 探测批次、
 * 通过出口编排更新节点观测，并把结果映射为接口返回值。
 */

import { observeNodeEgress, type EgressObservationConfig } from "@subboost/core/egress/orchestrate";
import type {
  EgressAddressFamily,
  EgressStatus,
  ParsedNode,
} from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import { resolveEgressProbeEnvConfig, type EgressProbeEnvConfig } from "./env";
import { createGeoIpLookup } from "./geoip";
import { ensureGeoIpDatabase } from "./geoip-download";
import { createMihomoEgressProbe, type MihomoEgressProbeBatch } from "./mihomo-probe";

export interface EgressProbeNodeResult {
  name: string;
  ip: string | null;
  country: string | null;
  family: EgressAddressFamily | null;
  status: EgressStatus;
  checkedAt: number | null;
  attemptedAt: number | null;
  error: string | null;
  /** 本次结果对应的连接身份键；客户端写回结果时必须保留，否则下一次失败会丢掉仍未过期的结果。 */
  identityKey: string | null;
}

export interface MihomoBatchInput {
  nodes: ParsedNode[];
  /** 中转链可能引用但不直接探测的节点。 */
  chainNodes?: ParsedNode[];
  dialerProxyGroups?: DialerProxyGroup[];
  lookupCountry: (ip: string) => Promise<string | null>;
  env: EgressProbeEnvConfig;
}

export interface ProbeNodeEgressDeps {
  createBatch?: (input: MihomoBatchInput) => MihomoEgressProbeBatch;
  ensureDatabase?: () => Promise<unknown>;
  lookupCountry?: (ip: string) => Promise<string | null>;
  resolveEnv?: () => EgressProbeEnvConfig;
}

export interface ProbeNodeEgressOptions {
  nodes: ParsedNode[];
  /** 中转链可能引用但不直接探测的节点；缺省时只用 `nodes` 解析链路。 */
  chainNodes?: ParsedNode[];
  dialerProxyGroups?: DialerProxyGroup[];
  config?: Partial<EgressObservationConfig>;
  /** 手动重新检测：即使结果未过期也重新探测。 */
  force?: boolean;
  now?: number;
  deps?: ProbeNodeEgressDeps;
}

function readEgress(node: ParsedNode): Record<string, unknown> | undefined {
  const meta = (node as unknown as Record<string, unknown>)._meta as
    | Record<string, unknown>
    | undefined;
  const egress = meta?.egress;
  return egress && typeof egress === "object" ? (egress as Record<string, unknown>) : undefined;
}

function toResult(node: ParsedNode): EgressProbeNodeResult {
  const egress = readEgress(node);
  if (!egress) {
    return {
      name: node.name,
      ip: null,
      country: null,
      family: null,
      status: "unknown",
      checkedAt: null,
      attemptedAt: null,
      error: null,
      identityKey: null,
    };
  }
  const status = egress.status;
  return {
    name: node.name,
    ip: typeof egress.ip === "string" ? egress.ip : null,
    country: typeof egress.country === "string" ? egress.country : null,
    family: egress.family === "ipv4" || egress.family === "ipv6" ? egress.family : null,
    status: status === "ok" || status === "failed" || status === "unknown" ? status : "unknown",
    checkedAt: typeof egress.checkedAt === "number" ? egress.checkedAt : null,
    attemptedAt: typeof egress.attemptedAt === "number" ? egress.attemptedAt : null,
    error: typeof egress.error === "string" ? egress.error : null,
    identityKey: typeof egress.identityKey === "string" ? egress.identityKey : null,
  };
}

/**
 * 探测一批节点的真实出口。
 *
 * 返回节点快照（含 `_meta.egress`）与面向接口的结果列表。探测结束后一定会停止
 * Mihomo 进程并清理临时配置；单个节点失败只影响该节点的结果。
 */
export async function probeNodeEgress(
  options: ProbeNodeEgressOptions
): Promise<{ results: EgressProbeNodeResult[]; nodes: ParsedNode[] }> {
  const deps = options.deps ?? {};
  const env = deps.resolveEnv ? deps.resolveEnv() : resolveEgressProbeEnvConfig();
  const ensureDatabase = deps.ensureDatabase ?? (() => ensureGeoIpDatabase({ databasePath: env.geoipDatabasePath }));
  await ensureDatabase().catch(() => null);

  const lookupCountry = deps.lookupCountry ?? createGeoIpLookup({ databasePath: env.geoipDatabasePath }).lookup;
  const createBatch = deps.createBatch ?? ((input: MihomoBatchInput) =>
    createMihomoEgressProbe({
      nodes: input.nodes,
      chainNodes: input.chainNodes,
      dialerProxyGroups: input.dialerProxyGroups,
      lookupCountry: input.lookupCountry,
      binaryPath: input.env.mihomoBinaryPath,
      endpoints: { ipv4: input.env.ipv4Endpoint, ipv6: input.env.ipv6Endpoint },
    }));

  const batch = createBatch({
    nodes: options.nodes,
    chainNodes: options.chainNodes,
    dialerProxyGroups: options.dialerProxyGroups,
    lookupCountry,
    env,
  });

  try {
    const observed = await observeNodeEgress({
      nodes: options.nodes,
      probe: batch.probe,
      now: options.now ?? Date.now(),
      // 部署配置（有效期、超时、并发、单次节点上限）作为默认值，请求参数优先
      config: { ...env.observation, ...(options.config ?? {}) },
      dialerNodes: options.chainNodes ?? options.nodes,
      dialerProxyGroups: options.dialerProxyGroups,
      force: options.force,
    });
    return { nodes: observed, results: observed.map(toResult) };
  } finally {
    await batch.close().catch(() => {});
  }
}
