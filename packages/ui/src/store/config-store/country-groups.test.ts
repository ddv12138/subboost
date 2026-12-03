import { describe, expect, it, vi } from "vitest";
import { COUNTRY_GROUP_PRESETS } from "@subboost/core/country-groups";
import type { CountryGroupsConfig } from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";
import {
  getLatestCountryEgressCheckedAt,
  listCountryGroupRows,
  planCountryGroupSelection,
} from "./country-groups";

function node(
  name: string,
  egress: Record<string, unknown> | null,
  extra: Record<string, unknown> = {}
): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "example.com",
    port: 443,
    password: "secret",
    ...(egress ? { _meta: { egress } } : {}),
    ...extra,
  } as unknown as ParsedNode;
}

const sources = [
  { id: "airport", type: "url", content: "https://airport.example.com/sub" },
  { id: "paused", type: "url", content: "https://paused.example.com/sub", enabled: false },
];

const tokyo = node("东京落地", { status: "ok", country: "jp", checkedAt: 1_000 });
const osaka = node("大阪落地", { status: "failed", country: "jp", checkedAt: 2_000 });
const losAngeles = node("洛杉矶落地", { status: "ok", country: "us", checkedAt: 3_000 });
const brazil = node("圣保罗落地", { status: "ok", country: "br", checkedAt: 4_000 });
const unknown = node("未知出口", { status: "unknown", attemptedAt: 5_000 });
const fromPausedSource = node("停用来源节点", { status: "ok", country: "hk", checkedAt: 6_000 }, {
  _sourceIds: ["paused"],
});
const infoNode = node("剩余流量：100 GB", { status: "ok", country: "hk", checkedAt: 7_000 });

const nodes = [tokyo, osaka, losAngeles, brazil, unknown, fromPausedSource, infoNode];

// 出口结果按有效期判断是否算已确认，测试用固定时间避免依赖系统时钟
const NOW = 10_000;

describe("listCountryGroupRows", () => {
  it("offers every shared country preset including other", () => {
    const rows = listCountryGroupRows({ nodes: [], sources: [], egress: { now: NOW } });

    expect(rows.map((row) => row.country)).toEqual(
      COUNTRY_GROUP_PRESETS.map((preset) => preset.id)
    );
    expect(rows.map((row) => row.country)).toContain("other");
    expect(rows.map((row) => row.label)).toEqual(
      COUNTRY_GROUP_PRESETS.map((preset) => preset.label)
    );
  });

  it("counts the nodes whose last egress result matches each country", () => {
    const rows = listCountryGroupRows({ nodes, sources, egress: { now: NOW } });
    const countOf = (country: string) =>
      rows.find((row) => row.country === country)?.nodeCount ?? 0;

    expect(countOf("jp")).toBe(2);
    expect(countOf("us")).toBe(1);
    // 六个国家之外的国家归入「其他国家」；未知出口、停用来源与信息节点都不计数
    expect(countOf("other")).toBe(1);
    expect(rows.reduce((total, row) => total + row.nodeCount, 0)).toBe(4);
  });

  it("marks the countries from the saved config as selected", () => {
    const rows = listCountryGroupRows({
      nodes: [],
      sources: [],
      config: { enabled: true, countries: ["jp", "us"] },
      egress: { now: NOW },
    });

    expect(new Set(rows.filter((row) => row.selected).map((row) => row.country))).toEqual(
      new Set(["jp", "us"])
    );
  });

  it("defaults to nothing selected", () => {
    const rows = listCountryGroupRows({ nodes: [], sources: [], egress: { now: NOW } });

    expect(rows.every((row) => row.selected)).toBe(false);
  });
});

describe("getLatestCountryEgressCheckedAt", () => {
  it("returns the latest successful check across enabled nodes", () => {
    expect(getLatestCountryEgressCheckedAt(nodes, sources)).toBe(4_000);
  });

  it("returns null when nothing has been checked yet", () => {
    expect(getLatestCountryEgressCheckedAt([unknown], sources)).toBeNull();
    expect(getLatestCountryEgressCheckedAt([], sources)).toBeNull();
  });
});

describe("planCountryGroupSelection", () => {
  const base: CountryGroupsConfig = { enabled: true, countries: ["jp"] };

  it("appends a newly selected country without touching the switch", () => {
    const outcome = planCountryGroupSelection(base, "us", true);

    expect(outcome).toEqual({ ok: true, changed: true, config: { enabled: true, countries: ["jp", "us"] } });
    expect(base.countries).toEqual(["jp"]);
  });

  it("removes a country that is no longer selected", () => {
    const outcome = planCountryGroupSelection(base, "jp", false);

    expect(outcome).toEqual({ ok: true, changed: true, config: { enabled: true, countries: [] } });
  });

  it("reports no change when the selection already matches", () => {
    expect(planCountryGroupSelection(base, "jp", true)).toMatchObject({ ok: true, changed: false });
    expect(planCountryGroupSelection(base, "us", false)).toMatchObject({ ok: true, changed: false });
  });

  it("accepts other and rejects unknown country codes", () => {
    expect(planCountryGroupSelection(base, "other", true)).toMatchObject({ ok: true, changed: true });
    for (const country of ["br", "uk", ""]) {
      const outcome = planCountryGroupSelection(base, country, true);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.reason).toContain("国家");
    }
  });

  it("keeps the saved list when the feature is switched off", () => {
    const outcome = planCountryGroupSelection({ enabled: false, countries: ["jp"] }, "jp", false);

    expect(outcome).toEqual({ ok: true, changed: true, config: { enabled: false, countries: [] } });
  });

  it("lets a removal guard block the change without applying it", () => {
    const removalGuard = vi.fn(() => ({ allowed: false, reason: "仍有 2 条规则引用该国家组" }));
    const outcome = planCountryGroupSelection(base, "jp", false, { removalGuard });

    expect(outcome).toEqual({ ok: false, country: "jp", reason: "仍有 2 条规则引用该国家组" });
  });

  it("does not consult the removal guard while selecting", () => {
    const removalGuard = vi.fn(() => ({ allowed: false, reason: "不应阻止" }));
    const outcome = planCountryGroupSelection(base, "us", true, { removalGuard });

    expect(outcome.ok).toBe(true);
    expect(removalGuard).not.toHaveBeenCalled();
  });

  it("applies the removal when the guard allows it", () => {
    const outcome = planCountryGroupSelection(base, "jp", false, {
      removalGuard: () => ({ allowed: true }),
    });

    expect(outcome).toEqual({ ok: true, changed: true, config: { enabled: true, countries: [] } });
  });
});
