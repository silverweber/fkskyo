import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, FlaskConical, Plus, RotateCcw, Route } from 'lucide-react';
import type { EntityKind, ScenarioPreset, TemporalEdge, TemporalNode } from '../data/fkskyoScenarios';
import {
  compileAgentContext,
  ingestFactEpisode,
  type CompiledContextResult,
  type EvaluatedEdge,
  type IngestEpisodeInput,
} from '../lib/fkskyoEngine';
import type {
  CausalProofPath,
  CounterfactualDiffResult,
  MinimalCausalWitnessResult,
  RelateActiveSubgraph,
  RelateSyncSummary,
} from '../lib/relateWasm';

interface CompilerWorkbenchProps {
  scenarios: ScenarioPreset[];
  activeScenarioId: string;
  onSwitchScenario: (id: string) => void;
  nodes: TemporalNode[];
  edges: TemporalEdge[];
  fallbackSeedIds: string[];
  taskQuery: string;
  onTaskQueryChange: (q: string) => void;
  validAsOf: string;
  knownAsOf: string;
  availableDates: string[];
  onValidAsOfChange: (date: string) => void;
  onKnownAsOfChange: (date: string) => void;
  onTriggerRetroactiveAudit: () => void;
  tokenBudget: number;
  onTokenBudgetChange: (budget: number) => void;
  compiled: CompiledContextResult;
  relateSync: RelateSyncSummary | null;
  relateActiveSubgraph: RelateActiveSubgraph | null;
  causalPath: CausalProofPath | null;
  minimalWitness: MinimalCausalWitnessResult | null;
  counterfactualDiff: CounterfactualDiffResult | null;
  onResetWorkspace: () => void;
  onOpenIngest: () => void;
  onOpenCompare: () => void;
  onCommitWhatIf: (input: IngestEpisodeInput) => { ok: boolean; supersededCount?: number; error?: string };
}

const KIND_STYLE: Record<EntityKind, { stroke: string; fill: string; code: string }> = {
  Agent: { stroke: '#1D3B8B', fill: '#1D3B8B', code: 'AG' },
  Service: { stroke: '#0F766E', fill: '#0F766E', code: 'SV' },
  Decision: { stroke: '#4338CA', fill: '#4338CA', code: 'DC' },
  Incident: { stroke: '#B91C1C', fill: '#B91C1C', code: 'IN' },
  Policy: { stroke: '#B45309', fill: '#B45309', code: 'PL' },
  Artifact: { stroke: '#334155', fill: '#334155', code: 'AR' },
};

function computeEdgeGeometry(
  src: { x: number; y: number },
  tgt: { x: number; y: number },
  srcRadius: number,
  tgtRadius: number,
  curveOffset = 0,
) {
  const dx = tgt.x - src.x;
  const dy = tgt.y - src.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;

  const startX = src.x + ux * (srcRadius + 3);
  const startY = src.y + uy * (srcRadius + 3);
  const endX = tgt.x - ux * (tgtRadius + 9);
  const endY = tgt.y - uy * (tgtRadius + 9);

  const px = -uy;
  const py = ux;
  const ctrlX = (startX + endX) / 2 + px * curveOffset;
  const ctrlY = (startY + endY) / 2 + py * curveOffset;

  const labelX = 0.25 * startX + 0.5 * ctrlX + 0.25 * endX;
  const labelY = 0.25 * startY + 0.5 * ctrlY + 0.25 * endY;

  const pathD =
    curveOffset !== 0
      ? `M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`
      : `M ${startX.toFixed(1)} ${startY.toFixed(1)} L ${endX.toFixed(1)} ${endY.toFixed(1)}`;

  return { pathD, labelX, labelY };
}

