"use client";

import * as React from "react";
import { AlertTriangle, Ban, Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@subboost/ui/components/ui/badge";
import { Button } from "@subboost/ui/components/ui/button";
import { formatDateTimeInBeijing } from "@subboost/core/time/beijing";
import type {
  EgressDisplayTone,
  EgressStatusView,
} from "@subboost/ui/store/config-store/egress";
import { cn } from "@subboost/ui/lib/utils";

// 与基础组件（Badge/Button）一致的浅色主题配色，保证白底上的文字对比度。
const TONE_CLASS: Record<EgressDisplayTone, string> = {
  neutral: "border-neutral-200 bg-neutral-100 text-neutral-600",
  info: "border-indigo-200 bg-indigo-50 text-indigo-700",
  success: "border-emerald-200 bg-emerald-50 text-emerald-700",
  warning: "border-amber-200 bg-amber-50 text-amber-800",
  danger: "border-red-200 bg-red-50 text-red-700",
};

const FAMILY_LABEL: Record<"ipv4" | "ipv6", string> = {
  ipv4: "IPv4",
  ipv6: "IPv6",
};

export interface NodeEgressDisplayModel {
  view: EgressStatusView;
  /** 该节点正在检测。 */
  running?: boolean;
  /** 不可检测原因；存在时按「不参与检测」展示，且不提供重测入口。 */
  unprobeableReason?: string | null;
  onRecheck?: () => void;
}

function formatTime(timestamp: number | null): string {
  if (timestamp === null) return "未记录";
  return formatDateTimeInBeijing(timestamp, undefined, "未记录");
}

function describeCountry(view: EgressStatusView): string {
  if (!view.countryCode) return "国家未知（GeoIP 未命中）";
  if (view.countryLabel) return `${view.countryLabel}（${view.countryCode.toUpperCase()}）`;
  return `${view.countryCode.toUpperCase()}（不属于六个指定国家，归入「其他国家」分组）`;
}

function buildDetailSegments(model: NodeEgressDisplayModel): string[] {
  const { view, unprobeableReason } = model;

  if (unprobeableReason) {
    return [`不参与出口检测：${unprobeableReason}`];
  }

  if (view.status === "checking") {
    return view.hasLastSuccess
      ? [`出口检测进行中，上一次结果：${view.ip}`, `上次成功：${formatTime(view.checkedAt)}`]
      : ["出口检测进行中，请稍候"];
  }

  if (view.status === "not-checked") {
    return ["尚未检测出口，可点击右侧按钮开始检测"];
  }

  const segments: string[] = [];
  if (view.ip) {
    segments.push(`出口 IP：${view.ip}`);
    segments.push(`国家：${describeCountry(view)}`);
    if (view.family) segments.push(`地址族：${FAMILY_LABEL[view.family]}`);
  }

  if (view.status === "ok") {
    segments.push(`检测时间：${formatTime(view.checkedAt)}`);
    if (view.stale) segments.push("结果已过期，建议重新检测");
    return [segments.join(" · ")];
  }

  if (view.status === "unsupported-country") {
    segments.push(`检测时间：${formatTime(view.checkedAt)}`);
    if (view.stale) segments.push("结果已过期，建议重新检测");
    return [segments.join(" · ")];
  }

  if (view.status === "failed") {
    if (view.hasLastSuccess) {
      segments.push(`上次成功：${formatTime(view.checkedAt)}`);
      if (view.stale) segments.push("上次结果已过期");
      return [segments.join(" · "), `本次检测失败：${view.error ?? "未知原因"}`];
    }
    return [
      `出口检测失败：${view.error ?? "未知原因"}`,
      `检测时间：${formatTime(view.attemptedAt)}`,
    ];
  }

  const noResult: string[] = ["未测到出口"];
  if (view.hasLastSuccess) noResult.push(`上次成功：${formatTime(view.checkedAt)}`);
  if (view.stale) noResult.push("上次结果已过期");
  noResult.push(`最近一次失败：${view.error ?? "未知原因"}`);
  return [noResult.join(" · ")];
}

export function NodeEgressChip({ model }: { model: NodeEgressDisplayModel }) {
  const label = model.unprobeableReason ? "不参与检测" : model.view.label;
  const tone: EgressDisplayTone = model.unprobeableReason ? "neutral" : model.view.tone;

  return (
    <Badge
      variant="outline"
      className={cn("h-5 shrink-0 px-1.5 text-[10px] font-medium", TONE_CLASS[tone])}
      title={`出口检测状态：${label}`}
    >
      {label}
    </Badge>
  );
}

export function NodeEgressDetail({ model }: { model: NodeEgressDisplayModel }) {
  const segments = buildDetailSegments(model);
  const canRecheck = Boolean(model.onRecheck) && !model.unprobeableReason;
  const recheckTitle = model.view.status === "not-checked" ? "检测出口" : "重新检测出口";

  return (
    <div className="mt-1 flex w-full min-w-0 max-w-full basis-full flex-wrap items-start gap-x-2 gap-y-1 border-t border-neutral-200 pt-1 text-[10px] leading-relaxed text-neutral-600">
      {model.unprobeableReason ? <Ban className="mt-0.5 h-2.5 w-2.5 shrink-0 text-neutral-400" /> : null}
      {model.view.status === "failed" || model.view.status === "no-result" ? (
        <AlertTriangle className="mt-0.5 h-2.5 w-2.5 shrink-0 text-amber-600" />
      ) : null}
      {/* 出口失败原因可能很长：允许在任意位置换行，不再用 nowrap 撑开容器。 */}
      <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
        {segments.map((segment) => (
          <div key={segment}>{segment}</div>
        ))}
      </div>
      {canRecheck && (
        <button
          onClick={model.onRecheck}
          disabled={model.running}
          title={recheckTitle}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-[10px] text-neutral-700 hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {model.running ? (
            <Loader2 className="h-2.5 w-2.5 animate-spin" />
          ) : (
            <RefreshCw className="h-2.5 w-2.5" />
          )}
          {model.running ? "检测中" : "重新检测"}
        </button>
      )}
    </div>
  );
}

export function NodeEgressProbeControls({
  running,
  progress,
  lastRunAt,
  error,
  skippedCount,
  disabled = false,
  onRecheckAll,
}: {
  running: boolean;
  progress: { done: number; total: number } | null;
  lastRunAt: number | null;
  error: string | null;
  skippedCount: number;
  disabled?: boolean;
  onRecheckAll: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 pb-2 pr-2">
      <Button
        variant="secondary"
        size="sm"
        onClick={onRecheckAll}
        disabled={running || disabled}
        title="检测全部出口"
        className="h-7 px-2 text-xs"
      >
        {running ? (
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
        ) : (
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
        )}
        {running ? "检测中…" : "检测全部出口"}
      </Button>

      {running && progress ? (
        <span className="text-[10px] text-indigo-700">
          已完成 {progress.done}/{progress.total}
        </span>
      ) : null}

      {!running && lastRunAt !== null ? (
        <span className="text-[10px] text-neutral-500">最近检测：{formatDateTimeInBeijing(lastRunAt)}</span>
      ) : null}

      {skippedCount > 0 ? (
        <span className="text-[10px] text-neutral-500" title="proxy-providers 来源节点与信息节点不参与出口检测">
          {skippedCount} 个节点不参与检测
        </span>
      ) : null}

      {error ? (
        <span className="flex items-center gap-1 text-[10px] text-red-700">
          <AlertTriangle className="h-3 w-3" />
          {error}
        </span>
      ) : null}
    </div>
  );
}
