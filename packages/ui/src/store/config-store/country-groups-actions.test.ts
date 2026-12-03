import { afterEach, describe, expect, it } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import { useConfigStore } from "../config-store";
import { initialState } from "./definitions";
import { normalizePersistedConfigState, partializeConfigState } from "./persistence";

function node(name: string, country: string | null): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "example.com",
    port: 443,
    password: "secret",
    ...(country ? { _meta: { egress: { status: "ok", country, checkedAt: 1_000 } } } : {}),
  } as unknown as ParsedNode;
}

function resetStore(nodes: ParsedNode[] = [node("东京落地", "jp"), node("洛杉矶落地", "us")]) {
  useConfigStore.setState({ ...structuredClone(initialState), nodes });
}

afterEach(() => resetStore([]));

describe("country group config store actions", () => {
  it("starts disabled with no country selected", () => {
    expect(useConfigStore.getState().countryGroups).toEqual({ enabled: false, countries: [] });
  });

  it("adds and removes selected countries without touching the switch", () => {
    resetStore();
    useConfigStore.getState().setCountryGroupsEnabled(true);

    expect(useConfigStore.getState().setCountryGroupCountry("us", true)).toMatchObject({ ok: true, changed: true });
    expect(useConfigStore.getState().countryGroups).toEqual({ enabled: true, countries: ["us"] });

    expect(useConfigStore.getState().setCountryGroupCountry("us", false)).toMatchObject({ ok: true, changed: true });
    expect(useConfigStore.getState().countryGroups).toEqual({ enabled: true, countries: [] });
  });

  it("keeps the saved country list when the feature is switched off", () => {
    resetStore();
    useConfigStore.getState().setCountryGroupCountry("jp", true);
    useConfigStore.getState().setCountryGroupsEnabled(true);
    useConfigStore.getState().setCountryGroupsEnabled(false);

    expect(useConfigStore.getState().countryGroups).toEqual({ enabled: false, countries: ["jp"] });
  });

  it("accepts other as a country group and rejects unknown codes", () => {
    resetStore();

    expect(useConfigStore.getState().setCountryGroupCountry("other", true).ok).toBe(true);
    expect(useConfigStore.getState().countryGroups).toEqual({ enabled: false, countries: ["other"] });
    expect(useConfigStore.getState().setCountryGroupCountry("uk", true).ok).toBe(false);
  });

  it("lets a later rule-reference guard block removing a country", () => {
    resetStore();
    useConfigStore.getState().setCountryGroupCountry("jp", true);

    const outcome = useConfigStore.getState().setCountryGroupCountry("jp", false, {
      removalGuard: () => ({ allowed: false, reason: "「日本分流」仍引用该国家组" }),
    });

    expect(outcome).toEqual({ ok: false, country: "jp", reason: "「日本分流」仍引用该国家组" });
    expect(useConfigStore.getState().countryGroups.countries).toEqual(["jp"]);
  });

  it("generates a country group once the setting is enabled", () => {
    resetStore();
    useConfigStore.getState().setCountryGroupCountry("jp", true);

    expect(useConfigStore.getState().generatedYaml).not.toContain("日本自动");

    useConfigStore.getState().setCountryGroupsEnabled(true);

    const yaml = useConfigStore.getState().generatedYaml;
    expect(yaml).toContain("🇯🇵 日本自动");
    expect(yaml).toContain("东京落地");
  });

  it("drops the generated country group after the country is removed", () => {
    resetStore();
    useConfigStore.getState().setCountryGroupsEnabled(true);
    useConfigStore.getState().setCountryGroupCountry("jp", true);
    expect(useConfigStore.getState().generatedYaml).toContain("🇯🇵 日本自动");

    useConfigStore.getState().setCountryGroupCountry("jp", false);

    expect(useConfigStore.getState().generatedYaml).not.toContain("🇯🇵 日本自动");
  });

  it("keeps the setting when the config draft is saved and restored", () => {
    resetStore();
    useConfigStore.getState().setCountryGroupsEnabled(true);
    useConfigStore.getState().setCountryGroupCountry("jp", true);

    const persisted = partializeConfigState(useConfigStore.getState());
    expect(persisted.countryGroups).toEqual({ enabled: true, countries: ["jp"] });
    expect(normalizePersistedConfigState(persisted).countryGroups).toEqual({
      enabled: true,
      countries: ["jp"],
    });
  });
});
