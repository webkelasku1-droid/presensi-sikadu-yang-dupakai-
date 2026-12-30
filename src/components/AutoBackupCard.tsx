import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import { auth } from '../firebase.ts';
import { api, UnauthorizedError } from '../utils/api.ts';
import {
  AUTO_BACKUP_INTERVAL_OPTIONS,
  getSavedBackupSheetId,
  type AutoBackupConfig,
  type AutoBackupTargets,
} from '../utils/autoBackup.ts';
import { resolveCloudAccessProfile } from '../utils/firestoreSync.ts';
import {
  getGoogleAccessToken,
  GOOGLE_SHEETS_AUTH_EVENT,
} from '../utils/googleAuth.ts';
import {
  loadLastSheetSync,
  loadPreferredSheetFormat,
  SHEET_BACKUP_META_EVENT,
  type SheetFormatMode,
} from '../utils/googleSheetsBackup.ts';

interface ServerSnapshotItem {
  filename: string;
  createdAtIso: string;
  sizeBytes: number;
  studentsCount: number;
  attendanceLogsCount: number;
  sikaduAccountsCount: number;
  teacherNotesCount: number;
}

interface ServerBackupState {
  enabled: boolean;
  intervalMinutes: number;
  lastRunIso: string | null;
  lastStatusText: string;
  lastIsError: boolean;
  running: boolean;
  nextRunIso: string | null;
  maxSnapshots: number;
  snapshots: ServerSnapshotItem[];
}

