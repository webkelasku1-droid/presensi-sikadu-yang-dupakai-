# Sistem Presensi Siswa - SMP Negeri 1 Ngawen

Aplikasi presensi siswa full-stack berbasis **QR/Barcode** dengan React, TypeScript, Tailwind CSS, Express, dan database **MySQL** (serta penyimpanan fallback lokal JSON apabila MySQL belum dikonfigurasi).

## Fitur Utama
- **Scanner Kamera & Barcode USB** untuk presensi masuk dan pulang siswa secara real-time.
- **Manajemen Data Siswa** (tambah, ubah, hapus, serta impor & ekspor Excel/CSV).
- **Rekap & Monitoring Kehadiran** harian, termasuk edit status manual (Sakit, Izin, Alpa).
- **Cetak Kartu Pelajar** lengkap dengan QR Code / Barcode siswa.
- **Notifikasi WhatsApp Otomatis** via Fonnte API saat siswa melakukan presensi.
- **Pengaturan Jadwal, Logo Sekolah, Suara Notifikasi, dan PIN Admin** yang tersimpan permanen di database.

---

## Prasyarat (Untuk Menjalankan di VS Code)
1. **Node.js** versi **20 atau lebih baru** (disarankan Node.js LTS) — cek dengan `node -v`.
2. **MySQL Server** (bisa menggunakan **XAMPP**, **Laragon**, atau **MySQL Community Server**).
3. **Visual Studio Code (VS Code)**.
4. **Git** (jika ingin mempublikasikan ke GitHub dari VS Code).

---

## Cara Menjalankan di VS Code

1. **Buka folder proyek di VS Code**
   - Klik **File -> Open Folder...** lalu pilih folder proyek ini.
   - Jika muncul pop-up rekomendasi ekstensi di pojok kanan bawah, klik **Install All** (ekstensi Tailwind CSS, ESLint, Prettier, dan MySQL).

2. **Install dependensi**
   Buka terminal di VS Code (`Ctrl + ~` atau menu **Terminal -> New Terminal**), lalu jalankan:
   ```bash
   npm install
   ```

3. **Buat file `.env`**
   Salin file `.env.example` menjadi `.env` di folder utama proyek:
   - **Windows PowerShell / Terminal VS Code**:
     ```powershell
     Copy-Item .env.example .env
     ```
   - **macOS / Linux / Git Bash**:
     ```bash
     cp .env.example .env
     ```

   Lalu isi konfigurasi MySQL di dalam `.env` (pastikan MySQL di XAMPP/Laragon sudah dijalankan):
   ```env
   MYSQL_HOST=127.0.0.1
   MYSQL_PORT=3306
   MYSQL_USER=root
   MYSQL_PASSWORD=
   MYSQL_DATABASE=presensi_smpn1_ngawen

   # Opsional: isi jika ingin mengelola PIN Admin & Token Fonnte dari .env
   ADMIN_PIN=
   FONNTE_TOKEN=
   ```
   > **Catatan:**
   > - Jika database `presensi_smpn1_ngawen` belum dibuat di phpMyAdmin/MySQL, aplikasi akan **otomatis membuat database dan seluruh tabelnya** saat pertama kali dijalankan. Anda juga dapat mengimpor file `database/schema.sql` secara manual jika diinginkan.
   > - Jika variabel `MYSQL_HOST` / `MYSQL_USER` / `MYSQL_DATABASE` dikosongkan, aplikasi tetap berjalan menggunakan file JSON lokal di folder `data/`.

4. **Jalankan aplikasi**
   - Lewat terminal VS Code:
     ```bash
     npm run dev
     ```
   - Atau cukup tekan tombol **`F5`** di VS Code (**Jalankan Aplikasi (Dev Server + Browser)**) untuk menjalankan server sekaligus membuka browser ke `http://localhost:3000`.

5. **Login Admin pertama kali**
   - Jika `ADMIN_PIN` di `.env` dikosongkan, saat pertama kali membuka menu Admin aplikasi akan meminta Anda membuat **PIN Admin** (minimal 4 karakter) yang disimpan aman dalam bentuk hash di database.

---

