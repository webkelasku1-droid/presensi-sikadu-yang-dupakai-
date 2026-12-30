import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import {
  CalendarCheck,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  NotebookPen,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  School,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  SikaduAccountItem,
  SikaduAttendanceCode,
  SikaduAttendanceItem,
  SikaduBatchStudentReport,
  SikaduClassRecapRow,
  SikaduNoteItem,
  SikaduRole,
  SikaduSyncSummary,
  SikaduWaliAssignment,
} from '../../types.ts';
import { getFriendlyFirestoreError } from '../../firebase.ts';
import { syncSchoolLogoToCloudWithStatus } from '../../utils/firestoreSync.ts';
import { prepareLogoDataUrl } from '../../utils/logo.ts';
import { sikaduApi, SikaduUnauthorizedError } from '../../utils/sikaduApi.ts';
import {
  getTodayIsoJakarta,
  parseCsvRows,
  SikaduLogo,
  StatusCodeBadge,
} from './SikaduShared.tsx';

export type SikaduAdminTab = 'akun' | 'catatan' | 'kehadiran' | 'walikelas' | 'cetak' | 'logo';

export const VALID_SIKADU_ADMIN_TABS: SikaduAdminTab[] = [
  'akun',
  'catatan',
  'kehadiran',
  'walikelas',
  'cetak',
  'logo',
];

interface SikaduAdminPanelProps {
  token: string;
  activeTab: SikaduAdminTab;
  schoolLogo: string | null;
  onLogoChange: (nextLogo: string | null) => void;
  onSelectTab: (tab: SikaduAdminTab) => void;
  onUnauthorized: () => void;
}

const ROLE_OPTIONS: Array<{ value: SikaduRole; label: string }> = [
  { value: 'Siswa', label: 'Siswa (Sinkron Presensi)' },
  { value: 'Wali', label: 'Wali Kelas' },
  { value: 'Guru', label: 'Guru Mapel' },
  { value: 'Kepsek', label: 'Kepala Sekolah' },
];

