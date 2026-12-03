import { beforeEach, describe, expect, it, vi } from "vitest";
import { initialState } from "./definitions";
import {
  computeGeneratedConfigPreview,
  computeGeneratedYaml,
  computeGeneratedYamlResult,
} from "./generated-yaml";

const mocks = vi.hoisted(() => ({
  generateClashYaml: vi.fn(),
  generateClashConfigResult: vi.fn(),
  stripImportedNodeControlFieldsFromList: vi.fn(),
}));

vi.mock("@subboost/core/generator", () => ({
  generateClashYaml: mocks.generateClashYaml,
  generateClashConfigResult: mocks.generateClashConfigResult,
}));

vi.mock("@subboost/core/subscription/imported-node-controls", () => ({
  stripImportedNodeControlFieldsFromList: mocks.stripImportedNodeControlFieldsFromList,
}));

function createState(overrides: Record<string, unknown> = {}) {
  return {
    ...structuredClone(initialState),
    ...overrides,
  } as any;
}

describe("computeGeneratedYamlResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.generateClashYaml.mockReturnValue("generated yaml");
    mocks.stripImportedNodeControlFieldsFromList.mockImplementation((nodes) => nodes);
    mocks.generateClashConfigResult.mockReturnValue({
      config: {
        proxies: [{ name: "US 01", type: "ss" }],
        "proxy-groups": [{ name: "🇺🇸 美国自动", type: "url-test", proxies: ["US 01"] }],
        rules: [],
      },
      outputNodes: [{ name: "US 01", type: "ss" }],
      proxyGroups: [{ name: "🇺🇸 美国自动", type: "url-test", proxies: ["US 01"] }],
      availablePolicyTargets: ["🇺🇸 美国自动", "US 01", "DIRECT", "REJECT"],
      fallbackPolicyTarget: "🇺🇸 美国自动",
      countryGroupNames: { us: "🇺🇸 美国自动" },
    });
  });

  it("passes sanitized nodes and valid proxy providers to the core generator", () => {
    const nodes = [{ name: "Node A", type: "ss", _sourceIds: ["source-1"] }];
    const result = computeGeneratedYamlResult(
      createState({
        nodes,
        sources: [
          {
            id: "source-1",
            type: "url",
            content: " https://example.com/sub.yaml ",
            useProxyProviders: true,
          },
          {
            id: "source-2",
            type: "url",
            content: "ftp://example.com/sub.yaml",
            useProxyProviders: true,
          },
          {
            id: "source-3",
            type: "yaml",
            content: "proxies: []",
            useProxyProviders: true,
          },
        ],
        testUrl: "https://cp.cloudflare.com/generate_204",
        testInterval: 600,
        enabledProxyGroups: ["select", "ai"],
        ruleOrder: ["module:ai"],
      })
    );

    expect(result).toEqual({ yaml: "generated yaml", error: null });
    expect(mocks.stripImportedNodeControlFieldsFromList).toHaveBeenCalledWith(nodes);
    expect(mocks.generateClashYaml).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes,
        proxyProviders: {
          "url_source-1": {
            type: "http",
            url: "https://example.com/sub.yaml",
            interval: 3600,
            path: "./proxy_providers/url_source-1.yaml",
            "health-check": {
              enable: true,
              url: "https://cp.cloudflare.com/generate_204",
              interval: 600,
            },
          },
        },
        userConfig: expect.objectContaining({
          enabledGroups: ["select", "ai"],
          enabledRules: ["select", "ai"],
          ruleOrder: ["module:ai"],
          autoSelectStrategy: "url-test",
        }),
      })
    );
  });

  it("hides disabled nodes and providers but keeps their caches for re-enabling", () => {
    const state = createState({
      nodes: [{ name: "Cached", type: "ss", _sourceIds: ["off"] }],
      sources: [{ id: "off", enabled: false, type: "url", content: "https://example.com/sub", useProxyProviders: true }],
      listenerPorts: { Cached: 41000 },
    });
    expect(computeGeneratedYamlResult(state)).toEqual({ yaml: "", error: null });
    expect(mocks.generateClashYaml).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: [], proxyProviders: undefined }));
    expect(state.nodes).toHaveLength(1);
    state.sources[0].enabled = true;
    expect(computeGeneratedYamlResult(state).yaml).toBe("generated yaml");
    expect(mocks.generateClashYaml).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: state.nodes }));
  });

  it("hides generated preview output when there are no nodes or providers", () => {
    const result = computeGeneratedYamlResult(createState());

    expect(result).toEqual({ yaml: "", error: null });
    expect(mocks.generateClashYaml).toHaveBeenCalled();
  });

  it("keeps provider-only preview content visible", () => {
    const yaml = computeGeneratedYaml(
      createState({
        sources: [
          {
            id: "remote",
            type: "url",
            content: "https://example.com/sub.yaml",
            useProxyProviders: true,
          },
        ],
      })
    );

    expect(yaml).toBe("generated yaml");
  });

  it("formats generator failures for UI display", () => {
    mocks.generateClashYaml.mockImplementationOnce(() => {
      throw new Error("dns yaml failed");
    });
    expect(computeGeneratedYamlResult(createState({ nodes: [{ name: "Node A" }] }))).toEqual({
      yaml: "",
      error: "dns yaml failed",
    });

    mocks.generateClashYaml.mockImplementationOnce(() => {
      throw "bad";
    });
    expect(computeGeneratedYamlResult(createState({ nodes: [{ name: "Node A" }] }))).toEqual({
      yaml: "",
      error: "生成配置失败",
    });
  });
});


