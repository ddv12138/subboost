import { describe, expect, it, vi } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import { runEgressProbe } from "./egress-probe-runner";

function node(name: string, sourceIds?: string[]): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "example.com",
    port: 443,
    password: "secret",
    ...(sourceIds ? { _sourceIds: sourceIds } : {}),
  } as unknown as ParsedNode;
}

const tokyo = node("东京落地", ["airport"]);
const osaka = node("大阪落地", ["airport"]);
const providerNode = node("机场自带节点", ["provider"]);

const sources = [
  { id: "airport", type: "url" as const, content: "https://airport.example.com/sub" },
  { id: "provider", type: "url" as const, content: "https://provider.example.com/sub", useProxyProviders: true },
];

const dialerProxyGroups = [
  { id: "d1", name: "香港中转", type: "select" as const, relayNodes: ["香港入口"], targetNodes: [tokyo.name], enabled: true },
];

const results = [
  { name: tokyo.name, ip: "203.0.113.7", country: "jp", family: "ipv4" as const, status: "ok" as const, checkedAt: 1000, attemptedAt: 1000, error: null },
  { name: osaka.name, ip: null, country: null, family: null, status: "failed" as const, checkedAt: null, attemptedAt: 1000, error: "ipv4: 拨号失败" },
];

describe("runEgressProbe", () => {
  it("probes every probeable node with the subscription sources and dialer metadata", async () => {
    const transport = vi.fn().mockResolvedValue(results);
    const applyResults = vi.fn();
    const onStart = vi.fn();

    const summary = await runEgressProbe({
      nodes: [tokyo, osaka, providerNode],
      sources,
      dialerProxyGroups,
      transport,
      applyResults,
      onStart,
    });

    expect(onStart).toHaveBeenCalledWith([tokyo.name, osaka.name]);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith({
      nodes: [tokyo, osaka],
      // 完整节点列表随请求发送，服务端才能解析中转链路
      chainNodes: [tokyo, osaka, providerNode],
      sources: [
        { id: "airport", enabled: undefined },
        { id: "provider", enabled: undefined },
      ],
      dialerProxyGroups,
      force: true,
    });
    expect(applyResults).toHaveBeenCalledWith(results);
    expect(summary).toEqual({
      requestedNames: [tokyo.name, osaka.name],
      okCount: 1,
      failedCount: 1,
      noResultCount: 0,
      error: null,
    });
  });

  it("rechecks a single node only", async () => {
    const transport = vi.fn().mockResolvedValue([results[0]]);

    const summary = await runEgressProbe({
      nodes: [tokyo, osaka],
      sources,
      transport,
      targetNames: [osaka.name],
    });

    expect(transport).toHaveBeenCalledWith(expect.objectContaining({ nodes: [osaka], force: true }));
    expect(summary.requestedNames).toEqual([osaka.name]);
  });

  it("skips nodes that cannot be probed and never calls the api without targets", async () => {
    const transport = vi.fn();
    const applyResults = vi.fn();

    const summary = await runEgressProbe({
      nodes: [providerNode],
      sources,
      transport,
      applyResults,
      targetNames: [providerNode.name],
    });

    expect(transport).not.toHaveBeenCalled();
    expect(applyResults).not.toHaveBeenCalled();
    expect(summary).toEqual({
      requestedNames: [],
      okCount: 0,
      failedCount: 0,
      noResultCount: 0,
      error: null,
    });
  });

  it("reports a readable error without writing results when the api fails", async () => {
    const applyResults = vi.fn();

    const summary = await runEgressProbe({
      nodes: [tokyo],
      sources,
      transport: vi.fn().mockRejectedValue(new Error("出口检测服务不可用")),
      applyResults,
    });

    expect(applyResults).not.toHaveBeenCalled();
    expect(summary.error).toBe("出口检测服务不可用");
    expect(summary.requestedNames).toEqual([tokyo.name]);
  });

  it("counts results without an observation as no result", async () => {
    const summary = await runEgressProbe({
      nodes: [tokyo],
      sources,
      transport: vi.fn().mockResolvedValue([
        { name: tokyo.name, ip: null, country: null, family: null, status: "unknown", checkedAt: null, attemptedAt: 1000, error: null },
      ]),
    });

    expect(summary).toMatchObject({ okCount: 0, failedCount: 0, noResultCount: 1 });
  });

  it("checks nodes in chunks so progress and results appear while running", async () => {
    const third = node("新加坡落地");
    const transport = vi
      .fn()
      .mockResolvedValueOnce([results[0], results[1]])
      .mockResolvedValueOnce([{ name: third.name, ip: "203.0.113.9", country: "sg", family: "ipv4", status: "ok", checkedAt: 1000, attemptedAt: 1000, error: null }]);
    const applyResults = vi.fn();
    const onProgress = vi.fn();

    const summary = await runEgressProbe({
      nodes: [tokyo, osaka, third],
      sources,
      transport,
      applyResults,
      onProgress,
      chunkSize: 2,
    });

    expect(transport.mock.calls.map(([payload]) => payload.nodes.map((item: ParsedNode) => item.name))).toEqual([
      [tokyo.name, osaka.name],
      [third.name],
    ]);
    expect(onProgress.mock.calls).toEqual([
      [{ done: 0, total: 3 }],
      [{ done: 2, total: 3 }],
      [{ done: 3, total: 3 }],
    ]);
    expect(applyResults).toHaveBeenCalledTimes(2);
    expect(summary).toMatchObject({ okCount: 2, failedCount: 1, error: null });
  });

  it("keeps results that already finished when a later chunk fails", async () => {
    const third = node("新加坡落地");
    const transport = vi
      .fn()
      .mockResolvedValueOnce([results[0], results[1]])
      .mockRejectedValueOnce(new Error("出口检测服务不可用"));
    const applyResults = vi.fn();

    const summary = await runEgressProbe({
      nodes: [tokyo, osaka, third],
      sources,
      transport,
      applyResults,
      chunkSize: 2,
    });

    expect(applyResults).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ okCount: 1, failedCount: 1, error: "出口检测服务不可用" });
  });
});
