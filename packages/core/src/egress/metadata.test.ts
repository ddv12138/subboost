import { describe, expect, it } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import { generateClashYaml } from "@subboost/core/generator";
import { observeNodeEgress } from "./orchestrate";

const NOW = Date.UTC(2026, 0, 10, 12, 0, 0);

function ssNode(name: string): ParsedNode {
  return {
    name,
    type: "ss",
    server: "ss.example.com",
    port: 8388,
    cipher: "aes-128-gcm",
    password: "secret",
  } as ParsedNode;
}

describe("egress metadata", () => {
  it("stays in the node snapshot and never appears in generated YAML", async () => {
    const [observed] = await observeNodeEgress({
      nodes: [ssNode("Node")],
      probe: async () => ({ ip: "203.0.113.10", country: "jp" }),
      now: NOW,
    });

    const yaml = generateClashYaml({
      nodes: [observed],
      userConfig: { dnsYaml: "" },
    });

    expect(yaml).toContain('name: "Node"');
    for (const field of ["egress", "identityKey", "checkedAt", "attemptedAt", "country", "203.0.113.10"]) {
      expect(yaml).not.toContain(field);
    }
  });
});
