import type { ParsedNode } from "./types/node";

export interface FilterNodesByLatencyOptions {
  // 无论是否进入最快 N 个，都保留这些节点（例如国家组需要覆盖的节点）
  keepNodeNames?: ReadonlySet<string>;
}

export function filterNodesByLatency(
  nodes: ParsedNode[],
  maxOutputNodes: number,
  options: FilterNodesByLatencyOptions = {}
): ParsedNode[] {
  const hasLatency = nodes.filter((n) => {
    const meta = (n as unknown as Record<string, unknown>)._meta as { latency?: number } | undefined;
    return meta && typeof meta.latency === "number" && meta.latency >= 0;
  });

  const noLatency = nodes.filter((n) => {
    const meta = (n as unknown as Record<string, unknown>)._meta as { latency?: number } | undefined;
    return !meta || typeof meta.latency !== "number" || meta.latency < 0;
  });

  const sorted = [...hasLatency].sort((a, b) => {
    const la = ((a as unknown as Record<string, unknown>)._meta as { latency?: number })?.latency ?? Infinity;
    const lb = ((b as unknown as Record<string, unknown>)._meta as { latency?: number })?.latency ?? Infinity;
    return la - lb;
  });

  const result = sorted.slice(0, maxOutputNodes);

  const remaining = maxOutputNodes - result.length;
  if (remaining > 0) {
    result.push(...noLatency.slice(0, remaining));
  }

  const keep = options.keepNodeNames;
  if (keep && keep.size > 0) {
    const included = new Set(result.map((node) => node.name));
    for (const node of nodes) {
      if (!keep.has(node.name) || included.has(node.name)) continue;
      included.add(node.name);
      result.push(node);
    }
  }

  return result;
}
