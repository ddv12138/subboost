import { describe, expect, it } from "vitest";
import type { EgressObservation, ParsedNode } from "@subboost/core/types/node";
import { DEFAULT_EGRESS_TTL_MS } from "@subboost/core/egress/orchestrate";
import {
  describeEgressStatus,
  selectEgressProbeTargets,
  toEgressObservation,
} from "./egress";

const now = 1_800_000_000_000;

function node(name: string, extra: Record<string, unknown> = {}): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "example.com",
    port: 443,
    password: "secret",
    ...extra,
  } as unknown as ParsedNode;
}

function withEgress(egress: EgressObservation): ParsedNode {
  return node("东京落地", { _meta: { egress } });
}

describe("describeEgressStatus", () => {
  it("marks nodes without any observation as not checked instead of blank", () => {
    const view = describeEgressStatus({ now });

    expect(view).toMatchObject({
      status: "not-checked",
      label: "未检测",
      ip: null,
      countryCode: null,
      countryLabel: null,
      family: null,
      checkedAt: null,
      error: null,
      stale: false,
      hasLastSuccess: false,
    });
  });

  it("marks a node as checking while a probe is running and keeps the last result", () => {
    const view = describeEgressStatus({
      now,
      checking: true,
      egress: {
        status: "ok",
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        checkedAt: now - 1000,
        attemptedAt: now - 1000,
      },
    });

    expect(view).toMatchObject({
      status: "checking",
      label: "检测中",
      ip: "203.0.113.7",
      countryCode: "jp",
      countryLabel: "日本",
      checkedAt: now - 1000,
      stale: false,
    });
  });

  it("reports a checked node with a supported country", () => {
    const view = describeEgressStatus({
      now,
      egress: {
        status: "ok",
        ip: "203.0.113.7",
        country: "JP",
        family: "ipv6",
        checkedAt: now - 60_000,
        attemptedAt: now - 60_000,
      },
    });

    expect(view).toMatchObject({
      status: "ok",
      label: "已检测",
      ip: "203.0.113.7",
      countryCode: "jp",
      countryLabel: "日本",
      family: "ipv6",
      checkedAt: now - 60_000,
      stale: false,
      hasLastSuccess: true,
    });
  });

  it("reports a checked country outside the supported presets separately", () => {
    const view = describeEgressStatus({
      now,
      egress: {
        status: "ok",
        ip: "198.51.100.9",
        country: "ru",
        family: "ipv4",
        checkedAt: now - 60_000,
        attemptedAt: now - 60_000,
      },
    });

    expect(view).toMatchObject({
      status: "unsupported-country",
      label: "测到其它国家",
      ip: "198.51.100.9",
      countryCode: "ru",
      countryLabel: null,
      hasLastSuccess: true,
    });
  });

  it("reports a checked node whose country lookup missed", () => {
    const view = describeEgressStatus({
      now,
      egress: {
        status: "ok",
        ip: "198.51.100.9",
        family: "ipv4",
        checkedAt: now - 60_000,
        attemptedAt: now - 60_000,
      },
    });

    expect(view).toMatchObject({
      status: "ok",
      ip: "198.51.100.9",
      countryCode: null,
      countryLabel: null,
      hasLastSuccess: true,
    });
  });

  it("keeps the last successful result and its time when a recheck fails", () => {
    const view = describeEgressStatus({
      now,
      egress: {
        status: "failed",
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        checkedAt: now - 5 * 60_000,
        attemptedAt: now - 1000,
        error: "ipv4: 探测超时（8000ms）",
      },
    });

    expect(view).toMatchObject({
      status: "failed",
      label: "检测失败",
      ip: "203.0.113.7",
      countryCode: "jp",
      countryLabel: "日本",
      checkedAt: now - 5 * 60_000,
      attemptedAt: now - 1000,
      error: "ipv4: 探测超时（8000ms）",
      stale: false,
      hasLastSuccess: true,
    });
  });

  it("marks a last successful result older than the ttl as expired", () => {
    const view = describeEgressStatus({
      now,
      egress: {
        status: "failed",
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        checkedAt: now - DEFAULT_EGRESS_TTL_MS - 1,
        attemptedAt: now - 1000,
        error: "ipv4: 连接超时",
      },
    });

    expect(view.status).toBe("failed");
    expect(view.stale).toBe(true);
    expect(view.hasLastSuccess).toBe(true);
  });

  it("respects a custom ttl", () => {
    const egress: EgressObservation = {
      status: "ok",
      ip: "203.0.113.7",
      country: "jp",
      family: "ipv4",
      checkedAt: now - 120_000,
      attemptedAt: now - 120_000,
    };

    expect(describeEgressStatus({ now, egress, ttlMs: 60_000 }).stale).toBe(true);
    expect(describeEgressStatus({ now, egress, ttlMs: 300_000 }).stale).toBe(false);
  });

  it("reports an expired previous result without a usable ip as no result", () => {
    const view = describeEgressStatus({
      now,
      egress: {
        status: "unknown",
        checkedAt: now - DEFAULT_EGRESS_TTL_MS - 1,
        attemptedAt: now - 1000,
        error: "ipv6: 连接被拒绝",
      },
    });

    expect(view).toMatchObject({
      status: "no-result",
      label: "未测到",
      ip: null,
      checkedAt: now - DEFAULT_EGRESS_TTL_MS - 1,
      error: "ipv6: 连接被拒绝",
      stale: true,
    });
  });

  it("reports a failure that never produced a result as no result", () => {
    const view = describeEgressStatus({
      now,
      egress: {
        status: "failed",
        attemptedAt: now - 1000,
        error: "ipv4: 拨号失败",
      },
    });

    expect(view).toMatchObject({
      status: "failed",
      label: "检测失败",
      ip: null,
      hasLastSuccess: false,
      stale: false,
      error: "ipv4: 拨号失败",
    });
  });
});

