-- Skema Database MySQL untuk Sistem Presensi Siswa Online
-- SMP Negeri 1 Ngawen

CREATE TABLE IF NOT EXISTS students (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nisn VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  class_name VARCHAR(32) NOT NULL DEFAULT '',
  parent_phone VARCHAR(32) NOT NULL DEFAULT '',
  barcode VARCHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schedule_settings (
  day_of_week TINYINT PRIMARY KEY,
  day_name VARCHAR(20) NOT NULL,
  masuk_time VARCHAR(8) NOT NULL DEFAULT '07:00',
  pulang_time VARCHAR(8) NOT NULL DEFAULT '14:00',
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schedule_settings (day_of_week, day_name, masuk_time, pulang_time, is_active) VALUES
  (1, 'Senin', '07:00', '14:00', 1),
  (2, 'Selasa', '07:00', '14:00', 1),
  (3, 'Rabu', '07:00', '14:00', 1),
  (4, 'Kamis', '07:00', '14:00', 1),
  (5, 'Jumat', '07:00', '11:30', 1),
  (6, 'Sabtu', '07:00', '12:30', 1);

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key VARCHAR(64) PRIMARY KEY,
  setting_value MEDIUMTEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tabel Akun SIKADU (terintegrasi dengan tabel students untuk role Siswa)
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tabel Catatan Guru Mapel & Perilaku (SIKADU)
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

