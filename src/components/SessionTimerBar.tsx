import React from 'react';
import { Clock, Lock, Settings } from 'lucide-react';
import { SessionTimerState } from '../types/booth';

interface SessionTimerBarProps {
  timer: SessionTimerState;
  remainingMs: number;
  isLocked?: boolean;
  isHidden?: boolean;
  onOpenSettings: () => void;
}

export function formatDurationHms(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [
    String(hrs).padStart(2, '0'),
    String(mins).padStart(2, '0'),
    String(secs).padStart(2, '0'),
  ].join(':');
}

export function formatMinutesLabel(totalMinutes: number): string {
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs} ${hrs === 1 ? 'hour' : 'hours'}`;
  return `${mins} min`;
}

export const SessionTimerBar: React.FC<SessionTimerBarProps> = ({
  timer,
  remainingMs,
  isLocked = false,
  isHidden = false,
  onOpenSettings,
}) => {
  const isPaused = timer.enabled && timer.pausedRemainingMs !== null;
  const isExpired = timer.enabled && !isPaused && remainingMs <= 0;
  const isWarning = timer.enabled && !isPaused && !isExpired && remainingMs <= 10 * 60_000;
  const isCritical = timer.enabled && !isPaused && !isExpired && remainingMs <= 2 * 60_000;

  return (
    <div
      inert={isLocked || isHidden}
      aria-hidden={isLocked || isHidden || undefined}
      className={`no-print pointer-events-none fixed inset-x-0 bottom-2 z-40 flex justify-center px-3 transition-opacity duration-200 sm:bottom-3 ${
        isHidden ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div
        className={`pointer-events-auto flex items-center gap-2.5 rounded-full border px-3.5 py-1.5 shadow-2xl backdrop-blur-xl transition-colors sm:gap-3.5 sm:px-4 sm:py-1.5 ${
          isCritical
            ? 'border-rose-500/50 bg-rose-950/65'
            : isWarning
            ? 'border-amber-500/45 bg-amber-950/55'
            : 'border-white/15 bg-zinc-950/65'
        }`}
      >
        <div className="flex items-center gap-2">
          <Clock
            className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${
              isCritical
                ? 'text-rose-400'
                : isWarning
                ? 'text-amber-400'
                : 'text-rose-400'
            }`}
          />
          {!timer.enabled ? (
            <div className="flex items-center gap-2">
              <span className="hidden text-xs font-medium text-zinc-200 whitespace-nowrap sm:inline">
                Session Timer
              </span>
              <span className="font-mono text-xs text-zinc-300 sm:text-zinc-400 whitespace-nowrap">
                Unlimited
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span
                className={`font-mono text-xs font-bold tracking-tight tabular-nums sm:text-sm ${
                  isCritical
                    ? 'text-rose-200'
                    : isWarning
                    ? 'text-amber-200'
                    : 'text-zinc-100'
                }`}
              >
                {formatDurationHms(remainingMs)}
              </span>
              <span className="hidden text-[11px] text-zinc-300 whitespace-nowrap sm:inline">
                {isPaused
                  ? 'Paused'
                  : timer.endsAt
                  ? `Ends ${new Date(timer.endsAt).toLocaleTimeString([], {
                      hour: 'numeric',
                      minute: '2-digit',
                    })}`
                  : ''}
              </span>
            </div>
          )}
        </div>

        <div className="h-3.5 w-px bg-white/15 sm:h-4" />

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open booth settings"
          className="snappy-spring inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold text-zinc-100 hover:scale-[1.03] hover:border-rose-400/65 hover:bg-rose-500/25 active:scale-95 whitespace-nowrap shrink-0 sm:px-3.5 sm:py-1.5"
        >
          <Settings className="h-3.5 w-3.5 text-rose-400" />
          <span>Settings</span>
        </button>
      </div>
    </div>
  );
};

interface SessionLockScreenProps {
  onUnlock: () => void;
}

export const SessionLockScreen: React.FC<SessionLockScreenProps> = ({ onUnlock }) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-lock-heading"
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#07060a]/95 p-6 backdrop-blur-xl"
    >
      <div className="animate-snappy-pop w-full max-w-sm rounded-3xl border border-white/15 bg-[#121117] p-8 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/35 bg-gradient-to-br from-rose-500/20 to-amber-500/15 text-rose-300">
          <Lock className="h-6 w-6" />
        </div>

        <h2
          id="session-lock-heading"
          className="mt-5 font-display text-2xl font-bold tracking-tight text-zinc-100"
        >
          Session Ended
        </h2>
        <p className="mt-2 text-sm text-zinc-400">
          Booth time has expired.
        </p>

        <button
          type="button"
          onClick={onUnlock}
          className="snappy-spring mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-rose-500 via-rose-600 to-pink-600 px-5 py-3 text-sm font-bold text-white shadow-[0_12px_28px_rgba(225,29,72,0.35)] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
        >
          <Lock className="h-4 w-4" />
          <span>Unlock</span>
        </button>
      </div>
    </div>
  );
};
