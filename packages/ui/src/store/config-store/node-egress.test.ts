import { afterEach, describe, expect, it } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import { useConfigStore } from "../config-store";
import { initialState } from "./definitions";

function node(name: string, egress?: Record<string, unknown>): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "example.com",
    port: 443,
    password: "secret",
    ...(egress ? { _meta: { egress } } : {}),
  } as unknown as ParsedNode;
}

function egressOf(name: string) {
  const target = useConfigStore.getState().nodes.find((item) => item.name === name);
  return (target as unknown as { _meta?: { egress?: unknown } })?._meta?.egress;
}

afterEach(() => useConfigStore.setState(structuredClone(initialState)));

describe("applyEgressResults", () => {
  it("writes measurements into node metadata and leaves other nodes untouched", () => {
    const untouched = node("其它节点", { status: "ok", ip: "203.0.113.1", checkedAt: 1 });
    useConfigStore.setState({ ...structuredClone(initialState), nodes: [node("东京落地"), untouched] });

    useConfigStore.getState().applyEgressResults([
      {
        name: "东京落地",
        ip: "203.0.113.7",
        country: "JP",
        family: "ipv4",
        status: "ok",
        checkedAt: 1000,
        attemptedAt: 1000,
        error: null,
      },
    ]);

    expect(egressOf("东京落地")).toEqual({
      status: "ok",
      ip: "203.0.113.7",
      country: "jp",
      family: "ipv4",
      checkedAt: 1000,
      attemptedAt: 1000,
    });
    expect(useConfigStore.getState().nodes[1]).toBe(untouched);
  });

  it("keeps the echoed last successful result when a recheck fails", () => {
    useConfigStore.setState({
      ...structuredClone(initialState),
      nodes: [node("东京落地", { status: "ok", ip: "203.0.113.7", country: "jp", checkedAt: 500 })],
    });

    useConfigStore.getState().applyEgressResults([
      {
        name: "东京落地",
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        status: "failed",
        checkedAt: 500,
        attemptedAt: 2000,
        error: "ipv4: 探测超时（8000ms）",
      },
    ]);

    expect(egressOf("东京落地")).toEqual({
      status: "failed",
      ip: "203.0.113.7",
      country: "jp",
      family: "ipv4",
      checkedAt: 500,
      attemptedAt: 2000,
      error: "ipv4: 探测超时（8000ms）",
    });
  });

  it("stores the connection identity returned by the probe so the next failure keeps the result", () => {
    useConfigStore.setState({ ...structuredClone(initialState), nodes: [node("东京落地")] });

    useConfigStore.getState().applyEgressResults([
      {
        name: "东京落地",
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        status: "ok",
        checkedAt: 1000,
        attemptedAt: 1000,
        error: null,
        identityKey: "identity-key-1",
      },
    ]);

    expect(egressOf("东京落地")).toMatchObject({ status: "ok", identityKey: "identity-key-1" });
  });

  it("clears a previous measurement that no longer applies", () => {
    useConfigStore.setState({
      ...structuredClone(initialState),
      nodes: [node("东京落地", { status: "ok", ip: "203.0.113.7", country: "jp", checkedAt: 500 })],
    });

    useConfigStore.getState().applyEgressResults([
      {
        name: "东京落地",
        ip: null,
        country: null,
        family: null,
        status: "failed",
        checkedAt: null,
        attemptedAt: 2000,
        error: "ipv4: 拨号失败",
      },
    ]);

    expect(egressOf("东京落地")).toEqual({
      status: "failed",
      attemptedAt: 2000,
      error: "ipv4: 拨号失败",
    });
  });

  it("ignores results for nodes that are no longer in the editor", () => {
    const current = node("东京落地");
    useConfigStore.setState({ ...structuredClone(initialState), nodes: [current] });

    useConfigStore.getState().applyEgressResults([
      { name: "已删除节点", ip: "203.0.113.9", status: "ok", checkedAt: 1000, attemptedAt: 1000 },
    ]);

    expect(useConfigStore.getState().nodes[0]).toBe(current);
  });

  it("preserves other node metadata", () => {
    useConfigStore.setState({
      ...structuredClone(initialState),
      nodes: [
        {
          ...node("东京落地"),
          _meta: { tags: ["airport"], latency: 88, egress: { status: "ok", ip: "203.0.113.1", checkedAt: 1 } },
        } as unknown as ParsedNode,
      ],
    });

    useConfigStore.getState().applyEgressResults([
      { name: "东京落地", ip: "203.0.113.7", country: "jp", status: "ok", checkedAt: 2000, attemptedAt: 2000 },
    ]);

    expect((useConfigStore.getState().nodes[0] as unknown as { _meta: Record<string, unknown> })._meta).toMatchObject({
      tags: ["airport"],
      latency: 88,
      egress: { status: "ok", ip: "203.0.113.7", country: "jp", checkedAt: 2000 },
    });
  });
});
