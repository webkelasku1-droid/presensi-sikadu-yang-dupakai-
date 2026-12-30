import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type {
  AttendanceMonitoringResponse,
  AttendanceRecord,
  AttendanceTotalRecord,
  AttendanceTotalsResponse,
  ImportStudentsResult,
  ScheduleDay,
  Student,
} from '../types.ts';
import {
  formatIsoToDisplayDate,
  getJakartaNow,
  normalizeDateIso,
  normalizeTimeHHmm,
  normalizeTimeHHmmss,
  timeToSeconds,
} from './time.ts';
import { normalizeIdString, sanitizeText } from './sanitize.ts';
import { sendWhatsAppNotification } from './whatsapp.ts';

interface AttendanceLogEntity {
  id: number;
  attendanceDate: string; // YYYY-MM-DD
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

export interface SikaduAccountEntity {
  id: number;
  role: 'Admin' | 'Kepsek' | 'Wali' | 'Guru' | 'Siswa';
  username: string;
  passwordHash: string;
  name: string;
  className: string;
  subject: string;
}

export interface TeacherNoteEntity {
  id: number;
  noteDate: string; // YYYY-MM-DD
  subject: string;
  className: string;
  nisn: string;
  noteText: string;
  teacherNip: string;
}

export interface LocalStoreData {
  nextStudentId: number;
  nextLogId: number;
  nextAccountId: number;
  nextNoteId: number;
  students: Student[];
  schedules: ScheduleDay[];
  attendanceLogs: AttendanceLogEntity[];
  sikaduAccounts: SikaduAccountEntity[];
  teacherNotes: TeacherNoteEntity[];
  settings: Record<string, string>;
}

const DEFAULT_SCHEDULES: ScheduleDay[] = [
  { dayOfWeek: 1, day: 'Senin', masuk: '07:00', pulang: '14:00' },
  { dayOfWeek: 2, day: 'Selasa', masuk: '07:00', pulang: '14:00' },
  { dayOfWeek: 3, day: 'Rabu', masuk: '07:00', pulang: '14:00' },
  { dayOfWeek: 4, day: 'Kamis', masuk: '07:00', pulang: '14:00' },
  { dayOfWeek: 5, day: 'Jumat', masuk: '07:00', pulang: '11:30' },
  { dayOfWeek: 6, day: 'Sabtu', masuk: '07:00', pulang: '12:30' },
];

const SETTING_KEYS = {
  ADMIN_PIN_HASH: 'admin_pin_hash',
  FONNTE_TOKEN: 'fonnte_token',
  SCHOOL_LOGO: 'school_logo_data',
  PRINCIPAL_NAME: 'principal_name',
  PRINCIPAL_NIP: 'principal_nip',
} as const;

export function isMysqlConfigured(): boolean {
  return Boolean(
    process.env.MYSQL_HOST?.trim() &&
      process.env.MYSQL_USER?.trim() &&
      process.env.MYSQL_DATABASE?.trim(),
  );
}

let mysqlPool: mysql.Pool | null = null;
let mysqlSchemaPromise: Promise<void> | null = null;

async function ensureMysqlDatabaseExists(
  host: string,
  port: number,
  user: string,
  password: string,
  database: string,
): Promise<void> {
  const safeDbName = database.replace(/`/g, '');
  if (!safeDbName) return;
  const conn = await mysql.createConnection({ host, port, user, password });
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeDbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await conn.end();
  }
}

export async function getMysqlPool(): Promise<mysql.Pool> {
  const host = process.env.MYSQL_HOST!.trim();
  const portNum = Number.parseInt(process.env.MYSQL_PORT || '3306', 10);
  const port = Number.isFinite(portNum) ? portNum : 3306;
  const user = process.env.MYSQL_USER!.trim();
  const password = process.env.MYSQL_PASSWORD ?? '';
  const database = process.env.MYSQL_DATABASE!.trim();

  if (!mysqlPool) {
    mysqlPool = mysql.createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      dateStrings: true,
    });
  }

  if (!mysqlSchemaPromise) {
    mysqlSchemaPromise = initMysqlTables(mysqlPool)
      .catch(async (err: unknown) => {
        const mysqlErr = err as { code?: string };
        if (mysqlErr?.code === 'ER_BAD_DB_ERROR') {
          await ensureMysqlDatabaseExists(host, port, user, password, database);
          await initMysqlTables(mysqlPool!);
          return;
        }
        throw err;
      })
      .catch((err) => {
        mysqlSchemaPromise = null;
        throw err;
      });
  }
  await mysqlSchemaPromise;
  return mysqlPool;
}

async function initMysqlTables(pool: mysql.Pool): Promise<void> {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS students (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nisn VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(160) NOT NULL,
      class_name VARCHAR(32) NOT NULL DEFAULT '',
      parent_phone VARCHAR(32) NOT NULL DEFAULT '',
      barcode VARCHAR(64) NOT NULL UNIQUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS schedule_settings (
      day_of_week TINYINT PRIMARY KEY,
      day_name VARCHAR(20) NOT NULL,
      masuk_time VARCHAR(8) NOT NULL DEFAULT '07:00',
      pulang_time VARCHAR(8) NOT NULL DEFAULT '14:00',
      is_active TINYINT(1) NOT NULL DEFAULT 1
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS attendance_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      attendance_date DATE NOT NULL,
      student_id INT NULL,
      nisn VARCHAR(32) NOT NULL,
      student_name VARCHAR(160) NOT NULL,
      class_name VARCHAR(32) NOT NULL DEFAULT '',
      jam_masuk VARCHAR(16) NOT NULL DEFAULT '-',
      status_masuk VARCHAR(32) NOT NULL DEFAULT 'HADIR MASUK',
      jam_pulang VARCHAR(16) NOT NULL DEFAULT '-',
      status_pulang VARCHAR(32) NOT NULL DEFAULT 'BELUM PULANG',
      metode VARCHAR(64) NOT NULL DEFAULT '-',
      status_wa VARCHAR(160) NOT NULL DEFAULT '-',
      keterangan TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_attendance_date_nisn (attendance_date, nisn),
      INDEX idx_attendance_date (attendance_date),
      CONSTRAINT fk_attendance_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS app_settings (
      setting_key VARCHAR(64) PRIMARY KEY,
      setting_value MEDIUMTEXT NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS sikadu_accounts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      role ENUM('Admin', 'Kepsek', 'Wali', 'Guru', 'Siswa') NOT NULL,
      username VARCHAR(64) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      name VARCHAR(160) NOT NULL,
      class_name VARCHAR(32) NOT NULL DEFAULT '',
      subject VARCHAR(100) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_sikadu_role_username (role, username),
      INDEX idx_sikadu_username (username)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS teacher_notes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      note_date DATE NOT NULL,
      subject VARCHAR(100) NOT NULL DEFAULT '',
      class_name VARCHAR(32) NOT NULL DEFAULT '',
      nisn VARCHAR(32) NOT NULL,
      note_text TEXT NOT NULL,
      teacher_nip VARCHAR(64) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_notes_date (note_date),
      INDEX idx_notes_nisn (nisn),
      INDEX idx_notes_class (class_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  for (const s of DEFAULT_SCHEDULES) {
    await pool.execute(
      `INSERT IGNORE INTO schedule_settings (day_of_week, day_name, masuk_time, pulang_time, is_active) VALUES (?, ?, ?, ?, 1)`,
      [s.dayOfWeek, s.day, s.masuk, s.pulang],
    );
  }
}

// =========================================================================
// FALLBACK STORE (untuk mode preview sebelum MYSQL_* dikonfigurasi)
// =========================================================================
const STORE_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(STORE_DIR, 'presensi-store.json');

let memoryStore: LocalStoreData | null = null;

function createInitialStore(): LocalStoreData {
  return {
    nextStudentId: 1,
    nextLogId: 1,
    nextAccountId: 1,
    nextNoteId: 1,
    students: [],
    schedules: DEFAULT_SCHEDULES.map((s) => ({ ...s })),
    attendanceLogs: [],
    sikaduAccounts: [],
    teacherNotes: [],
    settings: {},
  };
}

export function readLocalStore(): LocalStoreData {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<LocalStoreData>;
      memoryStore = {
        nextStudentId: parsed.nextStudentId ?? 1,
        nextLogId: parsed.nextLogId ?? 1,
        nextAccountId: parsed.nextAccountId ?? 1,
        nextNoteId: parsed.nextNoteId ?? 1,
        students: Array.isArray(parsed.students) ? parsed.students : [],
        schedules:
          Array.isArray(parsed.schedules) && parsed.schedules.length === 6
            ? parsed.schedules
            : DEFAULT_SCHEDULES.map((s) => ({ ...s })),
        attendanceLogs: Array.isArray(parsed.attendanceLogs) ? parsed.attendanceLogs : [],
        sikaduAccounts: Array.isArray(parsed.sikaduAccounts) ? parsed.sikaduAccounts : [],
        teacherNotes: Array.isArray(parsed.teacherNotes) ? parsed.teacherNotes : [],
        settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
      };
      return memoryStore;
    }
  } catch (err) {
    console.warn('Could not read local fallback store, starting fresh:', err);
  }
  memoryStore = createInitialStore();
  writeLocalStore(memoryStore);
  return memoryStore;
}

export function writeLocalStore(data: LocalStoreData): void {
  memoryStore = data;
  try {
    if (!fs.existsSync(STORE_DIR)) {
      fs.mkdirSync(STORE_DIR, { recursive: true });
    }
    fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.warn('Local fallback store write skipped (read-only fs):', err);
  }
}

// =========================================================================
// SETTINGS REPOSITORY
// =========================================================================
export async function getAppSetting(key: string): Promise<string | null> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1`,
      [key],
    );
    if (rows.length === 0) return null;
    return String(rows[0].setting_value ?? '');
  }

