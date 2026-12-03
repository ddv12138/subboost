import { describe, expect, it } from "vitest";
import {
  buildCountryGroupNameMap,
  buildCountryGroupRuleTargets,
  buildManualRuleTargets,
  buildRuleTargetChoices,
  describeRuleTarget,
  getRuleTargetSelectValue,
  listCustomRulesForTarget,
  parseRuleTargetValue,
} from "./proxy-group-rule-targets";

describe("proxy group rule targets", () => {
  it("lists custom rules that target the exact normalized group name", () => {
    const rules = [
      { target: "Proxy", payload: "A" },
      { target: " Proxy ", payload: "B" },
      { target: "Other", payload: "C" },
    ] as any[];

    expect(listCustomRulesForTarget(rules, " Proxy ")).toEqual([
      { rule: rules[0], index: 0 },
      { rule: rules[1], index: 1 },
    ]);
    expect(listCustomRulesForTarget(rules, " ")).toEqual([]);
  });

  it("builds enabled module and custom targets", () => {
    const targets = buildManualRuleTargets({
      enabledProxyGroups: ["auto", "load-balance"],
      hiddenProxyGroups: ["load-balance"],
      customProxyGroups: [
        { id: "custom-1", name: " Custom " },
        { id: "", name: "Missing" },
        { id: "custom-2", name: " " },
      ],
      proxyGroupNameOverrides: { auto: "Auto Override" },
    } as any);

    expect(targets).toEqual([
      { kind: "module", id: "auto", name: "⚡ Auto Override" },
      { kind: "custom", id: "custom-1", name: "Custom" },
    ]);
  });

  it("offers enabled country groups as rule targets", () => {
    const targets = buildManualRuleTargets({
      enabledProxyGroups: ["auto"],
      customProxyGroups: [],
      countryGroups: { enabled: true, countries: ["jp"] },
    });

    expect(targets.filter((target) => target.kind === "country")).toEqual([
      { kind: "country", id: "jp", name: "🇯🇵 日本自动" },
    ]);
    expect(
      buildManualRuleTargets({
        enabledProxyGroups: ["auto"],
        customProxyGroups: [],
        countryGroups: { enabled: false, countries: ["jp"] },
      }).filter((target) => target.kind === "country")
    ).toEqual([]);
  });

  it("keeps country targets bound to the country code in select values", () => {
    const countryTarget = { kind: "country" as const, country: "jp" as const };
    const options = {
      moduleNames: {},
      customProxyGroups: [],
      countryGroupNames: { jp: "🇯🇵 日本自动" },
    };

    expect(getRuleTargetSelectValue(countryTarget, options)).toBe("country:jp");
    expect(parseRuleTargetValue("country:jp")).toEqual(countryTarget);
    expect(parseRuleTargetValue("country:other")).toEqual({ kind: "country", country: "other" });
    expect(parseRuleTargetValue("country:uk")).toBe("country:uk");
    expect(parseRuleTargetValue("🚀 节点选择")).toBe("🚀 节点选择");
    expect(describeRuleTarget(countryTarget, options)).toBe("🇯🇵 日本自动");
    expect(describeRuleTarget(countryTarget, { moduleNames: {} })).toBe("REJECT");
    expect(
      buildRuleTargetChoices([{ kind: "country", id: "jp", name: "🇯🇵 日本自动" }])
    ).toEqual([{ value: "country:jp", label: "🇯🇵 日本自动", kind: "country" }]);
  });

  it("reserves dialer group names so country group targets match the generated groups", () => {
    const options = {
      countryGroups: { enabled: true, countries: ["us" as const] },
      nodes: [] as any[],
      customProxyGroups: [],
      dialerProxyGroups: [
        {
          id: "dialer-1",
          name: "🇺🇸 美国自动",
          type: "select" as const,
          relayNodes: [],
          targetNodes: [],
        },
      ],
      proxyGroupNameOverrides: {},
    };

    expect(buildCountryGroupNameMap(options)).toEqual({ us: "🇺🇸 美国自动 (2)" });
    expect(buildCountryGroupRuleTargets(options)).toEqual([
      { kind: "country", id: "us", name: "🇺🇸 美国自动 (2)" },
    ]);
  });
});
