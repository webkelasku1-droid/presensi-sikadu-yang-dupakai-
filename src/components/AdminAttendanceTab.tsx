import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  BarChart3,
  ClipboardList,
  Download,
  Loader2,
  Pencil,
  Printer,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { AttendanceMonitoringSummary, AttendanceRecord } from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';
import { AdminAttendanceTotalsSection } from './AdminAttendanceTotalsSection.tsx';

interface AdminAttendanceTabProps {
  token: string;
  logoUrl?: string | null;
  onUnauthorized: () => void;
}

type StatusFilter = 'ALL' | 'SUDAH_ABSEN' | 'TIDAK_ABSEN' | 'SAKIT' | 'IZIN' | 'ALFA';
type PrintMode = 'MASSAL' | 'PER_KELAS';

interface ClassGroupStats {
  total: number;
  hadir: number;
  terlambat: number;
  sakit: number;
  izin: number;
  alfa: number;
  tidakAbsen: number;
}

interface PrintGroup {
  className: string;
  items: AttendanceRecord[];
  stats: ClassGroupStats;
}

function getTodayIsoJakarta(): string {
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

function formatIndonesianDate(isoDate: string, includeWeekday = true): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat('id-ID', {
    weekday: includeWeekday ? 'long' : undefined,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function computeStats(items: AttendanceRecord[]): ClassGroupStats {
  const stats: ClassGroupStats = {
    total: items.length,
    hadir: 0,
    terlambat: 0,
    sakit: 0,
    izin: 0,
    alfa: 0,
    tidakAbsen: 0,
  };
  for (const item of items) {
    if (!item.hasAttended) {
      stats.tidakAbsen += 1;
    } else if (item.statusMasuk === 'SAKIT') {
      stats.sakit += 1;
    } else if (item.statusMasuk === 'IZIN') {
      stats.izin += 1;
    } else if (item.statusMasuk === 'ALFA') {
      stats.alfa += 1;
    } else if (item.statusMasuk === 'TERLAMBAT MASUK') {
      stats.hadir += 1;
      stats.terlambat += 1;
    } else {
      stats.hadir += 1;
    }
  }
  return stats;
}

function getPrintStatusLabel(item: AttendanceRecord): string {
  if (!item.hasAttended) return 'TIDAK ABSEN';
  if (item.statusMasuk === 'TERLAMBAT MASUK') return 'TERLAMBAT';
  return item.statusMasuk || 'HADIR';
}

function getStatusFilterLabel(filter: StatusFilter): string {
  switch (filter) {
    case 'SUDAH_ABSEN':
      return 'Sudah Absen';
    case 'TIDAK_ABSEN':
      return 'Tidak Absen';
    case 'SAKIT':
      return 'Sakit';
    case 'IZIN':
      return 'Izin';
    case 'ALFA':
      return 'Alfa';
    default:
      return 'Semua Status';
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildStandalonePrintHtml(params: {
  groups: PrintGroup[];
  overallStats: ClassGroupStats;
  printMode: PrintMode;
  includeSummarySheet: boolean;
  formattedDateLong: string;
  formattedDateShort: string;
  filterLabel: string | null;
  logoUrl?: string | null;
  principalName?: string;
  principalNip?: string;
}): string {
  const {
    groups,
    overallStats,
    printMode,
    includeSummarySheet,
    formattedDateLong,
    formattedDateShort,
    filterLabel,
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
            <div>Ngawen, ${escapeHtml(formattedDateShort)}</div>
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

  if (printMode === 'MASSAL' && includeSummarySheet && groups.length > 1) {
    const rows = groups
      .map(
        (g, idx) => `
          <tr>
            <td class="center mono">${idx + 1}</td>
            <td class="bold">${escapeHtml(g.className === 'Tanpa Kelas' ? g.className : `Kelas ${g.className}`)}</td>
            <td class="center mono">${g.stats.total}</td>
            <td class="center mono">${g.stats.hadir}</td>
            <td class="center mono">${g.stats.terlambat}</td>
            <td class="center mono">${g.stats.sakit}</td>
            <td class="center mono">${g.stats.izin}</td>
            <td class="center mono">${g.stats.alfa}</td>
            <td class="center mono">${g.stats.tidakAbsen}</td>
          </tr>`,
      )
      .join('');

    pages.push(`
      <section class="page">
        <header class="kop">
          ${logoHtml}
          <div class="kop-text">
            <div class="school">SMP NEGERI 1 NGAWEN</div>
            <h1>RINGKASAN REKAP PRESENSI MASSAL</h1>
            <div class="sub">Tanggal: ${escapeHtml(formattedDateLong)}${filterLabel ? ` &middot; Filter: ${escapeHtml(filterLabel)}` : ''}</div>
          </div>
        </header>
        <table>
          <thead>
            <tr>
              <th style="width:40px">No</th>
              <th class="left">Kelas</th>
              <th>Total</th>
              <th>Hadir</th>
              <th>Terlambat</th>
              <th>Sakit</th>
              <th>Izin</th>
              <th>Alfa</th>
              <th>Tidak Absen</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
            <tr class="total-row">
              <td colspan="2" class="right">Total Keseluruhan</td>
              <td class="center mono">${overallStats.total}</td>
              <td class="center mono">${overallStats.hadir}</td>
              <td class="center mono">${overallStats.terlambat}</td>
              <td class="center mono">${overallStats.sakit}</td>
              <td class="center mono">${overallStats.izin}</td>
              <td class="center mono">${overallStats.alfa}</td>
              <td class="center mono">${overallStats.tidakAbsen}</td>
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
        ? `<tr><td colspan="7" class="center muted">Tidak ada data siswa untuk ditampilkan.</td></tr>`
        : g.items
            .map(
              (item, idx) => `
          <tr>
            <td class="center mono">${idx + 1}</td>
            <td class="mono">${escapeHtml(item.nisn)}</td>
            <td class="bold">${escapeHtml(item.name)}</td>
            <td class="center bold">${escapeHtml(getPrintStatusLabel(item))}</td>
            <td class="center mono">${escapeHtml(item.jamMasuk || '-')}</td>
            <td class="center mono">${escapeHtml(item.jamPulang || '-')}</td>
            <td>${escapeHtml(item.keterangan || '-')}</td>
          </tr>`,
            )
            .join('');

    pages.push(`
      <section class="page">
        <header class="kop">
          ${logoHtml}
          <div class="kop-text">
            <div class="school">SMP NEGERI 1 NGAWEN</div>
            <h1>REKAP PRESENSI SISWA &mdash; ${escapeHtml(classTitle.toUpperCase())}</h1>
            <div class="sub">Tanggal: ${escapeHtml(formattedDateLong)}${filterLabel ? ` &middot; Filter: ${escapeHtml(filterLabel)}` : ''}</div>
          </div>
        </header>
        <div class="stats">
          <div><span>Total</span><strong>${g.stats.total}</strong></div>
          <div><span>Hadir</span><strong>${g.stats.hadir}</strong></div>
          <div><span>Terlambat</span><strong>${g.stats.terlambat}</strong></div>
          <div><span>Sakit</span><strong>${g.stats.sakit}</strong></div>
          <div><span>Izin</span><strong>${g.stats.izin}</strong></div>
          <div><span>Alfa</span><strong>${g.stats.alfa}</strong></div>
          <div><span>Tidak Absen</span><strong>${g.stats.tidakAbsen}</strong></div>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width:36px">No</th>
              <th class="left" style="width:110px">NISN</th>
              <th class="left">Nama Siswa</th>
              <th style="width:108px">Status</th>
              <th style="width:74px">Masuk</th>
              <th style="width:74px">Pulang</th>
              <th class="left">Keterangan</th>
            </tr>
          </thead>
          <tbody>${studentRows}</tbody>
        </table>
        ${principalSignatureHtml}
      </section>
    `);
  }

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Rekap Presensi SMP Negeri 1 Ngawen - ${escapeHtml(formattedDateShort)}</title>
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
    .stats { display: grid; grid-template-columns: repeat(7, 1fr); border: 1px solid #1e293b; background: #f1f5f9; text-align: center; margin-bottom: 10px; font-size: 11px; }
    .stats > div { padding: 6px 4px; border-right: 1px solid #475569; }
    .stats > div:last-child { border-right: 0; }
    .stats span { display: block; color: #475569; font-size: 10px; }
    .stats strong { font-family: monospace; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #334155; padding: 5px 7px; }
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
    <span>Rekap Presensi SMP Negeri 1 Ngawen (${escapeHtml(formattedDateShort)})</span>
    <button onclick="window.print()">Cetak / Simpan PDF</button>
  </div>
  ${pages.join('\n')}
</body>
</html>`;
}

function ReportPages({
  groups,
  overallStats,
  printMode,
  includeSummarySheet,
  formattedDateLong,
  formattedDateShort,
  filterLabel,
  logoUrl,
  principalName,
  principalNip,
  previewStyled,
}: {
  groups: PrintGroup[];
  overallStats: ClassGroupStats;
  printMode: PrintMode;
  includeSummarySheet: boolean;
  formattedDateLong: string;
  formattedDateShort: string;
  filterLabel: string | null;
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
      {/* Halaman Ringkasan Seluruh Kelas saat Cetak Massal */}
      {printMode === 'MASSAL' && includeSummarySheet && groups.length > 1 && (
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
                Ringkasan Rekap Presensi Massal
              </h1>
              <p className="text-xs text-slate-700 mt-0.5">
                Tanggal: {formattedDateLong}
                {filterLabel ? ` · Filter: ${filterLabel}` : ''}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border border-slate-900">
              <thead>
                <tr className="bg-slate-200 text-slate-950">
                  <th className="border border-slate-800 px-2 py-2 text-center w-10">No</th>
                  <th className="border border-slate-800 px-2 py-2 text-left">Kelas</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Total</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Hadir</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Terlambat</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Sakit</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Izin</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Alfa</th>
                  <th className="border border-slate-800 px-2 py-2 text-center">Tidak Absen</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group, idx) => (
                  <tr key={group.className}>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {idx + 1}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 font-semibold">
                      {group.className === 'Tanpa Kelas'
                        ? group.className
                        : `Kelas ${group.className}`}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {group.stats.total}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {group.stats.hadir}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {group.stats.terlambat}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {group.stats.sakit}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {group.stats.izin}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {group.stats.alfa}
                    </td>
                    <td className="border border-slate-700 px-2 py-1.5 text-center font-mono">
                      {group.stats.tidakAbsen}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-100 font-bold text-slate-950">
                  <td colSpan={2} className="border border-slate-800 px-2 py-2 text-right">
                    Total Keseluruhan
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallStats.total}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallStats.hadir}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallStats.terlambat}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallStats.sakit}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallStats.izin}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallStats.alfa}
                  </td>
                  <td className="border border-slate-800 px-2 py-2 text-center font-mono">
                    {overallStats.tidakAbsen}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="mt-10 flex justify-end">
            <div className="w-60 text-xs text-slate-900">
              <p>Ngawen, {formattedDateShort}</p>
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

      {/* Lembar Rekap Per Kelas */}
      {groups.map((group) => (
        <div key={group.className} className={pageClass}>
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
                Rekap Presensi Siswa —{' '}
                {group.className === 'Tanpa Kelas'
                  ? group.className
                  : `Kelas ${group.className}`}
              </h1>
              <p className="text-xs text-slate-700 mt-0.5">
                Tanggal: {formattedDateLong}
                {filterLabel ? ` · Filter: ${filterLabel}` : ''}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-4 sm:grid-cols-7 border border-slate-800 bg-slate-100 text-center text-[11px] mb-3">
            <div className="border-r border-b sm:border-b-0 border-slate-700 py-1.5 px-1">
              <span className="block text-slate-600">Total</span>
              <span className="font-bold font-mono text-slate-950">{group.stats.total}</span>
            </div>
            <div className="border-r border-b sm:border-b-0 border-slate-700 py-1.5 px-1">
              <span className="block text-slate-600">Hadir</span>
              <span className="font-bold font-mono text-slate-950">{group.stats.hadir}</span>
            </div>
            <div className="border-r border-b sm:border-b-0 border-slate-700 py-1.5 px-1">
              <span className="block text-slate-600">Terlambat</span>
              <span className="font-bold font-mono text-slate-950">{group.stats.terlambat}</span>
            </div>
            <div className="border-b sm:border-b-0 sm:border-r border-slate-700 py-1.5 px-1">
              <span className="block text-slate-600">Sakit</span>
              <span className="font-bold font-mono text-slate-950">{group.stats.sakit}</span>
            </div>
            <div className="border-r border-slate-700 py-1.5 px-1">
              <span className="block text-slate-600">Izin</span>
              <span className="font-bold font-mono text-slate-950">{group.stats.izin}</span>
            </div>
            <div className="border-r border-slate-700 py-1.5 px-1">
              <span className="block text-slate-600">Alfa</span>
              <span className="font-bold font-mono text-slate-950">{group.stats.alfa}</span>
            </div>
            <div className="py-1.5 px-1">
              <span className="block text-slate-600">Tidak Absen</span>
              <span className="font-bold font-mono text-slate-950">{group.stats.tidakAbsen}</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border border-slate-900">
              <thead>
                <tr className="bg-slate-200 text-slate-950">
                  <th className="border border-slate-800 px-2 py-1.5 text-center w-9">No</th>
                  <th className="border border-slate-800 px-2 py-1.5 text-left w-28">NISN</th>
                  <th className="border border-slate-800 px-2 py-1.5 text-left">Nama Siswa</th>
                  <th className="border border-slate-800 px-2 py-1.5 text-center w-28">Status</th>
                  <th className="border border-slate-800 px-2 py-1.5 text-center w-20">Masuk</th>
                  <th className="border border-slate-800 px-2 py-1.5 text-center w-20">Pulang</th>
                  <th className="border border-slate-800 px-2 py-1.5 text-left">Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {group.items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="border border-slate-700 px-3 py-4 text-center text-slate-600"
                    >
                      Tidak ada data siswa untuk ditampilkan.
                    </td>
                  </tr>
                ) : (
                  group.items.map((item, idx) => (
                    <tr key={item.nisn}>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 font-mono">{item.nisn}</td>
                      <td className="border border-slate-700 px-2 py-1 font-medium">
                        {item.name}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-semibold">
                        {getPrintStatusLabel(item)}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {item.jamMasuk || '-'}
                      </td>
                      <td className="border border-slate-700 px-2 py-1 text-center font-mono">
                        {item.jamPulang || '-'}
                      </td>
                      <td className="border border-slate-700 px-2 py-1">
                        {item.keterangan || '-'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-8 flex justify-end">
            <div className="w-60 text-xs text-slate-900">
              <p>Ngawen, {formattedDateShort}</p>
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
      ))}
    </div>
  );
}

export function AdminAttendanceTab({ token, logoUrl, onUnauthorized }: AdminAttendanceTabProps) {
  const [viewMode, setViewMode] = useState<'DAILY' | 'TOTAL'>('DAILY');
  const [dateInput, setDateInput] = useState(getTodayIsoJakarta);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [summary, setSummary] = useState<AttendanceMonitoringSummary>({
    total: 0,
    sudahAbsen: 0,
    tidakAbsen: 0,
    terlambat: 0,
    sakit: 0,
    izin: 0,
    alfa: 0,
  });

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [classFilter, setClassFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [editingStudent, setEditingStudent] = useState<AttendanceRecord | null>(null);
  const [editStatusMode, setEditStatusMode] = useState('SAKIT');
  const [editKeterangan, setEditKeterangan] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editMsg, setEditMsg] = useState('');

  // State pratinjau & cetak rekap (massal / per kelas)
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printMode, setPrintMode] = useState<PrintMode>('MASSAL');
  const [printTargetClass, setPrintTargetClass] = useState('');
  const [printUseStatusFilter, setPrintUseStatusFilter] = useState(false);
  const [printIncludeSummarySheet, setPrintIncludeSummarySheet] = useState(true);
  const [principalName, setPrincipalName] = useState('');
  const [principalNip, setPrincipalNip] = useState('');

  useEffect(() => {
    let active = true;
    api
      .getAdminSettings(token)
      .then((res) => {
        if (!active || !res.success) return;
        setPrincipalName(res.principalName || '');
        setPrincipalNip(res.principalNip || '');
      })
      .catch(() => {
        // Biarkan kosong jika pengaturan belum dapat dimuat
      });
    return () => {
      active = false;
    };
  }, [token]);

  const fetchMonitoring = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.getAttendanceMonitoring(token, dateInput);
      if (res.success) {
        setRecords(res.records || []);
        setClasses(res.classes || []);
        setSummary(res.summary);
        setClassFilter((prev) =>
          prev === 'ALL' || (res.classes || []).includes(prev) ? prev : 'ALL',
        );
      } else {
        setErrorMsg(res.message || 'Gagal memuat rekap kehadiran.');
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
  }, [token, dateInput, onUnauthorized]);

  useEffect(() => {
    void fetchMonitoring();
  }, [fetchMonitoring]);

  const availablePrintClasses = useMemo(() => {
    const classSet = new Set<string>();
    for (const r of records) {
      classSet.add(r.className?.trim() || 'Tanpa Kelas');
    }
    return Array.from(classSet).sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }),
    );
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((item) => {
      if (classFilter !== 'ALL' && item.className !== classFilter) return false;

      if (statusFilter === 'SUDAH_ABSEN' && !item.hasAttended) return false;
      if (statusFilter === 'TIDAK_ABSEN' && item.hasAttended) return false;
      if (statusFilter === 'SAKIT' && item.statusMasuk !== 'SAKIT') return false;
      if (statusFilter === 'IZIN' && item.statusMasuk !== 'IZIN') return false;
      if (statusFilter === 'ALFA' && item.statusMasuk !== 'ALFA') return false;

      if (q) {
        const matches =
          item.name.toLowerCase().includes(q) ||
          item.nisn.toLowerCase().includes(q) ||
          item.className.toLowerCase().includes(q) ||
          item.keterangan.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [records, classFilter, statusFilter, searchQuery]);

  // Grup data untuk pratinjau & cetak (massal seluruh kelas atau per kelas terpilih)
  const printGroups = useMemo<PrintGroup[]>(() => {
    const base = printUseStatusFilter
      ? records.filter((item) => {
          if (statusFilter === 'SUDAH_ABSEN' && !item.hasAttended) return false;
          if (statusFilter === 'TIDAK_ABSEN' && item.hasAttended) return false;
          if (statusFilter === 'SAKIT' && item.statusMasuk !== 'SAKIT') return false;
          if (statusFilter === 'IZIN' && item.statusMasuk !== 'IZIN') return false;
          if (statusFilter === 'ALFA' && item.statusMasuk !== 'ALFA') return false;
          return true;
        })
      : records;

    const map = new Map<string, AttendanceRecord[]>();
    for (const item of base) {
      const clsKey = item.className?.trim() || 'Tanpa Kelas';
      if (printMode === 'PER_KELAS' && printTargetClass && clsKey !== printTargetClass) {
        continue;
      }
      const list = map.get(clsKey);
      if (list) {
        list.push(item);
      } else {
        map.set(clsKey, [item]);
      }
    }

    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }))
      .map(([className, items]) => {
        const sorted = [...items].sort((a, b) =>
          a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }),
        );
        return {
          className,
          items: sorted,
          stats: computeStats(sorted),
        };
      });
  }, [records, printMode, printTargetClass, printUseStatusFilter, statusFilter]);

  const printOverallStats = useMemo(
    () => computeStats(printGroups.flatMap((g) => g.items)),
    [printGroups],
  );

  const formattedDateLong = formatIndonesianDate(dateInput, true);
  const formattedDateShort = formatIndonesianDate(dateInput, false);
  const activeFilterLabel =
    printUseStatusFilter && statusFilter !== 'ALL' ? getStatusFilterLabel(statusFilter) : null;

  const handleOpenMassPrintPreview = () => {
    if (records.length === 0) return;
    flushSync(() => {
      setPrintMode('MASSAL');
      setPrintUseStatusFilter(false);
      setPrintIncludeSummarySheet(true);
      setPrintPreviewOpen(true);
    });
  };

  const handleOpenPerClassPrintPreview = () => {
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

  const handlePrintNow = () => {
    window.print();
  };

  const handleDownloadPrintableHtml = () => {
    const html = buildStandalonePrintHtml({
      groups: printGroups,
      overallStats: printOverallStats,
      printMode,
      includeSummarySheet: printIncludeSummarySheet,
      formattedDateLong,
      formattedDateShort,
      filterLabel: activeFilterLabel,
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
        : 'massal';
    link.href = url;
    link.download = `rekap-presensi-${dateInput}-${suffix}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openEditModal = (rec: AttendanceRecord) => {
    setEditingStudent(rec);
    if (['SAKIT', 'IZIN', 'ALFA'].includes(rec.statusMasuk)) {
      setEditStatusMode(rec.statusMasuk);
    } else if (rec.hasAttended) {
      setEditStatusMode('HADIR');
    } else {
      setEditStatusMode('SAKIT');
    }
    setEditKeterangan(rec.keterangan || '');
    setEditMsg('');
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    setEditSaving(true);
    setEditMsg('');

    try {
      const res = await api.editAttendanceManual(token, {
        date: dateInput,
        nisn: editingStudent.nisn,
        statusMode: editStatusMode,
        keterangan: editKeterangan.trim(),
      });
      if (res.success) {
        setEditingStudent(null);
        await fetchMonitoring();
      } else {
        setEditMsg(res.message || 'Gagal menyimpan perubahan.');
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setEditMsg('Gagal menyimpan perubahan ke server.');
    } finally {
      setEditSaving(false);
    }
  };

  const renderStatusText = (item: AttendanceRecord) => {
    if (!item.hasAttended) {
      return <span className="text-rose-400 font-semibold">TIDAK ABSEN</span>;
    }
    if (item.statusMasuk === 'SAKIT') {
      return <span className="text-sky-400 font-semibold">SAKIT</span>;
    }
    if (item.statusMasuk === 'IZIN') {
      return <span className="text-indigo-400 font-semibold">IZIN</span>;
    }
    if (item.statusMasuk === 'ALFA') {
      return <span className="text-amber-400 font-semibold">ALFA</span>;
    }
    if (item.statusMasuk === 'TERLAMBAT MASUK') {
      return <span className="text-amber-400 font-semibold">TERLAMBAT</span>;
    }
    return <span className="text-emerald-400 font-semibold">{item.statusMasuk}</span>;
  };

  const filterButtons: Array<{ key: StatusFilter; label: string }> = [
    { key: 'ALL', label: 'Semua' },
    { key: 'SUDAH_ABSEN', label: 'Sudah Absen' },
    { key: 'TIDAK_ABSEN', label: 'Tidak Absen' },
    { key: 'SAKIT', label: 'Sakit' },
    { key: 'IZIN', label: 'Izin' },
    { key: 'ALFA', label: 'Alfa' },
  ];

  const modeSwitcher = (
    <div className="flex flex-wrap items-center gap-1.5 pb-4 border-b border-slate-800 no-print">
      <button
        type="button"
        onClick={() => setViewMode('DAILY')}
        className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
          viewMode === 'DAILY'
            ? 'bg-amber-600 text-white'
            : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800'
        }`}
      >
        <ClipboardList className="w-3.5 h-3.5" />
        <span>Rekap Harian</span>
      </button>
      <button
        type="button"
        onClick={() => setViewMode('TOTAL')}
        className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
          viewMode === 'TOTAL'
            ? 'bg-amber-600 text-white'
            : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800'
        }`}
      >
        <BarChart3 className="w-3.5 h-3.5" />
        <span>Total Keseluruhan</span>
      </button>
    </div>
  );

  if (viewMode === 'TOTAL') {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-6 print:bg-transparent print:border-0 print:p-0 print:space-y-0">
        {modeSwitcher}
        <AdminAttendanceTotalsSection
          token={token}
          logoUrl={logoUrl}
          principalName={principalName}
          principalNip={principalNip}
          onUnauthorized={onUnauthorized}
        />
      </div>
    );
  }

  return (
    <>
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-6 no-print">
        {modeSwitcher}
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <ClipboardList className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                Pantauan Kehadiran Siswa
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Kelola status hadir, sakit, izin, alfa, serta cetak hasil rekap absensi massal atau per kelas.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
            />
            <button
              type="button"
              disabled={loading || records.length === 0}
              onClick={handleOpenMassPrintPreview}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Massal</span>
            </button>
            <button
              type="button"
              disabled={loading || records.length === 0}
              onClick={handleOpenPerClassPrintPreview}
              className="bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Per Kelas</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchMonitoring()}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Ringkasan KPI (Unified Grid) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-800 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
          <div className="p-3.5">
            <span className="text-xs text-slate-400 block">Total Siswa</span>
            <span className="text-xl font-bold text-slate-100 font-mono tabular-nums">
              {summary.total}
            </span>
          </div>
          <div className="p-3.5">
            <span className="text-xs text-emerald-400 block">Sudah Absen</span>
            <span className="text-xl font-bold text-emerald-400 font-mono tabular-nums">
              {summary.sudahAbsen}
            </span>
          </div>
          <div className="p-3.5">
            <span className="text-xs text-rose-400 block">Tidak Absen</span>
            <span className="text-xl font-bold text-rose-400 font-mono tabular-nums">
              {summary.tidakAbsen}
            </span>
          </div>
          <div className="p-3.5">
            <span className="text-xs text-sky-400 block">Sakit</span>
            <span className="text-xl font-bold text-sky-400 font-mono tabular-nums">
              {summary.sakit}
            </span>
          </div>
          <div className="p-3.5">
            <span className="text-xs text-indigo-400 block">Izin</span>
            <span className="text-xl font-bold text-indigo-400 font-mono tabular-nums">
              {summary.izin}
            </span>
          </div>
          <div className="p-3.5">
            <span className="text-xs text-amber-400 block">Alfa / Terlambat</span>
            <span className="text-xl font-bold text-amber-400 font-mono tabular-nums">
              {summary.alfa + summary.terlambat}
            </span>
          </div>
        </div>

        {/* Filter & Pencarian */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-xl">
            {filterButtons.map((btn) => (
              <button
                key={btn.key}
                type="button"
                onClick={() => setStatusFilter(btn.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === btn.key
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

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
                placeholder="Cari nama, NISN, ket..."
                className="bg-slate-950 border border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs w-52 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>
        </div>

        {errorMsg && <p className="text-xs text-rose-400 font-medium">{errorMsg}</p>}

        {/* Tabel Rekap */}
        <div className="overflow-x-auto border border-slate-800 rounded-xl max-h-[440px] overflow-y-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 font-semibold sticky top-0 z-10 border-b border-slate-800">
              <tr>
                <th className="py-3 px-3">No</th>
                <th className="py-3 px-3">NISN</th>
                <th className="py-3 px-3">Nama Siswa</th>
                <th className="py-3 px-3">Kelas</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Jam Masuk</th>
                <th className="py-3 px-3">Jam Pulang</th>
                <th className="py-3 px-3">Keterangan</th>
                <th className="py-3 px-3 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-400">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2 text-amber-400" />
                    Memuat data kehadiran...
                  </td>
                </tr>
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-400">
                    {records.length === 0
                      ? 'Belum ada data siswa terdaftar. Tambahkan siswa di menu Data Siswa.'
                      : 'Tidak ada data siswa yang cocok dengan filter.'}
                  </td>
                </tr>
              ) : (
                filteredRecords.map((item, idx) => (
                  <tr key={item.nisn} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-2.5 px-3 text-slate-400 font-mono tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-sky-400 font-medium">{item.nisn}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-100">{item.name}</td>
                    <td className="py-2.5 px-3">{item.className || '-'}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">{renderStatusText(item)}</td>
                    <td className="py-2.5 px-3 font-mono text-emerald-300 tabular-nums">
                      {item.jamMasuk || '-'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-sky-300 tabular-nums">
                      {item.jamPulang || '-'}
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px] truncate" title={item.keterangan}>
                      {item.keterangan || <span className="text-slate-500">-</span>}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <Pencil className="w-3 h-3 text-amber-400" />
                        <span>Edit</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Modal Pratinjau & Print Rekap Absensi */}
        {printPreviewOpen && (
          <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-xs z-50 flex flex-col">
            <div className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-100 mr-2">
                  <Printer className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Pratinjau Cetak Rekap Absensi</span>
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

                {printMode === 'MASSAL' && availablePrintClasses.length > 1 && (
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

                {statusFilter !== 'ALL' && (
                  <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={printUseStatusFilter}
                      onChange={(e) => setPrintUseStatusFilter(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <span>Hanya {getStatusFilterLabel(statusFilter)}</span>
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
                  onClick={handlePrintNow}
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
                {printGroups.length === 0 ? (
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-400">
                    Tidak ada data rekap absensi untuk filter yang dipilih.
                  </div>
                ) : (
                  <ReportPages
                    groups={printGroups}
                    overallStats={printOverallStats}
                    printMode={printMode}
                    includeSummarySheet={printIncludeSummarySheet}
                    formattedDateLong={formattedDateLong}
                    formattedDateShort={formattedDateShort}
                    filterLabel={activeFilterLabel}
                    logoUrl={logoUrl}
                    principalName={principalName}
                    principalNip={principalNip}
                    previewStyled
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {/* Modal Edit Status Manual */}
        {editingStudent && (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 w-full max-w-md shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-100">Edit Status Kehadiran</h4>
                  <p className="text-xs text-slate-400 mt-1">
                    {editingStudent.name} ·{' '}
                    <span className="font-mono">{editingStudent.nisn}</span> · Kelas{' '}
                    {editingStudent.className || '-'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingStudent(null)}
                  className="text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEdit} className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Status Kehadiran
                  </label>
                  <select
                    value={editStatusMode}
                    onChange={(e) => setEditStatusMode(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs w-full text-slate-100 font-medium focus:outline-none focus:border-amber-500"
                  >
                    <option value="SAKIT">SAKIT</option>
                    <option value="IZIN">IZIN</option>
                    <option value="ALFA">ALFA</option>
                    <option value="HADIR">HADIR MASUK</option>
                    <option value="RESET">Reset / Batalkan (Tidak Absen)</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Keterangan
                  </label>
                  <textarea
                    rows={3}
                    value={editKeterangan}
                    onChange={(e) => setEditKeterangan(e.target.value)}
                    placeholder="Contoh: Demam dengan surat dokter / Keperluan keluarga..."
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs w-full text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                  />
                </div>

                {editMsg && <p className="text-xs font-medium text-rose-400">{editMsg}</p>}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditingStudent(null)}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={editSaving}
                    className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white px-5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                  >
                    {editSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Simpan</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Area Cetak A4 (Khusus window.print()) */}
      <div id="attendancePrintArea" className="hidden print:block bg-white text-slate-900">
        <ReportPages
          groups={printGroups}
          overallStats={printOverallStats}
          printMode={printMode}
          includeSummarySheet={printIncludeSummarySheet}
          formattedDateLong={formattedDateLong}
          formattedDateShort={formattedDateShort}
          filterLabel={activeFilterLabel}
          logoUrl={logoUrl}
          principalName={principalName}
          principalNip={principalNip}
        />
      </div>
    </>
  );
}
