import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type CollectionReference,
  type DocumentData,
  type DocumentReference,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  isBootstrappedAdminEmail,
  OperationType,
} from '../firebase.ts';
import type {
  MasterDataExportPayload,
  MasterImportPayload,
  SikaduRole,
} from '../types.ts';

// Bounds synchronized verbatim with firebase-blueprint.json & firestore.rules
const MAX_LEN = {
  id: 128,
  logoDataUrl: 520000,
  principalName: 160,
  principalNip: 60,
  sourceOrigin: 200,
  nisn: 40,
  name: 160,
  className: 40,
  phone: 40,
  barcode: 80,
  day: 20,
  time: 10,
  jam: 20,
  status: 40,
  metode: 60,
  statusWa: 120,
  keterangan: 300,
  username: 64,
  subject: 80,
  teacherNip: 64,
  noteText: 2000,
} as const;

const VALID_ROLES: readonly SikaduRole[] = ['Admin', 'Kepsek', 'Wali', 'Guru', 'Siswa'];
const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const LOGO_PREFIXES = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/jpg;base64,',
  'data:image/webp;base64,',
  'data:image/gif;base64,',
];

const BATCH_CHUNK_SIZE = 350;

export type CloudWorkspaceScope =
  | { mode: 'shared' }
  | { mode: 'personal'; uid: string };

export interface CloudAccessProfile {
  role: 'owner' | 'shared-admin' | 'personal';
  email: string;
  uid: string;
  scope: CloudWorkspaceScope;
}

export interface AllowedEmailEntry {
  email: string;
  addedAtIso: string | null;
  addedBy: string;
}

export interface CloudSyncMeta {
  lastSyncedAtIso: string | null;
  lastSyncedAtMs: number;
  lastSyncedBy: string;
  sourceOrigin: string;
  studentsCount: number;
  attendanceLogsCount: number;
  schedulesCount: number;
  sikaduAccountsCount: number;
  teacherNotesCount: number;
  hasLogo: boolean;
}

export interface CloudPullResult {
  payload: Omit<MasterImportPayload, 'mode'>;
  counts: {
    students: number;
    schedules: number;
    attendanceLogs: number;
    sikaduAccounts: number;
    teacherNotes: number;
    hasSettings: boolean;
    hasLogo: boolean;
  };
  syncMeta: CloudSyncMeta | null;
}

function clampStr(value: unknown, maxLen: number): string {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, maxLen);
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function toSafeDocId(prefix: string, raw: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 20) || 'doc';
  const cleanRaw = raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  const hash = fnv1aHex(`${prefix}:${raw}`);
  const head = cleanRaw.slice(0, MAX_LEN.id - cleanPrefix.length - hash.length - 2);
  return head ? `${cleanPrefix}_${head}_${hash}` : `${cleanPrefix}_${hash}`;
}

export function isValidCloudLogoDataUrl(val: string): boolean {
  if (val === '') return true;
  if (val.length < 25 || val.length > MAX_LEN.logoDataUrl) return false;
  return LOGO_PREFIXES.some((prefix) => val.startsWith(prefix));
}

function sanitizeLogoDataUrl(val: unknown): string {
  const trimmed = typeof val === 'string' ? val.trim() : '';
  return isValidCloudLogoDataUrl(trimmed) ? trimmed : '';
}

function isIsoDate(val: string): boolean {
  return val.length === 10 && ISO_DATE_RE.test(val);
}

function isValidRole(val: unknown): val is SikaduRole {
  return typeof val === 'string' && (VALID_ROLES as readonly string[]).includes(val);
}

function requireVerifiedUid(): string {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Silakan masuk dengan akun Google terlebih dahulu.');
  }
  if (!user.emailVerified) {
    throw new Error('Email akun Google belum terverifikasi.');
  }
  return user.uid;
}

const EMAIL_ID_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

export function normalizeEmailId(raw: string): string | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized.length < 5 || normalized.length > 160 || !EMAIL_ID_RE.test(normalized)) {
    return null;
  }
  return normalized;
}

function getConfigDocRef(
  docId: 'logo' | 'settings' | 'sync_meta',
  scope: CloudWorkspaceScope,
): DocumentReference<DocumentData> {
  if (scope.mode === 'personal') {
    return doc(db, 'user_workspaces', scope.uid, 'config', docId);
  }
  return doc(db, 'school_config', docId);
}

function getScopedCollectionRef(
  collectionName: 'students' | 'schedules' | 'attendance_logs' | 'sikadu_accounts' | 'teacher_notes',
  scope: CloudWorkspaceScope,
): CollectionReference<DocumentData> {
  if (scope.mode === 'personal') {
    return collection(db, 'user_workspaces', scope.uid, collectionName);
  }
  return collection(db, collectionName);
}

function getScopedDocRef(
  collectionName: 'students' | 'schedules' | 'attendance_logs' | 'sikadu_accounts' | 'teacher_notes',
  docId: string,
  scope: CloudWorkspaceScope,
): DocumentReference<DocumentData> {
  if (scope.mode === 'personal') {
    return doc(db, 'user_workspaces', scope.uid, collectionName, docId);
  }
  return doc(db, collectionName, docId);
}

function describeScopedPath(
  segment: string,
  scope: CloudWorkspaceScope,
): string {
  return scope.mode === 'personal' ? `user_workspaces/${scope.uid}/${segment}` : segment;
}

