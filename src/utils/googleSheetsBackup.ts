import type {
  MasterDataExportPayload,
  MasterImportPayload,
  SikaduRole,
} from '../types.ts';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const VALID_ROLES: SikaduRole[] = ['Admin', 'Kepsek', 'Wali', 'Guru', 'Siswa'];
const WRITE_CHUNK_ROWS = 500;
const WRITE_RANGES_PER_REQUEST = 5;

export const LAST_SHEET_ID_KEY = 'sikadu_last_backup_sheet_id';
export const LAST_SHEET_META_KEY = 'sikadu_last_backup_sheet_meta';
export const SHEET_FORMAT_KEY = 'sikadu_last_backup_sheet_format';
export const GAS_SYNC_MODE_KEY = 'sikadu_last_gas_sync_mode';
export const SHEET_BACKUP_META_EVENT = 'sikadu_sheet_backup_meta_updated';

export type SheetFormatMode = 'gas' | 'backup';
export type GasSyncMode = 'merge' | 'replace';

export const BACKUP_SHEET_TITLES = [
  'Semua User & Aktivitas',
  'Data Siswa',
  'Riwayat Presensi',
  'Jadwal Jam',
  'Akun SIKADU',
  'Catatan Guru',
  'Pengaturan Sekolah',
] as const;

export const GAS_SHEET_TITLES = [
  'Admin',
  'Kepsek',
  'Siswa',
  'Guru',
  'Wali',
  'Kehadiran',
  'Catatan_Guru',
] as const;

const GAS_ACCOUNT_TABS: readonly SikaduRole[] = [
  'Admin',
  'Kepsek',
  'Siswa',
  'Guru',
  'Wali',
];

export interface SheetTabPayload {
  title: string;
  rows: string[][];
}

export interface SheetSyncResult {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheetCount: number;
  totalDataRows: number;
  syncedAt: string;
  format?: SheetFormatMode;
  syncMode?: GasSyncMode;
  scopeLabel?: string;
  tabCounts?: Array<{ title: string; count: number }>;
  preservedPasswordsCount?: number;
  newAccountsWithoutPassword?: number;
}

export interface SheetReadResult {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  detectedFormat: SheetFormatMode;
  matchedTabs: string[];
  skippedRows: number;
  payload: Omit<MasterImportPayload, 'mode'>;
}

export class SheetsApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
  }
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }

  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function buildSpreadsheetUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}

export function loadPreferredSheetFormat(): SheetFormatMode {
  try {
    const val = window.localStorage.getItem(SHEET_FORMAT_KEY);
    if (val === 'backup') return 'backup';
    return 'gas';
  } catch {
    return 'gas';
  }
}

