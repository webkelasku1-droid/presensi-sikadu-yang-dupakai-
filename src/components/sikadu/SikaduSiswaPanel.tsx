import { useCallback, useEffect, useState } from 'react';
import { CalendarCheck, Loader2, NotebookPen, RefreshCw } from 'lucide-react';
import type { SikaduStudentPortalData } from '../../types.ts';
import { sikaduApi, SikaduUnauthorizedError } from '../../utils/sikaduApi.ts';
import { StatusCodeBadge } from './SikaduShared.tsx';

interface SikaduSiswaPanelProps {
  token: string;
  onUnauthorized: () => void;
}

export function SikaduSiswaPanel({ token, onUnauthorized }: SikaduSiswaPanelProps) {
  const [data, setData] = useState<SikaduStudentPortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await sikaduApi.getSiswaData(token);
      if (res.success) {
        setData({
          siswa: res.siswa,
          catatan: res.catatan || [],
          kehadiran: res.kehadiran || [],
        });
      } else {
        setErrorMsg(res.message || 'Gagal memuat data siswa.');
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg('Gagal menghubungi server.');
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (loading && !data) {
    return (
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        <span>Memuat catatan dan riwayat presensi Anda...</span>
      </div>
    );
  }

  const catatan = data?.catatan ?? [];
  const kehadiran = data?.kehadiran ?? [];
  const countH = kehadiran.filter((k) => k.status === 'H').length;
  const countI = kehadiran.filter((k) => k.status === 'I').length;
  const countS = kehadiran.filter((k) => k.status === 'S').length;
  const countA = kehadiran.filter((k) => k.status === 'A').length;

  return (
    <div className="space-y-4">
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium px-4 py-2.5 rounded-xl">
          {errorMsg}
        </div>
      )}

      {/* Ringkasan Kehadiran Pribadi */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-emerald-200 p-3.5 text-center">
          <div className="text-2xl font-extrabold text-emerald-700 tabular-nums">{countH}</div>
          <div className="text-xs font-semibold text-slate-600 mt-0.5">Hadir (H)</div>
        </div>
        <div className="bg-white rounded-xl border border-blue-200 p-3.5 text-center">
          <div className="text-2xl font-extrabold text-blue-700 tabular-nums">{countI}</div>
          <div className="text-xs font-semibold text-slate-600 mt-0.5">Izin (I)</div>
        </div>
        <div className="bg-white rounded-xl border border-amber-200 p-3.5 text-center">
          <div className="text-2xl font-extrabold text-amber-700 tabular-nums">{countS}</div>
          <div className="text-xs font-semibold text-slate-600 mt-0.5">Sakit (S)</div>
        </div>
        <div className="bg-white rounded-xl border border-rose-200 p-3.5 text-center">
          <div className="text-2xl font-extrabold text-rose-700 tabular-nums">{countA}</div>
          <div className="text-xs font-semibold text-slate-600 mt-0.5">Alpa (A)</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Catatan Guru */}
        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-base font-bold text-blue-700 flex items-center gap-2">
              <NotebookPen className="w-4 h-4" />
              <span>Catatan Guru Mapel &amp; Perilaku</span>
            </h3>
            <button
              type="button"
              onClick={() => void loadData()}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-blue-600 cursor-pointer"
              title="Muat ulang"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
          {catatan.length === 0 ? (
            <p className="text-xs text-slate-500 bg-slate-50 rounded-xl p-6 text-center">
              Belum ada catatan dari guru.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {catatan.map((c) => (
                <li key={c.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-blue-700">
                      {c.mapel} ({c.namaGuru})
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">{c.tanggal}</span>
                  </div>
                  <p className="text-sm text-slate-700 leading-relaxed">{c.catatan}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Riwayat Kehadiran Sync Presensi */}
        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 flex flex-col">
          <h3 className="text-base font-bold text-blue-700 flex items-center gap-2 mb-4">
            <CalendarCheck className="w-4 h-4" />
            <span>Riwayat Kehadiran (Sinkron Presensi)</span>
          </h3>
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Tanggal</th>
                  <th className="py-2.5 px-3 text-center">Status</th>
                  <th className="py-2.5 px-3">Jam Masuk / Pulang</th>
                  <th className="py-2.5 px-3">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {kehadiran.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 px-3 text-center text-slate-500">
                      Belum ada data presensi.
                    </td>
                  </tr>
                ) : (
                  kehadiran.map((h, idx) => (
                    <tr key={h.id ?? `${h.rawDate}-${idx}`} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {h.tanggal}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <StatusCodeBadge code={h.status} />
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 font-mono whitespace-nowrap">
                        {h.jamMasuk !== '-' || h.jamPulang !== '-' ? (
                          <span>
                            {h.jamMasuk} / {h.jamPulang}
                          </span>
                        ) : (
                          <span>-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {h.keterangan || (h.statusPresensi === 'TERLAMBAT MASUK' ? 'Terlambat' : '-')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
