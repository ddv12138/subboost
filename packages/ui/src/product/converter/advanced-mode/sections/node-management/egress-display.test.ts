import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { describeEgressStatus, type EgressStatusView } from "@subboost/ui/store/config-store/egress";
import type { EgressObservation } from "@subboost/core/types/node";
import { NodeEgressChip, NodeEgressDetail, NodeEgressProbeControls } from "./egress-display";

vi.mock("lucide-react", () => ({
  AlertTriangle: () => null,
  Ban: () => null,
  Loader2: () => null,
  Play: () => null,
  RefreshCw: () => null,
}));
vi.mock("@subboost/ui/components/ui/badge", () => ({
  Badge: (props: any) => React.createElement("span", { "data-tone": props.className }, props.children),
}));
vi.mock("@subboost/ui/components/ui/button", () => ({
  Button: (props: any) =>
    React.createElement(
      "button",
      { title: props.title, disabled: props.disabled, onClick: props.onClick },
      props.children
    ),
}));

const now = Date.UTC(2026, 1, 10, 12, 34, 0);
const checkedAt = Date.UTC(2026, 1, 10, 4, 34, 0);

function view(egress: EgressObservation, overrides: { checking?: boolean; now?: number } = {}): EgressStatusView {
  return describeEgressStatus({ egress, now: overrides.now ?? now, checking: overrides.checking });
}

function collectButtons(node: React.ReactNode): Array<React.ReactElement<Record<string, any>>> {
  const out: Array<React.ReactElement<Record<string, any>>> = [];
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement(child)) return;
    const element = child as React.ReactElement<Record<string, any>>;
    const props = element.props as Record<string, any>;
    if (typeof props.title === "string" && typeof props.onClick === "function") out.push(element);
    out.push(...collectButtons((element.props as { children?: React.ReactNode }).children));
  });
  return out;
}

function renderDetail(model: React.ComponentProps<typeof NodeEgressDetail>["model"]) {
  return renderToStaticMarkup(React.createElement(NodeEgressDetail, { model }));
}

