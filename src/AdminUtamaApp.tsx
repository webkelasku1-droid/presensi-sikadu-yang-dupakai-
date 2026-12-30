import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BarChart3,
  CalendarCheck,
  ClipboardList,
  Clock,
  Cloud,
  CreditCard,
  Eye,
  EyeOff,
  GraduationCap,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Loader2,
  Lock,
  LogOut,
  Menu,
  NotebookPen,
  Printer,
  QrCode,
  School,
  ShieldCheck,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { AdminAttendanceTab } from './components/AdminAttendanceTab.tsx';
import { AdminCardsTab } from './components/AdminCardsTab.tsx';
import { AdminLogoTab, AdminSoundTab } from './components/AdminLogoAndSoundTabs.tsx';
import { AdminMasterTab } from './components/AdminMasterTab.tsx';
import { AdminSettingsTab } from './components/AdminSettingsTab.tsx';
import { AdminStudentsTab } from './components/AdminStudentsTab.tsx';
import { AdminUtamaOverview } from './components/AdminUtamaOverview.tsx';
import {
  SikaduAdminPanel,
  type SikaduAdminTab,
} from './components/sikadu/SikaduAdminPanel.tsx';
import { SikaduKepsekPanel } from './components/sikadu/SikaduKepsekPanel.tsx';
import type { SoundConfig } from './types.ts';
import { api, COOKIE_AUTH_TOKEN, UnauthorizedError } from './utils/api.ts';
import {
  getCurrentAppRoutePath,
  getPageHref,
  pushAppRoute,
  replaceAppRoute,
  withBasePath,
} from './utils/appPaths.ts';
import { loadSoundConfig, saveSoundConfig } from './utils/audio.ts';
import {
  loadAutoBackupConfig,
  runAutoBackupOnce,
  saveAutoBackupConfig,
  type AutoBackupConfig,
} from './utils/autoBackup.ts';
import {
  AUTO_CLOUD_SYNC_STORAGE_KEY,
  loadAutoCloudSyncEnabled,
  saveAutoCloudSyncEnabled,
  useAutoCloudSync,
} from './utils/autoCloudSync.ts';
import { subscribePublicSchoolLogo } from './utils/firestoreSync.ts';

type MasterSection =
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

const VALID_SECTIONS: MasterSection[] = [
  'ringkasan',
  'keamanan',
  'backup',
  'presensi-rekap',
  'presensi-siswa',
  'presensi-setting',
  'presensi-logo',
  'presensi-suara',
  'presensi-kartu',
  'sikadu-akun',
  'sikadu-catatan',
  'sikadu-kehadiran',
  'sikadu-walikelas',
  'sikadu-cetak',
  'sikadu-rekap',
  'sikadu-logo',
];

function parseSectionFromPath(pathname: string): MasterSection {
  const normalized = pathname.replace(/\.html$/i, '').replace(/\/+$/, '');
  if (!normalized.startsWith('/admin-utama/')) return 'ringkasan';
  const segment = normalized
    .slice('/admin-utama/'.length)
    .split('/')[0] as MasterSection;
  return VALID_SECTIONS.includes(segment) ? segment : 'ringkasan';
}

function sectionToPath(section: MasterSection): string {
  return section === 'ringkasan' ? '/admin-utama' : `/admin-utama/${section}`;
}

const SECTION_GROUPS: Array<{
  title: string;
  items: Array<{ key: MasterSection; label: string; icon: typeof ShieldCheck }>;
}> = [
  {
    title: 'Utama',
    items: [
      { key: 'ringkasan', label: 'Ringkasan', icon: LayoutGrid },
      { key: 'keamanan', label: 'Akun & Keamanan', icon: ShieldCheck },
      { key: 'backup', label: 'Cloud & Backup', icon: Cloud },
    ],
  },
  {
    title: 'Presensi & Admin Presensi',
    items: [
      { key: 'presensi-rekap', label: 'Rekap Absen', icon: ClipboardList },
      { key: 'presensi-siswa', label: 'Data Siswa', icon: Users },
      { key: 'presensi-setting', label: 'Atur Jam & WA', icon: Clock },
      { key: 'presensi-logo', label: 'Kelola Logo', icon: ImageIcon },
      { key: 'presensi-suara', label: 'Atur Suara', icon: Volume2 },
      { key: 'presensi-kartu', label: 'Cetak Kartu', icon: CreditCard },
    ],
  },
  {
    title: 'SIKADU',
    items: [
      { key: 'sikadu-akun', label: 'Pengolahan Akun', icon: Users },
      { key: 'sikadu-catatan', label: 'Catatan Guru', icon: NotebookPen },
      { key: 'sikadu-kehadiran', label: 'Daftar Hadir', icon: CalendarCheck },
      { key: 'sikadu-walikelas', label: 'Wali Kelas', icon: School },
      { key: 'sikadu-rekap', label: 'Rekap Global', icon: BarChart3 },
      { key: 'sikadu-cetak', label: 'Cetak Laporan', icon: Printer },
      { key: 'sikadu-logo', label: 'Logo SIKADU', icon: ImageIcon },
    ],
  },
];