## Perintah Penting (`package.json`)
| Perintah | Fungsi |
|---|---|
| `npm run dev` | Menjalankan mode pengembangan (Express + Vite) di `http://localhost:3000` |
| `npm run build` | Membuild frontend ke folder `dist/` untuk produksi |
| `npm run serve` | Menjalankan server produksi dengan `tsx` (kompatibel di semua Node.js 18/20/22+) |
| `npm start` | Menjalankan `node server.ts` secara langsung (butuh Node.js v22.18+) |
| `npm run lint` | Mengecek error TypeScript (`tsc --noEmit`) |
| `npm run clean` | Menghapus hasil build (`dist/`) secara lintas platform (Windows/Mac/Linux) |

---

## Cara Mempublikasikan dari VS Code ke GitHub

1. **Pastikan file rahasia aman**
   File `.gitignore` sudah dikonfigurasi untuk mengabaikan `.env`, `node_modules/`, `dist/`, dan `data/` sehingga password database dan data lokal tidak ikut ter-upload ke GitHub.

2. **Login akun GitHub di VS Code**
   - Klik ikon **Accounts** (ikon profil di pojok kiri bawah VS Code) -> **Sign in to Sync Settings** / **Sign in with GitHub**.

3. **Inisialisasi & Publish dari Source Control**
   - Buka panel **Source Control** di sebelah kiri (atau tekan **`Ctrl + Shift + G`**).
   - Jika folder belum memakai Git, klik **Initialize Repository** (atau langsung klik **Publish to GitHub**).
   - Ketik pesan commit pertama (misalnya: `Initial commit`), lalu klik **Commit** (ikon centang).
   - Klik tombol **Publish Branch** / **Publish to GitHub**, pilih nama repository dan jenisnya (**Private** disarankan jika untuk internal sekolah, atau **Public**).
   - Setelah selesai, seluruh kode Anda sudah tersimpan di GitHub! Untuk mengunggah perubahan berikutnya, cukup lakukan **Commit** lalu klik **Sync Changes / Push**.

---

## Cara Publish Langsung dengan URL GitHub (GitHub Pages)

Repository ini sudah dilengkapi workflow otomatis `.github/workflows/deploy-pages.yml` sehingga bisa langsung dipublish ke URL GitHub Pages (`https://<username>.github.io/<nama-repo>/`):

1. **Push kode ke branch `main`** di GitHub.
2. Buka repository di GitHub → **Settings → Pages**.
3. Pada bagian **Build and deployment → Source**, pilih **GitHub Actions**.
4. Tunggu beberapa menit hingga workflow **Deploy to GitHub Pages** selesai berwarna hijau.
5. Aplikasi langsung aktif di URL GitHub Pages:
   - Presensi / Scanner: `https://<username>.github.io/<nama-repo>/`
   - Dasbor Admin Presensi: `https://<username>.github.io/<nama-repo>/index.html?p=/admin/rekap`
   - Portal SIKADU: `https://<username>.github.io/<nama-repo>/sikadu.html`
   - Admin Utama: `https://<username>.github.io/<nama-repo>/admin-utama.html`

> **Koneksi Backend API & Firebase:**
> - Secara bawaan build GitHub Pages terhubung ke backend aktif `https://presensi-sikadu-yang-dupakai.ai.studio` (bisa diubah melalui **Settings → Secrets and variables → Actions → Variables → `VITE_API_BASE_URL`**).
> - Untuk login Google Cloud Firestore di domain GitHub Pages, tambahkan `<username>.github.io` ke **Firebase Console → Authentication → Settings → Authorized domains**.
> - Jika ingin menjalankan backend Node.js + MySQL sendiri, deploy repository yang sama ke **Railway**, **Render**, **Koyeb**, atau **VPS** dengan:
>   - **Build Command:** `npm install && npm run build`
>   - **Start Command:** `npm run serve` (atau `npm start` di Node.js v22.18+)
>   - **Environment Variables:** `NODE_ENV=production`, `PORT=3000`, `APP_URL`, `ALLOWED_ORIGINS`, `SESSION_SECRET`, `MYSQL_*` (opsional: `ADMIN_PIN`, `FONNTE_TOKEN`).