  const store = readLocalStore();
  return store.settings[key] ?? null;
}

export async function setAppSetting(key: string, value: string | null): Promise<void> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    if (value === null || value === '') {
      await pool.execute(`DELETE FROM app_settings WHERE setting_key = ?`, [key]);
    } else {
      await pool.execute(
        `INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [key, value],
      );
    }
    return;
  }

  const store = readLocalStore();
  if (value === null || value === '') {
    delete store.settings[key];
  } else {
    store.settings[key] = value;
  }
  writeLocalStore(store);
}

export async function getAdminPinHash(): Promise<string | null> {
  return getAppSetting(SETTING_KEYS.ADMIN_PIN_HASH);
}

export async function setAdminPinHash(hash: string): Promise<void> {
  await setAppSetting(SETTING_KEYS.ADMIN_PIN_HASH, hash);
}

export async function getEffectiveFonnteToken(): Promise<{
  token: string;
  hasSavedToken: boolean;
  envManaged: boolean;
}> {
  const envToken = process.env.FONNTE_TOKEN?.trim() || '';
  const dbToken = (await getAppSetting(SETTING_KEYS.FONNTE_TOKEN))?.trim() || '';
  if (envToken) {
    return { token: envToken, hasSavedToken: true, envManaged: true };
  }
  return {
    token: dbToken,
    hasSavedToken: Boolean(dbToken),
    envManaged: false,
  };
}

export async function saveFonnteToken(token: string): Promise<void> {
  await setAppSetting(SETTING_KEYS.FONNTE_TOKEN, token.trim() || null);
}

export async function getSchoolLogo(): Promise<string | null> {
  const data = await getAppSetting(SETTING_KEYS.SCHOOL_LOGO);
  return data && data.trim() !== '' ? data : null;
}

export async function saveSchoolLogo(dataUrl: string | null): Promise<void> {
  await setAppSetting(SETTING_KEYS.SCHOOL_LOGO, dataUrl && dataUrl.trim() !== '' ? dataUrl.trim() : null);
}

export async function getPrincipalInfo(): Promise<{ name: string; nip: string }> {
  const [name, nip] = await Promise.all([
    getAppSetting(SETTING_KEYS.PRINCIPAL_NAME),
    getAppSetting(SETTING_KEYS.PRINCIPAL_NIP),
  ]);
  return {
    name: (name ?? '').trim(),
    nip: (nip ?? '').trim(),
  };
}

export async function savePrincipalInfo(input: {
  name: string;
  nip: string;
}): Promise<{ name: string; nip: string }> {
  const cleanName = input.name.trim().slice(0, 160);
  const cleanNip = input.nip.trim().slice(0, 64);
  await Promise.all([
    setAppSetting(SETTING_KEYS.PRINCIPAL_NAME, cleanName || null),
    setAppSetting(SETTING_KEYS.PRINCIPAL_NIP, cleanNip || null),
  ]);
  return { name: cleanName, nip: cleanNip };
}

// =========================================================================
// SCHEDULE REPOSITORY
// =========================================================================
export async function getSchedules(): Promise<ScheduleDay[]> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT day_of_week, day_name, masuk_time, pulang_time FROM schedule_settings ORDER BY day_of_week ASC`,
    );
    if (rows.length === 0) return DEFAULT_SCHEDULES.map((s) => ({ ...s }));
    return rows.map((r) => ({
      dayOfWeek: Number(r.day_of_week),
      day: String(r.day_name),
      masuk: normalizeTimeHHmm(String(r.masuk_time), '07:00'),
      pulang: normalizeTimeHHmm(String(r.pulang_time), '14:00'),
    }));
  }

  const store = readLocalStore();
  return store.schedules.map((s) => ({ ...s }));
}

