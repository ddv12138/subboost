import { afterEach, describe, expect, it, vi } from "vitest";
import { requestEgressProbe } from "./egress-probe-client";
import type { EgressProbeRequestPayload } from "./egress-probe-runner";

const payload: EgressProbeRequestPayload = {
  nodes: [
    { name: "东京落地", type: "trojan", server: "example.com", port: 443, password: "secret" },
  ],
  sources: [{ id: "airport", enabled: true }],
  dialerProxyGroups: [],
  force: true,
};

afterEach(() => vi.unstubAllGlobals());

describe("requestEgressProbe", () => {
  it("posts the nodes and metadata to the admin probe endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ results: [{ name: "东京落地", ip: "203.0.113.7", status: "ok" }] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestEgressProbe(payload)).resolves.toEqual([
      { name: "东京落地", ip: "203.0.113.7", status: "ok" },
    ]);
    expect(fetchMock).toHaveBeenCalledWith("/api/egress-probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  });

  it("drops entries without a node name", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ results: [{ name: "东京落地", status: "ok" }, { status: "ok" }, null] }),
      })
    );

    await expect(requestEgressProbe(payload)).resolves.toEqual([{ name: "东京落地", status: "ok" }]);
  });

  it("returns an empty list when the response has no results", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));

    await expect(requestEgressProbe(payload)).resolves.toEqual([]);
  });

  it("surfaces the api error message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: "No active valid nodes provided." }),
      })
    );

    await expect(requestEgressProbe(payload)).rejects.toThrow("No active valid nodes provided.");
  });
});
