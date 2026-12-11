import { useRef, useState } from 'react';
import { Check, Copy, Loader2, Play, Terminal } from 'lucide-react';
import { LLM_EVAL_SNAPSHOT } from '../data/llmEvalSnapshot';
import { REAL_ADR_BENCHMARK_SNAPSHOT } from '../data/realAdrBenchmarkSnapshot';
import type { CompiledContextResult } from '../lib/fkskyoEngine';

interface BenchmarksViewProps {
  taskQuery: string;
  compiled: CompiledContextResult;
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

const REPRO_COMMAND = 'npm run bench:llm -- --replay && npm run bench:real && npm test';

export function BenchmarksView({ taskQuery, compiled }: BenchmarksViewProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [showdownLoading, setShowdownLoading] = useState(false);
  const [showdownError, setShowdownError] = useState<string | null>(null);
  const [showdownResult, setShowdownResult] = useState<AgentShowdownResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const handleCopyRepro = async () => {
    try {
      await navigator.clipboard?.writeText(REPRO_COMMAND);
    } catch {
      // Ignore clipboard errors
    }
    setCopiedCmd(true);
    window.setTimeout(() => setCopiedCmd(false), 1600);
  };

  const handleRunShowdown = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setShowdownLoading(true);
    setShowdownError(null);
    try {
      const resp = await fetch('/api/agent-showdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          taskQuery,
          flatRagJson: compiled.flatRagBaseline.jsonPayload,
          fkskyoToon: compiled.toonPayload,
          validAsOf: compiled.validAsOf,
          knownAsOf: compiled.knownAsOf,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setShowdownError(data?.error ?? `Showdown failed (${resp.status})`);
        return;
      }
      setShowdownResult(data as AgentShowdownResponse);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setShowdownError(err instanceof Error ? err.message : 'Unable to reach Gemini showdown route.');
      }
    } finally {
      setShowdownLoading(false);
    }
  };

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-8 py-8 space-y-8">
      {/* SECTION 01: FROZEN 40-QUESTION LLM VS FKSKYO EVALUATION */}
      <section aria-label="Frozen 40-Question Evaluation" className="ledger-frame rounded-xl overflow-hidden">
        <div
          className="px-6 py-5 border-b flex flex-wrap items-end justify-between gap-4"
          style={{ borderColor: 'var(--hairline)' }}
        >
          <div>
            <p className="font-mono text-xs tabular-nums mb-1" style={{ color: 'var(--sakura-deep)' }}>
              01. Frozen 40-Question Benchmark · SHA-256 {LLM_EVAL_SNAPSHOT.datasetSha256.slice(0, 12)}
            </p>
            <h1 className="font-editorial text-3xl sm:text-4xl leading-none tracking-[-0.02em]" style={{ color: 'var(--ink-primary)' }}>
              Deterministic Graph vs. LLM + RAG Baselines
            </h1>
            <p className="mt-2 text-sm max-w-2xl" style={{ color: 'var(--ink-secondary)' }}>
              Evaluated directly against all 788 real Neo4j Relate ADRs ({LLM_EVAL_SNAPSHOT.categoryCounts.multi_hop_supersession} multi-hop supersession, {LLM_EVAL_SNAPSHOT.categoryCounts.bitemporal_point_in_time} bi-temporal, {LLM_EVAL_SNAPSHOT.categoryCounts.blast_radius_references} blast-radius, {LLM_EVAL_SNAPSHOT.categoryCounts.negative_control_trap} negative-control traps) with real <span className="font-mono text-xs">o200k_base</span> BPE token counts.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyRepro()}
            className="btn-hairline h-9 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            {copiedCmd ? (
              <>
                <Check className="w-3.5 h-3.5" style={{ color: 'var(--pass-ink)' }} />
                <span>Copied replay command</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy offline replay CLI</span>
              </>
            )}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse" data-testid="benchmarks-eval-table">
            <thead>
              <tr
                className="border-b"
                style={{
                  backgroundColor: 'var(--sakura-soft)',
                  borderColor: 'var(--hairline)',
                  color: 'var(--ink-secondary)',
                }}
              >
                <th className="py-3.5 px-6 font-medium whitespace-nowrap">System</th>
                <th className="py-3.5 px-4 font-medium whitespace-nowrap text-right">Clean Pass</th>
                <th className="py-3.5 px-4 font-medium whitespace-nowrap text-right">Multi-Hop</th>
                <th className="py-3.5 px-4 font-medium whitespace-nowrap text-right">Bi-Temporal</th>
                <th className="py-3.5 px-4 font-medium whitespace-nowrap text-right">Blast Radius</th>
                <th className="py-3.5 px-4 font-medium whitespace-nowrap text-right">Mean Tokens</th>
                <th className="py-3.5 px-6 font-medium whitespace-nowrap text-right">p50 Latency</th>
              </tr>
            </thead>
            <tbody>
              {LLM_EVAL_SNAPSHOT.systems.map((sys) => {
                const isWinner = sys.systemKey === 'system_d_fkskyo';
                return (
                  <tr
                    key={sys.systemKey}
                    className="border-b last:border-b-0"
                    style={{
                      borderColor: 'var(--hairline)',
                      backgroundColor: isWinner ? 'var(--pass-surface)' : 'transparent',
                    }}
                  >
                    <td className="py-4 px-6">
                      <div className="font-medium text-sm" style={{ color: 'var(--ink-primary)' }}>
                        {sys.label}
                      </div>
                      <div className="font-mono text-[11px] mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                        {sys.modelOrEngine}
                        {sys.cypherErrors ? ` · ${sys.cypherErrors} Cypher errors` : ''}
                      </div>
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="inline-flex flex-col items-end gap-1 min-w-[92px]">
                        <span
                          className="font-semibold text-sm"
                          style={{ color: isWinner ? 'var(--pass-ink)' : 'var(--ink-primary)' }}
                        >
                          {sys.cleanPassRatePct}%
                        </span>
                        <div className="w-20 h-1 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--hairline)' }}>
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${sys.cleanPassRatePct}%`,
                              backgroundColor: isWinner ? 'var(--pass-ink)' : 'var(--sakura-primary)',
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--ink-primary)' }}>
                      {sys.categoryBreakdown.multi_hop_supersession.passRatePct}%
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--ink-primary)' }}>
                      {sys.categoryBreakdown.bitemporal_point_in_time.passRatePct}%
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--ink-primary)' }}>
                      {sys.categoryBreakdown.blast_radius_references.passRatePct}%
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--ink-secondary)' }}>
                      {sys.meanPromptTokens}
                    </td>
                    <td className="py-4 px-6 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--ink-secondary)' }}>
                      {sys.p50LatencyMs} ms
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 02: ALL 94 SUPERSEDED ADRS + HONEST LIMITS + LIVE GEMINI SHOWDOWN */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left: Full 94-ADR Census & Honest Scope Limits (6 cols) */}
        <section className="lg:col-span-6 ledger-frame rounded-xl p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <p className="font-mono text-xs" style={{ color: 'var(--sakura-deep)' }}>
              02. Exhaustive 94-ADR Census & Honest Boundaries
            </p>
            <h2 className="font-editorial text-2xl sm:text-3xl leading-tight" style={{ color: 'var(--ink-primary)' }}>
              100% clean resolution across every retired Relate ADR.
            </h2>

            <dl className="grid grid-cols-3 pt-4 border-t" style={{ borderColor: 'var(--hairline)' }}>
              <div className="pr-3 border-r" style={{ borderColor: 'var(--hairline)' }}>
                <dt className="text-xs" style={{ color: 'var(--ink-muted)' }}>Raw BM25</dt>
                <dd className="mt-1 font-mono text-lg font-medium tabular-nums" style={{ color: 'var(--fail-ink)' }}>
                  0% (94 leaks)
                </dd>
              </div>
              <div className="px-3 border-r" style={{ borderColor: 'var(--hairline)' }}>
                <dt className="text-xs" style={{ color: 'var(--ink-muted)' }}>Filtered BM25</dt>
                <dd className="mt-1 font-mono text-lg font-medium tabular-nums" style={{ color: 'var(--ink-primary)' }}>
                  {REAL_ADR_BENCHMARK_SNAPSHOT.filteredBm25CleanRatePct}%
                </dd>
              </div>
              <div className="pl-3">
                <dt className="text-xs" style={{ color: 'var(--ink-muted)' }}>fkskyo</dt>
                <dd className="mt-1 font-mono text-lg font-semibold tabular-nums" style={{ color: 'var(--pass-ink)' }}>
                  100% (94/94)
                </dd>
              </div>
            </dl>

            <div className="pt-4 border-t space-y-2 text-xs leading-relaxed" style={{ borderColor: 'var(--hairline)', color: 'var(--ink-secondary)' }}>
              <p className="font-medium" style={{ color: 'var(--ink-primary)' }}>
                Honest engineering limits:
              </p>
              <p>
                • Negative-control abstention scored 3/5 (60%) on trap questions where a non-existent ADR shared high keyword overlap with an active topic—reported unedited above.
              </p>
              <p>
                • Native <span className="font-mono">.rl</span> stores enforce single-writer file locks; concurrent read-only queries work safely while concurrent writers raise a clean typed lock error.
              </p>
              <p>
                • Supersession chains are bounded to <span className="font-mono">1..6</span> hops with cycle-termination safeguards tested across self-referential edges.
              </p>
            </div>
          </div>

          <div
            className="rounded-lg p-3.5 border flex items-center gap-2.5 font-mono text-[11.5px]"
            style={{ backgroundColor: 'var(--sumi-code)', borderColor: 'var(--sumi-border)', color: 'var(--code-text)' }}
          >
            <Terminal className="w-4 h-4 shrink-0" style={{ color: 'var(--code-keyword)' }} aria-hidden="true" />
            <span className="truncate">{REPRO_COMMAND}</span>
          </div>
        </section>

        {/* Right: Optional Live Gemini A/B Agent Showdown (6 cols) */}
        <section className="lg:col-span-6 ledger-frame rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <p className="font-mono text-xs" style={{ color: 'var(--sakura-deep)' }}>
              03. Live Controlled A/B Showdown
            </p>
            <h2 className="font-editorial text-2xl sm:text-3xl leading-tight" style={{ color: 'var(--ink-primary)' }}>
              Same prompt, two memory contexts.
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              Send identical system instructions to Gemini twice in parallel: once with Flat RAG JSON and once with fkskyo&apos;s compiled TOON graph context.
            </p>
          </div>

          <div className="space-y-4 flex-1 flex flex-col justify-end">
            {showdownError && (
              <div
                role="alert"
                className="rounded-lg p-3.5 text-xs border"
                style={{
                  backgroundColor: 'var(--fail-surface)',
                  borderColor: 'var(--fail-border)',
                  color: 'var(--fail-ink)',
                }}
              >
                {showdownError}
              </div>
            )}

            {showdownResult && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div
                  className="rounded-lg p-3.5 border space-y-1.5"
                  style={{ backgroundColor: 'var(--fail-surface)', borderColor: 'var(--fail-border)' }}
                >
                  <p className="font-mono font-semibold" style={{ color: 'var(--fail-ink)' }}>
                    Flat RAG ({showdownResult.flatLatencyMs} ms)
                  </p>
                  <p className="leading-relaxed" style={{ color: 'var(--ink-primary)' }}>
                    {showdownResult.flatAnswer}
                  </p>
                </div>
                <div
                  className="rounded-lg p-3.5 border space-y-1.5"
                  style={{ backgroundColor: 'var(--pass-surface)', borderColor: 'var(--pass-border)' }}
                >
                  <p className="font-mono font-semibold" style={{ color: 'var(--pass-ink)' }}>
                    fkskyo TOON ({showdownResult.fkskyoLatencyMs} ms)
                  </p>
                  <p className="leading-relaxed" style={{ color: 'var(--ink-primary)' }}>
                    {showdownResult.fkskyoAnswer}
                  </p>
                </div>
              </div>
            )}

            <div className="pt-3 border-t flex items-center justify-between gap-4" style={{ borderColor: 'var(--hairline)' }}>
              <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                Requires server <span className="font-mono">GEMINI_API_KEY</span> (offline tabs need zero keys)
              </span>
              <button
                type="button"
                disabled={showdownLoading}
                onClick={() => void handleRunShowdown()}
                className="btn-primary-sakura px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {showdownLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Running…
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Run Live Showdown
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
