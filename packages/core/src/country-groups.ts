/**
 * 国家自动分组：国家定义、命名与节点出口国家读取。
 *
 * 出口国家来自节点元数据里的出口观测结果（见「按实际出口国家自动分组」规格）。
 * 生成阶段只依赖该观测结果，不复用按节点名称关键词匹配的地区筛选。
 */

import { REGION_PRESETS } from "./proxy-group-advanced";
import { isSubscriptionInfoNodeName } from "./subscription/info-node-name";
import type {
  CountryGroupCountry,
  CountryGroupsConfig,
} from "./types/config";
import type { ParsedNode } from "./types/node";

export interface CountryGroupPreset {
  id: CountryGroupCountry;
  label: string;
  emoji: string;
}

/**
 * 可用的国家组预设：沿用现有 11 个地区预设，明确排除 `other`。
 */
export const COUNTRY_GROUP_PRESETS: readonly CountryGroupPreset[] = REGION_PRESETS
  .filter((preset) => preset.id !== "other")
  .map((preset) => ({ id: preset.id as CountryGroupCountry, label: preset.label, emoji: preset.emoji }));

const COUNTRY_GROUP_IDS = new Set<string>(COUNTRY_GROUP_PRESETS.map((preset) => preset.id));

export function isCountryGroupCountry(value: unknown): value is CountryGroupCountry {
  return typeof value === "string" && COUNTRY_GROUP_IDS.has(value.trim().toLowerCase());
}

export function getCountryGroupPreset(country: CountryGroupCountry): CountryGroupPreset {
  return COUNTRY_GROUP_PRESETS.find((preset) => preset.id === country) ?? COUNTRY_GROUP_PRESETS[0];
}

/**
 * 规范化国家分组设置：`other`、重复值与非法国家码会被丢弃，保留用户勾选顺序。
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
 * 出口观测的窄接口。
 *
 * 完整形状由「出口状态模型与检测编排」提供；这里只读取生成需要的出口国家与状态，
 * 避免与公共 NodeMeta 定义冲突。待该形状落地后可直接替换为正式类型。
 */
interface NodeEgressObservationLike {
  country?: unknown;
  status?: unknown;
}

const UNCONFIRMED_EGRESS_STATUSES = new Set([
  "pending",
  "probing",
  "failed",
  "failure",
  "error",
  "unknown",
  "expired",
  "stale",
]);

function readEgressObservation(node: ParsedNode): NodeEgressObservationLike | null {
  const meta = (node as unknown as { _meta?: { egress?: unknown } })._meta;
  const egress = meta?.egress;
  if (!egress || typeof egress !== "object" || Array.isArray(egress)) return null;
  return egress as NodeEgressObservationLike;
}

/**
 * 读取节点已确认的出口国家；未检测、检测失败、已过期或不在 11 个国家内时返回 null。
 */
export function readNodeEgressCountry(node: ParsedNode): CountryGroupCountry | null {
  const egress = readEgressObservation(node);
  if (!egress) return null;
  if (typeof egress.status === "string" && UNCONFIRMED_EGRESS_STATUSES.has(egress.status.trim().toLowerCase())) {
    return null;
  }
  if (typeof egress.country !== "string") return null;
  const country = egress.country.trim().toLowerCase();
  return isCountryGroupCountry(country) ? country : null;
}

/**
 * 返回出口国家命中已选国家的节点名集合，用于在全局测速截断时保留这些节点。
 */
export function getCountryGroupNodeNames(
  nodes: readonly ParsedNode[],
  countries: readonly CountryGroupCountry[]
): Set<string> {
  const selected = new Set<string>(countries);
  const names = new Set<string>();
  if (selected.size === 0) return names;
  for (const node of nodes) {
    if (isSubscriptionInfoNodeName(node.name)) continue;
    const country = readNodeEgressCountry(node);
    if (!country || !selected.has(country)) continue;
    names.add(node.name);
  }
  return names;
}
