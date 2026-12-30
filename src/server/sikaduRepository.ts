import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type {
  MasterDataExportPayload,
  MasterExportCounts,
  MasterExportUserSummary,
  MasterImportPayload,
  MasterImportResult,
  ScheduleDay,
  SikaduAccountItem,
  SikaduAttendanceCode,
  SikaduAttendanceItem,
  SikaduBatchStudentReport,
  SikaduClassRecapRow,
  SikaduClassStudentAttendanceState,
  SikaduGlobalRecapRow,
  SikaduNoteItem,
  SikaduRole,
  SikaduStudentOption,
  SikaduStudentPortalData,
  SikaduSyncSummary,
  SikaduUser,
  SikaduWaliAssignment,
} from '../types.ts';
import {
  hashPin,
  verifyPinAgainstHash,
  verifyPlaintextPinConstantTime,
} from './auth.ts';
import {
  createStudent,
  deleteStudent,
  findStudentByCode,
  getAdminPinHash,
  getEffectiveFonnteToken,
  getMysqlPool,
  getPrincipalInfo,
  getSchedules,
  getSchoolLogo,
  isMysqlConfigured,
  listAllAttendanceLogsRaw,
  listStudents,
  readLocalStore,
  savePrincipalInfo,
  saveSchoolLogo,
  updateSchedules,
  updateStudent,
  writeLocalStore,
  type SikaduAccountEntity,
} from './repository.ts';
import { isValidLogoDataUrl, normalizeIdString, sanitizeText } from './sanitize.ts';
import {
  formatIsoToDisplayDate,
  getJakartaNow,
  normalizeDateIso,
  normalizeTimeHHmm,
  normalizeTimeHHmmss,
  timeToSeconds,
} from './time.ts';

const TIME_INPUT_REGEX = /^\d{1,2}:\d{2}(?::\d{2})?$/;

function parseValidatedTimeInput(raw?: string | null): { valid: boolean; value: string } {
  const trimmed = (raw ?? '').toString().trim();
  if (!trimmed || trimmed === '-') {
    return { valid: true, value: '' };
  }
  if (!TIME_INPUT_REGEX.test(trimmed)) {
    return { valid: false, value: '' };
  }
  const normalized = normalizeTimeHHmmss(trimmed);
  const [h, m, s] = normalized.split(':').map((n) => Number.parseInt(n, 10));
  if (
    !Number.isFinite(h) ||
    !Number.isFinite(m) ||
    !Number.isFinite(s) ||
    h < 0 ||
    h > 23 ||
    m < 0 ||
    m > 59 ||
    s < 0 ||
    s > 59
  ) {
    return { valid: false, value: '' };
  }
  return { valid: true, value: normalized };
}

export async function getPresensiScheduleForDate(isoDate: string): Promise<ScheduleDay> {
  const cleanIso = normalizeDateIso(isoDate);
  const schedules = await getSchedules();
  const parsed = new Date(`${cleanIso}T12:00:00Z`);
  const dow = Number.isNaN(parsed.getTime()) ? getJakartaNow().dayOfWeek : parsed.getUTCDay();
  const targetDay = dow === 0 ? 6 : dow;
  return (
    schedules.find((s) => s.dayOfWeek === targetDay) ||
    schedules[0] || { dayOfWeek: 1, day: 'Senin', masuk: '07:00', pulang: '14:00' }
  );
}

export const ALLOWED_SIKADU_ROLES: SikaduRole[] = [
  'Admin',
  'Kepsek',
  'Wali',
  'Guru',
  'Siswa',
];

export function isAllowedSikaduRole(role: string): role is SikaduRole {
  return ALLOWED_SIKADU_ROLES.includes(role as SikaduRole);
}

/**
 * Konversi status Presensi -> kode SIKADU (H / I / S / A)
 */
export function mapStatusToSikaduCode(statusMasuk: string): SikaduAttendanceCode {
  const s = (statusMasuk || '').trim().toUpperCase();
  if (s === 'SAKIT' || s === 'S') return 'S';
  if (s === 'IZIN' || s === 'I') return 'I';
  if (s === 'ALFA' || s === 'ALPHA' || s === 'A') return 'A';
  return 'H';
}

function normalizeSikaduCode(raw: string): SikaduAttendanceCode {
  const s = (raw || '').trim().toUpperCase();
  if (s === 'I' || s === 'IZIN') return 'I';
  if (s === 'S' || s === 'SAKIT') return 'S';
  if (s === 'A' || s === 'ALFA' || s === 'ALPHA') return 'A';
  return 'H';
}

function mapSikaduCodeToPresensi(code: SikaduAttendanceCode): {
  statusMasuk: string;
  statusPulang: string;
} {
  if (code === 'S') return { statusMasuk: 'SAKIT', statusPulang: 'SAKIT' };
  if (code === 'I') return { statusMasuk: 'IZIN', statusPulang: 'IZIN' };
  if (code === 'A') return { statusMasuk: 'ALFA', statusPulang: 'ALFA' };
  return { statusMasuk: 'HADIR MASUK', statusPulang: 'BELUM PULANG' };
}

function sortClassNames(classes: Iterable<string>): string[] {
  return Array.from(classes).sort((a, b) =>
    a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }),
  );
}

function getEnvSikaduAdmin(): { username: string; password: string } | null {
  const username = process.env.SIKADU_ADMIN_USERNAME?.trim() || '';
  const password = process.env.SIKADU_ADMIN_PASSWORD?.trim() || '';
  if (username && password) {
    return { username, password };
  }
  return null;
}

// =========================================================================
// INTERNAL ACCOUNT QUERIES
// =========================================================================
async function listRawAccounts(role?: SikaduRole): Promise<SikaduAccountEntity[]> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const sql = role
      ? `SELECT id, role, username, password_hash, name, class_name, subject FROM sikadu_accounts WHERE role = ? ORDER BY name ASC`
      : `SELECT id, role, username, password_hash, name, class_name, subject FROM sikadu_accounts ORDER BY role ASC, name ASC`;
    const params = role ? [role] : [];
    const [rows] = await pool.execute<RowDataPacket[]>(sql, params);
    return rows.map((r) => ({
      id: Number(r.id),
      role: String(r.role) as SikaduRole,
      username: normalizeIdString(r.username),
      passwordHash: String(r.password_hash ?? ''),
      name: String(r.name ?? '').trim(),
      className: String(r.class_name ?? '').trim(),
      subject: String(r.subject ?? '').trim(),
    }));
  }

  const store = readLocalStore();
  const list = role ? store.sikaduAccounts.filter((a) => a.role === role) : store.sikaduAccounts;
  return [...list].sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

async function findRawAccount(
  role: SikaduRole,
  username: string,
): Promise<SikaduAccountEntity | null> {
  const cleanUser = normalizeIdString(username);
  if (!cleanUser) return null;

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, role, username, password_hash, name, class_name, subject
       FROM sikadu_accounts
       WHERE role = ? AND username = ?
       LIMIT 1`,
      [role, cleanUser],
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: Number(r.id),
      role: String(r.role) as SikaduRole,
      username: normalizeIdString(r.username),
      passwordHash: String(r.password_hash ?? ''),
      name: String(r.name ?? '').trim(),
      className: String(r.class_name ?? '').trim(),
      subject: String(r.subject ?? '').trim(),
    };
  }

  const store = readLocalStore();
  return (
    store.sikaduAccounts.find(
      (a) => a.role === role && a.username.toLowerCase() === cleanUser.toLowerCase(),
    ) ?? null
  );
}

async function upsertRawAccount(params: {
  role: SikaduRole;
  username: string;
  passwordHash?: string;
  name: string;
  className?: string;
  subject?: string;
  oldUsername?: string;
}): Promise<void> {
  const cleanUser = normalizeIdString(params.username);
  const cleanOld = params.oldUsername ? normalizeIdString(params.oldUsername) : cleanUser;
  const cleanName = sanitizeText(params.name, 160);
  const cleanClass = sanitizeText(params.className, 32);
  const cleanSubject = sanitizeText(params.subject, 100);

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const existing = await findRawAccount(params.role, cleanOld);
    if (existing) {
      if (params.passwordHash) {
        await pool.execute(
          `UPDATE sikadu_accounts
           SET username = ?, password_hash = ?, name = ?, class_name = ?, subject = ?
           WHERE id = ?`,
          [cleanUser, params.passwordHash, cleanName, cleanClass, cleanSubject, existing.id],
        );
      } else {
        await pool.execute(
          `UPDATE sikadu_accounts
           SET username = ?, name = ?, class_name = ?, subject = ?
           WHERE id = ?`,
          [cleanUser, cleanName, cleanClass, cleanSubject, existing.id],
        );
      }
      return;
    }

    await pool.execute(
      `INSERT INTO sikadu_accounts (role, username, password_hash, name, class_name, subject)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [params.role, cleanUser, params.passwordHash ?? '', cleanName, cleanClass, cleanSubject],
    );
    return;
  }

  const store = readLocalStore();
  const existing = store.sikaduAccounts.find(
    (a) => a.role === params.role && a.username.toLowerCase() === cleanOld.toLowerCase(),
  );
  if (existing) {
    existing.username = cleanUser;
    existing.name = cleanName;
    existing.className = cleanClass;
    existing.subject = cleanSubject;
    if (params.passwordHash) {
      existing.passwordHash = params.passwordHash;
    }
  } else {
    store.sikaduAccounts.push({
      id: store.nextAccountId++,
      role: params.role,
      username: cleanUser,
      passwordHash: params.passwordHash ?? '',
      name: cleanName,
      className: cleanClass,
      subject: cleanSubject,
    });
  }
  writeLocalStore(store);
}

async function deleteRawAccount(role: SikaduRole, username: string): Promise<boolean> {
  const cleanUser = normalizeIdString(username);
  if (!cleanUser) return false;

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [res] = await pool.execute<ResultSetHeader>(
      `DELETE FROM sikadu_accounts WHERE role = ? AND username = ?`,
      [role, cleanUser],
    );
    return res.affectedRows > 0;
  }

  const store = readLocalStore();
  const prevLen = store.sikaduAccounts.length;
  store.sikaduAccounts = store.sikaduAccounts.filter(
    (a) => !(a.role === role && a.username.toLowerCase() === cleanUser.toLowerCase()),
  );
  if (store.sikaduAccounts.length !== prevLen) {
    writeLocalStore(store);
    return true;
  }
  return false;
}

// =========================================================================
// AUTHENTICATION & FIRST-RUN ADMIN SETUP
// =========================================================================
export async function getSikaduAuthStatus(): Promise<{
  needsSetup: boolean;
  envManaged: boolean;
}> {
  if (getEnvSikaduAdmin()) {
    return { needsSetup: false, envManaged: true };
  }
  const admins = await listRawAccounts('Admin');
  return { needsSetup: admins.length === 0, envManaged: false };
}

export async function setupInitialSikaduAdmin(params: {
  username: string;
  nama: string;
  password: string;
}): Promise<{ success: boolean; user?: SikaduUser; message: string }> {
  if (getEnvSikaduAdmin()) {
    return {
      success: false,
      message: 'Akun Admin SIKADU dikelola melalui environment server.',
    };
  }

  const existingAdmins = await listRawAccounts('Admin');
  if (existingAdmins.length > 0) {
    return {
      success: false,
      message: 'Akun Admin SIKADU sudah dibuat. Silakan login.',
    };
  }

  const username = normalizeIdString(params.username);
  const nama = sanitizeText(params.nama, 160);
  const password = (params.password || '').trim();

  if (!username || username.length < 3) {
    return { success: false, message: 'Username Admin minimal 3 karakter.' };
  }
  if (!nama) {
    return { success: false, message: 'Nama lengkap Admin wajib diisi.' };
  }
  if (password.length < 4 || password.length > 64) {
    return { success: false, message: 'Password Admin minimal 4 karakter.' };
  }

  await upsertRawAccount({
    role: 'Admin',
    username,
    passwordHash: hashPin(password),
    name: nama,
  });

  return {
    success: true,
    user: { role: 'Admin', username, nama },
    message: 'Akun Admin SIKADU berhasil dibuat.',
  };
}

export async function getSikaduAdminOverview(): Promise<{
  envManaged: boolean;
  envUsername: string | null;
  admins: Array<{ username: string; nama: string; hasPassword: boolean }>;
}> {
  const envAdmin = getEnvSikaduAdmin();
  const admins = await listRawAccounts('Admin');
  return {
    envManaged: Boolean(envAdmin),
    envUsername: envAdmin ? envAdmin.username : null,
    admins: admins.map((a) => ({
      username: a.username,
      nama: a.name,
      hasPassword: Boolean(a.passwordHash),
    })),
  };
}

