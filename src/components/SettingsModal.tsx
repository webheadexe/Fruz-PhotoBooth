import React, { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FolderCheck,
  FolderOpen,
  Pause,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Timer,
  Usb,
  X,
} from 'lucide-react';
import { BoothSettings, SessionTimerPreset, SessionTimerState } from '../types/booth';
import {
  DirectoryHandleLike,
  ensureDirectoryWritePermission,
  findNextAvailableSequence,
  formatSequentialFilename,
  isEmbeddedIframe,
  pickDownloadDirectory,
} from '../utils/folderStorage';
import { PairUsbPrinterResult, PrinterDetectionResult } from '../utils/printerService';
import { formatDurationHms } from './SessionTimerBar';

interface SettingsModalProps {
  settings: BoothSettings;
  directoryHandle: DirectoryHandleLike | null;
  nextSequence: number;
  sessionTimer: SessionTimerState;
  remainingMs: number;
  detectedPrinters: PrinterDetectionResult;
  isDetectingPrinters: boolean;
  onDetectPrinters: () => Promise<PrinterDetectionResult>;
  onPairUsbPrinter: (allowAnyUsbDevice?: boolean) => Promise<PairUsbPrinterResult>;
  onUpdateSettings: (patch: Partial<BoothSettings>) => void;
  onSetDirectoryHandle: (handle: DirectoryHandleLike | null, folderName: string) => void;
  onSyncSequence: (seq: number) => void;
  onStartSessionTimer: (preset: SessionTimerPreset, customMinutes?: number) => void;
  onExtendSessionTimer: (minutes: number) => void;
  onTogglePauseTimer: () => void;
  onResetSessionTimer: () => void;
  onDisableSessionTimer: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  directoryHandle,
  nextSequence,
  sessionTimer,
  remainingMs,
  detectedPrinters,
  isDetectingPrinters,
  onDetectPrinters,
  onPairUsbPrinter,
  onUpdateSettings,
  onSetDirectoryHandle,
  onSyncSequence,
  onStartSessionTimer,
  onExtendSessionTimer,
  onTogglePauseTimer,
  onResetSessionTimer,
  onDisableSessionTimer,
  onClose,
}) => {
  const [folderNotice, setFolderNotice] = useState<string>('');
  const [blockedByIframe, setBlockedByIframe] = useState<boolean>(false);
  const [printerNotice, setPrinterNotice] = useState<string>('');
  const [usbBlockedByIframe, setUsbBlockedByIframe] = useState<boolean>(false);
  const [showAllUsbRetry, setShowAllUsbRetry] = useState<boolean>(false);
  const [hasWritePerm, setHasWritePerm] = useState<boolean>(false);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [showCustomTimer, setShowCustomTimer] = useState<boolean>(
    sessionTimer.preset === 'custom'
  );
  const [customHours, setCustomHours] = useState<string>(
    String(Math.floor(sessionTimer.customMinutes / 60))
  );
  const [customMins, setCustomMins] = useState<string>(
    String(sessionTimer.customMinutes % 60)
  );
  const [extendCustomMins, setExtendCustomMins] = useState<string>('30');
  const inIframe = isEmbeddedIframe();

  const refreshCameraDevices = useCallback(async (requestAccess = false) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      if (requestAccess && navigator.mediaDevices.getUserMedia) {
        try {
          const tempStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          tempStream.getTracks().forEach((t) => t.stop());
        } catch {
          // Ignore permission errors and still enumerate available devices
        }
      }
      const all = await navigator.mediaDevices.enumerateDevices();
      setCameraDevices(all.filter((d) => d.kind === 'videoinput'));
    } catch {
      // Ignore enumerate errors
    }
  }, []);

  useEffect(() => {
    refreshCameraDevices(false);
    const onChange = () => {
      refreshCameraDevices(false);
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', onChange);
    };
  }, [refreshCameraDevices]);

  useEffect(() => {
    let active = true;
    if (!directoryHandle) {
      setHasWritePerm(false);
      return;
    }
    if (directoryHandle.queryPermission) {
      directoryHandle
        .queryPermission({ mode: 'readwrite' })
        .then((perm) => {
          if (active) setHasWritePerm(perm === 'granted');
        })
        .catch(() => {
          if (active) setHasWritePerm(false);
        });
    } else {
      setHasWritePerm(true);
    }
    return () => {
      active = false;
    };
  }, [directoryHandle]);

  useEffect(() => {
    if (detectedPrinters.bridgeAvailable || detectedPrinters.isDesktopApp) return;
    const id = window.setInterval(() => {
      void onDetectPrinters();
    }, 2500);
    return () => window.clearInterval(id);
  }, [detectedPrinters.bridgeAvailable, detectedPrinters.isDesktopApp, onDetectPrinters]);

  const handleBrowseFolder = async () => {
    setFolderNotice('');
    setBlockedByIframe(false);
    const result = await pickDownloadDirectory();
    if (result.handle) {
      onSetDirectoryHandle(result.handle, result.folderName);
      onUpdateSettings({ autoDownload: true });
      setHasWritePerm(true);
      const nextSeq = await findNextAvailableSequence(nextSequence, result.handle, 'Snappy');
      onSyncSequence(nextSeq);
      setFolderNotice(`Folder "${result.folderName}" connected. Next capture will save as ${formatSequentialFilename(nextSeq)}.`);
    } else if (result.fallbackNotice) {
      setBlockedByIframe(Boolean(result.blockedByIframe));
      setFolderNotice(result.fallbackNotice);
    }
  };

  const handleRegrantPermission = async () => {
    if (!directoryHandle) return;
    const granted = await ensureDirectoryWritePermission(directoryHandle);
    setHasWritePerm(granted);
    if (granted) {
      const nextSeq = await findNextAvailableSequence(nextSequence, directoryHandle, 'Snappy');
      onSyncSequence(nextSeq);
      setFolderNotice(`Write access confirmed for "${directoryHandle.name}".`);
    } else {
      setFolderNotice('Permission was not granted. Click Browse Folder to re-select a folder.');
    }
  };

  const handleDetectPrintersClick = async () => {
    setPrinterNotice('');
    setUsbBlockedByIframe(false);
    setShowAllUsbRetry(false);
    const res = await onDetectPrinters();
    if (res.printers.length > 0) {
      setPrinterNotice(
        `Connected: ${res.printers.map((p) => p.name).join(', ')}.`
      );
      return;
    }
    if (res.usbSupported) {
      const pairRes = await onPairUsbPrinter(false);
      if (pairRes.printer) {
        setPrinterNotice(`Connected via USB: ${pairRes.printer.name}.`);
      } else if (pairRes.blockedByIframe) {
        setUsbBlockedByIframe(true);
        setPrinterNotice(
          pairRes.error ||
            'Open in a new tab to select your USB printer, or print directly through your connected OS printer.'
        );
      } else if (pairRes.cancelled) {
        setShowAllUsbRetry(true);
        setPrinterNotice(
          'Your computer OS printer is ready via System Print. If your USB photo printer was hidden, try Pair Any USB Device.'
        );
      } else if (pairRes.error) {
        setPrinterNotice(pairRes.error);
      }
    } else {
      setPrinterNotice('Connected OS printer ready via browser System Print.');
    }
  };

  const handlePairUsbClick = async (allowAnyUsbDevice = false) => {
    setPrinterNotice('');
    setUsbBlockedByIframe(false);
    const pairRes = await onPairUsbPrinter(allowAnyUsbDevice);
    if (pairRes.printer) {
      setShowAllUsbRetry(false);
      setPrinterNotice(`Connected via USB: ${pairRes.printer.name}.`);
    } else if (pairRes.blockedByIframe) {
      setUsbBlockedByIframe(true);
      setPrinterNotice(pairRes.error || 'Open in a new tab to pair USB printer.');
    } else if (pairRes.cancelled && !allowAnyUsbDevice) {
      setShowAllUsbRetry(true);
      setPrinterNotice('Didn’t see your photo printer? Try Pair Any USB Device.');
    } else if (pairRes.error) {
      setPrinterNotice(pairRes.error);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-800 bg-[#111114] shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-zinc-100">
              Booth Settings
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Configure camera source, photo countdown timer, destination folder, and session duration.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-3 overflow-y-auto p-6">
          {/* Camera & Photo Timer */}
          <div className="rounded-xl border border-zinc-800 bg-[#09090B] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Camera className="h-4 w-4 text-rose-400" />
                <span>Camera &amp; Photo Timer</span>
              </div>
              <button
                type="button"
                onClick={() => refreshCameraDevices(true)}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Detect Cameras</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="booth-camera-device"
                className="block text-[11px] font-medium text-zinc-400"
              >
                Camera Device (Webcam / Digital Camera / HDMI Capture)
              </label>
              <select
                id="booth-camera-device"
                value={settings.cameraDeviceId}
                onChange={(e) => onUpdateSettings({ cameraDeviceId: e.target.value })}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 focus:border-rose-500 focus:outline-none"
              >
                <option value="">Default Camera</option>
                {cameraDevices.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5 border-t border-zinc-800/80 pt-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                <Timer className="h-3.5 w-3.5 text-zinc-400" />
                <span>Photo Countdown Timer</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[0, 3, 5, 10].map((sec) => {
                  const isActive = settings.countdownSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => onUpdateSettings({ countdownSec: sec })}
                      className={`rounded-lg border px-2 py-2 font-mono text-xs font-semibold tabular-nums transition-colors ${
                        isActive
                          ? 'border-rose-500 bg-rose-600/20 text-zinc-100'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                      }`}
                    >
                      {sec === 0 ? '0s (Instant)' : `${sec}s`}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-zinc-800/80 pt-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-900/50 px-3 py-2.5">
                <span className="text-xs font-medium text-zinc-200">Mirror Camera Preview</span>
                <input
                  type="checkbox"
                  checked={settings.mirrorCamera}
                  onChange={(e) => onUpdateSettings({ mirrorCamera: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-rose-600 cursor-pointer"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-900/50 px-3 py-2.5">
                <span className="text-xs font-medium text-zinc-200">Shutter Sound</span>
                <input
                  type="checkbox"
                  checked={settings.shutterSound}
                  onChange={(e) => onUpdateSettings({ shutterSound: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-rose-600 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Printer Detection & Auto Print */}
          <div className="rounded-xl border border-zinc-800 bg-[#09090B] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Printer className="h-4 w-4 text-rose-400" />
                <span>Printer &amp; Auto Print</span>
              </div>
              <div className="flex items-center gap-1.5">
                {detectedPrinters.usbSupported && (
                  <button
                    type="button"
                    onClick={() => void handlePairUsbClick(false)}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                  >
                    <Usb className="h-3 w-3 text-rose-400" />
                    <span>Connect USB</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isDetectingPrinters}
                  onClick={() => void handleDetectPrintersClick()}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${isDetectingPrinters ? 'animate-spin' : ''}`}
                  />
                  <span>{isDetectingPrinters ? 'Detecting...' : 'Detect Printers'}</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="booth-printer-device"
                className="block text-[11px] font-medium text-zinc-400"
              >
                Printer Destination
              </label>
              <select
                id="booth-printer-device"
                value={settings.printerName}
                onChange={(e) => onUpdateSettings({ printerName: e.target.value })}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 focus:border-rose-500 focus:outline-none"
              >
                {detectedPrinters.available ? (
                  <>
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
                  </>
                ) : (
                  <option value="">
                    Connected OS Printer (System Print)
                  </option>
                )}
              </select>
              {detectedPrinters.bridgeAvailable ? (
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Direct Silent Print active ({detectedPrinters.printers.filter((p) => p.source !== 'usb').length}{' '}
                    OS {detectedPrinters.printers.filter((p) => p.source !== 'usb').length === 1 ? 'printer' : 'printers'} ready, no dialog).
                  </span>
                </div>
              ) : detectedPrinters.isDesktopApp ? (
                <p className="text-[11px] text-zinc-400">
                  Desktop print spooler ready — connect a printer in Windows or macOS, then click Detect Printers.
                </p>
              ) : (
                <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                  <div className="text-[11px] font-semibold text-zinc-200">
                    Direct Silent Print (Skip Browser Dialog)
                  </div>
                  <p className="text-[11px] leading-relaxed text-zinc-400">
                    Run the tiny bridge once on this computer to detect all Windows/Mac printers and print directly with zero popup dialogs:
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="/api/print/bridge/windows"
                      download="snappy-print-bridge.bat"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Windows Bridge (.bat)</span>
                    </a>
                    <a
                      href="/api/print/bridge/mac"
                      download="snappy-print-bridge.command"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-[11px] font-semibold text-zinc-100 hover:bg-zinc-700 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5 text-rose-400" />
                      <span>Mac / Linux (.command)</span>
                    </a>
                  </div>
                </div>
              )}

              {(printerNotice || showAllUsbRetry || usbBlockedByIframe) && (
                <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/70 p-2.5">
                  {printerNotice && (
                    <p
                      className={`text-[11px] leading-relaxed ${
                        usbBlockedByIframe ? 'text-amber-300' : 'text-zinc-300'
                      }`}
                    >
                      {printerNotice}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {showAllUsbRetry && (
                      <button
                        type="button"
                        onClick={() => void handlePairUsbClick(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-semibold text-zinc-100 hover:bg-zinc-700"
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
                        className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-white"
                      >
                        <span>Open in New Tab to Pair USB</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>

            <label className="flex cursor-pointer items-start justify-between gap-4 border-t border-zinc-800/80 pt-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-zinc-100">
                  Auto Print after Session
                </div>
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  Automatically send the finished layout to print when a photo session completes.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.autoPrint}
                onChange={(e) => onUpdateSettings({ autoPrint: e.target.checked })}
                className="mt-0.5 h-5 w-5 shrink-0 accent-rose-600 cursor-pointer"
              />
            </label>
          </div>

          {/* Auto Save & Auto Download + Browse Folder */}
          <div className="rounded-xl border border-zinc-800 bg-[#09090B] p-4 space-y-3">
            <label className="flex cursor-pointer items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-zinc-100">
                  Auto Save &amp; Auto Download
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Automatically download and save to your selected folder as{' '}
                  <span className="font-mono text-zinc-200">
                    {formatSequentialFilename(nextSequence)}
                  </span>{' '}
                  after each photo session and start a new session.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.autoDownload}
                onChange={(e) => onUpdateSettings({ autoDownload: e.target.checked })}
                className="mt-0.5 h-5 w-5 shrink-0 accent-rose-600 cursor-pointer"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-zinc-400">
                  Location Folder · Next: {formatSequentialFilename(nextSequence)}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-zinc-200 truncate">
                  {directoryHandle && hasWritePerm && (
                    <FolderCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  )}
                  <span className="truncate">
                    {directoryHandle
                      ? hasWritePerm
                        ? directoryHandle.name
                        : `${directoryHandle.name} (needs write permission)`
                      : settings.autoDownloadFolderName
                      ? `${settings.autoDownloadFolderName} (re-select to grant write access)`
                      : 'Browser Default Downloads + Saved Gallery'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {directoryHandle && !hasWritePerm && (
                  <button
                    type="button"
                    onClick={handleRegrantPermission}
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
                  >
                    Allow Write
                  </button>
                )}
                {directoryHandle && (
                  <button
                    type="button"
                    onClick={() => onSetDirectoryHandle(null, '')}
                    className="rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleBrowseFolder}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-zinc-800 whitespace-nowrap"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-rose-400" />
                  <span>Browse Folder</span>
                </button>
              </div>
            </div>

            {folderNotice && (
              <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
                <p
                  className={`text-[11px] leading-relaxed ${
                    blockedByIframe ? 'text-amber-300' : 'text-zinc-300'
                  }`}
                >
                  {folderNotice}
                </p>
                {(blockedByIframe || inIframe) && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
                  >
                    <span>Open in New Tab to Select Local Folder</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Session Duration Timer (1h / 2h / 3h / Custom + Extend Time) */}
          <div className="rounded-xl border border-zinc-800 bg-[#09090B] p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <Clock className="h-4 w-4 text-rose-400" />
                  <span>Session Duration Timer</span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Set an event duration (1, 2, 3 hours, or custom time) and extend anytime while the booth is running.
                </p>
              </div>
              {sessionTimer.enabled && (
                <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-xs font-semibold text-zinc-100 tabular-nums shrink-0">
                  {formatDurationHms(remainingMs)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {(
                [
                  { id: 'off', label: 'Off' },
                  { id: '1h', label: '1 Hr' },
                  { id: '2h', label: '2 Hrs' },
                  { id: '3h', label: '3 Hrs' },
                  { id: 'custom', label: 'Custom' },
                ] as const
              ).map((item) => {
                const isActive =
                  item.id === 'off'
                    ? !sessionTimer.enabled
                    : item.id === 'custom'
                    ? (sessionTimer.enabled && sessionTimer.preset === 'custom') || showCustomTimer
                    : sessionTimer.enabled && sessionTimer.preset === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'off') {
                        setShowCustomTimer(false);
                        onDisableSessionTimer();
                      } else if (item.id === 'custom') {
                        setShowCustomTimer(true);
                      } else {
                        setShowCustomTimer(false);
                        onStartSessionTimer(item.id);
                      }
                    }}
                    className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      isActive
                        ? 'border-rose-500 bg-rose-600/20 text-zinc-100'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {showCustomTimer && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={24}
                    value={customHours}
                    onChange={(e) => setCustomHours(e.target.value)}
                    aria-label="Custom session hours"
                    className="w-16 rounded-md border border-zinc-700 bg-[#09090B] px-2.5 py-1.5 font-mono text-xs text-zinc-100 focus:border-rose-500 focus:outline-none tabular-nums"
                  />
                  <span className="text-xs text-zinc-400">hrs</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={customMins}
                    onChange={(e) => setCustomMins(e.target.value)}
                    aria-label="Custom session minutes"
                    className="w-16 rounded-md border border-zinc-700 bg-[#09090B] px-2.5 py-1.5 font-mono text-xs text-zinc-100 focus:border-rose-500 focus:outline-none tabular-nums"
                  />
                  <span className="text-xs text-zinc-400">min</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const h = Math.max(0, Math.floor(Number(customHours) || 0));
                    const m = Math.max(0, Math.floor(Number(customMins) || 0));
                    const total = Math.max(1, h * 60 + m);
                    onStartSessionTimer('custom', total);
                  }}
                  className="ml-auto rounded-md bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
                >
                  Start Custom Timer
                </button>
              </div>
            )}

            {sessionTimer.enabled && (
              <div className="space-y-3 border-t border-zinc-800/80 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-medium text-zinc-400">
                    Extend Active Session
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onTogglePauseTimer}
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                    >
                      {sessionTimer.pausedRemainingMs !== null ? (
                        <Play className="h-3 w-3" />
                      ) : (
                        <Pause className="h-3 w-3" />
                      )}
                      <span>
                        {sessionTimer.pausedRemainingMs !== null ? 'Resume' : 'Pause'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={onResetSessionTimer}
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restart</span>
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: '+15m', mins: 15 },
                    { label: '+30m', mins: 30 },
                    { label: '+1h', mins: 60 },
                  ].map((ext) => (
                    <button
                      key={ext.mins}
                      type="button"
                      onClick={() => onExtendSessionTimer(ext.mins)}
                      className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                    >
                      {ext.label}
                    </button>
                  ))}

                  <div className="ml-auto flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={extendCustomMins}
                      onChange={(e) => setExtendCustomMins(e.target.value)}
                      aria-label="Custom minutes to extend"
                      className="w-16 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono text-xs text-zinc-100 focus:border-rose-500 focus:outline-none tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const mins = Math.max(1, Math.round(Number(extendCustomMins) || 0));
                        onExtendSessionTimer(mins);
                      }}
                      className="rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-zinc-700 whitespace-nowrap"
                    >
                      + Extend
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end border-t border-zinc-800 bg-[#0D0D10] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-rose-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-500"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
