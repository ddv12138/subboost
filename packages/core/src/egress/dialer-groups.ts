/**
 * 中转组配置解析。
 *
 * 管理接口的探测请求与后台检测都从订阅配置里读取同一份中转组，这里集中处理格式校验，
 * 避免两处各写一份解析规则后出现行为差异。
 */

import type { DialerProxyGroup } from "../types/template-config";

const DIALER_GROUP_TYPES = new Set<DialerProxyGroup["type"]>([
  "select",
  "url-test",
  "fallback",
  "load-balance",
  "direct-first",
  "reject-first",
]);

export type DialerProxyGroupsParseResult =
  | { ok: true; groups: DialerProxyGroup[] }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
}

/**
 * 解析中转组配置。
 *
 * `undefined` 视为没有中转组；数组里出现没有名称的条目时返回错误，由调用方决定返回 400
 * 还是当作没有中转组处理。
 */
export function parseDialerProxyGroups(value: unknown): DialerProxyGroupsParseResult {
  if (value === undefined || value === null) return { ok: true, groups: [] };
  if (!Array.isArray(value)) {
    return { ok: false, error: "dialerProxyGroups must be an array of groups with a name." };
  }

  const groups: DialerProxyGroup[] = [];
  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry)) {
      return { ok: false, error: "dialerProxyGroups must be an array of groups with a name." };
    }
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!name) {
      return { ok: false, error: "dialerProxyGroups must be an array of groups with a name." };
    }
    const type =
      typeof entry.type === "string" && DIALER_GROUP_TYPES.has(entry.type as DialerProxyGroup["type"])
        ? (entry.type as DialerProxyGroup["type"])
        : "select";
    groups.push({
      id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `dialer-${index + 1}`,
      name,
      type,
      relayNodes: readStringList(entry.relayNodes),
      targetNodes: readStringList(entry.targetNodes),
      enabled: entry.enabled !== false,
    });
  }
  return { ok: true, groups };
}