export async function updateSchedules(scheduleData: ScheduleDay[]): Promise<void> {
  const normalized = DEFAULT_SCHEDULES.map((def, idx) => {
    const incoming = scheduleData.find((item) => item.dayOfWeek === def.dayOfWeek) || scheduleData[idx];
    return {
      dayOfWeek: def.dayOfWeek,
      day: def.day,
      masuk: normalizeTimeHHmm(incoming?.masuk, def.masuk),
      pulang: normalizeTimeHHmm(incoming?.pulang, def.pulang),
    };
  });

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    for (const item of normalized) {
      await pool.execute(
        `INSERT INTO schedule_settings (day_of_week, day_name, masuk_time, pulang_time, is_active)
         VALUES (?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE day_name = VALUES(day_name), masuk_time = VALUES(masuk_time), pulang_time = VALUES(pulang_time)`,
        [item.dayOfWeek, item.day, item.masuk, item.pulang],
      );
    }
    return;
  }

  const store = readLocalStore();
  store.schedules = normalized;
  writeLocalStore(store);
}

// =========================================================================
// STUDENTS REPOSITORY
// =========================================================================
export async function listStudents(): Promise<Student[]> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, nisn, name, class_name, parent_phone, barcode FROM students ORDER BY class_name ASC, name ASC`,
    );
    return rows.map((r) => ({
      id: Number(r.id),
      nisn: normalizeIdString(r.nisn),
      name: String(r.name ?? '').trim(),
      className: String(r.class_name ?? '').trim(),
      phone: normalizeIdString(r.parent_phone),
      barcode: normalizeIdString(r.barcode) || normalizeIdString(r.nisn),
    }));
  }

  const store = readLocalStore();
  return [...store.students].sort((a, b) => {
    const clsCmp = a.className.localeCompare(b.className);
    return clsCmp !== 0 ? clsCmp : a.name.localeCompare(b.name);
  });
}

export async function findStudentByCode(code: string): Promise<Student | null> {
  const clean = normalizeIdString(code);
  if (!clean) return null;

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, nisn, name, class_name, parent_phone, barcode
       FROM students
       WHERE nisn = ? OR barcode = ?
       LIMIT 1`,
      [clean, clean],
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: Number(r.id),
      nisn: normalizeIdString(r.nisn),
      name: String(r.name ?? '').trim(),
      className: String(r.class_name ?? '').trim(),
      phone: normalizeIdString(r.parent_phone),
      barcode: normalizeIdString(r.barcode) || normalizeIdString(r.nisn),
    };
  }

  const store = readLocalStore();
  return (
    store.students.find((s) => s.nisn === clean || s.barcode === clean) ?? null
  );
}

