import { useEffect, useState, type FormEvent } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  ShieldCheck,
} from 'lucide-react';
import type { SikaduUser } from '../../types.ts';
import { sikaduApi } from '../../utils/sikaduApi.ts';
import { SikaduLogo } from './SikaduShared.tsx';

interface SikaduLoginPageProps {
  schoolLogo: string | null;
  onAuthenticated: (token: string, user: SikaduUser) => void;
}

export function SikaduLoginPage({
  schoolLogo,
  onAuthenticated,
}: SikaduLoginPageProps) {
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  const [username, setUsername] = useState('');
  const [nama, setNama] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setCheckingStatus(true);
    sikaduApi
      .getAuthStatus()
      .then((res) => {
        if (!cancelled) setNeedsSetup(Boolean(res.needsSetup));
      })
      .catch(() => {
        if (!cancelled) setErrorMsg('Gagal memeriksa status autentikasi SIKADU.');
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

    const cleanUser = username.trim();
    const cleanPass = password.trim();

    if (needsSetup) {
      const cleanName = nama.trim();
      if (cleanUser.length < 3) {
        setErrorMsg('Username Admin minimal 3 karakter.');
        return;
      }
      if (!cleanName) {
        setErrorMsg('Nama lengkap Admin wajib diisi.');
        return;
      }
      if (cleanPass.length < 4) {
        setErrorMsg('Password Admin minimal 4 karakter.');
        return;
      }
      if (cleanPass !== confirmPassword.trim()) {
        setErrorMsg('Konfirmasi password tidak cocok.');
        return;
      }

      setSubmitting(true);
      try {
        const res = await sikaduApi.setupAdmin({
          username: cleanUser,
          nama: cleanName,
          password: cleanPass,
        });
        if (res.success && res.token && res.user) {
          onAuthenticated(res.token, res.user);
          return;
        }
        setErrorMsg(res.message || 'Gagal membuat akun Admin SIKADU.');
      } catch {
        setErrorMsg('Gagal menghubungi server.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!cleanUser || !cleanPass) {
      setErrorMsg('Silakan isi Username / NISN / NIP dan Password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await sikaduApi.login(cleanUser, cleanPass);
      if (res.success && res.token && res.user) {
        onAuthenticated(res.token, res.user);
        return;
      }
      setErrorMsg(res.message || 'Username atau Password tidak valid.');
    } catch {
      setErrorMsg('Gagal menghubungi server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-slate-100 text-slate-900 flex flex-col">
      {/* Header Biru SIKADU */}
      <header className="bg-blue-600 text-white shadow-md rounded-b-2xl no-print">
        <div className="max-w-5xl mx-auto px-4 py-6 sm:py-8 text-center">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">SIKADU</h1>
          <h2 className="text-lg sm:text-xl font-bold mt-1">SMP NEGERI 1 NGAWEN</h2>
          <p className="text-sm text-blue-100 mt-0.5">
            Sistem Kendali Terpadu · Tersinkron dengan Data Presensi
          </p>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-lg border border-slate-200/80 p-6 sm:p-8 space-y-5">
          <div className="flex flex-col items-center text-center gap-2">
            <SikaduLogo schoolLogo={schoolLogo} size="lg" />
            <h3 className="text-xl font-bold text-blue-700 mt-1">
              {needsSetup ? 'Setup Admin SIKADU Pertama' : 'Login Sistem'}
            </h3>
            <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
              {needsSetup
                ? 'Buat akun Administrator SIKADU pertama untuk mengelola Guru, Wali Kelas, Kepsek, dan sinkronisasi akun Siswa.'
                : 'Masukkan NISN (Siswa), NIP (Guru / Wali / Kepsek), atau Username Admin.'}
            </p>
          </div>

          {checkingStatus ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              <span>Memeriksa status sistem SIKADU...</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMsg && (
                <div
                  role="alert"
                  className="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium px-3.5 py-2.5 rounded-xl"
                >
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {needsSetup ? 'Username Admin' : 'Username / NISN / NIP'}
                </label>
                <input
                  type="text"
                  autoFocus
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={needsSetup ? 'Contoh: admin' : 'Masukkan ID Akun'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                />
              </div>

              {needsSetup && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Nama Lengkap Admin
                  </label>
                  <input
                    type="text"
                    value={nama}
                    onChange={(e) => setNama(e.target.value)}
                    placeholder="Contoh: Administrator Sekolah"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={needsSetup ? 'Minimal 4 karakter' : 'Masukkan Password'}
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-blue-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {needsSetup && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Konfirmasi Password
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Ulangi Password"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((p) => !p)}
                      aria-label={showConfirmPassword ? 'Sembunyikan konfirmasi password' : 'Tampilkan konfirmasi password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-blue-600 cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : needsSetup ? (
                  <KeyRound className="w-4 h-4" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>{needsSetup ? 'Simpan Admin & Masuk SIKADU' : 'Masuk'}</span>
              </button>
            </form>
          )}

          <div className="pt-3 border-t border-slate-100">
            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Data Siswa &amp; Kehadiran terhubung langsung dengan Presensi</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
