export interface Student {
  id: number;
  nisn: string;
  name: string;
  className: string;
  phone: string;
  barcode: string;
}

export interface ScheduleDay {
  dayOfWeek: number;
  day: string;
  masuk: string;
  pulang: string;
}

export interface AttendanceRecord {
  nisn: string;
  name: string;
  className: string;
  phone: string;
  hasAttended: boolean;
  attendanceGroup: 'SUDAH_ABSEN' | 'TIDAK_ABSEN';
  jamMasuk: string;
  statusMasuk: string;
  jamPulang: string;
  statusPulang: string;
  metode: string;
  statusWa: string;
  keterangan: string;
}

export interface AttendanceMonitoringSummary {
  total: number;
  sudahAbsen: number;
  tidakAbsen: number;
  terlambat: number;
  sakit: number;
  izin: number;
  alfa: number;
}

export interface AttendanceMonitoringResponse {
  success: boolean;
  date: string;
  isoDate: string;
  classes: string[];
  summary: AttendanceMonitoringSummary;
  records: AttendanceRecord[];
  message?: string;
}

export interface AttendanceTotalRecord {
  nisn: string;
  name: string;
  className: string;
  hadir: number;
  terlambat: number;
  sakit: number;
  izin: number;
  alfa: number;
  tidakAbsen: number;
  persenHadir: number;
}

export interface AttendanceTotalSummary {
  totalStudents: number;
  totalActiveDays: number;
  totalHadir: number;
  totalTerlambat: number;
  totalSakit: number;
  totalIzin: number;
  totalAlfa: number;
  totalTidakAbsen: number;
  rataRataKehadiran: number;
}

export interface AttendanceTotalsResponse {
  success: boolean;
  startDate: string;
  endDate: string;
  minDate: string;
  maxDate: string;
  totalActiveDays: number;
  classes: string[];
  summary: AttendanceTotalSummary;
  records: AttendanceTotalRecord[];
  message?: string;
}

export interface ScanAttendanceResponse {
  success: boolean;
  student?: string;
  className?: string;
  status?: string;
  time?: string;
  date?: string;
  isWarning?: boolean;
  waStatus?: string;
  message?: string;
}

export interface AdminAuthStatus {
  needsSetup: boolean;
  envManaged: boolean;
}

export interface SoundConfig {
  speechEnabled: boolean;
  beepEnabled: boolean;
}

export interface AdminSettingsResponse {
  success: boolean;
  schedule: ScheduleDay[];
  hasSavedToken: boolean;
  maskedToken: string;
  envFonnteManaged: boolean;
  envPinManaged: boolean;
  principalName?: string;
  principalNip?: string;
  message?: string;
}

export interface ImportStudentsResult {
  success: boolean;
  addedCount: number;
  duplicateCount: number;
  invalidCount: number;
  message: string;
}

// =========================================================================
// SIKADU TYPES (Synchronized with Presensi)
// =========================================================================
export type SikaduRole = 'Admin' | 'Kepsek' | 'Wali' | 'Guru' | 'Siswa';
export type SikaduAttendanceCode = 'H' | 'I' | 'S' | 'A';

export interface SikaduUser {
  role: SikaduRole;
  username: string;
  nama: string;
  kelas?: string;
  mapel?: string;
}

export interface SikaduAuthStatus {
  needsSetup: boolean;
  envManaged: boolean;
}

export interface SikaduStudentOption {
  nisn: string;
  nama: string;
  kelas: string;
  phone?: string;
  hasPassword?: boolean;
}

export interface SikaduNoteItem {
  id: number;
  rawDate: string;
  tanggal: string;
  mapel: string;
  kelas: string;
  nisn: string;
  namaSiswa: string;
  namaGuru: string;
  teacherNip: string;
  catatan: string;
}

export interface SikaduAttendanceItem {
  id?: number;
  rawDate: string;
  tanggal: string;
  kelas: string;
  nisn: string;
  namaSiswa: string;
  status: SikaduAttendanceCode;
  statusPresensi: string;
  jamMasuk: string;
  jamPulang: string;
  metode: string;
  keterangan: string;
}

export interface SikaduStudentPortalData {
  siswa: {
    nisn: string;
    nama: string;
    kelas: string;
  };
  catatan: SikaduNoteItem[];
  kehadiran: SikaduAttendanceItem[];
}

export interface SikaduClassStudentAttendanceState {
  nisn: string;
  nama: string;
  status: SikaduAttendanceCode;
  statusPresensi: string;
  jamMasuk: string;
  jamPulang: string;
  metode: string;
  keterangan: string;
  hasRecord: boolean;
}

export interface SikaduClassRecapRow {
  nisn: string;
  nama: string;
  h: number;
  i: number;
  s: number;
  a: number;
  terlambat: number;
  catatanGuru: string;
}

