/**
 * 国家自动分组：国家定义、命名与节点出口国家读取。
 *
 * 出口国家来自节点元数据里的出口观测结果（见「按实际出口国家自动分组」规格）。
 * 生成阶段只依赖该观测结果；按节点名称关键词匹配的地区筛选已移除。
 */

import { REGION_PRESETS } from "./proxy-group-advanced";
import {
  isCountryGroupCountry,
  resolveObservedCountryGroup,
} from "./country-group-codes";
import { isResolvedEgressIdentityKey } from "./egress/identity";
import { isSubscriptionInfoNodeName } from "./subscription/info-node-name";
import type {
  CountryGroupCountry,
  CountryGroupsConfig,
} from "./types/config";
import type { EgressObservation, NodeMeta, ParsedNode } from "./types/node";

export interface CountryGroupPreset {
  id: CountryGroupCountry;
  label: string;
  emoji: string;
}

/**
 * 国家组预设：美国、香港、日本、新加坡、台湾、韩国，以及归集其余国家的「其他国家」。
 * 顺序即界面与国家组的默认顺序。
 */
const COUNTRY_GROUP_PRESET_DEFINITIONS: readonly { id: CountryGroupCountry; label: string }[] = [
  { id: "us", label: "美国" },
  { id: "hk", label: "香港" },
  { id: "jp", label: "日本" },
  { id: "sg", label: "新加坡" },
  { id: "tw", label: "台湾" },
  { id: "kr", label: "韩国" },
  { id: "other", label: "其他国家" },
];

export const COUNTRY_GROUP_PRESETS: readonly CountryGroupPreset[] = COUNTRY_GROUP_PRESET_DEFINITIONS.map(
  (definition) => ({
    id: definition.id,
    label: definition.label,
    emoji: REGION_PRESETS.find((preset) => preset.id === definition.id)?.emoji ?? "🌐",
  })
);

export { COUNTRY_GROUP_COUNTRY_CODES, isCountryGroupCountry, normalizeCountryGroupCountry, normalizeObservedCountry } from "./country-group-codes";

export function getCountryGroupPreset(country: CountryGroupCountry): CountryGroupPreset {
  return COUNTRY_GROUP_PRESETS.find((preset) => preset.id === country) ?? COUNTRY_GROUP_PRESETS[0];
}

/**
 * 规范化国家分组设置：重复值与非法国家码会被丢弃，保留用户勾选顺序。
 */
export function normalizeCountryGroupsConfig(value: unknown): CountryGroupsConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { enabled: false, countries: [] };
  }
  const item = value as Record<string, unknown>;
  const countries: CountryGroupCountry[] = [];
  const seen = new Set<CountryGroupCountry>();
  if (Array.isArray(item.countries)) {
    for (const raw of item.countries) {
      if (typeof raw !== "string") continue;
      const key = raw.trim().toLowerCase();
      if (!isCountryGroupCountry(key) || seen.has(key)) continue;
      seen.add(key);
      countries.push(key);
    }
  }
  return { enabled: item.enabled === true, countries };
}

/**
 * 国家组显示名：国旗 + 中文国家名 + 自动。规则目标按国家代码绑定，不依赖显示名。
 */
export function getCountryGroupDisplayName(country: CountryGroupCountry): string {
  const preset = getCountryGroupPreset(country);
  return `${preset.emoji} ${preset.label}自动`;
}

/**
 * 生成「国家代码 → 组名」映射。与节点名、内置组名、自定义组名冲突时按固定规则追加 ` (2)`、` (3)`...
 */
export function resolveCountryGroupNames(
  countries: readonly CountryGroupCountry[],
  reservedNames: Iterable<string> = []
): Map<CountryGroupCountry, string> {
  const used = new Set<string>(reservedNames);
  const names = new Map<CountryGroupCountry, string>();
  for (const country of countries) {
    if (names.has(country)) continue;
    const base = getCountryGroupDisplayName(country);
    let candidate = base;
    let index = 1;
    while (used.has(candidate)) {
      index += 1;
      candidate = `${base} (${index})`;
    }
    used.add(candidate);
    names.set(country, candidate);
  }
  return names;
}

