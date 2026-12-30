import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, Lock, X } from 'lucide-react';
import { api } from '../utils/api.ts';

interface AdminAuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (token: string) => void;
}

export function AdminAuthModal({ open, onClose, onAuthenticated }: AdminAuthModalProps) {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPin('');
    setConfirmPin('');
    setShowPin(false);
    setShowConfirmPin(false);
    setErrorMsg('');
    setCheckingStatus(true);

    api
      .getAuthStatus()
      .then((res) => {
        setNeedsSetup(Boolean(res.needsSetup));
      })
      .catch(() => {
        setErrorMsg('Gagal memeriksa status autentikasi server.');
      })
      .finally(() => {
        setCheckingStatus(false);
      });
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanPin = pin.trim();
    if (!cleanPin) {
      setErrorMsg('Silakan masukkan PIN Admin.');
      return;
    }

    if (needsSetup) {
      if (cleanPin.length < 4) {
        setErrorMsg('PIN Admin minimal 4 karakter.');
        return;
      }
      if (cleanPin !== confirmPin.trim()) {
        setErrorMsg('Konfirmasi PIN tidak cocok.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = needsSetup
        ? await api.setupAdminPin(cleanPin)
        : await api.loginAdmin(cleanPin);

      if (res.success && res.token) {
        onAuthenticated(res.token);
        return;
      }
      if ('needsSetup' in res && res.needsSetup) {
        setNeedsSetup(true);
      }
      setErrorMsg(res.message || 'PIN Admin tidak valid.');
    } catch {
      setErrorMsg('Gagal terhubung ke server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center z-50 p-4 no-print">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-2.5">
            {needsSetup ? (
              <KeyRound className="w-5 h-5 text-amber-400 shrink-0" />
            ) : (
              <Lock className="w-5 h-5 text-amber-400 shrink-0" />
            )}
            <div>
              <h3 className="text-base font-bold text-slate-100">
                {needsSetup ? 'Buat PIN Admin Pertama' : 'Autentikasi Dasbor Admin'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {needsSetup
                  ? 'Tetapkan PIN Admin awal untuk mengamankan dasbor sekolah.'
                  : 'Masukkan PIN Admin untuk mengelola data siswa dan presensi.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="text-slate-400 hover:text-slate-200 p-1 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {checkingStatus ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
            <span>Memeriksa konfigurasi keamanan...</span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                {needsSetup ? 'PIN Admin Baru (min. 4 karakter)' : 'PIN Admin'}
              </label>
              <div className="relative">
                <input
                  type={showPin ? 'text' : 'password'}
                  autoFocus
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Masukkan PIN"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-10 py-2.5 text-center text-base tracking-widest w-full text-white focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((prev) => !prev)}
                  aria-label={showPin ? 'Sembunyikan PIN Admin' : 'Lihat PIN Admin'}
                  title={showPin ? 'Sembunyikan PIN' : 'Lihat PIN'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {needsSetup && (
              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  Ulangi PIN Admin Baru
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPin ? 'text' : 'password'}
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value)}
                    placeholder="Ulangi PIN"
                    className="bg-slate-950 border border-slate-700 rounded-xl px-10 py-2.5 text-center text-base tracking-widest w-full text-white focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPin((prev) => !prev)}
                    aria-label={showConfirmPin ? 'Sembunyikan konfirmasi PIN' : 'Lihat konfirmasi PIN'}
                    title={showConfirmPin ? 'Sembunyikan PIN' : 'Lihat PIN'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
                  >
                    {showConfirmPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {errorMsg && <p className="text-xs font-medium text-rose-400">{errorMsg}</p>}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white flex items-center gap-2 cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{needsSetup ? 'Simpan & Masuk' : 'Masuk'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
