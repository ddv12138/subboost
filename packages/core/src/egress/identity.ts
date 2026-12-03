import type { ParsedNode } from "../types/node";
import { buildNodeContentKey, stableJsonStringify } from "../node-identity";

/**
 * 描述节点使用的中转组。只依赖连接本身，组名不参与身份计算。
 */
export interface EgressDialerGroup {
  name: string;
  type?: string;
  relayNodes: string[];
}

export interface EgressIdentityContext {
  nodes?: ParsedNode[];
  dialerProxyGroups?: EgressDialerGroup[];
}

const BUILTIN_DIALER_TARGETS = new Set(["DIRECT", "REJECT", "COMPATIBLE"]);

function readDialerReference(node: ParsedNode): string | undefined {
  const record = node as unknown as Record<string, unknown>;
  for (const key of ["dialer-proxy", "dialer_proxy"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function readRelayProxies(node: ParsedNode): string[] {
  if (String(node.type) !== "relay") return [];
  const proxies = (node as unknown as Record<string, unknown>).proxies;
  if (!Array.isArray(proxies)) return [];
  return proxies.filter((name): name is string => typeof name === "string" && Boolean(name.trim()));
}

function connectionFingerprint(node: ParsedNode): string {
  return buildNodeContentKey(node, { ignoreDialerProxy: true });
}

interface ResolutionState {
  groups: Set<string>;
  nodes: Set<string>;
}

function describeRelayTarget(
  name: string,
  context: EgressIdentityContext,
  state: ResolutionState
): unknown {
  if (BUILTIN_DIALER_TARGETS.has(name)) return { builtin: name };
  if (state.nodes.has(name)) return { cycle: name };
  const relay = context.nodes?.find((candidate) => candidate.name === name);
  if (!relay) return { unresolved: name };

  state.nodes.add(name);
  try {
    return {
      connection: connectionFingerprint(relay),
      chain: describeChain(relay, context, state),
    };
  } finally {
    state.nodes.delete(name);
  }
}

function describeChain(
  node: ParsedNode,
  context: EgressIdentityContext,
  state: ResolutionState
): unknown[] {
  const reference = readDialerReference(node);
  if (reference) {
    if (BUILTIN_DIALER_TARGETS.has(reference)) return [{ builtin: reference }];
    if (state.groups.has(reference)) return [{ group: reference, cycle: true }];
    const group = context.dialerProxyGroups?.find((candidate) => candidate.name === reference);
    if (!group) return [{ group: reference, unresolved: true }];

    state.groups.add(reference);
    try {
      return [
        {
          type: group.type ?? "select",
          relays: group.relayNodes.map((name) => describeRelayTarget(name, context, state)),
        },
      ];
    } finally {
      state.groups.delete(reference);
    }
  }

  const proxies = readRelayProxies(node);
  if (proxies.length > 0) {
    return proxies.map((name) => describeRelayTarget(name, context, state));
  }

  return [];
}

/**
 * 与节点名称无关的连接身份键。
 *
 * 由完整连接配置和解析后的中转链共同决定：改名复用结果，服务器、端口、凭据、
 * 中转组成员或组成员连接参数变化都会得到新键。
 */
export function buildEgressIdentityKey(
  node: ParsedNode,
  context: EgressIdentityContext = {}
): string {
  const state: ResolutionState = { groups: new Set(), nodes: new Set([node.name]) };
  return stableJsonStringify({
    connection: connectionFingerprint(node),
    chain: describeChain(node, context, state),
  });
}
