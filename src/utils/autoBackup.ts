import { auth } from '../firebase.ts';
import type { MasterDataExportPayload } from '../types.ts';
import { api, UnauthorizedError } from './api.ts';
import {
  pushMasterSnapshotToFirestore,
  resolveCloudAccessProfile,
} from './firestoreSync.ts';
import { clearGoogleAccessToken, getGoogleAccessToken } from './googleAuth.ts';
import {
  buildBackupSheetsData,
  extractSpreadsheetId,
  LAST_SHEET_ID_KEY as SHEETS_LAST_ID_KEY,
  loadPreferredGasSyncMode,
  loadPreferredSheetFormat,
  SheetsApiError,
  syncGasSpreadsheet,
  updateBackupSpreadsheet,
} from './googleSheetsBackup.ts';

export const AUTO_BACKUP_STORAGE_KEY = 'admin_utama_auto_backup_config';
export const LAST_SHEET_ID_KEY = SHEETS_LAST_ID_KEY;

export const AUTO_BACKUP_INTERVAL_OPTIONS = [
  { value: 5, label: 'Setiap 5 menit' },
  { value: 15, label: 'Setiap 15 menit' },
  { value: 30, label: 'Setiap 30 menit' },
  { value: 60, label: 'Setiap 1 jam' },
  { value: 360, label: 'Setiap 6 jam' },
] as const;

const VALID_INTERVALS = new Set<number>(
  AUTO_BACKUP_INTERVAL_OPTIONS.map((opt) => opt.value),
);

export interface AutoBackupTargets {
  firestore: boolean;
  googleSheets: boolean;
  jsonFile: boolean;
}

export interface AutoBackupConfig {
  enabled: boolean;
  intervalMinutes: number;
  runOnEnable: boolean;
  targets: AutoBackupTargets;
  lastRunIso: string | null;
  lastStatusText: string;
  lastIsError: boolean;
}

export const DEFAULT_AUTO_BACKUP_CONFIG: AutoBackupConfig = {
  enabled: false,
  intervalMinutes: 15,
  runOnEnable: true,
  targets: {
    firestore: true,
    googleSheets: false,
    jsonFile: false,
  },
  lastRunIso: null,
  lastStatusText: '',
  lastIsError: false,
};

export function loadAutoBackupConfig(): AutoBackupConfig {
  try {
    const raw = window.localStorage.getItem(AUTO_BACKUP_STORAGE_KEY);
    if (!raw) return DEFAULT_AUTO_BACKUP_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AutoBackupConfig> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_AUTO_BACKUP_CONFIG;

    const intervalMinutes =
      typeof parsed.intervalMinutes === 'number' &&
      VALID_INTERVALS.has(parsed.intervalMinutes)
        ? parsed.intervalMinutes
        : DEFAULT_AUTO_BACKUP_CONFIG.intervalMinutes;

    const rawTargets = parsed.targets;
    const targets: AutoBackupTargets = {
      firestore:
        typeof rawTargets?.firestore === 'boolean'
          ? rawTargets.firestore
          : DEFAULT_AUTO_BACKUP_CONFIG.targets.firestore,
      googleSheets:
        typeof rawTargets?.googleSheets === 'boolean'
          ? rawTargets.googleSheets
          : DEFAULT_AUTO_BACKUP_CONFIG.targets.googleSheets,
      jsonFile:
        typeof rawTargets?.jsonFile === 'boolean'
          ? rawTargets.jsonFile
          : DEFAULT_AUTO_BACKUP_CONFIG.targets.jsonFile,
    };

    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes,
      runOnEnable:
        typeof parsed.runOnEnable === 'boolean'
          ? parsed.runOnEnable
          : DEFAULT_AUTO_BACKUP_CONFIG.runOnEnable,
      targets,
      lastRunIso: typeof parsed.lastRunIso === 'string' ? parsed.lastRunIso : null,
      lastStatusText:
        typeof parsed.lastStatusText === 'string' ? parsed.lastStatusText : '',
      lastIsError: Boolean(parsed.lastIsError),
    };
  } catch {
    return DEFAULT_AUTO_BACKUP_CONFIG;
  }
}