export async function resolveCloudAccessProfile(): Promise<CloudAccessProfile | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;
  const emailLower = (user.email || '').trim().toLowerCase();
  if (isBootstrappedAdminEmail(emailLower)) {
    return {
      role: 'owner',
      email: user.email || BOOTSTRAPPED_ADMIN_EMAIL,
      uid: user.uid,
      scope: { mode: 'shared' },
    };
  }
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    if (adminSnap.exists()) {
      return {
        role: 'shared-admin',
        email: user.email || '',
        uid: user.uid,
        scope: { mode: 'shared' },
      };
    }
  } catch {
    // Continue checking allowed_emails
  }
  if (emailLower && normalizeEmailId(emailLower)) {
    try {
      const allowedSnap = await getDoc(doc(db, 'allowed_emails', emailLower));
      if (allowedSnap.exists()) {
        return {
          role: 'shared-admin',
          email: user.email || emailLower,
          uid: user.uid,
          scope: { mode: 'shared' },
        };
      }
    } catch {
      // Fall back to isolated personal workspace
    }
  }
  return {
    role: 'personal',
    email: user.email || '',
    uid: user.uid,
    scope: { mode: 'personal', uid: user.uid },
  };
}

export async function checkIsCurrentUserAdmin(): Promise<boolean> {
  const profile = await resolveCloudAccessProfile();
  return profile !== null && (profile.role === 'owner' || profile.role === 'shared-admin');
}

export async function listAllowedAdminEmails(): Promise<AllowedEmailEntry[]> {
  requireVerifiedUid();
  try {
    const snap = await getDocs(query(collection(db, 'allowed_emails'), limit(100)));
    return snap.docs
      .map((d) => {
        const data = d.data() as DocumentData;
        const ts = data.addedAt as { toDate?: () => Date } | undefined;
        return {
          email: typeof data.email === 'string' ? data.email : d.id,
          addedAtIso: typeof ts?.toDate === 'function' ? ts.toDate().toISOString() : null,
          addedBy: typeof data.addedBy === 'string' ? data.addedBy : '',
        };
      })
      .sort((a, b) => a.email.localeCompare(b.email));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'allowed_emails');
  }
}

export async function addAllowedAdminEmail(rawEmail: string): Promise<AllowedEmailEntry> {
  const uid = requireVerifiedUid();
  const normalized = normalizeEmailId(rawEmail);
  if (!normalized) {
    throw new Error('Format alamat email Google tidak valid.');
  }
  if (isBootstrappedAdminEmail(normalized)) {
    throw new Error('Email admin utama sudah otomatis memiliki akses penuh.');
  }
  try {
    await setDoc(doc(db, 'allowed_emails', normalized), {
      email: normalized,
      addedAt: serverTimestamp(),
      addedBy: uid,
    });
    return {
      email: normalized,
      addedAtIso: new Date().toISOString(),
      addedBy: uid,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `allowed_emails/${normalized}`);
  }
}

export async function removeAllowedAdminEmail(rawEmail: string): Promise<void> {
  requireVerifiedUid();
  const normalized = normalizeEmailId(rawEmail);
  if (!normalized) {
    throw new Error('Alamat email tidak valid.');
  }
  try {
    await deleteDoc(doc(db, 'allowed_emails', normalized));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `allowed_emails/${normalized}`);
  }
}

/**
 * Subscribe to the dedicated public school logo document (`school_config/logo`).
 * Returns an unsubscribe function. Never writes inside the snapshot callback.
 */
export function subscribePublicSchoolLogo(
  onLogo: (logoDataUrl: string | null) => void,
): () => void {
  const logoRef = doc(db, 'school_config', 'logo');
  return onSnapshot(
    logoRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        return;
      }
      const data = snapshot.data() as { dataUrl?: unknown; hasLogo?: unknown };
      const clean = sanitizeLogoDataUrl(data?.dataUrl);
      if (data?.hasLogo === true && clean) {
        onLogo(clean);
      } else if (data?.hasLogo === false) {
        onLogo(null);
      }
    },
    (error) => {
      // Log structured error context without crashing public scanner/login pages when offline
      try {
        handleFirestoreError(error, OperationType.GET, 'school_config/logo');
      } catch {
        // Public fallback already displays server/local logo gracefully
      }
    },
  );
}

export type LogoCloudSyncStatus = 'synced' | 'unauthenticated' | 'unauthorized';

/**
 * Push a logo update directly to Firestore (`school_config/logo`) if signed in as verified admin.
 * Waits for Firebase Auth restoration so rapid uploads after page load do not miss the active session.
 */
export async function syncSchoolLogoToCloudWithStatus(
  logoDataUrl: string | null,
): Promise<LogoCloudSyncStatus> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return 'unauthenticated';
  const isAdmin = await checkIsCurrentUserAdmin();
  if (!isAdmin) return 'unauthorized';

  const clean = sanitizeLogoDataUrl(logoDataUrl ?? '');
  if (logoDataUrl && logoDataUrl.trim() !== '' && clean === '') {
    throw new Error('Format atau ukuran logo tidak sesuai batas Cloud Firestore.');
  }

  const logoRef = doc(db, 'school_config', 'logo');
  try {
    const batch = writeBatch(db);
    batch.set(logoRef, {
      dataUrl: clean,
      hasLogo: clean !== '',
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    });
    await batch.commit();
    return 'synced';
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'school_config/logo');
  }
}

export async function syncSchoolLogoToCloud(logoDataUrl: string | null): Promise<boolean> {
  const status = await syncSchoolLogoToCloudWithStatus(logoDataUrl);
  return status === 'synced';
}