describe("selectEgressProbeTargets", () => {
  const direct = node("直连节点", { _sourceIds: ["direct"] });
  const shared = node("共享节点", { _sourceIds: ["direct", "provider"] });
  const providerOnly = node("机场自带节点", { _sourceIds: ["provider"] });
  const unvisited = node("无来源节点");
  const info = node("剩余流量：100GB", { _sourceIds: ["direct"] });

  const sources = [
    { id: "direct", type: "url", content: "https://direct.example.com/sub" },
    { id: "provider", type: "url", content: "https://provider.example.com/sub", useProxyProviders: true },
  ];

  it("keeps source nodes probeable and explains proxy-providers nodes", () => {
    const { probeable, skipped } = selectEgressProbeTargets([direct, shared, providerOnly, unvisited, info], sources);

    expect(probeable.map((item) => item.name)).toEqual(["直连节点", "共享节点", "无来源节点"]);
    expect(skipped.map((item) => item.node.name)).toEqual(["机场自带节点", "剩余流量：100GB"]);
    expect(skipped[0]).toMatchObject({ kind: "proxy-provider" });
    expect(skipped[0].reason).toContain("proxy-providers");
    expect(skipped[1]).toMatchObject({ kind: "info-node" });
    expect(skipped[1].reason).toContain("信息节点");
  });

  it("ignores nodes from disabled sources", () => {
    const { probeable, skipped } = selectEgressProbeTargets(
      [direct, node("停用源节点", { _sourceIds: ["off"] })],
      [{ id: "direct", type: "url", content: "" }, { id: "off", type: "url", content: "", enabled: false }]
    );

    expect(probeable.map((item) => item.name)).toEqual(["直连节点"]);
    expect(skipped.map((item) => item.node.name)).toEqual([]);
  });

  it("treats every node as probeable when no source is configured", () => {
    const { probeable, skipped } = selectEgressProbeTargets([unvisited], []);

    expect(probeable.map((item) => item.name)).toEqual(["无来源节点"]);
    expect(skipped).toEqual([]);
  });
});

describe("toEgressObservation", () => {
  it("drops empty fields from a probe result", () => {
    expect(
      toEgressObservation({
        name: "节点",
        ip: " 203.0.113.7 ",
        country: "JP",
        family: "ipv4",
        status: "ok",
        checkedAt: 1000,
        attemptedAt: 1000,
        error: null,
      })
    ).toEqual({
      status: "ok",
      ip: "203.0.113.7",
      country: "jp",
      family: "ipv4",
      checkedAt: 1000,
      attemptedAt: 1000,
    });
  });

  it("keeps only the status, attempt time and error when nothing was measured", () => {
    expect(
      toEgressObservation({
        name: "节点",
        ip: null,
        country: null,
        family: null,
        status: "unknown",
        checkedAt: null,
        attemptedAt: 2000,
        error: "ipv4: dial failed",
      })
    ).toEqual({ status: "unknown", attemptedAt: 2000, error: "ipv4: dial failed" });
  });

  it("rejects invalid address families and country codes", () => {
    expect(
      toEgressObservation({
        name: "节点",
        ip: "203.0.113.7",
        country: "JPN",
        family: "ipv9" as never,
        status: "ok",
        checkedAt: 1000,
        attemptedAt: 1000,
        error: null,
      })
    ).toEqual({ status: "ok", ip: "203.0.113.7", checkedAt: 1000, attemptedAt: 1000 });
  });
});
