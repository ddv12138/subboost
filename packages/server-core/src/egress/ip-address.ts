import { isIP } from "node:net";
import type { EgressAddressFamily } from "@subboost/core/types/node";

const WHITESPACE = /[\s,;"'{}[\]]+/;

/**
 * 从公网 IP 查询响应中取出第一个指定地址族的地址。
 *
 * 支持纯文本（每行一个地址）与 JSON（例如 `{"origin": "1.2.3.4, 5.6.7.8"}`）
 * 两种常见格式；地址族不匹配或内容无法解析时返回 null。
 */
export function extractIpAddress(body: string, family: EgressAddressFamily): string | null {
  if (typeof body !== "string" || !body.trim()) return null;
  const expectedVersion = family === "ipv4" ? 4 : 6;
  for (const token of body.split(WHITESPACE)) {
    const candidate = token.trim();
    if (!candidate) continue;
    if (isIP(candidate) === expectedVersion) return candidate;
  }
  return null;
}
