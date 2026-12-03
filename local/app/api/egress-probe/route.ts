import { withCurrentAdmin } from "@local/lib/api-auth";
import { apiError, json, readJsonBody } from "@local/lib/http";
import { probeNodeEgress } from "@subboost/server-core/egress";
import type { EgressObservationConfig } from "@subboost/core/egress/orchestrate";
import type { ParsedNode } from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import { filterEnabledSourceNodes } from "@subboost/core/subscription/source-enabled";

type ProxyGroupType = DialerProxyGroup["type"];

const PROXY_GROUP_TYPES = new Set<string>([
  "select",
  "url-test",
  "fallback",
  "load-balance",
  "direct-first",
  "reject-first",
]);

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
}

function readDialerProxyGroups(value: unknown): DialerProxyGroup[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const groups: DialerProxyGroup[] = [];
  for (const [index, entry] of value.entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) return null;
    const type = typeof record.type === "string" && PROXY_GROUP_TYPES.has(record.type)
      ? (record.type as ProxyGroupType)
      : "select";
    groups.push({
      id: typeof record.id === "string" && record.id.trim() ? record.id.trim() : `dialer-${index + 1}`,
      name,
      type,
      relayNodes: readStringArray(record.relayNodes),
      targetNodes: readStringArray(record.targetNodes),
      enabled: record.enabled !== false,
    });
  }
  return groups;
}

function readProbeConfig(body: Record<string, unknown>): Partial<EgressObservationConfig> {
  const config: Partial<EgressObservationConfig> = {};
  if (typeof body.timeoutMs === "number" && body.timeoutMs > 0) config.timeoutMs = body.timeoutMs;
  if (typeof body.concurrency === "number" && body.concurrency > 0) config.concurrency = body.concurrency;
  if (typeof body.maxNodes === "number" && body.maxNodes > 0) config.maxNodes = body.maxNodes;
  return config;
}

export async function POST(request: Request) {
  return withCurrentAdmin(async () => {
    const body = await readJsonBody(request);
    if (!body) return apiError("Invalid JSON body.", "BAD_REQUEST", 400);

    const record = body as Record<string, unknown>;
    const rawNodes = record.nodes;
    if (!Array.isArray(rawNodes)) {
      return apiError("nodes must be an array.", "BAD_REQUEST", 400);
    }

    const nodes = filterEnabledSourceNodes(
      rawNodes.filter(
        (node): node is ParsedNode => Boolean(node) && typeof node === "object" && !Array.isArray(node)
      ),
      record.sources
    );
    if (nodes.length === 0) {
      return apiError("No active valid nodes provided.", "BAD_REQUEST", 400);
    }

    const dialerProxyGroups = readDialerProxyGroups(record.dialerProxyGroups);
    if (!dialerProxyGroups) {
      return apiError("dialerProxyGroups must be an array of groups with a name.", "BAD_REQUEST", 400);
    }

    const { results } = await probeNodeEgress({
      nodes,
      dialerProxyGroups,
      config: readProbeConfig(record),
      force: record.force === true,
    });

    return json({ results });
  });
}
