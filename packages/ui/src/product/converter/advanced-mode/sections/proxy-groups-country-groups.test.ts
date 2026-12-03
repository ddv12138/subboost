import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import { COUNTRY_GROUP_PRESETS } from "@subboost/core/country-groups";

const mocks = vi.hoisted(() => ({
  store: {} as Record<string, any>,
  probe: {} as Record<string, any>,
  probeOptions: undefined as Record<string, any> | undefined,
  buttons: [] as Array<Record<string, any>>,
  switches: [] as Array<Record<string, any>>,
  toast: vi.fn(),
}));

vi.mock("lucide-react", () => ({
  AlertTriangle: () => null,
  Globe2: () => null,
  Loader2: () => null,
  RefreshCw: () => null,
}));
vi.mock("@subboost/ui/components/ui/badge", () => ({
  Badge: (props: any) => React.createElement("span", null, props.children),
}));
vi.mock("@subboost/ui/components/ui/button", () => ({
  Button: (props: any) => {
    mocks.buttons.push(props);
    return React.createElement(
      "button",
      {
        "aria-pressed": props["aria-pressed"],
        "data-country": props["data-country"],
        "data-action": props["data-action"],
        disabled: props.disabled,
        title: props.title,
      },
      props.children
    );
  },
}));
vi.mock("@subboost/ui/components/ui/switch", () => ({
  Switch: (props: any) => {
    mocks.switches.push(props);
    return React.createElement("button", { role: "switch", "aria-checked": props.checked });
  },
}));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));
vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: () => mocks.store }));
vi.mock("./node-management/use-egress-probe", () => ({
  useEgressProbe: (options: Record<string, any>) => {
    mocks.probeOptions = options;
    return mocks.probe;
  },
}));

import { ProxyGroupsCountryGroups } from "./proxy-groups-country-groups";

function node(name: string, country: string | null): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "example.com",
    port: 443,
    password: "secret",
    ...(country
      ? { _meta: { egress: { status: "ok", country, checkedAt: Date.now() - 60_000 } } }
      : {}),
  } as unknown as ParsedNode;
}

const tokyo = node("东京落地", "jp");
const osaka = node("大阪落地", "jp");
const losAngeles = node("洛杉矶落地", "us");
const providerNode = node("机场自带节点", null);

function makeStore(overrides: Record<string, any> = {}) {
  return {
    nodes: [tokyo, osaka, losAngeles, providerNode],
    sources: [
      { id: "airport", type: "url", content: "https://airport.example.com/sub" },
      { id: "provider", type: "url", content: "https://provider.example.com/sub", useProxyProviders: true },
    ],
    dialerProxyGroups: [],
    countryGroups: { enabled: true, countries: ["jp"] },
    setCountryGroupsEnabled: vi.fn(),
    setCountryGroupCountry: vi.fn(() => ({
      ok: true,
      changed: true,
      config: { enabled: true, countries: ["jp", "us"] },
    })),
    applyEgressResults: vi.fn(),
    ...overrides,
  };
}

function makeProbe(overrides: Record<string, any> = {}) {
  return {
    running: false,
    runningNames: [],
    progress: null,
    lastRunAt: null,
    error: null,
    skipped: [],
    probeableCount: 3,
    recheckAll: vi.fn(),
    recheckNode: vi.fn(),
    ...overrides,
  };
}

function render() {
  return renderToStaticMarkup(React.createElement(ProxyGroupsCountryGroups));
}

function countryButton(country: string) {
  return mocks.buttons.find((props) => props["data-country"] === country);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.store = makeStore();
  mocks.probe = makeProbe();
  mocks.probeOptions = undefined;
  mocks.buttons = [];
  mocks.switches = [];
});

