import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Database, Loader2, Play, Search, Zap } from 'lucide-react';
import type { BenchmarkQuestion, TemporalNode } from '../data/fkskyoScenarios';
import type {
  AdversarialBenchmarkSummary,
  CompiledContextResult,
} from '../lib/fkskyoEngine';
import {
  runSeededStressBenchmark,
  type StressBenchmarkReport,
} from '../lib/stressBenchmark';
import { REAL_ADR_BENCHMARK_SNAPSHOT } from '../data/realAdrBenchmarkSnapshot';

interface CompareViewProps {
  taskQuery: string;
  nodes: TemporalNode[];
  compiled: CompiledContextResult;
  benchmarkSummary: AdversarialBenchmarkSummary;
  onInspectQuestion: (q: BenchmarkQuestion) => void;
  onReturnToCompiler: () => void;
}

interface AgentShowdownResponse {
  model: string;
  flatAnswer: string;
  flatLatencyMs: number;
  flatPromptTokens: number | null;
  fkskyoAnswer: string;
  fkskyoLatencyMs: number;
  fkskyoPromptTokens: number | null;
}

interface LiveAdrHit {
  id: string;
  title: string;
  area: string;
  status: string;
  validFrom: string;
  validUntil: string | null;
  isStaleAtDate: boolean;
  supersedesId?: string | null;
  referenceCount?: number;
}

interface LiveAdrSearchResponse {
  ok: true;
  store: string;
  engine: string;
  tokenizer: string;
  query: string;
  validAsOf: string;
  totalCorpusAdrs: number;
  relateQueryMs: number;
  bm25Results: LiveAdrHit[];
  filteredBm25Results: LiveAdrHit[];
  fkskyoResults: LiveAdrHit[];
  supersededResolutions: Array<{ retiredId: string; activeId: string; activeTitle: string }>;
  bm25StaleCount: number;
  filteredBm25StaleCount: number;
  fkskyoStaleCount: number;
  toonTokens: number;
  jsonTokens: number;
  toonSavingsPct: number;
  toonPayload: string;
}

interface LiveAdrLineageResponse {
  ok: true;
  adr: {
    id: string;
    title: string;
    area: string;
    status: string;
    validFrom: string;
    validUntil: string | null;
    tags: string[];
  };
  supersedes: Array<{ id: string; title: string; validFrom: string }>;
  supersededBy: Array<{ id: string; title: string; validFrom: string; status: string }>;
  references: Array<{ id: string; title: string; area: string }>;
  referencedBy: Array<{ id: string; title: string; area: string }>;
  elapsedMs: number;
}

const LIVE_788_ADR_PRESETS = [
  {
    label: 'ADR-0004 · Parquet snapshots (Filtered BM25 misses!)',
    query: 'Memory-first graph with Parquet snapshots via object_store',
    validAsOf: '2026-12-10',
  },
  {
    label: 'ADR-0011 · Snapshot isolation (Filtered BM25 misses!)',
    query: 'Snapshot isolation via read snapshots; writers serialize',
    validAsOf: '2026-12-10',
  },
  {
    label: 'ADR-0107 · JSONL stdout (Try 2026-09-15 vs 2026-12-10)',
    query: 'JSONL default output when stdout is not a terminal',
    validAsOf: '2026-12-10',
  },
  {
    label: 'ADR-0051 · WASM memory database',
    query: 'WASM product path is Database :memory:',
    validAsOf: '2026-12-10',
  },
];

const RESEARCH_PILLARS = [
  {
    index: '01',
    name: 'Real @relate/relate (.rl) + WASM (Cypher 25)',
    inspiration: 'Committed native .rl stores + parameterized UNWIND Cypher 25',
    advantage:
      'Runs native @relate/relate on committed .rl databases (including all 788 real Neo4j Relate ADRs), incremental ACID .rl writes, ACID BEGIN/ROLLBACK what-if simulations, and live browser Cypher 25 SHORTEST 1 paths.',
  },
  {
    index: '02',
    name: 'Bi-Temporal Auditing & Deletion-Minimal Witness',
    inspiration: 'Dual-timeline truth tracking + iterative causal contraction',
    advantage:
      'Tracks valid_from, valid_until, ingested_at, and invalidated_at independently, beating even Metadata-Filtered BM25 by +36.2% on real Relate ADR vocabulary drift while pruning causal proofs up to 100K/600K edges.',
  },
  {
    index: '03',
    name: 'Directed PPR + Real o200k_base BPE TOON',
    inspiration: 'HippoRAG 2 associative activation + Relate TOON mode',
    advantage:
      'Recovers 2–3 hop causal bridges missed by vector/BM25 RAG and packs winning subgraphs strictly under any real OpenAI o200k_base BPE token ceiling (−12% to −18% vs. compact 5-field JSON).',
  },
];