export function savePreferredSheetFormat(format: SheetFormatMode): void {
  try {
    window.localStorage.setItem(SHEET_FORMAT_KEY, format);
    window.dispatchEvent(new CustomEvent(SHEET_BACKUP_META_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function loadPreferredGasSyncMode(): GasSyncMode {
  try {
    const val = window.localStorage.getItem(GAS_SYNC_MODE_KEY);
    if (val === 'replace') return 'replace';
    return 'merge';
  } catch {
    return 'merge';
  }
}

export function savePreferredGasSyncMode(mode: GasSyncMode): void {
  try {
    window.localStorage.setItem(GAS_SYNC_MODE_KEY, mode);
    window.dispatchEvent(new CustomEvent(SHEET_BACKUP_META_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function loadLastSheetSync(): SheetSyncResult | null {
  try {
    const raw = window.localStorage.getItem(LAST_SHEET_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SheetSyncResult> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const id =
      typeof parsed.spreadsheetId === 'string'
        ? extractSpreadsheetId(parsed.spreadsheetId)
        : null;
    if (!id) return null;
    return {
      spreadsheetId: id,
      title:
        typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title
          : id,
      spreadsheetUrl:
        typeof parsed.spreadsheetUrl === 'string' &&
        parsed.spreadsheetUrl.startsWith('https://')
          ? parsed.spreadsheetUrl
          : buildSpreadsheetUrl(id),
      sheetCount:
        typeof parsed.sheetCount === 'number'
          ? parsed.sheetCount
          : GAS_SHEET_TITLES.length,
      totalDataRows:
        typeof parsed.totalDataRows === 'number' ? parsed.totalDataRows : 0,
      syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : '',
      format:
        parsed.format === 'gas' || parsed.format === 'backup'
          ? parsed.format
          : undefined,
      syncMode:
        parsed.syncMode === 'merge' || parsed.syncMode === 'replace'
          ? parsed.syncMode
          : undefined,
      scopeLabel:
        typeof parsed.scopeLabel === 'string' ? parsed.scopeLabel : undefined,
      tabCounts: Array.isArray(parsed.tabCounts)
        ? parsed.tabCounts.filter(
            (item): item is { title: string; count: number } =>
              Boolean(item) &&
              typeof item.title === 'string' &&
              typeof item.count === 'number',
          )
        : undefined,
      preservedPasswordsCount:
        typeof parsed.preservedPasswordsCount === 'number'
          ? parsed.preservedPasswordsCount
          : undefined,
      newAccountsWithoutPassword:
        typeof parsed.newAccountsWithoutPassword === 'number'
          ? parsed.newAccountsWithoutPassword
          : undefined,
    };
  } catch {
    return null;
  }
}

export function saveLastSheetSync(meta: SheetSyncResult): void {
  try {
    // Only non-secret spreadsheet metadata is persisted (never OAuth tokens or passwords).
    window.localStorage.setItem(LAST_SHEET_ID_KEY, meta.spreadsheetId);
    window.localStorage.setItem(LAST_SHEET_META_KEY, JSON.stringify(meta));
    window.dispatchEvent(
      new CustomEvent(SHEET_BACKUP_META_EVENT, { detail: meta }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function asCellString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function asCleanIdString(val: unknown): string {
  return asCellString(val).replace(/^'+/, '').trim();
}

function normalizeHeader(val: unknown): string {
  return asCellString(val).toLowerCase().replace(/\s+/g, ' ');
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const c of candidates) {
    const idx = headers.indexOf(c);
    if (idx !== -1) return idx;
  }
  return -1;
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agt: 8,
  agustus: 8,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
  dec: 12,
  december: 12,
};

function formatValidIsoDate(y: number, m: number, d: number): string | null {
  if (!Number.isInteger(y) || y < 1900 || y > 2100) return null;
  if (!Number.isInteger(m) || m < 1 || m > 12) return null;
  if (!Number.isInteger(d) || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== m - 1 ||
    probe.getUTCDate() !== d
  ) {
    return null;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function normalizeSheetDate(raw: unknown): string | null {
  const cleaned = asCleanIdString(raw);
  if (!cleaned) return null;

  // 1) ISO: YYYY-MM-DD or YYYY/MM/DD (with optional time suffix)
  const isoMatch = cleaned.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/,
  );
  if (isoMatch) {
    return formatValidIsoDate(
      Number.parseInt(isoMatch[1], 10),
      Number.parseInt(isoMatch[2], 10),
      Number.parseInt(isoMatch[3], 10),
    );
  }

  // 2) DD/MM/YYYY or DD-MM-YYYY (also tolerate MM/DD/YYYY when second part > 12)
  const dmyMatch = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const a = Number.parseInt(dmyMatch[1], 10);
    const b = Number.parseInt(dmyMatch[2], 10);
    const y = Number.parseInt(dmyMatch[3], 10);
    if (b > 12 && a <= 12) {
      return formatValidIsoDate(y, a, b);
    }
    return formatValidIsoDate(y, b, a);
  }

  // 3) Text month name: e.g. "30 Des 2026", "5 Januari 2026", "30-Dec-2026"
  const textMatch = cleaned.match(/^(\d{1,2})[\s/-]+([A-Za-z]+)[\s/-]+(\d{4})$/);
  if (textMatch) {
    const d = Number.parseInt(textMatch[1], 10);
    const m = MONTH_NAME_MAP[textMatch[2].toLowerCase()];
    const y = Number.parseInt(textMatch[3], 10);
    if (m) {
      return formatValidIsoDate(y, m, d);
    }
  }

  // 4) Google Sheets / Excel serial date number (e.g. 46021)
  if (/^\d{5}(?:\.\d+)?$/.test(cleaned)) {
    const serial = Math.floor(Number(cleaned));
    if (serial >= 25569 && serial <= 73415) {
      const utcMs = (serial - 25569) * 86400 * 1000;
      const dt = new Date(utcMs);
      return formatValidIsoDate(
        dt.getUTCFullYear(),
        dt.getUTCMonth() + 1,
        dt.getUTCDate(),
      );
    }
  }

  return null;
}

function normalizeSheetTime(raw: unknown): string {
  const cleaned = asCleanIdString(raw);
  if (!cleaned || cleaned === '-') return cleaned;
  const match = cleaned.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
  if (!match) return cleaned;
  const h = Math.min(23, Math.max(0, Number.parseInt(match[1], 10)));
  const m = Math.min(59, Math.max(0, Number.parseInt(match[2], 10)));
  if (match[3] !== undefined) {
    const s = Math.min(59, Math.max(0, Number.parseInt(match[3], 10)));
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function mapAttendanceStatusToGasCode(
  statusMasuk: string | null | undefined,
): 'H' | 'I' | 'S' | 'A' {
  const s = asCellString(statusMasuk).toUpperCase();
  if (s === 'S' || s.includes('SAKIT')) return 'S';
  if (s === 'I' || s.includes('IZIN')) return 'I';
  if (
    s === 'A' ||
    s.includes('ALFA') ||
    s.includes('ALPHA') ||
    s.includes('BOLOS')
  ) {
    return 'A';
  }
  return 'H';
}

function mapGasCodeToAiStudioStatus(code: string): {
  statusMasuk: string;
  statusPulang: string;
} {
  const c = asCellString(code).toUpperCase();
  if (c === 'S' || c === 'SAKIT') {
    return { statusMasuk: 'SAKIT', statusPulang: 'SAKIT' };
  }
  if (c === 'I' || c === 'IZIN') {
    return { statusMasuk: 'IZIN', statusPulang: 'IZIN' };
  }
  if (c === 'A' || c === 'ALFA' || c === 'ALPHA') {
    return { statusMasuk: 'ALFA', statusPulang: 'ALFA' };
  }
  return { statusMasuk: 'HADIR MASUK', statusPulang: 'BELUM PULANG' };
}

function buildGasAttendanceNote(log: {
  keterangan: string;
  jamMasuk: string;
  statusMasuk: string;
  jamPulang: string;
  metode: string;
}): string {
  const baseKet = asCellString(log.keterangan);
  const jm = asCellString(log.jamMasuk);
  const jp = asCellString(log.jamPulang);
  const sm = asCellString(log.statusMasuk);
  const metode = asCellString(log.metode);

  const metaParts: string[] = [];
  if (jm && jm !== '-') metaParts.push(`Masuk ${jm}`);
  if (sm.toUpperCase().includes('TERLAMBAT')) metaParts.push('Terlambat');
  if (jp && jp !== '-') metaParts.push(`Pulang ${jp}`);
  if (metode && metode !== '-' && !metode.toLowerCase().includes('restore')) {
    metaParts.push(metode);
  }

  if (metaParts.length === 0) return baseKet;
  const metaSuffix = metaParts.join(' · ');
  if (!baseKet) return metaSuffix;
  if (baseKet.includes(metaSuffix)) return baseKet;
  // Avoid repeating previous bracketed camera tag if already present
  const cleanBase = baseKet.replace(/\s*\[(?:Masuk|Pulang|Terlambat)[^\]]*\]\s*$/i, '').trim();
  if (!cleanBase) return metaSuffix;
  return `${cleanBase} [${metaSuffix}]`;
}

function formatWibTimestamp(iso: string): string {
  try {
    return (
      new Date(iso).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }) + ' WIB'
    );
  } catch {
    return iso;
  }
}

function escapeSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

export function detectSpreadsheetFormat(
  sheetTitles: string[],
): SheetFormatMode | 'unknown' {
  const lower = new Set(sheetTitles.map((t) => t.trim().toLowerCase()));
  const gasHits = ['kehadiran', 'catatan_guru', 'siswa', 'guru', 'wali', 'kepsek', 'admin'].filter(
    (name) => lower.has(name),
  ).length;
  const backupHits = [
    'data siswa',
    'riwayat presensi',
    'akun sikadu',
    'catatan guru',
    'jadwal jam',
    'pengaturan sekolah',
    'semua user & aktivitas',
  ].filter((name) => lower.has(name)).length;

  if (gasHits >= 2 || (gasHits > 0 && gasHits >= backupHits)) return 'gas';
  if (backupHits > 0) return 'backup';
  return 'unknown';
}

async function sheetsFetch<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  if (!accessToken) {
    throw new SheetsApiError(
      'Sesi Google belum aktif. Silakan masuk dengan akun Google terlebih dahulu.',
      401,
    );
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch {
    throw new SheetsApiError(
      'Gagal terhubung ke Google Sheets. Periksa koneksi internet Anda lalu coba lagi.',
      0,
    );
  }

  if (!res.ok) {
    let rawErrorMessage = '';
    let errorReason = '';
    let errorStatus = '';
    try {
      const body = (await res.json()) as {
        error?: {
          message?: string;
          status?: string;
          errors?: Array<{ reason?: string; message?: string }>;
        };
      };
      rawErrorMessage = body?.error?.message ?? '';
      errorStatus = body?.error?.status ?? '';
      errorReason = body?.error?.errors?.[0]?.reason ?? '';
    } catch {
      // Ignore JSON parsing failure for non-JSON error responses
    }

    const lowerMsg = rawErrorMessage.toLowerCase();
    const lowerReason = errorReason.toLowerCase();
    let errorMessage =
      rawErrorMessage ||
      `Permintaan ke Google Sheets gagal (HTTP ${res.status}).`;

    if (res.status === 401) {
      errorMessage =
        'Sesi akses Google telah berakhir. Silakan klik "Masuk dengan Google" kembali.';
    } else if (res.status === 403) {
      if (
        lowerMsg.includes('has not been used') ||
        lowerMsg.includes('is disabled') ||
        lowerReason === 'accessnotconfigured'
      ) {
        errorMessage =
          'Google Sheets API belum diaktifkan pada proyek Google Cloud aplikasi ini. Aktifkan Google Sheets API terlebih dahulu lalu coba kembali.';
      } else if (
        lowerMsg.includes('insufficient authentication scopes') ||
        lowerReason === 'insufficientpermissions' ||
        (errorStatus === 'PERMISSION_DENIED' && lowerMsg.includes('scope'))
      ) {
        errorMessage =
          'Izin akses Google Sheets belum diberikan pada sesi login ini. Klik "Ganti Akun" / "Masuk dengan Google" dan pastikan izin Google Sheets disetujui.';
      } else {
        errorMessage =
          'Akun Google ini tidak memiliki izin untuk membaca/mengedit spreadsheet tersebut. Pastikan Anda pemiliknya atau diberi akses Editor.';
      }
    } else if (res.status === 404) {
      errorMessage =
        'Spreadsheet tidak ditemukan. Periksa kembali ID atau link Google Sheets.';
    } else if (res.status === 429) {
      errorMessage =
        'Batas permintaan Google Sheets API sedang penuh (terlalu sering). Tunggu sebentar lalu coba lagi.';
    }

    throw new SheetsApiError(errorMessage, res.status);
  }

  return (await res.json()) as T;
}

export function buildBackupSheetsData(
  payload: MasterDataExportPayload,
  scopeLabel: string,
  rawCounts?: MasterDataExportPayload['counts'],
): SheetTabPayload[] {
  const counts = rawCounts ?? payload.counts;
  const byRole = counts.usersByRole;
  const exportedAt = payload.exportedAt || new Date().toISOString();

  const usersRows: string[][] = [
    [
      'Role',
      'Username / NIP / NISN',
      'Nama Lengkap',
      'Kelas',
      'Mata Pelajaran',
      'No WA',
      'Sumber Data',
      'Status Password',
      'Total Log Presensi',
      'Total Catatan Guru',
      'Input Manual Wali',
      'Edit Admin',
      'Keterangan',
    ],
    ...(payload.userSummaries || []).map((u) => [
      asCellString(u.role),
      asCleanIdString(u.username),
      asCellString(u.name),
      asCellString(u.className),
      asCellString(u.subject),
      asCleanIdString(u.phone),
      asCellString(u.source),
      u.hasPassword ? 'Aktif (Terenkripsi)' : 'Belum Diatur',
      String(u.totalAttendanceLogs ?? 0),
      String(u.totalTeacherNotes ?? 0),
      String(u.totalManualInputWali ?? 0),
      String(u.totalEditedByAdmin ?? 0),
      asCellString(u.note),
    ]),
  ];

  const studentsRows: string[][] = [
    ['ID', 'NISN', 'Nama Siswa', 'Kelas', 'No WA Orang Tua', 'Kode Barcode'],
    ...(payload.students || []).map((s) => [
      String(s.id ?? ''),
      asCleanIdString(s.nisn),
      asCellString(s.name),
      asCellString(s.className),
      asCleanIdString(s.phone),
      asCleanIdString(s.barcode),
    ]),
  ];

  const attendanceRows: string[][] = [
    [
      'ID',
      'Tanggal',
      'NISN',
      'Nama Siswa',
      'Kelas',
      'Jam Masuk',
      'Status Masuk',
      'Jam Pulang',
      'Status Pulang',
      'Metode',
      'Status WA',
      'Keterangan',
    ],
    ...(payload.attendanceLogs || []).map((l) => [
      String(l.id ?? ''),
      asCellString(l.attendanceDate),
      asCleanIdString(l.nisn),
      asCellString(l.studentName),
      asCellString(l.className),
      asCellString(l.jamMasuk),
      asCellString(l.statusMasuk),
      asCellString(l.jamPulang),
      asCellString(l.statusPulang),
      asCellString(l.metode),
      asCellString(l.statusWa),
      asCellString(l.keterangan),
    ]),
  ];

  const scheduleRows: string[][] = [
    ['Kode Hari', 'Hari', 'Jam Masuk', 'Jam Pulang'],
    ...(payload.schedules || []).map((s) => [
      String(s.dayOfWeek),
      asCellString(s.day),
      asCellString(s.masuk),
      asCellString(s.pulang),
    ]),
  ];

  const accountsRows: string[][] = [
    [
      'Role',
      'Username / NIP / NISN',
      'Nama Lengkap',
      'Kelas',
      'Mata Pelajaran',
      'Status Password',
    ],
    ...(payload.sikaduAccounts || []).map((a) => [
      asCellString(a.role),
      asCleanIdString(a.username),
      asCellString(a.name),
      asCellString(a.className),
      asCellString(a.subject),
      a.hasPassword ? 'Aktif (Terenkripsi)' : 'Belum Diatur',
    ]),
  ];

  const notesRows: string[][] = [
    [
      'ID',
      'Tanggal',
      'Kelas',
      'NISN',
      'Nama Siswa',
      'Mata Pelajaran',
      'NIP Guru',
      'Nama Guru',
      'Catatan',
    ],
    ...(payload.teacherNotes || []).map((n) => [
      String(n.id ?? ''),
      asCellString(n.noteDate),
      asCellString(n.className),
      asCleanIdString(n.nisn),
      asCellString(n.studentName),
      asCellString(n.subject),
      asCleanIdString(n.teacherNip),
      asCellString(n.teacherName),
      asCellString(n.noteText),
    ]),
  ];

  const settings = payload.settings ?? {
    principalName: '',
    principalNip: '',
    hasSchoolLogo: false,
    hasFonnteToken: false,
    hasAdminPin: false,
  };

  const settingsRows: string[][] = [
    ['Pengaturan / Ringkasan', 'Nilai'],
    ['Aplikasi', asCellString(payload.appName)],
    ['Cakupan Backup', scopeLabel],
    ['Waktu Backup (WIB)', formatWibTimestamp(exportedAt)],
    ['Waktu Backup (UTC)', asCellString(exportedAt)],
    ['Jumlah Data Siswa di Backup', String((payload.students || []).length)],
    [
      'Jumlah Log Presensi di Backup',
      String((payload.attendanceLogs || []).length),
    ],
    [
      'Jumlah Jadwal Jam di Backup',
      String((payload.schedules || []).length),
    ],
    [
      'Jumlah Akun SIKADU di Backup',
      String((payload.sikaduAccounts || []).length),
    ],
    [
      'Jumlah Catatan Guru di Backup',
      String((payload.teacherNotes || []).length),
    ],
    [
      'Total User Terdaftar (Semua Role)',
      String(counts.totalAllUsers ?? (payload.userSummaries || []).length),
    ],
    ['Jumlah User Admin', String(byRole?.Admin ?? 0)],
    ['Jumlah User Kepsek', String(byRole?.Kepsek ?? 0)],
    ['Jumlah User Wali Kelas', String(byRole?.Wali ?? 0)],
    ['Jumlah User Guru', String(byRole?.Guru ?? 0)],
    ['Jumlah User Siswa', String(byRole?.Siswa ?? 0)],
    ['Nama Kepala Sekolah', asCellString(settings.principalName) || '-'],
    ['NIP Kepala Sekolah', asCellString(settings.principalNip) || '-'],
    [
      'Logo Sekolah Terupload',
      settings.hasSchoolLogo
        ? 'Ya (tersimpan di Cloud Firestore & backup JSON)'
        : 'Tidak',
    ],
    [
      'PIN Admin Presensi',
      settings.hasAdminPin ? 'Aktif (Terenkripsi)' : 'Belum Diatur',
    ],
    [
      'Token Fonnte WA',
      settings.hasFonnteToken
        ? 'Tersimpan (Disembunyikan)'
        : 'Belum Diatur',
    ],
  ];

  return [
    { title: 'Semua User & Aktivitas', rows: usersRows },
    { title: 'Data Siswa', rows: studentsRows },
    { title: 'Riwayat Presensi', rows: attendanceRows },
    { title: 'Jadwal Jam', rows: scheduleRows },
    { title: 'Akun SIKADU', rows: accountsRows },
    { title: 'Catatan Guru', rows: notesRows },
    { title: 'Pengaturan Sekolah', rows: settingsRows },
  ];
}

/**
 * Builds the EXACT 7 tabs expected by the user's Google Apps Script (Code.gs + Index.html):
 * - Admin:        [Username, Password, Nama]
 * - Kepsek:       [Username, Password, Nama]
 * - Siswa:        [NISN, Password, Nama, Kelas, No WA Orang Tua, Kode Barcode]
 * - Guru:         [NIP, Password, Nama, Mapel]
 * - Wali:         [NIP, Password, Nama, Kelas]
 * - Kehadiran:    [Tanggal, Kelas, NISN, Status(H/I/S/A), Keterangan, Jam Masuk, Status Masuk, Jam Pulang, Status Pulang, Metode, Status WA]
 * - Catatan_Guru: [Tanggal, Mapel, Kelas, NISN, Catatan, NIP_Guru]
 *
 * Security: Password column (Col B) is strictly preserved from existing sheet rows
 * in memory during merge/update and NEVER read into or sent to AI Studio's server.
 */
export function buildGasSheetsData(
  payload: MasterDataExportPayload,
  existingByLowerTitle: Map<string, string[][]> = new Map(),
  mode: GasSyncMode = 'merge',
): {
  tabs: SheetTabPayload[];
  preservedPasswordsCount: number;
  newAccountsWithoutPassword: number;
} {
  let preservedPasswordsCount = 0;
  let newAccountsWithoutPassword = 0;

  const getExistingRows = (tabName: string): string[][] => {
    const raw = existingByLowerTitle.get(tabName.toLowerCase());
    if (!raw || raw.length <= 1) return [];
    return raw.slice(1);
  };

  // Map existing passwords per role tab so existing Web Kelas logins NEVER break
  const readExistingAccounts = (tabName: string) => {
    const map = new Map<string, string[]>();
    const order: string[] = [];
    for (const row of getExistingRows(tabName)) {
      const id = asCleanIdString(row[0]);
      if (!id) continue;
      const key = id.toLowerCase();
      if (!map.has(key)) {
        map.set(key, row);
        order.push(key);
      }
    }
    return { map, order };
  };

  const buildSimpleRoleTab = (role: 'Admin' | 'Kepsek'): SheetTabPayload => {
    const { map: existingMap, order: existingOrder } = readExistingAccounts(role);
    const out = new Map<string, string[]>();

    if (mode === 'merge') {
      for (const key of existingOrder) {
        const prev = existingMap.get(key)!;
        const id = asCleanIdString(prev[0]);
        const pass = prev[1] !== undefined ? String(prev[1]) : '';
        const name = asCellString(prev[2]);
        if (id) out.set(key, [id, pass, name]);
      }
    }

    for (const acc of payload.sikaduAccounts || []) {
      if (acc.role !== role) continue;
      const id = asCleanIdString(acc.username);
      if (!id) continue;
      const key = id.toLowerCase();
      const prev = existingMap.get(key);
      const existingPass = prev && prev[1] !== undefined ? String(prev[1]) : '';
      if (existingPass !== '') {
        preservedPasswordsCount += 1;
      } else {
        newAccountsWithoutPassword += 1;
      }
      out.set(key, [id, existingPass, asCellString(acc.name) || asCellString(prev?.[2])]);
    }

    return {
      title: role,
      rows: [['Username', 'Password', 'Nama'], ...Array.from(out.values())],
    };
  };

  const buildSiswaTab = (): SheetTabPayload => {
    const { map: existingMap, order: existingOrder } = readExistingAccounts('Siswa');
    const out = new Map<string, string[]>();

    if (mode === 'merge') {
      for (const key of existingOrder) {
        const prev = existingMap.get(key)!;
        const nisn = asCleanIdString(prev[0]);
        if (!nisn) continue;
        out.set(key, [
          nisn,
          prev[1] !== undefined ? String(prev[1]) : '',
          asCellString(prev[2]),
          asCellString(prev[3]),
          asCleanIdString(prev[4]),
          asCleanIdString(prev[5]),
        ]);
      }
    }

    // Merge AI Studio students table first (has phone & barcode)
    for (const s of payload.students || []) {
      const nisn = asCleanIdString(s.nisn);
      if (!nisn) continue;
      const key = nisn.toLowerCase();
      const prev = existingMap.get(key);
      const existingPass = prev && prev[1] !== undefined ? String(prev[1]) : '';
      if (existingPass !== '') {
        preservedPasswordsCount += 1;
      } else {
        newAccountsWithoutPassword += 1;
      }
      out.set(key, [
        nisn,
        existingPass,
        asCellString(s.name) || asCellString(prev?.[2]),
        asCellString(s.className) || asCellString(prev?.[3]),
        asCleanIdString(s.phone) || asCleanIdString(prev?.[4]),
        asCleanIdString(s.barcode) || asCleanIdString(prev?.[5]),
      ]);
    }

    // Also include any Siswa accounts present only in sikaduAccounts
    for (const acc of payload.sikaduAccounts || []) {
      if (acc.role !== 'Siswa') continue;
      const nisn = asCleanIdString(acc.username);
      if (!nisn) continue;
      const key = nisn.toLowerCase();
      if (out.has(key)) {
        const current = out.get(key)!;
        if (!current[2] && acc.name) current[2] = asCellString(acc.name);
        if (!current[3] && acc.className) current[3] = asCellString(acc.className);
        continue;
      }
      const prev = existingMap.get(key);
      const existingPass = prev && prev[1] !== undefined ? String(prev[1]) : '';
      if (existingPass !== '') {
        preservedPasswordsCount += 1;
      } else {
        newAccountsWithoutPassword += 1;
      }
      out.set(key, [
        nisn,
        existingPass,
        asCellString(acc.name) || asCellString(prev?.[2]),
        asCellString(acc.className) || asCellString(prev?.[3]),
        asCleanIdString(prev?.[4]),
        asCleanIdString(prev?.[5]),
      ]);
    }

    return {
      title: 'Siswa',
      rows: [
        ['NISN', 'Password', 'Nama', 'Kelas', 'No WA Orang Tua', 'Kode Barcode'],
        ...Array.from(out.values()),
      ],
    };
  };

  const buildStaffRoleTab = (
    role: 'Guru' | 'Wali',
    extraHeader: 'Mapel' | 'Kelas',
  ): SheetTabPayload => {
    const { map: existingMap, order: existingOrder } = readExistingAccounts(role);
    const out = new Map<string, string[]>();

    if (mode === 'merge') {
      for (const key of existingOrder) {
        const prev = existingMap.get(key)!;
        const nip = asCleanIdString(prev[0]);
        if (!nip) continue;
        out.set(key, [
          nip,
          prev[1] !== undefined ? String(prev[1]) : '',
          asCellString(prev[2]),
          asCellString(prev[3]),
        ]);
      }
    }

    for (const acc of payload.sikaduAccounts || []) {
      if (acc.role !== role) continue;
      const nip = asCleanIdString(acc.username);
      if (!nip) continue;
      const key = nip.toLowerCase();
      const prev = existingMap.get(key);
      const existingPass = prev && prev[1] !== undefined ? String(prev[1]) : '';
      if (existingPass !== '') {
        preservedPasswordsCount += 1;
      } else {
        newAccountsWithoutPassword += 1;
      }
      const extraVal = role === 'Guru' ? acc.subject : acc.className;
      out.set(key, [
        nip,
        existingPass,
        asCellString(acc.name) || asCellString(prev?.[2]),
        asCellString(extraVal) || asCellString(prev?.[3]),
      ]);
    }

    return {
      title: role,
      rows: [['NIP', 'Password', 'Nama', extraHeader], ...Array.from(out.values())],
    };
  };

  const buildKehadiranTab = (): SheetTabPayload => {
    const studentClassMap = new Map<string, string>();
    for (const s of payload.students || []) {
      const nisn = asCleanIdString(s.nisn).toLowerCase();
      if (nisn && s.className) studentClassMap.set(nisn, asCellString(s.className));
    }

    const out = new Map<string, string[]>();

    if (mode === 'merge') {
      for (const row of getExistingRows('Kehadiran')) {
        const tgl = normalizeSheetDate(row[0]);
        const nisn = asCleanIdString(row[2]);
        if (!tgl || !nisn) continue;
        const key = `${tgl}|${nisn.toLowerCase()}`;
        const statusCode = mapAttendanceStatusToGasCode(row[3]);
        out.set(key, [
          tgl,
          asCellString(row[1]),
          nisn,
          statusCode,
          asCellString(row[4]),
          asCellString(row[5]),
          asCellString(row[6]),
          asCellString(row[7]),
          asCellString(row[8]),
          asCellString(row[9]),
          asCellString(row[10]),
        ]);
      }
    }

    for (const l of payload.attendanceLogs || []) {
      const tgl = normalizeSheetDate(l.attendanceDate);
      const nisn = asCleanIdString(l.nisn);
      if (!tgl || !nisn) continue;
      const key = `${tgl}|${nisn.toLowerCase()}`;
      const existing = out.get(key);
      const kelas =
        asCellString(l.className) ||
        studentClassMap.get(nisn.toLowerCase()) ||
        existing?.[1] ||
        '';
      const statusCode = mapAttendanceStatusToGasCode(l.statusMasuk);
      const keterangan = buildGasAttendanceNote({
        keterangan: l.keterangan || '',
        jamMasuk: l.jamMasuk || '',
        statusMasuk: l.statusMasuk || '',
        jamPulang: l.jamPulang || '',
        metode: l.metode || '',
      });
      out.set(key, [
        tgl,
        kelas,
        nisn,
        statusCode,
        keterangan || existing?.[4] || '',
        asCellString(l.jamMasuk),
        asCellString(l.statusMasuk),
        asCellString(l.jamPulang),
        asCellString(l.statusPulang),
        asCellString(l.metode),
        asCellString(l.statusWa),
      ]);
    }

    const sortedRows = Array.from(out.values()).sort((a, b) => {
      if (a[0] !== b[0]) return a[0].localeCompare(b[0]);
      if (a[1] !== b[1]) return a[1].localeCompare(b[1]);
      return a[2].localeCompare(b[2]);
    });

    return {
      title: 'Kehadiran',
      rows: [
        [
          'Tanggal',
          'Kelas',
          'NISN',
          'Status',
          'Keterangan',
          'Jam Masuk',
          'Status Masuk',
          'Jam Pulang',
          'Status Pulang',
          'Metode',
          'Status WA',
        ],
        ...sortedRows,
      ],
    };
  };

  const buildCatatanGuruTab = (): SheetTabPayload => {
    const out = new Map<string, string[]>();

    const makeKey = (tgl: string, nisn: string, mapel: string, nip: string, note: string) =>
      `${tgl}|${nisn.toLowerCase()}|${mapel.toLowerCase()}|${nip.toLowerCase()}|${note}`;

    if (mode === 'merge') {
      for (const row of getExistingRows('Catatan_Guru')) {
        const tgl = normalizeSheetDate(row[0]);
        const mapel = asCellString(row[1]) || 'Umum';
        const kelas = asCellString(row[2]);
        const nisn = asCleanIdString(row[3]);
        const catatan = asCellString(row[4]);
        const nipGuru = asCleanIdString(row[5]);
        if (!tgl || !nisn || !catatan) continue;
        out.set(makeKey(tgl, nisn, mapel, nipGuru, catatan), [
          tgl,
          mapel,
          kelas,
          nisn,
          catatan,
          nipGuru,
        ]);
      }
    }

    for (const n of payload.teacherNotes || []) {
      const tgl = normalizeSheetDate(n.noteDate);
      const mapel = asCellString(n.subject) || 'Umum';
      const kelas = asCellString(n.className);
      const nisn = asCleanIdString(n.nisn);
      const catatan = asCellString(n.noteText);
      const nipGuru = asCleanIdString(n.teacherNip);
      if (!tgl || !nisn || !catatan) continue;
      out.set(makeKey(tgl, nisn, mapel, nipGuru, catatan), [
        tgl,
        mapel,
        kelas,
        nisn,
        catatan,
        nipGuru,
      ]);
    }

    const sortedRows = Array.from(out.values()).sort((a, b) => {
      if (a[0] !== b[0]) return a[0].localeCompare(b[0]);
      if (a[2] !== b[2]) return a[2].localeCompare(b[2]);
      return a[3].localeCompare(b[3]);
    });

    return {
      title: 'Catatan_Guru',
      rows: [
        ['Tanggal', 'Mapel', 'Kelas', 'NISN', 'Catatan', 'NIP_Guru'],
        ...sortedRows,
      ],
    };
  };

  return {
    tabs: [
      buildSimpleRoleTab('Admin'),
      buildSimpleRoleTab('Kepsek'),
      buildSiswaTab(),
      buildStaffRoleTab('Guru', 'Mapel'),
      buildStaffRoleTab('Wali', 'Kelas'),
      buildKehadiranTab(),
      buildCatatanGuruTab(),
    ],
    preservedPasswordsCount,
    newAccountsWithoutPassword,
  };
}

function countTotalDataRows(tabs: SheetTabPayload[]): number {
  return tabs.reduce((sum, tab) => sum + Math.max(0, tab.rows.length - 1), 0);
}

function buildTabCounts(
  tabs: SheetTabPayload[],
): Array<{ title: string; count: number }> {
  return tabs.map((tab) => ({
    title: tab.title,
    count: Math.max(0, tab.rows.length - 1),
  }));
}

interface SpreadsheetMetadataResponse {
  spreadsheetId: string;
  spreadsheetUrl?: string;
  properties?: { title?: string };
  sheets?: Array<{
    properties?: {
      sheetId?: number;
      title?: string;
      gridProperties?: { rowCount?: number; columnCount?: number };
    };
  }>;
}

interface BatchGetResponse {
  valueRanges?: Array<{
    range?: string;
    values?: string[][];
  }>;
}

async function writeTabsInChunks(
  accessToken: string,
  spreadsheetId: string,
  entries: Array<{ title: string; rows: string[][] }>,
): Promise<void> {
  const ranges: Array<{ range: string; values: string[][] }> = [];

  for (const entry of entries) {
    if (entry.rows.length === 0) continue;
    for (let start = 0; start < entry.rows.length; start += WRITE_CHUNK_ROWS) {
      const slice = entry.rows.slice(start, start + WRITE_CHUNK_ROWS);
      ranges.push({
        range: `${escapeSheetTitle(entry.title)}!A${start + 1}`,
        values: slice,
      });
    }
  }

  for (let i = 0; i < ranges.length; i += WRITE_RANGES_PER_REQUEST) {
    const chunk = ranges.slice(i, i + WRITE_RANGES_PER_REQUEST);
    await sheetsFetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: chunk,
        }),
      },
    );
  }
}

async function applyHeaderFormatting(
  accessToken: string,
  spreadsheetId: string,
  sheetIds: number[],
): Promise<void> {
  const uniqueIds = Array.from(new Set(sheetIds));
  if (uniqueIds.length === 0) return;

  const requests = uniqueIds.flatMap((sheetId) => [
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
        },
        cell: {
          userEnteredFormat: {
            textFormat: { bold: true },
            backgroundColor: { red: 0.9, green: 0.94, blue: 0.92 },
          },
        },
        fields: 'userEnteredFormat(textFormat,backgroundColor)',
      },
    },
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: 'gridProperties.frozenRowCount',
      },
    },
  ]);

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ requests }),
    },
  ).catch(() => {
    // Non-fatal formatting polish error
  });
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string,
): Promise<{
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheetTitles: string[];
  detectedFormat: SheetFormatMode | 'unknown';
  sheetsInfo: Array<{
    sheetId: number;
    title: string;
    rowCount: number;
    columnCount: number;
  }>;
}> {
  const meta = await sheetsFetch<SpreadsheetMetadataResponse>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`,
    accessToken,
  );

  const sheetsInfo = (meta.sheets ?? [])
    .map((s) => ({
      sheetId: s.properties?.sheetId ?? -1,
      title: s.properties?.title ?? '',
      rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      columnCount: s.properties?.gridProperties?.columnCount ?? 26,
    }))
    .filter((s) => Boolean(s.title));

  const sheetTitles = sheetsInfo.map((s) => s.title);

  return {
    spreadsheetId: meta.spreadsheetId || spreadsheetId,
    title: meta.properties?.title || spreadsheetId,
    spreadsheetUrl: meta.spreadsheetUrl || buildSpreadsheetUrl(spreadsheetId),
    sheetTitles,
    detectedFormat: detectSpreadsheetFormat(sheetTitles),
    sheetsInfo,
  };
}

export async function readExistingGasTabs(
  accessToken: string,
  spreadsheetId: string,
  meta?: Awaited<ReturnType<typeof getSpreadsheetMetadata>>,
): Promise<Map<string, string[][]>> {
  const info = meta ?? (await getSpreadsheetMetadata(accessToken, spreadsheetId));
  const titleByLower = new Map(
    info.sheetTitles.map((t) => [t.trim().toLowerCase(), t]),
  );

  const matchedKeys = GAS_SHEET_TITLES.map((t) => t.toLowerCase()).filter((k) =>
    titleByLower.has(k),
  );
  const byLower = new Map<string, string[][]>();
  if (matchedKeys.length === 0) return byLower;

  const queryParams = new URLSearchParams();
  for (const key of matchedKeys) {
    queryParams.append('ranges', escapeSheetTitle(titleByLower.get(key)!));
  }
  queryParams.set('valueRenderOption', 'FORMATTED_VALUE');

  const batchData = await sheetsFetch<BatchGetResponse>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${queryParams.toString()}`,
    accessToken,
  );

  matchedKeys.forEach((key, idx) => {
    byLower.set(key, batchData.valueRanges?.[idx]?.values ?? []);
  });

  return byLower;
}

