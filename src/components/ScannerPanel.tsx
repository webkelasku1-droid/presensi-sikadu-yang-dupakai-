import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats, type CameraDevice } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Loader2,
  QrCode,
  RefreshCw,
  RotateCw,
  Send,
  XCircle,
} from 'lucide-react';
import type { ScanAttendanceResponse, SoundConfig } from '../types.ts';
import { api } from '../utils/api.ts';
import { playBeep, speakText } from '../utils/audio.ts';

interface ScannerPanelProps {
  active: boolean;
  modalOpen: boolean;
  soundConfig: SoundConfig;
}

const SUPPORTED_FORMATS = [
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.CODABAR,
];

function describeCameraError(err: unknown): string {
  const raw =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? `${err.name}: ${err.message}`
        : String(err ?? '');
  const lower = raw.toLowerCase();

  if (lower.includes('notallowed') || lower.includes('permission') || lower.includes('denied')) {
    return 'Izin kamera ditolak oleh browser. Klik ikon gembok/kamera di bilah alamat, pilih Izinkan, lalu tekan Coba Lagi.';
  }
  if (lower.includes('notreadable') || lower.includes('in use') || lower.includes('could not start')) {
    return 'Kamera sedang digunakan aplikasi/tab lain. Tutup aplikasi lain yang memakai kamera, lalu tekan Coba Lagi.';
  }
  if (lower.includes('notfound') || lower.includes('no camera') || lower.includes('requested device')) {
    return 'Tidak ada kamera yang terdeteksi di perangkat ini. Gunakan alat scan barcode USB atau input manual.';
  }
  if (lower.includes('secure') || lower.includes('https')) {
    return 'Akses kamera memerlukan koneksi HTTPS atau localhost.';
  }
  return 'Kamera tidak dapat dibuka. Periksa izin kamera browser atau gunakan alat scan barcode / input manual.';
}

function createScannerInstance(): Html5Qrcode {
  return new Html5Qrcode('reader', {
    formatsToSupport: SUPPORTED_FORMATS,
    verbose: false,
  });
}

function pickPreferredCameraIndex(cameras: CameraDevice[], mode: 'environment' | 'user'): number {
  if (cameras.length === 0) return -1;
  const keywords =
    mode === 'environment'
      ? ['back', 'rear', 'environment', 'belakang', 'utama']
      : ['front', 'user', 'depan', 'selfie'];
  const idx = cameras.findIndex((cam) => {
    const label = (cam.label || '').toLowerCase();
    return keywords.some((kw) => label.includes(kw));
  });
  return idx >= 0 ? idx : 0;
}

