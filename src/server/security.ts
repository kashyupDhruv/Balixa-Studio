import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { UserRole } from '../shared/types';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface SessionPayload {
  sub: number;
  role: UserRole;
  identifier: string;
  exp: number;
  iat: number;
}

export interface StudentSessionRow extends Record<string, unknown> {
  id: number;
  student_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  status: string;
  valid_from: string;
  valid_until: string;
  must_change_password: number;
  archived_at?: string | null;
}

export interface AdminSessionRow {
  id: number;
  email: string;
  name: string;
  role: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      session?: SessionPayload;
      studentRow?: StudentSessionRow;
      adminRow?: AdminSessionRow;
    }
  }
}

export function createSessionToken(payload: Omit<SessionPayload, 'iat' | 'exp'>, ttlHours = 12): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: SessionPayload = {
    ...payload,
    iat: now,
    exp: now + ttlHours * 3600,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed || typeof parsed.sub !== 'number' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < now) return null;
    if (parsed.role !== 'student' && parsed.role !== 'admin') return null;
    return parsed;
  } catch {
    return null;
  }
}

export const PRIVATE_STORAGE_ROOT = path.resolve(process.cwd(), 'storage', 'private');

export function ensureStorageDirs(): void {
  const subdirs = ['payments', 'fee_screenshots', 'projects', 'notes', 'lesson_attachments'];
  fs.mkdirSync(PRIVATE_STORAGE_ROOT, { recursive: true });
  for (const dir of subdirs) {
    fs.mkdirSync(path.join(PRIVATE_STORAGE_ROOT, dir), { recursive: true });
  }
}

export function resolvePrivateStoragePath(
  subDir: 'payments' | 'fee_screenshots' | 'projects' | 'notes' | 'lesson_attachments',
  filename: string
): string {
  const baseDir = path.resolve(PRIVATE_STORAGE_ROOT, subDir);
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path traversal attempt');
  }
  return resolved;
}

const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const timestamps = rateBuckets.get(key) ?? [];
  const active = timestamps.filter((t) => now - t < windowMs);
  if (active.length >= maxRequests) {
    rateBuckets.set(key, active);
    return false;
  }
  active.push(now);
  rateBuckets.set(key, active);
  return true;
}
