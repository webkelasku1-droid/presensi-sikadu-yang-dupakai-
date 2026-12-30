import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, getFriendlyFirestoreError } from '../firebase.ts';
import type { MasterDataExportPayload } from '../types.ts';
import {
  api,
  subscribeLocalDataMutation,
  UnauthorizedError,
} from './api.ts';
import {
  clearCloudSyncCache,
  pullMasterSnapshotFromFirestore,
  pushMasterSnapshotToFirestore,
  resolveCloudAccessProfile,
  subscribeCloudSyncMeta,
  type CloudAccessProfile,
  type CloudSyncMeta,
} from './firestoreSync.ts';

export const AUTO_CLOUD_SYNC_STORAGE_KEY = 'admin_utama_auto_cloud_sync_enabled';
export const AUTO_CLOUD_SYNC_EVENT = 'presensi:cloud-data-synced';

const PUSH_DEBOUNCE_MS = 4000;
const PUSH_MIN_COOLDOWN_MS = 4000;
const SELF_ECHO_WINDOW_MS = 20000;

export type AutoCloudSyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'error'
  | 'paused'
  | 'signed-out';

export interface AutoCloudSyncStatus {
  state: AutoCloudSyncState;
  text: string;
  lastSyncIso: string | null;
  scopeMode: 'shared' | 'personal' | null;
  email: string;
}

export function loadAutoCloudSyncEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_CLOUD_SYNC_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function saveAutoCloudSyncEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_CLOUD_SYNC_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

interface LocalPushEchoGuard {
  atMs: number;
  origin: string;
  signature: string;
}

const lastLocalPushByScope = new Map<string, LocalPushEchoGuard>();
const lastHandledMetaTsByScope = new Map<string, number>();

function getScopeKey(scope: { mode: 'shared' } | { mode: 'personal'; uid: string }): string {
  return scope.mode === 'personal' ? `personal:${scope.uid}` : 'shared';
}

function buildMetaSignature(meta: CloudSyncMeta): string {
  return [
    meta.studentsCount,
    meta.attendanceLogsCount,
    meta.schedulesCount,
    meta.sikaduAccountsCount,
    meta.teacherNotesCount,
    meta.hasLogo ? 1 : 0,
  ].join(':');
}

/**
 * Record a manual push so the active tab does not immediately re-pull its own echo.
 */
export function markLocalCloudPushHandled(
  scope: { mode: 'shared' } | { mode: 'personal'; uid: string },
  meta: CloudSyncMeta,
): void {
  const key = getScopeKey(scope);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  lastLocalPushByScope.set(key, {
    atMs: Date.now(),
    origin,
    signature: buildMetaSignature(meta),
  });
  const prevTs = lastHandledMetaTsByScope.get(key) ?? 0;
  if (meta.lastSyncedAtMs > prevTs) {
    lastHandledMetaTsByScope.set(key, meta.lastSyncedAtMs);
  }
}

function countUserRecords(snapshot: {
  students?: unknown[];
  attendanceLogs?: unknown[];
  sikaduAccounts?: unknown[];
  teacherNotes?: unknown[];
}): number {
  return (
    (snapshot.students?.length ?? 0) +
    (snapshot.attendanceLogs?.length ?? 0) +
    (snapshot.sikaduAccounts?.length ?? 0) +
    (snapshot.teacherNotes?.length ?? 0)
  );
}

function countMetaUserRecords(meta: CloudSyncMeta): number {
  return (
    meta.studentsCount +
    meta.attendanceLogsCount +
    meta.sikaduAccountsCount +
    meta.teacherNotesCount
  );
}

function isLocalDataChangeWorthEmitting(summary: {
  studentsAdded: number;
  studentsUpdated: number;
  schedulesUpdated: number;
  attendanceAdded: number;
  attendanceUpdated: number;
  accountsAdded: number;
  accountsUpdated: number;
  notesAdded: number;
  settingsUpdated: boolean;
  logoUpdated: boolean;
}): boolean {
  return (
    summary.studentsAdded > 0 ||
    summary.studentsUpdated > 0 ||
    summary.schedulesUpdated > 0 ||
    summary.attendanceAdded > 0 ||
    summary.attendanceUpdated > 0 ||
    summary.accountsAdded > 0 ||
    summary.accountsUpdated > 0 ||
    summary.notesAdded > 0 ||
    summary.settingsUpdated ||
    summary.logoUpdated
  );
}

export interface UseAutoCloudSyncOptions {
  token: string;
  enabled: boolean;
  onUnauthorized: () => void;
  onLogoChange?: (logoData: string | null) => void;
  onRemoteApplied?: (meta: CloudSyncMeta) => void;
}