describe("node egress status rendering", () => {
  it("says a node has not been checked instead of leaving the field blank", () => {
    const model = { view: describeEgressStatus({ now }), onRecheck: vi.fn() };

    expect(renderToStaticMarkup(React.createElement(NodeEgressChip, { model }))).toContain("未检测");
    const html = renderDetail(model);
    expect(html).toContain("尚未检测出口");
    expect(collectButtons(NodeEgressDetail({ model })).map((button) => button.props.title)).toContain("检测出口");
  });

  it("shows a running state while the node is being probed", () => {
    const model = { view: describeEgressStatus({ now, checking: true }), running: true, onRecheck: vi.fn() };

    expect(renderToStaticMarkup(React.createElement(NodeEgressChip, { model }))).toContain("检测中");
    const html = renderDetail(model);
    expect(html).toContain("出口检测进行中");
    const button = collectButtons(NodeEgressDetail({ model })).find((item) => item.props.title === "重新检测出口");
    expect(button?.props.disabled).toBe(true);
  });

  it("shows the measured ip, country, family and time", () => {
    const model = {
      view: view({ status: "ok", ip: "203.0.113.7", country: "jp", family: "ipv4", checkedAt, attemptedAt: checkedAt }),
      onRecheck: vi.fn(),
    };

    expect(renderToStaticMarkup(React.createElement(NodeEgressChip, { model }))).toContain("已检测");
    const html = renderDetail(model);
    expect(html).toContain("203.0.113.7");
    expect(html).toContain("日本（JP）");
    expect(html).toContain("IPv4");
    expect(html).toContain("2026/02/10 12:34:00");
    expect(html).not.toContain("结果已过期");
  });

  it("marks an expired result", () => {
    const html = renderDetail({
      view: view({
        status: "ok",
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        checkedAt: checkedAt - 25 * 60 * 60 * 1000,
        attemptedAt: checkedAt,
      }),
    });

    expect(html).toContain("结果已过期");
    expect(html).toContain("203.0.113.7");
  });

  it("separates a country outside the supported presets", () => {
    const model = {
      view: view({ status: "ok", ip: "198.51.100.9", country: "nl", family: "ipv4", checkedAt, attemptedAt: checkedAt }),
    };

    expect(renderToStaticMarkup(React.createElement(NodeEgressChip, { model }))).toContain("测到其它国家");
    const html = renderDetail(model);
    expect(html).toContain("NL");
    expect(html).toContain("不在支持的 11 个国家内");
    expect(html).not.toContain("日本");
  });

  it("keeps the last successful result and its time when a recheck fails", () => {
    const model = {
      view: view({
        status: "failed",
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        checkedAt,
        attemptedAt: now,
        error: "ipv4: 探测超时（8000ms）",
      }),
      onRecheck: vi.fn(),
    };

    expect(renderToStaticMarkup(React.createElement(NodeEgressChip, { model }))).toContain("检测失败");
    const html = renderDetail(model);
    expect(html).toContain("203.0.113.7");
    expect(html).toContain("日本（JP）");
    expect(html).toContain("上次成功");
    expect(html).toContain("2026/02/10 12:34:00");
    expect(html).toContain("本次检测失败");
    expect(html).toContain("ipv4: 探测超时（8000ms）");
  });

  it("marks the preserved result as expired when it is older than the ttl", () => {
    const html = renderDetail({
      view: view({
        status: "failed",
        ip: "203.0.113.7",
        country: "jp",
        checkedAt: checkedAt - 25 * 60 * 60 * 1000,
        attemptedAt: now,
        error: "ipv4: 连接超时",
      }),
    });

    expect(html).toContain("结果已过期");
    expect(html).toContain("ipv4: 连接超时");
  });

  it("reports a check that produced no result", () => {
    const model = {
      view: view({ status: "unknown", checkedAt, attemptedAt: now, error: "ipv6: 连接被拒绝" }),
    };

    expect(renderToStaticMarkup(React.createElement(NodeEgressChip, { model }))).toContain("未测到");
    const html = renderDetail(model);
    expect(html).toContain("未测到出口");
    expect(html).toContain("ipv6: 连接被拒绝");
  });

  it("explains why proxy-providers nodes are not probed", () => {
    const model = {
      view: describeEgressStatus({ now }),
      unprobeableReason: "节点来自 proxy-providers 订阅源，由客户端拉取",
      onRecheck: vi.fn(),
    };

    expect(renderToStaticMarkup(React.createElement(NodeEgressChip, { model }))).toContain("不参与检测");
    const html = renderDetail(model);
    expect(html).toContain("proxy-providers");
    expect(html).not.toContain("尚未检测出口");
    expect(collectButtons(NodeEgressDetail({ model }))).toEqual([]);
  });

  it("calls the recheck handler for a single node", () => {
    const onRecheck = vi.fn();
    const model = { view: describeEgressStatus({ now }), onRecheck };

    collectButtons(NodeEgressDetail({ model }))
      .find((button) => button.props.title === "检测出口")
      ?.props.onClick();

    expect(onRecheck).toHaveBeenCalledTimes(1);
  });
});

describe("node egress probe controls", () => {
  it("shows batch progress while a subscription-wide check runs", () => {
    const html = renderToStaticMarkup(
      React.createElement(NodeEgressProbeControls, {
        running: true,
        progress: { done: 1, total: 4 },
        lastRunAt: null,
        error: null,
        skippedCount: 0,
        onRecheckAll: vi.fn(),
      })
    );

    expect(html).toContain("检测中");
    expect(html).toContain("1/4");
  });

  it("starts a subscription-wide check when idle", () => {
    const onRecheckAll = vi.fn();
    const props = {
      running: false,
      progress: null,
      lastRunAt: checkedAt,
      error: null,
      skippedCount: 2,
      onRecheckAll,
    };

    const html = renderToStaticMarkup(React.createElement(NodeEgressProbeControls, props));
    expect(html).toContain("检测全部出口");
    expect(html).toContain("2 个节点不参与检测");
    expect(html).toContain("最近检测");

    collectButtons(NodeEgressProbeControls(props))
      .find((button) => button.props.title === "检测全部出口")
      ?.props.onClick();
    expect(onRecheckAll).toHaveBeenCalledTimes(1);
  });

  it("disables the button and shows the error message", () => {
    const props = {
      running: true,
      progress: { done: 0, total: 2 },
      lastRunAt: null,
      error: null,
      skippedCount: 0,
      onRecheckAll: vi.fn(),
    };

    const button = collectButtons(NodeEgressProbeControls(props)).find(
      (item) => item.props.title === "检测全部出口"
    );
    expect(button?.props.disabled).toBe(true);

    expect(
      renderToStaticMarkup(
        React.createElement(NodeEgressProbeControls, { ...props, running: false, progress: null, error: "出口检测服务不可用" })
      )
    ).toContain("出口检测服务不可用");
  });
});
