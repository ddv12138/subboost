"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";
import { Badge } from "@subboost/ui/components/ui/badge";
import { Button } from "@subboost/ui/components/ui/button";
import { Input } from "@subboost/ui/components/ui/input";
import { cn } from "@subboost/ui/lib/utils";
import { PROXY_GROUP_MODULES } from "@subboost/core/generator/proxy-groups";
import { resolveProxyGroupModuleName } from "@subboost/core/proxy-group-name";
import { REGION_PRESETS } from "@subboost/core/proxy-group-advanced";
import { getProxyGroupMemberKey } from "@subboost/core/proxy-group-targets";
import { getNodeSourceIds } from "@subboost/core/subscription/node-source-state";
import { isSubscriptionInfoNodeName } from "@subboost/core/subscription/info-node-name";
import type {
  CountryGroupCountry,
  CustomProxyGroup,
  NodeRegion,
  ProxyGroupAdvancedConfig,
  ProxyGroupMemberRef,
} from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { computeGeneratedConfigPreview } from "@subboost/ui/store/config-store/generated-yaml";

type AdvancedTarget = {
  kind: "module" | "custom";
  id: string;
  name: string;
};

export type ResolvedMember = {
  key: string;
  ref: ProxyGroupMemberRef;
  name: string;
  kind: ProxyGroupMemberRef["kind"];
  /** 国家组成员数量（不含 REJECT）；空组时用于界面提示。 */
  memberCount?: number;
  empty?: boolean;
};

export function normalizeList<T>(value: readonly T[] | undefined): T[] {
  return Array.isArray(value) ? [...value] : [];
}

export function memberLabel(member: ResolvedMember): string {
  if (member.kind === "direct") return "DIRECT";
  if (member.kind === "reject") return "REJECT";
  return member.name;
}

export function memberKindLabel(member: ResolvedMember): string {
  switch (member.kind) {
    case "node":
      return "节点";
    case "module":
      return "内置组";
    case "custom":
      return "自定义组";
    case "country":
      return "国家组";
    case "direct":
      return "直连";
    case "reject":
      return "拒绝";
  }
}

export function buildMemberFromName(
  name: string,
  options: {
    nodes: ParsedNode[];
    moduleNames: Record<string, string>;
    customProxyGroups: CustomProxyGroup[];
    countryGroupNames?: Record<string, string>;
  },
): ResolvedMember | null {
  const trimmed = name.trim();
  if (!trimmed) return null;

  let ref: ProxyGroupMemberRef | null = null;
  if (trimmed === "DIRECT") ref = { kind: "direct" };
  else if (trimmed === "REJECT") ref = { kind: "reject" };
  else if (options.nodes.some((node) => node.name === trimmed)) ref = { kind: "node", name: trimmed };
  else {
    const moduleEntry = Object.entries(options.moduleNames).find(([, moduleName]) => moduleName === trimmed);
    const customEntry = options.customProxyGroups.find((group) => group.name === trimmed);
    const countryEntry = Object.entries(options.countryGroupNames ?? {}).find(([, groupName]) => groupName === trimmed);
    if (moduleEntry) ref = { kind: "module", id: moduleEntry[0] };
    else if (customEntry) ref = { kind: "custom", id: customEntry.id };
    else if (countryEntry) ref = { kind: "country", country: countryEntry[0] as CountryGroupCountry };
  }

  if (!ref) return null;
  return {
    key: getProxyGroupMemberKey(ref),
    ref,
    name: trimmed,
    kind: ref.kind,
  };
}

export function toggleValue<T extends string>(list: readonly T[] | undefined, value: T): T[] {
  const next = new Set(normalizeList(list));
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return Array.from(next);
}

export function withoutMember(list: readonly ProxyGroupMemberRef[] | undefined, key: string): ProxyGroupMemberRef[] {
  return normalizeList(list).filter((member) => getProxyGroupMemberKey(member) !== key);
}

