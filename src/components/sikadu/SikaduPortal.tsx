import { LogOut } from 'lucide-react';
import type { SikaduUser } from '../../types.ts';
import {
  SikaduAdminPanel,
  type SikaduAdminTab,
} from './SikaduAdminPanel.tsx';
import { SikaduGuruPanel } from './SikaduGuruPanel.tsx';
import { SikaduKepsekPanel } from './SikaduKepsekPanel.tsx';
import { SikaduLogo } from './SikaduShared.tsx';
import { SikaduSiswaPanel } from './SikaduSiswaPanel.tsx';
import { SikaduWaliPanel } from './SikaduWaliPanel.tsx';

interface SikaduPortalProps {
  token: string;
  user: SikaduUser;
  adminTab: SikaduAdminTab;
  schoolLogo: string | null;
  onLogoChange: (nextLogo: string | null) => void;
  onSelectAdminTab: (tab: SikaduAdminTab) => void;
  onLogout: () => void;
}

function getRoleSubtitle(user: SikaduUser): string {
  if (user.role === 'Siswa') return `Siswa Kelas ${user.kelas || '-'} · NISN: ${user.username}`;
  if (user.role === 'Guru') return `Guru Mata Pelajaran: ${user.mapel || '-'}`;
  if (user.role === 'Wali') return `Wali Kelas ${user.kelas || '-'}`;
  if (user.role === 'Kepsek') return 'Kepala Sekolah SMP Negeri 1 Ngawen';
  return 'Administrator Sistem SIKADU';
}

export function SikaduPortal({
  token,
  user,
  adminTab,
  schoolLogo,
  onLogoChange,
  onSelectAdminTab,
  onLogout,
}: SikaduPortalProps) {
  return (
    <div className="min-h-dvh print:min-h-0 w-full bg-slate-100 print:bg-white text-slate-900 flex flex-col">
      {/* Header Biru SIKADU */}
      <header className="bg-blue-600 text-white shadow-md rounded-b-2xl no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 sm:py-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="shrink-0 flex items-center justify-center">
              <SikaduLogo schoolLogo={schoolLogo} size="sm" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight leading-tight">
                SIKADU · SMP NEGERI 1 NGAWEN
              </h1>
              <p className="text-xs text-blue-100 truncate">
                Sistem Kendali Terpadu · Sinkron Real-Time dengan Presensi
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onLogout}
              className="px-3 py-1.5 rounded-xl bg-white text-rose-700 hover:bg-rose-50 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 py-5 space-y-4 print:max-w-none print:p-0">
        {/* Welcome Banner */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 border-l-4 border-l-blue-600 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 no-print">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Selamat Datang, {user.nama}
            </h2>
            <p className="text-xs text-slate-500">{getRoleSubtitle(user)}</p>
          </div>
        </div>

        {/* Role Panels */}
        {user.role === 'Siswa' && (
          <SikaduSiswaPanel token={token} onUnauthorized={onLogout} />
        )}
        {user.role === 'Guru' && (
          <SikaduGuruPanel token={token} user={user} onUnauthorized={onLogout} />
        )}
        {user.role === 'Wali' && (
          <SikaduWaliPanel
            token={token}
            user={user}
            schoolLogo={schoolLogo}
            onUnauthorized={onLogout}
          />
        )}
        {user.role === 'Kepsek' && (
          <SikaduKepsekPanel token={token} onUnauthorized={onLogout} />
        )}
        {user.role === 'Admin' && (
          <SikaduAdminPanel
            token={token}
            activeTab={adminTab}
            schoolLogo={schoolLogo}
            onLogoChange={onLogoChange}
            onSelectTab={onSelectAdminTab}
            onUnauthorized={onLogout}
          />
        )}
      </main>
    </div>
  );
}
