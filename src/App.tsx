import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Moon, Sun } from 'lucide-react';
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
import { SakuraBackdrop, type StudioTheme } from './components/SakuraBackdrop';
import { FkskyoHeader, type WorkspaceView } from './components/FkskyoHeader';
import { CommandPalette } from './components/CommandPalette';
import { CompareView } from './components/CompareView';
import { CompilerWorkbench } from './components/CompilerWorkbench';
import { RelateKitView } from './components/RelateKitView';
import { BenchmarksView } from './components/BenchmarksView';

const WORKSPACE_STORAGE_KEY = 'fkskyo-workspace-state-v6';
const THEME_STORAGE_KEY = 'fkskyo-studio-theme';

interface PersistedWorkspace {
  datasetId: string;
  scenarioId: string;
  nodes: TemporalNode[];
  edges: TemporalEdge[];
  taskQuery: string;
  validAsOf: string;
  knownAsOf: string;
  tokenBudget: number;
}

function getDefaultWorkspace(
  scenarioId = SCENARIO_PRESETS[0].id,
  datasetId = 'relate-788',
): PersistedWorkspace {
  const sc = SCENARIO_PRESETS.find((s) => s.id === scenarioId) ?? SCENARIO_PRESETS[0];
  return {
    datasetId,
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
      const def = getDefaultWorkspace(parsed.scenarioId, parsed.datasetId ?? 'relate-788');
      return {
        datasetId: typeof parsed.datasetId === 'string' ? parsed.datasetId : 'relate-788',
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
    // Fall back cleanly
  }
  return getDefaultWorkspace();
}

function loadInitialTheme(): StudioTheme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'sumi' || saved === 'washi') return saved;
  } catch {
    // Default to Daylight Washi
  }
  return 'washi';
}