export function SikaduAdminPanel({
  token,
  activeTab,
  schoolLogo,
  onLogoChange,
  onSelectTab,
  onUnauthorized,
}: SikaduAdminPanelProps) {
  const [summary, setSummary] = useState<SikaduSyncSummary | null>(null);
  const [classes, setClasses] = useState<string[]>([]);
  const [toast, setToast] = useState<{ text: string; isError: boolean } | null>(null);

  // Tab: Akun
  const [roleFilter, setRoleFilter] = useState<SikaduRole>('Siswa');
  const [accounts, setAccounts] = useState<SikaduAccountItem[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const [accountModal, setAccountModal] = useState<{
    mode: 'add' | 'edit';
    usernameLama: string;
    username: string;
    nama: string;
    password: string;
    kelas: string;
    mapel: string;
    phone: string;
  } | null>(null);
  const [showModalPass, setShowModalPass] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState<string | null>(null);
  const [selectedAccounts, setSelectedAccounts] = useState<Set<string>>(new Set());
  const [confirmBulkDeleteAccounts, setConfirmBulkDeleteAccounts] = useState(false);
  const [bulkDeletingAccounts, setBulkDeletingAccounts] = useState(false);

  // Tab: Catatan
  const [notes, setNotes] = useState<SikaduNoteItem[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [noteFilterNama, setNoteFilterNama] = useState('');
  const [noteFilterKelas, setNoteFilterKelas] = useState('');
  const [noteFilterTanggal, setNoteFilterTanggal] = useState(() => getTodayIsoJakarta());
  const [editNoteModal, setEditNoteModal] = useState<{ id: number; catatan: string } | null>(null);
  const [confirmDeleteNoteId, setConfirmDeleteNoteId] = useState<number | null>(null);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<number>>(new Set());
  const [confirmBulkDeleteNotes, setConfirmBulkDeleteNotes] = useState(false);
  const [bulkDeletingNotes, setBulkDeletingNotes] = useState(false);

  // Tab: Kehadiran
  const [attendanceList, setAttendanceList] = useState<SikaduAttendanceItem[]>([]);
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [hadirFilterNama, setHadirFilterNama] = useState('');
  const [hadirFilterKelas, setHadirFilterKelas] = useState('');
  const [hadirFilterTanggal, setHadirFilterTanggal] = useState(() => getTodayIsoJakarta());
  const [editHadirModal, setEditHadirModal] = useState<{
    id: number;
    nama: string;
    status: SikaduAttendanceCode;
    jamMasuk: string;
    jamPulang: string;
    keterangan: string;
  } | null>(null);
  const [confirmDeleteHadirId, setConfirmDeleteHadirId] = useState<number | null>(null);
  const [selectedHadirIds, setSelectedHadirIds] = useState<Set<number>>(new Set());
  const [confirmBulkDeleteHadir, setConfirmBulkDeleteHadir] = useState(false);
  const [bulkDeletingHadir, setBulkDeletingHadir] = useState(false);

  // Tab: Wali Kelas
  const [waliList, setWaliList] = useState<SikaduWaliAssignment[]>([]);
  const [loadingWali, setLoadingWali] = useState(false);
  const [waliNip, setWaliNip] = useState('');
  const [waliNama, setWaliNama] = useState('');
  const [waliKelas, setWaliKelas] = useState('');
  const [waliPassword, setWaliPassword] = useState('');
  const [showWaliPass, setShowWaliPass] = useState(false);
  const [savingWali, setSavingWali] = useState(false);

  // Tab: Cetak
  const [printMode, setPrintMode] = useState<'kelas' | 'siswa'>('kelas');
  const [printKelas, setPrintKelas] = useState('');
  const [printLoading, setPrintLoading] = useState(false);
  const [printClassRecap, setPrintClassRecap] = useState<SikaduClassRecapRow[] | null>(null);
  const [printStudentReports, setPrintStudentReports] = useState<SikaduBatchStudentReport[] | null>(null);

  // Tab: Kelola Logo
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoStatus, setLogoStatus] = useState<{
    text: string;
    tone: 'success' | 'warning' | 'error';
  } | null>(null);

  const notify = (text: string, isError = false) => {
    setToast({ text, isError });
  };

  const loadSummaryAndClasses = useCallback(async () => {
    try {
      const [sumRes, clsRes] = await Promise.all([
        sikaduApi.getSyncSummary(token),
        sikaduApi.getClasses(token),
      ]);
      if (sumRes.success) setSummary(sumRes.summary);
      if (clsRes.success) {
        setClasses(clsRes.classes || []);
        setPrintKelas((prev) => (prev && clsRes.classes.includes(prev) ? prev : clsRes.classes[0] ?? ''));
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    }
  }, [token, onUnauthorized]);

  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    try {
      const res = await sikaduApi.getAccounts(token, roleFilter);
      if (res.success) {
        const list = res.accounts || [];
        setAccounts(list);
        setSelectedAccounts((prev) => {
          const valid = new Set(list.map((a) => a.username));
          return new Set(Array.from(prev).filter((u) => valid.has(u)));
        });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setLoadingAccounts(false);
    }
  }, [token, roleFilter, onUnauthorized]);

  const loadNotes = useCallback(async () => {
    setLoadingNotes(true);
    try {
      const res = await sikaduApi.getAdminNotes(token);
      if (res.success) {
        const list = res.notes || [];
        setNotes(list);
        setSelectedNoteIds((prev) => {
          const valid = new Set(list.map((n) => n.id));
          return new Set(Array.from(prev).filter((id) => valid.has(id)));
        });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setLoadingNotes(false);
    }
  }, [token, onUnauthorized]);

  const loadAttendance = useCallback(async () => {
    setLoadingAttendance(true);
    try {
      const res = await sikaduApi.getAdminAttendance(token);
      if (res.success) {
        const list = res.records || [];
        setAttendanceList(list);
        setSelectedHadirIds((prev) => {
          const valid = new Set(list.map((h) => h.id).filter((id): id is number => typeof id === 'number'));
          return new Set(Array.from(prev).filter((id) => valid.has(id)));
        });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setLoadingAttendance(false);
    }
  }, [token, onUnauthorized]);

  const loadWali = useCallback(async () => {
    setLoadingWali(true);
    try {
      const res = await sikaduApi.getWaliList(token);
      if (res.success) setWaliList(res.waliList || []);
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setLoadingWali(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadSummaryAndClasses();
  }, [loadSummaryAndClasses]);

  useEffect(() => {
    if (activeTab === 'akun') void loadAccounts();
    if (activeTab === 'catatan') void loadNotes();
    if (activeTab === 'kehadiran') void loadAttendance();
    if (activeTab === 'walikelas') void loadWali();
    if (activeTab === 'cetak') void loadSummaryAndClasses();
  }, [activeTab, loadAccounts, loadNotes, loadAttendance, loadWali, loadSummaryAndClasses]);

  const filteredAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.username.toLowerCase().includes(q) ||
        a.nama.toLowerCase().includes(q) ||
        a.kelas.toLowerCase().includes(q) ||
        a.mapel.toLowerCase().includes(q),
    );
  }, [accounts, accountSearch]);

  const filteredNotes = useMemo(() => {
    const namaKey = noteFilterNama.trim().toLowerCase();
    return notes.filter((n) => {
      const matchNama =
        !namaKey ||
        n.namaSiswa.toLowerCase().includes(namaKey) ||
        n.nisn.toLowerCase().includes(namaKey);
      const matchKelas = !noteFilterKelas || n.kelas === noteFilterKelas;
      const matchDate = !noteFilterTanggal || n.rawDate === noteFilterTanggal;
      return matchNama && matchKelas && matchDate;
    });
  }, [notes, noteFilterNama, noteFilterKelas, noteFilterTanggal]);

  const filteredAttendance = useMemo(() => {
    const namaKey = hadirFilterNama.trim().toLowerCase();
    return attendanceList.filter((h) => {
      const matchNama =
        !namaKey ||
        h.namaSiswa.toLowerCase().includes(namaKey) ||
        h.nisn.toLowerCase().includes(namaKey);
      const matchKelas = !hadirFilterKelas || h.kelas === hadirFilterKelas;
      const matchDate = !hadirFilterTanggal || h.rawDate === hadirFilterTanggal;
      return matchNama && matchKelas && matchDate;
    });
  }, [attendanceList, hadirFilterNama, hadirFilterKelas, hadirFilterTanggal]);

  const selectableAttendance = useMemo(
    () => filteredAttendance.filter((h): h is SikaduAttendanceItem & { id: number } => typeof h.id === 'number'),
    [filteredAttendance],
  );

  const allFilteredAccountsSelected =
    filteredAccounts.length > 0 && filteredAccounts.every((a) => selectedAccounts.has(a.username));
  const someFilteredAccountsSelected =
    filteredAccounts.some((a) => selectedAccounts.has(a.username)) && !allFilteredAccountsSelected;

  const allFilteredNotesSelected =
    filteredNotes.length > 0 && filteredNotes.every((n) => selectedNoteIds.has(n.id));
  const someFilteredNotesSelected =
    filteredNotes.some((n) => selectedNoteIds.has(n.id)) && !allFilteredNotesSelected;

  const allFilteredHadirSelected =
    selectableAttendance.length > 0 && selectableAttendance.every((h) => selectedHadirIds.has(h.id));
  const someFilteredHadirSelected =
    selectableAttendance.some((h) => selectedHadirIds.has(h.id)) && !allFilteredHadirSelected;

  // --- Handlers: Accounts ---
  const openAddAccount = () => {
    setShowModalPass(false);
    setAccountModal({
      mode: 'add',
      usernameLama: '',
      username: '',
      nama: '',
      password: '',
      kelas: '',
      mapel: '',
      phone: '',
    });
  };

  const openEditAccount = (acc: SikaduAccountItem) => {
    setShowModalPass(false);
    setAccountModal({
      mode: 'edit',
      usernameLama: acc.username,
      username: acc.username,
      nama: acc.nama,
      password: '',
      kelas: acc.kelas || '',
      mapel: acc.mapel || '',
      phone: acc.phone || '',
    });
  };

  const handleSaveAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (!accountModal) return;
    if (!accountModal.username.trim() || !accountModal.nama.trim()) {
      notify('Username/NISN/NIP dan Nama wajib diisi.', true);
      return;
    }
    if (accountModal.mode === 'add' && accountModal.password.trim().length < 4) {
      notify('Password minimal 4 karakter.', true);
      return;
    }
    setSavingAccount(true);
    try {
      const res =
        accountModal.mode === 'add'
          ? await sikaduApi.createAccount(token, {
              role: roleFilter,
              username: accountModal.username.trim(),
              password: accountModal.password.trim(),
              nama: accountModal.nama.trim(),
              kelas: accountModal.kelas.trim(),
              mapel: accountModal.mapel.trim(),
              phone: accountModal.phone.trim(),
            })
          : await sikaduApi.updateAccount(token, {
              role: roleFilter,
              usernameLama: accountModal.usernameLama,
              usernameBaru: accountModal.username.trim(),
              password: accountModal.password.trim() || undefined,
              nama: accountModal.nama.trim(),
              kelas: accountModal.kelas.trim(),
              mapel: accountModal.mapel.trim(),
              phone: accountModal.phone.trim(),
            });

      if (res.success) {
        setAccountModal(null);
        notify(res.message, false);
        await Promise.all([loadAccounts(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal menyimpan akun.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      notify('Gagal menghubungi server.', true);
    } finally {
      setSavingAccount(false);
    }
  };

  const handleDeleteAccount = async (username: string) => {
    try {
      const res = await sikaduApi.deleteAccount(token, roleFilter, username);
      setConfirmDeleteAccount(null);
      if (res.success) {
        setSelectedAccounts((prev) => {
          const next = new Set(prev);
          next.delete(username);
          return next;
        });
        notify(res.message, false);
        await Promise.all([loadAccounts(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal menghapus akun.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    }
  };

  const handleBulkDeleteAccounts = async () => {
    const usernames = Array.from(selectedAccounts);
    if (usernames.length === 0) return;
    setBulkDeletingAccounts(true);
    try {
      const res = await sikaduApi.deleteAccountsBatch(token, roleFilter, usernames);
      setConfirmBulkDeleteAccounts(false);
      if (res.success) {
        setSelectedAccounts(new Set());
        notify(res.message, false);
        await Promise.all([loadAccounts(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal menghapus akun terpilih.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setConfirmBulkDeleteAccounts(false);
      notify(
        err instanceof Error ? err.message : 'Gagal menghubungi server saat menghapus akun.',
        true,
      );
    } finally {
      setBulkDeletingAccounts(false);
    }
  };

  const handleDownloadTemplate = async () => {
    const headerLabels =
      roleFilter === 'Siswa'
        ? ['NISN', 'Password', 'Nama', 'Kelas', 'No WA Ortu']
        : roleFilter === 'Guru'
          ? ['NIP', 'Password', 'Nama', 'Mapel']
          : roleFilter === 'Wali'
            ? ['NIP', 'Password', 'Nama', 'Kelas']
            : ['Username', 'Password', 'Nama'];

    const sampleRow =
      roleFilter === 'Siswa'
        ? ['0012345678', 'GantiPassword123', 'Budi Santoso', '7A', '081234567890']
        : roleFilter === 'Guru'
          ? ['198501012010011001', 'GantiPassword123', 'Siti Aminah, S.Pd.', 'Matematika']
          : roleFilter === 'Wali'
            ? ['198202022009022002', 'GantiPassword123', 'Andi Wijaya, S.Pd.', '7A']
            : ['user01', 'GantiPassword123', 'Nama Lengkap'];

    try {
      await writeXlsxFile(
        [
          headerLabels.map((value) => ({ value, fontWeight: 'bold' as const })),
          sampleRow.map((value) => ({ type: String, value })),
        ],
        {
          columns: headerLabels.map(() => ({ width: 24 })),
          sheet: roleFilter,
        },
      ).toFile(`Format_SIKADU_${roleFilter}.xlsx`);
      notify(`Template Excel ${roleFilter} berhasil diunduh.`);
    } catch {
      notify('Gagal membuat file template Excel.', true);
    }
  };

  const handleImportAccounts = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      let rawRows: string[][];
      if (file.name.toLowerCase().endsWith('.csv')) {
        rawRows = parseCsvRows(await file.text());
      } else {
        const sheet = await readSheet(file);
        rawRows = sheet.map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c))));
      }
      if (rawRows.length <= 1) {
        notify('File Excel kosong atau hanya berisi baris judul.', true);
        return;
      }
      const rows = rawRows
        .slice(1)
        .filter((r) => r && (r[0] || r[2]))
        .map((r) => ({
          username: String(r[0] ?? '').replace(/^'+/, '').trim(),
          password: String(r[1] ?? '').trim(),
          nama: String(r[2] ?? '').trim(),
          extra: String(r[3] ?? '').trim(),
          phone: String(r[4] ?? '').replace(/^'+/, '').trim(),
        }));

      const res = await sikaduApi.importAccounts(token, roleFilter, rows);
      if (res.success) {
        notify(res.message, false);
        await Promise.all([loadAccounts(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal mengimpor akun.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      notify('Gagal membaca file Excel/CSV.', true);
    } finally {
      e.target.value = '';
      setImporting(false);
    }
  };

  // --- Handlers: Notes ---
  const handleSaveEditNote = async () => {
    if (!editNoteModal || !editNoteModal.catatan.trim()) {
      notify('Catatan tidak boleh kosong.', true);
      return;
    }
    try {
      const res = await sikaduApi.updateAdminNote(token, editNoteModal.id, editNoteModal.catatan.trim());
      if (res.success) {
        setEditNoteModal(null);
        notify(res.message, false);
        await loadNotes();
      } else {
        notify(res.message || 'Gagal memperbarui catatan.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    }
  };

  const handleDeleteNote = async (id: number) => {
    try {
      const res = await sikaduApi.deleteAdminNote(token, id);
      setConfirmDeleteNoteId(null);
      if (res.success) {
        setSelectedNoteIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        notify(res.message, false);
        await Promise.all([loadNotes(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal menghapus catatan.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    }
  };

  const handleBulkDeleteNotes = async () => {
    const ids = Array.from(selectedNoteIds);
    if (ids.length === 0) return;
    setBulkDeletingNotes(true);
    try {
      const res = await sikaduApi.deleteAdminNotesBatch(token, ids);
      setConfirmBulkDeleteNotes(false);
      if (res.success) {
        setSelectedNoteIds(new Set());
        notify(res.message, false);
        await Promise.all([loadNotes(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal menghapus catatan terpilih.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setConfirmBulkDeleteNotes(false);
      notify(
        err instanceof Error ? err.message : 'Gagal menghubungi server saat menghapus catatan.',
        true,
      );
    } finally {
      setBulkDeletingNotes(false);
    }
  };

  // --- Handlers: Attendance ---
  const handleSaveEditHadir = async () => {
    if (!editHadirModal) return;
    try {
      const res = await sikaduApi.updateAdminAttendance(token, editHadirModal.id, {
        status: editHadirModal.status,
        keterangan: editHadirModal.keterangan.trim(),
        jamMasuk: editHadirModal.status === 'H' ? editHadirModal.jamMasuk.trim() : '',
        jamPulang: editHadirModal.status === 'H' ? editHadirModal.jamPulang.trim() : '',
      });
      if (res.success) {
        setEditHadirModal(null);
        notify(res.message, false);
        await loadAttendance();
      } else {
        notify(res.message || 'Gagal memperbarui kehadiran.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    }
  };

  const handleDeleteHadir = async (id: number) => {
    try {
      const res = await sikaduApi.deleteAdminAttendance(token, id);
      setConfirmDeleteHadirId(null);
      if (res.success) {
        setSelectedHadirIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        notify(res.message, false);
        await Promise.all([loadAttendance(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal menghapus kehadiran.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    }
  };

  const handleBulkDeleteHadir = async () => {
    const ids = Array.from(selectedHadirIds);
    if (ids.length === 0) return;
    setBulkDeletingHadir(true);
    try {
      const res = await sikaduApi.deleteAdminAttendanceBatch(token, ids);
      setConfirmBulkDeleteHadir(false);
      if (res.success) {
        setSelectedHadirIds(new Set());
        notify(res.message, false);
        await Promise.all([loadAttendance(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal menghapus data kehadiran terpilih.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setBulkDeletingHadir(false);
    }
  };

  // --- Handlers: Wali ---
  const handleSaveWali = async (e: FormEvent) => {
    e.preventDefault();
    if (!waliNip.trim() || !waliKelas.trim()) {
      notify('NIP Guru dan Kelas Binaan wajib diisi.', true);
      return;
    }
    if (waliPassword.trim() && waliPassword.trim().length < 4) {
      notify('Password minimal 4 karakter.', true);
      return;
    }
    setSavingWali(true);
    try {
      const res = await sikaduApi.saveWali(token, {
        nip: waliNip.trim(),
        nama: waliNama.trim() || undefined,
        kelas: waliKelas.trim(),
        password: waliPassword.trim() || undefined,
      });
      if (res.success) {
        setWaliNip('');
        setWaliNama('');
        setWaliKelas('');
        setWaliPassword('');
        notify(res.message, false);
        await Promise.all([loadWali(), loadSummaryAndClasses()]);
      } else {
        notify(res.message || 'Gagal menyimpan penugasan wali kelas.', true);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setSavingWali(false);
    }
  };

  // --- Handlers: Print ---
  const handleLoadPrintReport = async () => {
    if (!printKelas) {
      notify('Pilih kelas terlebih dahulu.', true);
      return;
    }
    setPrintLoading(true);
    setPrintClassRecap(null);
    setPrintStudentReports(null);
    try {
      if (printMode === 'kelas') {
        const res = await sikaduApi.getClassReport(token, printKelas);
        if (res.success) setPrintClassRecap(res.rekap || []);
      } else {
        const res = await sikaduApi.getAdminBatchStudentReports(token, printKelas);
        if (res.success) setPrintStudentReports(res.reports || []);
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) onUnauthorized();
    } finally {
      setPrintLoading(false);
    }
  };

  // --- Handlers: Logo ---
  const handleLogoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLogoBusy(true);
    setLogoStatus({ text: 'Memproses dan menyimpan logo...', tone: 'success' });

    try {
      const { dataUrl, compressed } = await prepareLogoDataUrl(file);
      const res = await sikaduApi.saveSchoolLogo(token, dataUrl);
      if (res.success) {
        const nextLogo = res.logoData ?? dataUrl;
        onLogoChange(nextLogo);
        const compressNote = compressed ? ' (gambar otomatis dikompresi)' : '';
        try {
          const syncStatus = await syncSchoolLogoToCloudWithStatus(nextLogo);
          if (syncStatus === 'synced') {
            const finalMsg = `${res.message}${compressNote} (tersinkronisasi ke Cloud Firestore).`;
            setLogoStatus({ text: finalMsg, tone: 'success' });
            notify(finalMsg, false);
          } else if (syncStatus === 'unauthenticated') {
            const finalMsg = `${res.message}${compressNote} — namun hanya tersimpan di server URL ini. Masuk Google di Admin Utama → Cloud & Backup agar logo tampil di semua URL dan tidak kembali ke logo lama saat dimuat ulang.`;
            setLogoStatus({ text: finalMsg, tone: 'warning' });
            notify(finalMsg, false);
          } else {
            const finalMsg = `${res.message}${compressNote} — namun akun Google ini belum diizinkan mengubah logo bersama. Minta admin utama menambahkan email Anda di Email Google Tambahan.`;
            setLogoStatus({ text: finalMsg, tone: 'warning' });
            notify(finalMsg, false);
          }
        } catch (cloudErr) {
          const finalMsg = `${res.message}${compressNote} — namun gagal sinkron ke Cloud: ${getFriendlyFirestoreError(cloudErr)}`;
          setLogoStatus({ text: finalMsg, tone: 'warning' });
          notify(finalMsg, false);
        }
      } else {
        setLogoStatus({ text: res.message || 'Gagal menyimpan logo.', tone: 'error' });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      const message = err instanceof Error ? err.message : 'Gagal memproses atau menyimpan logo.';
      setLogoStatus({ text: message, tone: 'error' });
    } finally {
      setLogoBusy(false);
    }
  };

  const handleResetLogo = async () => {
    setLogoBusy(true);
    setLogoStatus(null);
    try {
      const res = await sikaduApi.saveSchoolLogo(token, null);
      if (res.success) {
        onLogoChange(null);
        try {
          const syncStatus = await syncSchoolLogoToCloudWithStatus(null);
          if (syncStatus === 'synced') {
            const finalMsg = `${res.message} (tersinkronisasi ke Cloud Firestore).`;
            setLogoStatus({ text: finalMsg, tone: 'success' });
            notify(finalMsg, false);
          } else if (syncStatus === 'unauthenticated') {
            const finalMsg = `${res.message} — namun hanya tersimpan di server URL ini. Masuk Google di Admin Utama → Cloud & Backup agar perubahan tampil di semua URL.`;
            setLogoStatus({ text: finalMsg, tone: 'warning' });
            notify(finalMsg, false);
          } else {
            const finalMsg = `${res.message} — namun akun Google ini belum diizinkan mengubah logo bersama. Minta admin utama menambahkan email Anda di Email Google Tambahan.`;
            setLogoStatus({ text: finalMsg, tone: 'warning' });
            notify(finalMsg, false);
          }
        } catch (cloudErr) {
          const finalMsg = `${res.message} — namun gagal sinkron ke Cloud: ${getFriendlyFirestoreError(cloudErr)}`;
          setLogoStatus({ text: finalMsg, tone: 'warning' });
          notify(finalMsg, false);
        }
      } else {
        setLogoStatus({ text: res.message || 'Gagal mereset logo.', tone: 'error' });
      }
    } catch (err) {
      if (err instanceof SikaduUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setLogoStatus({ text: 'Gagal menghubungi server.', tone: 'error' });
    } finally {
      setLogoBusy(false);
    }
  };

  const TABS: Array<{ key: SikaduAdminTab; label: string; icon: typeof Users }> = [
    { key: 'akun', label: 'Pengolahan Akun', icon: Users },
    { key: 'catatan', label: 'Kelola Catatan Guru', icon: NotebookPen },
    { key: 'kehadiran', label: 'Kelola Daftar Hadir', icon: CalendarCheck },
    { key: 'walikelas', label: 'Kelola Wali Kelas', icon: School },
    { key: 'cetak', label: 'Cetak Laporan', icon: Printer },
    { key: 'logo', label: 'Kelola Logo', icon: ImageIcon },
  ];

  return (
    <div className="space-y-4">
      {/* Ringkasan Sinkronisasi Presensi <-> SIKADU */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 no-print">
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">Siswa Presensi</div>
            <div className="text-xl font-extrabold text-blue-700 tabular-nums mt-0.5">
              {summary.totalStudentsPresensi}
            </div>
            <div className="text-[10px] text-slate-400">{summary.totalClasses} kelas aktif</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">Password Siswa Aktif</div>
            <div className="text-xl font-extrabold text-emerald-700 tabular-nums mt-0.5">
              {summary.totalSiswaWithPassword}
            </div>
            <div className="text-[10px] text-slate-400">
              dari {summary.totalStudentsPresensi} siswa
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">Presensi Hari Ini</div>
            <div className="text-xl font-extrabold text-indigo-700 tabular-nums mt-0.5">
              {summary.totalAttendanceRecordsToday}
            </div>
            <div className="text-[10px] font-mono text-slate-400">{summary.todayIso}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">Guru &amp; Wali</div>
            <div className="text-xl font-extrabold text-slate-800 tabular-nums mt-0.5">
              {summary.totalGuru} / {summary.totalWaliKelas}
            </div>
            <div className="text-[10px] text-slate-400">Guru Mapel / Wali</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 col-span-2 sm:col-span-1">
            <div className="text-[11px] font-semibold text-slate-500">Total Catatan Guru</div>
            <div className="text-xl font-extrabold text-amber-700 tabular-nums mt-0.5">
              {summary.totalTeacherNotes}
            </div>
            <div className="text-[10px] text-slate-400">tersimpan terpadu</div>
          </div>
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div
          className={`no-print px-4 py-2.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2 ${
            toast.isError
              ? 'bg-rose-50 border border-rose-200 text-rose-700'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {!toast.isError && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            {toast.text}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Tab Navigasi Admin SIKADU */}
      <nav
        aria-label="Menu Admin SIKADU"
        className="flex gap-1.5 overflow-x-auto pb-1 no-print"
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setToast(null);
                onSelectTab(t.key);
              }}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* TAB 1: PENGOLAHAN AKUN */}
      {activeTab === 'akun' && (
        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                Kategori Akun:
              </label>
              <select
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value as SikaduRole);
                  setConfirmDeleteAccount(null);
                  setSelectedAccounts(new Set());
                  setConfirmBulkDeleteAccounts(false);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white focus:outline-none focus:border-blue-600"
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={accountSearch}
                  onChange={(e) => setAccountSearch(e.target.value)}
                  placeholder="Cari ID / Nama..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs w-44 focus:outline-none focus:border-blue-600"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleDownloadTemplate()}
                className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh Format</span>
              </button>
              <label className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
                {importing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>Import Excel</span>
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  disabled={importing}
                  onChange={handleImportAccounts}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={openAddAccount}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Akun</span>
              </button>
              <button
                type="button"
                onClick={() => void loadAccounts()}
                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                title="Refresh"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {roleFilter === 'Siswa' && (
            <p className="text-[11px] text-blue-700 bg-blue-50 border border-blue-200 rounded-xl px-3.5 py-2">
              Daftar siswa di bawah ini otomatis tersinkron dengan master data siswa Presensi. Atur password agar siswa dapat login ke SIKADU.
            </p>
          )}

          {selectedAccounts.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 text-xs">
              <span className="font-semibold text-rose-800">
                {selectedAccounts.size} akun {roleFilter} dipilih
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {confirmBulkDeleteAccounts ? (
                  <>
                    <span className="text-rose-700 text-[11px]">
                      Yakin hapus {selectedAccounts.size} akun?
                    </span>
                    <button
                      type="button"
                      disabled={bulkDeletingAccounts}
                      onClick={() => void handleBulkDeleteAccounts()}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {bulkDeletingAccounts ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      <span>{bulkDeletingAccounts ? 'Menghapus...' : `Ya, Hapus (${selectedAccounts.size})`}</span>
                    </button>
                    <button
                      type="button"
                      disabled={bulkDeletingAccounts}
                      onClick={() => setConfirmBulkDeleteAccounts(false)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Batal
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDeleteAccounts(true)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus Terpilih ({selectedAccounts.size})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAccounts(new Set());
                        setConfirmBulkDeleteAccounts(false);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Batal Pilih
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-800 text-white">
                <tr>
                  <th className="py-2.5 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua akun yang tampil"
                      checked={allFilteredAccountsSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someFilteredAccountsSelected;
                      }}
                      onChange={() => {
                        setConfirmBulkDeleteAccounts(false);
                        setSelectedAccounts((prev) => {
                          const next = new Set(prev);
                          if (allFilteredAccountsSelected) {
                            for (const a of filteredAccounts) next.delete(a.username);
                          } else {
                            for (const a of filteredAccounts) next.add(a.username);
                          }
                          return next;
                        });
                      }}
                      disabled={filteredAccounts.length === 0}
                      className="w-4 h-4 rounded accent-rose-500 cursor-pointer disabled:opacity-40"
                    />
                  </th>
                  <th className="py-2.5 px-3">Username / NISN / NIP</th>
                  <th className="py-2.5 px-3">Nama Lengkap</th>
                  <th className="py-2.5 px-3">Detail</th>
                  <th className="py-2.5 px-3 text-center">Status Password</th>
                  <th className="py-2.5 px-3 text-center w-44">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {loadingAccounts ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Memuat data akun...
                    </td>
                  </tr>
                ) : filteredAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Tidak ada data akun untuk kategori {roleFilter}.
                    </td>
                  </tr>
                ) : (
                  filteredAccounts.map((acc) => (
                    <tr
                      key={`${acc.role}-${acc.username}`}
                      className={selectedAccounts.has(acc.username) ? 'bg-rose-50/70 hover:bg-rose-50' : 'hover:bg-slate-50'}
                    >
                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Pilih akun ${acc.nama}`}
                          checked={selectedAccounts.has(acc.username)}
                          onChange={() => {
                            setConfirmBulkDeleteAccounts(false);
                            setSelectedAccounts((prev) => {
                              const next = new Set(prev);
                              if (next.has(acc.username)) next.delete(acc.username);
                              else next.add(acc.username);
                              return next;
                            });
                          }}
                          className="w-4 h-4 rounded accent-rose-600 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-800">
                        {acc.username}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{acc.nama}</td>
                      <td className="py-2.5 px-3 text-slate-600">{acc.detail}</td>
                      <td className="py-2.5 px-3 text-center">
                        {acc.hasPassword ? (
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                            Aktif
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-100 text-amber-800">
                            Belum Diatur
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {confirmDeleteAccount === acc.username ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteAccount(acc.username)}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Hapus
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAccount(null)}
                              className="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-700 text-[11px] cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditAccount(acc)}
                              className="px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit/Pass</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAccount(acc.username)}
                              className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Hapus</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: KELOLA CATATAN GURU */}
      {activeTab === 'catatan' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 no-print">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Filter Nama / NISN
                </label>
                <input
                  type="text"
                  value={noteFilterNama}
                  onChange={(e) => setNoteFilterNama(e.target.value)}
                  placeholder="Ketik nama siswa..."
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Filter Kelas
                </label>
                <select
                  value={noteFilterKelas}
                  onChange={(e) => setNoteFilterKelas(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
                >
                  <option value="">Semua Kelas</option>
                  {classes.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Filter Tanggal
                </label>
                <input
                  type="date"
                  value={noteFilterTanggal}
                  onChange={(e) => setNoteFilterTanggal(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-blue-600"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNoteFilterNama('');
                    setNoteFilterKelas('');
                    setNoteFilterTanggal('');
                  }}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => void loadNotes()}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-blue-300 bg-blue-50 text-blue-700 text-xs font-semibold hover:bg-blue-100 cursor-pointer"
                >
                  Refresh
                </button>
              </div>
            </div>
          </div>

          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-blue-700">Daftar Catatan Guru Mapel</h3>
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak</span>
              </button>
            </div>
            {selectedNoteIds.size > 0 && (
              <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 text-xs">
                <span className="font-semibold text-rose-800">
                  {selectedNoteIds.size} catatan dipilih
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {confirmBulkDeleteNotes ? (
                    <>
                      <span className="text-rose-700 text-[11px]">
                        Yakin hapus {selectedNoteIds.size} catatan?
                      </span>
                      <button
                        type="button"
                        disabled={bulkDeletingNotes}
                        onClick={() => void handleBulkDeleteNotes()}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {bulkDeletingNotes ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        <span>{bulkDeletingNotes ? 'Menghapus...' : `Ya, Hapus (${selectedNoteIds.size})`}</span>
                      </button>
                      <button
                        type="button"
                        disabled={bulkDeletingNotes}
                        onClick={() => setConfirmBulkDeleteNotes(false)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Batal
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDeleteNotes(true)}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Hapus Terpilih ({selectedNoteIds.size})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedNoteIds(new Set());
                          setConfirmBulkDeleteNotes(false);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Batal Pilih
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="py-2.5 px-3 w-10 text-center no-print">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua catatan yang tampil"
                        checked={allFilteredNotesSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someFilteredNotesSelected;
                        }}
                        onChange={() => {
                          setConfirmBulkDeleteNotes(false);
                          setSelectedNoteIds((prev) => {
                            const next = new Set(prev);
                            if (allFilteredNotesSelected) {
                              for (const n of filteredNotes) next.delete(n.id);
                            } else {
                              for (const n of filteredNotes) next.add(n.id);
                            }
                            return next;
                          });
                        }}
                        disabled={filteredNotes.length === 0}
                        className="w-4 h-4 rounded accent-rose-500 cursor-pointer disabled:opacity-40"
                      />
                    </th>
                    <th className="py-2.5 px-3">Tanggal</th>
                    <th className="py-2.5 px-3">Mapel</th>
                    <th className="py-2.5 px-3">Guru</th>
                    <th className="py-2.5 px-3">Siswa</th>
                    <th className="py-2.5 px-3">Catatan</th>
                    <th className="py-2.5 px-3 text-center no-print w-36">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {loadingNotes ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Memuat catatan guru...
                      </td>
                    </tr>
                  ) : filteredNotes.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Tidak ada catatan guru yang sesuai filter.
                      </td>
                    </tr>
                  ) : (
                    filteredNotes.map((n) => (
                      <tr
                        key={n.id}
                        className={selectedNoteIds.has(n.id) ? 'bg-rose-50/70' : undefined}
                      >
                        <td className="py-2.5 px-3 text-center no-print">
                          <input
                            type="checkbox"
                            aria-label={`Pilih catatan ${n.namaSiswa}`}
                            checked={selectedNoteIds.has(n.id)}
                            onChange={() => {
                              setConfirmBulkDeleteNotes(false);
                              setSelectedNoteIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(n.id)) next.delete(n.id);
                                else next.add(n.id);
                                return next;
                              });
                            }}
                            className="w-4 h-4 rounded accent-rose-600 cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                          {n.tanggal}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-800">{n.mapel}</td>
                        <td className="py-2.5 px-3 text-slate-700">{n.namaGuru}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{n.namaSiswa}</div>
                          <div className="text-[11px] text-slate-400">
                            {n.nisn} · Kelas {n.kelas}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{n.catatan}</td>
                        <td className="py-2.5 px-3 text-center no-print">
                          {confirmDeleteNoteId === n.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteNote(n.id)}
                                className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                              >
                                Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteNoteId(null)}
                                className="px-2 py-1 rounded bg-slate-200 text-slate-700 text-[11px] cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setEditNoteModal({ id: n.id, catatan: n.catatan })}
                                className="px-2 py-1 rounded border border-blue-200 bg-blue-50 text-blue-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteNoteId(n.id)}
                                className="px-2 py-1 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Hapus
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: KELOLA DAFTAR HADIR (Synced live with Presensi) */}
      {activeTab === 'kehadiran' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 no-print">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Filter Nama / NISN
                </label>
                <input
                  type="text"
                  value={hadirFilterNama}
                  onChange={(e) => setHadirFilterNama(e.target.value)}
                  placeholder="Ketik nama siswa..."
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Filter Kelas
                </label>
                <select
                  value={hadirFilterKelas}
                  onChange={(e) => setHadirFilterKelas(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
                >
                  <option value="">Semua Kelas</option>
                  {classes.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Filter Tanggal
                </label>
                <input
                  type="date"
                  value={hadirFilterTanggal}
                  onChange={(e) => setHadirFilterTanggal(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-blue-600"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setHadirFilterNama('');
                    setHadirFilterKelas('');
                    setHadirFilterTanggal('');
                  }}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => void loadAttendance()}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-blue-300 bg-blue-50 text-blue-700 text-xs font-semibold hover:bg-blue-100 cursor-pointer"
                >
                  Refresh
                </button>
              </div>
            </div>
          </div>

          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-blue-700">
                  Daftar Hadir Siswa (Sinkron Langsung dengan Presensi)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Perubahan di sini langsung diperbarui di Rekap Admin Presensi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak</span>
              </button>
            </div>
            {selectedHadirIds.size > 0 && (
              <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 text-xs">
                <span className="font-semibold text-rose-800">
                  {selectedHadirIds.size} data kehadiran dipilih
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {confirmBulkDeleteHadir ? (
                    <>
                      <span className="text-rose-700 text-[11px]">
                        Yakin hapus {selectedHadirIds.size} data kehadiran?
                      </span>
                      <button
                        type="button"
                        disabled={bulkDeletingHadir}
                        onClick={() => void handleBulkDeleteHadir()}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {bulkDeletingHadir ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        <span>{bulkDeletingHadir ? 'Menghapus...' : `Ya, Hapus (${selectedHadirIds.size})`}</span>
                      </button>
                      <button
                        type="button"
                        disabled={bulkDeletingHadir}
                        onClick={() => setConfirmBulkDeleteHadir(false)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Batal
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDeleteHadir(true)}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Hapus Terpilih ({selectedHadirIds.size})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedHadirIds(new Set());
                          setConfirmBulkDeleteHadir(false);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Batal Pilih
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="py-2.5 px-3 w-10 text-center no-print">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua data kehadiran yang tampil"
                        checked={allFilteredHadirSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someFilteredHadirSelected;
                        }}
                        onChange={() => {
                          setConfirmBulkDeleteHadir(false);
                          setSelectedHadirIds((prev) => {
                            const next = new Set(prev);
                            if (allFilteredHadirSelected) {
                              for (const h of selectableAttendance) next.delete(h.id);
                            } else {
                              for (const h of selectableAttendance) next.add(h.id);
                            }
                            return next;
                          });
                        }}
                        disabled={selectableAttendance.length === 0}
                        className="w-4 h-4 rounded accent-rose-500 cursor-pointer disabled:opacity-40"
                      />
                    </th>
                    <th className="py-2.5 px-3">Tanggal</th>
                    <th className="py-2.5 px-3 text-center">Kelas</th>
                    <th className="py-2.5 px-3">Nama &amp; NISN</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3">Jam Scan / Metode</th>
                    <th className="py-2.5 px-3">Keterangan</th>
                    <th className="py-2.5 px-3 text-center no-print w-36">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {loadingAttendance ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        Memuat daftar hadir...
                      </td>
                    </tr>
                  ) : filteredAttendance.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        Tidak ada data kehadiran yang sesuai filter.
                      </td>
                    </tr>
                  ) : (
                    filteredAttendance.map((h) => (
                      <tr
                        key={h.id ?? `${h.rawDate}-${h.nisn}`}
                        className={h.id && selectedHadirIds.has(h.id) ? 'bg-rose-50/70' : undefined}
                      >
                        <td className="py-2.5 px-3 text-center no-print">
                          {h.id ? (
                            <input
                              type="checkbox"
                              aria-label={`Pilih kehadiran ${h.namaSiswa}`}
                              checked={selectedHadirIds.has(h.id)}
                              onChange={() => {
                                setConfirmBulkDeleteHadir(false);
                                setSelectedHadirIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(h.id!)) next.delete(h.id!);
                                  else next.add(h.id!);
                                  return next;
                                });
                              }}
                              className="w-4 h-4 rounded accent-rose-600 cursor-pointer"
                            />
                          ) : null}
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">{h.tanggal}</td>
                        <td className="py-2.5 px-3 text-center font-bold">{h.kelas}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{h.namaSiswa}</div>
                          <div className="text-[11px] font-mono text-slate-400">{h.nisn}</div>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <StatusCodeBadge code={h.status} />
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-600">
                          <div className="font-mono">
                            {h.jamMasuk} / {h.jamPulang}
                          </div>
                          <div className="text-slate-400">{h.metode}</div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{h.keterangan || '-'}</td>
                        <td className="py-2.5 px-3 text-center no-print">
                          {h.id && confirmDeleteHadirId === h.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteHadir(h.id!)}
                                className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                              >
                                Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteHadirId(null)}
                                className="px-2 py-1 rounded bg-slate-200 text-slate-700 text-[11px] cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : h.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditHadirModal({
                                    id: h.id!,
                                    nama: h.namaSiswa,
                                    status: h.status,
                                    jamMasuk: h.jamMasuk && h.jamMasuk !== '-' ? h.jamMasuk.slice(0, 5) : '',
                                    jamPulang: h.jamPulang && h.jamPulang !== '-' ? h.jamPulang.slice(0, 5) : '',
                                    keterangan: h.keterangan || '',
                                  })
                                }
                                className="px-2 py-1 rounded border border-blue-200 bg-blue-50 text-blue-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteHadirId(h.id!)}
                                className="px-2 py-1 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Hapus
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: KELOLA WALI KELAS */}
      {activeTab === 'walikelas' && (
        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-blue-700">Pengaturan Penugasan Wali Kelas</h3>
            <button
              type="button"
              onClick={() => void loadWali()}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Refresh
            </button>
          </div>

          <form onSubmit={handleSaveWali} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end bg-slate-50 p-4 rounded-xl border border-slate-200">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">NIP Guru</label>
              <input
                type="text"
                value={waliNip}
                onChange={(e) => setWaliNip(e.target.value)}
                placeholder="NIP Guru"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Guru</label>
              <input
                type="text"
                value={waliNama}
                onChange={(e) => setWaliNama(e.target.value)}
                placeholder="Opsional jika sudah ada"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kelas Binaan
              </label>
              <input
                type="text"
                value={waliKelas}
                onChange={(e) => setWaliKelas(e.target.value)}
                placeholder="Contoh: 7A"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Password Awal
              </label>
              <div className="relative">
                <input
                  type={showWaliPass ? 'text' : 'password'}
                  value={waliPassword}
                  onChange={(e) => setWaliPassword(e.target.value)}
                  placeholder="Wajib untuk wali baru"
                  className="w-full pl-3 pr-9 py-2 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowWaliPass((p) => !p)}
                  aria-label={showWaliPass ? 'Sembunyikan password' : 'Lihat password'}
                  title={showWaliPass ? 'Sembunyikan password' : 'Lihat password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-blue-600 p-0.5 cursor-pointer"
                >
                  {showWaliPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
            <button
              type="submit"
              disabled={savingWali}
              className="py-2 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            >
              {savingWali ? 'Menyimpan...' : 'Simpan Penugasan'}
            </button>
          </form>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 text-center">Kelas</th>
                  <th className="py-2.5 px-3">Nama Guru Wali</th>
                  <th className="py-2.5 px-3 text-center">NIP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loadingWali ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      Memuat daftar wali kelas...
                    </td>
                  </tr>
                ) : waliList.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      Belum ada penugasan wali kelas.
                    </td>
                  </tr>
                ) : (
                  waliList.map((w) => (
                    <tr key={w.nip}>
                      <td className="py-2.5 px-3 text-center font-bold text-blue-700">
                        Kelas {w.kelas}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{w.namaGuru}</td>
                      <td className="py-2.5 px-3 text-center font-mono text-slate-600">{w.nip}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 5: CETAK LAPORAN */}
      {activeTab === 'cetak' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 no-print">
            <h3 className="text-base font-bold text-blue-700 mb-3">
              Pusat Cetak Laporan Kehadiran &amp; Catatan Guru
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Jenis Laporan
                </label>
                <select
                  value={printMode}
                  onChange={(e) => setPrintMode(e.target.value as 'kelas' | 'siswa')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
                >
                  <option value="kelas">Berdasarkan Kelas (Rekap Tabel)</option>
                  <option value="siswa">Per Nama Siswa (Cetak Massal 1 Kelas)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Pilih Kelas
                </label>
                <select
                  value={printKelas}
                  onChange={(e) => setPrintKelas(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:outline-none focus:border-blue-600"
                >
                  {classes.length === 0 ? (
                    <option value="">Tidak ada kelas</option>
                  ) : (
                    classes.map((k) => (
                      <option key={k} value={k}>
                        Kelas {k}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <button
                type="button"
                onClick={() => void handleLoadPrintReport()}
                disabled={printLoading || !printKelas}
                className="py-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {printLoading ? 'Memuat...' : 'Tampilkan Laporan'}
              </button>
            </div>
          </div>

          {printClassRecap && (
            <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-4">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="flex items-center gap-3">
                  <SikaduLogo schoolLogo={schoolLogo} size="md" />
                  <div>
                    <h4 className="text-lg font-extrabold text-slate-900">SMP NEGERI 1 NGAWEN</h4>
                    <p className="text-xs text-slate-500">
                      Rekapitulasi Presensi &amp; Catatan Guru Kelas {printKelas}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="no-print px-3.5 py-2 rounded-xl bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak Dokumen</span>
                </button>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800 text-white">
                    <tr>
                      <th className="py-2.5 px-3">NISN</th>
                      <th className="py-2.5 px-3">Nama Siswa</th>
                      <th className="py-2.5 px-2 text-center w-12">H</th>
                      <th className="py-2.5 px-2 text-center w-12">I</th>
                      <th className="py-2.5 px-2 text-center w-12">S</th>
                      <th className="py-2.5 px-2 text-center w-12">A</th>
                      <th className="py-2.5 px-3 w-1/3">Catatan Guru Mapel</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {printClassRecap.map((r) => (
                      <tr key={r.nisn}>
                        <td className="py-2.5 px-3 font-mono">{r.nisn}</td>
                        <td className="py-2.5 px-3 font-semibold">{r.nama}</td>
                        <td className="py-2.5 px-2 text-center font-bold text-emerald-700">{r.h}</td>
                        <td className="py-2.5 px-2 text-center font-bold text-blue-700">{r.i}</td>
                        <td className="py-2.5 px-2 text-center font-bold text-amber-700">{r.s}</td>
                        <td className="py-2.5 px-2 text-center font-bold text-rose-700">{r.a}</td>
                        <td className="py-2.5 px-3 text-slate-600">{r.catatanGuru}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {printStudentReports && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between gap-2 no-print">
                <p className="text-xs font-semibold text-slate-700">
                  Pratinjau cetak massal {printStudentReports.length} siswa kelas {printKelas}
                </p>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak Semua</span>
                </button>
              </div>
              {printStudentReports.map((s, idx) => (
                <div
                  key={s.nisn}
                  className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 print:rounded-none print:border-0 print:break-after-page"
                >
                  <div className="flex items-center gap-3 border-b border-slate-200 pb-3">
                    <SikaduLogo schoolLogo={schoolLogo} size="md" />
                    <div className="flex-1">
                      <h4 className="text-base font-extrabold text-slate-900">SMP NEGERI 1 NGAWEN</h4>
                      <p className="text-xs text-slate-500">Laporan Perkembangan &amp; Kehadiran Siswa</p>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      Lembar {idx + 1} / {printStudentReports.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1">
                      <div>
                        <span className="font-semibold text-slate-500 inline-block w-24">Nama Siswa</span>
                        <span className="font-bold text-slate-900">: {s.nama}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-500 inline-block w-24">NISN</span>
                        <span className="font-mono text-slate-800">: {s.nisn}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-500 inline-block w-24">Kelas</span>
                        <span className="text-slate-800">: {s.kelas}</span>
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-around">
                      <div className="text-center">
                        <div className="text-sm font-extrabold text-emerald-700">{s.rekap.h}</div>
                        <div className="text-[10px] text-slate-500">H</div>
                      </div>
                      <div className="text-center">
                        <div className="text-sm font-extrabold text-blue-700">{s.rekap.i}</div>
                        <div className="text-[10px] text-slate-500">I</div>
                      </div>
                      <div className="text-center">
                        <div className="text-sm font-extrabold text-amber-700">{s.rekap.s}</div>
                        <div className="text-[10px] text-slate-500">S</div>
                      </div>
                      <div className="text-center">
                        <div className="text-sm font-extrabold text-rose-700">{s.rekap.a}</div>
                        <div className="text-[10px] text-slate-500">A</div>
                      </div>
                      <div className="text-center">
                        <div className="text-sm font-extrabold text-slate-900">{s.rekap.total}</div>
                        <div className="text-[10px] text-slate-500">Total</div>
                      </div>
                    </div>
                  </div>
                  <div>
                    <h5 className="text-xs font-bold text-blue-700 border-b border-slate-200 pb-1 mb-2">
                      Catatan Guru Mapel &amp; Perilaku
                    </h5>
                    {s.catatan.length === 0 ? (
                      <p className="text-xs text-slate-400">Belum ada catatan dari guru.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs text-slate-700">
                        {s.catatan.map((c) => (
                          <li key={c.id} className="bg-slate-50 rounded-lg px-3 py-2">
                            <span className="font-semibold text-slate-900">
                              {c.mapel} ({c.namaGuru})
                            </span>{' '}
                            <span className="text-slate-400 font-mono text-[11px]">({c.tanggal})</span>
                            : {c.catatan}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: KELOLA LOGO */}
      {activeTab === 'logo' && (
        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-6 no-print">
          <div className="flex items-start gap-3 border-b border-slate-200 pb-4">
            <ImageIcon className="w-5 h-5 text-blue-600 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-900">Pengaturan Logo Sekolah</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Logo yang disimpan akan muncul pada halaman login SIKADU, header portal, laporan cetak, serta otomatis tersinkron dengan aplikasi Presensi.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center bg-slate-50 p-6 rounded-xl border border-slate-200">
            <div className="flex flex-col items-center justify-center gap-3 md:border-r md:border-slate-200 md:pr-6">
              <span className="text-xs font-semibold text-slate-600">Pratinjau Logo Aktif</span>
              <div
                className={`w-28 h-28 rounded-xl p-2 flex items-center justify-center overflow-hidden ${
                  schoolLogo ? 'bg-transparent' : 'bg-white'
                }`}
              >
                {schoolLogo ? (
                  <img
                    src={schoolLogo}
                    alt="Logo Sekolah"
                    referrerPolicy="no-referrer"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="font-extrabold text-blue-700 text-xl tracking-tight">LOGO</span>
                )}
              </div>
              {logoStatus && (
                <span
                  className={`text-xs font-medium text-center leading-relaxed ${
                    logoStatus.tone === 'error'
                      ? 'text-rose-600'
                      : logoStatus.tone === 'warning'
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {logoStatus.text}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-3">
              <label className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs">
                {logoBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                <span>Unggah &amp; Simpan Logo Baru (PNG / JPG / WEBP)</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
                  disabled={logoBusy}
                  onChange={(e) => void handleLogoFileChange(e)}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                disabled={logoBusy}
                onClick={() => void handleResetLogo()}
                className="bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 px-4 py-2.5 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Kembalikan ke Default &quot;LOGO&quot;</span>
              </button>

              <p className="text-[11px] text-slate-500 text-center">
                Format PNG, JPG, WEBP, atau GIF hingga 10 MB (dikompresi otomatis).
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Modal Tambah / Edit Akun */}
      {accountModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleSaveAccount}
            className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-bold text-slate-900">
                {accountModal.mode === 'add' ? `Tambah Akun ${roleFilter}` : `Edit Akun ${roleFilter}`}
              </h4>
              <button
                type="button"
                onClick={() => setAccountModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {roleFilter === 'Siswa' ? 'NISN' : roleFilter === 'Admin' ? 'Username' : 'NIP'}
                </label>
                <input
                  type="text"
                  value={accountModal.username}
                  onChange={(e) => setAccountModal({ ...accountModal, username: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Lengkap</label>
                <input
                  type="text"
                  value={accountModal.nama}
                  onChange={(e) => setAccountModal({ ...accountModal, nama: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {accountModal.mode === 'edit' ? 'Password Baru (kosongkan jika tidak diubah)' : 'Password'}
                </label>
                <div className="relative">
                  <input
                    type={showModalPass ? 'text' : 'password'}
                    value={accountModal.password}
                    onChange={(e) => setAccountModal({ ...accountModal, password: e.target.value })}
                    placeholder="Minimal 4 karakter"
                    className="w-full pl-3 pr-9 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowModalPass((p) => !p)}
                    aria-label={showModalPass ? 'Sembunyikan password' : 'Lihat password'}
                    title={showModalPass ? 'Sembunyikan password' : 'Lihat password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-blue-600 cursor-pointer"
                  >
                    {showModalPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {accountModal.mode === 'edit' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Password lama dienkripsi satu arah sehingga tidak bisa ditampilkan kembali. Isi kolom di atas jika ingin mengganti/reset password.
                  </p>
                )}
              </div>
              {(roleFilter === 'Siswa' || roleFilter === 'Wali') && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kelas</label>
                  <input
                    type="text"
                    value={accountModal.kelas}
                    onChange={(e) => setAccountModal({ ...accountModal, kelas: e.target.value })}
                    placeholder="Contoh: 7A"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}
              {roleFilter === 'Siswa' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    No WA Orang Tua (opsional, sinkron Presensi)
                  </label>
                  <input
                    type="text"
                    value={accountModal.phone}
                    onChange={(e) => setAccountModal({ ...accountModal, phone: e.target.value })}
                    placeholder="08xxxxxxxxxx"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}
              {roleFilter === 'Guru' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mata Pelajaran</label>
                  <input
                    type="text"
                    value={accountModal.mapel}
                    onChange={(e) => setAccountModal({ ...accountModal, mapel: e.target.value })}
                    placeholder="Contoh: Matematika"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAccountModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingAccount}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {savingAccount ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Edit Catatan */}
      {editNoteModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h4 className="text-base font-bold text-slate-900">Edit Catatan Guru</h4>
            <textarea
              rows={4}
              value={editNoteModal.catatan}
              onChange={(e) => setEditNoteModal({ ...editNoteModal, catatan: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditNoteModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEditNote()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                Simpan Perubahan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Edit Kehadiran */}
      {editHadirModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h4 className="text-base font-bold text-slate-900">
              Edit Kehadiran · {editHadirModal.nama}
            </h4>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Status Kehadiran (H/I/S/A)
                </label>
                <select
                  value={editHadirModal.status}
                  onChange={(e) =>
                    setEditHadirModal({
                      ...editHadirModal,
                      status: e.target.value as SikaduAttendanceCode,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-blue-600"
                >
                  <option value="H">Hadir (H)</option>
                  <option value="I">Izin (I)</option>
                  <option value="S">Sakit (S)</option>
                  <option value="A">Alpa (A)</option>
                </select>
              </div>
              {editHadirModal.status === 'H' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Jam Masuk</label>
                    <input
                      type="time"
                      value={editHadirModal.jamMasuk}
                      onChange={(e) =>
                        setEditHadirModal({ ...editHadirModal, jamMasuk: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Jam Pulang</label>
                    <input
                      type="time"
                      value={editHadirModal.jamPulang}
                      onChange={(e) =>
                        setEditHadirModal({ ...editHadirModal, jamPulang: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Keterangan</label>
                <input
                  type="text"
                  value={editHadirModal.keterangan}
                  onChange={(e) =>
                    setEditHadirModal({ ...editHadirModal, keterangan: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditHadirModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEditHadir()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                Simpan &amp; Sinkronkan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
