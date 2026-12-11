import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  FolderCheck,
  ImagePlus,
  Layers,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { DEFAULT_FILTER, SAMPLE_PORTRAITS } from '../data/presets';
import { BoothSettings, CapturedPhoto, PhotoTemplate } from '../types/booth';
import { drawFilteredFrame, getBackdropImageStyle } from '../utils/canvasProcessor';
import { playCountdownBeep, playShutterSound } from '../utils/sound';

interface CaptureStudioProps {
  template: PhotoTemplate;
  photos: Record<string, CapturedPhoto>;
  settings: BoothSettings;
  savedExportsCount: number;
  isLocked?: boolean;
  onCaptureBusyChange?: (busy: boolean) => void;
  onCaptureSlot: (slotId: string, dataUrl: string) => void;
  onClearAllPhotos: () => void;
  onLoadSamplePhotos: () => void;
  onOpenSavedCaptures: () => void;
  onPrepareAutoSave: () => Promise<void>;
  onSessionAutoAdvance: (
    target: 'print',
    completedPhotos: Record<string, CapturedPhoto>
  ) => void;
  onAutoDownloadAndReset: (capturedPhotos: Record<string, CapturedPhoto>) => Promise<void>;
  onRestartSession: () => void;
}

type CameraStatus = 'initializing' | 'ready' | 'denied' | 'unavailable';
type ActiveDrawer = 'none' | 'frames';

const POSE_PROMPTS = [
  'Strike a pose!',
  'Big smile!',
  'Show your silly side!',
  'One last stunner!',
];

