/**
 * 国家组国家代码。
 *
 * 这一层不依赖任何生成逻辑，供规则目标校验等底层模块使用，避免与 `country-groups`
 * （依赖地区预设）形成循环导入。可选国家与地区预设的一致性由 `country-groups.test.ts` 校验。
 */

import type { CountryGroupCountry } from "@subboost/core/types/config";

export const COUNTRY_GROUP_COUNTRY_CODES = [
  "us",
  "hk",
  "jp",
  "sg",
  "tw",
  "kr",
  "uk",
  "de",
  "fr",
  "ca",
  "au",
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