export interface SikaduGlobalRecapRow {
  kelas: string;
  totalSiswa: number;
  h: number;
  i: number;
  s: number;
  a: number;
  total: number;
}

export interface SikaduAccountItem {
  username: string;
  nama: string;
  role: SikaduRole;
  detail: string;
  kelas: string;
  mapel: string;
  phone?: string;
  hasPassword: boolean;
  syncedWithPresensi?: boolean;
}

export interface SikaduWaliAssignment {
  nip: string;
  namaGuru: string;
  kelas: string;
}

export interface SikaduBatchStudentReport {
  nisn: string;
  nama: string;
  kelas: string;
  catatan: SikaduNoteItem[];
  kehadiran: SikaduAttendanceItem[];
  rekap: { h: number; i: number; s: number; a: number; total: number };
}

export interface SikaduSyncSummary {
  totalStudentsPresensi: number;
  totalClasses: number;
  totalSiswaWithPassword: number;
  totalAttendanceRecordsToday: number;
  totalTeacherNotes: number;
  totalWaliKelas: number;
  totalGuru: number;
  todayIso: string;
}

export interface MasterExportUserSummary {
  role: SikaduRole;
  username: string;
  name: string;
  className: string;
  subject: string;
  phone: string;
  hasPassword: boolean;
  source: 'SIKADU' | 'Presensi';
  totalAttendanceLogs: number;
  totalTeacherNotes: number;
  totalManualInputWali: number;
  totalEditedByAdmin: number;
  note: string;
}

export interface MasterExportCounts {
  students: number;
  attendanceLogs: number;
  schedules: number;
  sikaduAccounts: number;
  teacherNotes: number;
  hasSchoolLogo: boolean;
  totalAllUsers?: number;
  usersByRole?: Record<SikaduRole, number>;
}

export interface MasterDataExportPayload {
  exportedAt: string;
  appName: string;
  counts: MasterExportCounts;
  students: Student[];
  schedules: ScheduleDay[];
  attendanceLogs: Array<{
    id: number;
    attendanceDate: string;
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
  }>;
  sikaduAccounts: Array<{
    role: SikaduRole;
    username: string;
    name: string;
    className: string;
    subject: string;
    hasPassword: boolean;
  }>;
  userSummaries: MasterExportUserSummary[];
  teacherNotes: Array<{
    id: number;
    noteDate: string;
    subject: string;
    className: string;
    nisn: string;
    studentName: string;
    teacherNip: string;
    teacherName: string;
    noteText: string;
  }>;
  settings: {
    principalName: string;
    principalNip: string;
    hasSchoolLogo: boolean;
    schoolLogoData: string | null;
    hasFonnteToken: boolean;
    hasAdminPin: boolean;
  };
}

export interface MasterAdminOverview {
  presensi: {
    hasPin: boolean;
    envManaged: boolean;
  };
  sikadu: {
    envManaged: boolean;
    envUsername: string | null;
    admins: Array<{
      username: string;
      nama: string;
      hasPassword: boolean;
    }>;
  };
  counts?: MasterExportCounts;
}

export type MasterImportMode = 'merge' | 'replace';

export interface MasterImportPayload {
  mode: MasterImportMode;
  students?: Array<{
    nisn: string;
    name: string;
    className?: string;
    phone?: string;
    barcode?: string;
  }>;
  schedules?: Array<{
    dayOfWeek: number;
    day?: string;
    masuk: string;
    pulang: string;
  }>;
  attendanceLogs?: Array<{
    attendanceDate: string;
    nisn: string;
    studentName?: string;
    className?: string;
    jamMasuk?: string;
    statusMasuk?: string;
    jamPulang?: string;
    statusPulang?: string;
    metode?: string;
    statusWa?: string;
    keterangan?: string;
  }>;
  sikaduAccounts?: Array<{
    role: SikaduRole;
    username: string;
    name: string;
    className?: string;
    subject?: string;
  }>;
  teacherNotes?: Array<{
    noteDate: string;
    subject?: string;
    className?: string;
    nisn: string;
    teacherNip?: string;
    noteText: string;
  }>;
  settings?: {
    principalName?: string;
    principalNip?: string;
    schoolLogoData?: string | null;
  };
}

export interface MasterImportResult {
  success: boolean;
  message: string;
  summary: {
    studentsAdded: number;
    studentsUpdated: number;
    schedulesUpdated: number;
    attendanceAdded: number;
    attendanceUpdated: number;
    accountsAdded: number;
    accountsUpdated: number;
    notesAdded: number;
    notesSkipped: number;
    settingsUpdated: boolean;
    logoUpdated: boolean;
  };
}