export const CaptureStudio: React.FC<CaptureStudioProps> = ({
  template,
  photos,
  settings,
  savedExportsCount,
  isLocked = false,
  onCaptureBusyChange,
  onCaptureSlot,
  onClearAllPhotos,
  onLoadSamplePhotos,
  onOpenSavedCaptures,
  onPrepareAutoSave,
  onSessionAutoAdvance,
  onAutoDownloadAndReset,
  onRestartSession,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewfinderCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('initializing');
  const [activeStream, setActiveStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string>('');
  const [selectedTargetSlotId, setSelectedTargetSlotId] = useState<string | null>(null);
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>('none');

  const [isShooting, setIsShooting] = useState<boolean>(false);
  const [isAutoSaving, setIsAutoSaving] = useState<boolean>(false);
  const [countdownValue, setCountdownValue] = useState<number | null>(null);
  const [activeSlotTarget, setActiveSlotTarget] = useState<string | null>(null);
  const [flashVisible, setFlashVisible] = useState<boolean>(false);

  const sequenceAbortRef = useRef<boolean>(false);

  const mirror = settings.mirrorCamera;
  const soundEnabled = settings.shutterSound;
  const countdownSec = settings.countdownSec;

  const capturedCount = template.slots.filter((s) => Boolean(photos[s.id])).length;
  const allSlotsCaptured = capturedCount === template.slots.length;
  const isHudHidden = isShooting || isAutoSaving;

  const stopStream = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setActiveStream(null);
  }, []);

  const startCamera = useCallback(
    async (deviceId?: string) => {
      stopStream();
      setCameraStatus('initializing');
      setCameraError('');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('unavailable');
        setCameraError('Camera access is not supported in this browser.');
        return;
      }

      const openStream = async (targetId?: string) => {
        const constraints: MediaStreamConstraints = {
          video: targetId
            ? { deviceId: { exact: targetId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            : { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        };
        return navigator.mediaDevices.getUserMedia(constraints);
      };

      try {
        let stream: MediaStream;
        try {
          stream = await openStream(deviceId || undefined);
        } catch (firstErr) {
          const firstName = firstErr instanceof Error ? firstErr.name : '';
          if (deviceId && (firstName === 'OverconstrainedError' || firstName === 'NotFoundError')) {
            stream = await openStream(undefined);
          } else {
            throw firstErr;
          }
        }

        streamRef.current = stream;
        setActiveStream(stream);

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        setCameraStatus('ready');
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraStatus('denied');
          setCameraError('Camera permission was declined. Allow access or upload photos.');
        } else {
          setCameraStatus('unavailable');
          setCameraError('No active camera detected. Upload photos or load studio samples.');
        }
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (Object.keys(photos).length === 0) {
      setSelectedTargetSlotId(null);
    }
  }, [photos]);

  useEffect(() => {
    onCaptureBusyChange?.(isShooting || isAutoSaving);
  }, [isShooting, isAutoSaving, onCaptureBusyChange]);

  useEffect(() => {
    return () => {
      onCaptureBusyChange?.(false);
    };
  }, [onCaptureBusyChange]);

  useEffect(() => {
    if (isLocked) {
      sequenceAbortRef.current = true;
      stopStream();
      setCameraStatus('unavailable');
      return;
    }
    startCamera(settings.cameraDeviceId || undefined);

    return () => {
      sequenceAbortRef.current = true;
      stopStream();
    };
  }, [isLocked, settings.cameraDeviceId, startCamera, stopStream]);

  // Real-time 60fps viewfinder loop
  useEffect(() => {
    if (cameraStatus !== 'ready') return;

    const renderLoop = () => {
      const video = videoRef.current;
      const canvas = viewfinderCanvasRef.current;
      if (video && canvas && video.readyState >= 2) {
        const targetW = 1280;
        const targetH =
          Math.round((video.videoHeight / Math.max(1, video.videoWidth)) * targetW) || 720;

        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawFilteredFrame(ctx, video, 0, 0, canvas.width, canvas.height, DEFAULT_FILTER, {
            mirror,
            includeGrain: false,
          });
        }
      }
      rafRef.current = requestAnimationFrame(renderLoop);
    };

    rafRef.current = requestAnimationFrame(renderLoop);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [cameraStatus, mirror]);

  const captureRawFrameDataUrl = (): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return null;

    const offscreen = document.createElement('canvas');
    offscreen.width = video.videoWidth || 1280;
    offscreen.height = video.videoHeight || 960;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;

    if (mirror) {
      ctx.translate(offscreen.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, offscreen.width, offscreen.height);
    return offscreen.toDataURL('image/jpeg', 0.94);
  };

  const triggerShutterForSlot = async (slotId: string): Promise<string | null> => {
    setActiveSlotTarget(slotId);

    if (countdownSec > 0) {
      for (let sec = countdownSec; sec >= 1; sec--) {
        if (sequenceAbortRef.current) return null;
        setCountdownValue(sec);
        if (soundEnabled) playCountdownBeep(sec === 1);
        await new Promise((r) => setTimeout(r, 920));
      }
    }

    if (sequenceAbortRef.current) return null;
    setCountdownValue(null);

    const frameUrl = captureRawFrameDataUrl();
    if (!frameUrl) return null;

    if (soundEnabled) playShutterSound();
    setFlashVisible(true);
    setTimeout(() => setFlashVisible(false), 180);

    onCaptureSlot(slotId, frameUrl);
    return frameUrl;
  };

  const completeSessionWorkflow = async (
    completedPhotos: Record<string, CapturedPhoto>,
    withDelay = false
  ) => {
    if (settings.autoDownload) {
      await onPrepareAutoSave();
      setIsAutoSaving(true);
      try {
        await onAutoDownloadAndReset(completedPhotos);
      } finally {
        setIsAutoSaving(false);
      }
      return;
    }

    if (withDelay) {
      setTimeout(() => {
        onSessionAutoAdvance('print', completedPhotos);
      }, 300);
    } else {
      onSessionAutoAdvance('print', completedPhotos);
    }
  };

  const handleDoneSession = async () => {
    if (!allSlotsCaptured || isShooting || isAutoSaving) return;
    await completeSessionWorkflow(photos, false);
  };

  const handleStartBoothSession = async () => {
    if (isShooting || isAutoSaving || cameraStatus !== 'ready') return;

    if (settings.autoDownload) {
      await onPrepareAutoSave();
    }

    setActiveDrawer('none');
    sequenceAbortRef.current = false;
    setIsShooting(true);

    const emptySlots = template.slots.filter((s) => !photos[s.id]);
    const queue = emptySlots.length > 0 ? emptySlots : template.slots;

    const sessionCapturedMap: Record<string, CapturedPhoto> =
      emptySlots.length === 0 ? {} : { ...photos };

    if (emptySlots.length === 0) {
      onClearAllPhotos();
    }

    let completedAll = true;
    for (let i = 0; i < queue.length; i++) {
      if (sequenceAbortRef.current) {
        completedAll = false;
        break;
      }
      const frameUrl = await triggerShutterForSlot(queue[i].id);
      if (!frameUrl) {
        completedAll = false;
        break;
      }
      sessionCapturedMap[queue[i].id] = {
        slotId: queue[i].id,
        dataUrl: frameUrl,
        zoom: 1,
        offsetX: 0,
        offsetY: 0,
      };
      if (i < queue.length - 1) {
        await new Promise((r) => setTimeout(r, 750));
      }
    }

    setCountdownValue(null);
    setActiveSlotTarget(null);
    setIsShooting(false);

    if (completedAll && !sequenceAbortRef.current && queue.length > 0) {
      await completeSessionWorkflow(sessionCapturedMap, !settings.autoDownload);
    }
  };

  const nextEmptySlot = template.slots.find((s) => !photos[s.id]) || template.slots[0];
  const livePreviewSlotId =
    activeSlotTarget ||
    (selectedTargetSlotId && template.slots.some((s) => s.id === selectedTargetSlotId)
      ? selectedTargetSlotId
      : !allSlotsCaptured
      ? nextEmptySlot.id
      : null);

  return (
    <section className="relative h-full w-full overflow-hidden bg-[#050507]">
      {/* Hidden native video feed feeding our 60fps viewfinder canvas */}
      <video ref={videoRef} playsInline muted className="hidden" />

      {/* Full-Screen Edge-to-Edge Live Viewfinder Stage */}
      <div className="absolute inset-0">
        {cameraStatus === 'ready' ? (
          <canvas
            ref={viewfinderCanvasRef}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
            <div className="max-w-md rounded-2xl border border-white/12 bg-zinc-950/75 p-6 backdrop-blur-xl shadow-2xl">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-300">
                <Camera className="h-5 w-5" />
              </div>
              <h2 className="mt-3 font-display text-xl font-semibold text-zinc-100">
                {cameraStatus === 'initializing'
                  ? 'Connecting camera...'
                  : 'Camera unavailable'}
              </h2>
              <p className="mt-1.5 text-sm text-zinc-400">
                {cameraError ||
                  'Allow camera access, upload photos, or load sample portraits to continue.'}
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => startCamera(settings.cameraDeviceId || undefined)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-800"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>Retry</span>
                </button>

                <button
                  type="button"
                  onClick={onLoadSamplePhotos}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>Load Samples</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Subtle Edge Vignette for Floating HUD Readability */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/55 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-black/65 to-transparent" />

        {/* Playful studio viewfinder corner reticles */}
        {cameraStatus === 'ready' && (
          <div className="pointer-events-none absolute inset-5 sm:inset-8">
            <div className="absolute left-0 top-0 h-6 w-6 rounded-tl-xl border-l-2 border-t-2 border-rose-300/60" />
            <div className="absolute right-0 top-0 h-6 w-6 rounded-tr-xl border-r-2 border-t-2 border-amber-200/60" />
            <div className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-xl border-b-2 border-l-2 border-amber-200/60" />
            <div className="absolute bottom-0 right-0 h-6 w-6 rounded-br-xl border-b-2 border-r-2 border-rose-300/60" />
          </div>
        )}

        {/* Giant Bouncy Countdown Overlay with Pose Prompt */}
        {countdownValue !== null && (() => {
          const activeShotIndex = activeSlotTarget
            ? Math.max(0, template.slots.findIndex((s) => s.id === activeSlotTarget))
            : 0;
          const posePrompt =
            countdownValue === 1
              ? 'Say cheese!'
              : POSE_PROMPTS[activeShotIndex % POSE_PROMPTS.length];

          return (
            <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/25 backdrop-blur-[1px]">
              <span
                key={countdownValue}
                className={`animate-snappy-pop font-display text-8xl font-extrabold tracking-tight drop-shadow-[0_10px_36px_rgba(0,0,0,0.85)] tabular-nums sm:text-9xl ${
                  countdownValue === 1 ? 'text-amber-300' : 'text-white'
                }`}
              >
                {countdownValue}
              </span>
              <span className="animate-snappy-pop mt-3 rounded-full border border-white/20 bg-black/60 px-4 py-1.5 font-display text-sm font-semibold text-white shadow-xl backdrop-blur-md sm:text-base">
                {activeSlotTarget
                  ? `Shot ${activeShotIndex + 1} of ${template.slots.length} · ${posePrompt}`
                  : posePrompt}
              </span>
            </div>
          );
        })()}

        {/* Shutter Flash Burst */}
        <div
          className={`pointer-events-none absolute inset-0 z-40 bg-white transition-opacity duration-150 ${
            flashVisible ? 'opacity-95' : 'opacity-0'
          }`}
        />
      </div>

      {/* Floating Saved Captures Badge (Auto-hides while shooting) */}
      {savedExportsCount > 0 && (
        <div
          className={`absolute right-3 top-3 z-20 transition-opacity duration-200 sm:right-5 sm:top-5 ${
            isHudHidden ? 'pointer-events-none opacity-0' : 'opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={onOpenSavedCaptures}
            className="snappy-spring inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-950/65 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 backdrop-blur-xl shadow-lg hover:bg-emerald-900/70 active:scale-95 whitespace-nowrap shrink-0 tabular-nums"
          >
            <FolderCheck className="h-3.5 w-3.5 text-emerald-300" />
            <span>{savedExportsCount}</span>
          </button>
        </div>
      )}

      {/* Unboxed Side-Floating Live Template Preview */}
      {activeDrawer === 'frames' && !isHudHidden && (
        <div className="pointer-events-auto absolute right-3 top-1/2 z-20 flex -translate-y-1/2 flex-col items-end gap-2.5 sm:right-5">
          {/* Live Mapped Template Preview */}
          <div className="snappy-spring flex -rotate-1 items-center justify-center drop-shadow-[0_18px_38px_rgba(0,0,0,0.85)] hover:rotate-0 hover:scale-[1.03]">
            {(() => {
              const aspect = template.widthIn / template.heightIn;
              const baseH = 152;
              const rawW = Math.round(baseH * aspect);
              const previewW = rawW > 220 ? 220 : rawW;
              const previewH = rawW > 220 ? Math.round(220 / aspect) : baseH;
              const backdropStyle = getBackdropImageStyle(aspect, template.backgroundTransform);
              return (
                <div
                  className="relative overflow-hidden shadow-lg"
                  style={{
                    width: `${previewW}px`,
                    height: `${previewH}px`,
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
                  {template.slots.map((slot, idx) => {
                    const photo = photos[slot.id];
                    const isLiveSlot = livePreviewSlotId === slot.id;
                    return (
                      <button
                        key={`preview-${slot.id}`}
                        type="button"
                        disabled={isShooting}
                        onClick={() =>
                          setSelectedTargetSlotId((curr) =>
                            curr === slot.id ? null : slot.id
                          )
                        }
                        className={`absolute overflow-hidden flex items-center justify-center focus:outline-none ${
                          isLiveSlot ? 'ring-2 ring-rose-500' : ''
                        }`}
                        style={{
                          left: `${slot.x}%`,
                          top: `${slot.y}%`,
                          width: `${slot.width}%`,
                          height: `${slot.height}%`,
                          borderRadius: `${slot.borderRadius}%`,
                          transform: slot.rotation ? `rotate(${slot.rotation}deg)` : undefined,
                          zIndex: 10,
                          backgroundColor: 'rgba(24,24,27,0.16)',
                        }}
                      >
                        {isLiveSlot && activeStream ? (
                          <LiveSlotVideo stream={activeStream} mirror={mirror} />
                        ) : photo ? (
                          <img
                            src={photo.dataUrl}
                            alt={`Mapped frame ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span
                            className="font-mono text-[10px] font-semibold tabular-nums"
                            style={{ color: template.textColor, opacity: 0.45 }}
                          >
                            0{idx + 1}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {template.overlayImageDataUrl && (
                    <img
                      src={template.overlayImageDataUrl}
                      alt="Template overlay"
                      referrerPolicy="no-referrer"
                      className="pointer-events-none absolute inset-0 h-full w-full object-fill"
                      style={{ zIndex: 20 }}
                    />
                  )}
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
                        transform: `translate(-50%, -50%) rotate(${
                          layer.rotation || 0
                        }deg) scale(${layer.scale ?? 1})`,
                      }}
                    />
                  ))}
                  {(template.textLayers || []).map((layer) => {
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
                        className="pointer-events-none absolute whitespace-pre-wrap leading-[1.18]"
                        style={{
                          left: `${layer.x}%`,
                          top: `${layer.y}%`,
                          zIndex: layer.zIndex ?? 30,
                          fontFamily: `"${layer.fontFamily}", sans-serif`,
                          fontSize: `${((layer.fontSize || 6) / 100) * previewW}px`,
                          fontWeight: layer.bold ? 700 : 400,
                          fontStyle: layer.italic ? 'italic' : 'normal',
                          color: layer.color || '#18181B',
                          textAlign: align,
                          transformOrigin: origin,
                          transform: `translate(${tx}, -50%) rotate(${
                            layer.rotation || 0
                          }deg) scale(${layer.scale ?? 1})`,
                        }}
                      >
                        {layer.text}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Floating Bottom Actions (Auto-hides while shooting) */}
      <div
        className={`absolute inset-x-3 bottom-12 z-20 flex justify-center transition-opacity duration-200 sm:bottom-14 ${
          isHudHidden ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
      >
        <div className="inline-flex max-w-full items-center gap-2 sm:gap-2.5">
          <button
            type="button"
            disabled={cameraStatus !== 'ready' || isShooting || isAutoSaving}
            onClick={handleStartBoothSession}
            className="snappy-spring inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-rose-500 via-rose-600 to-pink-600 px-5 py-2.5 text-xs font-bold text-white shadow-[0_12px_30px_rgba(225,29,72,0.42)] hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 sm:px-6 sm:text-sm"
          >
            <Camera className="h-4 w-4" />
            <span>
              {isAutoSaving
                ? 'Saving...'
                : isShooting
                ? 'Capturing...'
                : allSlotsCaptured
                ? 'Retake All'
                : capturedCount > 0
                ? `Shoot (${template.slots.length - capturedCount})`
                : `Start ${template.slots.length}-Shot`}
            </span>
          </button>

          {allSlotsCaptured && (
            <button
              type="button"
              disabled={isShooting || isAutoSaving}
              onClick={handleDoneSession}
              className="snappy-spring inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-4 py-2.5 text-xs font-bold text-zinc-950 shadow-xl hover:bg-white active:scale-95 whitespace-nowrap shrink-0 sm:text-sm"
            >
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              <span>Done</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveDrawer((d) => (d === 'frames' ? 'none' : 'frames'))}
            aria-expanded={activeDrawer === 'frames'}
            className={`snappy-spring inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2.5 text-xs font-semibold backdrop-blur-xl shadow-xl active:scale-95 whitespace-nowrap shrink-0 ${
              activeDrawer === 'frames'
                ? 'border-rose-400/75 bg-rose-600/35 text-white'
                : 'border-white/15 bg-zinc-950/75 text-zinc-100 hover:border-white/30 hover:bg-zinc-900/90'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-rose-300" />
            <span className="font-mono tabular-nums">
              {capturedCount}/{template.slots.length}
            </span>
          </button>

          <button
            type="button"
            disabled={isShooting || isAutoSaving}
            onClick={() => {
              setActiveDrawer('none');
              setSelectedTargetSlotId(null);
              onRestartSession();
            }}
            className="snappy-spring inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-zinc-950/75 px-3.5 py-2.5 text-xs font-semibold text-zinc-100 backdrop-blur-xl shadow-xl hover:border-white/30 hover:bg-zinc-900/90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5 text-amber-300" />
            <span>Restart Session</span>
          </button>
        </div>
      </div>

      {/* Preload sample images silently for instant fallback */}
      <div className="hidden" aria-hidden="true">
        {SAMPLE_PORTRAITS.map((src) => (
          <img key={src} src={src} alt="" referrerPolicy="no-referrer" />
        ))}
      </div>
    </section>
  );
};

interface LiveSlotVideoProps {
  stream: MediaStream;
  mirror: boolean;
}

const LiveSlotVideo: React.FC<LiveSlotVideoProps> = ({ stream, mirror }) => {
  const slotVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = slotVideoRef.current;
    if (el && stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    }
  }, [stream]);

  return (
    <video
      ref={slotVideoRef}
      playsInline
      muted
      autoPlay
      className={`h-full w-full object-cover ${mirror ? '-scale-x-100' : ''}`}
    />
  );
};
