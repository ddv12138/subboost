/**
 * 出口探测的节点准入规则。
 *
 * 编辑器里的手动检测与后台检测必须挑出同一批节点：停用来源的节点、`proxy-providers`
 * 来源的节点（服务端拿不到定义）和信息节点都不参与探测。
 */

import { filterEnabledSourceNodes } from "../subscription/source-enabled";
import { isSubscriptionInfoNodeName } from "../subscription/info-node-name";
import { getNodeSourceIds } from "../subscription/node-source-state";
import type { ParsedNode } from "../types/node";

export type EgressProbeSkipKind = "proxy-provider" | "info-node";

export interface EgressProbeSkip {
  node: ParsedNode;
  kind: EgressProbeSkipKind;
  reason: string;
}

export interface EgressProbeTargets {
  probeable: ParsedNode[];
  skipped: EgressProbeSkip[];
}

export const EGRESS_PROXY_PROVIDER_SKIP_REASON =
  "节点来自 proxy-providers 订阅源，由客户端拉取，服务端无法取得节点定义，不参与出口检测";

export const EGRESS_INFO_NODE_SKIP_REASON = "信息节点（套餐/流量提示）不参与出口检测";

type SourceLike = { id?: unknown; enabled?: unknown; useProxyProviders?: unknown };

function readSources(sources: unknown): SourceLike[] {
  if (!Array.isArray(sources)) return [];
  return sources.filter((item): item is SourceLike => Boolean(item) && typeof item === "object");
}

/**
 * 挑出可以参与出口检测的节点。
 *
 * - 停用来源的节点直接忽略；
 * - 全部来源都是 proxy-providers 的节点、以及套餐/流量信息节点不参与检测，并给出原因。
 */
export function selectEgressProbeTargets(
  nodes: readonly ParsedNode[],
  sources: unknown
): EgressProbeTargets {
  const rawSources = readSources(sources);
  const providerIds = new Set(
    rawSources
      .filter((source) => source.useProxyProviders === true && source.enabled !== false)
      .map((source) => (typeof source.id === "string" ? source.id.trim() : ""))
      .filter(Boolean)
  );

  const probeable: ParsedNode[] = [];
  const skipped: EgressProbeSkip[] = [];

  for (const node of filterEnabledSourceNodes([...nodes], sources)) {
    const sourceIds = getNodeSourceIds(node);
    const fromProviderOnly =
      sourceIds.length > 0 && sourceIds.every((sourceId) => providerIds.has(sourceId));

    if (fromProviderOnly) {
      skipped.push({ node, kind: "proxy-provider", reason: EGRESS_PROXY_PROVIDER_SKIP_REASON });
      continue;
    }
    if (isSubscriptionInfoNodeName(node.name)) {
      skipped.push({ node, kind: "info-node", reason: EGRESS_INFO_NODE_SKIP_REASON });
      continue;
    }
    probeable.push(node);
  }

  return { probeable, skipped };
}
