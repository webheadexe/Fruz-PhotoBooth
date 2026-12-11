import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  FolderArchive,
  PackagePlus,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { SAMPLE_PORTRAITS } from '../data/presets';
import { CapturedPhoto, PhotoTemplate } from '../types/booth';
import {
  downloadTemplatePresetFile,
  parseImportedPresetFile,
} from '../utils/templateStorage';
import { CustomTemplateBuilder } from './CustomTemplateBuilder';
import { TemplatePreviewPaper } from './TemplatePreviewPaper';

interface TemplateSelectorProps {
  templates: PhotoTemplate[];
  selectedTemplateId: string;
  editedTemplateIds?: string[];
  sessionPhotos: Record<string, CapturedPhoto>;
  isLocked?: boolean;
  onSelectTemplate: (template: PhotoTemplate) => void;
  onSaveCustomTemplate: (
    template: PhotoTemplate,
    mappedTestPhotos?: Record<string, CapturedPhoto>
  ) => void;
  onImportPresetTemplates: (templates: PhotoTemplate[]) => void;
  onBundlePreset: (template: PhotoTemplate) => Promise<{ ok: boolean; message: string }>;
  onDeleteCustomTemplate: (templateId: string) => void;
  onProceedToCapture: () => void;
}

interface ContextMenuState {
  template: PhotoTemplate;
  x: number;
  y: number;
}