export function withMember(list: readonly ProxyGroupMemberRef[] | undefined, member: ProxyGroupMemberRef): ProxyGroupMemberRef[] {
  const key = getProxyGroupMemberKey(member);
  return [...withoutMember(list, key), member];
}

const PROTECTED_INSERT_KEYS = new Set([
  "direct:DIRECT",
  "reject:REJECT",
  "module:auto",
  "module:select",
]);

export function insertMemberAfterProtected(
  currentMembers: ResolvedMember[],
  member: ProxyGroupMemberRef,
): ProxyGroupMemberRef[] {
  const key = getProxyGroupMemberKey(member);
  const current = currentMembers
    .map((item) => item.ref)
    .filter((item) => getProxyGroupMemberKey(item) !== key);
  let insertAt = 0;
  current.forEach((item, index) => {
    if (PROTECTED_INSERT_KEYS.has(getProxyGroupMemberKey(item))) {
      insertAt = index + 1;
    }
  });
  return [...current.slice(0, insertAt), member, ...current.slice(insertAt)];
}

function CountBadge({ children }: { children: React.ReactNode }) {
  return (
    <Badge variant="outline" className="ml-auto border-white/10 bg-white/5 text-[10px] text-white/45">
      {children}
    </Badge>
  );
}

function DragHandle() {
  return (
    <span className="grid grid-cols-2 gap-0.5 text-white/35">
      {Array.from({ length: 6 }).map((_, index) => (
        <span key={index} className="h-0.5 w-0.5 rounded-full bg-current" />
      ))}
    </span>
  );
}

const ADVANCED_PANEL_TITLE_CLASS = "mb-2 block text-[11px] font-medium text-white/50";
const ADVANCED_PANEL_TITLE_ROW_CLASS = "mb-2 flex min-h-5 items-center gap-2";