export async function createBackupSpreadsheet(
  accessToken: string,
  title: string,
  tabs: SheetTabPayload[],
  scopeLabel?: string,
  options?: {
    format?: SheetFormatMode;
    syncMode?: GasSyncMode;
    preservedPasswordsCount?: number;
    newAccountsWithoutPassword?: number;
  },
): Promise<SheetSyncResult> {
  const created = await sheetsFetch<SpreadsheetMetadataResponse>(
    SHEETS_API_BASE,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        properties: { title },
        sheets: tabs.map((tab, index) => ({
          properties: {
            title: tab.title,
            index,
            gridProperties: {
              frozenRowCount: 1,
              rowCount: Math.max(100, tab.rows.length + 20),
              columnCount: Math.max(10, tab.rows[0]?.length ?? 10),
            },
          },
        })),
      }),
    },
  );

  const spreadsheetId = created.spreadsheetId;
  const spreadsheetUrl =
    created.spreadsheetUrl || buildSpreadsheetUrl(spreadsheetId);

  await writeTabsInChunks(accessToken, spreadsheetId, tabs);

  const sheetIds = (created.sheets ?? [])
    .map((s) => s.properties?.sheetId)
    .filter((id): id is number => typeof id === 'number');
  await applyHeaderFormatting(accessToken, spreadsheetId, sheetIds);

  const result: SheetSyncResult = {
    spreadsheetId,
    title: created.properties?.title || title,
    spreadsheetUrl,
    sheetCount: tabs.length,
    totalDataRows: countTotalDataRows(tabs),
    syncedAt: new Date().toISOString(),
    format: options?.format ?? 'backup',
    syncMode: options?.syncMode,
    scopeLabel,
    tabCounts: buildTabCounts(tabs),
    preservedPasswordsCount: options?.preservedPasswordsCount,
    newAccountsWithoutPassword: options?.newAccountsWithoutPassword,
  };
  saveLastSheetSync(result);
  return result;
}