export async function resetOrCreateSikaduAdmin(params: {
  username: string;
  nama?: string;
  newPassword: string;
}): Promise<{ success: boolean; message: string }> {
  if (getEnvSikaduAdmin()) {
    return {
      success: false,
      message: 'Akun Admin SIKADU sedang dikelola melalui environment server.',
    };
  }

  const username = normalizeIdString(params.username);
  const newPassword = (params.newPassword || '').trim();
  const cleanName = sanitizeText(params.nama || '', 160);

  if (!username || username.length < 3) {
    return { success: false, message: 'Username Admin SIKADU minimal 3 karakter.' };
  }
  if (newPassword.length < 4 || newPassword.length > 64) {
    return { success: false, message: 'Password Admin SIKADU baru minimal 4 karakter.' };
  }

  const existing = await findRawAccount('Admin', username);
  await upsertRawAccount({
    role: 'Admin',
    username: existing ? existing.username : username,
    passwordHash: hashPin(newPassword),
    name: cleanName || existing?.name || 'Administrator SIKADU',
  });

  return {
    success: true,
    message: existing
      ? `Password Admin SIKADU (${existing.username}) berhasil direset!`
      : `Akun Admin SIKADU (${username}) berhasil dibuat!`,
  };
}

export async function authenticateSikaduUser(
  usernameInput: string,
  passwordInput: string,
): Promise<{ success: boolean; user?: SikaduUser; message?: string }> {
  const cleanUser = normalizeIdString(usernameInput);
  const cleanPass = (passwordInput || '').trim();

  if (!cleanUser || !cleanPass) {
    return { success: false, message: 'Silakan isi Username/NISN/NIP dan Password!' };
  }

  // 1. Cek Admin dari environment server (prioritas tertinggi)
  const envAdmin = getEnvSikaduAdmin();
  if (
    envAdmin &&
    verifyPlaintextPinConstantTime(cleanUser, envAdmin.username) &&
    verifyPlaintextPinConstantTime(cleanPass, envAdmin.password)
  ) {
    return {
      success: true,
      user: {
        role: 'Admin',
        username: envAdmin.username,
        nama: 'Administrator SIKADU',
      },
    };
  }

  // 2. Cek role staf: Admin -> Kepsek -> Wali -> Guru
  const staffRoles: SikaduRole[] = ['Admin', 'Kepsek', 'Wali', 'Guru'];
  for (const role of staffRoles) {
    const acc = await findRawAccount(role, cleanUser);
    if (acc && acc.passwordHash && verifyPinAgainstHash(cleanPass, acc.passwordHash)) {
      return {
        success: true,
        user: {
          role: acc.role,
          username: acc.username,
          nama: acc.name,
          kelas: acc.className || undefined,
          mapel: acc.subject || undefined,
        },
      };
    }
  }

  // 3. Cek Siswa (tersinkron dengan master data students di Presensi)
  const student = await findStudentByCode(cleanUser);
  const siswaAccount = await findRawAccount('Siswa', student ? student.nisn : cleanUser);

  if (student && (!siswaAccount || !siswaAccount.passwordHash)) {
    return {
      success: false,
      message:
        'NISN Anda terdaftar di Presensi, namun password SIKADU belum diatur oleh Admin.',
    };
  }

  if (siswaAccount && siswaAccount.passwordHash) {
    if (verifyPinAgainstHash(cleanPass, siswaAccount.passwordHash)) {
      return {
        success: true,
        user: {
          role: 'Siswa',
          username: student ? student.nisn : siswaAccount.username,
          nama: student ? student.name : siswaAccount.name,
          kelas: student ? student.className : siswaAccount.className,
        },
      };
    }
  }

  return { success: false, message: 'Username / NISN / NIP atau Password salah!' };
}

// =========================================================================
// SHARED LOOKUPS (Synchronized with Presensi students)
// =========================================================================
export async function getSikaduClassList(): Promise<string[]> {
  const students = await listStudents();
  const classes = new Set<string>();
  for (const s of students) {
    if (s.className) classes.add(s.className.trim());
  }
  const waliList = await listRawAccounts('Wali');
  for (const w of waliList) {
    if (w.className) classes.add(w.className.trim());
  }
  return sortClassNames(classes);
}

export async function getSikaduStudentsByClass(
  className: string,
): Promise<SikaduStudentOption[]> {
  const target = (className || '').trim().toLowerCase();
  const [students, siswaAccounts] = await Promise.all([
    listStudents(),
    listRawAccounts('Siswa'),
  ]);
  const passMap = new Map<string, boolean>();
  for (const acc of siswaAccounts) {
    passMap.set(acc.username.toLowerCase(), Boolean(acc.passwordHash));
  }

  return students
    .filter((s) => !target || s.className.trim().toLowerCase() === target)
    .map((s) => ({
      nisn: s.nisn,
      nama: s.name,
      kelas: s.className,
      phone: s.phone,
      hasPassword: passMap.get(s.nisn.toLowerCase()) ?? false,
    }));
}

async function getTeacherNameMap(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const [guruList, waliList] = await Promise.all([
    listRawAccounts('Guru'),
    listRawAccounts('Wali'),
  ]);
  for (const g of guruList) {
    map.set(g.username.toLowerCase(), g.name);
  }
  for (const w of waliList) {
    if (!map.has(w.username.toLowerCase())) {
      map.set(w.username.toLowerCase(), w.name);
    }
  }
  return map;
}

async function getStudentInfoMap(): Promise<Map<string, { nama: string; kelas: string }>> {
  const map = new Map<string, { nama: string; kelas: string }>();
  const students = await listStudents();
  for (const s of students) {
    map.set(s.nisn.toLowerCase(), { nama: s.name, kelas: s.className });
  }
  return map;
}

// =========================================================================
// ATTENDANCE HELPERS (Direct read/write on Presensi attendance_logs)
// =========================================================================
interface RawAttendanceRow {
  id: number;
  isoDate: string;
  studentId: number | null;
  nisn: string;
  studentName: string;
  className: string;
  jamMasuk: string;
  statusMasuk: string;
  jamPulang: string;
  statusPulang: string;
  metode: string;
  statusWa: string;
  keterangan: string;
}

async function listRawAttendanceLogs(filters?: {
  isoDate?: string;
  nisn?: string;
  className?: string;
}): Promise<RawAttendanceRow[]> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const where: string[] = [];
    const params: string[] = [];

    if (filters?.isoDate) {
      where.push('attendance_date = ?');
      params.push(filters.isoDate);
    }
    if (filters?.nisn) {
      where.push('nisn = ?');
      params.push(filters.nisn);
    }
    if (filters?.className) {
      where.push('class_name = ?');
      params.push(filters.className);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendance_date, student_id, nisn, student_name, class_name,
              jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan
       FROM attendance_logs
       ${whereSql}
       ORDER BY attendance_date DESC, id DESC`,
      params,
    );

    return rows.map((r) => ({
      id: Number(r.id),
      isoDate: String(r.attendance_date),
      studentId: r.student_id ? Number(r.student_id) : null,
      nisn: normalizeIdString(r.nisn),
      studentName: String(r.student_name ?? '').trim(),
      className: String(r.class_name ?? '').trim(),
      jamMasuk: String(r.jam_masuk ?? '-'),
      statusMasuk: String(r.status_masuk ?? 'HADIR MASUK'),
      jamPulang: String(r.jam_pulang ?? '-'),
      statusPulang: String(r.status_pulang ?? 'BELUM PULANG'),
      metode: String(r.metode ?? '-'),
      statusWa: String(r.status_wa ?? '-'),
      keterangan: String(r.keterangan ?? ''),
    }));
  }

  const store = readLocalStore();
  return store.attendanceLogs
    .filter((l) => {
      if (filters?.isoDate && l.attendanceDate !== filters.isoDate) return false;
      if (filters?.nisn && l.nisn.toLowerCase() !== filters.nisn.toLowerCase()) return false;
      if (filters?.className && l.className.toLowerCase() !== filters.className.toLowerCase()) {
        return false;
      }
      return true;
    })
    .map((l) => ({
      id: l.id,
      isoDate: l.attendanceDate,
      studentId: l.studentId,
      nisn: l.nisn,
      studentName: l.studentName,
      className: l.className,
      jamMasuk: l.jamMasuk,
      statusMasuk: l.statusMasuk,
      jamPulang: l.jamPulang,
      statusPulang: l.statusPulang,
      metode: l.metode,
      statusWa: l.statusWa,
      keterangan: l.keterangan,
    }))
    .sort((a, b) => {
      if (a.isoDate !== b.isoDate) return b.isoDate.localeCompare(a.isoDate);
      return b.id - a.id;
    });
}

function toSikaduAttendanceItem(
  row: RawAttendanceRow,
  studentMap: Map<string, { nama: string; kelas: string }>,
): SikaduAttendanceItem {
  const info = studentMap.get(row.nisn.toLowerCase());
  return {
    id: row.id,
    rawDate: row.isoDate,
    tanggal: formatIsoToDisplayDate(row.isoDate),
    kelas: info?.kelas || row.className || '-',
    nisn: row.nisn,
    namaSiswa: info?.nama || row.studentName || 'Siswa Tidak Ditemukan',
    status: mapStatusToSikaduCode(row.statusMasuk),
    statusPresensi: row.statusMasuk,
    jamMasuk: row.jamMasuk,
    jamPulang: row.jamPulang,
    metode: row.metode,
    keterangan: row.keterangan,
  };
}

// =========================================================================
// TEACHER NOTES REPOSITORY
// =========================================================================
async function listRawNotes(filters?: {
  nisn?: string;
  className?: string;
}): Promise<
  Array<{
    id: number;
    isoDate: string;
    subject: string;
    className: string;
    nisn: string;
    noteText: string;
    teacherNip: string;
  }>
> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const where: string[] = [];
    const params: string[] = [];
    if (filters?.nisn) {
      where.push('nisn = ?');
      params.push(filters.nisn);
    }
    if (filters?.className) {
      where.push('class_name = ?');
      params.push(filters.className);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(note_date, '%Y-%m-%d') AS note_date, subject, class_name, nisn, note_text, teacher_nip
       FROM teacher_notes
       ${whereSql}
       ORDER BY note_date DESC, id DESC`,
      params,
    );
    return rows.map((r) => ({
      id: Number(r.id),
      isoDate: String(r.note_date),
      subject: String(r.subject ?? '').trim(),
      className: String(r.class_name ?? '').trim(),
      nisn: normalizeIdString(r.nisn),
      noteText: String(r.note_text ?? ''),
      teacherNip: normalizeIdString(r.teacher_nip),
    }));
  }

  const store = readLocalStore();
  return store.teacherNotes
    .filter((n) => {
      if (filters?.nisn && n.nisn.toLowerCase() !== filters.nisn.toLowerCase()) return false;
      if (filters?.className && n.className.toLowerCase() !== filters.className.toLowerCase()) {
        return false;
      }
      return true;
    })
    .map((n) => ({
      id: n.id,
      isoDate: n.noteDate,
      subject: n.subject,
      className: n.className,
      nisn: n.nisn,
      noteText: n.noteText,
      teacherNip: n.teacherNip,
    }))
    .sort((a, b) => {
      if (a.isoDate !== b.isoDate) return b.isoDate.localeCompare(a.isoDate);
      return b.id - a.id;
    });
}

export async function createTeacherNote(params: {
  tanggal?: string;
  mapel: string;
  kelas: string;
  nisn: string;
  catatan: string;
  nipGuru: string;
}): Promise<{ success: boolean; message: string }> {
  const cleanNisn = normalizeIdString(params.nisn);
  const cleanNote = sanitizeText(params.catatan, 1000);
  if (!cleanNisn || !cleanNote) {
    return { success: false, message: 'Siswa dan isi catatan wajib diisi.' };
  }

  const student = await findStudentByCode(cleanNisn);
  if (!student) {
    return { success: false, message: 'Data siswa tidak ditemukan di master Presensi.' };
  }

  const isoDate = normalizeDateIso(params.tanggal);
  const subject = sanitizeText(params.mapel, 100) || 'Umum';
  const className = student.className || sanitizeText(params.kelas, 32);
  const teacherNip = normalizeIdString(params.nipGuru);

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    await pool.execute(
      `INSERT INTO teacher_notes (note_date, subject, class_name, nisn, note_text, teacher_nip)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [isoDate, subject, className, student.nisn, cleanNote, teacherNip],
    );
  } else {
    const store = readLocalStore();
    store.teacherNotes.push({
      id: store.nextNoteId++,
      noteDate: isoDate,
      subject,
      className,
      nisn: student.nisn,
      noteText: cleanNote,
      teacherNip,
    });
    writeLocalStore(store);
  }

  return { success: true, message: 'Catatan perilaku siswa berhasil disimpan!' };
}

export async function createTeacherNotesBatch(params: {
  tanggal?: string;
  mapel: string;
  nipGuru: string;
  entries: Array<{ nisn: string; kelas?: string; catatan: string }>;
}): Promise<{ success: boolean; count: number; message: string }> {
  if (!Array.isArray(params.entries) || params.entries.length === 0) {
    return { success: false, count: 0, message: 'Data catatan kosong.' };
  }

  const isoDate = normalizeDateIso(params.tanggal);
  const subject = sanitizeText(params.mapel, 100) || 'Umum';
  const teacherNip = normalizeIdString(params.nipGuru);
  const studentMap = await getStudentInfoMap();

  const validEntries: Array<{ nisn: string; className: string; noteText: string }> = [];
  for (const item of params.entries) {
    const cleanNisn = normalizeIdString(item.nisn);
    const cleanNote = sanitizeText(item.catatan, 1000);
    if (!cleanNisn || !cleanNote) continue;
    const info = studentMap.get(cleanNisn.toLowerCase());
    if (!info) continue;
    validEntries.push({
      nisn: cleanNisn,
      className: info.kelas || sanitizeText(item.kelas, 32),
      noteText: cleanNote,
    });
  }

  if (validEntries.length === 0) {
    return {
      success: false,
      count: 0,
      message: 'Tidak ada catatan valid yang diisi untuk disimpan.',
    };
  }

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    for (const row of validEntries) {
      await pool.execute(
        `INSERT INTO teacher_notes (note_date, subject, class_name, nisn, note_text, teacher_nip)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [isoDate, subject, row.className, row.nisn, row.noteText, teacherNip],
      );
    }
  } else {
    const store = readLocalStore();
    for (const row of validEntries) {
      store.teacherNotes.push({
        id: store.nextNoteId++,
        noteDate: isoDate,
        subject,
        className: row.className,
        nisn: row.nisn,
        noteText: row.noteText,
        teacherNip,
      });
    }
    writeLocalStore(store);
  }

  return {
    success: true,
    count: validEntries.length,
    message: `${validEntries.length} catatan siswa berhasil disimpan secara massal!`,
  };
}

