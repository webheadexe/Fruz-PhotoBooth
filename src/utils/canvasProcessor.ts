import {
  CapturedPhoto,
  FilterSettings,
  PaperSizeId,
  PhotoTemplate,
  PrintConfig,
  TemplateBackdropTransform,
  TemplateImageLayer,
  TemplateSlot,
  TemplateTextLayer,
} from '../types/booth';

export function buildCssFilterString(filter: FilterSettings): string {
  const parts: string[] = [
    `brightness(${filter.brightness}%)`,
    `contrast(${filter.contrast}%)`,
    `saturate(${filter.saturation}%)`,
  ];
  if (filter.grayscale > 0) parts.push(`grayscale(${filter.grayscale}%)`);
  if (filter.sepia > 0) parts.push(`sepia(${filter.sepia}%)`);
  if (filter.softGlow > 0) {
    // Subtle bloom handled in composite; tiny live preview softening if strong
    const blurPx = (filter.softGlow / 40) * 0.6;
    if (blurPx > 0.05) parts.push(`blur(${blurPx.toFixed(2)}px)`);
  }
  return parts.join(' ');
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src) && !src.startsWith(window.location.origin)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Draws a source image or video frame into a target canvas rect with cover-crop, zoom/pan, and real-time filters.
 */
export function drawFilteredFrame(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  dx: number,
  dy: number,
  dWidth: number,
  dHeight: number,
  filter: FilterSettings,
  options?: {
    zoom?: number;
    offsetX?: number;
    offsetY?: number;
    mirror?: boolean;
    borderRadiusPx?: number;
    includeGrain?: boolean;
  }
): void {
  const srcWidth =
    source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const srcHeight =
    source instanceof HTMLVideoElement ? source.videoHeight : source.height;

  if (!srcWidth || !srcHeight || dWidth <= 0 || dHeight <= 0) return;

  const zoom = options?.zoom ?? 1;
  const offsetX = options?.offsetX ?? 0;
  const offsetY = options?.offsetY ?? 0;
  const mirror = options?.mirror ?? false;
  const radius = options?.borderRadiusPx ?? 0;

  ctx.save();

  // Rounded clip path
  if (radius > 0) {
    ctx.beginPath();
    ctx.roundRect(dx, dy, dWidth, dHeight, radius);
    ctx.clip();
  } else {
    ctx.beginPath();
    ctx.rect(dx, dy, dWidth, dHeight);
    ctx.clip();
  }

  // Cover-fit crop calculation
  const targetRatio = dWidth / dHeight;
  const sourceRatio = srcWidth / srcHeight;

  let cropW = srcWidth;
  let cropH = srcHeight;
  if (sourceRatio > targetRatio) {
    cropW = srcHeight * targetRatio;
  } else {
    cropH = srcWidth / targetRatio;
  }

  // Apply zoom
  const zoomedW = cropW / zoom;
  const zoomedH = cropH / zoom;

  const maxShiftX = (srcWidth - zoomedW) / 2;
  const maxShiftY = (srcHeight - zoomedH) / 2;

  const sx = (srcWidth - zoomedW) / 2 - (offsetX / 50) * maxShiftX;
  const sy = (srcHeight - zoomedH) / 2 - (offsetY / 50) * maxShiftY;

  const clampedSx = Math.max(0, Math.min(srcWidth - zoomedW, sx));
  const clampedSy = Math.max(0, Math.min(srcHeight - zoomedH, sy));

  // Base CSS/Canvas filter
  ctx.filter = buildCssFilterString(filter);

  if (mirror) {
    ctx.translate(dx + dWidth, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(source, clampedSx, clampedSy, zoomedW, zoomedH, 0, 0, dWidth, dHeight);
  } else {
    ctx.drawImage(source, clampedSx, clampedSy, zoomedW, zoomedH, dx, dy, dWidth, dHeight);
  }

  ctx.filter = 'none';

  // Soft glow bloom pass
  if (filter.softGlow > 0) {
    ctx.save();
    ctx.globalAlpha = (filter.softGlow / 100) * 0.65;
    ctx.globalCompositeOperation = 'screen';
    ctx.filter = `blur(${Math.max(4, Math.round(dWidth * 0.02))}px) brightness(115%)`;
    if (mirror) {
      ctx.drawImage(source, clampedSx, clampedSy, zoomedW, zoomedH, 0, 0, dWidth, dHeight);
    } else {
      ctx.drawImage(source, clampedSx, clampedSy, zoomedW, zoomedH, dx, dy, dWidth, dHeight);
    }
    ctx.restore();
  }

  // Reset transform before overlay passes
  if (mirror) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Re-apply clip in untransformed coords
    ctx.restore();
    ctx.save();
    if (radius > 0) {
      ctx.beginPath();
      ctx.roundRect(dx, dy, dWidth, dHeight, radius);
      ctx.clip();
    } else {
      ctx.beginPath();
      ctx.rect(dx, dy, dWidth, dHeight);
      ctx.clip();
    }
  }

  // Warmth / Color Temperature pass
  if (filter.warmth !== 0) {
    ctx.save();
    if (filter.warmth > 0) {
      ctx.fillStyle = `rgba(255, 165, 70, ${(filter.warmth / 50) * 0.18})`;
      ctx.globalCompositeOperation = 'soft-light';
    } else {
      ctx.fillStyle = `rgba(70, 155, 255, ${(Math.abs(filter.warmth) / 50) * 0.18})`;
      ctx.globalCompositeOperation = 'soft-light';
    }
    ctx.fillRect(dx, dy, dWidth, dHeight);
    ctx.restore();
  }

  // Lifted Blacks / Matte Fade pass
  if (filter.fade > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(34, 32, 38, ${(filter.fade / 40) * 0.24})`;
    ctx.globalCompositeOperation = 'lighten';
    ctx.fillRect(dx, dy, dWidth, dHeight);
    ctx.restore();
  }

  // Radial Vignette pass
  if (filter.vignette > 0) {
    ctx.save();
    const cx = dx + dWidth / 2;
    const cy = dy + dHeight / 2;
    const outerR = Math.hypot(dWidth / 2, dHeight / 2);
    const grad = ctx.createRadialGradient(cx, cy, outerR * 0.35, cx, cy, outerR);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${(filter.vignette / 80) * 0.65})`);
    ctx.fillStyle = grad;
    ctx.fillRect(dx, dy, dWidth, dHeight);
    ctx.restore();
  }

  // Procedural Film Grain pass (enabled for final print/preview composites)
  if (options?.includeGrain && filter.grain > 0) {
    applyFilmGrain(ctx, dx, dy, dWidth, dHeight, filter.grain);
  }

  ctx.restore();
}

