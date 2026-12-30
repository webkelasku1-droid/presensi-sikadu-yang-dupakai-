import { useCallback, useEffect, useState } from 'react';
import { Loader2, Maximize2, Minimize2, X } from 'lucide-react';
import {
  AdminDashboardPage,
  VALID_ADMIN_TABS,
  type AdminSubTab,
} from './components/AdminDashboardPage.tsx';
import { AdminLoginPage } from './components/AdminLoginPage.tsx';
import { ScannerPanel } from './components/ScannerPanel.tsx';
import type { SoundConfig } from './types.ts';
import { api, COOKIE_AUTH_TOKEN } from './utils/api.ts';
import {
  getCurrentAppRoutePath,
  pushAppRoute,
  replaceAppRoute,
  stripBasePath,
} from './utils/appPaths.ts';
import { loadSoundConfig, saveSoundConfig } from './utils/audio.ts';
import {
  AUTO_CLOUD_SYNC_STORAGE_KEY,
  loadAutoCloudSyncEnabled,
  useAutoCloudSync,
} from './utils/autoCloudSync.ts';
import { subscribePublicSchoolLogo } from './utils/firestoreSync.ts';

type MainView = 'scan' | 'admin';

interface AppRoute {
  view: MainView;
  adminTab: AdminSubTab;
}

const STORAGE_TOKEN_KEY = 'presensi_admin_token';
const STORAGE_TAB_KEY = 'presensi_admin_tab';

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

function readSavedAdminTab(): AdminSubTab {
  const saved = readStorage(STORAGE_TAB_KEY) as AdminSubTab;
  return VALID_ADMIN_TABS.includes(saved) ? saved : 'rekap';
}

function parseRouteFromPath(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/admin' || normalized.startsWith('/admin/')) {
    const segment = normalized.slice('/admin'.length).replace(/^\/+/, '').split('/')[0] as AdminSubTab;
    const adminTab = VALID_ADMIN_TABS.includes(segment) ? segment : readSavedAdminTab();
    return { view: 'admin', adminTab };
  }
  return { view: 'scan', adminTab: readSavedAdminTab() };
}

function routeToPath(route: AppRoute): string {
  return route.view === 'admin' ? `/admin/${route.adminTab}` : '/presensi';
}

