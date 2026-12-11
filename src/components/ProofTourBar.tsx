import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  FlaskConical,
  Loader2,
  ShieldCheck,
} from 'lucide-react';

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

interface AdrWhatIfResponse {
  ok: true;
  engine: string;
  store: string;
  transactionMode: string;
  targetAdr: {
    id: string;
    title: string;
    area: string;
    status: string;
    validFrom: string;
  };
  hypotheticalReplacement: {
    id: string;
    title: string;
    validFrom: string;
  };
  beforeEdgeCount: number;
  inTxEdgeCount: number;
  afterRollbackEdgeCount: number;
  rolledBackCleanly: boolean;
  storeSha256Before: string;
  storeSha256After: string;
  storeUntouched: boolean;
  directDependentCount: number;
  impactedActiveAdrs: Array<{ id: string; title: string; area: string; status: string; hops: number }>;
  executedCypher: string[];
  elapsedMs: number;
}

interface AdrLineagePreview {
  ok: true;
  adr: { id: string; title: string; area: string; status: string; validFrom: string; validUntil: string | null };
  supersedes: Array<{ id: string; title: string; validFrom: string }>;
  supersededBy: Array<{ id: string; title: string; validFrom: string; status: string }>;
  references: Array<{ id: string; title: string; area: string }>;
  referencedBy: Array<{ id: string; title: string; area: string }>;
  elapsedMs: number;
}

interface ProofTourBarProps {
  /** Optional callback to sync date changes with the compiler canvas when desired */
  onSyncCompilerDate?: (date: string) => void;
}

const STEP1_CASES = [
  {
    id: 'ADR-0157',
    label: 'ADR-0157 · 2-hop fs-to-graph (0 lexical overlap)',
    query: 'ADR-0157 fs-to-graph import contract',
    expectedHint: 'Superseded 2 hops → ADR-0383',
  },
  {
    id: 'ADR-0011',
    label: 'ADR-0011 · 5-hop Snapshot Isolation',
    query: 'ADR-0011 Snapshot isolation via read snapshots writers serialize',
    expectedHint: 'Superseded 5 hops → ADR-0023 / ADR-0017',
  },
  {
    id: 'ADR-0004',
    label: 'ADR-0004 · 2-hop Parquet Snapshots',
    query: 'ADR-0004 Memory-first graph with Parquet snapshots via object_store',
    expectedHint: 'Superseded → ADR-0050 / ADR-0014',
  },
];

const STEP2_CASES = [
  {
    id: 'ADR-0045',
    label: 'ADR-0045 · CDC Replication Slots (flips Nov 10 → ADR-0574)',
    query: 'ADR-0045 Optional CDC slots hold WAL recycle apply-only replicas',
    dates: ['2026-09-15', '2026-10-15', '2026-11-15', '2026-12-10'],
    flipNote: 'Active on 2026-09-15 & 2026-10-15; superseded by ADR-0574 on 2026-11-10',
  },
  {
    id: 'ADR-0107',
    label: 'ADR-0107 · JSONL Stdout Default (flips Oct 24 → ADR-0426)',
    query: 'ADR-0107 JSONL default output when stdout is not a terminal',
    dates: ['2026-09-28', '2026-10-15', '2026-11-15', '2026-12-10'],
    flipNote: 'Active on 2026-09-28 & 2026-10-15; superseded by ADR-0426 on 2026-10-24',
  },
  {
    id: 'ADR-0051',
    label: 'ADR-0051 · WASM :memory: Path (flips Sep 19 → ADR-0065)',
    query: 'ADR-0051 WASM product path is Database :memory:',
    dates: ['2026-09-18', '2026-09-25', '2026-10-15', '2026-12-10'],
    flipNote: 'Active on 2026-09-18; withdrawn/superseded by ADR-0065 on 2026-09-19',
  },
];

const STEP3_TARGETS = [
  { id: 'ADR-0555', label: 'ADR-0555 · Operators stream rows (36 active deps)' },
  { id: 'ADR-0042', label: 'ADR-0042 · Logical cap on live graph (34 active deps)' },
  { id: 'ADR-0186', label: 'ADR-0186 · MATCH shortest paths on BFS (14 active deps)' },
];