export async function listSikaduNotes(): Promise<SikaduNoteItem[]> {
  const [rawNotes, studentMap, teacherMap] = await Promise.all([
    listRawNotes(),
    getStudentInfoMap(),
    getTeacherNameMap(),
  ]);

  return rawNotes.map((n) => {
    const studentInfo = studentMap.get(n.nisn.toLowerCase());
    const teacherName = teacherMap.get(n.teacherNip.toLowerCase()) || n.teacherNip || 'Guru Mapel';
    return {
      id: n.id,
      rawDate: n.isoDate,
      tanggal: formatIsoToDisplayDate(n.isoDate),
      mapel: n.subject,
      kelas: n.className || studentInfo?.kelas || '-',
      nisn: n.nisn,
      namaSiswa: studentInfo?.nama || 'Siswa Tidak Ditemukan',
      namaGuru: teacherName,
      teacherNip: n.teacherNip,
      catatan: n.noteText,
    };
  });
}

export async function updateTeacherNote(
  id: number,
  newCatatan: string,
): Promise<{ success: boolean; message: string }> {
  const cleanNote = sanitizeText(newCatatan, 1000);
  if (!cleanNote) {
    return { success: false, message: 'Catatan tidak boleh kosong!' };
  }

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [res] = await pool.execute<ResultSetHeader>(
      `UPDATE teacher_notes SET note_text = ? WHERE id = ?`,
      [cleanNote, id],
    );
    if (res.affectedRows === 0) {
      return { success: false, message: 'Catatan tidak ditemukan.' };
    }
    return { success: true, message: 'Catatan berhasil diperbarui.' };
  }

  const store = readLocalStore();
  const item = store.teacherNotes.find((n) => n.id === id);
  if (!item) {
    return { success: false, message: 'Catatan tidak ditemukan.' };
  }
  item.noteText = cleanNote;
  writeLocalStore(store);
  return { success: true, message: 'Catatan berhasil diperbarui.' };
}

export async function deleteTeacherNote(
  id: number,
): Promise<{ success: boolean; message: string }> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [res] = await pool.execute<ResultSetHeader>(
      `DELETE FROM teacher_notes WHERE id = ?`,
      [id],
    );
    if (res.affectedRows === 0) {
      return { success: false, message: 'Catatan tidak ditemukan.' };
    }
    return { success: true, message: 'Catatan berhasil dihapus.' };
  }

  const store = readLocalStore();
  const prevLen = store.teacherNotes.length;
  store.teacherNotes = store.teacherNotes.filter((n) => n.id !== id);
  if (store.teacherNotes.length === prevLen) {
    return { success: false, message: 'Catatan tidak ditemukan.' };
  }
  writeLocalStore(store);
  return { success: true, message: 'Catatan berhasil dihapus.' };
}

export async function deleteTeacherNotesBatch(ids: number[]): Promise<number> {
  const uniqueIds = Array.from(
    new Set(ids.filter((n) => Number.isInteger(n) && n > 0)),
  );
  if (uniqueIds.length === 0) return 0;

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    let deletedCount = 0;
    const chunkSize = 500;
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const chunk = uniqueIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const [res] = await pool.execute<ResultSetHeader>(
        `DELETE FROM teacher_notes WHERE id IN (${placeholders})`,
        chunk,
      );
      deletedCount += res.affectedRows;
    }
    return deletedCount;
  }

  const targetSet = new Set(uniqueIds);
  const store = readLocalStore();
  const prevLen = store.teacherNotes.length;
  store.teacherNotes = store.teacherNotes.filter((n) => !targetSet.has(n.id));
  const deletedCount = prevLen - store.teacherNotes.length;
  if (deletedCount > 0) {
    writeLocalStore(store);
  }
  return deletedCount;
}

// =========================================================================
// STUDENT PORTAL, WALI KELAS, & KEPSEK REPORTS (SYNCED WITH PRESENSI)
// =========================================================================
export async function getSikaduStudentPortalData(
  nisnInput: string,
): Promise<SikaduStudentPortalData> {
  const cleanNisn = normalizeIdString(nisnInput);
  const [student, rawNotes, rawLogs, teacherMap] = await Promise.all([
    findStudentByCode(cleanNisn),
    listRawNotes({ nisn: cleanNisn }),
    listRawAttendanceLogs({ nisn: cleanNisn }),
    getTeacherNameMap(),
  ]);

  const studentMap = new Map<string, { nama: string; kelas: string }>();
  if (student) {
    studentMap.set(student.nisn.toLowerCase(), { nama: student.name, kelas: student.className });
  }

  const catatan: SikaduNoteItem[] = rawNotes.map((n) => ({
    id: n.id,
    rawDate: n.isoDate,
    tanggal: formatIsoToDisplayDate(n.isoDate),
    mapel: n.subject,
    kelas: n.className || student?.className || '-',
    nisn: n.nisn,
    namaSiswa: student?.name || '-',
    namaGuru: teacherMap.get(n.teacherNip.toLowerCase()) || 'Guru Mapel',
    teacherNip: n.teacherNip,
    catatan: n.noteText,
  }));

  const kehadiran = rawLogs.map((l) => toSikaduAttendanceItem(l, studentMap));

  return {
    siswa: {
      nisn: student?.nisn ?? cleanNisn,
      nama: student?.name ?? '-',
      kelas: student?.className ?? '-',
    },
    catatan,
    kehadiran,
  };
}

export async function getClassAttendanceStateForDate(
  className: string,
  dateInput?: string,
): Promise<{
  isoDate: string;
  date: string;
  schedule: ScheduleDay;
  students: SikaduClassStudentAttendanceState[];
}> {
  const isoDate = normalizeDateIso(dateInput);
  const targetKelas = (className || '').trim().toLowerCase();
  const [allStudents, dateLogs, schedule] = await Promise.all([
    listStudents(),
    listRawAttendanceLogs({ isoDate }),
    getPresensiScheduleForDate(isoDate),
  ]);

  const logByNisn = new Map<string, RawAttendanceRow>();
  for (const log of dateLogs) {
    logByNisn.set(log.nisn.toLowerCase(), log);
  }

  const students = allStudents
    .filter((s) => s.className.trim().toLowerCase() === targetKelas)
    .map((s) => {
      const log = logByNisn.get(s.nisn.toLowerCase());
      if (!log) {
        return {
          nisn: s.nisn,
          nama: s.name,
          status: 'H' as SikaduAttendanceCode,
          statusPresensi: 'BELUM ABSEN',
          jamMasuk: '-',
          jamPulang: '-',
          metode: '-',
          keterangan: '',
          hasRecord: false,
        };
      }
      return {
        nisn: s.nisn,
        nama: s.name,
        status: mapStatusToSikaduCode(log.statusMasuk),
        statusPresensi: log.statusMasuk,
        jamMasuk: log.jamMasuk,
        jamPulang: log.jamPulang,
        metode: log.metode,
        keterangan: log.keterangan,
        hasRecord: true,
      };
    });

  return {
    isoDate,
    date: formatIsoToDisplayDate(isoDate),
    schedule,
    students,
  };
}

/**
 * Simpan/sinkronkan presensi massal Wali Kelas langsung ke attendance_logs (Presensi).
 * Jika siswa sudah melakukan scan QR pada hari tersebut dan status tetap 'H',
 * jam masuk, jam pulang, status terlambat, metode scan, dan status WA tetap terjaga.
 */
