/**
 * 订阅快照的出口检测调度：保存配置、刷新订阅和周期扫描都通过这里在后台更新
 * 节点出口观测，结果写回加密节点快照，不阻塞订阅生成与刷新请求。
 */

import { normalizeCountryGroupsConfig } from "@subboost/core/country-groups";
import { parseDialerProxyGroups } from "@subboost/core/egress/dialer-groups";
import { selectEgressProbeTargets } from "@subboost/core/egress/eligibility";
import { buildEgressIdentityKey } from "@subboost/core/egress/identity";
import {
  listEgressProbeTargets,
  type EgressObservationConfig,
} from "@subboost/core/egress/orchestrate";
import { stableJsonStringify } from "@subboost/core/node-identity";
import type { EgressObservation, ParsedNode } from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import { probeNodeEgress, resolveEgressProbeEnvConfig } from "@subboost/server-core/egress";
import { decryptJson, decryptJsonObject, encryptJson } from "./crypto";
import { prisma } from "./prisma";

export interface SubscriptionEgressProbeInput {
  nodes: ParsedNode[];
  /** 中转链可能引用但不直接探测的节点，用于还原完整链路。 */
  chainNodes?: ParsedNode[];
  dialerProxyGroups?: DialerProxyGroup[];
  /** 部署配置里的有效期、超时、并发与单次节点上限。 */
  observation?: Partial<EgressObservationConfig>;
  now: number;
  force?: boolean;
}

/** 后台检测入口：接收待检测节点，返回带出口观测的节点快照。 */
export type SubscriptionEgressProbe = (input: SubscriptionEgressProbeInput) => Promise<ParsedNode[]>;

export interface EgressDetectionDependencies {
  /** 测试用假探测入口；缺省使用 Mihomo 探测适配器。 */
  probe?: SubscriptionEgressProbe;
  /** 测试用可控时钟，返回 epoch 毫秒。 */
  now?: () => number;
  /** 覆盖部署配置里的出口观测参数（有效期、超时、并发、单次节点上限）。 */
  observation?: Partial<EgressObservationConfig>;
  logger?: Pick<Console, "info" | "error">;
}

export interface EgressDetectionSummary {
  subscriptionId: string;
  /** 本次判断为需要探测的节点数。 */
  probed: number;
  updated: boolean;
  error: string | null;
}

export interface EgressSweepSummary {
  scanned: number;
  /** 本次扫描中实际写回新结果的订阅数。 */
  updatedSubscriptionCount: number;
  results: EgressDetectionSummary[];
}

type EgressSubscriptionRow = {
  id: string;
  encryptedNodes: string;
  encryptedConfig: string;
};

const defaultProbe: SubscriptionEgressProbe = async (input) => {
  const { nodes } = await probeNodeEgress({
    nodes: input.nodes,
    chainNodes: input.chainNodes,
    dialerProxyGroups: input.dialerProxyGroups,
    config: input.observation,
    now: input.now,
    force: input.force,
  });
  return nodes;
};

function resolveObservationConfig(
  deps: EgressDetectionDependencies
): EgressObservationConfig {
  return { ...resolveEgressProbeEnvConfig().observation, ...(deps.observation ?? {}) };
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string" && error.trim()) return error.trim();
  return "未知错误";
}

function readEgress(node: ParsedNode): EgressObservation | undefined {
  const meta = (node as unknown as Record<string, unknown>)._meta as Record<string, unknown> | undefined;
  const egress = meta?.egress;
  return egress && typeof egress === "object" ? (egress as EgressObservation) : undefined;
}

function withEgress(node: ParsedNode, egress: EgressObservation): ParsedNode {
  const record = node as unknown as Record<string, unknown>;
  const meta = (record._meta as Record<string, unknown> | undefined) ?? {};
  return { ...record, _meta: { ...meta, egress } } as unknown as ParsedNode;
}

