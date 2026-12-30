import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CalendarCheck,
  ClipboardList,
  Clock,
  Cloud,
  CreditCard,
  Image as ImageIcon,
  NotebookPen,
  Printer,
  RefreshCw,
  School,
  ShieldCheck,
  Users,
  Volume2,
} from 'lucide-react';
import type { MasterAdminOverview, SikaduRole } from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';
import { AUTO_CLOUD_SYNC_EVENT } from '../utils/autoCloudSync.ts';

export type OverviewTargetSection =
  | 'ringkasan'
  | 'keamanan'
  | 'backup'
  | 'presensi-rekap'
  | 'presensi-siswa'
  | 'presensi-setting'
  | 'presensi-logo'
  | 'presensi-suara'
  | 'presensi-kartu'
  | 'sikadu-akun'
  | 'sikadu-catatan'
  | 'sikadu-kehadiran'
  | 'sikadu-walikelas'
  | 'sikadu-cetak'
  | 'sikadu-rekap'
  | 'sikadu-logo';

interface AdminUtamaOverviewProps {
  token: string;
  schoolLogo: string | null;
  onSelectSection: (section: OverviewTargetSection) => void;
  onUnauthorized: () => void;
}

const ROLE_LABELS: Array<{ key: SikaduRole; label: string }> = [
  { key: 'Admin', label: 'Administrator' },
  { key: 'Kepsek', label: 'Kepala Sekolah' },
  { key: 'Wali', label: 'Wali Kelas' },
  { key: 'Guru', label: 'Guru Mata Pelajaran' },
  { key: 'Siswa', label: 'Siswa' },
];

const QUICK_GROUPS: Array<{
  title: string;
  items: Array<{
    section: OverviewTargetSection;
    title: string;
    subtitle: string;
    icon: typeof ClipboardList;
  }>;
}> = [
  {
    title: 'Presensi & Admin Presensi',
    items: [
      {
        section: 'presensi-rekap',
        title: 'Rekap Kehadiran',
        subtitle: 'Pantau dan cetak laporan presensi siswa per tanggal atau periode.',
        icon: ClipboardList,
      },
      {
        section: 'presensi-siswa',
        title: 'Data Siswa',
        subtitle: 'Kelola daftar NISN, kelas, nomor WhatsApp orang tua, dan hapus massal.',
        icon: Users,
      },
      {
        section: 'presensi-setting',
        title: 'Jadwal Jam & WhatsApp',
        subtitle: 'Atur batas jam masuk, pulang, informasi kepala sekolah, dan notifikasi.',
        icon: Clock,
      },
      {
        section: 'presensi-logo',
        title: 'Kelola Logo',
        subtitle: 'Unggah dan sinkronkan logo sekolah untuk header dan kartu siswa.',
        icon: ImageIcon,
      },
      {
        section: 'presensi-suara',
        title: 'Atur Suara',
        subtitle: 'Atur ucapan nama siswa (TTS) dan efek bunyi beep saat memindai.',
        icon: Volume2,
      },
      {
        section: 'presensi-kartu',
        title: 'Cetak Kartu Siswa',
        subtitle: 'Buat dan cetak kartu presensi QR/barcode siap pakai.',
        icon: CreditCard,
      },
    ],
  },
  {
    title: 'Portal SIKADU',
    items: [
      {
        section: 'sikadu-akun',
        title: 'Pengolahan Akun',
        subtitle: 'Atur akun Admin, Kepsek, Wali Kelas, Guru, dan akses login siswa.',
        icon: Users,
      },
      {
        section: 'sikadu-catatan',
        title: 'Catatan Guru',
        subtitle: 'Tinjau atau bersihkan catatan perkembangan siswa dari guru.',
        icon: NotebookPen,
      },
      {
        section: 'sikadu-kehadiran',
        title: 'Daftar Hadir SIKADU',
        subtitle: 'Sinkronisasi dan koreksi catatan hadir, izin, sakit, serta alfa.',
        icon: CalendarCheck,
      },
      {
        section: 'sikadu-walikelas',
        title: 'Wali Kelas',
        subtitle: 'Kelola penugasan wali kelas untuk setiap rombongan belajar.',
        icon: School,
      },
      {
        section: 'sikadu-rekap',
        title: 'Rekap Global',
        subtitle: 'Ringkasan kehadiran lintas seluruh kelas untuk Kepala Sekolah.',
        icon: BarChart3,
      },
      {
        section: 'sikadu-cetak',
        title: 'Cetak Laporan',
        subtitle: 'Susun laporan kehadiran dan catatan siswa per kelas atau individu.',
        icon: Printer,
      },
      {
        section: 'sikadu-logo',
        title: 'Logo SIKADU',
        subtitle: 'Kelola tampilan logo sekolah khusus portal SIKADU.',
        icon: ImageIcon,
      },
    ],
  },
];