const SECTION_LABELS: Record<MasterSection, string> = SECTION_GROUPS.reduce(
  (acc, group) => {
    for (const item of group.items) {
      acc[item.key] = item.label;
    }
    return acc;
  },
  {} as Record<MasterSection, string>,
);

const SIKADU_TAB_MAP: Partial<Record<MasterSection, SikaduAdminTab>> = {
  'sikadu-akun': 'akun',
  'sikadu-catatan': 'catatan',
  'sikadu-kehadiran': 'kehadiran',
  'sikadu-walikelas': 'walikelas',
  'sikadu-cetak': 'cetak',
  'sikadu-logo': 'logo',
};

const SIKADU_SECTION_FROM_TAB: Record<SikaduAdminTab, MasterSection> = {
  akun: 'sikadu-akun',
  catatan: 'sikadu-catatan',
  kehadiran: 'sikadu-kehadiran',
  walikelas: 'sikadu-walikelas',
  cetak: 'sikadu-cetak',
  logo: 'sikadu-logo',
};

export default function AdminUtamaApp() {
  const [adminToken, setAdminToken] = useState<string>('');
  const [sikaduToken, setSikaduToken] = useState<string>('');
  const [sikaduSessionError, setSikaduSessionError] = useState<string>('');
  const [loadingSikaduSession, setLoadingSikaduSession] = useState(false);

  const [section, setSection] = useState<MasterSection>(() =>
    parseSectionFromPath(getCurrentAppRoutePath()),
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [schoolLogo, setSchoolLogo] = useState<string | null>(null);
  const [soundConfig, setSoundConfig] = useState<SoundConfig>(() => loadSoundConfig());
  const [autoBackupConfig, setAutoBackupConfig] = useState<AutoBackupConfig>(() =>
    loadAutoBackupConfig(),
  );
  const [autoBackupRunning, setAutoBackupRunning] = useState(false);
  const [nextAutoBackupIso, setNextAutoBackupIso] = useState<string | null>(null);
  const autoBackupBusyRef = useRef(false);
  const latestAutoBackupRef = useRef(autoBackupConfig);
  latestAutoBackupRef.current = autoBackupConfig;

  const [autoCloudSyncEnabled, setAutoCloudSyncEnabled] = useState<boolean>(() =>
    loadAutoCloudSyncEnabled(),
  );

  const [checkingStatus, setCheckingStatus] = useState(true);
  const [restoringSession, setRestoringSession] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = 'Admin Utama · SMP Negeri 1 Ngawen';

    const onPopState = () => {
      setSection(parseSectionFromPath(getCurrentAppRoutePath()));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const fetchSikaduBridgeSession = useCallback(async (presensiToken: string) => {
    setLoadingSikaduSession(true);
    setSikaduSessionError('');
    try {
      const res = await api.getMasterSikaduSession(presensiToken);
      if (res.success && res.token) {
        setSikaduToken(res.token);
      } else {
        setSikaduToken('');
        setSikaduSessionError(
          res.message || 'Belum ada akun Admin SIKADU aktif.',
        );
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setAdminToken('');
        setSikaduToken('');
        return;
      }
      setSikaduSessionError('Gagal membuka sesi SIKADU terpadu.');
    } finally {
      setLoadingSikaduSession(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    api
      .getPublicLogo()
      .then((res) => {
        if (active && res.success) setSchoolLogo(res.logoData ?? null);
      })
      .catch(() => {
        // ignore logo fetch failure
      });

    const unsubscribe = subscribePublicSchoolLogo((cloudLogo) => {
      setSchoolLogo(cloudLogo);
    });

    const checkInitialAuth = async () => {
      try {
        const [sessionRes, statusRes] = await Promise.all([
          api.checkAdminSession().catch(() => ({ success: false })),
          api.getAuthStatus().catch(() => null),
        ]);
        if (!active) return;
        if (statusRes) {
          setNeedsSetup(Boolean(statusRes.needsSetup));
        } else {
          setLoginError('Gagal memeriksa status autentikasi server.');
        }
        if (sessionRes?.success) {
          setAdminToken(COOKIE_AUTH_TOKEN);
          void fetchSikaduBridgeSession(COOKIE_AUTH_TOKEN);
        }
      } finally {
        if (active) {
          setCheckingStatus(false);
          setRestoringSession(false);
        }
      }
    };

    void checkInitialAuth();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [fetchSikaduBridgeSession]);

  const handleSelectSection = useCallback((next: MasterSection) => {
    setSection(next);
    setMobileMenuOpen(false);
    pushAppRoute(sectionToPath(next));
  }, []);

  const handleLogout = useCallback(() => {
    void api.logoutAdmin().catch(() => {
      // ignore network error while clearing cookie
    });
    setAdminToken('');
    setSikaduToken('');
    setSikaduSessionError('');
    setPin('');
    setConfirmPin('');
    setSection('ringkasan');
    replaceAppRoute('/admin-utama');
  }, []);

  const handleUpdateSoundConfig = useCallback((next: SoundConfig) => {
    setSoundConfig(next);
    saveSoundConfig(next);
  }, []);

  const handleToggleAutoCloudSync = useCallback((next: boolean) => {
    setAutoCloudSyncEnabled(next);
    saveAutoCloudSyncEnabled(next);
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

  const autoCloudSyncStatus = useAutoCloudSync({
    token: adminToken,
    enabled: autoCloudSyncEnabled,
    onUnauthorized: handleLogout,
    onLogoChange: setSchoolLogo,
  });

  useEffect(() => {
    if (!adminToken) return;
    let cancelled = false;
    api
      .getServerAutoBackup(adminToken)
      .then((res) => {
        if (cancelled || !res.success) return;
        const synced: AutoBackupConfig = {
          ...latestAutoBackupRef.current,
          enabled: res.config.enabled,
          intervalMinutes: res.config.intervalMinutes,
          runOnEnable: res.config.runOnEnable,
          lastRunIso: res.config.lastRunIso ?? latestAutoBackupRef.current.lastRunIso,
          lastStatusText:
            res.config.lastStatusText || latestAutoBackupRef.current.lastStatusText,
          lastIsError: res.config.lastStatusText
            ? res.config.lastIsError
            : latestAutoBackupRef.current.lastIsError,
        };
        latestAutoBackupRef.current = synced;
        setAutoBackupConfig(synced);
        saveAutoBackupConfig(synced);
        setNextAutoBackupIso(res.nextRunIso);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof UnauthorizedError) {
          handleLogout();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [adminToken, handleLogout]);

  const handleUpdateAutoBackupConfig = useCallback(
    (next: AutoBackupConfig) => {
      const prev = latestAutoBackupRef.current;
      latestAutoBackupRef.current = next;
      setAutoBackupConfig(next);
      saveAutoBackupConfig(next);

      if (
        adminToken &&
        (prev.enabled !== next.enabled ||
          prev.intervalMinutes !== next.intervalMinutes ||
          prev.runOnEnable !== next.runOnEnable)
      ) {
        void api
          .updateServerAutoBackup(adminToken, {
            enabled: next.enabled,
            intervalMinutes: next.intervalMinutes,
            runOnEnable: next.runOnEnable,
          })
          .then((res) => {
            if (!res.success) return;
            setNextAutoBackupIso(res.nextRunIso);
          })
          .catch((err) => {
            if (err instanceof UnauthorizedError) {
              handleLogout();
            }
          });
      }
    },
    [adminToken, handleLogout],
  );

  const executeAutoBackup = useCallback(
    async (configOverride?: AutoBackupConfig, includeServer = true) => {
      if (!adminToken || autoBackupBusyRef.current) return;
      const activeConfig = configOverride ?? latestAutoBackupRef.current;
      autoBackupBusyRef.current = true;
      setAutoBackupRunning(true);
      try {
        const summaryParts: string[] = [];
        let hasError = false;
        let ranAtIso = new Date().toISOString();

        if (includeServer) {
          const serverRes = await api.runServerAutoBackupNow(adminToken);
          if (serverRes.success) {
            setNextAutoBackupIso(serverRes.nextRunIso);
            if (serverRes.config.lastRunIso) ranAtIso = serverRes.config.lastRunIso;
            if (serverRes.config.lastStatusText) {
              summaryParts.push(serverRes.config.lastStatusText);
            }
            if (serverRes.config.lastIsError) hasError = true;
          }
        }

        const hasBrowserTarget =
          activeConfig.targets.firestore ||
          activeConfig.targets.googleSheets ||
          activeConfig.targets.jsonFile;

        if (hasBrowserTarget) {
          const result = await runAutoBackupOnce({
            adminToken,
            config: activeConfig,
            onLogoChange: setSchoolLogo,
          });
          ranAtIso = result.ranAtIso;
          if (result.summary) {
            summaryParts.push(result.summary);
          }
          if (result.hasError && !includeServer) {
            hasError = true;
          }
        }

        const updated: AutoBackupConfig = {
          ...latestAutoBackupRef.current,
          lastRunIso: ranAtIso,
          lastStatusText:
            summaryParts.join(' ') || 'Backup otomatis selesai dijalankan.',
          lastIsError: hasError,
        };
        latestAutoBackupRef.current = updated;
        setAutoBackupConfig(updated);
        saveAutoBackupConfig(updated);
      } catch (err) {
        if (err instanceof UnauthorizedError) {
          handleLogout();
          return;
        }
        const updated: AutoBackupConfig = {
          ...latestAutoBackupRef.current,
          lastRunIso: new Date().toISOString(),
          lastStatusText: 'Backup otomatis gagal dijalankan. Silakan coba lagi.',
          lastIsError: true,
        };
        latestAutoBackupRef.current = updated;
        setAutoBackupConfig(updated);
        saveAutoBackupConfig(updated);
      } finally {
        autoBackupBusyRef.current = false;
        setAutoBackupRunning(false);
      }
    },
    [adminToken, handleLogout],
  );

  const handleToggleAutoBackup = useCallback(
    (enabled: boolean) => {
      const next: AutoBackupConfig = {
        ...latestAutoBackupRef.current,
        enabled,
        lastStatusText: enabled ? latestAutoBackupRef.current.lastStatusText : '',
        lastIsError: false,
      };
      latestAutoBackupRef.current = next;
      setAutoBackupConfig(next);
      saveAutoBackupConfig(next);

      if (!adminToken) {
        if (!enabled) setNextAutoBackupIso(null);
        return;
      }

      if (!enabled) {
        setNextAutoBackupIso(null);
      }

      void api
        .updateServerAutoBackup(adminToken, {
          enabled,
          intervalMinutes: next.intervalMinutes,
          runOnEnable: next.runOnEnable,
        })
        .then((res) => {
          if (!res.success) return;
          setNextAutoBackupIso(res.nextRunIso);
          if (enabled && res.config.lastStatusText) {
            const synced: AutoBackupConfig = {
              ...latestAutoBackupRef.current,
              lastRunIso: res.config.lastRunIso ?? latestAutoBackupRef.current.lastRunIso,
              lastStatusText: res.config.lastStatusText,
              lastIsError: res.config.lastIsError,
            };
            latestAutoBackupRef.current = synced;
            setAutoBackupConfig(synced);
            saveAutoBackupConfig(synced);
          }
          if (enabled && next.runOnEnable) {
            const hasBrowserTarget =
              next.targets.firestore ||
              next.targets.googleSheets ||
              next.targets.jsonFile;
            if (hasBrowserTarget) {
              void executeAutoBackup(next, false);
            }
          }
        })
        .catch((err) => {
          if (err instanceof UnauthorizedError) {
            handleLogout();
          }
        });
    },
    [adminToken, executeAutoBackup, handleLogout],
  );

  useEffect(() => {
    if (!adminToken || !autoBackupConfig.enabled) {
      return;
    }

    const intervalMs = autoBackupConfig.intervalMinutes * 60 * 1000;
    const scheduleNext = () => {
      setNextAutoBackupIso(new Date(Date.now() + intervalMs).toISOString());
    };

    const timerId = window.setInterval(() => {
      scheduleNext();
      const current = latestAutoBackupRef.current;
      const hasBrowserTarget =
        current.targets.firestore ||
        current.targets.googleSheets ||
        current.targets.jsonFile;
      if (hasBrowserTarget) {
        void executeAutoBackup(current, false);
      }
    }, intervalMs);

    return () => {
      window.clearInterval(timerId);
    };
  }, [
    adminToken,
    autoBackupConfig.enabled,
    autoBackupConfig.intervalMinutes,
    executeAutoBackup,
  ]);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const cleanPin = pin.trim();
    if (!cleanPin) {
      setLoginError('Silakan masukkan PIN Admin.');
      return;
    }
    if (needsSetup) {
      if (cleanPin.length < 4) {
        setLoginError('PIN Admin minimal 4 karakter.');
        return;
      }
      if (cleanPin !== confirmPin.trim()) {
        setLoginError('Konfirmasi PIN tidak cocok.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = needsSetup
        ? await api.setupAdminPin(cleanPin)
        : await api.loginAdmin(cleanPin);
      if (res.success && res.token) {
        setAdminToken(res.token);
        setNeedsSetup(false);
        await fetchSikaduBridgeSession(res.token);
        return;
      }
      if ('needsSetup' in res && res.needsSetup) {
        setNeedsSetup(true);
      }
      setLoginError(res.message || 'PIN Admin tidak valid.');
    } catch {
      setLoginError('Gagal terhubung ke server.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!adminToken && restoringSession) {
    return (
      <div className="min-h-dvh w-full bg-[#0B1120] text-slate-300 flex items-center justify-center gap-2.5 text-xs">
        <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
        <span>Memuat dasbor Admin Utama...</span>
      </div>
    );
  }

  if (!adminToken) {
    return (
      <div className="min-h-dvh w-full bg-[#0B1120] text-slate-100 grid grid-cols-1 lg:grid-cols-12">
        {/* Left Institutional Context Column */}
        <section className="hidden lg:flex lg:col-span-7 flex-col justify-between bg-[#0E1525] border-r border-slate-800/80 p-12 xl:p-16">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 flex items-center justify-center overflow-hidden shrink-0">
              {schoolLogo ? (
                <img
                  src={schoolLogo}
                  alt="Logo SMP Negeri 1 Ngawen"
                  referrerPolicy="no-referrer"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <span className="text-sm font-extrabold text-amber-500">SPN1</span>
              )}
            </div>
            <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap">
              SMP Negeri 1 Ngawen
            </span>
          </div>

          <div className="max-w-xl space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-amber-400 tracking-wide">
                Dasbor Admin Utama
              </p>
              <h1
                className="text-4xl xl:text-[42px] font-bold tracking-tight text-slate-50 leading-[1.15]"
                style={{ textWrap: 'balance' }}
              >
                Satu ruang kerja untuk Presensi dan SIKADU sekolah.
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed max-w-lg">
                Kelola kehadiran harian siswa, data akademik, akun pengguna, keamanan PIN, serta sinkronisasi Cloud Firestore secara terstruktur.
              </p>
            </div>

            <div className="border-t border-slate-800/80 divide-y divide-slate-800/80">
              {[
                {
                  index: '01',
                  title: 'Presensi Siswa Harian',
                  desc: 'Rekap kehadiran, data siswa, jadwal jam masuk/pulang, dan cetak kartu.',
                },
                {
                  index: '02',
                  title: 'Administrasi SIKADU',
                  desc: 'Pengolahan akun lintas peran, catatan guru, wali kelas, dan rekap global.',
                },
                {
                  index: '03',
                  title: 'Cloud & Pencadangan',
                  desc: 'Sinkronisasi Cloud Firestore, backup Google Sheets, serta ekspor Excel/JSON.',
                },
              ].map((item) => (
                <div key={item.index} className="py-4 flex items-baseline gap-5">
                  <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                    {item.index}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-100">{item.title}</div>
                    <div className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                      {item.desc}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="text-xs text-slate-500">SMP Negeri 1 Ngawen</div>
        </section>

        {/* Right Focused Auth Column */}
        <main className="lg:col-span-5 flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-14">
          <div className="w-full max-w-sm mx-auto space-y-8">
            <div className="flex items-center gap-3 lg:hidden">
              <div className="w-9 h-9 flex items-center justify-center overflow-hidden shrink-0">
                {schoolLogo ? (
                  <img
                    src={schoolLogo}
                    alt="Logo SMP Negeri 1 Ngawen"
                    referrerPolicy="no-referrer"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-xs font-extrabold text-amber-500">SPN1</span>
                )}
              </div>
              <span className="text-sm font-bold text-slate-100 truncate">
                SMP Negeri 1 Ngawen
              </span>
            </div>

            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 text-xs font-medium text-amber-400">
                {needsSetup ? (
                  <KeyRound className="w-4 h-4" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
                <span>{needsSetup ? 'Pengaturan Awal' : 'Akses Administrator'}</span>
              </div>
              <h2 className="text-2xl font-bold tracking-tight text-slate-50">
                {needsSetup ? 'Buat PIN Admin Utama' : 'Masuk Admin Utama'}
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                {needsSetup
                  ? 'Tetapkan PIN awal untuk mengamankan seluruh pengelolaan Presensi dan SIKADU.'
                  : 'Masukkan PIN Admin Anda untuk membuka pusat kendali sekolah.'}
              </p>
            </div>

            {checkingStatus ? (
              <div className="py-10 flex items-center gap-2.5 text-xs text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                <span>Memeriksa status autentikasi...</span>
              </div>
            ) : (
              <form onSubmit={handleLoginSubmit} className="space-y-5">
                <div className="space-y-1.5">
                  <label
                    htmlFor="master-pin-input"
                    className="text-xs font-medium text-slate-300 block"
                  >
                    {needsSetup ? 'PIN Admin Baru (min. 4 karakter)' : 'PIN Admin'}
                  </label>
                  <div className="relative">
                    <input
                      id="master-pin-input"
                      type={showPin ? 'text' : 'password'}
                      autoFocus
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                      placeholder="Masukkan PIN"
                      className="h-12 bg-slate-900/90 border border-slate-700/90 rounded-lg pl-4 pr-11 text-base font-mono tracking-widest w-full text-white placeholder:text-slate-500 placeholder:font-sans placeholder:tracking-normal focus:outline-none focus:border-amber-500 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((p) => !p)}
                      aria-label={showPin ? 'Sembunyikan PIN' : 'Lihat PIN'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-2 cursor-pointer"
                    >
                      {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {needsSetup && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="master-confirm-pin-input"
                      className="text-xs font-medium text-slate-300 block"
                    >
                      Ulangi PIN Admin Baru
                    </label>
                    <div className="relative">
                      <input
                        id="master-confirm-pin-input"
                        type={showConfirmPin ? 'text' : 'password'}
                        value={confirmPin}
                        onChange={(e) => setConfirmPin(e.target.value)}
                        placeholder="Ulangi PIN"
                        className="h-12 bg-slate-900/90 border border-slate-700/90 rounded-lg pl-4 pr-11 text-base font-mono tracking-widest w-full text-white placeholder:text-slate-500 placeholder:font-sans placeholder:tracking-normal focus:outline-none focus:border-amber-500 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPin((p) => !p)}
                        aria-label={
                          showConfirmPin ? 'Sembunyikan konfirmasi PIN' : 'Lihat konfirmasi PIN'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-2 cursor-pointer"
                      >
                        {showConfirmPin ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {loginError && (
                  <p className="text-xs font-medium text-rose-400">{loginError}</p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 px-5 rounded-lg text-sm font-semibold bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white flex items-center justify-center gap-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{needsSetup ? 'Simpan PIN & Masuk' : 'Masuk Dasbor'}</span>
                </button>
              </form>
            )}

          </div>
        </main>
      </div>
    );
  }

  const isSikaduSection = section.startsWith('sikadu-');
  const activeSikaduTab = SIKADU_TAB_MAP[section] ?? 'akun';

  return (
    <div className="min-h-dvh print:min-h-0 w-full bg-[#0B1120] text-slate-100 flex print:block overflow-x-hidden print:overflow-visible">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col bg-[#0E1525] border-r border-slate-800/80 no-print">
        <div className="h-16 px-5 border-b border-slate-800/80 flex items-center gap-3 shrink-0">
          <div className="w-7 h-7 flex items-center justify-center overflow-hidden shrink-0">
            {schoolLogo ? (
              <img
                src={schoolLogo}
                alt="Logo Sekolah"
                referrerPolicy="no-referrer"
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <span className="text-[10px] font-extrabold text-amber-500">SPN1</span>
            )}
          </div>
          <span className="text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap truncate">
            Admin Utama
          </span>
        </div>

        <nav
          aria-label="Menu Admin Utama"
          className="flex-1 overflow-y-auto px-3 py-5 space-y-6"
        >
          {SECTION_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-3 pb-1.5 text-[11px] font-semibold text-slate-500">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = section === item.key;
                return (
                  <a
                    key={item.key}
                    href={withBasePath(sectionToPath(item.key))}
                    onClick={(e) => {
                      e.preventDefault();
                      handleSelectSection(item.key);
                    }}
                    className={`h-9 px-3 rounded-lg text-[13px] font-medium flex items-center gap-2.5 transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-800 text-amber-400 font-semibold'
                        : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </a>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-800/80 text-[11px] text-slate-500 truncate">
          SMP Negeri 1 Ngawen
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-Zone Top Bar */}
        <header className="h-16 bg-[#0B1120]/95 backdrop-blur-sm border-b border-slate-800/80 sticky top-0 z-40 px-4 sm:px-6 lg:px-6 xl:px-8 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle Menu Admin Utama"
              className="lg:hidden h-10 w-10 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <button
                type="button"
                onClick={() => handleSelectSection('ringkasan')}
                className="text-slate-400 hover:text-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Admin Utama
              </button>
              <span aria-hidden="true" className="text-slate-600">
                /
              </span>
              <span className="font-semibold text-slate-100 truncate">
                {SECTION_LABELS[section]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={getPageHref('presensi')}
              title="Buka Presensi"
              aria-label="Presensi"
              className="h-9 px-2.5 xl:px-3 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800/80 border border-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70"
            >
              <QrCode className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="hidden sm:inline">Presensi</span>
            </a>
            <a
              href={getPageHref('admin-rekap')}
              title="Buka Admin Presensi Rekap"
              aria-label="Admin Presensi"
              className="h-9 px-2.5 xl:px-3 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800/80 border border-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70"
            >
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="hidden sm:inline">Admin Presensi</span>
            </a>
            <a
              href={getPageHref('sikadu')}
              title="Buka Portal SIKADU"
              aria-label="SIKADU"
              className="h-9 px-2.5 xl:px-3 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800/80 border border-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70"
            >
              <GraduationCap className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span className="hidden sm:inline">SIKADU</span>
            </a>
            <button
              type="button"
              onClick={handleLogout}
              className="h-9 px-3 sm:px-4 rounded-lg text-xs font-semibold border border-slate-700/90 bg-slate-900 hover:bg-slate-800 text-slate-200 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </header>

        {/* Mobile Drawer Navigation */}
        {mobileMenuOpen && (
          <nav
            aria-label="Menu Mobile Admin Utama"
            className="lg:hidden bg-[#0E1525] border-b border-slate-800/80 px-4 py-4 space-y-5 no-print"
          >
            {SECTION_GROUPS.map((group) => (
              <div key={group.title} className="space-y-1">
                <div className="px-3 pb-1 text-[11px] font-semibold text-slate-500">
                  {group.title}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = section === item.key;
                    return (
                      <a
                        key={item.key}
                        href={withBasePath(sectionToPath(item.key))}
                        onClick={(e) => {
                          e.preventDefault();
                          handleSelectSection(item.key);
                        }}
                        className={`h-10 px-3 rounded-lg text-xs font-medium flex items-center gap-2.5 whitespace-nowrap ${
                          active
                            ? 'bg-slate-800 text-amber-400 font-semibold'
                            : 'text-slate-300 hover:bg-slate-800/60'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </a>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        )}

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-[max(2rem,env(safe-area-inset-bottom))] print:p-0">
          {section === 'ringkasan' && (
            <AdminUtamaOverview
              token={adminToken}
              schoolLogo={schoolLogo}
              onSelectSection={handleSelectSection}
              onUnauthorized={handleLogout}
            />
          )}

          {section === 'keamanan' && (
            <div className="max-w-6xl mx-auto">
              <AdminMasterTab
                token={adminToken}
                mode="security-only"
                onUnauthorized={handleLogout}
                onLogoChange={setSchoolLogo}
                onSikaduAdminUpdated={() => void fetchSikaduBridgeSession(adminToken)}
              />
            </div>
          )}

          {section === 'backup' && (
            <div className="max-w-6xl mx-auto">
              <AdminMasterTab
                token={adminToken}
                mode="backup-only"
                onUnauthorized={handleLogout}
                onLogoChange={setSchoolLogo}
                onSikaduAdminUpdated={() => void fetchSikaduBridgeSession(adminToken)}
                autoBackup={{
                  config: autoBackupConfig,
                  running: autoBackupRunning,
                  nextRunIso: nextAutoBackupIso,
                  onToggleEnabled: handleToggleAutoBackup,
                  onUpdateConfig: handleUpdateAutoBackupConfig,
                  onRunNow: () => void executeAutoBackup(),
                }}
                autoCloudSync={{
                  enabled: autoCloudSyncEnabled,
                  onToggle: handleToggleAutoCloudSync,
                  status: autoCloudSyncStatus,
                }}
              />
            </div>
          )}

          {section === 'presensi-rekap' && (
            <div className="max-w-6xl mx-auto">
              <AdminAttendanceTab
                token={adminToken}
                logoUrl={schoolLogo}
                onUnauthorized={handleLogout}
              />
            </div>
          )}
          {section === 'presensi-siswa' && (
            <div className="max-w-6xl mx-auto">
              <AdminStudentsTab token={adminToken} onUnauthorized={handleLogout} />
            </div>
          )}
          {section === 'presensi-setting' && (
            <div className="max-w-6xl mx-auto">
              <AdminSettingsTab token={adminToken} onUnauthorized={handleLogout} />
            </div>
          )}
          {section === 'presensi-logo' && (
            <div className="max-w-6xl mx-auto">
              <AdminLogoTab
                token={adminToken}
                logoUrl={schoolLogo}
                onLogoChange={setSchoolLogo}
                onUnauthorized={handleLogout}
              />
            </div>
          )}
          {section === 'presensi-suara' && (
            <div className="max-w-6xl mx-auto">
              <AdminSoundTab
                soundConfig={soundConfig}
                onUpdateSoundConfig={handleUpdateSoundConfig}
              />
            </div>
          )}
          {section === 'presensi-kartu' && (
            <div className="max-w-6xl mx-auto">
              <AdminCardsTab
                token={adminToken}
                logoUrl={schoolLogo}
                onUnauthorized={handleLogout}
              />
            </div>
          )}

          {isSikaduSection && (
            <div className="max-w-6xl mx-auto bg-slate-100 text-slate-900 rounded-xl p-4 sm:p-6 print:bg-white print:p-0">
              {loadingSikaduSession ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  <span>Menghubungkan sesi SIKADU...</span>
                </div>
              ) : !sikaduToken ? (
                <div className="bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3 max-w-lg mx-auto">
                  <GraduationCap className="w-8 h-8 text-blue-600 mx-auto" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Sesi Admin SIKADU Belum Aktif
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {sikaduSessionError ||
                      'Silakan buat akun Admin SIKADU terlebih dahulu melalui menu Akun & Keamanan, lalu klik Coba Hubungkan Kembali.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSelectSection('keamanan')}
                      className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      Buka Akun &amp; Keamanan
                    </button>
                    <button
                      type="button"
                      onClick={() => void fetchSikaduBridgeSession(adminToken)}
                      className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Coba Hubungkan Kembali
                    </button>
                  </div>
                </div>
              ) : section === 'sikadu-rekap' ? (
                <SikaduKepsekPanel
                  token={sikaduToken}
                  onUnauthorized={() => void fetchSikaduBridgeSession(adminToken)}
                />
              ) : (
                <SikaduAdminPanel
                  token={sikaduToken}
                  activeTab={activeSikaduTab}
                  schoolLogo={schoolLogo}
                  onLogoChange={setSchoolLogo}
                  onSelectTab={(tab) => handleSelectSection(SIKADU_SECTION_FROM_TAB[tab])}
                  onUnauthorized={() => void fetchSikaduBridgeSession(adminToken)}
                />
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
