/**
 * 国家分组设置：可选国家、每国可用节点数与勾选决策。
 *
 * 这里只处理编辑器状态里的数据：国家列表来自生成器共享的 `COUNTRY_GROUP_PRESETS`，
 * 可用节点数来自节点的出口观测结果。勾选与取消统一走 `planCountryGroupSelection`，
 * 后续规则引用需求可以在这里注入「取消勾选」守卫，而不需要改动界面。
 */

import {
  COUNTRY_GROUP_PRESETS,
  isCountryGroupCountry,
  normalizeCountryGroupsConfig,
  readNodeEgressCountry,
  resolveCountryGroupNameRecord,
} from "@subboost/core/country-groups";
import {
  collectCountryGroupRuleReferences,
  findCountryGroupRuleReferences,
  formatCountryGroupRemovalBlockedReason,
  type CountryGroupRuleReferenceSources,
} from "@subboost/core/country-group-rule-references";
import { filterEnabledSourceNodes } from "@subboost/core/subscription/source-enabled";
import { isSubscriptionInfoNodeName } from "@subboost/core/subscription/info-node-name";
import type { CountryGroupCountry, CountryGroupsConfig } from "@subboost/core/types/config";
import type { NodeMeta, ParsedNode } from "@subboost/core/types/node";

export interface CountryGroupCountryRow {
  country: CountryGroupCountry;
  label: string;
  emoji: string;
  /** 最近一次出口检测确认属于该国的节点数。 */
  nodeCount: number;
  selected: boolean;
}

export interface CountryGroupRowsOptions {
  nodes: readonly ParsedNode[];
  sources: unknown;
  config?: CountryGroupsConfig | null;
}

/**
 * 列出界面可选的国家：共享预设里的 11 个国家，顺序与生成器一致，不提供 `other`。
 */
export function listCountryGroupRows(options: CountryGroupRowsOptions): CountryGroupCountryRow[] {
  const config = normalizeCountryGroupsConfig(options.config);
  const selected = new Set<CountryGroupCountry>(config.countries);
  const counts = countCountryGroupNodes(options.nodes, options.sources);

  return COUNTRY_GROUP_PRESETS.map((preset) => ({
    country: preset.id,
    label: preset.label,
    emoji: preset.emoji,
    nodeCount: counts.get(preset.id) ?? 0,
    selected: selected.has(preset.id),
  }));
}

/**
 * 统计每个国家的可用节点数。
 *
 * 只统计启用来源里的非信息节点；出口结果未知或不在 11 个国家内的节点不计入任何国家。
 */
export function countCountryGroupNodes(
  nodes: readonly ParsedNode[],
  sources: unknown
): Map<CountryGroupCountry, number> {
  const counts = new Map<CountryGroupCountry, number>();
  for (const node of filterEnabledSourceNodes([...nodes], sources)) {
    if (isSubscriptionInfoNodeName(node.name)) continue;
    const country = readNodeEgressCountry(node);
    if (!country) continue;
    counts.set(country, (counts.get(country) ?? 0) + 1);
  }
  return counts;
}

/**
 * 最近一次成功检测的时间：界面用它显示「最近检测时间」，没有结果时返回 null。
 */
export function getLatestCountryEgressCheckedAt(
  nodes: readonly ParsedNode[],
  sources?: unknown
): number | null {
  const visibleNodes = sources === undefined ? [...nodes] : filterEnabledSourceNodes([...nodes], sources);
  let latest: number | null = null;
  for (const node of visibleNodes) {
    if (isSubscriptionInfoNodeName(node.name)) continue;
    const egress = (node as unknown as { _meta?: NodeMeta })._meta?.egress;
    const checkedAt = egress?.checkedAt;
    if (typeof checkedAt !== "number" || !Number.isFinite(checkedAt)) continue;
    if (latest === null || checkedAt > latest) latest = checkedAt;
  }
  return latest;
}

export interface CountryGroupRemovalGuardResult {
  allowed: boolean;
  reason?: string;
}

/**
 * 取消勾选国家前的守卫。后续规则引用需求会注入实现，阻止删除仍被规则引用的国家。
 */
export type CountryGroupRemovalGuard = (country: CountryGroupCountry) => CountryGroupRemovalGuardResult;

export interface CountryGroupSelectionOptions {
  /** 取消勾选时调用；返回不允许时保持原有选择并给出原因。 */
  removalGuard?: CountryGroupRemovalGuard;
}

export type CountryGroupSelectionOutcome =
  | { ok: true; changed: boolean; config: CountryGroupsConfig }
  | { ok: false; country: string; reason: string };

/**
 * 计算一次勾选/取消勾选后的国家分组设置。
 *
 * 纯函数，不改动传入的配置；非法国家码与守卫拒绝都以 `ok: false` 返回，由调用方提示用户。
 */
export function planCountryGroupSelection(
  config: CountryGroupsConfig | null | undefined,
  country: string,
  selected: boolean,
  options: CountryGroupSelectionOptions = {}
): CountryGroupSelectionOutcome {
  const normalized = normalizeCountryGroupsConfig(config);
  const raw = typeof country === "string" ? country.trim().toLowerCase() : "";
  if (!isCountryGroupCountry(raw)) {
    return { ok: false, country: raw, reason: "不支持的国家组国家" };
  }

  const isSelected = normalized.countries.includes(raw);
  if (selected === isSelected) {
    return { ok: true, changed: false, config: normalized };
  }

  if (!selected) {
    const guardResult = options.removalGuard?.(raw);
    if (guardResult && !guardResult.allowed) {
      return {
        ok: false,
        country: raw,
        reason: guardResult.reason?.trim() || "该国家组仍被规则引用，无法取消",
      };
    }
    return {
      ok: true,
      changed: true,
      config: { enabled: normalized.enabled, countries: normalized.countries.filter((item) => item !== raw) },
    };
  }

  return {
    ok: true,
    changed: true,
    config: { enabled: normalized.enabled, countries: [...normalized.countries, raw] },
  };
}

export interface CountryGroupRuleTargetOption {
  country: CountryGroupCountry;
  name: string;
}

/**
 * 当前可以选作规则目标的国家组：只在功能开启时提供，名称与生成器一致。
 *
 * `reservedNames` 传入已占用的组名（内置组、自定义组、节点名），保证冲突序号与生成结果相同。
 */
export function buildCountryGroupRuleTargetOptions(options: {
  countryGroups?: CountryGroupsConfig | null;
  reservedNames?: Iterable<string>;
}): CountryGroupRuleTargetOption[] {
  const record = buildCountryGroupNameRecord(options);
  return Object.entries(record).map(([country, name]) => ({
    country: country as CountryGroupCountry,
    name,
  }));
}

/**
 * 「国家代码 → 生成的组名」映射，供规则目标解析使用。
 */
export function buildCountryGroupNameRecord(options: {
  countryGroups?: CountryGroupsConfig | null;
  reservedNames?: Iterable<string>;
}): Record<string, string> {
  return resolveCountryGroupNameRecord({
    countryGroups: options.countryGroups ?? undefined,
    reservedNames: options.reservedNames,
  });
}

/**
 * 取消勾选国家前的守卫：仍被规则引用时阻止，并列出引用位置。
 */
export function createCountryGroupRemovalGuard(
  sources: CountryGroupRuleReferenceSources
): CountryGroupRemovalGuard {
  const references = collectCountryGroupRuleReferences(sources);
  return (country) => {
    const matched = findCountryGroupRuleReferences(references, country);
    if (matched.length === 0) return { allowed: true };
    return { allowed: false, reason: formatCountryGroupRemovalBlockedReason(country, matched) };
  };
}
