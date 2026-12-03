import { describe, expect, it } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import {
  observeNodeEgress,
  type EgressProbe,
  type EgressProbeRequest,
  type EgressProbeResult,
} from "./orchestrate";
import { buildEgressIdentityKey } from "./identity";

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 10, 12, 0, 0);

function ssNode(name: string, patch: Record<string, unknown> = {}): ParsedNode {
  return {
    name,
    type: "ss",
    server: "ss.example.com",
    port: 8388,
    cipher: "aes-128-gcm",
    password: "secret",
    ...patch,
  } as ParsedNode;
}

function withEgress(node: ParsedNode, egress: Record<string, unknown>): ParsedNode {
  const existing = (node as unknown as Record<string, unknown>)._meta as Record<string, unknown> | undefined;
  return {
    ...node,
    _meta: { ...(existing ?? {}), egress },
  } as unknown as ParsedNode;
}

function egressOf(node: ParsedNode): Record<string, unknown> | undefined {
  const meta = (node as unknown as Record<string, unknown>)._meta as Record<string, unknown> | undefined;
  return meta?.egress as Record<string, unknown> | undefined;
}

function fakeProbe(
  handler: (request: EgressProbeRequest) => Promise<EgressProbeResult> = async (request) => ({
    ip: request.family === "ipv4" ? "203.0.113.10" : "2001:db8::10",
    country: "jp",
  })
): EgressProbe & { calls: EgressProbeRequest[] } {
  const calls: EgressProbeRequest[] = [];
  const probe = (async (request: EgressProbeRequest) => {
    calls.push(request);
    return handler(request);
  }) as EgressProbe & { calls: EgressProbeRequest[] };
  probe.calls = calls;
  return probe;
}

describe("observeNodeEgress", () => {
  it("probes a never checked node over IPv4 and records the observation", async () => {
    const node = ssNode("Node A");
    const probe = fakeProbe();

    const [updated] = await observeNodeEgress({ nodes: [node], probe, now: NOW });

    expect(probe.calls).toHaveLength(1);
    expect(probe.calls[0]).toMatchObject({ family: "ipv4", node });
    expect(egressOf(updated)).toEqual({
      status: "ok",
      ip: "203.0.113.10",
      country: "jp",
      family: "ipv4",
      checkedAt: NOW,
      attemptedAt: NOW,
      identityKey: buildEgressIdentityKey(node),
    });
  });

  it("reuses an unexpired result without probing", async () => {
    const node = ssNode("Node A");
    const existing = withEgress(node, {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - 2 * HOUR,
      attemptedAt: NOW - 2 * HOUR,
      identityKey: buildEgressIdentityKey(node),
    });
    const probe = fakeProbe();

    const [updated] = await observeNodeEgress({ nodes: [existing], probe, now: NOW });

    expect(probe.calls).toHaveLength(0);
    expect(egressOf(updated)).toEqual(egressOf(existing));
  });

  it("reuses an unexpired result after the node is renamed", async () => {
    const original = ssNode("旧名字");
    const renamed = ssNode("新名字");
    const existing = withEgress(renamed, {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey(original),
    });
    const probe = fakeProbe();

    const [updated] = await observeNodeEgress({ nodes: [existing], probe, now: NOW });

    expect(probe.calls).toHaveLength(0);
    expect(egressOf(updated)).toEqual(egressOf(existing));
  });

  it("rechecks a node whose result has expired", async () => {
    const node = ssNode("Node A");
    const existing = withEgress(node, {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - 25 * HOUR,
      attemptedAt: NOW - 25 * HOUR,
      identityKey: buildEgressIdentityKey(node),
    });
    const probe = fakeProbe();

    const [updated] = await observeNodeEgress({ nodes: [existing], probe, now: NOW });

    expect(probe.calls).toHaveLength(1);
    expect(egressOf(updated)).toMatchObject({
      status: "ok",
      ip: "203.0.113.10",
      country: "jp",
      checkedAt: NOW,
    });
  });

  it("rechecks when the connection config changed", async () => {
    const oldNode = ssNode("Node A", { password: "old-secret" });
    const changed = ssNode("Node A", { password: "new-secret" });
    const existing = withEgress(changed, {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey(oldNode),
    });
    const probe = fakeProbe();

    const [updated] = await observeNodeEgress({ nodes: [existing], probe, now: NOW });

    expect(probe.calls).toHaveLength(1);
    expect(egressOf(updated)).toMatchObject({ status: "ok", country: "jp" });
  });
});