export async function saveWaliMassAttendance(params: {
  className: string;
  dateInput?: string;
  entries: Array<{
    nisn: string;
    status: string;
    keterangan?: string;
    jamMasuk?: string;
    jamPulang?: string;
  }>;
}): Promise<{ success: boolean; savedCount: number; preservedScanCount: number; message: string }> {
  const targetKelas = (params.className || '').trim();
  if (!targetKelas) {
    return {
      success: false,
      savedCount: 0,
      preservedScanCount: 0,
      message: 'Kelas wali tidak valid.',
    };
  }
  if (!Array.isArray(params.entries) || params.entries.length === 0) {
    return {
      success: false,
      savedCount: 0,
      preservedScanCount: 0,
      message: 'Data presensi kosong.',
    };
  }

  const isoDate = normalizeDateIso(params.dateInput);
  const displayDate = formatIsoToDisplayDate(isoDate);

  const [allStudents, dateLogs, schedule] = await Promise.all([
    listStudents(),
    listRawAttendanceLogs({ isoDate }),
    getPresensiScheduleForDate(isoDate),
  ]);
  const maxMasukStr = normalizeTimeHHmmss(schedule.masuk);
  const maxMasukSec = timeToSeconds(maxMasukStr);
  const defaultPulangStr = normalizeTimeHHmmss(schedule.pulang);

  const studentByNisn = new Map(allStudents.map((s) => [s.nisn.toLowerCase(), s]));
  const logByNisn = new Map(dateLogs.map((l) => [l.nisn.toLowerCase(), l]));

  let savedCount = 0;
  let preservedScanCount = 0;

  for (const item of params.entries) {
    const cleanNisn = normalizeIdString(item.nisn);
    const student = studentByNisn.get(cleanNisn.toLowerCase());
    if (!student || student.className.trim().toLowerCase() !== targetKelas.toLowerCase()) {
      continue;
    }

    const code = normalizeSikaduCode(item.status);
    const ket = sanitizeText(item.keterangan, 500);
    const existing = logByNisn.get(student.nisn.toLowerCase());

    const parsedMasuk = parseValidatedTimeInput(item.jamMasuk);
    const parsedPulang = parseValidatedTimeInput(item.jamPulang);
    if (!parsedMasuk.valid || !parsedPulang.valid) {
      return {
        success: false,
        savedCount: 0,
        preservedScanCount: 0,
        message: `Format jam masuk/pulang tidak valid untuk siswa ${student.name}. Gunakan format HH:mm.`,
      };
    }

    const hadQrScan =
      existing &&
      (existing.jamMasuk !== '-' || existing.jamPulang !== '-') &&
      ['HADIR MASUK', 'TERLAMBAT MASUK', 'TIDAK ABSEN MASUK'].includes(existing.statusMasuk);

    const existingMasukHHmm =
      existing && existing.jamMasuk && existing.jamMasuk !== '-'
        ? normalizeTimeHHmmss(existing.jamMasuk).slice(0, 5)
        : '';
    const existingPulangHHmm =
      existing && existing.jamPulang && existing.jamPulang !== '-'
        ? normalizeTimeHHmmss(existing.jamPulang).slice(0, 5)
        : '';

    const masukChanged =
      Boolean(parsedMasuk.value) && parsedMasuk.value.slice(0, 5) !== existingMasukHHmm;
    const pulangChanged =
      parsedPulang.value.slice(0, 5) !== existingPulangHHmm &&
      (Boolean(parsedPulang.value) || Boolean(existingPulangHHmm));
    const hasCustomTimeOverride =
      (item.jamMasuk !== undefined || item.jamPulang !== undefined) &&
      (masukChanged || pulangChanged);

    let jamMasukVal = '-';
    let statusMasukVal = 'HADIR MASUK';
    let jamPulangVal = '-';
    let statusPulangVal = 'BELUM PULANG';
    let metodeVal = 'Input Wali SIKADU';
    let statusWaVal = student.phone ? 'Input Wali SIKADU' : 'No WA Kosong';

    if (code === 'H' && hadQrScan && existing && !hasCustomTimeOverride) {
      // Pertahankan timestamp & status terlambat dari scan QR Presensi
      jamMasukVal = existing.jamMasuk;
      statusMasukVal = existing.statusMasuk;
      jamPulangVal = existing.jamPulang;
      statusPulangVal = existing.statusPulang;
      metodeVal = existing.metode;
      statusWaVal = existing.statusWa;
      preservedScanCount++;
    } else if (code === 'H') {
      if (parsedMasuk.value) {
        jamMasukVal =
          existing &&
          existing.jamMasuk &&
          existing.jamMasuk !== '-' &&
          parsedMasuk.value.slice(0, 5) === existingMasukHHmm
            ? existing.jamMasuk
            : parsedMasuk.value;
      } else if (existing && existing.jamMasuk && existing.jamMasuk !== '-') {
        jamMasukVal = existing.jamMasuk;
      } else {
        jamMasukVal = maxMasukStr || '07:00:00';
      }

      const masukSec = timeToSeconds(jamMasukVal);
      if (
        hadQrScan &&
        existing &&
        !masukChanged &&
        existing.statusMasuk === 'TERLAMBAT MASUK'
      ) {
        statusMasukVal = 'TERLAMBAT MASUK';
      } else if (maxMasukSec >= 0 && masukSec > maxMasukSec) {
        statusMasukVal = 'TERLAMBAT MASUK';
      } else {
        statusMasukVal = 'HADIR MASUK';
      }

      if (item.jamPulang !== undefined) {
        if (parsedPulang.value) {
          jamPulangVal =
            existing &&
            existing.jamPulang &&
            existing.jamPulang !== '-' &&
            parsedPulang.value.slice(0, 5) === existingPulangHHmm
              ? existing.jamPulang
              : parsedPulang.value;
          statusPulangVal = 'HADIR PULANG';
        } else {
          jamPulangVal = '-';
          statusPulangVal = 'BELUM PULANG';
        }
      } else if (existing && existing.jamPulang && existing.jamPulang !== '-') {
        jamPulangVal = existing.jamPulang;
        statusPulangVal = existing.statusPulang || 'HADIR PULANG';
      } else if (defaultPulangStr) {
        jamPulangVal = defaultPulangStr;
        statusPulangVal = 'HADIR PULANG';
      }

      if (hadQrScan && existing && !masukChanged) {
        metodeVal = existing.metode;
        statusWaVal = existing.statusWa;
        preservedScanCount++;
      }
    } else {
      const mapped = mapSikaduCodeToPresensi(code);
      statusMasukVal = mapped.statusMasuk;
      statusPulangVal = mapped.statusPulang;
    }

    if (isMysqlConfigured()) {
      const pool = await getMysqlPool();
      await pool.execute(
        `INSERT INTO attendance_logs
         (attendance_date, student_id, nisn, student_name, class_name, jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           student_id = VALUES(student_id),
           student_name = VALUES(student_name),
           class_name = VALUES(class_name),
           jam_masuk = VALUES(jam_masuk),
           status_masuk = VALUES(status_masuk),
           jam_pulang = VALUES(jam_pulang),
           status_pulang = VALUES(status_pulang),
           metode = VALUES(metode),
           status_wa = VALUES(status_wa),
           keterangan = VALUES(keterangan)`,
        [
          isoDate,
          student.id,
          student.nisn,
          student.name,
          student.className,
          jamMasukVal,
          statusMasukVal,
          jamPulangVal,
          statusPulangVal,
          metodeVal,
          statusWaVal,
          ket,
        ],
      );
    } else {
      const store = readLocalStore();
      const target = store.attendanceLogs.find(
        (l) => l.attendanceDate === isoDate && l.nisn.toLowerCase() === student.nisn.toLowerCase(),
      );
      if (target) {
        target.studentId = student.id;
        target.studentName = student.name;
        target.className = student.className;
        target.jamMasuk = jamMasukVal;
        target.statusMasuk = statusMasukVal;
        target.jamPulang = jamPulangVal;
        target.statusPulang = statusPulangVal;
        target.metode = metodeVal;
        target.statusWa = statusWaVal;
        target.keterangan = ket;
      } else {
        store.attendanceLogs.push({
          id: store.nextLogId++,
          attendanceDate: isoDate,
          studentId: student.id,
          nisn: student.nisn,
          studentName: student.name,
          className: student.className,
          jamMasuk: jamMasukVal,
          statusMasuk: statusMasukVal,
          jamPulang: jamPulangVal,
          statusPulang: statusPulangVal,
          metode: metodeVal,
          statusWa: statusWaVal,
          keterangan: ket,
        });
      }
      writeLocalStore(store);
    }
    savedCount++;
  }

  const scanInfo =
    preservedScanCount > 0
      ? ` (${preservedScanCount} data jam scan QR tetap dipertahankan).`
      : '';

  return {
    success: true,
    savedCount,
    preservedScanCount,
    message: `Presensi kelas ${targetKelas} tanggal ${displayDate} berhasil disinkronkan (${savedCount} siswa)${scanInfo}`,
  };
}

export async function getClassRecapReport(className: string): Promise<SikaduClassRecapRow[]> {
  const targetKelas = (className || '').trim().toLowerCase();
  const [allStudents, rawLogs, rawNotes] = await Promise.all([
    listStudents(),
    listRawAttendanceLogs(),
    listRawNotes(),
  ]);

  const classStudents = allStudents.filter(
    (s) => s.className.trim().toLowerCase() === targetKelas,
  );

  const logsByNisn = new Map<string, RawAttendanceRow[]>();
  for (const l of rawLogs) {
    const key = l.nisn.toLowerCase();
    const arr = logsByNisn.get(key) ?? [];
    arr.push(l);
    logsByNisn.set(key, arr);
  }

  const notesByNisn = new Map<string, string[]>();
  for (const n of rawNotes) {
    const key = n.nisn.toLowerCase();
    const arr = notesByNisn.get(key) ?? [];
    arr.push(`(${formatIsoToDisplayDate(n.isoDate)}) [${n.subject}]: ${n.noteText}`);
    notesByNisn.set(key, arr);
  }

  return classStudents.map((s) => {
    const logs = logsByNisn.get(s.nisn.toLowerCase()) ?? [];
    let h = 0;
    let i = 0;
    let sCount = 0;
    let a = 0;
    let terlambat = 0;
    for (const l of logs) {
      const code = mapStatusToSikaduCode(l.statusMasuk);
      if (code === 'H') h++;
      else if (code === 'I') i++;
      else if (code === 'S') sCount++;
      else if (code === 'A') a++;
      if (l.statusMasuk === 'TERLAMBAT MASUK') terlambat++;
    }
    const notes = notesByNisn.get(s.nisn.toLowerCase()) ?? [];
    return {
      nisn: s.nisn,
      nama: s.name,
      h,
      i,
      s: sCount,
      a,
      terlambat,
      catatanGuru: notes.join(' | ') || '-',
    };
  });
}

export async function getGlobalRecapReport(): Promise<SikaduGlobalRecapRow[]> {
  const [classes, students, rawLogs] = await Promise.all([
    getSikaduClassList(),
    listStudents(),
    listRawAttendanceLogs(),
  ]);

  const studentClassMap = new Map<string, string>();
  const studentCountByClass = new Map<string, number>();
  for (const s of students) {
    const cls = s.className.trim();
    studentClassMap.set(s.nisn.toLowerCase(), cls);
    studentCountByClass.set(cls, (studentCountByClass.get(cls) ?? 0) + 1);
  }

  return classes.map((kelas) => {
    let h = 0;
    let i = 0;
    let sCount = 0;
    let a = 0;
    let total = 0;

    for (const l of rawLogs) {
      const rowKelas = studentClassMap.get(l.nisn.toLowerCase()) || l.className;
      if (rowKelas.trim().toLowerCase() !== kelas.trim().toLowerCase()) continue;
      const code = mapStatusToSikaduCode(l.statusMasuk);
      if (code === 'H') h++;
      else if (code === 'I') i++;
      else if (code === 'S') sCount++;
      else if (code === 'A') a++;
      total++;
    }

    return {
      kelas,
      totalSiswa: studentCountByClass.get(kelas) ?? 0,
      h,
      i,
      s: sCount,
      a,
      total,
    };
  });
}

export async function getBatchStudentReportsByClass(
  className: string,
): Promise<SikaduBatchStudentReport[]> {
  const targetKelas = (className || '').trim().toLowerCase();
  const [allStudents, rawNotes, rawLogs, teacherMap] = await Promise.all([
    listStudents(),
    listRawNotes(),
    listRawAttendanceLogs(),
    getTeacherNameMap(),
  ]);

  const classStudents = allStudents.filter(
    (s) => s.className.trim().toLowerCase() === targetKelas,
  );
  const studentMap = new Map(allStudents.map((s) => [s.nisn.toLowerCase(), { nama: s.name, kelas: s.className }]));

  return classStudents.map((s) => {
    const key = s.nisn.toLowerCase();
    const catatan: SikaduNoteItem[] = rawNotes
      .filter((n) => n.nisn.toLowerCase() === key)
      .map((n) => ({
        id: n.id,
        rawDate: n.isoDate,
        tanggal: formatIsoToDisplayDate(n.isoDate),
        mapel: n.subject,
        kelas: n.className || s.className,
        nisn: n.nisn,
        namaSiswa: s.name,
        namaGuru: teacherMap.get(n.teacherNip.toLowerCase()) || 'Guru Mapel',
        teacherNip: n.teacherNip,
        catatan: n.noteText,
      }));

    const kehadiran = rawLogs
      .filter((l) => l.nisn.toLowerCase() === key)
      .map((l) => toSikaduAttendanceItem(l, studentMap));

    let h = 0;
    let i = 0;
    let sCount = 0;
    let a = 0;
    for (const k of kehadiran) {
      if (k.status === 'H') h++;
      else if (k.status === 'I') i++;
      else if (k.status === 'S') sCount++;
      else if (k.status === 'A') a++;
    }

    return {
      nisn: s.nisn,
      nama: s.name,
      kelas: s.className,
      catatan,
      kehadiran,
      rekap: { h, i, s: sCount, a, total: h + i + sCount + a },
    };
  });
}

// =========================================================================
// ADMIN SIKADU: ATTENDANCE CRUD (Direct on Presensi attendance_logs)
// =========================================================================
export async function listSikaduAttendanceLogs(): Promise<SikaduAttendanceItem[]> {
  const [rawLogs, studentMap] = await Promise.all([
    listRawAttendanceLogs(),
    getStudentInfoMap(),
  ]);
  return rawLogs.map((l) => toSikaduAttendanceItem(l, studentMap));
}

