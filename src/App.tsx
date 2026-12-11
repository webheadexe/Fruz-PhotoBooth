import { useCallback, useEffect, useMemo, useState } from 'react';
import { CaptureStudio } from './components/CaptureStudio';
import { DonePhotoPreview, DonePhotoPreviewState } from './components/DonePhotoPreview';
import { PasscodeModal } from './components/PasscodeModal';
import { PrintSheetPortal } from './components/PrintSheetPortal';
import { PrintStation } from './components/PrintStation';
import { SavedCapturesModal } from './components/SavedCapturesModal';
import { SessionLockScreen, SessionTimerBar } from './components/SessionTimerBar';
import { SettingsModal } from './components/SettingsModal';
import { TemplateSelector } from './components/TemplateSelector';
import { DEFAULT_FILTER, DEFAULT_TEMPLATES, SAMPLE_PORTRAITS } from './data/presets';
import {
  BoothSettings,
  BoothStage,
  CapturedPhoto,
  PhotoTemplate,
  PrintConfig,
  SavedExportItem,
  SessionTimerPreset,
  SessionTimerState,
} from './types/booth';
import { renderCompositeSheet } from './utils/canvasProcessor';
import {
  blobToDataUrl,
  canvasToJpegBlob,
  clearExportsFromDb,
  DirectoryHandleLike,
  ensureDirectoryWritePermission,
  findNextAvailableSequence,
  formatSequentialFilename,
  loadDirectoryHandleFromDb,
  loadExportsFromDb,
  saveDirectoryHandleToDb,
  saveExportToDb,
  saveJpegToFolderAndDownload,
} from './utils/folderStorage';
import {
  deletePresetFromBundle,
  fetchBundledPresets,
  loadSavedSelectedTemplateId,
  migrateLegacyLocalStorageTemplates,
  saveAllCustomTemplatesToDb,
  savePresetToBundle,
  saveSelectedTemplateId,
} from './utils/templateStorage';
import {
  detectPrinters,
  isSpoolerCapablePrinter,
  isWebUsbSupported,
  pairUsbPrinter,
  PairUsbPrinterResult,
  PrinterDetectionResult,
  sendDirectPrintJob,
  subscribeUsbDeviceChanges,
} from './utils/printerService';

const STORAGE_SETTINGS_KEY = 'silverroom_booth_settings_v1';
const STORAGE_EXPORT_SEQ_KEY = 'silverroom_export_seq_v1';
const STORAGE_SESSION_TIMER_KEY = 'silverroom_session_timer_v1';