/** 订阅配置是否启用了国家分组。 */
export function isEgressDetectionEnabled(config: Record<string, unknown>): boolean {
  return normalizeCountryGroupsConfig(config.countryGroups).enabled;
}

/**
 * 只探测会进入最终输出的节点。
 *
 * 与编辑器共用同一份准入规则：跳过停用来源、`proxy-providers` 来源（服务端拿不到定义）与信息节点。
 */
function selectProbeNodes(nodes: ParsedNode[], config: Record<string, unknown>): ParsedNode[] {
  return selectEgressProbeTargets(nodes, config.sources).probeable;
}

/** 读取订阅配置里的中转组；格式非法时按没有中转组处理。 */
function readDialerProxyGroups(config: Record<string, unknown>): DialerProxyGroup[] {
  const parsed = parseDialerProxyGroups(config.dialerProxyGroups);
  return parsed.ok ? parsed.groups : [];
}

function readNodes(row: Pick<EgressSubscriptionRow, "encryptedNodes">): ParsedNode[] {
  return decryptJson<ParsedNode[]>(row.encryptedNodes, []);
}

function readConfig(row: Pick<EgressSubscriptionRow, "encryptedConfig">): Record<string, unknown> {
  return decryptJsonObject(row.encryptedConfig);
}

function observationTimestamp(egress: EgressObservation): number {
  return egress.checkedAt ?? egress.attemptedAt ?? -Infinity;
}

/**
 * 把探测得到的观测结果合并回当前快照。
 *
 * 以连接身份键匹配，节点改名不影响复用；探测期间快照被刷新时，新增节点保持原样，
 * 不会因为一次后台检测覆盖订阅刷新结果。
 */
function mergeEgressObservations(
  nodes: ParsedNode[],
  observed: ParsedNode[],
  dialerProxyGroups: DialerProxyGroup[]
): ParsedNode[] {
  const context = { nodes, dialerProxyGroups };
  const observations = new Map<string, EgressObservation>();
  for (const node of observed) {
    const egress = readEgress(node);
    if (!egress) continue;
    const identityKey = egress.identityKey || buildEgressIdentityKey(node, context);
    const previous = observations.get(identityKey);
    if (!previous || observationTimestamp(egress) >= observationTimestamp(previous)) {
      observations.set(identityKey, egress);
    }
  }
  if (observations.size === 0) return nodes;

  return nodes.map((node) => {
    const identityKey = buildEgressIdentityKey(node, context);
    const egress = observations.get(identityKey);
    if (!egress) return node;
    const current = readEgress(node);
    if (current && stableJsonStringify(current) === stableJsonStringify(egress)) return node;
    return withEgress(node, egress);
  });
}

function makeSummary(
  subscriptionId: string,
  probed: number,
  updated: boolean,
  error: string | null
): EgressDetectionSummary {
  return { subscriptionId, probed, updated, error };
}

/**
 * 对一条订阅执行一次后台出口检测。
 *
 * 仍可复用的结果不会重新探测；探测完成后重新读取快照并合并结果，只更新加密节点，
 * 不改动订阅缓存有效期与自动更新状态。
 */
