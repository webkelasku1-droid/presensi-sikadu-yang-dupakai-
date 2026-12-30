import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Globe2, Loader2, RefreshCw } from 'lucide-react';
import type { SikaduClassRecapRow, SikaduGlobalRecapRow } from '../../types.ts';
import { sikaduApi, SikaduUnauthorizedError } from '../../utils/sikaduApi.ts';

interface SikaduKepsekPanelProps {
  token: string;
  onUnauthorized: () => void;
}

export function SikaduKepsekPanel({ token, onUnauthorized }: SikaduKepsekPanelProps) {
  const [globalData, setGlobalData] = useState<SikaduGlobalRecapRow[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [selectedClass, setSelectedClass] = useState('');
  const [classRecap, setClassRecap] = useState<SikaduClassRecapRow[]>([]);
  const [loadingGlobal, setLoadingGlobal] = useState(true);
  const [loadingClass, setLoadingClass] = useState(false);

  const loadGlobalAndClasses = useCallback(async () => {
    setLoadingGlobal(true);
    try {
      const [globalRes, classesRes] = await Promise.all([
        sikaduApi.getGlobalReport(token),
        sikaduApi.getClasses(token),
      ]);
      if (globalRes.success) setGlobalData(globalRes.globalData || []);
      if (classesRes.success) {
        const list = classesRes.classes || [];
        setClasses(list);
        setSelectedClass((prev) => (prev && list.includes(prev) ? prev : list[0] ?? ''));
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setLoadingGlobal(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadGlobalAndClasses();
  }, [loadGlobalAndClasses]);

  useEffect(() => {
    if (!selectedClass) {
      setClassRecap([]);
      return;
    }
    let cancelled = false;
    setLoadingClass(true);
    sikaduApi
      .getClassReport(token, selectedClass)
      .then((res) => {
        if (!cancelled && res.success) setClassRecap(res.rekap || []);
      })
      .catch((err) => {
        if (err instanceof SikaduUnauthorizedError) onUnauthorized();
      })
      .finally(() => {
        if (!cancelled) setLoadingClass(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, selectedClass, onUnauthorized]);

  return (
    <div className="space-y-5">
      {/* Rekap Global */}
      <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-blue-700 flex items-center gap-2">
            <Globe2 className="w-5 h-5" />
            <span>Rekapitulasi Kehadiran Global (Seluruh Kelas)</span>
          </h3>
          <button
            type="button"
            onClick={() => void loadGlobalAndClasses()}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-800 text-white text-center">
              <tr>
                <th className="py-2.5 px-3 text-left">Kelas</th>
                <th className="py-2.5 px-3">Siswa</th>
                <th className="py-2.5 px-3">Total Hadir (H)</th>
                <th className="py-2.5 px-3">Total Izin (I)</th>
                <th className="py-2.5 px-3">Total Sakit (S)</th>
                <th className="py-2.5 px-3">Total Alpa (A)</th>
                <th className="py-2.5 px-3">Total Record</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-center">
              {loadingGlobal ? (
                <tr>
                  <td colSpan={7} className="py-8 text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2 text-blue-600" />
                    Memuat rekap global...
                  </td>
                </tr>
              ) : globalData.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-slate-500">
                    Belum ada data kelas atau kehadiran.
                  </td>
                </tr>
              ) : (
                globalData.map((g) => (
                  <tr key={g.kelas} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 text-left font-bold text-slate-900">
                      Kelas {g.kelas}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 tabular-nums">{g.totalSiswa}</td>
                    <td className="py-2.5 px-3 font-bold text-emerald-700 tabular-nums">{g.h}</td>
                    <td className="py-2.5 px-3 font-bold text-blue-700 tabular-nums">{g.i}</td>
                    <td className="py-2.5 px-3 font-bold text-amber-700 tabular-nums">{g.s}</td>
                    <td className="py-2.5 px-3 font-bold text-rose-700 tabular-nums">{g.a}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800 tabular-nums">
                      {g.total}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Detail Per Kelas */}
      <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-blue-700 flex items-center gap-2">
            <BarChart3 className="w-5 h-5" />
            <span>Detail Presensi &amp; Catatan Guru Per Kelas</span>
          </h3>
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-700">Pilih Kelas:</label>
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
            >
              {classes.length === 0 ? (
                <option value="">Tidak ada kelas</option>
              ) : (
                classes.map((k) => (
                  <option key={k} value={k}>
                    Kelas {k}
                  </option>
                ))
              )}
            </select>
          </div>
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
              {loadingClass ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Memuat detail kelas...
                  </td>
                </tr>
              ) : classRecap.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Belum ada rekap untuk kelas ini.
                  </td>
                </tr>
              ) : (
                classRecap.map((r) => (
                  <tr key={r.nisn} className="hover:bg-slate-50">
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