export async function createStudent(input: {
  nisn: string;
  name: string;
  className: string;
  phone: string;
  barcode: string;
}): Promise<{ success: boolean; message: string; student?: Student }> {
  const cleanNisn = normalizeIdString(input.nisn);
  const cleanName = sanitizeText(input.name, 160);
  const cleanClass = sanitizeText(input.className, 32);
  const cleanPhone = normalizeIdString(input.phone);
  const cleanBarcode = normalizeIdString(input.barcode) || (cleanNisn ? `BAR-${cleanNisn}` : '');

  if (!cleanNisn || !cleanName) {
    return { success: false, message: 'NISN dan Nama Siswa wajib diisi!' };
  }

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [dupRows] = await pool.execute<RowDataPacket[]>(
      `SELECT id FROM students WHERE nisn = ? OR barcode = ? LIMIT 1`,
      [cleanNisn, cleanBarcode],
    );
    if (dupRows.length > 0) {
      return { success: false, message: 'NISN atau Barcode sudah terdaftar pada siswa lain!' };
    }

    const [res] = await pool.execute<ResultSetHeader>(
      `INSERT INTO students (nisn, name, class_name, parent_phone, barcode) VALUES (?, ?, ?, ?, ?)`,
      [cleanNisn, cleanName, cleanClass, cleanPhone, cleanBarcode],
    );
    return {
      success: true,
      message: 'Siswa baru berhasil ditambahkan!',
      student: {
        id: res.insertId,
        nisn: cleanNisn,
        name: cleanName,
        className: cleanClass,
        phone: cleanPhone,
        barcode: cleanBarcode,
      },
    };
  }

  const store = readLocalStore();
  const exists = store.students.some(
    (s) =>
      s.nisn.toLowerCase() === cleanNisn.toLowerCase() ||
      s.barcode.toLowerCase() === cleanBarcode.toLowerCase(),
  );
  if (exists) {
    return { success: false, message: 'NISN atau Barcode sudah terdaftar pada siswa lain!' };
  }

  const created: Student = {
    id: store.nextStudentId++,
    nisn: cleanNisn,
    name: cleanName,
    className: cleanClass,
    phone: cleanPhone,
    barcode: cleanBarcode,
  };
  store.students.push(created);
  writeLocalStore(store);
  return { success: true, message: 'Siswa baru berhasil ditambahkan!', student: created };
}

export async function updateStudent(
  studentId: number,
  input: {
    nisn: string;
    name: string;
    className: string;
    phone: string;
    barcode: string;
  },
): Promise<{ success: boolean; message: string }> {
  const cleanNisn = normalizeIdString(input.nisn);
  const cleanName = sanitizeText(input.name, 160);
  const cleanClass = sanitizeText(input.className, 32);
  const cleanPhone = normalizeIdString(input.phone);
  const cleanBarcode = normalizeIdString(input.barcode) || (cleanNisn ? `BAR-${cleanNisn}` : '');

  if (!cleanNisn || !cleanName) {
    return { success: false, message: 'NISN dan Nama Siswa wajib diisi!' };
  }

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [dupRows] = await pool.execute<RowDataPacket[]>(
      `SELECT id FROM students WHERE (nisn = ? OR barcode = ?) AND id <> ? LIMIT 1`,
      [cleanNisn, cleanBarcode, studentId],
    );
    if (dupRows.length > 0) {
      return { success: false, message: 'NISN atau Barcode sudah digunakan oleh siswa lain!' };
    }

    const [res] = await pool.execute<ResultSetHeader>(
      `UPDATE students SET nisn = ?, name = ?, class_name = ?, parent_phone = ?, barcode = ? WHERE id = ?`,
      [cleanNisn, cleanName, cleanClass, cleanPhone, cleanBarcode, studentId],
    );
    if (res.affectedRows === 0) {
      return { success: false, message: 'Data siswa tidak ditemukan!' };
    }
    return { success: true, message: 'Data siswa berhasil diperbarui!' };
  }

  const store = readLocalStore();
  const idx = store.students.findIndex((s) => s.id === studentId);
  if (idx === -1) {
    return { success: false, message: 'Data siswa tidak ditemukan!' };
  }
  const dup = store.students.some(
    (s) =>
      s.id !== studentId &&
      (s.nisn.toLowerCase() === cleanNisn.toLowerCase() ||
        s.barcode.toLowerCase() === cleanBarcode.toLowerCase()),
  );
  if (dup) {
    return { success: false, message: 'NISN atau Barcode sudah digunakan oleh siswa lain!' };
  }

  store.students[idx] = {
    id: studentId,
    nisn: cleanNisn,
    name: cleanName,
    className: cleanClass,
    phone: cleanPhone,
    barcode: cleanBarcode,
  };
  writeLocalStore(store);
  return { success: true, message: 'Data siswa berhasil diperbarui!' };
}

export async function deleteStudent(studentId: number): Promise<{ success: boolean; message: string }> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [res] = await pool.execute<ResultSetHeader>(`DELETE FROM students WHERE id = ?`, [studentId]);
    if (res.affectedRows === 0) {
      return { success: false, message: 'Data siswa tidak ditemukan!' };
    }
    return { success: true, message: 'Data siswa berhasil dihapus!' };
  }

  const store = readLocalStore();
  const prevLen = store.students.length;
  store.students = store.students.filter((s) => s.id !== studentId);
  if (store.students.length === prevLen) {
    return { success: false, message: 'Data siswa tidak ditemukan!' };
  }
  writeLocalStore(store);
  return { success: true, message: 'Data siswa berhasil dihapus!' };
}

export async function deleteStudentsBatch(studentIds: number[]): Promise<number> {
  const uniqueIds = Array.from(
    new Set(studentIds.filter((n) => Number.isInteger(n) && n > 0)),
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
        `DELETE FROM students WHERE id IN (${placeholders})`,
        chunk,
      );
      deletedCount += res.affectedRows;
    }
    return deletedCount;
  }

  const targetSet = new Set(uniqueIds);
  const store = readLocalStore();
  const prevLen = store.students.length;
  store.students = store.students.filter((s) => !targetSet.has(s.id));
  const deletedCount = prevLen - store.students.length;
  if (deletedCount > 0) {
    writeLocalStore(store);
  }
  return deletedCount;
}

