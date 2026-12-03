/**
 * 基于 Mihomo 的出口探测适配器。
 *
 * 设计约束（见 docs/specs/country-egress-groups.md）：
 * - 每个节点绑定一个独立入站（listener 的 `proxy` 字段直接指定节点），
 *   并发探测之间不共享可切换的选择器，也不会回落到直连；
 * - 节点配置了中转组时，使用与最终订阅相同的生成器逻辑应用 `dialer-proxy`；
 * - 进程、HTTP 请求、端口分配、文件系统、国家判定全部可注入，便于契约测试；
 * - 一批探测结束后停止进程并删除临时配置。
 */

import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import yaml from "js-yaml";
import {
  applyDialerProxy,
  generateDialerProxyGroups,
  sanitizeDialerProxyGroups,
} from "@subboost/core/generator/chain";
import { sanitizeMihomoProxyNode, isMihomoSupportedProxyNode } from "@subboost/core/mihomo/proxy-sanitizer";
import type { EgressProbe } from "@subboost/core/egress/orchestrate";
import type { EgressAddressFamily, ParsedNode } from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import { defaultHttpClient } from "./http-proxy-client";
import { normalizeCountryCode } from "./geoip";
import {
  DEFAULT_EGRESS_IPV4_ENDPOINT,
  DEFAULT_EGRESS_IPV6_ENDPOINT,
} from "./env";
import { extractIpAddress } from "./ip-address";

export interface ProbeProcessExit {
  code: number | null;
  signal: string | null;
  stderr: string;
}

export interface ProbeProcessHandle {
  pid: number | null;
  /** 进程退出时完成；进程仍在运行则保持挂起。 */
  exited: Promise<ProbeProcessExit>;
  stop(): Promise<void>;
}

export interface ProbeProcessStartInput {
  binaryPath: string;
  workDir: string;
  configPath: string;
}

export interface ProbeProcessRunner {
  start(input: ProbeProcessStartInput): Promise<ProbeProcessHandle>;
}

export interface ProbeFileSystem {
  createTempDir(prefix: string): Promise<string>;
  writeFile(filePath: string, content: string): Promise<void>;
  removeDir(dirPath: string): Promise<void>;
}

export interface ProbeHttpRequest {
  url: string;
  /** 指向该节点专属入站的本地 HTTP 代理地址。 */
  proxyUrl: string;
  timeoutMs: number;
}

export interface ProbeHttpClient {
  getText(request: ProbeHttpRequest): Promise<string>;
}

export interface MihomoEgressProbeOptions {
  /** 本次需要探测的节点；每个节点都会获得独立入站。 */
  nodes: ParsedNode[];
  /** 中转链可能引用但不直接探测的节点。 */
  chainNodes?: ParsedNode[];
  /** 与订阅生成使用同一份中转组配置。 */
  dialerProxyGroups?: DialerProxyGroup[];
  binaryPath: string;
  endpoints?: Partial<Record<EgressAddressFamily, string>>;
  /** 本地 GeoIP 判定，返回两位国家码；缺省时国家未知。 */
  lookupCountry?: (ip: string) => Promise<string | null>;
  runner?: ProbeProcessRunner;
  fileSystem?: ProbeFileSystem;
  http?: ProbeHttpClient;
  allocatePort?: () => Promise<number>;
  waitForListener?: (port: number, timeoutMs: number, signal: AbortSignal) => Promise<void>;
  startupTimeoutMs?: number;
}

export interface MihomoEgressProbeBatch {
  probe: EgressProbe;
  close(): Promise<void>;
}

interface ListenerPlan {
  node: string;
  name: string;
  port: number;
}

interface ProbePlan {
  config: string;
  listeners: Map<string, ListenerPlan>;
}

const DEFAULT_STARTUP_TIMEOUT_MS = 10_000;
const TEMP_DIR_PREFIX = "subboost-mihomo-egress-";

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string" && error.trim()) return error.trim();
  return "未知错误";
}

function describeProcessExit({ code, signal, stderr }: ProbeProcessExit): string {
  const reason = code !== null ? `退出码 ${code}` : `信号 ${signal ?? "未知"}`;
  const detail = stderr.trim();
  return `Mihomo 探测进程已退出（${reason}）${detail ? `：${detail}` : ""}`;
}

function defaultFileSystem(): ProbeFileSystem {
  return {
    createTempDir: async (prefix) => mkdtemp(path.join(os.tmpdir(), prefix)),
    writeFile: async (filePath, content) => {
      await writeFile(filePath, content, "utf8");
    },
    removeDir: async (dirPath) => {
      await rm(dirPath, { recursive: true, force: true });
    },
  };
}

