import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UserRole } from '../shared/types';

function isReadOnlyRuntime(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NETLIFY ||
      process.env.READONLY_RUNTIME
  );
}

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
let runtimeDbSigningSecret: string | null = null;

export function setRuntimeSigningSecret(secret: string): void {
  if (secret && secret.trim().length >= 16) {
    runtimeDbSigningSecret = secret.trim();
  }
}

function getSigningSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  if (runtimeDbSigningSecret) return runtimeDbSigningSecret;
  const dbSeed =
    process.env.DATABASE_URL?.trim() ||
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.POSTGRES_URL?.trim();
  if (dbSeed) {
    return crypto.createHmac('sha256', 'bf-session-key-v1').update(dbSeed).digest('hex');
  }
  return EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (typeof password !== 'string' || typeof storedHash !== 'string' || !storedHash) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex)) return false;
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

export function getPrivateStorageRoot(): string {
  if (!isReadOnlyRuntime()) {
    return path.resolve(process.cwd(), 'storage', 'private');
  }
  return path.join(os.tmpdir(), 'balixa-storage', 'private');
}

export const PRIVATE_STORAGE_ROOT = getPrivateStorageRoot();

export function ensureStorageDirs(): void {
  const subdirs = [
    'payments',
    'fee_screenshots',
    'projects',
    'notes',
    'lesson_attachments',
    'student_photos',
    'gallery',
  ] as const;
  const activeRoot = getPrivateStorageRoot();
  fs.mkdirSync(activeRoot, { recursive: true });
  for (const dir of subdirs) {
    fs.mkdirSync(path.join(activeRoot, dir), { recursive: true });
  }

  // Copy bundled storage assets into writable /tmp on first serverless cold start if present
  if (isReadOnlyRuntime()) {
    const bundledRoot = path.resolve(process.cwd(), 'storage', 'private');
    for (const dir of subdirs) {
      const srcDir = path.join(bundledRoot, dir);
      const dstDir = path.join(activeRoot, dir);
      if (fs.existsSync(srcDir)) {
        for (const entry of fs.readdirSync(srcDir)) {
          const srcFile = path.join(srcDir, entry);
          const dstFile = path.join(dstDir, entry);
          if (fs.statSync(srcFile).isFile() && !fs.existsSync(dstFile)) {
            fs.copyFileSync(srcFile, dstFile);
          }
        }
      }
    }
  }
}

export function resolvePrivateStoragePath(
  subDir: 'payments' | 'fee_screenshots' | 'projects' | 'notes' | 'lesson_attachments' | 'student_photos' | 'gallery',
  filename: string
): string {
  const baseDir = path.resolve(getPrivateStorageRoot(), subDir);
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path traversal attempt');
  }
  return resolved;
}

export function verifyRazorpaySignature(
  payload: string,
  providedSignature: string,
  secret: string
): boolean {
  if (!payload || !providedSignature || !secret) return false;
  try {
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    const a = Buffer.from(providedSignature.trim(), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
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
