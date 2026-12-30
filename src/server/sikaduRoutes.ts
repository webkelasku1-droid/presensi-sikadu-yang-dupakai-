import express from 'express';
import {
  clearSessionCookie,
  isValidCsrfRequest,
  requireSikaduAuth,
  setSessionCookie,
  SIKADU_SESSION_COOKIE,
  signSikaduToken,
  type SikaduAuthenticatedRequest,
} from './auth.ts';
import {
  authenticateSikaduUser,
  createSikaduAccount,
  createTeacherNote,
  createTeacherNotesBatch,
  deleteSikaduAccount,
  deleteSikaduAccountsBatch,
  deleteSikaduAttendanceLog,
  deleteTeacherNote,
  deleteTeacherNotesBatch,
  getBatchStudentReportsByClass,
  getClassAttendanceStateForDate,
  getClassRecapReport,
  getGlobalRecapReport,
  getSikaduAuthStatus,
  getSikaduClassList,
  getSikaduStudentPortalData,
  getSikaduStudentsByClass,
  getSikaduSyncSummary,
  importSikaduAccountsBatch,
  isAllowedSikaduRole,
  listSikaduAccountsByRole,
  listSikaduAttendanceLogs,
  listSikaduNotes,
  listWaliAssignments,
  saveWaliAssignment,
  saveWaliMassAttendance,
  setupInitialSikaduAdmin,
  updateSikaduAccount,
  updateSikaduAttendanceLog,
  updateTeacherNote,
} from './sikaduRepository.ts';
import { getPrincipalInfo, getSchedules, saveSchoolLogo } from './repository.ts';
import { isValidLogoDataUrl } from './sanitize.ts';

export const sikaduRouter = express.Router();

// =========================================================================
// PUBLIC AUTH ROUTES
// =========================================================================
sikaduRouter.get('/auth-status', async (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const status = await getSikaduAuthStatus();
    res.json(status);
  } catch (error) {
    console.error('Failed to check SIKADU auth status:', error);
    res.status(500).json({
      needsSetup: false,
      envManaged: false,
      message: 'Gagal memeriksa status autentikasi SIKADU.',
    });
  }
});

sikaduRouter.post('/setup-admin', async (req, res) => {
  try {
    const body = req.body as { username?: string; nama?: string; password?: string };
    const result = await setupInitialSikaduAdmin({
      username: typeof body?.username === 'string' ? body.username : '',
      nama: typeof body?.nama === 'string' ? body.nama : '',
      password: typeof body?.password === 'string' ? body.password : '',
    });
    if (!result.success || !result.user) {
      res.status(400).json(result);
      return;
    }
    const token = signSikaduToken(result.user);
    setSessionCookie(res, SIKADU_SESSION_COOKIE, token);
    res.json({ success: true, token, user: result.user, message: result.message });
  } catch (error) {
    console.error('Failed to setup SIKADU admin:', error);
    res.status(500).json({ success: false, message: 'Gagal membuat akun Admin SIKADU.' });
  }
});

sikaduRouter.post('/login', async (req, res) => {
  try {
    const body = req.body as { username?: string; password?: string };
    const username = typeof body?.username === 'string' ? body.username : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const result = await authenticateSikaduUser(username, password);
    if (!result.success || !result.user) {
      res.status(401).json({ success: false, message: result.message || 'Login gagal.' });
      return;
    }
    const token = signSikaduToken(result.user);
    setSessionCookie(res, SIKADU_SESSION_COOKIE, token);
    res.json({ success: true, token, user: result.user });
  } catch (error) {
    console.error('SIKADU login failed:', error);
    res.status(500).json({ success: false, message: 'Gagal memverifikasi login SIKADU.' });
  }
});

sikaduRouter.post('/logout', (req, res) => {
  if (!isValidCsrfRequest(req)) {
    res.status(403).json({ success: false, message: 'Permintaan logout ditolak.' });
    return;
  }
  clearSessionCookie(res, SIKADU_SESSION_COOKIE);
  res.json({ success: true });
});

// Cek sesi aktif saat reload / validasi token
sikaduRouter.get('/me', requireSikaduAuth(), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = (req as SikaduAuthenticatedRequest).sikaduUser!;
  const principal = await getPrincipalInfo().catch(() => ({ name: '', nip: '' }));
  res.json({
    success: true,
    user: {
      role: user.role,
      username: user.username,
      nama: user.nama,
      kelas: user.kelas,
      mapel: user.mapel,
    },
    principalName: principal.name,
    principalNip: principal.nip,
  });
});

