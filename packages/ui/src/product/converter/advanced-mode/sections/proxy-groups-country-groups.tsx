"use client";

/**
 * 「分流代理组」里的国家自动分组设置。
 *
 * 只负责界面与调用入口：国家列表来自生成器共享的 `COUNTRY_GROUP_PRESETS`，勾选结果写入
 * 订阅配置，随后通过现有的出口探测 hook 触发一次检测。定时重测与结果持久化由后续需求提供。
 */

import * as React from "react";
import { AlertTriangle, Globe2, Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@subboost/ui/components/ui/badge";
import { Button } from "@subboost/ui/components/ui/button";
import { Switch } from "@subboost/ui/components/ui/switch";
import { toast } from "@subboost/ui/components/ui/toaster";
import { formatDateTimeInBeijing } from "@subboost/core/time/beijing";
import { createEgressIdentityResolver } from "@subboost/core/egress/identity";
import type { NodeEgressReadOptions } from "@subboost/core/country-groups";
import type { CountryGroupsConfig } from "@subboost/core/types/config";
import { useConfigStore } from "@subboost/ui/store/config-store";
import {
  createCountryGroupRemovalGuard,
  getLatestCountryEgressCheckedAt,
  listCountryGroupRows,
  type CountryGroupCountryRow,
} from "@subboost/ui/store/config-store/country-groups";
import { useEgressProbe } from "./node-management/use-egress-probe";
import { GeoIpAttribution } from "./geoip-attribution";

function hasProxyProviderSources(sources: Array<{ enabled?: boolean; useProxyProviders?: boolean }>): boolean {
  return sources.some((source) => source && source.enabled !== false && source.useProxyProviders === true);
}

const DEFAULT_COUNTRY_GROUPS: CountryGroupsConfig = { enabled: false, countries: [] };

function formatCheckedAt(timestamp: number | null): string {
  if (timestamp === null) return "尚未检测";
  return formatDateTimeInBeijing(timestamp, undefined, "尚未检测");
}

export function ProxyGroupsCountryGroups() {
  const {
    nodes = [],
    sources = [],
    dialerProxyGroups = [],
    customRules = [],
    customRuleSets = [],
    builtinRuleEdits = {},
    countryGroups,
    setCountryGroupsEnabled,
    setCountryGroupCountry,
    applyEgressResults,
  } = useConfigStore();

  const probe = useEgressProbe({
    nodes,
    sources,
    dialerProxyGroups,
    applyResults: applyEgressResults,
  });

  const settings = countryGroups ?? DEFAULT_COUNTRY_GROUPS;
  // 可用节点数必须与生成结果一致：按同一套有效期与连接身份规则过滤出口结果
  const egressContext = React.useMemo<NodeEgressReadOptions>(() => {
    const resolveIdentityKey = createEgressIdentityResolver({ nodes, dialerProxyGroups });
    return { now: Date.now(), resolveIdentityKey };
  }, [dialerProxyGroups, nodes]);
  const rows = React.useMemo(
    () => listCountryGroupRows({ nodes, sources, config: settings, egress: egressContext }),
    [egressContext, nodes, sources, settings]
  );
  const latestCheckedAt = React.useMemo(
    () => getLatestCountryEgressCheckedAt(nodes, sources),
    [nodes, sources]
  );
  const providerNote = React.useMemo(() => hasProxyProviderSources(sources), [sources]);

  // 取消仍被规则引用的国家会被阻止，提示里带上引用位置
  const removalGuard = React.useMemo(
    () => createCountryGroupRemovalGuard({ customRules, customRuleSets, builtinRuleEdits }),
    [builtinRuleEdits, customRuleSets, customRules]
  );

  const startDetection = React.useCallback(() => {
    if (probe.probeableCount === 0) return;
    void probe.recheckAll();
  }, [probe]);

  const handleToggleEnabled = (next: boolean) => {
    setCountryGroupsEnabled(next);
    if (next && settings.countries.length > 0) startDetection();
  };

  const handleToggleCountry = (row: CountryGroupCountryRow) => {
    const nextSelected = !row.selected;
    const outcome = setCountryGroupCountry(
      row.country,
      nextSelected,
      nextSelected ? undefined : { removalGuard }
    );
    if (!outcome.ok) {
      toast({ title: "无法取消该国家组", description: outcome.reason, variant: "warning" });
      return;
    }
    if (nextSelected && settings.enabled) startDetection();
  };

  const progress = probe.progress;
  const statusText = probe.running
    ? `检测中 ${progress?.done ?? 0}/${progress?.total ?? 0}`
    : `最近检测：${formatCheckedAt(latestCheckedAt)}`;

  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03]">
      <div className="flex items-center gap-2 border-b border-white/10 px-2 py-1.5">
        <Globe2 className="h-3.5 w-3.5 text-white/50" />
        <span className="text-xs font-medium text-white">国家自动分组</span>
        <Badge variant="secondary" className="text-[10px]">
          {settings.countries.length} 个已选
        </Badge>
        <div className="ml-auto flex items-center gap-1">
          <span className="text-[10px] text-white/65">{settings.enabled ? "已开启" : "未开启"}</span>
          <Switch
            checked={settings.enabled}
            onCheckedChange={handleToggleEnabled}
            aria-label="启用国家自动分组"
          />
        </div>
      </div>

      <div className="space-y-2 px-2 py-2">
        <p className="text-[11px] leading-5 text-white/55">
          勾选国家后，按节点的实际出口国家生成自动测速组；结果来自出口检测，与节点名称无关。
        </p>

        <div className="flex flex-wrap gap-1.5">
          {rows.map((row) => (
            <Button
              key={row.country}
              type="button"
              size="sm"
              variant={row.selected ? "default" : "outline"}
              aria-pressed={row.selected}
              data-country={row.country}
              title={`${row.emoji} ${row.label}：${row.nodeCount} 个可用节点`}
              onClick={() => handleToggleCountry(row)}
              className="h-7 gap-1 px-2 text-[11px]"
            >
              <span>{row.emoji}</span>
              <span>{row.label}</span>
              <span className={row.selected ? "text-white/70" : "text-neutral-500"}>
                {row.nodeCount} 个可用节点
              </span>
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/55">
          {probe.running && <Loader2 className="h-3 w-3 animate-spin text-indigo-700" />}
          <span className={probe.running ? "text-indigo-700" : undefined}>{statusText}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-action="recheck-all"
            disabled={probe.running || probe.probeableCount === 0}
            onClick={() => startDetection()}
            className="ml-auto h-7 gap-1 px-2 text-[11px]"
          >
            <RefreshCw className="h-3 w-3" />
            重新检测
          </Button>
        </div>

        {probe.error && (
          <p className="flex items-start gap-1 text-[11px] leading-5 text-red-700">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
            <span>出口检测失败：{probe.error}</span>
          </p>
        )}

        {providerNote && (
          <p className="text-[11px] leading-5 text-amber-700">
            proxy-providers 来源的节点由客户端拉取，服务端拿不到节点定义，不参与出口检测，因此不会出现在国家组里。
          </p>
        )}

        <GeoIpAttribution />
      </div>
    </div>
  );
}
