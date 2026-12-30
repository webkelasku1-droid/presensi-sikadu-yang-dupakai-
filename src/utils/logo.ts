const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

const ALLOWED_EXTENSIONS = /\.(png|jpe?g|webp|gif)$/i;

// Stay comfortably under server (520_000) and Firestore rules (520_000) data URL limits
const TARGET_MAX_DATA_URL_LENGTH = 460_000;
const MAX_SOURCE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB input before auto-compression
const MAX_DIMENSION_STEPS = [512, 384, 288, 224, 160];

function normalizeImageMime(file: File): string | null {
  const rawType = (file.type || '').trim().toLowerCase();
  if (rawType === 'image/x-png') return 'image/png';
  if (rawType === 'image/pjpeg') return 'image/jpeg';
  if (ALLOWED_MIME_TYPES.has(rawType)) return rawType;
  if (!rawType && ALLOWED_EXTENSIONS.test(file.name || '')) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext === 'png') return 'image/png';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
  }
  return null;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar dari perangkat.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('File gambar tidak dapat diproses.'));
    img.src = src;
  });
}

function normalizeDataUrlMimePrefix(dataUrl: string, mime: string): string {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl;
  const base64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
  const normalizedMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
  return `data:${normalizedMime};base64,${base64}`;
}

export async function prepareLogoDataUrl(file: File): Promise<{
  dataUrl: string;
  compressed: boolean;
}> {
  const mime = normalizeImageMime(file);
  if (!mime) {
    throw new Error('Format gambar harus PNG, JPG, WEBP, atau GIF.');
  }
  if (file.size <= 0) {
    throw new Error('File gambar kosong atau tidak valid.');
  }
  if (file.size > MAX_SOURCE_FILE_BYTES) {
    throw new Error('Ukuran file sumber maksimal 10 MB.');
  }

  const rawDataUrl = normalizeDataUrlMimePrefix(await readFileAsDataUrl(file), mime);
  if (rawDataUrl.length <= TARGET_MAX_DATA_URL_LENGTH) {
    return { dataUrl: rawDataUrl, compressed: false };
  }

  // Automatically resize/compress oversized images so they fit cleanly in server & Firestore
  const img = await loadImage(rawDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error('Dimensi gambar tidak valid.');
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser tidak mendukung kompresi gambar otomatis. Gunakan file di bawah 320 KB.');
  }

  const formatCandidates: Array<{ mime: string; qualities: number[] }> = [
    { mime: 'image/webp', qualities: [0.9, 0.82, 0.72, 0.6] },
    { mime: 'image/png', qualities: [1] },
    { mime: 'image/jpeg', qualities: [0.88, 0.78, 0.66, 0.55] },
  ];

  for (const maxDim of MAX_DIMENSION_STEPS) {
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));
    canvas.width = targetW;
    canvas.height = targetH;

    for (const candidate of formatCandidates) {
      for (const quality of candidate.qualities) {
        ctx.clearRect(0, 0, targetW, targetH);
        if (candidate.mime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const encoded = canvas.toDataURL(candidate.mime, quality);
        if (encoded.startsWith(`data:${candidate.mime};base64,`) && encoded.length <= TARGET_MAX_DATA_URL_LENGTH) {
          return { dataUrl: encoded, compressed: true };
        }
      }
    }
  }

  throw new Error('Gambar logo masih terlalu besar setelah dikompresi. Gunakan gambar PNG/JPG/WEBP yang lebih kecil.');
}
