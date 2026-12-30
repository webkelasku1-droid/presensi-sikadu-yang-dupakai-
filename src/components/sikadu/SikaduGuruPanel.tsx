import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, NotebookPen, User, Users } from 'lucide-react';
import type { SikaduStudentOption, SikaduUser } from '../../types.ts';
import { sikaduApi, SikaduUnauthorizedError } from '../../utils/sikaduApi.ts';
import { getTodayIsoJakarta } from './SikaduShared.tsx';

interface SikaduGuruPanelProps {
  token: string;
  user: SikaduUser;
  onUnauthorized: () => void;
}

export function SikaduGuruPanel({ token, user, onUnauthorized }: SikaduGuruPanelProps) {
  const [mode, setMode] = useState<'satuan' | 'massal'>('satuan');
  const [classes, setClasses] = useState<string[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(true);

  // Satuan
  const [tglSatuan, setTglSatuan] = useState(() => getTodayIsoJakarta());
  const [kelasSatuan, setKelasSatuan] = useState('');
  const [siswaSatuanList, setSiswaSatuanList] = useState<SikaduStudentOption[]>([]);
  const [selectedNisn, setSelectedNisn] = useState('');
  const [catatanSatuan, setCatatanSatuan] = useState('');
  const [savingSatuan, setSavingSatuan] = useState(false);

  // Massal
  const [tglMassal, setTglMassal] = useState(() => getTodayIsoJakarta());
  const [kelasMassal, setKelasMassal] = useState('');
  const [siswaMassalList, setSiswaMassalList] = useState<SikaduStudentOption[]>([]);
  const [massalNotes, setMassalNotes] = useState<Record<string, string>>({});
  const [savingMassal, setSavingMassal] = useState(false);

  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  const loadClasses = useCallback(async () => {
    setLoadingClasses(true);
    try {
      const res = await sikaduApi.getClasses(token);
      if (res.success && res.classes.length > 0) {
        setClasses(res.classes);
        setKelasSatuan((prev) => prev || res.classes[0]);
        setKelasMassal((prev) => prev || res.classes[0]);
      } else {
        setClasses([]);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setLoadingClasses(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  useEffect(() => {
    if (!kelasSatuan) {
      setSiswaSatuanList([]);
      setSelectedNisn('');
      return;
    }
    let cancelled = false;
    sikaduApi
      .getStudents(token, kelasSatuan)
      .then((res) => {
        if (cancelled) return;
        const list = res.success ? res.students : [];
        setSiswaSatuanList(list);
        setSelectedNisn(list[0]?.nisn ?? '');
      })
      .catch((err) => {
        if (err instanceof SikaduUnauthorizedError) onUnauthorized();
      });
    return () => {
      cancelled = true;
    };
  }, [token, kelasSatuan, onUnauthorized]);

  useEffect(() => {
    if (!kelasMassal) {
      setSiswaMassalList([]);
      setMassalNotes({});
      return;
    }
    let cancelled = false;
    sikaduApi
      .getStudents(token, kelasMassal)
      .then((res) => {
        if (cancelled) return;
        setSiswaMassalList(res.success ? res.students : []);
        setMassalNotes({});
      })
      .catch((err) => {
        if (err instanceof SikaduUnauthorizedError) onUnauthorized();
      });
    return () => {
      cancelled = true;
    };
  }, [token, kelasMassal, onUnauthorized]);

  const handleSaveSatuan = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!tglSatuan || !selectedNisn || !catatanSatuan.trim()) {
      setFeedback({
        text: 'Tentukan tanggal, pilih siswa, dan isi catatan terlebih dahulu.',
        isError: true,
      });
      return;
    }

    setSavingSatuan(true);
    try {
      const res = await sikaduApi.saveGuruNote(token, {
        tanggal: tglSatuan,
        kelas: kelasSatuan,
        nisn: selectedNisn,
        catatan: catatanSatuan.trim(),
      });
      if (res.success) {
        setCatatanSatuan('');
        setFeedback({ text: res.message, isError: false });
      } else {
        setFeedback({ text: res.message || 'Gagal menyimpan catatan.', isError: true });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setFeedback({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setSavingSatuan(false);
    }
  };

  const handleSaveMassal = async () => {
    setFeedback(null);
    if (!tglMassal) {
      setFeedback({ text: 'Tentukan tanggal catatan massal terlebih dahulu.', isError: true });
      return;
    }

    const entries = siswaMassalList
      .map((s) => ({
        nisn: s.nisn,
        kelas: kelasMassal,
        catatan: (massalNotes[s.nisn] || '').trim(),
      }))
      .filter((item) => item.catatan !== '');

    if (entries.length === 0) {
      setFeedback({ text: 'Minimal isi satu catatan siswa sebelum menyimpan.', isError: true });
      return;
    }

    setSavingMassal(true);
    try {
      const res = await sikaduApi.saveGuruNotesBatch(token, {
        tanggal: tglMassal,
        entries,
      });
      if (res.success) {
        setMassalNotes({});
        setFeedback({ text: res.message, isError: false });
      } else {
        setFeedback({ text: res.message || 'Gagal menyimpan catatan massal.', isError: true });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setFeedback({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setSavingMassal(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-bold text-blue-700 flex items-center gap-2">
          <NotebookPen className="w-5 h-5" />
          <span>Input Catatan &amp; Perilaku Siswa</span>
        </h3>
        <div className="inline-flex bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => {
              setMode('satuan');
              setFeedback(null);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              mode === 'satuan' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Per Siswa</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('massal');
              setFeedback(null);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              mode === 'massal' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Massal (1 Kelas)</span>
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

      {loadingClasses ? (
        <div className="py-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Memuat daftar kelas dari Presensi...</span>
        </div>
      ) : classes.length === 0 ? (
        <p className="text-xs text-slate-500 bg-slate-50 rounded-xl p-6 text-center">
          Belum ada data kelas/siswa di database Presensi. Tambahkan data siswa terlebih dahulu melalui Admin Presensi atau Admin SIKADU.
        </p>
      ) : mode === 'satuan' ? (
        <form onSubmit={handleSaveSatuan} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tanggal Catatan
              </label>
              <input
                type="date"
                value={tglSatuan}
                onChange={(e) => setTglSatuan(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mata Pelajaran
              </label>
              <input
                type="text"
                readOnly
                value={user.mapel || 'Guru Mapel'}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pilih Kelas
              </label>
              <select
                value={kelasSatuan}
                onChange={(e) => setKelasSatuan(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-blue-600"
              >
                {classes.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pilih Siswa
              </label>
              <select
                value={selectedNisn}
                onChange={(e) => setSelectedNisn(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-blue-600"
              >
                {siswaSatuanList.length === 0 ? (
                  <option value="">Tidak ada siswa</option>
                ) : (
                  siswaSatuanList.map((s) => (
                    <option key={s.nisn} value={s.nisn}>
                      {s.nama} ({s.nisn})
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Catatan / Perilaku / Perkembangan Siswa
            </label>
            <textarea
              rows={3}
              value={catatanSatuan}
              onChange={(e) => setCatatanSatuan(e.target.value)}
              placeholder="Tuliskan catatan untuk siswa di sini..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
            />
          </div>

          <button
            type="submit"
            disabled={savingSatuan}
            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
          >
            {savingSatuan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Simpan Catatan</span>
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tanggal Catatan Massal
              </label>
              <input
                type="date"
                value={tglMassal}
                onChange={(e) => setTglMassal(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pilih Kelas
              </label>
              <select
                value={kelasMassal}
                onChange={(e) => setKelasMassal(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-blue-600"
              >
                {classes.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 w-12 text-center">No</th>
                  <th className="py-2.5 px-3 w-1/3">Nama Siswa</th>
                  <th className="py-2.5 px-3">Catatan / Perilaku Guru Mapel</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {siswaMassalList.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      Tidak ada siswa di kelas ini.
                    </td>
                  </tr>
                ) : (
                  siswaMassalList.map((s, idx) => (
                    <tr key={s.nisn} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 text-center text-slate-500">{idx + 1}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-800">{s.nama}</div>
                        <div className="text-[11px] font-mono text-slate-400">NISN: {s.nisn}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          value={massalNotes[s.nisn] || ''}
                          onChange={(e) =>
                            setMassalNotes((prev) => ({ ...prev, [s.nisn]: e.target.value }))
                          }
                          placeholder={`Tulis catatan untuk ${s.nama}...`}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-blue-600"
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveMassal()}
            disabled={savingMassal}
            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
          >
            {savingMassal && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Simpan Catatan Massal</span>
          </button>
        </div>
      )}
    </div>
  );
}
