import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import readXlsxFile from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import {
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  FileSpreadsheet,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  MasterAdminOverview,
  MasterDataExportPayload,
  MasterExportUserSummary,
  MasterImportMode,
  MasterImportPayload,
  SikaduRole,
} from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';
import { getPageHref } from '../utils/appPaths.ts';
import type { AutoBackupConfig } from '../utils/autoBackup.ts';
import {
  AUTO_CLOUD_SYNC_EVENT,
  type AutoCloudSyncStatus,
} from '../utils/autoCloudSync.ts';
import { AutoBackupCard } from './AutoBackupCard.tsx';
import { FirestoreSyncCard } from './FirestoreSyncCard.tsx';
import { GoogleSheetsBackupCard } from './GoogleSheetsBackupCard.tsx';
import {
  buildBackupSheetsData,
  buildGasSheetsData,
  detectSpreadsheetFormat,
  normalizeSheetDate,
  type SheetFormatMode,
  type SheetTabPayload,
} from '../utils/googleSheetsBackup.ts';

const VALID_ROLES: SikaduRole[] = ['Admin', 'Kepsek', 'Wali', 'Guru', 'Siswa'];

function cellStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).trim();
}

function normalizeHeader(h: unknown): string {
  return cellStr(h).toLowerCase().replace(/\s+/g, ' ');
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const c of candidates) {
    const idx = headers.indexOf(c);
    if (idx !== -1) return idx;
  }
  return -1;
}

