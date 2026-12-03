import { withCurrentAdmin } from "@local/lib/api-auth";
import { apiError, json, readJsonBody } from "@local/lib/http";
import { probeNodeEgress } from "@subboost/server-core/egress";
import { parseDialerProxyGroups } from "@subboost/core/egress/dialer-groups";
import type { EgressObservationConfig } from "@subboost/core/egress/orchestrate";
import type { ParsedNode } from "@subboost/core/types/node";
import { filterEnabledSourceNodes } from "@subboost/core/subscription/source-enabled";

function readProbeConfig(body: Record<string, unknown>): Partial<EgressObservationConfig> {
  const config: Partial<EgressObservationConfig> = {};
  if (typeof body.timeoutMs === "number" && body.timeoutMs > 0) config.timeoutMs = body.timeoutMs;
  if (typeof body.concurrency === "number" && body.concurrency > 0) config.concurrency = body.concurrency;
  if (typeof body.maxNodes === "number" && body.maxNodes > 0) config.maxNodes = body.maxNodes;
  return config;
}

function readNodeArray(value: unknown): ParsedNode[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  return value.filter(
    (node): node is ParsedNode => Boolean(node) && typeof node === "object" && !Array.isArray(node)
  );
}

export async function POST(request: Request) {
  return withCurrentAdmin(async () => {
    const body = await readJsonBody(request);
    if (!body) return apiError("Invalid JSON body.", "BAD_REQUEST", 400);

    const record = body as Record<string, unknown>;
    const rawNodes = readNodeArray(record.nodes);
    if (!rawNodes) {
      return apiError("nodes must be an array.", "BAD_REQUEST", 400);
    }

    const nodes = filterEnabledSourceNodes(rawNodes, record.sources);
    if (nodes.length === 0) {
      return apiError("No active valid nodes provided.", "BAD_REQUEST", 400);
    }

    const dialerProxyGroups = parseDialerProxyGroups(record.dialerProxyGroups);
    if (!dialerProxyGroups.ok) {
      return apiError(dialerProxyGroups.error, "BAD_REQUEST", 400);
    }

    // 中转链路引用的节点可能不在本次要探测的批次里，客户端把完整节点列表放在 chainNodes 里
    const chainNodes = readNodeArray(record.chainNodes);
    if (!chainNodes) {
      return apiError("chainNodes must be an array.", "BAD_REQUEST", 400);
    }

    const { results } = await probeNodeEgress({
      nodes,
      chainNodes: chainNodes.length > 0 ? chainNodes : undefined,
      dialerProxyGroups: dialerProxyGroups.groups,
      config: readProbeConfig(record),
      force: record.force === true,
    });

    return json({ results });
  });
}
