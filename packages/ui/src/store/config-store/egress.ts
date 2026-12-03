/**
 * 节点出口状态：把探测结果与节点元数据转换为界面可用的状态视图。
 *
 * 结果只存在于编辑器状态中（`_meta.egress`），这里不做持久化，也不改写生成结果。
 * 国家分组设置界面（后续需求）可以直接复用同样的视图与目标筛选逻辑。
 */

import { DEFAULT_EGRESS_TTL_MS } from "@subboost/core/egress/orchestrate";
import {
  COUNTRY_GROUP_PRESETS,
  getCountryGroupPreset,
  isCountryGroupCountry,
  normalizeObservedCountry,
} from "@subboost/core/country-groups";
import type {
  EgressAddressFamily,
  EgressObservation,
  EgressStatus,
  ParsedNode,
} from "@subboost/core/types/node";

/** 管理接口 `/api/egress-probe` 返回的单节点结果。 */
export interface NodeEgressProbeResult {
  name: string;
  ip?: string | null;
  country?: string | null;
  family?: EgressAddressFamily | null;
  status: EgressStatus;
  checkedAt?: number | null;
  attemptedAt?: number | null;
  error?: string | null;
  /** 服务端计算出的连接身份键，写回结果时用它判断结果是否仍适用于当前连接。 */
  identityKey?: string | null;
}

/** 界面展示用的出口状态；`checking` 只在本机检测过程中出现。 */
export type EgressDisplayStatus =
  | "not-checked"
  | "checking"
  | "ok"
  | "unsupported-country"
  | "failed"
  | "no-result";

export type EgressDisplayTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface EgressStatusView {
  status: EgressDisplayStatus;
  label: string;
  tone: EgressDisplayTone;
  ip: string | null;
  countryCode: string | null;
  countryLabel: string | null;
  family: EgressAddressFamily | null;
  /** 最近一次成功检测的时间。 */
  checkedAt: number | null;
  /** 最近一次检测尝试的时间。 */
  attemptedAt: number | null;
  error: string | null;
  /** 最近一次成功结果已超过有效期。 */
  stale: boolean;
  /** 存在可展示的成功结果（可能来自上一次成功检测）。 */
  hasLastSuccess: boolean;
}

const NAMED_COUNTRY_GROUP_CODES = new Set<string>(
  COUNTRY_GROUP_PRESETS.filter((preset) => preset.id !== "other").map((preset) => preset.id)
);

const DISPLAY_LABELS: Record<EgressDisplayStatus, { label: string; tone: EgressDisplayTone }> = {
  "not-checked": { label: "未检测", tone: "neutral" },
  checking: { label: "检测中", tone: "info" },
  ok: { label: "已检测", tone: "success" },
  "unsupported-country": { label: "测到其它国家", tone: "warning" },
  failed: { label: "检测失败", tone: "danger" },
  "no-result": { label: "未测到", tone: "warning" },
};

function readEgress(egress: EgressObservation | null | undefined): EgressObservation | null {
  return egress && typeof egress === "object" ? egress : null;
}

function normalizeCountryCode(country: unknown): string | null {
  if (typeof country !== "string") return null;
  const raw = country.trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(raw)) return null;
  // 出口观测国家按国家组代码展示：DB-IP 的 GB 与预设的 uk 视为同一个国家
  return normalizeObservedCountry(raw) ?? raw;
}

function normalizeIp(ip: unknown): string | null {
  if (typeof ip !== "string") return null;
  const trimmed = ip.trim();
  return trimmed ? trimmed : null;
}

function normalizeTimestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function resolveStatus(egress: EgressObservation, countryCode: string | null): EgressDisplayStatus {
  if (egress.status === "unknown") return "no-result";
  if (egress.status !== "ok") return "failed";
  // 六个指定国家之外的已识别国家归入「其他国家」分组，单独标出便于核对。
  if (countryCode && !NAMED_COUNTRY_GROUP_CODES.has(countryCode)) return "unsupported-country";
  return "ok";
}

