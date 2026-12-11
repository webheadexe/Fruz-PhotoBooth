import { DetectedPrinter } from '../types/booth';

interface UsbDeviceLike {
  vendorId: number;
  productId: number;
  manufacturerName?: string;
  productName?: string;
  serialNumber?: string;
  opened?: boolean;
}

interface UsbManagerLike {
  getDevices(): Promise<UsbDeviceLike[]>;
  requestDevice(options: { filters: Array<{ classCode?: number }> }): Promise<UsbDeviceLike>;
  addEventListener?(type: 'connect' | 'disconnect', listener: () => void): void;
  removeEventListener?(type: 'connect' | 'disconnect', listener: () => void): void;
}

export interface PrinterDetectionResult {
  available: boolean;
  bridgeAvailable: boolean;
  isDesktopApp: boolean;
  defaultPrinter: string | null;
  printers: DetectedPrinter[];
  systemPrintSupported: boolean;
  usbSupported: boolean;
}

export interface PairUsbPrinterResult {
  printer: DetectedPrinter | null;
  cancelled?: boolean;
  blockedByIframe?: boolean;
  error?: string;
}

const LOCAL_PRINT_BRIDGE_URL = 'http://127.0.0.1:47290';

function getNavigatorUsb(): UsbManagerLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { usb?: UsbManagerLike };
  return nav.usb ?? null;
}

export function isWebUsbSupported(): boolean {
  return getNavigatorUsb() !== null;
}

function formatUsbPrinter(device: UsbDeviceLike, index: number): DetectedPrinter {
  const mfg = (device.manufacturerName || '').trim();
  const prod = (device.productName || '').trim();
  const label =
    prod && mfg && !prod.toLowerCase().startsWith(mfg.toLowerCase())
      ? `${mfg} ${prod}`
      : prod || mfg || `USB Printer (${device.vendorId.toString(16)}:${device.productId.toString(16)})`;
  const usbId = `usb:${device.vendorId}:${device.productId}:${device.serialNumber || index}`;

  return {
    name: label,
    isDefault: index === 0,
    status: 'Connected (USB)',
    source: 'usb',
    usbId,
  };
}

export async function getPairedUsbPrinters(): Promise<DetectedPrinter[]> {
  const usb = getNavigatorUsb();
  if (!usb) return [];
  try {
    const devices = await usb.getDevices();
    return devices.map((device, idx) => formatUsbPrinter(device, idx));
  } catch {
    return [];
  }
}

export async function pairUsbPrinter(allowAnyUsbDevice = false): Promise<PairUsbPrinterResult> {
  const usb = getNavigatorUsb();
  if (!usb) {
    return {
      printer: null,
      error: 'USB pairing requires Chrome or Edge over HTTPS.',
    };
  }

  try {
    // Class 0x07 is standard USB Printer class; allowAnyUsbDevice catches vendor-class dye-sub printers
    const device = await usb.requestDevice(
      allowAnyUsbDevice ? { filters: [] } : { filters: [{ classCode: 7 }] }
    );
    return {
      printer: formatUsbPrinter(device, 0),
    };
  } catch (err) {
    if (err instanceof DOMException) {
      if (err.name === 'NotFoundError') {
        return { printer: null, cancelled: true };
      }
      if (err.name === 'SecurityError') {
        return {
          printer: null,
          blockedByIframe: true,
          error: 'Browser preview iframe blocked direct USB access. Open Snappy PhotoBooth in a new tab to pair your USB printer.',
        };
      }
    }
    return {
      printer: null,
      error: err instanceof Error ? err.message : 'Unable to access USB printer.',
    };
  }
}

export function subscribeUsbDeviceChanges(onChange: () => void): () => void {
  const usb = getNavigatorUsb();
  if (!usb?.addEventListener || !usb?.removeEventListener) {
    return () => undefined;
  }
  usb.addEventListener('connect', onChange);
  usb.addEventListener('disconnect', onChange);
  return () => {
    usb.removeEventListener?.('connect', onChange);
    usb.removeEventListener?.('disconnect', onChange);
  };
}

