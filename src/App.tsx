import { useEffect, useMemo, useState } from 'react';
import {
  SCENARIO_PRESETS,
  type BenchmarkQuestion,
  type TemporalEdge,
  type TemporalNode,
} from './data/fkskyoScenarios';
import {
  compileAgentContext,
  generateRelateArtifacts,
  ingestBulkFacts,
  ingestFactEpisode,
  runAdversarialBenchmarkSuite,
  validateSnapshotPayload,
  type IngestEpisodeInput,
} from './lib/fkskyoEngine';
import { ingestGitOrAdrHistory } from './lib/gitAdrImporter';
import {
  proveMinimalCausalWitness,
  queryActiveEdgeIdsFromRelate,
  queryCounterfactualDiff,
  queryShortestCausalPath,
  syncGraphToRelate,
  type CausalProofPath,
  type CounterfactualDiffResult,
  type MinimalCausalWitnessResult,
  type RelateActiveSubgraph,
  type RelateSyncSummary,
} from './lib/relateWasm';
import { FkskyoHeader, type WorkspaceView } from './components/FkskyoHeader';
import { CompilerWorkbench } from './components/CompilerWorkbench';
import { CompareView } from './components/CompareView';
import { IngestView } from './components/IngestView';
import { RelateKitView } from './components/RelateKitView';

const WORKSPACE_STORAGE_KEY = 'fkskyo-workspace-state-v3';

interface PersistedWorkspace {
  scenarioId: string;
  nodes: TemporalNode[];
  edges: TemporalEdge[];
  taskQuery: string;
  validAsOf: string;
  knownAsOf: string;
  tokenBudget: number;
}

function getDefaultWorkspace(scenarioId = SCENARIO_PRESETS[0].id): PersistedWorkspace {
  const sc = SCENARIO_PRESETS.find((s) => s.id === scenarioId) ?? SCENARIO_PRESETS[0];
  return {
    scenarioId: sc.id,
    nodes: sc.nodes,
    edges: sc.edges,
    taskQuery: sc.agentTask,
    validAsOf: sc.defaultValidAsOf,
    knownAsOf: sc.defaultKnownAsOf,
    tokenBudget: sc.defaultTokenBudget,
  };
}

function loadWorkspace(): PersistedWorkspace {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return getDefaultWorkspace();
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
    if (
      parsed &&
      typeof parsed.scenarioId === 'string' &&
      Array.isArray(parsed.nodes) &&
      Array.isArray(parsed.edges) &&
      parsed.nodes.length > 0
    ) {
      const def = getDefaultWorkspace(parsed.scenarioId);
      return {
        scenarioId: parsed.scenarioId,
        nodes: parsed.nodes,
        edges: parsed.edges,
        taskQuery: typeof parsed.taskQuery === 'string' ? parsed.taskQuery : def.taskQuery,
        validAsOf: typeof parsed.validAsOf === 'string' ? parsed.validAsOf : def.validAsOf,
        knownAsOf: typeof parsed.knownAsOf === 'string' ? parsed.knownAsOf : def.knownAsOf,
        tokenBudget: typeof parsed.tokenBudget === 'number' ? parsed.tokenBudget : def.tokenBudget,
      };
    }
  } catch {
    // Fall back cleanly to default scenario
  }
  return getDefaultWorkspace();
}

