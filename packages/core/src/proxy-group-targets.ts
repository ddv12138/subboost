import { isCountryGroupCountry } from "@subboost/core/country-group-codes";
import type {
  CountryGroupCountry,
  CustomProxyGroup,
  ProxyGroupMemberRef,
  ProxyGroupRuleTarget,
  ProxyGroupTargetRef,
} from "@subboost/core/types/config";

export function isProxyGroupTargetRef(value: unknown): value is ProxyGroupTargetRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (item.kind === "country") return isCountryGroupCountry(item.country);
  return (
    (item.kind === "module" || item.kind === "custom") &&
    typeof item.id === "string" &&
    Boolean(item.id.trim())
  );
}

export function normalizeProxyGroupTargetRef(value: unknown): ProxyGroupTargetRef | null {
  if (!isProxyGroupTargetRef(value)) return null;
  const item = value as { kind: string; id?: unknown; country?: unknown };
  if (item.kind === "country") {
    return { kind: "country", country: String(item.country).trim().toLowerCase() as CountryGroupCountry };
  }
  return { kind: item.kind as "module" | "custom", id: String(item.id).trim() };
}

export function getProxyGroupTargetKey(target: ProxyGroupTargetRef): string {
  if (target.kind === "country") return `country:${target.country}`;
  return `${target.kind}:${target.id}`;
}

export function getProxyGroupMemberKey(member: ProxyGroupMemberRef): string {
  switch (member.kind) {
    case "node":
      return `node:${member.name}`;
    case "module":
      return `module:${member.id}`;
    case "custom":
      return `custom:${member.id}`;
    case "country":
      return `country:${member.country}`;
    case "direct":
      return "direct:DIRECT";
    case "reject":
      return "reject:REJECT";
  }
}

/** 目标国家组不存在时的规则目标：宁可拒绝流量，也不回落到其它组。 */
export const MISSING_COUNTRY_GROUP_TARGET = "REJECT";

export function resolveProxyGroupTargetName(
  target: ProxyGroupRuleTarget,
  options: {
    moduleNames: Record<string, string>;
    customProxyGroups?: CustomProxyGroup[];
    /** 当前生成的「国家代码 → 组名」映射；缺少该国家时规则目标回退为 REJECT。 */
    countryGroupNames?: Record<string, string>;
    fallbackTarget?: string;
  }
): string {
  if (typeof target === "string") {
    return target.trim() || options.fallbackTarget || "";
  }

  const normalized = normalizeProxyGroupTargetRef(target);
  // 国家组目标即使国家代码非法也拒绝流量，不回落到其它组
  if (!normalized) {
    return (target as { kind?: unknown }).kind === "country"
      ? MISSING_COUNTRY_GROUP_TARGET
      : options.fallbackTarget || "";
  }

  if (normalized.kind === "country") {
    const name = options.countryGroupNames?.[normalized.country];
    return typeof name === "string" && name.trim() ? name.trim() : MISSING_COUNTRY_GROUP_TARGET;
  }

  if (normalized.kind === "module") {
    return options.moduleNames[normalized.id]?.trim() || options.fallbackTarget || "";
  }

  const customName = (options.customProxyGroups || []).find((group) => group.id === normalized.id)?.name?.trim();
  return customName || options.fallbackTarget || "";
}

/**
 * 规则目标是否指向一个当前不存在的国家组。
 *
 * 生成时会回退为 `REJECT`，界面据此在规则列表里标注「会被拒绝」。
 */
export function isMissingCountryGroupTarget(
  target: ProxyGroupRuleTarget,
  countryGroupNames?: Record<string, string>
): boolean {
  if (typeof target === "string") return false;
  const normalized = normalizeProxyGroupTargetRef(target);
  if (!normalized) return (target as { kind?: unknown }).kind === "country";
  if (normalized.kind !== "country") return false;
  const name = countryGroupNames?.[normalized.country];
  return !(typeof name === "string" && name.trim());
}

function toRuleTargetIdentity(target: ProxyGroupRuleTarget | null | undefined): string | null {
  if (target === null || target === undefined) return null;
  if (typeof target === "string") return target.trim() || null;
  const normalized = normalizeProxyGroupTargetRef(target);
  return normalized ? getProxyGroupTargetKey(normalized) : null;
}

/**
 * 比较两个规则目标是否指向同一个对象：字符串按显示名比较，国家组按国家代码比较。
 */
export function ruleTargetsEqual(
  a: ProxyGroupRuleTarget | null | undefined,
  b: ProxyGroupRuleTarget | null | undefined
): boolean {
  const left = toRuleTargetIdentity(a);
  const right = toRuleTargetIdentity(b);
  return Boolean(left) && left === right;
}

export function ruleTargetMatchesName(target: ProxyGroupRuleTarget, name: string): boolean {
  return typeof target === "string" && target.trim() === name.trim();
}