function applyFilmGrain(
  ctx: CanvasRenderingContext2D,
  dx: number,
  dy: number,
  width: number,
  height: number,
  grainAmount: number
): void {
  // Fast tiled noise pattern so high-res 300 DPI canvases stay snappy
  const tileSize = 128;
  const noiseCanvas = document.createElement('canvas');
  noiseCanvas.width = tileSize;
  noiseCanvas.height = tileSize;
  const nCtx = noiseCanvas.getContext('2d');
  if (!nCtx) return;

  const imgData = nCtx.createImageData(tileSize, tileSize);
  const data = imgData.data;
  const intensity = (grainAmount / 50) * 58;

  for (let i = 0; i < data.length; i += 4) {
    const val = 128 + (Math.random() - 0.5) * intensity * 2;
    data[i] = val;
    data[i + 1] = val;
    data[i + 2] = val;
    data[i + 3] = 255;
  }
  nCtx.putImageData(imgData, 0, 0);

  const pattern = ctx.createPattern(noiseCanvas, 'repeat');
  if (!pattern) return;

  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = pattern;
  ctx.fillRect(dx, dy, width, height);
  ctx.restore();
}

function formatDateStamp(): string {
  const now = new Date();
  return now.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  }).toUpperCase();
}

/**
 * Renders a single template instance (either 2x6, 4x6, 6x4, or 5x7) onto a target region of a canvas.
 */
