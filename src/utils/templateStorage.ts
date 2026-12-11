import { PhotoTemplate } from '../types/booth';

const TEMPLATE_DB_NAME = 'silverroom_templates_db';
const TEMPLATE_DB_VERSION = 1;
const STORE_TEMPLATES = 'templates';
export const LEGACY_TEMPLATES_LS_KEY = 'silverroom_custom_templates_v1';
export const SELECTED_TEMPLATE_LS_KEY = 'silverroom_selected_template_v1';

interface StoredTemplateRecord {
  id: string;
  order: number;
  updatedAt: number;
  template: PhotoTemplate;
}

function openTemplateDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(TEMPLATE_DB_NAME, TEMPLATE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_TEMPLATES)) {
        db.createObjectStore(STORE_TEMPLATES, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open template DB'));
  });
}

export async function loadCustomTemplatesFromDb(): Promise<PhotoTemplate[]> {
  try {
    const db = await openTemplateDb();
    const records = await new Promise<StoredTemplateRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_TEMPLATES, 'readonly');
      const store = tx.objectStore(STORE_TEMPLATES);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as StoredTemplateRecord[]) : [];
        list.sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return records.map((r) => r.template);
  } catch {
    return [];
  }
}

export async function saveAllCustomTemplatesToDb(templates: PhotoTemplate[]): Promise<void> {
  try {
    const db = await openTemplateDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TEMPLATES, 'readwrite');
      const store = tx.objectStore(STORE_TEMPLATES);
      store.clear();
      const now = Date.now();
      templates.forEach((template, idx) => {
        const record: StoredTemplateRecord = {
          id: template.id,
          order: idx,
          updatedAt: now,
          template,
        };
        store.put(record);
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage write errors
  }
}

export async function migrateLegacyLocalStorageTemplates(): Promise<PhotoTemplate[]> {
  let legacyList: PhotoTemplate[] = [];
  try {
    const raw = localStorage.getItem(LEGACY_TEMPLATES_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        legacyList = parsed as PhotoTemplate[];
      }
    }
  } catch {
    legacyList = [];
  }

  const dbTemplates = await loadCustomTemplatesFromDb();

  if (legacyList.length === 0) {
    return dbTemplates;
  }

  // Merge any legacy localStorage items not yet in IndexedDB
  const existingIds = new Set(dbTemplates.map((t) => t.id));
  const missingFromDb = legacyList.filter((t) => t && t.id && !existingIds.has(t.id));
  const merged = missingFromDb.length > 0 ? [...missingFromDb, ...dbTemplates] : dbTemplates;

  if (missingFromDb.length > 0) {
    await saveAllCustomTemplatesToDb(merged);
  }

  // Free up the 5MB localStorage quota once safely stored in IndexedDB
  try {
    localStorage.removeItem(LEGACY_TEMPLATES_LS_KEY);
  } catch {
    // Ignore
  }

  return merged;
}

export function loadSavedSelectedTemplateId(): string | null {
  try {
    const id = localStorage.getItem(SELECTED_TEMPLATE_LS_KEY);
    return id && id.trim() ? id : null;
  } catch {
    return null;
  }
}

export function saveSelectedTemplateId(templateId: string): void {
  try {
    localStorage.setItem(SELECTED_TEMPLATE_LS_KEY, templateId);
  } catch {
    // Ignore storage errors
  }
}

export async function fetchBundledPresets(): Promise<PhotoTemplate[]> {
  try {
    const res = await fetch('/presets/manifest.json', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as { templates?: unknown };
    if (data && Array.isArray(data.templates)) {
      return (data.templates as PhotoTemplate[]).map((t) => ({
        ...t,
        isBundled: true,
      }));
    }
    return [];
  } catch {
    return [];
  }
}

export async function savePresetToBundle(
  template: PhotoTemplate
): Promise<{ ok: boolean; template?: PhotoTemplate; error?: string }> {
  try {
    const res = await fetch('/api/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        error: errBody.error || 'Server preset bundler unavailable in this environment.',
      };
    }
    const data = (await res.json()) as { ok?: boolean; template?: PhotoTemplate };
    if (data?.ok && data.template) {
      return { ok: true, template: data.template };
    }
    return { ok: false, error: 'Unexpected response from preset bundler.' };
  } catch {
    return {
      ok: false,
      error: 'Preset saved locally; built-in server bundle is unavailable offline.',
    };
  }
}

export async function deletePresetFromBundle(templateId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/presets/${encodeURIComponent(templateId)}`, {
      method: 'DELETE',
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function urlToDataUrl(url: string): Promise<string> {
  if (!url || url.startsWith('data:')) return url;
  try {
    const response = await fetch(url);
    if (!response.ok) return url;
    const blob = await response.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : url);
      reader.onerror = () => resolve(url);
      reader.readAsDataURL(blob);
    });
  } catch {
    return url;
  }
}

export async function serializeTemplateForExport(
  template: PhotoTemplate
): Promise<PhotoTemplate> {
  const [overlayImageDataUrl, backgroundImageDataUrl, imageLayers] = await Promise.all([
    template.overlayImageDataUrl ? urlToDataUrl(template.overlayImageDataUrl) : Promise.resolve(undefined),
    template.backgroundImageDataUrl ? urlToDataUrl(template.backgroundImageDataUrl) : Promise.resolve(undefined),
    template.imageLayers && template.imageLayers.length > 0
      ? Promise.all(
          template.imageLayers.map(async (layer) => ({
            ...layer,
            dataUrl: await urlToDataUrl(layer.dataUrl),
          }))
        )
      : Promise.resolve(template.imageLayers),
  ]);

  return {
    ...template,
    overlayImageDataUrl,
    backgroundImageDataUrl,
    imageLayers,
  };
}

export async function downloadTemplatePresetFile(template: PhotoTemplate): Promise<void> {
  const portable = await serializeTemplateForExport(template);
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    template: portable,
  };
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const slug =
    template.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'template';

  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}.snappy-preset.json`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function isValidTemplateCandidate(val: unknown): val is PhotoTemplate {
  if (!val || typeof val !== 'object') return false;
  const t = val as Partial<PhotoTemplate>;
  return (
    typeof t.name === 'string' &&
    typeof t.widthIn === 'number' &&
    typeof t.heightIn === 'number' &&
    Array.isArray(t.slots) &&
    t.slots.length > 0
  );
}

export async function parseImportedPresetFile(file: File): Promise<PhotoTemplate[]> {
  const text = await file.text();
  const parsed = JSON.parse(text) as {
    template?: unknown;
    templates?: unknown;
  } & Partial<PhotoTemplate>;

  const rawList: unknown[] = Array.isArray(parsed?.templates)
    ? parsed.templates
    : parsed?.template
    ? [parsed.template]
    : [parsed];

  const now = Date.now();
  const valid: PhotoTemplate[] = [];

  rawList.forEach((item, idx) => {
    if (!isValidTemplateCandidate(item)) return;
    valid.push({
      ...item,
      id: typeof item.id === 'string' && item.id.trim() ? item.id : `imported-${now}-${idx}`,
      isCustom: true,
      isBundled: false,
    });
  });

  if (valid.length === 0) {
    throw new Error('No valid Snappy PhotoBooth template found in that JSON file.');
  }

  return valid;
}
