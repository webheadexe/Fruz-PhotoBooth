import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sliders,
  Usb,
  X,
} from 'lucide-react';
import { DEFAULT_FILTER } from '../data/presets';
import { BoothSettings, CapturedPhoto, PhotoTemplate, PrintConfig } from '../types/booth';
import { renderCompositeSheet } from '../utils/canvasProcessor';
import { isEmbeddedIframe } from '../utils/folderStorage';
import {
  isSpoolerCapablePrinter,
  PairUsbPrinterResult,
  PrinterDetectionResult,
  sendDirectPrintJob,
} from '../utils/printerService';
import { PrintSheetPortal } from './PrintSheetPortal';

interface PrintStationProps {
  template: PhotoTemplate;
  photos: Record<string, CapturedPhoto>;
  printConfig: PrintConfig;
  settings: BoothSettings;
  detectedPrinters: PrinterDetectionResult;
  isDetectingPrinters: boolean;
  onDetectPrinters: () => Promise<PrinterDetectionResult>;
  onPairUsbPrinter: (allowAnyUsbDevice?: boolean) => Promise<PairUsbPrinterResult>;
  onUpdateSettings: (patch: Partial<BoothSettings>) => void;
  onUpdatePrintConfig: (patch: Partial<PrintConfig>) => void;
  onBackToCapture: () => void;
  onStartNewSession: () => void;
}