function defaultRunner(): ProbeProcessRunner {
  return {
    async start(input) {
      return await new Promise<ProbeProcessHandle>((resolve, reject) => {
        const child = spawn(input.binaryPath, ["-d", input.workDir, "-f", input.configPath], {
          stdio: ["ignore", "ignore", "pipe"],
        });
        let stderr = "";
        child.stderr?.on("data", (chunk: unknown) => {
          stderr = `${stderr}${String(chunk)}`.slice(-2000);
        });
        const exited = new Promise<ProbeProcessExit>((settle) => {
          child.once("close", (code, signal) => settle({ code, signal, stderr }));
        });
        let settled = false;
        child.once("error", (error) => {
          if (settled) return;
          settled = true;
          reject(error);
        });
        child.once("spawn", () => {
          if (settled) return;
          settled = true;
          resolve({
            pid: child.pid ?? null,
            exited,
            async stop() {
              if (child.exitCode !== null || child.signalCode !== null) return;
              child.kill("SIGTERM");
              const timeout = new Promise<void>((done) => setTimeout(done, 1500));
              await Promise.race([exited.then(() => undefined), timeout]);
              if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
            },
          });
        });
      });
    },
  };
}

function defaultAllocatePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error("无法分配本地端口"))));
    });
  });
}

async function defaultWaitForListener(port: number, timeoutMs: number, signal: AbortSignal): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!signal.aborted) {
    const connected = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host: "127.0.0.1", port });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => {
        socket.destroy();
        resolve(false);
      });
      socket.setTimeout(1000, () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (connected) return;
    if (Date.now() >= deadline) throw new Error(`入站端口 ${port} 未在 ${timeoutMs}ms 内就绪`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

function toProxyRecord(node: ParsedNode): Record<string, unknown> {
  const sanitized = sanitizeMihomoProxyNode(node);
  return Object.fromEntries(
    Object.entries(sanitized).filter(([key, value]) => value !== undefined && !key.startsWith("_"))
  );
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}超时（${timeoutMs}ms）`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function mergeNodePool(chainNodes: ParsedNode[] | undefined, nodes: ParsedNode[]): ParsedNode[] {
  const pool = new Map<string, ParsedNode>();
  for (const node of chainNodes ?? []) {
    if (node && typeof node.name === "string" && isMihomoSupportedProxyNode(node)) {
      pool.set(node.name, node);
    }
  }
  for (const node of nodes) {
    if (node && typeof node.name === "string" && isMihomoSupportedProxyNode(node)) {
      if (pool.has(node.name)) pool.delete(node.name);
      pool.set(node.name, node);
    }
  }
  return [...pool.values()];
}

/**
 * 生成探测专用的 Mihomo 配置。
 *
 * 与订阅生成共用 `sanitizeDialerProxyGroups` / `applyDialerProxy` /
 * `generateDialerProxyGroups`，所以中转链路与最终订阅一致。
 */
function buildProbePlan(
  nodes: ParsedNode[],
  chainNodes: ParsedNode[] | undefined,
  dialerProxyGroups: DialerProxyGroup[] | undefined,
  ports: number[]
): ProbePlan {
  const pool = mergeNodePool(chainNodes, nodes);
  const enabledGroups = (dialerProxyGroups ?? []).filter((group) => group && group.enabled !== false);
  const availableNodeNames = new Set(pool.map((node) => node.name));
  const sanitizedGroups = enabledGroups.length > 0
    ? sanitizeDialerProxyGroups(enabledGroups, availableNodeNames, new Set())
    : [];
  const chainedNodes = sanitizedGroups.length > 0
    ? applyDialerProxy(pool, sanitizedGroups)
    : pool;
  const proxyGroups = sanitizedGroups.length > 0
    ? generateDialerProxyGroups(sanitizedGroups)
    : [];

  const listeners: ListenerPlan[] = nodes.map((node, index) => ({
    node: node.name,
    name: `egress-probe-${index + 1}`,
    port: ports[index],
  }));

  const config = {
    mode: "rule",
    "log-level": "warning",
    "allow-lan": false,
    ipv6: true,
    proxies: chainedNodes.map(toProxyRecord),
    "proxy-groups": proxyGroups,
    rules: ["MATCH,DIRECT"],
    listeners: listeners.map((listener) => ({
      name: listener.name,
      type: "mixed",
      listen: "127.0.0.1",
      port: listener.port,
      proxy: listener.node,
    })),
  };

  return {
    config: yaml.dump(config, { lineWidth: 4096 }),
    listeners: new Map(listeners.map((listener) => [listener.node, listener])),
  };
}

/**
 * 创建一个批次的探测适配器。
 *
 * 第一次探测时才启动 Mihomo 进程（惰性启动，同一批次并发探测共用一次进程），
 * 调用 `close()` 后停止进程并清理临时目录。
 */
export function createMihomoEgressProbe(options: MihomoEgressProbeOptions): MihomoEgressProbeBatch {
  const fileSystem = options.fileSystem ?? defaultFileSystem();
  const runner = options.runner ?? defaultRunner();
  const allocatePort = options.allocatePort ?? defaultAllocatePort;
  const waitForListener = options.waitForListener ?? defaultWaitForListener;
  const startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
  const endpoints: Record<EgressAddressFamily, string> = {
    ipv4: options.endpoints?.ipv4?.trim() || DEFAULT_EGRESS_IPV4_ENDPOINT,
    ipv6: options.endpoints?.ipv6?.trim() || DEFAULT_EGRESS_IPV6_ENDPOINT,
  };
  const probeNodeNames = new Set<string>();
  const unsupportedNodeNames = new Set<string>();
  const probeTargets: ParsedNode[] = [];
  for (const node of options.nodes) {
    if (!node || typeof node.name !== "string") continue;
    if (!isMihomoSupportedProxyNode(node)) {
      unsupportedNodeNames.add(node.name);
      probeNodeNames.add(node.name);
      continue;
    }
    if (probeNodeNames.has(node.name)) continue;
    probeNodeNames.add(node.name);
    probeTargets.push(node);
  }

  let plan: ProbePlan | null = null;
  let workDir: string | null = null;
  let handle: ProbeProcessHandle | null = null;
  let started: Promise<ProbeProcessHandle> | null = null;
  let closed = false;
  let cleaned = false;

  async function cleanup(): Promise<void> {
    if (cleaned) return;
    cleaned = true;
    if (handle) {
      const current = handle;
      handle = null;
      await current.stop().catch(() => {});
    }
    if (workDir) {
      const dir = workDir;
      workDir = null;
      await fileSystem.removeDir(dir).catch(() => {});
    }
  }

  async function start(): Promise<ProbeProcessHandle> {
    const dir = await fileSystem.createTempDir(TEMP_DIR_PREFIX);
    workDir = dir;
    const ports: number[] = [];
    for (let index = 0; index < probeTargets.length; index += 1) {
      ports.push(await allocatePort());
    }
    const builtPlan = buildProbePlan(probeTargets, options.chainNodes, options.dialerProxyGroups, ports);
    plan = builtPlan;
    const configPath = path.join(dir, "config.yaml");
    try {
      await fileSystem.writeFile(configPath, builtPlan.config);
    } catch (error) {
      await cleanup();
      throw new Error(`无法写入探测配置：${describeError(error)}`);
    }

    let startedHandle: ProbeProcessHandle;
    try {
      startedHandle = await runner.start({
        binaryPath: options.binaryPath,
        workDir: dir,
        configPath,
      });
    } catch (error) {
      await cleanup();
      throw new Error(
        `Mihomo 可执行文件无法启动（${options.binaryPath}）：${describeError(error)}`
      );
    }
    handle = startedHandle;

    const startup = new AbortController();
    const ready = Promise.all([...builtPlan.listeners.values()].map(async (listener) => {
      await waitForListener(listener.port, startupTimeoutMs, startup.signal);
    })).then(() => null, (error: unknown) => {
      throw new Error(`Mihomo 探测入站未就绪：${describeError(error)}`);
    });
    try {
      const exit = await Promise.race([startedHandle.exited, ready]);
      if (exit) throw new Error(describeProcessExit(exit));
      return startedHandle;
    } catch (error) {
      await cleanup();
      throw error;
    } finally {
      startup.abort();
    }
  }

  async function ensureStarted(): Promise<ProbeProcessHandle> {
    if (closed) throw new Error("出口探测器已关闭");
    if (!started) started = start();
    return await started;
  }

  const probe: EgressProbe = async (request) => {
    if (closed) throw new Error("出口探测器已关闭");
    if (!probeNodeNames.has(request.node.name)) {
      throw new Error(`节点「${request.node.name}」不在本次探测配置中`);
    }
    if (unsupportedNodeNames.has(request.node.name)) {
      throw new Error(`节点「${request.node.name}」的类型或参数无法由 Mihomo 拨号，跳过探测`);
    }
    const currentHandle = await ensureStarted();
    const listener = plan?.listeners.get(request.node.name);
    if (!listener) throw new Error(`节点「${request.node.name}」没有可用的独立入站`);

    const exit = await Promise.race([currentHandle.exited, Promise.resolve(null)]);
    if (exit) throw new Error(describeProcessExit(exit));

    const url = endpoints[request.family];
    const client = options.http ?? defaultHttpClient();
    let body: string;
    try {
      body = await withTimeout(
        client.getText({
          url,
          proxyUrl: `http://127.0.0.1:${listener.port}`,
          timeoutMs: request.timeoutMs,
        }),
        request.timeoutMs,
        `出口 IP 探测`
      );
    } catch (error) {
      throw new Error(`经节点「${request.node.name}」查询出口 IP 失败：${describeError(error)}`);
    }

    const ip = extractIpAddress(body, request.family);
    if (!ip) {
      throw new Error(
        `无法从探测响应中解析出 ${request.family === "ipv4" ? "IPv4" : "IPv6"} 地址：${body.slice(0, 120)}`
      );
    }
    const country = options.lookupCountry
      ? normalizeCountryCode(await options.lookupCountry(ip).catch(() => null))
      : null;
    return { ip, country, family: request.family };
  };

  return {
    probe,
    async close() {
      if (closed) return;
      closed = true;
      if (started) await started.catch(() => null);
      await cleanup();
    },
  };
}
