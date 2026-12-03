import type {
  EgressAddressFamily,
  EgressObservation,
  ParsedNode,
} from "../types/node";
import type { DialerProxyGroup } from "../types/template-config";
import { normalizeObservedCountry } from "../country-group-codes";
import { buildEgressIdentityKey } from "./identity";

export interface EgressProbeRequest {
  node: ParsedNode;
  family: EgressAddressFamily;
  timeoutMs: number;
}

export interface EgressProbeResult {
  ip: string;
  country?: string | null;
  family?: EgressAddressFamily;
}

/**
 * 由调用方注入的探测函数。探测函数实现网络访问，编排逻辑不关心它如何工作。
 */
export type EgressProbe = (request: EgressProbeRequest) => Promise<EgressProbeResult>;

export interface EgressObservationConfig {
  /** 成功结果的有效期，默认 24 小时。 */
  ttlMs: number;
  /** 单次执行的最大并发探测数。 */
  concurrency: number;
  /** 每次地址族探测的超时时间。 */
  timeoutMs: number;
  /** 单次执行最多处理的节点数。 */
  maxNodes: number;
}

export const DEFAULT_EGRESS_TTL_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_EGRESS_OBSERVATION_CONFIG: EgressObservationConfig = {
  ttlMs: DEFAULT_EGRESS_TTL_MS,
  concurrency: 4,
  timeoutMs: 8000,
  maxNodes: 200,
};

export interface ObserveNodeEgressOptions {
  nodes: ParsedNode[];
  probe: EgressProbe;
  /** 当前时间（epoch 毫秒）。 */
  now: number;
  config?: Partial<EgressObservationConfig>;
  /** 用于解析节点中转链的节点列表。 */
  dialerNodes?: ParsedNode[];
  /** 用于解析节点中转链的中转组。 */
  dialerProxyGroups?: DialerProxyGroup[];
  /** 手动重测：即使结果未过期也重新探测；失败时未过期的旧结果仍然保留。 */
  force?: boolean;
}

interface NodeGroup {
  key: string;
  indices: number[];
  nodes: ParsedNode[];
}

function readEgress(node: ParsedNode): EgressObservation | undefined {
  const meta = (node as unknown as Record<string, unknown>)._meta as Record<string, unknown> | undefined;
  const egress = meta?.egress;
  if (!egress || typeof egress !== "object") return undefined;
  return egress as EgressObservation;
}

function withEgress(node: ParsedNode, egress: EgressObservation): ParsedNode {
  const record = node as unknown as Record<string, unknown>;
  const meta = (record._meta as Record<string, unknown> | undefined) ?? {};
  return {
    ...node,
    _meta: { ...meta, egress },
  } as unknown as ParsedNode;
}

function resolveConfig(config?: Partial<EgressObservationConfig>): EgressObservationConfig {
  const resolved = { ...DEFAULT_EGRESS_OBSERVATION_CONFIG, ...(config ?? {}) };
  return {
    ttlMs: Number.isFinite(resolved.ttlMs) && resolved.ttlMs > 0 ? resolved.ttlMs : DEFAULT_EGRESS_TTL_MS,
    concurrency:
      Number.isFinite(resolved.concurrency) && resolved.concurrency > 0
        ? Math.floor(resolved.concurrency)
        : DEFAULT_EGRESS_OBSERVATION_CONFIG.concurrency,
    timeoutMs:
      Number.isFinite(resolved.timeoutMs) && resolved.timeoutMs > 0
        ? resolved.timeoutMs
        : DEFAULT_EGRESS_OBSERVATION_CONFIG.timeoutMs,
    maxNodes:
      Number.isFinite(resolved.maxNodes) && resolved.maxNodes > 0
        ? Math.floor(resolved.maxNodes)
        : DEFAULT_EGRESS_OBSERVATION_CONFIG.maxNodes,
  };
}

function isUnexpired(egress: EgressObservation, now: number, ttlMs: number): boolean {
  if (egress.status === "unknown") return false;
  if (typeof egress.checkedAt !== "number" || !Number.isFinite(egress.checkedAt)) return false;
  return egress.checkedAt + ttlMs > now;
}

function isReusable(
  egress: EgressObservation | undefined,
  identityKey: string,
  now: number,
  ttlMs: number
): egress is EgressObservation {
  return Boolean(egress) && egress!.identityKey === identityKey && isUnexpired(egress!, now, ttlMs);
}