export function ScannerPanel({ active, modalOpen, soundConfig }: ScannerPanelProps) {
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [cameraDevices, setCameraDevices] = useState<CameraDevice[]>([]);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraRetryTick, setCameraRetryTick] = useState(0);
  const [cameraLabel, setCameraLabel] = useState('Menyiapkan kamera dan pemindai barcode...');
  const [manualInput, setManualInput] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [lastMethod, setLastMethod] = useState('');
  const [lastCode, setLastCode] = useState('');
  const [scanResult, setScanResult] = useState<ScanAttendanceResponse | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const isRunningRef = useRef(false);
  const cameraSeqRef = useRef(0);
  const cameraChainRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);
  const lastDetectedRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const keyBufferRef = useRef('');
  const lastKeyTimeRef = useRef(0);
  const soundConfigRef = useRef(soundConfig);
  soundConfigRef.current = soundConfig;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submitScan = useCallback(async (rawCode: string, method: string) => {
    const cleanCode = rawCode.trim();
    if (!cleanCode) return;

    setIsProcessing(true);
    setLastCode(cleanCode);
    setLastMethod(method);

    try {
      const res = await api.scanAttendance(cleanCode, method);
      setScanResult(res);
      if (res.success) {
        playBeep(true, soundConfigRef.current.beepEnabled);
        speakText(`${res.student}, ${res.status}`, soundConfigRef.current.speechEnabled);
      } else {
        playBeep(false, soundConfigRef.current.beepEnabled);
        speakText(res.message || 'Presensi ditolak', soundConfigRef.current.speechEnabled);
      }
    } catch {
      playBeep(false, soundConfigRef.current.beepEnabled);
      setScanResult({
        success: false,
        message: 'Gagal menghubungi server presensi.',
      });
    } finally {
      setIsProcessing(false);
    }
  }, []);

  const stopCameraInternal = useCallback(async () => {
    const instance = scannerRef.current;
    if (!instance) {
      isRunningRef.current = false;
      return;
    }

    if (isRunningRef.current || instance.isScanning) {
      try {
        await instance.stop();
      } catch {
        // ignore stop errors when camera already stopped
      }
    }
    isRunningRef.current = false;

    try {
      instance.clear();
    } catch {
      // ignore clear errors when container already empty
    }
  }, []);

  const runCameraTask = useCallback((task: () => Promise<void>) => {
    cameraChainRef.current = cameraChainRef.current.then(task, task);
    return cameraChainRef.current;
  }, []);

  useEffect(() => {
    const seq = ++cameraSeqRef.current;

    if (!active || !cameraEnabled) {
      setCameraStarting(false);
      setCameraError(null);
      if (!cameraEnabled) {
        setCameraLabel('Kamera nonaktif. Gunakan alat scan barcode atau input manual.');
      }
      void runCameraTask(async () => {
        await stopCameraInternal();
      });
      return;
    }

    const startTask = async () => {
      if (seq !== cameraSeqRef.current || !mountedRef.current) return;

      const readerEl = document.getElementById('reader');
      if (!readerEl) return;

      setCameraError(null);
      setCameraStarting(true);
      setCameraLabel('Menghubungkan ke kamera...');

      // Pastikan API kamera tersedia & konteks aman (HTTPS / localhost)
      if (!window.isSecureContext) {
        setCameraStarting(false);
        const msg = 'Akses kamera memerlukan koneksi HTTPS atau localhost.';
        setCameraError(msg);
        setCameraLabel(msg);
        return;
      }

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setCameraStarting(false);
        const msg =
          'Browser ini tidak mendukung akses kamera. Gunakan Chrome/Edge terbaru atau scanner barcode USB.';
        setCameraError(msg);
        setCameraLabel(msg);
        return;
      }

      await stopCameraInternal();
      if (seq !== cameraSeqRef.current || !mountedRef.current) return;

      if (!scannerRef.current) {
        scannerRef.current = createScannerInstance();
      }

      const config = {
        fps: 10,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
          const safeW = Math.max(80, viewfinderWidth);
          const safeH = Math.max(80, viewfinderHeight);
          const width = Math.max(50, Math.min(Math.floor(safeW * 0.72), safeW - 20, 320));
          const height = Math.max(50, Math.min(Math.floor(safeH * 0.58), safeH - 20, 240));
          return { width, height };
        },
        disableFlip: false,
      };

      const onDetected = (decodedText: string) => {
        const code = (decodedText || '').trim();
        if (!code) return;
        const now = Date.now();
        if (code === lastDetectedRef.current.code && now - lastDetectedRef.current.time < 3000) {
          return;
        }
        lastDetectedRef.current = { code, time: now };
        void submitScan(code, 'Kamera Langsung');
      };

      const tryStartWith = async (
        source: string | { facingMode: 'environment' | 'user' },
      ): Promise<void> => {
        const currentEl = document.getElementById('reader');
        if (!currentEl) {
          throw new Error('Elemen pemindai tidak tersedia');
        }
        if (!scannerRef.current) {
          scannerRef.current = createScannerInstance();
        }
        await scannerRef.current.start(source, config, onDetected, () => {});
      };

      let lastErr: unknown = null;
      let startedLabel = '';

      const oppositeMode: 'environment' | 'user' =
        facingMode === 'environment' ? 'user' : 'environment';

      // Urutan percobaan: deviceId pilihan -> facingMode -> oppositeMode -> getCameras()
      const candidates: Array<{
        source: string | { facingMode: 'environment' | 'user' };
        label: string;
      }> = [];

      if (selectedDeviceId) {
        candidates.push({
          source: selectedDeviceId,
          label: 'Kamera aktif. Arahkan QR atau Barcode siswa.',
        });
      }
      candidates.push({
        source: { facingMode },
        label: `Kamera ${facingMode === 'environment' ? 'belakang' : 'depan'} aktif. Arahkan QR atau Barcode siswa.`,
      });
      candidates.push({
        source: { facingMode: oppositeMode },
        label: `Kamera ${oppositeMode === 'environment' ? 'belakang' : 'depan'} aktif. Arahkan QR atau Barcode siswa.`,
      });

      let started = false;

      for (const candidate of candidates) {
        if (seq !== cameraSeqRef.current || !mountedRef.current) {
          await stopCameraInternal();
          return;
        }
        try {
          await tryStartWith(candidate.source);
          started = true;
          startedLabel = candidate.label;
          break;
        } catch (err) {
          lastErr = err;
          await stopCameraInternal();
        }
      }

      // Ambil daftar kamera perangkat (berguna untuk tombol Ganti Kamera & fallback terakhir)
      let devices: CameraDevice[] = [];
      try {
        devices = await Html5Qrcode.getCameras();
        if (mountedRef.current && seq === cameraSeqRef.current) {
          setCameraDevices(devices);
        }
      } catch {
        // ignore getCameras errors if permission blocked
      }

      if (!started && devices.length > 0 && seq === cameraSeqRef.current && mountedRef.current) {
        const preferredIdx = pickPreferredCameraIndex(devices, facingMode);
        const ordered = [
          devices[preferredIdx],
          ...devices.filter((_, i) => i !== preferredIdx),
        ].filter(Boolean);

        for (const cam of ordered) {
          if (seq !== cameraSeqRef.current || !mountedRef.current) {
            await stopCameraInternal();
            return;
          }
          try {
            await tryStartWith(cam.id);
            started = true;
            startedLabel = `${cam.label || 'Kamera'} aktif. Arahkan QR atau Barcode siswa.`;
            break;
          } catch (err) {
            lastErr = err;
            await stopCameraInternal();
          }
        }
      }

      if (seq !== cameraSeqRef.current || !mountedRef.current) {
        if (started) {
          await stopCameraInternal();
        }
        return;
      }

      setCameraStarting(false);

      if (started) {
        isRunningRef.current = true;
        setCameraError(null);
        setCameraLabel(startedLabel);
      } else {
        isRunningRef.current = false;
        const message = describeCameraError(lastErr);
        setCameraError(message);
        setCameraLabel(message);
      }
    };

    void runCameraTask(startTask);

    return () => {
      cameraSeqRef.current += 1;
      void runCameraTask(async () => {
        await stopCameraInternal();
      });
    };
  }, [
    active,
    cameraEnabled,
    facingMode,
    selectedDeviceId,
    cameraRetryTick,
    runCameraTask,
    stopCameraInternal,
    submitScan,
  ]);

  const handleSwitchCamera = () => {
    if (cameraDevices.length > 1) {
      const currentIdx = selectedDeviceId
        ? cameraDevices.findIndex((cam) => cam.id === selectedDeviceId)
        : pickPreferredCameraIndex(cameraDevices, facingMode);
      const nextIdx = (Math.max(0, currentIdx) + 1) % cameraDevices.length;
      setSelectedDeviceId(cameraDevices[nextIdx].id);
      return;
    }
    setSelectedDeviceId(null);
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const handleRetryCamera = () => {
    setCameraError(null);
    setCameraEnabled(true);
    setCameraRetryTick((prev) => prev + 1);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!active || modalOpen) return;

      const activeEl = document.activeElement;
      const tag = activeEl ? activeEl.tagName.toLowerCase() : '';
      const isManualField = activeEl?.id === 'manualIdInput';

      if ((tag === 'input' || tag === 'textarea' || tag === 'select') && !isManualField) {
        return;
      }

      const now = Date.now();
      if (now - lastKeyTimeRef.current > 120 && !isManualField) {
        keyBufferRef.current = '';
      }
      lastKeyTimeRef.current = now;

      if (e.key === 'Enter') {
        if (!isManualField && keyBufferRef.current.length >= 3) {
          e.preventDefault();
          const scanned = keyBufferRef.current.trim();
          keyBufferRef.current = '';
          void submitScan(scanned, 'Alat Scan Barcode');
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !isManualField) {
        keyBufferRef.current += e.key;
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [active, modalOpen, submitScan]);

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const val = manualInput.trim();
    if (!val) return;
    setManualInput('');
    void submitScan(val, 'Input Manual / Scanner');
  };

  return (
    <section className="w-full flex-1 flex flex-col">
      <div className="flex-1 bg-slate-900 border-y sm:border border-slate-800 rounded-none sm:rounded-2xl p-4 sm:p-6 md:p-8 grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-8 items-stretch">
        {/* Kolom Kamera */}
        <div className="flex flex-col justify-between md:border-r md:border-slate-800 md:pr-8">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                {cameraEnabled && !cameraError ? (
                  <Camera className="w-4 h-4 text-amber-400 shrink-0" />
                ) : (
                  <CameraOff className="w-4 h-4 text-slate-500 shrink-0" />
                )}
                <span>Pemindai Kamera QR &amp; Barcode</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setCameraEnabled((prev) => !prev)}
                  aria-pressed={cameraEnabled}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    cameraEnabled
                      ? 'bg-emerald-950/70 hover:bg-emerald-900/70 text-emerald-300 border-emerald-700/70'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                >
                  {cameraEnabled ? (
                    <>
                      <Camera className="w-3.5 h-3.5" />
                      <span>Kamera On</span>
                    </>
                  ) : (
                    <>
                      <CameraOff className="w-3.5 h-3.5" />
                      <span>Kamera Off</span>
                    </>
                  )}
                </button>
                {cameraEnabled && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                    <span>Ganti Kamera</span>
                  </button>
                )}
              </div>
            </div>

            <div className="relative w-full min-h-[270px] rounded-xl overflow-hidden bg-slate-950 border border-slate-800">
              <div id="reader" className="w-full min-h-[270px]" />

              {!cameraEnabled && (
                <div className="absolute inset-0 bg-slate-950 flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <div className="w-12 h-12 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center">
                    <CameraOff className="w-6 h-6 text-slate-500" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-200">Kamera Dimatikan</p>
                    <p className="text-xs text-slate-400 max-w-xs">
                      Scanner barcode USB dan input manual NISN tetap aktif digunakan.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCameraEnabled(true)}
                    className="mt-1 px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Nyalakan Kamera</span>
                  </button>
                </div>
              )}

              {cameraEnabled && cameraStarting && !cameraError && (
                <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center gap-2.5 p-6 text-center">
                  <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
                  <p className="text-xs font-medium text-slate-300">Menghubungkan ke kamera...</p>
                </div>
              )}

              {cameraEnabled && cameraError && (
                <div className="absolute inset-0 bg-slate-950 flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <div className="w-12 h-12 rounded-xl bg-rose-950/60 border border-rose-800/70 flex items-center justify-center">
                    <AlertTriangle className="w-6 h-6 text-rose-400" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-100">Kamera Belum Aktif</p>
                    <p className="text-xs text-slate-400 max-w-sm leading-relaxed">{cameraError}</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRetryCamera}
                    className="mt-1 px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Coba Lagi</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="mt-3 text-xs text-slate-400 flex flex-col gap-1.5">
            <span>{cameraLabel}</span>
            <p className="text-[11px] text-emerald-400 font-semibold flex items-center gap-1.5">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
                className="w-3.5 h-3.5 shrink-0"
              >
                <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.79 14.21c-.24.68-1.42 1.31-1.95 1.39-.5.08-1.14.11-1.84-.12-.42-.14-.97-.32-1.67-.62-2.94-1.27-4.86-4.23-5.01-4.43-.15-.2-1.2-1.6-1.2-3.05 0-1.45.76-2.16 1.03-2.46.27-.3.59-.37.79-.37.2 0 .39 0 .56.01.18.01.42-.07.66.5.24.59.83 2.03.9 2.18.07.15.12.32.02.52-.1.2-.15.32-.3.5-.15.17-.31.39-.44.52-.15.15-.3.31-.13.6.17.3.77 1.27 1.65 2.05 1.13 1.01 2.09 1.32 2.38 1.47.3.15.47.12.64-.07.17-.2.74-.86.94-1.16.2-.3.39-.25.66-.15.27.1 1.72.81 2.01.96.3.15.49.22.56.34.08.13.08.73-.16 1.41Z" />
              </svg>
              <span>Notifikasi WA Orang Tua Otomatis Aktif</span>
            </p>
          </div>
        </div>

        {/* Kolom Status & Input Manual */}
        <div className="flex flex-col justify-between gap-6">
          <div>
            <h2 className="text-sm font-semibold text-slate-200 mb-3">Status Presensi</h2>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-6 min-h-[210px] flex flex-col items-center justify-center text-center">
              {isProcessing ? (
                <div className="flex flex-col items-center gap-2 text-slate-300">
                  <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
                  <p className="text-sm font-medium">
                    Memproses <span className="font-mono text-slate-100">{lastCode}</span>
                  </p>
                  <p className="text-xs text-slate-400">{lastMethod}</p>
                </div>
              ) : !scanResult ? (
                <div className="flex flex-col items-center gap-2.5">
                  <QrCode className="w-12 h-12 text-slate-600" />
                  <p className="text-sm text-slate-300 font-medium">Siap Menerima Presensi</p>
                  <p className="text-xs text-slate-400 max-w-xs">
                    Arahkan kartu ke kamera, gunakan scanner barcode USB, atau ketik NISN di bawah.
                  </p>
                </div>
              ) : scanResult.success ? (
                <div className="flex flex-col items-center gap-1.5">
                  {scanResult.isWarning ? (
                    <AlertTriangle className="w-11 h-11 text-amber-400 mb-1" />
                  ) : (
                    <CheckCircle2 className="w-11 h-11 text-emerald-400 mb-1" />
                  )}
                  <h3 className="text-lg font-bold text-slate-100 leading-snug">
                    {scanResult.student}
                  </h3>
                  <p
                    className={`text-xs font-bold tracking-wide ${
                      scanResult.isWarning ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  >
                    {scanResult.status}
                  </p>
                  <div className="text-xs text-slate-300 font-mono tabular-nums mt-1">
                    {scanResult.time} WIB · {scanResult.date}
                  </div>
                  <div className="text-xs text-slate-400 mt-2">
                    Notifikasi WA Ortu:{' '}
                    <span className="text-slate-200 font-medium">{scanResult.waStatus}</span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <XCircle className="w-11 h-11 text-rose-400" />
                  <h3 className="text-sm font-bold text-rose-300">Presensi Tidak Dicatat</h3>
                  <p className="text-xs text-slate-300 max-w-sm leading-relaxed">
                    {scanResult.message}
                  </p>
                </div>
              )}
            </div>
          </div>

          <form onSubmit={handleManualSubmit} className="pt-4 border-t border-slate-800">
            <label
              htmlFor="manualIdInput"
              className="text-xs font-medium text-slate-300 block mb-2"
            >
              Input Barcode / NISN (Scanner atau Ketik Manual)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="manualIdInput"
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Contoh: 0081234567 atau BAR-0081234567"
                className="bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm w-full font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={isProcessing}
                className="bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Kirim</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
