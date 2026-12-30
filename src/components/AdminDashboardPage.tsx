import {
  ClipboardList,
  Clock,
  CreditCard,
  ExternalLink,
  GraduationCap,
  Image as ImageIcon,
  LogOut,
  QrCode,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type { SoundConfig } from '../types.ts';
import { getPageHref, withBasePath } from '../utils/appPaths.ts';
import { AdminAttendanceTab } from './AdminAttendanceTab.tsx';
import { AdminCardsTab } from './AdminCardsTab.tsx';
import { AdminLogoTab, AdminSoundTab } from './AdminLogoAndSoundTabs.tsx';
import { AdminSettingsTab } from './AdminSettingsTab.tsx';
import { AdminStudentsTab } from './AdminStudentsTab.tsx';

export type AdminSubTab = 'rekap' | 'setting' | 'siswa' | 'logo' | 'suara' | 'kartu';

export const VALID_ADMIN_TABS: AdminSubTab[] = [
  'rekap',
  'setting',
  'siswa',
  'logo',
  'suara',
  'kartu',
];

interface AdminDashboardPageProps {
  token: string;
  activeTab: AdminSubTab;
  schoolLogo: string | null;
  soundConfig: SoundConfig;
  onSelectTab: (tab: AdminSubTab) => void;
  onLogoChange: (logoUrl: string | null) => void;
  onUpdateSoundConfig: (next: SoundConfig) => void;
  onGoToScan: () => void;
  onLogout: () => void;
  onUnauthorized: () => void;
  onCloseApp: () => void;
}

const ADMIN_TABS: Array<{ key: AdminSubTab; label: string; icon: typeof ClipboardList }> = [
  { key: 'rekap', label: 'Rekap Absen', icon: ClipboardList },
  { key: 'setting', label: 'Atur Jam', icon: Clock },
  { key: 'siswa', label: 'Data Siswa', icon: Users },
  { key: 'logo', label: 'Kelola Logo', icon: ImageIcon },
  { key: 'suara', label: 'Atur Suara', icon: Volume2 },
  { key: 'kartu', label: 'Cetak Kartu', icon: CreditCard },
];

export function AdminDashboardPage({
  token,
  activeTab,
  schoolLogo,
  soundConfig,
  onSelectTab,
  onLogoChange,
  onUpdateSoundConfig,
  onGoToScan,
  onLogout,
  onUnauthorized,
  onCloseApp,
}: AdminDashboardPageProps) {
  return (
    <div className="min-h-dvh print:min-h-0 w-full bg-slate-950 text-slate-100 flex flex-col overflow-x-hidden print:overflow-visible">
      {/* Header Khusus Dasbor Admin */}
      <header className="bg-slate-900/95 backdrop-blur-md border-b border-slate-800 sticky top-0 z-40 pt-[env(safe-area-inset-top)] no-print">
        <div className="w-full max-w-none px-3 sm:px-4 md:px-6 py-2.5 md:py-3.5 flex items-center justify-between gap-2 sm:gap-4">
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
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm sm:text-base font-bold tracking-tight text-slate-100 truncate">
                  Dasbor Admin
                </span>
              </div>
              <span className="hidden sm:block text-[11px] text-slate-400 truncate">
                SMP Negeri 1 Ngawen
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <a
              href={getPageHref('sikadu')}
              target="_blank"
              rel="noopener noreferrer"
              title="Buka halaman web SIKADU di tab baru"
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-semibold bg-blue-600/20 hover:bg-blue-600/35 text-blue-200 border border-blue-500/40 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <GraduationCap className="w-3.5 h-3.5 text-blue-300" />
              <span className="hidden sm:inline">Buka SIKADU</span>
              <span className="sm:hidden">SIKADU</span>
              <ExternalLink className="w-3 h-3 opacity-80" />
            </a>
            <a
              href={getPageHref('presensi')}
              onClick={(e) => {
                e.preventDefault();
                onGoToScan();
              }}
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <QrCode className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">Dasbor Absen</span>
              <span className="sm:hidden">Absen</span>
            </a>
            <button
              type="button"
              onClick={onLogout}
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">Keluar Admin</span>
              <span className="sm:hidden">Keluar</span>
            </button>
            <button
              type="button"
              onClick={onCloseApp}
              title="Tutup aplikasi"
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-semibold bg-rose-950/70 hover:bg-rose-900/80 text-rose-200 border border-rose-800/70 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Tutup</span>
            </button>
          </div>
        </div>
      </header>

      {/* Body dengan Sidebar (desktop) & Tab Bar (mobile/tablet) */}
      <div className="flex-1 w-full max-w-none flex flex-col lg:flex-row print:block">
        <aside className="lg:w-60 lg:shrink-0 bg-slate-900/60 border-b lg:border-b-0 lg:border-r border-slate-800 p-2.5 sm:p-3 lg:p-4 no-print">
          <nav
            aria-label="Menu Dasbor Admin"
            className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible"
          >
            {ADMIN_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.key;
              return (
                <a
                  key={tab.key}
                  href={withBasePath(`/admin/${tab.key}`)}
                  onClick={(e) => {
                    e.preventDefault();
                    onSelectTab(tab.key);
                  }}
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-950/70 lg:bg-transparent hover:bg-slate-800 text-slate-300 border border-slate-800 lg:border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{tab.label}</span>
                </a>
              );
            })}
          </nav>
        </aside>

        <main className="flex-1 min-w-0 p-2 sm:p-4 md:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] print:p-0">
          {activeTab === 'rekap' && (
            <AdminAttendanceTab
              token={token}
              logoUrl={schoolLogo}
              onUnauthorized={onUnauthorized}
            />
          )}
          {activeTab === 'setting' && (
            <AdminSettingsTab token={token} onUnauthorized={onUnauthorized} />
          )}
          {activeTab === 'siswa' && (
            <AdminStudentsTab token={token} onUnauthorized={onUnauthorized} />
          )}
          {activeTab === 'logo' && (
            <AdminLogoTab
              token={token}
              logoUrl={schoolLogo}
              onLogoChange={onLogoChange}
              onUnauthorized={onUnauthorized}
            />
          )}
          {activeTab === 'suara' && (
            <AdminSoundTab
              soundConfig={soundConfig}
              onUpdateSoundConfig={onUpdateSoundConfig}
            />
          )}
          {activeTab === 'kartu' && (
            <AdminCardsTab
              token={token}
              logoUrl={schoolLogo}
              onUnauthorized={onUnauthorized}
            />
          )}
        </main>
      </div>
    </div>
  );
}