async function parseBackupFile(file: File): Promise<{
  fileName: string;
  format: 'json' | 'xlsx';
  payload: Omit<MasterImportPayload, 'mode'>;
}> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.json')) {
    const rawText = await file.text();
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Isi file JSON tidak valid.');
    }

    const students = Array.isArray(parsed.students)
      ? parsed.students
          .map((s: Record<string, unknown>) => ({
            nisn: cellStr(s?.nisn),
            name: cellStr(s?.name),
            className: cellStr(s?.className),
            phone: cellStr(s?.phone),
            barcode: cellStr(s?.barcode),
          }))
          .filter((s) => s.nisn && s.name)
      : undefined;

    const schedules = Array.isArray(parsed.schedules)
      ? parsed.schedules
          .map((s: Record<string, unknown>) => ({
            dayOfWeek: Number(s?.dayOfWeek),
            day: cellStr(s?.day),
            masuk: cellStr(s?.masuk),
            pulang: cellStr(s?.pulang),
          }))
          .filter((s) => Number.isInteger(s.dayOfWeek) && s.dayOfWeek >= 1 && s.dayOfWeek <= 6 && s.masuk && s.pulang)
      : undefined;

    const attendanceLogs = Array.isArray(parsed.attendanceLogs)
      ? parsed.attendanceLogs
          .map((l: Record<string, unknown>) => ({
            attendanceDate: cellStr(l?.attendanceDate),
            nisn: cellStr(l?.nisn),
            studentName: cellStr(l?.studentName),
            className: cellStr(l?.className),
            jamMasuk: cellStr(l?.jamMasuk) || '-',
            statusMasuk: cellStr(l?.statusMasuk) || 'HADIR MASUK',
            jamPulang: cellStr(l?.jamPulang) || '-',
            statusPulang: cellStr(l?.statusPulang) || 'BELUM PULANG',
            metode: cellStr(l?.metode) || 'Restore Backup',
            statusWa: cellStr(l?.statusWa) || '-',
            keterangan: cellStr(l?.keterangan),
          }))
          .filter((l) => l.attendanceDate && l.nisn)
      : undefined;

    let sikaduAccounts: MasterImportPayload['sikaduAccounts'];
    if (Array.isArray(parsed.sikaduAccounts)) {
      sikaduAccounts = parsed.sikaduAccounts
        .map((a: Record<string, unknown>) => {
          const role = cellStr(a?.role) as SikaduRole;
          return {
            role,
            username: cellStr(a?.username),
            name: cellStr(a?.name),
            className: cellStr(a?.className),
            subject: cellStr(a?.subject),
          };
        })
        .filter((a) => VALID_ROLES.includes(a.role) && a.username && a.name);
    } else if (Array.isArray(parsed.userSummaries)) {
      sikaduAccounts = parsed.userSummaries
        .map((u: Record<string, unknown>) => {
          const role = cellStr(u?.role) as SikaduRole;
          return {
            role,
            username: cellStr(u?.username),
            name: cellStr(u?.name),
            className: cellStr(u?.className),
            subject: cellStr(u?.subject),
          };
        })
        .filter((a) => VALID_ROLES.includes(a.role) && a.username && a.name);
    }

    const teacherNotes = Array.isArray(parsed.teacherNotes)
      ? parsed.teacherNotes
          .map((n: Record<string, unknown>) => ({
            noteDate: cellStr(n?.noteDate),
            subject: cellStr(n?.subject) || 'Umum',
            className: cellStr(n?.className),
            nisn: cellStr(n?.nisn),
            teacherNip: cellStr(n?.teacherNip),
            noteText: cellStr(n?.noteText),
          }))
          .filter((n) => n.noteDate && n.nisn && n.noteText)
      : undefined;

    let settings: MasterImportPayload['settings'];
    if (parsed.settings && typeof parsed.settings === 'object') {
      const st = parsed.settings as Record<string, unknown>;
      const hasPrincipalName = typeof st.principalName === 'string';
      const hasPrincipalNip = typeof st.principalNip === 'string';
      const hasLogoKey = Object.prototype.hasOwnProperty.call(st, 'schoolLogoData');
      const schoolLogoData = hasLogoKey
        ? typeof st.schoolLogoData === 'string' && st.schoolLogoData.trim() !== ''
          ? st.schoolLogoData.trim()
          : null
        : undefined;
      if (hasPrincipalName || hasPrincipalNip || hasLogoKey) {
        settings = {
          principalName: hasPrincipalName ? cellStr(st.principalName) : undefined,
          principalNip: hasPrincipalNip ? cellStr(st.principalNip) : undefined,
          schoolLogoData,
        };
      }
    }

    return {
      fileName: file.name,
      format: 'json',
      payload: {
        students,
        schedules,
        attendanceLogs,
        sikaduAccounts,
        teacherNotes,
        settings,
      },
    };
  }

  if (lowerName.endsWith('.xlsx')) {
    const sheets = await readXlsxFile(file);
    const byName = new Map(
      sheets.map((s) => [s.sheet.trim().toLowerCase(), s.data]),
    );

    const payload: Omit<MasterImportPayload, 'mode'> = {};
    const detected = detectSpreadsheetFormat(sheets.map((s) => s.sheet));

    if (detected === 'gas') {
      const studentNameMap = new Map<string, { name: string; className: string }>();
      const siswaRows = byName.get('siswa');
      if (siswaRows && siswaRows.length > 1) {
        payload.students = siswaRows
          .slice(1)
          .map((row) => {
            const nisn = cellStr(row[0]).replace(/^'+/, '');
            const name = cellStr(row[2]);
            const className = cellStr(row[3]);
            if (nisn && name) {
              studentNameMap.set(nisn.toLowerCase(), { name, className });
            }
            return {
              nisn,
              name,
              className,
              phone: cellStr(row[4]).replace(/^'+/, ''),
              barcode: cellStr(row[5]).replace(/^'+/, ''),
            };
          })
          .filter((s) => s.nisn && s.name);
      }

      const accounts: NonNullable<MasterImportPayload['sikaduAccounts']> = [];
      for (const role of VALID_ROLES) {
        const rows = byName.get(role.toLowerCase());
        if (!rows || rows.length <= 1) continue;
        for (const row of rows.slice(1)) {
          const username = cellStr(row[0]).replace(/^'+/, '');
          const name = cellStr(row[2]);
          if (!username || !name) continue;
          accounts.push({
            role,
            username,
            name,
            className: role === 'Siswa' || role === 'Wali' ? cellStr(row[3]) : '',
            subject: role === 'Guru' ? cellStr(row[3]) : '',
          });
        }
      }
      if (accounts.length > 0) payload.sikaduAccounts = accounts;

      const hadirRows = byName.get('kehadiran');
      if (hadirRows && hadirRows.length > 1) {
        payload.attendanceLogs = hadirRows
          .slice(1)
          .map((row) => {
            const attendanceDate =
              normalizeSheetDate(cellStr(row[0])) || cellStr(row[0]);
            const className = cellStr(row[1]);
            const nisn = cellStr(row[2]).replace(/^'+/, '');
            const code = cellStr(row[3]).toUpperCase();
            const statusMasukFallback =
              code === 'S'
                ? 'SAKIT'
                : code === 'I'
                  ? 'IZIN'
                  : code === 'A'
                    ? 'ALFA'
                    : 'HADIR MASUK';
            const statusPulangFallback =
              code === 'S'
                ? 'SAKIT'
                : code === 'I'
                  ? 'IZIN'
                  : code === 'A'
                    ? 'ALFA'
                    : 'BELUM PULANG';
            const stuInfo = studentNameMap.get(nisn.toLowerCase());
            return {
              attendanceDate,
              nisn,
              studentName: stuInfo?.name || nisn,
              className: className || stuInfo?.className || '',
              jamMasuk: cellStr(row[5]) || '-',
              statusMasuk: cellStr(row[6]) || statusMasukFallback,
              jamPulang: cellStr(row[7]) || '-',
              statusPulang: cellStr(row[8]) || statusPulangFallback,
              metode: cellStr(row[9]) || 'Web Kelas (Code.gs)',
              statusWa: cellStr(row[10]) || '-',
              keterangan: cellStr(row[4]),
            };
          })
          .filter((l) => l.attendanceDate && l.nisn);
      }

      const noteRows = byName.get('catatan_guru');
      if (noteRows && noteRows.length > 1) {
        payload.teacherNotes = noteRows
          .slice(1)
          .map((row) => ({
            noteDate: normalizeSheetDate(cellStr(row[0])) || cellStr(row[0]),
            subject: cellStr(row[1]) || 'Umum',
            className: cellStr(row[2]),
            nisn: cellStr(row[3]).replace(/^'+/, ''),
            noteText: cellStr(row[4]),
            teacherNip: cellStr(row[5]).replace(/^'+/, ''),
          }))
          .filter((n) => n.noteDate && n.nisn && n.noteText);
      }

      return {
        fileName: file.name,
        format: 'xlsx',
        payload,
      };
    }

    const studentsData = byName.get('data siswa');
    if (studentsData && studentsData.length >= 1) {
      const h = studentsData[0].map(normalizeHeader);
      const iNisn = findColumnIndex(h, ['nisn']);
      const iName = findColumnIndex(h, ['nama siswa', 'nama']);
      const iClass = findColumnIndex(h, ['kelas']);
      const iPhone = findColumnIndex(h, ['no wa orang tua', 'no wa', 'no hp']);
      const iBarcode = findColumnIndex(h, ['kode barcode', 'barcode']);
      if (iNisn >= 0 && iName >= 0) {
        payload.students = studentsData
          .slice(1)
          .map((row) => ({
            nisn: cellStr(row[iNisn]),
            name: cellStr(row[iName]),
            className: iClass >= 0 ? cellStr(row[iClass]) : '',
            phone: iPhone >= 0 ? cellStr(row[iPhone]) : '',
            barcode: iBarcode >= 0 ? cellStr(row[iBarcode]) : '',
          }))
          .filter((s) => s.nisn && s.name);
      }
    }

    const scheduleData = byName.get('jadwal jam');
    if (scheduleData && scheduleData.length >= 1) {
      const h = scheduleData[0].map(normalizeHeader);
      const iCode = findColumnIndex(h, ['kode hari', 'day of week']);
      const iDay = findColumnIndex(h, ['hari']);
      const iMasuk = findColumnIndex(h, ['jam masuk', 'masuk']);
      const iPulang = findColumnIndex(h, ['jam pulang', 'pulang']);
      if (iCode >= 0 && iMasuk >= 0 && iPulang >= 0) {
        payload.schedules = scheduleData
          .slice(1)
          .map((row) => ({
            dayOfWeek: Number(cellStr(row[iCode])),
            day: iDay >= 0 ? cellStr(row[iDay]) : '',
            masuk: cellStr(row[iMasuk]),
            pulang: cellStr(row[iPulang]),
          }))
          .filter(
            (s) => Number.isInteger(s.dayOfWeek) && s.dayOfWeek >= 1 && s.dayOfWeek <= 6 && s.masuk && s.pulang,
          );
      }
    }

    const attData = byName.get('riwayat presensi');
    if (attData && attData.length >= 1) {
      const h = attData[0].map(normalizeHeader);
      const iDate = findColumnIndex(h, ['tanggal']);
      const iNisn = findColumnIndex(h, ['nisn']);
      const iName = findColumnIndex(h, ['nama siswa', 'nama']);
      const iClass = findColumnIndex(h, ['kelas']);
      const iJm = findColumnIndex(h, ['jam masuk']);
      const iSm = findColumnIndex(h, ['status masuk']);
      const iJp = findColumnIndex(h, ['jam pulang']);
      const iSp = findColumnIndex(h, ['status pulang']);
      const iMetode = findColumnIndex(h, ['metode']);
      const iWa = findColumnIndex(h, ['status wa']);
      const iKet = findColumnIndex(h, ['keterangan']);
      if (iDate >= 0 && iNisn >= 0) {
        payload.attendanceLogs = attData
          .slice(1)
          .map((row) => ({
            attendanceDate: normalizeSheetDate(cellStr(row[iDate])) || cellStr(row[iDate]),
            nisn: cellStr(row[iNisn]).replace(/^'+/, ''),
            studentName: iName >= 0 ? cellStr(row[iName]) : '',
            className: iClass >= 0 ? cellStr(row[iClass]) : '',
            jamMasuk: iJm >= 0 ? cellStr(row[iJm]) || '-' : '-',
            statusMasuk: iSm >= 0 ? cellStr(row[iSm]) || 'HADIR MASUK' : 'HADIR MASUK',
            jamPulang: iJp >= 0 ? cellStr(row[iJp]) || '-' : '-',
            statusPulang: iSp >= 0 ? cellStr(row[iSp]) || 'BELUM PULANG' : 'BELUM PULANG',
            metode: iMetode >= 0 ? cellStr(row[iMetode]) || 'Restore Backup' : 'Restore Backup',
            statusWa: iWa >= 0 ? cellStr(row[iWa]) || '-' : '-',
            keterangan: iKet >= 0 ? cellStr(row[iKet]) : '',
          }))
          .filter((l) => l.attendanceDate && l.nisn);
      }
    }

    const rawAccTab = byName.get('akun sikadu');
    const rawUsersTab = byName.get('semua user & aktivitas');
    const accData =
      rawAccTab && rawAccTab.length > 1
        ? rawAccTab
        : rawUsersTab && rawUsersTab.length > 1
          ? rawUsersTab
          : undefined;
    if (accData && accData.length > 1) {
      const h = accData[0].map(normalizeHeader);
      const iRole = findColumnIndex(h, ['role']);
      const iUser = findColumnIndex(h, ['username / nip / nisn', 'username']);
      const iName = findColumnIndex(h, ['nama lengkap', 'nama']);
      const iClass = findColumnIndex(h, ['kelas']);
      const iMapel = findColumnIndex(h, ['mata pelajaran', 'mapel']);
      const iSource = findColumnIndex(h, ['sumber data']);
      if (iRole >= 0 && iUser >= 0 && iName >= 0) {
        payload.sikaduAccounts = accData
          .slice(1)
          .map((row) => {
            const source = iSource >= 0 ? cellStr(row[iSource]) : 'SIKADU';
            if (source && source.toLowerCase() === 'presensi') return null;
            const role = cellStr(row[iRole]) as SikaduRole;
            const username = cellStr(row[iUser]);
            const name = cellStr(row[iName]);
            if (!VALID_ROLES.includes(role) || !username || !name) return null;
            return {
              role,
              username,
              name,
              className: iClass >= 0 ? cellStr(row[iClass]) : '',
              subject: iMapel >= 0 ? cellStr(row[iMapel]) : '',
            };
          })
          .filter((a): a is NonNullable<typeof a> => a !== null);
      }
    }

    const notesData = byName.get('catatan guru');
    if (notesData && notesData.length >= 1) {
      const h = notesData[0].map(normalizeHeader);
      const iDate = findColumnIndex(h, ['tanggal']);
      const iClass = findColumnIndex(h, ['kelas']);
      const iNisn = findColumnIndex(h, ['nisn']);
      const iMapel = findColumnIndex(h, ['mata pelajaran', 'mapel']);
      const iNip = findColumnIndex(h, ['nip guru', 'nip']);
      const iNote = findColumnIndex(h, ['catatan']);
      if (iDate >= 0 && iNisn >= 0 && iNote >= 0) {
        payload.teacherNotes = notesData
          .slice(1)
          .map((row) => ({
            noteDate: normalizeSheetDate(cellStr(row[iDate])) || cellStr(row[iDate]),
            className: iClass >= 0 ? cellStr(row[iClass]) : '',
            nisn: cellStr(row[iNisn]).replace(/^'+/, ''),
            subject: iMapel >= 0 ? cellStr(row[iMapel]) || 'Umum' : 'Umum',
            teacherNip: iNip >= 0 ? cellStr(row[iNip]).replace(/^'+/, '') : '',
            noteText: cellStr(row[iNote]),
          }))
          .filter((n) => n.noteDate && n.nisn && n.noteText);
      }
    }

    const settingsData = byName.get('pengaturan sekolah');
    if (settingsData && settingsData.length > 1) {
      let hasPrincipalName = false;
      let hasPrincipalNip = false;
      let principalName = '';
      let principalNip = '';
      for (const row of settingsData.slice(1)) {
        const key = normalizeHeader(row[0]);
        const val = cellStr(row[1]);
        if (key === 'nama kepala sekolah') {
          hasPrincipalName = true;
          principalName = val === '-' ? '' : val;
        }
        if (key === 'nip kepala sekolah') {
          hasPrincipalNip = true;
          principalNip = val === '-' ? '' : val;
        }
      }
      if (hasPrincipalName || hasPrincipalNip) {
        payload.settings = {
          principalName: hasPrincipalName ? principalName : undefined,
          principalNip: hasPrincipalNip ? principalNip : undefined,
        };
      }
    }

    return {
      fileName: file.name,
      format: 'xlsx',
      payload,
    };
  }

  throw new Error('Format file tidak didukung. Gunakan file backup .json atau .xlsx.');
}

type ExportRoleFilter = 'ALL' | SikaduRole;

const ROLE_FILTER_OPTIONS: Array<{ value: ExportRoleFilter; label: string }> = [
  { value: 'ALL', label: 'Semua User (Backup Lengkap)' },
  { value: 'Admin', label: 'Role: Admin' },
  { value: 'Kepsek', label: 'Role: Kepsek' },
  { value: 'Wali', label: 'Role: Wali Kelas' },
  { value: 'Guru', label: 'Role: Guru' },
  { value: 'Siswa', label: 'Role: Siswa' },
];

function slugifyFilePart(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

function headerCell(text: string) {
  return {
    value: text,
    type: String,
    fontWeight: 'bold' as const,
  };
}

function textCell(value: string | number | null | undefined) {
  return {
    value: value === null || value === undefined ? '' : String(value),
    type: String,
  };
}

function getBackupDateSlug(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface AdminMasterTabAutoBackupProps {
  config: AutoBackupConfig;
  running: boolean;
  nextRunIso: string | null;
  onToggleEnabled: (enabled: boolean) => void;
  onUpdateConfig: (next: AutoBackupConfig) => void;
  onRunNow: () => void;
}

interface AdminMasterTabAutoCloudSyncProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  status: AutoCloudSyncStatus;
}

interface AdminMasterTabProps {
  token: string;
  onUnauthorized: () => void;
  onSikaduAdminUpdated?: () => void;
  onLogoChange?: (logoData: string | null) => void;
  showStandaloneLink?: boolean;
  mode?: 'all' | 'backup-only' | 'security-only';
  autoBackup?: AdminMasterTabAutoBackupProps;
  autoCloudSync?: AdminMasterTabAutoCloudSyncProps;
}

export function AdminMasterTab({
  token,
  onUnauthorized,
  onSikaduAdminUpdated,
  onLogoChange,
  showStandaloneLink = false,
  mode = 'all',
  autoBackup,
  autoCloudSync,
}: AdminMasterTabProps) {
  const [overview, setOverview] = useState<MasterAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Reset PIN Admin Presensi
  const [newPresensiPin, setNewPresensiPin] = useState('');
  const [showPresensiPin, setShowPresensiPin] = useState(false);
  const [savingPresensi, setSavingPresensi] = useState(false);
  const [presensiStatus, setPresensiStatus] = useState<{ text: string; isError: boolean } | null>(null);

  // Reset / Buat Admin SIKADU
  const [sikaduUsername, setSikaduUsername] = useState('');
  const [sikaduNama, setSikaduNama] = useState('');
  const [newSikaduPassword, setNewSikaduPassword] = useState('');
  const [showSikaduPassword, setShowSikaduPassword] = useState(false);
  const [savingSikadu, setSavingSikadu] = useState(false);
  const [sikaduStatus, setSikaduStatus] = useState<{ text: string; isError: boolean } | null>(null);

  // Download / Backup Semua Data
  const [exportingFormat, setExportingFormat] = useState<'xlsx' | 'xlsx-gas' | 'json' | null>(null);
  const [exportStatus, setExportStatus] = useState<{ text: string; isError: boolean } | null>(null);
  const [roleFilter, setRoleFilter] = useState<ExportRoleFilter>('ALL');
  const [selectedUserKey, setSelectedUserKey] = useState<string>('ALL');
  const [cachedSnapshot, setCachedSnapshot] = useState<MasterDataExportPayload | null>(null);
  const [loadingUsers, setLoadingUsers] = useState(false);

  // Interactive Excel Preview
  const [showExcelPreview, setShowExcelPreview] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewFormat, setPreviewFormat] = useState<SheetFormatMode>('gas');
  const [previewActiveTab, setPreviewActiveTab] = useState<string>('Kehadiran');

  // Upload / Restore Semua Data
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [importMode, setImportMode] = useState<MasterImportMode>('replace');
  const [parsingImport, setParsingImport] = useState(false);
  const [importingData, setImportingData] = useState(false);
  const [parsedImport, setParsedImport] = useState<{
    fileName: string;
    format: 'json' | 'xlsx';
    payload: Omit<MasterImportPayload, 'mode'>;
  } | null>(null);
  const [importStatus, setImportStatus] = useState<{ text: string; isError: boolean } | null>(null);

  const loadOverview = useCallback(async () => {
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
        if (res.sikadu.admins.length > 0) {
          setSikaduUsername((prev) => prev || res.sikadu.admins[0].username);
          setSikaduNama((prev) => prev || res.sikadu.admins[0].nama);
        }
      } else {
        setErrorMsg(res.message || 'Gagal memuat informasi Admin Utama.');
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const onCloudSynced = () => {
      setCachedSnapshot(null);
      void loadOverview();
      onSikaduAdminUpdated?.();
    };
    window.addEventListener(AUTO_CLOUD_SYNC_EVENT, onCloudSynced);
    return () => {
      window.removeEventListener(AUTO_CLOUD_SYNC_EVENT, onCloudSynced);
    };
  }, [loadOverview, onSikaduAdminUpdated]);

  const handleResetPresensiPin = async (e: FormEvent) => {
    e.preventDefault();
    setPresensiStatus(null);
    const clean = newPresensiPin.trim();
    if (clean.length < 4) {
      setPresensiStatus({ text: 'PIN Admin Presensi baru minimal 4 karakter.', isError: true });
      return;
    }
    setSavingPresensi(true);
    try {
      const res = await api.resetPresensiAdminPin(token, clean);
      if (res.success) {
        setNewPresensiPin('');
        setPresensiStatus({ text: res.message, isError: false });
        await loadOverview();
      } else {
        setPresensiStatus({ text: res.message || 'Gagal memperbarui PIN.', isError: true });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setPresensiStatus({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setSavingPresensi(false);
    }
  };

  const handleResetSikaduAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setSikaduStatus(null);
    const cleanUser = sikaduUsername.trim();
    const cleanPass = newSikaduPassword.trim();
    if (cleanUser.length < 3) {
      setSikaduStatus({ text: 'Username Admin SIKADU minimal 3 karakter.', isError: true });
      return;
    }
    if (cleanPass.length < 4) {
      setSikaduStatus({ text: 'Password Admin SIKADU baru minimal 4 karakter.', isError: true });
      return;
    }
    setSavingSikadu(true);
    try {
      const res = await api.resetSikaduAdminPassword(token, {
        username: cleanUser,
        nama: sikaduNama.trim() || undefined,
        newPassword: cleanPass,
      });
      if (res.success) {
        setNewSikaduPassword('');
        setSikaduStatus({ text: res.message, isError: false });
        await loadOverview();
        onSikaduAdminUpdated?.();
      } else {
        setSikaduStatus({ text: res.message || 'Gagal memperbarui password Admin SIKADU.', isError: true });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setSikaduStatus({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setSavingSikadu(false);
    }
  };

  const fetchExportPayload = async (): Promise<MasterDataExportPayload | null> => {
    const res = await api.exportMasterData(token);
    if (!res.success) {
      setExportStatus({
        text: res.message || 'Gagal mengambil data backup dari server.',
        isError: true,
      });
      return null;
    }
    const payload: MasterDataExportPayload = {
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
    setCachedSnapshot(payload);
    return payload;
  };

  const handleLoadUserList = async () => {
    setExportStatus(null);
    setLoadingUsers(true);
    try {
      await fetchExportPayload();
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setExportStatus({
        text: 'Gagal memuat daftar user untuk filter unduhan.',
        isError: true,
      });
    } finally {
      setLoadingUsers(false);
    }
  };

  const filterPayloadBySelection = (
    payload: MasterDataExportPayload,
  ): {
    filtered: MasterDataExportPayload;
    scopeLabel: string;
    fileSuffix: string;
    selectedUser: MasterExportUserSummary | null;
  } => {
    if (roleFilter === 'ALL') {
      return {
        filtered: payload,
        scopeLabel: 'Semua User (Backup Lengkap)',
        fileSuffix: 'Semua_User',
        selectedUser: null,
      };
    }

    const usersInRole = payload.userSummaries.filter((u) => u.role === roleFilter);
    const chosenUser =
      selectedUserKey === 'ALL'
        ? null
        : usersInRole.find((u) => `${u.role}:${u.username}` === selectedUserKey) ?? null;

    if (chosenUser) {
      const userLower = chosenUser.username.toLowerCase();
      const classLower = chosenUser.className.trim().toLowerCase();
      const role = chosenUser.role;

      let students = payload.students;
      let attendanceLogs = payload.attendanceLogs;
      let teacherNotes = payload.teacherNotes;
      let sikaduAccounts = payload.sikaduAccounts;

      if (role === 'Siswa') {
        students = payload.students.filter((s) => s.nisn.toLowerCase() === userLower);
        attendanceLogs = payload.attendanceLogs.filter((l) => l.nisn.toLowerCase() === userLower);
        teacherNotes = payload.teacherNotes.filter((n) => n.nisn.toLowerCase() === userLower);
        sikaduAccounts = payload.sikaduAccounts.filter(
          (a) => a.role === 'Siswa' && a.username.toLowerCase() === userLower,
        );
      } else if (role === 'Guru') {
        students = [];
        attendanceLogs = [];
        teacherNotes = payload.teacherNotes.filter(
          (n) => n.teacherNip.toLowerCase() === userLower,
        );
        sikaduAccounts = payload.sikaduAccounts.filter(
          (a) => a.role === 'Guru' && a.username.toLowerCase() === userLower,
        );
      } else if (role === 'Wali') {
        students = classLower
          ? payload.students.filter((s) => s.className.trim().toLowerCase() === classLower)
          : [];
        attendanceLogs = classLower
          ? payload.attendanceLogs.filter((l) => l.className.trim().toLowerCase() === classLower)
          : [];
        teacherNotes = classLower
          ? payload.teacherNotes.filter((n) => n.className.trim().toLowerCase() === classLower)
          : [];
        sikaduAccounts = payload.sikaduAccounts.filter(
          (a) => a.role === 'Wali' && a.username.toLowerCase() === userLower,
        );
      } else if (role === 'Kepsek') {
        sikaduAccounts = payload.sikaduAccounts.filter(
          (a) => a.role === 'Kepsek' && a.username.toLowerCase() === userLower,
        );
      }

      const safeName = slugifyFilePart(`${role}_${chosenUser.username}_${chosenUser.name}`);
      return {
        filtered: {
          ...payload,
          students,
          attendanceLogs,
          teacherNotes,
          sikaduAccounts,
          userSummaries: [chosenUser],
        },
        scopeLabel: `${role}: ${chosenUser.name} (${chosenUser.username})`,
        fileSuffix: safeName || role,
        selectedUser: chosenUser,
      };
    }

    // Filter by role (all users in that role)
    const userSet = new Set(usersInRole.map((u) => u.username.toLowerCase()));
    const classSet = new Set(
      usersInRole.map((u) => u.className.trim().toLowerCase()).filter(Boolean),
    );

    let students = payload.students;
    let attendanceLogs = payload.attendanceLogs;
    let teacherNotes = payload.teacherNotes;
    const sikaduAccounts = payload.sikaduAccounts.filter((a) => a.role === roleFilter);

    if (roleFilter === 'Siswa') {
      students = payload.students.filter((s) => userSet.has(s.nisn.toLowerCase()));
      attendanceLogs = payload.attendanceLogs.filter((l) => userSet.has(l.nisn.toLowerCase()));
      teacherNotes = payload.teacherNotes.filter((n) => userSet.has(n.nisn.toLowerCase()));
    } else if (roleFilter === 'Guru') {
      students = [];
      attendanceLogs = [];
      teacherNotes = payload.teacherNotes.filter((n) =>
        userSet.has(n.teacherNip.toLowerCase()),
      );
    } else if (roleFilter === 'Wali') {
      students = payload.students.filter((s) =>
        classSet.has(s.className.trim().toLowerCase()),
      );
      attendanceLogs = payload.attendanceLogs.filter((l) =>
        classSet.has(l.className.trim().toLowerCase()),
      );
      teacherNotes = payload.teacherNotes.filter((n) =>
        classSet.has(n.className.trim().toLowerCase()),
      );
    }

    return {
      filtered: {
        ...payload,
        students,
        attendanceLogs,
        teacherNotes,
        sikaduAccounts,
        userSummaries: usersInRole,
      },
      scopeLabel: `Semua User Role ${roleFilter}`,
      fileSuffix: `Role_${roleFilter}`,
      selectedUser: null,
    };
  };

  const handleDownloadExcel = async () => {
    setExportStatus(null);
    setExportingFormat('xlsx');
    try {
      const rawPayload = await fetchExportPayload();
      if (!rawPayload) return;

      const { filtered: payload, scopeLabel, fileSuffix } =
        filterPayloadBySelection(rawPayload);

      const dateSlug = getBackupDateSlug();
      const filename = `Backup_Data_${fileSuffix}_SMPN1_Ngawen_${dateSlug}.xlsx`;

      const usersSheet = [
        [
          headerCell('Role'),
          headerCell('Username / NIP / NISN'),
          headerCell('Nama Lengkap'),
          headerCell('Kelas'),
          headerCell('Mata Pelajaran'),
          headerCell('No WA'),
          headerCell('Sumber Data'),
          headerCell('Status Password'),
          headerCell('Total Log Presensi'),
          headerCell('Total Catatan Guru'),
          headerCell('Input Manual Wali'),
          headerCell('Edit Admin'),
          headerCell('Keterangan'),
        ],
        ...payload.userSummaries.map((u) => [
          textCell(u.role),
          textCell(u.username),
          textCell(u.name),
          textCell(u.className),
          textCell(u.subject),
          textCell(u.phone),
          textCell(u.source),
          textCell(u.hasPassword ? 'Aktif (Terenkripsi)' : 'Belum Diatur'),
          textCell(u.totalAttendanceLogs),
          textCell(u.totalTeacherNotes),
          textCell(u.totalManualInputWali),
          textCell(u.totalEditedByAdmin),
          textCell(u.note),
        ]),
      ];

      const studentsSheet = [
        [
          headerCell('ID'),
          headerCell('NISN'),
          headerCell('Nama Siswa'),
          headerCell('Kelas'),
          headerCell('No WA Orang Tua'),
          headerCell('Kode Barcode'),
        ],
        ...payload.students.map((s) => [
          textCell(s.id),
          textCell(s.nisn),
          textCell(s.name),
          textCell(s.className),
          textCell(s.phone),
          textCell(s.barcode),
        ]),
      ];

      const attendanceSheet = [
        [
          headerCell('ID'),
          headerCell('Tanggal'),
          headerCell('NISN'),
          headerCell('Nama Siswa'),
          headerCell('Kelas'),
          headerCell('Jam Masuk'),
          headerCell('Status Masuk'),
          headerCell('Jam Pulang'),
          headerCell('Status Pulang'),
          headerCell('Metode'),
          headerCell('Status WA'),
          headerCell('Keterangan'),
        ],
        ...payload.attendanceLogs.map((l) => [
          textCell(l.id),
          textCell(l.attendanceDate),
          textCell(l.nisn),
          textCell(l.studentName),
          textCell(l.className),
          textCell(l.jamMasuk),
          textCell(l.statusMasuk),
          textCell(l.jamPulang),
          textCell(l.statusPulang),
          textCell(l.metode),
          textCell(l.statusWa),
          textCell(l.keterangan),
        ]),
      ];

      const scheduleSheet = [
        [
          headerCell('Kode Hari'),
          headerCell('Hari'),
          headerCell('Jam Masuk'),
          headerCell('Jam Pulang'),
        ],
        ...payload.schedules.map((s) => [
          textCell(s.dayOfWeek),
          textCell(s.day),
          textCell(s.masuk),
          textCell(s.pulang),
        ]),
      ];

      const accountsSheet = [
        [
          headerCell('Role'),
          headerCell('Username / NIP / NISN'),
          headerCell('Nama Lengkap'),
          headerCell('Kelas'),
          headerCell('Mata Pelajaran'),
          headerCell('Status Password'),
        ],
        ...payload.sikaduAccounts.map((a) => [
          textCell(a.role),
          textCell(a.username),
          textCell(a.name),
          textCell(a.className),
          textCell(a.subject),
          textCell(a.hasPassword ? 'Aktif (Terenkripsi)' : 'Belum Diatur'),
        ]),
      ];

      const notesSheet = [
        [
          headerCell('ID'),
          headerCell('Tanggal'),
          headerCell('Kelas'),
          headerCell('NISN'),
          headerCell('Nama Siswa'),
          headerCell('Mata Pelajaran'),
          headerCell('NIP Guru'),
          headerCell('Nama Guru'),
          headerCell('Catatan'),
        ],
        ...payload.teacherNotes.map((n) => [
          textCell(n.id),
          textCell(n.noteDate),
          textCell(n.className),
          textCell(n.nisn),
          textCell(n.studentName),
          textCell(n.subject),
          textCell(n.teacherNip),
          textCell(n.teacherName),
          textCell(n.noteText),
        ]),
      ];

      const byRole = rawPayload.counts.usersByRole;
      const settingsSheet = [
        [headerCell('Pengaturan / Ringkasan'), headerCell('Nilai')],
        [textCell('Aplikasi'), textCell(payload.appName)],
        [textCell('Cakupan Export'), textCell(scopeLabel)],
        [textCell('Waktu Export (UTC)'), textCell(payload.exportedAt)],
        [textCell('Total User Terdaftar (Semua Role)'), textCell(rawPayload.counts.totalAllUsers ?? payload.userSummaries.length)],
        [textCell('Jumlah User Admin'), textCell(byRole?.Admin ?? 0)],
        [textCell('Jumlah User Kepsek'), textCell(byRole?.Kepsek ?? 0)],
        [textCell('Jumlah User Wali Kelas'), textCell(byRole?.Wali ?? 0)],
        [textCell('Jumlah User Guru'), textCell(byRole?.Guru ?? 0)],
        [textCell('Jumlah User Siswa'), textCell(byRole?.Siswa ?? 0)],
        [textCell('Nama Kepala Sekolah'), textCell(payload.settings.principalName || '-')],
        [textCell('NIP Kepala Sekolah'), textCell(payload.settings.principalNip || '-')],
        [textCell('Logo Sekolah Terupload'), textCell(payload.settings.hasSchoolLogo ? 'Ya (tersedia pada backup JSON)' : 'Tidak')],
        [textCell('PIN Admin Presensi'), textCell(payload.settings.hasAdminPin ? 'Aktif (Terenkripsi)' : 'Belum Diatur')],
        [textCell('Token Fonnte WA'), textCell(payload.settings.hasFonnteToken ? 'Tersimpan (Disembunyikan)' : 'Belum Diatur')],
      ];

      await writeXlsxFile([
        {
          sheet: 'Semua User & Aktivitas',
          data: usersSheet,
          columns: [
            { width: 10 },
            { width: 20 },
            { width: 28 },
            { width: 10 },
            { width: 20 },
            { width: 18 },
            { width: 12 },
            { width: 20 },
            { width: 16 },
            { width: 16 },
            { width: 16 },
            { width: 12 },
            { width: 34 },
          ],
        },
        {
          sheet: 'Data Siswa',
          data: studentsSheet,
          columns: [{ width: 8 }, { width: 16 }, { width: 32 }, { width: 10 }, { width: 20 }, { width: 20 }],
        },
        {
          sheet: 'Riwayat Presensi',
          data: attendanceSheet,
          columns: [
            { width: 8 },
            { width: 14 },
            { width: 16 },
            { width: 30 },
            { width: 10 },
            { width: 12 },
            { width: 18 },
            { width: 12 },
            { width: 16 },
            { width: 20 },
            { width: 24 },
            { width: 28 },
          ],
        },
        {
          sheet: 'Jadwal Jam',
          data: scheduleSheet,
          columns: [{ width: 12 }, { width: 14 }, { width: 14 }, { width: 14 }],
        },
        {
          sheet: 'Akun SIKADU',
          data: accountsSheet,
          columns: [{ width: 12 }, { width: 22 }, { width: 30 }, { width: 12 }, { width: 22 }, { width: 20 }],
        },
        {
          sheet: 'Catatan Guru',
          data: notesSheet,
          columns: [
            { width: 8 },
            { width: 14 },
            { width: 10 },
            { width: 16 },
            { width: 28 },
            { width: 20 },
            { width: 20 },
            { width: 26 },
            { width: 45 },
          ],
        },
        {
          sheet: 'Pengaturan Sekolah',
          data: settingsSheet,
          columns: [{ width: 30 }, { width: 52 }],
        },
      ]).toFile(filename);

      setExportStatus({
        text: `File Excel berhasil diunduh (${filename}) — Cakupan: ${scopeLabel}.`,
        isError: false,
      });
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setExportStatus({
        text: 'Gagal membuat file backup Excel.',
        isError: true,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleDownloadGasExcel = async () => {
    setExportStatus(null);
    setExportingFormat('xlsx-gas');
    try {
      const rawPayload = await fetchExportPayload();
      if (!rawPayload) return;

      const { filtered: payload, scopeLabel, fileSuffix } =
        filterPayloadBySelection(rawPayload);

      const dateSlug = getBackupDateSlug();
      const filename = `Web_Kelas_CodeGS_${fileSuffix}_SMPN1_Ngawen_${dateSlug}.xlsx`;
      const built = buildGasSheetsData(payload, new Map(), 'replace');

      const widthByHeader = (header: string): number => {
        const h = header.toLowerCase();
        if (h.includes('catatan') || h.includes('keterangan')) return 38;
        if (h.includes('nama') || h.includes('status wa')) return 28;
        if (h.includes('nisn') || h.includes('nip') || h.includes('username')) return 22;
        if (h.includes('barcode') || h.includes('no wa') || h.includes('metode')) return 20;
        if (h.includes('status') || h.includes('mapel')) return 18;
        if (h.includes('tanggal') || h.includes('jam')) return 14;
        return 12;
      };

      await writeXlsxFile(
        built.tabs.map((tab) => {
          const headers = tab.rows[0] ?? [];
          return {
            sheet: tab.title,
            data: tab.rows.map((row, rowIdx) =>
              row.map((val) =>
                rowIdx === 0 ? headerCell(val) : textCell(val),
              ),
            ),
            columns: headers.map((hdr) => ({ width: widthByHeader(hdr) })),
          };
        }),
      ).toFile(filename);

      setExportStatus({
        text: `File Excel Web Kelas (Code.gs) berhasil diunduh (${filename}) — Cakupan: ${scopeLabel}. Kolom Password sengaja dikosongkan demi keamanan.`,
        isError: false,
      });
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setExportStatus({
        text: 'Gagal membuat file Excel Web Kelas (Code.gs).',
        isError: true,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleToggleExcelPreview = async () => {
    if (showExcelPreview) {
      setShowExcelPreview(false);
      return;
    }
    setShowExcelPreview(true);
    setLoadingPreview(true);
    setExportStatus(null);
    try {
      await fetchExportPayload();
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setExportStatus({
        text: 'Gagal memuat data untuk pratinjau Excel.',
        isError: true,
      });
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDownloadJson = async () => {
    setExportStatus(null);
    setExportingFormat('json');
    try {
      const rawPayload = await fetchExportPayload();
      if (!rawPayload) return;

      const { filtered: payload, scopeLabel, fileSuffix } =
        filterPayloadBySelection(rawPayload);

      const dateSlug = getBackupDateSlug();
      const filename = `Backup_Data_${fileSuffix}_SMPN1_Ngawen_${dateSlug}.json`;
      const exportBody = {
        scope: scopeLabel,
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

      setExportStatus({
        text: `File backup JSON berhasil diunduh (${filename}) — Cakupan: ${scopeLabel}.`,
        isError: false,
      });
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setExportStatus({
        text: 'Gagal mengunduh file backup JSON.',
        isError: true,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const roleUsers =
    roleFilter === 'ALL'
      ? []
      : (cachedSnapshot?.userSummaries ?? []).filter((u) => u.role === roleFilter);

  const totalAllUsersCount =
    overview?.counts?.totalAllUsers ?? overview?.counts?.sikaduAccounts ?? 0;

  return (
    <div className="space-y-5 no-print">
      {mode !== 'backup-only' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-100">Admin Utama</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Pantau status akun dan reset kredensial Admin Presensi maupun Admin SIKADU dari satu tempat.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {showStandaloneLink && (
              <a
                href={getPageHref('admin-utama')}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <span>Buka Dasbor Admin Utama</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </div>
        </div>

        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Demi keamanan, <strong>PIN dan password lama yang sudah tersimpan tidak bisa ditampilkan kembali</strong> karena dienkripsi satu arah di server. Anda dapat melihat status keaktifannya di bawah ini, menampilkan password baru yang sedang diketik dengan ikon mata, dan meresetnya kapan saja.
          </p>
        </div>

        {errorMsg && (
          <div className="bg-rose-950/60 border border-rose-800 text-rose-200 text-xs px-4 py-2.5 rounded-xl">
            {errorMsg}
          </div>
        )}

        {loading && !overview ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
            <span>Memuat status Admin Utama...</span>
          </div>
        ) : overview ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Card: Admin Presensi */}
            <section className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-400" />
                  <h4 className="text-sm font-bold text-slate-100">Admin Presensi</h4>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                    overview.presensi.hasPin
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {overview.presensi.hasPin ? 'PIN Aktif' : 'Belum Diatur'}
                </span>
              </div>

              <div className="text-xs text-slate-400 space-y-1 bg-slate-900 border border-slate-800 rounded-lg p-3">
                <div className="flex justify-between gap-2">
                  <span>Sumber Pengelolaan:</span>
                  <span className="font-semibold text-slate-200">
                    {overview.presensi.envManaged ? 'Variabel Server (ADMIN_PIN)' : 'Database / Lokal'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>PIN Tersimpan:</span>
                  <span className="font-mono text-slate-400">•••••••• (terenkripsi)</span>
                </div>
              </div>

              <form onSubmit={handleResetPresensiPin} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    PIN Admin Presensi Baru
                  </label>
                  <div className="relative">
                    <input
                      type={showPresensiPin ? 'text' : 'password'}
                      disabled={overview.presensi.envManaged}
                      value={newPresensiPin}
                      onChange={(e) => setNewPresensiPin(e.target.value)}
                      placeholder={
                        overview.presensi.envManaged
                          ? 'Dikelola via environment server'
                          : 'Minimal 4 karakter'
                      }
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-3.5 pr-10 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500 disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={overview.presensi.envManaged}
                      onClick={() => setShowPresensiPin((p) => !p)}
                      aria-label={showPresensiPin ? 'Sembunyikan PIN baru' : 'Lihat PIN baru'}
                      title={showPresensiPin ? 'Sembunyikan PIN' : 'Lihat PIN'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer disabled:opacity-40"
                    >
                      {showPresensiPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {presensiStatus && (
                  <div
                    className={`text-xs flex items-center gap-1.5 ${
                      presensiStatus.isError ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {!presensiStatus.isError && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                    <span>{presensiStatus.text}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={savingPresensi || overview.presensi.envManaged}
                  className="w-full py-2.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  {savingPresensi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                  <span>Reset / Simpan PIN Presensi</span>
                </button>
              </form>
            </section>

            {/* Card: Admin SIKADU */}
            <section className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-blue-400" />
                  <h4 className="text-sm font-bold text-slate-100">Admin SIKADU</h4>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                    overview.sikadu.envManaged || overview.sikadu.admins.length > 0
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {overview.sikadu.envManaged
                    ? 'Environment Server'
                    : `${overview.sikadu.admins.length} Akun`}
                </span>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {overview.sikadu.envManaged ? (
                  <div className="p-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-mono font-bold text-slate-100">
                        {overview.sikadu.envUsername}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Dikelola via SIKADU_ADMIN_USERNAME / PASSWORD
                      </div>
                    </div>
                    <span className="font-mono text-slate-400">••••••••</span>
                  </div>
                ) : overview.sikadu.admins.length === 0 ? (
                  <div className="p-3 text-slate-400">
                    Belum ada akun Admin SIKADU. Gunakan formulir di bawah untuk membuatnya.
                  </div>
                ) : (
                  overview.sikadu.admins.map((adm) => (
                    <div key={adm.username} className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-100 truncate">
                          {adm.username}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">{adm.nama}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-mono text-slate-500">
                          {adm.hasPassword ? '••••••••' : 'Kosong'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSikaduUsername(adm.username);
                            setSikaduNama(adm.nama);
                            setSikaduStatus(null);
                          }}
                          className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-blue-300 border border-slate-700 cursor-pointer"
                        >
                          Pilih
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={handleResetSikaduAdmin} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Username Admin SIKADU
                    </label>
                    <input
                      type="text"
                      disabled={overview.sikadu.envManaged}
                      value={sikaduUsername}
                      onChange={(e) => setSikaduUsername(e.target.value)}
                      placeholder="Contoh: admin"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Nama Lengkap (opsional)
                    </label>
                    <input
                      type="text"
                      disabled={overview.sikadu.envManaged}
                      value={sikaduNama}
                      onChange={(e) => setSikaduNama(e.target.value)}
                      placeholder="Administrator SIKADU"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Password Admin SIKADU Baru
                  </label>
                  <div className="relative">
                    <input
                      type={showSikaduPassword ? 'text' : 'password'}
                      disabled={overview.sikadu.envManaged}
                      value={newSikaduPassword}
                      onChange={(e) => setNewSikaduPassword(e.target.value)}
                      placeholder={
                        overview.sikadu.envManaged
                          ? 'Dikelola via environment server'
                          : 'Minimal 4 karakter'
                      }
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-3.5 pr-10 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={overview.sikadu.envManaged}
                      onClick={() => setShowSikaduPassword((p) => !p)}
                      aria-label={showSikaduPassword ? 'Sembunyikan password baru' : 'Lihat password baru'}
                      title={showSikaduPassword ? 'Sembunyikan password' : 'Lihat password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer disabled:opacity-40"
                    >
                      {showSikaduPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {sikaduStatus && (
                  <div
                    className={`text-xs flex items-center gap-1.5 ${
                      sikaduStatus.isError ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {!sikaduStatus.isError && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                    <span>{sikaduStatus.text}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={savingSikadu || overview.sikadu.envManaged}
                  className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  {savingSikadu ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                  <span>Buat / Reset Password Admin SIKADU</span>
                </button>
              </form>
            </section>
          </div>
        ) : null}
        </div>
      )}

      {mode !== 'security-only' && (
        <>
          {autoBackup && (
            <AutoBackupCard
              token={token}
              onUnauthorized={onUnauthorized}
              config={autoBackup.config}
              running={autoBackup.running}
              nextRunIso={autoBackup.nextRunIso}
              onToggleEnabled={autoBackup.onToggleEnabled}
              onUpdateConfig={autoBackup.onUpdateConfig}
              onRunNow={autoBackup.onRunNow}
            />
          )}

          {/* Card: Download / Backup Semua Data dari Semua User */}
          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <Database className="w-5 h-5 text-emerald-400 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                Download Semua Data dari Semua User (Backup Lengkap)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Unduh seluruh data yang pernah diunggah atau diinput oleh semua user (Admin, Kepsek, Wali Kelas, Guru, dan Siswa) di Presensi maupun SIKADU, tanpa password hash, PIN, atau token rahasia.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
        </div>

        {overview?.counts && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-center">
                <div className="text-lg font-extrabold text-cyan-400 tabular-nums">
                  {totalAllUsersCount}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Total Semua User</div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-center">
                <div className="text-lg font-extrabold text-amber-400 tabular-nums">
                  {overview.counts.students}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Data Siswa</div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-center">
                <div className="text-lg font-extrabold text-emerald-400 tabular-nums">
                  {overview.counts.attendanceLogs}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Log Presensi</div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-center">
                <div className="text-lg font-extrabold text-sky-400 tabular-nums">
                  {overview.counts.schedules}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Jadwal Jam</div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-center">
                <div className="text-lg font-extrabold text-violet-400 tabular-nums">
                  {overview.counts.teacherNotes}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Catatan Guru</div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-center">
                <div className="text-lg font-extrabold text-slate-200">
                  {overview.counts.hasSchoolLogo ? 'Ada' : 'Kosong'}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Logo Sekolah</div>
              </div>
            </div>

            {overview.counts.usersByRole && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 bg-slate-950/70 border border-slate-800/80 rounded-xl px-3.5 py-2 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-300">
                  <Users className="w-3.5 h-3.5 text-cyan-400" />
                  Rincian User:
                </span>
                <span>
                  Admin: <strong className="text-slate-100 tabular-nums">{overview.counts.usersByRole.Admin}</strong>
                </span>
                <span>
                  Kepsek: <strong className="text-slate-100 tabular-nums">{overview.counts.usersByRole.Kepsek}</strong>
                </span>
                <span>
                  Wali Kelas: <strong className="text-slate-100 tabular-nums">{overview.counts.usersByRole.Wali}</strong>
                </span>
                <span>
                  Guru: <strong className="text-slate-100 tabular-nums">{overview.counts.usersByRole.Guru}</strong>
                </span>
                <span>
                  Siswa: <strong className="text-slate-100 tabular-nums">{overview.counts.usersByRole.Siswa}</strong>
                </span>
              </div>
            )}
          </div>
        )}

        {/* Filter Role / User */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-950 border border-slate-800 rounded-xl p-3.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">
              Cakupan Role / Data
            </label>
            <select
              value={roleFilter}
              onChange={(e) => {
                const next = e.target.value as ExportRoleFilter;
                setRoleFilter(next);
                setSelectedUserKey('ALL');
                if (next !== 'ALL' && !cachedSnapshot && !loadingUsers) {
                  void handleLoadUserList();
                }
              }}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
            >
              {ROLE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">
              Pilih User Spesifik {loadingUsers ? '(memuat daftar...)' : '(opsional)'}
            </label>
            <select
              disabled={roleFilter === 'ALL' || loadingUsers}
              value={selectedUserKey}
              onChange={(e) => setSelectedUserKey(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
            >
              <option value="ALL">
                {roleFilter === 'ALL'
                  ? 'Semua user dari seluruh role'
                  : `Semua user pada role ${roleFilter} (${roleUsers.length})`}
              </option>
              {roleUsers.map((u) => (
                <option key={`${u.role}:${u.username}`} value={`${u.role}:${u.username}`}>
                  {u.name} ({u.username}){u.className ? ` · ${u.className}` : u.subject ? ` · ${u.subject}` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleDownloadGasExcel()}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
          >
            {exportingFormat === 'xlsx-gas' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4" />
            )}
            <span>Download Excel Web Kelas / Code.gs (.xlsx)</span>
          </button>

          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleDownloadExcel()}
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-700 text-slate-100 text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
          >
            {exportingFormat === 'xlsx' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            )}
            <span>
              {roleFilter === 'ALL'
                ? 'Download Excel Backup Lengkap (.xlsx)'
                : 'Download Excel Backup Filter (.xlsx)'}
            </span>
          </button>

          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleDownloadJson()}
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-700 text-slate-100 text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
          >
            {exportingFormat === 'json' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileJson className="w-4 h-4 text-amber-400" />
            )}
            <span>
              {roleFilter === 'ALL'
                ? 'Download Backup JSON (.json)'
                : 'Download JSON Sesuai Filter (.json)'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleToggleExcelPreview()}
            className={`px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              showExcelPreview
                ? 'bg-sky-600/20 border-sky-500/60 text-sky-200 hover:bg-sky-600/30'
                : 'bg-sky-600 hover:bg-sky-500 border-sky-500 text-white'
            }`}
          >
            {loadingPreview ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Eye className="w-4 h-4" />
            )}
            <span>
              {showExcelPreview ? 'Tutup Pratinjau Excel' : 'Tampilkan Isi File Excel'}
            </span>
          </button>
        </div>

        <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>
            Format <strong>Web Kelas / Code.gs</strong> berisi 7 sheet (Admin, Kepsek, Siswa, Guru, Wali, Kehadiran, Catatan_Guru) · Format <strong>Backup Lengkap</strong> menyertakan Jadwal Jam &amp; Pengaturan · JSON menyertakan logo sekolah.
          </span>
        </p>

        {showExcelPreview && (() => {
          const previewData = cachedSnapshot
            ? filterPayloadBySelection(cachedSnapshot)
            : null;
          const previewTabs: SheetTabPayload[] = previewData
            ? previewFormat === 'gas'
              ? buildGasSheetsData(previewData.filtered, new Map(), 'replace').tabs
              : buildBackupSheetsData(
                  previewData.filtered,
                  previewData.scopeLabel,
                  cachedSnapshot?.counts,
                )
            : [];
          const activeTabObj =
            previewTabs.find((t) => t.title === previewActiveTab) ?? previewTabs[0];
          const headers = activeTabObj?.rows[0] ?? [];
          const dataRows = activeTabObj?.rows.slice(1) ?? [];
          const visibleRows = dataRows.slice(0, 100);

          return (
            <div className="bg-slate-950 border border-sky-500/40 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-sky-300">
                    Pratinjau File Excel (7 Sheet)
                  </span>
                  <select
                    value={previewFormat}
                    onChange={(e) => {
                      const next = e.target.value as SheetFormatMode;
                      setPreviewFormat(next);
                      setPreviewActiveTab(next === 'gas' ? 'Kehadiran' : 'Riwayat Presensi');
                    }}
                    className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-sky-500"
                  >
                    <option value="gas">Format Web Kelas / Code.gs</option>
                    <option value="backup">Format Backup Lengkap (7 Tab)</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loadingPreview}
                    onClick={() => {
                      setLoadingPreview(true);
                      void fetchExportPayload().finally(() => setLoadingPreview(false));
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingPreview ? 'animate-spin' : ''}`} />
                    <span>Segarkan</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowExcelPreview(false)}
                    className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                    aria-label="Tutup pratinjau Excel"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {loadingPreview && !cachedSnapshot ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                  <span>Memuat isi 7 sheet Excel...</span>
                </div>
              ) : previewTabs.length > 0 ? (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {previewTabs.map((tab) => {
                      const isActive = activeTabObj?.title === tab.title;
                      const count = Math.max(0, tab.rows.length - 1);
                      return (
                        <button
                          key={tab.title}
                          type="button"
                          onClick={() => setPreviewActiveTab(tab.title)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-emerald-600/25 border-emerald-500/60 text-emerald-200'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {tab.title}{' '}
                          <span className="text-[10px] opacity-80 tabular-nums">
                            ({count})
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="overflow-x-auto max-h-96 border border-slate-800 rounded-lg">
                    <table className="min-w-full text-[11px] text-left border-collapse">
                      <thead className="bg-slate-900 sticky top-0 z-10">
                        <tr>
                          <th className="px-2.5 py-2 border-b border-r border-slate-800 text-slate-500 font-mono text-center w-10">
                            #
                          </th>
                          {headers.map((h, i) => (
                            <th
                              key={`${h}-${i}`}
                              className="px-3 py-2 border-b border-r border-slate-800 text-emerald-300 font-bold whitespace-nowrap"
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {visibleRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={Math.max(2, headers.length + 1)}
                              className="px-4 py-6 text-center text-slate-500"
                            >
                              Belum ada baris data pada sheet <strong>{activeTabObj?.title}</strong> (baris header sudah siap dipakai).
                            </td>
                          </tr>
                        ) : (
                          visibleRows.map((row, rIdx) => (
                            <tr key={rIdx} className="hover:bg-slate-900/60">
                              <td className="px-2.5 py-1.5 border-r border-slate-800/70 text-slate-500 font-mono text-center tabular-nums">
                                {rIdx + 1}
                              </td>
                              {headers.map((_, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-3 py-1.5 border-r border-slate-800/70 text-slate-200 whitespace-nowrap max-w-[260px] truncate"
                                  title={row[cIdx] || ''}
                                >
                                  {row[cIdx] !== undefined && row[cIdx] !== ''
                                    ? row[cIdx]
                                    : <span className="text-slate-600">—</span>}
                                </td>
                              ))}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      Sheet <strong className="text-slate-200">{activeTabObj?.title}</strong>: menampilkan{' '}
                      <strong className="text-slate-200 tabular-nums">{visibleRows.length}</strong> dari{' '}
                      <strong className="text-slate-200 tabular-nums">{dataRows.length}</strong> baris data.
                    </span>
                    {previewFormat === 'gas' && (
                      <span className="text-emerald-300/90">
                        Kolom Password sengaja dikosongkan demi keamanan.
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-400 py-4 text-center">
                  Data belum tersedia untuk ditampilkan.
                </p>
              )}
            </div>
          );
        })()}

        {exportStatus && (
          <div
            className={`text-xs flex items-center gap-1.5 ${
              exportStatus.isError ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {!exportStatus.isError && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
            <span>{exportStatus.text}</span>
          </div>
        )}
      </section>

      {/* Card: Sinkronisasi Database Online (Cloud Firestore) */}
      <FirestoreSyncCard
        token={token}
        onUnauthorized={onUnauthorized}
        fetchExportPayload={fetchExportPayload}
        onLogoChange={onLogoChange}
        autoCloudSync={autoCloudSync}
        onRestored={async () => {
          setCachedSnapshot(null);
          await loadOverview();
          onSikaduAdminUpdated?.();
        }}
      />

      {/* Card: Simpan & Pulihkan Permanen via Google Sheets */}
      <GoogleSheetsBackupCard
        token={token}
        onUnauthorized={onUnauthorized}
        fetchExportPayload={fetchExportPayload}
        filterPayloadBySelection={filterPayloadBySelection}
        hasActiveFilter={roleFilter !== 'ALL'}
        onRestored={async () => {
          setCachedSnapshot(null);
          await loadOverview();
          onSikaduAdminUpdated?.();
        }}
      />

      {/* Card: Upload / Restore Semua Data dari Semua User */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <Upload className="w-5 h-5 text-sky-400 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                Upload &amp; Pulihkan Semua Data (Restore Backup)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Unggah kembali file backup <strong>.json</strong> atau <strong>.xlsx</strong> yang sebelumnya diunduh dari dasbor Admin Utama untuk memulihkan data siswa, presensi, jadwal, akun user, catatan guru, info kepsek, dan logo sekolah.
              </p>
            </div>
          </div>
        </div>

        <div className="bg-sky-500/10 border border-sky-500/30 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-sky-200">
          <ShieldAlert className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Demi keamanan, <strong>password hash user yang sudah ada, PIN Admin Presensi, dan token Fonnte tidak pernah ditimpa atau dihapus</strong> saat memulihkan backup. Pada mode <strong>Ganti Data Lama</strong>, akun Admin SIKADU yang sedang aktif tetap dipertahankan agar Anda tidak terkunci.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-950 border border-slate-800 rounded-xl p-3.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">
              Pilih File Backup (.json atau .xlsx)
            </label>
            <input
              ref={uploadInputRef}
              type="file"
              accept=".json,.xlsx,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={parsingImport || importingData}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setImportStatus(null);
                setParsedImport(null);
                setParsingImport(true);
                void parseBackupFile(file)
                  .then((result) => {
                    const p = result.payload;
                    const hasAnySection =
                      Array.isArray(p.students) ||
                      Array.isArray(p.schedules) ||
                      Array.isArray(p.attendanceLogs) ||
                      Array.isArray(p.sikaduAccounts) ||
                      Array.isArray(p.teacherNotes) ||
                      Boolean(p.settings);
                    if (!hasAnySection) {
                      setImportStatus({
                        text: 'File backup tidak berisi data yang dapat diimpor. Pastikan menggunakan file backup dari dasbor Admin Utama.',
                        isError: true,
                      });
                      return;
                    }
                    setParsedImport(result);
                  })
                  .catch((err: unknown) => {
                    const msg =
                      err instanceof Error ? err.message : 'Gagal membaca file backup.';
                    setImportStatus({ text: msg, isError: true });
                  })
                  .finally(() => {
                    setParsingImport(false);
                  });
              }}
              className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-sky-600 file:text-white hover:file:bg-sky-500 file:cursor-pointer cursor-pointer"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">
              Mode Pemulihan Data
            </label>
            <select
              value={importMode}
              disabled={importingData}
              onChange={(e) => setImportMode(e.target.value as MasterImportMode)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
            >
              <option value="replace">Ganti Data Lama (ikuti persis isi file backup)</option>
              <option value="merge">Gabung &amp; Perbarui (Aman — data lama tetap ada)</option>
            </select>
          </div>
        </div>

        {parsingImport && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
            <span>Membaca dan memvalidasi isi file backup...</span>
          </div>
        )}

        {parsedImport && (
          <div className="bg-slate-950 border border-sky-500/40 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-200">
                <span className="font-bold text-sky-300">Pratinjau File:</span>{' '}
                <span className="font-mono break-all">{parsedImport.fileName}</span>{' '}
                <span className="uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 ml-1">
                  {parsedImport.format}
                </span>
              </div>
              <button
                type="button"
                disabled={importingData}
                onClick={() => {
                  setParsedImport(null);
                  setImportStatus(null);
                  if (uploadInputRef.current) uploadInputRef.current.value = '';
                }}
                className="text-xs text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Batal</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-center text-[11px]">
              <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                <div className="font-extrabold text-amber-400 text-sm tabular-nums">
                  {parsedImport.payload.students?.length ?? 0}
                </div>
                <div className="text-slate-400">Siswa</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                <div className="font-extrabold text-emerald-400 text-sm tabular-nums">
                  {parsedImport.payload.attendanceLogs?.length ?? 0}
                </div>
                <div className="text-slate-400">Log Presensi</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                <div className="font-extrabold text-sky-400 text-sm tabular-nums">
                  {parsedImport.payload.schedules?.length ?? 0}
                </div>
                <div className="text-slate-400">Jadwal</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                <div className="font-extrabold text-blue-400 text-sm tabular-nums">
                  {parsedImport.payload.sikaduAccounts?.length ?? 0}
                </div>
                <div className="text-slate-400">Akun User</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                <div className="font-extrabold text-violet-400 text-sm tabular-nums">
                  {parsedImport.payload.teacherNotes?.length ?? 0}
                </div>
                <div className="text-slate-400">Catatan Guru</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                <div className="font-extrabold text-slate-200 text-sm">
                  {parsedImport.payload.settings?.schoolLogoData ? 'Ya' : 'Tidak'}
                </div>
                <div className="text-slate-400">Logo Sekolah</div>
              </div>
            </div>

            {importMode === 'replace' && (
              <p className="text-[11px] text-amber-300">
                Perhatian: Mode <strong>Ganti Data Lama</strong> akan mengganti seluruh data lama pada kategori yang ada di dalam file ini (kecuali password hash, PIN admin, token Fonnte, dan akun Admin SIKADU).
              </p>
            )}

            <button
              type="button"
              disabled={importingData}
              onClick={() => {
                setImportStatus(null);
                setImportingData(true);
                void api
                  .importMasterData(token, {
                    mode: importMode,
                    ...parsedImport.payload,
                  })
                  .then(async (res) => {
                    if (res.success) {
                      setImportStatus({ text: res.message, isError: false });
                      if (res.summary.logoUpdated) {
                        onLogoChange?.(parsedImport.payload.settings?.schoolLogoData ?? null);
                      }
                      setParsedImport(null);
                      setCachedSnapshot(null);
                      if (uploadInputRef.current) uploadInputRef.current.value = '';
                      await loadOverview();
                      onSikaduAdminUpdated?.();
                    } else {
                      setImportStatus({
                        text: res.message || 'Gagal memulihkan data backup.',
                        isError: true,
                      });
                    }
                  })
                  .catch((err: unknown) => {
                    if (err instanceof UnauthorizedError) {
                      onUnauthorized();
                      return;
                    }
                    setImportStatus({
                      text: 'Gagal menghubungi server saat mengunggah backup.',
                      isError: true,
                    });
                  })
                  .finally(() => {
                    setImportingData(false);
                  });
              }}
              className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              {importingData ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              <span>
                {importingData ? 'Mengunggah & Memulihkan...' : 'Upload & Pulihkan Data Sekarang'}
              </span>
            </button>
          </div>
        )}

          {importStatus && (
            <div
              className={`text-xs flex items-start gap-1.5 ${
                importStatus.isError ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {!importStatus.isError && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
              <span>{importStatus.text}</span>
            </div>
          )}
        </section>
      </>
      )}
    </div>
  );
}
