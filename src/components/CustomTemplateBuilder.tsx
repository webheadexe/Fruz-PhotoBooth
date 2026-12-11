import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDown,
  ArrowUp,
  Bold,
  Camera,
  Check,
  Image as ImageIcon,
  Italic,
  Layers,
  LayoutGrid,
  Move,
  Palette,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { PAPER_DIMENSIONS, SAMPLE_PORTRAITS, TEMPLATE_FONT_OPTIONS } from '../data/presets';
import {
  CapturedPhoto,
  PaperSizeId,
  PhotoTemplate,
  TemplateBackdropTransform,
  TemplateFontFamily,
  TemplateImageLayer,
  TemplateSlot,
  TemplateTextLayer,
} from '../types/booth';
import {
  analyzeUploadedPngTemplate,
  getBackdropImageStyle,
  loadImage,
} from '../utils/canvasProcessor';

interface CustomTemplateBuilderProps {
  initialTemplate?: PhotoTemplate;
  initialOverlayDataUrl?: string;
  initialOverlayName?: string;
  sessionPhotos?: Record<string, CapturedPhoto>;
  isLocked?: boolean;
  onSave: (template: PhotoTemplate, mappedTestPhotos?: Record<string, CapturedPhoto>) => void;
  onCancel: () => void;
}

type EditorTab = 'layout' | 'text' | 'images' | 'background';
type LivePreviewSource = 'photos' | 'camera' | 'wireframe';

type ActiveSelection =
  | { kind: 'slot'; id: string }
  | { kind: 'text'; id: string }
  | { kind: 'image'; id: string }
  | { kind: 'backdrop' }
  | null;

type DragSession =
  | {
      kind: 'slot-move' | 'slot-resize';
      id: string;
      startX: number;
      startY: number;
      orig: TemplateSlot;
    }
  | {
      kind: 'text-move';
      id: string;
      startX: number;
      startY: number;
      origX: number;
      origY: number;
    }
  | {
      kind: 'image-move' | 'image-scale';
      id: string;
      startX: number;
      startY: number;
      origX: number;
      origY: number;
      origScale: number;
    }
  | {
      kind: 'backdrop-move';
      startX: number;
      startY: number;
      origX: number;
      origY: number;
    };

const BACKGROUND_SWATCHES = [
  { color: '#FAF9F6', label: 'Warm Paper' },
  { color: '#FFFFFF', label: 'Pure White' },
  { color: '#111114', label: 'Obsidian' },
  { color: '#09090B', label: 'Jet Black' },
  { color: '#F4EFE6', label: 'Cream Linen' },
  { color: '#FFE4E6', label: 'Soft Rose' },
  { color: '#E0F2FE', label: 'Studio Blue' },
  { color: '#FEF3C7', label: 'Champagne' },
];

const TEXT_SWATCHES = [
  '#18181B',
  '#FFFFFF',
  '#E11D48',
  '#D97706',
  '#1E293B',
  '#F4F4F5',
];

function getInitialTextLayers(initialTemplate?: PhotoTemplate): TemplateTextLayer[] {
  if (!initialTemplate) return [];
  if (initialTemplate.textLayers !== undefined) {
    return initialTemplate.textLayers.map((t) => ({ ...t }));
  }
  const seeded: TemplateTextLayer[] = [];
  if (!initialTemplate.overlayImageDataUrl && initialTemplate.titleText) {
    const isStrip = initialTemplate.paperSize === '2x6';
    seeded.push({
      id: `txt-init-1-${Date.now()}`,
      text: initialTemplate.titleText,
      x: 50,
      y: isStrip ? 93.2 : 91.5,
      fontFamily: 'Bricolage Grotesque',
      fontSize: isStrip ? 6.2 : 3.8,
      scale: 1,
      bold: true,
      italic: false,
      rotation: 0,
      color: initialTemplate.textColor || '#18181B',
      align: 'center',
      zIndex: 30,
    });
  }
  if (!initialTemplate.overlayImageDataUrl && initialTemplate.subtitleText) {
    const isStrip = initialTemplate.paperSize === '2x6';
    seeded.push({
      id: `txt-init-2-${Date.now() + 1}`,
      text: initialTemplate.subtitleText,
      x: 50,
      y: isStrip ? 96.6 : 95.4,
      fontFamily: 'JetBrains Mono',
      fontSize: isStrip ? 4.2 : 2.5,
      scale: 1,
      bold: false,
      italic: false,
      rotation: 0,
      color: initialTemplate.textColor || '#18181B',
      align: 'center',
      zIndex: 30,
    });
  }
  return seeded;
}

function describeLayerPosition(z: number): string {
  if (z < 10) return 'Behind Photos';
  if (z < 20) return 'Above Photos';
  return 'Top Layer';
}