export const PrintStation: React.FC<PrintStationProps> = ({
  template,
  photos,
  printConfig,
  settings,
  detectedPrinters,
  isDetectingPrinters,
  onDetectPrinters,
  onPairUsbPrinter,
  onUpdateSettings,
  onUpdatePrintConfig,
  onBackToCapture,
  onStartNewSession,
}) => {
  const [highResDataUrl, setHighResDataUrl] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(true);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [printConfirmed, setPrintConfirmed] = useState<boolean>(false);
  const [isSetupOpen, setIsSetupOpen] = useState<boolean>(false);
  const [printerNotice, setPrinterNotice] = useState<string>('');
  const [usbBlockedByIframe, setUsbBlockedByIframe] = useState<boolean>(false);
  const [showAllUsbRetry, setShowAllUsbRetry] = useState<boolean>(false);
  const pendingAutoPrintRef = useRef<boolean>(false);
  const autoPrintedOnEntryRef = useRef<boolean>(false);
  const inIframe = isEmbeddedIframe();

  const isStrip = template.paperSize === '2x6';
  const isDoubleStrip = isStrip && printConfig.doubleStripOn4x6;
  const sheetWidthIn = isDoubleStrip ? 4 : template.widthIn;
  const sheetHeightIn = isDoubleStrip ? 6 : template.heightIn;

  const useLocalSpooler = isSpoolerCapablePrinter(detectedPrinters, settings.printerName);

  useEffect(() => {
    const onBeforePrint = () => setIsPrinting(true);
    const onAfterPrint = () => {
      setIsPrinting(false);
      setPrintConfirmed(true);
    };
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, []);

  useEffect(() => {
    if (!isSetupOpen || detectedPrinters.bridgeAvailable || detectedPrinters.isDesktopApp) {
      return;
    }
    const id = window.setInterval(() => {
      void onDetectPrinters();
    }, 2500);
    return () => window.clearInterval(id);
  }, [
    isSetupOpen,
    detectedPrinters.bridgeAvailable,
    detectedPrinters.isDesktopApp,
    onDetectPrinters,
  ]);

  const executeDirectPrint = useCallback(
    (dataUrl: string) => {
      if (!dataUrl) return;
      if (useLocalSpooler) {
        const targetPrinterName =
          settings.printerName || detectedPrinters.defaultPrinter || undefined;
        const targetPrinterObj = detectedPrinters.printers.find(
          (p) => p.name === targetPrinterName
        );
        setIsPrinting(true);
        sendDirectPrintJob({
          dataUrl,
          copies: printConfig.copies,
          printerName: targetPrinterName,
          source: targetPrinterObj?.source,
        }).then((ok) => {
          setIsPrinting(false);
          if (ok) {
            setPrintConfirmed(true);
          } else {
            setPrintConfirmed(true);
            window.print();
          }
        });
        return;
      }

      // Synchronous print call preserves direct user activation with zero delay
      setPrintConfirmed(true);
      window.print();
    },
    [
      useLocalSpooler,
      printConfig.copies,
      settings.printerName,
      detectedPrinters.defaultPrinter,
      detectedPrinters.printers,
    ]
  );

  useEffect(() => {
    let cancelled = false;
    setIsGenerating(true);

    const run = async () => {
      try {
        // Render full 300 DPI physical print master
        const canvas = await renderCompositeSheet(
          template,
          photos,
          DEFAULT_FILTER,
          printConfig,
          300
        );
        if (!cancelled) {
          const url = canvas.toDataURL('image/png');
          setHighResDataUrl(url);
          setIsGenerating(false);
          if (pendingAutoPrintRef.current) {
            pendingAutoPrintRef.current = false;
            autoPrintedOnEntryRef.current = true;
            executeDirectPrint(url);
          } else if (settings.autoPrint && !autoPrintedOnEntryRef.current) {
            autoPrintedOnEntryRef.current = true;
            executeDirectPrint(url);
          }
        }
      } catch {
        if (!cancelled) {
          setIsGenerating(false);
          pendingAutoPrintRef.current = false;
          setIsPrinting(false);
        }
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [template, photos, printConfig, settings.autoPrint, executeDirectPrint]);

  const handlePrint = () => {
    if (isGenerating || !highResDataUrl) {
      pendingAutoPrintRef.current = true;
      setIsPrinting(true);
      return;
    }
    pendingAutoPrintRef.current = false;
    executeDirectPrint(highResDataUrl);
  };

  const handleDownloadPng = () => {
    if (!highResDataUrl) return;
    const link = document.createElement('a');
    const safeName = template.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    link.download = `snappy-photobooth-${safeName}-${Date.now()}.png`;
    link.href = highResDataUrl;
    link.click();
  };

  const totalStripsOrCards = isDoubleStrip
    ? printConfig.copies * 2
    : printConfig.copies;

  return (
    <>
      <section className="no-print relative h-full w-full overflow-hidden bg-[#07060a]">
        {/* Warm Playful Studio Spotlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_35%_36%,rgba(244,63,94,0.12),transparent_52%),radial-gradient(circle_at_68%_65%,rgba(251,191,36,0.08),transparent_50%)]"
        />

        {/* Full-Screen Centered 300 DPI Print Proof */}
        <div className="flex h-full w-full items-center justify-center px-4 pt-14 pb-28 sm:pt-16 sm:pb-32">
          {highResDataUrl ? (
            <div className="animate-snappy-pop snappy-spring relative inline-block shadow-[0_28px_80px_rgba(0,0,0,0.92)] hover:scale-[1.015]">
              <img
                src={highResDataUrl}
                alt="300 DPI Print Sheet Proof"
                referrerPolicy="no-referrer"
                className="max-h-[calc(100dvh-12.5rem)] w-auto max-w-full object-contain"
              />
              {printConfig.paperFinish === 'glossy' && (
                <div className="glossy-sheen absolute inset-0" />
              )}
            </div>
          ) : (
            <div className="text-sm text-zinc-400">Preparing print master...</div>
          )}
        </div>

        {/* Floating Top Bar */}
        <div className="absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-2 sm:inset-x-5 sm:top-5">
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-zinc-950/70 px-3.5 py-1.5 backdrop-blur-xl shadow-lg">
            <h1 className="font-display text-xs font-bold tracking-tight text-zinc-100 sm:text-sm">
              Print Proof
            </h1>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
              · {sheetWidthIn}×{sheetHeightIn} in · 300 DPI ·{' '}
              <span className="capitalize">{printConfig.paperFinish}</span>
            </span>
          </div>

          <button
            type="button"
            onClick={onBackToCapture}
            className="snappy-spring inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-zinc-950/70 px-3.5 py-1.5 text-xs font-semibold text-zinc-100 backdrop-blur-xl shadow-lg hover:bg-zinc-900 active:scale-95 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-rose-300" />
            <span>Camera</span>
          </button>
        </div>

        {/* Expandable Floating Print Setup Drawer */}
        {isSetupOpen && (
          <div className="animate-snappy-pop absolute inset-x-3 bottom-[7.4rem] z-20 max-h-[58dvh] space-y-3.5 overflow-y-auto rounded-3xl border border-white/15 bg-zinc-950/88 p-4 backdrop-blur-xl shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-[8.25rem] sm:w-[370px] lg:top-[6.75rem] lg:bottom-auto">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <Sliders className="h-3.5 w-3.5 text-rose-400" />
                <h2 className="font-display text-sm font-bold text-zinc-100">
                  Print Setup
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close print setup"
                onClick={() => setIsSetupOpen(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Copies Stepper */}
            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-zinc-900/75 p-3">
              <div>
                <div className="text-sm font-semibold text-zinc-100">Copies</div>
                <div className="font-mono text-xs text-zinc-400 tabular-nums">
                  {totalStripsOrCards}{' '}
                  {isStrip
                    ? totalStripsOrCards === 1
                      ? 'strip'
                      : 'strips'
                    : totalStripsOrCards === 1
                    ? 'print'
                    : 'prints'}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease copies"
                  disabled={printConfig.copies <= 1}
                  onClick={() =>
                    onUpdatePrintConfig({ copies: Math.max(1, printConfig.copies - 1) })
                  }
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-zinc-900 text-zinc-100 hover:bg-zinc-800 disabled:opacity-35"
                >
                  <Minus className="h-4 w-4" />
                </button>

                <span className="w-8 text-center font-mono text-base font-bold text-zinc-100 tabular-nums">
                  {printConfig.copies}
                </span>

                <button
                  type="button"
                  aria-label="Increase copies"
                  disabled={printConfig.copies >= 10}
                  onClick={() =>
                    onUpdatePrintConfig({ copies: Math.min(10, printConfig.copies + 1) })
                  }
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-zinc-900 text-zinc-100 hover:bg-zinc-800 disabled:opacity-35"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Paper & Cut Options */}
            <div className="space-y-2">
              {isStrip && (
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-zinc-900/65 p-3 transition-colors hover:border-white/20">
                  <span className="text-xs font-medium text-zinc-200">
                    Pair Two 2×6 Strips (4×6)
                  </span>
                  <input
                    type="checkbox"
                    checked={printConfig.doubleStripOn4x6}
                    onChange={(e) =>
                      onUpdatePrintConfig({ doubleStripOn4x6: e.target.checked })
                    }
                    className="h-4 w-4 accent-rose-600"
                  />
                </label>
              )}

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-zinc-900/65 p-3 transition-colors hover:border-white/20">
                <div className="flex items-center gap-2 text-xs">
                  <Scissors className="h-4 w-4 text-zinc-400" />
                  <span className="font-medium text-zinc-200">Crop Marks</span>
                </div>
                <input
                  type="checkbox"
                  checked={printConfig.showCropMarks}
                  onChange={(e) =>
                    onUpdatePrintConfig({ showCropMarks: e.target.checked })
                  }
                  className="h-4 w-4 accent-rose-600"
                />
              </label>

              {/* Paper Finish Preview Switch */}
              <div className="flex items-center justify-between rounded-xl border border-white/10 bg-zinc-900/65 p-3">
                <span className="text-xs font-medium text-zinc-200">Finish</span>
                <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-zinc-950 p-1">
                  {(['glossy', 'matte'] as const).map((finish) => (
                    <button
                      key={finish}
                      type="button"
                      onClick={() => onUpdatePrintConfig({ paperFinish: finish })}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                        printConfig.paperFinish === finish
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {finish}
                    </button>
                  ))}
                </div>
              </div>

              {/* Printer Detection & Auto Print */}
              <div className="space-y-2.5 rounded-xl border border-white/10 bg-zinc-900/65 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                    <Printer className="h-3.5 w-3.5 text-rose-400" />
                    <span>Printer</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {detectedPrinters.usbSupported && (
                      <button
                        type="button"
                        onClick={async () => {
                          setPrinterNotice('');
                          setUsbBlockedByIframe(false);
                          const pairRes = await onPairUsbPrinter(false);
                          if (pairRes.printer) {
                            setShowAllUsbRetry(false);
                            setPrinterNotice(`Connected via USB: ${pairRes.printer.name}.`);
                          } else if (pairRes.blockedByIframe) {
                            setUsbBlockedByIframe(true);
                            setPrinterNotice(pairRes.error || 'Open in a new tab to pair USB.');
                          } else if (pairRes.cancelled) {
                            setShowAllUsbRetry(true);
                            setPrinterNotice('Not listed? Try Pair Any USB Device.');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                      >
                        <Usb className="h-3 w-3 text-rose-400" />
                        <span>Pair USB</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isDetectingPrinters}
                      onClick={async () => {
                        setPrinterNotice('');
                        setUsbBlockedByIframe(false);
                        setShowAllUsbRetry(false);
                        const res = await onDetectPrinters();
                        if (res.printers.length > 0) {
                          setPrinterNotice(`Connected: ${res.printers.map((p) => p.name).join(', ')}`);
                        } else if (res.usbSupported) {
                          const pairRes = await onPairUsbPrinter(false);
                          if (pairRes.printer) {
                            setPrinterNotice(`Connected via USB: ${pairRes.printer.name}.`);
                          } else if (pairRes.blockedByIframe) {
                            setUsbBlockedByIframe(true);
                            setPrinterNotice(pairRes.error || 'Open in a new tab to pair USB.');
                          } else if (pairRes.cancelled) {
                            setShowAllUsbRetry(true);
                          }
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${isDetectingPrinters ? 'animate-spin' : ''}`}
                      />
                      <span>{isDetectingPrinters ? 'Detecting...' : 'Detect Printer'}</span>
                    </button>
                  </div>
                </div>

                {detectedPrinters.available ? (
                  <select
                    aria-label="Target Printer"
                    value={settings.printerName}
                    onChange={(e) => onUpdateSettings({ printerName: e.target.value })}
                    className="w-full rounded-lg border border-white/10 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-rose-500 focus:outline-none"
                  >
                    <option value="">
                      Auto ({detectedPrinters.defaultPrinter || detectedPrinters.printers[0]?.name})
                    </option>
                    {detectedPrinters.printers.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                        {p.isDefault ? ' (Default)' : ''} · {p.status}
                      </option>
                    ))}
                    <option value="__browser__">Connected OS Printer (System Print)</option>
                  </select>
                ) : (
                  <div className="text-[11px] text-zinc-400">
                    Connected OS printer ready via browser System Print.
                  </div>
                )}

                {detectedPrinters.bridgeAvailable ? (
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Direct Silent Print active (no browser dialog).</span>
                  </div>
                ) : detectedPrinters.isDesktopApp ? (
                  <div className="text-[11px] text-zinc-400">
                    Desktop spooler ready — add a printer in OS settings and click Detect Printer.
                  </div>
                ) : (
                  <div className="space-y-2 rounded-lg border border-white/10 bg-zinc-950/70 p-2.5">
                    <div className="text-[11px] font-semibold text-zinc-200">
                      Direct Print (No Popup Dialog)
                    </div>
                    <p className="text-[11px] leading-snug text-zinc-400">
                      Run on your PC/Mac to print directly to your connected printer:
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <a
                        href="/api/print/bridge/windows"
                        download="snappy-print-bridge.bat"
                        className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
                      >
                        <Download className="h-3 w-3" />
                        <span>Windows (.bat)</span>
                      </a>
                      <a
                        href="/api/print/bridge/mac"
                        download="snappy-print-bridge.command"
                        className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-100 hover:bg-zinc-800 whitespace-nowrap"
                      >
                        <Download className="h-3 w-3 text-rose-400" />
                        <span>Mac (.command)</span>
                      </a>
                    </div>
                  </div>
                )}

                {(printerNotice || showAllUsbRetry || usbBlockedByIframe) && (
                  <div className="space-y-1.5 rounded-lg border border-white/10 bg-zinc-950/75 p-2">
                    {printerNotice && (
                      <div className={`text-[11px] ${usbBlockedByIframe ? 'text-amber-300' : 'text-zinc-300'}`}>
                        {printerNotice}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {showAllUsbRetry && (
                        <button
                          type="button"
                          onClick={async () => {
                            const pairRes = await onPairUsbPrinter(true);
                            if (pairRes.printer) {
                              setShowAllUsbRetry(false);
                              setPrinterNotice(`Connected via USB: ${pairRes.printer.name}.`);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                        >
                          <Usb className="h-3 w-3 text-rose-400" />
                          <span>Pair Any USB Device</span>
                        </button>
                      )}
                      {(usbBlockedByIframe || inIframe) && (
                        <a
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-2 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-white"
                        >
                          <span>Open in New Tab</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                )}

                <label className="flex cursor-pointer items-center justify-between border-t border-white/10 pt-2.5">
                  <span className="text-xs font-medium text-zinc-200">
                    Auto Print on Session Complete
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.autoPrint}
                    onChange={(e) => onUpdateSettings({ autoPrint: e.target.checked })}
                    className="h-4 w-4 accent-rose-600 cursor-pointer"
                  />
                </label>
              </div>
            </div>

            {printConfirmed && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/50 px-3 py-2 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Sent {printConfig.copies} {printConfig.copies === 1 ? 'copy' : 'copies'} ({sheetWidthIn}×{sheetHeightIn} in).
                </span>
              </div>
            )}
          </div>
        )}

        {/* Floating Bottom Dock */}
        <div className="absolute inset-x-3 bottom-12 z-20 flex justify-center sm:bottom-14">
          <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/15 bg-zinc-950/80 p-1.5 backdrop-blur-xl shadow-2xl sm:gap-2">
            <button
              type="button"
              onClick={() => setIsSetupOpen((o) => !o)}
              aria-expanded={isSetupOpen}
              className={`snappy-spring inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold active:scale-95 whitespace-nowrap shrink-0 ${
                isSetupOpen
                  ? 'border-rose-400/75 bg-rose-600/25 text-white'
                  : 'border-white/12 bg-zinc-900/85 text-zinc-100 hover:bg-zinc-800'
              }`}
            >
              <Sliders className="h-3.5 w-3.5 text-rose-400" />
              <span>Setup</span>
              <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                {printConfig.copies}×
              </span>
            </button>

            <button
              type="button"
              disabled={isPrinting}
              onClick={handlePrint}
              className="snappy-spring inline-flex items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-rose-500 via-rose-600 to-pink-600 px-5 py-2 text-xs font-bold text-white shadow-[0_10px_28px_rgba(225,29,72,0.4)] hover:brightness-110 active:scale-95 disabled:opacity-50 whitespace-nowrap shrink-0 sm:px-6 sm:text-sm"
            >
              <Printer className="h-4 w-4" />
              <span>
                {isPrinting
                  ? 'Sending to Printer...'
                  : isGenerating
                  ? `Auto Print ${printConfig.copies} ${
                      printConfig.copies === 1 ? 'Copy' : 'Copies'
                    }`
                  : useLocalSpooler
                  ? `Direct Print ${printConfig.copies} ${
                      printConfig.copies === 1 ? 'Copy' : 'Copies'
                    }`
                  : `Print ${printConfig.copies} ${
                      printConfig.copies === 1 ? 'Copy' : 'Copies'
                    }`}
              </span>
            </button>

            <button
              type="button"
              disabled={isGenerating || !highResDataUrl}
              onClick={handleDownloadPng}
              title="Download 300 DPI PNG"
              className="snappy-spring inline-flex items-center justify-center gap-1.5 rounded-full border border-white/12 bg-zinc-900/85 px-3.5 py-2 text-xs font-semibold text-zinc-100 hover:bg-zinc-800 active:scale-95 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-amber-300" />
              <span className="hidden sm:inline">Download PNG</span>
            </button>

            <button
              type="button"
              onClick={onStartNewSession}
              title="Start New Session"
              className="snappy-spring inline-flex items-center justify-center gap-1.5 rounded-full border border-white/12 bg-zinc-900/85 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 active:scale-95 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5 text-rose-300" />
              <span className="hidden sm:inline">New Session</span>
            </button>
          </div>
        </div>
      </section>

      {/* Hidden @media print DOM portal */}
      <PrintSheetPortal
        printDataUrl={highResDataUrl}
        copies={printConfig.copies}
        widthIn={sheetWidthIn}
        heightIn={sheetHeightIn}
      />
    </>
  );
};
