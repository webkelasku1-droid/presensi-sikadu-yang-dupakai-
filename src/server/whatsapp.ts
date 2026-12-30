import { normalizeIdString } from './sanitize.ts';

export function formatWhatsAppPhone(phone: string): string {
  let digits = normalizeIdString(phone).replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  if (digits.length < 9 || digits.length > 16) {
    return '';
  }
  return digits;
}

export async function sendWhatsAppNotification(params: {
  token: string;
  phone: string;
  name: string;
  className: string;
  status: string;
  time: string;
  date: string;
}): Promise<string> {
  const cleanToken = (params.token || '').trim();
  if (!cleanToken) {
    return 'Token WA Belum Dikonfigurasi';
  }

  const targetPhone = formatWhatsAppPhone(params.phone);
  if (!targetPhone) {
    return 'Nomor WA Tidak Valid';
  }

  const message =
    `*NOTIFIKASI PRESENSI SMP NEGERI 1 NGAWEN*\n\n` +
    `Yth. Bapak/Ibu Orang Tua/Wali dari:\n` +
    `• *Nama:* ${params.name}\n` +
    `• *Kelas:* ${params.className || '-'}\n\n` +
    `Informasi Presensi Putra/Putri Anda:\n` +
    `• *Status:* *${params.status}*\n` +
    `• *Tanggal:* ${params.date}\n` +
    `• *Pukul:* ${params.time} WIB\n\n` +
    `_Pesan otomatis dikirim oleh Sistem Presensi SMP Negeri 1 Ngawen._`;

  try {
    const body = new URLSearchParams();
    body.set('target', targetPhone);
    body.set('message', message);

    const response = await fetch('https://api.fonnte.com/send', {
      method: 'POST',
      headers: {
        Authorization: cleanToken,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const result = (await response.json().catch(() => null)) as {
      status?: boolean | string | number;
      reason?: string;
      message?: string;
    } | null;

    if (
      result &&
      (result.status === true || result.status === 'true' || result.status === 1)
    ) {
      return 'WhatsApp Terkirim';
    }

    const reason = result?.reason || result?.message || `HTTP ${response.status}`;
    return `Gagal WA: ${reason}`;
  } catch (error) {
    console.error('Fonnte WhatsApp send failed:', error);
    return 'Gagal WA: Koneksi gateway bermasalah';
  }
}
