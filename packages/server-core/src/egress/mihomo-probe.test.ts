import { describe, expect, it, vi } from "vitest";
import yaml from "js-yaml";
import type { ParsedNode } from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import {
  createMihomoEgressProbe,
  type ProbeFileSystem,
  type ProbeHttpClient,
  type ProbeProcessHandle,
  type ProbeProcessRunner,
} from "./mihomo-probe";

const landing: ParsedNode = {
  name: "落地-东京",
  type: "trojan",
  server: "jp.example.com",
  port: 443,
  password: "secret",
};

const landingTwo: ParsedNode = {
  name: "落地-大阪",
  type: "vless",
  server: "osaka.example.com",
  port: 8443,
  uuid: "11111111-2222-3333-4444-555555555555",
};

const relay: ParsedNode = {
  name: "入口-香港",
  type: "ss",
  server: "hk.example.com",
  port: 8388,
  cipher: "aes-128-gcm",
  password: "relay-secret",
};

function neverResolves(): Promise<never> {
  return new Promise<never>(() => {});
}

interface Harness {
  started: Array<{ binaryPath: string; workDir: string; configPath: string }>;
  files: Map<string, string>;
  removed: string[];
  createdDirs: string[];
  stopped: number;
  httpCalls: Array<{ url: string; proxyUrl: string; timeoutMs: number }>;
  handleExit: (info: { code: number | null; signal: string | null; stderr: string }) => void;
  ports: number[];
  runner: ProbeProcessRunner;
  fileSystem: ProbeFileSystem;
  http: ProbeHttpClient;
  allocatePort: () => Promise<number>;
  waitForListener: (port: number, timeoutMs: number) => Promise<void>;
  config(): Record<string, any>;
}

function buildHarness(
  overrides: {
    bodies?: string[];
    startError?: Error;
    httpError?: Error;
    body?: string;
  } = {}
): Harness {
  const started: Harness["started"] = [];
  const files = new Map<string, string>();
  const removed: string[] = [];
  const createdDirs: string[] = [];
  const httpCalls: Harness["httpCalls"] = [];
  let stopped = 0;
  let resolveExit: (info: { code: number | null; signal: string | null; stderr: string }) => void = () => {};
  const ports = [20001, 20002, 20003, 20004];
  let portCursor = 0;

  const runner: ProbeProcessRunner = {
    async start(input) {
      if (overrides.startError) throw overrides.startError;
      started.push(input);
      const exited = new Promise<{ code: number | null; signal: string | null; stderr: string }>(
        (resolve) => {
          resolveExit = resolve;
        }
      );
      const handle: ProbeProcessHandle = {
        pid: 4321,
        exited,
        async stop() {
          stopped += 1;
        },
      };
      return handle;
    },
  };

  const fileSystem: ProbeFileSystem = {
    async createTempDir(prefix) {
      const dir = `${prefix}work`;
      createdDirs.push(dir);
      return dir;
    },
    async writeFile(filePath, content) {
      files.set(filePath, content);
    },
    async removeDir(dirPath) {
      removed.push(dirPath);
    },
  };

  const http: ProbeHttpClient = {
    async getText(request) {
      httpCalls.push(request);
      if (overrides.httpError) throw overrides.httpError;
      if (overrides.body !== undefined) return overrides.body;
      const body = overrides.bodies?.shift();
      return body ?? "203.0.113.7\n";
    },
  };

  const allocatePort = async () => {
    const port = ports[portCursor % ports.length];
    portCursor += 1;
    return port;
  };

  return {
    started,
    files,
    removed,
    createdDirs,
    get stopped() {
      return stopped;
    },
    httpCalls,
    handleExit: (info) => resolveExit(info),
    ports,
    runner,
    fileSystem,
    http,
    allocatePort,
    waitForListener: async () => {},
    config() {
      const last = started.at(-1);
      if (!last) throw new Error("过程未启动");
      const content = files.get(last.configPath);
      if (!content) throw new Error("配置文件未写入");
      return yaml.load(content) as Record<string, any>;
    },
  };
}

function options(harness: Harness, extra: Record<string, unknown> = {}) {
  return {
    nodes: [landing, landingTwo],
    binaryPath: "/usr/local/bin/mihomo",
    runner: harness.runner,
    fileSystem: harness.fileSystem,
    http: harness.http,
    allocatePort: harness.allocatePort,
    waitForListener: harness.waitForListener,
    ...extra,
  } as Parameters<typeof createMihomoEgressProbe>[0];
}