describe("observeNodeEgress failure handling", () => {
  it("keeps the last good country when a forced recheck fails and the result is unexpired", async () => {
    const node = ssNode("Node A");
    const existing = withEgress(node, {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey(node),
    });
    const probe = fakeProbe(async () => {
      throw new Error("dial failed");
    });

    const [updated] = await observeNodeEgress({ nodes: [existing], probe, now: NOW, force: true });

    expect(probe.calls.map((call) => call.family)).toEqual(["ipv4", "ipv6"]);
    expect(egressOf(updated)).toMatchObject({
      status: "failed",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW,
    });
    expect(String(egressOf(updated)?.error)).toContain("dial failed");
  });

  it("turns an expired result into unknown when the recheck fails", async () => {
    const node = ssNode("Node A");
    const existing = withEgress(node, {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - 30 * HOUR,
      attemptedAt: NOW - 30 * HOUR,
      identityKey: buildEgressIdentityKey(node),
    });
    const probe = fakeProbe(async () => {
      throw new Error("timeout");
    });

    const [updated] = await observeNodeEgress({ nodes: [existing], probe, now: NOW });

    expect(egressOf(updated)).toEqual({
      status: "unknown",
      checkedAt: NOW - 30 * HOUR,
      attemptedAt: NOW,
      error: "ipv4: timeout; ipv6: timeout",
      identityKey: buildEgressIdentityKey(node),
    });
  });

  it("marks a never succeeded node as failed when both address families fail", async () => {
    const node = ssNode("Node A");
    const probe = fakeProbe(async (request) => {
      throw new Error(`${request.family} unreachable`);
    });

    const [updated] = await observeNodeEgress({ nodes: [node], probe, now: NOW });

    expect(egressOf(updated)).toEqual({
      status: "failed",
      attemptedAt: NOW,
      error: "ipv4: ipv4 unreachable; ipv6: ipv6 unreachable",
      identityKey: buildEgressIdentityKey(node),
    });
  });

  it("falls back to IPv6 and records the family that succeeded", async () => {
    const node = ssNode("Node A");
    const probe = fakeProbe(async (request) => {
      if (request.family === "ipv4") throw new Error("no ipv4 route");
      return { ip: "2001:db8::20", country: "DE" };
    });

    const [updated] = await observeNodeEgress({ nodes: [node], probe, now: NOW });

    expect(probe.calls.map((call) => call.family)).toEqual(["ipv4", "ipv6"]);
    expect(egressOf(updated)).toMatchObject({
      status: "ok",
      ip: "2001:db8::20",
      country: "de",
      family: "ipv6",
      checkedAt: NOW,
    });
  });

  it("gives IPv6 its own attempt when IPv4 consumes the whole timeout", async () => {
    const node = ssNode("IPv6 only");
    const probe = fakeProbe(async (request) => {
      if (request.family === "ipv4") return new Promise(() => {});
      return { ip: "2001:db8::21", country: "jp" };
    });

    const [updated] = await observeNodeEgress({
      nodes: [node],
      probe,
      now: NOW,
      config: { timeoutMs: 15 },
    });

    expect(probe.calls.map((call) => call.family)).toEqual(["ipv4", "ipv6"]);
    expect(egressOf(updated)).toMatchObject({ status: "ok", family: "ipv6", ip: "2001:db8::21" });
  });

  it("maps the DB-IP GB country code to the uk preset in the observation", async () => {
    const node = ssNode("London");
    const probe = fakeProbe(async () => ({ ip: "198.51.100.9", country: "GB" }));

    const [updated] = await observeNodeEgress({ nodes: [node], probe, now: NOW });

    expect(egressOf(updated)).toMatchObject({ status: "ok", country: "uk" });
  });

  it.each([
    ["CN", "cn"],
    ["  br  ", "br"],
    ["other", undefined],
  ])("preserves observed country %s even without a matching group preset", async (country, expected) => {
    const probe = fakeProbe(async () => ({ ip: "198.51.100.9", country }));
    const [updated] = await observeNodeEgress({ nodes: [ssNode("Node")], probe, now: NOW });

    expect(egressOf(updated)?.country).toBe(expected);
  });

  it("rechecks when the relay chain changed even if the node itself did not", async () => {
    const target = ssNode("Node A", { "dialer-proxy": "Relay Group" });
    const relay = ssNode("Relay A");
    const groups: DialerProxyGroup[] = [
      { id: "relay-group", name: "Relay Group", type: "select", relayNodes: ["Relay A"], targetNodes: ["Node A"] },
    ];
    const existing = withEgress(target, {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey(target, { nodes: [target, relay], dialerProxyGroups: groups }),
    });
    const probe = fakeProbe();

    const [unchanged] = await observeNodeEgress({
      nodes: [existing],
      probe,
      now: NOW,
      dialerNodes: [target, relay],
      dialerProxyGroups: groups,
    });
    expect(probe.calls).toHaveLength(0);
    expect(egressOf(unchanged)).toEqual(egressOf(existing));

    const [changed] = await observeNodeEgress({
      nodes: [existing],
      probe,
      now: NOW,
      dialerNodes: [target, ssNode("Relay A", { server: "relay-moved.example.com" })],
      dialerProxyGroups: groups,
    });
    expect(probe.calls).toHaveLength(1);
    expect(egressOf(changed)).toMatchObject({ status: "ok", country: "jp" });
  });
});

