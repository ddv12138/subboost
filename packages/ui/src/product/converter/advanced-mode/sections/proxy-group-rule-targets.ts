import { PROXY_GROUP_MODULES } from "@subboost/core/generator/proxy-groups";
import { resolveProxyGroupModuleName } from "@subboost/core/proxy-group-name";
import {
  MISSING_COUNTRY_GROUP_TARGET,
  normalizeProxyGroupTargetRef,
  resolveProxyGroupTargetName,
} from "@subboost/core/proxy-group-targets";
import type {
  CountryGroupCountry,
  CountryGroupsConfig,
  CustomProxyGroup,
  CustomRule,
  ProxyGroupRuleTarget as CoreRuleTarget,
} from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";
import { resolveCountryGroupNameRecord } from "@subboost/core/country-groups";
import { buildCountryGroupRuleTargetOptions } from "@subboost/ui/store/config-store/country-groups";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";

export type ProxyGroupRuleTargetKind = "module" | "custom" | "country";

export type ProxyGroupRuleTarget = {
  kind: ProxyGroupRuleTargetKind;
  /** 自定义组/内置组用 id；国家组用两位国家代码。 */
  id: string;
  name: string;
};

export type CustomRuleListItem = {
  rule: CustomRule;
  index: number;
};

export function listCustomRulesForTarget(
  customRules: CustomRule[],
  targetName: string,
  options?: {
    moduleNames?: Record<string, string>;
    customProxyGroups?: CustomProxyGroup[];
  },
): CustomRuleListItem[] {
  const normalizedTarget = targetName.trim();
  if (!normalizedTarget) return [];

  return customRules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => {
      const target = resolveProxyGroupTargetName(rule.target, {
        moduleNames: options?.moduleNames || {},
        customProxyGroups: options?.customProxyGroups || [],
      });
      return target === normalizedTarget;
    });
}

function buildReservedGroupNames(options: {
  nodes?: readonly ParsedNode[];
  customProxyGroups?: CustomProxyGroup[];
  dialerProxyGroups?: readonly DialerProxyGroup[];
  proxyGroupNameOverrides?: Record<string, string>;
}): string[] {
  return [
    ...(options.nodes ?? []).map((node) => (typeof node?.name === "string" ? node.name : "")).filter(Boolean),
    ...PROXY_GROUP_MODULES.map((module) =>
      resolveProxyGroupModuleName(module, options.proxyGroupNameOverrides?.[module.id])
    ),
    ...(options.customProxyGroups ?? [])
      .filter((group) => group && group.enabled !== false)
      .map((group) => (typeof group.name === "string" ? group.name.trim() : ""))
      .filter(Boolean),
    // 中转组名同样被占用：不避开会让规则指向错误的同名分组
    ...(options.dialerProxyGroups ?? [])
      .filter((group) => group && group.enabled !== false)
      .map((group) => (typeof group.name === "string" ? group.name.trim() : ""))
      .filter(Boolean),
  ];
}

/**
 * 已启用的国家组，可作为规则目标。名称与生成器一致（含冲突序号）。
 */
export function buildCountryGroupRuleTargets(options: {
  countryGroups?: CountryGroupsConfig | null;
  nodes?: readonly ParsedNode[];
  customProxyGroups?: CustomProxyGroup[];
  dialerProxyGroups?: readonly DialerProxyGroup[];
  proxyGroupNameOverrides?: Record<string, string>;
}): ProxyGroupRuleTarget[] {
  return buildCountryGroupRuleTargetOptions({
    countryGroups: options.countryGroups,
    reservedNames: buildReservedGroupNames(options),
  }).map((item) => ({ kind: "country" as const, id: item.country, name: item.name }));
}

/** 「国家代码 → 组名」映射，供规则目标解析与规则列表提示使用。 */
export function buildCountryGroupNameMap(options: {
  countryGroups?: CountryGroupsConfig | null;
  nodes?: readonly ParsedNode[];
  customProxyGroups?: CustomProxyGroup[];
  dialerProxyGroups?: readonly DialerProxyGroup[];
  proxyGroupNameOverrides?: Record<string, string>;
}): Record<string, string> {
  return resolveCountryGroupNameRecord({
    countryGroups: options.countryGroups ?? undefined,
    reservedNames: buildReservedGroupNames(options),
  });
}