/**
 * 国家组名称记录：`enabled` 为假时返回空对象，代表当前不生成任何国家组。
 *
 * 生成器与编辑器共用同一份规则，保证规则目标解析与代理组命名一致。
 */
export function resolveCountryGroupNameRecord(options: {
  countryGroups?: CountryGroupsConfig | null;
  reservedNames?: Iterable<string>;
}): Record<string, string> {
  const config = normalizeCountryGroupsConfig(options.countryGroups);
  if (!config.enabled) return {};
  return Object.fromEntries(resolveCountryGroupNames(config.countries, options.reservedNames));
}

/**
 * 规则目标指向的国家组不可用时的说明文案。
 */
export function describeMissingCountryRuleTarget(country: CountryGroupCountry): string {
  const preset = getCountryGroupPreset(country);
  return `国家组「${preset.label}」未启用或已不存在，生成时会拒绝流量（REJECT）`;
}

/**
 * 读取节点的出口观测结果。
 *
 * 观测只在订阅快照中存在（`_meta.egress`），不会写入最终 YAML；国家组只依赖这里的结果，
 * 按节点名称关键词匹配的地区筛选已移除，这里只认出口观测。
 */
function readEgressObservation(node: ParsedNode): EgressObservation | null {
  const meta = (node as unknown as { _meta?: NodeMeta })._meta;
  const egress = meta?.egress;
  if (!egress || typeof egress !== "object") return null;
  return egress;
}

/**
 * 读取节点已确认的出口国家。
 *
 * 观测结果必须仍在有效期内（默认 24 小时）且不是 `unknown`；未过期的旧结果在重测失败（`failed`）
 * 仍继续用于分组，避免偶发网络抖动让节点从国家组消失。
 *
 * 调用方提供 `resolveIdentityKey` 时会额外比较连接身份：节点服务器、端口、凭据或中转链路变化后，
 * 旧结果不再算已确认。当前身份无法完整解析（缺少中转定义）时不做身份判断，避免误删结果。
 */
export interface NodeEgressReadOptions {
  /** 当前时间（epoch 毫秒），默认取系统时间。 */
  now?: number;
  /** 结果有效期，默认 24 小时。 */
  ttlMs?: number;
  /** 计算节点当前连接身份键；返回的键无法完整解析时跳过身份判断。 */
  resolveIdentityKey?: (node: ParsedNode) => string;
}

export const DEFAULT_EGRESS_RESULT_TTL_MS = 24 * 60 * 60 * 1000;

export function readNodeEgressCountry(
  node: ParsedNode,
  options: NodeEgressReadOptions = {}
): CountryGroupCountry | null {
  const egress = readEgressObservation(node);
  if (!egress || egress.status === "unknown") return null;
  if (typeof egress.checkedAt !== "number" || !Number.isFinite(egress.checkedAt)) return null;
  const ttlMs =
    typeof options.ttlMs === "number" && Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? options.ttlMs
      : DEFAULT_EGRESS_RESULT_TTL_MS;
  const now = typeof options.now === "number" && Number.isFinite(options.now) ? options.now : Date.now();
  if (egress.checkedAt + ttlMs <= now) return null;
  if (typeof egress.identityKey === "string" && options.resolveIdentityKey) {
    const currentKey = options.resolveIdentityKey(node);
    if (isResolvedEgressIdentityKey(currentKey) && currentKey !== egress.identityKey) return null;
  }
  return resolveObservedCountryGroup(egress.country);
}

/**
 * 返回出口国家命中已选国家的节点名集合，用于在全局测速截断时保留这些节点。
 */
export function getCountryGroupNodeNames(
  nodes: readonly ParsedNode[],
  countries: readonly CountryGroupCountry[],
  options: NodeEgressReadOptions = {}
): Set<string> {
  const selected = new Set<string>(countries);
  const names = new Set<string>();
  if (selected.size === 0) return names;
  for (const node of nodes) {
    if (isSubscriptionInfoNodeName(node.name)) continue;
    const country = readNodeEgressCountry(node, options);
    if (!country || !selected.has(country)) continue;
    names.add(node.name);
  }
  return names;
}
