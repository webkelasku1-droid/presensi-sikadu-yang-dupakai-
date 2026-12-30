import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import {
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  getFriendlyFirestoreError,
  googleCloudProvider,
} from '../firebase.ts';
import type { MasterDataExportPayload, MasterImportMode } from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';
import {
  markLocalCloudPushHandled,
  type AutoCloudSyncStatus,
} from '../utils/autoCloudSync.ts';
import {
  addAllowedAdminEmail,
  fetchCloudSyncMeta,
  listAllowedAdminEmails,
  pullMasterSnapshotFromFirestore,
  pushMasterSnapshotToFirestore,
  removeAllowedAdminEmail,
  resolveCloudAccessProfile,
  type AllowedEmailEntry,
  type CloudAccessProfile,
  type CloudPullResult,
  type CloudSyncMeta,
} from '../utils/firestoreSync.ts';

interface FirestoreSyncCardAutoProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  status: AutoCloudSyncStatus;
}

interface FirestoreSyncCardProps {
  token: string;
  onUnauthorized: () => void;
  fetchExportPayload: () => Promise<MasterDataExportPayload | null>;
  onLogoChange?: (logoData: string | null) => void;
  onRestored: () => Promise<void> | void;
  autoCloudSync?: FirestoreSyncCardAutoProps;
}

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Belum pernah disinkronkan';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function FirestoreSyncCard({
  token,
  onUnauthorized,
  fetchExportPayload,
  onLogoChange,
  onRestored,
  autoCloudSync,
}: FirestoreSyncCardProps) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [accessProfile, setAccessProfile] = useState<CloudAccessProfile | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [cloudMeta, setCloudMeta] = useState<CloudSyncMeta | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);

  const [allowedEmails, setAllowedEmails] = useState<AllowedEmailEntry[]>([]);
  const [loadingAllowedEmails, setLoadingAllowedEmails] = useState(false);
  const [newAllowedEmail, setNewAllowedEmail] = useState('');
  const [managingEmail, setManagingEmail] = useState<string | null>(null);
  const [emailPanelNotice, setEmailPanelNotice] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  const [replaceCloudOnPush, setReplaceCloudOnPush] = useState(false);
  const [busyAction, setBusyAction] = useState<'push' | 'pull' | 'apply' | null>(null);
  const [progressText, setProgressText] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  const [pullPreview, setPullPreview] = useState<CloudPullResult | null>(null);
  const [restoreMode, setRestoreMode] = useState<MasterImportMode>('merge');

  const refreshMeta = useCallback(async (profile?: CloudAccessProfile | null) => {
    const target = profile ?? accessProfile;
    if (!target) return;
    setLoadingMeta(true);
    try {
      const meta = await fetchCloudSyncMeta(target.scope);
      setCloudMeta(meta);
    } catch (err) {
      setStatusMessage({
        text: getFriendlyFirestoreError(err),
        isError: true,
      });
    } finally {
      setLoadingMeta(false);
    }
  }, [accessProfile]);

  const refreshAllowedEmails = useCallback(async () => {
    setLoadingAllowedEmails(true);
    try {
      const entries = await listAllowedAdminEmails();
      setAllowedEmails(entries);
    } catch (err) {
      setEmailPanelNotice({
        text: getFriendlyFirestoreError(err),
        isError: true,
      });
    } finally {
      setLoadingAllowedEmails(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      setFirebaseUser(user);
      setPullPreview(null);
      setStatusMessage(null);
      setEmailPanelNotice(null);
      setAllowedEmails([]);
      if (!user) {
        setAccessProfile(null);
        setCloudMeta(null);
        setAuthReady(true);
        return;
      }
      setAuthReady(false);
      void resolveCloudAccessProfile().then((profile) => {
        if (!active) return;
        setAccessProfile(profile);
        setAuthReady(true);
        if (profile) {
          void refreshMeta(profile);
          if (profile.role === 'owner') {
            void refreshAllowedEmails();
          }
        } else {
          setCloudMeta(null);
        }
      });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [refreshAllowedEmails]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    setStatusMessage(null);
    try {
      await signInWithPopup(auth, googleCloudProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setAuthNotice(
        msg.toLowerCase().includes('popup') || msg.toLowerCase().includes('cancel')
          ? 'Login Google dibatalkan atau pop-up diblokir. Pastikan pop-up diizinkan lalu coba lagi.'
          : msg || 'Gagal masuk dengan akun Google.',
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    setStatusMessage(null);
    setPullPreview(null);
    setCloudMeta(null);
    setAccessProfile(null);
    setAllowedEmails([]);
    setEmailPanelNotice(null);
    await auth.signOut();
  };

  const handleAddAllowedEmail = async () => {
    const raw = newAllowedEmail.trim();
    if (!raw) {
      setEmailPanelNotice({
        text: 'Masukkan alamat email Google yang ingin diberi akses Cloud bersama.',
        isError: true,
      });
      return;
    }
    setEmailPanelNotice(null);
    setManagingEmail('add');
    try {
      const added = await addAllowedAdminEmail(raw);
      setAllowedEmails((prev) =>
        [...prev.filter((e) => e.email !== added.email), added].sort((a, b) =>
          a.email.localeCompare(b.email),
        ),
      );
      setNewAllowedEmail('');
      setEmailPanelNotice({
        text: `Email ${added.email} berhasil ditambahkan ke akses Cloud sekolah bersama.`,
        isError: false,
      });
    } catch (err) {
      setEmailPanelNotice({
        text: getFriendlyFirestoreError(err),
        isError: true,
      });
    } finally {
      setManagingEmail(null);
    }
  };

  const handleRemoveAllowedEmail = async (email: string) => {
    setEmailPanelNotice(null);
    setManagingEmail(email);
    try {
      await removeAllowedAdminEmail(email);
      setAllowedEmails((prev) => prev.filter((e) => e.email !== email));
      setEmailPanelNotice({
        text: `Akses Cloud sekolah bersama untuk ${email} telah dicabut.`,
        isError: false,
      });
    } catch (err) {
      setEmailPanelNotice({
        text: getFriendlyFirestoreError(err),
        isError: true,
      });
    } finally {
      setManagingEmail(null);
    }
  };

  const handlePushToCloud = async () => {
    if (!accessProfile) return;
    setStatusMessage(null);
    setPullPreview(null);
    setBusyAction('push');
    setProgressText('Mengambil data terbaru dari server...');
    try {
      const snapshot = await fetchExportPayload();
      if (!snapshot) return;

      const meta = await pushMasterSnapshotToFirestore(snapshot, {
        replaceCloud: replaceCloudOnPush,
        onProgress: setProgressText,
        scope: accessProfile.scope,
      });
      markLocalCloudPushHandled(accessProfile.scope, meta);
      setCloudMeta(meta);
      if (snapshot.settings?.schoolLogoData) {
        onLogoChange?.(snapshot.settings.schoolLogoData);
      }
      const modeLabel =
        accessProfile.scope.mode === 'personal'
          ? `Cloud Pribadi (${accessProfile.email})`
          : 'Cloud Firestore Sekolah';
      setStatusMessage({
        text: `Sinkronisasi ke ${modeLabel} berhasil: ${meta.studentsCount} siswa, ${meta.attendanceLogsCount} log presensi, ${meta.schedulesCount} jadwal, ${meta.sikaduAccountsCount} akun, ${meta.teacherNotesCount} catatan guru${meta.hasLogo ? ', dan logo sekolah' : ''}.`,
        isError: false,
      });
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setStatusMessage({
        text: getFriendlyFirestoreError(err),
        isError: true,
      });
    } finally {
      setBusyAction(null);
      setProgressText('');
    }
  };

  const handlePullPreview = async () => {
    if (!accessProfile) return;
    setStatusMessage(null);
    setPullPreview(null);
    setBusyAction('pull');
    setProgressText('Mengambil data dari Cloud Firestore...');
    try {
      const result = await pullMasterSnapshotFromFirestore(
        setProgressText,
        accessProfile.scope,
      );
      const totalItems =
        result.counts.students +
        result.counts.schedules +
        result.counts.attendanceLogs +
        result.counts.sikaduAccounts +
        result.counts.teacherNotes +
        (result.counts.hasSettings || result.counts.hasLogo ? 1 : 0);

      if (result.syncMeta) {
        setCloudMeta(result.syncMeta);
      }

      if (totalItems === 0) {
        setStatusMessage({
          text:
            accessProfile.scope.mode === 'personal'
              ? `Ruang Cloud Pribadi untuk ${accessProfile.email} masih kosong. Klik "Simpan & Sinkronkan ke Cloud" terlebih dahulu.`
              : 'Database Cloud Firestore masih kosong. Klik "Simpan & Sinkronkan ke Cloud" dari URL yang sudah berisi data terlebih dahulu.',
          isError: true,
        });
        return;
      }

      setPullPreview(result);
    } catch (err) {
      setStatusMessage({
        text: getFriendlyFirestoreError(err),
        isError: true,
      });
    } finally {
      setBusyAction(null);
      setProgressText('');
    }
  };

  const handleApplyCloudData = async () => {
    if (!pullPreview) return;
    setStatusMessage(null);
    setBusyAction('apply');
    setProgressText('Menerapkan data Cloud ke URL ini...');
    try {
      const res = await api.importMasterData(token, {
        mode: restoreMode,
        ...pullPreview.payload,
      });
      if (res.success) {
        if (res.summary.logoUpdated && pullPreview.payload.settings?.schoolLogoData) {
          onLogoChange?.(pullPreview.payload.settings.schoolLogoData);
        }
        setPullPreview(null);
        setStatusMessage({
          text: `Data dari Cloud Firestore berhasil diterapkan ke URL ini: ${res.message}`,
          isError: false,
        });
        await onRestored();
      } else {
        setStatusMessage({
          text: res.message || 'Gagal menerapkan data dari Cloud Firestore.',
          isError: true,
        });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setStatusMessage({
        text: 'Gagal menghubungi server saat menerapkan data Cloud.',
        isError: true,
      });
    } finally {
      setBusyAction(null);
      setProgressText('');
    }
  };

  return (
    <section className="bg-slate-900 border border-cyan-500/35 rounded-2xl p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-start gap-3">
          <Cloud className="w-5 h-5 text-cyan-400 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-base font-bold text-slate-100">
              Sinkronisasi Database Online (Cloud Firestore)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Hubungkan logo sekolah, data siswa, jadwal, presensi, akun SIKADU, dan catatan guru antar semua URL.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {firebaseUser && accessProfile && (
            <button
              type="button"
              disabled={loadingMeta || busyAction !== null}
              onClick={() => void refreshMeta(accessProfile)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingMeta ? 'animate-spin' : ''}`} />
              <span>Cek Status Cloud</span>
            </button>
          )}
          {firebaseUser && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleGoogleSignOut()}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar Google</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-cyan-500/10 border border-cyan-500/25 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-cyan-100">
        <ShieldAlert className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Demi keamanan, <strong>password hash user, PIN Admin Presensi, dan token Fonnte tidak disimpan di Cloud Firestore</strong>. Logo sekolah tersinkronisasi otomatis secara live di semua URL setelah disimpan.
        </p>
      </div>

      {autoCloudSync && (
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-100">
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${
                  autoCloudSync.status.state === 'syncing'
                    ? 'animate-spin text-cyan-400'
                    : autoCloudSync.status.state === 'synced'
                      ? 'text-emerald-400'
                      : autoCloudSync.status.state === 'error'
                        ? 'text-rose-400'
                        : 'text-slate-400'
                }`}
              />
              <span>Sinkronisasi Otomatis Dua Arah</span>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                  !autoCloudSync.enabled
                    ? 'bg-slate-800 text-slate-400 border-slate-700'
                    : autoCloudSync.status.state === 'signed-out'
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                      : autoCloudSync.status.state === 'error'
                        ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                        : autoCloudSync.status.state === 'syncing'
                          ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                          : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {!autoCloudSync.enabled
                  ? 'Nonaktif'
                  : autoCloudSync.status.state === 'signed-out'
                    ? 'Menunggu Login Google'
                    : autoCloudSync.status.state === 'syncing'
                      ? 'Menyinkronkan'
                      : autoCloudSync.status.state === 'error'
                        ? 'Perlu Perhatian'
                        : 'Aktif'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {autoCloudSync.status.text} Perubahan baru digabung otomatis (mode aman) antar URL yang login dengan <strong>akun Google yang sama</strong>; untuk menyamakan penghapusan data gunakan tombol manual di bawah.
            </p>
            {autoCloudSync.status.lastSyncIso && (
              <p className="text-[11px] text-slate-500">
                Sinkron otomatis terakhir: {formatSyncTimestamp(autoCloudSync.status.lastSyncIso)}
              </p>
            )}
          </div>

          <label className="inline-flex items-center gap-2 shrink-0 text-xs font-semibold text-slate-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoCloudSync.enabled}
              onChange={(e) => autoCloudSync.onToggle(e.target.checked)}
              className="accent-cyan-500 w-4 h-4 cursor-pointer"
            />
            <span>{autoCloudSync.enabled ? 'Aktif' : 'Jeda'}</span>
          </label>
        </div>
      )}

      {!authReady ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
          <span>Memeriksa sesi Cloud Firestore...</span>
        </div>
      ) : !firebaseUser ? (
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-xl">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
              <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>Masuk Akun Google untuk Sinkronisasi Cloud</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Gunakan <strong>akun Google mana saja</strong> yang sesuai dengan email Anda saat menggunakan web ini. Email terdaftar otomatis terhubung ke database sekolah bersama, sedangkan email lain otomatis mendapat ruang Cloud pribadi yang aman &amp; terpisah.
            </p>
            {authNotice && <p className="text-xs text-amber-300 pt-1">{authNotice}</p>}
          </div>

          <button
            type="button"
            disabled={isSigningIn}
            onClick={() => void handleGoogleSignIn()}
            className="shrink-0 inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 active:bg-slate-700/80 border border-slate-700 text-slate-100 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
          >
            {isSigningIn ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-300" />
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="w-4 h-4 shrink-0 block"
                aria-hidden="true"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
            )}
            <span>{isSigningIn ? 'Menghubungkan...' : 'Masuk dengan Google'}</span>
          </button>
        </div>
      ) : !accessProfile ? (
        <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-4 text-xs text-amber-200 space-y-1">
          <div className="font-bold">Email akun Google ini belum terverifikasi.</div>
          <p className="text-amber-100/90">
            Saat ini Anda masuk sebagai <span className="font-mono">{firebaseUser.email || 'akun tidak dikenal'}</span>. Silakan verifikasi email Google Anda atau masuk dengan akun Google yang sudah terverifikasi.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Active Cloud Workspace Status */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-emerald-200 font-semibold">
                {accessProfile.role === 'owner'
                  ? 'Terhubung Cloud Sekolah Utama:'
                  : accessProfile.role === 'shared-admin'
                    ? 'Terhubung Cloud Sekolah Bersama:'
                    : 'Terhubung Cloud Pribadi:'}
              </span>
              <span className="text-white font-medium break-all">{firebaseUser.email}</span>
            </div>
            <span className="text-[11px] text-emerald-300">
              Terakhir sinkron: {formatSyncTimestamp(cloudMeta?.lastSyncedAtIso ?? null)}
            </span>
          </div>

          {accessProfile.role === 'personal' && (
            <div className="bg-sky-500/10 border border-sky-500/25 rounded-xl px-3.5 py-2.5 text-[11px] text-sky-100 leading-relaxed">
              Anda menggunakan ruang <strong>Cloud Pribadi</strong> khusus untuk email <strong>{firebaseUser.email}</strong>. Data tersimpan terpisah dan tidak mencampuri database sekolah utama. Jika akun ini perlu mengakses database sekolah bersama, minta admin utama menambahkan email Anda.
            </div>
          )}

          {/* Owner-only Shared Admin Email Manager */}
          {accessProfile.role === 'owner' && (
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <Users className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-xs font-bold text-slate-100">
                      Email Google Tambahan untuk Cloud Sekolah Bersama
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Tambahkan email Google admin lain agar dapat berbagi database sekolah yang sama saat membuka web ini.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  value={newAllowedEmail}
                  disabled={managingEmail !== null}
                  onChange={(e) => setNewAllowedEmail(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddAllowedEmail();
                    }
                  }}
                  placeholder="contoh: admin.lain@gmail.com"
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
                <button
                  type="button"
                  disabled={managingEmail !== null}
                  onClick={() => void handleAddAllowedEmail()}
                  className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  {managingEmail === 'add' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="w-3.5 h-3.5" />
                  )}
                  <span>Tambah Email</span>
                </button>
              </div>

              {loadingAllowedEmails ? (
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Memuat daftar email terdaftar...</span>
                </div>
              ) : allowedEmails.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {allowedEmails.map((entry) => (
                    <div
                      key={entry.email}
                      className="inline-flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-200"
                    >
                      <span className="font-mono">{entry.email}</span>
                      <button
                        type="button"
                        disabled={managingEmail !== null}
                        onClick={() => void handleRemoveAllowedEmail(entry.email)}
                        title={`Hapus akses ${entry.email}`}
                        className="text-slate-400 hover:text-rose-400 cursor-pointer disabled:opacity-50"
                      >
                        {managingEmail === entry.email ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Belum ada email tambahan. Saat ini hanya akun Anda yang mengakses Cloud Sekolah bersama.
                </p>
              )}

              {emailPanelNotice && (
                <p
                  className={`text-[11px] ${
                    emailPanelNotice.isError ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {emailPanelNotice.text}
                </p>
              )}
            </div>
          )}

          {/* Cloud Summary Counters */}
          {cloudMeta && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-center text-[11px]">
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                  <div className="font-extrabold text-amber-400 text-sm tabular-nums">
                    {cloudMeta.studentsCount}
                  </div>
                  <div className="text-slate-400">Siswa di Cloud</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                  <div className="font-extrabold text-emerald-400 text-sm tabular-nums">
                    {cloudMeta.attendanceLogsCount}
                  </div>
                  <div className="text-slate-400">Log Presensi</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                  <div className="font-extrabold text-sky-400 text-sm tabular-nums">
                    {cloudMeta.schedulesCount}
                  </div>
                  <div className="text-slate-400">Jadwal</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                  <div className="font-extrabold text-blue-400 text-sm tabular-nums">
                    {cloudMeta.sikaduAccountsCount}
                  </div>
                  <div className="text-slate-400">Akun SIKADU</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                  <div className="font-extrabold text-violet-400 text-sm tabular-nums">
                    {cloudMeta.teacherNotesCount}
                  </div>
                  <div className="text-slate-400">Catatan Guru</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                  <div className="font-extrabold text-slate-200 text-sm">
                    {cloudMeta.hasLogo ? 'Tersedia' : 'Kosong'}
                  </div>
                  <div className="text-slate-400">Logo Sekolah</div>
                </div>
              </div>
              {cloudMeta.sourceOrigin && (
                <p className="text-[11px] text-slate-500">
                  Sumber sinkronisasi terakhir: <span className="font-mono text-slate-400">{cloudMeta.sourceOrigin}</span>
                </p>
              )}
            </div>
          )}

          {/* Action Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
              <div>
                <h4 className="text-xs font-bold text-slate-100">
                  1. Kirim Data dari URL Ini ke Cloud
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Unggah seluruh data &amp; logo dari URL saat ini agar langsung dapat dipakai di URL lain.
                </p>
              </div>
              <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={replaceCloudOnPush}
                  disabled={busyAction !== null}
                  onChange={(e) => setReplaceCloudOnPush(e.target.checked)}
                  className="accent-cyan-500"
                />
                <span>Hapus data lama di Cloud yang tidak ada di URL ini</span>
              </label>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handlePushToCloud()}
                className="w-full py-2.5 px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {busyAction === 'push' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CloudUpload className="w-4 h-4" />
                )}
                <span>
                  {busyAction === 'push'
                    ? 'Menyinkronkan...'
                    : 'Simpan & Sinkronkan ke Cloud'}
                </span>
              </button>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
              <div>
                <h4 className="text-xs font-bold text-slate-100">
                  2. Tarik Data dari Cloud ke URL Ini
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Ambil data terbaru dari Cloud Firestore dan pratinjau sebelum diterapkan ke server URL ini.
                </p>
              </div>
              <div className="text-[11px] text-slate-400">
                Aman digunakan di domain aplikasi terpublikasi maupun URL Preview untuk menyamakan seluruh isi database.
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handlePullPreview()}
                className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {busyAction === 'pull' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CloudDownload className="w-4 h-4" />
                )}
                <span>
                  {busyAction === 'pull'
                    ? 'Membaca Cloud...'
                    : 'Baca & Tarik Data dari Cloud'}
                </span>
              </button>
            </div>
          </div>

          {busyAction && progressText && (
            <div className="flex items-center gap-2 text-xs text-cyan-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{progressText}</span>
            </div>
          )}

          {/* Pull Preview Confirmation */}
          {pullPreview && (
            <div className="bg-slate-950 border border-sky-500/40 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-200">
                  <span className="font-bold text-sky-300">Pratinjau Data Cloud Firestore</span>{' '}
                  <span className="text-[11px] text-slate-400">
                    ({formatSyncTimestamp(pullPreview.syncMeta?.lastSyncedAtIso ?? null)})
                  </span>
                </div>
                <button
                  type="button"
                  disabled={busyAction === 'apply'}
                  onClick={() => setPullPreview(null)}
                  className="text-xs text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Batal</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-center text-[11px]">
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                  <div className="font-extrabold text-amber-400 text-sm tabular-nums">
                    {pullPreview.counts.students}
                  </div>
                  <div className="text-slate-400">Siswa</div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                  <div className="font-extrabold text-emerald-400 text-sm tabular-nums">
                    {pullPreview.counts.attendanceLogs}
                  </div>
                  <div className="text-slate-400">Log Presensi</div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                  <div className="font-extrabold text-sky-400 text-sm tabular-nums">
                    {pullPreview.counts.schedules}
                  </div>
                  <div className="text-slate-400">Jadwal</div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                  <div className="font-extrabold text-blue-400 text-sm tabular-nums">
                    {pullPreview.counts.sikaduAccounts}
                  </div>
                  <div className="text-slate-400">Akun User</div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                  <div className="font-extrabold text-violet-400 text-sm tabular-nums">
                    {pullPreview.counts.teacherNotes}
                  </div>
                  <div className="text-slate-400">Catatan Guru</div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                  <div className="font-extrabold text-slate-200 text-sm">
                    {pullPreview.counts.hasLogo ? 'Ya' : 'Tidak'}
                  </div>
                  <div className="text-slate-400">Logo</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={restoreMode}
                  disabled={busyAction === 'apply'}
                  onChange={(e) => setRestoreMode(e.target.value as MasterImportMode)}
                  className="flex-1 min-w-[220px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                >
                  <option value="merge">Gabung &amp; Perbarui (Aman — data lama tetap ada)</option>
                  <option value="replace">Ganti Data Lama (samakan persis dengan Cloud)</option>
                </select>
                <button
                  type="button"
                  disabled={busyAction === 'apply'}
                  onClick={() => void handleApplyCloudData()}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  {busyAction === 'apply' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {busyAction === 'apply'
                      ? 'Menerapkan...'
                      : 'Konfirmasi & Terapkan Data Cloud'}
                  </span>
                </button>
              </div>
              {restoreMode === 'replace' && (
                <p className="text-[11px] text-amber-300">
                  Mode <strong>Ganti Data Lama</strong> akan mengganti kategori yang ada dari Cloud Firestore (password hash, PIN admin, token Fonnte, dan akun Admin SIKADU aktif tetap dipertahankan).
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {statusMessage && (
        <div
          className={`text-xs flex items-start gap-1.5 ${
            statusMessage.isError ? 'text-rose-400' : 'text-emerald-400'
          }`}
        >
          {!statusMessage.isError && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
          <span>{statusMessage.text}</span>
        </div>
      )}
    </section>
  );
}
