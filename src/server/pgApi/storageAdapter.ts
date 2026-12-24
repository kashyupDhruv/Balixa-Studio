export const MAX_INLINE_FILE_BYTES = 4 * 1024 * 1024; // 4 MB safely stored in PostgreSQL JSONB

const ALLOWED_UPLOAD_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/x-zip-compressed',
]);

export interface StoredFileResult {
  mode: 'postgres_inline' | 'external_url';
  url: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export async function storeFileSafely(file: File, _folder: string): Promise<StoredFileResult> {
  const rawMime = (file.type || 'application/octet-stream').toLowerCase();
  const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  if (!ALLOWED_UPLOAD_TYPES.has(rawMime)) {
    throw new Error(`Unsupported file type "${rawMime}" for "${file.name}". Allowed: images, PDF, TXT, CSV, ZIP.`);
  }
  if (file.size > MAX_INLINE_FILE_BYTES) {
    throw new Error(
      `File "${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Direct uploads must be 4 MB or smaller.`
    );
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const base64 = buffer.toString('base64');
  return {
    mode: 'postgres_inline',
    url: `data:${mime};base64,${base64}`,
    fileName: file.name,
    mimeType: mime,
    fileSize: file.size,
  };
}