// =========================================================================
// SHARED LOOKUPS (Staf terautentikasi: Admin, Kepsek, Wali, Guru)
// =========================================================================
sikaduRouter.get(
  '/classes',
  requireSikaduAuth(['Admin', 'Kepsek', 'Wali', 'Guru']),
  async (_req, res) => {
    try {
      const classes = await getSikaduClassList();
      res.json({ success: true, classes });
    } catch (error) {
      console.error('Failed to get SIKADU classes:', error);
      res.status(500).json({ success: false, classes: [], message: 'Gagal memuat daftar kelas.' });
    }
  },
);

sikaduRouter.get(
  '/students',
  requireSikaduAuth(['Admin', 'Kepsek', 'Wali', 'Guru']),
  async (req, res) => {
    try {
      const user = (req as SikaduAuthenticatedRequest).sikaduUser!;
      const requestedKelas = typeof req.query.kelas === 'string' ? req.query.kelas.trim() : '';
      // Wali hanya boleh mengakses kelas binaannya sendiri
      const effectiveKelas = user.role === 'Wali' ? user.kelas || '' : requestedKelas;
      const students = await getSikaduStudentsByClass(effectiveKelas);
      res.json({ success: true, students });
    } catch (error) {
      console.error('Failed to get SIKADU students:', error);
      res.status(500).json({ success: false, students: [], message: 'Gagal memuat daftar siswa.' });
    }
  },
);

// =========================================================================
// SISWA PORTAL (hanya membaca data miliknya sendiri dari token)
// =========================================================================
sikaduRouter.get('/siswa/data', requireSikaduAuth(['Siswa']), async (req, res) => {
  try {
    const user = (req as SikaduAuthenticatedRequest).sikaduUser!;
    const data = await getSikaduStudentPortalData(user.username);
    res.json({ success: true, ...data });
  } catch (error) {
    console.error('Failed to load SIKADU student data:', error);
    res.status(500).json({ success: false, message: 'Gagal memuat data siswa.' });
  }
});

// =========================================================================
// GURU MAPEL ROUTES
// =========================================================================
sikaduRouter.post('/guru/notes', requireSikaduAuth(['Guru', 'Admin']), async (req, res) => {
  try {
    const user = (req as SikaduAuthenticatedRequest).sikaduUser!;
    const body = req.body as {
      tanggal?: string;
      mapel?: string;
      kelas?: string;
      nisn?: string;
      catatan?: string;
    };
    const result = await createTeacherNote({
      tanggal: typeof body?.tanggal === 'string' ? body.tanggal : undefined,
      mapel: user.role === 'Guru' ? user.mapel || 'Guru Mapel' : body?.mapel || 'Umum',
      kelas: typeof body?.kelas === 'string' ? body.kelas : '',
      nisn: typeof body?.nisn === 'string' ? body.nisn : '',
      catatan: typeof body?.catatan === 'string' ? body.catatan : '',
      nipGuru: user.username,
    });
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to save teacher note:', error);
    res.status(500).json({ success: false, message: 'Gagal menyimpan catatan guru.' });
  }
});

sikaduRouter.post('/guru/notes/batch', requireSikaduAuth(['Guru', 'Admin']), async (req, res) => {
  try {
    const user = (req as SikaduAuthenticatedRequest).sikaduUser!;
    const body = req.body as {
      tanggal?: string;
      mapel?: string;
      entries?: Array<{ nisn: string; kelas?: string; catatan: string }>;
    };
    const result = await createTeacherNotesBatch({
      tanggal: typeof body?.tanggal === 'string' ? body.tanggal : undefined,
      mapel: user.role === 'Guru' ? user.mapel || 'Guru Mapel' : body?.mapel || 'Umum',
      nipGuru: user.username,
      entries: Array.isArray(body?.entries) ? body.entries : [],
    });
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to save batch teacher notes:', error);
    res.status(500).json({ success: false, message: 'Gagal menyimpan catatan massal.' });
  }
});

// =========================================================================
// WALI KELAS ROUTES (dibatasi ke kelas binaan milik Wali)
// =========================================================================
sikaduRouter.get('/wali/attendance-state', requireSikaduAuth(['Wali']), async (req, res) => {
  try {
    const user = (req as SikaduAuthenticatedRequest).sikaduUser!;
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    if (!user.kelas) {
      res.status(400).json({
        success: false,
        message: 'Kelas binaan belum ditetapkan pada akun Wali Kelas Anda.',
      });
      return;
    }
    const state = await getClassAttendanceStateForDate(user.kelas, dateParam);
    res.json({ success: true, ...state });
  } catch (error) {
    console.error('Failed to load wali attendance state:', error);
    res.status(500).json({ success: false, message: 'Gagal memuat status presensi kelas.' });
  }
});

