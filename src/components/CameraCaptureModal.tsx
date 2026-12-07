import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  X,
  AlertCircle,
} from 'lucide-react';

interface CameraCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCaptureFile: (file: File) => void;
  onFallbackPhotos: () => void;
  onFallbackFiles: () => void;
}

export function CameraCaptureModal({
  isOpen,
  onClose,
  onCaptureFile,
  onFallbackPhotos,
  onFallbackFiles,
}: CameraCaptureModalProps) {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isVisible, setIsVisible] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorText, setErrorText] = useState<string>('');
  const [isCapturing, setIsCapturing] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setIsVisible(true));
      });
      return () => cancelAnimationFrame(raf);
    } else {
      setIsVisible(false);
      stopStream();
      const timer = window.setTimeout(() => {
        setShouldRender(false);
        setStatus('loading');
        setErrorText('');
      }, 260);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, stopStream]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    async function startCamera() {
      stopStream();
      setStatus('loading');
      setErrorText('');

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setStatus('error');
        setErrorText('Браузер не надає доступ до камери у цьому режимі.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setStatus('ready');
      } catch (err: any) {
        if (cancelled) return;
        setStatus('error');
        const msg =
          err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
            ? 'Доступ до камери відхилено. Можете обрати фото або файл з пристрою.'
            : err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError'
            ? 'Камеру не знайдено. Оберіть фото або файл із пристрою.'
            : 'Не вдалося запустити камеру в цьому вікні. Оберіть фото або файл нижче.';
        setErrorText(msg);
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [isOpen, facingMode, stopStream]);

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || status !== 'ready' || isCapturing) return;

    setIsCapturing(true);
    try {
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (facingMode === 'user') {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, width, height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.88)
      );
      if (blob) {
        const file = new File([blob], `camera-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        });
        stopStream();
        onCaptureFile(file);
        onClose();
      }
    } finally {
      setIsCapturing(false);
    }
  };

  if (!shouldRender) return null;

  return (
    <div
      className={`fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 transition-opacity duration-250 ease-out ${
        isVisible ? 'opacity-100' : 'opacity-0'
      }`}
      onClick={onClose}
    >
      <div className="fixed inset-0 bg-black/80 backdrop-blur-xs" />

      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative z-10 w-full sm:max-w-md bg-[#1B1A17] border-t sm:border border-[#363430] rounded-t-[28px] sm:rounded-[28px] overflow-hidden shadow-2xl transform transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
          isVisible
            ? 'translate-y-0 opacity-100 sm:scale-100'
            : 'translate-y-full sm:translate-y-8 opacity-0 sm:scale-95'
        }`}
        style={{ paddingBottom: 'calc(1rem + var(--safe-bottom, 0px))' }}
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-[#2D2B27]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#2A2520] text-[#CC785C] flex items-center justify-center">
              <Camera size={17} />
            </div>
            <span className="text-sm font-semibold text-[#EDE9DF]">Зробити фото</span>
          </div>

          <div className="flex items-center gap-1.5">
            {status === 'ready' && (
              <button
                type="button"
                onClick={() =>
                  setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                }
                className="p-2 rounded-full bg-[#262522] hover:bg-[#32302C] text-[#D8D4CA] transition-colors"
                title="Перемкнути камеру"
                aria-label="Перемкнути камеру"
              >
                <RefreshCw size={16} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full hover:bg-[#2A2824] text-[#9E9A92] hover:text-white transition-colors"
              aria-label="Закрити камеру"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {status === 'error' ? (
            <div className="rounded-2xl bg-[#23221E] border border-[#38352F] p-5 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#2E2420] text-[#CC785C] flex items-center justify-center mx-auto">
                <AlertCircle size={22} />
              </div>
              <div className="space-y-1.5">
                <h4 className="text-sm font-semibold text-[#ECE8E1]">Камера недоступна</h4>
                <p className="text-xs text-[#9E9A92] leading-relaxed">{errorText}</p>
              </div>
              <div className="grid grid-cols-1 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onFallbackPhotos();
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#CC785C] hover:bg-[#D97757] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors active:scale-[0.985]"
                >
                  <ImageIcon size={17} />
                  <span>Обрати фото з пристрою</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onFallbackFiles();
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#2C2A26] hover:bg-[#363430] border border-[#3F3C36] text-[#ECE8E1] text-sm font-medium flex items-center justify-center gap-2 transition-colors active:scale-[0.985]"
                >
                  <FileText size={16} />
                  <span>Обрати документ або файл</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="relative aspect-[4/3] w-full rounded-2xl bg-[#11100E] border border-[#312F2B] overflow-hidden flex items-center justify-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${
                    facingMode === 'user' ? 'scale-x-[-1]' : ''
                  }`}
                />
                {status === 'loading' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#141311]/90 text-xs text-[#9E9A92]">
                    <Camera size={24} className="text-[#CC785C] animate-pulse" />
                    <span>Підключення камери...</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onFallbackPhotos();
                  }}
                  className="px-3.5 py-2.5 rounded-xl bg-[#292825] hover:bg-[#34322D] border border-[#3B3832] text-xs font-medium text-[#EDE9DF] flex items-center gap-1.5 transition-colors"
                >
                  <ImageIcon size={15} className="text-[#CC785C]" />
                  <span>Галерея</span>
                </button>

                <button
                  type="button"
                  onClick={handleCapture}
                  disabled={status !== 'ready' || isCapturing}
                  className="flex-1 py-3 px-4 rounded-xl bg-[#CC785C] hover:bg-[#D97757] disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.98]"
                >
                  <Camera size={17} />
                  <span>{isCapturing ? 'Збереження...' : 'Зробити знімок'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