export default function App() {
  const [activeView, setActiveView] = useState<WorkspaceView>('compiler');
  const [workspace, setWorkspace] = useState<PersistedWorkspace>(() => loadWorkspace());
  const [undoStack, setUndoStack] = useState<{ nodes: TemporalNode[]; edges: TemporalEdge[] }[]>([]);
  const [exportedRecently, setExportedRecently] = useState(false);

  // Real @relate/relate-wasm live state
  const [relateSync, setRelateSync] = useState<RelateSyncSummary | null>(null);
  const [relateSyncVersion, setRelateSyncVersion] = useState(0);
  const [relateActiveSubgraph, setRelateActiveSubgraph] = useState<RelateActiveSubgraph | null>(null);
  const [causalPath, setCausalPath] = useState<CausalProofPath | null>(null);
  const [minimalWitness, setMinimalWitness] = useState<MinimalCausalWitnessResult | null>(null);
  const [counterfactualDiff, setCounterfactualDiff] = useState<CounterfactualDiffResult | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
    } catch {
      // Ignore storage quota errors
    }
  }, [workspace]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeView]);

  const activeScenario = useMemo(
    () => SCENARIO_PRESETS.find((s) => s.id === workspace.scenarioId) ?? SCENARIO_PRESETS[0],
    [workspace.scenarioId],
  );

  const availableDates = useMemo(() => {
    const set = new Set(activeScenario.timelineDates);
    for (const e of workspace.edges) {
      if (e.validFrom > activeScenario.defaultValidAsOf) {
        set.add(e.validFrom);
      }
      if (e.ingestedAt > activeScenario.defaultKnownAsOf) {
        set.add(e.ingestedAt);
      }
    }
    set.add(workspace.validAsOf);
    set.add(workspace.knownAsOf);
    return Array.from(set).sort();
  }, [
    activeScenario.timelineDates,
    activeScenario.defaultValidAsOf,
    activeScenario.defaultKnownAsOf,
    workspace.edges,
    workspace.validAsOf,
    workspace.knownAsOf,
  ]);

  const compiled = useMemo(
    () =>
      compileAgentContext({
        nodes: workspace.nodes,
        edges: workspace.edges,
        taskQuery: workspace.taskQuery,
        fallbackSeedIds: activeScenario.seedNodeIds,
        validAsOf: workspace.validAsOf,
        knownAsOf: workspace.knownAsOf,
        tokenBudget: workspace.tokenBudget,
        wasmActiveEdges: relateActiveSubgraph?.edges ?? null,
      }),
    [workspace, activeScenario.seedNodeIds, relateActiveSubgraph],
  );

  const effectiveBenchBudget = Math.max(workspace.tokenBudget, 155);

  const benchmarkSummary = useMemo(
    () =>
      activeView === 'compare'
        ? runAdversarialBenchmarkSuite(
            workspace.nodes,
            workspace.edges,
            activeScenario.benchmarkQuestions,
            activeScenario.seedNodeIds,
            effectiveBenchBudget,
          )
        : null,
    [
      activeView,
      workspace.nodes,
      workspace.edges,
      activeScenario.benchmarkQuestions,
      activeScenario.seedNodeIds,
      effectiveBenchBudget,
    ],
  );

  const artifacts = useMemo(
    () =>
      activeView === 'kit'
        ? generateRelateArtifacts(
            workspace.nodes,
            workspace.edges,
            workspace.validAsOf,
            workspace.knownAsOf,
            12,
          )
        : null,
    [activeView, workspace.nodes, workspace.edges, workspace.validAsOf, workspace.knownAsOf],
  );

  // Sync live graph into real @relate/relate-wasm whenever nodes or edges change
  useEffect(() => {
    let cancelled = false;
    setRelateActiveSubgraph(null);
    (async () => {
      const summary = await syncGraphToRelate(workspace.nodes, workspace.edges);
      if (!cancelled) {
        setRelateSync(summary);
        setRelateSyncVersion((v) => v + 1);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspace.nodes, workspace.edges]);

  // Query authoritative active bi-temporal edge IDs directly from live Relate WASM
  useEffect(() => {
    if (relateSyncVersion === 0 || !relateSync?.ok) return;
    let cancelled = false;
    setRelateActiveSubgraph(null);
    (async () => {
      const activeSubgraph = await queryActiveEdgeIdsFromRelate(workspace.validAsOf, workspace.knownAsOf);
      if (!cancelled) {
        setRelateActiveSubgraph(activeSubgraph);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [relateSyncVersion, relateSync?.ok, workspace.validAsOf, workspace.knownAsOf]);

  const topSeedId = useMemo(
    () => compiled.rankedNodes.find((r) => r.isSeed)?.node.id ?? activeScenario.seedNodeIds[0],
    [compiled.rankedNodes, activeScenario.seedNodeIds],
  );

  const topBridgeId = useMemo(
    () => compiled.rankedNodes.find((r) => r.isBridge)?.node.id ?? activeScenario.causalTargetNodeId,
    [compiled.rankedNodes, activeScenario.causalTargetNodeId],
  );

  // Execute Cypher 25 SHORTEST 1 causal path proof & Counterfactual Truth-Flip Diff inside real Relate WASM
  useEffect(() => {
    if (relateSyncVersion === 0 || !relateSync?.ok) return;
    let cancelled = false;

    (async () => {
      const [path, witness] = await Promise.all([
        queryShortestCausalPath(
          topSeedId,
          topBridgeId,
          workspace.validAsOf,
          workspace.knownAsOf,
        ),
        proveMinimalCausalWitness(
          topSeedId,
          topBridgeId,
          workspace.validAsOf,
          workspace.knownAsOf,
        ),
      ]);
      if (cancelled) return;
      setCausalPath(path);
      setMinimalWitness(witness);

      if (workspace.validAsOf !== workspace.knownAsOf) {
        const earlier = workspace.validAsOf < workspace.knownAsOf ? workspace.validAsOf : workspace.knownAsOf;
        const later = workspace.validAsOf < workspace.knownAsOf ? workspace.knownAsOf : workspace.validAsOf;
        const diff = await queryCounterfactualDiff(workspace.validAsOf, earlier, later);
        if (!cancelled) {
          setCounterfactualDiff(diff);
        }
      } else {
        setCounterfactualDiff(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    relateSyncVersion,
    relateSync?.ok,
    topSeedId,
    topBridgeId,
    workspace.validAsOf,
    workspace.knownAsOf,
  ]);

  const handleSwitchScenario = (id: string) => {
    setUndoStack([]);
    setWorkspace(getDefaultWorkspace(id));
  };

  const handleResetWorkspace = () => {
    setUndoStack([]);
    setWorkspace(getDefaultWorkspace(workspace.scenarioId));
  };

  const handleValidAsOfChange = (date: string) => {
    setWorkspace((prev) => ({
      ...prev,
      validAsOf: date,
      knownAsOf: date,
    }));
  };

  const handleTriggerRetroactiveAudit = () => {
    const dates = activeScenario.timelineDates;
    const retroValid =
      dates.length >= 2 ? dates[dates.length - 2] : activeScenario.defaultValidAsOf;
    const latestKnown = activeScenario.defaultKnownAsOf;
    const isAlreadyRetro =
      workspace.validAsOf === retroValid && workspace.knownAsOf === latestKnown;
    if (isAlreadyRetro) {
      setWorkspace((prev) => ({
        ...prev,
        validAsOf: activeScenario.defaultValidAsOf,
        knownAsOf: latestKnown,
      }));
    } else {
      setWorkspace((prev) => ({
        ...prev,
        validAsOf: retroValid,
        knownAsOf: latestKnown,
      }));
    }
  };

  const handleIngestEpisode = (input: IngestEpisodeInput) => {
    const res = ingestFactEpisode(workspace.nodes, workspace.edges, input);
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    setUndoStack((prev) => [...prev, { nodes: workspace.nodes, edges: workspace.edges }]);
    const effectiveKnown = input.ingestedAt || input.validFrom;
    setWorkspace((prev) => ({
      ...prev,
      nodes: res.nodes,
      edges: res.edges,
      validAsOf: input.validFrom > prev.validAsOf ? input.validFrom : prev.validAsOf,
      knownAsOf: effectiveKnown > prev.knownAsOf ? effectiveKnown : prev.knownAsOf,
    }));
    return { ok: true, supersededCount: res.supersededEdgeIds.length };
  };

  const handleBulkIngest = (rawInput: string) => {
    const res = ingestBulkFacts(workspace.nodes, workspace.edges, rawInput, workspace.validAsOf);
    if (!res.ok) {
      return { ok: false, addedCount: 0, supersededCount: 0, errors: res.errors };
    }
    setUndoStack((prev) => [...prev, { nodes: workspace.nodes, edges: workspace.edges }]);
    const latestValid = res.edges.reduce(
      (max, e) => (e.validFrom > max ? e.validFrom : max),
      workspace.validAsOf,
    );
    const latestKnown = res.edges.reduce(
      (max, e) => (e.ingestedAt > max ? e.ingestedAt : max),
      workspace.knownAsOf,
    );
    setWorkspace((prev) => ({
      ...prev,
      nodes: res.nodes,
      edges: res.edges,
      validAsOf: latestValid,
      knownAsOf: latestKnown,
    }));
    return {
      ok: true,
      addedCount: res.addedCount,
      supersededCount: res.supersededCount,
      errors: res.errors,
    };
  };

  const handleGitAdrIngest = (rawInput: string) => {
    const res = ingestGitOrAdrHistory(workspace.nodes, workspace.edges, rawInput, workspace.validAsOf);
    if (!res.ok) {
      return {
        ok: false,
        commitsParsed: res.commitsParsed,
        adrsParsed: res.adrsParsed,
        addedCount: 0,
        supersededCount: 0,
        errors: res.errors,
      };
    }
    setUndoStack((prev) => [...prev, { nodes: workspace.nodes, edges: workspace.edges }]);
    const latestValid = res.edges.reduce(
      (max, e) => (e.validFrom > max ? e.validFrom : max),
      workspace.validAsOf,
    );
    const latestKnown = res.edges.reduce(
      (max, e) => (e.ingestedAt > max ? e.ingestedAt : max),
      workspace.knownAsOf,
    );
    setWorkspace((prev) => ({
      ...prev,
      nodes: res.nodes,
      edges: res.edges,
      validAsOf: latestValid,
      knownAsOf: latestKnown,
    }));
    return {
      ok: true,
      commitsParsed: res.commitsParsed,
      adrsParsed: res.adrsParsed,
      addedCount: res.addedCount,
      supersededCount: res.supersededCount,
      errors: res.errors,
    };
  };

  const handleUndoLastIngest = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((prev) => prev.slice(0, -1));
    setWorkspace((prev) => ({ ...prev, nodes: last.nodes, edges: last.edges }));
  };

  const handleInspectBenchmarkQuestion = (q: BenchmarkQuestion) => {
    setWorkspace((prev) => ({
      ...prev,
      taskQuery: q.query,
      validAsOf: q.validAsOf,
      knownAsOf: q.knownAsOf,
    }));
  };

  const downloadTextFile = (filename: string, content: string) => {
    try {
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // Ignore download errors in headless test runners
    }
  };

  const handleExportCypher = () => {
    const resolved =
      artifacts ??
      generateRelateArtifacts(
        workspace.nodes,
        workspace.edges,
        workspace.validAsOf,
        workspace.knownAsOf,
        12,
      );
    downloadTextFile(`fkskyo_${workspace.scenarioId}_${workspace.validAsOf}.cypher`, resolved.cypherScript);
    setExportedRecently(true);
    window.setTimeout(() => setExportedRecently(false), 1800);
  };

  const handleExportSnapshot = () => {
    const bundle = {
      format: 'fkskyo-snapshot-v1',
      exportedAt: new Date().toISOString(),
      scenarioId: workspace.scenarioId,
      taskQuery: workspace.taskQuery,
      validAsOf: workspace.validAsOf,
      knownAsOf: workspace.knownAsOf,
      tokenBudget: workspace.tokenBudget,
      nodes: workspace.nodes,
      edges: workspace.edges,
    };
    downloadTextFile(
      `fkskyo_${workspace.scenarioId}_${workspace.validAsOf}.fkskyo.json`,
      JSON.stringify(bundle, null, 2),
    );
  };

  const handleImportSnapshot = (rawJson: string): { ok: boolean; message: string } => {
    const validated = validateSnapshotPayload(rawJson);
    if (!validated.ok || !validated.data) {
      return { ok: false, message: validated.message };
    }
    const { data } = validated;
    setUndoStack((prev) => [...prev, { nodes: workspace.nodes, edges: workspace.edges }]);
    setWorkspace((prev) => ({
      scenarioId: data.scenarioId ?? prev.scenarioId,
      nodes: data.nodes,
      edges: data.edges,
      taskQuery: data.taskQuery ?? prev.taskQuery,
      validAsOf: data.validAsOf ?? prev.validAsOf,
      knownAsOf: data.knownAsOf ?? prev.knownAsOf,
      tokenBudget: data.tokenBudget ?? prev.tokenBudget,
    }));
    return { ok: true, message: validated.message };
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F6F3] text-[#111827]">
      <FkskyoHeader
        activeView={activeView}
        onSelectView={setActiveView}
        onExportCypher={handleExportCypher}
        exportedRecently={exportedRecently}
      />

      <main className="flex-1">
        {activeView === 'compiler' && (
          <CompilerWorkbench
            scenarios={SCENARIO_PRESETS}
            activeScenarioId={workspace.scenarioId}
            onSwitchScenario={handleSwitchScenario}
            nodes={workspace.nodes}
            edges={workspace.edges}
            fallbackSeedIds={activeScenario.seedNodeIds}
            taskQuery={workspace.taskQuery}
            onTaskQueryChange={(q) => setWorkspace((prev) => ({ ...prev, taskQuery: q }))}
            validAsOf={workspace.validAsOf}
            knownAsOf={workspace.knownAsOf}
            availableDates={availableDates}
            onValidAsOfChange={handleValidAsOfChange}
            onKnownAsOfChange={(d) => setWorkspace((prev) => ({ ...prev, knownAsOf: d }))}
            onTriggerRetroactiveAudit={handleTriggerRetroactiveAudit}
            tokenBudget={workspace.tokenBudget}
            onTokenBudgetChange={(b) => setWorkspace((prev) => ({ ...prev, tokenBudget: b }))}
            compiled={compiled}
            relateSync={relateSync}
            relateActiveSubgraph={relateActiveSubgraph}
            causalPath={causalPath}
            minimalWitness={minimalWitness}
            counterfactualDiff={counterfactualDiff}
            onResetWorkspace={handleResetWorkspace}
            onOpenIngest={() => setActiveView('ingest')}
            onOpenCompare={() => setActiveView('compare')}
            onCommitWhatIf={handleIngestEpisode}
          />
        )}

        {activeView === 'compare' && benchmarkSummary && (
          <CompareView
            taskQuery={workspace.taskQuery}
            nodes={workspace.nodes}
            compiled={compiled}
            benchmarkSummary={benchmarkSummary}
            onInspectQuestion={handleInspectBenchmarkQuestion}
            onReturnToCompiler={() => setActiveView('compiler')}
          />
        )}

        {activeView === 'ingest' && (
          <IngestView
            nodes={workspace.nodes}
            evaluatedEdges={compiled.evaluatedEdges}
            validAsOf={workspace.validAsOf}
            knownAsOf={workspace.knownAsOf}
            canUndo={undoStack.length > 0}
            onUndoLastIngest={handleUndoLastIngest}
            onIngestEpisode={handleIngestEpisode}
            onBulkIngest={handleBulkIngest}
            onGitAdrIngest={handleGitAdrIngest}
            onReturnToCompiler={() => setActiveView('compiler')}
          />
        )}

        {activeView === 'kit' && artifacts && (
          <RelateKitView
            validAsOf={workspace.validAsOf}
            knownAsOf={workspace.knownAsOf}
            relateSync={relateSync}
            relateSyncVersion={relateSyncVersion}
            artifacts={artifacts}
            onDownloadCypher={handleExportCypher}
            onDownloadFile={downloadTextFile}
            onExportSnapshot={handleExportSnapshot}
            onImportSnapshot={handleImportSnapshot}
          />
        )}
      </main>

      <footer className="border-t border-[#E2E4E9] bg-[#F6F6F3] py-6">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#64748B]">
          <div>
            <span className="font-display font-semibold text-[#111827]">fkskyo</span>
            <span className="mx-2" aria-hidden="true">·</span>
            <span>Powered live by @relate/relate-wasm (Relate by Neo4j · Cypher 25)</span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => setActiveView('compare')}
              className="hover:text-[#111827] transition-colors cursor-pointer"
            >
              Benchmarks &amp; Showdown
            </button>
            <button
              type="button"
              onClick={() => setActiveView('ingest')}
              className="hover:text-[#111827] transition-colors cursor-pointer"
            >
              Git / ADR Ingest
            </button>
            <button
              type="button"
              onClick={() => setActiveView('kit')}
              className="hover:text-[#111827] transition-colors cursor-pointer"
            >
              Live Relate WASM Console
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
