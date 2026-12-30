import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, Lock, X } from 'lucide-react';
import { api } from '../utils/api.ts';

interface AdminLoginPageProps {
  schoolLogo: string | null;
  onAuthenticated: (token: string) => void;
  onGoToScan: () => void;
  onCloseApp: () => void;
}

export function AdminLoginPage({
  schoolLogo,
  onAuthenticated,
  onCloseApp,
}: AdminLoginPageProps) {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPin('');
    setConfirmPin('');
    setShowPin(false);
    setShowConfirmPin(false);
    setErrorMsg('');
    setCheckingStatus(true);

    api
      .getAuthStatus()
      .then((res) => {
        if (!cancelled) setNeedsSetup(Boolean(res.needsSetup));
      })
      .catch(() => {
        if (!cancelled) setErrorMsg('Gagal memeriksa status autentikasi server.');
      })
      .finally(() => {
        if (!cancelled) setCheckingStatus(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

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
    <div className="min-h-dvh w-full bg-slate-950 text-slate-100 flex flex-col overflow-x-hidden">
      <header className="bg-slate-900/95 backdrop-blur-md border-b border-slate-800 sticky top-0 z-40 pt-[env(safe-area-inset-top)] no-print">
        <div className="w-full max-w-none px-3 sm:px-4 md:px-6 py-2.5 md:py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center overflow-hidden shrink-0 ${
                schoolLogo ? 'bg-transparent' : 'bg-slate-800'
              }`}
            >
              {schoolLogo ? (
                <img
                  src={schoolLogo}
                  alt="Logo Sekolah"
                  referrerPolicy="no-referrer"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <span className="text-[10px] font-extrabold text-amber-400">SPN1</span>
              )}
            </div>
            <div className="min-w-0">
              <span className="block text-sm sm:text-base font-bold tracking-tight text-slate-100 truncate">
                Dasbor Admin
              </span>
              <span className="hidden sm:block text-[11px] text-slate-400 truncate">
                SMP Negeri 1 Ngawen
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onCloseApp}
              title="Tutup aplikasi"
              className="px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs font-semibold bg-rose-950/70 hover:bg-rose-900/80 text-rose-200 border border-rose-800/70 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Tutup</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 w-full max-w-md shadow-2xl space-y-5">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
              {needsSetup ? (
                <KeyRound className="w-6 h-6 text-amber-400" />
              ) : (
                <Lock className="w-6 h-6 text-amber-400" />
              )}
            </div>
            <h1 className="text-lg font-bold text-slate-100">
              {needsSetup ? 'Buat PIN Admin Pertama' : 'Login Dasbor Admin'}
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              {needsSetup
                ? 'Tetapkan PIN Admin awal untuk mengamankan halaman pengelolaan siswa, jadwal, dan rekap presensi.'
                : 'Masukkan PIN Admin untuk mengakses halaman pengelolaan SMP Negeri 1 Ngawen.'}
            </p>
          </div>

          {checkingStatus ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>Memeriksa konfigurasi keamanan...</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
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
                      aria-label={
                        showConfirmPin ? 'Sembunyikan konfirmasi PIN' : 'Lihat konfirmasi PIN'
                      }
                      title={showConfirmPin ? 'Sembunyikan PIN' : 'Lihat PIN'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
                    >
                      {showConfirmPin ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <p className="text-xs font-medium text-rose-400 text-center">{errorMsg}</p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{needsSetup ? 'Simpan PIN & Masuk Admin' : 'Masuk Dasbor Admin'}</span>
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
