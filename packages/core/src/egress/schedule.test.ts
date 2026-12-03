import { describe, expect, it } from "vitest";
import type { ParsedNode } from "../types/node";
import { buildEgressIdentityKey } from "./identity";
import { listEgressProbeTargets } from "./orchestrate";

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 10, 12, 0, 0);

function node(name: string, patch: Record<string, unknown> = {}): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "node.example.com",
    port: 443,
    ...patch,
  } as ParsedNode;
}

function withEgress(node: ParsedNode, egress: Record<string, unknown>): ParsedNode {
  const record = node as unknown as Record<string, unknown>;
  const meta = (record._meta as Record<string, unknown> | undefined) ?? {};
  return { ...record, _meta: { ...meta, egress } } as unknown as ParsedNode;
}

function observed(node: ParsedNode, checkedAt: number, patch: Record<string, unknown> = {}): ParsedNode {
  return withEgress(node, {
    status: "ok",
    ip: "198.51.100.7",
    country: "us",
    family: "ipv4",
    checkedAt,
    attemptedAt: checkedAt,
    identityKey: buildEgressIdentityKey(node),
    ...patch,
  });
}

describe("listEgressProbeTargets", () => {
  it("selects nodes that were never checked", () => {
    const targets = listEgressProbeTargets({ nodes: [node("new")], now: NOW });

    expect(targets.map((target) => target.node.name)).toEqual(["new"]);
    expect(targets[0].identityKey).toBe(buildEgressIdentityKey(node("new")));
  });

  it("skips an unexpired result that still matches the connection identity", () => {
    const checked = observed(node("stable"), NOW - 2 * HOUR);

    expect(listEgressProbeTargets({ nodes: [checked], now: NOW })).toEqual([]);
  });

  it("selects expired results, changed connections and renamed nodes only", () => {
    const expired = observed(node("expired"), NOW - 25 * HOUR);
    const renamed = observed(node("renamed"), NOW - HOUR);
    const changed = withEgress(node("changed", { server: "new.example.com" }), {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey(node("changed")),
    });

    const targets = listEgressProbeTargets({ nodes: [expired, renamed, changed], now: NOW });

    expect(targets.map((target) => target.node.name)).toEqual(["expired", "changed"]);
  });

  it("selects every node when force is set", () => {
    const checked = observed(node("stable"), NOW - HOUR);

    expect(listEgressProbeTargets({ nodes: [checked], now: NOW, force: true })).toHaveLength(1);
  });
});