export default function App() {
  const [adminToken, setAdminToken] = useState<string>('');
  const [route, setRoute] = useState<AppRoute>(() =>
    parseRouteFromPath(getCurrentAppRoutePath()),
  );
  const [restoringSession, setRestoringSession] = useState<boolean>(
    () => parseRouteFromPath(getCurrentAppRoutePath()).view === 'admin',
  );
  const [appClosed, setAppClosed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [schoolLogo, setSchoolLogo] = useState<string | null>(null);
  const [soundConfig, setSoundConfig] = useState<SoundConfig>(() => loadSoundConfig());
  const [autoCloudSyncEnabled, setAutoCloudSyncEnabled] = useState<boolean>(() =>
    loadAutoCloudSyncEnabled(),
  );

  const navigateTo = useCallback((next: AppRoute, replace = false) => {
    setRoute(next);
    if (next.view === 'admin') {
      writeStorage(STORAGE_TAB_KEY, next.adminTab);
    }
    const targetPath = routeToPath(next);
    if (replace) {
      replaceAppRoute(targetPath);
    } else {
      pushAppRoute(targetPath);
    }
  }, []);

  // Sinkronkan URL /admin ke /admin/<tab> serta tangani tombol Back/Forward browser
  useEffect(() => {
    if (stripBasePath(window.location.pathname).replace(/\/+$/, '') === '/admin') {
      replaceAppRoute(`/admin/${route.adminTab}`);
    }

    const onPopState = () => {
      setRoute(parseRouteFromPath(getCurrentAppRoutePath()));
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [route.adminTab]);

  // Judul tab browser menyesuaikan halaman aktif
  useEffect(() => {
    document.title =
      route.view === 'admin'
        ? 'Dasbor Admin · SMP Negeri 1 Ngawen'
        : 'Presensi Siswa Online · SMP Negeri 1 Ngawen';
  }, [route.view]);

  useEffect(() => {
    api
      .getPublicLogo()
      .then((res) => {
        if (res.success) {
          setSchoolLogo(res.logoData ?? null);
        }
      })
      .catch(() => {
        // ignore logo fetch failure
      });
    const unsubscribe = subscribePublicSchoolLogo((cloudLogo) => {
      setSchoolLogo(cloudLogo);
    });
    return unsubscribe;
  }, []);

  const handleUnauthorized = useCallback(() => {
    setAdminToken('');
    writeStorage(STORAGE_TOKEN_KEY, '');
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === AUTO_CLOUD_SYNC_STORAGE_KEY) {
        setAutoCloudSyncEnabled(loadAutoCloudSyncEnabled());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useAutoCloudSync({
    token: adminToken,
    enabled: autoCloudSyncEnabled,
    onUnauthorized: handleUnauthorized,
    onLogoChange: setSchoolLogo,
  });

  // Hapus sisa token lama di localStorage dan pulihkan sesi via HttpOnly cookie saat halaman direfresh
  useEffect(() => {
    writeStorage(STORAGE_TOKEN_KEY, '');
    let cancelled = false;
    api
      .checkAdminSession()
      .then((res) => {
        if (!cancelled && res?.success) {
          setAdminToken(COOKIE_AUTH_TOKEN);
        }
      })
      .catch(() => {
        // no active session cookie
      })
      .finally(() => {
        if (!cancelled) setRestoringSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleGoToScan = () => {
    navigateTo({ view: 'scan', adminTab: route.adminTab });
  };

  const handleSelectAdminTab = (tab: AdminSubTab) => {
    navigateTo({ view: 'admin', adminTab: tab });
  };

  const handleAuthenticated = (token: string) => {
    setAdminToken(token);
    navigateTo({ view: 'admin', adminTab: route.adminTab }, true);
  };

  const handleLogoutAdmin = () => {
    void api.logoutAdmin().catch(() => {
      // ignore network error while clearing cookie
    });
    setAdminToken('');
    writeStorage(STORAGE_TOKEN_KEY, '');
    navigateTo({ view: 'admin', adminTab: 'rekap' }, true);
  };

  const handleCloseApp = () => {
    setAppClosed(true);
    try {
      window.close();
    } catch {
      // ignore close restrictions on normal tabs
    }
  };

  const handleReopenApp = () => {
    setAppClosed(false);
  };

  const handleUpdateSoundConfig = (next: SoundConfig) => {
    setSoundConfig(next);
    saveSoundConfig(next);
  };

  useEffect(() => {
    const syncFullscreen = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    syncFullscreen();
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  const handleToggleFullscreen = async () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
      } else if (typeof root.requestFullscreen === 'function') {
        await root.requestFullscreen();
      } else if (typeof root.webkitRequestFullscreen === 'function') {
        await root.webkitRequestFullscreen();
      }
    } catch {
      // ignore if fullscreen is blocked by browser or iframe policy
    }
  };

  if (appClosed) {
    return (
      <div className="min-h-dvh bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-4 sm:p-6 text-center">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 max-w-md w-full space-y-4">
          <div className="w-12 h-12 mx-auto rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center">
            <X className="w-6 h-6 text-rose-400" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-slate-100">Aplikasi Ditutup</h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              Kamera dan sesi aplikasi telah dimatikan. Anda dapat menutup tab browser ini.
            </p>
          </div>
          <button
            type="button"
            onClick={handleReopenApp}
            className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white transition-colors cursor-pointer"
          >
            Buka Kembali Aplikasi
          </button>
        </div>
      </div>
    );
  }

  // Halaman Terpisah: Dasbor Admin (/admin)
  if (route.view === 'admin') {
    if (!adminToken && restoringSession) {
      return (
        <div className="min-h-dvh w-full bg-slate-950 text-slate-300 flex items-center justify-center gap-2 text-xs">
          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
          <span>Memuat Dasbor Admin...</span>
        </div>
      );
    }

    if (!adminToken) {
      return (
        <AdminLoginPage
          schoolLogo={schoolLogo}
          onAuthenticated={handleAuthenticated}
          onGoToScan={handleGoToScan}
          onCloseApp={handleCloseApp}
        />
      );
    }

    return (
      <AdminDashboardPage
        token={adminToken}
        activeTab={route.adminTab}
        schoolLogo={schoolLogo}
        soundConfig={soundConfig}
        onSelectTab={handleSelectAdminTab}
        onLogoChange={setSchoolLogo}
        onUpdateSoundConfig={handleUpdateSoundConfig}
        onGoToScan={handleGoToScan}
        onLogout={handleLogoutAdmin}
        onUnauthorized={handleUnauthorized}
        onCloseApp={handleCloseApp}
      />
    );
  }

  // Halaman Utama Terpisah: Dasbor Absen / Scanner (/)
  return (
    <div className="min-h-dvh print:min-h-0 w-full bg-slate-950 text-slate-100 flex flex-col overflow-x-hidden print:overflow-visible">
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
            <span className="text-sm sm:text-base font-bold tracking-tight text-slate-100 truncate">
              SMP Negeri 1 Ngawen
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              aria-pressed={isFullscreen}
              title={isFullscreen ? 'Keluar dari layar penuh' : 'Tampilkan layar penuh'}
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>Keluar Penuh</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>Layar Penuh</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleCloseApp}
              title="Tutup aplikasi"
              className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-semibold bg-rose-950/70 hover:bg-rose-900/80 text-rose-200 border border-rose-800/70 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Tutup</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-none px-0 sm:px-3 md:px-6 pt-3 sm:pt-4 md:pt-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col justify-start">
        <div className="space-y-3 sm:space-y-5 w-full flex-1 flex flex-col">
          <div className="w-full px-3 sm:px-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100">
              Presensi Siswa Online
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Pemindaian QR &amp; Barcode · Notifikasi WhatsApp Orang Tua · Penyimpanan Terpusat
            </p>
          </div>

          <ScannerPanel active={!appClosed} modalOpen={false} soundConfig={soundConfig} />
        </div>
      </main>
    </div>
  );
}
