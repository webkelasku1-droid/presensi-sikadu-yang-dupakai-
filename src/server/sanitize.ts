export function normalizeIdString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/^'+/, '').trim();
}

export function sanitizeText(val: unknown, maxLen = 200): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}

export function isValidLogoDataUrl(val: string): boolean {
  if (!val) return true;
  if (val.length > 520_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val);
}

export function maskSecret(secret: string): string {
  const clean = secret.trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, clean.length - 4))}${clean.slice(-4)}`;
}
