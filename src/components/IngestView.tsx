import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Copy, GitBranch, Loader2, RotateCcw, Sparkles, Upload, Wand2 } from 'lucide-react';
import type { EntityKind, TemporalNode } from '../data/fkskyoScenarios';
import type { EvaluatedEdge, IngestEpisodeInput } from '../lib/fkskyoEngine';
import { SAMPLE_GIT_ADR_LOG } from '../lib/gitAdrImporter';

interface IngestViewProps {
  nodes: TemporalNode[];
  evaluatedEdges: EvaluatedEdge[];
  validAsOf: string;
  knownAsOf: string;
  canUndo: boolean;
  onUndoLastIngest: () => void;
  onIngestEpisode: (input: IngestEpisodeInput) => { ok: boolean; error?: string; supersededCount?: number };
  onBulkIngest: (rawInput: string) => {
    ok: boolean;
    addedCount: number;
    supersededCount: number;
    errors: string[];
  };
  onGitAdrIngest: (rawInput: string) => {
    ok: boolean;
    commitsParsed: number;
    adrsParsed: number;
    addedCount: number;
    supersededCount: number;
    errors: string[];
  };
  onReturnToCompiler: () => void;
}

const ENTITY_KINDS: EntityKind[] = ['Policy', 'Decision', 'Service', 'Artifact', 'Incident', 'Agent'];

const SAMPLE_BULK_TRACE = `# Paste pipe-delimited facts OR a JSON array to load into real Relate WASM
CheckoutAPI -> USES_CACHE -> AdaptiveEdgeCache | 2026-12-08 | 2026-12-08 | Emergency rollout replaced BypassCacheOnRetry with AdaptiveEdgeCache
AdaptiveEdgeCache -> REDUCES_LOAD -> LedgerPrimaryDB | 2026-12-08 | 2026-12-08 | Cut DB lock wait from 1.1s down to 140ms across EU checkout
CheckoutAPI -> MONITORED_BY -> CanaryLatencyGuard | 2026-12-08 | 2026-12-08 | Auto-rollback guard added after Pager #4418 postmortem`;

const SAMPLE_RAW_POSTMORTEM = `Postmortem Update (2026-12-08): Following Pager #4418, SRE rolled out AdaptiveEdgeCache on CheckoutAPI effective 2026-12-08, replacing BypassCacheOnRetry. AdaptiveEdgeCache immediately stabilizes LedgerPrimaryDB by coalescing duplicate retry writes. The team also attached CanaryLatencyGuard to monitor CheckoutAPI p99 latency automatically.`;