export async function updateBackupSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
  tabs: SheetTabPayload[],
  scopeLabel?: string,
  options?: {
    format?: SheetFormatMode;
    syncMode?: GasSyncMode;
    preservedPasswordsCount?: number;
    newAccountsWithoutPassword?: number;
    preloadedMeta?: Awaited<ReturnType<typeof getSpreadsheetMetadata>>;
  },
): Promise<SheetSyncResult> {
  const meta =
    options?.preloadedMeta ??
    (await getSpreadsheetMetadata(accessToken, spreadsheetId));
  const existingByLower = new Map(
    meta.sheetsInfo.map((info) => [info.title.trim().toLowerCase(), info]),
  );

  const missingTabs = tabs.filter(
    (tab) => !existingByLower.has(tab.title.toLowerCase()),
  );

  const resizeRequests: Array<Record<string, unknown>> = [];
  for (const tab of tabs) {
    const existing = existingByLower.get(tab.title.toLowerCase());
    if (!existing || existing.sheetId < 0) continue;
    const neededRows = Math.max(100, tab.rows.length + 20);
    const neededCols = Math.max(10, tab.rows[0]?.length ?? 10);
    if (existing.rowCount < neededRows || existing.columnCount < neededCols) {
      resizeRequests.push({
        updateSheetProperties: {
          properties: {
            sheetId: existing.sheetId,
            gridProperties: {
              rowCount: Math.max(existing.rowCount, neededRows),
              columnCount: Math.max(existing.columnCount, neededCols),
            },
          },
          fields: 'gridProperties(rowCount,columnCount)',
        },
      });
    }
  }

  const batchRequests: Array<Record<string, unknown>> = [
    ...missingTabs.map((tab) => ({
      addSheet: {
        properties: {
          title: tab.title,
          gridProperties: {
            frozenRowCount: 1,
            rowCount: Math.max(100, tab.rows.length + 20),
            columnCount: Math.max(10, tab.rows[0]?.length ?? 10),
          },
        },
      },
    })),
    ...resizeRequests,
  ];

  const sheetIdsToFormat: number[] = [];

  if (batchRequests.length > 0) {
    const batchRes = await sheetsFetch<{
      replies?: Array<{
        addSheet?: { properties?: { sheetId?: number; title?: string } };
      }>;
    }>(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests: batchRequests }),
      },
    );

    for (const reply of batchRes.replies ?? []) {
      const added = reply.addSheet?.properties;
      if (added?.title) {
        existingByLower.set(added.title.trim().toLowerCase(), {
          sheetId: added.sheetId ?? -1,
          title: added.title,
          rowCount: 1000,
          columnCount: 26,
        });
        if (typeof added.sheetId === 'number') {
          sheetIdsToFormat.push(added.sheetId);
        }
      }
    }
  }

  const targetEntries = tabs.map((tab) => {
    const existing = existingByLower.get(tab.title.toLowerCase());
    if (existing && existing.sheetId >= 0) {
      sheetIdsToFormat.push(existing.sheetId);
    }
    return {
      title: existing?.title || tab.title,
      rows: tab.rows,
    };
  });

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: targetEntries.map((entry) => escapeSheetTitle(entry.title)),
      }),
    },
  );

  await writeTabsInChunks(accessToken, spreadsheetId, targetEntries);
  await applyHeaderFormatting(accessToken, spreadsheetId, sheetIdsToFormat);

  const result: SheetSyncResult = {
    spreadsheetId: meta.spreadsheetId,
    title: meta.title,
    spreadsheetUrl: meta.spreadsheetUrl,
    sheetCount: tabs.length,
    totalDataRows: countTotalDataRows(tabs),
    syncedAt: new Date().toISOString(),
    format: options?.format ?? 'backup',
    syncMode: options?.syncMode,
    scopeLabel,
    tabCounts: buildTabCounts(tabs),
    preservedPasswordsCount: options?.preservedPasswordsCount,
    newAccountsWithoutPassword: options?.newAccountsWithoutPassword,
  };
  saveLastSheetSync(result);
  return result;
}

