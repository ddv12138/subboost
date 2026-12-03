import { getModuleRuleOrderKey, isPresetModuleRule } from "@subboost/core/generator/module-rules";
import { PROXY_GROUP_MODULES } from "@subboost/core/generator/proxy-groups";
import { normalizePersistedRuleOrder } from "@subboost/core/generator/rules";
import { resolveProxyGroupModuleName } from "@subboost/core/proxy-group-name";
import { isValidRuleSetPathOrUrl, normalizeRuleSetPathInput } from "@subboost/core/rules/rule-model";
import {
  getProxyGroupTargetKey,
  normalizeProxyGroupTargetRef,
  ruleTargetsEqual,
} from "@subboost/core/proxy-group-targets";
import type {
  BuiltinRuleEdits,
  CountryGroupsConfig,
  CustomProxyGroup,
  CustomRuleSet,
  ProxyGroupRuleTarget,
  RuleSetBehavior,
} from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";
import { resolveCountryGroupNameRecord } from "@subboost/core/country-groups";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import type { RuleSetDraft } from "../definitions";

export function normalizeRuleSetDraft(rule: RuleSetDraft): RuleSetDraft | null {
  if (!rule || typeof rule.id !== "string" || typeof rule.path !== "string") return null;
  const id = rule.id.trim();
  const path = normalizeRuleSetPathInput(rule.path);
  if (!id || !path || !isValidRuleSetPathOrUrl(path)) return null;
  const behavior: RuleSetBehavior = rule.behavior === "ipcidr" || path.toLowerCase().startsWith("geoip/")
    ? "ipcidr"
    : "domain";
  return {
    id,
    name: typeof rule.name === "string" && rule.name.trim() ? rule.name.trim() : id,
    behavior,
    path,
    ...(rule.noResolve || behavior === "ipcidr" ? { noResolve: true } : {}),
  };
}

export function normalizeRuleOrderForState(state: {
  enabledProxyGroups: string[];
  customProxyGroups: CustomProxyGroup[];
  customRules: Parameters<typeof normalizePersistedRuleOrder>[0]["customRules"];
  customRuleSets: Parameters<typeof normalizePersistedRuleOrder>[0]["customRuleSets"];
  builtinRuleEdits: Parameters<typeof normalizePersistedRuleOrder>[0]["builtinRuleEdits"];
  proxyGroupNameOverrides: Record<string, string>;
  experimentalCnUseCnRuleSet: boolean;
  cnIpNoResolve: boolean;
  ruleOrder: string[];
}): string[] {
  return normalizePersistedRuleOrder({
    enabledModules: state.enabledProxyGroups,
    customProxyGroups: state.customProxyGroups,
    customRules: state.customRules,
    customRuleSets: state.customRuleSets,
    builtinRuleEdits: state.builtinRuleEdits,
    proxyGroupNameOverrides: state.proxyGroupNameOverrides,
    experimentalCnUseCnRuleSet: state.experimentalCnUseCnRuleSet,
    cnIpNoResolve: state.cnIpNoResolve,
    ruleOrder: state.ruleOrder,
  });
}

export function resolveModuleTargetName(moduleId: string, overrides?: Record<string, string>): string | null {
  const proxyModule = PROXY_GROUP_MODULES.find((item) => item.id === moduleId);
  if (!proxyModule) return null;
  return resolveProxyGroupModuleName(proxyModule, overrides?.[moduleId]);
}

export function resolveMoveTargetName(
  target: { kind: "module" | "custom"; id: string },
  customProxyGroups: CustomProxyGroup[],
  proxyGroupNameOverrides?: Record<string, string>
): string | null {
  if (target.kind === "module") return resolveModuleTargetName(target.id, proxyGroupNameOverrides);
  const group = customProxyGroups.find((item) => item.id === target.id);
  return group?.name?.trim() || null;
}

/** 规则集容器：内置组、自定义组，或已启用的国家组。 */
export interface RuleSetContainerTarget {
  kind: "module" | "custom" | "country";
  /** 国家组容器使用 `country:<code>`，与界面里的容器 id 一致。 */
  containerId: string;
  /** 生成时的目标名称，用于字符串目标的容器。 */
  name: string;
  /** 写回规则集或内置规则时保存的目标。 */
  storedTarget: ProxyGroupRuleTarget;
}

export const COUNTRY_CONTAINER_PREFIX = "country:";

export function getCountryContainerId(country: string): string {
  return `${COUNTRY_CONTAINER_PREFIX}${country}`;
}

export function getStateCountryGroupNameRecord(state: {
  nodes?: ParsedNode[];
  customProxyGroups?: CustomProxyGroup[];
  dialerProxyGroups?: DialerProxyGroup[];
  proxyGroupNameOverrides?: Record<string, string>;
  countryGroups?: CountryGroupsConfig;
}): Record<string, string> {
  return resolveCountryGroupNameRecord({
    countryGroups: state.countryGroups,
    reservedNames: [
      ...(state.nodes ?? []).map((node) => (typeof node?.name === "string" ? node.name : "")).filter(Boolean),
      ...PROXY_GROUP_MODULES.map((module) =>
        resolveProxyGroupModuleName(module, state.proxyGroupNameOverrides?.[module.id])
      ),
      ...(state.customProxyGroups ?? [])
        .filter((group) => group && group.enabled !== false)
        .map((group) => (typeof group.name === "string" ? group.name.trim() : ""))
        .filter(Boolean),
      // 中转组名同样被占用，冲突规则必须与生成器一致
      ...(state.dialerProxyGroups ?? [])
        .filter((group) => group && group.enabled !== false)
        .map((group) => (typeof group.name === "string" ? group.name.trim() : ""))
        .filter(Boolean),
    ],
  });
}

