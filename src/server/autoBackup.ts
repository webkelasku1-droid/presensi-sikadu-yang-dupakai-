import fs from 'node:fs';
import path from 'node:path';
import { getMasterExportSnapshot } from './sikaduRepository.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_PATH = path.resolve(DATA_DIR, 'auto-backup-config.json');
const BACKUP_DIR = path.resolve(DATA_DIR, 'auto-backups');

const ALLOWED_INTERVAL_MINUTES = new Set<number>([5, 15, 30, 60, 360]);
const MAX_SNAPSHOTS = 20;
const SNAPSHOT_FILE_REGEX =
  /^AutoBackup_SMPN1_Ngawen_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:_\d+)?\.json$/;

export interface ServerAutoBackupConfig {
  enabled: boolean;
  intervalMinutes: number;
  runOnEnable: boolean;
  lastRunIso: string | null;
  lastStatusText: string;
  lastIsError: boolean;
}

export interface ServerAutoBackupSnapshotMeta {
  filename: string;
  createdAtIso: string;
  sizeBytes: number;
  studentsCount: number;
  attendanceLogsCount: number;
  sikaduAccountsCount: number;
  teacherNotesCount: number;
}

export interface ServerAutoBackupState {
  config: ServerAutoBackupConfig;
  running: boolean;
  nextRunIso: string | null;
  maxSnapshots: number;
  snapshots: ServerAutoBackupSnapshotMeta[];
}

const DEFAULT_CONFIG: ServerAutoBackupConfig = {
  enabled: false,
  intervalMinutes: 15,
  runOnEnable: true,
  lastRunIso: null,
  lastStatusText: '',
  lastIsError: false,
};

let currentConfig: ServerAutoBackupConfig = { ...DEFAULT_CONFIG };
let timerHandle: NodeJS.Timeout | null = null;
let nextRunIso: string | null = null;
let isRunning = false;

function ensureDirs(): void {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function normalizeInterval(value: unknown, fallback = 15): number {
  const n = Number(value);
  return ALLOWED_INTERVAL_MINUTES.has(n) ? n : fallback;
}

function loadConfigFromDisk(): ServerAutoBackupConfig {
  try {
    if (!fs.existsSync(CONFIG_PATH)) {
      return { ...DEFAULT_CONFIG };
    }
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerAutoBackupConfig> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_CONFIG };
    }
    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes: normalizeInterval(parsed.intervalMinutes, DEFAULT_CONFIG.intervalMinutes),
      runOnEnable:
        typeof parsed.runOnEnable === 'boolean' ? parsed.runOnEnable : DEFAULT_CONFIG.runOnEnable,
      lastRunIso: typeof parsed.lastRunIso === 'string' ? parsed.lastRunIso : null,
      lastStatusText: typeof parsed.lastStatusText === 'string' ? parsed.lastStatusText : '',
      lastIsError: Boolean(parsed.lastIsError),
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function saveConfigToDisk(config: ServerAutoBackupConfig): void {
  ensureDirs();
  const tmpPath = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmpPath, CONFIG_PATH);
}

