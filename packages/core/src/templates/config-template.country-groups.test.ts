import { describe, expect, it } from "vitest";
import { validateSubBoostTemplateConfig } from "./config-template";
import { expectInvalid, validConfig } from "./config-template.test-helpers";

describe("template country groups", () => {
  it("keeps country settings and country rule targets through a template round-trip", () => {
    const config = validConfig({
      countryGroups: { enabled: true, countries: ["jp", "us"] },
      customRules: [
        {
          id: "rule-1",
          type: "DOMAIN-SUFFIX",
          value: "netflix.com",
          target: { kind: "country", country: "jp" },
        },
      ],
      customRuleSets: [
        {
          id: "set-1",
          name: "媒体规则集",
          behavior: "domain",
          path: "geosite/media.mrs",
          target: { kind: "country", country: "us" },
        },
      ],
      builtinRuleEdits: { "module:ai:openai": { target: { kind: "country", country: "jp" } } },
    });

    const result = validateSubBoostTemplateConfig(JSON.parse(JSON.stringify(config)));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.countryGroups).toEqual({ enabled: true, countries: ["jp", "us"] });
    expect(result.config.customRules[0]?.target).toEqual({ kind: "country", country: "jp" });
    expect(result.config.customRuleSets[0]?.target).toEqual({ kind: "country", country: "us" });
    expect(result.config.builtinRuleEdits?.["module:ai:openai"]?.target).toEqual({
      kind: "country",
      country: "jp",
    });

    const again = validateSubBoostTemplateConfig(JSON.parse(JSON.stringify(result.config)));
    expect(again.ok && again.config.countryGroups).toEqual({ enabled: true, countries: ["jp", "us"] });
  });

  it("keeps the saved countries while the feature is switched off", () => {
    const result = validateSubBoostTemplateConfig(
      validConfig({ countryGroups: { enabled: false, countries: ["jp"] } })
    );

    expect(result.ok && result.config.countryGroups).toEqual({ enabled: false, countries: ["jp"] });
  });

  it("rejects unknown country codes instead of silently dropping them", () => {
    expectInvalid(
      { countryGroups: { enabled: true, countries: ["jp", "other" as never] } },
      "countryGroups.countries 包含不支持的国家代码: other"
    );
    expectInvalid(
      { customRules: [{ id: "r", type: "DOMAIN", value: "a.com", target: { kind: "country", country: "xx" as never } }] },
      "customRules.target 包含不支持的国家代码: xx"
    );
    expectInvalid(
      {
        builtinRuleEdits: {
          "module:ai:openai": { target: { kind: "country", country: "other" as never } },
        },
      },
      "builtinRuleEdits.target 包含不支持的国家代码: other"
    );
  });
});