describe("country group settings", () => {
  it("lists every shared country with its available node count and never other", () => {
    const html = render();

    expect(html).toContain("国家自动分组");
    expect(html).toContain("日本");
    expect(html).toContain("2 个可用节点");
    expect(html).toContain("1 个可用节点");
    expect(html).not.toContain("其它");
    expect(countryButton("other")).toBeUndefined();
    expect(mocks.buttons.filter((props) => props["data-country"])).toHaveLength(
      COUNTRY_GROUP_PRESETS.length
    );
  });

  it("credits DB-IP Lite wherever GeoIP country results are shown", () => {
    const html = render();

    expect(html).toContain("https://db-ip.com");
    expect(html).toContain("CC BY 4.0");
  });

  it("reflects the saved switch and selection", () => {
    mocks.store = makeStore({ countryGroups: { enabled: true, countries: ["jp", "us"] } });
    render();

    expect(mocks.switches[0].checked).toBe(true);
    expect(countryButton("jp")?.["aria-pressed"]).toBe(true);
    expect(countryButton("us")?.["aria-pressed"]).toBe(true);
    expect(countryButton("hk")?.["aria-pressed"]).toBe(false);
  });

  it("saves the master switch and starts detection when countries are already selected", () => {
    mocks.store = makeStore({ countryGroups: { enabled: false, countries: ["jp"] } });
    render();

    mocks.switches[0].onCheckedChange(true);

    expect(mocks.store.setCountryGroupsEnabled).toHaveBeenCalledWith(true);
    expect(mocks.probe.recheckAll).toHaveBeenCalledTimes(1);
  });

  it("does not start detection when the switch is turned off", () => {
    render();

    mocks.switches[0].onCheckedChange(false);

    expect(mocks.store.setCountryGroupsEnabled).toHaveBeenCalledWith(false);
    expect(mocks.probe.recheckAll).not.toHaveBeenCalled();
  });

  it("stores a newly selected country and starts detection for it", () => {
    render();

    countryButton("us")?.onClick();

    expect(mocks.store.setCountryGroupCountry).toHaveBeenCalledWith("us", true, undefined);
    expect(mocks.probe.recheckAll).toHaveBeenCalledTimes(1);
  });

  it("removes a country through the reference guard without starting a new detection", () => {
    render();

    countryButton("jp")?.onClick();

    expect(mocks.store.setCountryGroupCountry).toHaveBeenCalledWith(
      "jp",
      false,
      expect.objectContaining({ removalGuard: expect.any(Function) })
    );
    expect(mocks.probe.recheckAll).not.toHaveBeenCalled();
  });

  it("blocks removing a country still referenced by rules and names the referencing rules", () => {
    mocks.store = makeStore({
      customRules: [
        {
          id: "rule-1",
          type: "DOMAIN-SUFFIX",
          value: "netflix.com",
          target: { kind: "country", country: "jp" },
        },
      ],
    });
    render();

    countryButton("jp")?.onClick();

    const options = mocks.store.setCountryGroupCountry.mock.calls[0][2];
    expect(options?.removalGuard("jp")).toMatchObject({ allowed: false });
    expect(options?.removalGuard("jp").reason).toContain("自定义规则「netflix.com」");
    expect(options?.removalGuard("us")).toEqual({ allowed: true });
  });

  it("does not start detection while the feature is switched off", () => {
    mocks.store = makeStore({ countryGroups: { enabled: false, countries: [] } });
    render();

    countryButton("us")?.onClick();

    expect(mocks.store.setCountryGroupCountry).toHaveBeenCalledWith("us", true, undefined);
    expect(mocks.probe.recheckAll).not.toHaveBeenCalled();
  });

  it("shows why a country cannot be removed when a later rule guard blocks it", () => {
    mocks.store = makeStore({
      setCountryGroupCountry: vi.fn(() => ({
        ok: false,
        country: "jp",
        reason: "「日本分流」仍引用该国家组",
      })),
    });
    render();

    countryButton("jp")?.onClick();

    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: "「日本分流」仍引用该国家组" })
    );
    expect(mocks.probe.recheckAll).not.toHaveBeenCalled();
  });

  it("shows detection progress while running and the last checked time afterwards", () => {
    mocks.probe = makeProbe({ running: true, progress: { done: 2, total: 5 } });
    let html = render();
    expect(html).toContain("检测中 2/5");
    expect(html).not.toContain("最近检测");

    mocks.buttons = [];
    mocks.probe = makeProbe();
    html = render();
    expect(html).toContain("最近检测");
    expect(html).toContain(String(new Date(Date.now()).getFullYear()));
  });

  it("keeps the other settings editable while detection is running", () => {
    mocks.probe = makeProbe({ running: true, progress: { done: 1, total: 5 } });
    render();

    expect(mocks.switches[0].disabled).toBeFalsy();
    expect(countryButton("us")?.disabled).toBeFalsy();
  });

  it("explains that proxy-providers nodes cannot be detected", () => {
    const html = render();

    expect(html).toContain("proxy-providers");
    expect(html).toContain("不参与出口检测");
  });

  it("hides the proxy-providers note when no such source exists", () => {
    mocks.store = makeStore({ sources: [{ id: "airport", type: "url", content: "https://airport.example.com/sub" }] });
    const html = render();

    expect(html).not.toContain("proxy-providers");
  });

  it("runs detection against the current nodes and writes results back", () => {
    render();

    expect(mocks.probeOptions?.nodes).toBe(mocks.store.nodes);
    expect(mocks.probeOptions?.sources).toBe(mocks.store.sources);
    expect(mocks.probeOptions?.applyResults).toBe(mocks.store.applyEgressResults);
  });

  it("offers a manual recheck that is disabled while a detection is running", () => {
    render();
    const manual = mocks.buttons.find((props) => props["data-action"] === "recheck-all");
    expect(manual?.disabled).toBeFalsy();
    manual?.onClick();
    expect(mocks.probe.recheckAll).toHaveBeenCalledTimes(1);

    mocks.buttons = [];
    mocks.probe = makeProbe({ running: true, progress: { done: 1, total: 5 } });
    render();
    const runningManual = mocks.buttons.find((props) => props["data-action"] === "recheck-all");
    expect(runningManual?.disabled).toBe(true);
  });
});