export default function App() {
  const [stage, setStage] = useState<BoothStage>('templates');
  const [showPasscodePrompt, setShowPasscodePrompt] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showSavedCaptures, setShowSavedCaptures] = useState<boolean>(false);
  const [isCaptureBusy, setIsCaptureBusy] = useState<boolean>(false);
  const [donePreview, setDonePreview] = useState<DonePhotoPreviewState | null>(null);
  const [directoryHandle, setDirectoryHandle] = useState<DirectoryHandleLike | null>(null);
  const [savedExports, setSavedExports] = useState<SavedExportItem[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [detectedPrinters, setDetectedPrinters] = useState<PrinterDetectionResult>({
    available: false,
    bridgeAvailable: false,
    isDesktopApp:
      typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron'),
    defaultPrinter: null,
    printers: [],
    systemPrintSupported: typeof window !== 'undefined' && typeof window.print === 'function',
    usbSupported: isWebUsbSupported(),
  });
  const [isDetectingPrinters, setIsDetectingPrinters] = useState<boolean>(false);
  const [autoPrintPortalSheet, setAutoPrintPortalSheet] = useState<{
    dataUrl: string;
    copies: number;
    widthIn: number;
    heightIn: number;
  } | null>(null);

  const [sessionTimer, setSessionTimer] = useState<SessionTimerState>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SESSION_TIMER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            enabled: Boolean(parsed.enabled),
            preset: parsed.preset || 'off',
            customMinutes: Number(parsed.customMinutes) || 90,
            totalMinutes: Number(parsed.totalMinutes) || 60,
            endsAt: typeof parsed.endsAt === 'number' ? parsed.endsAt : null,
            pausedRemainingMs:
              typeof parsed.pausedRemainingMs === 'number' ? parsed.pausedRemainingMs : null,
          };
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return {
      enabled: false,
      preset: 'off',
      customMinutes: 90,
      totalMinutes: 60,
      endsAt: null,
      pausedRemainingMs: null,
    };
  });

  const [exportSequence, setExportSequence] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_EXPORT_SEQ_KEY);
      const num = raw ? Number(raw) : 1;
      return Number.isFinite(num) && num >= 1 ? Math.floor(num) : 1;
    } catch {
      return 1;
    }
  });

  const [settings, setSettings] = useState<BoothSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const parsedCountdown = Number(parsed.countdownSec);
          return {
            cameraDeviceId:
              typeof parsed.cameraDeviceId === 'string' ? parsed.cameraDeviceId : '',
            countdownSec: [0, 3, 5, 10].includes(parsedCountdown) ? parsedCountdown : 3,
            mirrorCamera:
              typeof parsed.mirrorCamera === 'boolean' ? parsed.mirrorCamera : true,
            shutterSound:
              typeof parsed.shutterSound === 'boolean' ? parsed.shutterSound : true,
            autoDownload: Boolean(parsed.autoDownload),
            autoDownloadFolderName:
              typeof parsed.autoDownloadFolderName === 'string'
                ? parsed.autoDownloadFolderName
                : '',
            autoPrint: Boolean(parsed.autoPrint),
            printerName:
              typeof parsed.printerName === 'string' ? parsed.printerName : '',
          };
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return {
      cameraDeviceId: '',
      countdownSec: 3,
      mirrorCamera: true,
      shutterSound: true,
      autoDownload: false,
      autoDownloadFolderName: '',
      autoPrint: false,
      printerName: '',
    };
  });

  const [customTemplates, setCustomTemplates] = useState<PhotoTemplate[]>([]);
  const [bundledPresets, setBundledPresets] = useState<PhotoTemplate[]>([]);
  const [templatesHydrated, setTemplatesHydrated] = useState<boolean>(false);

  const allTemplates = useMemo(() => {
    const defaultIds = new Set(DEFAULT_TEMPLATES.map((d) => d.id));
    const overrideMap = new Map<string, PhotoTemplate>();
    bundledPresets.forEach((t) => overrideMap.set(t.id, t));
    customTemplates.forEach((t) => overrideMap.set(t.id, t));

    const mergedDefaults = DEFAULT_TEMPLATES.map((t) => overrideMap.get(t.id) || t);

    const addedMap = new Map<string, PhotoTemplate>();
    bundledPresets.forEach((t) => {
      if (!defaultIds.has(t.id)) addedMap.set(t.id, t);
    });
    customTemplates.forEach((t) => {
      if (!defaultIds.has(t.id)) addedMap.set(t.id, t);
    });

    return [...Array.from(addedMap.values()), ...mergedDefaults];
  }, [bundledPresets, customTemplates]);

  const editedBuiltInIds = useMemo(() => {
    const defaultIds = new Set(DEFAULT_TEMPLATES.map((d) => d.id));
    const editedSet = new Set<string>();
    bundledPresets.forEach((t) => {
      if (defaultIds.has(t.id)) editedSet.add(t.id);
    });
    customTemplates.forEach((t) => {
      if (defaultIds.has(t.id)) editedSet.add(t.id);
    });
    return Array.from(editedSet);
  }, [bundledPresets, customTemplates]);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    () => loadSavedSelectedTemplateId() || DEFAULT_TEMPLATES[0].id
  );

  const selectedTemplate = useMemo(
    () => allTemplates.find((t) => t.id === selectedTemplateId) || allTemplates[0],
    [allTemplates, selectedTemplateId]
  );

  const [photos, setPhotos] = useState<Record<string, CapturedPhoto>>({});
  const [printConfig, setPrintConfig] = useState<PrintConfig>({
    copies: 1,
    doubleStripOn4x6: true,
    showCropMarks: false,
    paperFinish: 'glossy',
    customCaption: '',
    includeDate: true,
  });

  // Restore persisted folder handle, saved JPEGs, bundled presets, and IndexedDB custom templates on mount
  useEffect(() => {
    let active = true;
    loadDirectoryHandleFromDb().then((handle) => {
      if (active && handle) {
        setDirectoryHandle(handle);
        setSettings((prev) =>
          prev.autoDownloadFolderName === handle.name
            ? prev
            : { ...prev, autoDownloadFolderName: handle.name }
        );
      }
    });
    loadExportsFromDb().then((items) => {
      if (active && items.length > 0) {
        setSavedExports(items);
      }
    });
    Promise.all([fetchBundledPresets(), migrateLegacyLocalStorageTemplates()]).then(
      ([bundled, localCustom]) => {
        if (!active) return;
        setBundledPresets(bundled);
        setCustomTemplates(localCustom);
        setTemplatesHydrated(true);
      }
    );
    detectPrinters().then((result) => {
      if (active) setDetectedPrinters(result);
    });
    const unsubscribeUsb = subscribeUsbDeviceChanges(() => {
      detectPrinters().then((result) => {
        if (active) setDetectedPrinters(result);
      });
    });
    return () => {
      active = false;
      unsubscribeUsb();
    };
  }, []);

  const refreshDetectedPrinters = useCallback(async (): Promise<PrinterDetectionResult> => {
    setIsDetectingPrinters(true);
    try {
      const result = await detectPrinters();
      setDetectedPrinters(result);
      return result;
    } finally {
      setIsDetectingPrinters(false);
    }
  }, []);

  const handlePairUsbPrinter = useCallback(
    async (allowAnyUsbDevice = false): Promise<PairUsbPrinterResult> => {
      const pairRes = await pairUsbPrinter(allowAnyUsbDevice);
      if (pairRes.printer) {
        const refreshed = await refreshDetectedPrinters();
        if (!refreshed.printers.some((p) => p.name === pairRes.printer!.name)) {
          setDetectedPrinters((prev) => ({
            ...prev,
            available: true,
            defaultPrinter: prev.defaultPrinter || pairRes.printer!.name,
            printers: [...prev.printers, pairRes.printer!],
          }));
        }
        setSettings((prev) => ({ ...prev, printerName: pairRes.printer!.name }));
      }
      return pairRes;
    },
    [refreshDetectedPrinters]
  );

  useEffect(() => {
    if (!templatesHydrated) return;
    saveAllCustomTemplatesToDb(customTemplates);
  }, [customTemplates, templatesHydrated]);

  useEffect(() => {
    if (!templatesHydrated) return;
    const exists = allTemplates.some((t) => t.id === selectedTemplateId);
    const resolvedId = exists ? selectedTemplateId : allTemplates[0]?.id || DEFAULT_TEMPLATES[0].id;
    if (resolvedId !== selectedTemplateId) {
      setSelectedTemplateId(resolvedId);
    }
    saveSelectedTemplateId(resolvedId);
  }, [allTemplates, selectedTemplateId, templatesHydrated]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage errors
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_EXPORT_SEQ_KEY, String(exportSequence));
    } catch {
      // Ignore storage errors
    }
  }, [exportSequence]);

  const handleSelectTemplate = (template: PhotoTemplate) => {
    setSelectedTemplateId(template.id);
    saveSelectedTemplateId(template.id);
  };

  const handleBundlePreset = async (
    template: PhotoTemplate
  ): Promise<{ ok: boolean; message: string }> => {
    const res = await savePresetToBundle(template);
    if (res.ok && res.template) {
      const bundled = res.template;
      setBundledPresets((prev) => {
        const exists = prev.some((t) => t.id === bundled.id);
        return exists
          ? prev.map((t) => (t.id === bundled.id ? bundled : t))
          : [bundled, ...prev];
      });
      // Remove duplicate heavy base64 copy from IndexedDB once stored in built-in preset bundle
      setCustomTemplates((prev) => prev.filter((t) => t.id !== bundled.id));
      return { ok: true, message: `"${bundled.name}" saved as a built-in preset.` };
    }
    return {
      ok: false,
      message: res.error || 'Kept in local browser storage.',
    };
  };

  const handleSaveCustomTemplate = (
    template: PhotoTemplate,
    mappedTestPhotos?: Record<string, CapturedPhoto>
  ) => {
    setCustomTemplates((prev) => {
      const exists = prev.some((t) => t.id === template.id);
      if (exists) {
        return prev.map((t) => (t.id === template.id ? template : t));
      }
      return [template, ...prev];
    });
    if (mappedTestPhotos) {
      setPhotos((prev) => ({ ...prev, ...mappedTestPhotos }));
    }
    setSelectedTemplateId(template.id);
    saveSelectedTemplateId(template.id);

    // Automatically bundle into built-in presets when studio server is active
    void handleBundlePreset(template);
  };

  const handleImportPresetTemplates = (imported: PhotoTemplate[]) => {
    if (imported.length === 0) return;
    setCustomTemplates((prev) => {
      const incomingIds = new Set(imported.map((t) => t.id));
      const remaining = prev.filter((t) => !incomingIds.has(t.id));
      return [...imported, ...remaining];
    });
    const firstId = imported[0].id;
    setSelectedTemplateId(firstId);
    saveSelectedTemplateId(firstId);
    imported.forEach((t) => {
      void handleBundlePreset(t);
    });
  };

  const handleDeleteCustomTemplate = (templateId: string) => {
    setCustomTemplates((prev) => prev.filter((t) => t.id !== templateId));
    setBundledPresets((prev) => prev.filter((t) => t.id !== templateId));
    void deletePresetFromBundle(templateId);

    const isBuiltIn = DEFAULT_TEMPLATES.some((d) => d.id === templateId);
    if (selectedTemplateId === templateId && !isBuiltIn) {
      const fallback =
        allTemplates.find((t) => t.id !== templateId)?.id || DEFAULT_TEMPLATES[0].id;
      setSelectedTemplateId(fallback);
      saveSelectedTemplateId(fallback);
    }
  };

  const handleCaptureSlot = (slotId: string, dataUrl: string) => {
    setPhotos((prev) => ({
      ...prev,
      [slotId]: {
        slotId,
        dataUrl,
        zoom: 1,
        offsetX: 0,
        offsetY: 0,
      },
    }));
  };

  const handleLoadSamplePhotos = () => {
    const next: Record<string, CapturedPhoto> = {};
    selectedTemplate.slots.forEach((slot, idx) => {
      next[slot.id] = {
        slotId: slot.id,
        dataUrl: SAMPLE_PORTRAITS[idx % SAMPLE_PORTRAITS.length],
        zoom: 1,
        offsetX: 0,
        offsetY: 0,
      };
    });
    setPhotos(next);
  };

  const handleClearAllPhotos = () => {
    setPhotos({});
  };

  const handleStartNewSession = () => {
    setPhotos({});
    setPrintConfig((prev) => ({ ...prev, copies: 1, customCaption: '' }));
    setStage('templates');
  };

  const handlePrepareAutoSave = async () => {
    if (directoryHandle) {
      await ensureDirectoryWritePermission(directoryHandle);
    }
  };

  const handleAutoDownloadAndReset = async (
    capturedPhotos: Record<string, CapturedPhoto>
  ) => {
    try {
      const canvas = await renderCompositeSheet(
        selectedTemplate,
        capturedPhotos,
        DEFAULT_FILTER,
        printConfig,
        300
      );
      const blob = await canvasToJpegBlob(canvas, 0.94);
      const dataUrl = await blobToDataUrl(blob);
      const seq = await findNextAvailableSequence(exportSequence, directoryHandle, 'Snappy');
      const filename = formatSequentialFilename(seq, 'Snappy');
      const result = await saveJpegToFolderAndDownload(blob, filename, directoryHandle);

      const savedItem: SavedExportItem = {
        id: `exp-${Date.now()}-${seq}`,
        filename,
        dataUrl,
        createdAt: Date.now(),
        savedToFolder: result.savedToFolder,
        sizeBytes: blob.size,
      };

      setSavedExports((prev) => [savedItem, ...prev].slice(0, 20));
      await saveExportToDb(savedItem);
      setExportSequence(seq + 1);

      setDonePreview({
        imageDataUrl: dataUrl,
        title: selectedTemplate.name,
        destinationLabel: 'Next session',
        isGlossy: printConfig.paperFinish === 'glossy',
        savedItem,
        nextStage: 'capture',
      });

      if (settings.autoPrint) {
        const printDataUrl = canvas.toDataURL('image/png');
        const useLocalSpooler = isSpoolerCapablePrinter(
          detectedPrinters,
          settings.printerName
        );
        if (useLocalSpooler) {
          const targetPrinterName =
            settings.printerName || detectedPrinters.defaultPrinter || undefined;
          const targetPrinterObj = detectedPrinters.printers.find(
            (p) => p.name === targetPrinterName
          );
          const spooled = await sendDirectPrintJob({
            dataUrl: printDataUrl,
            copies: printConfig.copies,
            printerName: targetPrinterName,
            source: targetPrinterObj?.source,
          });
          if (!spooled) {
            const isDoubleStrip =
              selectedTemplate.paperSize === '2x6' && printConfig.doubleStripOn4x6;
            setAutoPrintPortalSheet({
              dataUrl: printDataUrl,
              copies: printConfig.copies,
              widthIn: isDoubleStrip ? 4 : selectedTemplate.widthIn,
              heightIn: isDoubleStrip ? 6 : selectedTemplate.heightIn,
            });
            window.setTimeout(() => window.print(), 120);
          }
        } else {
          const isDoubleStrip =
            selectedTemplate.paperSize === '2x6' && printConfig.doubleStripOn4x6;
          setAutoPrintPortalSheet({
            dataUrl: printDataUrl,
            copies: printConfig.copies,
            widthIn: isDoubleStrip ? 4 : selectedTemplate.widthIn,
            heightIn: isDoubleStrip ? 6 : selectedTemplate.heightIn,
          });
          window.setTimeout(() => window.print(), 120);
        }
      }
    } catch {
      // Proceed to reset capture session cleanly
    } finally {
      // Reset captured frames so the booth is immediately ready for the next photo session
      setPhotos({});
      setStage('capture');
    }
  };

  const handleSessionAutoAdvance = async (
    targetStage: 'print',
    completedPhotos: Record<string, CapturedPhoto>
  ) => {
    try {
      const canvas = await renderCompositeSheet(
        selectedTemplate,
        completedPhotos,
        DEFAULT_FILTER,
        {
          ...printConfig,
          showCropMarks: false,
        },
        180
      );
      const previewUrl = canvas.toDataURL('image/png');
      setDonePreview({
        imageDataUrl: previewUrl,
        title: selectedTemplate.name,
        destinationLabel: 'Print Proof',
        isGlossy: printConfig.paperFinish === 'glossy',
        nextStage: targetStage,
      });
    } catch {
      setStage(targetStage);
    }
  };

  const handleUpdateExportFolder = (id: string, folderName: string) => {
    setSavedExports((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const updated = { ...item, savedToFolder: folderName };
        saveExportToDb(updated);
        return updated;
      })
    );
  };

  const handleClearSavedExports = async () => {
    setSavedExports([]);
    await clearExportsFromDb();
  };

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SESSION_TIMER_KEY, JSON.stringify(sessionTimer));
    } catch {
      // Ignore storage errors
    }
  }, [sessionTimer]);

  useEffect(() => {
    if (!sessionTimer.enabled || sessionTimer.pausedRemainingMs !== null) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [sessionTimer.enabled, sessionTimer.pausedRemainingMs, sessionTimer.endsAt]);

  const remainingMs = !sessionTimer.enabled
    ? 0
    : sessionTimer.pausedRemainingMs !== null
    ? sessionTimer.pausedRemainingMs
    : sessionTimer.endsAt
    ? Math.max(0, sessionTimer.endsAt - nowMs)
    : 0;

  const handleStartSessionTimer = (preset: SessionTimerPreset, customMinutes?: number) => {
    if (preset === 'off') {
      setSessionTimer((prev) => ({
        ...prev,
        enabled: false,
        preset: 'off',
        endsAt: null,
        pausedRemainingMs: null,
      }));
      return;
    }

    const mins =
      preset === '1h'
        ? 60
        : preset === '2h'
        ? 120
        : preset === '3h'
        ? 180
        : Math.max(1, Math.round(customMinutes ?? sessionTimer.customMinutes));

    const now = Date.now();
    setNowMs(now);
    setSessionTimer((prev) => ({
      enabled: true,
      preset,
      customMinutes: preset === 'custom' ? mins : prev.customMinutes,
      totalMinutes: mins,
      endsAt: now + mins * 60_000,
      pausedRemainingMs: null,
    }));
  };

  const handleExtendSessionTimer = (minutes: number) => {
    const addMs = Math.max(1, minutes) * 60_000;
    const now = Date.now();
    setNowMs(now);
    setSessionTimer((prev) => {
      if (!prev.enabled) {
        return {
          ...prev,
          enabled: true,
          preset: 'custom',
          totalMinutes: minutes,
          endsAt: now + addMs,
          pausedRemainingMs: null,
        };
      }
      if (prev.pausedRemainingMs !== null) {
        return {
          ...prev,
          totalMinutes: prev.totalMinutes + minutes,
          pausedRemainingMs: prev.pausedRemainingMs + addMs,
        };
      }
      const baseEnd = prev.endsAt && prev.endsAt > now ? prev.endsAt : now;
      return {
        ...prev,
        totalMinutes: prev.totalMinutes + minutes,
        endsAt: baseEnd + addMs,
      };
    });
  };

  const handleTogglePauseTimer = () => {
    const now = Date.now();
    setNowMs(now);
    setSessionTimer((prev) => {
      if (!prev.enabled) return prev;
      if (prev.pausedRemainingMs !== null) {
        return {
          ...prev,
          endsAt: now + prev.pausedRemainingMs,
          pausedRemainingMs: null,
        };
      }
      const rem = prev.endsAt ? Math.max(0, prev.endsAt - now) : 0;
      return {
        ...prev,
        endsAt: null,
        pausedRemainingMs: rem,
      };
    });
  };

  const handleResetSessionTimer = () => {
    const now = Date.now();
    setNowMs(now);
    setSessionTimer((prev) => ({
      ...prev,
      enabled: true,
      endsAt: now + Math.max(1, prev.totalMinutes) * 60_000,
      pausedRemainingMs: null,
    }));
  };

  const handleDisableSessionTimer = () => {
    setSessionTimer((prev) => ({
      ...prev,
      enabled: false,
      preset: 'off',
      endsAt: null,
      pausedRemainingMs: null,
    }));
  };

  const isTimerExpired =
    sessionTimer.enabled &&
    sessionTimer.pausedRemainingMs === null &&
    remainingMs <= 0;

  const isHudHidden = isCaptureBusy || Boolean(donePreview);
  const isAppLocked = isTimerExpired && !isHudHidden;

  useEffect(() => {
    if (!isAppLocked) {
      document.body.style.overflow = '';
      return;
    }
    document.body.style.overflow = 'hidden';
    setShowSavedCaptures(false);
    return () => {
      document.body.style.overflow = '';
    };
  }, [isAppLocked]);

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#050507] text-zinc-100 print:h-auto print:overflow-visible">
      <main
        inert={isAppLocked}
        aria-hidden={isAppLocked || undefined}
        className="relative h-full w-full overflow-hidden print:h-auto print:overflow-visible"
      >
        {stage === 'templates' && (
          <TemplateSelector
            templates={allTemplates}
            selectedTemplateId={selectedTemplate.id}
            editedTemplateIds={editedBuiltInIds}
            sessionPhotos={photos}
            isLocked={isAppLocked}
            onSelectTemplate={handleSelectTemplate}
            onSaveCustomTemplate={handleSaveCustomTemplate}
            onImportPresetTemplates={handleImportPresetTemplates}
            onBundlePreset={handleBundlePreset}
            onDeleteCustomTemplate={handleDeleteCustomTemplate}
            onProceedToCapture={() => setStage('capture')}
          />
        )}

        {stage === 'capture' && (
          <CaptureStudio
            template={selectedTemplate}
            photos={photos}
            settings={settings}
            savedExportsCount={savedExports.length}
            isLocked={isAppLocked}
            onCaptureBusyChange={setIsCaptureBusy}
            onCaptureSlot={handleCaptureSlot}
            onClearAllPhotos={handleClearAllPhotos}
            onLoadSamplePhotos={handleLoadSamplePhotos}
            onOpenSavedCaptures={() => setShowSavedCaptures(true)}
            onPrepareAutoSave={handlePrepareAutoSave}
            onSessionAutoAdvance={handleSessionAutoAdvance}
            onAutoDownloadAndReset={handleAutoDownloadAndReset}
            onRestartSession={handleStartNewSession}
          />
        )}

        {stage === 'print' && (
          <PrintStation
            template={selectedTemplate}
            photos={photos}
            printConfig={printConfig}
            settings={settings}
            detectedPrinters={detectedPrinters}
            isDetectingPrinters={isDetectingPrinters}
            onDetectPrinters={refreshDetectedPrinters}
            onPairUsbPrinter={handlePairUsbPrinter}
            onUpdateSettings={(patch) =>
              setSettings((prev) => ({ ...prev, ...patch }))
            }
            onUpdatePrintConfig={(patch) =>
              setPrintConfig((prev) => ({ ...prev, ...patch }))
            }
            onBackToCapture={() => setStage('capture')}
            onStartNewSession={handleStartNewSession}
          />
        )}
      </main>

      <SessionTimerBar
        timer={sessionTimer}
        remainingMs={remainingMs}
        isLocked={isAppLocked}
        isHidden={isHudHidden}
        onOpenSettings={() => setShowPasscodePrompt(true)}
      />

      {isAppLocked && (
        <SessionLockScreen onUnlock={() => setShowPasscodePrompt(true)} />
      )}

      {showPasscodePrompt && (
        <PasscodeModal
          onSuccess={() => {
            setShowPasscodePrompt(false);
            setShowSettings(true);
          }}
          onCancel={() => setShowPasscodePrompt(false)}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          directoryHandle={directoryHandle}
          nextSequence={exportSequence}
          sessionTimer={sessionTimer}
          remainingMs={remainingMs}
          detectedPrinters={detectedPrinters}
          isDetectingPrinters={isDetectingPrinters}
          onDetectPrinters={refreshDetectedPrinters}
          onPairUsbPrinter={handlePairUsbPrinter}
          onUpdateSettings={(patch) =>
            setSettings((prev) => ({ ...prev, ...patch }))
          }
          onSetDirectoryHandle={(handle, folderName) => {
            setDirectoryHandle(handle);
            saveDirectoryHandleToDb(handle);
            setSettings((prev) => ({ ...prev, autoDownloadFolderName: folderName }));
          }}
          onSyncSequence={(seq) => setExportSequence(seq)}
          onStartSessionTimer={handleStartSessionTimer}
          onExtendSessionTimer={handleExtendSessionTimer}
          onTogglePauseTimer={handleTogglePauseTimer}
          onResetSessionTimer={handleResetSessionTimer}
          onDisableSessionTimer={handleDisableSessionTimer}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showSavedCaptures && !isAppLocked && (
        <SavedCapturesModal
          items={savedExports}
          directoryHandle={directoryHandle}
          onUpdateItemFolder={handleUpdateExportFolder}
          onClearAll={handleClearSavedExports}
          onOpenSettings={() => {
            setShowSavedCaptures(false);
            setShowPasscodePrompt(true);
          }}
          onClose={() => setShowSavedCaptures(false)}
        />
      )}

      {donePreview && (
        <DonePhotoPreview
          preview={donePreview}
          durationMs={5000}
          onComplete={() => {
            const target = donePreview.nextStage;
            setDonePreview(null);
            setStage(target);
          }}
        />
      )}

      {stage !== 'print' && autoPrintPortalSheet && (
        <PrintSheetPortal
          printDataUrl={autoPrintPortalSheet.dataUrl}
          copies={autoPrintPortalSheet.copies}
          widthIn={autoPrintPortalSheet.widthIn}
          heightIn={autoPrintPortalSheet.heightIn}
        />
      )}
    </div>
  );
}
