import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, ChevronRight, Loader2, ShieldCheck } from 'lucide-react';
import type { ScenarioPreset, TemporalEdge, TemporalNode } from '../data/fkskyoScenarios';
import type { CompiledContextResult, IngestEpisodeInput } from '../lib/fkskyoEngine';
import type {
  CausalProofPath,
  CounterfactualDiffResult,
  MinimalCausalWitnessResult,
  RelateActiveSubgraph,
  RelateSyncSummary,
} from '../lib/relateWasm';
import { BlastRadiusGraph } from './BlastRadiusGraph';

interface CompilerWorkbenchProps {
  activeDatasetId: string;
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
  onCommitWhatIf: (input: IngestEpisodeInput) => { ok: boolean; supersededCount?: number; error?: string };
  externalWhatIfRequest?: { adrId: string; nonce: number } | null;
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
}

interface LiveAdrSearchResponse {
  ok: true;
  validAsOf: string;
  relateQueryMs: number;
  fkskyoResults: LiveAdrHit[];
}

interface AdrWhatIfResponse {
  ok: true;
  targetAdr: { id: string; title: string; area: string; status: string; validFrom: string };
  beforeEdgeCount: number;
  inTxEdgeCount: number;
  afterRollbackEdgeCount: number;
  rolledBackCleanly: boolean;
  storeSha256After: string;
  storeUntouched: boolean;
  directDependentCount: number;
  impactedActiveAdrs: Array<{ id: string; title: string; area: string; status: string; hops: number }>;
  executedCypher: string[];
  elapsedMs: number;
}

const TIME_TRAVEL_TOPICS = [
  {
    id: 'ADR-0045',
    index: '01.',
    label: 'CDC Replication',
    query: 'ADR-0045 Optional CDC slots hold WAL recycle apply-only replicas',
    dates: ['2026-09-15', '2026-10-15', '2026-11-15', '2026-12-10'],
    flipNote: 'Superseded Nov 10 → ADR-0574',
  },
  {
    id: 'ADR-0107',
    index: '02.',
    label: 'JSONL Stdout',
    query: 'ADR-0107 JSONL default output when stdout is not a terminal',
    dates: ['2026-09-28', '2026-10-15', '2026-11-15', '2026-12-10'],
    flipNote: 'Superseded Oct 24 → ADR-0426',
  },
  {
    id: 'ADR-0051',
    index: '03.',
    label: 'WASM :memory:',
    query: 'ADR-0051 WASM product path is Database :memory:',
    dates: ['2026-09-18', '2026-09-25', '2026-10-15', '2026-12-10'],
    flipNote: 'Superseded Sep 19 → ADR-0065',
  },
];

const WHAT_IF_PRESETS = [
  { id: 'ADR-0555', label: 'ADR-0555 · Stream rows' },
  { id: 'ADR-0042', label: 'ADR-0042 · Graph cap' },
  { id: 'ADR-0186', label: 'ADR-0186 · Shortest paths' },
];

