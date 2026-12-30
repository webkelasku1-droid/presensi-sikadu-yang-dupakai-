import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MessageSquare,
  RefreshCw,
  Save,
  UserCheck,
} from 'lucide-react';
import type { ScheduleDay } from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';

interface AdminSettingsTabProps {
  token: string;
  onUnauthorized: () => void;
}

export function AdminSettingsTab({ token, onUnauthorized }: AdminSettingsTabProps) {
  const [schedule, setSchedule] = useState<ScheduleDay[]>([]);
  const [newPin, setNewPin] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [envPinManaged, setEnvPinManaged] = useState(false);

  const [fonnteTokenInput, setFonnteTokenInput] = useState('');
  const [hasSavedFonnte, setHasSavedFonnte] = useState(false);
  const [maskedFonnte, setMaskedFonnte] = useState('');
  const [envFonnteManaged, setEnvFonnteManaged] = useState(false);
  const [showFonnte, setShowFonnte] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [savingFonnte, setSavingFonnte] = useState(false);
  const [principalName, setPrincipalName] = useState('');
  const [principalNip, setPrincipalNip] = useState('');
  const [savingPrincipal, setSavingPrincipal] = useState(false);
  const [scheduleMsg, setScheduleMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [fonnteMsg, setFonnteMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [principalMsg, setPrincipalMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAdminSettings(token);
      if (res.success) {
        setSchedule(res.schedule || []);
        setHasSavedFonnte(Boolean(res.hasSavedToken));
        setMaskedFonnte(res.maskedToken || '');
        setEnvFonnteManaged(Boolean(res.envFonnteManaged));
        setEnvPinManaged(Boolean(res.envPinManaged));
        setPrincipalName(res.principalName || '');
        setPrincipalNip(res.principalNip || '');
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void fetchSettings();
  }, [fetchSettings]);

  const updateDayTime = (index: number, field: 'masuk' | 'pulang', value: string) => {
    setSchedule((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)),
    );
  };

  const handleSaveSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSchedule(true);
    setScheduleMsg(null);
    try {
      const res = await api.updateAdminSettings(token, schedule, newPin.trim());
      if (res.success) {
        setNewPin('');
        setScheduleMsg({ text: res.message, isError: false });
      } else {
        setScheduleMsg({ text: res.message || 'Gagal menyimpan jadwal.', isError: true });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setScheduleMsg({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleSaveFonnte = async (e: FormEvent) => {
    e.preventDefault();
    setSavingFonnte(true);
    setFonnteMsg(null);
    try {
      const res = await api.saveFonnteToken(token, fonnteTokenInput.trim());
      if (res.success) {
        setHasSavedFonnte(Boolean(res.hasSavedToken));
        setMaskedFonnte(res.maskedToken || '');
        setFonnteTokenInput('');
        setFonnteMsg({ text: res.message, isError: false });
      } else {
        setFonnteMsg({ text: res.message || 'Gagal menyimpan token.', isError: true });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setFonnteMsg({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setSavingFonnte(false);
    }
  };

  const handleSavePrincipal = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPrincipal(true);
    setPrincipalMsg(null);
    try {
      const res = await api.savePrincipalInfo(token, {
        name: principalName.trim(),
        nip: principalNip.trim(),
      });
      if (res.success) {
        setPrincipalName(res.principalName ?? principalName.trim());
        setPrincipalNip(res.principalNip ?? principalNip.trim());
        setPrincipalMsg({ text: res.message, isError: false });
      } else {
        setPrincipalMsg({
          text: res.message || 'Gagal menyimpan data kepala sekolah.',
          isError: true,
        });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setPrincipalMsg({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setSavingPrincipal(false);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6 no-print">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-start gap-3">
          <Clock className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-base font-bold text-slate-100">
              Atur Jam, Kepala Sekolah &amp; Gateway WA
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Sesuaikan jadwal harian, nama kepala sekolah untuk tanda tangan hasil cetak, PIN admin, dan token Fonnte.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchSettings()}
          className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
          <span>Refresh</span>
        </button>
      </div>

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
          <span>Memuat pengaturan jadwal...</span>
        </div>
      ) : (
        <>
          <form onSubmit={handleSaveSchedule} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {schedule.map((item, idx) => (
                <div
                  key={item.dayOfWeek}
                  className="bg-slate-950 border border-slate-800 p-4 rounded-xl space-y-3"
                >
                  <div className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                    {item.day}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Jam Masuk</label>
                      <input
                        type="time"
                        value={item.masuk}
                        onChange={(e) => updateDayTime(idx, 'masuk', e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono w-full text-slate-100 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Jam Pulang</label>
                      <input
                        type="time"
                        value={item.pulang}
                        onChange={(e) => updateDayTime(idx, 'pulang', e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono w-full text-slate-100 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-4 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  PIN Admin Baru (Opsional)
                </label>
                <div className="relative">
                  <input
                    type={showNewPin ? 'text' : 'password'}
                    disabled={envPinManaged}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    placeholder={
                      envPinManaged
                        ? 'Dikelola via variabel server ADMIN_PIN'
                        : 'Kosongkan jika tidak diubah'
                    }
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 pr-10 text-xs w-full text-slate-100 placeholder:text-slate-500 disabled:opacity-60 focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    disabled={envPinManaged}
                    onClick={() => setShowNewPin((prev) => !prev)}
                    aria-label={showNewPin ? 'Sembunyikan PIN Admin Baru' : 'Lihat PIN Admin Baru'}
                    title={showNewPin ? 'Sembunyikan PIN' : 'Lihat PIN'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {showNewPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3">
                {scheduleMsg && (
                  <span
                    className={`text-xs font-medium ${
                      scheduleMsg.isError ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {scheduleMsg.text}
                  </span>
                )}
                <button
                  type="submit"
                  disabled={savingSchedule}
                  className="bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                >
                  {savingSchedule ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Simpan Jadwal</span>
                </button>
              </div>
            </div>
          </form>

          {/* Identitas Kepala Sekolah untuk Cetak Rekap */}
          <form onSubmit={handleSavePrincipal} className="pt-5 border-t border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-400">
                <UserCheck className="w-4 h-4" />
                <span>Kepala Sekolah (Tanda Tangan Hasil Cetak)</span>
              </div>
              <span className="text-xs text-slate-400">
                Ditampilkan pada semua lembar cetak rekap presensi
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  Nama Kepala Sekolah
                </label>
                <input
                  type="text"
                  value={principalName}
                  onChange={(e) => setPrincipalName(e.target.value)}
                  placeholder="Contoh: Drs. Budi Santoso, M.Pd."
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs w-full text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  NIP Kepala Sekolah (Opsional)
                </label>
                <input
                  type="text"
                  value={principalNip}
                  onChange={(e) => setPrincipalNip(e.target.value)}
                  placeholder="Contoh: 19680512 199403 1 004"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs w-full text-slate-100 font-mono placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              {principalMsg && (
                <span
                  className={`text-xs font-medium ${
                    principalMsg.isError ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {principalMsg.text}
                </span>
              )}
              <button
                type="submit"
                disabled={savingPrincipal}
                className="bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                {savingPrincipal ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Simpan Kepala Sekolah</span>
              </button>
            </div>
          </form>

          {/* Konfigurasi Token WhatsApp Fonnte */}
          <form onSubmit={handleSaveFonnte} className="pt-5 border-t border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                <MessageSquare className="w-4 h-4" />
                <span>Token Gateway WhatsApp Fonnte</span>
              </div>
              <div className="text-xs text-slate-400">
                {envFonnteManaged
                  ? 'Aktif melalui konfigurasi server'
                  : hasSavedFonnte
                    ? `Token tersimpan (${maskedFonnte})`
                    : 'Belum dikonfigurasi'}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type={showFonnte ? 'text' : 'password'}
                  disabled={envFonnteManaged}
                  value={fonnteTokenInput}
                  onChange={(e) => setFonnteTokenInput(e.target.value)}
                  placeholder={
                    envFonnteManaged
                      ? 'Dikelola via variabel server FONNTE_TOKEN'
                      : 'Masukkan token baru atau kosongkan lalu simpan untuk menghapus'
                  }
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 pr-10 text-xs w-full text-slate-100 font-mono placeholder:text-slate-500 disabled:opacity-60 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={envFonnteManaged}
                  onClick={() => setShowFonnte((prev) => !prev)}
                  aria-label={showFonnte ? 'Sembunyikan Token Fonnte' : 'Lihat Token Fonnte'}
                  title={showFonnte ? 'Sembunyikan Token' : 'Lihat Token'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  {showFonnte ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <button
                type="submit"
                disabled={savingFonnte || envFonnteManaged}
                className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white px-5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                {savingFonnte ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5" />
                )}
                <span>Simpan Token</span>
              </button>
            </div>

            {fonnteMsg && (
              <p
                className={`text-xs font-medium ${
                  fonnteMsg.isError ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {fonnteMsg.text}
              </p>
            )}
          </form>
        </>
      )}
    </div>
  );
}