describe("computeGeneratedConfigPreview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stripImportedNodeControlFieldsFromList.mockImplementation((nodes) => nodes);
    mocks.generateClashConfigResult.mockReturnValue({
      config: {
        proxies: [{ name: "US 01", type: "ss" }],
        "proxy-groups": [{ name: "🇺🇸 美国自动", type: "url-test", proxies: ["US 01"] }],
        rules: [],
      },
      outputNodes: [{ name: "US 01", type: "ss" }],
      proxyGroups: [{ name: "🇺🇸 美国自动", type: "url-test", proxies: ["US 01"] }],
      availablePolicyTargets: ["🇺🇸 美国自动", "US 01", "DIRECT", "REJECT"],
      fallbackPolicyTarget: "🇺🇸 美国自动",
      countryGroupNames: { us: "🇺🇸 美国自动" },
    });
  });

  it("returns the final generated nodes, groups, targets, and country names", () => {
    const nodes = [{ name: "US 01", type: "ss", _sourceIds: ["source-1"] }];
    const state = createState({
      nodes,
      countryGroups: { enabled: true, countries: ["us"] },
      speedTest: { enabled: true, maxOutputNodes: 1, timeout: 1000, concurrency: 10 },
    });

    const yaml = computeGeneratedYamlResult(state);
    const preview = computeGeneratedConfigPreview(state);

    expect(yaml).toEqual({ yaml: "generated yaml", error: null });
    expect(preview).toEqual({
      outputNodes: [{ name: "US 01", type: "ss" }],
      proxyGroups: [{ name: "🇺🇸 美国自动", type: "url-test", proxies: ["US 01"] }],
      availablePolicyTargets: ["🇺🇸 美国自动", "US 01", "DIRECT", "REJECT"],
      fallbackPolicyTarget: "🇺🇸 美国自动",
      countryGroupNames: { us: "🇺🇸 美国自动" },
      error: null,
    });
    expect(mocks.stripImportedNodeControlFieldsFromList).toHaveBeenCalledWith(nodes);
    expect(mocks.generateClashConfigResult).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes,
        userConfig: expect.objectContaining({
          countryGroups: { enabled: true, countries: ["us"] },
        }),
        speedTest: expect.objectContaining({ enabled: true, maxOutputNodes: 1 }),
      })
    );
    expect(mocks.generateClashConfigResult.mock.calls[0][0]).toEqual(
      mocks.generateClashYaml.mock.calls[0][0]
    );
  });

  it("returns an empty preview when there are no enabled nodes or providers", () => {
    const preview = computeGeneratedConfigPreview(
      createState({
        nodes: [{ name: "Cached", type: "ss", _sourceIds: ["off"] }],
        sources: [{ id: "off", enabled: false, type: "url", content: "https://example.com/sub" }],
      })
    );

    expect(preview).toEqual({
      outputNodes: [],
      proxyGroups: [],
      availablePolicyTargets: [],
      fallbackPolicyTarget: "",
      countryGroupNames: {},
      error: null,
    });
    expect(mocks.generateClashConfigResult).not.toHaveBeenCalled();
  });

  it("reports generation failures without throwing", () => {
    mocks.generateClashConfigResult.mockImplementationOnce(() => {
      throw new Error("bad base yaml");
    });

    expect(computeGeneratedConfigPreview(createState({ nodes: [{ name: "Node A" }] }))).toEqual({
      outputNodes: [],
      proxyGroups: [],
      availablePolicyTargets: [],
      fallbackPolicyTarget: "",
      countryGroupNames: {},
      error: "bad base yaml",
    });
  });
});