export interface EgressProbeTarget {
  index: number;
  node: ParsedNode;
  identityKey: string;
}

export interface ListEgressProbeTargetsOptions {
  nodes: ParsedNode[];
  /** 当前时间（epoch 毫秒）。 */
  now: number;
  config?: Partial<EgressObservationConfig>;
  /** 用于解析节点中转链的节点列表。 */
  dialerNodes?: ParsedNode[];
  /** 用于解析节点中转链的中转组。 */
  dialerProxyGroups?: DialerProxyGroup[];
  /** 手动重测：忽略已有结果，所有节点都成为目标。 */
  force?: boolean;
}

/**
 * 列出本次执行需要探测的节点。
 *
 * 与 `observeNodeEgress` 使用同一套有效期与连接身份判断，供后台调度在
 * 启动探测进程前过滤掉仍可复用结果的订阅。
 */
export function listEgressProbeTargets(options: ListEgressProbeTargetsOptions): EgressProbeTarget[] {
  const config = resolveConfig(options.config);
  const context = {
    nodes: options.dialerNodes ?? options.nodes,
    dialerProxyGroups: options.dialerProxyGroups,
  };
  const targets: EgressProbeTarget[] = [];
  options.nodes.forEach((node, index) => {
    const identityKey = buildEgressIdentityKey(node, context);
    if (options.force || !isReusable(readEgress(node), identityKey, options.now, config.ttlMs)) {
      targets.push({ index, node, identityKey });
    }
  });
  return targets;
}

function pickPrevious(group: NodeGroup, identityKey: string): EgressObservation | undefined {
  let picked: EgressObservation | undefined;
  for (const node of group.nodes) {
    const egress = readEgress(node);
    if (!egress || egress.identityKey !== identityKey) continue;
    const pickedAt = picked?.checkedAt ?? picked?.attemptedAt ?? -Infinity;
    const candidateAt = egress.checkedAt ?? egress.attemptedAt ?? -Infinity;
    if (!picked || candidateAt > pickedAt) picked = egress;
  }
  return picked;
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string" && error) return error;
  return "未知错误";
}

function normalizeCountry(country: string | null | undefined): string | undefined {
  const code = country?.trim().toLowerCase();
  if (!code || !/^[a-z]{2}$/.test(code)) return undefined;
  // 保留所有已识别的国家码，同时沿用现有英国分组使用的 uk。
  return normalizeObservedCountry(code) ?? code;
}