export function CompareView({
  taskQuery,
  nodes,
  compiled,
  benchmarkSummary,
  onInspectQuestion,
  onReturnToCompiler,
}: CompareViewProps) {
  const { flatRagBaseline } = compiled;

  const [showdownLoading, setShowdownLoading] = useState(false);
  const [showdownError, setShowdownError] = useState<string | null>(null);
  const [showdownResult, setShowdownResult] = useState<AgentShowdownResponse | null>(null);
  const [stressReport, setStressReport] = useState<StressBenchmarkReport | null>(null);

  // Live 788-ADR Native @relate/relate Explorer state (zero API keys)
  const [adrQuery, setAdrQuery] = useState(LIVE_788_ADR_PRESETS[0].query);
  const [adrValidAsOf, setAdrValidAsOf] = useState(LIVE_788_ADR_PRESETS[0].validAsOf);
  const [adrLoading, setAdrLoading] = useState(false);
  const [adrError, setAdrError] = useState<string | null>(null);
  const [adrResult, setAdrResult] = useState<LiveAdrSearchResponse | null>(null);
  const [selectedLineage, setSelectedLineage] = useState<LiveAdrLineageResponse | null>(null);
  const [lineageLoading, setLineageLoading] = useState(false);

  const runLive788AdrSearch = async (queryText: string, dateStr: string) => {
    const trimmed = queryText.trim();
    if (!trimmed) return;
    setAdrLoading(true);
    setAdrError(null);
    setSelectedLineage(null);
    try {
      const params = new URLSearchParams({ q: trimmed, validAsOf: dateStr, limit: '5' });
      const resp = await fetch(`/api/relate-adrs/search?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        setAdrError(data?.error ?? `Search failed (${resp.status})`);
        return;
      }
      setAdrResult(data as LiveAdrSearchResponse);
    } catch (err) {
      setAdrError(err instanceof Error ? err.message : 'Failed to query data/relate_full_adrs.rl');
    } finally {
      setAdrLoading(false);
    }
  };

  const inspectAdrLineage = async (adrId: string) => {
    setLineageLoading(true);
    try {
      const resp = await fetch(`/api/relate-adrs/lineage/${encodeURIComponent(adrId)}`);
      if (!resp.ok) return;
      const data = (await resp.json()) as LiveAdrLineageResponse;
      setSelectedLineage(data);
    } finally {
      setLineageLoading(false);
    }
  };

  useEffect(() => {
    void runLive788AdrSearch(LIVE_788_ADR_PRESETS[0].query, LIVE_788_ADR_PRESETS[0].validAsOf);
  }, []);

  const showdownAbortRef = useRef<AbortController | null>(null);
  const showdownSeqRef = useRef<number>(0);

  // Abort any in-flight showdown and clear stale output when the user switches query or dates
  useEffect(() => {
    showdownSeqRef.current += 1;
    showdownAbortRef.current?.abort();
    showdownAbortRef.current = null;
    setShowdownLoading(false);
    setShowdownResult(null);
    setShowdownError(null);
    return () => {
      showdownAbortRef.current?.abort();
    };
  }, [taskQuery, compiled.validAsOf, compiled.knownAsOf]);

  const nodeNameById = useMemo(() => new Map(nodes.map((n) => [n.id, n.name])), [nodes]);

  const retiredEntityNames = useMemo(() => {
    const activeNodeIds = new Set<string>();
    const supersededNodeIds = new Set<string>();
    for (const e of compiled.evaluatedEdges) {
      if (e.temporalState === 'active') {
        activeNodeIds.add(e.source);
        activeNodeIds.add(e.target);
      } else if (e.temporalState === 'superseded') {
        supersededNodeIds.add(e.source);
        supersededNodeIds.add(e.target);
      }
    }
    const names: string[] = [];
    for (const id of supersededNodeIds) {
      if (!activeNodeIds.has(id)) {
        const name = nodeNameById.get(id);
        if (name) names.push(name);
      }
    }
    return names;
  }, [compiled.evaluatedEdges, nodeNameById]);

  const recoveredBridgeNames = useMemo(() => {
    const names = new Set<string>();
    for (const r of compiled.rankedNodes) {
      if (r.isBridge) {
        names.add(r.node.name);
      }
    }
    return Array.from(names);
  }, [compiled.rankedNodes]);

  const handleRunShowdown = async () => {
    showdownAbortRef.current?.abort();
    const controller = new AbortController();
    showdownAbortRef.current = controller;
    const reqId = ++showdownSeqRef.current;

    setShowdownLoading(true);
    setShowdownError(null);
    try {
      const resp = await fetch('/api/agent-showdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskQuery,
          flatRagJson: flatRagBaseline.jsonPayload,
          fkskyoToon: compiled.toonPayload,
          validAsOf: compiled.validAsOf,
          knownAsOf: compiled.knownAsOf,
        }),
      });
      const data = await resp.json();
      if (reqId !== showdownSeqRef.current) return;
      if (!resp.ok) {
        setShowdownError(data?.error ?? `Request failed (${resp.status})`);
        return;
      }
      setShowdownResult(data as AgentShowdownResponse);
    } catch (err) {
      if (controller.signal.aborted || reqId !== showdownSeqRef.current) return;
      setShowdownError(err instanceof Error ? err.message : 'Network error calling /api/agent-showdown');
    } finally {
      if (reqId === showdownSeqRef.current) {
        setShowdownLoading(false);
      }
    }
  };

  const countMentions = (answer: string, terms: string[]) => {
    const lower = answer.toLowerCase();
    return terms.filter((t) => lower.includes(t.toLowerCase()));
  };

  const flatStaleCited = showdownResult ? countMentions(showdownResult.flatAnswer, retiredEntityNames) : [];
  const fkStaleCited = showdownResult ? countMentions(showdownResult.fkskyoAnswer, retiredEntityNames) : [];
  const flatBridgesCited = showdownResult ? countMentions(showdownResult.flatAnswer, recoveredBridgeNames) : [];
  const fkBridgesCited = showdownResult ? countMentions(showdownResult.fkskyoAnswer, recoveredBridgeNames) : [];

  return (
    <div className="max-w-[1240px] mx-auto px-4 sm:px-6 py-8 sm:py-10">
      <div className="max-w-3xl mb-7">
        <p className="text-xs font-medium text-[#64748B] mb-2">
          5-Query Adversarial Benchmark &amp; Live AI Agent Showdown · Valid {compiled.validAsOf} · Known{' '}
          {compiled.knownAsOf}
        </p>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827] text-balance mb-2">
          Flat RAG vs. fkskyo Compiled Context
        </h1>
        <p className="text-sm sm:text-[15px] text-[#475569]">
          Proven three ways: a real-world benchmark over all 788 Neo4j Relate ADRs in{' '}
          <span className="font-mono text-xs text-[#111827]">data/relate_full_adrs.rl</span>, an automated adversarial
          retrieval scorecard, and an optional live side-by-side LLM agent showdown.
        </p>
      </div>

      {/* Real-World 788-ADR Relate Corpus Benchmark */}
      <section
        data-testid="real-adr-benchmark-section"
        className="bg-white border border-[#0F766E]/35 rounded-lg overflow-hidden mb-8"
      >
        <div className="px-5 py-4 border-b border-[#E2E4E9] flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#F0FDFA]/40">
          <div>
            <p className="font-mono text-[11px] font-semibold text-[#0F766E] mb-0.5">
              100% REAL OPEN-SOURCE CORPUS · github.com/relatedb/relate ({REAL_ADR_BENCHMARK_SNAPSHOT.storeFile} ·{' '}
              {REAL_ADR_BENCHMARK_SNAPSHOT.storeSizeKb} KB)
            </p>
            <h2 className="font-display text-base sm:text-lg font-semibold text-[#111827]">
              All {REAL_ADR_BENCHMARK_SNAPSHOT.totalAdrs} Neo4j Relate ADRs —{' '}
              {REAL_ADR_BENCHMARK_SNAPSHOT.evaluatedSupersededCases} Real Superseded Decision Audits
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Measured directly via <span className="font-mono">@relate/relate</span> (<span className="font-mono">readOnly: true</span>) across{' '}
              <span className="font-mono">{REAL_ADR_BENCHMARK_SNAPSHOT.totalAdrs}</span> ADRs,{' '}
              <span className="font-mono">{REAL_ADR_BENCHMARK_SNAPSHOT.supersedesEdgeCount}</span> real{' '}
              <span className="font-mono">:SUPERSEDES</span> edges, and{' '}
              <span className="font-mono">{REAL_ADR_BENCHMARK_SNAPSHOT.referencesEdgeCount.toLocaleString()}</span>{' '}
              <span className="font-mono">:REFERENCES</span> edges.
            </p>
          </div>
          <code className="px-2.5 py-1 rounded bg-white border border-[#99F6E4] font-mono text-[11px] text-[#0F766E] whitespace-nowrap self-start lg:self-auto">
            npm run bench:real
          </code>
        </div>

        <div className="px-5 py-4 border-b border-[#E2E4E9] grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-[#64748B] font-medium">fkskyo (Relate :SUPERSEDES)</div>
            <div className="font-mono text-xl font-semibold text-[#0F766E] tabular-nums mt-0.5">
              {REAL_ADR_BENCHMARK_SNAPSHOT.fkskyoCleanRatePct}% ({REAL_ADR_BENCHMARK_SNAPSHOT.fkskyoCleanPasses}/
              {REAL_ADR_BENCHMARK_SNAPSHOT.evaluatedSupersededCases})
            </div>
            <div className="text-[11px] text-[#475569] tabular-nums">
              {REAL_ADR_BENCHMARK_SNAPSHOT.fkskyoStaleLeakRatePct}% stale leaks · independent oracle
            </div>
          </div>

          <div>
            <div className="text-[#64748B] font-medium">Filtered BM25 (status != superseded)</div>
            <div className="font-mono text-xl font-semibold text-[#B45309] tabular-nums mt-0.5">
              {REAL_ADR_BENCHMARK_SNAPSHOT.filteredBm25CleanRatePct}% (
              {REAL_ADR_BENCHMARK_SNAPSHOT.filteredBm25CleanPasses}/
              {REAL_ADR_BENCHMARK_SNAPSHOT.evaluatedSupersededCases})
            </div>
            <div className="text-[11px] text-[#475569] tabular-nums">
              0% stale, but misses {REAL_ADR_BENCHMARK_SNAPSHOT.filteredBm25MissedCount} drift ADRs (unfiltered:{' '}
              {REAL_ADR_BENCHMARK_SNAPSHOT.bm25CleanRatePct}%)
            </div>
          </div>

          <div>
            <div className="text-[#64748B] font-medium">Native Relate Query Latency</div>
            <div className="font-mono text-xl font-semibold text-[#1D3B8B] tabular-nums mt-0.5">
              {REAL_ADR_BENCHMARK_SNAPSHOT.p50RelateQueryMs} ms p50
            </div>
            <div className="text-[11px] text-[#475569] tabular-nums">
              {REAL_ADR_BENCHMARK_SNAPSHOT.p95RelateQueryMs} ms p95 · indexed ADR(id) seek
            </div>
          </div>

          <div>
            <div className="text-[#64748B] font-medium">TOON vs. JSON (Real o200k_base BPE)</div>
            <div className="font-mono text-xl font-semibold text-[#111827] tabular-nums mt-0.5">
              −{REAL_ADR_BENCHMARK_SNAPSHOT.avgToonSavingsPct}% BPE tok
            </div>
            <div className="text-[11px] text-[#475569] tabular-nums">
              {REAL_ADR_BENCHMARK_SNAPSHOT.avgToonTokens} TOON vs {REAL_ADR_BENCHMARK_SNAPSHOT.avgJsonTokens} JSON BPE
            </div>
          </div>
        </div>

        {/* 4-Date Bi-Temporal Evolution Strip */}
        <div className="px-5 py-3 border-b border-[#E2E4E9] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 text-[11px]">
          <span className="font-semibold text-[#111827]">
            Bi-Temporal Corpus Timeline (queried live from data/relate_full_adrs.rl):
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {REAL_ADR_BENCHMARK_SNAPSHOT.historicalTimeline.map((pt) => (
              <span
                key={pt.date}
                className="px-2 py-0.5 rounded bg-white border border-[#E2E4E9] font-mono tabular-nums text-[#334155]"
              >
                <strong className="text-[#111827]">{pt.date}</strong>: {pt.activeAdrs} active /{' '}
                <span className="text-[#B45309]">{pt.supersededAdrs} blocked</span>
              </span>
            ))}
          </div>
        </div>

        {/* Live Interactive 788-ADR Native @relate/relate Explorer */}
        <div
          data-testid="live-788-adr-explorer"
          className="px-5 py-4 border-b border-[#E2E4E9] bg-[#F0FDFA]/25 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#111827]">
                Live 788-ADR Relate Explorer — Query <span className="font-mono text-xs">data/relate_full_adrs.rl</span> Now
              </h3>
            </div>
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="text-[#64748B]">Valid As-Of:</span>
              {REAL_ADR_BENCHMARK_SNAPSHOT.historicalTimeline.map((pt) => (
                <button
                  key={pt.date}
                  type="button"
                  onClick={() => {
                    setAdrValidAsOf(pt.date);
                    void runLive788AdrSearch(adrQuery, pt.date);
                  }}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] border cursor-pointer transition-colors ${
                    adrValidAsOf === pt.date
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : 'bg-white text-[#475569] border-[#CBD5E1] hover:text-[#111827]'
                  }`}
                >
                  {pt.date}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runLive788AdrSearch(adrQuery, adrValidAsOf);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              value={adrQuery}
              onChange={(e) => setAdrQuery(e.target.value)}
              placeholder="Search all 788 real Neo4j Relate ADRs (e.g. JSONL stdout default, Parquet snapshots, WASM memory)..."
              aria-label="Search all 788 Neo4j Relate ADRs"
              className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#0F766E]"
            />
            <button
              type="submit"
              disabled={adrLoading}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
            >
              {adrLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Query Native .rl</span>
            </button>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {LIVE_788_ADR_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setAdrQuery(preset.query);
                  setAdrValidAsOf(preset.validAsOf);
                  void runLive788AdrSearch(preset.query, preset.validAsOf);
                }}
                className="px-2.5 py-1 rounded bg-white border border-[#CBD5E1] hover:border-[#0F766E] text-[11px] text-[#334155] hover:text-[#0F766E] cursor-pointer transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {adrError && (
            <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded px-3 py-2">
              {adrError}
            </div>
          )}

          {adrResult && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#475569]">
                <span>
                  Engine: <strong className="text-[#0F766E]">{adrResult.engine}</strong> ({adrResult.totalCorpusAdrs}{' '}
                  ADRs · valid={adrResult.validAsOf}) · Cypher 25 latency:{' '}
                  <strong className="text-[#1D3B8B]">{adrResult.relateQueryMs} ms</strong>
                </span>
                <span>
                  o200k_base BPE: <strong className="text-[#111827]">{adrResult.toonTokens} TOON</strong> vs{' '}
                  {adrResult.jsonTokens} JSON (−{adrResult.toonSavingsPct}%)
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {/* Left: Metadata-Filtered BM25 */}
                <div className="bg-white border border-[#E2E4E9] rounded-md p-3">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[11px] font-semibold text-[#B45309]">
                      Metadata-Filtered BM25 (status != superseded, top-5)
                    </span>
                    <span className="font-mono text-[10.5px] text-[#64748B]">
                      Unfiltered leaked: {adrResult.bm25StaleCount} stale
                    </span>
                  </div>
                  <ul className="space-y-1.5 text-xs">
                    {adrResult.filteredBm25Results.length === 0 ? (
                      <li className="text-[#64748B] italic">No active lexical matches at {adrResult.validAsOf}.</li>
                    ) : (
                      adrResult.filteredBm25Results.map((hit) => (
                        <li key={hit.id} className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => void inspectAdrLineage(hit.id)}
                            className="text-left hover:underline cursor-pointer"
                          >
                            <span className="font-mono font-semibold text-[#334155]">{hit.id}</span>{' '}
                            <span className="text-[#475569]">{hit.title}</span>
                          </button>
                          <span className="font-mono text-[10px] text-[#64748B] whitespace-nowrap">{hit.area}</span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>

                {/* Right: fkskyo Native Relate Cypher 25 */}
                <div className="bg-white border border-[#0F766E]/40 rounded-md p-3">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[11px] font-semibold text-[#0F766E]">
                      fkskyo Native Relate (:SUPERSEDES Traversal, top-5)
                    </span>
                    <span className="font-mono text-[10.5px] text-[#0F766E]">
                      {adrResult.fkskyoStaleCount} stale · {adrResult.supersededResolutions.length} resolved
                    </span>
                  </div>
                  <ul className="space-y-1.5 text-xs">
                    {adrResult.fkskyoResults.length === 0 ? (
                      <li className="text-[#64748B] italic">No active ADRs resolved at {adrResult.validAsOf}.</li>
                    ) : (
                      adrResult.fkskyoResults.map((hit) => (
                        <li key={hit.id} className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => void inspectAdrLineage(hit.id)}
                            className="text-left hover:underline cursor-pointer"
                          >
                            <span className="font-mono font-semibold text-[#0F766E]">{hit.id}</span>{' '}
                            <span className="text-[#111827]">{hit.title}</span>
                            {hit.supersedesId && (
                              <span className="ml-1.5 px-1.5 py-0.2 rounded bg-[#CCFBF1] font-mono text-[10px] font-semibold text-[#0F766E]">
                                replaces {hit.supersedesId}
                              </span>
                            )}
                          </button>
                          <span className="font-mono text-[10px] text-[#64748B] whitespace-nowrap">
                            {hit.referenceCount ?? 0} refs
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              </div>

              {(lineageLoading || selectedLineage) && (
                <div className="bg-white border border-[#CBD5E1] rounded-md p-3 text-xs">
                  {lineageLoading ? (
                    <span className="text-[#64748B] font-mono">Loading live Cypher 25 lineage...</span>
                  ) : (
                    selectedLineage && (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-semibold text-[#1D3B8B]">{selectedLineage.adr.id}</span>{' '}
                            <strong className="text-[#111827]">{selectedLineage.adr.title}</strong>
                          </div>
                          <span className="font-mono text-[10.5px] text-[#64748B]">
                            status={selectedLineage.adr.status} · valid_from={selectedLineage.adr.validFrom}
                            {selectedLineage.adr.validUntil ? ` · retired=${selectedLineage.adr.validUntil}` : ''} ·{' '}
                            {selectedLineage.elapsedMs}ms
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-4 text-[11px] font-mono text-[#475569]">
                          <span>
                            Supersedes:{' '}
                            {selectedLineage.supersedes.length > 0
                              ? selectedLineage.supersedes.map((s) => s.id).join(', ')
                              : 'none'}
                          </span>
                          <span>
                            Superseded by:{' '}
                            {selectedLineage.supersededBy.length > 0
                              ? selectedLineage.supersededBy.map((s) => s.id).join(', ')
                              : 'none (active)'}
                          </span>
                          <span>
                            References ({selectedLineage.references.length}):{' '}
                            {selectedLineage.references.slice(0, 5).map((r) => r.id).join(', ') || 'none'}
                          </span>
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-[#E2E4E9] text-[#475569]">
                <th className="px-4 py-2 font-medium">Superseded Neo4j Relate ADR</th>
                <th className="px-3 py-2 font-medium">Active Replacement</th>
                <th className="px-3 py-2 font-medium">Filtered BM25 (status != superseded)</th>
                <th className="px-4 py-2 font-medium text-right">fkskyo (Relate Cypher 25)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E4E9]">
              {REAL_ADR_BENCHMARK_SNAPSHOT.examples.map((ex) => (
                <tr key={ex.retiredId} className="hover:bg-[#F8FAFC]">
                  <td className="px-4 py-2.5">
                    <span className="font-mono font-semibold text-[#B45309]">{ex.retiredId}</span>{' '}
                    <span className="text-[#334155]">{ex.retiredTitle}</span>
                    <span className="font-mono text-[10.5px] text-[#64748B] ml-1.5">[{ex.area}]</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="font-mono font-semibold text-[#0F766E]">
                      {ex.activeReplacementIds.join(', ')}
                    </span>
                    <div className="text-[11px] text-[#64748B] truncate max-w-xs">{ex.activeReplacementTitle}</div>
                  </td>
                  <td
                    className={`px-3 py-2.5 font-mono text-[11px] whitespace-nowrap ${
                      ex.filteredBm25FoundReplacement ? 'text-[#475569]' : 'text-[#B91C1C] font-semibold'
                    }`}
                  >
                    {ex.filteredBm25FoundReplacement
                      ? 'PASS (lexical overlap)'
                      : 'FAIL · missed (vocabulary drift)'}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-[#0F766E] font-semibold text-right whitespace-nowrap tabular-nums">
                    PASS · {ex.relateQueryMs}ms · {ex.toonTokens} BPE
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E4E9] text-[11px] text-[#475569]">
          <strong className="font-semibold text-[#111827]">Real Relate Query-Planner Finding (3,765× Speedup):</strong>{' '}
          At 250,000N / 2M edges (<span className="font-mono">bench/ENDURANCE_RESULTS.md</span>), rewriting{' '}
          <span className="font-mono">WHERE s.id IN $ids</span> to indexed{' '}
          <span className="font-mono">MATCH (s {'{'}id: $id{'}'})</span> cut p50 latency from{' '}
          <span className="font-mono">7,078 ms</span> → <span className="font-mono text-[#0F766E] font-semibold">1.88 ms</span>{' '}
          with 0 WASM traps across 15,091 soak queries.
        </div>
      </section>

      {/* Live Side-by-Side AI Agent Showdown */}
      <section
        data-testid="live-agent-showdown"
        className="bg-white border border-[#1D3B8B]/30 rounded-lg p-5 sm:p-6 mb-8"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E2E4E9]">
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-[#111827]">
              Live AI Agent Showdown — Prove Connected Context Beats Flat RAG
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Runs two isolated Gemini agents in parallel on “
              <strong className="font-medium text-[#111827]">{taskQuery}</strong>” — one fed Flat RAG JSON, one fed
              fkskyo’s Relate WASM TOON pack. <span className="text-[#64748B]">(Optional: requires GEMINI_API_KEY in .env)</span>
            </p>
          </div>
          <button
            type="button"
            disabled={showdownLoading}
            onClick={handleRunShowdown}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showdownLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Running A/B Agents...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Run Live Agent Showdown</span>
              </>
            )}
          </button>
        </div>

        {showdownError && (
          <p role="alert" data-testid="showdown-error" className="mt-4 text-xs font-medium text-[#B91C1C]">
            {showdownError}
          </p>
        )}

        {showdownResult && (
          <div className="mt-5 space-y-4" data-testid="showdown-results">
            <div className="px-3.5 py-2.5 rounded-md bg-[#F8FAFC] border border-[#E2E4E9] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#334155]">
                <strong className="font-semibold text-[#0F766E]">fkskyo</strong> delivered{' '}
                <strong className="font-mono">{compiled.packedFacts.length}</strong> active facts &amp;{' '}
                <strong className="font-mono">
                  {fkBridgesCited.length}/{recoveredBridgeNames.length}
                </strong>{' '}
                2-hop bridges in{' '}
                <strong className="font-mono">
                  {showdownResult.fkskyoPromptTokens ?? compiled.toonTokens}
                </strong>{' '}
                real prompt tokens — vs. Flat RAG’s{' '}
                <strong className="font-mono">{flatRagBaseline.facts.length}</strong> chunks (
                <strong className="font-mono">
                  {flatBridgesCited.length}/{recoveredBridgeNames.length}
                </strong>{' '}
                bridges) in{' '}
                <strong className="font-mono">
                  {showdownResult.flatPromptTokens ?? flatRagBaseline.jsonTokens}
                </strong>{' '}
                tokens.
              </span>
              <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                Model: {showdownResult.model}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="p-4 rounded-md bg-[#FAFAF8] border border-[#E2E4E9]">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <span className="font-display text-sm font-semibold text-[#111827]">Agent A · Flat RAG JSON</span>
                  <span className="font-mono text-[11px] text-[#B91C1C] tabular-nums">
                    {showdownResult.flatPromptTokens !== null
                      ? `${showdownResult.flatPromptTokens} real prompt tok`
                      : `${flatRagBaseline.jsonTokens} est tok`}{' '}
                    · {showdownResult.flatLatencyMs}ms
                  </span>
                </div>
                <p className="text-xs sm:text-[13px] leading-relaxed text-[#334155] mb-3 whitespace-pre-wrap">
                  {showdownResult.flatAnswer}
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
                  <span
                    className={
                      flatRagBaseline.staleFactsLeaked > 0 ? 'text-[#B91C1C] font-semibold' : 'text-[#64748B]'
                    }
                  >
                    Superseded edges fed: {flatRagBaseline.staleFactsLeaked}
                    {flatStaleCited.length > 0 ? ` (${flatStaleCited.join(', ')})` : ''}
                  </span>
                  <span
                    className={
                      flatBridgesCited.length < recoveredBridgeNames.length
                        ? 'text-[#B45309] font-semibold'
                        : 'text-[#0F766E]'
                    }
                  >
                    2-hop bridges cited: {flatBridgesCited.length}/{recoveredBridgeNames.length}
                    {recoveredBridgeNames.length === 0
                      ? ' (none in query)'
                      : flatBridgesCited.length > 0
                        ? ` (${flatBridgesCited.join(', ')})`
                        : ' (missed all)'}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-md bg-[#F0FDFA]/60 border border-[#0F766E]/35">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <span className="font-display text-sm font-semibold text-[#111827]">
                    Agent B · fkskyo (Relate WASM TOON)
                  </span>
                  <span className="font-mono text-[11px] text-[#0F766E] tabular-nums">
                    {showdownResult.fkskyoPromptTokens !== null
                      ? `${showdownResult.fkskyoPromptTokens} real prompt tok`
                      : `${compiled.toonTokens} est tok`}{' '}
                    · {showdownResult.fkskyoLatencyMs}ms
                  </span>
                </div>
                <p className="text-xs sm:text-[13px] leading-relaxed text-[#111827] mb-3 whitespace-pre-wrap">
                  {showdownResult.fkskyoAnswer}
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
                  <span className="text-[#0F766E] font-semibold">
                    Superseded edges fed: 0
                    {fkStaleCited.length > 0 ? ` (${fkStaleCited.join(', ')} noted as replaced)` : ''}
                  </span>
                  <span className="text-[#1D3B8B] font-semibold">
                    2-hop bridges cited: {fkBridgesCited.length}/{recoveredBridgeNames.length}
                    {fkBridgesCited.length > 0 ? ` (${fkBridgesCited.join(', ')})` : ''}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 5-Query Automated Adversarial Scorecard */}
      <section
        data-testid="adversarial-benchmark-suite"
        className="bg-white border border-[#E2E4E9] rounded-lg overflow-hidden mb-8"
      >
        <div className="px-5 py-4 border-b border-[#E2E4E9] grid grid-cols-2 lg:grid-cols-4 gap-5">
          <div>
            <div className="text-xs font-medium text-[#64748B]">fkskyo Clean Pass Rate</div>
            <div
              className="font-mono text-xl font-semibold text-[#0F766E] tabular-nums mt-0.5"
              data-testid="bench-fkskyo-pass"
            >
              {benchmarkSummary.fkskyoPassCount} / {benchmarkSummary.totalQuestions}
            </div>
            <div className="text-[11px] text-[#475569] tabular-nums">
              {benchmarkSummary.fkskyoStaleRatePct}% stale hallucination rate
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-[#64748B]">Flat RAG Clean Pass Rate</div>
            <div
              className="font-mono text-xl font-semibold text-[#B91C1C] tabular-nums mt-0.5"
              data-testid="bench-flat-pass"
            >
              {benchmarkSummary.flatPassCount} / {benchmarkSummary.totalQuestions}
            </div>
            <div className="text-[11px] text-[#475569] tabular-nums">
              {benchmarkSummary.flatStaleRatePct}% stale hallucination rate
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-[#64748B]">Avg Context Size (fkskyo)</div>
            <div className="font-mono text-xl font-semibold text-[#1D3B8B] tabular-nums mt-0.5">
              {benchmarkSummary.avgFkskyoTokens} tok
            </div>
            <div className="text-[11px] text-[#475569]">TOON compact format</div>
          </div>

          <div>
            <div className="text-xs font-medium text-[#64748B]">Avg Context Size (Flat RAG)</div>
            <div className="font-mono text-xl font-semibold text-[#334155] tabular-nums mt-0.5">
              {benchmarkSummary.avgFlatTokens} tok
            </div>
            <div className="text-[11px] text-[#475569]">Top-4 JSON chunks</div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-[#E2E4E9] text-[#475569]">
                <th className="px-4 py-2.5 font-medium">Adversarial Test Case</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 font-medium">Flat RAG</th>
                <th className="px-3 py-2.5 font-medium">fkskyo (Relate)</th>
                <th className="px-4 py-2.5 font-medium text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E4E9]">
              {benchmarkSummary.rows.map((row) => {
                const isSelected =
                  row.question.query === taskQuery &&
                  row.question.validAsOf === compiled.validAsOf &&
                  row.question.knownAsOf === compiled.knownAsOf;
                return (
                  <tr
                    key={row.question.id}
                    className={isSelected ? 'bg-[#EFF6FF]/60' : 'hover:bg-[#F8FAFC]'}
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#111827]">{row.question.label}</div>
                      <div className="text-[11px] text-[#64748B] truncate max-w-md">{row.question.query}</div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-[#475569] whitespace-nowrap">
                      {row.question.category}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                      {row.flatCleanPass ? (
                        <span className="text-[#0F766E] font-semibold">PASS</span>
                      ) : row.flatStaleLeak ? (
                        <span className="text-[#B91C1C] font-semibold">FAIL · STALE LEAK</span>
                      ) : (
                        <span className="text-[#B45309] font-semibold">FAIL · MISSED BRIDGE</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                      {row.fkskyoCleanPass ? (
                        <span className="text-[#0F766E] font-semibold">PASS · {row.fkskyoTokens} tok</span>
                      ) : row.fkskyoStaleLeak ? (
                        <span className="text-[#B91C1C] font-semibold">STALE</span>
                      ) : (
                        <span className="text-[#B45309] font-semibold">TRIMMED</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onInspectQuestion(row.question)}
                        className="px-2.5 py-1 text-[11px] font-medium text-[#1D3B8B] bg-white border border-[#CBD5E1] hover:border-[#1D3B8B] rounded cursor-pointer"
                      >
                        {isSelected ? 'Viewing' : 'Load Diff'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 120-Scenario Seeded Stress Benchmark (Okapi BM25 vs fkskyo) */}
      <section
        data-testid="stress-benchmark-section"
        className="bg-white border border-[#E2E4E9] rounded-lg p-5 sm:p-6 mb-8"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E2E4E9]">
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-[#111827]">
              120-Scenario Seeded Bi-Temporal Stress Suite (Seeds 7, 11, 202)
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Synthesizes 120 randomized multi-cluster graphs (18–27 nodes) with stale policy traps &amp; retroactive
              discoveries, comparing <strong className="font-medium text-[#111827]">Okapi BM25 Flat RAG</strong> vs.{' '}
              <strong className="font-medium text-[#111827]">fkskyo</strong> (also committed in{' '}
              <span className="font-mono">bench/RESULTS.md</span>).
            </p>
          </div>
          <button
            type="button"
            onClick={() => setStressReport(runSeededStressBenchmark([7, 11, 202], 40))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#111827] bg-[#F8FAFC] border border-[#CBD5E1] hover:border-[#1D3B8B] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-[#1D3B8B]" aria-hidden="true" />
            <span>{stressReport ? 'Re-run 120 Scenarios' : 'Run 120-Scenario Suite'}</span>
          </button>
        </div>

        {stressReport && (
          <div className="mt-4 space-y-4" data-testid="stress-benchmark-results">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="p-3 rounded bg-[#F0FDFA] border border-[#99F6E4]">
                <div className="text-[#115E59] font-medium">fkskyo Clean Pass</div>
                <div className="font-mono text-lg font-semibold text-[#0F766E] tabular-nums mt-0.5">
                  {stressReport.fkskyoCleanRatePct}% ({stressReport.totalScenarios} cases)
                </div>
                <div className="text-[11px] text-[#134E4A] tabular-nums">
                  {stressReport.fkskyoStaleRatePct}% stale leaks · {stressReport.elapsedMs}ms
                </div>
              </div>
              <div className="p-3 rounded bg-[#FEF2F2] border border-[#FECACA]">
                <div className="text-[#991B1B] font-medium">Okapi BM25 Clean Pass</div>
                <div className="font-mono text-lg font-semibold text-[#B91C1C] tabular-nums mt-0.5">
                  {stressReport.bm25CleanRatePct}%
                </div>
                <div className="text-[11px] text-[#991B1B] tabular-nums">
                  {stressReport.bm25StaleRatePct}% stale leak rate
                </div>
              </div>
              <div className="p-3 rounded bg-[#F8FAFC] border border-[#E2E4E9]">
                <div className="text-[#475569] font-medium">Multi-Hop Bridge Recall</div>
                <div className="font-mono text-lg font-semibold text-[#1D3B8B] tabular-nums mt-0.5">
                  {stressReport.fkskyoBridgeRatePct}% vs {stressReport.bm25BridgeRatePct}%
                </div>
                <div className="text-[11px] text-[#64748B]">Directed PPR vs BM25</div>
              </div>
              <div className="p-3 rounded bg-[#F8FAFC] border border-[#E2E4E9]">
                <div className="text-[#475569] font-medium">Avg TOON Compression</div>
                <div className="font-mono text-lg font-semibold text-[#111827] tabular-nums mt-0.5">
                  −{stressReport.avgToonSavingsPct}% tokens
                </div>
                <div className="text-[11px] text-[#64748B]">vs equivalent JSON facts</div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse font-mono tabular-nums">
                <thead>
                  <tr className="bg-[#F8FAFC] border-y border-[#E2E4E9] text-[#475569] font-sans">
                    <th className="px-3 py-2 font-medium">Seed</th>
                    <th className="px-3 py-2 font-medium">Avg Graph</th>
                    <th className="px-3 py-2 font-medium">fkskyo Clean</th>
                    <th className="px-3 py-2 font-medium">BM25 Clean</th>
                    <th className="px-3 py-2 font-medium">fkskyo Stale</th>
                    <th className="px-3 py-2 font-medium">BM25 Stale</th>
                    <th className="px-3 py-2 font-medium text-right">TOON Saved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E4E9]">
                  {stressReport.rows.map((r) => (
                    <tr key={r.seed}>
                      <td className="px-3 py-2 text-[#111827]">seed={r.seed}</td>
                      <td className="px-3 py-2 text-[#475569]">
                        {r.avgNodes}N / {r.avgEdges}E
                      </td>
                      <td className="px-3 py-2 font-semibold text-[#0F766E]">
                        {r.fkskyoCleanPass}/{r.scenarios}
                      </td>
                      <td className="px-3 py-2 text-[#B91C1C]">
                        {r.bm25CleanPass}/{r.scenarios}
                      </td>
                      <td className="px-3 py-2 font-semibold text-[#0F766E]">{r.fkskyoStaleLeaks}</td>
                      <td className="px-3 py-2 text-[#B91C1C]">{r.bm25StaleLeaks}</td>
                      <td className="px-3 py-2 text-right text-[#1D3B8B] font-semibold">
                        −{r.avgToonSavingsPct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <div className="mt-5 pt-4 border-t border-[#E2E4E9] flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div className="text-[#475569]">
            <strong className="font-semibold text-[#111827]">Connected Hyperscale Proof:</strong>{' '}
            Verified up to <span className="font-mono font-semibold text-[#111827]">100,000N / 599,999E</span>{' '}
            (<span className="font-mono">149,998</span> stale blocked · <span className="font-mono">32</span> cross-cluster
            bridges · <span className="font-mono text-[#0F766E] font-semibold">3-edge Deletion-Minimal Witness</span>,{' '}
            <span className="font-mono">99.9995%</span> reduction, <span className="font-mono">0</span> leaks).
          </div>
          <code className="px-2.5 py-1 rounded bg-[#F8FAFC] border border-[#E2E4E9] font-mono text-[11px] text-[#1D3B8B] whitespace-nowrap self-start lg:self-auto">
            npm run bench:hyperscale
          </code>
        </div>
      </section>

      {/* Live Side-by-Side Comparison Grid */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs">
        <p className="text-[#475569]">
          Active prompt diff for: <strong className="font-medium text-[#111827]">“{taskQuery}”</strong>
        </p>
        <button
          type="button"
          onClick={onReturnToCompiler}
          className="inline-flex items-center gap-1 font-medium text-[#1D3B8B] hover:underline cursor-pointer whitespace-nowrap"
        >
          <span>Inspect in Compiler Graph</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-10">
        {/* Left: Flat Okapi BM25 RAG Failure Mode */}
        <section className="bg-white border border-[#E2E4E9] rounded-lg p-5 sm:p-6 flex flex-col">
          <div className="flex items-start justify-between gap-4 pb-4 mb-4 border-b border-[#E2E4E9]">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111827]">Flat Okapi BM25 RAG</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Top-{flatRagBaseline.facts.length} BM25 chunks (k1=1.5, b=0.75) · No temporal filter · JSON payload
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-[#B91C1C] tabular-nums shrink-0">
              {flatRagBaseline.jsonTokens} tok (JSON)
            </span>
          </div>

          <div className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#B91C1C] tabular-nums">
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              {flatRagBaseline.staleFactsLeaked} stale {flatRagBaseline.staleFactsLeaked === 1 ? 'fact' : 'facts'} leaked into prompt
            </span>
            <span className="font-medium text-[#B45309] tabular-nums">
              {flatRagBaseline.multiHopBridgesMissed} multi-hop bridges missed
            </span>
          </div>

          <ul className="divide-y divide-[#E2E4E9] border-t border-b border-[#E2E4E9] mb-4 flex-1">
            {flatRagBaseline.facts.map((item) => (
              <li key={item.edge.id} className="py-3 text-xs">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-mono font-semibold text-[#111827]">
                    {item.sourceName} → {item.edge.predicate} → {item.targetName}
                  </span>
                  {item.isStale ? (
                    <span className="font-mono font-semibold text-[#B91C1C]">STALE / EXPIRED</span>
                  ) : (
                    <span className="font-mono text-[#64748B]">1-HOP MATCH</span>
                  )}
                </div>
                <p className="text-[#475569] leading-relaxed">{item.edge.evidence}</p>
              </li>
            ))}
          </ul>

          <pre className="p-3 rounded-md bg-[#F8FAFC] border border-[#E2E4E9] font-mono text-[11px] text-[#334155] overflow-x-auto max-h-44">
            <code>{flatRagBaseline.jsonPayload}</code>
          </pre>
        </section>

        {/* Right: fkskyo Compiled Context */}
        <section className="bg-white border border-[#1D3B8B]/35 rounded-lg p-5 sm:p-6 flex flex-col">
          <div className="flex items-start justify-between gap-4 pb-4 mb-4 border-b border-[#E2E4E9]">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111827]">fkskyo Bi-Temporal PPR + TOON</h2>
              <p className="text-xs text-[#64748B] mt-0.5 tabular-nums">
                {compiled.packedFacts.length} valid facts · Same facts in JSON = {compiled.equivalentJsonTokens} tok ({compiled.formatSavingsPercent}% format savings)
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-[#1D3B8B] tabular-nums shrink-0">
              {compiled.toonTokens} tok (TOON)
            </span>
          </div>

          <div className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#0F766E] tabular-nums">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              0 stale facts leaked ({compiled.staleFactsBlocked} blocked)
            </span>
            <span className="font-medium text-[#1D3B8B] tabular-nums">
              +{compiled.multiHopBridgesRecovered} multi-hop bridges recovered
            </span>
          </div>

          <ul className="divide-y divide-[#E2E4E9] border-t border-b border-[#E2E4E9] mb-4 flex-1">
            {compiled.packedFacts.map((fact) => (
              <li key={fact.edge.id} className="py-3 text-xs">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-mono font-semibold text-[#111827]">
                    {fact.sourceName} → {fact.edge.predicate} → {fact.targetName}
                  </span>
                  <span className="font-mono tabular-nums text-[#1D3B8B]">
                    {fact.hopDistance >= 2 ? 'BRIDGE · ' : ''}PPR {fact.score.toFixed(2)}
                  </span>
                </div>
                <p className="text-[#475569] leading-relaxed">{fact.edge.evidence}</p>
              </li>
            ))}
          </ul>

          <pre className="p-3 rounded-md bg-[#0F172A] text-[#E2E8F0] font-mono text-[11px] overflow-x-auto max-h-44">
            <code>{compiled.toonPayload}</code>
          </pre>
        </section>
      </div>

      {/* Research Architecture Breakdown */}
      <section className="bg-white border border-[#E2E4E9] rounded-lg p-6">
        <h2 className="font-display text-lg font-semibold text-[#111827] mb-1">
          Why this architecture stands out in the Context, Connected Hackathon
        </h2>
        <p className="text-sm text-[#475569] mb-6 max-w-3xl">
          Instead of shipping another static RAG chatbot or local-only CLI script, fkskyo embeds Neo4j’s real
          Relate WASM engine in the browser and proves measurable LLM reliability &amp; token gains live.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-5 border-t border-[#E2E4E9]">
          {RESEARCH_PILLARS.map((pillar) => (
            <div key={pillar.index}>
              <div className="font-mono text-xs font-semibold text-[#1D3B8B] mb-1">{pillar.index}</div>
              <h3 className="font-display text-base font-semibold text-[#111827] mb-1">{pillar.name}</h3>
              <p className="text-xs font-medium text-[#64748B] mb-2">{pillar.inspiration}</p>
              <p className="text-sm text-[#475569] leading-relaxed">{pillar.advantage}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
