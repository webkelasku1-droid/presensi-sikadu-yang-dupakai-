import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  Printer,
  RefreshCw,
} from 'lucide-react';
import type {
  ScheduleDay,
  SikaduAttendanceCode,
  SikaduClassRecapRow,
  SikaduClassStudentAttendanceState,
  SikaduUser,
} from '../../types.ts';
import { sikaduApi, SikaduUnauthorizedError } from '../../utils/sikaduApi.ts';
import { getTodayIsoJakarta, SikaduLogo } from './SikaduShared.tsx';

interface SikaduWaliPanelProps {
  token: string;
  user: SikaduUser;
  schoolLogo: string | null;
  onUnauthorized: () => void;
}

type AttendanceFilter = 'ALL' | 'BELUM' | 'SUDAH';

function toTimeInputValue(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

export function SikaduWaliPanel({
  token,
  user,
  schoolLogo,
  onUnauthorized,
}: SikaduWaliPanelProps) {
  const [tanggal, setTanggal] = useState(() => getTodayIsoJakarta());
  const [schedule, setSchedule] = useState<ScheduleDay | null>(null);
  const [rows, setRows] = useState<SikaduClassStudentAttendanceState[]>([]);
  const [statusMap, setStatusMap] = useState<Record<string, SikaduAttendanceCode>>({});
  const [jamMasukMap, setJamMasukMap] = useState<Record<string, string>>({});
  const [jamPulangMap, setJamPulangMap] = useState<Record<string, string>>({});
  const [ketMap, setKetMap] = useState<Record<string, string>>({});
  const [filterMode, setFilterMode] = useState<AttendanceFilter>('ALL');
  const [loadingInput, setLoadingInput] = useState(true);
  const [saving, setSaving] = useState(false);

  const [rekap, setRekap] = useState<SikaduClassRecapRow[]>([]);
  const [loadingRekap, setLoadingRekap] = useState(true);
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  const loadAttendanceState = useCallback(async () => {
    setLoadingInput(true);
    try {
      const res = await sikaduApi.getWaliAttendanceState(token, tanggal);
      if (res.success) {
        const list = res.students || [];
        const activeSchedule = res.schedule ?? null;
        const defaultMasuk = toTimeInputValue(activeSchedule?.masuk) || '07:00';
        const defaultPulang = toTimeInputValue(activeSchedule?.pulang) || '14:00';

        setSchedule(activeSchedule);
        setRows(list);

        const nextStatus: Record<string, SikaduAttendanceCode> = {};
        const nextMasuk: Record<string, string> = {};
        const nextPulang: Record<string, string> = {};
        const nextKet: Record<string, string> = {};

        for (const s of list) {
          nextStatus[s.nisn] = s.status;
          if (s.hasRecord) {
            nextMasuk[s.nisn] = toTimeInputValue(s.jamMasuk);
            nextPulang[s.nisn] = toTimeInputValue(s.jamPulang);
          } else {
            // Siswa yang belum absen otomatis memakai jadwal jam masuk & pulang Presensi
            nextMasuk[s.nisn] = defaultMasuk;
            nextPulang[s.nisn] = defaultPulang;
          }
          nextKet[s.nisn] = s.keterangan || '';
        }

        setStatusMap(nextStatus);
        setJamMasukMap(nextMasuk);
        setJamPulangMap(nextPulang);
        setKetMap(nextKet);
      } else {
        setFeedback({ text: res.message || 'Gagal memuat status presensi kelas.', isError: true });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setLoadingInput(false);
    }
  }, [token, tanggal, onUnauthorized]);

  const loadReport = useCallback(async () => {
    setLoadingRekap(true);
    try {
      const res = await sikaduApi.getWaliReport(token);
      if (res.success) {
        setRekap(res.rekap || []);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setLoadingRekap(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadAttendanceState();
  }, [loadAttendanceState]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const unrecordedCount = useMemo(
    () => rows.filter((s) => !s.hasRecord).length,
    [rows],
  );
  const recordedCount = rows.length - unrecordedCount;

  const visibleRows = useMemo(() => {
    if (filterMode === 'BELUM') return rows.filter((s) => !s.hasRecord);
    if (filterMode === 'SUDAH') return rows.filter((s) => s.hasRecord);
    return rows;
  }, [rows, filterMode]);

  const defaultMasukStr = toTimeInputValue(schedule?.masuk) || '07:00';
  const defaultPulangStr = toTimeInputValue(schedule?.pulang) || '14:00';

  const handleStatusChange = (nisn: string, nextCode: SikaduAttendanceCode) => {
    setStatusMap((prev) => ({ ...prev, [nisn]: nextCode }));
    if (nextCode === 'H') {
      setJamMasukMap((prev) => ({
        ...prev,
        [nisn]: prev[nisn] || defaultMasukStr,
      }));
      setJamPulangMap((prev) => ({
        ...prev,
        [nisn]: prev[nisn] || defaultPulangStr,
      }));
    }
  };

  const handleSetAllHadir = () => {
    const nextStatus: Record<string, SikaduAttendanceCode> = {};
    const nextMasuk: Record<string, string> = { ...jamMasukMap };
    const nextPulang: Record<string, string> = { ...jamPulangMap };
    for (const s of rows) {
      nextStatus[s.nisn] = 'H';
      if (!nextMasuk[s.nisn]) nextMasuk[s.nisn] = defaultMasukStr;
      if (!nextPulang[s.nisn]) nextPulang[s.nisn] = defaultPulangStr;
    }
    setStatusMap(nextStatus);
    setJamMasukMap(nextMasuk);
    setJamPulangMap(nextPulang);
  };

  const handleApplyScheduleToUnrecorded = () => {
    const nextMasuk: Record<string, string> = { ...jamMasukMap };
    const nextPulang: Record<string, string> = { ...jamPulangMap };
    for (const s of rows) {
      if (!s.hasRecord) {
        nextMasuk[s.nisn] = defaultMasukStr;
        nextPulang[s.nisn] = defaultPulangStr;
      }
    }
    setJamMasukMap(nextMasuk);
    setJamPulangMap(nextPulang);
  };

  const handleSave = async () => {
    setFeedback(null);
    if (!tanggal || rows.length === 0) {
      setFeedback({ text: 'Tidak ada data siswa untuk disimpan.', isError: true });
      return;
    }

    setSaving(true);
    try {
      const entries = rows.map((s) => {
        const status = statusMap[s.nisn] || 'H';
        return {
          nisn: s.nisn,
          status,
          keterangan: (ketMap[s.nisn] || '').trim(),
          jamMasuk: status === 'H' ? (jamMasukMap[s.nisn] || '').trim() : '',
          jamPulang: status === 'H' ? (jamPulangMap[s.nisn] || '').trim() : '',
        };
      });
      const res = await sikaduApi.saveWaliAttendance(token, { tanggal, entries });
      if (res.success) {
        setFeedback({ text: res.message, isError: false });
        await Promise.all([loadAttendanceState(), loadReport()]);
      } else {
        setFeedback({ text: res.message || 'Gagal menyimpan presensi.', isError: true });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setFeedback({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Input & Sinkronisasi Kehadiran */}
      <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-blue-700 flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5" />
              <span>Input &amp; Sinkronisasi Kehadiran Kelas {user.kelas || '-'}</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Jam masuk dan pulang mengikuti jadwal Presensi. Siswa yang belum absen dapat diinput manual di bawah ini.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleApplyScheduleToUnrecorded}
              className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-blue-700 cursor-pointer"
            >
              Isi Jam Jadwal
            </button>
            <button
              type="button"
              onClick={handleSetAllHadir}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Set Semua Hadir (H)
            </button>
            <button
              type="button"
              onClick={() => void loadAttendanceState()}
              className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
              title="Refresh data dari Presensi"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tanggal Presensi
              </label>
              <input
                type="date"
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
              />
            </div>
            {schedule && (
              <div className="px-3.5 py-2 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                <div>
                  <span className="font-bold">Jadwal {schedule.day}:</span>{' '}
                  <span className="font-mono font-semibold">
                    Masuk {defaultMasukStr}
                  </span>
                  <span className="mx-1.5 text-blue-400">·</span>
                  <span className="font-mono font-semibold">
                    Pulang {defaultPulangStr} WIB
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setFilterMode('ALL')}
              className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
                filterMode === 'ALL'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua ({rows.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('BELUM')}
              className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
                filterMode === 'BELUM'
                  ? 'bg-amber-100 text-amber-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Belum Absen ({unrecordedCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('SUDAH')}
              className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
                filterMode === 'SUDAH'
                  ? 'bg-emerald-100 text-emerald-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sudah Absen ({recordedCount})
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-4 py-2.5 rounded-xl text-xs font-medium flex items-center gap-2 ${
              feedback.isError
                ? 'bg-rose-50 border border-rose-200 text-rose-700'
                : 'bg-emerald-50 border border-emerald-200 text-emerald-700'
            }`}
          >
            {!feedback.isError && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 w-12 text-center">No</th>
                <th className="py-2.5 px-3">Nama Siswa &amp; Info Presensi</th>
                <th className="py-2.5 px-3 text-center">Status</th>
                <th className="py-2.5 px-3 w-32">Jam Masuk</th>
                <th className="py-2.5 px-3 w-32">Jam Pulang</th>
                <th className="py-2.5 px-3">Keterangan Tambahan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingInput ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2 text-blue-600" />
                    Memuat data siswa dan presensi...
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    {rows.length === 0
                      ? `Tidak ada siswa terdaftar di kelas ${user.kelas || '-'}.`
                      : 'Tidak ada siswa pada filter ini.'}
                  </td>
                </tr>
              ) : (
                visibleRows.map((s, idx) => {
                  const currentStatus = statusMap[s.nisn] || 'H';
                  const isHadir = currentStatus === 'H';
                  return (
                    <tr
                      key={s.nisn}
                      className={
                        !s.hasRecord
                          ? 'bg-amber-50/40 hover:bg-amber-50/80'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-2.5 px-3 text-center text-slate-500">{idx + 1}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{s.nama}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px]">
                          <span className="font-mono text-slate-400">NISN: {s.nisn}</span>
                          {s.hasRecord ? (
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium ${
                                s.statusPresensi === 'TERLAMBAT MASUK'
                                  ? 'bg-amber-100 text-amber-800'
                                  : s.status === 'H'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {s.jamMasuk !== '-' ? `${s.statusPresensi} (${s.jamMasuk})` : s.statusPresensi}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                              Belum Absen (Input Manual)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center justify-center gap-2.5">
                          {(['H', 'I', 'S', 'A'] as SikaduAttendanceCode[]).map((code) => {
                            const colorMap: Record<SikaduAttendanceCode, string> = {
                              H: 'text-emerald-700',
                              I: 'text-blue-700',
                              S: 'text-amber-700',
                              A: 'text-rose-700',
                            };
                            return (
                              <label
                                key={code}
                                className={`inline-flex items-center gap-1 font-bold cursor-pointer ${colorMap[code]}`}
                              >
                                <input
                                  type="radio"
                                  name={`st_${s.nisn}`}
                                  value={code}
                                  checked={currentStatus === code}
                                  onChange={() => handleStatusChange(s.nisn, code)}
                                  className="accent-blue-600 cursor-pointer"
                                />
                                <span>{code}</span>
                              </label>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="time"
                          disabled={!isHadir}
                          value={isHadir ? (jamMasukMap[s.nisn] || '') : ''}
                          onChange={(e) =>
                            setJamMasukMap((prev) => ({ ...prev, [s.nisn]: e.target.value }))
                          }
                          aria-label={`Jam masuk ${s.nama}`}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono text-xs focus:outline-none focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="time"
                          disabled={!isHadir}
                          value={isHadir ? (jamPulangMap[s.nisn] || '') : ''}
                          onChange={(e) =>
                            setJamPulangMap((prev) => ({ ...prev, [s.nisn]: e.target.value }))
                          }
                          aria-label={`Jam pulang ${s.nama}`}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono text-xs focus:outline-none focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          value={ketMap[s.nisn] || ''}
                          onChange={(e) =>
                            setKetMap((prev) => ({ ...prev, [s.nisn]: e.target.value }))
                          }
                          placeholder={s.hasRecord ? 'Keterangan' : 'Opsional (cth: Input manual wali)'}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-blue-600"
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || rows.length === 0}
          className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
        >
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>Simpan &amp; Sinkronkan Presensi Kelas</span>
        </button>
      </section>

      {/* Area Cetak Rekap Wali */}
      <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-3">
            <SikaduLogo schoolLogo={schoolLogo} size="md" />
            <div>
              <h4 className="text-base font-extrabold text-slate-900">SMP NEGERI 1 NGAWEN</h4>
              <p className="text-xs text-slate-500">
                Rekapitulasi Presensi &amp; Catatan Siswa Kelas {user.kelas || '-'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="no-print px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak Laporan</span>
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-800 text-white">
              <tr>
                <th className="py-2.5 px-3">NISN</th>
                <th className="py-2.5 px-3">Nama Siswa</th>
                <th className="py-2.5 px-2 text-center w-12">H</th>
                <th className="py-2.5 px-2 text-center w-12">I</th>
                <th className="py-2.5 px-2 text-center w-12">S</th>
                <th className="py-2.5 px-2 text-center w-12">A</th>
                <th className="py-2.5 px-3 w-1/3">Catatan Guru Mapel</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loadingRekap ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Memuat rekap kelas...
                  </td>
                </tr>
              ) : rekap.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Belum ada rekap data siswa.
                  </td>
                </tr>
              ) : (
                rekap.map((r) => (
                  <tr key={r.nisn}>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{r.nisn}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{r.nama}</td>
                    <td className="py-2.5 px-2 text-center font-bold text-emerald-700">{r.h}</td>
                    <td className="py-2.5 px-2 text-center font-bold text-blue-700">{r.i}</td>
                    <td className="py-2.5 px-2 text-center font-bold text-amber-700">{r.s}</td>
                    <td className="py-2.5 px-2 text-center font-bold text-rose-700">{r.a}</td>
                    <td className="py-2.5 px-3 text-slate-600">{r.catatanGuru}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
