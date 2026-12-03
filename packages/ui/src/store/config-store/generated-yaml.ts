import { generateClashConfigResult, generateClashYaml } from "@subboost/core/generator";
import { stripImportedNodeControlFieldsFromList } from "@subboost/core/subscription/imported-node-controls";
import type { ParsedNode } from "@subboost/core/types/node";
import type { ProxyGroup } from "@subboost/core/types/config";
import type { ConfigState } from "./definitions";
import { applyEnabledSourcesToGenerateOptions, filterEnabledSourceNodes } from "@subboost/core/subscription/source-enabled";

function buildProxyProvidersFromSources(
  state: ConfigState
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};

  for (const source of state.sources) {
    if (!source || source.enabled === false || source.type !== "url" || !source.useProxyProviders) continue;
    const url = typeof source.content === "string" ? source.content.trim() : "";
    if (!url) continue;

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (!["http:", "https:"].includes(parsed.protocol)) continue;

    const name = `url_${source.id}`;
    out[name] = {
      type: "http",
      url,
      interval: 3600,
      path: `./proxy_providers/${name}.yaml`,
      "health-check": {
        enable: true,
        url: state.testUrl,
        interval: state.testInterval,
      },
    };
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export type GeneratedYamlResult = {
  yaml: string;
  error: string | null;
};

/**
 * 预览使用的最终生成结果。
 *
 * 与 YAML 预览共用同一套生成选项，因此节点顺序、代理组成员、国家组名称和规则目标
 * 都与实际订阅一致，不会因为编辑器里的原始节点集合而出现数量差异。
 */
export type GeneratedConfigPreview = {
  outputNodes: ParsedNode[];
  proxyGroups: ProxyGroup[];
  availablePolicyTargets: string[];
  fallbackPolicyTarget: string;
  countryGroupNames: Record<string, string>;
  error: string | null;
};

const EMPTY_GENERATED_CONFIG_PREVIEW: GeneratedConfigPreview = {
  outputNodes: [],
  proxyGroups: [],
  availablePolicyTargets: [],
  fallbackPolicyTarget: "",
  countryGroupNames: {},
  error: null,
};

type GenerateClashYamlOptions = Parameters<typeof generateClashYaml>[0];

function formatGeneratedYamlError(error: unknown): string {
  return error instanceof Error ? error.message : "生成配置失败";
}

function buildGenerateClashYamlOptions(
  state: ConfigState,
  proxyProviders: Record<string, unknown> | undefined
): GenerateClashYamlOptions {
  return applyEnabledSourcesToGenerateOptions({
    nodes: stripImportedNodeControlFieldsFromList(state.nodes),
    proxyProviders,
    template: state.template,
    userConfig: {
      enabledGroups: state.enabledProxyGroups,
      enabledRules: state.enabledProxyGroups,
      customRules: state.customRules,
      ruleOrder: state.ruleOrder,
      cnIpNoResolve: state.cnIpNoResolve,
      experimentalCnUseCnRuleSet: state.experimentalCnUseCnRuleSet,
      dnsYaml: state.dnsYaml,
      mixedPort: state.mixedPort,
      allowLan: state.allowLan,
      listenerPorts: state.listenerPorts,
      testUrl: state.testUrl,
      testInterval: state.testInterval,
      ruleProviderBaseUrl: state.ruleProviderBaseUrl,
      autoSelectStrategy: "url-test",
      countryGroups: state.countryGroups,
    },
    dialerProxyGroups: state.dialerProxyGroups,
    customProxyGroups: state.customProxyGroups,
    customRuleSets: state.customRuleSets,
    builtinRuleEdits: state.builtinRuleEdits,
    proxyGroupAdvanced: state.proxyGroupAdvanced,
    proxyGroupNameOverrides: state.proxyGroupNameOverrides,
    proxyGroupOrder: state.proxyGroupOrder,
    speedTest: state.speedTest,
  }, state.sources);
}

function buildGeneratedConfigInput(state: ConfigState): {
  options: GenerateClashYamlOptions;
  hasPreviewContent: boolean;
} {
  const proxyProviders = buildProxyProvidersFromSources(state);
  return {
    options: buildGenerateClashYamlOptions(state, proxyProviders),
    hasPreviewContent:
      filterEnabledSourceNodes(state.nodes, state.sources).length > 0 || Boolean(proxyProviders),
  };
}

export function computeGeneratedYamlResult(state: ConfigState): GeneratedYamlResult {
  const { options, hasPreviewContent } = buildGeneratedConfigInput(state);

  try {
    const yaml = generateClashYaml(options);
    return { yaml: hasPreviewContent ? yaml : "", error: null };
  } catch (error) {
    return { yaml: "", error: formatGeneratedYamlError(error) };
  }
}

/**
 * 计算可视化预览、分组成员面板和规则管理共用的最终生成结果。
 *
 * 返回的 `outputNodes` / `proxyGroups` 是生成器真正输出的节点和代理组，
 * 国家组名称、可用目标与 fallback 也来自同一次生成。生成失败时返回空结果并带上错误，
 * 避免预览组件因为基础 YAML 等配置错误直接崩溃。
 */
export function computeGeneratedConfigPreview(state: ConfigState): GeneratedConfigPreview {
  const { options, hasPreviewContent } = buildGeneratedConfigInput(state);
  if (!hasPreviewContent) return EMPTY_GENERATED_CONFIG_PREVIEW;

  try {
    const result = generateClashConfigResult(options);
    return {
      outputNodes: result.outputNodes,
      proxyGroups: result.proxyGroups,
      availablePolicyTargets: result.availablePolicyTargets,
      fallbackPolicyTarget: result.fallbackPolicyTarget,
      countryGroupNames: result.countryGroupNames,
      error: null,
    };
  } catch (error) {
    return { ...EMPTY_GENERATED_CONFIG_PREVIEW, error: formatGeneratedYamlError(error) };
  }
}

export function computeGeneratedYaml(state: ConfigState): string {
  return computeGeneratedYamlResult(state).yaml;
}