/**
 * 解析规则集/规则所属的容器。国家组容器按国家代码识别，返回固定引用，避免依赖显示名。
 */
export function resolveRuleSetContainerTarget(
  id: string,
  customProxyGroups: CustomProxyGroup[],
  proxyGroupNameOverrides?: Record<string, string>,
  countryGroupNames?: Record<string, string>
): RuleSetContainerTarget | null {
  const key = (id || "").trim();
  if (!key) return null;

  if (key.startsWith(COUNTRY_CONTAINER_PREFIX)) {
    const country = key.slice(COUNTRY_CONTAINER_PREFIX.length).trim().toLowerCase();
    const ref = normalizeProxyGroupTargetRef({ kind: "country", country });
    if (!ref || ref.kind !== "country") return null;
    const name = countryGroupNames?.[ref.country];
    if (!name) return null;
    return { kind: "country", containerId: key, name, storedTarget: ref };
  }

  const name = resolveRuleSetContainerTargetName(key, customProxyGroups, proxyGroupNameOverrides);
  if (!name) return null;
  const kind = PROXY_GROUP_MODULES.some((module) => module.id === key) ? "module" : "custom";
  return { kind, containerId: key, name, storedTarget: name };
}

/** 规则集是否属于该容器：国家组按国家代码比较，其它按显示名比较。 */
export function ruleSetBelongsToContainer(
  target: ProxyGroupRuleTarget,
  container: RuleSetContainerTarget
): boolean {
  if (container.kind === "country") return ruleTargetsEqual(target, container.storedTarget);
  return typeof target === "string" && target.trim() === container.name;
}

export function resolveRuleSetContainerTargetName(
  id: string,
  customProxyGroups: CustomProxyGroup[],
  proxyGroupNameOverrides?: Record<string, string>
): string | null {
  return (
    resolveModuleTargetName(id, proxyGroupNameOverrides) ||
    customProxyGroups.find((group) => group.id === id)?.name?.trim() ||
    null
  );
}

function normalizeStoredRuleTarget(value: unknown): ProxyGroupRuleTarget | null {
  if (typeof value === "string") return value.trim() || null;
  return normalizeProxyGroupTargetRef(value);
}

export function compactBuiltinRuleEdits(edits: BuiltinRuleEdits): BuiltinRuleEdits {
  const next: BuiltinRuleEdits = {};
  for (const [key, edit] of Object.entries(edits || {})) {
    const target = normalizeStoredRuleTarget(edit?.target);
    const enabled = edit?.enabled === false ? false : undefined;
    if (!target && enabled !== false) continue;
    next[key] = {
      ...(target ? { target } : {}),
      ...(enabled === false ? { enabled: false } : {}),
    };
  }
  return next;
}

export function updateBuiltinRuleEdit(
  edits: BuiltinRuleEdits,
  key: string,
  patch: { target?: ProxyGroupRuleTarget | null; enabled?: false | true | null }
): BuiltinRuleEdits {
  const prev = edits?.[key] || {};
  const next = { ...prev };
  if ("target" in patch) {
    const target = normalizeStoredRuleTarget(patch.target);
    if (target) next.target = target;
    else delete next.target;
  }
  if ("enabled" in patch) {
    if (patch.enabled === false) next.enabled = false;
    else delete next.enabled;
  }
  return compactBuiltinRuleEdits({ ...(edits || {}), [key]: next });
}

export function retargetBuiltinRuleEdits(
  edits: BuiltinRuleEdits,
  from: ProxyGroupRuleTarget,
  to: ProxyGroupRuleTarget
): BuiltinRuleEdits {
  if (ruleTargetsEqual(from, to)) return edits;
  let changed = false;
  const next: BuiltinRuleEdits = {};
  for (const [key, edit] of Object.entries(edits || {})) {
    if (ruleTargetsEqual(edit?.target, from)) {
      next[key] = { ...edit, target: to };
      changed = true;
    } else {
      next[key] = edit;
    }
  }
  return changed ? compactBuiltinRuleEdits(next) : edits;
}

export function findBuiltinRuleEditKeyByTarget(
  edits: BuiltinRuleEdits,
  target: ProxyGroupRuleTarget,
  ruleId: string
): string | null {
  if (!ruleId) return null;
  for (const [key, edit] of Object.entries(edits || {})) {
    if (!ruleTargetsEqual(edit?.target, target)) continue;
    const parts = key.split(":");
    if (parts.length !== 3 || parts[0] !== "module") continue;
    if (parts[2] === ruleId) return key;
  }
  return null;
}

export function appendUniqueCustomRuleSets(
  existing: CustomRuleSet[],
  drafts: RuleSetDraft[],
  target: ProxyGroupRuleTarget
): CustomRuleSet[] {
  const seen = new Set(existing.map((item) => item.id));
  const next = [...existing];
  for (const draft of drafts) {
    const ruleSet = normalizeRuleSetDraft(draft);
    if (!ruleSet || seen.has(ruleSet.id)) continue;
    seen.add(ruleSet.id);
    next.push({ ...ruleSet, target });
  }
  return next;
}

export function getRuleTargetIdentity(target: ProxyGroupRuleTarget): string {
  return typeof target === "string" ? target.trim() : getProxyGroupTargetKey(normalizeProxyGroupTargetRef(target) ?? { kind: "module", id: "" });
}
