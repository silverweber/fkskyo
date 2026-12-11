import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, Search, X } from 'lucide-react';

export type WorkspaceView = 'verify' | 'timetravel' | 'cypher' | 'benchmarks';

interface FkskyoHeaderProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onOpenPalette: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string }> = [
  { id: 'verify', label: 'Verify' },
  { id: 'timetravel', label: 'Time Travel' },
  { id: 'cypher', label: 'Cypher Lab' },
  { id: 'benchmarks', label: 'Benchmarks' },
];

function SakuraSeal() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
      {[0, 72, 144, 216, 288].map((deg) => (
        <path
          key={deg}
          d="M12 2.4C13.6 5.1 14.2 7.6 12 10.4C9.8 7.6 10.4 5.1 12 2.4Z"
          fill="var(--sakura-primary)"
          transform={`rotate(${deg} 12 12)`}
        />
      ))}
      <circle cx="12" cy="12" r="2" fill="var(--bg-canvas)" />
    </svg>
  );
}

export function FkskyoHeader({ activeView, onSelectView, onOpenPalette }: FkskyoHeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 ledger-bar">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectView('verify');
            setMobileOpen(false);
          }}
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C43163]"
        >
          <SakuraSeal />
          <span
            className="font-editorial text-[21px] font-medium leading-none tracking-[-0.02em]"
            style={{ color: 'var(--ink-primary)' }}
          >
            fkskyo
          </span>
        </a>

        {/* Zone 2: 4 Clean Typographic Links with Spring Hairline Underline */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-8 h-full">
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={active ? 'page' : undefined}
                className="relative h-full inline-flex items-center text-[13.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C43163]"
                style={{ color: active ? 'var(--ink-primary)' : 'var(--ink-secondary)' }}
              >
                <span>{item.label}</span>
                {active && (
                  <motion.span
                    layoutId="fkskyoActiveNavRule"
                    transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                    className="absolute bottom-0 left-0 right-0 h-[2px]"
                    style={{ backgroundColor: 'var(--sakura-primary)' }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Utility Action (+ Mobile Drawer Toggle on Small Screens) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="open-command-palette-btn"
            onClick={onOpenPalette}
            aria-label="Search 788 ADRs (Command+K)"
            className="btn-hairline h-9 px-3.5 rounded-lg inline-flex items-center gap-2.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
            <span className="hidden sm:inline">Search ADRs</span>
            <kbd
              className="font-mono text-[10.5px] px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--sakura-soft)',
                color: 'var(--sakura-deep)',
              }}
            >
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="md:hidden btn-quiet w-10 h-10 rounded-lg inline-flex items-center justify-center cursor-pointer"
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Sheet */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.nav
            aria-label="Mobile"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
            className="md:hidden border-t px-4 py-2.5 flex flex-col gap-1"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--hairline)',
            }}
          >
            {NAV_ITEMS.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    setMobileOpen(false);
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer transition-colors duration-140"
                  style={{
                    backgroundColor: active ? 'var(--sakura-soft)' : 'transparent',
                    color: active ? 'var(--sakura-deep)' : 'var(--ink-secondary)',
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