describe("observeNodeEgress limits", () => {
  it("probes identical connections once and applies the result to every copy", async () => {
    const first = ssNode("名字一");
    const second = ssNode("名字二");
    const probe = fakeProbe();

    const updated = await observeNodeEgress({ nodes: [first, second], probe, now: NOW });

    expect(probe.calls).toHaveLength(1);
    expect(egressOf(updated[0])).toEqual(egressOf(updated[1]));
    expect(egressOf(updated[1])).toMatchObject({ status: "ok", country: "jp" });
  });

  it("bounds concurrent probes", async () => {
    const nodes = Array.from({ length: 6 }, (_, index) =>
      ssNode(`Node ${index}`, { server: `node-${index}.example.com` })
    );
    let active = 0;
    let peak = 0;
    const probe = fakeProbe(async (request) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return { ip: `203.0.113.${request.node.port}`, country: "us" };
    });

    const updated = await observeNodeEgress({
      nodes,
      probe,
      now: NOW,
      config: { concurrency: 2 },
    });

    expect(peak).toBe(2);
    expect(updated).toHaveLength(6);
    expect(updated.every((node) => egressOf(node)?.status === "ok")).toBe(true);
  });

  it("processes at most maxNodes nodes per run", async () => {
    const nodes = Array.from({ length: 5 }, (_, index) =>
      ssNode(`Node ${index}`, { server: `node-${index}.example.com` })
    );
    const probe = fakeProbe();

    const updated = await observeNodeEgress({
      nodes,
      probe,
      now: NOW,
      config: { maxNodes: 2 },
    });

    expect(probe.calls).toHaveLength(2);
    expect(egressOf(updated[0])?.status).toBe("ok");
    expect(egressOf(updated[1])?.status).toBe("ok");
    expect(egressOf(updated[2])).toBeUndefined();
    expect(egressOf(updated[4])).toBeUndefined();
  });

  it("rotates runs by oldest attempt so repeatedly failing nodes cannot starve the rest", async () => {
    const nodes = Array.from({ length: 4 }, (_, index) =>
      ssNode(`Node ${index}`, { server: `node-${index}.example.com` })
    );
    let clock = NOW;
    const attempts: string[] = [];
    const probe = fakeProbe(async (request) => {
      if (request.family === "ipv4") attempts.push(request.node.name);
      if (request.node.name === "Node 0") throw new Error("dial failed");
      return { ip: "203.0.113.40", country: "us" };
    });

    let current = nodes;
    for (let run = 0; run < 4; run += 1) {
      current = await observeNodeEgress({
        nodes: current,
        probe,
        now: clock,
        config: { maxNodes: 1, timeoutMs: 5 },
      });
      clock += HOUR;
    }

    expect(attempts).toEqual(["Node 0", "Node 1", "Node 2", "Node 3"]);
    expect(current.every((node) => egressOf(node) !== undefined)).toBe(true);
  });

  it("records a per-node timeout without aborting the batch", async () => {
    const hanging = ssNode("Hanging", { server: "hanging.example.com" });
    const healthy = ssNode("Healthy", { server: "healthy.example.com" });
    const probe = fakeProbe(async (request) => {
      if (request.node.name === "Hanging") return new Promise(() => {});
      return { ip: "203.0.113.30", country: "jp" };
    });

    const updated = await observeNodeEgress({
      nodes: [hanging, healthy],
      probe,
      now: NOW,
      config: { timeoutMs: 15, concurrency: 2 },
    });

    expect(egressOf(updated[0])).toMatchObject({ status: "failed" });
    expect(String(egressOf(updated[0])?.error)).toContain("探测超时");
    expect(egressOf(updated[1])).toMatchObject({ status: "ok", country: "jp" });
  });

  it("rechecks an unexpired result when forced", async () => {
    const node = ssNode("Node A");
    const existing = withEgress(node, {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey(node),
    });
    const probe = fakeProbe();

    const [updated] = await observeNodeEgress({ nodes: [existing], probe, now: NOW, force: true });

    expect(probe.calls).toHaveLength(1);
    expect(egressOf(updated)).toMatchObject({ status: "ok", country: "jp", checkedAt: NOW });
  });
});