function parseSyncMetaData(d: DocumentData): CloudSyncMeta {
  const ts = d.lastSyncedAt as { toDate?: () => Date; toMillis?: () => number } | undefined;
  const lastSyncedAtIso =
    typeof ts?.toDate === 'function' ? ts.toDate().toISOString() : null;
  const lastSyncedAtMs =
    typeof ts?.toMillis === 'function'
      ? ts.toMillis()
      : lastSyncedAtIso
        ? Date.parse(lastSyncedAtIso)
        : 0;
  return {
    lastSyncedAtIso,
    lastSyncedAtMs: Number.isFinite(lastSyncedAtMs) ? lastSyncedAtMs : 0,
    lastSyncedBy: typeof d.lastSyncedBy === 'string' ? d.lastSyncedBy : '',
    sourceOrigin: typeof d.sourceOrigin === 'string' ? d.sourceOrigin : '',
    studentsCount: Number(d.studentsCount ?? 0),
    attendanceLogsCount: Number(d.attendanceLogsCount ?? 0),
    schedulesCount: Number(d.schedulesCount ?? 0),
    sikaduAccountsCount: Number(d.sikaduAccountsCount ?? 0),
    teacherNotesCount: Number(d.teacherNotesCount ?? 0),
    hasLogo: Boolean(d.hasLogo),
  };
}

export async function fetchCloudSyncMeta(
  scope: CloudWorkspaceScope = { mode: 'shared' },
): Promise<CloudSyncMeta | null> {
  requireVerifiedUid();
  try {
    const snap = await getDoc(getConfigDocRef('sync_meta', scope));
    if (!snap.exists()) return null;
    return parseSyncMetaData(snap.data() as DocumentData);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, describeScopedPath('config/sync_meta', scope));
  }
}

/**
 * Subscribe to the single `sync_meta` document for real-time two-way sync detection.
 * Uses only 1 listener and skips local optimistic writes (`hasPendingWrites`).
 */
export function subscribeCloudSyncMeta(
  scope: CloudWorkspaceScope,
  onMeta: (meta: CloudSyncMeta) => void,
  onError?: (err: unknown) => void,
): () => void {
  const metaRef = getConfigDocRef('sync_meta', scope);
  return onSnapshot(
    metaRef,
    (snapshot) => {
      if (!snapshot.exists() || snapshot.metadata.hasPendingWrites) {
        return;
      }
      onMeta(parseSyncMetaData(snapshot.data() as DocumentData));
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        try {
          handleFirestoreError(error, OperationType.GET, describeScopedPath('config/sync_meta', scope));
        } catch {
          // Do not crash UI on transient offline listener errors
        }
      }
    },
  );
}

type SyncCollectionName =
  | 'students'
  | 'schedules'
  | 'attendance_logs'
  | 'sikadu_accounts'
  | 'teacher_notes';

interface ScopeSyncCache {
  warmed: boolean;
  owners: Record<SyncCollectionName, Map<string, string>>;
  hashes: Record<SyncCollectionName, Map<string, string>>;
  logoHash: string;
  settingsHash: string;
}

const scopeSyncCaches = new Map<string, ScopeSyncCache>();

function getScopeCacheKey(scope: CloudWorkspaceScope): string {
  return scope.mode === 'personal' ? `personal:${scope.uid}` : 'shared';
}

function getOrCreateScopeCache(scope: CloudWorkspaceScope): ScopeSyncCache {
  const key = getScopeCacheKey(scope);
  let cache = scopeSyncCaches.get(key);
  if (!cache) {
    cache = {
      warmed: false,
      owners: {
        students: new Map(),
        schedules: new Map(),
        attendance_logs: new Map(),
        sikadu_accounts: new Map(),
        teacher_notes: new Map(),
      },
      hashes: {
        students: new Map(),
        schedules: new Map(),
        attendance_logs: new Map(),
        sikadu_accounts: new Map(),
        teacher_notes: new Map(),
      },
      logoHash: '',
      settingsHash: '',
    };
    scopeSyncCaches.set(key, cache);
  }
  return cache;
}

export function clearCloudSyncCache(scope?: CloudWorkspaceScope): void {
  if (!scope) {
    scopeSyncCaches.clear();
    return;
  }
  scopeSyncCaches.delete(getScopeCacheKey(scope));
}

function hashFields(fields: Record<string, unknown>): string {
  return fnv1aHex(JSON.stringify(fields));
}

async function fetchExistingOwnerMap(
  collectionName: SyncCollectionName,
  maxDocs: number,
  scope: CloudWorkspaceScope,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const snap = await getDocs(query(getScopedCollectionRef(collectionName, scope), limit(maxDocs)));
    for (const d of snap.docs) {
      const ownerUid = (d.data() as { ownerUid?: unknown }).ownerUid;
      if (typeof ownerUid === 'string' && ownerUid.length > 0 && ownerUid.length <= MAX_LEN.id) {
        map.set(d.id, ownerUid);
      }
    }
    return map;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, describeScopedPath(collectionName, scope));
  }
}

interface PendingOp {
  type: 'set' | 'delete';
  ref: DocumentReference<DocumentData>;
  label: string;
  data?: Record<string, unknown>;
}

async function commitOperationsInChunks(
  ops: PendingOp[],
  onProgress?: (text: string) => void,
): Promise<void> {
  const totalBatches = Math.max(1, Math.ceil(ops.length / BATCH_CHUNK_SIZE));
  for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
    const chunk = ops.slice(i, i + BATCH_CHUNK_SIZE);
    const batchNum = Math.floor(i / BATCH_CHUNK_SIZE) + 1;
    onProgress?.(`Menyimpan ke Cloud Firestore (batch ${batchNum}/${totalBatches})...`);
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.type === 'delete') {
        batch.delete(op.ref);
      } else if (op.data) {
        batch.set(op.ref, op.data);
      }
    }
    try {
      await batch.commit();
    } catch (error) {
      const sample = chunk[0];
      handleFirestoreError(
        error,
        sample?.type === 'delete' ? OperationType.DELETE : OperationType.WRITE,
        sample ? sample.label : null,
      );
    }
  }
}

