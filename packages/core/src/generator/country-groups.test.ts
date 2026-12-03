import { describe, expect, it } from "vitest";
import { generateClashConfig, generateClashConfigResult } from "./index";
import { buildGeneratedRuleEntries } from "./rules";
import { generateProxyGroups } from "./proxy-groups";
import { buildEgressIdentityKey } from "@subboost/core/egress/identity";
import type { CustomProxyGroup } from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 10, 12, 0, 0);

function ssNode(name: string, patch: Record<string, unknown> = {}): ParsedNode {
  return {
    name,
    type: "ss",
    server: `${name.toLowerCase().replace(/\s+/g, "-")}.example.com`,
    port: 8388,
    cipher: "aes-128-gcm",
    password: "secret",
    ...patch,
  } as ParsedNode;
}

function withEgress(node: ParsedNode, egress: { country?: string; status?: string }): ParsedNode {
  return {
    ...node,
    _meta: { egress: { checkedAt: NOW, attemptedAt: NOW, ...egress } },
  } as unknown as ParsedNode;
}

function withLatency(node: ParsedNode, latency: number): ParsedNode {
  return { ...node, _meta: { ...((node as unknown as { _meta?: object })._meta ?? {}), latency } } as unknown as ParsedNode;
}

function usNode(name: string): ParsedNode {
  return withEgress(ssNode(name), { country: "us", status: "ok" });
}

function jpNode(name: string): ParsedNode {
  return withEgress(ssNode(name), { country: "jp", status: "ok" });
}

function customGroup(id: string, name: string): CustomProxyGroup {
  return { id, name, emoji: "C", groupType: "select" };
}

const baseOptions = {
  ruleProviderBaseUrl: "https://rules.example.com",
  testUrl: "https://probe.example.com/204",
  testInterval: 120,
  enabledModules: ["select", "auto", "ad", "global", "final"],
  countryEgress: { now: NOW },
};