export const TemplateSelector: React.FC<TemplateSelectorProps> = ({
  templates,
  selectedTemplateId,
  editedTemplateIds = [],
  sessionPhotos,
  isLocked = false,
  onSelectTemplate,
  onSaveCustomTemplate,
  onImportPresetTemplates,
  onBundlePreset,
  onDeleteCustomTemplate,
  onProceedToCapture,
}) => {
  const [builderState, setBuilderState] = useState<{
    template?: PhotoTemplate;
    overlayDataUrl?: string;
    overlayName?: string;
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [isBundling, setIsBundling] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<{
    text: string;
    tone: 'success' | 'error';
  } | null>(null);

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );

  const longPressTimerRef = useRef<number | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);
  const lastLongPressAtRef = useRef<number>(0);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!statusNotice) return;
    const id = window.setTimeout(() => setStatusNotice(null), 3500);
    return () => window.clearTimeout(id);
  }, [statusNotice]);

  useEffect(() => {
    if (!contextMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setConfirmDelete(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [contextMenu]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  };

  const openContextMenuAt = (template: PhotoTemplate, clientX: number, clientY: number) => {
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 768;
    const menuW = 252;
    const menuH = 260;
    const clampedX = Math.max(12, Math.min(clientX, winW - menuW - 12));
    const clampedY = Math.max(12, Math.min(clientY, winH - menuH - 12));

    setConfirmDelete(false);
    setContextMenu({ template, x: clampedX, y: clampedY });
  };

  const openBuilderWithPngFile = (file: File) => {
    const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBuilderState({
          overlayDataUrl: reader.result,
          overlayName: cleanName || 'Custom PNG Template',
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDirectPngInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) openBuilderWithPngFile(file);
    e.target.value = '';
  };

  const handleImportPresetInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const imported = await parseImportedPresetFile(file);
      onImportPresetTemplates(imported);
      setStatusNotice({
        text: `Imported ${imported.length} ${imported.length === 1 ? 'template' : 'templates'}.`,
        tone: 'success',
      });
    } catch (err) {
      setStatusNotice({
        text: err instanceof Error ? err.message : 'Invalid preset file.',
        tone: 'error',
      });
    }
  };

  const paperMaxW =
    viewportWidth < 640
      ? Math.max(115, Math.floor((viewportWidth - 68) / 2))
      : viewportWidth < 1024
      ? 240
      : 320;
  const paperMaxH = viewportWidth < 640 ? Math.round(paperMaxW * 1.35) : 280;

  const canModifyActiveMenuTemplate = contextMenu
    ? Boolean(
        contextMenu.template.isCustom ||
          contextMenu.template.isBundled ||
          editedTemplateIds.includes(contextMenu.template.id)
      )
    : false;
  const isEditedDefaultInMenu = contextMenu
    ? !contextMenu.template.isCustom &&
      (editedTemplateIds.includes(contextMenu.template.id) ||
        Boolean(contextMenu.template.isBundled))
    : false;

  return (
    <section className="relative flex h-full w-full flex-col overflow-hidden bg-[#07060a]">
      {/* Warm playful studio radial ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_28%_24%,rgba(244,63,94,0.14),transparent_52%),radial-gradient(circle_at_75%_72%,rgba(251,191,36,0.09),transparent_50%)]"
      />

      {/* Full-Viewport 2-Column Template Grid */}
      <div className="relative flex-1 overflow-y-auto px-3 pt-4 pb-16 sm:px-6 sm:pt-6">
        <div className="mx-auto grid w-full max-w-4xl grid-cols-2 gap-3.5 sm:gap-5">
          {templates.map((template, idx) => {
            const isSelected = template.id === selectedTemplateId;
            const tiltHoverClass =
              idx % 2 === 0
                ? 'hover:-translate-y-1 hover:-rotate-1'
                : 'hover:-translate-y-1 hover:rotate-1';

            const handleStartTemplate = () => {
              if (
                longPressTriggeredRef.current ||
                Date.now() - lastLongPressAtRef.current < 400
              ) {
                longPressTriggeredRef.current = false;
                return;
              }
              onSelectTemplate(template);
              onProceedToCapture();
            };

            return (
              <div
                key={template.id}
                onClick={handleStartTemplate}
                onContextMenu={(e) => {
                  e.preventDefault();
                  clearLongPressTimer();
                  openContextMenuAt(template, e.clientX, e.clientY);
                }}
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                  clearLongPressTimer();
                  longPressTriggeredRef.current = false;
                  const startX = e.clientX;
                  const startY = e.clientY;
                  pressOriginRef.current = { x: startX, y: startY };

                  longPressTimerRef.current = window.setTimeout(() => {
                    longPressTriggeredRef.current = true;
                    lastLongPressAtRef.current = Date.now();
                    if (typeof navigator !== 'undefined' && navigator.vibrate) {
                      navigator.vibrate(14);
                    }
                    openContextMenuAt(template, startX, startY);
                    clearLongPressTimer();
                  }, 480);
                }}
                onPointerMove={(e) => {
                  if (!pressOriginRef.current) return;
                  const dist = Math.hypot(
                    e.clientX - pressOriginRef.current.x,
                    e.clientY - pressOriginRef.current.y
                  );
                  if (dist > 10) {
                    clearLongPressTimer();
                  }
                }}
                onPointerUp={() => clearLongPressTimer()}
                onPointerCancel={() => clearLongPressTimer()}
                role="button"
                tabIndex={0}
                aria-label={template.name}
                aria-pressed={isSelected}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectTemplate(template);
                    onProceedToCapture();
                  }
                }}
                style={{
                  minHeight: `${paperMaxH + 24}px`,
                  WebkitTouchCallout: 'none',
                }}
                className={`group snappy-spring relative flex cursor-pointer select-none items-center justify-center overflow-hidden rounded-3xl border bg-black/50 p-2.5 backdrop-blur-md active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 sm:p-4 ${tiltHoverClass} ${
                  isSelected
                    ? 'border-rose-500/85 shadow-[0_18px_50px_rgba(225,29,72,0.22)]'
                    : 'border-white/12 hover:border-rose-400/55 hover:shadow-[0_20px_48px_rgba(0,0,0,0.65)]'
                }`}
              >
                {/* True-proportion paper preview stage */}
                <div className="snappy-spring group-hover:scale-[1.03]">
                  <TemplatePreviewPaper
                    template={template}
                    maxHeightPx={paperMaxH}
                    maxWidthPx={paperMaxW}
                    sampleImages={SAMPLE_PORTRAITS}
                  />
                </div>
              </div>
            );
          })}

          {/* Create Custom Layout Card */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setBuilderState({})}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setBuilderState({});
              }
            }}
            aria-label="Create Custom PNG Template"
            style={{ minHeight: `${paperMaxH + 24}px` }}
            className="group snappy-spring flex h-full w-full cursor-pointer flex-col items-center justify-center rounded-3xl border border-dashed border-white/25 bg-zinc-950/60 p-4 text-center backdrop-blur-md hover:-translate-y-1 hover:rotate-1 hover:border-rose-400/80 hover:bg-zinc-900/75 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
          >
            <div className="snappy-spring flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/35 bg-gradient-to-br from-rose-500/25 to-amber-500/15 text-rose-300 shadow-inner group-hover:rotate-12 group-hover:scale-110">
              <Plus className="h-5 w-5" />
            </div>
            <h3 className="mt-3 font-display text-sm font-bold text-zinc-100 sm:text-base">
              Custom PNG Template
            </h3>
            <p className="mt-1 max-w-[190px] text-[11px] text-zinc-400 sm:text-xs">
              Upload overlay &amp; auto-map cutouts
            </p>
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
              <label
                onClick={(e) => e.stopPropagation()}
                className="snappy-spring inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/15 px-3.5 py-1.5 text-xs font-semibold text-rose-100 hover:border-rose-400/70 hover:bg-rose-500/25 active:scale-95 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5 text-rose-300" />
                <span>Upload PNG</span>
                <input
                  type="file"
                  accept="image/png,image/svg+xml,image/webp"
                  onChange={handleDirectPngInput}
                  className="hidden"
                />
              </label>

              <label
                onClick={(e) => e.stopPropagation()}
                className="snappy-spring inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-zinc-900/85 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/30 hover:bg-zinc-800 active:scale-95 whitespace-nowrap"
              >
                <FolderArchive className="h-3.5 w-3.5 text-amber-300" />
                <span>Import Preset</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleImportPresetInput}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Non-blocking status toast for bundle/export/import feedback */}
      {statusNotice && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 bottom-16 z-40 flex justify-center px-4"
        >
          <div
            className={`animate-snappy-pop inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl ${
              statusNotice.tone === 'error'
                ? 'border-rose-500/40 bg-rose-950/85 text-rose-200'
                : 'border-white/15 bg-zinc-900/90 text-zinc-100'
            }`}
          >
            {statusNotice.tone === 'success' && (
              <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            )}
            <span>{statusNotice.text}</span>
          </div>
        </div>
      )}

      {/* Long-Press / Right-Click Template Context Menu */}
      {contextMenu && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]"
          onClick={() => {
            setContextMenu(null);
            setConfirmDelete(false);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setContextMenu(null);
            setConfirmDelete(false);
          }}
        >
          <div
            role="menu"
            aria-label={`Actions for ${contextMenu.template.name}`}
            onClick={(e) => e.stopPropagation()}
            style={{
              left: `${contextMenu.x}px`,
              top: `${contextMenu.y}px`,
            }}
            className="animate-snappy-pop fixed w-[256px] rounded-2xl border border-white/15 bg-[#121117]/95 p-1.5 shadow-2xl backdrop-blur-xl"
          >
            <div className="border-b border-zinc-800/90 px-3 py-2">
              <div className="truncate font-display text-xs font-semibold text-zinc-100">
                {contextMenu.template.name}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                {contextMenu.template.widthIn}×{contextMenu.template.heightIn} in ·{' '}
                {contextMenu.template.slots.length}{' '}
                {contextMenu.template.slots.length === 1 ? 'cut' : 'cuts'}
                {contextMenu.template.isBundled
                  ? ' · Built-in'
                  : contextMenu.template.isCustom
                  ? ' · Saved'
                  : ''}
              </div>
            </div>

            <div className="space-y-0.5 pt-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.template;
                  setContextMenu(null);
                  setConfirmDelete(false);
                  setBuilderState({ template: target });
                }}
                className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800/80 whitespace-nowrap"
              >
                <Edit3 className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                <span>Edit Layout</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={isBundling}
                onClick={async () => {
                  const target = contextMenu.template;
                  setIsBundling(true);
                  const res = await onBundlePreset(target);
                  setIsBundling(false);
                  setContextMenu(null);
                  setConfirmDelete(false);
                  setStatusNotice({
                    text: res.message,
                    tone: res.ok ? 'success' : 'error',
                  });
                }}
                className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800/80 disabled:opacity-50 whitespace-nowrap"
              >
                <PackagePlus className="h-3.5 w-3.5 text-zinc-300 shrink-0" />
                <span>
                  {isBundling
                    ? 'Saving Preset...'
                    : contextMenu.template.isBundled
                    ? 'Update Built-in Preset'
                    : 'Save as Built-in Preset'}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  const target = contextMenu.template;
                  setContextMenu(null);
                  setConfirmDelete(false);
                  await downloadTemplatePresetFile(target);
                  setStatusNotice({
                    text: `Exported "${target.name}" preset file.`,
                    tone: 'success',
                  });
                }}
                className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800/80 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-zinc-300 shrink-0" />
                <span>Export Preset (.json)</span>
              </button>

              {canModifyActiveMenuTemplate && (
                <>
                  <div className="my-1 border-t border-zinc-800/90" />
                  {confirmDelete ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-rose-950/35 px-2.5 py-2">
                      <span className="text-[11px] font-medium text-rose-200 whitespace-nowrap">
                        {isEditedDefaultInMenu ? 'Reset layout?' : 'Delete template?'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const targetId = contextMenu.template.id;
                            const targetName = contextMenu.template.name;
                            onDeleteCustomTemplate(targetId);
                            setContextMenu(null);
                            setConfirmDelete(false);
                            setStatusNotice({
                              text: isEditedDefaultInMenu
                                ? `Reset "${targetName}" to default.`
                                : `Deleted "${targetName}".`,
                              tone: 'success',
                            });
                          }}
                          className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setConfirmDelete(true)}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-rose-400 transition-colors hover:bg-rose-950/40 whitespace-nowrap"
                    >
                      {isEditedDefaultInMenu ? (
                        <>
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                          <span>Reset to Default</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Delete Template</span>
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Live PNG Template Mapper Modal */}
      {builderState && (
        <CustomTemplateBuilder
          initialTemplate={builderState.template}
          initialOverlayDataUrl={builderState.overlayDataUrl}
          initialOverlayName={builderState.overlayName}
          sessionPhotos={sessionPhotos}
          isLocked={isLocked}
          onSave={(saved, mappedTestPhotos) => {
            onSaveCustomTemplate(saved, mappedTestPhotos);
            setBuilderState(null);
            setStatusNotice({
              text: `Saved "${saved.name}".`,
              tone: 'success',
            });
          }}
          onCancel={() => setBuilderState(null)}
        />
      )}
    </section>
  );
};