export function IngestView({
  nodes,
  evaluatedEdges,
  validAsOf,
  knownAsOf,
  canUndo,
  onUndoLastIngest,
  onIngestEpisode,
  onBulkIngest,
  onGitAdrIngest,
  onReturnToCompiler,
}: IngestViewProps) {
  const [mode, setMode] = useState<'single' | 'bulk' | 'git' | 'extract'>('single');
  const defaultSource = nodes.find((n) => n.label === 'Service')?.id ?? nodes[0]?.id ?? '';
  const [sourceId, setSourceId] = useState<string>(defaultSource);
  const [predicate, setPredicate] = useState('USES_CACHE');
  const [targetName, setTargetName] = useState('');
  const [targetKind, setTargetKind] = useState<EntityKind>('Policy');
  const [validFrom, setValidFrom] = useState(validAsOf);
  const [ingestedAt, setIngestedAt] = useState(knownAsOf);
  const [author, setAuthor] = useState('fkskyoReleaseBot');
  const [evidence, setEvidence] = useState('');

  const [bulkText, setBulkText] = useState('');
  const [gitAdrText, setGitAdrText] = useState('');
  const [rawNotes, setRawNotes] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [copiedGitCmd, setCopiedGitCmd] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const gitLogCommand = 'git log --format="COMMIT|%h|%ad|%an|%s" --date=iso-strict --name-only -n 30';

  const handleCopyGitCommand = async () => {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(gitLogCommand);
      }
    } catch {
      // Ignore clipboard errors
    }
    setCopiedGitCmd(true);
    window.setTimeout(() => setCopiedGitCmd(false), 1800);
  };

  useEffect(() => {
    if (!nodes.some((n) => n.id === sourceId)) {
      const nextSrc = nodes.find((n) => n.label === 'Service')?.id ?? nodes[0]?.id ?? '';
      setSourceId(nextSrc);
    }
  }, [nodes, sourceId]);

  useEffect(() => {
    setValidFrom(validAsOf);
    setIngestedAt(knownAsOf);
  }, [validAsOf, knownAsOf]);

  const nodeNameById = useMemo(() => new Map(nodes.map((n) => [n.id, n.name])), [nodes]);

  const handleLoadSampleContradiction = () => {
    setMode('single');
    const svcNode = nodes.find((n) => n.label === 'Service') ?? nodes[0];
    if (svcNode) setSourceId(svcNode.id);
    const activeEdge = evaluatedEdges.find((e) => e.source === svcNode?.id && e.temporalState === 'active');
    const pred = activeEdge?.predicate ?? 'USES_CACHE';
    setPredicate(pred);
    if (pred === 'USES_AUTH') {
      setTargetName('HardwarePasskeyOIDC');
      setTargetKind('Decision');
      setEvidence('ADR-29 upgraded BillingWorker to HardwarePasskeyOIDC for zero-trust webhook signing.');
    } else if (pred === 'ENFORCES') {
      setTargetName('EdgeRiskMLv3');
      setTargetKind('Policy');
      setEvidence('Deployed EdgeRiskMLv3 removing hard DeviceGraphAPI timeout dependency.');
    } else if (pred === 'USES_POLICY') {
      setTargetName('ZeroLatencyHSMQuorumV4');
      setTargetKind('Policy');
      setEvidence(`Emergency rollout switched ${svcNode?.name ?? 'Service'} to ZeroLatencyHSMQuorumV4, cutting HSM failover saturation.`);
    } else if (pred === 'BOOKED_HOTEL') {
      setTargetName('ShibuyaSkylineHotel');
      setTargetKind('Policy');
      setEvidence('Updated TokyoTripPlan booking to ShibuyaSkylineHotel after last-minute venue change.');
    } else {
      setTargetName('AdaptiveEdgeCache');
      setTargetKind('Policy');
      setEvidence(`Emergency rollout switched ${svcNode?.name ?? 'CheckoutAPI'} to AdaptiveEdgeCache, cutting downstream lock wait by 84%.`);
    }
    setValidFrom(validAsOf);
    setIngestedAt(knownAsOf);
    setAuthor('fkskyoIncidentAgent');
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSubmitSingle = (e: FormEvent) => {
    e.preventDefault();
    const res = onIngestEpisode({
      sourceId,
      predicate,
      targetName,
      targetKind,
      validFrom,
      ingestedAt,
      author,
      evidence,
    });
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Could not ingest fact.');
      setSuccessMsg(null);
      return;
    }
    setErrorMsg(null);
    const count = res.supersededCount ?? 0;
    setSuccessMsg(
      count > 0
        ? `Fact synced to Relate WASM. Non-destructively superseded ${count} conflicting active ${count === 1 ? 'edge' : 'edges'} (valid_until set to ${validFrom}).`
        : `Fact synced to live Relate WASM bi-temporal graph effective ${validFrom}.`,
    );
    setTargetName('');
    setEvidence('');
  };

  const handleSubmitBulk = (e: FormEvent) => {
    e.preventDefault();
    const res = onBulkIngest(bulkText);
    if (!res.ok) {
      setErrorMsg(res.errors.join(' '));
      setSuccessMsg(null);
      return;
    }
    setErrorMsg(res.errors.length > 0 ? res.errors.join(' ') : null);
    setSuccessMsg(
      `Imported ${res.addedCount} ${res.addedCount === 1 ? 'fact' : 'facts'} into live Relate WASM (${res.supersededCount} conflicting edges automatically superseded).`,
    );
    setBulkText('');
  };

  const handleSubmitGitAdr = (e: FormEvent) => {
    e.preventDefault();
    const res = onGitAdrIngest(gitAdrText);
    if (!res.ok) {
      setErrorMsg(res.errors.join(' '));
      setSuccessMsg(null);
      return;
    }
    setErrorMsg(res.errors.length > 0 ? res.errors.join(' ') : null);
    setSuccessMsg(
      `Parsed ${res.adrsParsed} ADR${res.adrsParsed === 1 ? '' : 's'} & ${res.commitsParsed} git commit${res.commitsParsed === 1 ? '' : 's'} -> synced ${res.addedCount} bi-temporal edges to Relate WASM (${res.supersededCount} superseded non-destructively).`,
    );
    setGitAdrText('');
  };

  const handleExtractProse = async (e: FormEvent) => {
    e.preventDefault();
    setExtracting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const resp = await fetch('/api/extract-facts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: rawNotes, defaultDate: validAsOf }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setErrorMsg(data?.error ?? `Extraction failed (${resp.status})`);
        return;
      }
      const factsJson = JSON.stringify(data.facts ?? [], null, 2);
      const res = onBulkIngest(factsJson);
      if (!res.ok) {
        setErrorMsg(res.errors.join(' '));
        return;
      }
      setSuccessMsg(
        `Extracted & synced ${res.addedCount} bi-temporal ${res.addedCount === 1 ? 'fact' : 'facts'} from prose into Relate WASM (${res.supersededCount} conflicting edges superseded).`,
      );
      setRawNotes('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error calling /api/extract-facts');
    } finally {
      setExtracting(false);
    }
  };

  return (
    <div className="max-w-[1240px] mx-auto px-4 sm:px-6 py-8 sm:py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#64748B] mb-2">
            Non-Destructive Conflict Resolution · Syncs Live to @relate/relate-wasm
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827] text-balance mb-2">
            Ingest facts, bulk traces, or raw postmortem notes
          </h1>
          <p className="text-sm text-[#475569]">
            Write a contradicting episode, bulk-import pipe/JSON triples, or extract structured bi-temporal facts
            directly from messy engineering prose into live Relate WASM.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start md:self-auto">
          <button
            type="button"
            onClick={handleLoadSampleContradiction}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#1D3B8B] bg-white border border-[#1D3B8B]/35 hover:bg-[#EFF6FF] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" aria-hidden="true" />
            <span>Load Sample Contradiction</span>
          </button>

          {canUndo && (
            <button
              type="button"
              onClick={() => {
                onUndoLastIngest();
                setSuccessMsg('Reverted last ingested change in Relate WASM.');
                setErrorMsg(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:text-[#111827] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Undo Last</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Single Episode | Bulk Import | Extract from Prose */}
        <div className="lg:col-span-5 bg-white border border-[#E2E4E9] rounded-lg overflow-hidden">
          <div
            role="tablist"
            aria-label="Ingest mode"
            className="grid grid-cols-4 border-b border-[#E2E4E9] bg-[#F8FAFC] text-xs font-medium"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'single'}
              onClick={() => {
                setMode('single');
                setErrorMsg(null);
              }}
              className={`py-2.5 px-1.5 text-center transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'single'
                  ? 'bg-white text-[#111827] border-b-2 border-[#1D3B8B]'
                  : 'text-[#64748B] hover:text-[#111827]'
              }`}
            >
              Single Fact
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'bulk'}
              onClick={() => {
                setMode('bulk');
                setErrorMsg(null);
              }}
              className={`py-2.5 px-1.5 text-center transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'bulk'
                  ? 'bg-white text-[#111827] border-b-2 border-[#1D3B8B]'
                  : 'text-[#64748B] hover:text-[#111827]'
              }`}
            >
              Bulk Import
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'git'}
              onClick={() => {
                setMode('git');
                setErrorMsg(null);
              }}
              className={`py-2.5 px-1.5 text-center transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'git'
                  ? 'bg-white text-[#111827] border-b-2 border-[#1D3B8B]'
                  : 'text-[#64748B] hover:text-[#111827]'
              }`}
            >
              Git / ADR
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'extract'}
              onClick={() => {
                setMode('extract');
                setErrorMsg(null);
              }}
              className={`py-2.5 px-1.5 text-center transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'extract'
                  ? 'bg-white text-[#111827] border-b-2 border-[#1D3B8B]'
                  : 'text-[#64748B] hover:text-[#111827]'
              }`}
            >
              Extract Prose
            </button>
          </div>

          {mode === 'single' ? (
            <form onSubmit={handleSubmitSingle} className="p-5 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="ingest-subject" className="block text-xs font-medium text-[#334155] mb-1">
                    Subject entity
                  </label>
                  <select
                    id="ingest-subject"
                    value={sourceId}
                    onChange={(e) => setSourceId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name} ({n.label})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="ingest-predicate" className="block text-xs font-medium text-[#334155] mb-1">
                    Relationship predicate
                  </label>
                  <input
                    id="ingest-predicate"
                    type="text"
                    value={predicate}
                    onChange={(e) => setPredicate(e.target.value)}
                    placeholder="USES_CACHE"
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="ingest-target" className="block text-xs font-medium text-[#334155] mb-1">
                    Target entity name
                  </label>
                  <input
                    id="ingest-target"
                    type="text"
                    value={targetName}
                    onChange={(e) => setTargetName(e.target.value)}
                    placeholder="e.g. AdaptiveEdgeCache"
                    className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                  />
                </div>

                <div>
                  <label htmlFor="ingest-kind" className="block text-xs font-medium text-[#334155] mb-1">
                    Target label
                  </label>
                  <select
                    id="ingest-kind"
                    value={targetKind}
                    onChange={(e) => setTargetKind(e.target.value as EntityKind)}
                    className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                  >
                    {ENTITY_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="ingest-valid-from" className="block text-xs font-medium text-[#334155] mb-1">
                    Valid-from (reality)
                  </label>
                  <input
                    id="ingest-valid-from"
                    type="date"
                    value={validFrom}
                    onChange={(e) => setValidFrom(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                  />
                </div>

                <div>
                  <label htmlFor="ingest-recorded-at" className="block text-xs font-medium text-[#334155] mb-1">
                    Ingested-at (knowledge)
                  </label>
                  <input
                    id="ingest-recorded-at"
                    type="date"
                    value={ingestedAt}
                    onChange={(e) => setIngestedAt(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ingest-author" className="block text-xs font-medium text-[#334155] mb-1">
                  Writing agent / source
                </label>
                <input
                  id="ingest-author"
                  type="text"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                />
              </div>

              <div>
                <label htmlFor="ingest-evidence" className="block text-xs font-medium text-[#334155] mb-1">
                  Provenance evidence note
                </label>
                <textarea
                  id="ingest-evidence"
                  rows={3}
                  value={evidence}
                  onChange={(e) => setEvidence(e.target.value)}
                  placeholder="Explain why this change occurred so agents can cite it..."
                  className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
                />
              </div>

              {errorMsg && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {errorMsg}
                </p>
              )}

              {successMsg && (
                <div
                  role="status"
                  data-testid="ingest-success-banner"
                  className="p-3 rounded-md bg-[#F0FDF4] border border-[#86EFAC] text-xs text-[#166534] space-y-2"
                >
                  <p className="font-medium">{successMsg}</p>
                  <button
                    type="button"
                    onClick={onReturnToCompiler}
                    className="inline-flex items-center gap-1 font-semibold text-[#1D3B8B] hover:underline cursor-pointer"
                  >
                    <span>Inspect updated graph in Compiler</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              <button
                type="submit"
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] rounded-md transition-colors cursor-pointer"
              >
                Commit Fact to Bi-Temporal Graph
              </button>
            </form>
          ) : mode === 'bulk' ? (
            <form onSubmit={handleSubmitBulk} className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="bulk-import-textarea" className="text-xs font-medium text-[#334155]">
                  Pipe-delimited facts or JSON array
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setBulkText(SAMPLE_BULK_TRACE);
                    setErrorMsg(null);
                  }}
                  className="text-xs font-medium text-[#1D3B8B] hover:underline cursor-pointer"
                >
                  Load sample trace
                </button>
              </div>

              <textarea
                id="bulk-import-textarea"
                rows={8}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                spellCheck={false}
                placeholder={`Subject -> PREDICATE -> Target | 2026-12-08 | 2026-12-08 | Evidence note\n\nOr JSON array:\n[{"source":"CheckoutAPI","predicate":"USES_CACHE","target":"EdgeCache","validFrom":"2026-12-08","evidence":"..."}]`}
                className="w-full p-3 font-mono text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
              />

              {errorMsg && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {errorMsg}
                </p>
              )}

              {successMsg && (
                <div
                  role="status"
                  data-testid="ingest-success-banner"
                  className="p-3 rounded-md bg-[#F0FDF4] border border-[#86EFAC] text-xs text-[#166534] space-y-2"
                >
                  <p className="font-medium">{successMsg}</p>
                  <button
                    type="button"
                    onClick={onReturnToCompiler}
                    className="inline-flex items-center gap-1 font-semibold text-[#1D3B8B] hover:underline cursor-pointer"
                  >
                    <span>Inspect updated graph in Compiler</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] rounded-md transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Import Batch into Relate WASM</span>
              </button>
            </form>
          ) : mode === 'git' ? (
            <form onSubmit={handleSubmitGitAdr} className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="git-adr-textarea" className="text-xs font-medium text-[#334155]">
                  Paste git log or ADR Markdown
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setGitAdrText(SAMPLE_GIT_ADR_LOG);
                    setErrorMsg(null);
                  }}
                  className="text-xs font-medium text-[#1D3B8B] hover:underline cursor-pointer"
                >
                  Load Git + ADR sample
                </button>
              </div>

              <div className="p-2.5 rounded-md bg-[#F8FAFC] border border-[#E2E4E9] space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#475569]">
                  <span>Export from any local repo (preserves same-day order):</span>
                  <button
                    type="button"
                    onClick={handleCopyGitCommand}
                    className="inline-flex items-center gap-1 font-medium text-[#1D3B8B] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedGitCmd ? (
                      <>
                        <Check className="w-3 h-3 text-[#0F766E]" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        <span>Copy cmd</span>
                      </>
                    )}
                  </button>
                </div>
                <code className="block font-mono text-[10.5px] text-[#111827] break-all">{gitLogCommand}</code>
              </div>

              <textarea
                id="git-adr-textarea"
                rows={7}
                value={gitAdrText}
                onChange={(e) => setGitAdrText(e.target.value)}
                spellCheck={false}
                placeholder={`Paste ADR Markdown (# ADR-012: ...) or output of the git log command above.\n\nChronological commits & ADRs automatically supersede older conflicting edges in Relate WASM.`}
                className="w-full p-3 font-mono text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
              />

              {errorMsg && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {errorMsg}
                </p>
              )}

              {successMsg && (
                <div
                  role="status"
                  data-testid="ingest-success-banner"
                  className="p-3 rounded-md bg-[#F0FDF4] border border-[#86EFAC] text-xs text-[#166534] space-y-2"
                >
                  <p className="font-medium">{successMsg}</p>
                  <button
                    type="button"
                    onClick={onReturnToCompiler}
                    className="inline-flex items-center gap-1 font-semibold text-[#1D3B8B] hover:underline cursor-pointer"
                  >
                    <span>Inspect updated graph in Compiler</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] rounded-md transition-colors cursor-pointer"
              >
                <GitBranch className="w-4 h-4" aria-hidden="true" />
                <span>Import Git &amp; ADR History → Relate WASM</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleExtractProse} className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="prose-extract-textarea" className="text-xs font-medium text-[#334155]">
                  Raw incident notes, ADR, or Slack thread
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setRawNotes(SAMPLE_RAW_POSTMORTEM);
                    setErrorMsg(null);
                  }}
                  className="text-xs font-medium text-[#1D3B8B] hover:underline cursor-pointer"
                >
                  Load sample postmortem
                </button>
              </div>

              <p className="text-[11px] text-[#64748B]">
                Optional AI extractor (requires <span className="font-mono">GEMINI_API_KEY</span> in{' '}
                <span className="font-mono">.env</span>). Single Fact, Bulk Import, and Git / ADR run 100% locally with
                no API key.
              </p>

              <textarea
                id="prose-extract-textarea"
                rows={7}
                value={rawNotes}
                onChange={(e) => setRawNotes(e.target.value)}
                placeholder="Paste any raw incident postmortem, engineering RFC, or Slack update—extracts structured bi-temporal triples and syncs them directly into Relate WASM..."
                className="w-full p-3 text-xs leading-relaxed bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#111827] focus:outline-none focus:border-[#1D3B8B]"
              />

              {errorMsg && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {errorMsg}
                </p>
              )}

              {successMsg && (
                <div
                  role="status"
                  data-testid="ingest-success-banner"
                  className="p-3 rounded-md bg-[#F0FDF4] border border-[#86EFAC] text-xs text-[#166534] space-y-2"
                >
                  <p className="font-medium">{successMsg}</p>
                  <button
                    type="button"
                    onClick={onReturnToCompiler}
                    className="inline-flex items-center gap-1 font-semibold text-[#1D3B8B] hover:underline cursor-pointer"
                  >
                    <span>Inspect updated graph in Compiler</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={extracting}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
              >
                {extracting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Extracting Bi-Temporal Facts...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4" aria-hidden="true" />
                    <span>Extract Facts → Relate WASM</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        {/* Right: Bi-Temporal Audit Ledger */}
        <div className="lg:col-span-7 bg-white border border-[#E2E4E9] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E4E9] flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[#111827]">Bi-Temporal Audit Ledger</h2>
            <span className="font-mono text-xs text-[#64748B] tabular-nums" data-testid="ledger-edge-count">
              {evaluatedEdges.length} edges stored
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E4E9] text-[#475569]">
                  <th className="px-4 py-2.5 font-medium">Fact Triple</th>
                  <th className="px-3 py-2.5 font-medium">Valid / Ingested</th>
                  <th className="px-3 pr-4 py-2.5 font-medium text-right">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E4E9]">
                {[...evaluatedEdges].reverse().map((edge) => (
                  <tr key={edge.id} className="align-top">
                    <td className="px-4 py-3 max-w-[320px]">
                      <div className="font-mono font-medium text-[#111827] break-words">
                        {nodeNameById.get(edge.source) ?? edge.source} → {edge.predicate} →{' '}
                        {nodeNameById.get(edge.target) ?? edge.target}
                      </div>
                      <div className="text-[#64748B] mt-0.5 break-words">{edge.evidence}</div>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] tabular-nums text-[#334155] whitespace-nowrap">
                      <div>valid: {edge.validFrom} → {edge.validUntil ?? 'now'}</div>
                      <div className="text-[#64748B]">ingested: {edge.ingestedAt}</div>
                    </td>
                    <td className="px-3 pr-4 py-3 font-mono text-[11px] font-semibold whitespace-nowrap text-right">
                      {edge.temporalState === 'active' ? (
                        <span className="text-[#1D3B8B]">ACTIVE</span>
                      ) : edge.temporalState === 'superseded' ? (
                        <span className="text-[#B45309]">SUPERSEDED</span>
                      ) : edge.temporalState === 'unrecorded' ? (
                        <span className="text-[#64748B]">UNRECORDED</span>
                      ) : (
                        <span className="text-[#94A3B8]">FUTURE</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