sikaduRouter.post('/wali/attendance', requireSikaduAuth(['Wali']), async (req, res) => {
  try {
    const user = (req as SikaduAuthenticatedRequest).sikaduUser!;
    if (!user.kelas) {
      res.status(400).json({
        success: false,
        message: 'Kelas binaan belum ditetapkan pada akun Wali Kelas Anda.',
      });
      return;
    }
    const body = req.body as {
      tanggal?: string;
      entries?: Array<{
        nisn: string;
        status: string;
        keterangan?: string;
        jamMasuk?: string;
        jamPulang?: string;
      }>;
    };
    const result = await saveWaliMassAttendance({
      className: user.kelas,
      dateInput: typeof body?.tanggal === 'string' ? body.tanggal : undefined,
      entries: Array.isArray(body?.entries)
        ? body.entries.map((entry) => ({
            nisn: typeof entry?.nisn === 'string' ? entry.nisn : '',
            status: typeof entry?.status === 'string' ? entry.status : 'H',
            keterangan: typeof entry?.keterangan === 'string' ? entry.keterangan : '',
            jamMasuk: typeof entry?.jamMasuk === 'string' ? entry.jamMasuk : undefined,
            jamPulang: typeof entry?.jamPulang === 'string' ? entry.jamPulang : undefined,
          }))
        : [],
    });
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to save wali attendance:', error);
    res.status(500).json({ success: false, message: 'Gagal menyimpan presensi kelas.' });
  }
});

sikaduRouter.get('/wali/report', requireSikaduAuth(['Wali']), async (req, res) => {
  try {
    const user = (req as SikaduAuthenticatedRequest).sikaduUser!;
    const rekap = user.kelas ? await getClassRecapReport(user.kelas) : [];
    res.json({ success: true, kelas: user.kelas || '-', rekap });
  } catch (error) {
    console.error('Failed to load wali report:', error);
    res.status(500).json({ success: false, rekap: [], message: 'Gagal memuat rekap kelas.' });
  }
});

// =========================================================================
// KEPALA SEKOLAH & ADMIN REPORT ROUTES
// =========================================================================
sikaduRouter.get(
  '/reports/global',
  requireSikaduAuth(['Kepsek', 'Admin']),
  async (_req, res) => {
    try {
      const globalData = await getGlobalRecapReport();
      res.json({ success: true, globalData });
    } catch (error) {
      console.error('Failed to load global recap:', error);
      res.status(500).json({ success: false, globalData: [], message: 'Gagal memuat rekap global.' });
    }
  },
);

sikaduRouter.get(
  '/reports/class',
  requireSikaduAuth(['Kepsek', 'Admin']),
  async (req, res) => {
    try {
      const kelas = typeof req.query.kelas === 'string' ? req.query.kelas.trim() : '';
      const rekap = kelas ? await getClassRecapReport(kelas) : [];
      res.json({ success: true, kelas, rekap });
    } catch (error) {
      console.error('Failed to load class recap:', error);
      res.status(500).json({ success: false, rekap: [], message: 'Gagal memuat rekap kelas.' });
    }
  },
);

sikaduRouter.get(
  '/admin/reports/students',
  requireSikaduAuth(['Admin']),
  async (req, res) => {
    try {
      const kelas = typeof req.query.kelas === 'string' ? req.query.kelas.trim() : '';
      const reports = kelas ? await getBatchStudentReportsByClass(kelas) : [];
      res.json({ success: true, kelas, reports });
    } catch (error) {
      console.error('Failed to load batch student reports:', error);
      res.status(500).json({
        success: false,
        reports: [],
        message: 'Gagal memuat laporan massal siswa.',
      });
    }
  },
);

// =========================================================================
// ADMIN SIKADU MANAGEMENT ROUTES
// =========================================================================
sikaduRouter.get('/admin/sync-summary', requireSikaduAuth(['Admin']), async (_req, res) => {
  try {
    const summary = await getSikaduSyncSummary();
    res.json({ success: true, summary });
  } catch (error) {
    console.error('Failed to load sync summary:', error);
    res.status(500).json({ success: false, message: 'Gagal memuat ringkasan sinkronisasi.' });
  }
});