export function CompilerWorkbench({
  scenarios,
  activeScenarioId,
  onSwitchScenario,
  nodes,
  edges,
  fallbackSeedIds,
  taskQuery,
  onTaskQueryChange,
  validAsOf,
  knownAsOf,
  availableDates,
  onValidAsOfChange,
  onKnownAsOfChange,
  onTriggerRetroactiveAudit,
  tokenBudget,
  onTokenBudgetChange,
  compiled,
  relateSync,
  relateActiveSubgraph,
  causalPath,
  minimalWitness,
  counterfactualDiff,
  onResetWorkspace,
  onOpenIngest,
  onOpenCompare,
  onCommitWhatIf,
}: CompilerWorkbenchProps) {
  const [inspector, setInspector] = useState<{ kind: 'node' | 'edge'; id: string }>({
    kind: 'node',
    id: nodes[0]?.id ?? '',
  });
  const [highlightShortestPath, setHighlightShortestPath] = useState(false);
  const [copiedToon, setCopiedToon] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [payloadFormat, setPayloadFormat] = useState<'toon' | 'json'>('toon');
  const [showGuide, setShowGuide] = useState(true);
  const [whatIfOpen, setWhatIfOpen] = useState(false);
  const [whatIfTarget, setWhatIfTarget] = useState('');
  const [whatIfBanner, setWhatIfBanner] = useState<string | null>(null);

  useEffect(() => {
    if (inspector.kind === 'node' && !nodes.some((n) => n.id === inspector.id)) {
      setInspector({ kind: 'node', id: nodes[0]?.id ?? '' });
    }
    if (inspector.kind === 'edge' && !compiled.evaluatedEdges.some((e) => e.id === inspector.id)) {
      setInspector({ kind: 'node', id: nodes[0]?.id ?? '' });
    }
  }, [nodes, compiled.evaluatedEdges, inspector]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const rankedById = useMemo(
    () => new Map(compiled.rankedNodes.map((r) => [r.node.id, r])),
    [compiled.rankedNodes],
  );
  const packedEdgeIds = useMemo(
    () => new Set(compiled.packedFacts.map((f) => f.edge.id)),
    [compiled.packedFacts],
  );
  const causalPathEdgeIds = useMemo(
    () => new Set(highlightShortestPath && causalPath ? causalPath.edgeIds : []),
    [highlightShortestPath, causalPath],
  );

  // For large enterprise graphs (>14 nodes), focus the SVG viewport on the top-11 PPR + causal/superseded
  // neighborhood with clean collision-free tiered layout while Relate WASM holds the entire graph.
  const isLargeGraph = nodes.length > 14;
  const { visibleNodes, visibleEdges, visibleNodeById } = useMemo(() => {
    if (!isLargeGraph) {
      return { visibleNodes: nodes, visibleEdges: compiled.evaluatedEdges, visibleNodeById: nodeById };
    }

    const focusIds = new Set<string>();
    for (const r of compiled.rankedNodes.slice(0, 9)) {
      focusIds.add(r.node.id);
    }
    if (causalPath) {
      for (const id of causalPath.nodeIds) focusIds.add(id);
    }
    // Include superseded neighbors of top seeds so bi-temporal filtering stays visually obvious
    const topSeedIds = new Set(compiled.rankedNodes.filter((r) => r.isSeed).map((r) => r.node.id));
    for (const e of compiled.evaluatedEdges) {
      if (e.temporalState === 'superseded' && (topSeedIds.has(e.source) || focusIds.has(e.source))) {
        focusIds.add(e.target);
        if (focusIds.size >= 11) break;
      }
    }

    const picked = nodes.filter((n) => focusIds.has(n.id)).slice(0, 11);
    const pickedIds = new Set(picked.map((n) => n.id));

    // Group into 4 clean left-to-right tiers by hop distance (0-hop, 1-hop, 2-hop, 3+/superseded)
    const tiers: TemporalNode[][] = [[], [], [], []];
    for (const n of picked) {
      const hop = rankedById.get(n.id)?.hopDistance ?? 99;
      if (hop === 0) tiers[0].push(n);
      else if (hop === 1) tiers[1].push(n);
      else if (hop === 2) tiers[2].push(n);
      else tiers[3].push(n);
    }
    const tierXs = [108, 305, 520, 715];
    const laidOut: TemporalNode[] = [];
    tiers.forEach((group, ti) => {
      const count = group.length;
      group.forEach((n, idx) => {
        const y = count === 1 ? 215 : Math.round(78 + (idx * 285) / Math.max(1, count - 1));
        laidOut.push({ ...n, x: tierXs[ti], y });
      });
    });

    const vMap = new Map(laidOut.map((n) => [n.id, n]));
    const vEdges = compiled.evaluatedEdges
      .filter((e) => pickedIds.has(e.source) && pickedIds.has(e.target))
      .map((e, idx) => ({
        ...e,
        curveOffset: e.temporalState === 'superseded' ? -28 : idx % 2 === 0 ? 12 : -12,
      }));

    return { visibleNodes: laidOut, visibleEdges: vEdges, visibleNodeById: vMap };
  }, [isLargeGraph, nodes, compiled.rankedNodes, compiled.evaluatedEdges, causalPath, nodeById, rankedById]);

  const selectedNode =
    inspector.kind === 'node' ? nodeById.get(inspector.id) ?? visibleNodes[0] ?? nodes[0] : undefined;
  const selectedEdge: EvaluatedEdge | undefined =
    inspector.kind === 'edge'
      ? compiled.evaluatedEdges.find((e) => e.id === inspector.id)
      : undefined;

  useEffect(() => {
    setWhatIfOpen(false);
    setWhatIfBanner(null);
    if (selectedEdge) {
      const targetName = nodeById.get(selectedEdge.target)?.name ?? 'Target';
      setWhatIfTarget(`${targetName}_NextGen`);
    }
  }, [selectedEdge?.id, nodeById]);

  const whatIfPreview = useMemo(() => {
    if (!whatIfOpen || !selectedEdge || selectedEdge.temporalState !== 'active') return null;
    const trimmed = whatIfTarget.trim();
    if (!trimmed) return null;
    const targetNode = nodeById.get(selectedEdge.target);
    const simResult = ingestFactEpisode(nodes, edges, {
      sourceId: selectedEdge.source,
      predicate: selectedEdge.predicate,
      targetName: trimmed,
      targetKind: targetNode?.label ?? 'Policy',
      validFrom: validAsOf,
      ingestedAt: knownAsOf,
      author: 'WhatIfSimulator',
      evidence: `Hypothetical rollback-safe supersession replacing ${targetNode?.name ?? selectedEdge.target} with ${trimmed}.`,
    });
    if (!simResult.ok) return null;
    const simCompiled = compileAgentContext({
      nodes: simResult.nodes,
      edges: simResult.edges,
      taskQuery,
      fallbackSeedIds,
      validAsOf,
      knownAsOf,
      tokenBudget,
    });
    return {
      supersededCount: simResult.supersededEdgeIds.length,
      beforeTokens: compiled.toonTokens,
      afterTokens: simCompiled.toonTokens,
      tokenDelta: simCompiled.toonTokens - compiled.toonTokens,
      beforeBlocked: compiled.staleFactsBlocked,
      afterBlocked: simCompiled.staleFactsBlocked,
      targetKind: (targetNode?.label ?? 'Policy') as EntityKind,
      sourceName: nodeById.get(selectedEdge.source)?.name ?? selectedEdge.source,
      oldTargetName: targetNode?.name ?? selectedEdge.target,
      newTargetName: trimmed,
    };
  }, [
    whatIfOpen,
    selectedEdge,
    whatIfTarget,
    nodeById,
    nodes,
    edges,
    validAsOf,
    knownAsOf,
    taskQuery,
    fallbackSeedIds,
    tokenBudget,
    compiled.toonTokens,
    compiled.staleFactsBlocked,
  ]);

  const [acidLoading, setAcidLoading] = useState(false);
  const [acidReceipt, setAcidReceipt] = useState<{
    rolledBackCleanly: boolean;
    beforeEdgeCount: number;
    inTxEdgeCount: number;
    afterRollbackEdgeCount: number;
    elapsedMs: number;
    downstreamCount: number;
    error?: string;
  } | null>(null);

  useEffect(() => {
    setAcidReceipt(null);
  }, [selectedEdge?.id, whatIfTarget, whatIfOpen]);

  const handleVerifyNativeAcidRollback = async () => {
    if (!selectedEdge || !whatIfPreview) return;
    setAcidLoading(true);
    setAcidReceipt(null);
    try {
      const resp = await fetch('/api/what-if-acid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodes,
          edges,
          sourceId: selectedEdge.source,
          predicate: selectedEdge.predicate,
          targetName: whatIfPreview.newTargetName,
          targetKind: whatIfPreview.targetKind,
          validFrom: validAsOf,
          validAsOf,
          knownAsOf,
          causalSrcId: fallbackSeedIds[0],
          causalDstId: causalPath?.nodeIds[causalPath.nodeIds.length - 1] ?? selectedEdge.target,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setAcidReceipt({
          rolledBackCleanly: false,
          beforeEdgeCount: edges.length,
          inTxEdgeCount: edges.length,
          afterRollbackEdgeCount: edges.length,
          elapsedMs: 0,
          downstreamCount: 0,
          error: data?.error ?? `Failed (${resp.status})`,
        });
        return;
      }
      setAcidReceipt({
        rolledBackCleanly: Boolean(data.rolledBackCleanly),
        beforeEdgeCount: Number(data.beforeEdgeCount),
        inTxEdgeCount: Number(data.inTxEdgeCount),
        afterRollbackEdgeCount: Number(data.afterRollbackEdgeCount),
        elapsedMs: Number(data.elapsedMs),
        downstreamCount: Array.isArray(data.downstreamImpacted) ? data.downstreamImpacted.length : 0,
      });
    } catch (err) {
      setAcidReceipt({
        rolledBackCleanly: false,
        beforeEdgeCount: edges.length,
        inTxEdgeCount: edges.length,
        afterRollbackEdgeCount: edges.length,
        elapsedMs: 0,
        downstreamCount: 0,
        error: err instanceof Error ? err.message : 'Network error',
      });
    } finally {
      setAcidLoading(false);
    }
  };

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode) return [];
    return compiled.evaluatedEdges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id,
    );
  }, [compiled.evaluatedEdges, selectedNode]);

  const equivalentJsonPayload = useMemo(
    () =>
      JSON.stringify(
        {
          valid: validAsOf,
          known: knownAsOf,
          facts: compiled.packedFacts.map((f) => ({
            src: f.sourceName,
            rel: f.edge.predicate,
            dst: f.targetName,
            valid_from: f.edge.validFrom,
            evidence: f.edge.evidence,
          })),
        },
        null,
        2,
      ),
    [compiled.packedFacts, validAsOf, knownAsOf],
  );

  const displayedPayload = payloadFormat === 'toon' ? compiled.toonPayload : equivalentJsonPayload;

  const handleCopyToon = async () => {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(displayedPayload);
      }
    } catch {
      // Ignore clipboard permission errors
    }
    setCopiedToon(true);
    window.setTimeout(() => setCopiedToon(false), 1800);
  };

  const handleCopyAiPrompt = async () => {
    const readyPrompt = [
      `Use ONLY the verified, temporally valid facts below (valid_as_of=${validAsOf}, known_as_of=${knownAsOf}). Ignore any outdated assumptions not listed here.`,
      '',
      displayedPayload,
      '',
      `Question: ${taskQuery}`,
    ].join('\n');
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(readyPrompt);
      }
    } catch {
      // Ignore clipboard permission errors
    }
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const isRetroactiveMode = validAsOf !== knownAsOf;

  return (
    <div id="workspace-top" className="max-w-[1240px] mx-auto px-4 sm:px-6 py-5 sm:py-6">
      {/* Compact Editorial Command Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E2E4E9]">
        <div className="max-w-3xl">
          <p className="text-xs font-medium text-[#64748B] mb-1.5">
            Time-Travel Agent Memory · Running live on @relate/relate-wasm (Cypher 25) · No API key required
          </p>
          <h1
            className="font-display font-bold tracking-tight text-[#111827] leading-[1.12] mb-2"
            style={{ fontSize: 'clamp(1.5rem, 2.3vw, 2.05rem)', textWrap: 'balance' }}
          >
            Time-travel memory and causal proof for AI agents
          </h1>
          <p className="text-sm leading-relaxed text-[#475569]">
            Stops agents from hallucinating superseded decisions and audits what they believed before a postmortem
            landed—powered live by Relate WASM, <span className="font-mono text-xs text-[#111827]">SHORTEST 1</span>{' '}
            minimal witnesses, and compact TOON.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowGuide((prev) => !prev)}
            className="px-3 py-2 text-xs font-medium text-[#475569] hover:text-[#111827] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showGuide ? 'Hide guide' : 'Show guide'}
          </button>

          <button
            type="button"
            onClick={onOpenIngest}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#111827] bg-white border border-[#CBD5E1] hover:border-[#64748B] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Ingest / Git ADR</span>
          </button>

          <button
            type="button"
            onClick={onResetWorkspace}
            aria-label="Reset workspace to default scenario"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-[#475569] bg-white border border-[#E2E4E9] hover:text-[#111827] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Interactive 30-Second Walkthrough Strip */}
      {showGuide && (
        <div
          data-testid="judge-walkthrough-strip"
          className="py-3 border-b border-[#E2E4E9] flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
        >
          <span className="font-medium text-[#475569] shrink-0">Quick walkthrough:</span>
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <button
              type="button"
              onClick={onTriggerRetroactiveAudit}
              className={`px-2.5 py-1.5 rounded-md border text-left transition-colors whitespace-nowrap cursor-pointer ${
                isRetroactiveMode
                  ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D3B8B] font-medium'
                  : 'bg-white border-[#E2E4E9] text-[#334155] hover:border-[#94A3B8]'
              }`}
            >
              <span className="font-mono text-[#1D3B8B] font-semibold mr-1.5">01.</span>
              {isRetroactiveMode ? 'Exit Retroactive Audit' : 'Trigger Retroactive Audit Diff'}
            </button>
            <button
              type="button"
              onClick={() => {
                onSwitchScenario('real-git-history');
                setHighlightShortestPath(true);
              }}
              className={`px-2.5 py-1.5 rounded-md border text-left transition-colors whitespace-nowrap cursor-pointer ${
                activeScenarioId === 'real-git-history' && highlightShortestPath
                  ? 'bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E] font-medium'
                  : 'bg-white border-[#E2E4E9] text-[#334155] hover:border-[#94A3B8]'
              }`}
            >
              <span className="font-mono text-[#0F766E] font-semibold mr-1.5">02.</span>
              Explore Real Relate ADRs (github.com/relatedb/relate)
            </button>
            <button
              type="button"
              onClick={() => {
                onSwitchScenario('enterprise-mesh');
                setHighlightShortestPath(true);
              }}
              className={`px-2.5 py-1.5 rounded-md border text-left transition-colors whitespace-nowrap cursor-pointer ${
                activeScenarioId === 'enterprise-mesh' && highlightShortestPath
                  ? 'bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E] font-medium'
                  : 'bg-white border-[#E2E4E9] text-[#334155] hover:border-[#94A3B8]'
              }`}
            >
              <span className="font-mono text-[#0F766E] font-semibold mr-1.5">03.</span>
              60N Mesh &amp; Minimal Witness
            </button>
            <button
              type="button"
              onClick={onOpenCompare}
              className="px-2.5 py-1.5 rounded-md border border-[#E2E4E9] bg-white text-[#334155] hover:border-[#94A3B8] transition-colors whitespace-nowrap cursor-pointer"
            >
              <span className="font-mono text-[#1D3B8B] font-semibold mr-1.5">04.</span>
              Compare vs. Flat RAG
            </button>
          </div>
        </div>
      )}

      {/* Scenario Switcher + Query Input */}
      <div className="py-3.5 border-b border-[#E2E4E9] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Select multi-agent scenario"
          className="inline-flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-[#ECEEF2] rounded-lg border border-[#E2E4E9] self-start shrink-0"
        >
          {scenarios.map((sc) => {
            const isActive = sc.id === activeScenarioId;
            return (
              <button
                key={sc.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => onSwitchScenario(sc.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive ? 'bg-white text-[#111827] shadow-xs' : 'text-[#475569] hover:text-[#111827]'
                }`}
              >
                {sc.name}
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center gap-2">
          <label htmlFor="agent-task-input" className="text-xs font-medium text-[#475569] whitespace-nowrap shrink-0">
            Agent task
          </label>
          <input
            id="agent-task-input"
            type="text"
            value={taskQuery}
            onChange={(e) => onTaskQueryChange(e.target.value)}
            className="flex-1 min-w-0 px-3 py-1.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
          />
        </div>
      </div>

      {/* 4-Column Tabular Metrics Strip */}
      <dl className="py-4 border-b border-[#E2E4E9] grid grid-cols-2 lg:grid-cols-4 gap-5">
        <div>
          <dt className="text-xs font-medium text-[#64748B] mb-0.5">Active Facts Packed</dt>
          <dd className="font-mono text-lg font-semibold text-[#111827] tabular-nums" data-testid="metric-packed">
            {compiled.packedFacts.length} / {compiled.activeEdgeCount}
          </dd>
          <dd className="text-xs text-[#475569] mt-0.5 tabular-nums">
            {compiled.droppedActiveCount === 0
              ? 'All active truths fit budget'
              : `${compiled.droppedActiveCount} lower-PPR trimmed by budget`}
          </dd>
        </div>

        <div>
          <dt className="text-xs font-medium text-[#64748B] mb-0.5">Bi-Temporal Filtering</dt>
          <dd className="font-mono text-lg font-semibold text-[#B45309] tabular-nums" data-testid="metric-stale">
            {compiled.staleFactsBlocked} superseded
          </dd>
          <dd className="text-xs text-[#475569] mt-0.5 tabular-nums">
            {compiled.unrecordedEdgeCount} unrecorded · {compiled.futureEdgeCount} future
          </dd>
        </div>

        <div>
          <dt className="text-xs font-medium text-[#64748B] mb-0.5">Multi-Hop Bridges Recovered</dt>
          <dd className="font-mono text-lg font-semibold text-[#0F766E] tabular-nums" data-testid="metric-bridges">
            +{compiled.multiHopBridgesRecovered} via PPR
          </dd>
          <dd className="text-xs text-[#475569] mt-0.5 tabular-nums">
            {causalPath
              ? `Cypher 25 SHORTEST 1 in ${causalPath.elapsedMs}ms`
              : '2+ hop causal links missed by Flat RAG'}
          </dd>
        </div>

        <div>
          <dt className="text-xs font-medium text-[#64748B] mb-0.5">Compiled TOON Budget</dt>
          <dd className="font-mono text-lg font-semibold text-[#1D3B8B] tabular-nums" data-testid="metric-tokens">
            {compiled.toonTokens} / {compiled.tokenBudget} tok
          </dd>
          <dd className="text-xs text-[#475569] mt-0.5 tabular-nums">
            {compiled.formatSavingsPercent}% smaller than JSON ({compiled.equivalentJsonTokens} tok)
          </dd>
        </div>
      </dl>

      {/* Bi-Temporal Counterfactual Truth-Flip Diff (computed live by 2 real Relate WASM queries) */}
      {counterfactualDiff && (
        <section
          data-testid="counterfactual-diff-panel"
          className="mt-6 bg-white border border-[#1D3B8B]/30 rounded-lg p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 mb-3 border-b border-[#E2E4E9]">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#111827]">
                Bi-Temporal Counterfactual Truth-Flip Diff (Relate WASM)
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Comparing what agents believed on <span className="font-mono">{counterfactualDiff.validAsOf}</span>{' '}
                (known <span className="font-mono">{counterfactualDiff.earlierKnown}</span>) vs. retroactive truth
                known <span className="font-mono">{counterfactualDiff.laterKnown}</span>
              </p>
            </div>
            <span className="font-mono text-[11px] text-[#1D3B8B] tabular-nums">
              {counterfactualDiff.downstreamRipple.length > 0 ? '4 Cypher 25 queries' : '2 Cypher 25 queries'} ·{' '}
              {counterfactualDiff.elapsedMs}ms
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <p className="font-mono text-[11px] font-semibold text-[#B45309] mb-1.5">
                RETRACTED — Believed then, disproved later ({counterfactualDiff.retracted.length})
              </p>
              {counterfactualDiff.retracted.length === 0 ? (
                <p className="text-[#64748B]">No facts retracted between these knowledge dates.</p>
              ) : (
                <ul className="space-y-1.5">
                  {counterfactualDiff.retracted.map((e) => (
                    <li key={e.id} className="p-2 rounded bg-[#FFFBEB] border border-[#FDE68A]">
                      <div className="font-mono font-semibold text-[#92400E]">
                        − {e.src} → {e.rel} → {e.dst}
                      </div>
                      <div className="text-[#78350F] mt-0.5">{e.evidence}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <p className="font-mono text-[11px] font-semibold text-[#0F766E] mb-1.5">
                DISCOVERED — True then, ingested later ({counterfactualDiff.discovered.length})
              </p>
              {counterfactualDiff.discovered.length === 0 ? (
                <p className="text-[#64748B]">No retroactive facts discovered between these dates.</p>
              ) : (
                <ul className="space-y-1.5">
                  {counterfactualDiff.discovered.map((e) => (
                    <li key={e.id} className="p-2 rounded bg-[#F0FDFA] border border-[#99F6E4]">
                      <div className="font-mono font-semibold text-[#115E59]">
                        + {e.src} → {e.rel} → {e.dst}
                      </div>
                      <div className="text-[#134E4A] mt-0.5">{e.evidence}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Cypher 25 Quantified Path Pattern Downstream Ripple & Repair Queue */}
          <div
            data-testid="downstream-ripple-queue"
            className="mt-4 pt-3.5 border-t border-[#E2E4E9]"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
              <h3 className="text-xs font-semibold text-[#111827]">
                Downstream Ripple &amp; Repair Queue ({counterfactualDiff.downstreamRipple.length} affected as of{' '}
                <span className="font-mono">{counterfactualDiff.laterKnown}</span>)
              </h3>
              <span className="text-[11px] text-[#64748B]">
                Traced via Cypher 25 QPP from flipped facts · Click any entity to inspect
              </span>
            </div>

            {counterfactualDiff.downstreamRipple.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                No downstream services, decisions, or runbooks were impacted by this truth flip.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E4E9] text-[11px] font-medium text-[#64748B]">
                      <th className="py-1.5 pr-3">Affected Entity</th>
                      <th className="py-1.5 px-2 text-right whitespace-nowrap">Depth</th>
                      <th className="py-1.5 px-3">Causal Ripple Path</th>
                      <th className="py-1.5 pl-3">Required Repair Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {counterfactualDiff.downstreamRipple.map((item) => (
                      <tr
                        key={item.nodeId}
                        className={`transition-colors ${
                          inspector.kind === 'node' && inspector.id === item.nodeId
                            ? 'bg-[#EFF6FF]/60'
                            : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <td className="py-2 pr-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setInspector({ kind: 'node', id: item.nodeId })}
                            className="font-medium text-[#111827] hover:text-[#1D3B8B] hover:underline cursor-pointer text-left"
                          >
                            {item.nodeName}
                          </button>
                          <span className="font-mono text-[10.5px] text-[#64748B] ml-1.5">
                            :{item.nodeLabel}
                          </span>
                        </td>
                        <td className="py-2 px-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                          <span
                            className={
                              item.causeType === 'retracted'
                                ? 'text-[#B45309] font-medium'
                                : 'text-[#0F766E] font-medium'
                            }
                          >
                            {item.hops}-hop · {item.causeType === 'retracted' ? 'retracted' : 'discovered'}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-[#334155]">
                          {item.viaPath.join(' → ')}
                        </td>
                        <td className="py-2 pl-3 text-[#334155]">{item.recommendedAction}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Main Two-Zone Compiler Stage */}
      <div className="pt-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 7 Cols: True Bi-Temporal Graph + Cypher 25 SHORTEST 1 Strip + Provenance Inspector */}
        <div className="lg:col-span-7 bg-white border border-[#E2E4E9] rounded-lg overflow-hidden">
          {/* Dual Bi-Temporal Clock Bar */}
          <div className="px-4 py-2.5 border-b border-[#E2E4E9] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-medium text-[#334155]">Valid:</span>
                <div role="group" aria-label="Select valid-as-of date" className="inline-flex flex-wrap items-center gap-1">
                  {availableDates.map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={validAsOf === d}
                      onClick={() => onValidAsOfChange(d)}
                      className={`px-2 py-1 font-mono text-[11px] rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        validAsOf === d
                          ? 'bg-[#1D3B8B] text-white border-[#1D3B8B]'
                          : 'bg-[#F8FAFC] text-[#334155] border-[#E2E4E9] hover:border-[#94A3B8]'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="knowledge-time-select" className="text-xs font-medium text-[#334155] whitespace-nowrap">
                  Known:
                </label>
                <select
                  id="knowledge-time-select"
                  value={knownAsOf}
                  onChange={(e) => onKnownAsOfChange(e.target.value)}
                  className="px-2 py-1 font-mono text-[11px] bg-[#F8FAFC] border border-[#CBD5E1] rounded text-[#111827] cursor-pointer"
                >
                  {availableDates.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={onTriggerRetroactiveAudit}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isRetroactiveMode
                      ? 'bg-[#EFF6FF] text-[#1D3B8B] border-[#93C5FD]'
                      : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#64748B]'
                  }`}
                >
                  {isRetroactiveMode ? 'Retroactive Active' : 'Retroactive Audit'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569]">
              <div>
                {relateSync?.ok ? (
                  <span className="font-mono text-[10.5px] text-[#0F766E] tabular-nums" data-testid="wasm-sync-meta">
                    Relate WASM: {relateSync.nodesCreated}N/{relateSync.relationshipsCreated}E
                    {relateActiveSubgraph
                      ? ` · ${relateActiveSubgraph.edgeIds.length} active (${relateActiveSubgraph.elapsedMs}ms)`
                      : ` (${relateSync.elapsedMs}ms)`}
                  </span>
                ) : (
                  <span className="font-mono text-[10.5px] text-[#64748B]">Syncing @relate/relate-wasm...</span>
                )}
              </div>

              <div className="flex items-center gap-2.5 whitespace-nowrap">
                <span className="font-medium text-[#1D3B8B]">Solid = Packed</span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[#64748B]">Thin = Trimmed</span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[#B45309]">× = Superseded</span>
              </div>
            </div>
          </div>

          {/* Cypher 25 SHORTEST 1 & Live Deletion-Minimal Witness Proof Bar */}
          {causalPath && (
            <div
              data-testid="shortest-path-bar"
              className="px-4 py-2 border-b border-[#E2E4E9] bg-[#F8FAFC] space-y-1 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 font-mono text-[#334155] truncate">
                  <Route className="w-3.5 h-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-[#0F766E] shrink-0">SHORTEST 1 ({causalPath.elapsedMs}ms):</span>
                  <span className="truncate">{causalPath.nodeNames.join(' → ')}</span>
                </div>
                <button
                  type="button"
                  aria-pressed={highlightShortestPath}
                  onClick={() => setHighlightShortestPath((prev) => !prev)}
                  className={`px-2 py-0.5 rounded border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    highlightShortestPath
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : 'bg-white text-[#334155] border-[#CBD5E1] hover:border-[#0F766E]'
                  }`}
                >
                  {highlightShortestPath ? 'Showing Causal Path' : 'Highlight Path'}
                </button>
              </div>
              {minimalWitness && minimalWitness.isDeletionMinimal && (
                <div
                  data-testid="minimal-witness-proof"
                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10.5px] text-[#475569] tabular-nums"
                >
                  <span className="font-semibold text-[#1D3B8B]">Deletion-Minimal Witness Verified:</span>
                  <span>
                    {minimalWitness.witnessEdgeIds.length}/{minimalWitness.totalGraphEdges} edges (−{minimalWitness.reductionRatioPct}%)
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {minimalWitness.candidateDagEdges} DAG → {minimalWitness.redundantEdgesPruned} pruned
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{minimalWitness.elapsedMs}ms</span>
                </div>
              )}
            </div>
          )}

          {/* Spacious 820x440 Collision-Free SVG Graph */}
          <div className="bg-[#FAFAF8] p-2 sm:p-3">
            {isLargeGraph && (
              <div
                data-testid="large-graph-lens-banner"
                className="mb-2 px-3 py-1.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#1D3B8B]"
              >
                <span>
                  <strong>Focused PPR Subgraph Lens:</strong> displaying top {visibleNodes.length} active/causal nodes
                  from full <strong>{nodes.length}N / {compiled.evaluatedEdges.length}E</strong> graph inside Relate WASM.
                </span>
                <span className="font-mono tabular-nums">Cypher 25 engine: {compiled.engineSource}</span>
              </div>
            )}
            <svg
              viewBox="0 0 820 440"
              role="img"
              aria-label={`Bi-temporal context graph evaluated at valid time ${validAsOf} and knowledge time ${knownAsOf}`}
              className="w-full h-auto block select-none"
              data-testid="fkskyo-graph"
            >
              <defs>
                <marker id="fk-arrow-active" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#1D3B8B" />
                </marker>
                <marker id="fk-arrow-causal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#0F766E" />
                </marker>
                <marker id="fk-arrow-trimmed" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
                </marker>
                <marker id="fk-arrow-stale" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#B45309" />
                </marker>
                <pattern id="fk-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r="0.8" fill="#CBD5E1" opacity="0.55" />
                </pattern>
              </defs>
              <rect width="820" height="440" fill="url(#fk-grid)" pointerEvents="none" />

              {/* Edges with Bezier curves & click-to-inspect */}
              {visibleEdges.map((edge) => {
                const src = visibleNodeById.get(edge.source);
                const tgt = visibleNodeById.get(edge.target);
                if (!src || !tgt) return null;

                const srcR = Math.min(24, 17 + Math.round((rankedById.get(src.id)?.pprScore ?? 0) * 28));
                const tgtR = Math.min(24, 17 + Math.round((rankedById.get(tgt.id)?.pprScore ?? 0) * 28));
                const geom = computeEdgeGeometry(src, tgt, srcR, tgtR, edge.curveOffset ?? 0);

                const isPacked = packedEdgeIds.has(edge.id);
                const isCausal = causalPathEdgeIds.has(edge.id);
                const isSuperseded = edge.temporalState === 'superseded';
                const isUnrecorded = edge.temporalState === 'unrecorded';
                const isFuture = edge.temporalState === 'future';
                const isSelectedEdge = inspector.kind === 'edge' && inspector.id === edge.id;

                const stroke = isCausal
                  ? '#0F766E'
                  : isSuperseded
                    ? '#B45309'
                    : isUnrecorded || isFuture
                      ? '#CBD5E1'
                      : isPacked
                        ? '#1D3B8B'
                        : '#64748B';

                const strokeWidth = isCausal
                  ? 3.4
                  : isSelectedEdge
                    ? 3.2
                    : isPacked
                      ? 2.2
                      : isSuperseded
                        ? 1.6
                        : 1.3;
                const dash = isSuperseded ? '5 4' : isUnrecorded || isFuture ? '2 4' : undefined;
                const marker = isCausal
                  ? 'url(#fk-arrow-causal)'
                  : isSuperseded
                    ? 'url(#fk-arrow-stale)'
                    : isPacked
                      ? 'url(#fk-arrow-active)'
                      : isUnrecorded || isFuture
                        ? undefined
                        : 'url(#fk-arrow-trimmed)';

                const compactLabel = isSuperseded
                  ? `× ${edge.predicate}`
                  : isUnrecorded
                    ? `? ${edge.predicate}`
                    : isFuture
                      ? `… ${edge.predicate}`
                      : edge.predicate;

                const pillW = compactLabel.length * 5.6 + 10;
                const edgeOpacity =
                  highlightShortestPath && causalPathEdgeIds.size > 0 && !isCausal
                    ? 0.28
                    : isUnrecorded || isFuture
                      ? 0.5
                      : isSuperseded
                        ? 0.85
                        : 1;

                return (
                  <g key={edge.id} opacity={edgeOpacity}>
                    <path
                      d={geom.pathD}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      onClick={() => setInspector({ kind: 'edge', id: edge.id })}
                      className="cursor-pointer"
                    />
                    <path
                      d={geom.pathD}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={strokeWidth}
                      strokeDasharray={dash}
                      markerEnd={marker}
                      pointerEvents="none"
                    />
                    <g
                      onClick={() => setInspector({ kind: 'edge', id: edge.id })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setInspector({ kind: 'edge', id: edge.id });
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      aria-label={`Inspect edge ${src.name} ${edge.predicate} ${tgt.name}, state ${edge.temporalState}`}
                      className="cursor-pointer focus:outline-none"
                    >
                      <rect
                        x={geom.labelX - pillW / 2}
                        y={geom.labelY - 8.5}
                        width={pillW}
                        height={16}
                        rx={3}
                        fill={
                          isSelectedEdge
                            ? '#111827'
                            : isCausal
                              ? '#0F766E'
                              : isSuperseded
                                ? '#FEF3C7'
                                : isPacked
                                  ? '#EFF6FF'
                                  : '#FAFAF8'
                        }
                        stroke={
                          isSelectedEdge
                            ? '#111827'
                            : isCausal
                              ? '#0F766E'
                              : isSuperseded
                                ? '#F59E0B'
                                : isPacked
                                  ? '#BFDBFE'
                                  : '#E2E8F0'
                        }
                      />
                      <text
                        x={geom.labelX}
                        y={geom.labelY + 2.5}
                        textAnchor="middle"
                        className="font-mono"
                        fontSize="8.2"
                        fontWeight={isPacked || isSuperseded || isSelectedEdge || isCausal ? 600 : 400}
                        fill={
                          isSelectedEdge || isCausal
                            ? '#FFFFFF'
                            : isSuperseded
                              ? '#92400E'
                              : isPacked
                                ? '#1D3B8B'
                                : '#64748B'
                        }
                        pointerEvents="none"
                      >
                        {compactLabel}
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* Nodes */}
              {visibleNodes.map((node) => {
                const style = KIND_STYLE[node.label];
                const ranked = rankedById.get(node.id);
                const pprPct = Math.round((ranked?.pprScore ?? 0) * 100);
                const isSelected = inspector.kind === 'node' && inspector.id === node.id;
                const isSeed = ranked?.isSeed ?? false;
                const isBridge = ranked?.isBridge ?? false;
                const radius = Math.min(24, 17 + Math.round((ranked?.pprScore ?? 0) * 28));

                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => setInspector({ kind: 'node', id: node.id })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setInspector({ kind: 'node', id: node.id });
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    aria-label={`Inspect ${node.label} ${node.name}, PPR ${pprPct}%`}
                    className="cursor-pointer focus:outline-none"
                  >
                    {(isSelected || isSeed || isBridge) && (
                      <circle
                        r={radius + 6}
                        fill="none"
                        stroke={isSelected ? '#111827' : isBridge ? '#0F766E' : '#1D3B8B'}
                        strokeWidth={isSelected ? 2.2 : 1.6}
                        strokeDasharray={isSelected ? undefined : '3 2'}
                      />
                    )}
                    <circle
                      r={radius}
                      fill={isSeed || isBridge ? style.fill : '#FFFFFF'}
                      stroke={style.stroke}
                      strokeWidth={2}
                    />
                    <text
                      y={3.5}
                      textAnchor="middle"
                      className="font-mono"
                      fontSize="9.5"
                      fontWeight="600"
                      fill={isSeed || isBridge ? '#FFFFFF' : style.stroke}
                    >
                      {style.code}
                    </text>
                    <text
                      y={radius + 14}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="600"
                      fill="#111827"
                      stroke="#FAFAF8"
                      strokeWidth="4"
                      paintOrder="stroke"
                      strokeLinejoin="round"
                    >
                      {node.name}
                    </text>
                    <text
                      y={radius + 26}
                      textAnchor="middle"
                      className="font-mono"
                      fontSize="9"
                      fill="#475569"
                      stroke="#FAFAF8"
                      strokeWidth="3.5"
                      paintOrder="stroke"
                      strokeLinejoin="round"
                    >
                      {isSeed ? `SEED · ${pprPct}%` : isBridge ? `BRIDGE · ${pprPct}%` : `:${node.label} · ${pprPct}%`}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Unified Node OR Edge Provenance Inspector */}
          <div className="px-4 py-3.5 border-t border-[#E2E4E9] bg-white" data-testid="graph-inspector">
            {selectedEdge ? (
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                  <div className="font-mono text-xs font-semibold text-[#111827]">
                    {nodeById.get(selectedEdge.source)?.name} → {selectedEdge.predicate} →{' '}
                    {nodeById.get(selectedEdge.target)?.name}
                  </div>
                  <span
                    className={`font-mono text-xs font-semibold ${
                      selectedEdge.temporalState === 'active'
                        ? 'text-[#1D3B8B]'
                        : selectedEdge.temporalState === 'superseded'
                          ? 'text-[#B45309]'
                          : 'text-[#64748B]'
                    }`}
                  >
                    [{selectedEdge.temporalState.toUpperCase()}]
                  </span>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed mb-2">{selectedEdge.evidence}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#64748B] tabular-nums">
                    <span>valid: {selectedEdge.validFrom} → {selectedEdge.validUntil ?? 'present'}</span>
                    <span>ingested: {selectedEdge.ingestedAt}</span>
                    <span>author: {selectedEdge.author}</span>
                    {selectedEdge.supersededBy && (
                      <span className="text-[#B45309]">superseded_by: {selectedEdge.supersededBy}</span>
                    )}
                  </div>
                  {selectedEdge.temporalState === 'active' && (
                    <button
                      type="button"
                      onClick={() => {
                        setWhatIfOpen((prev) => !prev);
                        setWhatIfBanner(null);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        whatIfOpen
                          ? 'bg-[#1D3B8B] text-white border-[#1D3B8B]'
                          : 'bg-[#F8FAFC] text-[#1D3B8B] border-[#93C5FD] hover:bg-[#EFF6FF]'
                      }`}
                    >
                      <FlaskConical className="w-3 h-3" aria-hidden="true" />
                      <span>{whatIfOpen ? 'Close What-If' : 'Simulate What-If Supersession'}</span>
                    </button>
                  )}
                </div>

                {whatIfBanner && (
                  <p role="status" className="mt-2 text-[11px] font-medium text-[#0F766E]">
                    {whatIfBanner}
                  </p>
                )}

                {whatIfOpen && selectedEdge.temporalState === 'active' && (
                  <div
                    data-testid="what-if-simulator-panel"
                    className="mt-3 p-3 rounded-md bg-[#F8FAFC] border border-[#93C5FD] space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[#1D3B8B]">
                        ROLLBACK-SAFE WHAT-IF SIMULATION · LIVE GRAPH UNTOUCHED
                      </span>
                      <span className="font-mono text-[10.5px] text-[#64748B]">
                        CLI/MCP: BEGIN → SIMULATE → ROLLBACK
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <label htmlFor="what-if-target-input" className="text-[11px] font-medium text-[#334155] whitespace-nowrap">
                        Hypothetical replacement:
                      </label>
                      <input
                        id="what-if-target-input"
                        type="text"
                        value={whatIfTarget}
                        onChange={(e) => setWhatIfTarget(e.target.value)}
                        className="flex-1 min-w-0 px-2.5 py-1 font-mono text-xs bg-white border border-[#CBD5E1] rounded text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                      />
                    </div>

                    {whatIfPreview && (
                      <div className="space-y-1.5 text-[11px]">
                        <div className="font-mono text-[#92400E]">
                          − Supersedes: {whatIfPreview.sourceName} → {selectedEdge.predicate} →{' '}
                          {whatIfPreview.oldTargetName} ({whatIfPreview.supersededCount} active edge expired)
                        </div>
                        <div className="font-mono text-[#0F766E] font-semibold">
                          + Activates: {whatIfPreview.sourceName} → {selectedEdge.predicate} →{' '}
                          {whatIfPreview.newTargetName}
                        </div>
                        <div className="font-mono text-[#475569] tabular-nums">
                          Projected TOON: {whatIfPreview.afterTokens} tok (
                          {whatIfPreview.tokenDelta >= 0 ? `+${whatIfPreview.tokenDelta}` : whatIfPreview.tokenDelta} tok) ·
                          Blocked stale edges: {whatIfPreview.beforeBlocked} → {whatIfPreview.afterBlocked}
                        </div>
                      </div>
                    )}

                    {acidReceipt && (
                      <div
                        data-testid="native-acid-receipt"
                        className={`p-2 rounded border font-mono text-[11px] ${
                          acidReceipt.error
                            ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                            : 'bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E]'
                        }`}
                      >
                        {acidReceipt.error ? (
                          <span>ACID check failed: {acidReceipt.error}</span>
                        ) : (
                          <span>
                            Native @relate/relate ACID Receipt: BEGIN → SIMULATE → ROLLBACK ·{' '}
                            <strong>rolledBackCleanly={String(acidReceipt.rolledBackCleanly)}</strong> · edges{' '}
                            {acidReceipt.beforeEdgeCount} → {acidReceipt.inTxEdgeCount} →{' '}
                            {acidReceipt.afterRollbackEdgeCount} · {acidReceipt.downstreamCount} downstream nodes ·{' '}
                            {acidReceipt.elapsedMs}ms
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={!whatIfPreview || acidLoading}
                        onClick={() => void handleVerifyNativeAcidRollback()}
                        className="px-2.5 py-1 text-[11px] font-medium text-[#1D3B8B] bg-white border border-[#93C5FD] hover:bg-[#EFF6FF] disabled:opacity-50 rounded cursor-pointer"
                      >
                        {acidLoading ? 'Running Native ACID Tx…' : 'Verify Native Relate ACID Rollback'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWhatIfOpen(false);
                          setWhatIfBanner('Rolled back simulation — live Relate graph remained untouched.');
                        }}
                        className="px-2.5 py-1 text-[11px] font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:text-[#111827] rounded cursor-pointer"
                      >
                        Rollback (Discard)
                      </button>
                      <button
                        type="button"
                        disabled={!whatIfPreview}
                        onClick={() => {
                          if (!whatIfPreview) return;
                          const res = onCommitWhatIf({
                            sourceId: selectedEdge.source,
                            predicate: selectedEdge.predicate,
                            targetName: whatIfPreview.newTargetName,
                            targetKind: whatIfPreview.targetKind,
                            validFrom: validAsOf,
                            ingestedAt: knownAsOf,
                            author: 'WhatIfCommit',
                            evidence: `Committed what-if supersession replacing ${whatIfPreview.oldTargetName} with ${whatIfPreview.newTargetName}.`,
                          });
                          if (res.ok) {
                            setWhatIfOpen(false);
                            setWhatIfBanner(
                              `Committed supersession → ${whatIfPreview.newTargetName} (${res.supersededCount ?? 1} edge archived in Relate WASM).`,
                            );
                          }
                        }}
                        className="px-3 py-1 text-[11px] font-medium text-white bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 rounded cursor-pointer"
                      >
                        Commit Supersession
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : selectedNode ? (
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                  <div className="text-sm font-semibold text-[#111827]">
                    {selectedNode.name}{' '}
                    <span className="font-mono text-xs font-normal text-[#64748B]">:{selectedNode.label}</span>
                  </div>
                  <div className="font-mono text-xs text-[#1D3B8B] tabular-nums">
                    PPR {(rankedById.get(selectedNode.id)?.pprScore ?? 0).toFixed(3)} ·{' '}
                    {rankedById.get(selectedNode.id)?.hopDistance === 99
                      ? 'Disconnected at date'
                      : `${rankedById.get(selectedNode.id)?.hopDistance}-hop from seed`}
                  </div>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed mb-2">{selectedNode.summary}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-[#475569]">
                  {selectedNodeEdges.map((edge) => (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => setInspector({ kind: 'edge', id: edge.id })}
                      className="hover:underline cursor-pointer"
                    >
                      {edge.predicate}{' '}
                      <strong
                        className={
                          edge.temporalState === 'active'
                            ? 'text-[#1D3B8B]'
                            : edge.temporalState === 'superseded'
                              ? 'text-[#B45309]'
                              : 'text-[#94A3B8]'
                        }
                      >
                        [{edge.temporalState.toUpperCase()}]
                      </strong>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Right 5 Cols: Token Budget TOON Packer + PPR Table */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="bg-white border border-[#E2E4E9] rounded-lg p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#111827]">
                  {payloadFormat === 'toon' ? 'Compiled TOON Context Pack' : 'Equivalent 5-Field JSON'}
                </h2>
                <p className="text-xs text-[#64748B] tabular-nums">
                  {payloadFormat === 'toon'
                    ? `${compiled.toonTokens} tok · ${compiled.formatSavingsPercent}% smaller than compact JSON`
                    : `${compiled.equivalentJsonTokens} tok · equivalent 5-field JSON (${compiled.packedFacts.length} facts)`}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  role="group"
                  aria-label="Payload output format"
                  className="inline-flex items-center p-0.5 bg-[#ECEEF2] rounded-md border border-[#E2E4E9] text-[11px] font-medium"
                >
                  <button
                    type="button"
                    aria-pressed={payloadFormat === 'toon'}
                    onClick={() => setPayloadFormat('toon')}
                    className={`px-2 py-1 rounded transition-colors cursor-pointer ${
                      payloadFormat === 'toon' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#475569] hover:text-[#111827]'
                    }`}
                  >
                    TOON
                  </button>
                  <button
                    type="button"
                    aria-pressed={payloadFormat === 'json'}
                    onClick={() => setPayloadFormat('json')}
                    className={`px-2 py-1 rounded transition-colors cursor-pointer ${
                      payloadFormat === 'json' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#475569] hover:text-[#111827]'
                    }`}
                  >
                    JSON
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyToon}
                  aria-label={`Copy compiled ${payloadFormat.toUpperCase()} context`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#111827] bg-[#F8FAFC] border border-[#CBD5E1] hover:border-[#64748B] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedToon ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#0F766E]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="mb-3 flex items-center justify-between gap-4">
              <label htmlFor="token-budget-slider" className="text-xs font-medium text-[#334155] whitespace-nowrap">
                Token budget:{' '}
                <span className="font-mono font-semibold text-[#1D3B8B] tabular-nums">{tokenBudget} tok</span>
              </label>
              <input
                id="token-budget-slider"
                type="range"
                min={60}
                max={340}
                step={10}
                value={tokenBudget}
                onChange={(e) => onTokenBudgetChange(Number(e.target.value))}
                className="flex-1 max-w-[200px] accent-[#1D3B8B] cursor-pointer"
              />
            </div>

            {compiled.budgetExceededByMinimumFact && (
              <p className="mb-2 text-[11px] font-medium text-[#B45309]">
                Budget too tight for header + 1 fact; emitting minimum top-ranked fact ({compiled.toonTokens} tok).
              </p>
            )}

            <pre
              data-testid="compiled-toon-pre"
              className="p-3.5 rounded-md bg-[#0F172A] text-[#E2E8F0] font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words overflow-y-auto max-h-64"
            >
              <code>{displayedPayload}</code>
            </pre>

            <div className="mt-3 pt-3 border-t border-[#E2E4E9] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#64748B]">
                Ready for ChatGPT, Claude, or Gemini — 0 stale facts included.
              </span>
              <button
                type="button"
                onClick={handleCopyAiPrompt}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedPrompt ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Prompt Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy AI Prompt</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="bg-white border border-[#E2E4E9] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E4E9] flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[#111827]">
                Directed Personalized PageRank
              </h2>
              <span className="font-mono text-[11px] text-[#64748B] tabular-nums">fwd 1.0 · rev 0.55</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E4E9] text-[#475569]">
                    <th className="px-4 py-2 font-medium">Entity</th>
                    <th className="px-3 py-2 font-medium">Role</th>
                    <th className="px-4 py-2 font-medium text-right">PPR Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E4E9]">
                  {compiled.rankedNodes.slice(0, 6).map((item) => {
                    const isSelectedRow = inspector.kind === 'node' && inspector.id === item.node.id;
                    return (
                      <tr
                        key={item.node.id}
                        onClick={() => setInspector({ kind: 'node', id: item.node.id })}
                        className={`cursor-pointer transition-colors ${
                          isSelectedRow ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <td className="px-4 py-2 font-medium text-[#111827]">
                          {item.node.name}{' '}
                          <span className="font-mono text-[11px] font-normal text-[#64748B]">:{item.node.label}</span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">
                          {item.isSeed ? (
                            <span className="text-[#1D3B8B] font-semibold">SEED (0-hop)</span>
                          ) : item.isBridge ? (
                            <span className="text-[#0F766E] font-semibold">BRIDGE ({item.hopDistance}-hop)</span>
                          ) : item.hopDistance === 99 ? (
                            <span className="text-[#94A3B8]">UNREACHABLE</span>
                          ) : (
                            <span className="text-[#475569]">{item.hopDistance}-hop</span>
                          )}
                        </td>
                        <td className="px-4 py-2 font-mono text-right tabular-nums text-[#111827]">
                          {item.pprScore.toFixed(3)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
