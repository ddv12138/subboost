import { describe, expect, it } from "vitest";
import {
  COUNTRY_GROUP_COUNTRY_CODES,
  COUNTRY_GROUP_PRESETS,
  getCountryGroupDisplayName,
  normalizeObservedCountry,
  normalizeCountryGroupsConfig,
  readNodeEgressCountry,
  resolveCountryGroupNames,
} from "./country-groups";
import { buildEgressIdentityKey } from "./egress/identity";
import type { ParsedNode } from "./types/node";

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 10, 12, 0, 0);

function nodeWithEgress(name: string, egress: unknown): ParsedNode {
  return { name, type: "ss", server: "ss.example.com", port: 8388, cipher: "aes-128-gcm", password: "x", _meta: { egress } } as unknown as ParsedNode;
}

function confirmed(name: string, patch: Record<string, unknown> = {}): ParsedNode {
  return nodeWithEgress(name, {
    status: "ok",
    country: "us",
    checkedAt: NOW - HOUR,
    attemptedAt: NOW - HOUR,
    ...patch,
  });
}

describe("country group settings", () => {
  it("exposes the region presets including the Netherlands without other", () => {
    expect(COUNTRY_GROUP_PRESETS.map((preset) => preset.id)).toEqual([
      "us",
      "hk",
      "jp",
      "sg",
      "tw",
      "kr",
      "uk",
      "de",
      "nl",
      "fr",
      "ca",
      "au",
    ]);
  });

  it("keeps the rule-target country codes in sync with the presets", () => {
    expect([...COUNTRY_GROUP_COUNTRY_CODES]).toEqual(COUNTRY_GROUP_PRESETS.map((preset) => preset.id));
  });

  it("defaults to disabled with an empty country list", () => {
    expect(normalizeCountryGroupsConfig(undefined)).toEqual({ enabled: false, countries: [] });
    expect(normalizeCountryGroupsConfig({ enabled: "yes", countries: "us" })).toEqual({
      enabled: false,
      countries: [],
    });
  });

  it("drops other, duplicates and unknown country codes", () => {
    expect(
      normalizeCountryGroupsConfig({ enabled: true, countries: [" US ", "other", "jp", "jp", "xx", 3] })
    ).toEqual({ enabled: true, countries: ["us", "jp"] });
  });

  it("names groups with flag, Chinese label and fixed numbering on conflict", () => {
    expect(getCountryGroupDisplayName("us")).toBe("🇺🇸 美国自动");
    const names = resolveCountryGroupNames(["us", "jp"], ["🇺🇸 美国自动", "🇺🇸 美国自动 (2)"]);
    expect(names.get("us")).toBe("🇺🇸 美国自动 (3)");
    expect(names.get("jp")).toBe("🇯🇵 日本自动");
  });
});

describe("readNodeEgressCountry", () => {
  it("only reads confirmed egress countries", () => {
    expect(readNodeEgressCountry(confirmed("OK", { country: "US" }), { now: NOW })).toBe("us");
    // 未过期的旧结果在重测失败时继续用于分组
    expect(readNodeEgressCountry(confirmed("Flaky", { status: "failed" }), { now: NOW })).toBe("us");
    expect(readNodeEgressCountry(nodeWithEgress("Expired", { status: "unknown" }), { now: NOW })).toBeNull();
    expect(readNodeEgressCountry(confirmed("Other", { country: "other" }), { now: NOW })).toBeNull();
    expect(readNodeEgressCountry(nodeWithEgress("Failed", { status: "failed" }), { now: NOW })).toBeNull();
    expect(readNodeEgressCountry(nodeWithEgress("Missing", null), { now: NOW })).toBeNull();
  });

  it("maps the DB-IP GB code onto the uk preset", () => {
    expect(normalizeObservedCountry("GB")).toBe("uk");
    expect(normalizeObservedCountry(" gb ")).toBe("uk");
    expect(normalizeObservedCountry("uk")).toBe("uk");
    expect(normalizeObservedCountry("other")).toBeNull();
    expect(readNodeEgressCountry(confirmed("London", { country: "GB" }), { now: NOW })).toBe("uk");
  });

  it("treats an expired result as unknown even when a country is still recorded", () => {
    const node = confirmed("Old", { checkedAt: NOW - 25 * HOUR, attemptedAt: NOW - 25 * HOUR });

    expect(readNodeEgressCountry(node, { now: NOW })).toBeNull();
    expect(readNodeEgressCountry(node, { now: NOW, ttlMs: 48 * HOUR })).toBe("us");
  });

  it("requires a check time before the result counts as confirmed", () => {
    expect(readNodeEgressCountry(nodeWithEgress("NoTime", { status: "ok", country: "us" }), { now: NOW })).toBeNull();
  });

  it("ignores a result recorded for a different connection identity", () => {
    const moved = nodeWithEgress("Moved", {
      status: "ok",
      country: "us",
      checkedAt: NOW - HOUR,
      attemptedAt: NOW - HOUR,
      identityKey: buildEgressIdentityKey({ ...confirmed("Moved"), password: "old-secret" }),
    });

    expect(
      readNodeEgressCountry(moved, { now: NOW, resolveIdentityKey: () => buildEgressIdentityKey(moved) })
    ).toBeNull();
  });

  it("keeps a result whose identity still matches or cannot be resolved", () => {
    const node = confirmed("Same");
    const withKey = confirmed("Same", { identityKey: buildEgressIdentityKey(node) });

    expect(
      readNodeEgressCountry(withKey, { now: NOW, resolveIdentityKey: () => buildEgressIdentityKey(node) })
    ).toBe("us");
    // 未记录身份键的历史结果不做身份判断，只按有效期判断
    expect(readNodeEgressCountry(node, { now: NOW, resolveIdentityKey: () => "other" })).toBe("us");
    // 当前身份无法完整解析（缺少中转组定义）时不能据此丢弃结果
    const chainedNode = { ...confirmed("Chained"), "dialer-proxy": "Relay Group" } as ParsedNode;
    const chained = confirmed("Chained", {
      identityKey: buildEgressIdentityKey(chainedNode, {
        dialerProxyGroups: [{ name: "Relay Group", relayNodes: ["Relay"] }],
      }),
    });
    Object.assign(chained, { "dialer-proxy": "Relay Group" });

    expect(
      readNodeEgressCountry(chained, {
        now: NOW,
        resolveIdentityKey: () => buildEgressIdentityKey(chained, { nodes: [chained] }),
      })
    ).toBe("us");
  });
});
