import { useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Upload,
  Volume2,
  XCircle,
} from 'lucide-react';
import { getFriendlyFirestoreError } from '../firebase.ts';
import type { SoundConfig } from '../types.ts';
import { api, UnauthorizedError } from '../utils/api.ts';
import { playBeep, speakText } from '../utils/audio.ts';
import { syncSchoolLogoToCloudWithStatus } from '../utils/firestoreSync.ts';
import { prepareLogoDataUrl } from '../utils/logo.ts';

type StatusTone = 'success' | 'warning' | 'error';

interface AdminLogoTabProps {
  token: string;
  logoUrl: string | null;
  onLogoChange: (nextLogo: string | null) => void;
  onUnauthorized: () => void;
}

export function AdminLogoTab({
  token,
  logoUrl,
  onLogoChange,
  onUnauthorized,
}: AdminLogoTabProps) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: StatusTone } | null>(null);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    setStatusMsg({ text: 'Memproses dan menyimpan logo...', tone: 'success' });

    try {
      const { dataUrl, compressed } = await prepareLogoDataUrl(file);
      const res = await api.saveSchoolLogo(token, dataUrl);
      if (res.success) {
        const nextLogo = res.logoData ?? dataUrl;
        onLogoChange(nextLogo);
        const compressNote = compressed ? ' (gambar otomatis dikompresi)' : '';
        try {
          const syncStatus = await syncSchoolLogoToCloudWithStatus(nextLogo);
          if (syncStatus === 'synced') {
            setStatusMsg({
              text: `${res.message}${compressNote} (tersinkronisasi ke Cloud Firestore).`,
              tone: 'success',
            });
          } else if (syncStatus === 'unauthenticated') {
            setStatusMsg({
              text: `${res.message}${compressNote} — namun hanya tersimpan di server URL ini. Masuk Google di Admin Utama → Cloud & Backup agar logo tampil di semua URL dan tidak kembali ke logo lama saat dimuat ulang.`,
              tone: 'warning',
            });
          } else {
            setStatusMsg({
              text: `${res.message}${compressNote} — namun akun Google ini belum diizinkan mengubah logo bersama. Minta admin utama menambahkan email Anda di Email Google Tambahan.`,
              tone: 'warning',
            });
          }
        } catch (cloudErr) {
          setStatusMsg({
            text: `${res.message}${compressNote} — namun gagal sinkron ke Cloud: ${getFriendlyFirestoreError(cloudErr)}`,
            tone: 'warning',
          });
        }
      } else {
        setStatusMsg({ text: res.message || 'Gagal menyimpan logo.', tone: 'error' });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      const message = err instanceof Error ? err.message : 'Gagal memproses atau menyimpan logo.';
      setStatusMsg({ text: message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.saveSchoolLogo(token, null);
      if (res.success) {
        onLogoChange(null);
        try {
          const syncStatus = await syncSchoolLogoToCloudWithStatus(null);
          if (syncStatus === 'synced') {
            setStatusMsg({
              text: `${res.message} (tersinkronisasi ke Cloud Firestore).`,
              tone: 'success',
            });
          } else if (syncStatus === 'unauthenticated') {
            setStatusMsg({
              text: `${res.message} — namun hanya tersimpan di server URL ini. Masuk Google di Admin Utama → Cloud & Backup agar perubahan tampil di semua URL.`,
              tone: 'warning',
            });
          } else {
            setStatusMsg({
              text: `${res.message} — namun akun Google ini belum diizinkan mengubah logo bersama. Minta admin utama menambahkan email Anda di Email Google Tambahan.`,
              tone: 'warning',
            });
          }
        } catch (cloudErr) {
          setStatusMsg({
            text: `${res.message} — namun gagal sinkron ke Cloud: ${getFriendlyFirestoreError(cloudErr)}`,
            tone: 'warning',
          });
        }
      } else {
        setStatusMsg({ text: res.message || 'Gagal mereset logo.', tone: 'error' });
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setStatusMsg({ text: 'Gagal menghubungi server.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6 no-print">
      <div className="flex items-start gap-3 border-b border-slate-800 pb-4">
        <ImageIcon className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
        <div>
          <h3 className="text-base font-bold text-slate-100">Pengaturan Logo Sekolah</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Logo yang disimpan akan muncul pada header aplikasi dan cetakan Kartu Presensi Siswa.
            Gambar berukuran besar (hingga 10 MB) akan dikompresi otomatis.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center bg-slate-950 p-6 rounded-xl border border-slate-800">
        <div className="flex flex-col items-center justify-center gap-3 md:border-r md:border-slate-800 md:pr-6">
          <span className="text-xs font-medium text-slate-400">Pratinjau Logo Aktif</span>
          <div
            className={`w-28 h-28 rounded-xl p-2 flex items-center justify-center overflow-hidden ${
              logoUrl ? 'bg-transparent' : 'bg-slate-900'
            }`}
          >
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Logo Sekolah"
                referrerPolicy="no-referrer"
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <span className="font-extrabold text-amber-400 text-xl tracking-tight">LOGO</span>
            )}
          </div>
          {statusMsg && (
            <span
              className={`text-xs font-medium text-center leading-relaxed ${
                statusMsg.tone === 'error'
                  ? 'text-rose-400'
                  : statusMsg.tone === 'warning'
                    ? 'text-amber-300'
                    : 'text-emerald-400'
              }`}
            >
              {statusMsg.text}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <label className="bg-amber-600 hover:bg-amber-500 text-white px-4 py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            <span>Unggah &amp; Simpan Logo Baru (PNG / JPG / WEBP)</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
              disabled={busy}
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
          </label>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReset()}
            className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-4 py-2.5 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Kembalikan ke Default &quot;LOGO&quot;</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface AdminSoundTabProps {
  soundConfig: SoundConfig;
  onUpdateSoundConfig: (next: SoundConfig) => void;
}

export function AdminSoundTab({ soundConfig, onUpdateSoundConfig }: AdminSoundTabProps) {
  const [testMsg, setTestMsg] = useState('');

  const handleTestSuccess = () => {
    playBeep(true, soundConfig.beepEnabled);
    speakText('Abdul Kurnia, Hadir Masuk', soundConfig.speechEnabled);
    setTestMsg('Memutar tes suara presensi berhasil...');
  };

  const handleTestError = () => {
    playBeep(false, soundConfig.beepEnabled);
    speakText('Data tidak dikenali', soundConfig.speechEnabled);
    setTestMsg('Memutar tes suara peringatan...');
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6 no-print">
      <div className="flex items-start gap-3 border-b border-slate-800 pb-4">
        <Volume2 className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
        <div>
          <h3 className="text-base font-bold text-slate-100">Pengaturan Suara Presensi</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Atur ucapan suara nama siswa, efek bunyi beep, dan uji speaker perangkat.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-950 p-6 rounded-xl border border-slate-800">
        <div className="space-y-3">
          <h4 className="text-xs font-bold text-amber-400 uppercase tracking-wider">
            Status Fitur Audio
          </h4>

          <label className="flex items-center justify-between bg-slate-900 p-4 rounded-xl border border-slate-800 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-slate-100 block">
                Suara Ucapan Nama (TTS)
              </span>
              <span className="text-xs text-slate-400">
                Membacakan nama siswa saat presensi berhasil
              </span>
            </div>
            <input
              type="checkbox"
              checked={soundConfig.speechEnabled}
              onChange={(e) =>
                onUpdateSoundConfig({ ...soundConfig, speechEnabled: e.target.checked })
              }
              className="w-4 h-4 accent-emerald-500 cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between bg-slate-900 p-4 rounded-xl border border-slate-800 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-slate-100 block">Efek Suara Beep</span>
              <span className="text-xs text-slate-400">
                Bunyi beep singkat untuk tanda sukses atau ditolak
              </span>
            </div>
            <input
              type="checkbox"
              checked={soundConfig.beepEnabled}
              onChange={(e) =>
                onUpdateSoundConfig({ ...soundConfig, beepEnabled: e.target.checked })
              }
              className="w-4 h-4 accent-emerald-500 cursor-pointer"
            />
          </label>
        </div>

        <div className="space-y-3">
          <h4 className="text-xs font-bold text-amber-400 uppercase tracking-wider">
            Uji Coba Speaker
          </h4>
          <p className="text-xs text-slate-400">
            Klik salah satu tombol berikut untuk memeriksa output suara perangkat Anda.
          </p>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={handleTestSuccess}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Tes Suara Presensi Berhasil</span>
            </button>

            <button
              type="button"
              onClick={handleTestError}
              className="w-full bg-rose-600 hover:bg-rose-500 text-white font-bold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <XCircle className="w-4 h-4" />
              <span>Tes Suara Peringatan / Ditolak</span>
            </button>
          </div>

          {testMsg && <p className="text-xs text-slate-300 text-center pt-1">{testMsg}</p>}
        </div>
      </div>
    </div>
  );
}