export async function importStudentsBatch(
  studentsList: Array<{
    nisn?: string;
    id?: string;
    name?: string;
    className?: string;
    class?: string;
    phone?: string;
    barcode?: string;
  }>,
): Promise<ImportStudentsResult> {
  if (!Array.isArray(studentsList) || studentsList.length === 0) {
    return {
      success: false,
      addedCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
      message: 'Tidak ada baris data siswa yang ditemukan pada file.',
    };
  }

  const existing = await listStudents();
  const existingNisn = new Set(existing.map((s) => s.nisn.toLowerCase()));
  const existingBarcode = new Set(existing.map((s) => s.barcode.toLowerCase()));

  let addedCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  const toInsert: Array<{
    nisn: string;
    name: string;
    className: string;
    phone: string;
    barcode: string;
  }> = [];

  for (const item of studentsList) {
    const cleanNisn = normalizeIdString(item.nisn ?? item.id);
    const cleanName = sanitizeText(item.name, 160);
    const cleanClass = sanitizeText(item.className ?? item.class, 32);
    const cleanPhone = normalizeIdString(item.phone);
    const cleanBarcode = normalizeIdString(item.barcode) || (cleanNisn ? `BAR-${cleanNisn}` : '');

    if (!cleanNisn || !cleanName) {
      invalidCount++;
      continue;
    }

    const nKey = cleanNisn.toLowerCase();
    const bKey = cleanBarcode.toLowerCase();
    if (existingNisn.has(nKey) || (cleanBarcode && existingBarcode.has(bKey))) {
      duplicateCount++;
      continue;
    }

    existingNisn.add(nKey);
    if (cleanBarcode) existingBarcode.add(bKey);
    toInsert.push({
      nisn: cleanNisn,
      name: cleanName,
      className: cleanClass,
      phone: cleanPhone,
      barcode: cleanBarcode,
    });
    addedCount++;
  }

  if (toInsert.length > 0) {
    if (isMysqlConfigured()) {
      const pool = await getMysqlPool();
      for (const row of toInsert) {
        await pool.execute(
          `INSERT INTO students (nisn, name, class_name, parent_phone, barcode) VALUES (?, ?, ?, ?, ?)`,
          [row.nisn, row.name, row.className, row.phone, row.barcode],
        );
      }
    } else {
      const store = readLocalStore();
      for (const row of toInsert) {
        store.students.push({
          id: store.nextStudentId++,
          nisn: row.nisn,
          name: row.name,
          className: row.className,
          phone: row.phone,
          barcode: row.barcode,
        });
      }
      writeLocalStore(store);
    }
  }

  return {
    success: true,
    addedCount,
    duplicateCount,
    invalidCount,
    message: `Impor selesai: ${addedCount} siswa baru ditambahkan, ${duplicateCount} data ganda dilewati${
      invalidCount > 0 ? `, ${invalidCount} baris tidak lengkap diabaikan` : ''
    }.`,
  };
}

