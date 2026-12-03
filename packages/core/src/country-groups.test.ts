import { describe, expect, it } from "vitest";
import {
  COUNTRY_GROUP_COUNTRY_CODES,
  COUNTRY_GROUP_PRESETS,
  getCountryGroupDisplayName,
  normalizeCountryGroupsConfig,
  readNodeEgressCountry,
  resolveCountryGroupNames,
} from "./country-groups";
import type { ParsedNode } from "./types/node";

function nodeWithEgress(name: string, egress: unknown): ParsedNode {
  return { name, type: "ss", server: "ss.example.com", port: 8388, cipher: "aes-128-gcm", password: "x", _meta: { egress } } as unknown as ParsedNode;
}

describe("country group settings", () => {
  it("exposes the 11 region presets without other", () => {
    expect(COUNTRY_GROUP_PRESETS.map((preset) => preset.id)).toEqual([
      "us",
      "hk",
      "jp",
      "sg",
      "tw",
      "kr",
      "uk",
      "de",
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

  it("only reads confirmed egress countries", () => {
    expect(readNodeEgressCountry(nodeWithEgress("OK", { country: "US", status: "ok" }))).toBe("us");
    // 未过期的旧结果在重测失败时继续用于分组
    expect(readNodeEgressCountry(nodeWithEgress("Flaky", { country: "us", status: "failed" }))).toBe("us");
    expect(readNodeEgressCountry(nodeWithEgress("Expired", { status: "unknown" }))).toBeNull();
    expect(readNodeEgressCountry(nodeWithEgress("Other", { country: "other", status: "ok" }))).toBeNull();
    expect(readNodeEgressCountry(nodeWithEgress("Failed", { status: "failed" }))).toBeNull();
    expect(readNodeEgressCountry(nodeWithEgress("Missing", null))).toBeNull();
  });
});