export async function updateSikaduAttendanceLog(
  id: number,
  statusCode: string,
  keterangan: string,
  times?: { jamMasuk?: string; jamPulang?: string },
): Promise<{ success: boolean; message: string }> {
  const code = normalizeSikaduCode(statusCode);
  const ket = sanitizeText(keterangan, 500);
  const mapped = mapSikaduCodeToPresensi(code);

  const parsedMasuk = parseValidatedTimeInput(times?.jamMasuk);
  const parsedPulang = parseValidatedTimeInput(times?.jamPulang);
  if (!parsedMasuk.valid || !parsedPulang.valid) {
    return {
      success: false,
      message: 'Format jam masuk/pulang tidak valid. Gunakan format HH:mm.',
    };
  }

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [existingRows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendance_date, jam_masuk, status_masuk, jam_pulang, status_pulang
       FROM attendance_logs
       WHERE id = ?
       LIMIT 1`,
      [id],
    );
    if (existingRows.length === 0) {
      return { success: false, message: 'Data kehadiran tidak ditemukan.' };
    }
    const existing = existingRows[0];
    const schedule = await getPresensiScheduleForDate(String(existing.attendance_date));
    const maxMasukStr = normalizeTimeHHmmss(schedule.masuk);
    const maxMasukSec = timeToSeconds(maxMasukStr);

    let jamMasukVal = '-';
    let jamPulangVal = '-';
    let statusMasukVal = mapped.statusMasuk;
    let statusPulangVal = mapped.statusPulang;

    if (code === 'H') {
      const existingMasuk = String(existing.jam_masuk || '-');
      const existingPulang = String(existing.jam_pulang || '-');
      jamMasukVal = parsedMasuk.value
        ? parsedMasuk.value
        : existingMasuk !== '-'
          ? existingMasuk
          : maxMasukStr || '07:00:00';
      const masukSec = timeToSeconds(jamMasukVal);
      statusMasukVal =
        maxMasukSec >= 0 && masukSec > maxMasukSec ? 'TERLAMBAT MASUK' : 'HADIR MASUK';

      if (times?.jamPulang !== undefined) {
        jamPulangVal = parsedPulang.value || '-';
        statusPulangVal = parsedPulang.value ? 'HADIR PULANG' : 'BELUM PULANG';
      } else {
        jamPulangVal = existingPulang;
        statusPulangVal =
          existingPulang !== '-' ? 'HADIR PULANG' : String(existing.status_pulang || 'BELUM PULANG');
      }
    }

    await pool.execute(
      `UPDATE attendance_logs
       SET jam_masuk = ?, status_masuk = ?, jam_pulang = ?, status_pulang = ?, metode = 'Edit Admin SIKADU', keterangan = ?
       WHERE id = ?`,
      [jamMasukVal, statusMasukVal, jamPulangVal, statusPulangVal, ket, id],
    );
    return { success: true, message: 'Data kehadiran berhasil diperbarui & tersinkron ke Presensi.' };
  }

  const store = readLocalStore();
  const target = store.attendanceLogs.find((l) => l.id === id);
  if (!target) {
    return { success: false, message: 'Data kehadiran tidak ditemukan.' };
  }

  const schedule = await getPresensiScheduleForDate(target.attendanceDate);
  const maxMasukStr = normalizeTimeHHmmss(schedule.masuk);
  const maxMasukSec = timeToSeconds(maxMasukStr);

  if (code === 'H') {
    target.jamMasuk = parsedMasuk.value
      ? parsedMasuk.value
      : target.jamMasuk && target.jamMasuk !== '-'
        ? target.jamMasuk
        : maxMasukStr || '07:00:00';
    const masukSec = timeToSeconds(target.jamMasuk);
    target.statusMasuk =
      maxMasukSec >= 0 && masukSec > maxMasukSec ? 'TERLAMBAT MASUK' : 'HADIR MASUK';

    if (times?.jamPulang !== undefined) {
      target.jamPulang = parsedPulang.value || '-';
      target.statusPulang = parsedPulang.value ? 'HADIR PULANG' : 'BELUM PULANG';
    } else {
      target.jamPulang = target.jamPulang || '-';
      target.statusPulang =
        target.jamPulang !== '-' && !['SAKIT', 'IZIN', 'ALFA'].includes(target.statusPulang)
          ? 'HADIR PULANG'
          : target.statusPulang && !['SAKIT', 'IZIN', 'ALFA'].includes(target.statusPulang)
            ? target.statusPulang
            : 'BELUM PULANG';
    }
  } else {
    target.jamMasuk = '-';
    target.statusMasuk = mapped.statusMasuk;
    target.jamPulang = '-';
    target.statusPulang = mapped.statusPulang;
  }
  target.metode = 'Edit Admin SIKADU';
  target.keterangan = ket;
  writeLocalStore(store);

  return { success: true, message: 'Data kehadiran berhasil diperbarui & tersinkron ke Presensi.' };
}

export async function deleteSikaduAttendanceLog(
  id: number,
): Promise<{ success: boolean; message: string }> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [res] = await pool.execute<ResultSetHeader>(
      `DELETE FROM attendance_logs WHERE id = ?`,
      [id],
    );
    if (res.affectedRows === 0) {
      return { success: false, message: 'Data kehadiran tidak ditemukan.' };
    }
    return { success: true, message: 'Data kehadiran berhasil dihapus dari Presensi & SIKADU.' };
  }

  const store = readLocalStore();
  const prevLen = store.attendanceLogs.length;
  store.attendanceLogs = store.attendanceLogs.filter((l) => l.id !== id);
  if (store.attendanceLogs.length === prevLen) {
    return { success: false, message: 'Data kehadiran tidak ditemukan.' };
  }
  writeLocalStore(store);
  return { success: true, message: 'Data kehadiran berhasil dihapus dari Presensi & SIKADU.' };
}

// =========================================================================
// ADMIN SIKADU: ACCOUNT MANAGEMENT (Siswa auto-synced with Presensi students)
// =========================================================================
export async function listSikaduAccountsByRole(role: SikaduRole): Promise<SikaduAccountItem[]> {
  if (role === 'Siswa') {
    const [students, siswaAccounts] = await Promise.all([
      listStudents(),
      listRawAccounts('Siswa'),
    ]);
    const accMap = new Map(siswaAccounts.map((a) => [a.username.toLowerCase(), a]));

    return students.map((s) => {
      const acc = accMap.get(s.nisn.toLowerCase());
      return {
        username: s.nisn,
        nama: s.name,
        role: 'Siswa',
        detail: `Kelas: ${s.className || '-'}`,
        kelas: s.className,
        mapel: '',
        phone: s.phone,
        hasPassword: Boolean(acc?.passwordHash),
        syncedWithPresensi: true,
      };
    });
  }

  const accounts = await listRawAccounts(role);
  return accounts.map((a) => ({
    username: a.username,
    nama: a.name,
    role: a.role,
    detail:
      role === 'Guru'
        ? `Mapel: ${a.subject || '-'}`
        : role === 'Wali'
          ? `Kelas Binaan: ${a.className || '-'}`
          : role,
    kelas: a.className,
    mapel: a.subject,
    hasPassword: Boolean(a.passwordHash),
  }));
}

export async function createSikaduAccount(input: {
  role: SikaduRole;
  username: string;
  password: string;
  nama: string;
  kelas?: string;
  mapel?: string;
  phone?: string;
}): Promise<{ success: boolean; message: string }> {
  const { role } = input;
  if (!isAllowedSikaduRole(role)) {
    return { success: false, message: 'Role tidak valid!' };
  }

  const cleanUser = normalizeIdString(input.username);
  const cleanPass = (input.password || '').trim();
  const cleanName = sanitizeText(input.nama, 160);
  const cleanClass = sanitizeText(input.kelas, 32);
  const cleanMapel = sanitizeText(input.mapel, 100);
  const cleanPhone = normalizeIdString(input.phone);

  if (!cleanUser || !cleanName) {
    return { success: false, message: 'Username/NISN/NIP dan Nama wajib diisi.' };
  }
  if (cleanPass.length < 4) {
    return { success: false, message: 'Password minimal 4 karakter.' };
  }

  if (role === 'Siswa') {
    const existingStudent = await findStudentByCode(cleanUser);
    if (!existingStudent) {
      const created = await createStudent({
        nisn: cleanUser,
        name: cleanName,
        className: cleanClass,
        phone: cleanPhone,
        barcode: `BAR-${cleanUser}`,
      });
      if (!created.success) {
        return { success: false, message: created.message };
      }
    } else {
      await updateStudent(existingStudent.id, {
        nisn: cleanUser,
        name: cleanName,
        className: cleanClass || existingStudent.className,
        phone: cleanPhone || existingStudent.phone,
        barcode: existingStudent.barcode,
      });
    }

    await upsertRawAccount({
      role: 'Siswa',
      username: cleanUser,
      passwordHash: hashPin(cleanPass),
      name: cleanName,
      className: cleanClass,
    });
    return {
      success: true,
      message: 'Akun Siswa berhasil ditambahkan & disinkronkan ke data Presensi!',
    };
  }

  const existing = await findRawAccount(role, cleanUser);
  if (existing) {
    return { success: false, message: 'Gagal: Username/NIP tersebut sudah terdaftar!' };
  }

  await upsertRawAccount({
    role,
    username: cleanUser,
    passwordHash: hashPin(cleanPass),
    name: cleanName,
    className: role === 'Wali' ? cleanClass : '',
    subject: role === 'Guru' ? cleanMapel : '',
  });
  return { success: true, message: `Akun ${role} berhasil ditambahkan!` };
}

export async function updateSikaduAccount(input: {
  role: SikaduRole;
  usernameLama: string;
  usernameBaru?: string;
  password?: string;
  nama: string;
  kelas?: string;
  mapel?: string;
  phone?: string;
}): Promise<{ success: boolean; message: string }> {
  const { role } = input;
  if (!isAllowedSikaduRole(role)) {
    return { success: false, message: 'Role tidak valid!' };
  }

  const oldUser = normalizeIdString(input.usernameLama);
  const newUser = normalizeIdString(input.usernameBaru || oldUser);
  const cleanName = sanitizeText(input.nama, 160);
  const cleanPass = (input.password || '').trim();
  const cleanClass = sanitizeText(input.kelas, 32);
  const cleanMapel = sanitizeText(input.mapel, 100);
  const cleanPhone = normalizeIdString(input.phone);

  if (!oldUser || !newUser || !cleanName) {
    return { success: false, message: 'Username/NISN/NIP dan Nama wajib diisi.' };
  }
  if (cleanPass && cleanPass.length < 4) {
    return { success: false, message: 'Password baru minimal 4 karakter.' };
  }

  if (role === 'Siswa') {
    const existingStudent = await findStudentByCode(oldUser);
    if (!existingStudent) {
      return { success: false, message: 'Data siswa tidak ditemukan di Presensi.' };
    }
    const updRes = await updateStudent(existingStudent.id, {
      nisn: newUser,
      name: cleanName,
      className: cleanClass,
      phone: cleanPhone || existingStudent.phone,
      barcode:
        existingStudent.barcode === `BAR-${existingStudent.nisn}`
          ? `BAR-${newUser}`
          : existingStudent.barcode,
    });
    if (!updRes.success) {
      return { success: false, message: updRes.message };
    }

    await upsertRawAccount({
      role: 'Siswa',
      oldUsername: oldUser,
      username: newUser,
      passwordHash: cleanPass ? hashPin(cleanPass) : undefined,
      name: cleanName,
      className: cleanClass,
    });

    return {
      success: true,
      message: 'Data & password siswa berhasil diperbarui serta disinkronkan ke Presensi!',
    };
  }

  const existing = await findRawAccount(role, oldUser);
  if (!existing) {
    return { success: false, message: 'Akun tidak ditemukan.' };
  }

  await upsertRawAccount({
    role,
    oldUsername: oldUser,
    username: newUser,
    passwordHash: cleanPass ? hashPin(cleanPass) : undefined,
    name: cleanName,
    className: role === 'Wali' ? cleanClass : '',
    subject: role === 'Guru' ? cleanMapel : '',
  });
  return { success: true, message: `Data akun ${role} berhasil diperbarui!` };
}

export async function deleteSikaduAccount(
  role: SikaduRole,
  username: string,
): Promise<{ success: boolean; message: string }> {
  const cleanUser = normalizeIdString(username);
  if (!isAllowedSikaduRole(role) || !cleanUser) {
    return { success: false, message: 'Parameter hapus akun tidak valid.' };
  }

  if (role === 'Siswa') {
    const student = await findStudentByCode(cleanUser);
    await deleteRawAccount('Siswa', cleanUser);
    if (student) {
      await deleteStudent(student.id);
    }
    return {
      success: true,
      message: 'Akun siswa berhasil dihapus dari SIKADU dan Presensi.',
    };
  }

  const removed = await deleteRawAccount(role, cleanUser);
  if (!removed) {
    return { success: false, message: 'Akun tidak ditemukan.' };
  }
  return { success: true, message: 'Akun berhasil dihapus dari sistem!' };
}

export async function deleteSikaduAccountsBatch(
  role: SikaduRole,
  usernames: string[],
): Promise<number> {
  if (!isAllowedSikaduRole(role)) return 0;
  const normalizedMap = new Map<string, string>();
  for (const raw of usernames) {
    const clean = normalizeIdString(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!normalizedMap.has(key)) normalizedMap.set(key, clean);
  }
  if (normalizedMap.size === 0) return 0;

  const cleanList = Array.from(normalizedMap.values());
  const targetKeys = new Set(normalizedMap.keys());

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const deletedKeys = new Set<string>();
    const chunkSize = 500;

    for (let i = 0; i < cleanList.length; i += chunkSize) {
      const chunk = cleanList.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');

      const [accRows] = await pool.execute<RowDataPacket[]>(
        `SELECT username FROM sikadu_accounts WHERE role = ? AND username IN (${placeholders})`,
        [role, ...chunk],
      );
      for (const r of accRows) {
        const key = normalizeIdString(r.username).toLowerCase();
        if (key && targetKeys.has(key)) deletedKeys.add(key);
      }
      await pool.execute<ResultSetHeader>(
        `DELETE FROM sikadu_accounts WHERE role = ? AND username IN (${placeholders})`,
        [role, ...chunk],
      );

      if (role === 'Siswa') {
        const [studentRows] = await pool.execute<RowDataPacket[]>(
          `SELECT id, nisn, barcode FROM students WHERE nisn IN (${placeholders}) OR barcode IN (${placeholders})`,
          [...chunk, ...chunk],
        );
        for (const r of studentRows) {
          const nisnKey = normalizeIdString(r.nisn).toLowerCase();
          const barKey = normalizeIdString(r.barcode).toLowerCase();
          if (nisnKey && targetKeys.has(nisnKey)) deletedKeys.add(nisnKey);
          else if (barKey && targetKeys.has(barKey)) deletedKeys.add(barKey);
        }
        if (studentRows.length > 0) {
          const studentIds = studentRows.map((r) => Number(r.id)).filter((id) => id > 0);
          for (let j = 0; j < studentIds.length; j += chunkSize) {
            const idChunk = studentIds.slice(j, j + chunkSize);
            const idPlaceholders = idChunk.map(() => '?').join(', ');
            await pool.execute<ResultSetHeader>(
              `DELETE FROM students WHERE id IN (${idPlaceholders})`,
              idChunk,
            );
          }
        }
      }
    }

    return deletedKeys.size;
  }

  const store = readLocalStore();
  const deletedKeys = new Set<string>();

  const nextAccounts = store.sikaduAccounts.filter((a) => {
    if (a.role !== role) return true;
    const key = normalizeIdString(a.username).toLowerCase();
    if (targetKeys.has(key)) {
      deletedKeys.add(key);
      return false;
    }
    return true;
  });

  let nextStudents = store.students;
  if (role === 'Siswa') {
    nextStudents = store.students.filter((s) => {
      const nisnKey = normalizeIdString(s.nisn).toLowerCase();
      const barKey = normalizeIdString(s.barcode).toLowerCase();
      if (targetKeys.has(nisnKey)) {
        deletedKeys.add(nisnKey);
        return false;
      }
      if (barKey && targetKeys.has(barKey)) {
        deletedKeys.add(barKey);
        return false;
      }
      return true;
    });
  }

  const changed =
    nextAccounts.length !== store.sikaduAccounts.length ||
    nextStudents.length !== store.students.length;
  if (changed) {
    store.sikaduAccounts = nextAccounts;
    store.students = nextStudents;
    writeLocalStore(store);
  }
  return deletedKeys.size;
}

export async function importSikaduAccountsBatch(
  role: SikaduRole,
  rows: Array<{ username: string; password: string; nama: string; extra?: string; phone?: string }>,
): Promise<{ success: boolean; addedCount: number; updatedCount: number; skippedCount: number; message: string }> {
  if (!isAllowedSikaduRole(role)) {
    return {
      success: false,
      addedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      message: 'Role tidak valid!',
    };
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      success: false,
      addedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      message: 'Tidak ada data akun pada file Excel.',
    };
  }

  let addedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  for (const row of rows) {
    const username = normalizeIdString(row.username);
    const nama = sanitizeText(row.nama, 160);
    const password = (row.password || '').trim();
    const extra = sanitizeText(row.extra, 100);
    const phone = normalizeIdString(row.phone);

    if (!username || !nama || password.length < 4) {
      skippedCount++;
      continue;
    }

    if (role === 'Siswa') {
      const existingStudent = await findStudentByCode(username);
      if (!existingStudent) {
        const res = await createStudent({
          nisn: username,
          name: nama,
          className: extra,
          phone,
          barcode: `BAR-${username}`,
        });
        if (!res.success) {
          skippedCount++;
          continue;
        }
        addedCount++;
      } else {
        await updateStudent(existingStudent.id, {
          nisn: username,
          name: nama,
          className: extra || existingStudent.className,
          phone: phone || existingStudent.phone,
          barcode: existingStudent.barcode,
        });
        updatedCount++;
      }

      await upsertRawAccount({
        role: 'Siswa',
        username,
        passwordHash: hashPin(password),
        name: nama,
        className: extra,
      });
    } else {
      const existing = await findRawAccount(role, username);
      if (existing) {
        skippedCount++;
        continue;
      }
      await upsertRawAccount({
        role,
        username,
        passwordHash: hashPin(password),
        name: nama,
        className: role === 'Wali' ? extra : '',
        subject: role === 'Guru' ? extra : '',
      });
      addedCount++;
    }
  }

  return {
    success: true,
    addedCount,
    updatedCount,
    skippedCount,
    message: `Import selesai: ${addedCount} ditambahkan${updatedCount > 0 ? `, ${updatedCount} disinkronkan/diperbarui` : ''}, ${skippedCount} dilewati.`,
  };
}

// =========================================================================
// ADMIN SIKADU: WALI KELAS ASSIGNMENTS & SYNC SUMMARY
// =========================================================================
export async function listWaliAssignments(): Promise<SikaduWaliAssignment[]> {
  const waliList = await listRawAccounts('Wali');
  return waliList.map((w) => ({
    nip: w.username,
    namaGuru: w.name,
    kelas: w.className || '-',
  }));
}

export async function saveWaliAssignment(input: {
  nip: string;
  nama?: string;
  kelas: string;
  password?: string;
}): Promise<{ success: boolean; message: string }> {
  const nip = normalizeIdString(input.nip);
  const kelas = sanitizeText(input.kelas, 32);
  const nama = sanitizeText(input.nama, 160);
  const password = (input.password || '').trim();

  if (!nip || !kelas) {
    return { success: false, message: 'NIP Guru dan Kelas Binaan wajib diisi!' };
  }
  if (password && password.length < 4) {
    return { success: false, message: 'Password minimal 4 karakter.' };
  }

  const existingWali = await findRawAccount('Wali', nip);
  if (existingWali) {
    await upsertRawAccount({
      role: 'Wali',
      username: nip,
      name: nama || existingWali.name,
      className: kelas,
      passwordHash: password ? hashPin(password) : undefined,
    });
    return { success: true, message: 'Penugasan Wali Kelas berhasil diperbarui!' };
  }

  // Cek apakah NIP ada di akun Guru untuk mewarisi nama & password hash
  const existingGuru = await findRawAccount('Guru', nip);
  const resolvedPasswordHash = password
    ? hashPin(password)
    : existingGuru?.passwordHash || '';

  if (!resolvedPasswordHash) {
    return {
      success: false,
      message: 'Wali kelas baru memerlukan password awal (minimal 4 karakter).',
    };
  }

  await upsertRawAccount({
    role: 'Wali',
    username: nip,
    name: nama || existingGuru?.name || `Wali Kelas ${kelas}`,
    className: kelas,
    passwordHash: resolvedPasswordHash,
  });

  return { success: true, message: 'Wali kelas baru berhasil ditambahkan!' };
}

export async function getSikaduSyncSummary(): Promise<SikaduSyncSummary> {
  const todayIso = getJakartaNow().isoDate;
  const [students, siswaAccounts, todayLogs, notes, waliList, guruList, classes] =
    await Promise.all([
      listStudents(),
      listRawAccounts('Siswa'),
      listRawAttendanceLogs({ isoDate: todayIso }),
      listRawNotes(),
      listRawAccounts('Wali'),
      listRawAccounts('Guru'),
      getSikaduClassList(),
    ]);

  const studentSet = new Set(students.map((s) => s.nisn.toLowerCase()));
  const totalSiswaWithPassword = siswaAccounts.filter(
    (a) => a.passwordHash && studentSet.has(a.username.toLowerCase()),
  ).length;

  return {
    totalStudentsPresensi: students.length,
    totalClasses: classes.length,
    totalSiswaWithPassword,
    totalAttendanceRecordsToday: todayLogs.length,
    totalTeacherNotes: notes.length,
    totalWaliKelas: waliList.length,
    totalGuru: guruList.length,
    todayIso,
  };
}

function buildUserSummariesAndCounts(params: {
  students: Array<{ nisn: string; name: string; className: string; phone: string }>;
  rawAccounts: SikaduAccountEntity[];
  attendanceLogs: Array<{ nisn: string; className: string; metode: string }>;
  rawNotes: Array<{ nisn: string; teacherNip: string }>;
}): {
  userSummaries: MasterExportUserSummary[];
  usersByRole: Record<SikaduRole, number>;
  totalAllUsers: number;
} {
  const { students, rawAccounts, attendanceLogs, rawNotes } = params;
  const studentByNisn = new Map(students.map((s) => [s.nisn.toLowerCase(), s]));

  // Pre-aggregate attendance counts
  const logsByNisn = new Map<string, number>();
  const logsByClass = new Map<string, number>();
  const waliManualByClass = new Map<string, number>();
  let totalEditedByAdmin = 0;

  for (const log of attendanceLogs) {
    const nisnKey = log.nisn.toLowerCase();
    logsByNisn.set(nisnKey, (logsByNisn.get(nisnKey) ?? 0) + 1);

    const clsKey = (log.className || studentByNisn.get(nisnKey)?.className || '')
      .trim()
      .toLowerCase();
    if (clsKey) {
      logsByClass.set(clsKey, (logsByClass.get(clsKey) ?? 0) + 1);
      if (log.metode === 'Input Wali SIKADU') {
        waliManualByClass.set(clsKey, (waliManualByClass.get(clsKey) ?? 0) + 1);
      }
    }
    if (log.metode === 'Edit Admin' || log.metode === 'Edit Admin SIKADU') {
      totalEditedByAdmin++;
    }
  }

  // Pre-aggregate teacher notes
  const notesByTeacherNip = new Map<string, number>();
  const notesByStudentNisn = new Map<string, number>();
  for (const n of rawNotes) {
    const nipKey = n.teacherNip.toLowerCase();
    if (nipKey) {
      notesByTeacherNip.set(nipKey, (notesByTeacherNip.get(nipKey) ?? 0) + 1);
    }
    const nisnKey = n.nisn.toLowerCase();
    if (nisnKey) {
      notesByStudentNisn.set(nisnKey, (notesByStudentNisn.get(nisnKey) ?? 0) + 1);
    }
  }

  const summaries: MasterExportUserSummary[] = [];
  const siswaAccountSet = new Set<string>();
  const envAdmin = getEnvSikaduAdmin();
  let envAdminAlreadyListed = false;

  for (const acc of rawAccounts) {
    const userKey = acc.username.toLowerCase();
    if (acc.role === 'Siswa') {
      siswaAccountSet.add(userKey);
      const stu = studentByNisn.get(userKey);
      summaries.push({
        role: 'Siswa',
        username: acc.username,
        name: stu?.name || acc.name,
        className: stu?.className || acc.className,
        subject: '',
        phone: stu?.phone || '',
        hasPassword: Boolean(acc.passwordHash),
        source: 'SIKADU',
        totalAttendanceLogs: logsByNisn.get(userKey) ?? 0,
        totalTeacherNotes: notesByStudentNisn.get(userKey) ?? 0,
        totalManualInputWali: 0,
        totalEditedByAdmin: 0,
        note: stu ? 'Tersinkron Presensi & SIKADU' : 'Akun SIKADU Siswa',
      });
    } else if (acc.role === 'Guru') {
      summaries.push({
        role: 'Guru',
        username: acc.username,
        name: acc.name,
        className: '',
        subject: acc.subject,
        phone: '',
        hasPassword: Boolean(acc.passwordHash),
        source: 'SIKADU',
        totalAttendanceLogs: 0,
        totalTeacherNotes: notesByTeacherNip.get(userKey) ?? 0,
        totalManualInputWali: 0,
        totalEditedByAdmin: 0,
        note: `Guru Mapel: ${acc.subject || '-'}`,
      });
    } else if (acc.role === 'Wali') {
      const clsKey = acc.className.trim().toLowerCase();
      summaries.push({
        role: 'Wali',
        username: acc.username,
        name: acc.name,
        className: acc.className,
        subject: '',
        phone: '',
        hasPassword: Boolean(acc.passwordHash),
        source: 'SIKADU',
        totalAttendanceLogs: clsKey ? (logsByClass.get(clsKey) ?? 0) : 0,
        totalTeacherNotes: 0,
        totalManualInputWali: clsKey ? (waliManualByClass.get(clsKey) ?? 0) : 0,
        totalEditedByAdmin: 0,
        note: `Wali Kelas: ${acc.className || '-'}`,
      });
    } else if (acc.role === 'Admin') {
      if (envAdmin && userKey === envAdmin.username.toLowerCase()) {
        envAdminAlreadyListed = true;
      }
      summaries.push({
        role: 'Admin',
        username: acc.username,
        name: acc.name,
        className: '',
        subject: '',
        phone: '',
        hasPassword: Boolean(acc.passwordHash),
        source: 'SIKADU',
        totalAttendanceLogs: attendanceLogs.length,
        totalTeacherNotes: rawNotes.length,
        totalManualInputWali: 0,
        totalEditedByAdmin,
        note: 'Administrator sistem (cakupan seluruh data)',
      });
    } else {
      summaries.push({
        role: 'Kepsek',
        username: acc.username,
        name: acc.name,
        className: '',
        subject: '',
        phone: '',
        hasPassword: Boolean(acc.passwordHash),
        source: 'SIKADU',
        totalAttendanceLogs: 0,
        totalTeacherNotes: 0,
        totalManualInputWali: 0,
        totalEditedByAdmin: 0,
        note: 'Kepala Sekolah (akses laporan & rekap global)',
      });
    }
  }

  if (envAdmin && !envAdminAlreadyListed) {
    summaries.push({
      role: 'Admin',
      username: envAdmin.username,
      name: 'Administrator SIKADU (Server)',
      className: '',
      subject: '',
      phone: '',
      hasPassword: true,
      source: 'SIKADU',
      totalAttendanceLogs: attendanceLogs.length,
      totalTeacherNotes: rawNotes.length,
      totalManualInputWali: 0,
      totalEditedByAdmin,
      note: 'Dikelola via environment server',
    });
  }

  // Sertakan siswa dari Presensi yang belum memiliki row di sikadu_accounts
  for (const stu of students) {
    const key = stu.nisn.toLowerCase();
    if (siswaAccountSet.has(key)) continue;
    summaries.push({
      role: 'Siswa',
      username: stu.nisn,
      name: stu.name,
      className: stu.className,
      subject: '',
      phone: stu.phone,
      hasPassword: false,
      source: 'Presensi',
      totalAttendanceLogs: logsByNisn.get(key) ?? 0,
      totalTeacherNotes: notesByStudentNisn.get(key) ?? 0,
      totalManualInputWali: 0,
      totalEditedByAdmin: 0,
      note: 'Data siswa Presensi (belum aktivasi password SIKADU)',
    });
  }

  const usersByRole: Record<SikaduRole, number> = {
    Admin: 0,
    Kepsek: 0,
    Wali: 0,
    Guru: 0,
    Siswa: 0,
  };
  for (const item of summaries) {
    usersByRole[item.role] = (usersByRole[item.role] ?? 0) + 1;
  }

  const roleOrder: Record<SikaduRole, number> = {
    Admin: 1,
    Kepsek: 2,
    Wali: 3,
    Guru: 4,
    Siswa: 5,
  };
  summaries.sort((a, b) => {
    const rCmp = roleOrder[a.role] - roleOrder[b.role];
    if (rCmp !== 0) return rCmp;
    const cCmp = a.className.localeCompare(b.className, 'id', { numeric: true });
    if (cCmp !== 0) return cCmp;
    return a.name.localeCompare(b.name, 'id');
  });

  return {
    userSummaries: summaries,
    usersByRole,
    totalAllUsers: summaries.length,
  };
}

export async function getMasterDataCounts(): Promise<MasterExportCounts> {
  const [students, attendanceLogs, schedules, accounts, notes, logoData] = await Promise.all([
    listStudents(),
    listAllAttendanceLogsRaw(),
    getSchedules(),
    listRawAccounts(),
    listRawNotes(),
    getSchoolLogo(),
  ]);

  const { usersByRole, totalAllUsers } = buildUserSummariesAndCounts({
    students,
    rawAccounts: accounts,
    attendanceLogs,
    rawNotes: notes,
  });

  return {
    students: students.length,
    attendanceLogs: attendanceLogs.length,
    schedules: schedules.length,
    sikaduAccounts: accounts.length,
    teacherNotes: notes.length,
    hasSchoolLogo: Boolean(logoData),
    totalAllUsers,
    usersByRole,
  };
}

/**
 * Mengambil snapshot seluruh data yang pernah diunggah/diinput dari semua user (Presensi + SIKADU).
 * Demi keamanan, password hash, PIN hash, dan token Fonnte tidak pernah disertakan.
 */
export async function getMasterExportSnapshot(): Promise<MasterDataExportPayload> {
  const [
    students,
    schedules,
    attendanceLogs,
    rawAccounts,
    rawNotes,
    teacherMap,
    studentMap,
    principal,
    schoolLogo,
    fonnte,
    savedPinHash,
  ] = await Promise.all([
    listStudents(),
    getSchedules(),
    listAllAttendanceLogsRaw(),
    listRawAccounts(),
    listRawNotes(),
    getTeacherNameMap(),
    getStudentInfoMap(),
    getPrincipalInfo(),
    getSchoolLogo(),
    getEffectiveFonnteToken(),
    getAdminPinHash(),
  ]);

  const sikaduAccounts = rawAccounts.map((acc) => ({
    role: acc.role,
    username: acc.username,
    name: acc.name,
    className: acc.className,
    subject: acc.subject,
    hasPassword: Boolean(acc.passwordHash),
  }));

  const { userSummaries, usersByRole, totalAllUsers } = buildUserSummariesAndCounts({
    students,
    rawAccounts,
    attendanceLogs,
    rawNotes,
  });

  const teacherNotes = rawNotes.map((n) => {
    const info = studentMap.get(n.nisn.toLowerCase());
    return {
      id: n.id,
      noteDate: n.isoDate,
      subject: n.subject,
      className: n.className || info?.kelas || '',
      nisn: n.nisn,
      studentName: info?.nama || '',
      teacherNip: n.teacherNip,
      teacherName: teacherMap.get(n.teacherNip.toLowerCase()) || n.teacherNip || '',
      noteText: n.noteText,
    };
  });

  const cleanLogs = attendanceLogs.map((l) => ({
    id: l.id,
    attendanceDate: l.attendanceDate,
    nisn: l.nisn,
    studentName: l.studentName,
    className: l.className,
    jamMasuk: l.jamMasuk,
    statusMasuk: l.statusMasuk,
    jamPulang: l.jamPulang,
    statusPulang: l.statusPulang,
    metode: l.metode,
    statusWa: l.statusWa,
    keterangan: l.keterangan,
  }));

  const hasSchoolLogo = Boolean(schoolLogo);
  const envPinManaged = Boolean(process.env.ADMIN_PIN?.trim());

  return {
    exportedAt: new Date().toISOString(),
    appName: 'SMP Negeri 1 Ngawen — Sistem Presensi & SIKADU',
    counts: {
      students: students.length,
      attendanceLogs: cleanLogs.length,
      schedules: schedules.length,
      sikaduAccounts: sikaduAccounts.length,
      teacherNotes: teacherNotes.length,
      hasSchoolLogo,
      totalAllUsers,
      usersByRole,
    },
    students,
    schedules,
    attendanceLogs: cleanLogs,
    sikaduAccounts,
    userSummaries,
    teacherNotes,
    settings: {
      principalName: principal.name,
      principalNip: principal.nip,
      hasSchoolLogo,
      schoolLogoData: schoolLogo ?? null,
      hasFonnteToken: fonnte.hasSavedToken,
      hasAdminPin: envPinManaged || Boolean(savedPinHash),
    },
  };
}

/**
 * Mengimpor / memulihkan seluruh data backup (Presensi + SIKADU).
 * Demi keamanan:
 * - Password hash user lama, PIN Admin Presensi, dan token Fonnte TIDAK pernah ditimpa/dihapus.
 * - Pada mode 'replace', akun Admin SIKADU yang sudah ada tetap dipertahankan agar tidak terkunci.
 */
export async function importMasterDataSnapshot(
  rawPayload: MasterImportPayload,
): Promise<MasterImportResult> {
  const mode = rawPayload?.mode === 'replace' ? 'replace' : 'merge';

  const summary = {
    studentsAdded: 0,
    studentsUpdated: 0,
    schedulesUpdated: 0,
    attendanceAdded: 0,
    attendanceUpdated: 0,
    accountsAdded: 0,
    accountsUpdated: 0,
    notesAdded: 0,
    notesSkipped: 0,
    settingsUpdated: false,
    logoUpdated: false,
  };

  const hasStudents = Array.isArray(rawPayload?.students);
  const hasSchedules = Array.isArray(rawPayload?.schedules);
  const hasAttendance = Array.isArray(rawPayload?.attendanceLogs);
  const hasAccounts = Array.isArray(rawPayload?.sikaduAccounts);
  const hasNotes = Array.isArray(rawPayload?.teacherNotes);
  const hasSettings = Boolean(rawPayload?.settings && typeof rawPayload.settings === 'object');

  if (
    !hasStudents &&
    !hasSchedules &&
    !hasAttendance &&
    !hasAccounts &&
    !hasNotes &&
    !hasSettings
  ) {
    return {
      success: false,
      message: 'File backup tidak berisi data yang dapat dipulihkan.',
      summary,
    };
  }

  const cleanStudents = (hasStudents ? rawPayload.students! : [])
    .map((s) => {
      const nisn = normalizeIdString(s?.nisn);
      const name = sanitizeText(s?.name, 160);
      if (!nisn || !name) return null;
      const className = sanitizeText(s?.className, 32);
      const phone = normalizeIdString(s?.phone);
      const barcode = normalizeIdString(s?.barcode) || `BAR-${nisn}`;
      return { nisn, name, className, phone, barcode };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);

  const cleanSchedules = (hasSchedules ? rawPayload.schedules! : [])
    .slice(0, 7)
    .map((s) => {
      const dayOfWeek = Number(s?.dayOfWeek);
      if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 6) return null;
      const masuk = normalizeTimeHHmm(String(s?.masuk ?? ''));
      const pulang = normalizeTimeHHmm(String(s?.pulang ?? ''));
      if (!masuk || !pulang) return null;
      return {
        dayOfWeek,
        day: sanitizeText(s?.day, 20) || '',
        masuk,
        pulang,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);

  const cleanLogs = (hasAttendance ? rawPayload.attendanceLogs! : [])
    .map((l) => {
      const rawDate = String(l?.attendanceDate ?? '').trim();
      const nisn = normalizeIdString(l?.nisn);
      if (!rawDate || !nisn) return null;
      const attendanceDate = normalizeDateIso(rawDate);
      return {
        attendanceDate,
        nisn,
        studentName: sanitizeText(l?.studentName, 160),
        className: sanitizeText(l?.className, 32),
        jamMasuk: sanitizeText(l?.jamMasuk, 16) || '-',
        statusMasuk: sanitizeText(l?.statusMasuk, 32) || 'HADIR MASUK',
        jamPulang: sanitizeText(l?.jamPulang, 16) || '-',
        statusPulang: sanitizeText(l?.statusPulang, 32) || 'BELUM PULANG',
        metode: sanitizeText(l?.metode, 64) || 'Restore Backup',
        statusWa: sanitizeText(l?.statusWa, 160) || '-',
        keterangan: sanitizeText(l?.keterangan, 500),
      };
    })
    .filter((l): l is NonNullable<typeof l> => l !== null);

  const cleanAccounts = (hasAccounts ? rawPayload.sikaduAccounts! : [])
    .map((a) => {
      const role = String(a?.role ?? '').trim();
      const username = normalizeIdString(a?.username);
      const name = sanitizeText(a?.name, 160);
      if (!isAllowedSikaduRole(role) || !username || !name) return null;
      return {
        role,
        username,
        name,
        className: sanitizeText(a?.className, 32),
        subject: sanitizeText(a?.subject, 100),
      };
    })
    .filter((a): a is NonNullable<typeof a> => a !== null);

  const cleanNotes = (hasNotes ? rawPayload.teacherNotes! : [])
    .map((n) => {
      const rawDate = String(n?.noteDate ?? '').trim();
      const nisn = normalizeIdString(n?.nisn);
      const noteText = sanitizeText(n?.noteText, 1000);
      if (!rawDate || !nisn || !noteText) return null;
      return {
        noteDate: normalizeDateIso(rawDate),
        subject: sanitizeText(n?.subject, 100) || 'Umum',
        className: sanitizeText(n?.className, 32),
        nisn,
        teacherNip: normalizeIdString(n?.teacherNip),
        noteText,
      };
    })
    .filter((n): n is NonNullable<typeof n> => n !== null);

  // Validate logo data URL before writing anything
  let validLogoToSave: string | null | undefined = undefined;
  if (hasSettings && rawPayload.settings && rawPayload.settings.schoolLogoData !== undefined) {
    const rawLogo = rawPayload.settings.schoolLogoData;
    if (rawLogo === null || (typeof rawLogo === 'string' && rawLogo.trim() === '')) {
      if (mode === 'replace') {
        validLogoToSave = null;
      }
    } else if (typeof rawLogo === 'string') {
      const trimmed = rawLogo.trim();
      if (!isValidLogoDataUrl(trimmed)) {
        return {
          success: false,
          message: 'Logo sekolah pada file backup tidak valid atau melebihi batas ukuran.',
          summary,
        };
      }
      validLogoToSave = trimmed;
    }
  }

  // 1) Students
  if (hasStudents && (mode === 'replace' || cleanStudents.length > 0)) {
    if (isMysqlConfigured()) {
      const pool = await getMysqlPool();
      if (mode === 'replace') {
        await pool.execute(`UPDATE attendance_logs SET student_id = NULL`);
        await pool.execute(`DELETE FROM students`);
      }
      for (const s of cleanStudents) {
        const [existingRows] = await pool.execute<RowDataPacket[]>(
          `SELECT id, barcode FROM students WHERE nisn = ? LIMIT 1`,
          [s.nisn],
        );
        if (existingRows.length > 0) {
          const existingId = Number(existingRows[0].id);
          const [dupBarcode] = await pool.execute<RowDataPacket[]>(
            `SELECT id FROM students WHERE barcode = ? AND id <> ? LIMIT 1`,
            [s.barcode, existingId],
          );
          const safeBarcode = dupBarcode.length > 0 ? String(existingRows[0].barcode) : s.barcode;
          await pool.execute(
            `UPDATE students SET name = ?, class_name = ?, parent_phone = ?, barcode = ? WHERE id = ?`,
            [s.name, s.className, s.phone, safeBarcode, existingId],
          );
          summary.studentsUpdated++;
        } else {
          const [dupBarcode] = await pool.execute<RowDataPacket[]>(
            `SELECT id FROM students WHERE barcode = ? LIMIT 1`,
            [s.barcode],
          );
          const safeBarcode = dupBarcode.length > 0 ? `BAR-${s.nisn}` : s.barcode;
          await pool.execute(
            `INSERT INTO students (nisn, name, class_name, parent_phone, barcode) VALUES (?, ?, ?, ?, ?)`,
            [s.nisn, s.name, s.className, s.phone, safeBarcode],
          );
          summary.studentsAdded++;
        }
      }
    } else {
      const store = readLocalStore();
      if (mode === 'replace') {
        store.students = [];
        store.nextStudentId = 1;
      }
      for (const s of cleanStudents) {
        const existing = store.students.find(
          (item) => item.nisn.toLowerCase() === s.nisn.toLowerCase(),
        );
        if (existing) {
          const dupBarcode = store.students.some(
            (item) =>
              item.id !== existing.id && item.barcode.toLowerCase() === s.barcode.toLowerCase(),
          );
          existing.name = s.name;
          existing.className = s.className;
          existing.phone = s.phone;
          if (!dupBarcode) existing.barcode = s.barcode;
          summary.studentsUpdated++;
        } else {
          const dupBarcode = store.students.some(
            (item) => item.barcode.toLowerCase() === s.barcode.toLowerCase(),
          );
          store.students.push({
            id: store.nextStudentId++,
            nisn: s.nisn,
            name: s.name,
            className: s.className,
            phone: s.phone,
            barcode: dupBarcode ? `BAR-${s.nisn}` : s.barcode,
          });
          summary.studentsAdded++;
        }
      }
      writeLocalStore(store);
    }
  }

  // 2) Schedules
  if (hasSchedules && cleanSchedules.length > 0) {
    const currentSchedules = await getSchedules();
    const targetMap = new Map(currentSchedules.map((s) => [s.dayOfWeek, s]));
    for (const s of cleanSchedules) {
      const existing = targetMap.get(s.dayOfWeek);
      targetMap.set(s.dayOfWeek, {
        dayOfWeek: s.dayOfWeek,
        day: (mode === 'replace' ? s.day : existing?.day) || existing?.day || s.day || `Hari ${s.dayOfWeek}`,
        masuk: s.masuk,
        pulang: s.pulang,
      });
      summary.schedulesUpdated++;
    }
    await updateSchedules(Array.from(targetMap.values()).sort((a, b) => a.dayOfWeek - b.dayOfWeek));
  }

  // 3) Attendance logs
  if (hasAttendance && (mode === 'replace' || cleanLogs.length > 0)) {
    const allStudents = await listStudents();
    const studentMap = new Map(allStudents.map((s) => [s.nisn.toLowerCase(), s]));

    if (isMysqlConfigured()) {
      const pool = await getMysqlPool();
      if (mode === 'replace') {
        await pool.execute(`DELETE FROM attendance_logs`);
      }
      for (const l of cleanLogs) {
        const stu = studentMap.get(l.nisn.toLowerCase());
        const studentName = l.studentName || stu?.name || l.nisn;
        const className = l.className || stu?.className || '';
        const [existingRows] = await pool.execute<RowDataPacket[]>(
          `SELECT id FROM attendance_logs WHERE attendance_date = ? AND nisn = ? LIMIT 1`,
          [l.attendanceDate, l.nisn],
        );
        if (existingRows.length > 0) {
          await pool.execute(
            `UPDATE attendance_logs
             SET student_id = ?, student_name = ?, class_name = ?, jam_masuk = ?, status_masuk = ?,
                 jam_pulang = ?, status_pulang = ?, metode = ?, status_wa = ?, keterangan = ?
             WHERE id = ?`,
            [
              stu?.id ?? null,
              studentName,
              className,
              l.jamMasuk,
              l.statusMasuk,
              l.jamPulang,
              l.statusPulang,
              l.metode,
              l.statusWa,
              l.keterangan,
              Number(existingRows[0].id),
            ],
          );
          summary.attendanceUpdated++;
        } else {
          await pool.execute(
            `INSERT INTO attendance_logs
             (attendance_date, student_id, nisn, student_name, class_name, jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              l.attendanceDate,
              stu?.id ?? null,
              l.nisn,
              studentName,
              className,
              l.jamMasuk,
              l.statusMasuk,
              l.jamPulang,
              l.statusPulang,
              l.metode,
              l.statusWa,
              l.keterangan,
            ],
          );
          summary.attendanceAdded++;
        }
      }
    } else {
      const store = readLocalStore();
      if (mode === 'replace') {
        store.attendanceLogs = [];
        store.nextLogId = 1;
      }
      for (const l of cleanLogs) {
        const stu = studentMap.get(l.nisn.toLowerCase());
        const studentName = l.studentName || stu?.name || l.nisn;
        const className = l.className || stu?.className || '';
        const existing = store.attendanceLogs.find(
          (item) =>
            item.attendanceDate === l.attendanceDate &&
            item.nisn.toLowerCase() === l.nisn.toLowerCase(),
        );
        if (existing) {
          existing.studentId = stu?.id ?? null;
          existing.studentName = studentName;
          existing.className = className;
          existing.jamMasuk = l.jamMasuk;
          existing.statusMasuk = l.statusMasuk;
          existing.jamPulang = l.jamPulang;
          existing.statusPulang = l.statusPulang;
          existing.metode = l.metode;
          existing.statusWa = l.statusWa;
          existing.keterangan = l.keterangan;
          summary.attendanceUpdated++;
        } else {
          store.attendanceLogs.push({
            id: store.nextLogId++,
            attendanceDate: l.attendanceDate,
            studentId: stu?.id ?? null,
            nisn: l.nisn,
            studentName,
            className,
            jamMasuk: l.jamMasuk,
            statusMasuk: l.statusMasuk,
            jamPulang: l.jamPulang,
            statusPulang: l.statusPulang,
            metode: l.metode,
            statusWa: l.statusWa,
            keterangan: l.keterangan,
          });
          summary.attendanceAdded++;
        }
      }
      writeLocalStore(store);
    }
  }

  // 4) SIKADU Accounts (always preserves existing password_hash & Admin accounts on replace!)
  if (hasAccounts && (mode === 'replace' || cleanAccounts.length > 0)) {
    if (isMysqlConfigured()) {
      const pool = await getMysqlPool();
      const [existingAllRows] = await pool.execute<RowDataPacket[]>(
        `SELECT id, role, username, password_hash FROM sikadu_accounts`,
      );
      const existingByKey = new Map<string, { id: number; passwordHash: string }>();
      for (const r of existingAllRows) {
        const key = `${String(r.role)}:${normalizeIdString(r.username).toLowerCase()}`;
        existingByKey.set(key, {
          id: Number(r.id),
          passwordHash: String(r.password_hash ?? ''),
        });
      }

      if (mode === 'replace') {
        const incomingKeys = new Set(
          cleanAccounts.map((a) => `${a.role}:${a.username.toLowerCase()}`),
        );
        for (const r of existingAllRows) {
          const roleStr = String(r.role);
          const key = `${roleStr}:${normalizeIdString(r.username).toLowerCase()}`;
          if (roleStr !== 'Admin' && !incomingKeys.has(key)) {
            await pool.execute(`DELETE FROM sikadu_accounts WHERE id = ?`, [Number(r.id)]);
          }
        }
      }

      for (const a of cleanAccounts) {
        const key = `${a.role}:${a.username.toLowerCase()}`;
        const existing = existingByKey.get(key);
        if (existing) {
          await pool.execute(
            `UPDATE sikadu_accounts SET name = ?, class_name = ?, subject = ? WHERE id = ?`,
            [a.name, a.className, a.subject, existing.id],
          );
          summary.accountsUpdated++;
        } else {
          await pool.execute(
            `INSERT INTO sikadu_accounts (role, username, password_hash, name, class_name, subject)
             VALUES (?, ?, '', ?, ?, ?)`,
            [a.role, a.username, a.name, a.className, a.subject],
          );
          summary.accountsAdded++;
        }
      }
    } else {
      const store = readLocalStore();
      const existingPasswordMap = new Map(
        store.sikaduAccounts.map((acc) => [
          `${acc.role}:${acc.username.toLowerCase()}`,
          acc.passwordHash,
        ]),
      );

      if (mode === 'replace') {
        store.sikaduAccounts = store.sikaduAccounts.filter((acc) => acc.role === 'Admin');
      }

      for (const a of cleanAccounts) {
        const key = `${a.role}:${a.username.toLowerCase()}`;
        const existing = store.sikaduAccounts.find(
          (acc) => acc.role === a.role && acc.username.toLowerCase() === a.username.toLowerCase(),
        );
        if (existing) {
          existing.name = a.name;
          existing.className = a.className;
          existing.subject = a.subject;
          summary.accountsUpdated++;
        } else {
          store.sikaduAccounts.push({
            id: store.nextAccountId++,
            role: a.role,
            username: a.username,
            passwordHash: existingPasswordMap.get(key) ?? '',
            name: a.name,
            className: a.className,
            subject: a.subject,
          });
          summary.accountsAdded++;
        }
      }
      writeLocalStore(store);
    }
  }

  // 5) Teacher notes
  if (hasNotes && (mode === 'replace' || cleanNotes.length > 0)) {
    if (isMysqlConfigured()) {
      const pool = await getMysqlPool();
      if (mode === 'replace') {
        await pool.execute(`DELETE FROM teacher_notes`);
      }
      const [existingRows] = await pool.execute<RowDataPacket[]>(
        `SELECT DATE_FORMAT(note_date, '%Y-%m-%d') AS note_date, subject, nisn, teacher_nip, note_text FROM teacher_notes`,
      );
      const seenSet = new Set(
        existingRows.map(
          (r) =>
            `${String(r.note_date)}|${normalizeIdString(r.nisn).toLowerCase()}|${String(r.subject ?? '').toLowerCase()}|${normalizeIdString(r.teacher_nip).toLowerCase()}|${String(r.note_text ?? '').trim()}`,
        ),
      );
      for (const n of cleanNotes) {
        const sig = `${n.noteDate}|${n.nisn.toLowerCase()}|${n.subject.toLowerCase()}|${n.teacherNip.toLowerCase()}|${n.noteText}`;
        if (seenSet.has(sig)) {
          summary.notesSkipped++;
          continue;
        }
        await pool.execute(
          `INSERT INTO teacher_notes (note_date, subject, class_name, nisn, note_text, teacher_nip)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [n.noteDate, n.subject, n.className, n.nisn, n.noteText, n.teacherNip],
        );
        seenSet.add(sig);
        summary.notesAdded++;
      }
    } else {
      const store = readLocalStore();
      if (mode === 'replace') {
        store.teacherNotes = [];
        store.nextNoteId = 1;
      }
      const seenSet = new Set(
        store.teacherNotes.map(
          (n) =>
            `${n.noteDate}|${n.nisn.toLowerCase()}|${n.subject.toLowerCase()}|${n.teacherNip.toLowerCase()}|${n.noteText.trim()}`,
        ),
      );
      for (const n of cleanNotes) {
        const sig = `${n.noteDate}|${n.nisn.toLowerCase()}|${n.subject.toLowerCase()}|${n.teacherNip.toLowerCase()}|${n.noteText}`;
        if (seenSet.has(sig)) {
          summary.notesSkipped++;
          continue;
        }
        store.teacherNotes.push({
          id: store.nextNoteId++,
          noteDate: n.noteDate,
          subject: n.subject,
          className: n.className,
          nisn: n.nisn,
          noteText: n.noteText,
          teacherNip: n.teacherNip,
        });
        seenSet.add(sig);
        summary.notesAdded++;
      }
      writeLocalStore(store);
    }
  }

  // 6) Settings (Principal info & school logo only; never touch PIN or Fonnte token!)
  if (hasSettings && rawPayload.settings) {
    const hasPName = typeof rawPayload.settings.principalName === 'string';
    const hasPNip = typeof rawPayload.settings.principalNip === 'string';
    const pName = hasPName ? rawPayload.settings.principalName!.trim() : '';
    const pNip = hasPNip ? rawPayload.settings.principalNip!.trim() : '';
    if (mode === 'replace' && (hasPName || hasPNip)) {
      await savePrincipalInfo({
        name: pName,
        nip: pNip,
      });
      summary.settingsUpdated = true;
    } else if (pName || pNip) {
      const existingPrincipal = await getPrincipalInfo();
      await savePrincipalInfo({
        name: pName || existingPrincipal.name,
        nip: pNip || existingPrincipal.nip,
      });
      summary.settingsUpdated = true;
    }
    if (validLogoToSave !== undefined) {
      await saveSchoolLogo(validLogoToSave);
      summary.logoUpdated = true;
    }
  }

  const modeLabel = mode === 'replace' ? 'Ganti Data' : 'Gabung & Perbarui';
  return {
    success: true,
    summary,
    message: `Pemulihan data (${modeLabel}) selesai: ${summary.studentsAdded + summary.studentsUpdated} siswa, ${summary.attendanceAdded + summary.attendanceUpdated} log presensi, ${summary.schedulesUpdated} jadwal, ${summary.accountsAdded + summary.accountsUpdated} akun user, ${summary.notesAdded} catatan baru${summary.notesSkipped > 0 ? ` (${summary.notesSkipped} duplikat dilewati)` : ''}${summary.logoUpdated ? ', logo sekolah diperbarui' : ''}. Password, PIN admin, dan token Fonnte yang tersimpan tetap aman.`,
  };
}