export function useAutoCloudSync({
  token,
  enabled,
  onUnauthorized,
  onLogoChange,
  onRemoteApplied,
}: UseAutoCloudSyncOptions): AutoCloudSyncStatus {
  const [accessProfile, setAccessProfile] = useState<CloudAccessProfile | null>(null);
  const [status, setStatus] = useState<AutoCloudSyncStatus>({
    state: 'signed-out',
    text: 'Masuk akun Google untuk mengaktifkan sinkronisasi otomatis dua arah.',
    lastSyncIso: null,
    scopeMode: null,
    email: '',
  });

  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  const onLogoChangeRef = useRef(onLogoChange);
  onLogoChangeRef.current = onLogoChange;
  const onRemoteAppliedRef = useRef(onRemoteApplied);
  onRemoteAppliedRef.current = onRemoteApplied;

  const isApplyingRemoteRef = useRef(false);
  const isPushingRef = useRef(false);
  const isPullingRef = useRef(false);
  const pendingPushRef = useRef(false);
  const pushTimerRef = useRef<number | null>(null);
  const lastPushCompletedAtRef = useRef(0);
  const knownCloudUserCountRef = useRef(0);
  const pendingRemoteMetaRef = useRef<CloudSyncMeta | null>(null);

  const clearPushTimer = useCallback(() => {
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
  }, []);

  // Track Firebase Auth session and resolve workspace scope
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      if (!user) {
        clearCloudSyncCache();
        lastHandledMetaTsByScope.clear();
        lastLocalPushByScope.clear();
        knownCloudUserCountRef.current = 0;
        pendingRemoteMetaRef.current = null;
        setAccessProfile(null);
        setStatus({
          state: 'signed-out',
          text: 'Masuk akun Google di panel Cloud Firestore agar sinkronisasi otomatis aktif.',
          lastSyncIso: null,
          scopeMode: null,
          email: '',
        });
        return;
      }

      void resolveCloudAccessProfile()
        .then((profile) => {
          if (!active) return;
          if (!profile) {
            setAccessProfile(null);
            setStatus({
              state: 'signed-out',
              text: 'Email akun Google belum terverifikasi.',
              lastSyncIso: null,
              scopeMode: null,
              email: user.email ?? '',
            });
            return;
          }
          setAccessProfile(profile);
        })
        .catch(() => {
          if (!active) return;
          setAccessProfile(null);
          setStatus({
            state: 'error',
            text: 'Gagal memeriksa profil akses Cloud Firestore.',
            lastSyncIso: null,
            scopeMode: null,
            email: user.email ?? '',
          });
        });
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Update paused status when disabled while signed in
  useEffect(() => {
    if (!accessProfile) return;
    if (!enabled) {
      clearPushTimer();
      pendingPushRef.current = false;
      setStatus((prev) => ({
        state: 'paused',
        text: 'Sinkronisasi otomatis dijeda. Gunakan tombol manual di bawah untuk sinkronisasi.',
        lastSyncIso: prev.lastSyncIso,
        scopeMode: accessProfile.scope.mode,
        email: accessProfile.email,
      }));
    }
  }, [accessProfile, enabled, clearPushTimer]);

  // Real-time two-way sync loop (only active when signed in, authenticated, and enabled)
  useEffect(() => {
    if (!token || !enabled || !accessProfile) {
      clearPushTimer();
      return;
    }

    let active = true;
    const scope = accessProfile.scope;
    const scopeKey = getScopeKey(scope);
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

    const scopeLabel =
      scope.mode === 'personal' ? 'Cloud Pribadi' : 'Cloud Sekolah';

    setStatus((prev) => ({
      state: 'idle',
      text: `Terhubung otomatis ke ${scopeLabel}. Menunggu pembaruan data...`,
      lastSyncIso: prev.lastSyncIso,
      scopeMode: scope.mode,
      email: accessProfile.email,
    }));

    const pullAndApplyMeta = async (meta: CloudSyncMeta) => {
      if (!active) return;
      if (isPullingRef.current || isPushingRef.current) {
        pendingRemoteMetaRef.current = meta;
        return;
      }

      isPullingRef.current = true;
      setStatus((prev) => ({
        state: 'syncing',
        text: `Menerima pembaruan terbaru dari ${scopeLabel}...`,
        lastSyncIso: prev.lastSyncIso,
        scopeMode: scope.mode,
        email: accessProfile.email,
      }));

      try {
        const result = await pullMasterSnapshotFromFirestore(undefined, scope);
        if (!active) return;

        const hasPulledData =
          result.counts.students > 0 ||
          result.counts.schedules > 0 ||
          result.counts.attendanceLogs > 0 ||
          result.counts.sikaduAccounts > 0 ||
          result.counts.teacherNotes > 0 ||
          result.counts.hasSettings ||
          result.counts.hasLogo;

        knownCloudUserCountRef.current =
          result.counts.students +
          result.counts.attendanceLogs +
          result.counts.sikaduAccounts +
          result.counts.teacherNotes;

        const handledTs = Math.max(
          meta.lastSyncedAtMs,
          result.syncMeta?.lastSyncedAtMs ?? 0,
        );

        if (!hasPulledData) {
          lastHandledMetaTsByScope.set(scopeKey, Math.max(lastHandledMetaTsByScope.get(scopeKey) ?? 0, handledTs));
          setStatus((prev) => ({
            state: 'idle',
            text: `Sinkronisasi otomatis aktif (${scopeLabel}).`,
            lastSyncIso: prev.lastSyncIso,
            scopeMode: scope.mode,
            email: accessProfile.email,
          }));
          return;
        }

        isApplyingRemoteRef.current = true;
        let applyRes;
        try {
          applyRes = await api.importMasterData(token, {
            mode: 'merge',
            ...result.payload,
          });
        } finally {
          isApplyingRemoteRef.current = false;
        }

        if (!active) return;

        if (!applyRes.success) {
          setStatus((prev) => ({
            state: 'error',
            text: applyRes.message || 'Gagal menerapkan data otomatis dari Cloud.',
            lastSyncIso: prev.lastSyncIso,
            scopeMode: scope.mode,
            email: accessProfile.email,
          }));
          return;
        }

        lastHandledMetaTsByScope.set(
          scopeKey,
          Math.max(lastHandledMetaTsByScope.get(scopeKey) ?? 0, handledTs),
        );

        if (
          applyRes.summary.logoUpdated &&
          result.payload.settings?.schoolLogoData
        ) {
          onLogoChangeRef.current?.(result.payload.settings.schoolLogoData);
        }

        const nowIso = meta.lastSyncedAtIso ?? new Date().toISOString();
        const changed = isLocalDataChangeWorthEmitting(applyRes.summary);

        if (changed) {
          window.dispatchEvent(
            new CustomEvent(AUTO_CLOUD_SYNC_EVENT, { detail: applyRes.summary }),
          );
          onRemoteAppliedRef.current?.(meta);
        }

        setStatus({
          state: 'synced',
          text: changed
            ? `Data dari URL lain berhasil digabungkan otomatis (${scopeLabel}).`
            : `Data sudah sama dengan ${scopeLabel}.`,
          lastSyncIso: nowIso,
          scopeMode: scope.mode,
          email: accessProfile.email,
        });
      } catch (err) {
        if (!active) return;
        if (err instanceof UnauthorizedError) {
          onUnauthorizedRef.current();
          return;
        }
        setStatus((prev) => ({
          state: 'error',
          text: getFriendlyFirestoreError(err),
          lastSyncIso: prev.lastSyncIso,
          scopeMode: scope.mode,
          email: accessProfile.email,
        }));
      } finally {
        isPullingRef.current = false;
        const queuedMeta = pendingRemoteMetaRef.current;
        pendingRemoteMetaRef.current = null;
        if (active && queuedMeta) {
          const prevHandled = lastHandledMetaTsByScope.get(scopeKey) ?? 0;
          if (queuedMeta.lastSyncedAtMs > prevHandled) {
            void pullAndApplyMeta(queuedMeta);
          }
        } else if (active && pendingPushRef.current) {
          pendingPushRef.current = false;
          schedulePush();
        }
      }
    };

    const runIncrementalPush = async () => {
      if (!active) return;
      if (isPushingRef.current || isPullingRef.current || isApplyingRemoteRef.current) {
        pendingPushRef.current = true;
        return;
      }

      isPushingRef.current = true;
      setStatus((prev) => ({
        state: 'syncing',
        text: `Mengirim perubahan ke ${scopeLabel}...`,
        lastSyncIso: prev.lastSyncIso,
        scopeMode: scope.mode,
        email: accessProfile.email,
      }));

      try {
        const res = await api.exportMasterData(token);
        if (!active) return;
        if (!res.success) {
          setStatus((prev) => ({
            state: 'error',
            text: res.message || 'Gagal mengambil data lokal untuk sinkronisasi otomatis.',
            lastSyncIso: prev.lastSyncIso,
            scopeMode: scope.mode,
            email: accessProfile.email,
          }));
          return;
        }

        const snapshot: MasterDataExportPayload = {
          exportedAt: res.exportedAt,
          appName: res.appName,
          counts: res.counts,
          students: res.students || [],
          schedules: res.schedules || [],
          attendanceLogs: res.attendanceLogs || [],
          sikaduAccounts: res.sikaduAccounts || [],
          userSummaries: res.userSummaries || [],
          teacherNotes: res.teacherNotes || [],
          settings: res.settings,
        };

        const localUserCount = countUserRecords(snapshot);
        const hasSettingsContent = Boolean(
          snapshot.settings?.schoolLogoData ||
            snapshot.settings?.principalName ||
            snapshot.settings?.principalNip,
        );

        // Never auto-push an empty snapshot (with only default schedules) over Cloud
        if (
          localUserCount === 0 &&
          (knownCloudUserCountRef.current > 0 || !hasSettingsContent)
        ) {
          setStatus((prev) => ({
            state: 'idle',
            text: `Menunggu data lokal sebelum mengirim ke ${scopeLabel}.`,
            lastSyncIso: prev.lastSyncIso,
            scopeMode: scope.mode,
            email: accessProfile.email,
          }));
          return;
        }

        const meta = await pushMasterSnapshotToFirestore(snapshot, {
          onlyChanged: true,
          scope,
        });
        if (!active) return;

        knownCloudUserCountRef.current = Math.max(
          knownCloudUserCountRef.current,
          countMetaUserRecords(meta),
        );
        markLocalCloudPushHandled(scope, meta);
        lastPushCompletedAtRef.current = Date.now();

        setStatus({
          state: 'synced',
          text: `Perubahan tersinkronisasi otomatis ke ${scopeLabel}.`,
          lastSyncIso: meta.lastSyncedAtIso ?? new Date().toISOString(),
          scopeMode: scope.mode,
          email: accessProfile.email,
        });
      } catch (err) {
        if (!active) return;
        if (err instanceof UnauthorizedError) {
          onUnauthorizedRef.current();
          return;
        }
        setStatus((prev) => ({
          state: 'error',
          text: getFriendlyFirestoreError(err),
          lastSyncIso: prev.lastSyncIso,
          scopeMode: scope.mode,
          email: accessProfile.email,
        }));
      } finally {
        isPushingRef.current = false;
        const queuedMeta = pendingRemoteMetaRef.current;
        pendingRemoteMetaRef.current = null;
        if (active && queuedMeta) {
          const prevHandled = lastHandledMetaTsByScope.get(scopeKey) ?? 0;
          if (queuedMeta.lastSyncedAtMs > prevHandled) {
            void pullAndApplyMeta(queuedMeta);
          }
        } else if (active && pendingPushRef.current) {
          pendingPushRef.current = false;
          schedulePush();
        }
      }
    };

    const schedulePush = () => {
      if (!active || isApplyingRemoteRef.current) return;
      clearPushTimer();
      const elapsed = Date.now() - lastPushCompletedAtRef.current;
      const delay = Math.max(
        PUSH_DEBOUNCE_MS,
        elapsed < PUSH_MIN_COOLDOWN_MS ? PUSH_MIN_COOLDOWN_MS - elapsed : 0,
      );
      pushTimerRef.current = window.setTimeout(() => {
        pushTimerRef.current = null;
        void runIncrementalPush();
      }, delay);
    };

    // 1. Single-document real-time listener on `sync_meta`
    const unsubMeta = subscribeCloudSyncMeta(
      scope,
      (meta) => {
        if (!active) return;
        knownCloudUserCountRef.current = Math.max(
          knownCloudUserCountRef.current,
          countMetaUserRecords(meta),
        );

        const prevHandledTs = lastHandledMetaTsByScope.get(scopeKey) ?? 0;
        const guard = lastLocalPushByScope.get(scopeKey);
        const isSelfEcho =
          guard !== undefined &&
          Date.now() - guard.atMs < SELF_ECHO_WINDOW_MS &&
          meta.sourceOrigin === guard.origin &&
          meta.sourceOrigin === currentOrigin &&
          buildMetaSignature(meta) === guard.signature;

        if (isSelfEcho) {
          if (meta.lastSyncedAtMs > prevHandledTs) {
            lastHandledMetaTsByScope.set(scopeKey, meta.lastSyncedAtMs);
          }
          return;
        }

        if (meta.lastSyncedAtMs > 0 && meta.lastSyncedAtMs <= prevHandledTs) {
          return;
        }

        void pullAndApplyMeta(meta);
      },
      (err) => {
        if (!active) return;
        setStatus((prev) => ({
          state: 'error',
          text: getFriendlyFirestoreError(err),
          lastSyncIso: prev.lastSyncIso,
          scopeMode: scope.mode,
          email: accessProfile.email,
        }));
      },
    );

    // 2. Debounced listener for local write mutations (POST/PUT/PATCH/DELETE)
    const unsubMutations = subscribeLocalDataMutation(() => {
      if (!active || isApplyingRemoteRef.current) return;
      schedulePush();
    });

    return () => {
      active = false;
      clearPushTimer();
      unsubMeta();
      unsubMutations();
    };
  }, [token, enabled, accessProfile, clearPushTimer]);

  return status;
}