sikaduRouter.get('/admin/accounts', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const roleParam = typeof req.query.role === 'string' ? req.query.role.trim() : 'Siswa';
    if (!isAllowedSikaduRole(roleParam)) {
      res.status(400).json({ success: false, accounts: [], message: 'Role tidak valid.' });
      return;
    }
    if (roleParam === 'Admin') {
      res.status(403).json({
        success: false,
        accounts: [],
        message: 'Pengelolaan akun Admin hanya tersedia di Dasbor Admin Utama.',
      });
      return;
    }
    const accounts = await listSikaduAccountsByRole(roleParam);
    res.json({ success: true, accounts });
  } catch (error) {
    console.error('Failed to list SIKADU accounts:', error);
    res.status(500).json({ success: false, accounts: [], message: 'Gagal memuat data akun.' });
  }
});

sikaduRouter.post('/admin/accounts', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const body = req.body as {
      role?: string;
      username?: string;
      password?: string;
      nama?: string;
      kelas?: string;
      mapel?: string;
      phone?: string;
    };
    if (!body?.role || !isAllowedSikaduRole(body.role)) {
      res.status(400).json({ success: false, message: 'Role tidak valid.' });
      return;
    }
    if (body.role === 'Admin') {
      res.status(403).json({
        success: false,
        message: 'Pengelolaan akun Admin hanya tersedia di Dasbor Admin Utama.',
      });
      return;
    }
    const result = await createSikaduAccount({
      role: body.role,
      username: body.username ?? '',
      password: body.password ?? '',
      nama: body.nama ?? '',
      kelas: body.kelas,
      mapel: body.mapel,
      phone: body.phone,
    });
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to create SIKADU account:', error);
    res.status(500).json({ success: false, message: 'Gagal menambahkan akun.' });
  }
});

sikaduRouter.put('/admin/accounts', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const body = req.body as {
      role?: string;
      usernameLama?: string;
      usernameBaru?: string;
      password?: string;
      nama?: string;
      kelas?: string;
      mapel?: string;
      phone?: string;
    };
    if (!body?.role || !isAllowedSikaduRole(body.role)) {
      res.status(400).json({ success: false, message: 'Role tidak valid.' });
      return;
    }
    if (body.role === 'Admin') {
      res.status(403).json({
        success: false,
        message: 'Pengelolaan akun Admin hanya tersedia di Dasbor Admin Utama.',
      });
      return;
    }
    const result = await updateSikaduAccount({
      role: body.role,
      usernameLama: body.usernameLama ?? '',
      usernameBaru: body.usernameBaru,
      password: body.password,
      nama: body.nama ?? '',
      kelas: body.kelas,
      mapel: body.mapel,
      phone: body.phone,
    });
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to update SIKADU account:', error);
    res.status(500).json({ success: false, message: 'Gagal memperbarui akun.' });
  }
});

sikaduRouter.delete('/admin/accounts', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const roleParam = typeof req.query.role === 'string' ? req.query.role.trim() : '';
    const username = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    if (!isAllowedSikaduRole(roleParam) || !username) {
      res.status(400).json({ success: false, message: 'Role dan username wajib disertakan.' });
      return;
    }
    if (roleParam === 'Admin') {
      res.status(403).json({
        success: false,
        message: 'Pengelolaan akun Admin hanya tersedia di Dasbor Admin Utama.',
      });
      return;
    }
    const result = await deleteSikaduAccount(roleParam, username);
    if (!result.success) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to delete SIKADU account:', error);
    res.status(500).json({ success: false, message: 'Gagal menghapus akun.' });
  }
});

