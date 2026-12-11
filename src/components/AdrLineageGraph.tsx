import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, ArrowUpRight } from 'lucide-react';

export interface LineageNodeSummary {
  id: string;
  title: string;
  status?: string;
  validUntil?: string | null;
}

export interface LiveAdrLineageData {
  ok: true;
  adr: { id: string; title: string; status: string; area: string };
  supersedes: Array<{ id: string; title: string }>;
  supersededBy: Array<{ id: string; title: string; status: string }>;
  referencedBy: Array<{ id: string; title: string }>;
  elapsedMs: number;
}

interface AdrLineageGraphProps {
  retiredAdr: LineageNodeSummary | null;
  activeAdr: LineageNodeSummary | null;
  lineage: LiveAdrLineageData | null;
  loading?: boolean;
  onSelectAdrQuery?: (adrId: string, title: string) => void;
  onSimulateSupersession?: (adrId: string) => void;
}

export function AdrLineageGraph({
  retiredAdr,
  activeAdr,
  lineage,
  loading = false,
  onSelectAdrQuery,
  onSimulateSupersession,
}: AdrLineageGraphProps) {
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const visibleRefs = useMemo(() => (lineage?.referencedBy ?? []).slice(0, 4), [lineage]);
  const hiddenRefCount = Math.max(0, (lineage?.referencedBy.length ?? 0) - visibleRefs.length);
  const hasSupersession = Boolean(retiredAdr && activeAdr && retiredAdr.id !== activeAdr.id);

  const focusedMeta = useMemo(() => {
    if (!focusedId) return null;
    if (retiredAdr && focusedId === retiredAdr.id) {
      return {
        id: retiredAdr.id,
        title: retiredAdr.title,
        role: retiredAdr.validUntil ? `Retired ${retiredAdr.validUntil}` : 'Superseded decision',
      };
    }
    if (activeAdr && focusedId === activeAdr.id) {
      return {
        id: activeAdr.id,
        title: activeAdr.title,
        role: lineage?.adr.area ? `Active · ${lineage.adr.area}` : 'Active governing ADR',
      };
    }
    const found = lineage?.referencedBy.find((r) => r.id === focusedId);
    if (found) {
      return {
        id: found.id,
        title: found.title,
        role: `References ${activeAdr?.id ?? ''}`,
      };
    }
    return null;
  }, [focusedId, retiredAdr, activeAdr, lineage]);

  if (!activeAdr) return null;

  const hasRefs = visibleRefs.length > 0;
  const retiredPos = { x: 108, y: 78 };
  const activePos = hasSupersession
    ? hasRefs
      ? { x: 378, y: 78 }
      : { x: 500, y: 78 }
    : hasRefs
      ? { x: 220, y: 78 }
      : { x: 380, y: 78 };

  const refNodes = visibleRefs.map((ref, idx) => {
    const count = visibleRefs.length;
    const spacing = count === 1 ? 0 : Math.min(32, 102 / (count - 1));
    const startY = 72 - ((count - 1) * spacing) / 2;
    return {
      ...ref,
      x: 662,
      y: startY + idx * spacing,
    };
  });

  return (
    <div
      data-testid="adr-lineage-graph"
      className="border-t"
      style={{
        borderColor: 'var(--hairline)',
        backgroundColor: 'var(--surface-subtle)',
      }}
    >
      {/* Clean Architectural Canvas Header */}
      <div
        className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ borderColor: 'var(--hairline)' }}
      >
        <span className="font-medium" style={{ color: 'var(--ink-primary)' }}>
          Causal Supersession & Reference Graph
        </span>
        <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
          {loading
            ? 'Tracing lineage…'
            : lineage
              ? `${lineage.referencedBy.length} downstream :REFERENCES · ${lineage.elapsedMs} ms`
              : 'Select any node to inspect'}
        </span>
      </div>

      {/* Crisp Vector Constellation */}
      <div className="px-4 py-3">
        <svg
          viewBox="0 0 770 154"
          className="w-full h-auto block"
          role="img"
          aria-label={
            hasSupersession
              ? `Supersession graph showing ${retiredAdr?.id} superseded by ${activeAdr.id}`
              : `Reference graph for ${activeAdr.id}`
          }
        >
          <defs>
            <marker
              id="fkArrowPrimary"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--sakura-primary)" />
            </marker>
            <marker
              id="fkArrowRef"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sakura-primary)" fillOpacity="0.72" />
            </marker>
          </defs>

          {/* Subtle Reference Axis */}
          <line
            x1="20"
            y1="78"
            x2="750"
            y2="78"
            stroke="var(--hairline)"
            strokeWidth="1"
            strokeDasharray="2 5"
          />

          {/* Primary :SUPERSEDES Edge */}
          {hasSupersession && retiredAdr && (
            <g>
              <motion.path
                key={`sup-${retiredAdr.id}-${activeAdr.id}`}
                d={`M ${retiredPos.x + 82} ${retiredPos.y} C ${retiredPos.x + 132} ${retiredPos.y}, ${activePos.x - 132} ${activePos.y}, ${activePos.x - 90} ${activePos.y}`}
                fill="none"
                stroke="var(--sakura-primary)"
                strokeWidth="2.2"
                markerEnd="url(#fkArrowPrimary)"
                initial={{ pathLength: 0, opacity: 0.3 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.34, ease: [0.23, 1, 0.32, 1] }}
              />
              <text
                x={(retiredPos.x + activePos.x) / 2}
                y={retiredPos.y - 12}
                textAnchor="middle"
                fill="var(--sakura-deep)"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="600"
                letterSpacing="0.05em"
              >
                :SUPERSEDES
              </text>
            </g>
          )}

          {/* Downstream :REFERENCES Fan */}
          {refNodes.map((ref, idx) => {
            const startX = activePos.x + 88;
            const endX = ref.x - 68;
            const midX = (startX + endX) / 2;
            const pathD = `M ${startX} ${activePos.y} C ${midX} ${activePos.y}, ${midX} ${ref.y}, ${endX} ${ref.y}`;
            const isSelected = focusedId === ref.id;
            return (
              <motion.path
                key={`ref-${activeAdr.id}-${ref.id}`}
                d={pathD}
                fill="none"
                stroke="var(--sakura-primary)"
                strokeOpacity={isSelected ? 0.95 : 0.38}
                strokeWidth={isSelected ? 1.9 : 1.25}
                markerEnd="url(#fkArrowRef)"
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.28, delay: 0.06 + idx * 0.035, ease: [0.23, 1, 0.32, 1] }}
              />
            );
          })}

          {hasRefs && (
            <text
              x={(activePos.x + 88 + 662 - 68) / 2}
              y="18"
              textAnchor="middle"
              fill="var(--ink-muted)"
              fontSize="9.5"
              fontFamily="JetBrains Mono, monospace"
              letterSpacing="0.05em"
            >
              :REFERENCES
            </text>
          )}

          {/* Retired ADR Node */}
          {hasSupersession && retiredAdr && (
            <g
              role="button"
              tabIndex={0}
              aria-label={`Inspect retired ${retiredAdr.id}: ${retiredAdr.title}`}
              className="cursor-pointer focus:outline-none"
              onClick={() => setFocusedId(retiredAdr.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setFocusedId(retiredAdr.id);
                }
              }}
            >
              <rect
                x={retiredPos.x - 82}
                y={retiredPos.y - 28}
                width="164"
                height="56"
                rx="6"
                fill="var(--fail-surface)"
                stroke={focusedId === retiredAdr.id ? 'var(--fail-ink)' : 'var(--fail-border)'}
                strokeWidth={focusedId === retiredAdr.id ? '1.8' : '1.2'}
                strokeDasharray="4 3"
              />
              <text
                x={retiredPos.x}
                y={retiredPos.y - 5}
                textAnchor="middle"
                fill="var(--fail-ink)"
                fontSize="12"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="600"
                textDecoration="line-through"
              >
                {retiredAdr.id}
              </text>
              <text
                x={retiredPos.x}
                y={retiredPos.y + 13}
                textAnchor="middle"
                fill="var(--fail-strike)"
                fontSize="9.5"
                fontFamily="Plus Jakarta Sans, sans-serif"
              >
                Retired{retiredAdr.validUntil ? ` · ${retiredAdr.validUntil}` : ''}
              </text>
            </g>
          )}

          {/* Active Governing ADR Node */}
          <g
            role="button"
            tabIndex={0}
            aria-label={`Inspect active ${activeAdr.id}: ${activeAdr.title}`}
            className="cursor-pointer focus:outline-none"
            onClick={() => setFocusedId(activeAdr.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setFocusedId(activeAdr.id);
              }
            }}
          >
            <rect
              x={activePos.x - 88}
              y={activePos.y - 31}
              width="176"
              height="62"
              rx="8"
              fill="var(--pass-surface)"
              stroke="var(--pass-ink)"
              strokeWidth={focusedId === activeAdr.id ? '2.2' : '1.5'}
            />
            <text
              x={activePos.x}
              y={activePos.y - 5}
              textAnchor="middle"
              fill="var(--pass-ink)"
              fontSize="13"
              fontFamily="JetBrains Mono, monospace"
              fontWeight="600"
            >
              {activeAdr.id}
            </text>
            <text
              x={activePos.x}
              y={activePos.y + 13}
              textAnchor="middle"
              fill="var(--ink-secondary)"
              fontSize="10"
              fontFamily="Plus Jakarta Sans, sans-serif"
              fontWeight="500"
            >
              Active truth
            </text>
          </g>

          {/* Downstream :REFERENCES Nodes */}
          {refNodes.map((ref) => {
            const isSelected = focusedId === ref.id;
            return (
              <g
                key={ref.id}
                role="button"
                tabIndex={0}
                aria-label={`Inspect referencing ${ref.id}: ${ref.title}`}
                className="cursor-pointer focus:outline-none"
                onClick={() => setFocusedId(ref.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setFocusedId(ref.id);
                  }
                }}
              >
                <rect
                  x={ref.x - 68}
                  y={ref.y - 12}
                  width="136"
                  height="24"
                  rx="5"
                  fill="var(--surface-elevated)"
                  stroke={isSelected ? 'var(--sakura-primary)' : 'var(--hairline-strong)'}
                  strokeWidth={isSelected ? '1.6' : '1'}
                />
                <text
                  x={ref.x}
                  y={ref.y + 3.5}
                  textAnchor="middle"
                  fill={isSelected ? 'var(--sakura-deep)' : 'var(--ink-primary)'}
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="500"
                >
                  {ref.id}
                </text>
              </g>
            );
          })}

          {hiddenRefCount > 0 && (
            <text
              x="662"
              y="146"
              textAnchor="middle"
              fill="var(--ink-muted)"
              fontSize="9.5"
              fontFamily="JetBrains Mono, monospace"
            >
              +{hiddenRefCount} more referencing ADRs
            </text>
          )}
        </svg>
      </div>

      {/* Bottom Interactive Inspector & Next-Step Bridge */}
      <div
        className="px-5 py-3 border-t flex flex-wrap items-center justify-between gap-3 text-xs"
        style={{
          borderColor: 'var(--hairline)',
          backgroundColor: 'var(--surface-primary)',
        }}
      >
        {focusedMeta ? (
          <div className="min-w-0 flex items-center gap-2.5 flex-1">
            <span className="font-mono font-semibold tabular-nums shrink-0" style={{ color: 'var(--sakura-deep)' }}>
              {focusedMeta.id}
            </span>
            <span className="truncate font-medium" style={{ color: 'var(--ink-primary)' }}>
              {focusedMeta.title}
            </span>
            <span className="hidden sm:inline shrink-0" style={{ color: 'var(--ink-muted)' }}>
              · {focusedMeta.role}
            </span>
          </div>
        ) : (
          <span style={{ color: 'var(--ink-muted)' }}>
            Click any node above to inspect its title or pivot verification.
          </span>
        )}

        <div className="flex items-center gap-2 shrink-0">
          {focusedMeta && onSelectAdrQuery && focusedMeta.id !== activeAdr.id && (
            <button
              type="button"
              onClick={() => onSelectAdrQuery(focusedMeta.id, focusedMeta.title)}
              className="btn-quiet inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer whitespace-nowrap"
              style={{ color: 'var(--sakura-deep)' }}
            >
              <span>Verify {focusedMeta.id}</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

          {onSimulateSupersession && /^ADR-\d{4}$/.test(activeAdr.id) && (
            <button
              type="button"
              onClick={() => onSimulateSupersession(activeAdr.id)}
              className="btn-quiet inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium cursor-pointer whitespace-nowrap"
              style={{ color: 'var(--ink-primary)' }}
            >
              <span>Simulate superseding {activeAdr.id}</span>
              <ArrowRight className="w-3.5 h-3.5" style={{ color: 'var(--sakura-primary)' }} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
