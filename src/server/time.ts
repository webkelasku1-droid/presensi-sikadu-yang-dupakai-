const JAKARTA_TZ = 'Asia/Jakarta';

export interface JakartaNow {
  isoDate: string;
  displayDate: string;
  timeStr: string;
  dayOfWeek: number;
}

export function getJakartaNow(): JakartaNow {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: JAKARTA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'short',
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }

  const hour = map.hour === '24' ? '00' : map.hour;
  const isoDate = `${map.year}-${map.month}-${map.day}`;
  const displayDate = `${map.day}/${map.month}/${map.year}`;
  const timeStr = `${hour}:${map.minute}:${map.second}`;

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  return {
    isoDate,
    displayDate,
    timeStr,
    dayOfWeek: weekdayMap[map.weekday] ?? 1,
  };
}

export function normalizeTimeHHmm(val: string | null | undefined, fallback = '07:00'): string {
  const raw = (val ?? '').toString().trim();
  const match = raw.match(/^(\d{1,2}):(\d{1,2})/);
  if (!match) return fallback;
  const h = Math.min(23, Math.max(0, Number.parseInt(match[1], 10)));
  const m = Math.min(59, Math.max(0, Number.parseInt(match[2], 10)));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function normalizeTimeHHmmss(val: string | null | undefined): string {
  const raw = (val ?? '').toString().trim();
  const match = raw.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
  if (!match) return '';
  const h = Math.min(23, Math.max(0, Number.parseInt(match[1], 10)));
  const m = Math.min(59, Math.max(0, Number.parseInt(match[2], 10)));
  const s = match[3] ? Math.min(59, Math.max(0, Number.parseInt(match[3], 10))) : 0;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function timeToSeconds(hhmmss: string): number {
  const normalized = normalizeTimeHHmmss(hhmmss);
  if (!normalized) return -1;
  const [h, m, s] = normalized.split(':').map((n) => Number.parseInt(n, 10));
  return h * 3600 + m * 60 + s;
}

export function normalizeDateIso(input?: string | null): string {
  const trimmed = (input ?? '').toString().trim().replace(/^'+/, '');
  if (!trimmed) {
    return getJakartaNow().isoDate;
  }

  const formatIfValid = (yStr: string, mStr: string, dStr: string): string | null => {
    const y = Number.parseInt(yStr, 10);
    const m = Number.parseInt(mStr, 10);
    const d = Number.parseInt(dStr, 10);
    if (!Number.isInteger(y) || y < 1900 || y > 2100) return null;
    if (!Number.isInteger(m) || m < 1 || m > 12) return null;
    if (!Number.isInteger(d) || d < 1 || d > 31) return null;
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (
      probe.getUTCFullYear() !== y ||
      probe.getUTCMonth() !== m - 1 ||
      probe.getUTCDate() !== d
    ) {
      return null;
    }
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };

  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const valid = formatIfValid(isoMatch[1], isoMatch[2], isoMatch[3]);
    if (valid) return valid;
  }

  const dmyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const valid = formatIfValid(dmyMatch[3], dmyMatch[2], dmyMatch[1]);
    if (valid) return valid;
  }

  return getJakartaNow().isoDate;
}

export function formatIsoToDisplayDate(isoDate: string): string {
  const match = (isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}
