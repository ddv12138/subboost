"use client";

import * as React from "react";
import type { ParsedNode } from "@subboost/core/types/node";
import type { DialerProxyGroup } from "@subboost/core/types/template-config";
import type { SubscriptionSource } from "@subboost/ui/store/config-store";
import {
  selectEgressProbeTargets,
  type EgressProbeSkip,
  type NodeEgressProbeResult,
} from "@subboost/ui/store/config-store/egress";
import { requestEgressProbe } from "./egress-probe-client";
import { runEgressProbe, type EgressProbeTransport } from "./egress-probe-runner";

export interface EgressProbeState {
  running: boolean;
  runningNames: string[];
  progress: { done: number; total: number } | null;
  lastRunAt: number | null;
  error: string | null;
}

export interface EgressProbeController extends EgressProbeState {
  skipped: EgressProbeSkip[];
  probeableCount: number;
  recheckAll: () => Promise<void>;
  recheckNode: (node: ParsedNode) => Promise<void>;
}

const IDLE_STATE: EgressProbeState = {
  running: false,
  runningNames: [],
  progress: null,
  lastRunAt: null,
  error: null,
};

/**
 * 节点管理里的手动出口检测状态。
 *
 * 同一时间只运行一次检测；检测过程中结果按批次写回编辑器，界面其余部分保持可编辑。
 */
export function useEgressProbe(options: {
  nodes: ParsedNode[];
  sources: SubscriptionSource[];
  dialerProxyGroups?: DialerProxyGroup[];
  applyResults: (results: NodeEgressProbeResult[]) => void;
  /** 测试或替换实现时注入；默认调用管理员探测接口。 */
  transport?: EgressProbeTransport;
}): EgressProbeController {
  const { nodes, sources, dialerProxyGroups, applyResults, transport } = options;
  const [state, setState] = React.useState<EgressProbeState>(IDLE_STATE);
  const runningRef = React.useRef(false);

  const targets = React.useMemo(() => selectEgressProbeTargets(nodes, sources), [nodes, sources]);

  const run = React.useCallback(
    async (targetNames?: string[]) => {
      if (runningRef.current) return;
      const requested = targetNames
        ? targets.probeable.filter((node) => targetNames.includes(node.name))
        : targets.probeable;
      if (requested.length === 0) return;

      const names = requested.map((node) => node.name);
      runningRef.current = true;
      setState({ running: true, runningNames: names, progress: { done: 0, total: names.length }, lastRunAt: null, error: null });

      try {
        const summary = await runEgressProbe({
          nodes,
          sources,
          dialerProxyGroups: dialerProxyGroups ?? [],
          transport: transport ?? requestEgressProbe,
          applyResults,
          targetNames: names,
          onProgress: (progress) => {
            setState({ running: true, runningNames: names, progress, lastRunAt: null, error: null });
          },
        });
        setState({
          running: false,
          runningNames: [],
          progress: null,
          lastRunAt: Date.now(),
          error: summary.error,
        });
      } finally {
        runningRef.current = false;
      }
    },
    [applyResults, dialerProxyGroups, nodes, sources, targets, transport]
  );

  return {
    ...state,
    skipped: targets.skipped,
    probeableCount: targets.probeable.length,
    recheckAll: React.useCallback(() => run(), [run]),
    recheckNode: React.useCallback((node: ParsedNode) => run([node.name]), [run]),
  };
}
