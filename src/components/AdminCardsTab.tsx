import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { CreditCard, Loader2, Printer, RefreshCw } from 'lucide-react';
import type { Student } from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';

interface AdminCardsTabProps {
  token: string;
  logoUrl: string | null;
  onUnauthorized: () => void;
}

function StudentIdCard({ student, logoUrl }: { student: Student; logoUrl: string | null }) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    const text = student.barcode || student.nisn;
    QRCode.toDataURL(text, { width: 150, margin: 1 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [student.barcode, student.nisn]);

  const nameLen = student.name.length;
  const nameSizeClass =
    nameLen > 28 ? 'text-[8.5px]' : nameLen > 20 ? 'text-[9.5px]' : 'text-[11px]';

  return (
    <div className="id-card bg-gradient-to-br from-slate-50 via-white to-blue-50 text-slate-900 border border-slate-300 rounded-xl p-2.5 flex flex-col justify-between relative overflow-hidden shadow-sm">
      {/* Watermark */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-[0.06] z-0">
        {logoUrl ? (
          <img
            src={logoUrl}
            alt=""
            referrerPolicy="no-referrer"
            className="w-28 h-28 object-contain"
          />
        ) : (
          <span className="font-black text-indigo-950 text-3xl tracking-tight">LOGO</span>
        )}
      </div>

      {/* Header Kartu */}
      <div className="relative z-10 border-b-2 border-blue-900 pb-1 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt="Logo"
              referrerPolicy="no-referrer"
              className="w-7 h-7 object-contain"
            />
          ) : (
            <div className="w-7 h-7 bg-indigo-900/10 rounded flex items-center justify-center font-black text-indigo-950 text-[8px]">
              LOGO
            </div>
          )}
          <div>
            <h4 className="font-extrabold text-[8.5px] text-blue-950 tracking-wide leading-none uppercase">
              KARTU PRESENSI SISWA
            </h4>
            <p className="text-[11px] text-blue-900 font-bold leading-tight mt-0.5 uppercase tracking-wide">
              SMP NEGERI 1 NGAWEN
            </p>
          </div>
        </div>
        <span className="text-[6.5px] font-extrabold text-blue-900 tracking-wider uppercase">
          OFFICIAL ID
        </span>
      </div>

      {/* Isi Kartu */}
      <div className="relative z-10 flex items-center justify-between my-auto px-0.5 gap-2">
        <div className="text-left space-y-1.5 flex-1 min-w-0">
          <div>
            <p className="text-[8px] text-slate-500 uppercase font-bold tracking-wider leading-none">
              Nama Siswa
            </p>
            <p className={`font-black text-slate-900 ${nameSizeClass} student-name-clamp uppercase mt-0.5`}>
              {student.name}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1 pt-0.5">
            <div>
              <p className="text-[8px] text-slate-500 uppercase font-bold tracking-wider leading-none">
                NISN
              </p>
              <p className="font-bold text-blue-900 text-[8.5px] leading-tight font-mono mt-0.5">
                {student.nisn}
              </p>
            </div>
            <div>
              <p className="text-[8px] text-slate-500 uppercase font-bold tracking-wider leading-none">
                Kelas
              </p>
              <p className="font-bold text-indigo-950 text-[8.5px] leading-tight mt-0.5">
                {student.className || '-'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col items-center bg-white p-1 border border-slate-200 rounded-lg shrink-0">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={`QR ${student.nisn}`} className="w-[74px] h-[74px] block" />
          ) : (
            <div className="w-[74px] h-[74px] bg-slate-100 flex items-center justify-center text-[8px] text-slate-400">
              QR
            </div>
          )}
          <span className="text-[6px] font-mono text-slate-700 font-bold mt-0.5 tracking-tight">
            {student.barcode || student.nisn}
          </span>
        </div>
      </div>

      {/* Footer Kartu */}
      <div className="relative z-10 border-t border-slate-200 pt-1 flex justify-between items-center text-[5.5px] text-slate-500 font-medium">
        <span>Berlaku Selama Menjadi Siswa Aktif</span>
        <span className="font-bold text-blue-900 uppercase">SMPN 1 NGAWEN</span>
      </div>
    </div>
  );
}

export function AdminCardsTab({ token, logoUrl, onUnauthorized }: AdminCardsTabProps) {
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [tingkatFilter, setTingkatFilter] = useState('ALL');
  const [classFilter, setClassFilter] = useState('ALL');

  const fetchStudents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getStudents(token);
      if (res.success) {
        setStudents(res.students || []);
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
    void fetchStudents();
  }, [fetchStudents]);

  const studentsByTingkat = useMemo(() => {
    if (tingkatFilter === 'ALL') return students;
    return students.filter((s) => s.className.trim().startsWith(tingkatFilter));
  }, [students, tingkatFilter]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of studentsByTingkat) {
      if (s.className) set.add(s.className);
    }
    return Array.from(set).sort();
  }, [studentsByTingkat]);

  const filteredStudents = useMemo(() => {
    if (classFilter === 'ALL') return studentsByTingkat;
    return studentsByTingkat.filter((s) => s.className === classFilter);
  }, [studentsByTingkat, classFilter]);

  return (
    <div className="space-y-5">
      {/* Toolbar Kontrol */}
      <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex items-start gap-3">
          <CreditCard className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-base font-bold text-slate-100">Cetak Kartu Presensi Siswa</h3>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              Menampilkan {filteredStudents.length} kartu siap cetak (ukuran standar CR80 / A4 2 kolom)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={tingkatFilter}
            onChange={(e) => {
              setTingkatFilter(e.target.value);
              setClassFilter('ALL');
            }}
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-medium text-slate-100 focus:outline-none focus:border-amber-500"
          >
            <option value="ALL">Semua Tingkat</option>
            <option value="7">Kelas 7</option>
            <option value="8">Kelas 8</option>
            <option value="9">Kelas 9</option>
          </select>

          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-medium text-slate-100 focus:outline-none focus:border-amber-500"
          >
            <option value="ALL">Semua Kelas ({studentsByTingkat.length})</option>
            {classOptions.map((cls) => (
              <option key={cls} value={cls}>
                Kelas {cls}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void fetchStudents()}
            className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            disabled={filteredStudents.length === 0}
            onClick={() => window.print()}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak Kartu</span>
          </button>
        </div>
      </div>

      {/* Area Cetak Kartu */}
      <div id="printableAreaContainer">
        {loading ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center text-xs text-slate-400 no-print">
            <Loader2 className="w-5 h-5 animate-spin inline mr-2 text-amber-400" />
            Menyiapkan kartu siswa...
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center text-xs text-slate-400 no-print">
            Belum ada siswa untuk filter yang dipilih. Tambahkan siswa di menu Data Siswa.
          </div>
        ) : (
          <div
            id="printableArea"
            className="grid grid-cols-1 md:grid-cols-2 gap-4 justify-items-center"
          >
            {filteredStudents.map((student) => (
              <StudentIdCard key={student.id} student={student} logoUrl={logoUrl} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