describe("createMihomoEgressProbe", () => {
  it("给每个节点绑定独立入站，并发探测不共用可切换选择器", async () => {
    const harness = buildHarness();
    const batch = createMihomoEgressProbe(options(harness));

    const [first, second] = await Promise.all([
      batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 }),
      batch.probe({ node: landingTwo, family: "ipv4", timeoutMs: 2000 }),
    ]);
    await batch.close();

    expect(harness.started).toHaveLength(1);
    const config = harness.config();
    expect(config.listeners).toEqual([
      { name: expect.any(String), type: "mixed", listen: "127.0.0.1", port: 20001, proxy: landing.name },
      { name: expect.any(String), type: "mixed", listen: "127.0.0.1", port: 20002, proxy: landingTwo.name },
    ]);
    expect(new Set(config.listeners.map((listener: any) => listener.port)).size).toBe(2);
    expect(new Set(config.listeners.map((listener: any) => listener.name)).size).toBe(2);
    expect(config["mixed-port"]).toBeUndefined();
    expect(config["socks-port"]).toBeUndefined();

    expect(harness.httpCalls.map((call) => call.proxyUrl)).toEqual([
      "http://127.0.0.1:20001",
      "http://127.0.0.1:20002",
    ]);
    expect(first).toMatchObject({ ip: "203.0.113.7", family: "ipv4" });
    expect(second).toMatchObject({ ip: "203.0.113.7", family: "ipv4" });
  });

  it("复用生成器逻辑应用与最终订阅一致的中转链", async () => {
    const harness = buildHarness();
    const dialerProxyGroups: DialerProxyGroup[] = [
      {
        id: "g1",
        name: "香港中转",
        relayNodes: [relay.name],
        targetNodes: [landing.name],
        type: "select",
      },
    ];
    const batch = createMihomoEgressProbe(
      options(harness, { chainNodes: [relay], dialerProxyGroups })
    );
    await batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 });
    await batch.close();

    const config = harness.config();
    const proxied = config.proxies.find((proxy: any) => proxy.name === landing.name);
    expect(proxied["dialer-proxy"]).toBe("香港中转");
    expect(config["proxy-groups"]).toEqual([
      expect.objectContaining({ name: "香港中转", type: "select", proxies: [relay.name] }),
    ]);
    expect(config.listeners[0].proxy).toBe(landing.name);
  });

  it("中转组引用了不存在的节点时按生成器规则清理，不会把拨号指向直连", async () => {
    const harness = buildHarness();
    const dialerProxyGroups: DialerProxyGroup[] = [
      {
        id: "g1",
        name: "已失效中转",
        relayNodes: ["不存在的节点"],
        targetNodes: [landing.name],
        type: "select",
      },
    ];
    const batch = createMihomoEgressProbe(options(harness, { dialerProxyGroups }));
    await batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 });
    await batch.close();

    const config = harness.config();
    expect(config["proxy-groups"]).toEqual([]);
    expect(config.proxies.find((proxy: any) => proxy.name === landing.name)["dialer-proxy"]).toBeUndefined();
    expect(config.listeners[0].proxy).toBe(landing.name);
  });

  it("把缺少可执行文件映射为可读错误并清理临时目录", async () => {
    const startError = Object.assign(new Error("spawn /usr/local/bin/mihomo ENOENT"), {
      code: "ENOENT",
    });
    const harness = buildHarness({ startError });
    const batch = createMihomoEgressProbe(options(harness));

    await expect(
      batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 })
    ).rejects.toThrow(/Mihomo 可执行文件无法启动.*\/usr\/local\/bin\/mihomo/);
    await batch.close();
    expect(harness.removed).toEqual([harness.createdDirs[0]]);
  });

  it("进程在监听前退出时立即返回启动错误，而不是等待入站超时", async () => {
    const harness = buildHarness();
    const batch = createMihomoEgressProbe(options(harness, {
      waitForListener: async () => {
        harness.handleExit({
          code: 1,
          signal: null,
          stderr: "This program can only be run on AMD64 processors with v3 microarchitecture support.",
        });
        throw new Error("入站端口未就绪");
      },
    }));

    await expect(
      batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 })
    ).rejects.toThrow(/Mihomo 探测进程已退出.*AMD64 processors with v3/);
    expect(harness.httpCalls).toHaveLength(0);
    await batch.close();
    expect(harness.removed).toEqual(harness.createdDirs);
  });

  it("进程提前退出时返回可读的失败原因", async () => {
    const harness = buildHarness();
    const batch = createMihomoEgressProbe(options(harness));
    await batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 });

    harness.handleExit({ code: 1, signal: null, stderr: "configuration file error" });
    await expect(
      batch.probe({ node: landingTwo, family: "ipv4", timeoutMs: 2000 })
    ).rejects.toThrow(/Mihomo 探测进程已退出.*configuration file error/);
    await batch.close();
  });

  it("探测请求超时映射为可读错误", async () => {
    const harness = buildHarness();
    harness.http = {
      getText: () => neverResolves(),
    };
    const batch = createMihomoEgressProbe(options(harness));

    await expect(
      batch.probe({ node: landing, family: "ipv4", timeoutMs: 40 })
    ).rejects.toThrow(/探测超时（40ms）/);
    await batch.close();
  });

  it("查询地址返回非 IP 内容时报错", async () => {
    const harness = buildHarness({ body: "<html>blocked</html>" });
    const batch = createMihomoEgressProbe(options(harness));

    await expect(
      batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 })
    ).rejects.toThrow(/无法从探测响应中解析出 IPv4 地址/);
    await batch.close();
  });

  it("HTTP 请求失败保留原因", async () => {
    const harness = buildHarness({ httpError: new Error("socket hang up") });
    const batch = createMihomoEgressProbe(options(harness));

    await expect(
      batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 })
    ).rejects.toThrow(/socket hang up/);
    await batch.close();
  });

  it("使用配置的地址族端点并回传本地判定的国家", async () => {
    const harness = buildHarness({ bodies: ["2001:db8::7\n"] });
    const lookupCountry = vi.fn(async (ip: string) => (ip === "2001:db8::7" ? "JP" : null));
    const batch = createMihomoEgressProbe(
      options(harness, {
        endpoints: { ipv4: "https://v4.example.com/ip", ipv6: "https://v6.example.com/ip" },
        lookupCountry,
      })
    );

    const result = await batch.probe({ node: landing, family: "ipv6", timeoutMs: 2000 });
    await batch.close();

    expect(harness.httpCalls[0]).toMatchObject({ url: "https://v6.example.com/ip" });
    expect(lookupCountry).toHaveBeenCalledWith("2001:db8::7");
    expect(result).toEqual({ ip: "2001:db8::7", country: "jp", family: "ipv6" });
  });

  it("未知国家回传 null，不按节点名称猜测", async () => {
    const harness = buildHarness();
    const batch = createMihomoEgressProbe(
      options(harness, { lookupCountry: async () => null })
    );

    const result = await batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 });
    await batch.close();

    expect(result.country).toBeNull();
  });

  it("批量结束后停止进程并删除临时目录，重复关闭无副作用", async () => {
    const harness = buildHarness();
    const batch = createMihomoEgressProbe(options(harness));
    await batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 });
    await batch.close();
    await batch.close();

    expect(harness.stopped).toBe(1);
    expect(harness.removed).toEqual([harness.createdDirs[0]]);
    await expect(
      batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 })
    ).rejects.toThrow(/已关闭/);
  });

  it("探测不在本批次内的节点时报错", async () => {    const harness = buildHarness();
    const batch = createMihomoEgressProbe(options(harness));

    await expect(
      batch.probe({
        node: { ...landing, name: "未登记节点" },
        family: "ipv4",
        timeoutMs: 2000,
      })
    ).rejects.toThrow(/未登记节点/);
    await batch.close();
  });

  it("Mihomo 不支持的类型直接返回可读错误，不启动进程", async () => {
    const harness = buildHarness();
    const socks4: ParsedNode = { name: "socks4-节点", type: "socks4", server: "x.example.com", port: 1080 };
    const batch = createMihomoEgressProbe(options(harness, { nodes: [socks4] }));

    await expect(
      batch.probe({ node: socks4, family: "ipv4", timeoutMs: 2000 })
    ).rejects.toThrow(/无法由 Mihomo 拨号/);
    expect(harness.started).toHaveLength(0);
    await batch.close();
  });

  it("配置写入失败时报错并清理临时目录", async () => {
    const harness = buildHarness();
    harness.fileSystem = {
      ...harness.fileSystem,
      async writeFile() {
        throw new Error("disk full");
      },
    };
    const batch = createMihomoEgressProbe(options(harness));

    await expect(
      batch.probe({ node: landing, family: "ipv4", timeoutMs: 2000 })
    ).rejects.toThrow(/无法写入探测配置.*disk full/);
    expect(harness.started).toHaveLength(0);
    expect(harness.removed).toEqual([harness.createdDirs[0]]);
    await batch.close();
  });
});
