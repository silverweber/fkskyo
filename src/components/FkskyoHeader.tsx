import { useState } from 'react';
import { Check, Download, Menu, X } from 'lucide-react';

export type WorkspaceView = 'compiler' | 'compare' | 'ingest' | 'kit';

interface FkskyoHeaderProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onExportCypher: () => void;
  exportedRecently: boolean;
}

const NAV_ITEMS: { id: WorkspaceView; label: string }[] = [
  { id: 'compiler', label: 'Compiler' },
  { id: 'compare', label: 'Compare' },
  { id: 'ingest', label: 'Ingest' },
  { id: 'kit', label: 'Relate Kit' },
];

export function FkskyoHeader({
  activeView,
  onSelectView,
  onExportCypher,
  exportedRecently,
}: FkskyoHeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 bg-[#F6F6F3]/95 backdrop-blur-sm border-b border-[#E2E4E9]">
      <div className="max-w-[1240px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#workspace-top"
          onClick={(e) => {
            e.preventDefault();
            onSelectView('compiler');
          }}
          className="font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1D3B8B]"
        >
          fkskyo
        </a>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-sm font-medium">
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectView(item.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer underline-offset-8 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1D3B8B] ${
                  isActive
                    ? 'text-[#111827] underline decoration-2 decoration-[#1D3B8B]'
                    : 'text-[#475569] hover:text-[#111827] hover:underline'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary CTA + mobile drawer button */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onExportCypher}
            className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D3B8B]"
          >
            {exportedRecently ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>Exported</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Export .cypher</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded-md text-[#111827] hover:bg-[#E2E4E9]/70 transition-colors cursor-pointer"
          >
            {mobileOpen ? <X className="w-5 h-5" aria-hidden="true" /> : <Menu className="w-5 h-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-[#E2E4E9] bg-white px-4 py-3 flex flex-col gap-1"
        >
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectView(item.id);
                setMobileOpen(false);
              }}
              className={`text-left py-2.5 px-3 text-sm font-medium rounded-md cursor-pointer ${
                activeView === item.id ? 'bg-[#EFF6FF] text-[#1D3B8B]' : 'text-[#111827] hover:bg-[#F6F6F3]'
              }`}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              onExportCypher();
              setMobileOpen(false);
            }}
            className="mt-2 w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D3B8B] hover:bg-[#162E6E] rounded-md text-center cursor-pointer"
          >
            Export .cypher
          </button>
        </nav>
      )}
    </header>
  );
}