describe("country group generator", () => {
  it("generates one url-test group per selected country with matching egress nodes", () => {
    const groups = generateProxyGroups({
      ...baseOptions,
      nodes: [
        usNode("US 01"),
        jpNode("JP 01"),
        withEgress(ssNode("HK 01"), { country: "hk", status: "ok" }),
      ],
      countryGroups: { enabled: true, countries: ["us", "jp"] },
    });

    expect(groups.find((group) => group.name === "🇺🇸 美国自动")).toMatchObject({
      type: "url-test",
      url: "https://probe.example.com/204",
      interval: 120,
      proxies: ["US 01"],
    });
    expect(groups.find((group) => group.name === "🇯🇵 日本自动")).toMatchObject({
      type: "url-test",
      proxies: ["JP 01"],
    });
    expect(groups.some((group) => group.name === "🇭🇰 香港自动")).toBe(false);
  });

  it("generates no country groups when the feature is disabled", () => {
    const nodes = [usNode("US 01"), jpNode("JP 01")];
    const disabledGroups = generateProxyGroups({ ...baseOptions, nodes });
    const explicitlyDisabledGroups = generateProxyGroups({
      ...baseOptions,
      nodes,
      countryGroups: { enabled: false, countries: ["us", "jp"] },
    });

    expect(disabledGroups.some((group) => group.name === "🇺🇸 美国自动")).toBe(false);
    expect(explicitlyDisabledGroups.some((group) => group.name === "🇺🇸 美国自动")).toBe(false);
  });

  it("adds country groups to 节点选择 right after 自动选择", () => {
    const groups = generateProxyGroups({
      ...baseOptions,
      nodes: [usNode("US 01"), jpNode("JP 01")],
      countryGroups: { enabled: true, countries: ["us", "jp"] },
    });

    const selectGroup = groups.find((group) => group.name === "🚀 节点选择");
    expect(selectGroup?.proxies?.slice(0, 5)).toEqual([
      "⚡ 自动选择",
      "🇺🇸 美国自动",
      "🇯🇵 日本自动",
      "DIRECT",
      "REJECT",
    ]);
  });

  it("disambiguates country group names that clash with nodes and custom groups", () => {
    const groups = generateProxyGroups({
      ...baseOptions,
      nodes: [usNode("🇺🇸 美国自动"), jpNode("JP 01")],
      customProxyGroups: [customGroup("custom-jp", "🇯🇵 日本自动")],
      countryGroups: { enabled: true, countries: ["us", "jp"] },
    });

    expect(groups.find((group) => group.name === "🇺🇸 美国自动 (2)")).toMatchObject({
      type: "url-test",
      proxies: ["🇺🇸 美国自动"],
    });
    expect(groups.find((group) => group.name === "🇯🇵 日本自动 (2)")).toMatchObject({
      type: "url-test",
      proxies: ["JP 01"],
    });
  });

  it("treats built-in group names as reserved even when that group is disabled", () => {
    const groups = generateProxyGroups({
      ...baseOptions,
      enabledModules: ["select", "auto"],
      nodes: [usNode("US 01")],
      proxyGroupNameOverrides: { ad: "🇺🇸 美国自动" },
      countryGroups: { enabled: true, countries: ["us"] },
    });

    expect(groups.find((group) => group.name === "🚀 节点选择")?.proxies).toContain("🇺🇸 美国自动 (2)");
    expect(groups.find((group) => group.name === "🇺🇸 美国自动 (2)")?.proxies).toEqual(["US 01"]);
  });

  it("keeps expired or identity-mismatched observations out of country groups", () => {
    const moved = {
      ...usNode("Moved 01"),
      _meta: {
        egress: {
          status: "ok",
          country: "us",
          checkedAt: NOW - HOUR,
          attemptedAt: NOW - HOUR,
          identityKey: buildEgressIdentityKey({ ...ssNode("Moved 01"), password: "old-secret" }),
        },
      },
    } as unknown as ParsedNode;
    const expired = {
      ...usNode("Expired 01"),
      _meta: {
        egress: { status: "ok", country: "us", checkedAt: NOW - 25 * HOUR, attemptedAt: NOW - 25 * HOUR },
      },
    } as unknown as ParsedNode;

    const result = generateClashConfigResult({
      countryEgress: { now: NOW },
      nodes: [usNode("US 01"), moved, expired],
      userConfig: { dnsYaml: "", countryGroups: { enabled: true, countries: ["us"] } },
    });

    expect(result.proxyGroups.find((group) => group.name === "🇺🇸 美国自动")?.proxies).toEqual(["US 01"]);
  });

  it("applies a saved order that references country groups by code", () => {
    const result = generateClashConfigResult({
      nodes: [usNode("US 01"), jpNode("JP 01")],
      countryEgress: { now: NOW },
      proxyGroupOrder: ["country:jp", "module:select"],
      userConfig: {
        dnsYaml: "",
        enabledGroups: ["select", "auto", "global", "final"],
        countryGroups: { enabled: true, countries: ["us", "jp"] },
      },
    });

    const names = result.proxyGroups.map((group) => group.name);
    expect(names[0]).toBe("🇯🇵 日本自动");
    expect(names.indexOf("🚀 节点选择")).toBe(1);
    expect(names).toContain("🇺🇸 美国自动");
  });

  it("only adds country groups to 节点选择 instead of every module group", () => {
    const groups = generateProxyGroups({
      ...baseOptions,
      nodes: [usNode("US 01"), jpNode("JP 01")],
      countryGroups: { enabled: true, countries: ["us", "jp"] },
    });

    expect(groups.find((group) => group.name === "🚀 节点选择")?.proxies).toEqual(
      expect.arrayContaining(["🇺🇸 美国自动", "🇯🇵 日本自动"])
    );
    for (const name of ["🛑 广告拦截", "🌍 非中国", "🐟 漏网之鱼"]) {
      expect(groups.find((group) => group.name === name)?.proxies ?? []).not.toEqual(
        expect.arrayContaining(["🇺🇸 美国自动", "🇯🇵 日本自动"])
      );
    }
  });

  it("reserves dialer group names so country groups never collide with them", () => {
    const result = generateClashConfigResult({
      nodes: [usNode("US 01"), { ...ssNode("Relay 01") }],
      dialerProxyGroups: [
        {
          id: "dialer-1",
          name: "🇺🇸 美国自动",
          type: "select",
          relayNodes: ["Relay 01"],
          targetNodes: ["US 01"],
        },
      ],
      countryEgress: { now: NOW },
      userConfig: { dnsYaml: "", countryGroups: { enabled: true, countries: ["us"] } },
    });

    expect(result.countryGroupNames).toEqual({ us: "🇺🇸 美国自动 (2)" });
    expect(result.proxyGroups.map((group) => group.name)).toEqual(
      expect.arrayContaining(["🇺🇸 美国自动", "🇺🇸 美国自动 (2)"])
    );
    expect(result.proxyGroups.find((group) => group.name === "🇺🇸 美国自动 (2)")?.type).toBe("url-test");
  });

  it("generates an empty country group as a select group containing only REJECT", () => {
    const groups = generateProxyGroups({
      ...baseOptions,
      nodes: [usNode("US 01")],
      countryGroups: { enabled: true, countries: ["us", "jp"] },
    });

    expect(groups.find((group) => group.name === "🇯🇵 日本自动")).toMatchObject({
      type: "select",
      proxies: ["REJECT"],
    });
    expect(groups.find((group) => group.name === "🇺🇸 美国自动")?.type).toBe("url-test");
  });

  it("keeps info nodes and unconfirmed egress nodes out of country groups", () => {
    const groups = generateProxyGroups({
      ...baseOptions,
      nodes: [
        usNode("US 01"),
        withEgress(ssNode("剩余流量: 10GB"), { country: "us", status: "ok" }),
        withEgress(ssNode("Unknown 01"), { status: "unknown" }),
        withEgress(ssNode("Stale 01"), { status: "unknown" }),
        withEgress(ssNode("Only IPv6 Country"), { country: "other", status: "ok" }),
        withEgress(ssNode("Flaky 01"), { country: "us", status: "failed" }),
      ],
      countryGroups: { enabled: true, countries: ["us"] },
    });

    expect(groups.find((group) => group.name === "🇺🇸 美国自动")?.proxies).toEqual(["US 01", "Flaky 01"]);
    const autoProxies = groups.find((group) => group.name === "⚡ 自动选择")?.proxies ?? [];
    expect(autoProxies).toContain("Unknown 01");
    expect(autoProxies).not.toContain("剩余流量: 10GB");
    const selectProxies = groups.find((group) => group.name === "🚀 节点选择")?.proxies ?? [];
    expect(selectProxies).toContain("剩余流量: 10GB");
  });

  it("lets advanced member config exclude or reorder country groups in 节点选择", () => {
    const options = {
      ...baseOptions,
      nodes: [usNode("US 01"), jpNode("JP 01")],
      countryGroups: { enabled: true, countries: ["us" as const, "jp" as const] },
    };

    const excluded = generateProxyGroups({
      ...options,
      proxyGroupAdvanced: { select: { excludedMembers: [{ kind: "country", country: "us" }] } },
    });
    const excludedSelect = excluded.find((group) => group.name === "🚀 节点选择")?.proxies ?? [];
    expect(excludedSelect).not.toContain("🇺🇸 美国自动");
    expect(excludedSelect).toContain("🇯🇵 日本自动");

    const reordered = generateProxyGroups({
      ...options,
      proxyGroupAdvanced: {
        select: {
          memberOrder: [
            { kind: "country", country: "jp" },
            { kind: "module", id: "auto" },
            { kind: "country", country: "us" },
          ],
        },
      },
    });
    expect(reordered.find((group) => group.name === "🚀 节点选择")?.proxies?.slice(0, 3)).toEqual([
      "🇯🇵 日本自动",
      "⚡ 自动选择",
      "🇺🇸 美国自动",
    ]);
  });

  it("keeps selected-country nodes in the output beyond the global speed-test cap", () => {
    const config = generateClashConfig({
      countryEgress: { now: NOW },
      nodes: [
        withLatency(usNode("US 01"), 400),
        withLatency(ssNode("HK 01"), 10),
        withLatency(withEgress(ssNode("Unknown 01"), { status: "unknown" }), 50),
      ],
      userConfig: {
        dnsYaml: "",
        countryGroups: { enabled: true, countries: ["us"] },
      },
      speedTest: { enabled: true, maxOutputNodes: 1, timeout: 1000, concurrency: 10 },
    });

    expect((config.proxies ?? []).map((node) => node.name)).toEqual(["HK 01", "US 01"]);
    expect((config["proxy-groups"] ?? []).find((group) => group.name === "🇺🇸 美国自动")?.proxies).toEqual([
      "US 01",
    ]);
  });

  it("returns the final output nodes, groups, targets, and country names for previews", () => {
    const result = generateClashConfigResult({
      countryEgress: { now: NOW },
      nodes: [
        withLatency(usNode("US 01"), 400),
        withLatency(ssNode("HK 01"), 10),
        jpNode("🇯🇵 日本自动"),
      ],
      customProxyGroups: [customGroup("custom-jp", "🇯🇵 日本自动")],
      userConfig: {
        dnsYaml: "",
        countryGroups: { enabled: true, countries: ["us", "jp"] },
      },
      speedTest: { enabled: true, maxOutputNodes: 1, timeout: 1000, concurrency: 10 },
    });

    expect(result.outputNodes.map((node) => node.name)).toEqual(["HK 01", "US 01", "🇯🇵 日本自动"]);
    expect(result.proxyGroups).toEqual(result.config["proxy-groups"]);
    expect(result.countryGroupNames).toEqual({
      us: "🇺🇸 美国自动",
      jp: "🇯🇵 日本自动 (2)",
    });
    expect(result.availablePolicyTargets).toEqual(
      expect.arrayContaining([
        "🇺🇸 美国自动",
        "🇯🇵 日本自动 (2)",
        "US 01",
        "HK 01",
        "🇯🇵 日本自动",
        "DIRECT",
        "REJECT",
      ])
    );
    expect(result.fallbackPolicyTarget).toBeTruthy();
  });

  it("keeps the global cap when country groups are disabled", () => {
    const config = generateClashConfig({
      countryEgress: { now: NOW },
      nodes: [withLatency(usNode("US 01"), 400), withLatency(ssNode("HK 01"), 10)],
      userConfig: {
        dnsYaml: "",
        countryGroups: { enabled: false, countries: ["us"] },
      },
      speedTest: { enabled: true, maxOutputNodes: 1, timeout: 1000, concurrency: 10 },
    });

    expect((config.proxies ?? []).map((node) => node.name)).toEqual(["HK 01"]);
    expect((config["proxy-groups"] ?? []).some((group) => group.name === "🇺🇸 美国自动")).toBe(false);
  });
});

