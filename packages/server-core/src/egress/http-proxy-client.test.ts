import { describe, expect, it } from "vitest";
import { decodeHttpResponse, normalizeProxyUrl } from "./http-proxy-client";

describe("decodeHttpResponse", () => {
  it("按 content-length 读取响应体", () => {
    const raw = Buffer.from("HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: 12\r\n\r\n203.0.113.7\n");
    expect(decodeHttpResponse(raw)).toEqual({ status: 200, body: "203.0.113.7\n" });
  });

  it("解码 chunked 响应体", () => {
    const raw = Buffer.from(
      "HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n6\r\n203.0.\r\n4\r\n113.\r\n2\r\n7\n\r\n0\r\n\r\n"
    );
    expect(decodeHttpResponse(raw).body).toBe("203.0.113.7\n");
  });

  it("没有长度信息时读到连接结束", () => {
    const raw = Buffer.from("HTTP/1.0 200 OK\r\n\r\n2001:db8::1\n");
    expect(decodeHttpResponse(raw)).toEqual({ status: 200, body: "2001:db8::1\n" });
  });
});

describe("normalizeProxyUrl", () => {
  it("把 http 代理地址解析为 host 和 port", () => {
    expect(normalizeProxyUrl("http://127.0.0.1:20001")).toEqual({ host: "127.0.0.1", port: 20001 });
  });

  it("拒绝缺少端口的地址", () => {
    expect(() => normalizeProxyUrl("http://127.0.0.1")).toThrow(/代理地址/);
  });
});
