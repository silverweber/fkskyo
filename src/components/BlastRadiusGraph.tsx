import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';

export interface ImpactedAdrItem {
  id: string;
  title: string;
  area: string;
  status: string;
  hops: number;
}

interface BlastRadiusGraphProps {
  targetAdr: { id: string; title: string; area: string };
  directDependentCount: number;
  impactedAdrs: ImpactedAdrItem[];
}

export function BlastRadiusGraph({
  targetAdr,
  directDependentCount,
  impactedAdrs,
}: BlastRadiusGraphProps) {
  const [selectedId, setSelectedId] = useState<string | null>(impactedAdrs[0]?.id ?? null);

  const visibleSatellites = useMemo(() => impactedAdrs.slice(0, 12), [impactedAdrs]);
  const overflowCount = Math.max(0, impactedAdrs.length - visibleSatellites.length);

  const selectedAdr = useMemo(
    () => impactedAdrs.find((a) => a.id === selectedId) ?? impactedAdrs[0] ?? null,
    [impactedAdrs, selectedId],
  );

  const cx = 210;
  const cy = 152;
  const outerR = 114;

  const satellites = useMemo(() => {
    const count = visibleSatellites.length;
    if (count === 0) return [];
    return visibleSatellites.map((adr, i) => {
      const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
      return {
        ...adr,
        x: cx + Math.cos(angle) * outerR,
        y: cy + Math.sin(angle) * outerR,
      };
    });
  }, [visibleSatellites]);

  return (
    <div data-testid="blast-radius-graph" className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
      {/* Radial Shockwave SVG Constellation */}
      <div
        className="xl:col-span-7 rounded-lg border p-3 flex flex-col justify-between"
        style={{
          backgroundColor: 'var(--surface-subtle)',
          borderColor: 'var(--hairline)',
        }}
      >
        <div className="flex items-center justify-between text-[11px] font-mono px-1 pb-1" style={{ color: 'var(--ink-muted)' }}>
          <span>Radial :REFERENCES Shockwave</span>
          <span className="tabular-nums">{directDependentCount} active dependents</span>
        </div>

        <svg
          viewBox="0 0 420 304"
          className="w-full h-auto block"
          role="img"
          aria-label={`Blast radius radial graph showing ${directDependentCount} active ADRs referencing ${targetAdr.id}`}
        >
          {/* Architectural Concentric Measurement Rings */}
          <circle cx={cx} cy={cy} r={outerR} fill="none" stroke="var(--hairline)" strokeDasharray="2 5" />
          <circle cx={cx} cy={cy} r={66} fill="none" stroke="var(--sakura-border)" strokeDasharray="3 4" strokeOpacity="0.55" />

          {/* Radial Spokes */}
          {satellites.map((sat, idx) => {
            const isSelected = selectedAdr?.id === sat.id;
            return (
              <motion.line
                key={`spoke-${sat.id}`}
                x1={cx}
                y1={cy}
                x2={sat.x}
                y2={sat.y}
                stroke={isSelected ? 'var(--sakura-primary)' : 'var(--hairline-strong)'}
                strokeWidth={isSelected ? 1.8 : 1}
                strokeOpacity={isSelected ? 0.95 : 0.65}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.22, delay: idx * 0.02, ease: [0.23, 1, 0.32, 1] }}
              />
            );
          })}

          {/* Center Simulated Target Node */}
          <g>
            <circle cx={cx} cy={cy} r="40" fill="var(--fail-surface)" stroke="var(--fail-ink)" strokeWidth="1.6" />
            <text
              x={cx}
              y={cy - 4}
              textAnchor="middle"
              fill="var(--fail-ink)"
              fontSize="11.5"
              fontFamily="JetBrains Mono, monospace"
              fontWeight="600"
            >
              {targetAdr.id}
            </text>
            <text
              x={cx}
              y={cy + 12}
              textAnchor="middle"
              fill="var(--fail-strike)"
              fontSize="8.5"
              fontFamily="JetBrains Mono, monospace"
            >
              SIMULATED
            </text>
          </g>

          {/* Satellite Dependent ADR Nodes */}
          {satellites.map((sat) => {
            const isSelected = selectedAdr?.id === sat.id;
            return (
              <g
                key={sat.id}
                role="button"
                tabIndex={0}
                aria-label={`Inspect impacted ${sat.id}: ${sat.title}`}
                className="cursor-pointer focus:outline-none"
                onClick={() => setSelectedId(sat.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(sat.id);
                  }
                }}
              >
                <rect
                  x={sat.x - 36}
                  y={sat.y - 11}
                  width="72"
                  height="22"
                  rx="5"
                  fill={isSelected ? 'var(--sakura-primary)' : 'var(--surface-elevated)'}
                  stroke={isSelected ? 'var(--sakura-primary)' : 'var(--hairline-strong)'}
                  strokeWidth={isSelected ? 1.5 : 1}
                />
                <text
                  x={sat.x}
                  y={sat.y + 3.5}
                  textAnchor="middle"
                  fill={isSelected ? '#FFFFFF' : 'var(--ink-primary)'}
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight={isSelected ? '600' : '500'}
                >
                  {sat.id}
                </text>
              </g>
            );
          })}

          {overflowCount > 0 && (
            <text
              x={cx}
              y="296"
              textAnchor="middle"
              fill="var(--ink-muted)"
              fontSize="9.5"
              fontFamily="JetBrains Mono, monospace"
            >
              +{overflowCount} additional impacted ADRs in ledger
            </text>
          )}
        </svg>

        {selectedAdr && (
          <div
            className="mt-2 pt-2.5 px-2 border-t flex items-baseline justify-between gap-3 text-xs"
            style={{ borderColor: 'var(--hairline)' }}
          >
            <div className="min-w-0">
              <span className="font-mono font-semibold mr-2" style={{ color: 'var(--sakura-deep)' }}>
                {selectedAdr.id}
              </span>
              <span className="font-medium" style={{ color: 'var(--ink-primary)' }}>
                {selectedAdr.title}
              </span>
            </div>
            <span className="font-mono text-[11px] shrink-0 tabular-nums" style={{ color: 'var(--ink-muted)' }}>
              {selectedAdr.area}
            </span>
          </div>
        )}
      </div>

      {/* Scrollable Architectural Impact Ledger */}
      <div
        className="xl:col-span-5 rounded-lg border flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--surface-primary)',
          borderColor: 'var(--hairline)',
        }}
      >
        <div
          className="px-4 py-2.5 border-b flex items-center justify-between text-[11px] font-mono tabular-nums"
          style={{
            backgroundColor: 'var(--sakura-soft)',
            borderColor: 'var(--hairline)',
            color: 'var(--ink-secondary)',
          }}
        >
          <span>Affected Active ADRs</span>
          <span>{impactedAdrs.length} total</span>
        </div>
        <div className="max-h-[296px] overflow-y-auto divide-y" style={{ borderColor: 'var(--hairline)' }}>
          {impactedAdrs.length === 0 ? (
            <p className="p-4 text-xs" style={{ color: 'var(--ink-muted)' }}>
              Zero active downstream ADRs reference {targetAdr.id}.
            </p>
          ) : (
            impactedAdrs.map((adr) => {
              const isSelected = selectedAdr?.id === adr.id;
              return (
                <button
                  key={adr.id}
                  type="button"
                  onClick={() => setSelectedId(adr.id)}
                  className="w-full text-left px-4 py-2.5 space-y-0.5 cursor-pointer transition-colors duration-120"
                  style={{
                    backgroundColor: isSelected ? 'var(--sakura-soft)' : 'transparent',
                    borderColor: 'var(--hairline)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="font-mono text-[11.5px] font-semibold tabular-nums whitespace-nowrap shrink-0"
                      style={{ color: isSelected ? 'var(--sakura-deep)' : 'var(--ink-primary)' }}
                    >
                      {adr.id}
                    </span>
                    <span className="font-mono text-[10.5px] whitespace-nowrap shrink-0" style={{ color: 'var(--ink-muted)' }}>
                      {adr.area}
                    </span>
                  </div>
                  <p className="text-xs truncate" style={{ color: 'var(--ink-secondary)' }}>
                    {adr.title}
                  </p>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
