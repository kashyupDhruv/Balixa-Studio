import {
  doc,
  runTransaction,
  serverTimestamp,
  type DocumentData,
} from 'firebase/firestore';
import { COLLECTIONS } from './collections';
import { db } from './config';

export function nowIso(): string {
  return new Date().toISOString();
}

export function normalizeCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

export function safeSlug(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

export function safeDocId(raw: string | number): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  return clean || `doc_${Date.now()}`;
}

export function generateClientNumericId(): number {
  return Date.now() * 1000 + Math.floor(Math.random() * 999);
}

export async function nextAdminNumericId(counterName: string): Promise<number> {
  const ref = doc(db, COLLECTIONS.counters, safeDocId(counterName));
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists() ? Number((snap.data() as { value?: number }).value || 0) : 0;
    const next = current + 1;
    tx.set(ref, { value: next });
    return next;
  });
}

export function cleanForFirestore<T extends Record<string, unknown>>(obj: T): DocumentData {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function withTimestamps(data: Record<string, unknown>, isCreate = true): DocumentData {
  const cleaned = cleanForFirestore(data);
  const iso = nowIso();
  if (isCreate && !cleaned.created_at) {
    cleaned.created_at = iso;
  }
  cleaned.updated_at = iso;
  cleaned._server_updated_at = serverTimestamp();
  if (isCreate) {
    cleaned._server_created_at = serverTimestamp();
  }
  return cleaned;
}

export function safeJsonParse<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value as T;
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return fallback;
  }
}

export function computeDaysRemaining(validUntil: string | null | undefined): number {
  if (!validUntil) return 0;
  const end = new Date(validUntil).getTime();
  if (!Number.isFinite(end)) return 0;
  const diff = Math.ceil((end - Date.now()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

export function isExpiredDate(validUntil: string | null | undefined): boolean {
  if (!validUntil) return false;
  const end = new Date(`${validUntil.slice(0, 10)}T23:59:59.999Z`).getTime();
  if (!Number.isFinite(end)) return false;
  return Date.now() > end;
}

export function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsvBlob(headers: string[], rows: Array<Array<unknown>>): Blob {
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ];
  return new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

export function parseCsvText(csv: string): Array<Record<string, string>> {
  const lines = csv
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]);
  return lines.slice(1).map((line) => {
    const vals = splitLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = vals[idx] ?? '';
    });
    return row;
  });
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function dataUrlToBlob(
  dataUrl: string,
  fallbackMime = 'application/octet-stream'
): { blob: Blob; mimeType: string } {
  const parts = dataUrl.split(',');
  if (parts.length < 2) {
    return { blob: new Blob([dataUrl], { type: fallbackMime }), mimeType: fallbackMime };
  }
  const meta = parts[0];
  const base64 = parts.slice(1).join(',');
  const mimeMatch = meta.match(/^data:([^;]+);base64/i);
  const mimeType = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = typeof atob === 'function' ? atob(base64) : Buffer.from(base64, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { blob: new Blob([bytes], { type: mimeType }), mimeType };
}

export function makePrintableHtmlBlob(title: string, bodyHtml: string): Blob {
  const safeTitle = escapeHtml(title);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #142B50; margin: 32px; line-height: 1.5; }
  h1 { margin: 0 0 8px; font-size: 22px; border-bottom: 2px solid #D6AD55; padding-bottom: 8px; }
  .meta { font-size: 12px; color: #5f6672; margin-bottom: 20px; }
  .card { border: 1px solid #d9d6cc; border-radius: 12px; padding: 18px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { border: 1px solid #e2dfd7; padding: 8px 10px; text-align: left; }
  th { background: #f6f5f1; }
  @media print { button { display: none; } }
</style>
</head>
<body>
  <h1>${safeTitle}</h1>
  <div class="meta">Bright Future Computer Training Centre · Contact: 9992369151 · Generated ${escapeHtml(new Date().toLocaleString())}</div>
  ${bodyHtml}
  <p style="margin-top:24px"><button onclick="window.print()">Print / Save as PDF</button></p>
</body>
</html>`;
  return new Blob([html], { type: 'text/html;charset=utf-8' });
}

export function parseNumberId(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function randomToken(prefix = 'BF'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 12; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${out}`;
}