export async function detectSubscriptionEgress(
  subscriptionId: string,
  deps: EgressDetectionDependencies = {}
): Promise<EgressDetectionSummary | null> {
  const now = deps.now ?? Date.now;
  const logger = deps.logger ?? console;
  const probe = deps.probe ?? defaultProbe;

  const row = (await prisma.subscription.findUnique({
    where: { id: subscriptionId },
  })) as EgressSubscriptionRow | null;
  if (!row) return null;

  const config = readConfig(row);
  if (!isEgressDetectionEnabled(config)) return makeSummary(subscriptionId, 0, false, null);

  const nodes = readNodes(row);
  const probeNodes = selectProbeNodes(nodes, config);
  if (probeNodes.length === 0) return makeSummary(subscriptionId, 0, false, null);

  const dialerProxyGroups = readDialerProxyGroups(config);
  const observation = resolveObservationConfig(deps);
  const detectionNow = now();
  const targets = listEgressProbeTargets({
    nodes: probeNodes,
    now: detectionNow,
    config: observation,
    dialerNodes: nodes,
    dialerProxyGroups,
  });
  if (targets.length === 0) return makeSummary(subscriptionId, 0, false, null);

  let observed: ParsedNode[];
  try {
    observed = await probe({
      nodes: probeNodes,
      chainNodes: nodes,
      dialerProxyGroups,
      observation,
      now: detectionNow,
    });
  } catch (error) {
    const message = describeError(error);
    logger.error("[egress-detection] probe failed", { subscriptionId, message });
    return makeSummary(subscriptionId, targets.length, false, message);
  }

  const current = (await prisma.subscription.findUnique({
    where: { id: subscriptionId },
  })) as EgressSubscriptionRow | null;
  if (!current) return makeSummary(subscriptionId, targets.length, false, null);

  const currentNodes = readNodes(current);
  const currentConfig = readConfig(current);
  const merged = mergeEgressObservations(
    currentNodes,
    observed,
    readDialerProxyGroups(currentConfig)
  );
  if (stableJsonStringify(merged) === stableJsonStringify(currentNodes)) {
    return makeSummary(subscriptionId, targets.length, false, null);
  }

  await prisma.subscription.update({
    where: { id: subscriptionId },
    data: { encryptedNodes: encryptJson(merged) },
  });
  logger.info("[egress-detection] updated", {
    subscriptionId,
    probed: targets.length,
    nodeCount: merged.length,
  });
  return makeSummary(subscriptionId, targets.length, true, null);
}

const inFlight = new Map<string, Promise<EgressDetectionSummary | null>>();

/**
 * 在后台启动一次检测；同一订阅同时只运行一个任务，重复触发复用进行中的任务。
 *
 * 调用方不需要等待返回的 Promise，失败只记录日志，不影响订阅保存、刷新与访问。
 */
export function scheduleSubscriptionEgressDetection(
  subscriptionId: string,
  deps: EgressDetectionDependencies = {}
): Promise<EgressDetectionSummary | null> {
  const running = inFlight.get(subscriptionId);
  if (running) return running;

  const logger = deps.logger ?? console;
  const flight = detectSubscriptionEgress(subscriptionId, deps).catch((error) => {
    logger.error("[egress-detection] failed", {
      subscriptionId,
      message: describeError(error),
    });
    return null;
  });
  inFlight.set(subscriptionId, flight);
  const clear = () => {
    if (inFlight.get(subscriptionId) === flight) inFlight.delete(subscriptionId);
  };
  void flight.then(clear, clear);
  return flight;
}

/**
 * 周期性扫描：为启用了国家分组且存在待探测节点的订阅发起检测。
 *
 * 不依赖订阅自动更新开关；仍有效的结果由检测入口直接复用。
 */
export async function runLocalEgressSweep(
  deps: EgressDetectionDependencies = {}
): Promise<EgressSweepSummary> {
  const now = deps.now ?? Date.now;
  const rows = (await prisma.subscription.findMany({})) as EgressSubscriptionRow[];
  const results: EgressDetectionSummary[] = [];

  for (const row of rows) {
    const config = readConfig(row);
    if (!isEgressDetectionEnabled(config)) continue;

    const nodes = readNodes(row);
    const probeNodes = selectProbeNodes(nodes, config);
    if (probeNodes.length === 0) continue;

    const targets = listEgressProbeTargets({
      nodes: probeNodes,
      now: now(),
      config: resolveObservationConfig(deps),
      dialerNodes: nodes,
      dialerProxyGroups: readDialerProxyGroups(config),
    });
    if (targets.length === 0) continue;

    const result = await scheduleSubscriptionEgressDetection(row.id, deps);
    if (result) results.push(result);
  }

  return {
    scanned: rows.length,
    updatedSubscriptionCount: results.filter((result) => result.updated).length,
    results,
  };
}
