import { SavedExportItem } from '../types/booth';

export interface DirectoryHandleLike {
  name: string;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
    getFile?: () => Promise<File>;
  }>;
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export interface FolderPickResult {
  handle: DirectoryHandleLike | null;
  folderName: string;
  fallbackNotice?: string;
  blockedByIframe?: boolean;
}

const DB_NAME = 'silverroom_storage_db';
const DB_VERSION = 1;
const STORE_HANDLES = 'handles';
const STORE_EXPORTS = 'exports';
const HANDLE_KEY = 'export_directory';
const MAX_SAVED_EXPORTS = 20;

export function isEmbeddedIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isFileSystemAccessSupported(): boolean {
  const win = window as unknown as {
    showDirectoryPicker?: unknown;
  };
  return typeof win.showDirectoryPicker === 'function';
}

function openBoothDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_HANDLES)) {
        db.createObjectStore(STORE_HANDLES);
      }
      if (!db.objectStoreNames.contains(STORE_EXPORTS)) {
        db.createObjectStore(STORE_EXPORTS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open storage DB'));
  });
}

export async function saveDirectoryHandleToDb(handle: DirectoryHandleLike | null): Promise<void> {
  try {
    const db = await openBoothDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_HANDLES, 'readwrite');
      const store = tx.objectStore(STORE_HANDLES);
      if (handle) {
        store.put(handle, HANDLE_KEY);
      } else {
        store.delete(HANDLE_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Gracefully ignore if browser blocks IndexedDB structured cloning for handles
  }
}

export async function loadDirectoryHandleFromDb(): Promise<DirectoryHandleLike | null> {
  try {
    const db = await openBoothDb();
    const handle = await new Promise<DirectoryHandleLike | null>((resolve, reject) => {
      const tx = db.transaction(STORE_HANDLES, 'readonly');
      const store = tx.objectStore(STORE_HANDLES);
      const req = store.get(HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as DirectoryHandleLike) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function saveExportToDb(item: SavedExportItem): Promise<void> {
  try {
    const db = await openBoothDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_EXPORTS, 'readwrite');
      const store = tx.objectStore(STORE_EXPORTS);
      store.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadExportsFromDb(): Promise<SavedExportItem[]> {
  try {
    const db = await openBoothDb();
    const items = await new Promise<SavedExportItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_EXPORTS, 'readonly');
      const store = tx.objectStore(STORE_EXPORTS);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as SavedExportItem[]) : [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list.slice(0, MAX_SAVED_EXPORTS));
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items;
  } catch {
    return [];
  }
}

export async function clearExportsFromDb(): Promise<void> {
  try {
    const db = await openBoothDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_EXPORTS, 'readwrite');
      tx.objectStore(STORE_EXPORTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

/**
 * Verifies or requests read/write access on an existing DirectoryHandle while a user click gesture is active.
 */
export async function ensureDirectoryWritePermission(
  dirHandle: DirectoryHandleLike | null
): Promise<boolean> {
  if (!dirHandle) return false;
  try {
    if (dirHandle.queryPermission) {
      const state = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (state === 'granted') return true;
      if (dirHandle.requestPermission) {
        const reqState = await dirHandle.requestPermission({ mode: 'readwrite' });
        return reqState === 'granted';
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Prompts the user to browse and select a local folder using the File System Access API.
 * Gracefully handles browsers or cross-origin iframes where directory picking is restricted.
 */
export async function pickDownloadDirectory(): Promise<FolderPickResult> {
  const win = window as unknown as {
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<DirectoryHandleLike>;
  };

  if (typeof win.showDirectoryPicker !== 'function') {
    return {
      handle: null,
      folderName: '',
      fallbackNotice:
        'Direct folder selection requires Chrome or Edge on desktop. Captures will auto-download to your Downloads folder and save in the Saved Captures gallery.',
    };
  }

  try {
    const handle = await win.showDirectoryPicker({ mode: 'readwrite', id: 'snappy-photobooth-output' });
    return {
      handle,
      folderName: handle.name,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { handle: null, folderName: '' };
    }
    const inIframe = isEmbeddedIframe();
    return {
      handle: null,
      folderName: '',
      blockedByIframe: inIframe,
      fallbackNotice: inIframe
        ? 'Browser security blocks direct local folder picking inside an embedded preview frame. Open Snappy PhotoBooth in a new tab to pick a local folder, or use Auto Download + Saved Captures here.'
        : 'Could not access the selected folder. Captures will auto-download and remain available in Saved Captures.',
    };
  }
}

export function formatSequentialFilename(sequenceNumber: number, appPrefix = 'Snappy'): string {
  const padded = String(Math.max(1, sequenceNumber)).padStart(3, '0');
  return `${appPrefix}${padded}.jpeg`;
}

export async function findNextAvailableSequence(
  startSeq: number,
  dirHandle: DirectoryHandleLike | null,
  appPrefix = 'Snappy'
): Promise<number> {
  if (!dirHandle) return startSeq;
  let candidate = Math.max(1, startSeq);

  for (let attempt = 0; attempt < 200; attempt++) {
    const filename = formatSequentialFilename(candidate, appPrefix);
    try {
      await dirHandle.getFileHandle(filename, { create: false });
      candidate++;
    } catch {
      return candidate;
    }
  }
  return candidate;
}

export function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.94): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode JPEG blob'));
      },
      'image/jpeg',
      quality
    );
  });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read JPEG data URL'));
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read JPEG data URL'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = /data:(.*?);base64/.exec(header || '');
  const mime = mimeMatch?.[1] || 'image/jpeg';
  const binary = atob(base64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function triggerBrowserDownload(blobOrDataUrl: Blob | string, filename: string): boolean {
  try {
    const isBlob = typeof blobOrDataUrl !== 'string';
    const url = isBlob ? URL.createObjectURL(blobOrDataUrl) : blobOrDataUrl;
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (isBlob) {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    return true;
  } catch {
    return false;
  }
}

export async function writeBlobToDirectory(
  blob: Blob,
  filename: string,
  dirHandle: DirectoryHandleLike | null
): Promise<{ savedToFolder: string | null; folderError?: string }> {
  if (!dirHandle) {
    return { savedToFolder: null };
  }

  try {
    if (dirHandle.queryPermission) {
      const perm = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && dirHandle.requestPermission) {
        const req = await dirHandle.requestPermission({ mode: 'readwrite' });
        if (req !== 'granted') {
          return {
            savedToFolder: null,
            folderError: 'Folder write permission was not granted.',
          };
        }
      } else if (perm !== 'granted') {
        return {
          savedToFolder: null,
          folderError: 'Folder write permission is required.',
        };
      }
    }

    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();

    if (fileHandle.getFile) {
      const written = await fileHandle.getFile();
      if (written.size === 0) {
        return {
          savedToFolder: null,
          folderError: 'Written file appears empty.',
        };
      }
    }

    return { savedToFolder: dirHandle.name };
  } catch (err) {
    return {
      savedToFolder: null,
      folderError: err instanceof Error ? err.message : 'Unable to write directly to selected folder.',
    };
  }
}

export interface SaveExportResult {
  savedToFolder: string | null;
  folderError?: string;
  downloaded: boolean;
  userActivationActive: boolean;
}

/**
 * Automatically saves the JPEG silently to the chosen folder location when granted,
 * or falls back to browser auto-download when no local folder handle is active.
 */
export async function saveJpegToFolderAndDownload(
  blob: Blob,
  filename: string,
  dirHandle: DirectoryHandleLike | null
): Promise<SaveExportResult> {
  const navWithActivation = navigator as Navigator & {
    userActivation?: { isActive?: boolean };
  };
  const userActivationActive = Boolean(navWithActivation.userActivation?.isActive);

  const folderRes = await writeBlobToDirectory(blob, filename, dirHandle);

  // When already written silently to the user's chosen local folder, do not also
  // trigger <a download> so browsers with "Ask where to save" enabled won't pop up a Save As dialog.
  const downloaded = folderRes.savedToFolder ? false : triggerBrowserDownload(blob, filename);

  return {
    savedToFolder: folderRes.savedToFolder,
    folderError: folderRes.folderError,
    downloaded,
    userActivationActive,
  };
}