export function saveAutoBackupConfig(config: AutoBackupConfig): void {
  try {
    // Only non-secret preferences & status metadata are persisted.
    window.localStorage.setItem(AUTO_BACKUP_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage errors
  }
}

export function getSavedBackupSheetId(): string {
  try {
    return extractSpreadsheetId(window.localStorage.getItem(LAST_SHEET_ID_KEY) || '') || '';
  } catch {
    return '';
  }
}

function getBackupDateTimeSlug(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}_${hh}-${mm}`;
}

function downloadJsonBackup(payload: MasterDataExportPayload): string {
  const filename = `Backup_Otomatis_SMPN1_Ngawen_${getBackupDateTimeSlug(new Date())}.json`;
  const exportBody = {
    scope: 'Semua User (Backup Otomatis)',
    ...payload,
  };
  const blob = new Blob([JSON.stringify(exportBody, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export interface AutoBackupRunResult {
  executedCount: number;
  hasError: boolean;
  summary: string;
  ranAtIso: string;
}

export async function runAutoBackupOnce(params: {
  adminToken: string;
  config: AutoBackupConfig;
  onLogoChange?: (logoData: string | null) => void;
}): Promise<AutoBackupRunResult> {
  const { adminToken, config, onLogoChange } = params;
  const ranAtIso = new Date().toISOString();
  const { firestore, googleSheets, jsonFile } = config.targets;

  if (!firestore && !googleSheets && !jsonFile) {
    return {
      executedCount: 0,
      hasError: true,
      summary: 'Pilih minimal satu tujuan backup otomatis (Cloud Firestore, Google Sheets, atau File JSON).',
      ranAtIso,
    };
  }

  let res: { success: boolean; message?: string } & MasterDataExportPayload;
  try {
    res = await api.exportMasterData(adminToken);
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      throw err;
    }
    return {
      executedCount: 0,
      hasError: true,
      summary: 'Gagal mengambil data terbaru dari server untuk backup otomatis.',
      ranAtIso,
    };
  }

  if (!res.success) {
    return {
      executedCount: 0,
      hasError: true,
      summary: res.message || 'Server gagal menyiapkan data backup otomatis.',
      ranAtIso,
    };
  }

  const snapshot: MasterDataExportPayload = {
    exportedAt: res.exportedAt,
    appName: res.appName,
    counts: res.counts,
    students: res.students || [],
    schedules: res.schedules || [],
    attendanceLogs: res.attendanceLogs || [],
    sikaduAccounts: res.sikaduAccounts || [],
    userSummaries: res.userSummaries || [],
    teacherNotes: res.teacherNotes || [],
    settings: res.settings,
  };

  const successParts: string[] = [];
  const warningParts: string[] = [];
  let executedCount = 0;

  if (firestore) {
    try {
      if (!auth.currentUser) {
        warningParts.push(
          'Cloud Firestore dilewati (belum login Google pada kartu Cloud Firestore)',
        );
      } else {
        const profile = await resolveCloudAccessProfile();
        if (!profile) {
          warningParts.push(
            'Cloud Firestore dilewati (email akun Google belum terverifikasi)',
          );
        } else {
          const meta = await pushMasterSnapshotToFirestore(snapshot, {
            replaceCloud: false,
            scope: profile.scope,
          });
          if (snapshot.settings?.schoolLogoData) {
            onLogoChange?.(snapshot.settings.schoolLogoData);
          }
          executedCount += 1;
          successParts.push(
            `Cloud Firestore (${meta.studentsCount} siswa, ${meta.attendanceLogsCount} presensi)`,
          );
        }
      }
    } catch {
      warningParts.push('Cloud Firestore gagal disinkronkan');
    }
  }

  if (googleSheets) {
    try {
      const accessToken = getGoogleAccessToken();
      const sheetId = getSavedBackupSheetId();
      if (!accessToken) {
        warningParts.push(
          'Google Sheets dilewati (belum terhubung di sesi ini)',
        );
      } else if (!sheetId) {
        warningParts.push(
          'Google Sheets dilewati (belum ada link/ID spreadsheet tersimpan)',
        );
      } else {
        const format = loadPreferredSheetFormat();
        if (format === 'gas') {
          const syncMode = loadPreferredGasSyncMode();
          const scopeLabel = `Web Kelas Code.gs (Otomatis · ${syncMode === 'merge' ? 'Gabung Aman' : 'Ganti'})`;
          const result = await syncGasSpreadsheet(
            accessToken,
            sheetId,
            snapshot,
            syncMode,
            scopeLabel,
          );
          executedCount += 1;
          successParts.push(`Google Sheets Code.gs "${result.title}"`);
        } else {
          const scopeLabel = 'Semua User (Backup Otomatis)';
          const tabs = buildBackupSheetsData(
            snapshot,
            scopeLabel,
            snapshot.counts,
          );
          const result = await updateBackupSpreadsheet(
            accessToken,
            sheetId,
            tabs,
            scopeLabel,
          );
          executedCount += 1;
          successParts.push(`Google Sheets "${result.title}"`);
        }
      }
    } catch (err) {
      if (err instanceof SheetsApiError && err.status === 401) {
        clearGoogleAccessToken();
        warningParts.push('Google Sheets gagal (sesi login Google berakhir)');
      } else if (err instanceof Error && err.message.trim()) {
        warningParts.push(`Google Sheets gagal (${err.message.trim()})`);
      } else {
        warningParts.push('Google Sheets gagal diperbarui');
      }
    }
  }

  if (jsonFile) {
    try {
      const filename = downloadJsonBackup(snapshot);
      executedCount += 1;
      successParts.push(`JSON lokal (${filename})`);
    } catch {
      warningParts.push('Unduhan file JSON lokal gagal');
    }
  }

  const allParts: string[] = [];
  if (successParts.length > 0) {
    allParts.push(`Berhasil: ${successParts.join(', ')}.`);
  }
  if (warningParts.length > 0) {
    allParts.push(warningParts.join('; ') + '.');
  }

  return {
    executedCount,
    hasError: warningParts.length > 0 && executedCount === 0,
    summary: allParts.join(' '),
    ranAtIso,
  };
}