async function fetchServerSpoolerStatus(): Promise<{
  defaultPrinter: string | null;
  printers: DetectedPrinter[];
  desktop: boolean;
}> {
  try {
    const res = await fetch('/api/print/status', { cache: 'no-store' });
    if (!res.ok) return { defaultPrinter: null, printers: [], desktop: false };
    const data = (await res.json()) as {
      defaultPrinter?: string | null;
      printers?: DetectedPrinter[];
      desktop?: boolean;
    };
    const printers = (Array.isArray(data?.printers) ? data.printers : []).map((p) => ({
      ...p,
      source: 'spooler' as const,
    }));
    return {
      defaultPrinter: data?.defaultPrinter || null,
      printers,
      desktop: Boolean(data?.desktop),
    };
  } catch {
    return { defaultPrinter: null, printers: [], desktop: false };
  }
}

async function fetchLocalAgentStatus(): Promise<{
  defaultPrinter: string | null;
  printers: DetectedPrinter[];
}> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 450);
  try {
    const res = await fetch(`${LOCAL_PRINT_BRIDGE_URL}/status`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return { defaultPrinter: null, printers: [] };
    const data = (await res.json()) as {
      defaultPrinter?: string | null;
      printers?: DetectedPrinter[];
    };
    const printers = (Array.isArray(data?.printers) ? data.printers : []).map((p) => ({
      ...p,
      source: 'local-agent' as const,
    }));
    return {
      defaultPrinter: data?.defaultPrinter || null,
      printers,
    };
  } catch {
    return { defaultPrinter: null, printers: [] };
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function detectPrinters(): Promise<PrinterDetectionResult> {
  const systemPrintSupported =
    typeof window !== 'undefined' && typeof window.print === 'function';
  const usbSupported = isWebUsbSupported();

  const [serverRes, localRes, usbPrinters] = await Promise.all([
    fetchServerSpoolerStatus(),
    fetchLocalAgentStatus(),
    getPairedUsbPrinters(),
  ]);

  // Merge without duplicates (priority: local-agent -> server spooler -> paired USB)
  const seen = new Set<string>();
  const printers: DetectedPrinter[] = [];

  for (const list of [localRes.printers, serverRes.printers, usbPrinters]) {
    for (const p of list) {
      const key = p.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        printers.push(p);
      }
    }
  }

  const defaultPrinter =
    localRes.defaultPrinter ||
    serverRes.defaultPrinter ||
    printers.find((p) => p.isDefault)?.name ||
    printers[0]?.name ||
    null;

  const bridgeAvailable = printers.some(
    (p) => p.source === 'local-agent' || p.source === 'spooler'
  );
  const isDesktopApp =
    serverRes.desktop ||
    (typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron'));

  return {
    available: printers.length > 0,
    bridgeAvailable,
    isDesktopApp,
    defaultPrinter,
    printers,
    systemPrintSupported,
    usbSupported,
  };
}

export function isSpoolerCapablePrinter(
  result: PrinterDetectionResult,
  selectedPrinterName: string
): boolean {
  if (!result.available || selectedPrinterName === '__browser__') return false;
  const target = selectedPrinterName
    ? result.printers.find((p) => p.name === selectedPrinterName)
    : result.printers.find((p) => p.name === result.defaultPrinter) || result.printers[0];

  return Boolean(target && (target.source === 'spooler' || target.source === 'local-agent'));
}

export async function sendDirectPrintJob(params: {
  dataUrl: string;
  copies: number;
  printerName?: string;
  source?: 'spooler' | 'local-agent' | 'usb';
}): Promise<boolean> {
  const endpoint =
    params.source === 'local-agent' ? `${LOCAL_PRINT_BRIDGE_URL}/print` : '/api/print';
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataUrl: params.dataUrl,
        copies: params.copies,
        printerName: params.printerName,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
