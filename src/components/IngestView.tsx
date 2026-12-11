import { useState, type FormEvent } from 'react';
import { Undo2 } from 'lucide-react';
import type { EntityKind, TemporalNode } from '../data/fkskyoScenarios';
import type { EvaluatedEdge, IngestEpisodeInput } from '../lib/fkskyoEngine';
import { SAMPLE_GIT_ADR_LOG } from '../lib/gitAdrImporter';

interface IngestViewProps {
  nodes: TemporalNode[];
  evaluatedEdges: EvaluatedEdge[];
  defaultValidFrom: string;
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
}

const ENTITY_KINDS: EntityKind[] = ['Service', 'Policy', 'Decision', 'Incident', 'Agent', 'Artifact'];
const PREDICATES = [
  'GOVERNED_BY',
  'SUPERSEDES',
  'MITIGATES',
  'DEPENDS_ON',
  'CAUSES',
  'REFERENCES',
  'USES_RUNBOOK',
];

export function IngestView({
  nodes,
  defaultValidFrom,
  canUndo,
  onUndoLastIngest,
  onIngestEpisode,
  onBulkIngest,
  onGitAdrIngest,
}: IngestViewProps) {
  const [mode, setMode] = useState<'git' | 'single' | 'bulk'>('git');
  const [sourceId, setSourceId] = useState(nodes[0]?.id ?? '');
  const [predicate, setPredicate] = useState('GOVERNED_BY');
  const [targetName, setTargetName] = useState('');
  const [targetKind, setTargetKind] = useState<EntityKind>('Policy');
  const [validFrom, setValidFrom] = useState(defaultValidFrom);
  const [evidence, setEvidence] = useState('');
  const [gitInput, setGitInput] = useState(SAMPLE_GIT_ADR_LOG);
  const [bulkInput, setBulkInput] = useState('');
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const handleSingleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const srcNode = nodes.find((n) => n.id === sourceId) ?? nodes[0];
    const res = onIngestEpisode({
      sourceId: srcNode?.id ?? sourceId,
      predicate,
      targetName,
      targetKind,
      validFrom,
      ingestedAt: validFrom,
      author: 'fkskyo-ui',
      evidence: evidence.trim() || `${srcNode?.name ?? sourceId} ${predicate} ${targetName}`,
    });
    if (!res.ok) {
      setStatus({ ok: false, text: res.error ?? 'Invalid fact episode.' });
      return;
    }
    setStatus({
      ok: true,
      text: res.supersededCount
        ? `Synced to Relate WASM · superseded ${res.supersededCount} active edge(s).`
        : 'Synced new active fact to Relate WASM.',
    });
    setTargetName('');
    setEvidence('');
  };

  const handleGitSubmit = (e: FormEvent) => {
    e.preventDefault();
    const res = onGitAdrIngest(gitInput);
    if (!res.ok) {
      setStatus({ ok: false, text: res.errors[0] ?? 'Could not parse Git/ADR markdown.' });
      return;
    }
    setStatus({
      ok: true,
      text: `Imported ${res.addedCount} fact(s) from ${res.adrsParsed} ADR(s) and ${res.commitsParsed} commit(s) · superseded ${res.supersededCount}.`,
    });
  };

  const handleBulkSubmit = (e: FormEvent) => {
    e.preventDefault();
    const res = onBulkIngest(bulkInput);
    if (!res.ok) {
      setStatus({ ok: false, text: res.errors[0] ?? 'Could not parse trace lines.' });
      return;
    }
    setStatus({
      ok: true,
      text: `Imported ${res.addedCount} fact(s) · superseded ${res.supersededCount}.`,
    });
    setBulkInput('');
  };

  const fieldStyle = {
    backgroundColor: 'var(--surface-subtle)',
    border: '1px solid var(--hairline-strong)',
    color: 'var(--ink-primary)',
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 border rounded-lg p-1" style={{ borderColor: 'var(--hairline)' }}>
          {(
            [
              { id: 'git', label: 'Git / ADR Markdown' },
              { id: 'single', label: 'Single Fact' },
              { id: 'bulk', label: 'Bulk Trace' },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setStatus(null);
                }}
                className="px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors duration-140"
                style={{
                  backgroundColor: active ? 'var(--sakura-soft)' : 'transparent',
                  color: active ? 'var(--sakura-deep)' : 'var(--ink-secondary)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {canUndo && (
          <button
            type="button"
            onClick={onUndoLastIngest}
            className="btn-quiet inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Undo
          </button>
        )}
      </div>

      {status && (
        <div
          role="status"
          className="rounded-lg px-3.5 py-2.5 text-xs"
          style={{
            backgroundColor: status.ok ? 'var(--pass-surface)' : 'var(--fail-surface)',
            border: `1px solid ${status.ok ? 'var(--pass-border)' : 'var(--fail-border)'}`,
            color: status.ok ? 'var(--pass-ink)' : 'var(--fail-ink)',
          }}
        >
          {status.text}
        </div>
      )}

      {mode === 'git' && (
        <form onSubmit={handleGitSubmit} className="space-y-3">
          <label htmlFor="ingest-git-textarea" className="block text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Paste ADR markdown or commit notes to auto-extract bi-temporal edges:
          </label>
          <textarea
            id="ingest-git-textarea"
            rows={8}
            value={gitInput}
            onChange={(e) => setGitInput(e.target.value)}
            className="w-full rounded-lg p-3 font-mono text-xs leading-relaxed focus:outline-none"
            style={fieldStyle}
          />
          <button type="submit" className="btn-primary-sakura px-4 py-2 rounded-lg text-xs font-medium cursor-pointer">
            Import into Relate WASM
          </button>
        </form>
      )}

      {mode === 'single' && (
        <form onSubmit={handleSingleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="ingest-source" className="block text-xs mb-1" style={{ color: 'var(--ink-secondary)' }}>
                Subject Entity
              </label>
              <select
                id="ingest-source"
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="w-full rounded-lg px-3 py-2 text-xs"
                style={fieldStyle}
              >
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} ({n.label})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ingest-predicate" className="block text-xs mb-1" style={{ color: 'var(--ink-secondary)' }}>
                Predicate
              </label>
              <select
                id="ingest-predicate"
                value={predicate}
                onChange={(e) => setPredicate(e.target.value)}
                className="w-full rounded-lg px-3 py-2 font-mono text-xs"
                style={fieldStyle}
              >
                {PREDICATES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="ingest-target" className="block text-xs mb-1" style={{ color: 'var(--ink-secondary)' }}>
                Target Entity Name
              </label>
              <input
                id="ingest-target"
                type="text"
                required
                value={targetName}
                onChange={(e) => setTargetName(e.target.value)}
                placeholder="e.g. ADR0574_WalRecycleV2"
                className="w-full rounded-lg px-3 py-2 text-xs focus:outline-none"
                style={fieldStyle}
              />
            </div>
            <div>
              <label htmlFor="ingest-kind" className="block text-xs mb-1" style={{ color: 'var(--ink-secondary)' }}>
                Kind
              </label>
              <select
                id="ingest-kind"
                value={targetKind}
                onChange={(e) => setTargetKind(e.target.value as EntityKind)}
                className="w-full rounded-lg px-3 py-2 text-xs"
                style={fieldStyle}
              >
                {ENTITY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="ingest-valid-from" className="block text-xs mb-1" style={{ color: 'var(--ink-secondary)' }}>
                Valid From (YYYY-MM-DD)
              </label>
              <input
                id="ingest-valid-from"
                type="text"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
                className="w-full rounded-lg px-3 py-2 font-mono text-xs focus:outline-none"
                style={fieldStyle}
              />
            </div>
            <div>
              <label htmlFor="ingest-evidence" className="block text-xs mb-1" style={{ color: 'var(--ink-secondary)' }}>
                Evidence Note
              </label>
              <input
                id="ingest-evidence"
                type="text"
                value={evidence}
                onChange={(e) => setEvidence(e.target.value)}
                placeholder="Optional provenance note"
                className="w-full rounded-lg px-3 py-2 text-xs focus:outline-none"
                style={fieldStyle}
              />
            </div>
          </div>

          <button type="submit" className="btn-primary-sakura px-4 py-2 rounded-lg text-xs font-medium cursor-pointer">
            Append Bi-Temporal Fact
          </button>
        </form>
      )}

      {mode === 'bulk' && (
        <form onSubmit={handleBulkSubmit} className="space-y-3">
          <label htmlFor="ingest-bulk-textarea" className="block text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Pipe-delimited lines (<span className="font-mono">Source | PREDICATE | Target | YYYY-MM-DD</span>):
          </label>
          <textarea
            id="ingest-bulk-textarea"
            rows={7}
            value={bulkInput}
            onChange={(e) => setBulkInput(e.target.value)}
            placeholder="RelateEngine | GOVERNED_BY | ADR0050_PluggableCodecs | 2026-09-17"
            className="w-full rounded-lg p-3 font-mono text-xs leading-relaxed focus:outline-none"
            style={fieldStyle}
          />
          <button type="submit" className="btn-primary-sakura px-4 py-2 rounded-lg text-xs font-medium cursor-pointer">
            Import Trace Lines
          </button>
        </form>
      )}
    </div>
  );
}
