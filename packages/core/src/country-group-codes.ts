/**
 * 国家组国家代码。
 *
 * 这一层不依赖任何生成逻辑，供规则目标校验等底层模块使用，避免与 `country-groups`
 * （依赖地区预设）形成循环导入。可选国家与国家组预设的一致性由 `country-groups.test.ts` 校验。
 */

import type { CountryGroupCountry } from "@subboost/core/types/config";

export const COUNTRY_GROUP_COUNTRY_CODES = [
  "us",
  "hk",
  "jp",
  "sg",
  "tw",
  "kr",
  "other",
] as const satisfies readonly CountryGroupCountry[];

const COUNTRY_GROUP_COUNTRY_SET = new Set<string>(COUNTRY_GROUP_COUNTRY_CODES);

export function isCountryGroupCountry(value: unknown): value is CountryGroupCountry {
  return typeof value === "string" && COUNTRY_GROUP_COUNTRY_SET.has(value.trim().toLowerCase());
}

/**
 * 规范化国家代码；未知代码（包括 `other`）返回 null，由调用方决定拒绝还是忽略。
 */
export function normalizeCountryGroupCountry(value: unknown): CountryGroupCountry | null {
  if (!isCountryGroupCountry(value)) return null;
  return value.trim().toLowerCase() as CountryGroupCountry;
}

/**
 * 出口判定返回的国家码显示别名。
 *
 * GeoIP 数据库使用 ISO 3166-1 的 `GB`，界面与历史数据习惯使用 `uk`。
 */
const OBSERVED_COUNTRY_ALIASES: Record<string, string> = { gb: "uk" };

/**
 * 把出口观测得到的国家码规范化为两位小写代码；`GB` 统一显示为 `uk`。
 * 不在这里裁掉预设外的国家，否则节点详情和「其他国家」分组会丢失真实国家。
 */
export function normalizeObservedCountry(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!/^[a-z]{2}$/.test(raw)) return null;
  return OBSERVED_COUNTRY_ALIASES[raw] ?? raw;
}

/**
 * 把出口国家归入国家组：六个指定国家直接匹配，其余已识别国家归入 `other`。
 */
export function resolveObservedCountryGroup(value: unknown): CountryGroupCountry | null {
  const code = normalizeObservedCountry(value);
  if (!code) return null;
  return isCountryGroupCountry(code) ? code : "other";
}
