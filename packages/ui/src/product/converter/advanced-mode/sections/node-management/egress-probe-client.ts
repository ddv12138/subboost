/**
 * 管理员出口探测接口的浏览器端封装。
 */

import { readApiErrorMessage } from "@subboost/ui/lib/utils";
import type { NodeEgressProbeResult } from "@subboost/ui/store/config-store/egress";
import type { EgressProbeRequestPayload } from "./egress-probe-runner";

function normalizeResults(raw: unknown): NodeEgressProbeResult[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is NodeEgressProbeResult => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const record = item as Record<string, unknown>;
    return typeof record.name === "string" && Boolean(record.name.trim());
  });
}

export async function requestEgressProbe(
  payload: EgressProbeRequestPayload
): Promise<NodeEgressProbeResult[]> {
  const response = await fetch("/api/egress-probe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "出口检测失败"));
  }

  const data = (await response.json()) as { results?: unknown };
  return normalizeResults(data?.results);
}