/**
 * 把出口观测转换为状态视图。
 *
 * - 没有观测结果时给出「未检测」，不返回空白；
 * - 检测中保留上一次结果，便于检测期间继续查看；
 * - 失败但存在上一次成功结果时继续展示 IP、国家与时间，并标记过期；
 * - 支持的国家来自国家组预设，其它国家单独标记。
 */
export function describeEgressStatus(options: {
  egress?: EgressObservation | null;
  now: number;
  checking?: boolean;
  ttlMs?: number;
}): EgressStatusView {
  const egress = readEgress(options.egress);
  const ttlMs =
    typeof options.ttlMs === "number" && Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? options.ttlMs
      : DEFAULT_EGRESS_TTL_MS;

  if (!egress) {
    return {
      status: options.checking ? "checking" : "not-checked",
      ...DISPLAY_LABELS[options.checking ? "checking" : "not-checked"],
      ip: null,
      countryCode: null,
      countryLabel: null,
      family: null,
      checkedAt: null,
      attemptedAt: null,
      error: null,
      stale: false,
      hasLastSuccess: false,
    };
  }

  const ip = normalizeIp(egress.ip);
  const countryCode = normalizeCountryCode(egress.country);
  const checkedAt = normalizeTimestamp(egress.checkedAt);
  const attemptedAt = normalizeTimestamp(egress.attemptedAt);
  const family = egress.family === "ipv4" || egress.family === "ipv6" ? egress.family : null;
  const error = typeof egress.error === "string" && egress.error.trim() ? egress.error.trim() : null;
  const status: EgressDisplayStatus = options.checking ? "checking" : resolveStatus(egress, countryCode);
  const stale = checkedAt !== null && checkedAt + ttlMs <= options.now;

  return {
    status,
    ...DISPLAY_LABELS[status],
    ip,
    countryCode,
    countryLabel: countryCode && isCountryGroupCountry(countryCode) ? getCountryGroupPreset(countryCode).label : null,
    family,
    checkedAt,
    attemptedAt,
    error,
    stale,
    hasLastSuccess: ip !== null && checkedAt !== null,
  };
}

// 准入规则与后台检测共用同一份实现（见 `@subboost/core/egress/eligibility`）
export {
  EGRESS_INFO_NODE_SKIP_REASON,
  EGRESS_PROXY_PROVIDER_SKIP_REASON,
  selectEgressProbeTargets,
  type EgressProbeSkip,
  type EgressProbeSkipKind,
  type EgressProbeTargets,
} from "@subboost/core/egress/eligibility";

/**
 * 把管理接口返回的结果转换为节点出口观测。
 *
 * 空值会被丢弃，避免把「没有值」写成显式空字段；状态与时间保留，便于区分
 * 「检测失败」与「从未测到」。
 */
export function toEgressObservation(result: NodeEgressProbeResult): EgressObservation {
  const status: EgressStatus =
    result.status === "ok" || result.status === "failed" || result.status === "unknown"
      ? result.status
      : "unknown";
  const observation: EgressObservation = { status };

  const ip = normalizeIp(result.ip);
  if (ip) observation.ip = ip;

  const country = normalizeCountryCode(result.country);
  if (country) observation.country = country;

  if (result.family === "ipv4" || result.family === "ipv6") observation.family = result.family;

  const checkedAt = normalizeTimestamp(result.checkedAt);
  if (checkedAt !== null) observation.checkedAt = checkedAt;

  const attemptedAt = normalizeTimestamp(result.attemptedAt);
  if (attemptedAt !== null) observation.attemptedAt = attemptedAt;

  const error = typeof result.error === "string" && result.error.trim() ? result.error.trim() : null;
  if (error) observation.error = error;

  if (typeof result.identityKey === "string" && result.identityKey.trim()) {
    observation.identityKey = result.identityKey.trim();
  }

  return observation;
}
