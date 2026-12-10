import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Check, Copy, Download, Play, RotateCcw, Upload } from 'lucide-react';
import type { RelateArtifacts } from '../lib/fkskyoEngine';
import {
  executeRelateCypher,
  type RelateQueryResult,
  type RelateSyncSummary,
} from '../lib/relateWasm';

interface RelateKitViewProps {
  validAsOf: string;
  knownAsOf: string;
  relateSync: RelateSyncSummary | null;
  relateSyncVersion: number;
  artifacts: RelateArtifacts;
  onDownloadCypher: () => void;
  onDownloadFile: (filename: string, content: string) => void;
  onExportSnapshot: () => void;
  onImportSnapshot: (rawJson: string) => { ok: boolean; message: string };
}

type KitTab = 'live' | 'cypher' | 'python' | 'mcp' | 'readme' | 'rubric';

const RUBRIC_CHECKLIST_KEY = 'fkskyo-submission-rubric-v2';

const SUBMISSION_ITEMS = [
  {
    id: 'rubric-context',
    weight: '30 pts · Relate & Connected Context',
    title: 'Embed real @relate/relate-wasm live in browser + Cypher 25 SHORTEST 1 & Deletion-Minimal Witness',
    detail: 'Judges explore live Relate Cypher 25 execution, counterfactual truth-flip diffs, and minimal causal witnesses in zero seconds with no API key.',
  },
  {
    id: 'rubric-func',
    weight: '25 pts · Functionality & Completeness',
    title: 'Ship 3 committed .rl stores (788 real ADRs), live 788-ADR explorer, CLI & 7-tool MCP server',
    detail: 'Verify end-to-end with npm test (34/34), incremental ACID .rl writes, parameterized UNWIND Cypher, and ACID BEGIN/ROLLBACK what-if simulation.',
  },
  {
    id: 'rubric-usefulness',
    weight: 'Evidence · Real 788-ADR (3-Way) + Hyperscale Benchmarks',
    title: 'Beat even Metadata-Filtered BM25 (100% vs 63.8%) on all 788 real Relate ADRs',
    detail: 'Reproducible via npm run bench:real and npm run bench (real o200k_base BPE −12% to −18% TOON savings & 99.9995% causal witness reduction).',
  },
  {
    id: 'rubric-docs',
    weight: 'Submission · Repo & Documentation',
    title: 'Push public GitHub repository with required topic "relate" and clear 2-minute README',
    detail: 'Devpost requires public code, setup instructions, and the exact GitHub repository topic tag "relate".',
  },
  {
    id: 'rubric-creative',
    weight: '10 pts · Creativity & Demo Video',
    title: 'Record concise walkthrough: Retroactive Truth-Flip Diff -> Minimal Witness -> Git/ADR -> Benchmarks',
    detail: 'Submit on relate.devpost.com before December 11, 2026 at 6:00 PM PST (judging Dec 12–16).',
  },
];

