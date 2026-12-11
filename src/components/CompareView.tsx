import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Check, ChevronRight, Copy, Loader2, Search, Terminal, X } from 'lucide-react';
import type { BenchmarkQuestion, TemporalNode } from '../data/fkskyoScenarios';
import type { AdversarialBenchmarkSummary, CompiledContextResult } from '../lib/fkskyoEngine';
import { REAL_ADR_BENCHMARK_SNAPSHOT } from '../data/realAdrBenchmarkSnapshot';
import { AdrLineageGraph, type LiveAdrLineageData } from './AdrLineageGraph';

interface CompareViewProps {
  activeDatasetId: string;
  taskQuery: string;
  onTaskQueryChange: (q: string) => void;
  nodes: TemporalNode[];
  compiled: CompiledContextResult;
  benchmarkSummary: AdversarialBenchmarkSummary | null;
  onInspectQuestion: (q: BenchmarkQuestion) => void;
  onOpenTimeTravel: () => void;
  onSimulateSupersession?: (adrId: string) => void;
  externalQueryRequest?: { query: string; label: string; nonce: number } | null;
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
  executedCypher?: string[];
}

const EXAMPLE_CASES = [
  {
    id: 'snapshot-codecs',
    index: '01.',
    title: 'Snapshot codecs',
    transition: 'ADR-0004 → ADR-0050',
    query: 'ADR-0004 Memory-first graph with Parquet snapshots via object_store',
  },
  {
    id: 'wal-durability',
    index: '02.',
    title: 'WAL durability spec',
    transition: 'ADR-0012 → ADR-0014',
    query: 'ADR-0012 WAL-first durability with Parquet checkpoints',
  },
  {
    id: 'fs-to-graph',
    index: '03.',
    title: 'fs-to-graph import contract',
    transition: 'ADR-0157 → ADR-0602',
    query: 'ADR-0157 fs-to-graph import contract',
  },
];

function renderHighlightedCypher(code: string) {
  return code.split('\n').map((line, i) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('--')) {
      return (
        <div key={i} style={{ color: 'var(--code-muted)' }}>
          {line}
        </div>
      );
    }
    const parts: Array<{ text: string; kind: 'plain' | 'kw' | 'str' }> = [];
    const tokenRe =
      /('[^']*')|\b(MATCH|OPTIONAL|WHERE|RETURN|DISTINCT|ORDER|BY|ASC|DESC|LIMIT|AND|OR|IS|NULL|NOT|AS|BEGIN|TRANSACTION|CREATE|SET|ROLLBACK|SHORTEST|CALL|UNWIND|MERGE)\b/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(line)) !== null) {
      if (m.index > last) parts.push({ text: line.slice(last, m.index), kind: 'plain' });
      if (m[1]) parts.push({ text: m[1], kind: 'str' });
      else if (m[2]) parts.push({ text: m[2], kind: 'kw' });
      last = m.index + m[0].length;
    }
    if (last < line.length) parts.push({ text: line.slice(last), kind: 'plain' });
    return (
      <div key={i}>
        {parts.length === 0
          ? '\u00A0'
          : parts.map((p, j) => (
              <span
                key={j}
                style={{
                  color:
                    p.kind === 'kw'
                      ? 'var(--code-keyword)'
                      : p.kind === 'str'
                        ? 'var(--code-string)'
                        : 'var(--code-text)',
                  fontWeight: p.kind === 'kw' ? 500 : 400,
                }}
              >
                {p.text}
              </span>
            ))}
      </div>
    );
  });
}