async function renderTemplateRegion(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  regionW: number,
  regionH: number,
  template: PhotoTemplate,
  photos: Record<string, CapturedPhoto>,
  globalFilter: FilterSettings,
  printConfig: PrintConfig,
  loadedImages: Map<string, HTMLImageElement>
): Promise<void> {
  ctx.save();
  ctx.beginPath();
  ctx.rect(originX, originY, regionW, regionH);
  ctx.clip();

  // 1. Background Fill
  ctx.fillStyle = template.backgroundColor || '#FAF9F6';
  ctx.fillRect(originX, originY, regionW, regionH);

  // 2. Optional User Background Graphic
  if (template.backgroundImageDataUrl) {
    const bgImg = loadedImages.get(template.backgroundImageDataUrl);
    if (bgImg) {
      drawCoverImage(
        ctx,
        bgImg,
        originX,
        originY,
        regionW,
        regionH,
        template.backgroundTransform
      );
    }
  }

  // 3. Unified Z-Ordered Layer Queue (Slots = z 10, PNG Overlay = z 20, Image/Text layers = custom zIndex)
  type LayerRenderItem =
    | { kind: 'slots'; z: number; order: number }
    | { kind: 'overlay'; z: number; order: number }
    | { kind: 'image'; z: number; order: number; layer: TemplateImageLayer }
    | { kind: 'text'; z: number; order: number; layer: TemplateTextLayer };

  const renderQueue: LayerRenderItem[] = [
    { kind: 'slots', z: 10, order: 0 },
  ];

  if (template.overlayImageDataUrl) {
    renderQueue.push({ kind: 'overlay', z: 20, order: 1 });
  }

  (template.imageLayers || []).forEach((layer, idx) => {
    renderQueue.push({
      kind: 'image',
      z: layer.zIndex ?? 15,
      order: 10 + idx,
      layer,
    });
  });

  (template.textLayers || []).forEach((layer, idx) => {
    renderQueue.push({
      kind: 'text',
      z: layer.zIndex ?? 30,
      order: 100 + idx,
      layer,
    });
  });

  renderQueue.sort((a, b) => (a.z !== b.z ? a.z - b.z : a.order - b.order));

  for (const item of renderQueue) {
    if (item.kind === 'slots') {
      for (let i = 0; i < template.slots.length; i++) {
        const slot = template.slots[i];
        const sx = originX + (slot.x / 100) * regionW;
        const sy = originY + (slot.y / 100) * regionH;
        const sw = (slot.width / 100) * regionW;
        const sh = (slot.height / 100) * regionH;
        const radiusPx = (slot.borderRadius / 100) * Math.min(sw, sh);

        const photo = photos[slot.id];

        ctx.save();
        if (slot.rotation) {
          const cx = sx + sw / 2;
          const cy = sy + sh / 2;
          ctx.translate(cx, cy);
          ctx.rotate((slot.rotation * Math.PI) / 180);
          ctx.translate(-cx, -cy);
        }

        if (photo && loadedImages.has(photo.dataUrl)) {
          const img = loadedImages.get(photo.dataUrl)!;
          drawFilteredFrame(ctx, img, sx, sy, sw, sh, globalFilter, {
            zoom: photo.zoom,
            offsetX: photo.offsetX,
            offsetY: photo.offsetY,
            borderRadiusPx: radiusPx,
            includeGrain: true,
          });
        } else {
          ctx.beginPath();
          if (radiusPx > 0) {
            ctx.roundRect(sx, sy, sw, sh, radiusPx);
          } else {
            ctx.rect(sx, sy, sw, sh);
          }
          ctx.fillStyle =
            template.themeStyle === 'darkroom' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
          ctx.fill();
          ctx.strokeStyle =
            template.themeStyle === 'darkroom' ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.14)';
          ctx.lineWidth = Math.max(1, regionW * 0.002);
          ctx.stroke();

          ctx.fillStyle =
            template.themeStyle === 'darkroom' ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)';
          ctx.font = `600 ${Math.round(Math.min(sw, sh) * 0.14)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`0${i + 1}`, sx + sw / 2, sy + sh / 2);
        }
        ctx.restore();
      }
    } else if (item.kind === 'overlay' && template.overlayImageDataUrl) {
      const overlayImg = loadedImages.get(template.overlayImageDataUrl);
      if (overlayImg) {
        ctx.drawImage(overlayImg, originX, originY, regionW, regionH);
      }
    } else if (item.kind === 'image') {
      const { layer } = item;
      const layerImg = loadedImages.get(layer.dataUrl);
      if (layerImg) {
        const cx = originX + (layer.x / 100) * regionW;
        const cy = originY + (layer.y / 100) * regionH;
        const baseW = (layer.width / 100) * regionW;
        const ratio =
          layer.aspectRatio || layerImg.width / Math.max(1, layerImg.height) || 1;
        const baseH = baseW / Math.max(0.05, ratio);
        const drawW = baseW * (layer.scale ?? 1);
        const drawH = baseH * (layer.scale ?? 1);

        ctx.save();
        ctx.globalAlpha = layer.opacity ?? 1;
        ctx.translate(cx, cy);
        if (layer.rotation) {
          ctx.rotate((layer.rotation * Math.PI) / 180);
        }
        ctx.drawImage(layerImg, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      }
    } else if (item.kind === 'text') {
      const { layer } = item;
      if (!layer.text) continue;
      const cx = originX + (layer.x / 100) * regionW;
      const cy = originY + (layer.y / 100) * regionH;
      const fontSizePx = ((layer.fontSize || 6) / 100) * regionW * (layer.scale ?? 1);
      const stylePart = layer.italic ? 'italic' : 'normal';
      const weightPart = layer.bold ? '700' : '400';

      ctx.save();
      ctx.translate(cx, cy);
      if (layer.rotation) {
        ctx.rotate((layer.rotation * Math.PI) / 180);
      }
      ctx.font = `${stylePart} ${weightPart} ${fontSizePx}px "${layer.fontFamily}", sans-serif`;
      ctx.fillStyle = layer.color || '#18181B';
      ctx.textAlign = layer.align || 'center';
      ctx.textBaseline = 'middle';

      const lines = layer.text.split('\n');
      const lineHeight = fontSizePx * 1.18;
      const startY = -((lines.length - 1) * lineHeight) / 2;
      lines.forEach((line, idx) => {
        ctx.fillText(line, 0, startY + idx * lineHeight);
      });
      ctx.restore();
    }
  }

  // 4. Legacy Typography Footer (shown if template has titleText or guest typed customCaption)
  const caption = printConfig.customCaption.trim() || template.titleText.trim();
  const hasCustomTextLayers = Boolean(template.textLayers && template.textLayers.length > 0);
  const hasFooterSpace =
    (!template.overlayImageDataUrl && !hasCustomTextLayers) ||
    Boolean(printConfig.customCaption.trim());

  if (hasFooterSpace && (caption || (printConfig.includeDate && template.showDateStamp && !hasCustomTextLayers))) {
    const isStrip = template.paperSize === '2x6';
    const isLandscape = template.widthIn > template.heightIn;

    const titleFontSize = isStrip
      ? Math.round(regionW * 0.062)
      : isLandscape
      ? Math.round(regionH * 0.036)
      : Math.round(regionW * 0.038);

    const subFontSize = Math.round(titleFontSize * 0.68);
    const footerCenterY = isStrip ? originY + regionH * 0.945 : originY + regionH * 0.925;

    ctx.fillStyle = template.textColor || '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (caption) {
      ctx.font = `700 ${titleFontSize}px "Bricolage Grotesque", sans-serif`;
      ctx.fillText(caption, originX + regionW / 2, footerCenterY - subFontSize * 0.55);
    }

    const metaParts: string[] = [];
    if (template.subtitleText && !printConfig.customCaption.trim()) {
      metaParts.push(template.subtitleText);
    }
    if (printConfig.includeDate && template.showDateStamp) {
      metaParts.push(formatDateStamp());
    }

    if (metaParts.length > 0) {
      ctx.globalAlpha = 0.68;
      ctx.font = `500 ${subFontSize}px "JetBrains Mono", monospace`;
      ctx.fillText(
        metaParts.join(' · '),
        originX + regionW / 2,
        caption ? footerCenterY + titleFontSize * 0.65 : footerCenterY
      );
      ctx.globalAlpha = 1;
    }
  }

  ctx.restore();
}

export function getBackdropImageStyle(
  containerAspectRatio: number,
  transform?: TemplateBackdropTransform
): { usesCoverBox: boolean; style: Record<string, string | number> } {
  const x = transform?.x ?? 0;
  const y = transform?.y ?? 0;
  const scale = transform?.scale ?? 1;
  const rotation = transform?.rotation ?? 0;
  const imgRatio = transform?.aspectRatio;

  if (imgRatio && imgRatio > 0 && containerAspectRatio > 0) {
    const widthPct =
      imgRatio > containerAspectRatio ? (imgRatio / containerAspectRatio) * 100 : 100;
    const heightPct =
      imgRatio > containerAspectRatio ? 100 : (containerAspectRatio / imgRatio) * 100;
    return {
      usesCoverBox: true,
      style: {
        left: `${50 + x}%`,
        top: `${50 + y}%`,
        width: `${widthPct}%`,
        height: `${heightPct}%`,
        transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`,
      },
    };
  }

  return {
    usesCoverBox: false,
    style: {
      transform: `translate(${x}%, ${y}%) rotate(${rotation}deg) scale(${scale})`,
    },
  };
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dWidth: number,
  dHeight: number,
  transform?: TemplateBackdropTransform
): void {
  const targetRatio = dWidth / dHeight;
  const sourceRatio = img.width / Math.max(1, img.height);
  let coverW = dWidth;
  let coverH = dHeight;
  if (sourceRatio > targetRatio) {
    coverW = dHeight * sourceRatio;
    coverH = dHeight;
  } else {
    coverW = dWidth;
    coverH = dWidth / sourceRatio;
  }

  const offsetX = ((transform?.x ?? 0) / 100) * dWidth;
  const offsetY = ((transform?.y ?? 0) / 100) * dHeight;
  const scale = transform?.scale ?? 1;
  const rotation = transform?.rotation ?? 0;

  const cx = dx + dWidth / 2 + offsetX;
  const cy = dy + dHeight / 2 + offsetY;

  ctx.save();
  ctx.translate(cx, cy);
  if (rotation) {
    ctx.rotate((rotation * Math.PI) / 180);
  }
  if (scale !== 1) {
    ctx.scale(scale, scale);
  }
  ctx.drawImage(img, -coverW / 2, -coverH / 2, coverW, coverH);
  ctx.restore();
}

