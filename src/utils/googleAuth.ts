import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { auth } from '../firebase.ts';

export const GOOGLE_SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

function buildSheetsProvider(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_SHEETS_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {
    prompt: 'select_account',
  };
  const cleanHint = loginHint?.trim().toLowerCase();
  if (cleanHint && cleanHint.includes('@')) {
    params.login_hint = cleanHint;
  }
  provider.setCustomParameters(params);
  return provider;
}

export const GOOGLE_SHEETS_AUTH_EVENT = 'sikadu_google_sheets_auth_changed';

let isSigningIn = false;
// Keep Google access token strictly in memory (never in localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

function emitAuthChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GOOGLE_SHEETS_AUTH_EVENT));
  }
}

export function initGoogleAuth(
  onAuthSuccess?: (user: User, accessToken: string) => void,
  onAuthSignedOut?: (firebaseUser?: User | null) => void,
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthSignedOut?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthSignedOut?.(null);
    }
  });
}

export async function signInWithGoogleSheets(loginHint?: string): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, buildSheetsProvider(loginHint));
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Gagal mendapatkan akses Google Sheets dari sesi login. Pastikan Anda mencentang izin Google Sheets lalu coba kembali.',
      );
    }
    cachedAccessToken = credential.accessToken;
    emitAuthChanged();
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearGoogleAccessToken(): void {
  cachedAccessToken = null;
  emitAuthChanged();
}

export async function signOutGoogleSheets(): Promise<void> {
  cachedAccessToken = null;
  emitAuthChanged();
  await auth.signOut();
}