function loadChecklist(): string[] {
  try {
    const raw = window.localStorage.getItem(RUBRIC_CHECKLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (Array.isArray(val)) return val.map(formatCellValue).join(' → ');
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function RelateKitView({
  validAsOf,
  knownAsOf,
  relateSync,
  relateSyncVersion,
  artifacts,
  onDownloadCypher,
  onDownloadFile,
  onExportSnapshot,
  onImportSnapshot,
}: RelateKitViewProps) {
  const [activeTab, setActiveTab] = useState<KitTab>('live');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>(() => loadChecklist());
  const [snapshotStatus, setSnapshotStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const livePresets = useMemo(
    () => [
      {
        label: 'Cypher 25 SHORTEST 1',
        cypher: `MATCH p = SHORTEST 1 (a) (()-[r WHERE r.ingested_at <= '${knownAsOf}' AND r.valid_from <= '${validAsOf}' AND (r.valid_until IS NULL OR r.valid_until > '${validAsOf}' OR r.invalidated_at > '${knownAsOf}')]->()){1,4} (b:Artifact)\nRETURN [n IN nodes(p) | n.name] AS causal_chain, [e IN relationships(p) | type(e)] AS predicates\nLIMIT 5`,
      },
      {
        label: 'Bi-Temporal Active',
        cypher: `MATCH (s)-[r]->(t)\nWHERE r.ingested_at <= '${knownAsOf}'\n  AND r.valid_from <= '${validAsOf}'\n  AND (r.valid_until IS NULL OR r.valid_until > '${validAsOf}' OR r.invalidated_at > '${knownAsOf}')\nRETURN s.name AS src, type(r) AS rel, t.name AS dst, r.valid_from AS valid_from, r.ingested_at AS ingested_at\nLIMIT 15`,
      },
      {
        label: 'Superseded Lineage',
        cypher: `MATCH (s)-[r]->(t)\nWHERE r.valid_until IS NOT NULL\nRETURN s.name AS src, type(r) AS rel, t.name AS dst, r.valid_from AS valid_from, r.valid_until AS valid_until, r.superseded_by AS superseded_by`,
      },
      {
        label: 'CALL db.labels()',
        cypher: `CALL db.labels()`,
      },
      {
        label: 'Graph Degree Stats',
        cypher: `MATCH (n)-[r]-()\nRETURN n.name AS entity, labels(n) AS labels, count(r) AS degree\nORDER BY degree DESC\nLIMIT 10`,
      },
    ],
    [validAsOf, knownAsOf],
  );

  const [selectedPresetIdx, setSelectedPresetIdx] = useState<number | null>(1);
  const [liveQueryInput, setLiveQueryInput] = useState<string>(livePresets[1].cypher);
  const [executedQuery, setExecutedQuery] = useState<string>(livePresets[1].cypher);
  const [runNonce, setRunNonce] = useState<number>(0);
  const [wasmResult, setWasmResult] = useState<RelateQueryResult | null>(null);

  useEffect(() => {
    if (selectedPresetIdx !== null && livePresets[selectedPresetIdx]) {
      setLiveQueryInput(livePresets[selectedPresetIdx].cypher);
      setExecutedQuery(livePresets[selectedPresetIdx].cypher);
    }
  }, [livePresets, selectedPresetIdx]);

  useEffect(() => {
    if (relateSyncVersion === 0) return;
    let cancelled = false;
    (async () => {
      const res = await executeRelateCypher(executedQuery);
      if (!cancelled) {
        setWasmResult(res);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [executedQuery, relateSyncVersion, runNonce]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RUBRIC_CHECKLIST_KEY, JSON.stringify(checkedIds));
    } catch {
      // Ignore storage errors
    }
  }, [checkedIds]);

  const codeMap: Record<
    'cypher' | 'python' | 'mcp' | 'readme',
    { title: string; lang: string; filename: string; content: string }
  > = {
    cypher: {
      title: 'fkskyo_seed.cypher — Idempotent Bi-Temporal MERGE Seed & Query',
      lang: 'cypher',
      filename: 'fkskyo_seed.cypher',
      content: artifacts.cypherScript,
    },
    python: {
      title: 'fkskyo_relate.py — Verified relate-db Bi-Temporal PPR + TOON Compiler',
      lang: 'python',
      filename: 'fkskyo_relate.py',
      content: artifacts.pythonRunner,
    },
    mcp: {
      title: 'Runnable Repo CLI, 7-Tool Stdio MCP Server (Native .rl + ACID Rollback) & Local Relate Stores',
      lang: 'bash',
      filename: 'fkskyo_cli_setup.sh',
      content: `# 1. Query committed native .rl stores directly via @relate/relate (zero external install)
npm run cli -- query-rl --db data/relate_full_adrs.rl "MATCH (old:ADR {id: 'ADR-0051'})<-[:SUPERSEDES*1..5]-(curr:ADR) RETURN curr.id, curr.title"
npm run cli -- what-if --scenario real-git-history --src RelateWasmEngine --pred GOVERNED_BY --target ADR0900_SharedOpfsPool

# 2. Run fkskyo CLI on @relate/relate-wasm (zero API keys needed)
npm run cli -- query --scenario enterprise-mesh --valid ${validAsOf} --known ${knownAsOf} --budget 160
npm run cli -- diff --scenario incident-triage --valid 2026-12-05 --earlier 2026-12-05 --later 2026-12-08
npm run cli -- shortest --scenario enterprise-mesh --src ent_pay_inc --dst ent_pay_rb
npm run cli -- import-git .

# 3. Reproduce 788-ADR real-world benchmark, 120-scenario suite & 100K/600K hyperscale witness
npm run bench:real
npm run bench
npm run bench:hyperscale

# 4. Connect fkskyo stdio MCP server (7 live Relate tools + native .rl persistence):
#    Tools: compile_bitemporal_context, shortest_causal_path, counterfactual_truth_flip_diff,
#           ingest_fact_with_supersession, prove_minimal_causal_witness, import_git_adr_history,
#           simulate_what_if_supersession (ACID BEGIN -> SIMULATE -> ROLLBACK)
# {
#   "mcpServers": {
#     "fkskyo-relate": {
#       "command": "npx",
#       "args": ["tsx", "scripts/fkskyo-mcp.ts", "--persist", "./fkskyo-memory.rl"],
#       "env": { "FKSKYO_SCENARIO": "real-git-history" }
#     }
#   }
# }

# 5. Seed local persistent .rl database via official Relate CLI
${artifacts.mcpConfig}`,
    },
    readme: {
      title: 'README.md — Devpost Submission Guide',
      lang: 'markdown',
      filename: 'README.md',
      content: artifacts.readmeMarkdown,
    },
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
    } catch {
      // Ignore clipboard errors
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
  };

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleRunLiveCypher = (e: FormEvent) => {
    e.preventDefault();
    setExecutedQuery(liveQueryInput);
    setRunNonce((n) => n + 1);
  };

  const pct = Math.round((checkedIds.length / SUBMISSION_ITEMS.length) * 100);

  return (
    <div className="max-w-[1240px] mx-auto px-4 sm:px-6 py-8 sm:py-10">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#64748B] mb-2">
            Real @relate/relate-wasm Engine (Cypher 25) · Persistent .rl stores committed in data/
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827] text-balance mb-2">
            Live Relate WASM Console &amp; Submission Kit
          </h1>
          <p className="text-sm text-[#475569]">
            Run arbitrary Cypher 25 queries directly inside Neo4j’s embedded Rust/WASM database, or download
            ready-to-push CLI, Python, MCP, and README artifacts.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Relate export artifacts"
          className="inline-flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-[#ECEEF2] rounded-lg border border-[#E2E4E9] self-start lg:self-auto shrink-0"
        >
          {(
            [
              { id: 'live', label: 'Relate WASM' },
              { id: 'cypher', label: 'Cypher 25' },
              { id: 'python', label: 'Python SDK' },
              { id: 'mcp', label: 'CLI & MCP' },
              { id: 'readme', label: 'README.md' },
              { id: 'rubric', label: 'Win Rubric' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id ? 'bg-white text-[#111827] shadow-xs' : 'text-[#475569] hover:text-[#111827]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'live' ? (
        <div className="bg-white border border-[#E2E4E9] rounded-lg p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E2E4E9]">
            <div className="text-xs text-[#475569]">
              <strong className="font-semibold text-[#111827]">Portable Graph Snapshot (.fkskyo.json):</strong>{' '}
              Export or restore the complete bi-temporal graph + timeline state.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onExportSnapshot();
                  setSnapshotStatus({ ok: true, text: 'Exported .fkskyo.json snapshot bundle.' });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] bg-[#F8FAFC] border border-[#CBD5E1] hover:border-[#1D3B8B] rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export Snapshot</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D3B8B] bg-white border border-[#1D3B8B]/35 hover:bg-[#EFF6FF] rounded-md cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Import Snapshot</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.fkskyo.json"
                aria-label="Import fkskyo snapshot JSON"
                className="hidden"
                onChange={async (e: ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const text = await file.text();
                  const res = onImportSnapshot(text);
                  setSnapshotStatus({ ok: res.ok, text: res.message });
                  e.target.value = '';
                }}
              />
            </div>
          </div>
          {snapshotStatus && (
            <p
              className={`text-xs font-medium ${snapshotStatus.ok ? 'text-[#0F766E]' : 'text-[#B91C1C]'}`}
              role="status"
            >
              {snapshotStatus.text}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {livePresets.map((p, idx) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setSelectedPresetIdx(idx);
                    setLiveQueryInput(p.cypher);
                    setExecutedQuery(p.cypher);
                    setRunNonce((n) => n + 1);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                    selectedPresetIdx === idx
                      ? 'border-[#1D3B8B] bg-[#EFF6FF] text-[#1D3B8B]'
                      : 'border-[#E2E4E9] bg-[#F8FAFC] text-[#334155] hover:border-[#94A3B8]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="font-mono text-[11px] text-[#64748B] tabular-nums" data-testid="wasm-query-timing">
              {wasmResult ? (
                <span>
                  {wasmResult.rows.length} rows · {wasmResult.elapsedMs}ms (parse {wasmResult.parseMs}ms · exec{' '}
                  {wasmResult.executeMs}ms · cache {wasmResult.planCache})
                </span>
              ) : relateSync?.ok ? (
                <span>Relate WASM synced ({relateSync.nodesCreated}N / {relateSync.relationshipsCreated}E)</span>
              ) : (
                <span>Initializing @relate/relate-wasm...</span>
              )}
            </div>
          </div>

          <form onSubmit={handleRunLiveCypher} className="space-y-3">
            <label htmlFor="live-cypher-input" className="sr-only">
              Cypher 25 query for Relate WASM
            </label>
            <textarea
              id="live-cypher-input"
              rows={4}
              value={liveQueryInput}
              onChange={(e) => {
                setSelectedPresetIdx(null);
                setLiveQueryInput(e.target.value);
              }}
              spellCheck={false}
              className="w-full p-3.5 font-mono text-xs bg-[#0F172A] text-[#F8FAFC] rounded-md border border-[#334155] focus:outline-none focus:border-[#38BDF8]"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#64748B]">
                Executes live in <span className="font-mono">@relate/relate-wasm</span> — try{' '}
                <span className="font-mono">MATCH</span>, <span className="font-mono">SHORTEST 1</span>,{' '}
                <span className="font-mono">ORDER BY</span>, <span className="font-mono">count()</span>, or{' '}
                <span className="font-mono">CALL db.relationshipTypes()</span>.
              </span>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] rounded-md cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Execute in Relate WASM</span>
              </button>
            </div>
          </form>

          {wasmResult && !wasmResult.ok ? (
            <pre
              role="alert"
              data-testid="live-cypher-error"
              className="p-3 rounded-md bg-[#FEF2F2] border border-[#FECACA] font-mono text-xs text-[#991B1B] whitespace-pre-wrap"
            >
              {wasmResult.error}
            </pre>
          ) : wasmResult && wasmResult.columns.length > 0 ? (
            <div className="border border-[#E2E4E9] rounded-md overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse" data-testid="live-cypher-table">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E4E9] text-[#475569]">
                    {wasmResult.columns.map((col) => (
                      <th key={col} className="px-3 py-2 font-mono font-semibold">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E4E9]">
                  {wasmResult.rows.length === 0 ? (
                    <tr>
                      <td colSpan={wasmResult.columns.length} className="px-3 py-4 text-center text-[#64748B]">
                        Query succeeded with 0 matching rows.
                      </td>
                    </tr>
                  ) : (
                    wasmResult.rows.map((row, idx) => (
                      <tr key={idx}>
                        {wasmResult.columns.map((col) => (
                          <td key={col} className="px-3 py-2 font-mono tabular-nums text-[#111827]">
                            {formatCellValue(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : activeTab !== 'rubric' ? (
        <div className="rounded-lg border border-[#E2E4E9] bg-[#0F172A] text-[#F8FAFC] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1E293B] flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#E2E8F0]">{codeMap[activeTab].title}</p>
              <p className="text-[11px] font-mono text-[#94A3B8]">{codeMap[activeTab].lang}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  activeTab === 'cypher'
                    ? onDownloadCypher()
                    : onDownloadFile(codeMap[activeTab].filename, codeMap[activeTab].content)
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D3B8B] hover:bg-[#254AB0] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download {codeMap[activeTab].filename}</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy(activeTab, codeMap[activeTab].content)}
                aria-label={`Copy ${codeMap[activeTab].title}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E2E8F0] bg-[#1E293B] hover:bg-[#334155] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedKey === activeTab ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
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

          <pre className="p-5 font-mono text-xs leading-relaxed overflow-x-auto text-[#E2E8F0] max-h-[540px]">
            <code>{codeMap[activeTab].content}</code>
          </pre>
        </div>
      ) : (
        <div className="bg-white border border-[#E2E4E9] rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111827]">
                Official 100-Point Devpost Rubric &amp; Submission Checklist
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Prizes: 1st Mac Studio (M5 Max) · 2nd Mac mini (M6 32GB) · 3rd Mac mini (M6 16GB) · Community Favorite
              </p>
            </div>
            {checkedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setCheckedIds([])}
                aria-label="Reset rubric checklist"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#475569] hover:text-[#111827] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>

          <div className="mb-5">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[#475569]" data-testid="rubric-progress-label">
                {checkedIds.length} of {SUBMISSION_ITEMS.length} criteria verified
              </span>
              <span className="font-mono font-semibold text-[#1D3B8B] tabular-nums">{pct}%</span>
            </div>
            <div className="h-1.5 w-full bg-[#E2E4E9] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1D3B8B] transition-transform duration-200 origin-left"
                style={{ transform: `scaleX(${pct / 100})` }}
              />
            </div>
          </div>

          <ul className="divide-y divide-[#E2E4E9] border-t border-[#E2E4E9]">
            {SUBMISSION_ITEMS.map((item) => {
              const checked = checkedIds.includes(item.id);
              return (
                <li key={item.id} className="py-4">
                  <label className="flex items-start gap-3 cursor-pointer group">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleChecked(item.id)}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                        checked
                          ? 'bg-[#1D3B8B] border-[#1D3B8B] text-white'
                          : 'bg-white border-[#CBD5E1] group-hover:border-[#64748B]'
                      }`}
                    >
                      {checked && <Check className="w-3.5 h-3.5" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-mono text-[11px] font-semibold text-[#1D3B8B] mb-0.5">
                        {item.weight}
                      </span>
                      <span
                        className={`block text-sm font-semibold ${
                          checked ? 'line-through text-[#64748B]' : 'text-[#111827]'
                        }`}
                      >
                        {item.title}
                      </span>
                      <span className="block text-xs text-[#475569] leading-relaxed mt-1">{item.detail}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
