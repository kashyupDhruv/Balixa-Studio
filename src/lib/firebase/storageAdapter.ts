export const MAX_INLINE_IMAGE_BYTES = 350 * 1024; // 350 KB raw file (~467 KB base64) — safely inside 1 MB Firestore doc limit
const ALLOWED_INLINE_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export interface StoredFileResult {
  mode: 'inline_firestore' | 'external_url';
  url: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export interface ExternalStorageAdapter {
  name: string;
  upload(file: File, folder: string): Promise<StoredFileResult>;
}

let activeExternalAdapter: ExternalStorageAdapter | null = null;

/**
 * Allows connecting an external object storage provider later (e.g., Firebase Storage,
 * Cloudflare R2, S3, or Cloudinary) without changing calling components.
 */
export function registerExternalStorageAdapter(adapter: ExternalStorageAdapter | null): void {
  activeExternalAdapter = adapter;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Unable to read file contents.'));
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

async function compressImageIfNeeded(file: File): Promise<string> {
  const dataUrl = await readFileAsDataUrl(file);
  if (dataUrl.length <= 480_000) return dataUrl;
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('Image exceeds the free Firestore inline limit (350 KB). Please resize the image or configure an external storage adapter.');
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 960;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Unable to compress image in this browser.'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const compressed = canvas.toDataURL('image/jpeg', 0.72);
      if (compressed.length > 480_000) {
        reject(
          new Error(
            'Image is still larger than the safe Firestore inline limit (350 KB). Please upload a smaller image or connect external storage.'
          )
        );
        return;
      }
      resolve(compressed);
    };
    img.onerror = () => reject(new Error('Could not decode image file for compression.'));
    img.src = dataUrl;
  });
}

/**
 * Spark-plan-compatible file handler:
 * - Never depends on Firebase Storage.
 * - Stores small images (<= 350 KB after optional compression) inline as Base64 data URLs.
 * - Explicitly rejects large PDFs, ZIPs, videos, or oversized images so the app never fakes an upload.
 */
export async function storeFileSafely(file: File, folder: string): Promise<StoredFileResult> {
  if (activeExternalAdapter) {
    return activeExternalAdapter.upload(file, folder);
  }

  const mime = (file.type || 'application/octet-stream').toLowerCase();
  if (ALLOWED_INLINE_IMAGE_TYPES.has(mime)) {
    if (file.size > 4 * 1024 * 1024) {
      throw new Error(
        `Image "${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Without external storage, images must be under 4 MB (stored compressed at <= 350 KB).`
      );
    }
    const url = await compressImageIfNeeded(file);
    return {
      mode: 'inline_firestore',
      url,
      fileName: file.name,
      mimeType: mime === 'image/jpg' ? 'image/jpeg' : url.startsWith('data:image/jpeg') ? 'image/jpeg' : mime,
      fileSize: file.size,
    };
  }

  if (file.size <= MAX_INLINE_IMAGE_BYTES && mime === 'application/pdf') {
    const url = await readFileAsDataUrl(file);
    if (url.length <= 480_000) {
      return {
        mode: 'inline_firestore',
        url,
        fileName: file.name,
        mimeType: mime,
        fileSize: file.size,
      };
    }
  }

  throw new Error(
    `Cannot store "${file.name}" (${(file.size / 1024).toFixed(0)} KB, ${mime}) directly in Firestore. ` +
      'To stay on the Firebase Spark (Free) plan without Firebase Storage, only small images (<= 350 KB) or tiny PDFs (<= 350 KB) are stored inline. ' +
      'Please paste an external file link (Google Drive/URL) or connect an external storage adapter later.'
  );
}
