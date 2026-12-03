import { describe, expect, it } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import { buildEgressIdentityKey } from "./identity";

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

function dialerGroup(patch: Partial<DialerProxyGroup> = {}): DialerProxyGroup {
  return {
    id: "relay-group",
    name: "Relay Group",
    type: "select",
    relayNodes: ["Relay A"],
    targetNodes: ["Target"],
    ...patch,
  };
}

describe("buildEgressIdentityKey", () => {
  it("ignores the display name", () => {
    const original = ssNode("旧名字");
    const renamed = ssNode("新名字");

    expect(buildEgressIdentityKey(renamed)).toBe(buildEgressIdentityKey(original));
  });

  it("changes when the connection config changes", () => {
    const base = buildEgressIdentityKey(ssNode("Node"));

    expect(buildEgressIdentityKey(ssNode("Node", { server: "other.example.com" }))).not.toBe(base);
    expect(buildEgressIdentityKey(ssNode("Node", { port: 8443 }))).not.toBe(base);
    expect(buildEgressIdentityKey(ssNode("Node", { password: "rotated" }))).not.toBe(base);
  });

  it("changes when the dialer chain changes", () => {
    const direct = buildEgressIdentityKey(ssNode("Node"));
    const viaRelay = buildEgressIdentityKey(ssNode("Node", { "dialer-proxy": "Relay Group" }), {
      nodes: [ssNode("Node", { "dialer-proxy": "Relay Group" }), ssNode("Relay A")],
      dialerProxyGroups: [dialerGroup()],
    });

    expect(viaRelay).not.toBe(direct);
  });

  it("ignores a dialer group rename when the chain itself is unchanged", () => {
    const target = ssNode("Node", { "dialer-proxy": "Relay Group" });
    const renamedTarget = ssNode("Node", { "dialer-proxy": "Renamed Relay Group" });
    const nodes = [target, ssNode("Relay A")];

    const before = buildEgressIdentityKey(target, {
      nodes,
      dialerProxyGroups: [dialerGroup()],
    });
    const after = buildEgressIdentityKey(renamedTarget, {
      nodes,
      dialerProxyGroups: [dialerGroup({ name: "Renamed Relay Group" })],
    });

    expect(after).toBe(before);
  });

  it("changes when a relay node's connection config changes", () => {
    const target = ssNode("Node", { "dialer-proxy": "Relay Group" });
    const context = {
      dialerProxyGroups: [dialerGroup()],
    };

    const before = buildEgressIdentityKey(target, {
      ...context,
      nodes: [target, ssNode("Relay A")],
    });
    const after = buildEgressIdentityKey(target, {
      ...context,
      nodes: [target, ssNode("Relay A", { server: "moved.example.com" })],
    });

    expect(after).not.toBe(before);
  });

  it("changes when the relay membership or order changes", () => {
    const target = ssNode("Node", { "dialer-proxy": "Relay Group" });
    const nodes = [target, ssNode("Relay A", { server: "relay-a.example.com" }), ssNode("Relay B", { server: "relay-b.example.com" })];

    const single = buildEgressIdentityKey(target, {
      nodes,
      dialerProxyGroups: [dialerGroup()],
    });
    const added = buildEgressIdentityKey(target, {
      nodes,
      dialerProxyGroups: [dialerGroup({ relayNodes: ["Relay A", "Relay B"] })],
    });
    const reordered = buildEgressIdentityKey(target, {
      nodes,
      dialerProxyGroups: [dialerGroup({ relayNodes: ["Relay B", "Relay A"] })],
    });

    expect(added).not.toBe(single);
    expect(reordered).not.toBe(added);
  });
});