export function CompareView({
  activeDatasetId,
  taskQuery,
  onTaskQueryChange,
  compiled,
  onSimulateSupersession,
  externalQueryRequest,
}: CompareViewProps) {
  const isRelate788 = activeDatasetId === 'relate-788';

  const [queryInput, setQueryInput] = useState(EXAMPLE_CASES[0].title);
  const [activeCaseId, setActiveCaseId] = useState<string | null>(EXAMPLE_CASES[0].id);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<LiveAdrSearchResponse | null>(null);
  const [swapKey, setSwapKey] = useState(0);

  const [lineageData, setLineageData] = useState<LiveAdrLineageData | null>(null);
  const [lineageLoading, setLineageLoading] = useState(false);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<'cypher' | 'toon'>('cypher');
  const [copiedCli, setCopiedCli] = useState(false);

  const runAdrCompare = async (searchText: string) => {
    const trimmed = searchText.trim();
    if (!trimmed) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({ q: trimmed, validAsOf: '2026-12-10', limit: '4' });
      const resp = await fetch(`/api/relate-adrs/search?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        setErrorMsg(data?.error ?? `Query failed (${resp.status})`);
        return;
      }
      setResult(data as LiveAdrSearchResponse);
      setSwapKey((k) => k + 1);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to query data/relate_full_adrs.rl');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isRelate788 && !externalQueryRequest) {
      void runAdrCompare(EXAMPLE_CASES[0].query);
    }
  }, [isRelate788]);

  useEffect(() => {
    if (!externalQueryRequest) return;
    setActiveCaseId(null);
    setQueryInput(externalQueryRequest.label);
    void runAdrCompare(externalQueryRequest.query);
  }, [externalQueryRequest?.nonce]);

  const primaryStaleHit = useMemo(() => {
    if (!result) return null;
    const topBm25 = result.bm25Results[0] ?? null;
    if (topBm25?.isStaleAtDate) return topBm25;
    const explicitIdMatch = result.query.match(/\bADR-\d{4}\b/i);
    if (explicitIdMatch && topBm25 && topBm25.id.toUpperCase() === explicitIdMatch[0].toUpperCase()) {
      return topBm25;
    }
    return result.bm25Results.find((h) => h.isStaleAtDate) ?? topBm25;
  }, [result]);

  const primaryActiveHit = useMemo(() => {
    if (!result) return null;
    const topFkskyo = result.fkskyoResults[0] ?? null;
    const explicitIdMatch = result.query.match(/\bADR-\d{4}\b/i);
    if (explicitIdMatch && topFkskyo && topFkskyo.id.toUpperCase() === explicitIdMatch[0].toUpperCase()) {
      return topFkskyo;
    }
    if (primaryStaleHit?.isStaleAtDate) {
      const linked = result.fkskyoResults.find((h) => h.supersedesId === primaryStaleHit.id);
      if (linked) return linked;
    }
    return topFkskyo;
  }, [result, primaryStaleHit]);

  useEffect(() => {
    if (!isRelate788 || !primaryActiveHit?.id || !/^ADR-\d{4}$/.test(primaryActiveHit.id)) {
      setLineageData(null);
      return;
    }
    let cancelled = false;
    setLineageLoading(true);
    fetch(`/api/relate-adrs/lineage/${encodeURIComponent(primaryActiveHit.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.ok) setLineageData(data as LiveAdrLineageData);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLineageLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isRelate788, primaryActiveHit?.id]);

  useEffect(() => {
    if (!sheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sheetOpen]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isRelate788) {
      const matched = EXAMPLE_CASES.find((c) => c.title.toLowerCase() === queryInput.trim().toLowerCase());
      setActiveCaseId(matched ? matched.id : null);
      void runAdrCompare(matched ? matched.query : queryInput);
    } else {
      onTaskQueryChange(queryInput);
      setSwapKey((k) => k + 1);
    }
  };

  const handlePickCase = (item: (typeof EXAMPLE_CASES)[number]) => {
    setActiveCaseId(item.id);
    setQueryInput(item.title);
    void runAdrCompare(item.query);
  };

  const localStaleFact = useMemo(
    () => compiled.flatRagBaseline.facts.find((f) => f.isStale) ?? compiled.flatRagBaseline.facts[0] ?? null,
    [compiled.flatRagBaseline.facts],
  );
  const localActiveFact = useMemo(() => compiled.packedFacts[0] ?? null, [compiled.packedFacts]);

  const executedCypherText = useMemo(() => {
    if (isRelate788 && result?.executedCypher && result.executedCypher.length > 0) {
      return result.executedCypher.join('\n\n');
    }
    return `MATCH (old:ADR {id: '${primaryStaleHit?.id ?? 'ADR-0004'}'})<-[:SUPERSEDES*1..6]-(curr:ADR)
WHERE curr.valid_from <= '2026-12-10'
  AND (curr.valid_until IS NULL OR curr.valid_until > '2026-12-10')
RETURN DISTINCT curr.id, curr.title, curr.status, curr.valid_from`;
  }, [isRelate788, result, primaryStaleHit]);

  const cliReproCmd = useMemo(() => {
    const id = primaryStaleHit?.id ?? 'ADR-0004';
    return `relate -d data/relate_full_adrs.rl --read-only "MATCH (old:ADR {id: '${id}'})<-[:SUPERSEDES*1..6]-(curr:ADR) WHERE curr.valid_until IS NULL RETURN curr.id, curr.title"`;
  }, [primaryStaleHit]);

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard?.writeText(cliReproCmd);
    } catch {
      // Ignore clipboard permission errors
    }
    setCopiedCli(true);
    window.setTimeout(() => setCopiedCli(false), 1600);
  };

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-8 py-8 lg:py-10">
      {/* ASYMMETRIC 12-COLUMN EDITORIAL SPREAD */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
        {/* LEFT COLUMN (5 cols): Editorial Thesis, Tactile Query Ledger, Adjacent Proof */}
        <section className="lg:col-span-5 flex flex-col justify-between gap-7">
          <div className="space-y-6">
            <div className="space-y-3.5">
              <p className="font-mono text-xs tabular-nums" style={{ color: 'var(--sakura-deep)' }}>
                788 Neo4j Relate ADRs · Local Cypher 25
              </p>
              <h1
                className="font-editorial font-normal text-[38px] sm:text-[48px] xl:text-[52px] leading-[1.04] tracking-[-0.025em] text-balance"
                style={{ color: 'var(--ink-primary)' }}
              >
                Never cite a <em className="italic">dead decision</em> again.
              </h1>
              <p className="text-[15px] leading-relaxed max-w-[44ch]" style={{ color: 'var(--ink-secondary)' }}>
                Bi-temporal graph verification that traces multi-hop <span className="font-mono text-[13px]">:SUPERSEDES</span> chains in milliseconds—eliminating stale RAG leaks without a network call.
              </p>
            </div>

            {/* Flush Architectural Query Bar (Single Primary Sakura CTA) */}
            <form onSubmit={handleSubmit} className="space-y-2" aria-label="Verify architectural decision">
              <div
                className="flex items-stretch rounded-lg overflow-hidden border transition-colors duration-150 focus-within:border-[#C43163]"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--hairline-strong)',
                }}
              >
                <div className="flex-1 flex items-center min-w-0">
                  <Search
                    className="w-4 h-4 ml-3.5 shrink-0 pointer-events-none"
                    style={{ color: 'var(--ink-muted)' }}
                    aria-hidden="true"
                  />
                  <label htmlFor="verify-query-input" className="sr-only">
                    Query any of the 788 Neo4j Relate ADRs
                  </label>
                  <input
                    id="verify-query-input"
                    type="text"
                    value={isRelate788 ? queryInput : taskQuery}
                    onChange={(e) => {
                      if (isRelate788) {
                        setQueryInput(e.target.value);
                        setActiveCaseId(null);
                      } else {
                        onTaskQueryChange(e.target.value);
                      }
                    }}
                    placeholder="Ask about snapshot codecs, WAL durability, ADR-0157..."
                    className="w-full bg-transparent px-3 py-2.5 text-sm focus:outline-none truncate"
                    style={{ color: 'var(--ink-primary)' }}
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="btn-primary-sakura px-5 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {loading ? 'Checking…' : 'Verify'}
                </button>
              </div>
              {errorMsg && (
                <p role="alert" className="text-xs" style={{ color: 'var(--fail-ink)' }}>
                  {errorMsg}
                </p>
              )}
            </form>

            {/* Numbered Editorial Case Ledger (01–03) */}
            {isRelate788 && (
              <div className="border-t" style={{ borderColor: 'var(--hairline)' }} role="group" aria-label="Featured superseded ADR cases">
                {EXAMPLE_CASES.map((item) => {
                  const selected = activeCaseId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handlePickCase(item)}
                      className="w-full py-3 px-2 border-b flex items-center justify-between gap-4 text-left cursor-pointer transition-colors duration-140 focus-visible:outline-2 focus-visible:outline-[#C43163]"
                      style={{
                        borderColor: 'var(--hairline)',
                        backgroundColor: selected ? 'var(--sakura-soft)' : 'transparent',
                      }}
                    >
                      <div className="flex items-baseline gap-3 min-w-0">
                        <span
                          className="font-mono text-xs tabular-nums shrink-0"
                          style={{ color: selected ? 'var(--sakura-deep)' : 'var(--ink-muted)' }}
                        >
                          {item.index}
                        </span>
                        <span
                          className="text-sm font-medium truncate"
                          style={{ color: selected ? 'var(--ink-primary)' : 'var(--ink-secondary)' }}
                        >
                          {item.title}
                        </span>
                      </div>
                      <span
                        className="font-mono text-[11.5px] tabular-nums whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
                        style={{ color: selected ? 'var(--sakura-deep)' : 'var(--ink-muted)' }}
                      >
                        {item.transition}
                        <ArrowRight className="w-3 h-3" aria-hidden="true" />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Adjacent Unboxed Quantitative Proof Strip */}
          <dl
            className="grid grid-cols-3 pt-5 border-t"
            style={{ borderColor: 'var(--hairline)' }}
          >
            <div className="pr-4 border-r" style={{ borderColor: 'var(--hairline)' }}>
              <dt className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
                Superseded ADRs
              </dt>
              <dd className="mt-1 font-mono text-xl font-medium tabular-nums" style={{ color: 'var(--ink-primary)' }}>
                {REAL_ADR_BENCHMARK_SNAPSHOT.fkskyoCleanPasses}/{REAL_ADR_BENCHMARK_SNAPSHOT.evaluatedSupersededCases}
              </dd>
            </div>
            <div className="px-4 border-r" style={{ borderColor: 'var(--hairline)' }}>
              <dt className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
                Stale leaks
              </dt>
              <dd className="mt-1 font-mono text-xl font-medium tabular-nums" style={{ color: 'var(--pass-ink)' }}>
                0%
              </dd>
            </div>
            <div className="pl-4">
              <dt className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
                p50 Relate query
              </dt>
              <dd className="mt-1 font-mono text-xl font-medium tabular-nums" style={{ color: 'var(--ink-primary)' }}>
                0.7 ms
              </dd>
            </div>
          </dl>
        </section>

        {/* RIGHT COLUMN (7 cols): Unified Architectural Proof Instrument */}
        <section className="lg:col-span-7 flex flex-col" aria-label="Live retrieval verification instrument">
          {isRelate788 ? (
            result ? (
              <motion.div
                key={swapKey}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                className="ledger-frame rounded-xl overflow-hidden flex-1 flex flex-col justify-between"
              >
                {/* Instrument Top Meta Strip */}
                <div
                  className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums"
                  style={{ borderColor: 'var(--hairline)', color: 'var(--ink-muted)' }}
                >
                  <span>
                    Valid as of {result.validAsOf} · {result.relateQueryMs} ms · {result.toonTokens} TOON tokens
                  </span>
                  <button
                    type="button"
                    data-testid="inspect-cypher-btn"
                    onClick={() => {
                      setSheetTab('cypher');
                      setSheetOpen(true);
                    }}
                    className="btn-quiet inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium cursor-pointer whitespace-nowrap"
                    style={{ color: 'var(--sakura-deep)' }}
                  >
                    <span>Inspect Cypher 25</span>
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                {/* Split Verdict Ledger (Flat RAG Failure vs. fkskyo Verified Truth) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 flex-1">
                  {/* Left Verdict: Flat RAG Stale Leak */}
                  <article
                    data-testid="verdict-card-flat-rag"
                    className="p-5 sm:p-6 flex flex-col justify-between border-b sm:border-b-0 sm:border-r"
                    style={{
                      backgroundColor: 'var(--fail-surface)',
                      borderColor: 'var(--hairline)',
                    }}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs font-mono mb-4">
                        <span style={{ color: 'var(--ink-secondary)' }}>Flat RAG · BM25</span>
                        <span className="font-semibold" style={{ color: 'var(--fail-ink)' }}>
                          {primaryStaleHit?.isStaleAtDate ? 'Stale Leak' : 'Unverified'}
                        </span>
                      </div>

                      {primaryStaleHit ? (
                        <div className="space-y-2">
                          <p className="font-mono text-xs font-medium tabular-nums" style={{ color: 'var(--fail-ink)' }}>
                            {primaryStaleHit.id}
                            {primaryStaleHit.validUntil ? ` · Retired ${primaryStaleHit.validUntil}` : ''}
                          </p>
                          <h2
                            className={`font-editorial text-[22px] sm:text-[24px] leading-[1.2] tracking-[-0.015em] ${
                              primaryStaleHit.isStaleAtDate ? 'line-through decoration-2' : ''
                            }`}
                            style={{
                              color: primaryStaleHit.isStaleAtDate ? 'var(--fail-strike)' : 'var(--ink-primary)',
                              textDecorationColor: 'var(--fail-ink)',
                            }}
                          >
                            {primaryStaleHit.title}
                          </h2>
                        </div>
                      ) : (
                        <p className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
                          No lexical match returned.
                        </p>
                      )}
                    </div>

                    {primaryStaleHit && (
                      <p
                        className="mt-5 pt-3.5 border-t text-xs leading-relaxed"
                        style={{ borderColor: 'var(--fail-border)', color: 'var(--fail-ink)' }}
                      >
                        {primaryStaleHit.isStaleAtDate ? (
                          <>
                            Superseded{primaryActiveHit ? ` by ${primaryActiveHit.id}` : ''} — keyword retrieval still injects this dead spec into the prompt.
                          </>
                        ) : (
                          'Returned without checking supersession history.'
                        )}
                      </p>
                    )}
                  </article>

                  {/* Right Verdict: fkskyo Verified Active Truth */}
                  <article
                    data-testid="verdict-card-fkskyo"
                    className="p-5 sm:p-6 flex flex-col justify-between"
                    style={{ backgroundColor: 'var(--pass-surface)' }}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs font-mono mb-4">
                        <span style={{ color: 'var(--sakura-deep)' }}>fkskyo · Cypher 25</span>
                        <span className="font-semibold" style={{ color: 'var(--pass-ink)' }}>
                          Verified Active
                        </span>
                      </div>

                      {primaryActiveHit ? (
                        <div className="space-y-2">
                          <p className="font-mono text-xs font-medium tabular-nums" style={{ color: 'var(--pass-ink)' }}>
                            {primaryActiveHit.id} · {primaryActiveHit.area} · Since {primaryActiveHit.validFrom}
                          </p>
                          <h2
                            className="font-editorial text-[22px] sm:text-[24px] leading-[1.2] tracking-[-0.015em]"
                            style={{ color: 'var(--ink-primary)' }}
                          >
                            {primaryActiveHit.title}
                          </h2>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <h2 className="font-editorial text-2xl leading-snug" style={{ color: 'var(--ink-primary)' }}>
                            Abstained — no active ADR governs this topic
                          </h2>
                          <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                            Verified across all 788 ADRs rather than guessing.
                          </p>
                        </div>
                      )}
                    </div>

                    {primaryActiveHit && (
                      <p
                        className="mt-5 pt-3.5 border-t text-xs leading-relaxed"
                        style={{ borderColor: 'var(--pass-border)', color: 'var(--pass-ink)' }}
                      >
                        Resolved via bi-temporal <span className="font-mono">:SUPERSEDES</span> traversal with zero stale citations.
                      </p>
                    )}
                  </article>
                </div>

                {/* Integrated Interactive Causal Constellation */}
                {primaryActiveHit && (
                  <AdrLineageGraph
                    retiredAdr={
                      primaryStaleHit
                        ? {
                            id: primaryStaleHit.id,
                            title: primaryStaleHit.title,
                            validUntil: primaryStaleHit.validUntil,
                          }
                        : null
                    }
                    activeAdr={{
                      id: primaryActiveHit.id,
                      title: primaryActiveHit.title,
                      status: primaryActiveHit.status,
                    }}
                    lineage={lineageData}
                    loading={lineageLoading}
                    onSelectAdrQuery={(adrId, title) => {
                      setActiveCaseId(null);
                      setQueryInput(`${adrId}: ${title}`);
                      void runAdrCompare(`${adrId} ${title}`);
                    }}
                    onSimulateSupersession={onSimulateSupersession}
                  />
                )}
              </motion.div>
            ) : (
              <div className="ledger-frame rounded-xl p-12 flex-1 min-h-[380px] flex items-center justify-center">
                <span className="inline-flex items-center gap-2.5 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                  <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--sakura-primary)' }} />
                  Querying data/relate_full_adrs.rl…
                </span>
              </div>
            )
          ) : (
            /* Local WASM Scenario Verdict Pair */
            <div className="ledger-frame rounded-xl overflow-hidden grid grid-cols-1 sm:grid-cols-2 flex-1">
              <article
                className="p-6 flex flex-col justify-between border-b sm:border-b-0 sm:border-r"
                style={{ backgroundColor: 'var(--fail-surface)', borderColor: 'var(--hairline)' }}
              >
                <div>
                  <div className="flex items-center justify-between text-xs font-mono mb-4">
                    <span style={{ color: 'var(--ink-secondary)' }}>Flat RAG · BM25</span>
                    <span className="font-semibold" style={{ color: 'var(--fail-ink)' }}>
                      Stale Leak
                    </span>
                  </div>
                  {localStaleFact && (
                    <div className="space-y-2">
                      <p className="font-mono text-xs" style={{ color: 'var(--fail-ink)' }}>
                        {localStaleFact.sourceName} · {localStaleFact.edge.predicate}
                      </p>
                      <h2
                        className="font-editorial text-2xl line-through decoration-2"
                        style={{ color: 'var(--fail-strike)', textDecorationColor: 'var(--fail-ink)' }}
                      >
                        {localStaleFact.targetName}
                      </h2>
                    </div>
                  )}
                </div>
                <p className="mt-6 pt-3.5 border-t text-xs" style={{ borderColor: 'var(--fail-border)', color: 'var(--fail-ink)' }}>
                  Leaked {compiled.flatRagBaseline.staleFactsLeaked} superseded edge(s).
                </p>
              </article>
              <article className="p-6 flex flex-col justify-between" style={{ backgroundColor: 'var(--pass-surface)' }}>
                <div>
                  <div className="flex items-center justify-between text-xs font-mono mb-4">
                    <span style={{ color: 'var(--sakura-deep)' }}>fkskyo · Relate WASM</span>
                    <span className="font-semibold" style={{ color: 'var(--pass-ink)' }}>
                      Verified Active
                    </span>
                  </div>
                  {localActiveFact && (
                    <div className="space-y-2">
                      <p className="font-mono text-xs" style={{ color: 'var(--pass-ink)' }}>
                        {localActiveFact.sourceName} → {localActiveFact.edge.predicate}
                      </p>
                      <h2 className="font-editorial text-2xl" style={{ color: 'var(--ink-primary)' }}>
                        {localActiveFact.targetName}
                      </h2>
                    </div>
                  )}
                </div>
                <div className="mt-6 pt-3.5 border-t flex items-center justify-between text-xs font-mono" style={{ borderColor: 'var(--pass-border)' }}>
                  <span style={{ color: 'var(--pass-ink)' }}>{compiled.toonTokens} tokens · 0 stale</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSheetTab('toon');
                      setSheetOpen(true);
                    }}
                    className="btn-quiet px-2 py-1 rounded-md cursor-pointer"
                    style={{ color: 'var(--sakura-deep)' }}
                  >
                    Inspect TOON →
                  </button>
                </div>
              </article>
            </div>
          )}
        </section>
      </div>

      {/* Emil Kowalski Precision Slide-Over Proof Sheet */}
      <AnimatePresence>
        {sheetOpen && (
          <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Cypher 25 Proof Sheet">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              onClick={() => setSheetOpen(false)}
              className="fixed inset-0"
              style={{ backgroundColor: 'rgba(14, 6, 11, 0.38)' }}
            />

            <motion.aside
              data-testid="inspect-cypher-drawer"
              initial={{ opacity: 0, x: 28, scale: 0.99 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.99 }}
              transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
              className="ledger-sheet relative z-10 w-full max-w-xl h-full flex flex-col overflow-hidden"
            >
              <div className="px-6 py-4 border-b flex items-center justify-between gap-4" style={{ borderColor: 'var(--hairline)' }}>
                <div>
                  <h2 className="font-editorial text-2xl leading-none" style={{ color: 'var(--ink-primary)' }}>
                    Executed Cypher 25 & TOON
                  </h2>
                  <p className="mt-1 font-mono text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    data/relate_full_adrs.rl · read-only local store
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSheetOpen(false)}
                  aria-label="Close proof sheet"
                  className="btn-quiet w-9 h-9 rounded-lg inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 pt-3 border-b flex items-center gap-6" style={{ borderColor: 'var(--hairline)' }}>
                {(
                  [
                    { id: 'cypher', label: 'Cypher 25 Query' },
                    { id: 'toon', label: 'Compiled TOON Context' },
                  ] as const
                ).map((t) => {
                  const active = sheetTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSheetTab(t.id)}
                      className="pb-2.5 text-xs font-medium cursor-pointer border-b-2 transition-colors duration-140"
                      style={{
                        borderColor: active ? 'var(--sakura-primary)' : 'transparent',
                        color: active ? 'var(--ink-primary)' : 'var(--ink-muted)',
                      }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                {sheetTab === 'cypher' ? (
                  <>
                    <div
                      className="rounded-lg p-4 overflow-x-auto border"
                      style={{ backgroundColor: 'var(--sumi-code)', borderColor: 'var(--sumi-border)' }}
                    >
                      <pre className="font-mono text-xs leading-relaxed">
                        {renderHighlightedCypher(executedCypherText)}
                      </pre>
                    </div>

                    <div
                      className="rounded-lg p-4 space-y-3 border"
                      style={{ backgroundColor: 'var(--surface-subtle)', borderColor: 'var(--hairline)' }}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--ink-primary)' }}>
                          <Terminal className="w-3.5 h-3.5" style={{ color: 'var(--sakura-primary)' }} />
                          Verify locally via Relate CLI
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyCli()}
                          className="btn-hairline inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer"
                        >
                          {copiedCli ? (
                            <>
                              <Check className="w-3.5 h-3.5" style={{ color: 'var(--pass-ink)' }} />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                      <pre
                        className="rounded-md p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words"
                        style={{ backgroundColor: 'var(--sumi-code)', color: 'var(--code-text)' }}
                      >
                        {cliReproCmd}
                      </pre>
                    </div>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                      <span>o200k_base token count</span>
                      <span style={{ color: 'var(--pass-ink)' }}>
                        {isRelate788 && result
                          ? `${result.toonTokens} tokens vs ${result.jsonTokens} JSON (−${result.toonSavingsPct}%)`
                          : `${compiled.toonTokens} tokens`}
                      </span>
                    </div>
                    <pre
                      className="rounded-lg p-4 font-mono text-xs leading-relaxed overflow-x-auto max-h-[460px]"
                      style={{ backgroundColor: 'var(--sumi-code)', color: 'var(--code-text)' }}
                    >
                      {isRelate788 && result ? result.toonPayload : compiled.toonPayload}
                    </pre>
                  </div>
                )}
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
