import React from 'react';
import { PhotoTemplate } from '../types/booth';
import { getBackdropImageStyle } from '../utils/canvasProcessor';

interface TemplatePreviewPaperProps {
  template: PhotoTemplate;
  maxHeightPx?: number;
  maxWidthPx?: number;
  sampleImages?: string[];
}

export const TemplatePreviewPaper: React.FC<TemplatePreviewPaperProps> = ({
  template,
  maxHeightPx = 220,
  maxWidthPx = 240,
  sampleImages = [],
}) => {
  const aspectRatio = template.widthIn / template.heightIn;
  const computedHeight = maxHeightPx;
  const computedWidth = Math.round(computedHeight * aspectRatio);

  // Constrain wide landscape sheets so they fit gracefully in cards
  const finalWidth = computedWidth > maxWidthPx ? maxWidthPx : computedWidth;
  const finalHeight =
    computedWidth > maxWidthPx ? Math.round(maxWidthPx / aspectRatio) : computedHeight;

  const isDarkPaper = template.themeStyle === 'darkroom';
  const hasCustomTextLayers = Boolean(template.textLayers && template.textLayers.length > 0);
  const backdropStyle = getBackdropImageStyle(aspectRatio, template.backgroundTransform);

  return (
    <div
      className="relative overflow-hidden shadow-lg select-none border border-black/10"
      style={{
        width: `${finalWidth}px`,
        height: `${finalHeight}px`,
        backgroundColor: template.backgroundColor,
      }}
    >
      {template.backgroundImageDataUrl && (
        <img
          src={template.backgroundImageDataUrl}
          alt=""
          referrerPolicy="no-referrer"
          className={
            backdropStyle.usesCoverBox
              ? 'pointer-events-none absolute z-0 max-w-none select-none'
              : 'pointer-events-none absolute inset-0 z-0 h-full w-full object-cover select-none'
          }
          style={backdropStyle.style}
        />
      )}

      {/* Photo Slots at zIndex 10 */}
      {template.slots.map((slot, idx) => {
        const sampleSrc = sampleImages[idx % sampleImages.length];
        return (
          <div
            key={slot.id}
            className="absolute overflow-hidden flex items-center justify-center"
            style={{
              left: `${slot.x}%`,
              top: `${slot.y}%`,
              width: `${slot.width}%`,
              height: `${slot.height}%`,
              borderRadius: `${slot.borderRadius}%`,
              transform: slot.rotation ? `rotate(${slot.rotation}deg)` : undefined,
              zIndex: 10,
              backgroundColor: isDarkPaper ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.08)',
              border: isDarkPaper
                ? '1px solid rgba(255,255,255,0.14)'
                : '1px solid rgba(24,24,27,0.12)',
            }}
          >
            {sampleSrc ? (
              <img
                src={sampleSrc}
                alt={`Frame ${idx + 1}`}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover opacity-90"
              />
            ) : (
              <span
                className="font-mono text-[10px] font-semibold tabular-nums"
                style={{ color: template.textColor, opacity: 0.45 }}
              >
                0{idx + 1}
              </span>
            )}
          </div>
        );
      })}

      {/* PNG Frame Overlay at zIndex 20 */}
      {template.overlayImageDataUrl && (
        <img
          src={template.overlayImageDataUrl}
          alt="Template overlay"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full object-fill"
          style={{ zIndex: 20 }}
        />
      )}

      {/* Custom Inserted Image Layers */}
      {(template.imageLayers || []).map((layer) => (
        <img
          key={layer.id}
          src={layer.dataUrl}
          alt={layer.name}
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute max-w-none select-none"
          style={{
            left: `${layer.x}%`,
            top: `${layer.y}%`,
            width: `${layer.width}%`,
            aspectRatio: `${layer.aspectRatio || 1}`,
            opacity: layer.opacity ?? 1,
            zIndex: layer.zIndex ?? 15,
            transform: `translate(-50%, -50%) rotate(${layer.rotation || 0}deg) scale(${
              layer.scale ?? 1
            })`,
          }}
        />
      ))}

      {/* Custom Multi-Text Layers */}
      {(template.textLayers || []).map((layer) => {
        const fontPx = ((layer.fontSize || 6) / 100) * finalWidth;
        const align = layer.align || 'center';
        const tx = align === 'left' ? '0%' : align === 'right' ? '-100%' : '-50%';
        const origin =
          align === 'left' ? 'left center' : align === 'right' ? 'right center' : 'center center';
        return (
          <div
            key={layer.id}
            className="pointer-events-none absolute whitespace-pre-wrap leading-[1.18]"
            style={{
              left: `${layer.x}%`,
              top: `${layer.y}%`,
              zIndex: layer.zIndex ?? 30,
              fontFamily: `"${layer.fontFamily}", sans-serif`,
              fontSize: `${fontPx}px`,
              fontWeight: layer.bold ? 700 : 400,
              fontStyle: layer.italic ? 'italic' : 'normal',
              color: layer.color || '#18181B',
              textAlign: align,
              transformOrigin: origin,
              transform: `translate(${tx}, -50%) rotate(${layer.rotation || 0}deg) scale(${
                layer.scale ?? 1
              })`,
            }}
          >
            {layer.text}
          </div>
        );
      })}

      {/* Legacy footer fallback */}
      {!template.overlayImageDataUrl && !hasCustomTextLayers && template.titleText && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-[3%] flex flex-col items-center justify-center px-2 text-center"
          style={{ color: template.textColor, zIndex: 30 }}
        >
          <span className="font-display text-[8px] font-bold tracking-wider uppercase truncate max-w-full">
            {template.titleText}
          </span>
        </div>
      )}
    </div>
  );
};