function normalizeFamily(
  family: EgressAddressFamily | undefined,
  fallback: EgressAddressFamily
): EgressAddressFamily {
  return family === "ipv4" || family === "ipv6" ? family : fallback;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 探测超时（${timeoutMs}ms）`)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

type ProbeSuccess = Pick<EgressObservation, "ip" | "country" | "family">;

async function probeFamily(
  probe: EgressProbe,
  node: ParsedNode,
  family: EgressAddressFamily,
  timeoutMs: number
): Promise<ProbeSuccess> {
  const result = await withTimeout(probe({ node, family, timeoutMs }), timeoutMs, family);
  const ip = typeof result?.ip === "string" ? result.ip.trim() : "";
  if (!ip) throw new Error("探测未返回出口 IP");
  return {
    ip,
    country: normalizeCountry(result.country),
    family: normalizeFamily(result.family, family),
  };
}

async function probeNode(probe: EgressProbe, node: ParsedNode, timeoutMs: number): Promise<ProbeSuccess> {
  const failures: string[] = [];
  for (const family of ["ipv4", "ipv6"] as const) {
    // 每个地址族各自得到完整超时：IPv4 耗尽超时后仍会尝试 IPv6
    try {
      return await probeFamily(probe, node, family, timeoutMs);
    } catch (error) {
      failures.push(`${family}: ${describeError(error)}`);
    }
  }
  throw new Error(failures.join("; "));
}

function failureObservation(
  previous: EgressObservation | undefined,
  identityKey: string,
  now: number,
  ttlMs: number,
  error: string
): EgressObservation {
  if (previous && isUnexpired(previous, now, ttlMs)) {
    return {
      ...previous,
      status: "failed",
      attemptedAt: now,
      error,
      identityKey,
    };
  }
  if (previous) {
    return {
      status: "unknown",
      checkedAt: previous.checkedAt,
      attemptedAt: now,
      error,
      identityKey,
    };
  }
  return {
    status: "failed",
    attemptedAt: now,
    error,
    identityKey,
  };
}

function groupByIdentity(
  nodes: ParsedNode[],
  context: { nodes: ParsedNode[]; dialerProxyGroups?: DialerProxyGroup[] }
): NodeGroup[] {
  const groups = new Map<string, NodeGroup>();
  nodes.forEach((node, index) => {
    const key = buildEgressIdentityKey(node, context);
    const group = groups.get(key) ?? { key, indices: [], nodes: [] };
    group.indices.push(index);
    group.nodes.push(node);
    groups.set(key, group);
  });
  return [...groups.values()];
}

function lastAttemptAt(group: NodeGroup): number {
  let latest = -Infinity;
  for (const node of group.nodes) {
    const egress = readEgress(node);
    if (!egress) continue;
    const candidate = Math.max(egress.checkedAt ?? -Infinity, egress.attemptedAt ?? -Infinity);
    if (Number.isFinite(candidate) && candidate > latest) latest = candidate;
  }
  return latest;
}

/**
 * 本次执行要探测的组：最久没有尝试过的先做。
 *
 * 旧实现总是取前 `maxNodes` 个节点，反复失败的前几个节点会永久占据名额。按最早尝试时间排序后，
 * 失败节点会被排到后面，同一批里的其它节点在后续执行中被覆盖。
 */
function selectProbeGroups(groups: NodeGroup[], maxNodes: number): NodeGroup[] {
  const ordered = groups.map((group, order) => ({ group, order, lastAttempt: lastAttemptAt(group) }));
  ordered.sort((a, b) => a.lastAttempt - b.lastAttempt || a.order - b.order);

  const selected: NodeGroup[] = [];
  let budget = maxNodes;
  for (const item of ordered) {
    if (budget <= 0) break;
    selected.push(item.group);
    budget -= Math.max(1, item.group.indices.length);
  }
  return selected;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  run: (item: T) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += concurrency) {
    await Promise.all(items.slice(i, i + concurrency).map(run));
  }
}

/**
 * 根据注入的探测函数和当前时间更新节点出口观测。
 *
 * - 未过期且连接身份键匹配的结果直接复用；
 * - 重测失败且旧结果未过期时保留旧国家；
 * - 旧结果过期后转为未知，从未成功的节点标记为检测失败；
 * - 优先 IPv4，IPv4 不可用时回退 IPv6，并记录实际使用的地址族；
 * - 相同连接身份的节点在单次执行内只探测一次，受并发、超时和节点数限制；
 * - 超过 `maxNodes` 的节点本次保持原样，优先处理最久没尝试过的，保证后续执行能覆盖其余节点。
 */
export async function observeNodeEgress(options: ObserveNodeEgressOptions): Promise<ParsedNode[]> {
  const config = resolveConfig(options.config);
  const now = options.now;
  const allNodes = options.nodes;
  if (allNodes.length === 0) return [];

  const context = {
    nodes: options.dialerNodes ?? allNodes,
    dialerProxyGroups: options.dialerProxyGroups,
  };
  const groups = groupByIdentity(allNodes, context);
  const updates = new Map<number, EgressObservation>();
  const pending: NodeGroup[] = [];

  for (const group of groups) {
    const previous = pickPrevious(group, group.key);
    if (!options.force && isReusable(previous, group.key, now, config.ttlMs)) {
      for (const index of group.indices) updates.set(index, previous!);
      continue;
    }
    pending.push(group);
  }

  const selected = selectProbeGroups(pending, config.maxNodes);

  await runWithConcurrency(selected, config.concurrency, async (group) => {
    const previous = pickPrevious(group, group.key);

    try {
      const success = await probeNode(options.probe, group.nodes[0], config.timeoutMs);
      const observation: EgressObservation = {
        status: "ok",
        ...success,
        checkedAt: now,
        attemptedAt: now,
        identityKey: group.key,
      };
      for (const index of group.indices) updates.set(index, observation);
    } catch (error) {
      const observation = failureObservation(
        previous,
        group.key,
        now,
        config.ttlMs,
        describeError(error)
      );
      for (const index of group.indices) updates.set(index, observation);
    }
  });

  return allNodes.map((node, index) => {
    const observation = updates.get(index);
    return observation ? withEgress(node, observation) : node;
  });
}