export function buildManualRuleTargets({
  enabledProxyGroups,
  hiddenProxyGroups,
  customProxyGroups,
  proxyGroupNameOverrides,
  countryGroups,
  nodes,
}: {
  enabledProxyGroups: string[];
  hiddenProxyGroups?: string[];
  customProxyGroups: CustomProxyGroup[];
  proxyGroupNameOverrides?: Record<string, string>;
  countryGroups?: CountryGroupsConfig | null;
  nodes?: readonly ParsedNode[];
}): ProxyGroupRuleTarget[] {
  const hidden = new Set(hiddenProxyGroups || []);
  const enabled = new Set(enabledProxyGroups);
  const targets: ProxyGroupRuleTarget[] = [];

  for (const proxyModule of PROXY_GROUP_MODULES) {
    if (!enabled.has(proxyModule.id) || hidden.has(proxyModule.id)) continue;
    targets.push({
      kind: "module",
      id: proxyModule.id,
      name: resolveProxyGroupModuleName(proxyModule, proxyGroupNameOverrides?.[proxyModule.id]),
    });
  }

  for (const group of customProxyGroups.filter((item) => item.enabled !== false)) {
    const name = typeof group.name === "string" ? group.name.trim() : "";
    if (!group.id || !name) continue;
    targets.push({ kind: "custom", id: group.id, name });
  }

  targets.push(
    ...buildCountryGroupRuleTargets({ countryGroups, nodes, customProxyGroups, proxyGroupNameOverrides })
  );

  return targets;
}

/** 容器 id：内置组/自定义组直接用 id，国家组用 `country:<code>`。 */
export function getRuleTargetContainerId(target: { kind: ProxyGroupRuleTargetKind; id: string }): string {
  return target.kind === "country" ? `${COUNTRY_TARGET_VALUE_PREFIX}${target.id}` : target.id;
}

/** 下拉选项值：国家组用 `country:<code>` 编码，内置组/自定义组沿用显示名。 */
export function getRuleTargetValue(target: Pick<ProxyGroupRuleTarget, "kind" | "id" | "name">): string {
  return target.kind === "country" ? `country:${target.id}` : target.name;
}

const COUNTRY_TARGET_VALUE_PREFIX = "country:";

/** 下拉选项值转回规则目标：国家组存国家代码，其余保持字符串目标。 */
export function parseRuleTargetValue(value: string): CoreRuleTarget {
  const trimmed = value.trim();
  if (!trimmed.toLowerCase().startsWith(COUNTRY_TARGET_VALUE_PREFIX)) return trimmed;
  const country = trimmed.slice(COUNTRY_TARGET_VALUE_PREFIX.length).trim().toLowerCase();
  const normalized = normalizeProxyGroupTargetRef({ kind: "country", country });
  if (!normalized) return trimmed;
  return normalized;
}

/** 界面目标转存储目标：国家组存国家代码，其余沿用显示名。 */
export function toStoredRuleTarget(target: ProxyGroupRuleTarget): CoreRuleTarget {
  if (target.kind === "country") {
    const ref = normalizeProxyGroupTargetRef({ kind: "country", country: target.id });
    if (ref) return ref;
  }
  return target.name;
}

/** 规则目标转下拉选项值，编辑已有规则时保持国家组绑定。 */
export function getRuleTargetSelectValue(
  target: CoreRuleTarget,
  options: {
    moduleNames: Record<string, string>;
    customProxyGroups?: CustomProxyGroup[];
    countryGroupNames?: Record<string, string>;
  }
): string {
  if (typeof target === "string") return target.trim();
  const normalized = normalizeProxyGroupTargetRef(target);
  if (normalized?.kind === "country") return `${COUNTRY_TARGET_VALUE_PREFIX}${normalized.country}`;
  return resolveProxyGroupTargetName(target, options);
}

/** 规则目标的显示名：国家组优先用当前组名，缺失时显示拒绝提示。 */
export function describeRuleTarget(
  target: CoreRuleTarget,
  options: {
    moduleNames: Record<string, string>;
    customProxyGroups?: CustomProxyGroup[];
    countryGroupNames?: Record<string, string>;
  }
): string {
  if (typeof target === "string") return target.trim();
  const normalized = normalizeProxyGroupTargetRef(target);
  if (normalized?.kind === "country") {
    return options.countryGroupNames?.[normalized.country] ?? MISSING_COUNTRY_GROUP_TARGET;
  }
  return resolveProxyGroupTargetName(target, options);
}

export type RuleTargetChoice = {
  value: string;
  label: string;
  kind: ProxyGroupRuleTargetKind;
};

export function buildRuleTargetChoices(targets: readonly ProxyGroupRuleTarget[]): RuleTargetChoice[] {
  return targets.map((target) => ({
    value: getRuleTargetValue(target),
    label: target.name,
    kind: target.kind,
  }));
}

export function isCountryRuleTargetValue(value: string): boolean {
  return value.trim().toLowerCase().startsWith(COUNTRY_TARGET_VALUE_PREFIX);
}

export function getCountryFromRuleTargetValue(value: string): CountryGroupCountry | null {
  const parsed = parseRuleTargetValue(value);
  return typeof parsed === "string" ? null : parsed.kind === "country" ? parsed.country : null;
}