export const CustomTemplateBuilder: React.FC<CustomTemplateBuilderProps> = ({
  initialTemplate,
  initialOverlayDataUrl,
  initialOverlayName,
  sessionPhotos = {},
  isLocked = false,
  onSave,
  onCancel,
}) => {
  const [name, setName] = useState(
    initialTemplate?.name || initialOverlayName || 'Custom Template'
  );
  const [paperSize, setPaperSize] = useState<PaperSizeId>(initialTemplate?.paperSize || '6x4');
  const [backgroundColor, setBackgroundColor] = useState(
    initialTemplate?.backgroundColor || '#FFFFFF'
  );
  const [textColor] = useState(initialTemplate?.textColor || '#18181B');
  const [overlayDataUrl, setOverlayDataUrl] = useState<string | undefined>(
    initialOverlayDataUrl || initialTemplate?.overlayImageDataUrl
  );
  const [backgroundDataUrl, setBackgroundDataUrl] = useState<string | undefined>(
    initialTemplate?.backgroundImageDataUrl
  );
  const [backgroundTransform, setBackgroundTransform] = useState<TemplateBackdropTransform>(() => ({
    x: initialTemplate?.backgroundTransform?.x ?? 0,
    y: initialTemplate?.backgroundTransform?.y ?? 0,
    scale: initialTemplate?.backgroundTransform?.scale ?? 1,
    rotation: initialTemplate?.backgroundTransform?.rotation ?? 0,
    aspectRatio: initialTemplate?.backgroundTransform?.aspectRatio,
  }));
  const [dragBackdropOnCanvas, setDragBackdropOnCanvas] = useState(false);
  const [slots, setSlots] = useState<TemplateSlot[]>(
    initialTemplate?.slots.map((s) => ({ ...s })) || [
      { id: 'slot-1', x: 3, y: 7, width: 46, height: 47, borderRadius: 0, rotation: 0 },
      { id: 'slot-2', x: 3, y: 61, width: 29.5, height: 31, borderRadius: 0, rotation: 0 },
      { id: 'slot-3', x: 35.2, y: 61, width: 29.5, height: 31, borderRadius: 0, rotation: 0 },
      { id: 'slot-4', x: 67.5, y: 61, width: 29.5, height: 31, borderRadius: 0, rotation: 0 },
    ]
  );
  const [textLayers, setTextLayers] = useState<TemplateTextLayer[]>(() =>
    getInitialTextLayers(initialTemplate)
  );
  const [imageLayers, setImageLayers] = useState<TemplateImageLayer[]>(
    () => initialTemplate?.imageLayers?.map((img) => ({ ...img })) || []
  );

  const [slotTestPhotos, setSlotTestPhotos] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    Object.values(sessionPhotos).forEach((p) => {
      if (p?.slotId && p?.dataUrl) initial[p.slotId] = p.dataUrl;
    });
    return initial;
  });

  const [editorTab, setEditorTab] = useState<EditorTab>('layout');
  const [selection, setSelection] = useState<ActiveSelection>(() =>
    slots[0] ? { kind: 'slot', id: slots[0].id } : null
  );
  const [previewSource, setPreviewSource] = useState<LivePreviewSource>('photos');
  const [alphaThreshold, setAlphaThreshold] = useState<number>(95);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [isDetecting, setIsDetecting] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string>('');

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800
  );
  const [isInspectorOpen, setIsInspectorOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  useEffect(() => {
    const onResize = () => {
      setViewportWidth(window.innerWidth);
      setViewportHeight(window.innerHeight);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const dragStateRef = useRef<DragSession | null>(null);

  const dims = PAPER_DIMENSIONS[paperSize];
  const aspectRatio = dims.widthIn / dims.heightIn;

  const selectedSlot =
    selection?.kind === 'slot' ? slots.find((s) => s.id === selection.id) || null : null;
  const selectedText =
    selection?.kind === 'text' ? textLayers.find((t) => t.id === selection.id) || null : null;
  const selectedImage =
    selection?.kind === 'image' ? imageLayers.find((i) => i.id === selection.id) || null : null;

  const runPngAnalysis = useCallback(
    async (dataUrl: string, threshold: number, autoUpdatePaper = true) => {
      setIsDetecting(true);
      setStatusMessage('Analyzing PNG dimensions and transparent cutouts...');
      try {
        const result = await analyzeUploadedPngTemplate(dataUrl, threshold);
        if (autoUpdatePaper) {
          setPaperSize(result.suggestedPaperSize);
        }
        if (result.slots.length > 0) {
          setSlots(result.slots);
          setSelection({ kind: 'slot', id: result.slots[0].id });
          setStatusMessage(
            `Mapped ${result.slots.length} transparent cutout${
              result.slots.length > 1 ? 's' : ''
            } (${PAPER_DIMENSIONS[result.suggestedPaperSize].shortLabel}).`
          );
        } else {
          setStatusMessage(
            `Loaded ${result.naturalWidth}×${result.naturalHeight}px PNG. Position photo slots manually.`
          );
        }
      } catch {
        setStatusMessage('Could not analyze PNG cutouts. Position slots manually.');
      } finally {
        setIsDetecting(false);
      }
    },
    []
  );

  useEffect(() => {
    if (initialOverlayDataUrl && !initialTemplate) {
      runPngAnalysis(initialOverlayDataUrl, alphaThreshold, true);
    }
  }, [initialOverlayDataUrl, initialTemplate, runPngAnalysis]);

  useEffect(() => {
    if (previewSource !== 'camera' || isLocked) {
      if (cameraStream) {
        cameraStream.getTracks().forEach((t) => t.stop());
        setCameraStream(null);
      }
      return;
    }

    let cancelled = false;
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera unavailable in this browser.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        setCameraStream(stream);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError('Camera permission denied or no webcam found.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [previewSource, isLocked]);

  useEffect(() => {
    return () => {
      if (cameraStream) {
        cameraStream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [cameraStream]);

  const handleOverlayFile = (file: File) => {
    const cleanBaseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    if (!initialTemplate && cleanBaseName) {
      setName(cleanBaseName);
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setOverlayDataUrl(dataUrl);
      runPngAnalysis(dataUrl, alphaThreshold, true);
    };
    reader.readAsDataURL(file);
  };

  const handleUploadFile = (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'overlay' | 'background'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (target === 'overlay') {
      handleOverlayFile(file);
    } else {
      const reader = new FileReader();
      reader.onload = async () => {
        if (typeof reader.result !== 'string') return;
        const dataUrl = reader.result;
        let ratio: number | undefined;
        try {
          const img = await loadImage(dataUrl);
          ratio =
            (img.naturalWidth || img.width || 1) / Math.max(1, img.naturalHeight || img.height || 1);
        } catch {
          ratio = undefined;
        }
        setBackgroundDataUrl(dataUrl);
        setBackgroundTransform({
          x: 0,
          y: 0,
          scale: 1,
          rotation: 0,
          aspectRatio: ratio,
        });
        setSelection({ kind: 'backdrop' });
        setEditorTab('background');
        setStatusMessage('Background image updated. Move, scale, or rotate it in Backdrop.');
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const handleInsertImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') || 'Inserted Image';
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      const dataUrl = reader.result;
      let ratio = 1;
      try {
        const img = await loadImage(dataUrl);
        ratio = (img.naturalWidth || img.width || 1) / Math.max(1, img.naturalHeight || img.height || 1);
      } catch {
        ratio = 1;
      }
      const newLayer: TemplateImageLayer = {
        id: `img-${Date.now()}`,
        name: cleanName,
        dataUrl,
        x: 50,
        y: 50,
        width: 28,
        aspectRatio: ratio,
        scale: 1,
        rotation: 0,
        opacity: 1,
        zIndex: 25,
      };
      setImageLayers((prev) => [...prev, newLayer]);
      setSelection({ kind: 'image', id: newLayer.id });
      setEditorTab('images');
      setStatusMessage(`Inserted "${cleanName}". Drag on canvas to move or resize.`);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleDropOverlay = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      handleOverlayFile(file);
    }
  };

  const handleUploadSlotTestPhoto = (
    e: React.ChangeEvent<HTMLInputElement>,
    slotId: string
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSlotTestPhotos((prev) => ({ ...prev, [slotId]: reader.result as string }));
        setPreviewSource('photos');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // Slot operations
  const handleAddSlot = () => {
    if (slots.length >= 8) return;
    const nextNum = slots.length + 1;
    const newSlot: TemplateSlot = {
      id: `slot-${Date.now()}-${nextNum}`,
      x: 10 + (nextNum % 3) * 6,
      y: 10 + (nextNum % 4) * 8,
      width: paperSize === '2x6' ? 80 : 34,
      height: paperSize === '2x6' ? 22 : 34,
      borderRadius: 0,
      rotation: 0,
    };
    setSlots((prev) => [...prev, newSlot]);
    setSelection({ kind: 'slot', id: newSlot.id });
    setEditorTab('layout');
  };

  const handleDeleteSlot = (id: string) => {
    if (slots.length <= 1) return;
    setSlots((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (selection?.kind === 'slot' && selection.id === id && next[0]) {
        setSelection({ kind: 'slot', id: next[0].id });
      }
      return next;
    });
  };

  const moveSlotOrder = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= slots.length) return;
    setSlots((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[targetIdx];
      copy[targetIdx] = temp;
      return copy;
    });
  };

  const updateSlot = (id: string, patch: Partial<TemplateSlot>) => {
    setSlots((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  // Text layer operations
  const handleAddTextLayer = () => {
    const offsetIdx = textLayers.length;
    const isDark =
      backgroundColor.toLowerCase() === '#111114' ||
      backgroundColor.toLowerCase() === '#09090b' ||
      backgroundColor.toLowerCase() === '#141417';
    const newLayer: TemplateTextLayer = {
      id: `txt-${Date.now()}-${offsetIdx}`,
      text: offsetIdx === 0 ? 'SNAPPY PHOTOBOOTH' : `Text ${offsetIdx + 1}`,
      x: 50,
      y: Math.min(92, 18 + (offsetIdx % 5) * 14),
      fontFamily: 'Bricolage Grotesque',
      fontSize: paperSize === '2x6' ? 7.5 : 5,
      scale: 1,
      bold: true,
      italic: false,
      rotation: 0,
      color: isDark ? '#FAFAFA' : '#18181B',
      align: 'center',
      zIndex: 30 + offsetIdx,
    };
    setTextLayers((prev) => [...prev, newLayer]);
    setSelection({ kind: 'text', id: newLayer.id });
    setEditorTab('text');
  };

  const updateTextLayer = (id: string, patch: Partial<TemplateTextLayer>) => {
    setTextLayers((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const deleteTextLayer = (id: string) => {
    setTextLayers((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (selection?.kind === 'text' && selection.id === id) {
        setSelection(next[0] ? { kind: 'text', id: next[0].id } : null);
      }
      return next;
    });
  };

  // Image layer operations
  const updateImageLayer = (id: string, patch: Partial<TemplateImageLayer>) => {
    setImageLayers((prev) => prev.map((img) => (img.id === id ? { ...img, ...patch } : img)));
  };

  const deleteImageLayer = (id: string) => {
    setImageLayers((prev) => {
      const next = prev.filter((img) => img.id !== id);
      if (selection?.kind === 'image' && selection.id === id) {
        setSelection(next[0] ? { kind: 'image', id: next[0].id } : null);
      }
      return next;
    });
  };

  // Unified Canvas Pointer Dragging
  const handleSlotPointerDown = (
    e: React.PointerEvent,
    mode: 'slot-move' | 'slot-resize',
    slot: TemplateSlot
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setSelection({ kind: 'slot', id: slot.id });
    setEditorTab('layout');
    dragStateRef.current = {
      kind: mode,
      id: slot.id,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...slot },
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleTextPointerDown = (e: React.PointerEvent, layer: TemplateTextLayer) => {
    e.stopPropagation();
    e.preventDefault();
    setSelection({ kind: 'text', id: layer.id });
    setEditorTab('text');
    dragStateRef.current = {
      kind: 'text-move',
      id: layer.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: layer.x,
      origY: layer.y,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleImagePointerDown = (
    e: React.PointerEvent,
    mode: 'image-move' | 'image-scale',
    layer: TemplateImageLayer
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setSelection({ kind: 'image', id: layer.id });
    setEditorTab('images');
    dragStateRef.current = {
      kind: mode,
      id: layer.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: layer.x,
      origY: layer.y,
      origScale: layer.scale,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleBackdropPointerDown = (e: React.PointerEvent) => {
    if (!backgroundDataUrl) return;
    e.stopPropagation();
    e.preventDefault();
    setSelection({ kind: 'backdrop' });
    setEditorTab('background');
    dragStateRef.current = {
      kind: 'backdrop-move',
      startX: e.clientX,
      startY: e.clientY,
      origX: backgroundTransform.x,
      origY: backgroundTransform.y,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    const container = canvasRef.current;
    if (!drag || !container) return;

    const rect = container.getBoundingClientRect();
    const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;

    if (drag.kind === 'slot-move') {
      const newX = Math.max(0, Math.min(100 - drag.orig.width, drag.orig.x + dxPct));
      const newY = Math.max(0, Math.min(100 - drag.orig.height, drag.orig.y + dyPct));
      updateSlot(drag.id, {
        x: Number(newX.toFixed(1)),
        y: Number(newY.toFixed(1)),
      });
    } else if (drag.kind === 'slot-resize') {
      const newW = Math.max(8, Math.min(100 - drag.orig.x, drag.orig.width + dxPct));
      const newH = Math.max(6, Math.min(100 - drag.orig.y, drag.orig.height + dyPct));
      updateSlot(drag.id, {
        width: Number(newW.toFixed(1)),
        height: Number(newH.toFixed(1)),
      });
    } else if (drag.kind === 'text-move') {
      const newX = Math.max(2, Math.min(98, drag.origX + dxPct));
      const newY = Math.max(2, Math.min(98, drag.origY + dyPct));
      updateTextLayer(drag.id, {
        x: Number(newX.toFixed(1)),
        y: Number(newY.toFixed(1)),
      });
    } else if (drag.kind === 'image-move') {
      const newX = Math.max(0, Math.min(100, drag.origX + dxPct));
      const newY = Math.max(0, Math.min(100, drag.origY + dyPct));
      updateImageLayer(drag.id, {
        x: Number(newX.toFixed(1)),
        y: Number(newY.toFixed(1)),
      });
    } else if (drag.kind === 'image-scale') {
      const delta = (dxPct + dyPct) * 0.02;
      const newScale = Math.max(0.2, Math.min(3.0, drag.origScale + delta));
      updateImageLayer(drag.id, {
        scale: Number(newScale.toFixed(2)),
      });
    } else if (drag.kind === 'backdrop-move') {
      const newX = Math.max(-100, Math.min(100, drag.origX + dxPct));
      const newY = Math.max(-100, Math.min(100, drag.origY + dyPct));
      setBackgroundTransform((prev) => ({
        ...prev,
        x: Number(newX.toFixed(1)),
        y: Number(newY.toFixed(1)),
      }));
    }
  };

  const endPointerDrag = () => {
    dragStateRef.current = null;
  };

  const handleSave = () => {
    const isEditingExisting = Boolean(initialTemplate?.id);
    const template: PhotoTemplate = {
      id: isEditingExisting ? initialTemplate!.id : `custom-${Date.now()}`,
      name: name.trim() || 'Custom Template',
      description: `${dims.shortLabel} · ${slots.length} slot${slots.length > 1 ? 's' : ''}`,
      paperSize,
      widthIn: dims.widthIn,
      heightIn: dims.heightIn,
      backgroundColor,
      textColor,
      accentColor: initialTemplate?.accentColor || '#E11D48',
      titleText: '',
      subtitleText: '',
      showDateStamp: initialTemplate?.showDateStamp ?? false,
      slots,
      textLayers,
      imageLayers,
      overlayImageDataUrl: overlayDataUrl,
      backgroundImageDataUrl: backgroundDataUrl,
      backgroundTransform: backgroundDataUrl ? backgroundTransform : undefined,
      isCustom: initialTemplate ? Boolean(initialTemplate.isCustom) : true,
      themeStyle: initialTemplate?.themeStyle || 'custom',
    };

    const customMappedPhotos: Record<string, CapturedPhoto> = {};
    slots.forEach((slot) => {
      const customUrl = slotTestPhotos[slot.id];
      if (customUrl) {
        customMappedPhotos[slot.id] = {
          slotId: slot.id,
          dataUrl: customUrl,
          zoom: 1,
          offsetX: 0,
          offsetY: 0,
        };
      }
    });

    onSave(
      template,
      Object.keys(customMappedPhotos).length > 0 ? customMappedPhotos : undefined
    );
  };

  // Responsive full-screen interactive stage geometry
  const isWideDesktop = viewportWidth >= 1024;
  const availH = Math.max(220, Math.min(720, viewportHeight - 165));
  const availW = Math.max(
    240,
    Math.min(740, viewportWidth - (isWideDesktop && isInspectorOpen ? 460 : 48))
  );
  let canvasW = availH * aspectRatio;
  let canvasH = availH;
  if (canvasW > availW) {
    canvasW = availW;
    canvasH = availW / aspectRatio;
  }
  const roundedW = Math.round(canvasW);
  const roundedH = Math.round(canvasH);

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#050507]">
      {/* Subtle Studio Radial Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_48%,rgba(255,255,255,0.04),transparent_62%)]"
      />

      {/* Full-Screen Interactive WYSIWYG Canvas Stage */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={handleDropOverlay}
        onClick={() => setSelection(null)}
        className={`relative flex flex-1 flex-col items-center justify-center px-4 pt-16 pb-20 transition-[padding] duration-200 ${
          isInspectorOpen ? 'lg:pr-[428px]' : ''
        } ${isDraggingFile ? 'ring-2 ring-inset ring-rose-500 bg-rose-950/15' : ''}`}
      >
        {cameraError && previewSource === 'camera' && (
          <p className="mb-2 rounded-lg border border-rose-500/30 bg-rose-950/70 px-3 py-1 text-xs text-rose-300 backdrop-blur-md">
            {cameraError}
          </p>
        )}

            {/* Interactive WYSIWYG Stage */}
            {(() => {
              const isBackdropCanvasGrab =
                editorTab === 'background' && dragBackdropOnCanvas && Boolean(backgroundDataUrl);
              const backdropStyle = getBackdropImageStyle(aspectRatio, backgroundTransform);
              return (
                <div
                  ref={canvasRef}
                  onPointerDown={backgroundDataUrl ? handleBackdropPointerDown : undefined}
                  onPointerMove={handlePointerMove}
                  onPointerUp={endPointerDrag}
                  onPointerCancel={endPointerDrag}
                  onClick={(e) => e.stopPropagation()}
                  className={`relative overflow-hidden border shadow-2xl select-none touch-none ${
                    isBackdropCanvasGrab
                      ? 'cursor-move border-rose-500 ring-2 ring-rose-500/40'
                      : 'border-zinc-700'
                  }`}
                  style={{
                    width: `${roundedW}px`,
                    height: `${roundedH}px`,
                    backgroundColor,
                  }}
                >
                  {/* Background Image (z = 0) */}
                  {backgroundDataUrl && (
                    <img
                      src={backgroundDataUrl}
                      alt="Template background"
                      referrerPolicy="no-referrer"
                      onLoad={(e) => {
                        if (!backgroundTransform.aspectRatio) {
                          const img = e.currentTarget;
                          const ratio =
                            (img.naturalWidth || 1) / Math.max(1, img.naturalHeight || 1);
                          setBackgroundTransform((prev) =>
                            prev.aspectRatio ? prev : { ...prev, aspectRatio: ratio }
                          );
                        }
                      }}
                      className={
                        backdropStyle.usesCoverBox
                          ? 'pointer-events-none absolute z-0 max-w-none select-none'
                          : 'pointer-events-none absolute inset-0 z-0 h-full w-full object-cover select-none'
                      }
                      style={backdropStyle.style}
                    />
                  )}

                  {/* Photo Slots Media + Interactive Handles (z = 10) */}
                  {slots.map((slot, index) => {
                    const mappedSrc =
                      slotTestPhotos[slot.id] || SAMPLE_PORTRAITS[index % SAMPLE_PORTRAITS.length];
                    const isSelected =
                      !isBackdropCanvasGrab &&
                      selection?.kind === 'slot' &&
                      selection.id === slot.id;

                    return (
                      <div
                        key={slot.id}
                        onPointerDown={(e) => handleSlotPointerDown(e, 'slot-move', slot)}
                        className={`absolute overflow-hidden transition-shadow ${
                          isBackdropCanvasGrab
                            ? 'pointer-events-none opacity-85 border border-dashed border-white/30'
                            : isSelected
                            ? 'cursor-move ring-2 ring-rose-500 shadow-[0_0_0_1px_rgba(255,255,255,0.75)]'
                            : previewSource === 'wireframe'
                            ? 'cursor-move border border-dashed border-zinc-400 bg-zinc-900/40'
                            : 'cursor-move border border-dashed border-white/40 hover:border-rose-400'
                        }`}
                        style={{
                          left: `${slot.x}%`,
                          top: `${slot.y}%`,
                          width: `${slot.width}%`,
                          height: `${slot.height}%`,
                          borderRadius: `${slot.borderRadius}%`,
                          transform: slot.rotation ? `rotate(${slot.rotation}deg)` : undefined,
                          zIndex: 10,
                        }}
                      >
                        {previewSource === 'photos' && mappedSrc && (
                          <img
                            src={mappedSrc}
                            alt={`Slot ${index + 1}`}
                            referrerPolicy="no-referrer"
                            className="pointer-events-none h-full w-full object-cover"
                          />
                        )}

                        {previewSource === 'camera' && cameraStream && (
                          <div className="pointer-events-none h-full w-full">
                            <LiveVideoTile stream={cameraStream} />
                          </div>
                        )}

                        <span className="pointer-events-none absolute left-1 top-1 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white tabular-nums">
                          0{index + 1}
                        </span>

                        {isSelected && (
                          <div
                            onPointerDown={(e) => handleSlotPointerDown(e, 'slot-resize', slot)}
                            title="Drag to resize slot"
                            className="absolute bottom-0.5 right-0.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border border-white bg-rose-600 shadow"
                          />
                        )}
                      </div>
                    );
                  })}

                  {/* PNG Cutout Overlay (z = 20) */}
                  {overlayDataUrl && (
                    <img
                      src={overlayDataUrl}
                      alt="PNG template overlay"
                      referrerPolicy="no-referrer"
                      className="pointer-events-none absolute inset-0 h-full w-full object-fill"
                      style={{ zIndex: 20 }}
                    />
                  )}

                  {/* Custom Inserted Image Layers (z = layer.zIndex) */}
                  {imageLayers.map((layer) => {
                    const isSelected =
                      !isBackdropCanvasGrab &&
                      selection?.kind === 'image' &&
                      selection.id === layer.id;
                    return (
                      <div
                        key={layer.id}
                        onPointerDown={(e) => handleImagePointerDown(e, 'image-move', layer)}
                        className={`absolute ${
                          isBackdropCanvasGrab ? 'pointer-events-none opacity-85' : 'cursor-move'
                        } ${
                          isSelected ? 'ring-2 ring-rose-500 ring-offset-1 ring-offset-black/40' : ''
                        }`}
                        style={{
                          left: `${layer.x}%`,
                          top: `${layer.y}%`,
                          width: `${layer.width}%`,
                          aspectRatio: `${layer.aspectRatio || 1}`,
                          zIndex: layer.zIndex,
                          opacity: layer.opacity,
                          transform: `translate(-50%, -50%) rotate(${layer.rotation}deg) scale(${layer.scale})`,
                        }}
                      >
                        <img
                          src={layer.dataUrl}
                          alt={layer.name}
                          referrerPolicy="no-referrer"
                          className="pointer-events-none h-full w-full object-contain"
                        />
                        {isSelected && (
                          <div
                            onPointerDown={(e) => handleImagePointerDown(e, 'image-scale', layer)}
                            title="Drag to scale image"
                            className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-full border border-white bg-rose-600 shadow"
                          />
                        )}
                      </div>
                    );
                  })}

                  {/* Multiple Movable Text Layers (z = layer.zIndex) */}
                  {textLayers.map((layer) => {
                    const isSelected =
                      !isBackdropCanvasGrab &&
                      selection?.kind === 'text' &&
                      selection.id === layer.id;
                    const fontPx = ((layer.fontSize || 6) / 100) * roundedW;
                    const align = layer.align || 'center';
                    const tx = align === 'left' ? '0%' : align === 'right' ? '-100%' : '-50%';
                    const origin =
                      align === 'left'
                        ? 'left center'
                        : align === 'right'
                        ? 'right center'
                        : 'center center';

                    return (
                      <div
                        key={layer.id}
                        onPointerDown={(e) => handleTextPointerDown(e, layer)}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setSelection({ kind: 'text', id: layer.id });
                          setEditorTab('text');
                          setTimeout(() => textInputRef.current?.focus(), 30);
                        }}
                        className={`absolute whitespace-pre-wrap px-1.5 py-0.5 leading-[1.18] ${
                          isBackdropCanvasGrab
                            ? 'pointer-events-none opacity-85'
                            : 'cursor-move'
                        } ${
                          isSelected
                            ? 'rounded border border-rose-500 bg-black/20 ring-1 ring-white/50'
                            : 'hover:border hover:border-dashed hover:border-white/50'
                        }`}
                        style={{
                          left: `${layer.x}%`,
                          top: `${layer.y}%`,
                          zIndex: layer.zIndex,
                          fontFamily: `"${layer.fontFamily}", sans-serif`,
                          fontSize: `${fontPx}px`,
                          fontWeight: layer.bold ? 700 : 400,
                          fontStyle: layer.italic ? 'italic' : 'normal',
                          color: layer.color,
                          textAlign: align,
                          transformOrigin: origin,
                          transform: `translate(${tx}, -50%) rotate(${layer.rotation}deg) scale(${layer.scale})`,
                        }}
                      >
                        {layer.text || 'Text'}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {statusMessage && (
              <p className="mt-2.5 max-w-lg rounded-lg border border-white/10 bg-zinc-950/75 px-3 py-1 text-center text-xs text-zinc-300 backdrop-blur-md">
                {statusMessage}
              </p>
            )}
      </div>

      {/* Floating Top Glass Bar */}
      <div className="fixed inset-x-3 top-3 z-30 flex flex-wrap items-center justify-between gap-2 sm:inset-x-5">
        <div className="flex min-w-0 items-center gap-2 rounded-xl border border-white/12 bg-zinc-950/70 px-3 py-1.5 backdrop-blur-xl shadow-lg">
          <h2 className="max-w-[140px] truncate font-display text-xs font-semibold text-zinc-100 sm:max-w-[240px] sm:text-sm">
            {name || 'Edit Template'}
          </h2>
          <span className="hidden font-mono text-[11px] text-zinc-400 tabular-nums sm:inline">
            · {dims.shortLabel} · {slots.length} slots
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/12 bg-zinc-950/70 p-1 backdrop-blur-xl shadow-lg">
          {/* Preview Source Switcher */}
          <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-zinc-900/80 p-0.5">
            <button
              type="button"
              onClick={() => setPreviewSource('photos')}
              title="Preview with photos"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                previewSource === 'photos'
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Photos</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewSource('camera')}
              title="Preview with live camera"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                previewSource === 'camera'
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Camera</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewSource('wireframe')}
              title="Preview slot wireframes"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                previewSource === 'wireframe'
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Slots</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsInspectorOpen((o) => !o)}
            aria-expanded={isInspectorOpen}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              isInspectorOpen
                ? 'border-rose-500/70 bg-rose-600/20 text-white'
                : 'border-white/10 bg-zinc-900/80 text-zinc-200 hover:bg-zinc-800'
            }`}
          >
            <Sliders className="h-3.5 w-3.5 text-rose-400" />
            <span className="hidden sm:inline">Inspector</span>
          </button>

          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-white/10 bg-zinc-900/80 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-zinc-800"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Save</span>
          </button>
        </div>
      </div>

      {/* Floating Translucent Inspector Drawer */}
      {isInspectorOpen && (
        <div className="fixed inset-x-3 bottom-[4.4rem] z-30 flex max-h-[55dvh] flex-col overflow-hidden rounded-2xl border border-white/12 bg-zinc-950/85 backdrop-blur-xl shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-[4.75rem] sm:w-[396px] lg:top-[4.35rem] lg:bottom-16 lg:max-h-none">
          {/* Inspector Header + Tab Switcher */}
          <div className="flex items-center gap-1.5 border-b border-white/10 p-2.5">
            <div className="grid flex-1 grid-cols-4 gap-1 rounded-xl border border-white/10 bg-zinc-900/80 p-1">
              {(
                [
                  { id: 'layout', label: 'Layout', icon: LayoutGrid },
                  { id: 'text', label: 'Text', icon: Type },
                  { id: 'images', label: 'Images', icon: ImageIcon },
                  { id: 'background', label: 'Backdrop', icon: Palette },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = editorTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setEditorTab(tab.id)}
                    className={`flex items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap sm:text-xs ${
                      active
                        ? 'bg-rose-600 text-white shadow'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label="Hide inspector"
              onClick={() => setIsInspectorOpen(false)}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-3.5 sm:p-4">
              {/* TAB 1: LAYOUT (Name, Common Photo Paper Size, Photo Mapping) */}
              {editorTab === 'layout' && (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-400">
                      Template Name
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus:border-rose-500 focus:outline-none"
                    />
                  </div>

                  {/* Common Photo Paper Size Selection */}
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                      Common Photo Paper Size
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                      {(Object.keys(PAPER_DIMENSIONS) as PaperSizeId[]).map((sizeKey) => {
                        const info = PAPER_DIMENSIONS[sizeKey];
                        const isSelected = paperSize === sizeKey;
                        return (
                          <button
                            key={sizeKey}
                            type="button"
                            onClick={() => setPaperSize(sizeKey)}
                            className={`rounded-lg border px-2 py-1.5 text-center text-xs font-medium transition-colors whitespace-nowrap ${
                              isSelected
                                ? 'border-rose-500 bg-rose-600/15 text-zinc-100'
                                : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                            }`}
                          >
                            {info.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Photo Mapping Slots */}
                  <div className="space-y-2.5 border-t border-zinc-800/80 pt-3.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-300">
                        Photo Mapping ({slots.length})
                      </h3>
                      <button
                        type="button"
                        onClick={handleAddSlot}
                        disabled={slots.length >= 8}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Slot</span>
                      </button>
                    </div>

                    <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                      {slots.map((slot, idx) => {
                        const isSelected = selection?.kind === 'slot' && selection.id === slot.id;
                        const thumb =
                          slotTestPhotos[slot.id] || SAMPLE_PORTRAITS[idx % SAMPLE_PORTRAITS.length];
                        return (
                          <div
                            key={slot.id}
                            onClick={() => setSelection({ kind: 'slot', id: slot.id })}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors ${
                              isSelected
                                ? 'border-rose-500 bg-rose-500/10'
                                : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-700'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={thumb}
                                alt={`Slot ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                className="h-7 w-9 shrink-0 rounded object-cover border border-zinc-700"
                              />
                              <div className="min-w-0">
                                <div className="font-mono text-xs font-semibold text-zinc-100 tabular-nums">
                                  Shot 0{idx + 1}
                                </div>
                                <div className="font-mono text-[10px] text-zinc-400 tabular-nums">
                                  {slot.width}% × {slot.height}%
                                </div>
                              </div>
                            </div>

                            <div
                              className="flex items-center gap-1 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <label className="cursor-pointer rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800">
                                <span>Photo</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  onChange={(e) => handleUploadSlotTestPhoto(e, slot.id)}
                                  className="hidden"
                                />
                              </label>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveSlotOrder(idx, -1)}
                                aria-label="Move slot earlier"
                                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === slots.length - 1}
                                onClick={() => moveSlotOrder(idx, 1)}
                                aria-label="Move slot later"
                                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {selectedSlot && (
                      <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
                        <CanvasAlignBar
                          onAlign={(dir) => {
                            if (dir === 'left') updateSlot(selectedSlot.id, { x: 0 });
                            else if (dir === 'center-x')
                              updateSlot(selectedSlot.id, {
                                x: Number(((100 - selectedSlot.width) / 2).toFixed(1)),
                              });
                            else if (dir === 'right')
                              updateSlot(selectedSlot.id, {
                                x: Number((100 - selectedSlot.width).toFixed(1)),
                              });
                            else if (dir === 'top') updateSlot(selectedSlot.id, { y: 0 });
                            else if (dir === 'center-y')
                              updateSlot(selectedSlot.id, {
                                y: Number(((100 - selectedSlot.height) / 2).toFixed(1)),
                              });
                            else if (dir === 'bottom')
                              updateSlot(selectedSlot.id, {
                                y: Number((100 - selectedSlot.height).toFixed(1)),
                              });
                          }}
                        />
                        <div className="grid grid-cols-3 gap-2">
                          <NumberField
                            label="X (%)"
                            value={selectedSlot.x}
                            min={0}
                            max={95}
                            step={0.5}
                            onChange={(v) => updateSlot(selectedSlot.id, { x: v })}
                          />
                          <NumberField
                            label="Y (%)"
                            value={selectedSlot.y}
                            min={0}
                            max={95}
                            step={0.5}
                            onChange={(v) => updateSlot(selectedSlot.id, { y: v })}
                          />
                          <NumberField
                            label="Radius (%)"
                            value={selectedSlot.borderRadius}
                            min={0}
                            max={50}
                            step={1}
                            onChange={(v) => updateSlot(selectedSlot.id, { borderRadius: v })}
                          />
                          <NumberField
                            label="Width (%)"
                            value={selectedSlot.width}
                            min={8}
                            max={100}
                            step={0.5}
                            onChange={(v) => updateSlot(selectedSlot.id, { width: v })}
                          />
                          <NumberField
                            label="Height (%)"
                            value={selectedSlot.height}
                            min={6}
                            max={100}
                            step={0.5}
                            onChange={(v) => updateSlot(selectedSlot.id, { height: v })}
                          />
                          <NumberField
                            label="Rotate (°)"
                            value={selectedSlot.rotation || 0}
                            min={-45}
                            max={45}
                            step={1}
                            onChange={(v) => updateSlot(selectedSlot.id, { rotation: v })}
                          />
                        </div>
                        <div className="flex justify-end pt-0.5">
                          <button
                            type="button"
                            disabled={slots.length <= 1}
                            onClick={() => handleDeleteSlot(selectedSlot.id)}
                            className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-rose-400 hover:bg-rose-950/40 disabled:opacity-35"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Remove Slot</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* TAB 2: MULTIPLE TEXT LAYERS */}
              {editorTab === 'text' && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-300">
                      Text Layers ({textLayers.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleAddTextLayer}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Text</span>
                    </button>
                  </div>

                  {textLayers.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/40 p-5 text-center">
                      <p className="text-xs text-zinc-400">
                        Add custom titles, event names, or dates. You can drag and style multiple text blocks independently.
                      </p>
                    </div>
                  ) : (
                    <div className="max-h-32 space-y-1.5 overflow-y-auto pr-1">
                      {textLayers.map((layer) => {
                        const isSelected = selection?.kind === 'text' && selection.id === layer.id;
                        return (
                          <div
                            key={layer.id}
                            onClick={() => setSelection({ kind: 'text', id: layer.id })}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-1.5 transition-colors ${
                              isSelected
                                ? 'border-rose-500 bg-rose-500/10'
                                : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-700'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="h-3 w-3 shrink-0 rounded-full border border-white/20"
                                style={{ backgroundColor: layer.color }}
                              />
                              <span
                                className="truncate text-xs text-zinc-100"
                                style={{
                                  fontFamily: `"${layer.fontFamily}", sans-serif`,
                                  fontWeight: layer.bold ? 700 : 400,
                                  fontStyle: layer.italic ? 'italic' : 'normal',
                                }}
                              >
                                {layer.text || 'Empty text'}
                              </span>
                            </div>
                            <button
                              type="button"
                              aria-label="Delete text layer"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteTextLayer(layer.id);
                              }}
                              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {selectedText && (
                    <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-zinc-400">
                          Text Content
                        </label>
                        <textarea
                          ref={textInputRef}
                          rows={2}
                          value={selectedText.text}
                          onChange={(e) =>
                            updateTextLayer(selectedText.id, { text: e.target.value })
                          }
                          placeholder="Type text..."
                          className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-rose-500 focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-zinc-400">
                            Font Style
                          </label>
                          <select
                            value={selectedText.fontFamily}
                            onChange={(e) =>
                              updateTextLayer(selectedText.id, {
                                fontFamily: e.target.value as TemplateFontFamily,
                              })
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100 focus:border-rose-500 focus:outline-none"
                          >
                            {TEMPLATE_FONT_OPTIONS.map((font) => (
                              <option key={font.id} value={font.id}>
                                {font.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-zinc-400">
                            Style &amp; Color
                          </label>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-pressed={selectedText.bold}
                              aria-label="Toggle bold"
                              onClick={() =>
                                updateTextLayer(selectedText.id, { bold: !selectedText.bold })
                              }
                              className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
                                selectedText.bold
                                  ? 'border-rose-500 bg-rose-600/20 text-white'
                                  : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              <Bold className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              aria-pressed={selectedText.italic}
                              aria-label="Toggle italic"
                              onClick={() =>
                                updateTextLayer(selectedText.id, { italic: !selectedText.italic })
                              }
                              className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
                                selectedText.italic
                                  ? 'border-rose-500 bg-rose-600/20 text-white'
                                  : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              <Italic className="h-4 w-4" />
                            </button>
                            <input
                              type="color"
                              aria-label="Text color"
                              value={selectedText.color}
                              onChange={(e) =>
                                updateTextLayer(selectedText.id, { color: e.target.value })
                              }
                              className="h-9 w-10 cursor-pointer rounded-lg border border-zinc-800 bg-zinc-950 p-0.5"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Quick Color Swatches + Text Align */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {TEXT_SWATCHES.map((swatch) => (
                            <button
                              key={swatch}
                              type="button"
                              aria-label={`Set text color ${swatch}`}
                              onClick={() => updateTextLayer(selectedText.id, { color: swatch })}
                              className={`h-5 w-5 rounded-full border transition-transform hover:scale-110 ${
                                selectedText.color.toLowerCase() === swatch.toLowerCase()
                                  ? 'border-rose-500 ring-1 ring-rose-500'
                                  : 'border-zinc-700'
                              }`}
                              style={{ backgroundColor: swatch }}
                            />
                          ))}
                        </div>

                        <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
                          {(
                            [
                              { id: 'left', icon: AlignLeft, label: 'Align text left' },
                              { id: 'center', icon: AlignCenter, label: 'Align text center' },
                              { id: 'right', icon: AlignRight, label: 'Align text right' },
                            ] as const
                          ).map((item) => {
                            const Icon = item.icon;
                            const active = (selectedText.align || 'center') === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                aria-label={item.label}
                                aria-pressed={active}
                                onClick={() => updateTextLayer(selectedText.id, { align: item.id })}
                                className={`rounded-md p-1.5 transition-colors ${
                                  active
                                    ? 'bg-rose-600 text-white'
                                    : 'text-zinc-400 hover:text-zinc-100'
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <CanvasAlignBar
                        onAlign={(dir) => {
                          if (dir === 'left') updateTextLayer(selectedText.id, { x: 6, align: 'left' });
                          else if (dir === 'center-x')
                            updateTextLayer(selectedText.id, { x: 50, align: 'center' });
                          else if (dir === 'right')
                            updateTextLayer(selectedText.id, { x: 94, align: 'right' });
                          else if (dir === 'top') updateTextLayer(selectedText.id, { y: 6 });
                          else if (dir === 'center-y') updateTextLayer(selectedText.id, { y: 50 });
                          else if (dir === 'bottom') updateTextLayer(selectedText.id, { y: 94 });
                        }}
                      />

                      {/* Scale & Rotate */}
                      <div className="grid grid-cols-2 gap-3 pt-1">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-300">Scale</span>
                            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                              {selectedText.scale.toFixed(2)}×
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.35}
                            max={3.0}
                            step={0.05}
                            value={selectedText.scale}
                            onChange={(e) =>
                              updateTextLayer(selectedText.id, { scale: Number(e.target.value) })
                            }
                            className="booth-slider w-full"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-300">Rotate</span>
                            <button
                              type="button"
                              onClick={() => updateTextLayer(selectedText.id, { rotation: 0 })}
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400 hover:text-zinc-200 tabular-nums"
                            >
                              <span>{selectedText.rotation}°</span>
                              {selectedText.rotation !== 0 && <RotateCcw className="h-3 w-3" />}
                            </button>
                          </div>
                          <input
                            type="range"
                            min={-180}
                            max={180}
                            step={1}
                            value={selectedText.rotation}
                            onChange={(e) =>
                              updateTextLayer(selectedText.id, { rotation: Number(e.target.value) })
                            }
                            className="booth-slider w-full"
                          />
                        </div>
                      </div>

                      {/* Text Layer Position */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-2.5">
                        <span className="text-[11px] text-zinc-400">
                          Layer: <strong className="text-zinc-200">{describeLayerPosition(selectedText.zIndex)}</strong>
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateTextLayer(selectedText.id, { zIndex: 5 })}
                            className={`rounded px-2 py-1 text-[11px] font-medium ${
                              selectedText.zIndex < 10
                                ? 'bg-zinc-100 text-zinc-950'
                                : 'bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            Behind
                          </button>
                          <button
                            type="button"
                            onClick={() => updateTextLayer(selectedText.id, { zIndex: 30 })}
                            className={`rounded px-2 py-1 text-[11px] font-medium ${
                              selectedText.zIndex >= 20
                                ? 'bg-zinc-100 text-zinc-950'
                                : 'bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            Top
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: INSERT IMAGES (Upload, Move, Rotate, Scale, Layer Position) */}
              {editorTab === 'images' && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-300">
                      Inserted Images ({imageLayers.length})
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500">
                      <Upload className="h-3.5 w-3.5" />
                      <span>Insert Image</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleInsertImageFile}
                        className="hidden"
                      />
                    </label>
                  </div>

                  {imageLayers.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/40 p-5 text-center">
                      <p className="text-xs text-zinc-400">
                        Insert logos, stickers, or graphic PNGs. Drag to move, scale, rotate, and adjust layer depth relative to photos.
                      </p>
                    </div>
                  ) : (
                    <div className="max-h-32 space-y-1.5 overflow-y-auto pr-1">
                      {imageLayers.map((layer) => {
                        const isSelected = selection?.kind === 'image' && selection.id === layer.id;
                        return (
                          <div
                            key={layer.id}
                            onClick={() => setSelection({ kind: 'image', id: layer.id })}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors ${
                              isSelected
                                ? 'border-rose-500 bg-rose-500/10'
                                : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-700'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={layer.dataUrl}
                                alt={layer.name}
                                referrerPolicy="no-referrer"
                                className="h-7 w-7 shrink-0 rounded border border-zinc-700 bg-zinc-950 object-contain"
                              />
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium text-zinc-100">
                                  {layer.name}
                                </div>
                                <div className="text-[10px] text-zinc-400">
                                  {describeLayerPosition(layer.zIndex)} · {layer.scale.toFixed(1)}×
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              aria-label="Remove inserted image"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteImageLayer(layer.id);
                              }}
                              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {selectedImage && (
                    <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5">
                      {/* Scale, Rotate, Opacity */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-300">Scale</span>
                            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                              {selectedImage.scale.toFixed(2)}×
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.2}
                            max={3.0}
                            step={0.05}
                            value={selectedImage.scale}
                            onChange={(e) =>
                              updateImageLayer(selectedImage.id, { scale: Number(e.target.value) })
                            }
                            className="booth-slider w-full"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-300">Rotate</span>
                            <button
                              type="button"
                              onClick={() => updateImageLayer(selectedImage.id, { rotation: 0 })}
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400 hover:text-zinc-200 tabular-nums"
                            >
                              <span>{selectedImage.rotation}°</span>
                              {selectedImage.rotation !== 0 && <RotateCcw className="h-3 w-3" />}
                            </button>
                          </div>
                          <input
                            type="range"
                            min={-180}
                            max={180}
                            step={1}
                            value={selectedImage.rotation}
                            onChange={(e) =>
                              updateImageLayer(selectedImage.id, {
                                rotation: Number(e.target.value),
                              })
                            }
                            className="booth-slider w-full"
                          />
                        </div>
                      </div>

                      <CanvasAlignBar
                        onAlign={(dir) => {
                          const wPct = selectedImage.width * selectedImage.scale;
                          const hPct =
                            (selectedImage.width / Math.max(0.05, selectedImage.aspectRatio || 1)) *
                            aspectRatio *
                            selectedImage.scale;
                          if (dir === 'left')
                            updateImageLayer(selectedImage.id, {
                              x: Number((wPct / 2).toFixed(1)),
                            });
                          else if (dir === 'center-x')
                            updateImageLayer(selectedImage.id, { x: 50 });
                          else if (dir === 'right')
                            updateImageLayer(selectedImage.id, {
                              x: Number((100 - wPct / 2).toFixed(1)),
                            });
                          else if (dir === 'top')
                            updateImageLayer(selectedImage.id, {
                              y: Number((hPct / 2).toFixed(1)),
                            });
                          else if (dir === 'center-y')
                            updateImageLayer(selectedImage.id, { y: 50 });
                          else if (dir === 'bottom')
                            updateImageLayer(selectedImage.id, {
                              y: Number((100 - hPct / 2).toFixed(1)),
                            });
                        }}
                      />

                      <div className="grid grid-cols-3 gap-2">
                        <NumberField
                          label="Move X (%)"
                          value={selectedImage.x}
                          min={0}
                          max={100}
                          step={1}
                          onChange={(v) => updateImageLayer(selectedImage.id, { x: v })}
                        />
                        <NumberField
                          label="Move Y (%)"
                          value={selectedImage.y}
                          min={0}
                          max={100}
                          step={1}
                          onChange={(v) => updateImageLayer(selectedImage.id, { y: v })}
                        />
                        <NumberField
                          label="Opacity (%)"
                          value={Math.round(selectedImage.opacity * 100)}
                          min={10}
                          max={100}
                          step={5}
                          onChange={(v) =>
                            updateImageLayer(selectedImage.id, {
                              opacity: Math.max(0.1, Math.min(1, v / 100)),
                            })
                          }
                        />
                      </div>

                      {/* Layer Position Controls */}
                      <div className="space-y-2 border-t border-zinc-800/70 pt-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-zinc-400">
                            Layer Position:{' '}
                            <strong className="text-zinc-200">
                              {describeLayerPosition(selectedImage.zIndex)} (z{selectedImage.zIndex})
                            </strong>
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                updateImageLayer(selectedImage.id, {
                                  zIndex: Math.max(1, selectedImage.zIndex - 1),
                                })
                              }
                              title="Send backward one layer"
                              className="rounded border border-zinc-800 bg-zinc-950 p-1 text-zinc-300 hover:bg-zinc-800"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateImageLayer(selectedImage.id, {
                                  zIndex: Math.min(60, selectedImage.zIndex + 1),
                                })
                              }
                              title="Bring forward one layer"
                              className="rounded border border-zinc-800 bg-zinc-950 p-1 text-zinc-300 hover:bg-zinc-800"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateImageLayer(selectedImage.id, { zIndex: 5 })}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                              selectedImage.zIndex < 10
                                ? 'border-rose-500 bg-rose-600/15 text-zinc-100'
                                : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            Behind Photos
                          </button>
                          <button
                            type="button"
                            onClick={() => updateImageLayer(selectedImage.id, { zIndex: 15 })}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                              selectedImage.zIndex >= 10 && selectedImage.zIndex < 20
                                ? 'border-rose-500 bg-rose-600/15 text-zinc-100'
                                : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            Above Photos
                          </button>
                          <button
                            type="button"
                            onClick={() => updateImageLayer(selectedImage.id, { zIndex: 25 })}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                              selectedImage.zIndex >= 20
                                ? 'border-rose-500 bg-rose-600/15 text-zinc-100'
                                : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            Top Layer
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: BACKGROUND & PNG OVERLAY */}
              {editorTab === 'background' && (
                <div className="space-y-4">
                  {/* Solid Color + Swatches */}
                  <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-zinc-200">
                        Background Color
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-zinc-400 uppercase">
                          {backgroundColor}
                        </span>
                        <input
                          type="color"
                          aria-label="Template background color"
                          value={backgroundColor}
                          onChange={(e) => setBackgroundColor(e.target.value)}
                          className="h-7 w-9 cursor-pointer rounded border border-zinc-700 bg-zinc-950 p-0.5"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2 pt-1">
                      {BACKGROUND_SWATCHES.map((sw) => (
                        <button
                          key={sw.color}
                          type="button"
                          onClick={() => setBackgroundColor(sw.color)}
                          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] transition-colors ${
                            backgroundColor.toLowerCase() === sw.color.toLowerCase()
                              ? 'border-rose-500 bg-rose-500/10 text-zinc-100'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700'
                          }`}
                        >
                          <span
                            className="h-3 w-3 shrink-0 rounded-full border border-white/20"
                            style={{ backgroundColor: sw.color }}
                          />
                          <span className="truncate">{sw.label.split(' ')[0]}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Background Photo / Graphic */}
                  <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-200">
                        Background Image
                      </span>
                      {backgroundDataUrl && (
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              setBackgroundTransform((prev) => ({
                                ...prev,
                                x: 0,
                                y: 0,
                                scale: 1,
                                rotation: 0,
                              }))
                            }
                            className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Reset</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBackgroundDataUrl(undefined);
                              setBackgroundTransform({ x: 0, y: 0, scale: 1, rotation: 0 });
                              setDragBackdropOnCanvas(false);
                            }}
                            className="text-xs text-rose-400 hover:text-rose-300"
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800">
                        <Upload className="h-4 w-4 text-zinc-400" />
                        <span>
                          {backgroundDataUrl ? 'Replace Background' : 'Upload Background Image'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => handleUploadFile(e, 'background')}
                          className="hidden"
                        />
                      </label>

                      {backgroundDataUrl && (
                        <button
                          type="button"
                          onClick={() => setDragBackdropOnCanvas((v) => !v)}
                          aria-pressed={dragBackdropOnCanvas}
                          title="Drag anywhere on the canvas to position backdrop"
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            dragBackdropOnCanvas
                              ? 'border-rose-500 bg-rose-600 text-white'
                              : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500 hover:text-white'
                          }`}
                        >
                          <Move className="h-3.5 w-3.5" />
                          <span>{dragBackdropOnCanvas ? 'Dragging' : 'Drag Canvas'}</span>
                        </button>
                      )}
                    </div>

                    {backgroundDataUrl ? (
                      <div className="space-y-3 border-t border-zinc-800/70 pt-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-zinc-300">Scale</span>
                              <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                                {backgroundTransform.scale.toFixed(2)}×
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0.25}
                              max={3.5}
                              step={0.05}
                              value={backgroundTransform.scale}
                              onChange={(e) =>
                                setBackgroundTransform((prev) => ({
                                  ...prev,
                                  scale: Number(e.target.value),
                                }))
                              }
                              className="booth-slider w-full"
                              aria-label="Backdrop scale"
                            />
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-zinc-300">Rotate</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setBackgroundTransform((prev) => ({ ...prev, rotation: 0 }))
                                }
                                className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400 hover:text-zinc-200 tabular-nums"
                              >
                                <span>{backgroundTransform.rotation}°</span>
                                {backgroundTransform.rotation !== 0 && (
                                  <RotateCcw className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                            <input
                              type="range"
                              min={-180}
                              max={180}
                              step={1}
                              value={backgroundTransform.rotation}
                              onChange={(e) =>
                                setBackgroundTransform((prev) => ({
                                  ...prev,
                                  rotation: Number(e.target.value),
                                }))
                              }
                              className="booth-slider w-full"
                              aria-label="Backdrop rotation"
                            />
                          </div>
                        </div>

                        <CanvasAlignBar
                          onAlign={(dir) => {
                            const imgRatio = backgroundTransform.aspectRatio || aspectRatio;
                            const scale = backgroundTransform.scale || 1;
                            const coverWPct =
                              (imgRatio > aspectRatio ? (imgRatio / aspectRatio) * 100 : 100) *
                              scale;
                            const coverHPct =
                              (imgRatio > aspectRatio ? 100 : (aspectRatio / imgRatio) * 100) *
                              scale;
                            const clamp = (v: number) =>
                              Math.max(-100, Math.min(100, Number(v.toFixed(1))));
                            if (dir === 'left')
                              setBackgroundTransform((prev) => ({
                                ...prev,
                                x: clamp(coverWPct / 2 - 50),
                              }));
                            else if (dir === 'center-x')
                              setBackgroundTransform((prev) => ({ ...prev, x: 0 }));
                            else if (dir === 'right')
                              setBackgroundTransform((prev) => ({
                                ...prev,
                                x: clamp(50 - coverWPct / 2),
                              }));
                            else if (dir === 'top')
                              setBackgroundTransform((prev) => ({
                                ...prev,
                                y: clamp(coverHPct / 2 - 50),
                              }));
                            else if (dir === 'center-y')
                              setBackgroundTransform((prev) => ({ ...prev, y: 0 }));
                            else if (dir === 'bottom')
                              setBackgroundTransform((prev) => ({
                                ...prev,
                                y: clamp(50 - coverHPct / 2),
                              }));
                          }}
                        />

                        <div className="grid grid-cols-2 gap-2">
                          <NumberField
                            label="Move X (%)"
                            value={backgroundTransform.x}
                            min={-100}
                            max={100}
                            step={1}
                            onChange={(v) =>
                              setBackgroundTransform((prev) => ({
                                ...prev,
                                x: Math.max(-100, Math.min(100, Number.isFinite(v) ? v : 0)),
                              }))
                            }
                          />
                          <NumberField
                            label="Move Y (%)"
                            value={backgroundTransform.y}
                            min={-100}
                            max={100}
                            step={1}
                            onChange={(v) =>
                              setBackgroundTransform((prev) => ({
                                ...prev,
                                y: Math.max(-100, Math.min(100, Number.isFinite(v) ? v : 0)),
                              }))
                            }
                          />
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-zinc-400">
                        Upload a background photo or texture to move, scale, and rotate it behind your slots.
                      </p>
                    )}
                  </div>

                  {/* Optional Full-Frame PNG Cutout Overlay */}
                  <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-zinc-200">
                        PNG Cutout Frame Overlay
                      </span>
                      {overlayDataUrl && (
                        <button
                          type="button"
                          onClick={() => setOverlayDataUrl(undefined)}
                          className="text-xs text-rose-400 hover:text-rose-300"
                        >
                          Remove PNG
                        </button>
                      )}
                    </div>

                    <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-rose-600/10 px-3 py-2 text-xs font-semibold text-zinc-100 hover:bg-rose-600/20">
                      <Upload className="h-4 w-4 text-rose-400" />
                      <span>{overlayDataUrl ? 'Replace PNG Overlay' : 'Upload PNG Overlay'}</span>
                      <input
                        type="file"
                        accept="image/png,image/svg+xml,image/webp"
                        onChange={(e) => handleUploadFile(e, 'overlay')}
                        className="hidden"
                      />
                    </label>

                    {overlayDataUrl && (
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            disabled={isDetecting}
                            onClick={() => runPngAnalysis(overlayDataUrl, alphaThreshold, false)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-rose-600" />
                            <span>{isDetecting ? 'Detecting...' : 'Re-Detect Cutouts'}</span>
                          </button>
                          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                            {alphaThreshold}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={20}
                          max={220}
                          value={alphaThreshold}
                          onChange={(e) => setAlphaThreshold(Number(e.target.value))}
                          className="booth-slider w-full"
                          aria-label="Transparent cutout detection sensitivity"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
          </div>
        </div>
      )}

      {/* Floating Bottom Quick-Tab Dock */}
      <div className="fixed inset-x-3 bottom-3 z-30 flex justify-center sm:bottom-4">
        <div className="inline-flex max-w-full items-center gap-1 rounded-2xl border border-white/12 bg-zinc-950/75 p-1 backdrop-blur-xl shadow-2xl sm:gap-1.5">
          {(
            [
              { id: 'layout', label: 'Layout', icon: LayoutGrid },
              { id: 'text', label: 'Text', icon: Type },
              { id: 'images', label: 'Images', icon: ImageIcon },
              { id: 'background', label: 'Backdrop', icon: Palette },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = isInspectorOpen && editorTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (isInspectorOpen && editorTab === tab.id) {
                    setIsInspectorOpen(false);
                  } else {
                    setEditorTab(tab.id);
                    setIsInspectorOpen(true);
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-rose-600 text-white shadow'
                    : 'text-zinc-300 hover:bg-zinc-800/80 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

type CanvasAlignAction = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom';

const CanvasAlignBar: React.FC<{ onAlign: (dir: CanvasAlignAction) => void }> = ({
  onAlign,
}) => {
  const buttons: { id: CanvasAlignAction; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'left', label: 'Align left edge', icon: AlignStartVertical },
    { id: 'center-x', label: 'Center horizontally', icon: AlignCenterVertical },
    { id: 'right', label: 'Align right edge', icon: AlignEndVertical },
    { id: 'top', label: 'Align top edge', icon: AlignStartHorizontal },
    { id: 'center-y', label: 'Center vertically', icon: AlignCenterHorizontal },
    { id: 'bottom', label: 'Align bottom edge', icon: AlignEndHorizontal },
  ];

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] font-medium text-zinc-400">Align</span>
      <div className="grid grid-cols-6 gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
        {buttons.map((btn) => {
          const Icon = btn.icon;
          return (
            <button
              key={btn.id}
              type="button"
              title={btn.label}
              aria-label={btn.label}
              onClick={() => onAlign(btn.id)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          );
        })}
      </div>
    </div>
  );
};

interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

const NumberField: React.FC<NumberFieldProps> = ({
  label,
  value,
  min,
  max,
  step,
  onChange,
}) => (
  <div>
    <label className="mb-0.5 block font-mono text-[10px] text-zinc-400">{label}</label>
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-100 tabular-nums focus:border-rose-500 focus:outline-none"
    />
  </div>
);

const LiveVideoTile: React.FC<{ stream: MediaStream }> = ({ stream }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (el && stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    }
  }, [stream]);

  return (
    <video
      ref={videoRef}
      playsInline
      muted
      autoPlay
      className="h-full w-full -scale-x-100 object-cover"
    />
  );
};
