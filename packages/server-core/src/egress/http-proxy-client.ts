/**
 * 经 Mihomo 入站访问 HTTPS 公网 IP 查询地址的最小 HTTP 客户端。
 *
 * 使用 HTTP CONNECT 隧道，不引入额外依赖：先与本地入站建立隧道，
 * 再在隧道上完成 TLS 握手并读取完整的 HTTP 响应。
 */

import http from "node:http";
import tls from "node:tls";
import type { ProbeHttpClient, ProbeHttpRequest } from "./mihomo-probe";

export interface HttpProxyTarget {
  host: string;
  port: number;
}

const MAX_RESPONSE_BYTES = 64 * 1024;

export function normalizeProxyUrl(proxyUrl: string): HttpProxyTarget {
  let parsed: URL;
  try {
    parsed = new URL(proxyUrl);
  } catch {
    throw new Error(`代理地址无法解析：${proxyUrl}`);
  }
  const port = Number.parseInt(parsed.port, 10);
  if (!parsed.hostname || !Number.isFinite(port) || port <= 0) {
    throw new Error(`代理地址缺少主机或端口：${proxyUrl}`);
  }
  return { host: parsed.hostname, port };
}

function decodeChunked(buffer: Buffer): Buffer {
  const parts: Buffer[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf("\r\n", offset);
    if (lineEnd === -1) break;
    const size = Number.parseInt(buffer.subarray(offset, lineEnd).toString("ascii").split(";")[0].trim(), 16);
    if (!Number.isFinite(size)) break;
    const start = lineEnd + 2;
    if (size === 0) break;
    parts.push(buffer.subarray(start, start + size));
    offset = start + size + 2;
  }
  return Buffer.concat(parts);
}

/**
 * 解析完整的 HTTP 响应（含响应头），返回状态码与解码后的正文。
 */
export function decodeHttpResponse(raw: Buffer): { status: number; body: string } {
  const headerEnd = raw.indexOf("\r\n\r\n");
  if (headerEnd === -1) throw new Error("探测响应缺少 HTTP 响应头");
  const head = raw.subarray(0, headerEnd).toString("latin1");
  const bodyBuffer = raw.subarray(headerEnd + 4);
  const statusLine = head.split("\r\n")[0] ?? "";
  const status = Number.parseInt(statusLine.split(" ")[1] ?? "", 10);
  if (!Number.isFinite(status)) throw new Error(`探测响应状态行无法解析：${statusLine}`);

  const headers = new Map<string, string>();
  for (const line of head.split("\r\n").slice(1)) {
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    headers.set(line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim());
  }

  const body = headers.get("transfer-encoding")?.toLowerCase().includes("chunked")
    ? decodeChunked(bodyBuffer)
    : bodyBuffer;
  return { status, body: body.toString("utf8") };
}

function openTunnel(proxy: HttpProxyTarget, target: URL, timeoutMs: number): Promise<import("node:net").Socket> {
  return new Promise((resolve, reject) => {
    const authority = `${target.hostname}:${target.port || 443}`;
    const request = http.request({
      host: proxy.host,
      port: proxy.port,
      method: "CONNECT",
      path: authority,
      headers: { host: authority },
      timeout: timeoutMs,
    });
    request.once("connect", (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`代理隧道建立失败：HTTP ${response.statusCode ?? 0}`));
        return;
      }
      resolve(socket);
    });
    request.once("timeout", () => {
      request.destroy(new Error("代理隧道建立超时"));
    });
    request.once("error", reject);
    request.end();
  });
}

function readResponse(stream: NodeJS.ReadableStream, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => {
      reject(new Error("读取探测响应超时"));
    }, timeoutMs);
    const finish = (error?: Error) => {
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(Buffer.concat(chunks));
    };
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) {
        (stream as { destroy?: () => void }).destroy?.();
        finish(new Error("探测响应体过大"));
        return;
      }
      chunks.push(chunk);
    });
    stream.once("end", () => finish());
    stream.once("close", () => finish());
    stream.once("error", (error) => finish(error as Error));
  });
}

async function getText(request: ProbeHttpRequest): Promise<string> {
  const target = new URL(request.url);
  const proxy = normalizeProxyUrl(request.proxyUrl);
  const socket = await openTunnel(proxy, target, request.timeoutMs);
  try {
    const secure = target.protocol !== "http:";
    const stream = secure
      ? tls.connect({ socket, servername: target.hostname })
      : socket;
    await new Promise<void>((resolve, reject) => {
      if (!secure) return resolve();
      const activeStream = stream as tls.TLSSocket;
      activeStream.once("secureConnect", () => resolve());
      activeStream.once("error", reject);
    });

    const pathWithQuery = `${target.pathname || "/"}${target.search}`;
    stream.write(
      [
        `GET ${pathWithQuery} HTTP/1.1`,
        `Host: ${target.host}`,
        "User-Agent: SubBoost-Egress-Probe",
        "Accept: */*",
        "Connection: close",
        "",
        "",
      ].join("\r\n")
    );

    const raw = await readResponse(stream, request.timeoutMs);
    if (secure) (stream as tls.TLSSocket).end();
    const response = decodeHttpResponse(raw);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`探测地址返回 HTTP ${response.status}`);
    }
    return response.body;
  } finally {
    socket.destroy();
  }
}

/** 默认的 HTTP 客户端实现：经本地入站 CONNECT 隧道访问 HTTPS 地址。 */
export function createHttpProxyClient(): ProbeHttpClient {
  return { getText };
}

export const defaultHttpClient = createHttpProxyClient;
