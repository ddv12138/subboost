import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildEgressIdentityKey } from "@subboost/core/egress/identity";
import { observeNodeEgress, type EgressProbe } from "@subboost/core/egress/orchestrate";
import type { ParsedNode } from "@subboost/core/types/node";
import { prisma } from "./prisma";
import {
  detectSubscriptionEgress,
  runLocalEgressSweep,
  scheduleSubscriptionEgressDetection,
  type SubscriptionEgressProbe,
  type SubscriptionEgressProbeInput,
} from "./egress-detection-service";

vi.mock("./crypto", () => ({
  decryptJson: vi.fn((ciphertext: string | null | undefined, fallback: unknown) =>
    ciphertext ? JSON.parse(ciphertext.replace(/^json:/, "")) : fallback
  ),
  decryptJsonObject: vi.fn((ciphertext: string | null | undefined) =>
    ciphertext ? JSON.parse(ciphertext.replace(/^json:/, "")) : {}
  ),
  encryptJson: vi.fn((value: unknown) => `json:${JSON.stringify(value)}`),
}));

vi.mock("./prisma", () => ({
  prisma: {
    subscription: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(async (args) => args),
    },
  },
}));

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 10, 12, 0, 0);

function node(name: string, patch: Record<string, unknown> = {}): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "node.example.com",
    port: 443,
    password: "secret",
    ...patch,
  } as ParsedNode;
}

function withEgress(value: ParsedNode, egress: Record<string, unknown>): ParsedNode {
  const record = value as unknown as Record<string, unknown>;
  const meta = (record._meta as Record<string, unknown> | undefined) ?? {};
  return { ...record, _meta: { ...meta, egress } } as unknown as ParsedNode;
}

function egressOf(value: ParsedNode): Record<string, unknown> | undefined {
  const meta = (value as unknown as Record<string, unknown>)._meta as Record<string, unknown> | undefined;
  return meta?.egress as Record<string, unknown> | undefined;
}

function observed(value: ParsedNode, checkedAt: number, patch: Record<string, unknown> = {}): ParsedNode {
  return withEgress(value, {
    status: "ok",
    ip: "198.51.100.7",
    country: "us",
    family: "ipv4",
    checkedAt,
    attemptedAt: checkedAt,
    identityKey: buildEgressIdentityKey(value),
    ...patch,
  });
}

