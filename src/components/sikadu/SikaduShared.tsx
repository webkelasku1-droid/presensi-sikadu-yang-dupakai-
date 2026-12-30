import type { SikaduAttendanceCode } from '../../types.ts';

export function getTodayIsoJakarta(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

export function StatusCodeBadge({ code }: { code: SikaduAttendanceCode | string }) {
  const c = (code || '').toUpperCase();
  if (c === 'H') {
    return (
      <span className="inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded-md text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
        H
      </span>
    );
  }
  if (c === 'I') {
    return (
      <span className="inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded-md text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
        I
      </span>
    );
  }
  if (c === 'S') {
    return (
      <span className="inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded-md text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
        S
      </span>
    );
  }
  if (c === 'A') {
    return (
      <span className="inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded-md text-xs font-bold bg-rose-100 text-rose-800 border border-rose-200">
        A
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded-md text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
      {c || '-'}
    </span>
  );
}

export function SikaduLogo({
  schoolLogo,
  size = 'md',
}: {
  schoolLogo: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const cls =
    size === 'lg' ? 'w-16 h-16' : size === 'sm' ? 'w-8 h-8' : 'w-11 h-11';
  if (schoolLogo) {
    return (
      <img
        src={schoolLogo}
        alt="Logo SMP Negeri 1 Ngawen"
        referrerPolicy="no-referrer"
        className={`${cls} object-contain shrink-0`}
      />
    );
  }
  return (
    <div
      className={`${cls} rounded-xl bg-blue-600 text-white font-extrabold flex items-center justify-center shrink-0 text-xs tracking-tight shadow-sm`}
    >
      SPN1
    </div>
  );
}

export function parseCsvRows(text: string): string[][] {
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
