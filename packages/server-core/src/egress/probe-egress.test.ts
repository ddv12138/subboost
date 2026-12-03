import { describe, expect, it, vi } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import type { EgressProbe } from "@subboost/core/egress/orchestrate";
import { probeNodeEgress, type ProbeNodeEgressDeps } from "./probe-egress";

const tokyo: ParsedNode = {
  name: "落地-东京",
  type: "trojan",
  server: "jp.example.com",
  port: 443,
  password: "secret",
};

const osaka: ParsedNode = {
  name: "落地-大阪",
  type: "trojan",
  server: "osaka.example.com",
  port: 443,
  password: "secret",
};

function deps(probe: EgressProbe, extra: Partial<ProbeNodeEgressDeps> = {}) {
  const close = vi.fn(async () => {});
  const ensureDatabase = vi.fn(async () => ({ ok: true, downloaded: false }));
  const createBatch = vi.fn(() => ({ probe, close }));
  const value: ProbeNodeEgressDeps = { createBatch, ensureDatabase, ...extra };
  return { value, close, ensureDatabase, createBatch };
}

describe("probeNodeEgress", () => {
  it("返回每个节点的出口 IP、国家、地址族与状态", async () => {
    const probe: EgressProbe = async ({ node, family }) =>
      node.name === tokyo.name
        ? { ip: "203.0.113.7", country: "jp", family }
        : { ip: "198.51.100.4", country: "jp", family };
    const harness = deps(probe);

    const { results, nodes } = await probeNodeEgress({
      nodes: [tokyo, osaka],
      now: Date.UTC(2026, 4, 18),
      deps: harness.value,
    });

    expect((nodes[0] as any)._meta.egress).toMatchObject({
      status: "ok",
      ip: "203.0.113.7",
      country: "jp",
      checkedAt: Date.UTC(2026, 4, 18),
    });
    expect(results).toEqual([
      {
        name: tokyo.name,
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        status: "ok",
        checkedAt: Date.UTC(2026, 4, 18),
        attemptedAt: Date.UTC(2026, 4, 18),
        error: null,
      },
      {
        name: osaka.name,
        ip: "198.51.100.4",
        country: "jp",
        family: "ipv4",
        status: "ok",
        checkedAt: Date.UTC(2026, 4, 18),
        attemptedAt: Date.UTC(2026, 4, 18),
        error: null,
      },
    ]);
    expect(harness.close).toHaveBeenCalledTimes(1);
  });

  it("IPv4 失败后回退 IPv6 并记录实际地址族", async () => {
    const probe: EgressProbe = async ({ family }) => {
      if (family === "ipv4") throw new Error("拨号失败");
      return { ip: "2001:db8::7", country: "jp", family };
    };
    const harness = deps(probe);

    const { results } = await probeNodeEgress({ nodes: [tokyo], now: 1000, deps: harness.value });

    expect(results[0]).toMatchObject({ ip: "2001:db8::7", family: "ipv6", status: "ok" });
  });

  it("探测失败时返回 failed 状态与可读原因", async () => {
    const probe: EgressProbe = async () => {
      throw new Error("拨号失败：connection refused");
    };
    const harness = deps(probe);

    const { results } = await probeNodeEgress({ nodes: [tokyo], now: 1000, deps: harness.value });

    expect(results[0]).toMatchObject({ status: "failed", ip: null, country: null, family: null });
    expect(results[0].error).toContain("connection refused");
  });

  it("无论成功失败都释放探测进程与临时配置", async () => {
    const probe: EgressProbe = async () => {
      throw new Error("boom");
    };
    const harness = deps(probe);

    await probeNodeEgress({ nodes: [tokyo], now: 1000, deps: harness.value });

    expect(harness.close).toHaveBeenCalledTimes(1);
  });

  it("数据库准备失败不影响探测，国家保持未知", async () => {
    const probe: EgressProbe = async ({ family }) => ({ ip: "203.0.113.7", family });
    const harness = deps(probe, {
      ensureDatabase: vi.fn(async () => {
        throw new Error("download failed");
      }),
      lookupCountry: vi.fn(async () => null),
    });

    const { results } = await probeNodeEgress({ nodes: [tokyo], now: 1000, deps: harness.value });

    expect(results[0]).toMatchObject({ status: "ok", ip: "203.0.113.7", country: null });
  });

  it("把中转组与探测参数传给探测器", async () => {
    const probe: EgressProbe = async ({ family }) => ({ ip: "203.0.113.7", family });
    const harness = deps(probe);
    const dialerProxyGroups = [
      { id: "g1", name: "香港中转", relayNodes: ["入口-香港"], targetNodes: [tokyo.name], type: "select" as const },
    ];

    await probeNodeEgress({
      nodes: [tokyo],
      dialerProxyGroups,
      config: { timeoutMs: 1500, concurrency: 2 },
      now: 1000,
      deps: harness.value,
    });

    expect(harness.createBatch).toHaveBeenCalledWith(
      expect.objectContaining({ nodes: [tokyo], dialerProxyGroups })
    );
  });
});