export async function syncGasSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
  payload: MasterDataExportPayload,
  mode: GasSyncMode = 'merge',
  scopeLabel?: string,
): Promise<SheetSyncResult> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const existingByLower = await readExistingGasTabs(
    accessToken,
    spreadsheetId,
    meta,
  );
  const built = buildGasSheetsData(payload, existingByLower, mode);

  return updateBackupSpreadsheet(
    accessToken,
    spreadsheetId,
    built.tabs,
    scopeLabel,
    {
      format: 'gas',
      syncMode: mode,
      preservedPasswordsCount: built.preservedPasswordsCount,
      newAccountsWithoutPassword: built.newAccountsWithoutPassword,
      preloadedMeta: meta,
    },
  );
}

export async function readBackupSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
): Promise<SheetReadResult> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const titleByLower = new Map(
    meta.sheetTitles.map((t) => [t.trim().toLowerCase(), t]),
  );

  const detected = detectSpreadsheetFormat(meta.sheetTitles);

  // Format A: User's Google Apps Script / Web Kelas (Code.gs) tabs
  if (detected === 'gas') {
    const gasKeys = GAS_SHEET_TITLES.map((t) => t.toLowerCase()).filter((k) =>
      titleByLower.has(k),
    );
    const queryParams = new URLSearchParams();
    for (const key of gasKeys) {
      queryParams.append('ranges', escapeSheetTitle(titleByLower.get(key)!));
    }
    queryParams.set('valueRenderOption', 'FORMATTED_VALUE');

    const batchData = await sheetsFetch<BatchGetResponse>(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${queryParams.toString()}`,
      accessToken,
    );

    const byName = new Map<string, string[][]>();
    gasKeys.forEach((key, idx) => {
      byName.set(key, batchData.valueRanges?.[idx]?.values ?? []);
    });

    const payload: Omit<MasterImportPayload, 'mode'> = {};
    let skippedRows = 0;

    // 1) Students (tab Siswa) — ignore Col B (Password) strictly!
    const studentNameMap = new Map<string, { name: string; className: string }>();
    const siswaData = byName.get('siswa');
    if (siswaData && siswaData.length > 1) {
      payload.students = [];
      for (const row of siswaData.slice(1)) {
        const nisn = asCleanIdString(row[0]);
        const name = asCellString(row[2]);
        const className = asCellString(row[3]);
        const phone = asCleanIdString(row[4]);
        const barcode = asCleanIdString(row[5]);
        if (!nisn || !name) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        studentNameMap.set(nisn.toLowerCase(), { name, className });
        payload.students.push({
          nisn,
          name,
          className,
          phone,
          barcode,
        });
      }
    }

    // 2) Accounts (Admin, Kepsek, Siswa, Guru, Wali) — ignore Col B (Password) strictly!
    const collectedAccounts: NonNullable<MasterImportPayload['sikaduAccounts']> = [];
    for (const role of GAS_ACCOUNT_TABS) {
      const rows = byName.get(role.toLowerCase());
      if (!rows || rows.length <= 1) continue;
      for (const row of rows.slice(1)) {
        const username = asCleanIdString(row[0]);
        const name = asCellString(row[2]);
        if (!username || !name) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        collectedAccounts.push({
          role,
          username,
          name,
          className:
            role === 'Siswa' || role === 'Wali' ? asCellString(row[3]) : '',
          subject: role === 'Guru' ? asCellString(row[3]) : '',
        });
      }
    }
    if (collectedAccounts.length > 0) {
      payload.sikaduAccounts = collectedAccounts;
    }

    // 3) Kehadiran — read both Code.gs columns (A–E) and optional camera detail columns (F–K)
    const hadirData = byName.get('kehadiran');
    if (hadirData && hadirData.length > 1) {
      payload.attendanceLogs = [];
      for (const row of hadirData.slice(1)) {
        const attendanceDate = normalizeSheetDate(row[0]);
        const className = asCellString(row[1]);
        const nisn = asCleanIdString(row[2]);
        const statusCode = asCellString(row[3]) || 'H';
        const keterangan = asCellString(row[4]);
        if (!attendanceDate || !nisn) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        const stuInfo = studentNameMap.get(nisn.toLowerCase());
        const mappedStatus = mapGasCodeToAiStudioStatus(statusCode);
        const rawJamMasuk = row[5] !== undefined ? normalizeSheetTime(row[5]) : '';
        const rawStatusMasuk = row[6] !== undefined ? asCellString(row[6]) : '';
        const rawJamPulang = row[7] !== undefined ? normalizeSheetTime(row[7]) : '';
        const rawStatusPulang = row[8] !== undefined ? asCellString(row[8]) : '';
        const rawMetode = row[9] !== undefined ? asCellString(row[9]) : '';
        const rawStatusWa = row[10] !== undefined ? asCellString(row[10]) : '';

        payload.attendanceLogs.push({
          attendanceDate,
          nisn,
          studentName: stuInfo?.name || nisn,
          className: className || stuInfo?.className || '',
          jamMasuk: rawJamMasuk || '-',
          statusMasuk: rawStatusMasuk || mappedStatus.statusMasuk,
          jamPulang: rawJamPulang || '-',
          statusPulang: rawStatusPulang || mappedStatus.statusPulang,
          metode: rawMetode || 'Web Kelas (Code.gs)',
          statusWa: rawStatusWa || '-',
          keterangan,
        });
      }
    }

    // 4) Catatan_Guru — [Tanggal, Mapel, Kelas, NISN, Catatan, NIP_Guru]
    const notesData = byName.get('catatan_guru');
    if (notesData && notesData.length > 1) {
      payload.teacherNotes = [];
      for (const row of notesData.slice(1)) {
        const noteDate = normalizeSheetDate(row[0]);
        const subject = asCellString(row[1]) || 'Umum';
        const className = asCellString(row[2]);
        const nisn = asCleanIdString(row[3]);
        const noteText = asCellString(row[4]);
        const teacherNip = asCleanIdString(row[5]);
        if (!noteDate || !nisn || !noteText) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        payload.teacherNotes.push({
          noteDate,
          subject,
          className,
          nisn,
          teacherNip,
          noteText,
        });
      }
    }

    return {
      spreadsheetId: meta.spreadsheetId,
      title: meta.title,
      spreadsheetUrl: meta.spreadsheetUrl,
      detectedFormat: 'gas',
      matchedTabs: gasKeys.map((k) => titleByLower.get(k)!),
      skippedRows,
      payload,
    };
  }

  // Format B: Standard 7-tab AI Studio backup spreadsheet
  const wantedNames = [
    'data siswa',
    'jadwal jam',
    'riwayat presensi',
    'akun sikadu',
    'semua user & aktivitas',
    'catatan guru',
    'pengaturan sekolah',
  ];

  const matchedKeys = wantedNames.filter((key) => titleByLower.has(key));
  if (matchedKeys.length === 0) {
    throw new SheetsApiError(
      `Spreadsheet "${meta.title}" tidak memiliki tab Web Kelas (Admin, Kepsek, Siswa, Guru, Wali, Kehadiran, Catatan_Guru) maupun tab backup AI Studio.`,
      400,
    );
  }

  const queryParams = new URLSearchParams();
  for (const key of matchedKeys) {
    queryParams.append('ranges', escapeSheetTitle(titleByLower.get(key)!));
  }
  queryParams.set('valueRenderOption', 'FORMATTED_VALUE');

  const batchData = await sheetsFetch<BatchGetResponse>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${queryParams.toString()}`,
    accessToken,
  );

  const byName = new Map<string, string[][]>();
  matchedKeys.forEach((key, idx) => {
    byName.set(key, batchData.valueRanges?.[idx]?.values ?? []);
  });

  const payload: Omit<MasterImportPayload, 'mode'> = {};
  let skippedRows = 0;

  const studentsData = byName.get('data siswa');
  if (studentsData && studentsData.length > 1) {
    const h = studentsData[0].map(normalizeHeader);
    const iNisn = findColumnIndex(h, ['nisn']);
    const iName = findColumnIndex(h, ['nama siswa', 'nama']);
    const iClass = findColumnIndex(h, ['kelas']);
    const iPhone = findColumnIndex(h, [
      'no wa orang tua',
      'no wa',
      'no hp',
      'telepon',
    ]);
    const iBarcode = findColumnIndex(h, ['kode barcode', 'barcode']);
    if (iNisn >= 0 && iName >= 0) {
      payload.students = [];
      for (const row of studentsData.slice(1)) {
        const nisn = asCleanIdString(row[iNisn]);
        const name = asCellString(row[iName]);
        if (!nisn || !name) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        payload.students.push({
          nisn,
          name,
          className: iClass >= 0 ? asCellString(row[iClass]) : '',
          phone: iPhone >= 0 ? asCleanIdString(row[iPhone]) : '',
          barcode: iBarcode >= 0 ? asCleanIdString(row[iBarcode]) : '',
        });
      }
    }
  }

  const scheduleData = byName.get('jadwal jam');
  if (scheduleData && scheduleData.length > 1) {
    const h = scheduleData[0].map(normalizeHeader);
    const iCode = findColumnIndex(h, ['kode hari', 'day of week']);
    const iDay = findColumnIndex(h, ['hari']);
    const iMasuk = findColumnIndex(h, ['jam masuk', 'masuk']);
    const iPulang = findColumnIndex(h, ['jam pulang', 'pulang']);
    if (iCode >= 0 && iMasuk >= 0 && iPulang >= 0) {
      payload.schedules = [];
      for (const row of scheduleData.slice(1)) {
        const dayOfWeek = Math.round(Number(asCleanIdString(row[iCode])));
        const masuk = normalizeSheetTime(row[iMasuk]);
        const pulang = normalizeSheetTime(row[iPulang]);
        if (
          !Number.isInteger(dayOfWeek) ||
          dayOfWeek < 1 ||
          dayOfWeek > 6 ||
          !masuk ||
          !pulang
        ) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        payload.schedules.push({
          dayOfWeek,
          day: iDay >= 0 ? asCellString(row[iDay]) : '',
          masuk,
          pulang,
        });
      }
    }
  }

  const attData = byName.get('riwayat presensi');
  if (attData && attData.length > 1) {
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
      payload.attendanceLogs = [];
      for (const row of attData.slice(1)) {
        const attendanceDate = normalizeSheetDate(row[iDate]);
        const nisn = asCleanIdString(row[iNisn]);
        if (!attendanceDate || !nisn) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        payload.attendanceLogs.push({
          attendanceDate,
          nisn,
          studentName: iName >= 0 ? asCellString(row[iName]) : '',
          className: iClass >= 0 ? asCellString(row[iClass]) : '',
          jamMasuk: iJm >= 0 ? normalizeSheetTime(row[iJm]) || '-' : '-',
          statusMasuk:
            iSm >= 0 ? asCellString(row[iSm]) || 'HADIR MASUK' : 'HADIR MASUK',
          jamPulang: iJp >= 0 ? normalizeSheetTime(row[iJp]) || '-' : '-',
          statusPulang:
            iSp >= 0
              ? asCellString(row[iSp]) || 'BELUM PULANG'
              : 'BELUM PULANG',
          metode:
            iMetode >= 0
              ? asCellString(row[iMetode]) || 'Restore Google Sheets'
              : 'Restore Google Sheets',
          statusWa: iWa >= 0 ? asCellString(row[iWa]) || '-' : '-',
          keterangan: iKet >= 0 ? asCellString(row[iKet]) : '',
        });
      }
    }
  }

  // Fallback to "Semua User & Aktivitas" when "Akun SIKADU" is missing OR empty (header only)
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
      payload.sikaduAccounts = [];
      for (const row of accData.slice(1)) {
        const source = iSource >= 0 ? asCellString(row[iSource]) : 'SIKADU';
        if (source && source.toLowerCase() === 'presensi') continue;
        const role = asCellString(row[iRole]) as SikaduRole;
        const username = asCleanIdString(row[iUser]);
        const name = asCellString(row[iName]);
        if (!VALID_ROLES.includes(role) || !username || !name) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        payload.sikaduAccounts.push({
          role,
          username,
          name,
          className: iClass >= 0 ? asCellString(row[iClass]) : '',
          subject: iMapel >= 0 ? asCellString(row[iMapel]) : '',
        });
      }
    }
  }

  const notesData = byName.get('catatan guru');
  if (notesData && notesData.length > 1) {
    const h = notesData[0].map(normalizeHeader);
    const iDate = findColumnIndex(h, ['tanggal']);
    const iClass = findColumnIndex(h, ['kelas']);
    const iNisn = findColumnIndex(h, ['nisn']);
    const iMapel = findColumnIndex(h, ['mata pelajaran', 'mapel']);
    const iNip = findColumnIndex(h, ['nip guru', 'nip']);
    const iNote = findColumnIndex(h, ['catatan']);
    if (iDate >= 0 && iNisn >= 0 && iNote >= 0) {
      payload.teacherNotes = [];
      for (const row of notesData.slice(1)) {
        const noteDate = normalizeSheetDate(row[iDate]);
        const nisn = asCleanIdString(row[iNisn]);
        const noteText = asCellString(row[iNote]);
        if (!noteDate || !nisn || !noteText) {
          if (row.some((c) => asCellString(c) !== '')) skippedRows += 1;
          continue;
        }
        payload.teacherNotes.push({
          noteDate,
          className: iClass >= 0 ? asCellString(row[iClass]) : '',
          nisn,
          subject: iMapel >= 0 ? asCellString(row[iMapel]) || 'Umum' : 'Umum',
          teacherNip: iNip >= 0 ? asCleanIdString(row[iNip]) : '',
          noteText,
        });
      }
    }
  }

  const settingsData = byName.get('pengaturan sekolah');
  if (settingsData && settingsData.length > 1) {
    let principalName = '';
    let principalNip = '';
    for (const row of settingsData.slice(1)) {
      const key = normalizeHeader(row[0]);
      const val = asCleanIdString(row[1]);
      if (key === 'nama kepala sekolah' && val !== '-' && val !== '—') {
        principalName = val;
      }
      if (key === 'nip kepala sekolah' && val !== '-' && val !== '—') {
        principalNip = val;
      }
    }
    if (principalName || principalNip) {
      payload.settings = {
        principalName: principalName || undefined,
        principalNip: principalNip || undefined,
      };
    }
  }

  return {
    spreadsheetId: meta.spreadsheetId,
    title: meta.title,
    spreadsheetUrl: meta.spreadsheetUrl,
    detectedFormat: 'backup',
    matchedTabs: matchedKeys.map((k) => titleByLower.get(k)!),
    skippedRows,
    payload,
  };
}
