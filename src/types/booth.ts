export type PaperSizeId = '2x6' | '4x6' | '6x4' | '5x7' | '7x5' | '8x10' | '4x4';

export type BoothStage = 'templates' | 'capture' | 'print';

export type TemplateFontFamily =
  | 'Bricolage Grotesque'
  | 'Plus Jakarta Sans'
  | 'Playfair Display'
  | 'Cormorant Garamond'
  | 'Oswald'
  | 'JetBrains Mono'
  | 'Pacifico';

export interface TemplateTextLayer {
  id: string;
  text: string;
  x: number; // center % 0-100
  y: number; // center % 0-100
  fontFamily: TemplateFontFamily;
  fontSize: number; // % of template width (e.g. 4 - 16)
  scale: number; // 0.3 - 3.0
  bold: boolean;
  italic: boolean;
  rotation: number; // degrees -180 to 180
  color: string;
  align?: 'left' | 'center' | 'right';
  zIndex: number;
}

export interface TemplateImageLayer {
  id: string;
  name: string;
  dataUrl: string;
  x: number; // center % 0-100
  y: number; // center % 0-100
  width: number; // base width % of template width
  aspectRatio: number; // naturalWidth / naturalHeight
  scale: number; // 0.2 - 3.0
  rotation: number; // degrees -180 to 180
  opacity: number; // 0.1 - 1.0
  zIndex: number;
}

export interface TemplateSlot {
  id: string;
  x: number; // percentage 0-100 from left
  y: number; // percentage 0-100 from top
  width: number; // percentage 0-100
  height: number; // percentage 0-100
  borderRadius: number; // percentage relative to slot min dimension (0-50)
  rotation?: number; // degrees (-15 to 15)
}

export interface TemplateBackdropTransform {
  x: number; // offset X % (-100 to 100)
  y: number; // offset Y % (-100 to 100)
  scale: number; // 0.25 - 4.0
  rotation: number; // degrees -180 to 180
  aspectRatio?: number; // naturalWidth / naturalHeight
}

export interface PhotoTemplate {
  id: string;
  name: string;
  description: string;
  paperSize: PaperSizeId;
  widthIn: number;
  heightIn: number;
  backgroundColor: string;
  textColor: string;
  accentColor: string;
  titleText: string;
  subtitleText: string;
  showDateStamp: boolean;
  slots: TemplateSlot[];
  textLayers?: TemplateTextLayer[];
  imageLayers?: TemplateImageLayer[];
  overlayImageDataUrl?: string;
  backgroundImageDataUrl?: string;
  backgroundTransform?: TemplateBackdropTransform;
  isCustom?: boolean;
  isBundled?: boolean;
  themeStyle: 'classic' | 'darkroom' | 'editorial' | 'minimal' | 'custom';
}

export interface FilterSettings {
  presetId: string;
  brightness: number; // 50 - 150 (default 100)
  contrast: number; // 50 - 150 (default 100)
  saturation: number; // 0 - 200 (default 100)
  warmth: number; // -50 - 50 (default 0)
  fade: number; // 0 - 40 (default 0, lifted blacks)
  grain: number; // 0 - 50 (default 0)
  vignette: number; // 0 - 80 (default 0)
  grayscale: number; // 0 - 100 (default 0)
  sepia: number; // 0 - 100 (default 0)
  softGlow: number; // 0 - 40 (default 0)
}

export interface CapturedPhoto {
  slotId: string;
  dataUrl: string;
  zoom: number; // 1.0 - 2.0
  offsetX: number; // -50 - 50
  offsetY: number; // -50 - 50
}

export interface PrintConfig {
  copies: number;
  doubleStripOn4x6: boolean;
  showCropMarks: boolean;
  paperFinish: 'glossy' | 'matte';
  customCaption: string;
  includeDate: boolean;
}

export interface DetectedPrinter {
  name: string;
  isDefault: boolean;
  status: string;
  source?: 'spooler' | 'local-agent' | 'usb';
  usbId?: string;
}

export interface BoothSettings {
  cameraDeviceId: string;
  countdownSec: number;
  mirrorCamera: boolean;
  shutterSound: boolean;
  autoDownload: boolean;
  autoDownloadFolderName: string;
  autoPrint: boolean;
  printerName: string;
}

export interface SavedExportItem {
  id: string;
  filename: string;
  dataUrl: string;
  createdAt: number;
  savedToFolder: string | null;
  sizeBytes: number;
}

export type SessionTimerPreset = 'off' | '1h' | '2h' | '3h' | 'custom';

export interface SessionTimerState {
  enabled: boolean;
  preset: SessionTimerPreset;
  customMinutes: number;
  totalMinutes: number;
  endsAt: number | null;
  pausedRemainingMs: number | null;
}
