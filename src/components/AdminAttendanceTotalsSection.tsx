import { useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  BarChart3,
  Download,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { AttendanceTotalRecord, AttendanceTotalSummary } from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';

interface AdminAttendanceTotalsSectionProps {
  token: string;
  logoUrl?: string | null;
  principalName?: string;
  principalNip?: string;
  onUnauthorized: () => void;
}

type PrintMode = 'MASSAL' | 'PER_KELAS';

interface ClassTotalsGroup {
  className: string;
  items: AttendanceTotalRecord[];
  totalStudents: number;
  totalHadir: number;
  totalTerlambat: number;
  totalSakit: number;
  totalIzin: number;
  totalAlfa: number;
  totalTidakAbsen: number;
  persenHadir: number;
}

function formatShortIndoDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildClassGroup(
  className: string,
  items: AttendanceTotalRecord[],
  activeDays: number,
): ClassTotalsGroup {
  const sorted = [...items].sort((a, b) =>
    a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }),
  );
  let totalHadir = 0;
  let totalTerlambat = 0;
  let totalSakit = 0;
  let totalIzin = 0;
  let totalAlfa = 0;
  let totalTidakAbsen = 0;

  for (const item of sorted) {
    totalHadir += item.hadir;
    totalTerlambat += item.terlambat;
    totalSakit += item.sakit;
    totalIzin += item.izin;
    totalAlfa += item.alfa;
    totalTidakAbsen += item.tidakAbsen;
  }

  const slots = sorted.length * activeDays;
  const persenHadir = slots > 0 ? Math.round((totalHadir / slots) * 1000) / 10 : 0;

  return {
    className,
    items: sorted,
    totalStudents: sorted.length,
    totalHadir,
    totalTerlambat,
    totalSakit,
    totalIzin,
    totalAlfa,
    totalTidakAbsen,
    persenHadir,
  };
}

