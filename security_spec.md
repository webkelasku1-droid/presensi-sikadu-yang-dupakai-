# Security Specification — SIKADU & Presensi Cloud Sync (Firestore)

## Phase 0: Data Invariants

1. **Default-Deny Catch-All**: Every path not explicitly matched is denied (`read, write: if false`).
2. **Verified Admin Gate (`isAdmin`)**: All operational reads/writes require `request.auth != null && request.auth.token.email_verified == true` AND either:
   - A bootstrapped owner email (`request.auth.token.email.lower() in ['webkelasku1@gmail.com', 'apra8255@gmail.com']`), OR
   - An explicit allowlist document at `/admins/$(request.auth.uid)` (never client-writable), OR
   - An allowlisted email document at `/allowed_emails/$(request.auth.token.email.lower())` managed by the owner.
3. **Public Logo Isolation**: Only single-document `get` on `/school_config/logo` is readable publicly so `/`, `/presensi`, `/admin`, and `/admin-utama` display the synced logo across every URL. `list` on `/school_config` is denied. All writes to `/school_config/logo` require `isAdmin()`.
4. **Zero Secrets in Firestore**: `passwordHash`, `password`, `adminPinHash`, `pin`, and `fonnteToken` are forbidden in every schema (`hasOnly(...)` blocks any extra keys).
5. **PII Isolation**: `/students/{studentId}` (parent phone numbers), `/attendance_logs/{logId}`, `/sikadu_accounts/{accountId}`, `/teacher_notes/{noteId}`, `/school_config/settings`, and `/school_config/sync_meta` strictly reject non-admin `get` and `list` requests — no blanket `isSignedIn()` reads.
6. **Path & Size Hardening**: Every document ID on single-doc operations matches `^[a-zA-Z0-9_\-]+$` with length `<= 128`. Every string field enforces `.size()` limits (`dataUrl <= 520000` for logo, `noteText <= 2000`, etc.).
7. **Temporal & Ownership Integrity**: Every `create` and `update` enforces `updatedAt == request.time` (or `lastSyncedAt == request.time`). On `create`, `ownerUid == request.auth.uid` (or `updatedBy == request.auth.uid`). On `update`, `ownerUid` is immutable (`incoming().ownerUid == existing().ownerUid`) and `affectedKeys().hasOnly(...)` strictly allowlists mutable fields.
8. **Admin Escalation Prevention**: `/admins/{uid}` allows `get` only when `request.auth.uid == uid`; `list`, `create`, `update`, and `delete` are unconditionally `false`.

## The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)

1. **Unverified Admin Email Spoof**: Auth `{ email: "webkelasku1@gmail.com", email_verified: false }` attempts `get` on `/students/123`.
2. **Non-Admin Student PII Read**: Verified user `{ email: "other@example.com", email_verified: true }` attempts `get` or `list` on `/students`.
3. **Self-Privilege Escalation**: Verified user attempts `create` on `/admins/{ownUid}` with `{ enabled: true }`.
4. **Shadow Field Injection (Password Leak)**: Admin attempts `create` on `/sikadu_accounts/Admin_admin` with extra key `passwordHash: "scrypt:..."`.
5. **Shadow Field Injection (Ghost Flag)**: Admin attempts `update` on `/school_config/logo` adding `isVerified: true`.
6. **Logo XSS / Non-Image Data URL**: Admin attempts `write` on `/school_config/logo` with `dataUrl: "data:text/html;base64,PHNjcmlwdD4="`.
7. **Oversized Logo / DoW Attack**: Admin attempts `write` on `/school_config/logo` with `dataUrl` length > 520,000 chars.
8. **ID Poisoning Attack**: Admin attempts `create` on `/students/bad..id$with/chars` or a 200-char ID.
9. **Spoofed Owner UID**: Admin attempts `create` on `/students/12345` with `ownerUid: "someone-else"`.
10. **Immutable Owner Tampering**: Admin attempts `update` on `/students/12345` changing `ownerUid`.
11. **Fake Client Timestamp**: Admin attempts `create` on `/teacher_notes/n1` with `updatedAt` set to a past client `Timestamp` instead of `request.time`.
12. **Type Poisoning on Whitelisted Key**: Admin attempts `update` on `/schedules/1` setting `dayOfWeek: "Senin"` (string instead of int `1..6`) or `invalidRole` in `/sikadu_accounts`.

## Note on Automated Rules Emulator Tests

All 12 payloads above are enforced directly inside `firestore.rules` via `isValidId()`, `isAdmin()`, `isValid[Entity]()`, `hasAll`/`hasOnly`, `affectedKeys().hasOnly(...)`, regex checks, and `request.time`. Local Firestore Emulator binaries are not pre-installed in this container environment; static verification is performed with `@firebase/eslint-plugin-security-rules` against `DRAFT_firestore.rules` and `firestore.rules` before deployment.
