/**
 * 出口检测执行入口：按当前编辑器节点与中转信息调用管理员探测接口，并把结果写回编辑器状态。
 *
 * 这里只做本机的一次性检测，不负责持久化、定时重测或排队（由后续需求处理）。
 */

import type { ParsedNode } from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import type { SubscriptionSource } from "@subboost/ui/store/config-store";
import { selectEgressProbeTargets, type NodeEgressProbeResult } from "@subboost/ui/store/config-store/egress";

export interface EgressProbeRequestPayload {
  /** 本次要探测的节点，按批次拆分。 */
  nodes: ParsedNode[];
  /**
   * 完整节点列表：中转组可能引用不在本批次里的入口节点，服务端需要它才能还原完整链路。
   */
  chainNodes: ParsedNode[];
  sources: Array<{ id: string; enabled?: boolean }>;
  dialerProxyGroups: DialerProxyGroup[];
  force: boolean;
}

export type EgressProbeTransport = (payload: EgressProbeRequestPayload) => Promise<NodeEgressProbeResult[]>;

export interface EgressProbeRunSummary {
  requestedNames: string[];
  okCount: number;
  failedCount: number;
  noResultCount: number;
  error: string | null;
}

export interface EgressProbeRunOptions {
  nodes: ParsedNode[];
  sources: SubscriptionSource[];
  dialerProxyGroups?: DialerProxyGroup[];
  transport: EgressProbeTransport;
  /** 写回探测结果；按批次分别调用，已完成批次的结果不会因后续失败丢失。 */
  applyResults?: (results: NodeEgressProbeResult[]) => void;
  /** 只重测指定节点；不传则重测全部可检测节点。 */
  targetNames?: string[];
  onStart?: (names: string[]) => void;
  onProgress?: (progress: { done: number; total: number }) => void;
  /** 每批最多探测的节点数；批次间串行执行，用于展示进度并限制单次请求规模。 */
  chunkSize?: number;
}

export const DEFAULT_EGRESS_PROBE_CHUNK_SIZE = 25;

function readSourceFlags(sources: unknown): Array<{ id: string; enabled?: boolean }> {
  if (!Array.isArray(sources)) return [];
  const out: Array<{ id: string; enabled?: boolean }> = [];
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    const record = source as { id?: unknown; enabled?: unknown };
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id) continue;
    out.push({ id, enabled: typeof record.enabled === "boolean" ? record.enabled : undefined });
  }
  return out;
}

function countResults(results: NodeEgressProbeResult[]) {
  let okCount = 0;
  let failedCount = 0;
  let noResultCount = 0;
  for (const result of results) {
    if (result.status === "ok") okCount += 1;
    else if (result.status === "failed") failedCount += 1;
    else noResultCount += 1;
  }
  return { okCount, failedCount, noResultCount };
}

function resolveChunkSize(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : DEFAULT_EGRESS_PROBE_CHUNK_SIZE;
}

/**
 * 执行一次出口检测。
 *
 * 节点按批次串行提交，每批结束后立即写回结果并上报进度；某一批失败时保留已完成批次的结果，
 * 返回可读错误，让界面继续展示上一次成功结果。
 */
export async function runEgressProbe(options: EgressProbeRunOptions): Promise<EgressProbeRunSummary> {
  const { probeable } = selectEgressProbeTargets(options.nodes, options.sources);
  const targetNames = Array.isArray(options.targetNames) ? new Set(options.targetNames) : null;
  const requested = targetNames ? probeable.filter((node) => targetNames.has(node.name)) : probeable;
  const requestedNames = requested.map((node) => node.name);

  if (requested.length === 0) {
    return { requestedNames, okCount: 0, failedCount: 0, noResultCount: 0, error: null };
  }

  options.onStart?.(requestedNames);
  options.onProgress?.({ done: 0, total: requested.length });

  const sources = readSourceFlags(options.sources);
  const dialerProxyGroups = options.dialerProxyGroups ?? [];
  const chunkSize = resolveChunkSize(options.chunkSize);
  const collected: NodeEgressProbeResult[] = [];

  for (let index = 0; index < requested.length; index += chunkSize) {
    const chunk = requested.slice(index, index + chunkSize);
    try {
      const results = await options.transport({
        nodes: chunk,
        chainNodes: options.nodes,
        sources,
        dialerProxyGroups,
        force: true,
      });
      collected.push(...results);
      options.applyResults?.(results);
      options.onProgress?.({ done: Math.min(index + chunk.length, requested.length), total: requested.length });
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : "出口检测失败";
      return { requestedNames, ...countResults(collected), error: message };
    }
  }

  return { requestedNames, ...countResults(collected), error: null };
}