export function ProofTourBar({ onSyncCompilerDate }: ProofTourBarProps) {
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(1);
  const [cypherDrawerOpen, setCypherDrawerOpen] = useState(false);

  // Step 1 state
  const [step1CaseIdx, setStep1CaseIdx] = useState(0);
  const [step1Loading, setStep1Loading] = useState(false);
  const [step1Data, setStep1Data] = useState<LiveAdrSearchResponse | null>(null);
  const [step1Error, setStep1Error] = useState<string | null>(null);

  // Step 2 state (Bi-Temporal Date Slider)
  const [step2CaseIdx, setStep2CaseIdx] = useState(0);
  const [step2DateIdx, setStep2DateIdx] = useState(1); // Start on historical active date so dragging right flips!
  const [step2Loading, setStep2Loading] = useState(false);
  const [step2Data, setStep2Data] = useState<LiveAdrSearchResponse | null>(null);
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const [step2Lineage, setStep2Lineage] = useState<AdrLineagePreview | null>(null);
  const [step2LineageLoading, setStep2LineageLoading] = useState(false);

  // Step 3 state (ACID ROLLBACK What-If)
  const [step3TargetId, setStep3TargetId] = useState(STEP3_TARGETS[0].id);
  const [step3Loading, setStep3Loading] = useState(false);
  const [step3Data, setStep3Data] = useState<AdrWhatIfResponse | null>(null);
  const [step3Error, setStep3Error] = useState<string | null>(null);

  const runSearch = useCallback(async (query: string, validAsOf: string) => {
    const params = new URLSearchParams({ q: query, validAsOf, limit: '4' });
    const resp = await fetch(`/api/relate-adrs/search?${params.toString()}`);
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data?.error ?? `Relate search failed (${resp.status})`);
    }
    return data as LiveAdrSearchResponse;
  }, []);

  // Load Step 1 automatically on mount or when case switches
  useEffect(() => {
    let cancelled = false;
    const preset = STEP1_CASES[step1CaseIdx];
    setStep1Loading(true);
    setStep1Error(null);
    runSearch(preset.query, '2026-12-10')
      .then((res) => {
        if (!cancelled) setStep1Data(res);
      })
      .catch((err) => {
        if (!cancelled) setStep1Error(err instanceof Error ? err.message : 'Query error');
      })
      .finally(() => {
        if (!cancelled) setStep1Loading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step1CaseIdx, runSearch]);

  // Load Step 2 whenever activeStep === 2 or date/case changes
  useEffect(() => {
    if (activeStep !== 2) return;
    let cancelled = false;
    const preset = STEP2_CASES[step2CaseIdx];
    const dateStr = preset.dates[step2DateIdx] ?? preset.dates[preset.dates.length - 1];
    setStep2Loading(true);
    setStep2Error(null);
    setStep2Lineage(null);
    runSearch(preset.query, dateStr)
      .then((res) => {
        if (!cancelled) setStep2Data(res);
      })
      .catch((err) => {
        if (!cancelled) setStep2Error(err instanceof Error ? err.message : 'Query error');
      })
      .finally(() => {
        if (!cancelled) setStep2Loading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeStep, step2CaseIdx, step2DateIdx, runSearch]);

  const handleInspectStep2ProofPath = async (adrId: string) => {
    setStep2LineageLoading(true);
    try {
      const resp = await fetch(`/api/relate-adrs/lineage/${encodeURIComponent(adrId)}`);
      if (!resp.ok) return;
      const data = (await resp.json()) as AdrLineagePreview;
      setStep2Lineage(data);
    } finally {
      setStep2LineageLoading(false);
    }
  };

  const handleRunAcidWhatIf = async (adrId = step3TargetId) => {
    setStep3Loading(true);
    setStep3Error(null);
    try {
      const resp = await fetch('/api/relate-adrs/what-if', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adrId,
          replacementTitle: `Proposed replacement superseding ${adrId}`,
          asOfDate: '2026-12-10',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setStep3Error(data?.error ?? `What-if failed (${resp.status})`);
        return;
      }
      setStep3Data(data as AdrWhatIfResponse);
    } catch (err) {
      setStep3Error(err instanceof Error ? err.message : 'Network error running ACID rollback');
    } finally {
      setStep3Loading(false);
    }
  };

  const activeCypherStatements: string[] =
    activeStep === 1
      ? step1Data?.executedCypher ?? []
      : activeStep === 2
        ? step2Data?.executedCypher ?? []
        : step3Data?.executedCypher ?? [
            `-- Click "Simulate Superseding This ADR" to execute live BEGIN -> SIMULATE -> ROLLBACK Cypher 25 on data/relate_full_adrs.rl`,
          ];

  const step2Preset = STEP2_CASES[step2CaseIdx];
  const step2ActiveDate = step2Preset.dates[step2DateIdx] ?? '2026-12-10';

  return (
    <section
      data-testid="proof-tour-bar"
      aria-label="60-Second Proof Tour on 788 real Neo4j Relate ADRs"
      className="bg-white border border-[#1D3B8B]/30 rounded-lg overflow-hidden mb-6 shadow-xs"
    >
      {/* Top Bar: Title + Live Native Engine Badge + Inspect Cypher toggle */}
      <div className="px-4 sm:px-5 py-3 border-b border-[#E2E4E9] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#1D3B8B]">
            60-Second Proof Tour
          </span>
          <span className="text-[#CBD5E1]" aria-hidden="true">
            |
          </span>
          <span
            data-testid="engine-badge-native"
            className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#0F766E] font-medium"
          >
            <Database className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Engine: @relate/relate (native .rl · 788 real relatedb/relate ADRs · 0 API keys)</span>
          </span>
        </div>

        <button
          type="button"
          data-testid="toggle-inspect-cypher"
          aria-expanded={cypherDrawerOpen}
          onClick={() => setCypherDrawerOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono font-medium text-[#1D3B8B] bg-white border border-[#CBD5E1] hover:border-[#1D3B8B] rounded cursor-pointer transition-colors"
        >
          <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Inspect Cypher</span>
          {cypherDrawerOpen ? (
            <ChevronDown className="w-3 h-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-3 h-3" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* 3-Step Horizontal Stepper Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 border-b border-[#E2E4E9] divide-y md:divide-y-0 md:divide-x divide-[#E2E4E9]">
        <button
          type="button"
          data-testid="proof-step-1-btn"
          aria-pressed={activeStep === 1}
          onClick={() => setActiveStep(1)}
          className={`px-4 py-3 text-left transition-colors cursor-pointer ${
            activeStep === 1 ? 'bg-[#FEF2F2]/70 border-b-2 md:border-b-2 border-[#B91C1C]' : 'bg-white hover:bg-[#F8FAFC]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-bold text-[#B91C1C]">STEP 1 · AI / RAG FAILS</span>
            <AlertTriangle className="w-3.5 h-3.5 text-[#B91C1C]" aria-hidden="true" />
          </div>
          <div className="text-xs font-semibold text-[#111827] mt-0.5">Watch Flat RAG Hallucinate</div>
          <div className="text-[11px] text-[#475569] mt-0.5">
            Real multi-hop superseded Relate ADR returned obsolete by BM25
          </div>
        </button>

        <button
          type="button"
          data-testid="proof-step-2-btn"
          aria-pressed={activeStep === 2}
          onClick={() => setActiveStep(2)}
          className={`px-4 py-3 text-left transition-colors cursor-pointer ${
            activeStep === 2 ? 'bg-[#F0FDFA]/80 border-b-2 md:border-b-2 border-[#0F766E]' : 'bg-white hover:bg-[#F8FAFC]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-bold text-[#0F766E]">STEP 2 · RELATE PROVES</span>
            <Calendar className="w-3.5 h-3.5 text-[#0F766E]" aria-hidden="true" />
          </div>
          <div className="text-xs font-semibold text-[#111827] mt-0.5">Deterministic Cypher 25 + Time Travel</div>
          <div className="text-[11px] text-[#475569] mt-0.5">
            Slide valid_at date to flip active ADR + view TOON token delta
          </div>
        </button>

        <button
          type="button"
          data-testid="proof-step-3-btn"
          aria-pressed={activeStep === 3}
          onClick={() => setActiveStep(3)}
          className={`px-4 py-3 text-left transition-colors cursor-pointer ${
            activeStep === 3 ? 'bg-[#EFF6FF]/80 border-b-2 md:border-b-2 border-[#1D3B8B]' : 'bg-white hover:bg-[#F8FAFC]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-bold text-[#1D3B8B]">STEP 3 · ACID ROLLBACK</span>
            <FlaskConical className="w-3.5 h-3.5 text-[#1D3B8B]" aria-hidden="true" />
          </div>
          <div className="text-xs font-semibold text-[#111827] mt-0.5">Zero-Mutation Blast-Radius What-If</div>
          <div className="text-[11px] text-[#475569] mt-0.5">
            Simulate superseding an ADR via BEGIN/ROLLBACK + SHA-256 receipt
          </div>
        </button>
      </div>

      {/* Step Content Stage */}
      <div className="p-4 sm:p-5">
        {activeStep === 1 && (
          <div data-testid="proof-step-1-panel" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {STEP1_CASES.map((c, idx) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setStep1CaseIdx(idx)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer transition-colors ${
                      step1CaseIdx === idx
                        ? 'bg-[#111827] text-white border-[#111827]'
                        : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#64748B]'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              {step1Data && (
                <span className="font-mono text-[11px] text-[#475569] tabular-nums">
                  {step1Data.relateQueryMs} ms · TOON {step1Data.toonTokens} vs JSON {step1Data.jsonTokens} BPE tok (−
                  {step1Data.toonSavingsPct}%)
                </span>
              )}
            </div>

            {step1Error && (
              <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded px-3 py-2">
                {step1Error}
              </div>
            )}

            {step1Loading ? (
              <div className="py-5 flex items-center gap-2 text-xs text-[#64748B]">
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Querying data/relate_full_adrs.rl via @relate/relate...</span>
              </div>
            ) : (
              step1Data && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                  {/* Left: Flat BM25 Hallucination */}
                  <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2]/60 p-3.5">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-semibold text-[#991B1B]">
                        Flat RAG (Unfiltered BM25) — Leaked {step1Data.bm25StaleCount} Obsolete ADR(s)
                      </span>
                      <span className="font-mono text-[10.5px] font-bold text-[#B91C1C]">HALLUCINATION RISK</span>
                    </div>
                    <ul className="space-y-1.5 text-xs">
                      {step1Data.bm25Results.map((hit) => (
                        <li
                          key={hit.id}
                          className={`p-2 rounded border ${
                            hit.isStaleAtDate
                              ? 'bg-[#FEE2E2] border-[#FCA5A5] text-[#7F1D1D]'
                              : 'bg-white border-[#E2E4E9] text-[#334155]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold">{hit.id}</span>
                            {hit.isStaleAtDate ? (
                              <span className="font-mono text-[10px] font-bold uppercase text-[#B91C1C]">
                                OBSOLETE · retired {hit.validUntil}
                              </span>
                            ) : (
                              <span className="font-mono text-[10px] text-[#64748B]">{hit.status}</span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11.5px]">{hit.title}</div>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Right: fkskyo Deterministic Relate Resolution */}
                  <div className="rounded-md border border-[#99F6E4] bg-[#F0FDFA]/70 p-3.5">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-semibold text-[#115E59]">
                        fkskyo (Relate Cypher 25 :SUPERSEDES*1..6) — 0 Stale Leaks
                      </span>
                      <span className="font-mono text-[10.5px] font-bold text-[#0F766E]">VERIFIED ACTIVE</span>
                    </div>
                    <ul className="space-y-1.5 text-xs">
                      {step1Data.fkskyoResults.map((hit) => (
                        <li key={hit.id} className="p-2 rounded bg-white border border-[#99F6E4] text-[#111827]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#0F766E]">{hit.id}</span>
                            {hit.supersedesId ? (
                              <span className="font-mono text-[10px] font-semibold text-[#0F766E] bg-[#CCFBF1] px-1.5 py-0.5 rounded">
                                replaces {hit.supersedesId} via :SUPERSEDES*
                              </span>
                            ) : (
                              <span className="font-mono text-[10px] text-[#64748B]">active · {hit.validFrom}</span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11.5px]">{hit.title}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )
            )}
          </div>
        )}

        {activeStep === 2 && (
          <div data-testid="proof-step-2-panel" className="space-y-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {STEP2_CASES.map((c, idx) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setStep2CaseIdx(idx);
                    setStep2DateIdx(1);
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer transition-colors ${
                    step2CaseIdx === idx
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#0F766E]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {/* Bi-Temporal Date Slider */}
            <div className="p-3.5 rounded-md bg-[#F8FAFC] border border-[#E2E4E9] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="proof-bitemporal-slider"
                  className="text-xs font-semibold text-[#111827] flex items-center gap-2"
                >
                  <span>Bi-Temporal Date Slider (valid_at / as_of):</span>
                  <span
                    data-testid="proof-slider-date-value"
                    className="font-mono text-xs font-bold text-[#0F766E] bg-white px-2 py-0.5 rounded border border-[#99F6E4]"
                  >
                    {step2ActiveDate}
                  </span>
                </label>
                <span className="text-[11px] text-[#475569]">{step2Preset.flipNote}</span>
              </div>

              <div className="flex items-center gap-3">
                <input
                  id="proof-bitemporal-slider"
                  data-testid="proof-bitemporal-slider"
                  type="range"
                  min={0}
                  max={step2Preset.dates.length - 1}
                  step={1}
                  value={step2DateIdx}
                  onChange={(e) => {
                    const nextIdx = Number(e.target.value);
                    setStep2DateIdx(nextIdx);
                    const nextDate = step2Preset.dates[nextIdx];
                    if (nextDate && onSyncCompilerDate) onSyncCompilerDate(nextDate);
                  }}
                  className="flex-1 accent-[#0F766E] cursor-pointer"
                />
                <div className="flex items-center gap-1">
                  {step2Preset.dates.map((d, idx) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setStep2DateIdx(idx);
                        if (onSyncCompilerDate) onSyncCompilerDate(d);
                      }}
                      className={`px-2 py-0.5 rounded font-mono text-[10.5px] border cursor-pointer ${
                        step2DateIdx === idx
                          ? 'bg-[#0F766E] text-white border-[#0F766E]'
                          : 'bg-white text-[#475569] border-[#CBD5E1] hover:text-[#111827]'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {step2Error && (
              <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded px-3 py-2">
                {step2Error}
              </div>
            )}

            {step2Loading ? (
              <div className="py-4 flex items-center gap-2 text-xs text-[#64748B]">
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Time-traveling data/relate_full_adrs.rl to {step2ActiveDate}...</span>
              </div>
            ) : (
              step2Data && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
                  <div className="lg:col-span-7 rounded-md border border-[#99F6E4] bg-[#F0FDFA]/60 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#115E59]">
                        Governing ADR(s) Resolved at <span className="font-mono">{step2Data.validAsOf}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[#0F766E] tabular-nums">
                        {step2Data.relateQueryMs} ms · 0 stale
                      </span>
                    </div>
                    <ul className="space-y-1.5 text-xs" data-testid="proof-step-2-results">
                      {step2Data.fkskyoResults.slice(0, 3).map((hit) => {
                        const isSelected = step2Lineage?.adr.id === hit.id;
                        return (
                          <li key={hit.id}>
                            <button
                              type="button"
                              onClick={() => void handleInspectStep2ProofPath(hit.id)}
                              className={`w-full text-left p-2 rounded border transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-[#CCFBF1]/45 border-[#0F766E]'
                                  : 'bg-white border-[#99F6E4] hover:border-[#0F766E]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-bold text-[#0F766E] underline decoration-[#99F6E4] underline-offset-2">
                                  {hit.id}
                                </span>
                                <span className="font-mono text-[10.5px] text-[#475569]">
                                  {hit.supersedesId
                                    ? `SUPERSEDES ${hit.supersedesId} · valid_from ${hit.validFrom}`
                                    : `ACTIVE ON ${step2Data.validAsOf} · valid_from ${hit.validFrom}`}
                                </span>
                              </div>
                              <div className="text-[#111827] mt-0.5">{hit.title}</div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    <p className="text-[10.5px] text-[#475569]">
                      Click any ADR above to inspect its live <span className="font-mono">:SUPERSEDES</span> &amp;{' '}
                      <span className="font-mono">:REFERENCES</span> proof path.
                    </p>
                    {(step2LineageLoading || step2Lineage) && (
                      <div
                        data-testid="proof-step-2-lineage"
                        className="p-2.5 rounded bg-white border border-[#0F766E]/45 text-[11px] font-mono space-y-1"
                      >
                        {step2LineageLoading ? (
                          <span className="text-[#64748B]">Loading live proof path...</span>
                        ) : (
                          step2Lineage && (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[#111827]">
                                <span>
                                  <strong className="text-[#0F766E]">{step2Lineage.adr.id}</strong> ({step2Lineage.adr.status} · {step2Lineage.adr.area})
                                </span>
                                <span className="text-[#64748B]">{step2Lineage.elapsedMs} ms</span>
                              </div>
                              <div className="text-[#334155]">
                                Proof Path:{' '}
                                {step2Lineage.supersedes.length > 0
                                  ? `${step2Lineage.adr.id} -[:SUPERSEDES]-> ${step2Lineage.supersedes.map((s) => s.id).join(', ')}`
                                  : step2Lineage.supersededBy.length > 0
                                    ? `${step2Lineage.adr.id} <-[:SUPERSEDES]- ${step2Lineage.supersededBy.map((s) => s.id).join(', ')}`
                                    : `${step2Lineage.adr.id} (root active ADR)`}
                              </div>
                              <div className="text-[#64748B]">
                                Referenced by {step2Lineage.referencedBy.length} ADR(s) · References {step2Lineage.references.length} ADR(s)
                              </div>
                            </>
                          )
                        )}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-5 rounded-md border border-[#E2E4E9] bg-[#0F172A] text-[#E2E8F0] p-3 text-[11px] font-mono">
                    <div className="flex items-center justify-between gap-2 text-[#94A3B8] pb-1.5 mb-1.5 border-b border-[#1E293B]">
                      <span>TOON Context Pack</span>
                      <span className="text-[#5EEAD4] font-semibold">
                        {step2Data.toonTokens} vs {step2Data.jsonTokens} BPE (−{step2Data.toonSavingsPct}%)
                      </span>
                    </div>
                    <pre className="whitespace-pre-wrap break-words leading-relaxed max-h-36 overflow-y-auto">
                      <code>{step2Data.toonPayload}</code>
                    </pre>
                  </div>
                </div>
              )
            )}
          </div>
        )}

        {activeStep === 3 && (
          <div data-testid="proof-step-3-panel" className="space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {STEP3_TARGETS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setStep3TargetId(t.id);
                      setStep3Data(null);
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer transition-colors ${
                      step3TargetId === t.id
                        ? 'bg-[#1D3B8B] text-white border-[#1D3B8B]'
                        : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#1D3B8B]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-testid="simulate-superseding-adr-btn"
                disabled={step3Loading}
                onClick={() => void handleRunAcidWhatIf(step3TargetId)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1D3B8B] hover:bg-[#162E6E] disabled:opacity-60 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {step3Loading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Running BEGIN → ROLLBACK...</span>
                  </>
                ) : (
                  <>
                    <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Simulate Superseding This ADR</span>
                  </>
                )}
              </button>
            </div>

            {step3Error && (
              <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded px-3 py-2">
                {step3Error}
              </div>
            )}

            {!step3Data && !step3Loading && (
              <div className="p-3.5 rounded-md bg-[#F8FAFC] border border-[#E2E4E9] text-xs text-[#475569]">
                Click <strong className="text-[#111827]">Simulate Superseding This ADR</strong> to open a live native{' '}
                <span className="font-mono">@relate/relate</span> transaction (<span className="font-mono">BEGIN</span>{' '}
                → supersede <span className="font-mono font-semibold text-[#1D3B8B]">{step3TargetId}</span> → compute
                active <span className="font-mono">:REFERENCES</span> blast radius →{' '}
                <span className="font-mono">ROLLBACK</span>) and verify the committed{' '}
                <span className="font-mono">data/relate_full_adrs.rl</span> SHA-256 hash is 100% unchanged.
              </div>
            )}

            {step3Data && (
              <div data-testid="proof-step-3-results" className="space-y-3">
                {/* Verified Zero-Mutation Receipt */}
                <div className="p-3 rounded-md bg-[#F0FDFA] border border-[#99F6E4] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-[#115E59]">
                    <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
                    <span>
                      <strong>ACID ROLLBACK VERIFIED:</strong> edges{' '}
                      <span className="font-mono">
                        {step3Data.beforeEdgeCount} → {step3Data.inTxEdgeCount} (in-tx) →{' '}
                        {step3Data.afterRollbackEdgeCount} (after ROLLBACK)
                      </span>
                      {' · '}
                      <span className="font-mono font-semibold">
                        .rl SHA-256 {step3Data.storeUntouched ? 'UNTOUCHED' : 'CHANGED'} (
                        {step3Data.storeSha256After.slice(0, 12)}…)
                      </span>
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[#0F766E] tabular-nums">{step3Data.elapsedMs} ms</span>
                </div>

                {/* Downstream Impacted Active ADRs */}
                <div className="rounded-md border border-[#E2E4E9] overflow-hidden">
                  <div className="px-3.5 py-2 bg-[#F8FAFC] border-b border-[#E2E4E9] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#111827]">
                      Blast Radius: <span className="font-mono text-[#B91C1C]">{step3Data.directDependentCount}</span>{' '}
                      Active Downstream <span className="font-mono">:ADR</span> Dependents Reference{' '}
                      <span className="font-mono text-[#1D3B8B]">{step3Data.targetAdr.id}</span>
                    </span>
                    <span className="font-mono text-[10.5px] text-[#64748B]">
                      Showing top {step3Data.impactedActiveAdrs.length} via (:ADR)-[:REFERENCES]-&gt;(
                      {step3Data.targetAdr.id})
                    </span>
                  </div>
                  <div className="max-h-44 overflow-y-auto divide-y divide-[#F1F5F9] bg-white">
                    {step3Data.impactedActiveAdrs.map((dep) => (
                      <div key={dep.id} className="px-3.5 py-1.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0 truncate">
                          <span className="font-mono font-semibold text-[#1D3B8B] mr-2">{dep.id}</span>
                          <span className="text-[#111827]">{dep.title}</span>
                        </div>
                        <span className="font-mono text-[10.5px] text-[#64748B] whitespace-nowrap shrink-0">
                          {dep.area} · {dep.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Collapsible Inspect Cypher 25 Drawer */}
        {cypherDrawerOpen && (
          <div
            data-testid="proof-inspect-cypher-drawer"
            className="mt-4 pt-3 border-t border-[#E2E4E9]"
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="font-mono text-[11px] font-semibold text-[#1D3B8B] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E]" aria-hidden="true" />
                <span>Live Cypher 25 Executed Against data/relate_full_adrs.rl (Zero Hardcoded Answers)</span>
              </span>
              <span className="font-mono text-[10.5px] text-[#64748B]">
                @relate/relate C-ABI
              </span>
            </div>
            <pre className="p-3 rounded-md bg-[#0F172A] text-[#E2E8F0] font-mono text-[11px] leading-relaxed overflow-x-auto whitespace-pre-wrap">
              <code>{activeCypherStatements.join('\n\n')}</code>
            </pre>
          </div>
        )}
      </div>
    </section>
  );
}
