import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";

const reactState = vi.hoisted(() => ({ cells: [] as unknown[], index: 0 }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = reactState.index++;
      if (!(index in reactState.cells)) reactState.cells[index] = initial;
      const setState = (next: unknown) => {
        reactState.cells[index] = next;
      };
      return [reactState.cells[index], setState];
    },
    useCallback: (fn: unknown) => fn,
    useMemo: (fn: () => unknown) => fn(),
    useRef: (initial: unknown) => ({ current: initial }),
  };
});

import { useEgressProbe } from "./use-egress-probe";

function node(name: string, sourceIds?: string[]): ParsedNode {
  return {
    name,
    type: "trojan",
    server: "example.com",
    port: 443,
    password: "secret",
    ...(sourceIds ? { _sourceIds: sourceIds } : {}),
  } as unknown as ParsedNode;
}

const tokyo = node("东京落地", ["airport"]);
const osaka = node("大阪落地", ["airport"]);
const providerNode = node("机场自带节点", ["provider"]);

const sources = [
  { id: "airport", type: "url" as const, content: "https://airport.example.com/sub" },
  { id: "provider", type: "url" as const, content: "https://provider.example.com/sub", useProxyProviders: true },
];

const okResult = {
  name: tokyo.name,
  ip: "203.0.113.7",
  country: "jp",
  family: "ipv4" as const,
  status: "ok" as const,
  checkedAt: 1000,
  attemptedAt: 1000,
  error: null,
};

function state() {
  return reactState.cells[0] as {
    running: boolean;
    runningNames: string[];
    progress: { done: number; total: number } | null;
    lastRunAt: number | null;
    error: string | null;
  };
}

function useTestController(overrides: Partial<Parameters<typeof useEgressProbe>[0]> = {}) {
  return useEgressProbe({
    nodes: [tokyo, osaka, providerNode],
    sources,
    dialerProxyGroups: [],
    applyResults: vi.fn(),
    ...overrides,
  });
}

beforeEach(() => {
  reactState.cells = [];
  reactState.index = 0;
});

describe("useEgressProbe", () => {
  it("reports progress while checking and writes results back afterwards", async () => {
    let resolveTransport: (value: unknown) => void = () => {};
    const transport = vi.fn().mockImplementation(
      () => new Promise((resolve) => {
        resolveTransport = resolve;
      })
    );
    const applyResults = vi.fn();

    const controller = useTestController({ transport, applyResults });
    expect(controller.skipped.map((item) => item.node.name)).toEqual([providerNode.name]);
    expect(controller.probeableCount).toBe(2);

    const pending = controller.recheckAll();
    await Promise.resolve();

    expect(state()).toMatchObject({
      running: true,
      runningNames: [tokyo.name, osaka.name],
      progress: { done: 0, total: 2 },
      error: null,
    });
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({ nodes: [tokyo, osaka], force: true })
    );

    resolveTransport([okResult]);
    await pending;

    expect(applyResults).toHaveBeenCalledWith([okResult]);
    expect(state().running).toBe(false);
    expect(state().progress).toBeNull();
    expect(state().error).toBeNull();
    expect(state().lastRunAt).not.toBeNull();
  });

  it("rechecks a single node", async () => {
    const transport = vi.fn().mockResolvedValue([okResult]);

    await useTestController({ transport }).recheckNode(osaka);

    expect(transport).toHaveBeenCalledWith(expect.objectContaining({ nodes: [osaka] }));
  });

  it("ignores a second run while one is already in progress", async () => {
    let resolveTransport: (value: unknown) => void = () => {};
    const transport = vi.fn().mockImplementation(
      () => new Promise((resolve) => {
        resolveTransport = resolve;
      })
    );

    const controller = useTestController({ transport });
    const pending = controller.recheckAll();
    await Promise.resolve();
    void controller.recheckAll();
    void controller.recheckNode(osaka);
    await Promise.resolve();

    expect(transport).toHaveBeenCalledTimes(1);
    resolveTransport([]);
    await pending;
  });

  it("reports a readable error and stops the running state", async () => {
    const transport = vi.fn().mockRejectedValue(new Error("出口检测服务不可用"));
    const applyResults = vi.fn();

    const controller = useTestController({ transport, applyResults });
    await controller.recheckAll();

    expect(applyResults).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ running: false, progress: null, error: "出口检测服务不可用" });
  });

  it("does not call the api when nothing can be probed", async () => {
    const transport = vi.fn();

    await useTestController({ nodes: [providerNode], transport }).recheckAll();

    expect(transport).not.toHaveBeenCalled();
    expect(state().running).toBe(false);
  });
});
