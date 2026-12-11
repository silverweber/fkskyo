import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy, Download, Layers, Terminal, Upload, X } from 'lucide-react';
import type { ScenarioPreset, TemporalNode } from '../data/fkskyoScenarios';
import type { EvaluatedEdge, IngestEpisodeInput, RelateArtifacts } from '../lib/fkskyoEngine';
import { executeRelateCypher, type RelateQueryResult, type RelateSyncSummary } from '../lib/relateWasm';
import { IngestView } from './IngestView';

interface RelateKitViewProps {
  scenarios: ScenarioPreset[];
  activeDatasetId: string;
  onSelectDataset: (datasetId: string) => void;
  validAsOf: string;
  knownAsOf: string;
  relateSync: RelateSyncSummary | null;
  relateSyncVersion: number;
  artifacts: RelateArtifacts;
  nodes: TemporalNode[];
  evaluatedEdges: EvaluatedEdge[];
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
  onDownloadCypher: () => void;
  onDownloadFile: (filename: string, content: string) => void;
  onExportSnapshot: () => void;
  onImportSnapshot: (rawJson: string) => { ok: boolean; message: string };
}

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

const CLI_AND_MCP_SNIPPET = `# 1. Query all 788 Relate ADRs read-only via @relate/relate
npx tsx scripts/fkskyo-cli.ts query-rl \\
  --db data/relate_full_adrs.rl \\
  "MATCH (a:ADR {id: 'ADR-0004'})<-[:SUPERSEDES*1..4]-(curr:ADR) RETURN curr.id, curr.title"

# 2. Ingest your own repo's ADRs into a single .rl file
npx tsx scripts/fkskyo-cli.ts ingest-repo ./docs/adr --out ./my_repo.rl

# 3. Run frozen 40-question eval offline (0 API keys)
npm run bench:llm -- --replay

# 4. Connect Claude Desktop / Cursor via stdio MCP (7 tools)
{
  "mcpServers": {
    "fkskyo": {
      "command": "npx",
      "args": ["tsx", "scripts/fkskyo-mcp.ts", "--persist", "./memory.rl"]
    }
  }
}`;