/**
 * Generates a full composite canvas for screen preview (e.g. 150 DPI) or physical print (300 DPI).
 */
export async function renderCompositeSheet(
  template: PhotoTemplate,
  photos: Record<string, CapturedPhoto>,
  globalFilter: FilterSettings,
  printConfig: PrintConfig,
  dpi = 150
): Promise<HTMLCanvasElement> {
  const isDoubleStrip = template.paperSize === '2x6' && printConfig.doubleStripOn4x6;
  const sheetWidthIn = isDoubleStrip ? 4 : template.widthIn;
  const sheetHeightIn = isDoubleStrip ? 6 : template.heightIn;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sheetWidthIn * dpi);
  canvas.height = Math.round(sheetHeightIn * dpi);

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Preload all needed images in parallel & ensure web fonts are ready
  const urls = new Set<string>();
  if (template.backgroundImageDataUrl) urls.add(template.backgroundImageDataUrl);
  if (template.overlayImageDataUrl) urls.add(template.overlayImageDataUrl);
  (template.imageLayers || []).forEach((layer) => {
    if (layer?.dataUrl) urls.add(layer.dataUrl);
  });
  Object.values(photos).forEach((p) => {
    if (p?.dataUrl) urls.add(p.dataUrl);
  });

  const loadedImages = new Map<string, HTMLImageElement>();
  await Promise.all([
    document.fonts?.ready?.catch(() => undefined),
    ...Array.from(urls).map(async (url) => {
      try {
        const img = await loadImage(url);
        loadedImages.set(url, img);
      } catch {
        // Ignore broken image load gracefully
      }
    }),
  ]);

  if (isDoubleStrip) {
    const halfW = canvas.width / 2;
    await renderTemplateRegion(
      ctx,
      0,
      0,
      halfW,
      canvas.height,
      template,
      photos,
      globalFilter,
      printConfig,
      loadedImages
    );
    await renderTemplateRegion(
      ctx,
      halfW,
      0,
      halfW,
      canvas.height,
      template,
      photos,
      globalFilter,
      printConfig,
      loadedImages
    );

    // Subtle center cut guideline when double-strip mode is active
    ctx.save();
    ctx.strokeStyle = 'rgba(128,128,128,0.45)';
    ctx.lineWidth = Math.max(1, dpi * 0.006);
    ctx.setLineDash([dpi * 0.06, dpi * 0.06]);
    ctx.beginPath();
    ctx.moveTo(halfW, 0);
    ctx.lineTo(halfW, canvas.height);
    ctx.stroke();
    ctx.restore();
  } else {
    await renderTemplateRegion(
      ctx,
      0,
      0,
      canvas.width,
      canvas.height,
      template,
      photos,
      globalFilter,
      printConfig,
      loadedImages
    );
  }

  // Optional corner crop marks for precision trimming
  if (printConfig.showCropMarks) {
    const markLen = Math.round(dpi * 0.14);
    const inset = Math.round(dpi * 0.04);
    ctx.save();
    ctx.strokeStyle = 'rgba(160, 160, 170, 0.75)';
    ctx.lineWidth = Math.max(1, Math.round(dpi * 0.006));

    const drawCorner = (x: number, y: number, dx: number, dy: number) => {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + dx * markLen, y);
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + dy * markLen);
      ctx.stroke();
    };

    drawCorner(inset, inset, 1, 1);
    drawCorner(canvas.width - inset, inset, -1, 1);
    drawCorner(inset, canvas.height - inset, 1, -1);
    drawCorner(canvas.width - inset, canvas.height - inset, -1, -1);
    ctx.restore();
  }

  return canvas;
}