export function ProxyGroupAdvancedPanel({
  target,
  advanced,
  onChange,
  rulesCount,
  rulesContent,
}: {
  target: AdvancedTarget;
  advanced: ProxyGroupAdvancedConfig;
  onChange: (patch: Partial<ProxyGroupAdvancedConfig>) => void;
  rulesCount: number;
  rulesContent: React.ReactNode;
}) {
  const state = useConfigStore();
  const {
    sources,
    enabledProxyGroups = [],
    customProxyGroups = [],
    proxyGroupNameOverrides = {},
  } = state;
  const [draggingKey, setDraggingKey] = React.useState<string | null>(null);
  const activeCustomProxyGroups = React.useMemo(
    () => customProxyGroups.filter((group) => group.enabled !== false),
    [customProxyGroups],
  );

  // 面板与 YAML 共用最终生成结果；目标组临时启用只影响这次预览，不改写编辑器状态
  const previewState = React.useMemo(() => {
    const nextEnabledProxyGroups =
      target.kind === "module" && !enabledProxyGroups.includes(target.id)
        ? [...enabledProxyGroups, target.id]
        : enabledProxyGroups;
    const nextCustomProxyGroups =
      target.kind === "custom"
        ? customProxyGroups.map((group) =>
            group.id === target.id && group.enabled === false ? { ...group, enabled: true } : group,
          )
        : customProxyGroups;
    if (
      nextEnabledProxyGroups === enabledProxyGroups &&
      nextCustomProxyGroups === customProxyGroups
    ) {
      return state;
    }
    return {
      ...state,
      enabledProxyGroups: nextEnabledProxyGroups,
      customProxyGroups: nextCustomProxyGroups,
    };
  }, [customProxyGroups, enabledProxyGroups, state, target.id, target.kind]);

  const generatedPreview = React.useMemo(
    () => computeGeneratedConfigPreview(previewState),
    [previewState],
  );
  const countryGroupNames = generatedPreview.countryGroupNames;
  const countryGroupStats = React.useMemo(() => {
    const stats = new Map<string, { memberCount: number; empty: boolean }>();
    for (const [country, name] of Object.entries(countryGroupNames)) {
      const group = generatedPreview.proxyGroups.find((item) => item.name === name);
      const members = Array.isArray(group?.proxies) ? group.proxies.filter((member) => member !== "REJECT") : [];
      stats.set(`country:${country}`, { memberCount: members.length, empty: members.length === 0 });
    }
    return stats;
  }, [countryGroupNames, generatedPreview.proxyGroups]);
  const decorateMember = React.useCallback(
    (member: ResolvedMember): ResolvedMember => {
      if (member.kind !== "country") return member;
      const stats = countryGroupStats.get(member.key);
      return stats ? { ...member, ...stats } : member;
    },
    [countryGroupStats],
  );
  const activeNodes = React.useMemo(
    () => generatedPreview.outputNodes.filter((node) => !isSubscriptionInfoNodeName(node.name)),
    [generatedPreview.outputNodes],
  );
  const moduleNames = React.useMemo(
    () =>
      Object.fromEntries(
        PROXY_GROUP_MODULES.map((module) => [
          module.id,
          resolveProxyGroupModuleName(module, proxyGroupNameOverrides?.[module.id]),
        ]),
      ),
    [proxyGroupNameOverrides],
  );

  const generatedProxyNames = React.useMemo(
    () =>
      generatedPreview.proxyGroups.find((group) => group.name === target.name)?.proxies ?? [],
    [generatedPreview.proxyGroups, target.name],
  );

  const candidateMembers = React.useMemo(() => {
    const rawNames = [
      "DIRECT",
      "REJECT",
      ...activeNodes.map((node) => node.name),
      ...PROXY_GROUP_MODULES.filter((module) => enabledProxyGroups.includes(module.id)).map((module) => moduleNames[module.id]),
      ...activeCustomProxyGroups.map((group) => group.name),
      ...Object.values(countryGroupNames),
    ];
    const out: ResolvedMember[] = [];
    const seen = new Set<string>();
    for (const rawName of rawNames) {
      if (typeof rawName !== "string" || !rawName.trim()) continue;
      const member = buildMemberFromName(rawName, {
        nodes: activeNodes,
        moduleNames,
        customProxyGroups: activeCustomProxyGroups,
        countryGroupNames,
      });
      if (!member || seen.has(member.key)) continue;
      if (member.key === `${target.kind}:${target.id}`) continue;
      seen.add(member.key);
      out.push(decorateMember(member));
    }
    return out;
  }, [
    activeCustomProxyGroups,
    activeNodes,
    countryGroupNames,
    decorateMember,
    enabledProxyGroups,
    moduleNames,
    target.id,
    target.kind,
  ]);

  const includedMembers = React.useMemo(() => {
    const out: ResolvedMember[] = [];
    const seen = new Set<string>();
    for (const name of generatedProxyNames) {
      const member = buildMemberFromName(name, {
        nodes: activeNodes,
        moduleNames,
        customProxyGroups: activeCustomProxyGroups,
        countryGroupNames,
      });
      if (!member || seen.has(member.key)) continue;
      seen.add(member.key);
      out.push(decorateMember(member));
    }
    return out;
  }, [
    activeCustomProxyGroups,
    activeNodes,
    countryGroupNames,
    decorateMember,
    generatedProxyNames,
    moduleNames,
  ]);

  const excludedMembers = React.useMemo(() => {
    const included = new Set(includedMembers.map((member) => member.key));
    return candidateMembers.filter((member) => !included.has(member.key));
  }, [candidateMembers, includedMembers]);

  const sourceOptions = React.useMemo(() => {
    const sourceIdsInNodes = new Set<string>();
    for (const node of activeNodes) {
      for (const id of getNodeSourceIds(node)) sourceIdsInNodes.add(id);
    }
    return sources
      .filter((source) => sourceIdsInNodes.has(source.id))
      .map((source, index) => ({
        id: source.id,
        label: source.tag?.trim() || source.lastParsedTag?.trim() || `#${index + 1} ${source.type === "url" ? "订阅链接" : source.type === "yaml" ? "YAML 配置" : "节点链接"}`,
      }));
  }, [activeNodes, sources]);

  const moveMember = React.useCallback(
    (fromKey: string, toKey: string) => {
      if (fromKey === toKey) return;
      const current = includedMembers.map((member) => member.ref);
      const from = current.findIndex((member) => getProxyGroupMemberKey(member) === fromKey);
      const to = current.findIndex((member) => getProxyGroupMemberKey(member) === toKey);
      if (from < 0 || to < 0) return;
      const next = [...current];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      onChange({ memberOrder: next });
    },
    [includedMembers, onChange],
  );

  const sourceIds = normalizeList(advanced.sourceIds);
  const regions = normalizeList(advanced.regions);
  const extraRefs = normalizeList(advanced.extraMembers);
  const excludedRefs = normalizeList(advanced.excludedMembers);

  const disableMember = React.useCallback(
    (member: ResolvedMember) => {
      onChange({
        extraMembers: withoutMember(extraRefs, member.key),
        excludedMembers: withMember(excludedRefs, member.ref),
        memberOrder: withoutMember(advanced.memberOrder, member.key),
      });
    },
    [advanced.memberOrder, excludedRefs, extraRefs, onChange],
  );

  const enableMember = React.useCallback(
    (member: ResolvedMember) => {
      onChange({
        extraMembers: withMember(extraRefs, member.ref),
        excludedMembers: withoutMember(excludedRefs, member.key),
        memberOrder: insertMemberAfterProtected(includedMembers, member.ref),
      });
    },
    [excludedRefs, extraRefs, includedMembers, onChange],
  );

  return (
    <div className="border-t border-white/10">
      <div className="grid gap-0 md:grid-cols-[1fr_1fr_1fr]">
        <div className="p-3">
          <div className={ADVANCED_PANEL_TITLE_CLASS}>导入源</div>
          <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1 custom-scrollbar">
            {sourceOptions.length === 0 ? (
              <div className="text-[11px] text-white/35">暂无可匹配的导入源</div>
            ) : (
              sourceOptions.map((source) => (
                <label key={source.id} className="flex min-w-0 items-center gap-2 text-[11px] text-white/65">
                  <input
                    type="checkbox"
                    checked={sourceIds.includes(source.id)}
                    onChange={() => onChange({ sourceIds: toggleValue(sourceIds, source.id) })}
                    className="h-3 w-3 accent-indigo-500"
                  />
                  <span className="truncate">{source.label}</span>
                </label>
              ))
            )}
          </div>
          <div className="mt-1 text-[10px] text-white/35">不选择表示匹配所有导入源</div>
        </div>

        <div className="relative p-3 before:absolute before:bottom-3 before:left-0 before:top-3 before:w-px before:bg-white/10">
          <div className={ADVANCED_PANEL_TITLE_CLASS}>地区</div>
          <div className="flex flex-wrap gap-1.5">
            {REGION_PRESETS.map((region) => {
              const active = regions.includes(region.id);
              return (
                <button
                  key={region.id}
                  type="button"
                  onClick={() => onChange({ regions: toggleValue(regions, region.id as NodeRegion) })}
                  className={cn(
                    "rounded border px-2 py-1 text-[10px] transition-colors",
                    active
                      ? "border-indigo-400/40 bg-indigo-500/20 text-indigo-100"
                      : "border-white/10 bg-white/5 text-white/55 hover:bg-white/10",
                  )}
                >
                  {region.emoji} {region.label}
                </button>
              );
            })}
          </div>
          <div className="mt-1 text-[10px] text-white/35">不选择表示匹配所有地区</div>
        </div>

        <div className="relative space-y-3 p-3 before:absolute before:bottom-3 before:left-0 before:top-3 before:w-px before:bg-white/10">
          <label className="block">
            <span className={ADVANCED_PANEL_TITLE_CLASS}>包含正则（可选）</span>
            <Input
              value={advanced.includeRegex ?? ""}
              onChange={(event) => onChange({ includeRegex: event.target.value })}
              placeholder="例如: IEPL|专线|家宽"
              className="h-8 border-white/10 bg-white/5 text-xs"
            />
          </label>
          <label className="block">
            <span className={ADVANCED_PANEL_TITLE_CLASS}>排除正则（可选）</span>
            <Input
              value={advanced.excludeRegex ?? ""}
              onChange={(event) => onChange({ excludeRegex: event.target.value })}
              placeholder="例如: 测试|过期"
              className="h-8 border-white/10 bg-white/5 text-xs"
            />
          </label>
        </div>
      </div>

      <div className="mx-3 h-px bg-white/10" />

      <div className="p-3">
        <div className={ADVANCED_PANEL_TITLE_ROW_CLASS}>
          <div className="text-[11px] font-medium text-white/50">已启用节点</div>
          <CountBadge>{includedMembers.length} 个</CountBadge>
        </div>
        {includedMembers.length === 0 ? (
          <div className="rounded border border-white/10 bg-white/[0.03] px-3 py-3 text-[11px] text-white/35">
            暂无已启用的节点或代理组
          </div>
        ) : (
          <div className="max-h-52 space-y-1 overflow-y-auto pr-1 custom-scrollbar">
            {includedMembers.map((member) => (
              <div
                key={member.key}
                draggable
                onDragStart={() => setDraggingKey(member.key)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => {
                  if (draggingKey) moveMember(draggingKey, member.key);
                  setDraggingKey(null);
                }}
                onDragEnd={() => setDraggingKey(null)}
                className={cn(
                  "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded border border-white/10 bg-white/[0.04] px-2 py-1.5 text-xs",
                  draggingKey === member.key && "opacity-50",
                )}
              >
                <span className="flex h-5 w-4 cursor-grab items-center justify-center">
                  <DragHandle />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-white/75" title={memberLabel(member)}>
                    {memberLabel(member)}
                  </div>
                  <div className="text-[10px] text-white/35">
                    {memberKindLabel(member)}
                    {member.kind === "country" && (
                      <span className={member.empty ? "ml-1 text-amber-300/80" : "ml-1 text-emerald-300/80"}>
                        {member.empty
                          ? "空组：仅 REJECT"
                          : `国家组成员：${member.memberCount ?? 0} 个`}
                      </span>
                    )}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-white/35 hover:text-red-300"
                  title="排除"
                  onClick={() => disableMember(member)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-3">
          <div className={ADVANCED_PANEL_TITLE_ROW_CLASS}>
            <div className="text-[11px] font-medium text-white/50">未启用节点</div>
            <CountBadge>{excludedMembers.length} 个</CountBadge>
          </div>
          {excludedMembers.length === 0 ? (
            <div className="text-[11px] text-white/35">暂无未启用的节点或代理组</div>
          ) : (
            <div className="max-h-52 overflow-y-auto pr-1 custom-scrollbar flex flex-wrap gap-1.5">
              {excludedMembers.map((member) => {
                return (
                  <button
                    key={member.key}
                    type="button"
                    className="inline-flex max-w-full items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-white/55 transition-colors hover:border-emerald-400/30 hover:bg-emerald-500/10 hover:text-emerald-100"
                    title={
                      member.kind === "country"
                        ? `${memberLabel(member)} · ${
                            member.empty
                              ? "空组：仅 REJECT"
                              : `国家组成员：${member.memberCount ?? 0} 个`
                          }`
                        : memberLabel(member)
                    }
                    onClick={() => enableMember(member)}
                  >
                    <Plus className="h-3 w-3" />
                    <span className="truncate">{memberLabel(member)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="mx-3 h-px bg-white/10" />

      <div className="p-3">
        <div className={ADVANCED_PANEL_TITLE_ROW_CLASS}>
          <div className="text-[11px] font-medium text-white/50">分流规则</div>
          <Badge variant="outline" className="ml-auto border-white/10 bg-white/5 text-[10px] text-white/45">
            {rulesCount} 条
          </Badge>
        </div>
        {rulesContent}
        {rulesCount === 0 && (
          <div className="rounded border border-white/10 bg-white/[0.03] px-3 py-3 text-center text-[11px] text-white/35">
            还没有分流规则
          </div>
        )}
      </div>
    </div>
  );
}