interface AutoBackupCardProps {
  token: string;
  onUnauthorized: () => void;
  config: AutoBackupConfig;
  running: boolean;
  nextRunIso: string | null;
  onToggleEnabled: (enabled: boolean) => void;
  onUpdateConfig: (next: AutoBackupConfig) => void;
  onRunNow: () => void;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Belum pernah dijalankan';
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

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AutoBackupCard({
  token,
  onUnauthorized,
  config,
  running,
  nextRunIso,
  onToggleEnabled,
  onUpdateConfig,
  onRunNow,
}: AutoBackupCardProps) {
  const [firestoreReady, setFirestoreReady] = useState(false);
  const [firestoreEmail, setFirestoreEmail] = useState<string>('');
  const [sheetsReady, setSheetsReady] = useState(false);
  const [savedSheetId, setSavedSheetId] = useState<string>('');
  const [savedSheetTitle, setSavedSheetTitle] = useState<string>('');
  const [savedSheetFormat, setSavedSheetFormat] = useState<SheetFormatMode>('gas');

  const [serverState, setServerState] = useState<ServerBackupState | null>(null);
  const [loadingServer, setLoadingServer] = useState(false);
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
  const [deletingFile, setDeletingFile] = useState<string | null>(null);
  const [serverActionMsg, setServerActionMsg] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  const fetchServerState = useCallback(async () => {
    setLoadingServer(true);
    try {
      const res = await api.getServerAutoBackup(token);
      if (res.success) {
        setServerState({
          enabled: res.config.enabled,
          intervalMinutes: res.config.intervalMinutes,
          lastRunIso: res.config.lastRunIso,
          lastStatusText: res.config.lastStatusText,
          lastIsError: res.config.lastIsError,
          running: res.running,
          nextRunIso: res.nextRunIso,
          maxSnapshots: res.maxSnapshots,
          snapshots: res.snapshots || [],
        });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
    } finally {
      setLoadingServer(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void fetchServerState();
  }, [fetchServerState]);

  useEffect(() => {
    // Refresh server snapshot list when toggle or manual run finishes
    if (!running) {
      const t = window.setTimeout(() => {
        void fetchServerState();
      }, 400);
      return () => window.clearTimeout(t);
    }
  }, [running, config.enabled, config.intervalMinutes, config.lastRunIso, fetchServerState]);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      if (!user) {
        setFirestoreReady(false);
        setFirestoreEmail('');
        return;
      }
      setFirestoreEmail(user.email || '');
      void resolveCloudAccessProfile().then((profile) => {
        if (!active) return;
        setFirestoreReady(Boolean(profile));
      });
    });

    const syncSheetsStatus = () => {
      const sheetId = getSavedBackupSheetId();
      const meta = loadLastSheetSync();
      setSavedSheetId(sheetId);
      setSavedSheetTitle(meta && meta.spreadsheetId === sheetId ? meta.title : '');
      setSavedSheetFormat(loadPreferredSheetFormat());
      setSheetsReady(Boolean(getGoogleAccessToken()));
    };
    syncSheetsStatus();
    window.addEventListener(GOOGLE_SHEETS_AUTH_EVENT, syncSheetsStatus);
    window.addEventListener(SHEET_BACKUP_META_EVENT, syncSheetsStatus);
    const timer = window.setInterval(syncSheetsStatus, 5000);

    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener(GOOGLE_SHEETS_AUTH_EVENT, syncSheetsStatus);
      window.removeEventListener(SHEET_BACKUP_META_EVENT, syncSheetsStatus);
      window.clearInterval(timer);
    };
  }, []);

  const handleDownloadSnapshot = async (filename: string) => {
    setServerActionMsg(null);
    setDownloadingFile(filename);
    try {
      const blob = await api.downloadServerAutoBackupFile(token, filename);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setServerActionMsg({
        text: 'Gagal mengunduh file backup server.',
        isError: true,
      });
    } finally {
      setDownloadingFile(null);
    }
  };

  const handleDeleteSnapshot = async (filename: string) => {
    setServerActionMsg(null);
    setDeletingFile(filename);
    try {
      const res = await api.deleteServerAutoBackupFile(token, filename);
      if (res.success) {
        setServerActionMsg({ text: `Backup ${filename} dihapus.`, isError: false });
        await fetchServerState();
      } else {
        setServerActionMsg({
          text: res.message || 'Gagal menghapus file backup.',
          isError: true,
        });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setServerActionMsg({
        text: 'Gagal menghubungi server saat menghapus file backup.',
        isError: true,
      });
    } finally {
      setDeletingFile(null);
    }
  };

  const updateTarget = (key: keyof AutoBackupTargets, checked: boolean) => {
    onUpdateConfig({
      ...config,
      targets: {
        ...config.targets,
        [key]: checked,
      },
    });
  };

  const serverEnabled = serverState?.enabled ?? config.enabled;
  const effectiveNextRun = serverState?.nextRunIso ?? nextRunIso;
  const effectiveLastRun = serverState?.lastRunIso ?? config.lastRunIso;

  return (
    <section
      aria-labelledby="auto-backup-title"
      className={`bg-slate-900 border rounded-2xl p-6 space-y-4 transition-colors ${
        config.enabled ? 'border-amber-500/45' : 'border-slate-800'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <Clock
            className={`w-5 h-5 mt-0.5 shrink-0 ${
              config.enabled ? 'text-amber-400' : 'text-slate-400'
            }`}
          />
          <div className="min-w-0">
            <h3
              id="auto-backup-title"
              className="text-base font-bold text-slate-100"
            >
              Backup Otomatis
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Aktifkan ceklis di samping agar backup server otomatis tetap berjalan di latar belakang meskipun Admin Utama tidak login atau tab browser ditutup.
            </p>
          </div>
        </div>

        <label className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-950 hover:bg-slate-800/80 cursor-pointer shrink-0 select-none transition-colors">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => onToggleEnabled(e.target.checked)}
            className="w-4 h-4 accent-amber-500 cursor-pointer"
          />
          <span
            className={`text-xs font-semibold whitespace-nowrap ${
              config.enabled ? 'text-amber-400' : 'text-slate-300'
            }`}
          >
            {config.enabled ? 'Backup Otomatis Aktif' : 'Aktifkan Backup Otomatis'}
          </span>
        </label>
      </div>

      {config.enabled ? (
        <div className="space-y-4 pt-4 border-t border-slate-800">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Target Checkboxes */}
            <div className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-200">
                Tujuan Backup Otomatis
              </div>

              <div className="divide-y divide-slate-800/80">
                <div className="py-2.5 first:pt-0 flex items-start gap-3">
                  <Server className="mt-0.5 w-4 h-4 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100">
                      Snapshot Server Otomatis (Aktif 24/7)
                    </div>
                    <div className="text-[11px] text-emerald-300/90 mt-0.5 leading-relaxed">
                      Selalu berjalan otomatis di server meski Admin Utama keluar (logout) atau browser ditutup. Menyimpan maksimal {serverState?.maxSnapshots ?? 20} file backup terbaru tanpa secret.
                    </div>
                  </div>
                </div>

                <label className="py-2.5 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.targets.firestore}
                    onChange={(e) => updateTarget('firestore', e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-cyan-500 cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100">
                      Cloud Firestore (Saat Sesi Google Aktif)
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {firestoreReady
                        ? `Siap — terhubung sebagai ${firestoreEmail || 'Admin Google'}. Tidak menghapus data lama di Cloud.`
                        : 'Ikut disinkronkan saat Admin Utama terbuka dan login Google Admin aktif.'}
                    </div>
                  </div>
                </label>

                <label className="py-2.5 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.targets.googleSheets}
                    onChange={(e) => updateTarget('googleSheets', e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-emerald-500 cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100">
                      Google Sheets (Saat Sesi Google Aktif)
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {sheetsReady && savedSheetId
                        ? `Siap kirim (${savedSheetFormat === 'gas' ? 'Web Kelas Code.gs' : 'Backup 7 Tab'}) ke ${savedSheetTitle ? `"${savedSheetTitle}"` : `ID ${savedSheetId.slice(0, 18)}...`}`
                        : !sheetsReady
                          ? 'Ikut diperbarui saat Google Sheets terhubung pada sesi browser ini.'
                          : 'Simpan atau masukkan link/ID spreadsheet terlebih dahulu di bagian Google Sheets.'}
                    </div>
                  </div>
                </label>

                <label className="py-2.5 last:pb-0 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.targets.jsonFile}
                    onChange={(e) => updateTarget('jsonFile', e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-amber-500 cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100">
                      Unduh File JSON Lokal (.json)
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Opsional: mengunduh salinan ke perangkat saat dasbor Admin Utama sedang dibuka.
                    </div>
                  </div>
                </label>
              </div>
            </div>

            {/* Schedule & Immediate Trigger */}
            <div className="lg:col-span-5 bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-4 flex flex-col justify-between">
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="auto-backup-interval"
                    className="block text-xs font-semibold text-slate-200 mb-1.5"
                  >
                    Interval Backup
                  </label>
                  <select
                    id="auto-backup-interval"
                    value={config.intervalMinutes}
                    onChange={(e) =>
                      onUpdateConfig({
                        ...config,
                        intervalMinutes: Number(e.target.value),
                      })
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    {AUTO_BACKUP_INTERVAL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-start gap-2.5 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.runOnEnable}
                    onChange={(e) =>
                      onUpdateConfig({
                        ...config,
                        runOnEnable: e.target.checked,
                      })
                    }
                    className="mt-0.5 w-3.5 h-3.5 accent-amber-500 cursor-pointer shrink-0"
                  />
                  <span>Jalankan 1x backup segera saat ceklis diaktifkan</span>
                </label>
              </div>

              <button
                type="button"
                disabled={running}
                onClick={onRunNow}
                className="w-full py-2.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {running ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>{running ? 'Menjalankan Backup...' : 'Backup Sekarang'}</span>
              </button>
            </div>
          </div>

          {/* Schedule Status Strip */}
          <div className="bg-slate-950/70 border border-slate-800/80 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[11px] text-slate-400">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <RefreshCw
                  className={`w-3 h-3 text-amber-400 ${running || serverState?.running ? 'animate-spin' : ''}`}
                />
                Terakhir:{' '}
                <strong className="text-slate-200 font-mono tabular-nums">
                  {formatDateTime(effectiveLastRun)}
                </strong>
              </span>
              <span>
                Berikutnya:{' '}
                <strong className="text-slate-200 font-mono tabular-nums">
                  {formatDateTime(effectiveNextRun)}
                </strong>
              </span>
            </div>
            <span className="text-emerald-300 font-medium">
              {serverEnabled ? 'Scheduler server aktif tanpa login admin' : 'Menyinkronkan jadwal...'}
            </span>
          </div>
        </div>
      ) : (
        effectiveLastRun && (
          <div className="pt-3 border-t border-slate-800/80 text-[11px] text-slate-500">
            Backup otomatis terakhir:{' '}
            <span className="font-mono tabular-nums text-slate-400">
              {formatDateTime(effectiveLastRun)}
            </span>
          </div>
        )
      )}

      {/* Riwayat Snapshot Backup Otomatis Server */}
      {serverState && (serverState.snapshots.length > 0 || serverState.enabled) && (
        <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-200">
              Riwayat Backup Server ({serverState.snapshots.length}/{serverState.maxSnapshots})
            </div>
            <button
              type="button"
              disabled={loadingServer}
              onClick={() => void fetchServerState()}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3 h-3 ${loadingServer ? 'animate-spin' : ''}`} />
              <span>Segarkan Riwayat</span>
            </button>
          </div>

          {serverState.snapshots.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              Belum ada snapshot tersimpan di server. Klik &ldquo;Backup Sekarang&rdquo; atau tunggu jadwal berikutnya.
            </p>
          ) : (
            <div className="border border-slate-800 rounded-xl bg-slate-950 divide-y divide-slate-800/80 max-h-60 overflow-y-auto">
              {serverState.snapshots.map((item) => (
                <div
                  key={item.filename}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px]"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-mono text-slate-200 truncate">
                      {item.filename}
                    </div>
                    <div className="text-slate-500 tabular-nums">
                      {formatDateTime(item.createdAtIso)} · {formatFileSize(item.sizeBytes)} ·{' '}
                      {item.studentsCount} siswa · {item.attendanceLogsCount} presensi
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={downloadingFile === item.filename}
                      onClick={() => void handleDownloadSnapshot(item.filename)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {downloadingFile === item.filename ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3 text-emerald-400" />
                      )}
                      <span>Unduh</span>
                    </button>
                    <button
                      type="button"
                      disabled={deletingFile === item.filename}
                      onClick={() => void handleDeleteSnapshot(item.filename)}
                      aria-label={`Hapus ${item.filename}`}
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/70 border border-slate-800 hover:border-rose-800/70 text-slate-400 hover:text-rose-300 cursor-pointer disabled:opacity-50"
                    >
                      {deletingFile === item.filename ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Trash2 className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {serverActionMsg && (
            <p
              className={`text-[11px] ${
                serverActionMsg.isError ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {serverActionMsg.text}
            </p>
          )}
        </div>
      )}

      {(config.lastStatusText || serverState?.lastStatusText) && (
        <div
          className={`text-xs flex items-start gap-1.5 ${
            (config.lastStatusText ? config.lastIsError : serverState?.lastIsError)
              ? 'text-rose-400'
              : 'text-emerald-400'
          }`}
        >
          {!(config.lastStatusText ? config.lastIsError : serverState?.lastIsError) && (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          )}
          <span>{config.lastStatusText || serverState?.lastStatusText}</span>
        </div>
      )}
    </section>
  );
}