function formatTodayIndonesian(): string {
  try {
    return new Date().toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export function AdminUtamaOverview({
  token,
  schoolLogo,
  onSelectSection,
  onUnauthorized,
}: AdminUtamaOverviewProps) {
  const [overview, setOverview] = useState<MasterAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.getMasterAdminOverview(token);
      if (res.success) {
        setOverview({
          presensi: res.presensi,
          sikadu: res.sikadu,
          counts: res.counts,
        });
      } else {
        setErrorMsg(res.message || 'Gagal memuat ringkasan data.');
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg('Tidak dapat terhubung ke server untuk memuat ringkasan.');
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const onCloudSynced = () => {
      void loadData();
    };
    window.addEventListener(AUTO_CLOUD_SYNC_EVENT, onCloudSynced);
    return () => {
      window.removeEventListener(AUTO_CLOUD_SYNC_EVENT, onCloudSynced);
    };
  }, [loadData]);

  const counts = overview?.counts;
  const totalUsers = counts?.totalAllUsers ?? counts?.sikaduAccounts ?? 0;

  return (
    <div className="space-y-8 max-w-6xl mx-auto">
      {/* Executive Welcome Header */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-5 pb-6 border-b border-slate-800/80">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
            <span>SMP Negeri 1 Ngawen</span>
            <span aria-hidden="true">·</span>
            <span>Presensi &amp; SIKADU</span>
            <span aria-hidden="true">·</span>
            <span>{formatTodayIndonesian()}</span>
          </div>
          <h1
            className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50"
            style={{ textWrap: 'balance' }}
          >
            Pusat Kendali Sekolah
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl leading-relaxed">
            Pantau ringkasan data sekolah, kelola keamanan akun, sinkronkan ke Cloud Firestore, dan buka setiap modul operasional dari satu halaman.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="h-10 px-4 rounded-lg border border-slate-700/90 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Perbarui</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectSection('backup')}
            className="h-10 px-5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>Cloud &amp; Backup</span>
          </button>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-xl border border-rose-800/80 bg-rose-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-200">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="font-semibold text-rose-100 underline underline-offset-4 hover:text-white cursor-pointer whitespace-nowrap"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Full-Width Minimal KPI Strip (single elevation, hairline dividers) */}
      <section aria-label="Ringkasan statistik sekolah">
        <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-800/80 rounded-xl bg-slate-900/70 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
          {[
            {
              label: 'Data Siswa',
              value: counts?.students,
              detail: counts ? `${counts.schedules} hari jadwal aktif` : 'Memuat data siswa',
            },
            {
              label: 'Log Presensi',
              value: counts?.attendanceLogs,
              detail: 'Tercatat di sistem',
            },
            {
              label: 'Total Akun User',
              value: totalUsers,
              detail: 'Lintas seluruh peran',
            },
            {
              label: 'Catatan Guru',
              value: counts?.teacherNotes,
              detail: 'Observasi perkembangan',
            },
          ].map((item, idx) => (
            <div
              key={item.label}
              className={`px-5 py-5 ${idx % 2 === 1 ? 'border-l border-slate-800/80 lg:border-l-0' : ''}`}
            >
              <div className="text-xs font-medium text-slate-400">{item.label}</div>
              <div className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 font-mono tabular-nums">
                {loading && !overview ? (
                  <span className="inline-block w-16 h-7 rounded bg-slate-800 align-middle" />
                ) : (
                  (item.value ?? 0).toLocaleString('id-ID')
                )}
              </div>
              <div className="mt-1.5 text-xs text-slate-500">{item.detail}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Main 2-Column Balanced Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Clean Module Directory */}
        <div className="lg:col-span-7 space-y-7">
          {QUICK_GROUPS.map((group) => (
            <section key={group.title} className="space-y-2">
              <h2 className="text-sm font-semibold text-slate-200 tracking-wide">
                {group.title}
              </h2>
              <div className="border border-slate-800/80 rounded-xl bg-slate-900/50 divide-y divide-slate-800/80">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.section}
                      type="button"
                      onClick={() => onSelectSection(item.section)}
                      className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-800/55 transition-colors cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-500/70"
                    >
                      <div className="flex items-start gap-3.5 min-w-0">
                        <Icon className="w-4 h-4 text-slate-400 group-hover:text-amber-400 transition-colors mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-100 group-hover:text-white transition-colors">
                            {item.title}
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                            {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-600 group-hover:text-amber-400 group-hover:translate-x-0.5 transition-all shrink-0" />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        {/* Right: Operational Status & Role Breakdown */}
        <div className="lg:col-span-5 space-y-7">
          {/* Status Keamanan & Identitas */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-200 tracking-wide">
              Status Sistem &amp; Keamanan
            </h2>
            <div className="border border-slate-800/80 rounded-xl bg-slate-900/50 divide-y divide-slate-800/80">
              <div className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
                <span className="text-slate-400">PIN Admin Presensi</span>
                <span className="font-semibold text-slate-100">
                  {overview?.presensi.hasPin ? 'Aktif' : 'Belum Diatur'}
                  <span className="text-slate-500 font-normal">
                    {' · '}
                    {overview?.presensi.envManaged ? 'Server' : 'Lokal'}
                  </span>
                </span>
              </div>

              <div className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
                <span className="text-slate-400">Admin SIKADU</span>
                <span className="font-semibold text-slate-100 font-mono tabular-nums">
                  {overview?.sikadu.envManaged
                    ? overview.sikadu.envUsername || 'Server'
                    : `${overview?.sikadu.admins.length ?? 0} akun`}
                </span>
              </div>

              <div className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
                <span className="text-slate-400">Logo Sekolah</span>
                <div className="flex items-center gap-2.5">
                  {schoolLogo && (
                    <img
                      src={schoolLogo}
                      alt="Pratinjau logo sekolah"
                      referrerPolicy="no-referrer"
                      className="w-5 h-5 object-contain"
                    />
                  )}
                  <span className="font-semibold text-slate-100">
                    {schoolLogo || counts?.hasSchoolLogo ? 'Terpasang' : 'Belum Diunggah'}
                  </span>
                </div>
              </div>

              <div className="px-5 py-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onSelectSection('keamanan')}
                  className="flex-1 min-w-[140px] h-10 px-4 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                  <span>Kelola PIN &amp; Akun</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectSection('presensi-logo')}
                  className="h-10 px-4 rounded-lg border border-slate-800 bg-slate-950/60 hover:bg-slate-800 text-xs font-semibold text-slate-300 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Logo</span>
                </button>
              </div>
            </div>
          </section>

          {/* Compact Role Breakdown Table */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-200 tracking-wide">
              Distribusi Akun Pengguna
            </h2>
            <div className="border border-slate-800/80 rounded-xl bg-slate-900/50 overflow-hidden">
              <table className="w-full text-xs">
                <thead className="border-b border-slate-800/80 text-slate-500">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">Peran</th>
                    <th className="text-right font-medium px-5 py-3">Jumlah</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {ROLE_LABELS.map((role) => (
                    <tr key={role.key} className="hover:bg-slate-800/35 transition-colors">
                      <td className="px-5 py-3 text-slate-300">{role.label}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums font-semibold text-slate-100">
                        {loading && !overview
                          ? '—'
                          : (counts?.usersByRole?.[role.key] ?? 0).toLocaleString('id-ID')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