export default function App() {
  const [theme, setTheme] = useState<StudioTheme>(() => loadInitialTheme());
  const [activeView, setActiveView] = useState<WorkspaceView>('verify');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [externalCompareReq, setExternalCompareReq] = useState<{
    query: string;
    label: string;
    nonce: number;
  } | null>(null);
  const [externalWhatIfReq, setExternalWhatIfReq] = useState<{
    adrId: string;
    nonce: number;
  } | null>(null);

  const [workspace, setWorkspace] = useState<PersistedWorkspace>(() => loadWorkspace());
  const [undoStack, setUndoStack] = useState<{ nodes: TemporalNode[]; edges: TemporalEdge[] }[]>([]);

  const [relateSync, setRelateSync] = useState<RelateSyncSummary | null>(null);
  const [relateSyncVersion, setRelateSyncVersion] = useState(0);
  const [relateActiveSubgraph, setRelateActiveSubgraph] = useState<RelateActiveSubgraph | null>(null);
  const [causalPath, setCausalPath] = useState<CausalProofPath | null>(null);
  const [minimalWitness, setMinimalWitness] = useState<MinimalCausalWitnessResult | null>(null);
  const [counterfactualDiff, setCounterfactualDiff] = useState<CounterfactualDiffResult | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'sumi');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (paletteOpen) return;
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '1') setActiveView('verify');
      else if (e.key === '2') setActiveView('timetravel');
      else if (e.key === '3') setActiveView('cypher');
      else if (e.key === '4') setActiveView('benchmarks');
      else if (e.key.toLowerCase() === 't') setTheme((prev) => (prev === 'washi' ? 'sumi' : 'washi'));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
    } catch {
      // Ignore storage errors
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
      if (e.validFrom > activeScenario.defaultValidAsOf) set.add(e.validFrom);
      if (e.ingestedAt > activeScenario.defaultKnownAsOf) set.add(e.ingestedAt);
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

  const benchmarkSummary = useMemo(
    () =>
      activeView === 'verify'
        ? runAdversarialBenchmarkSuite(
            workspace.nodes,
            workspace.edges,
            activeScenario.benchmarkQuestions,
            activeScenario.seedNodeIds,
            Math.max(workspace.tokenBudget, 155),
          )
        : null,
    [activeView, workspace.nodes, workspace.edges, activeScenario.benchmarkQuestions, activeScenario.seedNodeIds, workspace.tokenBudget],
  );

  const artifacts = useMemo(
    () =>
      activeView === 'cypher'
        ? generateRelateArtifacts(workspace.nodes, workspace.edges, workspace.validAsOf, workspace.knownAsOf, 12)
        : null,
    [activeView, workspace.nodes, workspace.edges, workspace.validAsOf, workspace.knownAsOf],
  );

  useEffect(() => {
    let cancelled = false;
    setRelateActiveSubgraph(null);
    const runSync = async () => {
      const summary = await syncGraphToRelate(workspace.nodes, workspace.edges);
      if (!cancelled) {
        setRelateSync(summary);
        setRelateSyncVersion((v) => v + 1);
      }
    };
    const timer =
      relateSyncVersion === 0
        ? window.setTimeout(() => {
            if (!cancelled) void runSync();
          }, 50)
        : null;
    if (timer === null) void runSync();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [workspace.nodes, workspace.edges]);

  useEffect(() => {
    if (relateSyncVersion === 0 || !relateSync?.ok) return;
    let cancelled = false;
    setRelateActiveSubgraph(null);
    (async () => {
      const activeSubgraph = await queryActiveEdgeIdsFromRelate(workspace.validAsOf, workspace.knownAsOf);
      if (!cancelled) setRelateActiveSubgraph(activeSubgraph);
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

  useEffect(() => {
    if (relateSyncVersion === 0 || !relateSync?.ok) return;
    let cancelled = false;
    (async () => {
      const [path, witness] = await Promise.all([
        queryShortestCausalPath(topSeedId, topBridgeId, workspace.validAsOf, workspace.knownAsOf),
        proveMinimalCausalWitness(topSeedId, topBridgeId, workspace.validAsOf, workspace.knownAsOf),
      ]);
      if (!cancelled) {
        setCausalPath(path);
        setMinimalWitness(witness);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [relateSyncVersion, relateSync?.ok, topSeedId, topBridgeId, workspace.validAsOf, workspace.knownAsOf]);

  useEffect(() => {
    if (relateSyncVersion === 0 || !relateSync?.ok) return;
    let cancelled = false;
    const earlierKnown = workspace.validAsOf;
    const laterKnown = availableDates[availableDates.length - 1] ?? workspace.knownAsOf;
    (async () => {
      const diff =
        laterKnown > earlierKnown ? await queryCounterfactualDiff(workspace.validAsOf, earlierKnown, laterKnown) : null;
      if (!cancelled) setCounterfactualDiff(diff);
    })();
    return () => {
      cancelled = true;
    };
  }, [relateSyncVersion, relateSync?.ok, workspace.validAsOf, workspace.knownAsOf, availableDates]);

  const handleSelectDataset = (datasetId: string) => {
    setUndoStack([]);
    if (datasetId === 'relate-788') setWorkspace(getDefaultWorkspace(SCENARIO_PRESETS[0].id, 'relate-788'));
    else setWorkspace(getDefaultWorkspace(datasetId, datasetId));
  };

  const handleSwitchScenario = (scenarioId: string) => {
    setUndoStack([]);
    setWorkspace(getDefaultWorkspace(scenarioId, scenarioId));
  };

  const handleResetWorkspace = () => {
    setUndoStack([]);
    setWorkspace(getDefaultWorkspace(workspace.scenarioId, workspace.datasetId));
  };

  const handleValidAsOfChange = (nextDate: string) => {
    setWorkspace((prev) => ({
      ...prev,
      validAsOf: nextDate,
      knownAsOf: prev.knownAsOf === prev.validAsOf ? nextDate : prev.knownAsOf,
    }));
  };

  const handleTriggerRetroactiveAudit = () => {
    const auditDate = activeScenario.timelineDates[Math.min(2, activeScenario.timelineDates.length - 1)];
    const latestKnown = availableDates[availableDates.length - 1] ?? activeScenario.defaultKnownAsOf;
    setWorkspace((prev) => ({ ...prev, validAsOf: auditDate, knownAsOf: latestKnown }));
  };

  const handleIngestEpisode = (input: IngestEpisodeInput) => {
    const result = ingestFactEpisode(workspace.nodes, workspace.edges, input);
    if (!result.ok) return { ok: false, error: result.error };
    const ingestedAt = input.ingestedAt ?? input.validFrom;
    setUndoStack((prev) => [...prev, { nodes: workspace.nodes, edges: workspace.edges }]);
    setWorkspace((prev) => ({
      ...prev,
      nodes: result.nodes,
      edges: result.edges,
      validAsOf: input.validFrom > prev.validAsOf ? input.validFrom : prev.validAsOf,
      knownAsOf: ingestedAt > prev.knownAsOf ? ingestedAt : prev.knownAsOf,
    }));
    return { ok: true, supersededCount: result.supersededEdgeIds.length };
  };

  const handleBulkIngest = (rawInput: string) => {
    const result = ingestBulkFacts(workspace.nodes, workspace.edges, rawInput, workspace.validAsOf);
    if (!result.ok) return { ok: false, addedCount: 0, supersededCount: 0, errors: result.errors };
    setUndoStack((prev) => [...prev, { nodes: workspace.nodes, edges: workspace.edges }]);
    const latestValid = result.edges.reduce((max, e) => (e.validFrom > max ? e.validFrom : max), workspace.validAsOf);
    const latestKnown = result.edges.reduce((max, e) => (e.ingestedAt > max ? e.ingestedAt : max), workspace.knownAsOf);
    setWorkspace((prev) => ({
      ...prev,
      nodes: result.nodes,
      edges: result.edges,
      validAsOf: latestValid,
      knownAsOf: latestKnown,
    }));
    return { ok: true, addedCount: result.addedCount, supersededCount: result.supersededCount, errors: result.errors };
  };

  const handleGitAdrIngest = (rawInput: string) => {
    const result = ingestGitOrAdrHistory(workspace.nodes, workspace.edges, rawInput, workspace.validAsOf);
    if (!result.ok) {
      return {
        ok: false,
        commitsParsed: result.commitsParsed,
        adrsParsed: result.adrsParsed,
        addedCount: 0,
        supersededCount: 0,
        errors: result.errors,
      };
    }
    setUndoStack((prev) => [...prev, { nodes: workspace.nodes, edges: workspace.edges }]);
    const latestValid = result.edges.reduce((max, e) => (e.validFrom > max ? e.validFrom : max), workspace.validAsOf);
    const latestKnown = result.edges.reduce((max, e) => (e.ingestedAt > max ? e.ingestedAt : max), workspace.knownAsOf);
    setWorkspace((prev) => ({
      ...prev,
      nodes: result.nodes,
      edges: result.edges,
      validAsOf: latestValid,
      knownAsOf: latestKnown,
    }));
    return {
      ok: true,
      commitsParsed: result.commitsParsed,
      adrsParsed: result.adrsParsed,
      addedCount: result.addedCount,
      supersededCount: result.supersededCount,
      errors: result.errors,
    };
  };

  const handleUndoLastIngest = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((prev) => prev.slice(0, -1));
    setWorkspace((prev) => ({ ...prev, nodes: last.nodes, edges: last.edges }));
  };

  const handleInspectBenchmarkQuestion = (q: BenchmarkQuestion) => {
    setWorkspace((prev) => ({ ...prev, taskQuery: q.query, validAsOf: q.validAsOf, knownAsOf: q.knownAsOf }));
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
      // Ignore download errors in headless runners
    }
  };

  const handleExportCypher = () => {
    const resolved =
      artifacts ?? generateRelateArtifacts(workspace.nodes, workspace.edges, workspace.validAsOf, workspace.knownAsOf, 12);
    downloadTextFile(`fkskyo_${workspace.scenarioId}_${workspace.validAsOf}.cypher`, resolved.cypherScript);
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
    downloadTextFile(`fkskyo_${workspace.scenarioId}_${workspace.validAsOf}.fkskyo.json`, JSON.stringify(bundle, null, 2));
  };

  const handleImportSnapshot = (rawJson: string): { ok: boolean; message: string } => {
    const validated = validateSnapshotPayload(rawJson);
    if (!validated.ok || !validated.data) return { ok: false, message: validated.message };
    const { data } = validated;
    setUndoStack((prev) => [...prev, { nodes: workspace.nodes, edges: workspace.edges }]);
    setWorkspace((prev) => ({
      datasetId: prev.datasetId,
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

  const handleToggleTheme = () => setTheme((prev) => (prev === 'washi' ? 'sumi' : 'washi'));

  const handleJumpToCompareAdr = (queryText: string, displayLabel: string) => {
    if (workspace.datasetId !== 'relate-788') handleSelectDataset('relate-788');
    setActiveView('verify');
    setExternalCompareReq({ query: queryText, label: displayLabel, nonce: Date.now() });
  };

  const handleJumpToWhatIfAdr = (adrId: string) => {
    if (workspace.datasetId !== 'relate-788') handleSelectDataset('relate-788');
    setActiveView('timetravel');
    setExternalWhatIfReq({ adrId, nonce: Date.now() });
  };

  return (
    <MotionConfig reducedMotion="user">
      <div id="top" className="relative min-h-screen flex flex-col">
        <SakuraBackdrop theme={theme} />

        <div className="relative z-10 min-h-screen flex flex-col">
          <FkskyoHeader
            activeView={activeView}
            onSelectView={setActiveView}
            onOpenPalette={() => setPaletteOpen(true)}
          />

          <main className="flex-1">
            <AnimatePresence mode="wait">
              {activeView === 'verify' && (
                <motion.div
                  key="view-verify"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                >
                  <CompareView
                    activeDatasetId={workspace.datasetId}
                    taskQuery={workspace.taskQuery}
                    onTaskQueryChange={(q) => setWorkspace((prev) => ({ ...prev, taskQuery: q }))}
                    nodes={workspace.nodes}
                    compiled={compiled}
                    benchmarkSummary={benchmarkSummary}
                    onInspectQuestion={handleInspectBenchmarkQuestion}
                    onOpenTimeTravel={() => setActiveView('timetravel')}
                    onSimulateSupersession={handleJumpToWhatIfAdr}
                    externalQueryRequest={externalCompareReq}
                  />
                </motion.div>
              )}

              {activeView === 'timetravel' && (
                <motion.div
                  key="view-timetravel"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                >
                  <CompilerWorkbench
                    activeDatasetId={workspace.datasetId}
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
                    onCommitWhatIf={handleIngestEpisode}
                    externalWhatIfRequest={externalWhatIfReq}
                  />
                </motion.div>
              )}

              {activeView === 'cypher' && artifacts && (
                <motion.div
                  key="view-cypher"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                >
                  <RelateKitView
                    scenarios={SCENARIO_PRESETS}
                    activeDatasetId={workspace.datasetId}
                    onSelectDataset={handleSelectDataset}
                    validAsOf={workspace.validAsOf}
                    knownAsOf={workspace.knownAsOf}
                    relateSync={relateSync}
                    relateSyncVersion={relateSyncVersion}
                    artifacts={artifacts}
                    nodes={workspace.nodes}
                    evaluatedEdges={compiled.evaluatedEdges}
                    canUndo={undoStack.length > 0}
                    onUndoLastIngest={handleUndoLastIngest}
                    onIngestEpisode={handleIngestEpisode}
                    onBulkIngest={handleBulkIngest}
                    onGitAdrIngest={handleGitAdrIngest}
                    onDownloadCypher={handleExportCypher}
                    onDownloadFile={downloadTextFile}
                    onExportSnapshot={handleExportSnapshot}
                    onImportSnapshot={handleImportSnapshot}
                  />
                </motion.div>
              )}

              {activeView === 'benchmarks' && (
                <motion.div
                  key="view-benchmarks"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                >
                  <BenchmarksView taskQuery={workspace.taskQuery} compiled={compiled} />
                </motion.div>
              )}
            </AnimatePresence>
          </main>

          {/* Quiet Architectural Footer with Studio Theme Switch */}
          <footer className="border-t" style={{ borderColor: 'var(--hairline)', backgroundColor: 'var(--surface-bar)' }}>
            <div className="max-w-[1360px] mx-auto px-4 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex flex-wrap items-center gap-3" style={{ color: 'var(--ink-secondary)' }}>
                <span className="font-medium" style={{ color: 'var(--ink-primary)' }}>
                  fkskyo
                </span>
                <span aria-hidden="true">·</span>
                <span>Bi-Temporal Context Compiler for Relate by Neo4j</span>
              </div>

              <div className="flex items-center gap-4">
                <span className="hidden sm:inline font-mono text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                  Keys 1–4 · ⌘K Search · T Theme
                </span>
                <button
                  type="button"
                  data-testid="theme-toggle-btn"
                  onClick={handleToggleTheme}
                  aria-label={theme === 'washi' ? 'Switch to Moonlit Sumi theme' : 'Switch to Daylight Washi theme'}
                  className="btn-hairline h-8 px-3 rounded-lg inline-flex items-center gap-2 text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  {theme === 'washi' ? (
                    <>
                      <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Moonlit Sumi</span>
                    </>
                  ) : (
                    <>
                      <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Daylight Washi</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </footer>
        </div>

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onSelectView={setActiveView}
          onJumpToCompareAdr={handleJumpToCompareAdr}
          onJumpToWhatIfAdr={handleJumpToWhatIfAdr}
        />
      </div>
    </MotionConfig>
  );
}