function resolveSafeSnapshotPath(filename: string): string | null {
  if (typeof filename !== 'string' || !SNAPSHOT_FILE_REGEX.test(filename)) {
    return null;
  }
  const resolved = path.resolve(BACKUP_DIR, filename);
  if (!resolved.startsWith(BACKUP_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function formatFilenameTimestamp(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}_${hh}-${mm}-${ss}`;
}

function readSnapshotMeta(filename: string): ServerAutoBackupSnapshotMeta | null {
  const fullPath = resolveSafeSnapshotPath(filename);
  if (!fullPath) return null;
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) return null;
    const raw = fs.readFileSync(fullPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      exportedAt?: string;
      counts?: {
        students?: number;
        attendanceLogs?: number;
        sikaduAccounts?: number;
        teacherNotes?: number;
      };
      students?: unknown[];
      attendanceLogs?: unknown[];
      sikaduAccounts?: unknown[];
      teacherNotes?: unknown[];
    };
    return {
      filename,
      createdAtIso:
        typeof parsed.exportedAt === 'string' && parsed.exportedAt
          ? parsed.exportedAt
          : stat.mtime.toISOString(),
      sizeBytes: stat.size,
      studentsCount: Number(parsed.counts?.students ?? parsed.students?.length ?? 0),
      attendanceLogsCount: Number(
        parsed.counts?.attendanceLogs ?? parsed.attendanceLogs?.length ?? 0,
      ),
      sikaduAccountsCount: Number(
        parsed.counts?.sikaduAccounts ?? parsed.sikaduAccounts?.length ?? 0,
      ),
      teacherNotesCount: Number(parsed.counts?.teacherNotes ?? parsed.teacherNotes?.length ?? 0),
    };
  } catch {
    return null;
  }
}

function listSnapshotsInternal(): ServerAutoBackupSnapshotMeta[] {
  ensureDirs();
  const entries = fs.readdirSync(BACKUP_DIR);
  const items: ServerAutoBackupSnapshotMeta[] = [];
  for (const name of entries) {
    if (!SNAPSHOT_FILE_REGEX.test(name)) continue;
    const meta = readSnapshotMeta(name);
    if (meta) items.push(meta);
  }
  items.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  return items;
}

function pruneOldSnapshots(): void {
  const items = listSnapshotsInternal();
  if (items.length <= MAX_SNAPSHOTS) return;
  const toDelete = items.slice(MAX_SNAPSHOTS);
  for (const item of toDelete) {
    const fullPath = resolveSafeSnapshotPath(item.filename);
    if (!fullPath) continue;
    try {
      fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup failures
    }
  }
}

function stopTimer(): void {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
  nextRunIso = null;
}

function scheduleTimer(): void {
  stopTimer();
  if (!currentConfig.enabled) return;

  const intervalMs = currentConfig.intervalMinutes * 60 * 1000;
  nextRunIso = new Date(Date.now() + intervalMs).toISOString();

  timerHandle = setInterval(() => {
    nextRunIso = new Date(Date.now() + intervalMs).toISOString();
    void runServerAutoBackupNow();
  }, intervalMs);
  timerHandle.unref?.();
}

export async function runServerAutoBackupNow(): Promise<{
  snapshot: ServerAutoBackupSnapshotMeta | null;
  state: ServerAutoBackupState;
}> {
  if (isRunning) {
    return { snapshot: null, state: getServerAutoBackupState() };
  }

  isRunning = true;
  const ranAt = new Date();
  try {
    ensureDirs();
    const data = await getMasterExportSnapshot();

    const baseName = `AutoBackup_SMPN1_Ngawen_${formatFilenameTimestamp(ranAt)}`;
    let filename = `${baseName}.json`;
    let suffix = 1;
    while (fs.existsSync(path.resolve(BACKUP_DIR, filename))) {
      filename = `${baseName}_${suffix}.json`;
      suffix += 1;
    }

    const fullPath = resolveSafeSnapshotPath(filename);
    if (!fullPath) {
      throw new Error('Nama file backup tidak valid.');
    }

    const payload = {
      scope: 'Backup Otomatis Server (Tanpa Secret)',
      ...data,
    };

    const tmpPath = `${fullPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, fullPath);

    pruneOldSnapshots();

    const meta = readSnapshotMeta(filename);
    currentConfig = {
      ...currentConfig,
      lastRunIso: ranAt.toISOString(),
      lastStatusText: `Backup server tersimpan (${data.counts.students} siswa, ${data.counts.attendanceLogs} presensi, ${data.counts.sikaduAccounts} akun, ${data.counts.teacherNotes} catatan).`,
      lastIsError: false,
    };
    saveConfigToDisk(currentConfig);

    return { snapshot: meta, state: getServerAutoBackupState() };
  } catch (error) {
    console.error('Server auto-backup failed:', error);
    currentConfig = {
      ...currentConfig,
      lastRunIso: ranAt.toISOString(),
      lastStatusText: 'Backup otomatis server gagal dijalankan.',
      lastIsError: true,
    };
    try {
      saveConfigToDisk(currentConfig);
    } catch {
      // Ignore secondary disk error
    }
    return { snapshot: null, state: getServerAutoBackupState() };
  } finally {
    isRunning = false;
  }
}

export function getServerAutoBackupState(): ServerAutoBackupState {
  return {
    config: { ...currentConfig },
    running: isRunning,
    nextRunIso,
    maxSnapshots: MAX_SNAPSHOTS,
    snapshots: listSnapshotsInternal(),
  };
}

export async function updateServerAutoBackupConfig(input: {
  enabled?: unknown;
  intervalMinutes?: unknown;
  runOnEnable?: unknown;
}): Promise<ServerAutoBackupState> {
  const wasEnabled = currentConfig.enabled;
  const nextEnabled =
    typeof input.enabled === 'boolean' ? input.enabled : currentConfig.enabled;
  const nextInterval =
    input.intervalMinutes !== undefined
      ? normalizeInterval(input.intervalMinutes, currentConfig.intervalMinutes)
      : currentConfig.intervalMinutes;
  const nextRunOnEnable =
    typeof input.runOnEnable === 'boolean' ? input.runOnEnable : currentConfig.runOnEnable;

  currentConfig = {
    ...currentConfig,
    enabled: nextEnabled,
    intervalMinutes: nextInterval,
    runOnEnable: nextRunOnEnable,
  };
  saveConfigToDisk(currentConfig);
  scheduleTimer();

  if (nextEnabled && !wasEnabled && nextRunOnEnable) {
    await runServerAutoBackupNow();
  }

  return getServerAutoBackupState();
}

export function readServerBackupSnapshotFile(filename: string): {
  safeName: string;
  content: Buffer;
} | null {
  const fullPath = resolveSafeSnapshotPath(filename);
  if (!fullPath) return null;
  try {
    if (!fs.existsSync(fullPath)) return null;
    const content = fs.readFileSync(fullPath);
    return { safeName: filename, content };
  } catch {
    return null;
  }
}

export function deleteServerBackupSnapshotFile(filename: string): boolean {
  const fullPath = resolveSafeSnapshotPath(filename);
  if (!fullPath) return false;
  try {
    if (!fs.existsSync(fullPath)) return false;
    fs.unlinkSync(fullPath);
    return true;
  } catch {
    return false;
  }
}

export function initServerAutoBackup(): void {
  ensureDirs();
  currentConfig = loadConfigFromDisk();
  scheduleTimer();
  if (currentConfig.enabled) {
    console.log(
      `Backup otomatis server aktif (interval setiap ${currentConfig.intervalMinutes} menit).`,
    );
  }
}