export function RelateKitView({
  scenarios,
  activeDatasetId,
  onSelectDataset,
  validAsOf,
  knownAsOf,
  relateSync,
  relateSyncVersion,
  nodes,
  evaluatedEdges,
  canUndo,
  onUndoLastIngest,
  onIngestEpisode,
  onBulkIngest,
  onGitAdrIngest,
  onDownloadCypher,
  onExportSnapshot,
  onImportSnapshot,
}: RelateKitViewProps) {
  const livePresets = useMemo(
    () => [
      {
        index: '01.',
        kicker: 'Bi-Temporal',
        title: 'Active Facts',
        cypher: `MATCH (s)-[r]->(t)
WHERE r.valid_from <= '${validAsOf}'
  AND (r.valid_until IS NULL OR r.valid_until > '${validAsOf}')
  AND r.ingested_at <= '${knownAsOf}'
RETURN s.name AS subject, type(r) AS predicate, t.name AS object, r.valid_from AS valid_from
ORDER BY r.valid_from DESC
LIMIT 12`,
      },
      {
        index: '02.',
        kicker: 'Cypher 25',
        title: 'SHORTEST 1 Path',
        cypher: `MATCH p = SHORTEST 1 (a)-[r]->+(b)
WHERE a.name <> b.name
  AND ALL(rel IN relationships(p) WHERE rel.valid_from <= '${validAsOf}' AND (rel.valid_until IS NULL OR rel.valid_until > '${validAsOf}'))
RETURN a.name AS source, b.name AS target, length(p) AS hops
ORDER BY hops DESC
LIMIT 8`,
      },
      {
        index: '03.',
        kicker: 'Audit Trail',
        title: 'Superseded Edges',
        cypher: `MATCH (s)-[r]->(t)
WHERE r.valid_until IS NOT NULL
RETURN s.name AS subject, type(r) AS predicate, t.name AS retired_target, r.valid_until AS retired_on
ORDER BY r.valid_until DESC
LIMIT 12`,
      },
      {
        index: '04.',
        kicker: 'Topology',
        title: 'Predicate Density',
        cypher: `MATCH ()-[r]->()
RETURN type(r) AS predicate, count(r) AS total_edges
ORDER BY total_edges DESC`,
      },
      {
        index: '05.',
        kicker: 'Entities',
        title: 'Graph Nodes',
        cypher: `MATCH (n)
RETURN n.name AS entity, labels(n) AS labels
ORDER BY n.name
LIMIT 16`,
      },
    ],
    [validAsOf, knownAsOf],
  );

  const [selectedPresetIdx, setSelectedPresetIdx] = useState<number | null>(0);
  const [liveQueryInput, setLiveQueryInput] = useState<string>(livePresets[0].cypher);
  const [executedQuery, setExecutedQuery] = useState<string>(livePresets[0].cypher);
  const [runNonce, setRunNonce] = useState(0);
  const [wasmResult, setWasmResult] = useState<RelateQueryResult | null>(null);

  const [kitSheetOpen, setKitSheetOpen] = useState(false);
  const [kitTab, setKitTab] = useState<'ingest' | 'cli'>('ingest');
  const [copiedCli, setCopiedCli] = useState(false);
  const [snapshotMsg, setSnapshotMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (selectedPresetIdx !== null && livePresets[selectedPresetIdx]) {
      const next = livePresets[selectedPresetIdx].cypher;
      setLiveQueryInput(next);
      setExecutedQuery(next);
    }
  }, [livePresets, selectedPresetIdx]);

  useEffect(() => {
    if (relateSyncVersion === 0 || !relateSync?.ok) return;
    let cancelled = false;
    (async () => {
      const res = await executeRelateCypher(executedQuery);
      if (!cancelled) setWasmResult(res);
    })();
    return () => {
      cancelled = true;
    };
  }, [relateSyncVersion, relateSync?.ok, executedQuery, runNonce]);

  useEffect(() => {
    if (!kitSheetOpen) return;
    const onKeyDown = (e: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setKitSheetOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [kitSheetOpen]);

  const handleRunLiveCypher = (e: FormEvent) => {
    e.preventDefault();
    setExecutedQuery(liveQueryInput);
    setRunNonce((n) => n + 1);
  };

  const handleEditorKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      setExecutedQuery(liveQueryInput);
      setRunNonce((n) => n + 1);
    }
  };

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard?.writeText(CLI_AND_MCP_SNIPPET);
    } catch {
      // Ignore clipboard errors
    }
    setCopiedCli(true);
    window.setTimeout(() => setCopiedCli(false), 1600);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = onImportSnapshot(text);
    setSnapshotMsg({ ok: res.ok, text: res.message });
    e.target.value = '';
  };

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-8 py-8">
      <section aria-label="Cypher 25 X-Ray Lab" className="ledger-frame rounded-xl overflow-hidden">
        {/* Top Studio Toolbar */}
        <div
          className="px-6 py-5 border-b flex flex-wrap items-end justify-between gap-4"
          style={{ borderColor: 'var(--hairline)' }}
        >
          <div>
            <h1 className="font-editorial text-3xl sm:text-4xl leading-none tracking-[-0.02em]" style={{ color: 'var(--ink-primary)' }}>
              Cypher 25 X-Ray Lab
            </h1>
            <p className="mt-1.5 text-sm" style={{ color: 'var(--ink-secondary)' }}>
              Inspect and query the local <span className="font-mono text-xs">@relate/relate-wasm</span> graph directly in your browser.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="cypher-dataset-switcher" className="sr-only">
              Active Dataset
            </label>
            <select
              id="cypher-dataset-switcher"
              data-testid="dataset-switcher"
              value={activeDatasetId}
              onChange={(e) => onSelectDataset(e.target.value)}
              className="btn-hairline h-9 text-xs font-medium rounded-lg px-3 cursor-pointer max-w-[220px] truncate"
            >
              <option value="relate-788">Relate 788 ADRs (Default)</option>
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  WASM: {s.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                setKitTab('ingest');
                setKitSheetOpen(true);
              }}
              className="btn-hairline h-9 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" style={{ color: 'var(--sakura-primary)' }} aria-hidden="true" />
              <span>Ingest & Local Kit</span>
            </button>

            <button
              type="button"
              onClick={onDownloadCypher}
              className="btn-quiet h-9 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export .cypher</span>
            </button>
          </div>
        </div>

        {/* 01–05 Editorial Numbered Preset Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 border-b" style={{ borderColor: 'var(--hairline)' }}>
          {livePresets.map((preset, idx) => {
            const selected = selectedPresetIdx === idx;
            return (
              <button
                key={preset.title}
                type="button"
                onClick={() => {
                  setSelectedPresetIdx(idx);
                  setLiveQueryInput(preset.cypher);
                  setExecutedQuery(preset.cypher);
                  setRunNonce((n) => n + 1);
                }}
                className="relative text-left px-5 py-3.5 cursor-pointer border-b sm:border-b-0 sm:border-r last:border-r-0 transition-colors duration-140 focus-visible:outline-2 focus-visible:outline-[#C43163]"
                style={{
                  borderColor: 'var(--hairline)',
                  backgroundColor: selected ? 'var(--sakura-soft)' : 'transparent',
                }}
              >
                <span
                  className="block font-mono text-[11px] tabular-nums mb-0.5"
                  style={{ color: selected ? 'var(--sakura-deep)' : 'var(--ink-muted)' }}
                >
                  {preset.index} {preset.kicker}
                </span>
                <span
                  className="block text-xs font-medium"
                  style={{ color: selected ? 'var(--ink-primary)' : 'var(--ink-secondary)' }}
                >
                  {preset.title}
                </span>
                {selected && (
                  <motion.span
                    layoutId="cypherPresetRule"
                    transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                    className="absolute bottom-0 left-0 right-0 h-[2px]"
                    style={{ backgroundColor: 'var(--sakura-primary)' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* 12-Column Split Workbench: Sumi Code Chamber + Tabular Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch min-h-[420px]">
          <form
            onSubmit={handleRunLiveCypher}
            className="lg:col-span-5 flex flex-col border-b lg:border-b-0 lg:border-r"
            style={{
              backgroundColor: 'var(--sumi-code)',
              borderColor: 'var(--sumi-border)',
            }}
          >
            <div
              className="px-5 py-3 border-b flex items-center justify-between font-mono text-[11px]"
              style={{ borderColor: 'var(--sumi-border)', color: 'var(--code-muted)' }}
            >
              <span>Cypher 25 · @relate/relate-wasm</span>
              <span className="tabular-nums" style={{ color: 'var(--code-keyword)' }}>
                {relateSync?.ok ? `${relateSync.nodesCreated}N · ${relateSync.relationshipsCreated}E` : 'ready'}
              </span>
            </div>

            <label htmlFor="live-cypher-input" className="sr-only">
              Cypher 25 query editor
            </label>
            <textarea
              id="live-cypher-input"
              rows={11}
              value={liveQueryInput}
              onChange={(e) => {
                setSelectedPresetIdx(null);
                setLiveQueryInput(e.target.value);
              }}
              onKeyDown={handleEditorKeyDown}
              spellCheck={false}
              className="flex-1 w-full p-5 font-mono text-xs leading-relaxed resize-none focus:outline-none"
              style={{ backgroundColor: 'var(--sumi-code)', color: 'var(--code-text)' }}
            />

            <div
              className="px-5 py-3 border-t flex items-center justify-between gap-3"
              style={{ borderColor: 'var(--sumi-border)' }}
            >
              <span className="font-mono text-[11px]" style={{ color: 'var(--code-muted)' }}>
                ⌘↵ Execute · zero network
              </span>
              <button
                type="submit"
                data-testid="cypher-run-btn"
                className="btn-primary-sakura px-4 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                Run Cypher
              </button>
            </div>
          </form>

          {/* High-Density Zero-Wrap Tabular Results */}
          <div className="lg:col-span-7 flex flex-col min-w-0">
            <div
              className="px-5 py-3 border-b flex items-center justify-between text-xs font-mono tabular-nums"
              style={{
                borderColor: 'var(--hairline)',
                backgroundColor: 'var(--surface-subtle)',
                color: 'var(--ink-secondary)',
              }}
            >
              <span>Query Output</span>
              <span>
                {wasmResult && wasmResult.ok ? `${wasmResult.rows.length} rows · ${wasmResult.elapsedMs} ms` : 'Executing…'}
              </span>
            </div>

            {wasmResult && !wasmResult.ok ? (
              <pre
                role="alert"
                data-testid="live-cypher-error"
                className="p-6 font-mono text-xs whitespace-pre-wrap flex-1"
                style={{ backgroundColor: 'var(--fail-surface)', color: 'var(--fail-ink)' }}
              >
                {wasmResult.error}
              </pre>
            ) : wasmResult && wasmResult.columns.length > 0 ? (
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left text-xs border-collapse" data-testid="live-cypher-table">
                  <thead>
                    <tr
                      className="border-b"
                      style={{
                        backgroundColor: 'var(--sakura-soft)',
                        borderColor: 'var(--hairline)',
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      {wasmResult.columns.map((col) => (
                        <th key={col} className="px-4 py-3 font-mono font-medium whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {wasmResult.rows.length === 0 ? (
                      <tr>
                        <td colSpan={wasmResult.columns.length} className="px-4 py-12 text-center" style={{ color: 'var(--ink-muted)' }}>
                          Query executed cleanly with 0 matching rows.
                        </td>
                      </tr>
                    ) : (
                      wasmResult.rows.map((row, idx) => (
                        <tr
                          key={idx}
                          className="border-b last:border-b-0 transition-colors duration-100 hover:bg-[var(--sakura-soft)]"
                          style={{ borderColor: 'var(--hairline)' }}
                        >
                          {wasmResult.columns.map((col) => (
                            <td
                              key={col}
                              className="px-4 py-2.5 font-mono text-[11.5px] tabular-nums whitespace-nowrap"
                              style={{ color: 'var(--ink-primary)' }}
                            >
                              {formatCellValue(row[col])}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-10 text-center text-sm" style={{ color: 'var(--ink-muted)' }}>
                Initializing local Relate WASM graph…
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Slide-Over Ingest & Local CLI/MCP Sheet */}
      <AnimatePresence>
        {kitSheetOpen && (
          <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Ingest Facts and Local Relate Kit">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              onClick={() => setKitSheetOpen(false)}
              className="fixed inset-0"
              style={{ backgroundColor: 'rgba(14, 6, 11, 0.38)' }}
            />

            <motion.aside
              initial={{ opacity: 0, x: 28, scale: 0.99 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.99 }}
              transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
              className="ledger-sheet relative z-10 w-full max-w-xl h-full flex flex-col overflow-hidden"
            >
              <div className="px-6 py-4 border-b flex items-center justify-between gap-4" style={{ borderColor: 'var(--hairline)' }}>
                <div>
                  <h2 className="font-editorial text-2xl leading-none" style={{ color: 'var(--ink-primary)' }}>
                    Ingest & Local Kit
                  </h2>
                  <p className="mt-1 font-mono text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    Sync git logs, ADRs, snapshots, or connect MCP
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setKitSheetOpen(false)}
                  aria-label="Close ingest and kit sheet"
                  className="btn-quiet w-9 h-9 rounded-lg inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 pt-3 border-b flex items-center gap-6" style={{ borderColor: 'var(--hairline)' }}>
                {(
                  [
                    { id: 'ingest', label: 'Import Facts / Git Log' },
                    { id: 'cli', label: 'CLI, MCP & Snapshots' },
                  ] as const
                ).map((t) => {
                  const active = kitTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setKitTab(t.id)}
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
                {kitTab === 'ingest' ? (
                  <IngestView
                    nodes={nodes}
                    evaluatedEdges={evaluatedEdges}
                    defaultValidFrom={validAsOf}
                    canUndo={canUndo}
                    onUndoLastIngest={onUndoLastIngest}
                    onIngestEpisode={onIngestEpisode}
                    onBulkIngest={onBulkIngest}
                    onGitAdrIngest={onGitAdrIngest}
                  />
                ) : (
                  <div className="space-y-5">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--ink-primary)' }}>
                          <Terminal className="w-3.5 h-3.5" style={{ color: 'var(--sakura-primary)' }} />
                          Local CLI & stdio MCP Setup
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
                        className="rounded-lg p-4 font-mono text-[11.5px] leading-relaxed overflow-x-auto"
                        style={{ backgroundColor: 'var(--sumi-code)', color: 'var(--code-text)' }}
                      >
                        {CLI_AND_MCP_SNIPPET}
                      </pre>
                    </div>

                    <div className="pt-4 border-t space-y-3" style={{ borderColor: 'var(--hairline)' }}>
                      <p className="text-xs font-medium" style={{ color: 'var(--ink-primary)' }}>
                        Portable Workspace Snapshots
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={onExportSnapshot}
                          className="btn-hairline inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Export Snapshot JSON
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="btn-hairline inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Import Snapshot JSON
                        </button>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".json,application/json"
                          onChange={(e) => void handleImportFile(e)}
                          className="hidden"
                        />
                      </div>
                      {snapshotMsg && (
                        <p className="text-xs" style={{ color: snapshotMsg.ok ? 'var(--pass-ink)' : 'var(--fail-ink)' }}>
                          {snapshotMsg.text}
                        </p>
                      )}
                    </div>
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