// =========================================================================
// ATTENDANCE LOGS & MONITORING REPOSITORY
// =========================================================================
async function getAttendanceLogByDateAndNisn(
  isoDate: string,
  nisn: string,
): Promise<AttendanceLogEntity | null> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendance_date, student_id, nisn, student_name, class_name,
              jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan
       FROM attendance_logs
       WHERE attendance_date = ? AND nisn = ?
       LIMIT 1`,
      [isoDate, nisn],
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: Number(r.id),
      attendanceDate: String(r.attendance_date),
      studentId: r.student_id ? Number(r.student_id) : null,
      nisn: normalizeIdString(r.nisn),
      studentName: String(r.student_name ?? ''),
      className: String(r.class_name ?? ''),
      jamMasuk: String(r.jam_masuk ?? '-'),
      statusMasuk: String(r.status_masuk ?? 'HADIR MASUK'),
      jamPulang: String(r.jam_pulang ?? '-'),
      statusPulang: String(r.status_pulang ?? 'BELUM PULANG'),
      metode: String(r.metode ?? '-'),
      statusWa: String(r.status_wa ?? '-'),
      keterangan: String(r.keterangan ?? ''),
    };
  }

  const store = readLocalStore();
  return (
    store.attendanceLogs.find((l) => l.attendanceDate === isoDate && l.nisn === nisn) ?? null
  );
}

export async function listAllAttendanceLogsRaw(): Promise<AttendanceLogEntity[]> {
  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendance_date, student_id, nisn, student_name, class_name,
              jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan
       FROM attendance_logs
       ORDER BY attendance_date DESC, class_name ASC, student_name ASC, id DESC`,
    );
    return rows.map((r) => ({
      id: Number(r.id),
      attendanceDate: String(r.attendance_date),
      studentId: r.student_id ? Number(r.student_id) : null,
      nisn: normalizeIdString(r.nisn),
      studentName: String(r.student_name ?? ''),
      className: String(r.class_name ?? ''),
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
  return [...store.attendanceLogs].sort((a, b) => {
    if (a.attendanceDate !== b.attendanceDate) {
      return b.attendanceDate.localeCompare(a.attendanceDate);
    }
    const clsCmp = a.className.localeCompare(b.className, 'id', { numeric: true });
    if (clsCmp !== 0) return clsCmp;
    return a.studentName.localeCompare(b.studentName, 'id');
  });
}

export async function recordAttendanceScan(studentCode: string, method: string) {
  const cleanCode = normalizeIdString(studentCode);
  if (!cleanCode) {
    return { success: false, message: 'Kode Barcode / NISN kosong!' };
  }

  const student = await findStudentByCode(cleanCode);
  if (!student) {
    return { success: false, message: 'Barcode / NISN tidak terdaftar di sistem!' };
  }

  const now = getJakartaNow();
  const schedules = await getSchedules();
  const targetDay = now.dayOfWeek === 0 ? 6 : now.dayOfWeek;
  const daySchedule = schedules.find((s) => s.dayOfWeek === targetDay) || DEFAULT_SCHEDULES[0];

  const maxMasukStr = normalizeTimeHHmmss(daySchedule.masuk);
  const minPulangStr = normalizeTimeHHmmss(daySchedule.pulang);
  const nowSec = timeToSeconds(now.timeStr);
  const maxMasukSec = timeToSeconds(maxMasukStr);
  const minPulangSec = timeToSeconds(minPulangStr);

  const isWaktuPulang = minPulangSec >= 0 && nowSec >= minPulangSec;
  const existing = await getAttendanceLogByDateAndNisn(now.isoDate, student.nisn);

  if (existing && ['SAKIT', 'IZIN', 'ALFA'].includes(existing.statusMasuk)) {
    return {
      success: false,
      message: `${student.name} tercatat ${existing.statusMasuk} pada hari ini. Ubah status di Rekap Absen jika siswa hadir.`,
    };
  }

  const { token: fonnteToken } = await getEffectiveFonnteToken();
  let statusPresensi = '';
  let isWarning = false;
  let waStatusMsg = student.phone ? 'Menunggu Pengiriman' : 'No WA Kosong';

  if (isWaktuPulang) {
    statusPresensi = 'HADIR PULANG';

    if (existing && existing.jamPulang !== '' && existing.jamPulang !== '-') {
      return {
        success: false,
        message: `${student.name} sudah presensi masuk (${existing.jamMasuk}) dan pulang (${existing.jamPulang}) hari ini.`,
      };
    }

    if (student.phone) {
      waStatusMsg = await sendWhatsAppNotification({
        token: fonnteToken,
        phone: student.phone,
        name: student.name,
        className: student.className,
        status: statusPresensi,
        time: now.timeStr,
        date: now.displayDate,
      });
    }

    if (existing) {
      if (isMysqlConfigured()) {
        const pool = await getMysqlPool();
        await pool.execute(
          `UPDATE attendance_logs SET jam_pulang = ?, status_pulang = ?, metode = ?, status_wa = ? WHERE id = ?`,
          [now.timeStr, statusPresensi, sanitizeText(method, 64), waStatusMsg, existing.id],
        );
      } else {
        const store = readLocalStore();
        const item = store.attendanceLogs.find((l) => l.id === existing.id);
        if (item) {
          item.jamPulang = now.timeStr;
          item.statusPulang = statusPresensi;
          item.metode = sanitizeText(method, 64);
          item.statusWa = waStatusMsg;
          writeLocalStore(store);
        }
      }
    } else {
      if (isMysqlConfigured()) {
        const pool = await getMysqlPool();
        await pool.execute(
          `INSERT INTO attendance_logs
           (attendance_date, student_id, nisn, student_name, class_name, jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan)
           VALUES (?, ?, ?, ?, ?, '-', 'TIDAK ABSEN MASUK', ?, ?, ?, ?, '')`,
          [
            now.isoDate,
            student.id,
            student.nisn,
            student.name,
            student.className,
            now.timeStr,
            statusPresensi,
            sanitizeText(method, 64),
            waStatusMsg,
          ],
        );
      } else {
        const store = readLocalStore();
        store.attendanceLogs.push({
          id: store.nextLogId++,
          attendanceDate: now.isoDate,
          studentId: student.id,
          nisn: student.nisn,
          studentName: student.name,
          className: student.className,
          jamMasuk: '-',
          statusMasuk: 'TIDAK ABSEN MASUK',
          jamPulang: now.timeStr,
          statusPulang: statusPresensi,
          metode: sanitizeText(method, 64),
          statusWa: waStatusMsg,
          keterangan: '',
        });
        writeLocalStore(store);
      }
    }
  } else {
    if (existing) {
      return {
        success: false,
        message: `${student.name} sudah presensi masuk pukul ${existing.jamMasuk}. Presensi pulang dibuka mulai pukul ${daySchedule.pulang}.`,
      };
    }

    if (maxMasukSec >= 0 && nowSec > maxMasukSec) {
      statusPresensi = 'TERLAMBAT MASUK';
      isWarning = true;
    } else {
      statusPresensi = 'HADIR MASUK';
    }

    if (student.phone) {
      waStatusMsg = await sendWhatsAppNotification({
        token: fonnteToken,
        phone: student.phone,
        name: student.name,
        className: student.className,
        status: statusPresensi,
        time: now.timeStr,
        date: now.displayDate,
      });
    }

    if (isMysqlConfigured()) {
      const pool = await getMysqlPool();
      await pool.execute(
        `INSERT INTO attendance_logs
         (attendance_date, student_id, nisn, student_name, class_name, jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan)
         VALUES (?, ?, ?, ?, ?, ?, ?, '-', 'BELUM PULANG', ?, ?, '')`,
        [
          now.isoDate,
          student.id,
          student.nisn,
          student.name,
          student.className,
          now.timeStr,
          statusPresensi,
          sanitizeText(method, 64),
          waStatusMsg,
        ],
      );
    } else {
      const store = readLocalStore();
      store.attendanceLogs.push({
        id: store.nextLogId++,
        attendanceDate: now.isoDate,
        studentId: student.id,
        nisn: student.nisn,
        studentName: student.name,
        className: student.className,
        jamMasuk: now.timeStr,
        statusMasuk: statusPresensi,
        jamPulang: '-',
        statusPulang: 'BELUM PULANG',
        metode: sanitizeText(method, 64),
        statusWa: waStatusMsg,
        keterangan: '',
      });
      writeLocalStore(store);
    }
  }

  return {
    success: true,
    student: student.name,
    className: student.className,
    status: statusPresensi,
    time: now.timeStr,
    date: now.displayDate,
    isWarning,
    waStatus: waStatusMsg,
  };
}

export async function getAttendanceMonitoring(
  targetDateInput?: string,
): Promise<AttendanceMonitoringResponse> {
  const isoDate = normalizeDateIso(targetDateInput);
  const displayDate = formatIsoToDisplayDate(isoDate);

  const students = await listStudents();
  const logByNisn = new Map<string, AttendanceLogEntity>();

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendance_date, student_id, nisn, student_name, class_name,
              jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan
       FROM attendance_logs
       WHERE attendance_date = ?`,
      [isoDate],
    );
    for (const r of rows) {
      const nisn = normalizeIdString(r.nisn);
      if (nisn) {
        logByNisn.set(nisn, {
          id: Number(r.id),
          attendanceDate: String(r.attendance_date),
          studentId: r.student_id ? Number(r.student_id) : null,
          nisn,
          studentName: String(r.student_name ?? ''),
          className: String(r.class_name ?? ''),
          jamMasuk: String(r.jam_masuk ?? '-'),
          statusMasuk: String(r.status_masuk ?? 'HADIR MASUK'),
          jamPulang: String(r.jam_pulang ?? '-'),
          statusPulang: String(r.status_pulang ?? 'BELUM PULANG'),
          metode: String(r.metode ?? '-'),
          statusWa: String(r.status_wa ?? '-'),
          keterangan: String(r.keterangan ?? ''),
        });
      }
    }
  } else {
    const store = readLocalStore();
    for (const l of store.attendanceLogs) {
      if (l.attendanceDate === isoDate) {
        logByNisn.set(l.nisn, l);
      }
    }
  }

  const classesSet = new Set<string>();
  const records: AttendanceRecord[] = [];
  let sudahAbsen = 0;
  let tidakAbsen = 0;
  let terlambat = 0;
  let sakit = 0;
  let izin = 0;
  let alfa = 0;

  for (const student of students) {
    if (student.className) classesSet.add(student.className);
    const log = logByNisn.get(student.nisn);
    const isPresent = Boolean(log);
    const statusMasuk = log ? log.statusMasuk : 'TIDAK ABSEN';

    if (isPresent) {
      sudahAbsen++;
      if (statusMasuk === 'TERLAMBAT MASUK') terlambat++;
      if (statusMasuk === 'SAKIT') sakit++;
      if (statusMasuk === 'IZIN') izin++;
      if (statusMasuk === 'ALFA') alfa++;
    } else {
      tidakAbsen++;
    }

    records.push({
      nisn: student.nisn,
      name: student.name,
      className: student.className,
      phone: student.phone,
      hasAttended: isPresent,
      attendanceGroup: isPresent ? 'SUDAH_ABSEN' : 'TIDAK_ABSEN',
      jamMasuk: log ? log.jamMasuk : '-',
      statusMasuk,
      jamPulang: log ? log.jamPulang : '-',
      statusPulang: log ? log.statusPulang : '-',
      metode: log ? log.metode : '-',
      statusWa: log ? log.statusWa : '-',
      keterangan: log ? log.keterangan : '',
    });
  }

  return {
    success: true,
    date: displayDate,
    isoDate,
    classes: Array.from(classesSet).sort(),
    summary: {
      total: records.length,
      sudahAbsen,
      tidakAbsen,
      terlambat,
      sakit,
      izin,
      alfa,
    },
    records,
  };
}

export async function getAttendanceTotals(options?: {
  startDate?: string;
  endDate?: string;
}): Promise<AttendanceTotalsResponse> {
  const isoPattern = /^\d{4}-\d{2}-\d{2}$/;
  const rawStart = (options?.startDate ?? '').trim();
  const rawEnd = (options?.endDate ?? '').trim();
  let startDate = isoPattern.test(rawStart) ? rawStart : '';
  let endDate = isoPattern.test(rawEnd) ? rawEnd : '';

  if (startDate && endDate && startDate > endDate) {
    const temp = startDate;
    startDate = endDate;
    endDate = temp;
  }

  const students = await listStudents();
  const activeDatesSet = new Set<string>();
  const statsByNisn = new Map<
    string,
    { hadir: number; terlambat: number; sakit: number; izin: number; alfa: number }
  >();

  let minDate = '';
  let maxDate = '';

  const recordLog = (attendanceDate: string, nisn: string, statusMasuk: string) => {
    if (!attendanceDate) return;
    activeDatesSet.add(attendanceDate);
    if (!minDate || attendanceDate < minDate) minDate = attendanceDate;
    if (!maxDate || attendanceDate > maxDate) maxDate = attendanceDate;

    const cleanNisn = normalizeIdString(nisn);
    if (!cleanNisn) return;

    let entry = statsByNisn.get(cleanNisn);
    if (!entry) {
      entry = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, alfa: 0 };
      statsByNisn.set(cleanNisn, entry);
    }

    if (statusMasuk === 'SAKIT') {
      entry.sakit += 1;
    } else if (statusMasuk === 'IZIN') {
      entry.izin += 1;
    } else if (statusMasuk === 'ALFA') {
      entry.alfa += 1;
    } else if (statusMasuk === 'TERLAMBAT MASUK') {
      entry.hadir += 1;
      entry.terlambat += 1;
    } else {
      entry.hadir += 1;
    }
  };

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    const whereParts: string[] = [];
    const params: string[] = [];

    if (startDate) {
      whereParts.push('attendance_date >= ?');
      params.push(startDate);
    }
    if (endDate) {
      whereParts.push('attendance_date <= ?');
      params.push(endDate);
    }

    const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendance_date, nisn, status_masuk
       FROM attendance_logs
       ${whereClause}`,
      params,
    );

    for (const r of rows) {
      recordLog(
        String(r.attendance_date ?? ''),
        String(r.nisn ?? ''),
        String(r.status_masuk ?? 'HADIR MASUK'),
      );
    }
  } else {
    const store = readLocalStore();
    for (const l of store.attendanceLogs) {
      if (startDate && l.attendanceDate < startDate) continue;
      if (endDate && l.attendanceDate > endDate) continue;
      recordLog(l.attendanceDate, l.nisn, l.statusMasuk);
    }
  }

  const totalActiveDays = activeDatesSet.size;
  const classesSet = new Set<string>();
  const records: AttendanceTotalRecord[] = [];

  let totalHadir = 0;
  let totalTerlambat = 0;
  let totalSakit = 0;
  let totalIzin = 0;
  let totalAlfa = 0;
  let totalTidakAbsen = 0;

  for (const student of students) {
    if (student.className) classesSet.add(student.className);
    const entry = statsByNisn.get(student.nisn) ?? {
      hadir: 0,
      terlambat: 0,
      sakit: 0,
      izin: 0,
      alfa: 0,
    };
    const loggedDays = entry.hadir + entry.sakit + entry.izin + entry.alfa;
    const tidakAbsen = Math.max(0, totalActiveDays - loggedDays);
    const persenHadir =
      totalActiveDays > 0 ? Math.round((entry.hadir / totalActiveDays) * 1000) / 10 : 0;

    totalHadir += entry.hadir;
    totalTerlambat += entry.terlambat;
    totalSakit += entry.sakit;
    totalIzin += entry.izin;
    totalAlfa += entry.alfa;
    totalTidakAbsen += tidakAbsen;

    records.push({
      nisn: student.nisn,
      name: student.name,
      className: student.className,
      hadir: entry.hadir,
      terlambat: entry.terlambat,
      sakit: entry.sakit,
      izin: entry.izin,
      alfa: entry.alfa,
      tidakAbsen,
      persenHadir,
    });
  }

  const totalSlots = records.length * totalActiveDays;
  const rataRataKehadiran =
    totalSlots > 0 ? Math.round((totalHadir / totalSlots) * 1000) / 10 : 0;

  return {
    success: true,
    startDate,
    endDate,
    minDate,
    maxDate,
    totalActiveDays,
    classes: Array.from(classesSet).sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }),
    ),
    summary: {
      totalStudents: records.length,
      totalActiveDays,
      totalHadir,
      totalTerlambat,
      totalSakit,
      totalIzin,
      totalAlfa,
      totalTidakAbsen,
      rataRataKehadiran,
    },
    records,
  };
}

