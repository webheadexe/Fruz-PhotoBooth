import React from 'react';
import { BoothStage } from '../types/booth';

interface TopBarProps {
  activeStage: BoothStage;
  onSelectStage: (stage: BoothStage) => void;
  onPrimaryAction: () => void;
  primaryActionLabel: string;
  isLocked?: boolean;
  isHidden?: boolean;
}

const NAV_ITEMS: { id: BoothStage; label: string }[] = [
  { id: 'templates', label: 'Templates' },
  { id: 'capture', label: 'Capture' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeStage,
  onSelectStage,
  onPrimaryAction,
  primaryActionLabel,
  isLocked = false,
  isHidden = false,
}) => {
  return (
    <header
      inert={isLocked || isHidden}
      aria-hidden={isLocked || isHidden || undefined}
      className={`no-print fixed inset-x-0 top-0 z-30 w-full border-b border-white/10 bg-[#09090B]/60 backdrop-blur-xl transition-opacity duration-200 ${
        isHidden ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-2 sm:gap-8 sm:px-6 sm:py-2.5">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectStage('templates')}
          className="font-display text-base font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-sm sm:text-lg"
        >
          Snappy PhotoBooth
        </button>

        {/* Zone 2: Single-line stage links */}
        <nav aria-label="Booth Workflow" className="hidden md:flex items-center gap-7">
          {NAV_ITEMS.map((item) => {
            const isActive = activeStage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectStage(item.id)}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-sm ${
                  isActive
                    ? 'text-zinc-100'
                    : 'text-zinc-300/80 hover:text-zinc-100'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[11px] h-[2px] bg-rose-600"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onPrimaryAction}
            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-lg transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 sm:px-4 sm:py-2"
          >
            {primaryActionLabel}
          </button>
        </div>
      </div>

      {/* Mobile compact step bar */}
      <nav
        aria-label="Mobile Booth Workflow"
        className="flex md:hidden items-center justify-around border-t border-white/10 px-2 py-1"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeStage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectStage(item.id)}
              className={`px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                isActive ? 'text-rose-400 underline underline-offset-4' : 'text-zinc-300/80'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
