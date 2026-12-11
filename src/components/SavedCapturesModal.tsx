import React, { useState } from 'react';
import { CheckCircle2, Download, FolderCheck, FolderOpen, Trash2, X } from 'lucide-react';
import { SavedExportItem } from '../types/booth';
import {
  dataUrlToBlob,
  DirectoryHandleLike,
  triggerBrowserDownload,
  writeBlobToDirectory,
} from '../utils/folderStorage';

interface SavedCapturesModalProps {
  items: SavedExportItem[];
  directoryHandle: DirectoryHandleLike | null;
  onUpdateItemFolder: (id: string, folderName: string) => void;
  onClearAll: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

export const SavedCapturesModal: React.FC<SavedCapturesModalProps> = ({
  items,
  directoryHandle,
  onUpdateItemFolder,
  onClearAll,
  onOpenSettings,
  onClose,
}) => {
  const [savingFolderIds, setSavingFolderIds] = useState<Record<string, boolean>>({});
  const [statusNote, setStatusNote] = useState<string>('');
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  const handleDownloadSingle = (item: SavedExportItem) => {
    const blob = dataUrlToBlob(item.dataUrl);
    triggerBrowserDownload(blob, item.filename);
    setStatusNote(`Downloaded ${item.filename}`);
  };

  const handleSaveSingleToFolder = async (item: SavedExportItem) => {
    if (!directoryHandle) {
      onOpenSettings();
      return;
    }
    setSavingFolderIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const blob = dataUrlToBlob(item.dataUrl);
      const res = await writeBlobToDirectory(blob, item.filename, directoryHandle);
      if (res.savedToFolder) {
        onUpdateItemFolder(item.id, res.savedToFolder);
        setStatusNote(`Saved ${item.filename} to "${res.savedToFolder}"`);
      } else {
        setStatusNote(res.folderError || 'Could not write to folder');
      }
    } finally {
      setSavingFolderIds((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleSaveAllToFolder = async () => {
    if (!directoryHandle) {
      onOpenSettings();
      return;
    }
    let savedCount = 0;
    for (const item of items) {
      const blob = dataUrlToBlob(item.dataUrl);
      const res = await writeBlobToDirectory(blob, item.filename, directoryHandle);
      if (res.savedToFolder) {
        onUpdateItemFolder(item.id, res.savedToFolder);
        savedCount++;
      }
    }
    setStatusNote(
      savedCount > 0
        ? `Saved ${savedCount} JPEG ${savedCount === 1 ? 'file' : 'files'} to "${directoryHandle.name}"`
        : 'Could not write files to folder — check permission in Settings'
    );
  };

  const formatSize = (bytes: number) => {
    if (!bytes) return '';
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-[#111114] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800 px-4 py-3.5 sm:items-center sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-zinc-100 sm:text-lg">
              Saved Session JPEGs
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              {items.length} auto-saved {items.length === 1 ? 'capture' : 'captures'} ready for download or folder export.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close saved captures"
            className="shrink-0 rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {statusNote && (
          <div className="flex items-center gap-2 border-b border-zinc-800 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300 sm:px-6">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span className="min-w-0 truncate">{statusNote}</span>
          </div>
        )}

        <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5 sm:space-y-3 sm:p-6">
          {items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 bg-[#09090B] p-8 text-center sm:p-10">
              <p className="text-sm font-medium text-zinc-300">No auto-saved captures yet</p>
              <p className="mt-1 text-xs text-zinc-500">
                Completed booth sessions with Auto Save enabled appear here as Snappy001.jpeg, Snappy002.jpeg, and so on.
              </p>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-[#09090B] p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-3.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 sm:h-16 sm:w-16">
                    <img
                      src={item.dataUrl}
                      alt={item.filename}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-sm font-semibold text-zinc-100">
                      {item.filename}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-400">
                      <span className="whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleTimeString()}
                      </span>
                      {item.sizeBytes > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums whitespace-nowrap">
                            {formatSize(item.sizeBytes)}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] leading-snug">
                      {item.savedToFolder ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <FolderCheck className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">Saved to "{item.savedToFolder}"</span>
                        </span>
                      ) : (
                        <span className="text-zinc-400">
                          Ready in gallery · Tap Download to save
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {directoryHandle && !item.savedToFolder && (
                    <button
                      type="button"
                      disabled={Boolean(savingFolderIds[item.id])}
                      onClick={() => handleSaveSingleToFolder(item)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap sm:flex-initial sm:py-1.5"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-rose-400" />
                      <span>Save to Folder</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleDownloadSingle(item)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap sm:flex-initial sm:py-1.5"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-zinc-800 bg-[#0D0D10] px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex flex-wrap items-center gap-2">
            {items.length > 0 &&
              (confirmClearAll ? (
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/35 px-2.5 py-1.5">
                  <span className="text-xs font-medium text-rose-200 whitespace-nowrap">
                    Clear {items.length} {items.length === 1 ? 'capture' : 'captures'}?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      setConfirmClearAll(false);
                      setStatusNote('');
                    }}
                    className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:bg-zinc-800 whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-2 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear History</span>
                </button>
              ))}
            {items.length > 0 && directoryHandle && (
              <button
                type="button"
                onClick={handleSaveAllToFolder}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
              >
                <FolderOpen className="h-3.5 w-3.5 text-rose-400" />
                <span>Save All</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-lg bg-zinc-100 px-5 py-2 text-xs font-semibold text-zinc-950 hover:bg-white whitespace-nowrap"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