function buildStandaloneTotalsHtml(params: {
  groups: ClassTotalsGroup[];
  overallSummary: AttendanceTotalSummary;
  printMode: PrintMode;
  includeSummarySheet: boolean;
  periodLabel: string;
  todayPrintDate: string;
  logoUrl?: string | null;
  principalName?: string;
  principalNip?: string;
}): string {
  const {
    groups,
    overallSummary,
    printMode,
    includeSummarySheet,
    periodLabel,
    todayPrintDate,
    logoUrl,
    principalName,
    principalNip,
  } = params;

  const safeLogoSrc = logoUrl && logoUrl.startsWith('data:image/') ? escapeHtml(logoUrl) : '';
  const logoHtml = safeLogoSrc
    ? `<img src="${safeLogoSrc}" alt="Logo Sekolah" class="logo" />`
    : `<div class="logo-box">LOGO</div>`;

  const trimmedPrincipalName = (principalName || '').trim();
  const trimmedPrincipalNip = (principalNip || '').trim();
  const principalSignatureHtml = `
        <div class="sig">
          <div>
            <div>Ngawen, ${escapeHtml(todayPrintDate)}</div>
            <div>Kepala Sekolah,</div>
            <div class="sig-space"></div>
            <div class="sig-line">${
              trimmedPrincipalName
                ? escapeHtml(trimmedPrincipalName)
                : '___________________________'
            }</div>
            ${
              trimmedPrincipalNip
                ? `<div class="sig-nip">NIP. ${escapeHtml(trimmedPrincipalNip)}</div>`
                : ''
            }
          </div>
        </div>`;

  const pages: string[] = [];

  if (printMode === 'MASSAL' && includeSummarySheet && groups.length > 0) {
    const rows = groups
      .map(
        (g, idx) => `
          <tr>
            <td class="center mono">${idx + 1}</td>
            <td class="bold">${escapeHtml(g.className === 'Tanpa Kelas' ? g.className : `Kelas ${g.className}`)}</td>
            <td class="center mono">${g.totalStudents}</td>
            <td class="center mono">${g.totalHadir}</td>
            <td class="center mono">${g.totalTerlambat}</td>
            <td class="center mono">${g.totalSakit}</td>
            <td class="center mono">${g.totalIzin}</td>
            <td class="center mono">${g.totalAlfa}</td>
            <td class="center mono">${g.totalTidakAbsen}</td>
            <td class="center mono bold">${g.persenHadir.toFixed(1)}%</td>
          </tr>`,
      )
      .join('');

    pages.push(`
      <section class="page">
        <header class="kop">
          ${logoHtml}
          <div class="kop-text">
            <div class="school">SMP NEGERI 1 NGAWEN</div>
            <h1>REKAP ABSENSI TOTAL KESELURUHAN</h1>
            <div class="sub">${escapeHtml(periodLabel)} &middot; Hari Aktif Tercatat: ${overallSummary.totalActiveDays} hari</div>
          </div>
        </header>
        <table>
          <thead>
            <tr>
              <th style="width:36px">No</th>
              <th class="left">Kelas</th>
              <th>Siswa</th>
              <th>Hadir</th>
              <th>Terlambat</th>
              <th>Sakit</th>
              <th>Izin</th>
              <th>Alfa</th>
              <th>Tdk Absen</th>
              <th>% Hadir</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
            <tr class="total-row">
              <td colspan="2" class="right">Total Keseluruhan</td>
              <td class="center mono">${overallSummary.totalStudents}</td>
              <td class="center mono">${overallSummary.totalHadir}</td>
              <td class="center mono">${overallSummary.totalTerlambat}</td>
              <td class="center mono">${overallSummary.totalSakit}</td>
              <td class="center mono">${overallSummary.totalIzin}</td>
              <td class="center mono">${overallSummary.totalAlfa}</td>
              <td class="center mono">${overallSummary.totalTidakAbsen}</td>
              <td class="center mono">${overallSummary.rataRataKehadiran.toFixed(1)}%</td>
            </tr>
          </tbody>
        </table>
        ${principalSignatureHtml}
      </section>
    `);
  }

  for (const g of groups) {
    const classTitle = g.className === 'Tanpa Kelas' ? g.className : `Kelas ${g.className}`;
    const studentRows =
      g.items.length === 0
        ? `<tr><td colspan="10" class="center muted">Tidak ada data siswa.</td></tr>`
        : g.items
            .map(
              (item, idx) => `
          <tr>
            <td class="center mono">${idx + 1}</td>
            <td class="mono">${escapeHtml(item.nisn)}</td>
            <td class="bold">${escapeHtml(item.name)}</td>
            <td class="center mono">${item.hadir}</td>
            <td class="center mono">${item.terlambat}</td>
            <td class="center mono">${item.sakit}</td>
            <td class="center mono">${item.izin}</td>
            <td class="center mono">${item.alfa}</td>
            <td class="center mono">${item.tidakAbsen}</td>
            <td class="center mono bold">${item.persenHadir.toFixed(1)}%</td>
          </tr>`,
            )
            .join('');

    pages.push(`
      <section class="page">
        <header class="kop">
          ${logoHtml}
          <div class="kop-text">
            <div class="school">SMP NEGERI 1 NGAWEN</div>
            <h1>REKAP TOTAL ABSENSI &mdash; ${escapeHtml(classTitle.toUpperCase())}</h1>
            <div class="sub">${escapeHtml(periodLabel)} &middot; Hari Aktif: ${overallSummary.totalActiveDays} hari</div>
          </div>
        </header>
        <table>
          <thead>
            <tr>
              <th style="width:34px">No</th>
              <th class="left" style="width:104px">NISN</th>
              <th class="left">Nama Siswa</th>
              <th>Hadir</th>
              <th>Terlambat</th>
              <th>Sakit</th>
              <th>Izin</th>
              <th>Alfa</th>
              <th>Tdk Absen</th>
              <th>% Hadir</th>
            </tr>
          </thead>
          <tbody>
            ${studentRows}
            <tr class="total-row">
              <td colspan="3" class="right">Total ${escapeHtml(classTitle)} (${g.totalStudents} siswa)</td>
              <td class="center mono">${g.totalHadir}</td>
              <td class="center mono">${g.totalTerlambat}</td>
              <td class="center mono">${g.totalSakit}</td>
              <td class="center mono">${g.totalIzin}</td>
              <td class="center mono">${g.totalAlfa}</td>
              <td class="center mono">${g.totalTidakAbsen}</td>
              <td class="center mono">${g.persenHadir.toFixed(1)}%</td>
            </tr>
          </tbody>
        </table>
        ${principalSignatureHtml}
      </section>
    `);
  }

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Rekap Total Presensi SMP Negeri 1 Ngawen</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #0f172a; background: #e2e8f0; }
    .toolbar { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 10px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; }
    .toolbar button { background: #10b981; color: #fff; border: 0; padding: 8px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; }
    .page { width: 210mm; min-height: 277mm; margin: 14px auto; background: #fff; padding: 12mm; box-shadow: 0 4px 16px rgba(15,23,42,.15); }
    .kop { display: flex; align-items: center; gap: 14px; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; }
    .logo { width: 56px; height: 56px; object-fit: contain; flex-shrink: 0; border: 0; }
    .logo-box { width: 56px; height: 56px; border: 0; display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 700; flex-shrink: 0; }
    .kop-text { flex: 1; text-align: center; padding-right: 56px; }
    .school { font-size: 12px; font-weight: 700; letter-spacing: .04em; }
    h1 { margin: 2px 0; font-size: 16px; font-weight: 800; }
    .sub { font-size: 11px; color: #334155; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #334155; padding: 5px 6px; }
    thead th { background: #e2e8f0; text-align: center; font-weight: 700; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    .left { text-align: left !important; }
    .center { text-align: center; }
    .right { text-align: right; }
    .mono { font-family: monospace; }
    .bold { font-weight: 700; }
    .muted { color: #64748b; padding: 14px; }
    .total-row td { background: #f1f5f9; font-weight: 700; }
    .sig { margin-top: 28px; display: flex; justify-content: flex-end; font-size: 12px; }
    .sig > div { width: 220px; }
    .sig-space { height: 58px; }
    .sig-line { font-weight: 700; text-decoration: underline; }
    .sig-nip { font-size: 11px; margin-top: 2px; }
    @media print {
      body { background: #fff; }
      .toolbar { display: none !important; }
      .page { width: 100%; min-height: auto; margin: 0; padding: 0; box-shadow: none; }
      .page:not(:last-child) { page-break-after: always; break-after: page; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span>Rekap Total Presensi SMP Negeri 1 Ngawen</span>
    <button onclick="window.print()">Cetak / Simpan PDF</button>
  </div>
  ${pages.join('\n')}
</body>
</html>`;
}

function TotalsReportPages({
  groups,
  overallSummary,
  printMode,
  includeSummarySheet,
  periodLabel,
  todayPrintDate,
  logoUrl,
  principalName,
  principalNip,
  previewStyled,
}: {
  groups: ClassTotalsGroup[];
  overallSummary: AttendanceTotalSummary;
  printMode: PrintMode;
  includeSummarySheet: boolean;
  periodLabel: string;
  todayPrintDate: string;
  logoUrl?: string | null;
  principalName?: string;
  principalNip?: string;
  previewStyled?: boolean;
}) {
  const pageClass = previewStyled
    ? 'bg-white text-slate-900 rounded-xl shadow-md border border-slate-200 p-5 sm:p-8'
    : 'attendance-print-page p-2';
  const trimmedPrincipalName = (principalName || '').trim();
  const trimmedPrincipalNip = (principalNip || '').trim();

  return (
    <div className={previewStyled ? 'space-y-6' : ''}>
      {printMode === 'MASSAL' && includeSummarySheet && groups.length > 0 && (
        <div className={pageClass}>
          <div className="flex items-center gap-4 border-b-2 border-slate-900 pb-3 mb-4">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Logo Sekolah"
                className="w-14 h-14 object-contain shrink-0"
              />
            ) : (
              <div className="w-14 h-14 flex items-center justify-center text-[10px] font-bold shrink-0">
                LOGO
              </div>
            )}
            <div className="flex-1 text-center pr-14">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                SMP Negeri 1 Ngawen
              </p>
              <h1 className="text-lg font-extrabold uppercase tracking-wide text-slate-950">
                Rekap Absensi Total Keseluruhan
              </h1>
              <p className="text-xs text-slate-700 mt-0.5">
                {periodLabel} · Hari Aktif Tercatat: {overallSummary.totalActiveDays} hari
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border border-slate-900">
              <thead>
                <tr className="bg-slate-200 text-slate-950">
                  <th className="border border-slate-800 px-2 py-2 text-center w-9">No</th>
                  <th className="border border-slate-800 px-2 py-2 text-left">Kelas</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Siswa</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Hadir</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Terlambat</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Sakit</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Izin</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Alfa</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Tdk Absen</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">% Hadir</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g, idx) => (
                  <tr key={g.className}>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {idx + 1}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 font-semibold">
                      {g.className === 'Tanpa Kelas' ? g.className : `Kelas ${g.className}`}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {g.totalStudents}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {g.totalHadir}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {g.totalTerlambat}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {g.totalSakit}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {g.totalIzin}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {g.totalAlfa}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {g.totalTidakAbsen}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono font-bold">
                      {g.persenHadir.toFixed(1)}%
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-100 font-bold text-slate-950">
                  <td colSpan={2} className="border border-slate-800 px-2 py-2 text-right">
                    Total Keseluruhan
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallSummary.totalStudents}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallSummary.totalHadir}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallSummary.totalTerlambat}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallSummary.totalSakit}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallSummary.totalIzin}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallSummary.totalAlfa}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallSummary.totalTidakAbsen}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallSummary.rataRataKehadiran.toFixed(1)}%
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="mt-10 flex justify-end">
            <div className="w-60 text-xs text-slate-900">
              <p>Ngawen, {todayPrintDate}</p>
              <p className="mt-0.5">Kepala Sekolah,</p>
              <div className="h-16" />
              <p className="font-bold underline">
                {trimmedPrincipalName || '___________________________'}
              </p>
              {trimmedPrincipalNip && (
                <p className="text-[11px] mt-0.5">NIP. {trimmedPrincipalNip}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {groups.map((g) => {
        const classTitle = g.className === 'Tanpa Kelas' ? g.className : `Kelas ${g.className}`;
        return (
          <div key={g.className} className={pageClass}>
            <div className="flex items-center gap-4 border-b-2 border-slate-900 pb-3 mb-3">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Logo Sekolah"
                  className="w-14 h-14 object-contain shrink-0"
                />
              ) : (
                <div className="w-14 h-14 flex items-center justify-center text-[10px] font-bold shrink-0">
                  LOGO
                </div>
              )}
              <div className="flex-1 text-center pr-14">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                  SMP Negeri 1 Ngawen
                </p>
                <h1 className="text-base font-extrabold uppercase tracking-wide text-slate-950">
                  Rekap Total Absensi — {classTitle}
                </h1>
                <p className="text-xs text-slate-700 mt-0.5">
                  {periodLabel} · Hari Aktif: {overallSummary.totalActiveDays} hari
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[11px] border border-slate-900">
                <thead>
                  <tr className="bg-slate-200 text-slate-950">
                    <th className="border border-slate-800 px-2 py-1.5 text-center w-9">No</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-left w-28">NISN</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-left">Nama Siswa</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-center">Hadir</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-center">Terlambat</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-center">Sakit</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-center">Izin</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-center">Alfa</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-center">Tdk Absen</th>
                    <th className="border border-slate-800 px-2 py-1.5 text-center">% Hadir</th>
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((item, idx) => (
                    <tr key={item.nisn}>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 font-mono">{item.nisn}</td>
                      <td className="border border-slate-700 px-2 py-1 font-medium">
                        {item.name}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {item.hadir}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {item.terlambat}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {item.sakit}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {item.izin}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {item.alfa}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {item.tidakAbsen}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono font-bold">
                        {item.persenHadir.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-bold text-slate-950">
                    <td colSpan={3} className="border border-slate-800 px-2 py-1.5 text-right">
                      Total {classTitle} ({g.totalStudents} siswa)
                    </td>
                    <td className="border border-slate-800 px-2 py-1.5 text-center font-mono">
                      {g.totalHadir}
                    </td>
                    <td className="border border-slate-800 px-2 py-1.5 text-center font-mono">
                      {g.totalTerlambat}
                    </td>
                    <td className="border border-slate-800 px-2 py-1.5 text-center font-mono">
                      {g.totalSakit}
                    </td>
                    <td className="border border-slate-800 px-2 py-1.5 text-center font-mono">
                      {g.totalIzin}
                    </td>
                    <td className="border border-slate-800 px-2 py-1.5 text-center font-mono">
                      {g.totalAlfa}
                    </td>
                    <td className="border border-slate-800 px-2 py-1.5 text-center font-mono">
                      {g.totalTidakAbsen}
                    </td>
                    <td className="border border-slate-800 px-2 py-1.5 text-center font-mono">
                      {g.persenHadir.toFixed(1)}%
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="mt-8 flex justify-end">
              <div className="w-60 text-xs text-slate-900">
                <p>Ngawen, {todayPrintDate}</p>
                <p className="mt-0.5">Kepala Sekolah,</p>
                <div className="h-16" />
                <p className="font-bold underline">
                  {trimmedPrincipalName || '___________________________'}
                </p>
                {trimmedPrincipalNip && (
                  <p className="text-[11px] mt-0.5">NIP. {trimmedPrincipalNip}</p>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AdminAttendanceTotalsSection({
  token,
  logoUrl,
  principalName,
  principalNip,
  onUnauthorized,
}: AdminAttendanceTotalsSectionProps) {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [records, setRecords] = useState<AttendanceTotalRecord[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [minDate, setMinDate] = useState('');
  const [maxDate, setMaxDate] = useState('');
  const [summary, setSummary] = useState<AttendanceTotalSummary>({
    totalStudents: 0,
    totalActiveDays: 0,
    totalHadir: 0,
    totalTerlambat: 0,
    totalSakit: 0,
    totalIzin: 0,
    totalAlfa: 0,
    totalTidakAbsen: 0,
    rataRataKehadiran: 0,
  });

  const [classFilter, setClassFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printMode, setPrintMode] = useState<PrintMode>('MASSAL');
  const [printTargetClass, setPrintTargetClass] = useState('');
  const [printIncludeSummarySheet, setPrintIncludeSummarySheet] = useState(true);

  const fetchTotals = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.getAttendanceTotals(token, startDate || undefined, endDate || undefined);
      if (res.success) {
        setRecords(res.records || []);
        setClasses(res.classes || []);
        setMinDate(res.minDate || '');
        setMaxDate(res.maxDate || '');
        setSummary(res.summary);
        setClassFilter((prev) =>
          prev === 'ALL' || (res.classes || []).includes(prev) ? prev : 'ALL',
        );
      } else {
        setErrorMsg(res.message || 'Gagal memuat rekap total keseluruhan.');
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }, [token, startDate, endDate, onUnauthorized]);

  useEffect(() => {
    void fetchTotals();
  }, [fetchTotals]);

  const availablePrintClasses = useMemo(() => {
    const set = new Set<string>();
    for (const r of records) {
      set.add(r.className?.trim() || 'Tanpa Kelas');
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }),
    );
  }, [records]);

  const allClassGroups = useMemo<ClassTotalsGroup[]>(() => {
    const map = new Map<string, AttendanceTotalRecord[]>();
    for (const item of records) {
      const key = item.className?.trim() || 'Tanpa Kelas';
      const list = map.get(key);
      if (list) list.push(item);
      else map.set(key, [item]);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }))
      .map(([className, items]) => buildClassGroup(className, items, summary.totalActiveDays));
  }, [records, summary.totalActiveDays]);

  const printGroups = useMemo(() => {
    if (printMode === 'PER_KELAS' && printTargetClass) {
      return allClassGroups.filter((g) => g.className === printTargetClass);
    }
    return allClassGroups;
  }, [allClassGroups, printMode, printTargetClass]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((item) => {
      if (classFilter !== 'ALL' && item.className !== classFilter) return false;
      if (q) {
        const matches =
          item.name.toLowerCase().includes(q) ||
          item.nisn.toLowerCase().includes(q) ||
          item.className.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [records, classFilter, searchQuery]);

  const periodLabel = useMemo(() => {
    if (startDate && endDate) {
      return `Periode: ${formatShortIndoDate(startDate)} s/d ${formatShortIndoDate(endDate)}`;
    }
    if (startDate) {
      return `Sejak: ${formatShortIndoDate(startDate)}`;
    }
    if (endDate) {
      return `Sampai: ${formatShortIndoDate(endDate)}`;
    }
    if (minDate && maxDate) {
      return `Semua Waktu (${formatShortIndoDate(minDate)} s/d ${formatShortIndoDate(maxDate)})`;
    }
    return 'Semua Waktu (Total Keseluruhan)';
  }, [startDate, endDate, minDate, maxDate]);

  const todayPrintDate = useMemo(() => {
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
    return formatShortIndoDate(`${map.year}-${map.month}-${map.day}`);
  }, []);

  const handleOpenMassPrint = () => {
    if (records.length === 0) return;
    flushSync(() => {
      setPrintMode('MASSAL');
      setPrintIncludeSummarySheet(true);
      setPrintPreviewOpen(true);
    });
  };

  const handleOpenPerClassPrint = () => {
    if (records.length === 0) return;
    const preferred =
      classFilter !== 'ALL' && availablePrintClasses.includes(classFilter)
        ? classFilter
        : availablePrintClasses[0] || '';
    flushSync(() => {
      setPrintMode('PER_KELAS');
      setPrintTargetClass(preferred);
      setPrintPreviewOpen(true);
    });
  };

  const handleDownloadPrintableHtml = () => {
    const html = buildStandaloneTotalsHtml({
      groups: printGroups,
      overallSummary: summary,
      printMode,
      includeSummarySheet: printIncludeSummarySheet,
      periodLabel,
      todayPrintDate,
      logoUrl,
      principalName,
      principalNip,
    });
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const suffix =
      printMode === 'PER_KELAS' && printTargetClass
        ? `kelas-${printTargetClass.replace(/[^a-zA-Z0-9_-]+/g, '_')}`
        : 'keseluruhan';
    link.href = url;
    link.download = `rekap-total-presensi-${suffix}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <div className="space-y-6 no-print">
        {/* Toolbar Filter Periode & Cetak */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <BarChart3 className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                Rekap Absensi Total Keseluruhan
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">{periodLabel}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              aria-label="Dari tanggal"
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
            />
            <span className="text-xs text-slate-500">s/d</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              aria-label="Sampai tanggal"
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
            />
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                }}
                className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Semua Waktu
              </button>
            )}
            <button
              type="button"
              disabled={loading || records.length === 0}
              onClick={handleOpenMassPrint}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Massal</span>
            </button>
            <button
              type="button"
              disabled={loading || records.length === 0}
              onClick={handleOpenPerClassPrint}
              className="bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Per Kelas</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchTotals()}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Ringkasan KPI Keseluruhan */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-slate-800 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
          <div className="p-3">
            <span className="text-[11px] text-slate-400 block">Total Siswa</span>
            <span className="text-lg font-bold text-slate-100 font-mono tabular-nums">
              {summary.totalStudents}
            </span>
          </div>
          <div className="p-3">
            <span className="text-[11px] text-slate-400 block">Hari Aktif</span>
            <span className="text-lg font-bold text-slate-100 font-mono tabular-nums">
              {summary.totalActiveDays}
            </span>
          </div>
          <div className="p-3">
            <span className="text-[11px] text-emerald-400 block">Total Hadir</span>
            <span className="text-lg font-bold text-emerald-400 font-mono tabular-nums">
              {summary.totalHadir}
            </span>
          </div>
          <div className="p-3">
            <span className="text-[11px] text-amber-400 block">Terlambat</span>
            <span className="text-lg font-bold text-amber-400 font-mono tabular-nums">
              {summary.totalTerlambat}
            </span>
          </div>
          <div className="p-3">
            <span className="text-[11px] text-sky-400 block">Sakit</span>
            <span className="text-lg font-bold text-sky-400 font-mono tabular-nums">
              {summary.totalSakit}
            </span>
          </div>
          <div className="p-3">
            <span className="text-[11px] text-indigo-400 block">Izin</span>
            <span className="text-lg font-bold text-indigo-400 font-mono tabular-nums">
              {summary.totalIzin}
            </span>
          </div>
          <div className="p-3">
            <span className="text-[11px] text-rose-400 block">Alfa / Tdk Absen</span>
            <span className="text-lg font-bold text-rose-400 font-mono tabular-nums">
              {summary.totalAlfa + summary.totalTidakAbsen}
            </span>
          </div>
          <div className="p-3">
            <span className="text-[11px] text-emerald-300 block">Kehadiran</span>
            <span className="text-lg font-bold text-emerald-300 font-mono tabular-nums">
              {summary.rataRataKehadiran.toFixed(1)}%
            </span>
          </div>
        </div>

        {errorMsg && <p className="text-xs text-rose-400 font-medium">{errorMsg}</p>}

        {/* Tabel Ringkasan Per Kelas */}
        <div className="space-y-2">
          <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wide">
            Ringkasan Total Per Kelas
          </h4>
          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 font-semibold border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 w-12">No</th>
                  <th className="py-2.5 px-3">Kelas</th>
                  <th className="py-2.5 px-3 text-center">Siswa</th>
                  <th className="py-2.5 px-3 text-center">Hadir</th>
                  <th className="py-2.5 px-3 text-center">Terlambat</th>
                  <th className="py-2.5 px-3 text-center">Sakit</th>
                  <th className="py-2.5 px-3 text-center">Izin</th>
                  <th className="py-2.5 px-3 text-center">Alfa</th>
                  <th className="py-2.5 px-3 text-center">Tdk Absen</th>
                  <th className="py-2.5 px-3 text-center">% Hadir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="p-6 text-center text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin inline mr-2 text-amber-400" />
                      Menghitung total keseluruhan...
                    </td>
                  </tr>
                ) : allClassGroups.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="p-6 text-center text-slate-400">
                      Belum ada data siswa terdaftar.
                    </td>
                  </tr>
                ) : (
                  <>
                    {allClassGroups.map((g, idx) => (
                      <tr key={g.className} className="hover:bg-slate-800/40 transition-colors">
                        <td className="py-2 px-3 text-slate-400 font-mono tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-100">
                          {g.className === 'Tanpa Kelas' ? g.className : `Kelas ${g.className}`}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums">
                          {g.totalStudents}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums text-emerald-400">
                          {g.totalHadir}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums text-amber-400">
                          {g.totalTerlambat}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums text-sky-400">
                          {g.totalSakit}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums text-indigo-400">
                          {g.totalIzin}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums text-amber-300">
                          {g.totalAlfa}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums text-rose-400">
                          {g.totalTidakAbsen}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums font-bold text-emerald-300">
                          {g.persenHadir.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-950 font-bold text-slate-100 border-t border-slate-700">
                      <td colSpan={2} className="py-2.5 px-3 text-right">
                        Total Keseluruhan
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                        {summary.totalStudents}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-emerald-400">
                        {summary.totalHadir}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-amber-400">
                        {summary.totalTerlambat}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-sky-400">
                        {summary.totalSakit}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-indigo-400">
                        {summary.totalIzin}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-amber-300">
                        {summary.totalAlfa}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-rose-400">
                        {summary.totalTidakAbsen}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-emerald-300">
                        {summary.rataRataKehadiran.toFixed(1)}%
                      </td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Tabel Total Per Siswa */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wide">
              Akumulasi Kehadiran Per Siswa
            </h4>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 font-medium focus:outline-none focus:border-amber-500"
              >
                <option value="ALL">Semua Kelas</option>
                {classes.map((cls) => (
                  <option key={cls} value={cls}>
                    Kelas {cls}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama atau NISN..."
                  className="bg-slate-950 border border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs w-52 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-xl max-h-[440px] overflow-y-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 font-semibold sticky top-0 z-10 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-3 w-12">No</th>
                  <th className="py-3 px-3">NISN</th>
                  <th className="py-3 px-3">Nama Siswa</th>
                  <th className="py-3 px-3">Kelas</th>
                  <th className="py-3 px-3 text-center">Hadir</th>
                  <th className="py-3 px-3 text-center">Terlambat</th>
                  <th className="py-3 px-3 text-center">Sakit</th>
                  <th className="py-3 px-3 text-center">Izin</th>
                  <th className="py-3 px-3 text-center">Alfa</th>
                  <th className="py-3 px-3 text-center">Tdk Absen</th>
                  <th className="py-3 px-3 text-center">% Hadir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {loading ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin inline mr-2 text-amber-400" />
                      Memuat akumulasi presensi...
                    </td>
                  </tr>
                ) : filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-400">
                      Tidak ada data siswa yang cocok dengan filter.
                    </td>
                  </tr>
                ) : (
                  filteredRecords.map((item, idx) => (
                    <tr key={item.nisn} className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-2.5 px-3 text-slate-400 font-mono tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-sky-400 font-medium">
                        {item.nisn}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-100">{item.name}</td>
                      <td className="py-2.5 px-3">{item.className || '-'}</td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-emerald-400">
                        {item.hadir}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-amber-400">
                        {item.terlambat}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-sky-400">
                        {item.sakit}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-indigo-400">
                        {item.izin}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-amber-300">
                        {item.alfa}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-rose-400">
                        {item.tidakAbsen}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums font-bold text-emerald-300">
                        {item.persenHadir.toFixed(1)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Modal Pratinjau Cetak Total Keseluruhan */}
        {printPreviewOpen && (
          <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-xs z-50 flex flex-col">
            <div className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-100 mr-2">
                  <Printer className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Pratinjau Cetak Rekap Total</span>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPrintMode('MASSAL')}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                      printMode === 'MASSAL'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    Massal (Semua Kelas)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPrintMode('PER_KELAS');
                      if (!printTargetClass && availablePrintClasses.length > 0) {
                        setPrintTargetClass(availablePrintClasses[0]);
                      }
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                      printMode === 'PER_KELAS'
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    Per Kelas
                  </button>
                </div>

                {printMode === 'PER_KELAS' && (
                  <select
                    value={printTargetClass}
                    onChange={(e) => setPrintTargetClass(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 font-medium focus:outline-none focus:border-amber-500"
                  >
                    {availablePrintClasses.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls === 'Tanpa Kelas' ? cls : `Kelas ${cls}`}
                      </option>
                    ))}
                  </select>
                )}

                {printMode === 'MASSAL' && (
                  <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={printIncludeSummarySheet}
                      onChange={(e) => setPrintIncludeSummarySheet(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>Halaman Ringkasan</span>
                  </label>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={printGroups.length === 0}
                  onClick={handleDownloadPrintableHtml}
                  className="bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-100 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-sky-400" />
                  <span>Unduh Siap Print</span>
                </button>
                <button
                  type="button"
                  disabled={printGroups.length === 0}
                  onClick={() => window.print()}
                  className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Sekarang</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintPreviewOpen(false)}
                  className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 p-2 rounded-xl cursor-pointer"
                  aria-label="Tutup pratinjau cetak"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              <div className="max-w-4xl mx-auto">
                <TotalsReportPages
                  groups={printGroups}
                  overallSummary={summary}
                  printMode={printMode}
                  includeSummarySheet={printIncludeSummarySheet}
                  periodLabel={periodLabel}
                  todayPrintDate={todayPrintDate}
                  logoUrl={logoUrl}
                  principalName={principalName}
                  principalNip={principalNip}
                  previewStyled
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Area Cetak A4 */}
      <div id="attendancePrintArea" className="hidden print:block bg-white text-slate-900">
        <TotalsReportPages
          groups={printGroups}
          overallSummary={summary}
          printMode={printMode}
          includeSummarySheet={printIncludeSummarySheet}
          periodLabel={periodLabel}
          todayPrintDate={todayPrintDate}
          logoUrl={logoUrl}
          principalName={principalName}
          principalNip={principalNip}
        />
      </div>
    </>
  );
}
