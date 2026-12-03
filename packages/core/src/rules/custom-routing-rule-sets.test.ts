import { describe, expect, it } from "vitest";
import {
  collectCustomRoutingRuleSets,
  getRuleSetTargetValue,
  parseRuleSetTargetValue,
} from "./custom-routing-rule-sets";
import type { CustomRuleSet } from "@subboost/core/types/config";

function countryRuleSet(target: CustomRuleSet["target"]): CustomRuleSet {
  return {
    id: "set-1",
    name: "媒体规则集",
    behavior: "domain",
    path: "geosite/media.mrs",
    target,
  };
}

describe("custom routing rule sets with country targets", () => {
  it("encodes and parses country targets by code", () => {
    expect(getRuleSetTargetValue({ kind: "country", id: "jp" })).toBe("country:jp");
    expect(parseRuleSetTargetValue(" country:JP ")).toEqual({ kind: "country", id: "jp" });
    expect(parseRuleSetTargetValue("country:other")).toEqual({ kind: "country", id: "other" });
    expect(parseRuleSetTargetValue("country:uk")).toBeNull();
  });

  it("resolves the current group name for a country target", () => {
    const [item] = collectCustomRoutingRuleSets({
      customRuleSets: [countryRuleSet({ kind: "country", country: "jp" })],
      customProxyGroups: [],
      countryGroupNames: { jp: "🇯🇵 日本自动 (2)" },
    });

    expect(item.target).toMatchObject({
      kind: "country",
      id: "jp",
      name: "🇯🇵 日本自动 (2)",
      value: "country:jp",
    });
    expect(item.target.disabled).toBeUndefined();
  });

  it("keeps a disabled country target visible and marks it as rejected", () => {
    const [item] = collectCustomRoutingRuleSets({
      customRuleSets: [countryRuleSet({ kind: "country", country: "jp" })],
      customProxyGroups: [],
      countryGroupNames: {},
    });

    expect(item.target).toMatchObject({ kind: "country", id: "jp", name: "REJECT", disabled: true });
  });
});