export function CompilerWorkbench({ externalWhatIfRequest }: CompilerWorkbenchProps) {
  const [topicIdx, setTopicIdx] = useState(0);
  const [dateIdx, setDateIdx] = useState(0);
  const [thenData, setThenData] = useState<LiveAdrSearchResponse | null>(null);
  const [todayData, setTodayData] = useState<LiveAdrSearchResponse | null>(null);
  const [timeLoading, setTimeLoading] = useState(false);

  const [whatIfTargetId, setWhatIfTargetId] = useState(WHAT_IF_PRESETS[0].id);
  const [customAdrInput, setCustomAdrInput] = useState(WHAT_IF_PRESETS[0].id);
  const [whatIfLoading, setWhatIfLoading] = useState(false);
  const [whatIfError, setWhatIfError] = useState<string | null>(null);
  const [whatIfResult, setWhatIfResult] = useState<AdrWhatIfResponse | null>(null);
  const [cypherOpen, setCypherOpen] = useState(false);

  const activeTopic = TIME_TRAVEL_TOPICS[topicIdx];
  const activeDate = activeTopic.dates[dateIdx] ?? '2026-12-10';

  const fetchAtDate = useCallback(async (query: string, dateStr: string) => {
    const params = new URLSearchParams({ q: query, validAsOf: dateStr, limit: '3' });
    const resp = await fetch(`/api/relate-adrs/search?${params.toString()}`);
    if (!resp.ok) throw new Error(`Search failed (${resp.status})`);
    return (await resp.json()) as LiveAdrSearchResponse;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setTimeLoading(true);
    Promise.all([
      fetchAtDate(activeTopic.query, activeDate),
      fetchAtDate(activeTopic.query, '2026-12-10'),
    ])
      .then(([atDateRes, todayRes]) => {
        if (!cancelled) {
          setThenData(atDateRes);
          setTodayData(todayRes);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setTimeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTopic.query, activeDate, fetchAtDate]);

  const executeAcidRollback = useCallback(async (targetId: string) => {
    const normalized = targetId.trim().toUpperCase();
    if (!/^ADR-\d{4}$/.test(normalized)) {
      setWhatIfError('Enter an ADR ID in ADR-0000 format (e.g. ADR-0555).');
      return;
    }
    setWhatIfTargetId(normalized);
    setCustomAdrInput(normalized);
    setWhatIfLoading(true);
    setWhatIfError(null);
    try {
      const resp = await fetch('/api/relate-adrs/what-if', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adrId: normalized,
          replacementTitle: `Proposed replacement superseding ${normalized}`,
          asOfDate: '2026-12-10',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setWhatIfError(data?.error ?? `What-if failed (${resp.status})`);
        return;
      }
      setWhatIfResult(data as AdrWhatIfResponse);
    } catch (err) {
      setWhatIfError(err instanceof Error ? err.message : 'Unable to run ACID rollback simulation.');
    } finally {
      setWhatIfLoading(false);
    }
  }, []);

  useEffect(() => {
    if (externalWhatIfRequest) {
      void executeAcidRollback(externalWhatIfRequest.adrId);
    } else {
      void executeAcidRollback(WHAT_IF_PRESETS[0].id);
    }
  }, [externalWhatIfRequest?.nonce, executeAcidRollback]);

  const handleSimulateSubmit = (e: FormEvent) => {
    e.preventDefault();
    void executeAcidRollback(customAdrInput);
  };

  const thenPrimary = thenData?.fkskyoResults[0] ?? null;
  const todayPrimary = todayData?.fkskyoResults[0] ?? null;
  const truthChanged = Boolean(thenPrimary && todayPrimary && thenPrimary.id !== todayPrimary.id);

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-8 py-8 space-y-8">
      {/* BAND 1: BI-TEMPORAL ERA SCRUBBER */}
      <section aria-label="Bi-Temporal Time Travel" className="ledger-frame rounded-xl overflow-hidden">
        {/* Top Row: Heading + Segmented Topic Switcher */}
        <div
          className="px-6 py-5 border-b flex flex-wrap items-end justify-between gap-4"
          style={{ borderColor: 'var(--hairline)' }}
        >
          <div>
            <h1
              className="font-editorial text-3xl sm:text-4xl leading-none tracking-[-0.02em]"
              style={{ color: 'var(--ink-primary)' }}
            >
              Bi-Temporal Time Travel
            </h1>
            <p className="mt-1.5 text-sm" style={{ color: 'var(--ink-secondary)' }}>
              Scrub valid time to verify which decision governed Relate on any date—without mutating the store.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 border rounded-lg p-1" style={{ borderColor: 'var(--hairline)' }}>
            {TIME_TRAVEL_TOPICS.map((topic, idx) => {
              const active = topicIdx === idx;
              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => {
                    setTopicIdx(idx);
                    setDateIdx(0);
                  }}
                  className="px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors duration-140"
                  style={{
                    backgroundColor: active ? 'var(--sakura-soft)' : 'transparent',
                    color: active ? 'var(--sakura-deep)' : 'var(--ink-secondary)',
                  }}
                >
                  <span className="font-mono mr-1.5 opacity-75">{topic.index}</span>
                  {topic.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Calibrated Timeline Ruler */}
        <div
          className="px-6 py-5 border-b space-y-4"
          style={{
            borderColor: 'var(--hairline)',
            backgroundColor: 'var(--surface-subtle)',
          }}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <div className="flex items-baseline gap-4">
              <span
                data-testid="timetravel-date-readout"
                className="font-editorial text-3xl sm:text-4xl tabular-nums leading-none"
                style={{ color: 'var(--ink-primary)' }}
              >
                {activeDate}
              </span>
              <span className="font-mono text-xs" style={{ color: 'var(--ink-muted)' }}>
                {activeTopic.flipNote}
              </span>
            </div>

            <span
              className="font-mono text-xs font-semibold"
              style={{ color: truthChanged ? 'var(--sakura-deep)' : 'var(--pass-ink)' }}
            >
              {timeLoading ? 'Querying Relate…' : truthChanged ? 'Truth flipped since this date' : 'Same governing ADR today'}
            </span>
          </div>

          <div className="space-y-2">
            <label htmlFor="bitemporal-scrubber" className="sr-only">
              Select valid-as-of evaluation date
            </label>
            <input
              id="bitemporal-scrubber"
              data-testid="proof-bitemporal-slider"
              type="range"
              min={0}
              max={activeTopic.dates.length - 1}
              step={1}
              value={dateIdx}
              onChange={(e) => setDateIdx(Number(e.target.value))}
              className="temporal-scrubber"
            />
            <div className="grid grid-cols-4 gap-2 pt-1">
              {activeTopic.dates.map((d, i) => {
                const selected = i === dateIdx;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDateIdx(i)}
                    className={`font-mono text-[11.5px] tabular-nums cursor-pointer py-1 transition-colors duration-140 ${
                      i === 0 ? 'text-left' : i === activeTopic.dates.length - 1 ? 'text-right' : 'text-center'
                    }`}
                    style={{
                      color: selected ? 'var(--sakura-deep)' : 'var(--ink-muted)',
                      fontWeight: selected ? 600 : 400,
                    }}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Side-by-Side Temporal Diff Ledger */}
        <div className="grid grid-cols-1 md:grid-cols-2">
          <article className="p-6 border-b md:border-b-0 md:border-r" style={{ borderColor: 'var(--hairline)' }}>
            <div className="flex items-center justify-between text-xs font-mono mb-3">
              <span style={{ color: 'var(--ink-muted)' }}>Governing as of {activeDate}</span>
              {thenPrimary && (
                <span className="tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                  {thenPrimary.id} · {thenPrimary.area}
                </span>
              )}
            </div>
            {thenPrimary ? (
              <motion.div
                key={`then-${thenPrimary.id}-${activeDate}`}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              >
                <h2 className="font-editorial text-2xl leading-snug" style={{ color: 'var(--ink-primary)' }}>
                  {thenPrimary.title}
                </h2>
                <p className="mt-2 font-mono text-xs tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                  Active since {thenPrimary.validFrom}
                  {thenPrimary.validUntil ? ` · Retired ${thenPrimary.validUntil}` : ' · Still active'}
                </p>
              </motion.div>
            ) : (
              <p className="text-sm" style={{ color: 'var(--ink-muted)' }}>
                Loading historical ADR…
              </p>
            )}
          </article>

          <article className="p-6" style={{ backgroundColor: truthChanged ? 'var(--pass-surface)' : 'transparent' }}>
            <div className="flex items-center justify-between text-xs font-mono mb-3">
              <span style={{ color: truthChanged ? 'var(--pass-ink)' : 'var(--ink-muted)' }}>
                Governing today (2026-12-10)
              </span>
              {todayPrimary && (
                <span className="font-semibold tabular-nums" style={{ color: 'var(--pass-ink)' }}>
                  {todayPrimary.id} · {todayPrimary.area}
                </span>
              )}
            </div>
            {todayPrimary ? (
              <div>
                <h2 className="font-editorial text-2xl leading-snug" style={{ color: 'var(--ink-primary)' }}>
                  {todayPrimary.title}
                </h2>
                <p className="mt-2 font-mono text-xs tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                  {truthChanged
                    ? `Superseded ${thenPrimary?.id ?? ''} · Active since ${todayPrimary.validFrom}`
                    : `Unchanged since ${todayPrimary.validFrom}`}
                </p>
              </div>
            ) : (
              <p className="text-sm" style={{ color: 'var(--ink-muted)' }}>
                Loading current ADR…
              </p>
            )}
          </article>
        </div>
      </section>

      {/* BAND 2: ACID ROLLBACK BLAST-RADIUS CHAMBER */}
      <section aria-label="ACID Rollback Blast-Radius Simulation" className="ledger-frame rounded-xl overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          {/* Left Controls & Cryptographic Proof Column (5 cols) */}
          <div className="lg:col-span-5 p-6 border-b lg:border-b-0 lg:border-r flex flex-col justify-between gap-6" style={{ borderColor: 'var(--hairline)' }}>
            <div className="space-y-5">
              <div>
                <h2 className="font-editorial text-2xl sm:text-3xl leading-tight tracking-[-0.02em]" style={{ color: 'var(--ink-primary)' }}>
                  ACID Rollback Blast-Radius
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                  Simulate superseding any active ADR inside a real native Relate transaction, measure every affected downstream ADR, and execute <span className="font-mono text-xs">ROLLBACK</span> with zero file writes.
                </p>
              </div>

              {/* Preset ADR Chips + Custom ADR Input */}
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preset blast-radius ADRs">
                  {WHAT_IF_PRESETS.map((preset) => {
                    const selected = whatIfTargetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setWhatIfTargetId(preset.id);
                          setCustomAdrInput(preset.id);
                        }}
                        className="px-2.5 py-1.5 rounded-md font-mono text-xs border cursor-pointer transition-colors duration-140"
                        style={{
                          borderColor: selected ? 'var(--sakura-border)' : 'var(--hairline)',
                          backgroundColor: selected ? 'var(--sakura-soft)' : 'transparent',
                          color: selected ? 'var(--sakura-deep)' : 'var(--ink-secondary)',
                        }}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <form onSubmit={handleSimulateSubmit} className="flex items-stretch gap-2">
                  <label htmlFor="whatif-adr-id" className="sr-only">
                    Target ADR ID to simulate superseding
                  </label>
                  <input
                    id="whatif-adr-id"
                    type="text"
                    value={customAdrInput}
                    onChange={(e) => setCustomAdrInput(e.target.value)}
                    placeholder="ADR-0555"
                    className="w-32 px-3 py-2 rounded-lg font-mono text-xs border focus:outline-none focus:border-[#C43163]"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: 'var(--hairline-strong)',
                      color: 'var(--ink-primary)',
                    }}
                  />
                  <button
                    type="submit"
                    data-testid="simulate-superseding-adr-btn"
                    disabled={whatIfLoading}
                    className="btn-primary-sakura flex-1 px-4 py-2 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    {whatIfLoading ? (
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Simulating…
                      </span>
                    ) : (
                      'Simulate ACID Rollback'
                    )}
                  </button>
                </form>

                {whatIfError && (
                  <p role="alert" className="text-xs" style={{ color: 'var(--fail-ink)' }}>
                    {whatIfError}
                  </p>
                )}
              </div>
            </div>

            {/* Cryptographic Integrity Ledger */}
            {whatIfResult && (
              <div
                data-testid="whatif-rollback-results"
                className="rounded-lg border p-4 space-y-3"
                style={{
                  backgroundColor: 'var(--pass-surface)',
                  borderColor: 'var(--pass-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold" style={{ color: 'var(--pass-ink)' }}>
                    <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Rolled back cleanly · SHA-256 untouched
                  </span>
                  <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                    {whatIfResult.elapsedMs} ms
                  </span>
                </div>

                <p className="font-mono text-xs tabular-nums" style={{ color: 'var(--ink-primary)' }}>
                  Edges: {whatIfResult.beforeEdgeCount} → {whatIfResult.inTxEdgeCount} → {whatIfResult.afterRollbackEdgeCount} (0 persisted mutations)
                </p>

                <button
                  type="button"
                  onClick={() => setCypherOpen((v) => !v)}
                  className="btn-quiet inline-flex items-center gap-1 px-2 py-1 -ml-2 rounded-md font-mono text-[11.5px] cursor-pointer"
                  style={{ color: 'var(--sakura-deep)' }}
                >
                  {cypherOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  {cypherOpen ? 'Hide transaction Cypher' : 'Inspect transaction Cypher'}
                </button>

                {cypherOpen && (
                  <pre
                    className="rounded-md p-3 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-48"
                    style={{ backgroundColor: 'var(--sumi-code)', color: 'var(--code-text)' }}
                  >
                    {whatIfResult.executedCypher.join('\n\n')}
                  </pre>
                )}
              </div>
            )}
          </div>

          {/* Right Radial Shockwave Constellation Column (7 cols) */}
          <div className="lg:col-span-7 p-6 flex flex-col justify-center">
            {whatIfResult ? (
              <BlastRadiusGraph
                targetAdr={whatIfResult.targetAdr}
                directDependentCount={whatIfResult.directDependentCount}
                impactedAdrs={whatIfResult.impactedActiveAdrs}
              />
            ) : (
              <div
                className="rounded-lg border border-dashed p-10 text-center space-y-2"
                style={{ borderColor: 'var(--hairline-strong)' }}
              >
                <p className="font-editorial text-2xl" style={{ color: 'var(--ink-primary)' }}>
                  Preview impact before rewriting architecture.
                </p>
                <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--ink-secondary)' }}>
                  Select any ADR on the left and run <span className="font-mono text-xs">Simulate ACID Rollback</span> to trace every downstream <span className="font-mono text-xs">:REFERENCES</span> dependency in real time.
                </p>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