export interface AnalyzedPngTemplate {
  slots: TemplateSlot[];
  naturalWidth: number;
  naturalHeight: number;
  suggestedPaperSize: PaperSizeId;
}

export function suggestPaperSizeFromRatio(width: number, height: number): PaperSizeId {
  const ratio = width / Math.max(1, height);
  if (ratio < 0.52) return '2x6';
  if (Math.abs(ratio - 1) <= 0.1) return '4x4';
  if (ratio > 1.1) {
    return Math.abs(ratio - 7 / 5) < Math.abs(ratio - 6 / 4) ? '7x5' : '6x4';
  }
  const candidates: { id: PaperSizeId; r: number }[] = [
    { id: '4x6', r: 4 / 6 },
    { id: '5x7', r: 5 / 7 },
    { id: '8x10', r: 8 / 10 },
  ];
  candidates.sort((a, b) => Math.abs(a.r - ratio) - Math.abs(b.r - ratio));
  return candidates[0].id;
}

/**
 * Computer-vision helper: scans an uploaded PNG template's alpha channel
 * to automatically detect transparent cutout windows as TemplateSlots
 * and infer physical paper orientation.
 */
export async function analyzeUploadedPngTemplate(
  dataUrl: string,
  alphaThreshold = 95
): Promise<AnalyzedPngTemplate> {
  const img = await loadImage(dataUrl);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  const suggestedPaperSize = suggestPaperSizeFromRatio(naturalWidth, naturalHeight);

  // Downsample to a fast analysis grid (~280px max dimension)
  const maxDim = 280;
  const scale = Math.min(maxDim / naturalWidth, maxDim / naturalHeight, 1);
  const w = Math.max(20, Math.round(naturalWidth * scale));
  const h = Math.max(20, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { slots: [], naturalWidth, naturalHeight, suggestedPaperSize };
  }

  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const visited = new Uint8Array(w * h);
  const isTransparent = (idx: number) => data[idx * 4 + 3] < alphaThreshold;

  const detectedBoxes: { minX: number; minY: number; maxX: number; maxY: number; area: number }[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const startIdx = y * w + x;
      if (visited[startIdx] || !isTransparent(startIdx)) continue;

      // BFS flood-fill connected transparent region
      const queue: number[] = [startIdx];
      visited[startIdx] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;

      while (queue.length > 0) {
        const curr = queue.pop()!;
        const cx = curr % w;
        const cy = Math.floor(curr / w);
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          cx > 0 ? curr - 1 : -1,
          cx < w - 1 ? curr + 1 : -1,
          cy > 0 ? curr - w : -1,
          cy < h - 1 ? curr + w : -1,
        ];
        for (const n of neighbors) {
          if (n >= 0 && !visited[n] && isTransparent(n)) {
            visited[n] = 1;
            queue.push(n);
          }
        }
      }

      // Filter out tiny stray holes or full-canvas empty frame
      const areaRatio = area / (w * h);
      const boxW = (maxX - minX + 1) / w;
      const boxH = (maxY - minY + 1) / h;
      if (areaRatio >= 0.02 && areaRatio <= 0.88 && boxW >= 0.09 && boxH >= 0.07) {
        detectedBoxes.push({ minX, minY, maxX, maxY, area });
      }
    }
  }

  // Sort top-to-bottom (row-grouped), left-to-right
  detectedBoxes.sort((a, b) => {
    const rowDiff = a.minY - b.minY;
    if (Math.abs(rowDiff) > h * 0.08) return rowDiff;
    return a.minX - b.minX;
  });

  // Expand slightly (0.7% bleed) so photo edges tuck cleanly behind decorative PNG borders/flourishes
  const slots: TemplateSlot[] = detectedBoxes.slice(0, 8).map((box, index) => {
    const xPct = Math.max(0, (box.minX / w) * 100 - 0.6);
    const yPct = Math.max(0, (box.minY / h) * 100 - 0.6);
    const wPct = Math.min(100 - xPct, ((box.maxX - box.minX + 1) / w) * 100 + 1.2);
    const hPct = Math.min(100 - yPct, ((box.maxY - box.minY + 1) / h) * 100 + 1.2);

    return {
      id: `slot-${index + 1}`,
      x: Number(xPct.toFixed(1)),
      y: Number(yPct.toFixed(1)),
      width: Number(wPct.toFixed(1)),
      height: Number(hPct.toFixed(1)),
      borderRadius: 0,
    };
  });

  return { slots, naturalWidth, naturalHeight, suggestedPaperSize };
}

export async function detectTransparentSlotsFromPng(dataUrl: string): Promise<TemplateSlot[]> {
  const res = await analyzeUploadedPngTemplate(dataUrl);
  return res.slots;
}
