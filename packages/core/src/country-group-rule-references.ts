/**
 * 国家组规则引用：列出仍在引用某个国家组的规则位置。
 *
 * 取消勾选仍被规则引用的国家会被阻止，界面据此提示需要先调整哪些规则。
 * 引用只按国家代码判断，与规则当时保存的国家组显示名无关。
 */

import { getCountryGroupPreset } from "@subboost/core/country-groups";
import { normalizeProxyGroupTargetRef } from "@subboost/core/proxy-group-targets";
import { PROXY_GROUP_MODULES } from "@subboost/core/generator/proxy-group-modules";
import type {
  BuiltinRuleEdits,
  CountryGroupCountry,
  CustomRule,
  CustomRuleSet,
  ProxyGroupRuleTarget,
} from "@subboost/core/types/config";

export interface CountryGroupRuleReference {
  country: CountryGroupCountry;
  /** 人类可读的引用位置，例如「自定义规则「netflix.com」」。 */
  location: string;
}

export interface CountryGroupRuleReferenceSources {
  customRules?: CustomRule[] | null;
  customRuleSets?: CustomRuleSet[] | null;
  builtinRuleEdits?: BuiltinRuleEdits | null;
}

function readCountryTarget(target: ProxyGroupRuleTarget | undefined): CountryGroupCountry | null {
  if (!target || typeof target === "string") return null;
  const normalized = normalizeProxyGroupTargetRef(target);
  return normalized?.kind === "country" ? normalized.country : null;
}

function findBuiltinRuleLocation(key: string): string | null {
  const parts = key.split(":");
  if (parts.length !== 3 || parts[0] !== "module") return null;
  const ruleModule = PROXY_GROUP_MODULES.find((module) => module.id === parts[1]);
  if (!ruleModule) return null;
  const rule = ruleModule.rules.find((item) => item.id === parts[2]);
  return `内置规则「${ruleModule.name} / ${rule?.name ?? parts[2]}」`;
}

export function collectCountryGroupRuleReferences(
  sources: CountryGroupRuleReferenceSources
): CountryGroupRuleReference[] {
  const references: CountryGroupRuleReference[] = [];

  for (const rule of sources.customRules ?? []) {
    const country = readCountryTarget(rule?.target);
    if (!country) continue;
    references.push({ country, location: `自定义规则「${rule.value}」` });
  }

  for (const ruleSet of sources.customRuleSets ?? []) {
    const country = readCountryTarget(ruleSet?.target);
    if (!country) continue;
    references.push({ country, location: `规则集「${ruleSet.name || ruleSet.id}」` });
  }

  for (const [key, edit] of Object.entries(sources.builtinRuleEdits ?? {})) {
    const country = readCountryTarget(edit?.target);
    if (!country) continue;
    references.push({ country, location: findBuiltinRuleLocation(key) ?? `内置规则「${key}」` });
  }

  return references;
}

export function findCountryGroupRuleReferences(
  references: readonly CountryGroupRuleReference[],
  country: CountryGroupCountry
): CountryGroupRuleReference[] {
  return references.filter((reference) => reference.country === country);
}

/**
 * 阻止取消国家时给出的说明，包含全部引用位置。
 */
export function formatCountryGroupRemovalBlockedReason(
  country: CountryGroupCountry,
  references: readonly CountryGroupRuleReference[]
): string {
  const preset = getCountryGroupPreset(country);
  const locations = references.map((reference) => reference.location);
  if (locations.length === 0) {
    return `国家组「${preset.label}」仍被规则引用，无法取消`;
  }
  return `国家组「${preset.label}」仍被 ${locations.length} 处规则引用：${locations.join("、")}。请先调整这些规则再取消。`;
}