describe("country group rule targets", () => {
  function ruleConfig(extra: Record<string, unknown>) {
    return {
      dnsYaml: "",
      countryGroups: { enabled: true, countries: ["jp" as const] },
      ...extra,
    } as Record<string, unknown>;
  }

  function customRule(target: unknown): Record<string, unknown> {
    return { id: "rule-1", type: "DOMAIN-SUFFIX", value: "example.com", target };
  }

  it("resolves a country rule target to the current generated group name", () => {
    const config = generateClashConfig({
      countryEgress: { now: NOW },
      nodes: [jpNode("JP 01")],
      userConfig: ruleConfig({ customRules: [customRule({ kind: "country", country: "jp" })] }),
    });

    expect(config.rules).toContain("DOMAIN-SUFFIX,example.com,🇯🇵 日本自动");
  });

  it("resolves the country target to the generated name even when it carries a collision suffix", () => {
    const config = generateClashConfig({
      countryEgress: { now: NOW },
      nodes: [jpNode("🇯🇵 日本自动")],
      userConfig: ruleConfig({ customRules: [customRule({ kind: "country", country: "jp" })] }),
    });

    expect(config.rules).toContain("DOMAIN-SUFFIX,example.com,🇯🇵 日本自动 (2)");
  });

  it("resolves country targets for custom rule sets and built-in rule edits", () => {
    const config = generateClashConfig({
      countryEgress: { now: NOW },
      nodes: [jpNode("JP 01")],
      customRuleSets: [
        {
          id: "custom-set",
          name: "自定义规则集",
          behavior: "domain",
          path: "geosite/custom-set.mrs",
          target: { kind: "country", country: "jp" },
        },
      ],
      builtinRuleEdits: { "module:ai:openai": { target: { kind: "country", country: "jp" } } },
      userConfig: ruleConfig({ enabledGroups: ["select", "auto", "ai", "final"] }),
    });

    expect(config.rules).toContain("RULE-SET,custom-set,🇯🇵 日本自动");
    expect(config.rules).toContain("RULE-SET,openai,🇯🇵 日本自动");
  });

  it("generates REJECT for a country that is not enabled", () => {
    const config = generateClashConfig({
      countryEgress: { now: NOW },
      nodes: [jpNode("JP 01"), usNode("US 01")],
      userConfig: ruleConfig({
        countryGroups: { enabled: true, countries: ["us"] },
        customRules: [customRule({ kind: "country", country: "jp" })],
      }),
    });

    expect(config.rules).toContain("DOMAIN-SUFFIX,example.com,REJECT");
    expect(config.rules).not.toContain("DOMAIN-SUFFIX,example.com,🇯🇵 日本自动");
  });

  it("generates REJECT when the whole feature is switched off and keeps the saved target", () => {
    const customRules = [customRule({ kind: "country", country: "jp" })];
    const userConfig = ruleConfig({
      countryGroups: { enabled: false, countries: ["jp"] },
      customRules,
    });
    const disabled = generateClashConfig({
      countryEgress: { now: NOW },
      nodes: [jpNode("JP 01")],
      userConfig: userConfig as never,
    });

    expect(disabled.rules).toContain("DOMAIN-SUFFIX,example.com,REJECT");
    expect(customRules[0].target).toEqual({ kind: "country", country: "jp" });

    const reEnabled = generateClashConfig({
      countryEgress: { now: NOW },
      nodes: [jpNode("JP 01")],
      userConfig: { ...userConfig, countryGroups: { enabled: true, countries: ["jp"] } } as never,
    });
    expect(reEnabled.rules).toContain("DOMAIN-SUFFIX,example.com,🇯🇵 日本自动");
  });

  it("flags rules whose country group is missing so the editor can warn", () => {
    const entries = buildGeneratedRuleEntries({
      enabledModules: ["select", "auto", "final"],
      customRules: [
        { id: "rule-1", type: "DOMAIN-SUFFIX", value: "example.com", target: { kind: "country", country: "jp" } },
        { id: "rule-2", type: "DOMAIN-SUFFIX", value: "ok.example.com", target: { kind: "country", country: "us" } },
      ],
      countryGroupNames: { us: "🇺🇸 美国自动" },
    });

    const missing = entries.find((entry) => entry.summary === "example.com");
    expect(missing).toMatchObject({ target: "REJECT" });
    expect(missing?.targetWarning).toContain("日本");
    expect(entries.find((entry) => entry.summary === "ok.example.com")?.targetWarning).toBeUndefined();
  });
});