sikaduRouter.post('/admin/accounts/delete-batch', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const body = req.body as { role?: string; usernames?: unknown };
    const roleParam = typeof body?.role === 'string' ? body.role.trim() : '';
    if (!isAllowedSikaduRole(roleParam)) {
      res.status(400).json({ success: false, deletedCount: 0, message: 'Role tidak valid.' });
      return;
    }
    if (roleParam === 'Admin') {
      res.status(403).json({
        success: false,
        deletedCount: 0,
        message: 'Pengelolaan akun Admin hanya tersedia di Dasbor Admin Utama.',
      });
      return;
    }
    const rawUsernames = Array.isArray(body?.usernames) ? body.usernames : [];
    const uniqueUsernames = Array.from(
      new Set(
        rawUsernames
          .map((v) => (typeof v === 'string' ? v.trim() : ''))
          .filter(Boolean),
      ),
    );
    if (uniqueUsernames.length === 0) {
      res.status(400).json({
        success: false,
        deletedCount: 0,
        message: 'Pilih minimal satu akun untuk dihapus.',
      });
      return;
    }
    const deletedCount = await deleteSikaduAccountsBatch(roleParam, uniqueUsernames);
    res.json({
      success: deletedCount > 0,
      deletedCount,
      message:
        deletedCount > 0
          ? `${deletedCount} akun ${roleParam} berhasil dihapus.`
          : 'Tidak ada akun yang berhasil dihapus.',
    });
  } catch (error) {
    console.error('Failed to batch delete SIKADU accounts:', error);
    res.status(500).json({ success: false, deletedCount: 0, message: 'Gagal menghapus akun terpilih.' });
  }
});

sikaduRouter.post('/admin/accounts/import', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const body = req.body as {
      role?: string;
      rows?: Array<{
        username: string;
        password: string;
        nama: string;
        extra?: string;
        phone?: string;
      }>;
    };
    if (!body?.role || !isAllowedSikaduRole(body.role)) {
      res.status(400).json({ success: false, message: 'Role tidak valid.' });
      return;
    }
    if (body.role === 'Admin') {
      res.status(403).json({
        success: false,
        message: 'Pengelolaan akun Admin hanya tersedia di Dasbor Admin Utama.',
      });
      return;
    }
    const result = await importSikaduAccountsBatch(body.role, body.rows ?? []);
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to import SIKADU accounts:', error);
    res.status(500).json({ success: false, message: 'Gagal mengimpor akun dari file Excel.' });
  }
});

sikaduRouter.get('/admin/notes', requireSikaduAuth(['Admin']), async (_req, res) => {
  try {
    const notes = await listSikaduNotes();
    res.json({ success: true, notes });
  } catch (error) {
    console.error('Failed to list notes:', error);
    res.status(500).json({ success: false, notes: [], message: 'Gagal memuat catatan guru.' });
  }
});

sikaduRouter.put('/admin/notes/:id', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ success: false, message: 'ID catatan tidak valid.' });
      return;
    }
    const body = req.body as { catatan?: string };
    const result = await updateTeacherNote(id, typeof body?.catatan === 'string' ? body.catatan : '');
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to update note:', error);
    res.status(500).json({ success: false, message: 'Gagal memperbarui catatan.' });
  }
});

sikaduRouter.delete('/admin/notes/:id', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ success: false, message: 'ID catatan tidak valid.' });
      return;
    }
    const result = await deleteTeacherNote(id);
    if (!result.success) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to delete note:', error);
    res.status(500).json({ success: false, message: 'Gagal menghapus catatan.' });
  }
});

sikaduRouter.post('/admin/notes/delete-batch', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const body = req.body as { ids?: unknown };
    const rawIds = Array.isArray(body?.ids) ? body.ids : [];
    const uniqueIds = Array.from(
      new Set(
        rawIds
          .map((v) => Number(v))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    );
    if (uniqueIds.length === 0) {
      res.status(400).json({
        success: false,
        deletedCount: 0,
        message: 'Pilih minimal satu catatan untuk dihapus.',
      });
      return;
    }
    const deletedCount = await deleteTeacherNotesBatch(uniqueIds);
    res.json({
      success: deletedCount > 0,
      deletedCount,
      message:
        deletedCount > 0
          ? `${deletedCount} catatan guru berhasil dihapus.`
          : 'Tidak ada catatan guru yang berhasil dihapus.',
    });
  } catch (error) {
    console.error('Failed to batch delete notes:', error);
    res.status(500).json({ success: false, deletedCount: 0, message: 'Gagal menghapus catatan terpilih.' });
  }
});

sikaduRouter.get('/admin/attendance', requireSikaduAuth(['Admin']), async (_req, res) => {
  try {
    const [records, schedules] = await Promise.all([
      listSikaduAttendanceLogs(),
      getSchedules(),
    ]);
    res.json({ success: true, records, schedules });
  } catch (error) {
    console.error('Failed to list SIKADU attendance:', error);
    res.status(500).json({
      success: false,
      records: [],
      message: 'Gagal memuat daftar hadir.',
    });
  }
});

