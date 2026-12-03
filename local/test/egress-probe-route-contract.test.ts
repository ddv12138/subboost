import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentAdmin } from "@local/lib/auth";
import { probeNodeEgress } from "@subboost/server-core/egress";
import { POST } from "../app/api/egress-probe/route";

vi.mock("@local/lib/auth", () => ({ getCurrentAdmin: vi.fn() }));
vi.mock("@subboost/server-core/egress", () => ({ probeNodeEgress: vi.fn() }));

function request(body: unknown) {
  return new Request("http://local.test/api/egress-probe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const tokyo = {
  name: "落地-东京",
  type: "trojan",
  server: "jp.example.com",
  port: 443,
  password: "secret",
};
const hongkong = {
  name: "入口-香港",
  type: "ss",
  server: "hk.example.com",
  port: 8388,
  cipher: "aes-128-gcm",
  password: "relay-secret",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentAdmin).mockResolvedValue({ id: "admin-1", username: "root" });
  vi.mocked(probeNodeEgress).mockResolvedValue({
    results: [
      {
        name: tokyo.name,
        ip: "203.0.113.7",
        country: "jp",
        family: "ipv4",
        status: "ok",
        checkedAt: 1000,
        attemptedAt: 1000,
        error: null,
        identityKey: "identity-of-tokyo",
      },
    ],
  });
});

describe("POST /api/egress-probe", () => {
  it("未登录时返回 401 且不启动探测", async () => {
    vi.mocked(getCurrentAdmin).mockResolvedValue(null);

    const response = await POST(request({ nodes: [tokyo] }));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: "UNAUTHORIZED" });
    expect(probeNodeEgress).not.toHaveBeenCalled();
  });

  it("请求体不是合法 JSON 时返回 400", async () => {
    const response = await POST(request("{not json"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: "BAD_REQUEST" });
    expect(probeNodeEgress).not.toHaveBeenCalled();
  });

  it("nodes 不是数组时返回 400", async () => {
    const response = await POST(request({ nodes: "all" }));

    expect(response.status).toBe(400);
    expect(probeNodeEgress).not.toHaveBeenCalled();
  });

  it("没有可用节点时返回 400", async () => {
    const response = await POST(
      request({ nodes: [{ ...tokyo, _sourceIds: ["off"] }], sources: [{ id: "off", enabled: false }] })
    );

    expect(response.status).toBe(400);
    expect(probeNodeEgress).not.toHaveBeenCalled();
  });

  it("dialerProxyGroups 结构非法时返回 400", async () => {
    const notArray = await POST(request({ nodes: [tokyo], dialerProxyGroups: {} }));
    expect(notArray.status).toBe(400);

    const withoutName = await POST(request({ nodes: [tokyo], dialerProxyGroups: [{ relayNodes: [hongkong.name] }] }));
    expect(withoutName.status).toBe(400);
    expect(probeNodeEgress).not.toHaveBeenCalled();
  });

  it("返回每个节点的出口 IP、国家、地址族与状态", async () => {
    const response = await POST(request({ nodes: [tokyo] }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      results: [
        {
          name: tokyo.name,
          ip: "203.0.113.7",
          country: "jp",
          family: "ipv4",
          status: "ok",
          checkedAt: 1000,
          attemptedAt: 1000,
          error: null,
          identityKey: "identity-of-tokyo",
        },
      ],
    });
  });

  it("把节点、中转组与探测参数交给探测入口", async () => {
    const dialerProxyGroups = [
      { name: "香港中转", relayNodes: [hongkong.name], targetNodes: [tokyo.name], type: "select" },
    ];

    const response = await POST(
      request({
        nodes: [tokyo, hongkong],
        dialerProxyGroups,
        force: true,
        timeoutMs: 1500,
        concurrency: 2,
      })
    );

    expect(response.status).toBe(200);
    expect(probeNodeEgress).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: [tokyo, hongkong],
        dialerProxyGroups: [expect.objectContaining({ name: "香港中转", relayNodes: [hongkong.name] })],
        force: true,
        config: expect.objectContaining({ timeoutMs: 1500, concurrency: 2 }),
      })
    );
  });

  it("把完整节点列表作为 chainNodes 交给探测入口，保证中转链路可用", async () => {
    const response = await POST(request({ nodes: [tokyo], chainNodes: [tokyo, hongkong] }));

    expect(response.status).toBe(200);
    expect(probeNodeEgress).toHaveBeenCalledWith(
      expect.objectContaining({ nodes: [tokyo], chainNodes: [tokyo, hongkong] })
    );
  });

  it("chainNodes 不是数组时返回 400", async () => {
    const response = await POST(request({ nodes: [tokyo], chainNodes: "all" }));

    expect(response.status).toBe(400);
    expect(probeNodeEgress).not.toHaveBeenCalled();
  });
});