/**
 * Push a full non-secret MasterDataExportPayload snapshot to Firestore so every URL
 * (published domain, preview URL, etc.) can pull or subscribe to the exact same data.
 * Password hashes, PINs, and Fonnte tokens are strictly excluded.
 */
export async function pushMasterSnapshotToFirestore(
  snapshot: MasterDataExportPayload,
  options?: {
    replaceCloud?: boolean;
    onlyChanged?: boolean;
    onProgress?: (text: string) => void;
    scope?: CloudWorkspaceScope;
  },
): Promise<CloudSyncMeta> {
  const uid = requireVerifiedUid();
  const replaceCloud = Boolean(options?.replaceCloud);
  const onlyChanged = Boolean(options?.onlyChanged) && !replaceCloud;
  const onProgress = options?.onProgress;
  const scope: CloudWorkspaceScope = options?.scope ?? { mode: 'shared' };
  const cache = getOrCreateScopeCache(scope);

  let existingStudents: Map<string, string>;
  let existingSchedules: Map<string, string>;
  let existingAttendance: Map<string, string>;
  let existingAccounts: Map<string, string>;
  let existingNotes: Map<string, string>;

  if (onlyChanged && cache.warmed) {
    existingStudents = cache.owners.students;
    existingSchedules = cache.owners.schedules;
    existingAttendance = cache.owners.attendance_logs;
    existingAccounts = cache.owners.sikadu_accounts;
    existingNotes = cache.owners.teacher_notes;
  } else {
    onProgress?.('Memeriksa dokumen yang sudah ada di Cloud...');
    [
      existingStudents,
      existingSchedules,
      existingAttendance,
      existingAccounts,
      existingNotes,
    ] = await Promise.all([
      fetchExistingOwnerMap('students', 2000, scope),
      fetchExistingOwnerMap('schedules', 14, scope),
      fetchExistingOwnerMap('attendance_logs', 5000, scope),
      fetchExistingOwnerMap('sikadu_accounts', 2000, scope),
      fetchExistingOwnerMap('teacher_notes', 5000, scope),
    ]);
    cache.owners.students = new Map(existingStudents);
    cache.owners.schedules = new Map(existingSchedules);
    cache.owners.attendance_logs = new Map(existingAttendance);
    cache.owners.sikadu_accounts = new Map(existingAccounts);
    cache.owners.teacher_notes = new Map(existingNotes);
  }

  const ops: PendingOp[] = [];
  const nextHashes: Record<SyncCollectionName, Map<string, string>> = {
    students: onlyChanged && cache.warmed ? new Map(cache.hashes.students) : new Map(),
    schedules: onlyChanged && cache.warmed ? new Map(cache.hashes.schedules) : new Map(),
    attendance_logs:
      onlyChanged && cache.warmed ? new Map(cache.hashes.attendance_logs) : new Map(),
    sikadu_accounts:
      onlyChanged && cache.warmed ? new Map(cache.hashes.sikadu_accounts) : new Map(),
    teacher_notes: onlyChanged && cache.warmed ? new Map(cache.hashes.teacher_notes) : new Map(),
  };
  const nextOwners: Record<SyncCollectionName, Map<string, string>> = {
    students: new Map(existingStudents),
    schedules: new Map(existingSchedules),
    attendance_logs: new Map(existingAttendance),
    sikadu_accounts: new Map(existingAccounts),
    teacher_notes: new Map(existingNotes),
  };

  const keepStudents = new Set<string>();
  const keepSchedules = new Set<string>();
  const keepAttendance = new Set<string>();
  const keepAccounts = new Set<string>();
  const keepNotes = new Set<string>();

  // 1. Dedicated Logo doc
  const cleanLogo = sanitizeLogoDataUrl(snapshot.settings?.schoolLogoData ?? '');
  const hasLogo = cleanLogo !== '';
  const logoHash = hashFields({ dataUrl: cleanLogo, hasLogo });
  if (!onlyChanged || !cache.warmed || cache.logoHash !== logoHash) {
    ops.push({
      type: 'set',
      ref: getConfigDocRef('logo', scope),
      label: describeScopedPath('config/logo', scope),
      data: {
        dataUrl: cleanLogo,
        hasLogo,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  // 2. Non-secret school settings
  const principalName = clampStr(snapshot.settings?.principalName, MAX_LEN.principalName);
  const principalNip = clampStr(snapshot.settings?.principalNip, MAX_LEN.principalNip);
  const settingsHash = hashFields({ principalName, principalNip });
  if (!onlyChanged || !cache.warmed || cache.settingsHash !== settingsHash) {
    ops.push({
      type: 'set',
      ref: getConfigDocRef('settings', scope),
      label: describeScopedPath('config/settings', scope),
      data: {
        principalName,
        principalNip,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  // 3. Students
  let studentsCount = 0;
  for (const s of snapshot.students || []) {
    const nisn = clampStr(s.nisn, MAX_LEN.nisn);
    const name = clampStr(s.name, MAX_LEN.name);
    if (!nisn || !name) continue;
    const docId = toSafeDocId('s', nisn);
    if (keepStudents.has(docId)) continue;
    keepStudents.add(docId);
    studentsCount += 1;
    const fields = {
      nisn,
      name,
      className: clampStr(s.className, MAX_LEN.className),
      phone: clampStr(s.phone, MAX_LEN.phone),
      barcode: clampStr(s.barcode, MAX_LEN.barcode),
    };
    const h = hashFields(fields);
    nextHashes.students.set(docId, h);
    const ownerUid = existingStudents.get(docId) ?? uid;
    nextOwners.students.set(docId, ownerUid);
    if (!onlyChanged || !cache.warmed || cache.hashes.students.get(docId) !== h) {
      ops.push({
        type: 'set',
        ref: getScopedDocRef('students', docId, scope),
        label: describeScopedPath(`students/${docId}`, scope),
        data: {
          ...fields,
          updatedAt: serverTimestamp(),
          ownerUid,
        },
      });
    }
  }

  // 4. Schedules (weekday 1..6)
  let schedulesCount = 0;
  for (const sc of snapshot.schedules || []) {
    const dayOfWeek = Math.trunc(Number(sc.dayOfWeek));
    const day = clampStr(sc.day, MAX_LEN.day);
    const masuk = clampStr(sc.masuk, MAX_LEN.time);
    const pulang = clampStr(sc.pulang, MAX_LEN.time);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 6 || !day || !masuk || !pulang) {
      continue;
    }
    const docId = `day_${dayOfWeek}`;
    if (keepSchedules.has(docId)) continue;
    keepSchedules.add(docId);
    schedulesCount += 1;
    const fields = { dayOfWeek, day, masuk, pulang };
    const h = hashFields(fields);
    nextHashes.schedules.set(docId, h);
    const ownerUid = existingSchedules.get(docId) ?? uid;
    nextOwners.schedules.set(docId, ownerUid);
    if (!onlyChanged || !cache.warmed || cache.hashes.schedules.get(docId) !== h) {
      ops.push({
        type: 'set',
        ref: getScopedDocRef('schedules', docId, scope),
        label: describeScopedPath(`schedules/${docId}`, scope),
        data: {
          ...fields,
          updatedAt: serverTimestamp(),
          ownerUid,
        },
      });
    }
  }

  // 5. Attendance Logs (deduplicated by date + nisn)
  let attendanceLogsCount = 0;
  for (const log of snapshot.attendanceLogs || []) {
    const attendanceDate = clampStr(log.attendanceDate, 10);
    const nisn = clampStr(log.nisn, MAX_LEN.nisn);
    if (!isIsoDate(attendanceDate) || !nisn) continue;
    const docId = toSafeDocId(`a_${attendanceDate}`, nisn);
    if (keepAttendance.has(docId)) continue;
    keepAttendance.add(docId);
    attendanceLogsCount += 1;
    const fields = {
      attendanceDate,
      nisn,
      studentName: clampStr(log.studentName, MAX_LEN.name),
      className: clampStr(log.className, MAX_LEN.className),
      jamMasuk: clampStr(log.jamMasuk || '-', MAX_LEN.jam),
      statusMasuk: clampStr(log.statusMasuk || 'HADIR MASUK', MAX_LEN.status),
      jamPulang: clampStr(log.jamPulang || '-', MAX_LEN.jam),
      statusPulang: clampStr(log.statusPulang || 'BELUM PULANG', MAX_LEN.status),
      metode: clampStr(log.metode || 'Scan', MAX_LEN.metode),
      statusWa: clampStr(log.statusWa || '-', MAX_LEN.statusWa),
      keterangan: clampStr(log.keterangan, MAX_LEN.keterangan),
    };
    const h = hashFields(fields);
    nextHashes.attendance_logs.set(docId, h);
    const ownerUid = existingAttendance.get(docId) ?? uid;
    nextOwners.attendance_logs.set(docId, ownerUid);
    if (!onlyChanged || !cache.warmed || cache.hashes.attendance_logs.get(docId) !== h) {
      ops.push({
        type: 'set',
        ref: getScopedDocRef('attendance_logs', docId, scope),
        label: describeScopedPath(`attendance_logs/${docId}`, scope),
        data: {
          ...fields,
          updatedAt: serverTimestamp(),
          ownerUid,
        },
      });
    }
  }

  // 6. SIKADU Accounts (metadata only — strictly NO password hashes or secrets)
  let sikaduAccountsCount = 0;
  for (const acc of snapshot.sikaduAccounts || []) {
    if (!isValidRole(acc.role)) continue;
    const username = clampStr(acc.username, MAX_LEN.username);
    const name = clampStr(acc.name, MAX_LEN.name);
    if (!username || !name) continue;
    const docId = toSafeDocId(acc.role, username);
    if (keepAccounts.has(docId)) continue;
    keepAccounts.add(docId);
    sikaduAccountsCount += 1;
    const fields = {
      role: acc.role,
      username,
      name,
      className: clampStr(acc.className, MAX_LEN.className),
      subject: clampStr(acc.subject, MAX_LEN.subject),
      hasPassword: Boolean(acc.hasPassword),
    };
    const h = hashFields(fields);
    nextHashes.sikadu_accounts.set(docId, h);
    const ownerUid = existingAccounts.get(docId) ?? uid;
    nextOwners.sikadu_accounts.set(docId, ownerUid);
    if (!onlyChanged || !cache.warmed || cache.hashes.sikadu_accounts.get(docId) !== h) {
      ops.push({
        type: 'set',
        ref: getScopedDocRef('sikadu_accounts', docId, scope),
        label: describeScopedPath(`sikadu_accounts/${docId}`, scope),
        data: {
          ...fields,
          updatedAt: serverTimestamp(),
          ownerUid,
        },
      });
    }
  }

  // 7. Teacher Notes
  let teacherNotesCount = 0;
  for (const note of snapshot.teacherNotes || []) {
    const noteDate = clampStr(note.noteDate, 10);
    const nisn = clampStr(note.nisn, MAX_LEN.nisn);
    const noteText = clampStr(note.noteText, MAX_LEN.noteText);
    if (!isIsoDate(noteDate) || !nisn || !noteText) continue;
    const docId = toSafeDocId(
      `n_${noteDate}`,
      `${nisn}_${note.teacherNip || ''}_${note.subject || ''}_${noteText}`,
    );
    if (keepNotes.has(docId)) continue;
    keepNotes.add(docId);
    teacherNotesCount += 1;
    const fields = {
      noteDate,
      subject: clampStr(note.subject || 'Umum', MAX_LEN.subject),
      className: clampStr(note.className, MAX_LEN.className),
      nisn,
      studentName: clampStr(note.studentName, MAX_LEN.name),
      teacherNip: clampStr(note.teacherNip, MAX_LEN.teacherNip),
      teacherName: clampStr(note.teacherName, MAX_LEN.name),
      noteText,
    };
    const h = hashFields(fields);
    nextHashes.teacher_notes.set(docId, h);
    const ownerUid = existingNotes.get(docId) ?? uid;
    nextOwners.teacher_notes.set(docId, ownerUid);
    if (!onlyChanged || !cache.warmed || cache.hashes.teacher_notes.get(docId) !== h) {
      ops.push({
        type: 'set',
        ref: getScopedDocRef('teacher_notes', docId, scope),
        label: describeScopedPath(`teacher_notes/${docId}`, scope),
        data: {
          ...fields,
          updatedAt: serverTimestamp(),
          ownerUid,
        },
      });
    }
  }

  // Optional replace: delete cloud docs not present in the pushed snapshot
  if (replaceCloud) {
    for (const id of existingStudents.keys()) {
      if (!keepStudents.has(id)) {
        nextOwners.students.delete(id);
        ops.push({
          type: 'delete',
          ref: getScopedDocRef('students', id, scope),
          label: describeScopedPath(`students/${id}`, scope),
        });
      }
    }
    for (const id of existingSchedules.keys()) {
      if (!keepSchedules.has(id)) {
        nextOwners.schedules.delete(id);
        ops.push({
          type: 'delete',
          ref: getScopedDocRef('schedules', id, scope),
          label: describeScopedPath(`schedules/${id}`, scope),
        });
      }
    }
    for (const id of existingAttendance.keys()) {
      if (!keepAttendance.has(id)) {
        nextOwners.attendance_logs.delete(id);
        ops.push({
          type: 'delete',
          ref: getScopedDocRef('attendance_logs', id, scope),
          label: describeScopedPath(`attendance_logs/${id}`, scope),
        });
      }
    }
    for (const id of existingAccounts.keys()) {
      if (!keepAccounts.has(id)) {
        nextOwners.sikadu_accounts.delete(id);
        ops.push({
          type: 'delete',
          ref: getScopedDocRef('sikadu_accounts', id, scope),
          label: describeScopedPath(`sikadu_accounts/${id}`, scope),
        });
      }
    }
    for (const id of existingNotes.keys()) {
      if (!keepNotes.has(id)) {
        nextOwners.teacher_notes.delete(id);
        ops.push({
          type: 'delete',
          ref: getScopedDocRef('teacher_notes', id, scope),
          label: describeScopedPath(`teacher_notes/${id}`, scope),
        });
      }
    }
  }

  const sourceOrigin = clampStr(
    typeof window !== 'undefined' ? window.location.origin : '',
    MAX_LEN.sourceOrigin,
  );
  const nowIso = new Date().toISOString();

  // In incremental auto-sync mode, skip Firestore writes completely if nothing changed!
  if (onlyChanged && cache.warmed && ops.length === 0) {
    return {
      lastSyncedAtIso: nowIso,
      lastSyncedAtMs: Date.now(),
      lastSyncedBy: uid,
      sourceOrigin,
      studentsCount,
      attendanceLogsCount,
      schedulesCount,
      sikaduAccountsCount,
      teacherNotesCount,
      hasLogo,
    };
  }

  // 8. Summary metadata
  ops.push({
    type: 'set',
    ref: getConfigDocRef('sync_meta', scope),
    label: describeScopedPath('config/sync_meta', scope),
    data: {
      lastSyncedAt: serverTimestamp(),
      lastSyncedBy: uid,
      sourceOrigin,
      studentsCount,
      attendanceLogsCount,
      schedulesCount,
      sikaduAccountsCount,
      teacherNotesCount,
      hasLogo,
    },
  });

  await commitOperationsInChunks(ops, onProgress);

  cache.warmed = true;
  cache.owners = nextOwners;
  cache.hashes = nextHashes;
  cache.logoHash = logoHash;
  cache.settingsHash = settingsHash;

  return {
    lastSyncedAtIso: nowIso,
    lastSyncedAtMs: Date.now(),
    lastSyncedBy: uid,
    sourceOrigin,
    studentsCount,
    attendanceLogsCount,
    schedulesCount,
    sikaduAccountsCount,
    teacherNotesCount,
    hasLogo,
  };
}

/**
 * Pull non-secret master data from Firestore using bounded one-time reads.
 * Returns a MasterImportPayload ready to be applied to the local/current server.
 */
export async function pullMasterSnapshotFromFirestore(
  onProgress?: (text: string) => void,
  scope: CloudWorkspaceScope = { mode: 'shared' },
): Promise<CloudPullResult> {
  requireVerifiedUid();
  onProgress?.('Membaca data dari Cloud Firestore...');

  let logoSnap;
  let settingsSnap;
  let metaSnap;
  let studentsSnap;
  let schedulesSnap;
  let attendanceSnap;
  let accountsSnap;
  let notesSnap;

  try {
    [
      logoSnap,
      settingsSnap,
      metaSnap,
      studentsSnap,
      schedulesSnap,
      attendanceSnap,
      accountsSnap,
      notesSnap,
    ] = await Promise.all([
      getDoc(getConfigDocRef('logo', scope)),
      getDoc(getConfigDocRef('settings', scope)),
      getDoc(getConfigDocRef('sync_meta', scope)),
      getDocs(query(getScopedCollectionRef('students', scope), limit(2000))),
      getDocs(query(getScopedCollectionRef('schedules', scope), limit(14))),
      getDocs(query(getScopedCollectionRef('attendance_logs', scope), limit(5000))),
      getDocs(query(getScopedCollectionRef('sikadu_accounts', scope), limit(2000))),
      getDocs(query(getScopedCollectionRef('teacher_notes', scope), limit(5000))),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, describeScopedPath('config', scope));
  }

  const students = studentsSnap.docs
    .map((d) => {
      const data = d.data() as DocumentData;
      return {
        nisn: clampStr(data.nisn, MAX_LEN.nisn),
        name: clampStr(data.name, MAX_LEN.name),
        className: clampStr(data.className, MAX_LEN.className),
        phone: clampStr(data.phone, MAX_LEN.phone),
        barcode: clampStr(data.barcode, MAX_LEN.barcode),
      };
    })
    .filter((s) => s.nisn && s.name);

  const schedules = schedulesSnap.docs
    .map((d) => {
      const data = d.data() as DocumentData;
      return {
        dayOfWeek: Math.trunc(Number(data.dayOfWeek)),
        day: clampStr(data.day, MAX_LEN.day),
        masuk: clampStr(data.masuk, MAX_LEN.time),
        pulang: clampStr(data.pulang, MAX_LEN.time),
      };
    })
    .filter(
      (sc) =>
        Number.isInteger(sc.dayOfWeek) &&
        sc.dayOfWeek >= 1 &&
        sc.dayOfWeek <= 6 &&
        sc.masuk &&
        sc.pulang,
    )
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek);

  const attendanceLogs = attendanceSnap.docs
    .map((d) => {
      const data = d.data() as DocumentData;
      return {
        attendanceDate: clampStr(data.attendanceDate, 10),
        nisn: clampStr(data.nisn, MAX_LEN.nisn),
        studentName: clampStr(data.studentName, MAX_LEN.name),
        className: clampStr(data.className, MAX_LEN.className),
        jamMasuk: clampStr(data.jamMasuk || '-', MAX_LEN.jam),
        statusMasuk: clampStr(data.statusMasuk || 'HADIR MASUK', MAX_LEN.status),
        jamPulang: clampStr(data.jamPulang || '-', MAX_LEN.jam),
        statusPulang: clampStr(data.statusPulang || 'BELUM PULANG', MAX_LEN.status),
        metode: clampStr(data.metode || 'Cloud Sync', MAX_LEN.metode),
        statusWa: clampStr(data.statusWa || '-', MAX_LEN.statusWa),
        keterangan: clampStr(data.keterangan, MAX_LEN.keterangan),
      };
    })
    .filter((l) => isIsoDate(l.attendanceDate) && l.nisn);

  const sikaduAccounts = accountsSnap.docs
    .map((d) => {
      const data = d.data() as DocumentData;
      if (!isValidRole(data.role)) return null;
      const username = clampStr(data.username, MAX_LEN.username);
      const name = clampStr(data.name, MAX_LEN.name);
      if (!username || !name) return null;
      return {
        role: data.role,
        username,
        name,
        className: clampStr(data.className, MAX_LEN.className),
        subject: clampStr(data.subject, MAX_LEN.subject),
      };
    })
    .filter((a): a is NonNullable<typeof a> => a !== null);

  const teacherNotes = notesSnap.docs
    .map((d) => {
      const data = d.data() as DocumentData;
      return {
        noteDate: clampStr(data.noteDate, 10),
        subject: clampStr(data.subject || 'Umum', MAX_LEN.subject),
        className: clampStr(data.className, MAX_LEN.className),
        nisn: clampStr(data.nisn, MAX_LEN.nisn),
        teacherNip: clampStr(data.teacherNip, MAX_LEN.teacherNip),
        noteText: clampStr(data.noteText, MAX_LEN.noteText),
      };
    })
    .filter((n) => isIsoDate(n.noteDate) && n.nisn && n.noteText);

  const settingsData = settingsSnap.exists() ? (settingsSnap.data() as DocumentData) : null;
  const logoData = logoSnap.exists() ? (logoSnap.data() as DocumentData) : null;
  const cleanLogo = logoData ? sanitizeLogoDataUrl(logoData.dataUrl) : '';
  const hasLogo = Boolean(logoData?.hasLogo && cleanLogo);

  const principalName = settingsData
    ? clampStr(settingsData.principalName, MAX_LEN.principalName)
    : '';
  const principalNip = settingsData
    ? clampStr(settingsData.principalNip, MAX_LEN.principalNip)
    : '';

  const settings: MasterImportPayload['settings'] | undefined =
    principalName || principalNip || hasLogo
      ? {
          principalName: principalName || undefined,
          principalNip: principalNip || undefined,
          schoolLogoData: hasLogo ? cleanLogo : undefined,
        }
      : undefined;

  const cache = getOrCreateScopeCache(scope);
  cache.owners = {
    students: new Map(),
    schedules: new Map(),
    attendance_logs: new Map(),
    sikadu_accounts: new Map(),
    teacher_notes: new Map(),
  };
  cache.hashes = {
    students: new Map(),
    schedules: new Map(),
    attendance_logs: new Map(),
    sikadu_accounts: new Map(),
    teacher_notes: new Map(),
  };

  for (const d of studentsSnap.docs) {
    const data = d.data() as DocumentData;
    if (typeof data.ownerUid === 'string' && data.ownerUid) {
      cache.owners.students.set(d.id, data.ownerUid);
    }
    const fields = {
      nisn: clampStr(data.nisn, MAX_LEN.nisn),
      name: clampStr(data.name, MAX_LEN.name),
      className: clampStr(data.className, MAX_LEN.className),
      phone: clampStr(data.phone, MAX_LEN.phone),
      barcode: clampStr(data.barcode, MAX_LEN.barcode),
    };
    cache.hashes.students.set(d.id, hashFields(fields));
  }
  for (const d of schedulesSnap.docs) {
    const data = d.data() as DocumentData;
    if (typeof data.ownerUid === 'string' && data.ownerUid) {
      cache.owners.schedules.set(d.id, data.ownerUid);
    }
    const fields = {
      dayOfWeek: Math.trunc(Number(data.dayOfWeek)),
      day: clampStr(data.day, MAX_LEN.day),
      masuk: clampStr(data.masuk, MAX_LEN.time),
      pulang: clampStr(data.pulang, MAX_LEN.time),
    };
    cache.hashes.schedules.set(d.id, hashFields(fields));
  }
  for (const d of attendanceSnap.docs) {
    const data = d.data() as DocumentData;
    if (typeof data.ownerUid === 'string' && data.ownerUid) {
      cache.owners.attendance_logs.set(d.id, data.ownerUid);
    }
    const fields = {
      attendanceDate: clampStr(data.attendanceDate, 10),
      nisn: clampStr(data.nisn, MAX_LEN.nisn),
      studentName: clampStr(data.studentName, MAX_LEN.name),
      className: clampStr(data.className, MAX_LEN.className),
      jamMasuk: clampStr(data.jamMasuk || '-', MAX_LEN.jam),
      statusMasuk: clampStr(data.statusMasuk || 'HADIR MASUK', MAX_LEN.status),
      jamPulang: clampStr(data.jamPulang || '-', MAX_LEN.jam),
      statusPulang: clampStr(data.statusPulang || 'BELUM PULANG', MAX_LEN.status),
      metode: clampStr(data.metode || 'Scan', MAX_LEN.metode),
      statusWa: clampStr(data.statusWa || '-', MAX_LEN.statusWa),
      keterangan: clampStr(data.keterangan, MAX_LEN.keterangan),
    };
    cache.hashes.attendance_logs.set(d.id, hashFields(fields));
  }
  for (const d of accountsSnap.docs) {
    const data = d.data() as DocumentData;
    if (typeof data.ownerUid === 'string' && data.ownerUid) {
      cache.owners.sikadu_accounts.set(d.id, data.ownerUid);
    }
    const fields = {
      role: data.role,
      username: clampStr(data.username, MAX_LEN.username),
      name: clampStr(data.name, MAX_LEN.name),
      className: clampStr(data.className, MAX_LEN.className),
      subject: clampStr(data.subject, MAX_LEN.subject),
      hasPassword: Boolean(data.hasPassword),
    };
    cache.hashes.sikadu_accounts.set(d.id, hashFields(fields));
  }
  for (const d of notesSnap.docs) {
    const data = d.data() as DocumentData;
    if (typeof data.ownerUid === 'string' && data.ownerUid) {
      cache.owners.teacher_notes.set(d.id, data.ownerUid);
    }
    const fields = {
      noteDate: clampStr(data.noteDate, 10),
      subject: clampStr(data.subject || 'Umum', MAX_LEN.subject),
      className: clampStr(data.className, MAX_LEN.className),
      nisn: clampStr(data.nisn, MAX_LEN.nisn),
      studentName: clampStr(data.studentName, MAX_LEN.name),
      teacherNip: clampStr(data.teacherNip, MAX_LEN.teacherNip),
      teacherName: clampStr(data.teacherName, MAX_LEN.name),
      noteText: clampStr(data.noteText, MAX_LEN.noteText),
    };
    cache.hashes.teacher_notes.set(d.id, hashFields(fields));
  }
  cache.logoHash = hashFields({ dataUrl: cleanLogo, hasLogo });
  cache.settingsHash = hashFields({ principalName, principalNip });
  cache.warmed = true;

  let syncMeta: CloudSyncMeta | null = null;
  if (metaSnap.exists()) {
    syncMeta = parseSyncMetaData(metaSnap.data() as DocumentData);
  }

  return {
    payload: {
      students: students.length > 0 ? students : undefined,
      schedules: schedules.length > 0 ? schedules : undefined,
      attendanceLogs: attendanceLogs.length > 0 ? attendanceLogs : undefined,
      sikaduAccounts: sikaduAccounts.length > 0 ? sikaduAccounts : undefined,
      teacherNotes: teacherNotes.length > 0 ? teacherNotes : undefined,
      settings,
    },
    counts: {
      students: students.length,
      schedules: schedules.length,
      attendanceLogs: attendanceLogs.length,
      sikaduAccounts: sikaduAccounts.length,
      teacherNotes: teacherNotes.length,
      hasSettings: Boolean(principalName || principalNip),
      hasLogo,
    },
    syncMeta,
  };
}