export async function saveAttendanceManualEdit(payload: {
  date?: string;
  nisn: string;
  statusMode: string;
  keterangan?: string;
}): Promise<{ success: boolean; message: string }> {
  const cleanNisn = normalizeIdString(payload.nisn);
  if (!cleanNisn) {
    return { success: false, message: 'NISN siswa tidak valid!' };
  }

  const student = await findStudentByCode(cleanNisn);
  if (!student) {
    return { success: false, message: 'Data siswa tidak ditemukan!' };
  }

  const isoDate = normalizeDateIso(payload.date);
  const displayDate = formatIsoToDisplayDate(isoDate);
  const statusMode = (payload.statusMode || 'SAKIT').toString().trim().toUpperCase();
  const keterangan = sanitizeText(payload.keterangan, 500);
  const existing = await getAttendanceLogByDateAndNisn(isoDate, student.nisn);

  if (statusMode === 'RESET') {
    if (existing) {
      if (isMysqlConfigured()) {
        const pool = await getMysqlPool();
        await pool.execute(`DELETE FROM attendance_logs WHERE id = ?`, [existing.id]);
      } else {
        const store = readLocalStore();
        store.attendanceLogs = store.attendanceLogs.filter((l) => l.id !== existing.id);
        writeLocalStore(store);
      }
    }
    return {
      success: true,
      message: `Status kehadiran ${student.name} pada ${displayDate} dikembalikan menjadi TIDAK ABSEN.`,
    };
  }

  const now = getJakartaNow();
  let jamMasukVal = '-';
  let statusMasukVal = statusMode;
  let jamPulangVal = '-';
  let statusPulangVal = statusMode;

  if (statusMode === 'HADIR' || statusMode === 'HADIR MASUK') {
    statusMasukVal = 'HADIR MASUK';
    jamMasukVal = existing && existing.jamMasuk && existing.jamMasuk !== '-' ? existing.jamMasuk : now.timeStr;
    jamPulangVal = existing ? existing.jamPulang || '-' : '-';
    statusPulangVal = existing ? existing.statusPulang || 'BELUM PULANG' : 'BELUM PULANG';
  } else if (statusMode === 'SAKIT' || statusMode === 'IZIN' || statusMode === 'ALFA') {
    jamMasukVal = '-';
    statusMasukVal = statusMode;
    jamPulangVal = '-';
    statusPulangVal = statusMode;
  } else {
    return { success: false, message: 'Pilihan status kehadiran tidak dikenali!' };
  }

  const statusWaVal = student.phone ? 'Input Manual Admin' : 'No WA Kosong';

  if (isMysqlConfigured()) {
    const pool = await getMysqlPool();
    await pool.execute(
      `INSERT INTO attendance_logs
       (attendance_date, student_id, nisn, student_name, class_name, jam_masuk, status_masuk, jam_pulang, status_pulang, metode, status_wa, keterangan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Edit Admin', ?, ?)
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
        statusWaVal,
        keterangan,
      ],
    );
  } else {
    const store = readLocalStore();
    if (existing) {
      const target = store.attendanceLogs.find((l) => l.id === existing.id);
      if (target) {
        target.jamMasuk = jamMasukVal;
        target.statusMasuk = statusMasukVal;
        target.jamPulang = jamPulangVal;
        target.statusPulang = statusPulangVal;
        target.metode = 'Edit Admin';
        target.statusWa = statusWaVal;
        target.keterangan = keterangan;
      }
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
        metode: 'Edit Admin',
        statusWa: statusWaVal,
        keterangan,
      });
    }
    writeLocalStore(store);
  }

  return {
    success: true,
    message: `Kehadiran ${student.name} (${statusMasukVal}) berhasil diperbarui!`,
  };
}