sikaduRouter.put('/admin/attendance/:id', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ success: false, message: 'ID kehadiran tidak valid.' });
      return;
    }
    const body = req.body as {
      status?: string;
      keterangan?: string;
      jamMasuk?: string;
      jamPulang?: string;
    };
    const result = await updateSikaduAttendanceLog(
      id,
      typeof body?.status === 'string' ? body.status : 'H',
      typeof body?.keterangan === 'string' ? body.keterangan : '',
      {
        jamMasuk: typeof body?.jamMasuk === 'string' ? body.jamMasuk : undefined,
        jamPulang: typeof body?.jamPulang === 'string' ? body.jamPulang : undefined,
      },
    );
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to update SIKADU attendance:', error);
    res.status(500).json({ success: false, message: 'Gagal memperbarui kehadiran.' });
  }
});

sikaduRouter.delete('/admin/attendance/:id', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ success: false, message: 'ID kehadiran tidak valid.' });
      return;
    }
    const result = await deleteSikaduAttendanceLog(id);
    if (!result.success) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to delete SIKADU attendance:', error);
    res.status(500).json({ success: false, message: 'Gagal menghapus kehadiran.' });
  }
});

sikaduRouter.post('/admin/attendance/delete-batch', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const body = req.body as { ids?: unknown };
    const rawIds = Array.isArray(body?.ids) ? body.ids : [];
    const uniqueIds = Array.from(
      new Set(
        rawIds
          .map((v) => Number(v))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    );
    if (uniqueIds.length === 0) {
      res.status(400).json({
        success: false,
        deletedCount: 0,
        message: 'Pilih minimal satu data kehadiran untuk dihapus.',
      });
      return;
    }
    if (uniqueIds.length > 500) {
      res.status(400).json({
        success: false,
        deletedCount: 0,
        message: 'Maksimal 500 data kehadiran dapat dihapus sekaligus.',
      });
      return;
    }
    let deletedCount = 0;
    for (const id of uniqueIds) {
      const result = await deleteSikaduAttendanceLog(id);
      if (result.success) deletedCount++;
    }
    res.json({
      success: deletedCount > 0,
      deletedCount,
      message:
        deletedCount > 0
          ? `${deletedCount} data kehadiran berhasil dihapus.`
          : 'Tidak ada data kehadiran yang berhasil dihapus.',
    });
  } catch (error) {
    console.error('Failed to batch delete SIKADU attendance:', error);
    res.status(500).json({ success: false, deletedCount: 0, message: 'Gagal menghapus data kehadiran terpilih.' });
  }
});

sikaduRouter.get('/admin/wali', requireSikaduAuth(['Admin']), async (_req, res) => {
  try {
    const waliList = await listWaliAssignments();
    res.json({ success: true, waliList });
  } catch (error) {
    console.error('Failed to list wali:', error);
    res.status(500).json({ success: false, waliList: [], message: 'Gagal memuat data wali kelas.' });
  }
});

sikaduRouter.post('/admin/wali', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const body = req.body as {
      nip?: string;
      nama?: string;
      kelas?: string;
      password?: string;
    };
    const result = await saveWaliAssignment({
      nip: body?.nip ?? '',
      nama: body?.nama,
      kelas: body?.kelas ?? '',
      password: body?.password,
    });
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (error) {
    console.error('Failed to save wali assignment:', error);
    res.status(500).json({ success: false, message: 'Gagal menyimpan penugasan wali kelas.' });
  }
});

sikaduRouter.put('/admin/logo', requireSikaduAuth(['Admin']), async (req, res) => {
  try {
    const body = req.body as { logoDataUrl?: string | null };
    const logoDataUrl = typeof body?.logoDataUrl === 'string' ? body.logoDataUrl.trim() : '';

    if (logoDataUrl && !isValidLogoDataUrl(logoDataUrl)) {
      res.status(400).json({
        success: false,
        message: 'Format atau ukuran logo tidak valid. Gunakan gambar PNG, JPG, WEBP, atau GIF (maks. ~380 KB setelah kompresi).',
      });
      return;
    }

    await saveSchoolLogo(logoDataUrl || null);
    res.json({
      success: true,
      logoData: logoDataUrl || null,
      message: logoDataUrl
        ? 'Logo sekolah berhasil disimpan dan tersinkron dengan Presensi!'
        : "Logo dikembalikan ke default 'LOGO' secara permanen!",
    });
  } catch (error) {
    console.error('Failed to save school logo from SIKADU:', error);
    res.status(500).json({ success: false, message: 'Gagal menyimpan logo sekolah.' });
  }
});