function row(params: {
  id?: string;
  nodes: ParsedNode[];
  config?: Record<string, unknown>;
  autoUpdateInterval?: number | null;
}) {
  return {
    id: params.id ?? "sub-1",
    ownerId: "admin-1",
    name: "Main",
    token: "token-1",
    isPrimary: false,
    encryptedUrls: "json:[]",
    encryptedNodes: `json:${JSON.stringify(params.nodes)}`,
    encryptedConfig: `json:${JSON.stringify(params.config ?? {})}`,
    encryptedSubscriptionInfo: "json:{}",
    autoUpdateInterval: params.autoUpdateInterval ?? null,
    cacheExpiresAt: null,
    lastAccessedAt: null,
    lastUpdatedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

function enabledConfig(patch: Record<string, unknown> = {}) {
  return { countryGroups: { enabled: true, countries: ["jp"] }, ...patch };
}

function successProbe(family: "ipv4" | "ipv6" = "ipv4") {
  const calls: SubscriptionEgressProbeInput[] = [];
  const probe: SubscriptionEgressProbe = async (input) => {
    calls.push(input);
    return observeNodeEgress({
      nodes: input.nodes,
      now: input.now,
      force: input.force,
      dialerProxyGroups: input.dialerProxyGroups,
      probe: async ({ family: requested }) => ({
        ip: requested === "ipv4" ? "203.0.113.7" : "2001:db8::7",
        country: "jp",
        family: requested,
      }),
    });
  };
  return { probe, calls, family };
}

function failingNodeProbe(): EgressProbe {
  return async () => {
    throw new Error("dial failed");
  };
}

function persistedNodes(update: unknown): ParsedNode[] {
  const data = (update as { data?: { encryptedNodes?: string } } | undefined)?.data;
  return data?.encryptedNodes ? JSON.parse(data.encryptedNodes.replace(/^json:/, "")) : [];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("detectSubscriptionEgress", () => {
  it("does nothing when country groups are disabled", async () => {
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [node("new")], config: { countryGroups: { enabled: false, countries: ["jp"] } } }) as never
    );
    const { probe, calls } = successProbe();

    const summary = await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    expect(calls).toHaveLength(0);
    expect(prisma.subscription.update).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ subscriptionId: "sub-1", probed: 0, updated: false });
  });

  it("probes a new node and persists the observation into the encrypted snapshot", async () => {
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [node("new")], config: enabledConfig() }) as never
    );
    const { probe, calls } = successProbe();

    const summary = await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    expect(calls).toHaveLength(1);
    expect(calls[0].nodes.map((item) => item.name)).toEqual(["new"]);
    expect(summary).toMatchObject({ probed: 1, updated: true, error: null });
    const [updated] = persistedNodes(vi.mocked(prisma.subscription.update).mock.calls[0][0]);
    expect(egressOf(updated)).toMatchObject({
      status: "ok",
      ip: "203.0.113.7",
      country: "jp",
      checkedAt: NOW,
    });
  });

  it("only probes enabled source nodes and passes the subscription relay groups", async () => {
    const disabledNode = {
      ...node("disabled"),
      _sourceIds: ["off"],
    } as ParsedNode;
    const infoNode = node("剩余流量：10GB");
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({
        nodes: [node("active"), disabledNode, infoNode],
        config: enabledConfig({
          sources: [{ id: "off", type: "url", content: "https://off.example", enabled: false }],
          dialerProxyGroups: [
            {
              id: "relay-1",
              name: "香港中转",
              type: "select",
              relayNodes: ["relay"],
              targetNodes: ["active"],
            },
          ],
        }),
      }) as never
    );
    const { probe, calls } = successProbe();

    await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    expect(calls[0].nodes.map((item) => item.name)).toEqual(["active"]);
    expect(calls[0].dialerProxyGroups).toEqual([
      expect.objectContaining({
        name: "香港中转",
        relayNodes: ["relay"],
        targetNodes: ["active"],
      }),
    ]);
  });

  it("skips proxy-providers nodes the server has no definitions for", async () => {
    const providerNode = { ...node("provider"), _sourceIds: ["provider"] } as ParsedNode;
    const activeNode = { ...node("active"), _sourceIds: ["airport"] } as ParsedNode;
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({
        nodes: [activeNode, providerNode],
        config: enabledConfig({
          sources: [
            { id: "airport", type: "url", content: "https://airport.example/sub" },
            { id: "provider", type: "url", content: "https://provider.example/sub", useProxyProviders: true },
          ],
        }),
      }) as never
    );
    const { probe, calls } = successProbe();

    await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    expect(calls[0].nodes.map((item) => item.name)).toEqual(["active"]);
  });

  it("passes the full node snapshot and deployment observation settings to the probe", async () => {
    const target = { ...node("target"), "dialer-proxy": "香港中转" } as ParsedNode;
    const relay = node("relay");
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({
        nodes: [target, relay],
        config: enabledConfig({
          dialerProxyGroups: [
            { id: "relay-1", name: "香港中转", type: "select", relayNodes: ["relay"], targetNodes: ["target"] },
          ],
        }),
      }) as never
    );
    const { probe, calls } = successProbe();

    await detectSubscriptionEgress("sub-1", {
      probe,
      now: () => NOW,
      observation: { ttlMs: 48 * HOUR, timeoutMs: 1234, concurrency: 1, maxNodes: 10 },
    });

    expect(calls[0].nodes.map((item) => item.name)).toEqual(["target", "relay"]);
    expect(calls[0].chainNodes?.map((item) => item.name)).toEqual(["target", "relay"]);
    expect(calls[0].observation).toEqual({ ttlMs: 48 * HOUR, timeoutMs: 1234, concurrency: 1, maxNodes: 10 });
  });

  it("reuses an unexpired observation without probing or writing", async () => {
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [observed(node("stable"), NOW - HOUR)], config: enabledConfig() }) as never
    );
    const { probe, calls } = successProbe();

    const summary = await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    expect(calls).toHaveLength(0);
    expect(prisma.subscription.update).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ probed: 0, updated: false });
  });

  it("reuses an observation after the node was renamed", async () => {
    const renamed = withEgress(node("新名字"), {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey(node("旧名字")),
    });
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [renamed], config: enabledConfig() }) as never
    );
    const { probe, calls } = successProbe();

    await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    expect(calls).toHaveLength(0);
    expect(prisma.subscription.update).not.toHaveBeenCalled();
  });

  it("probes expired results and nodes whose connection identity changed", async () => {
    const expired = observed(node("expired"), NOW - 25 * HOUR);
    const changed = withEgress(node("changed", { server: "new.example.com" }), {
      status: "ok",
      ip: "198.51.100.7",
      country: "us",
      family: "ipv4",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey(node("changed")),
    });
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [expired, changed], config: enabledConfig() }) as never
    );
    const { probe, calls } = successProbe();

    const summary = await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    expect(calls).toHaveLength(1);
    expect(calls[0].nodes.map((item) => item.name)).toEqual(["expired", "changed"]);
    expect(summary).toMatchObject({ probed: 2, updated: true });
    const updated = persistedNodes(vi.mocked(prisma.subscription.update).mock.calls[0][0]);
    expect(updated.map((item) => egressOf(item)?.checkedAt)).toEqual([NOW, NOW]);
  });

  it("records a failed recheck and turns an expired result into unknown", async () => {
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [observed(node("flaky"), NOW - 25 * HOUR)], config: enabledConfig() }) as never
    );
    const calls: SubscriptionEgressProbeInput[] = [];
    const probe: SubscriptionEgressProbe = async (input) => {
      calls.push(input);
      return observeNodeEgress({ nodes: input.nodes, now: input.now, probe: failingNodeProbe() });
    };

    const summary = await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    expect(summary).toMatchObject({ probed: 1, updated: true, error: null });
    const [updated] = persistedNodes(vi.mocked(prisma.subscription.update).mock.calls[0][0]);
    expect(egressOf(updated)).toMatchObject({
      status: "unknown",
      attemptedAt: NOW,
    });
    expect(egressOf(updated)?.ip).toBeUndefined();
    expect(egressOf(updated)?.country).toBeUndefined();
    expect(String(egressOf(updated)?.error)).toContain("dial failed");
  });

  it("keeps the snapshot and resolves when the probe itself fails", async () => {
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [node("new")], config: enabledConfig() }) as never
    );
    const logger = { info: vi.fn(), error: vi.fn() };
    const probe: SubscriptionEgressProbe = async () => {
      throw new Error("mihomo unavailable");
    };

    const summary = await detectSubscriptionEgress("sub-1", { probe, now: () => NOW, logger });

    expect(summary).toMatchObject({ probed: 1, updated: false, error: "mihomo unavailable" });
    expect(prisma.subscription.update).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
  });

  it("merges observations into a snapshot that changed while probing", async () => {
    const original = node("original");
    const added = node("added-during-probe", { server: "added.example.com" });
    const first = row({ nodes: [original], config: enabledConfig() });
    const second = row({ nodes: [original, added], config: enabledConfig() });
    vi.mocked(prisma.subscription.findUnique)
      .mockResolvedValueOnce(first as never)
      .mockResolvedValueOnce(second as never);
    const { probe } = successProbe();

    await detectSubscriptionEgress("sub-1", { probe, now: () => NOW });

    const updated = persistedNodes(vi.mocked(prisma.subscription.update).mock.calls[0][0]);
    expect(updated.map((item) => item.name)).toEqual(["original", "added-during-probe"]);
    expect(egressOf(updated[0])).toMatchObject({ status: "ok", country: "jp" });
    expect(egressOf(updated[1])).toBeUndefined();
  });

  it("returns null when the subscription no longer exists", async () => {
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(null);
    const { probe } = successProbe();

    await expect(detectSubscriptionEgress("missing", { probe, now: () => NOW })).resolves.toBeNull();
    expect(prisma.subscription.update).not.toHaveBeenCalled();
  });
});

