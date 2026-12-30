import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import {
  Check,
  Download,
  FileSpreadsheet,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import type { Student } from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';

interface AdminStudentsTabProps {
  token: string;
  onUnauthorized: () => void;
}

function normalizeExcelHeaderKey(key: unknown): string {
  return String(key ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === ';') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function AdminStudentsTab({ token, onUnauthorized }: AdminStudentsTabProps) {
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const [editingId, setEditingId] = useState<number | null>(null);
  const [nisn, setNisn] = useState('');
  const [name, setName] = useState('');
  const [className, setClassName] = useState('');
  const [phone, setPhone] = useState('');
  const [barcode, setBarcode] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);
  const [formMsg, setFormMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const [importMsg, setImportMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const fetchStudents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getStudents(token);
      if (res.success) {
        const list = res.students || [];
        setStudents(list);
        setSelectedIds((prev) => {
          const valid = new Set(list.map((s) => s.id));
          return new Set(Array.from(prev).filter((id) => valid.has(id)));
        });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void fetchStudents();
  }, [fetchStudents]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.nisn.toLowerCase().includes(q) ||
        s.className.toLowerCase().includes(q) ||
        s.barcode.toLowerCase().includes(q),
    );
  }, [students, searchQuery]);

  const allFilteredSelected =
    filteredStudents.length > 0 && filteredStudents.every((s) => selectedIds.has(s.id));
  const someFilteredSelected =
    filteredStudents.some((s) => selectedIds.has(s.id)) && !allFilteredSelected;

  const toggleSelectAllFiltered = () => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const s of filteredStudents) next.delete(s.id);
      } else {
        for (const s of filteredStudents) next.add(s.id);
      }
      return next;
    });
  };

  const toggleSelectStudent = (id: number) => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkDeleteStudents = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkDeleting(true);
    setFormMsg(null);
    try {
      const res = await api.deleteStudentsBatch(token, ids);
      setConfirmBulkDelete(false);
      if (res.success) {
        setSelectedIds(new Set());
        setFormMsg({ text: res.message, isError: false });
        await fetchStudents();
      } else {
        setFormMsg({ text: res.message || 'Gagal menghapus siswa terpilih.', isError: true });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setFormMsg({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setBulkDeleting(false);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setNisn('');
    setName('');
    setClassName('');
    setPhone('');
    setBarcode('');
    setFormMsg(null);
  };

  const startEdit = (s: Student) => {
    setEditingId(s.id);
    setNisn(s.nisn);
    setName(s.name);
    setClassName(s.className);
    setPhone(s.phone);
    setBarcode(s.barcode);
    setFormMsg(null);
  };

  const handleSaveStudent = async (e: FormEvent) => {
    e.preventDefault();
    const cleanNisn = nisn.trim();
    const cleanName = name.trim();
    if (!cleanNisn || !cleanName) {
      setFormMsg({ text: 'NISN dan Nama Siswa wajib diisi.', isError: true });
      return;
    }

    setSavingStudent(true);
    setFormMsg(null);

    const payload = {
      nisn: cleanNisn,
      name: cleanName,
      className: className.trim(),
      phone: phone.trim(),
      barcode: barcode.trim(),
    };

    try {
      const res = editingId
        ? await api.updateStudent(token, editingId, payload)
        : await api.createStudent(token, payload);

      if (res.success) {
        resetForm();
        setFormMsg({ text: res.message, isError: false });
        await fetchStudents();
      } else {
        setFormMsg({ text: res.message || 'Gagal menyimpan data siswa.', isError: true });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setFormMsg({ text: 'Terjadi kesalahan saat menyimpan ke server.', isError: true });
    } finally {
      setSavingStudent(false);
    }
  };

  const handleDeleteStudent = async (id: number) => {
    setDeletingId(id);
    try {
      const res = await api.deleteStudent(token, id);
      if (res.success) {
        setConfirmDeleteId(null);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        await fetchStudents();
      } else {
        setFormMsg({ text: res.message || 'Gagal menghapus siswa.', isError: true });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setFormMsg({ text: 'Gagal menghubungi server.', isError: true });
    } finally {
      setDeletingId(null);
    }
  };

  const downloadExcelTemplate = async () => {
    const data = [
      [
        { value: 'NISN', fontWeight: 'bold' as const },
        { value: 'Nama', fontWeight: 'bold' as const },
        { value: 'Kelas', fontWeight: 'bold' as const },
        { value: 'No HP WA Orang Tua', fontWeight: 'bold' as const },
        { value: 'Barcode/QR', fontWeight: 'bold' as const },
      ],
      [
        { type: String, value: '0131466366' },
        { type: String, value: 'ABDUL KURNIA DWI ADITYA AL GOZALI' },
        { type: String, value: '7A' },
        { type: String, value: '083128817768' },
        { type: String, value: 'BAR-0131466366' },
      ],
      [
        { type: String, value: '0146357554' },
        { type: String, value: 'AFRIZA KINAN DEWI ALFIAN' },
        { type: String, value: '7A' },
        { type: String, value: '081234567890' },
        { type: String, value: 'BAR-0146357554' },
      ],
    ];

    try {
      await writeXlsxFile(data, {
        columns: [{ width: 16 }, { width: 36 }, { width: 10 }, { width: 22 }, { width: 20 }],
        sheet: 'Siswa',
      }).toFile('Format_Import_Siswa_SMPN1_Ngawen.xlsx');

      setImportMsg({
        text: 'Format Excel berhasil diunduh (Format_Import_Siswa_SMPN1_Ngawen.xlsx).',
        isError: false,
      });
    } catch {
      setImportMsg({
        text: 'Gagal membuat file format Excel.',
        isError: true,
      });
    }
  };

  const handleExcelUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImporting(true);
    setImportMsg({ text: 'Membaca file dan memeriksa data ganda...', isError: false });

    try {
      let rawRows: string[][];
      if (file.name.toLowerCase().endsWith('.csv')) {
        const text = await file.text();
        rawRows = parseCsvRows(text);
      } else {
        const sheetRows = await readSheet(file);
        rawRows = sheetRows.map((row) =>
          row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))),
        );
      }

      if (!rawRows || rawRows.length < 2) {
        setImportMsg({ text: 'File kosong atau tidak memiliki baris data siswa.', isError: true });
        return;
      }

      const headers = rawRows[0].map(normalizeExcelHeaderKey);
      const idxNisn = headers.findIndex((h) => ['nisn', 'id', 'nis'].includes(h));
      const idxName = headers.findIndex((h) =>
        ['nama', 'namasiswa', 'namalengkap', 'name'].includes(h),
      );
      const idxClass = headers.findIndex((h) => ['kelas', 'class', 'rombel'].includes(h));
      const idxPhone = headers.findIndex((h) =>
        ['nohpwaorangtua', 'nohpwa', 'nowa', 'wa', 'hp', 'telepon', 'phone'].includes(h),
      );
      const idxBarcode = headers.findIndex((h) =>
        ['barcodeqr', 'barcode', 'qr', 'kodebarcode'].includes(h),
      );

      const colNisn = idxNisn !== -1 ? idxNisn : 0;
      const colName = idxName !== -1 ? idxName : 1;
      const colClass = idxClass !== -1 ? idxClass : 2;
      const colPhone = idxPhone !== -1 ? idxPhone : 3;
      const colBarcode = idxBarcode !== -1 ? idxBarcode : 4;

      const parsedList: Array<{
        nisn: string;
        name: string;
        className: string;
        phone: string;
        barcode: string;
      }> = [];
      let fileDuplicates = 0;
      const seenNisn = new Set<string>();
      const seenBarcode = new Set<string>();

      for (let r = 1; r < rawRows.length; r++) {
        const row = rawRows[r] || [];
        const rowNisn = String(row[colNisn] ?? '').replace(/^'+/, '').trim();
        const rowName = String(row[colName] ?? '').trim();
        const rowClass = String(row[colClass] ?? '').trim();
        const rowPhone = String(row[colPhone] ?? '').replace(/^'+/, '').trim();
        const rowBarcode =
          String(row[colBarcode] ?? '').replace(/^'+/, '').trim() ||
          (rowNisn ? `BAR-${rowNisn}` : '');

        if (!rowNisn || !rowName) continue;

        const nKey = rowNisn.toLowerCase();
        const bKey = rowBarcode.toLowerCase();
        if (seenNisn.has(nKey) || (rowBarcode && seenBarcode.has(bKey))) {
          fileDuplicates++;
          continue;
        }
        seenNisn.add(nKey);
        if (rowBarcode) seenBarcode.add(bKey);

        parsedList.push({
          nisn: rowNisn,
          name: rowName,
          className: rowClass,
          phone: rowPhone,
          barcode: rowBarcode,
        });
      }

      if (parsedList.length === 0) {
        setImportMsg({
          text: 'Tidak ada data siswa valid yang dapat diimpor dari file.',
          isError: true,
        });
        return;
      }

      const res = await api.importStudentsBatch(token, parsedList);
      if (res.success) {
        const skipped = (res.duplicateCount || 0) + fileDuplicates;
        setImportMsg({
          text: `Impor selesai: ${res.addedCount} siswa ditambahkan, ${skipped} data ganda dilewati.`,
          isError: false,
        });
        await fetchStudents();
      } else {
        setImportMsg({ text: res.message || 'Gagal mengimpor data siswa.', isError: true });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setImportMsg({ text: 'Gagal membaca file Excel.', isError: true });
    } finally {
      e.target.value = '';
      setImporting(false);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6 no-print">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-start gap-3">
          <Users className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-base font-bold text-slate-100">Kelola Data Siswa</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Tambah, ubah, impor Excel, atau hapus data siswa. Angka 0 di awal NISN tetap terjaga.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchStudents()}
          className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Impor Excel */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
            <div>
              <h4 className="text-xs font-bold text-slate-100">
                Impor Massal Siswa (.xlsx / .csv)
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Urutan kolom: NISN, Nama, Kelas, No HP WA Orang Tua, Barcode/QR. Data ganda otomatis dilewati.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void downloadExcelTemplate()}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              <span>Unduh Format Excel</span>
            </button>

            <label className="bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
              {importing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>Upload File Excel</span>
              <input
                type="file"
                accept=".xlsx,.csv"
                disabled={importing}
                onChange={handleExcelUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {importMsg && (
          <p className={`text-xs font-medium ${importMsg.isError ? 'text-rose-400' : 'text-emerald-400'}`}>
            {importMsg.text}
          </p>
        )}
      </div>

      {/* Form Tambah / Edit */}
      <form
        onSubmit={handleSaveStudent}
        className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-4"
      >
        <div className="flex items-center gap-2 text-xs font-bold text-amber-400">
          {editingId ? <Pencil className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
          <span>{editingId ? 'Edit Data Siswa' : 'Tambah Data Siswa Baru'}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="text-xs text-slate-400 block mb-1">NISN</label>
            <input
              type="text"
              value={nisn}
              onChange={(e) => setNisn(e.target.value)}
              placeholder="0081234567"
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono w-full text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Nama Lengkap</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama Siswa"
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs w-full text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Kelas</label>
            <input
              type="text"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder="7A"
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs w-full text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">No WA Orang Tua</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="08xxxxxxxxxx"
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono w-full text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Kode Barcode / QR</label>
            <input
              type="text"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="Otomatis BAR-NISN jika kosong"
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono w-full text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={savingStudent}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {savingStudent ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>{editingId ? 'Perbarui Siswa' : 'Simpan Siswa'}</span>
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="bg-slate-800 hover:bg-slate-700 text-slate-300 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer"
            >
              Reset
            </button>
          </div>

          {formMsg && (
            <span className={`text-xs font-medium ${formMsg.isError ? 'text-rose-400' : 'text-emerald-400'}`}>
              {formMsg.text}
            </span>
          )}
        </div>
      </form>

      {/* Tabel Daftar Siswa */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold text-slate-300">
            Daftar Siswa Terdaftar ({filteredStudents.length})
          </p>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama, NISN, kelas..."
              className="bg-slate-950 border border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs w-56 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-rose-950/50 border border-rose-800/70 rounded-xl px-4 py-2.5 text-xs">
            <span className="font-semibold text-rose-200">
              {selectedIds.size} siswa dipilih
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {confirmBulkDelete ? (
                <>
                  <span className="text-rose-200 text-[11px]">
                    Yakin hapus {selectedIds.size} siswa?
                  </span>
                  <button
                    type="button"
                    disabled={bulkDeleting}
                    onClick={() => void handleBulkDeleteStudents()}
                    className="bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {bulkDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    <span>{bulkDeleting ? 'Menghapus...' : `Ya, Hapus (${selectedIds.size})`}</span>
                  </button>
                  <button
                    type="button"
                    disabled={bulkDeleting}
                    onClick={() => setConfirmBulkDelete(false)}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDelete(true)}
                    className="bg-rose-600 hover:bg-rose-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus Terpilih ({selectedIds.size})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIds(new Set());
                      setConfirmBulkDelete(false);
                    }}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                  >
                    Batal Pilih
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-800 rounded-xl max-h-96 overflow-y-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 font-semibold sticky top-0 z-10 border-b border-slate-800">
              <tr>
                <th className="py-3 px-3 w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label="Pilih semua siswa yang tampil"
                    checked={allFilteredSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someFilteredSelected;
                    }}
                    onChange={toggleSelectAllFiltered}
                    disabled={filteredStudents.length === 0}
                    className="w-4 h-4 rounded accent-amber-500 cursor-pointer disabled:opacity-40"
                  />
                </th>
                <th className="py-3 px-3">NISN</th>
                <th className="py-3 px-3">Nama Siswa</th>
                <th className="py-3 px-3">Kelas</th>
                <th className="py-3 px-3">No WA Ortu</th>
                <th className="py-3 px-3">Barcode / QR</th>
                <th className="py-3 px-3 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2 text-amber-400" />
                    Memuat daftar siswa...
                  </td>
                </tr>
              ) : filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    Belum ada data siswa. Tambahkan siswa melalui formulir di atas atau impor file Excel.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((s) => (
                  <tr
                    key={s.id}
                    className={`transition-colors ${
                      selectedIds.has(s.id)
                        ? 'bg-rose-950/30 hover:bg-rose-950/40'
                        : 'hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-2.5 px-3 text-center">
                      <input
                        type="checkbox"
                        aria-label={`Pilih siswa ${s.name}`}
                        checked={selectedIds.has(s.id)}
                        onChange={() => toggleSelectStudent(s.id)}
                        className="w-4 h-4 rounded accent-amber-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-sky-400 font-medium">{s.nisn}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-100">{s.name}</td>
                    <td className="py-2.5 px-3">{s.className || '-'}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{s.phone || '-'}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{s.barcode}</td>
                    <td className="py-2.5 px-3 text-center">
                      {confirmDeleteId === s.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === s.id}
                            onClick={() => void handleDeleteStudent(s.id)}
                            className="bg-rose-600 hover:bg-rose-500 text-white px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer"
                          >
                            {deletingId === s.id ? 'Menghapus...' : 'Hapus'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="bg-slate-800 hover:bg-slate-700 text-slate-300 px-2.5 py-1 rounded-lg text-xs cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => startEdit(s)}
                            className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3 text-amber-400" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(s.id)}
                            className="bg-slate-800 hover:bg-rose-950 border border-slate-700 hover:border-rose-700 text-rose-300 px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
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
      </div>
    </div>
  );
}
