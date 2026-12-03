import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";

const mocks = vi.hoisted(() => ({
  captures: {} as Record<string, any>,
  store: {} as Record<string, any>,
  transport: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("lucide-react", () => ({
  AlertTriangle: () => null,
  Ban: () => null,
  List: () => null,
  Loader2: () => null,
  RefreshCw: () => null,
  Search: () => null,
}));
vi.mock("@subboost/ui/components/ui/badge", () => ({
  Badge: (props: any) => React.createElement("span", null, props.children),
}));
vi.mock("@subboost/ui/components/ui/button", () => ({
  Button: (props: any) =>
    React.createElement("button", { title: props.title, disabled: props.disabled }, props.children),
}));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: vi.fn() }));
vi.mock("@subboost/ui/components/ui/input", () => ({
  Input: (props: any) => {
    mocks.captures.input = props;
    return React.createElement("input", { disabled: props.disabled });
  },
}));
vi.mock("@subboost/ui/components/ui/switch", () => ({
  Switch: (props: any) => React.createElement("button", { role: "switch", "aria-checked": props.checked }),
}));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));
vi.mock("@subboost/core/node-name-template", () => ({
  DEFAULT_NODE_NAME_TEMPLATE: "[{tag}] {name}",
  formatNodeNameFromTemplate: ({ originName }: { originName: string }) => originName,
}));
vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: () => mocks.store }));
vi.mock("@subboost/ui/product/interactions", () => ({
  useProductInteractionAdapter: () => ({ listenerPortConfigured: vi.fn() }),
}));
vi.mock("../section-header", () => ({ SectionHeader: () => null }));
vi.mock("./node-management/egress-probe-client", () => ({ requestEgressProbe: mocks.transport }));
vi.mock("./node-management/bulk-edit-dialog", () => ({ NodeManagementBulkEditDialog: () => null }));
vi.mock("./node-management/node-list", () => ({
  NodeManagementNodeList: (props: any) => {
    mocks.captures.nodeList = props;
    return null;
  },
}));
vi.mock("./node-management/egress-display", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./node-management/egress-display")>();
  return {
    ...actual,
    NodeEgressProbeControls: (props: any) => {
      mocks.captures.controls = props;
      return null;
    },
  };
});

import { NodeManagementSection } from "./node-management-section";

function node(name: string, sourceIds: string[]): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "example.com",
    port: 443,
    password: "secret",
    _sourceIds: sourceIds,
  } as unknown as ParsedNode;
}

const tokyo = node("东京落地", ["airport"]);
const osaka = node("大阪落地", ["airport"]);
const providerNode = node("机场自带节点", ["provider"]);

const okTokyo = {
  name: tokyo.name,
  ip: "203.0.113.7",
  country: "jp",
  family: "ipv4" as const,
  status: "ok" as const,
  checkedAt: 1000,
  attemptedAt: 1000,
  error: null,
};

function makeStore() {
  return {
    nodes: [tokyo, osaka, providerNode],
    sources: [
      { id: "airport", type: "url", content: "https://airport.example.com/sub" },
      { id: "provider", type: "url", content: "https://provider.example.com/sub", useProxyProviders: true },
    ],
    dialerProxyGroups: [
      { id: "d1", name: "香港中转", type: "select", relayNodes: ["香港入口"], targetNodes: [tokyo.name], enabled: true },
    ],
    deletedNodeNames: [],
    deletedNodes: [],
    listenerPorts: {},
    removeNode: vi.fn(),
    restoreDeletedNode: vi.fn(),
    renameNode: vi.fn(),
    restoreNodeName: vi.fn(),
    bulkRenameNodes: vi.fn(),
    moveNode: vi.fn(),
    setNodeOrder: vi.fn(),
    setListenerPort: vi.fn(),
    bulkSetListenerPorts: vi.fn(),
    applyEgressResults: vi.fn(),
  };
}

function renderSection() {
  renderToStaticMarkup(React.createElement(NodeManagementSection, { isExpanded: true, onToggle: vi.fn() }));
  return mocks.captures;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.captures = {};
  mocks.store = makeStore();
  mocks.transport.mockResolvedValue([okTokyo]);
});

describe("node management egress wiring", () => {
  it("renders an egress chip and detail for every node", () => {
    renderSection();

    const chip = mocks.captures.nodeList.renderNodeEgress(tokyo);
    const detail = mocks.captures.nodeList.renderNodeEgressDetail(tokyo);

    expect(chip.props.model.view.status).toBe("not-checked");
    expect(detail.props.model.view.label).toBe("未检测");
  });

  it("marks proxy-providers nodes as not probeable and leaves them out of the batch", async () => {
    renderSection();

    const providerChip = mocks.captures.nodeList.renderNodeEgress(providerNode);
    expect(providerChip.props.model.unprobeableReason).toContain("proxy-providers");
    expect(providerChip.props.model.onRecheck).toBeUndefined();
    expect(mocks.captures.controls.skippedCount).toBe(1);

    await mocks.captures.controls.onRecheckAll();

    const payload = mocks.transport.mock.calls[0][0];
    expect(payload.nodes.map((item: ParsedNode) => item.name)).toEqual([tokyo.name, osaka.name]);
    expect(payload.sources).toEqual([
      { id: "airport", enabled: undefined },
      { id: "provider", enabled: undefined },
    ]);
    expect(payload.dialerProxyGroups).toEqual(mocks.store.dialerProxyGroups);
    expect(payload.force).toBe(true);
  });

  it("rechecks a single node and writes the results back into the editor", async () => {
    renderSection();

    await mocks.captures.nodeList.renderNodeEgress(osaka).props.model.onRecheck();

    expect(mocks.transport).toHaveBeenCalledTimes(1);
    expect(mocks.transport.mock.calls[0][0].nodes.map((item: ParsedNode) => item.name)).toEqual([osaka.name]);
    expect(mocks.store.applyEgressResults).toHaveBeenCalledWith([okTokyo]);
  });

  it("keeps the rest of the editor usable during a subscription-wide check", async () => {
    const html = renderToStaticMarkup(
      React.createElement(NodeManagementSection, { isExpanded: true, onToggle: vi.fn() })
    );

    expect(html).toContain("批量编辑");
    expect(html).toContain("https://db-ip.com");
    expect(mocks.captures.input.disabled).toBe(false);

    let finish: (value: unknown) => void = () => {};
    mocks.transport.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const pending = mocks.captures.controls.onRecheckAll();
    await Promise.resolve();

    // 检测进行中不占用编辑器状态：搜索框与批量编辑仍然可用。
    expect(mocks.captures.input.disabled).toBe(false);
    finish([okTokyo]);
    await pending;
  });

  it("does not write partial state back when the whole batch fails", async () => {
    mocks.transport.mockRejectedValue(new Error("出口检测服务不可用"));
    renderSection();

    await mocks.captures.controls.onRecheckAll();

    expect(mocks.store.applyEgressResults).not.toHaveBeenCalled();
  });
});
