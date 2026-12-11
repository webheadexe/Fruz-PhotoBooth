import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Download } from 'lucide-react';
import { SavedExportItem } from '../types/booth';
import { dataUrlToBlob, triggerBrowserDownload } from '../utils/folderStorage';

export interface DonePhotoPreviewState {
  imageDataUrl: string;
  title: string;
  destinationLabel: string;
  isGlossy: boolean;
  savedItem?: SavedExportItem;
  nextStage: 'capture' | 'print';
}

interface DonePhotoPreviewProps {
  preview: DonePhotoPreviewState;
  durationMs?: number;
  onComplete: () => void;
}

export const DonePhotoPreview: React.FC<DonePhotoPreviewProps> = ({
  preview,
  durationMs = 5000,
  onComplete,
}) => {
  const [remainingMs, setRemainingMs] = useState<number>(durationMs);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const finishedRef = useRef(false);

  useEffect(() => {
    finishedRef.current = false;
    const endAt = performance.now() + durationMs;
    setRemainingMs(durationMs);

    let rafId = 0;
    const tick = () => {
      const rem = Math.max(0, endAt - performance.now());
      setRemainingMs(rem);
      if (rem <= 0) {
        if (!finishedRef.current) {
          finishedRef.current = true;
          onCompleteRef.current();
        }
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [preview.imageDataUrl, durationMs]);

  const secondsLeft = Math.max(1, Math.ceil(remainingMs / 1000));
  const progressPct = Math.max(0, Math.min(100, (remainingMs / durationMs) * 100));

  const handleManualContinue = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onCompleteRef.current();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Completed photo preview"
      className="no-print fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#07060a] p-4 pb-24 sm:p-8 sm:pb-28"
    >
      {/* Warm Playful Studio Spotlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_35%_35%,rgba(244,63,94,0.16),transparent_54%),radial-gradient(circle_at_70%_70%,rgba(251,191,36,0.1),transparent_52%)]"
      />

      {/* Full-Screen Finished Composite Preview */}
      <div className="relative flex max-h-full max-w-full items-center justify-center">
        <div className="animate-snappy-pop snappy-spring relative inline-block -rotate-1 shadow-[0_32px_96px_rgba(0,0,0,0.92)] hover:rotate-0 hover:scale-[1.015]">
          <img
            src={preview.imageDataUrl}
            alt={preview.title}
            className="max-h-[calc(100dvh-8.5rem)] w-auto max-w-full object-contain"
          />
          {preview.isGlossy && <div className="glossy-sheen absolute inset-0" />}
        </div>
      </div>

      {/* Floating Bottom 5-Second Countdown HUD */}
      <div className="fixed inset-x-3 bottom-4 z-10 flex justify-center sm:bottom-6">
        <div className="animate-snappy-pop w-full max-w-md overflow-hidden rounded-3xl border border-white/15 bg-zinc-950/85 backdrop-blur-xl shadow-2xl">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-rose-400/50 bg-gradient-to-br from-rose-500/25 to-amber-500/20 font-mono text-sm font-bold text-rose-200 tabular-nums">
                {secondsLeft}s
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-100">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span className="truncate">{preview.title}</span>
                </div>
                <div className="truncate font-mono text-[11px] text-zinc-400 tabular-nums">
                  Fresh off the shutter · {preview.destinationLabel} in {secondsLeft}s
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {preview.savedItem && (
                <button
                  type="button"
                  title={`Download ${preview.savedItem.filename}`}
                  aria-label={`Download ${preview.savedItem.filename}`}
                  onClick={() => {
                    const item = preview.savedItem!;
                    triggerBrowserDownload(dataUrlToBlob(item.dataUrl), item.filename);
                  }}
                  className="snappy-spring inline-flex items-center justify-center rounded-full border border-white/15 bg-zinc-900/90 p-2 text-zinc-200 hover:bg-zinc-800 active:scale-95"
                >
                  <Download className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={handleManualContinue}
                className="snappy-spring inline-flex items-center gap-1 rounded-full bg-zinc-100 px-3.5 py-1.5 text-xs font-bold text-zinc-950 hover:bg-white active:scale-95 whitespace-nowrap"
              >
                <span>Skip</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* 5-second countdown progress track */}
          <div className="h-1.5 w-full bg-zinc-800/80">
            <div
              className="h-full bg-gradient-to-r from-rose-500 via-pink-500 to-amber-400"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
