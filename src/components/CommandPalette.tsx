import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, BarChart3, Clock, Moon, Search, Sun, Terminal, X } from 'lucide-react';
import type { WorkspaceView } from './FkskyoHeader';
import type { StudioTheme } from './SakuraBackdrop';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  theme: StudioTheme;
  onToggleTheme: () => void;
  onSelectView: (view: WorkspaceView) => void;
  onJumpToCompareAdr: (queryText: string, displayLabel: string) => void;
  onJumpToWhatIfAdr: (adrId: string) => void;
}

interface LiveAdrHit {
  id: string;
  title: string;
  area: string;
  status: string;
  validFrom: string;
  validUntil: string | null;
  isStaleAtDate: boolean;
}

interface PaletteItem {
  id: string;
  section: 'Quick Actions' | '788 Relate ADRs';
  title: string;
  subtitle: string;
  meta?: string;
  isStale?: boolean;
  icon: 'search' | 'time' | 'cypher' | 'bench' | 'theme';
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  theme,
  onToggleTheme,
  onSelectView,
  onJumpToCompareAdr,
  onJumpToWhatIfAdr,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [adrHits, setAdrHits] = useState<LiveAdrHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setAdrHits([]);
    setActiveIdx(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setAdrHits([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed, validAsOf: '2026-12-10', limit: '6' });
      fetch(`/api/relate-adrs/search?${params.toString()}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (cancelled || !data?.ok) return;
          const seen = new Set<string>();
          const merged: LiveAdrHit[] = [];
          for (const h of [...(data.fkskyoResults ?? []), ...(data.bm25Results ?? [])]) {
            if (h?.id && !seen.has(h.id)) {
              seen.add(h.id);
              merged.push(h as LiveAdrHit);
            }
          }
          setAdrHits(merged.slice(0, 6));
          setActiveIdx(0);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const items: PaletteItem[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    for (const hit of adrHits) {
      list.push({
        id: `adr-${hit.id}`,
        section: '788 Relate ADRs',
        title: `${hit.id} — ${hit.title}`,
        subtitle: `${hit.area} · ${hit.validFrom}${hit.validUntil ? ` → Retired ${hit.validUntil}` : ''}`,
        meta: hit.isStaleAtDate ? 'Superseded' : 'Active',
        isStale: hit.isStaleAtDate,
        icon: 'search',
        onSelect: () => {
          onJumpToCompareAdr(`${hit.id} ${hit.title}`, `${hit.id}: ${hit.title}`);
          onClose();
        },
      });
    }

    const actions: PaletteItem[] = [
      {
        id: 'act-adr0004',
        section: 'Quick Actions',
        title: 'Verify ADR-0004 → ADR-0050 (Snapshot Codecs)',
        subtitle: 'Watch Flat RAG leak retired ADR-0004 while Cypher 25 resolves ADR-0050',
        meta: 'Verify',
        icon: 'search',
        onSelect: () => {
          onJumpToCompareAdr('ADR-0004 Memory-first graph with Parquet snapshots via object_store', 'Snapshot codecs');
          onClose();
        },
      },
      {
        id: 'act-whatif-0555',
        section: 'Quick Actions',
        title: 'Simulate ACID Rollback on ADR-0555',
        subtitle: 'Compute live :REFERENCES blast radius with zero file mutations',
        meta: 'Time Travel',
        icon: 'time',
        onSelect: () => {
          onJumpToWhatIfAdr('ADR-0555');
          onClose();
        },
      },
      {
        id: 'act-cypher',
        section: 'Quick Actions',
        title: 'Open Cypher 25 X-Ray Lab',
        subtitle: 'Execute live @relate/relate-wasm queries in browser',
        meta: 'Key 3',
        icon: 'cypher',
        onSelect: () => {
          onSelectView('cypher');
          onClose();
        },
      },
      {
        id: 'act-bench',
        section: 'Quick Actions',
        title: 'Inspect 40-Question LLM vs. fkskyo Benchmarks',
        subtitle: 'View frozen eval table, 94-ADR census, and live Gemini A/B showdown',
        meta: 'Key 4',
        icon: 'bench',
        onSelect: () => {
          onSelectView('benchmarks');
          onClose();
        },
      },
      {
        id: 'act-theme',
        section: 'Quick Actions',
        title: theme === 'washi' ? 'Switch to Moonlit Sumi (Dark Mode)' : 'Switch to Daylight Washi (Light Mode)',
        subtitle: 'Toggle studio theme across canvas, graphs, and sakura atmosphere',
        meta: 'Key T',
        icon: 'theme',
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    for (const act of actions) {
      if (!q || act.title.toLowerCase().includes(q) || act.subtitle.toLowerCase().includes(q)) {
        list.push(act);
      }
    }

    return list;
  }, [adrHits, query, theme, onJumpToCompareAdr, onJumpToWhatIfAdr, onSelectView, onToggleTheme, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[activeIdx]) {
        e.preventDefault();
        items[activeIdx].onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, items, activeIdx, onClose]);

  const renderIcon = (kind: PaletteItem['icon']) => {
    if (kind === 'time') return <Clock className="w-4 h-4 shrink-0" style={{ color: 'var(--sakura-primary)' }} />;
    if (kind === 'cypher') return <Terminal className="w-4 h-4 shrink-0" style={{ color: 'var(--sakura-primary)' }} />;
    if (kind === 'bench') return <BarChart3 className="w-4 h-4 shrink-0" style={{ color: 'var(--sakura-primary)' }} />;
    if (kind === 'theme') {
      return theme === 'washi' ? (
        <Moon className="w-4 h-4 shrink-0" style={{ color: 'var(--sakura-primary)' }} />
      ) : (
        <Sun className="w-4 h-4 shrink-0" style={{ color: 'var(--sakura-primary)' }} />
      );
    }
    return <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--ink-muted)' }} />;
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Search 788 Relate ADRs and studio commands"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
            onClick={onClose}
            className="fixed inset-0"
            style={{ backgroundColor: 'rgba(14, 6, 11, 0.42)' }}
          />

          <motion.div
            data-testid="command-palette-dialog"
            initial={{ opacity: 0, scale: 0.97, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -4 }}
            transition={{ duration: 0.17, ease: [0.23, 1, 0.32, 1] }}
            className="ledger-modal relative z-10 w-full max-w-2xl rounded-xl overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b flex items-center gap-3" style={{ borderColor: 'var(--hairline)' }}>
              <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--sakura-primary)' }} aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search all 788 Relate ADRs (e.g. ADR-0555, WAL, Parquet) or jump…"
                className="w-full bg-transparent text-sm focus:outline-none"
                style={{ color: 'var(--ink-primary)' }}
              />
              {loading && (
                <span className="font-mono text-[11px] shrink-0" style={{ color: 'var(--ink-muted)' }}>
                  Searching…
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close command palette"
                className="btn-quiet w-8 h-8 rounded-md inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[380px] overflow-y-auto py-1.5">
              {items.length === 0 ? (
                <p className="px-5 py-8 text-center text-sm" style={{ color: 'var(--ink-muted)' }}>
                  No matching ADRs or commands found.
                </p>
              ) : (
                items.map((item, idx) => {
                  const selected = idx === activeIdx;
                  const showHeader = idx === 0 || items[idx - 1].section !== item.section;
                  return (
                    <div key={item.id}>
                      {showHeader && (
                        <div className="px-4 pt-2.5 pb-1 font-mono text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                          {item.section}
                        </div>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIdx(idx)}
                        onClick={item.onSelect}
                        className="w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors duration-100"
                        style={{ backgroundColor: selected ? 'var(--sakura-soft)' : 'transparent' }}
                      >
                        <div className="min-w-0 flex items-center gap-3">
                          {renderIcon(item.icon)}
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate" style={{ color: 'var(--ink-primary)' }}>
                              {item.title}
                            </p>
                            <p className="text-xs truncate" style={{ color: 'var(--ink-muted)' }}>
                              {item.subtitle}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {item.meta && (
                            <span
                              className="font-mono text-[11px] font-medium"
                              style={{
                                color:
                                  item.isStale === true
                                    ? 'var(--fail-ink)'
                                    : item.isStale === false
                                      ? 'var(--pass-ink)'
                                      : 'var(--ink-muted)',
                              }}
                            >
                              {item.meta}
                            </span>
                          )}
                          <ArrowRight className="w-3.5 h-3.5" style={{ color: selected ? 'var(--sakura-primary)' : 'var(--ink-muted)' }} />
                        </div>
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div
              className="px-4 py-2.5 border-t flex items-center justify-between text-[11px] font-mono"
              style={{
                borderColor: 'var(--hairline)',
                backgroundColor: 'var(--surface-subtle)',
                color: 'var(--ink-muted)',
              }}
            >
              <span>↑↓ Navigate · ↵ Open · Esc Close</span>
              <span>788 ADRs · Local Native .rl</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
