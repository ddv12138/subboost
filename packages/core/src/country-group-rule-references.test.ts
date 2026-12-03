import { describe, expect, it } from "vitest";
import {
  collectCountryGroupRuleReferences,
  findCountryGroupRuleReferences,
  formatCountryGroupRemovalBlockedReason,
} from "./country-group-rule-references";

describe("country group rule references", () => {
  const base = {
    customRules: [
      {
        id: "rule-1",
        type: "DOMAIN-SUFFIX" as const,
        value: "netflix.com",
        target: { kind: "country" as const, country: "jp" as const },
      },
      {
        id: "rule-2",
        type: "DOMAIN" as const,
        value: "direct.example.com",
        target: "DIRECT",
      },
    ],
    customRuleSets: [
      {
        id: "set-1",
        name: "流媒体规则集",
        behavior: "domain" as const,
        path: "geosite/media.mrs",
        target: { kind: "country" as const, country: "jp" as const },
      },
      {
        id: "set-2",
        name: "其它规则集",
        behavior: "domain" as const,
        path: "geosite/other.mrs",
        target: { kind: "country" as const, country: "us" as const },
      },
    ],
    builtinRuleEdits: {
      "module:ai:openai": { target: { kind: "country" as const, country: "jp" as const } },
      "module:youtube:youtube": { enabled: false as const },
    },
  };

  it("lists every rule that references the country, with readable locations", () => {
    const references = findCountryGroupRuleReferences(
      collectCountryGroupRuleReferences(base),
      "jp"
    );

    expect(references.map((item) => item.location)).toEqual([
      "自定义规则「netflix.com」",
      "规则集「流媒体规则集」",
      "内置规则「🤖 AI 服务 / OpenAI」",
    ]);
  });

  it("returns nothing for a country no rule references", () => {
    const references = collectCountryGroupRuleReferences(base);

    expect(findCountryGroupRuleReferences(references, "hk")).toEqual([]);
    expect(findCountryGroupRuleReferences(references, "us").map((item) => item.location)).toEqual([
      "规则集「其它规则集」",
    ]);
  });

  it("explains which rules block removing the country", () => {
    const reason = formatCountryGroupRemovalBlockedReason(
      "jp",
      findCountryGroupRuleReferences(collectCountryGroupRuleReferences(base), "jp")
    );

    expect(reason).toContain("日本");
    expect(reason).toContain("自定义规则「netflix.com」");
    expect(reason).toContain("规则集「流媒体规则集」");
    expect(reason).toContain("内置规则「🤖 AI 服务 / OpenAI」");
  });

  it("ignores empty input", () => {
    expect(collectCountryGroupRuleReferences({})).toEqual([]);
  });
});