describe("scheduleSubscriptionEgressDetection", () => {
  it("de-duplicates concurrent detection for the same subscription", async () => {
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [node("new")], config: enabledConfig() }) as never
    );
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let probeCalls = 0;
    const base = successProbe();
    const probe: SubscriptionEgressProbe = async (input) => {
      probeCalls += 1;
      await gate;
      return base.probe(input);
    };

    const first = scheduleSubscriptionEgressDetection("sub-1", { probe, now: () => NOW });
    const second = scheduleSubscriptionEgressDetection("sub-1", { probe, now: () => NOW });
    release?.();
    const [a, b] = await Promise.all([first, second]);

    expect(probeCalls).toBe(1);
    expect(a).toEqual(b);
    expect(prisma.subscription.update).toHaveBeenCalledTimes(1);
  });

  it("starts a fresh detection after the previous run finished", async () => {
    vi.mocked(prisma.subscription.findUnique).mockResolvedValue(
      row({ nodes: [node("new")], config: enabledConfig() }) as never
    );
    const { probe, calls } = successProbe();

    await scheduleSubscriptionEgressDetection("sub-1", { probe, now: () => NOW });
    await scheduleSubscriptionEgressDetection("sub-1", { probe, now: () => NOW });

    expect(calls).toHaveLength(2);
  });
});

describe("runLocalEgressSweep", () => {
  it("rechecks expired nodes for enabled subscriptions even without auto update", async () => {
    const expired = row({
      id: "sub-expired",
      nodes: [observed(node("expired"), NOW - 25 * HOUR)],
      config: enabledConfig(),
      autoUpdateInterval: null,
    });
    const disabled = row({
      id: "sub-disabled",
      nodes: [observed(node("disabled"), NOW - 25 * HOUR)],
      config: { countryGroups: { enabled: false, countries: ["jp"] } },
    });
    const fresh = row({
      id: "sub-fresh",
      nodes: [observed(node("fresh"), NOW - HOUR)],
      config: enabledConfig(),
    });
    vi.mocked(prisma.subscription.findMany).mockResolvedValue([expired, disabled, fresh] as never);
    vi.mocked(prisma.subscription.findUnique).mockImplementation((async (args: { where: { id: string } }) => {
      const match = [expired, disabled, fresh].find((item) => item.id === args.where.id);
      return match ?? null;
    }) as never);
    const { probe, calls } = successProbe();

    const summary = await runLocalEgressSweep({ probe, now: () => NOW });

    expect(calls).toHaveLength(1);
    expect(calls[0].nodes.map((item) => item.name)).toEqual(["expired"]);
    expect(summary).toMatchObject({ scanned: 3, updatedSubscriptionCount: 1 });
  });
});
