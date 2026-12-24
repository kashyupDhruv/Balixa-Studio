import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { queryPg, withPgTransaction } from '../postgres/client';
import { collection, doc, getDoc, getDocs, limit, query, setDoc, where } from '../postgres/store';
import {
  createSessionToken,
  hashPassword,
  verifyPassword,
  verifySessionToken,
  type SessionPayload,
} from '../security';
import { COLLECTIONS } from './collections';
import { computeDaysRemaining, isExpiredDate, normalizeCode, nowIso, safeDocId, withTimestamps } from './helpers';

export const SESSION_COOKIE_NAME = 'bf_pg_session';
export const DEFAULT_ADMIN_EMAIL = 'devilkashyup@gmail.com';

export interface ActiveAdminContext {
  uid: string;
  email: string;
  name: string;
  role: string;
  id: number;
}

export interface ActiveStudentContext {
  uid: string;
  docId: string;
  profile: Record<string, unknown>;
}

interface AuthCredentialRow extends Record<string, unknown> {
  id: string | number;
  role: 'admin' | 'student';
  identifier: string;
  email: string | null;
  password_hash: string;
  display_name: string | null;
  admin_role: string | null;
  student_pk: string | number | null;
  status: string;
  must_change_password: boolean;
}

function constantTimeTextEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function extractTokenFromRequest(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const t = authHeader.slice(7).trim();
    if (t) return { token: t, viaCookie: false };
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

export function setSessionCookie(res: Response, token: string): void {
  const secure = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'Max-Age=43200',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res: Response): void {
  const secure = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function getEnvAdminOverride(): { email: string; password: string } | null {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (password && password.length >= 6) {
    return { email: email || DEFAULT_ADMIN_EMAIL.toLowerCase(), password };
  }
  return null;
}

export async function getAdminStatus(): Promise<{ needsSetup: boolean; adminEmailHint: string }> {
  if (getEnvAdminOverride()) {
    return { needsSetup: false, adminEmailHint: process.env.ADMIN_EMAIL?.trim() || DEFAULT_ADMIN_EMAIL };
  }
  const res = await queryPg<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM auth_credentials WHERE role = 'admin' AND status = 'active'`
  );
  const count = Number(res.rows[0]?.cnt || 0);
  return {
    needsSetup: count === 0,
    adminEmailHint: DEFAULT_ADMIN_EMAIL,
  };
}

export async function claimFirstAdmin(
  emailRaw: string,
  nameRaw: string,
  password: string
): Promise<{ token: string; admin: ActiveAdminContext }> {
  if (getEnvAdminOverride()) {
    throw new Error('Admin credentials are already configured via environment secrets.');
  }
  const email = String(emailRaw || '').trim().toLowerCase();
  if (!email || !email.includes('@')) throw new Error('Enter a valid administrator email address.');
  if (!password || password.length < 8) throw new Error('Choose a password of at least 8 characters.');
  const name = String(nameRaw || 'Institute Administrator').trim() || 'Institute Administrator';

  const status = await getAdminStatus();
  if (!status.needsSetup) {
    throw new Error('An administrator account has already been configured. Please sign in.');
  }

  const hash = hashPassword(password);
  const row = await withPgTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(728391045)`);
    const existing = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM auth_credentials WHERE role = 'admin' AND status = 'active'`
    );
    if (Number(existing.rows[0]?.cnt || 0) > 0) {
      throw new Error('An administrator account has already been configured. Please sign in.');
    }
    const inserted = await client.query<AuthCredentialRow>(
      `INSERT INTO auth_credentials (role, identifier, email, password_hash, display_name, admin_role, status, must_change_password)
       VALUES ('admin', $1, $1, $2, $3, 'super_admin', 'active', FALSE)
       ON CONFLICT (role, identifier) DO NOTHING
       RETURNING *`,
      [email, hash, name]
    );
    if (inserted.rows.length === 0) {
      throw new Error('An administrator account already exists. Please sign in.');
    }
    return inserted.rows[0];
  });
  const adminId = Number(row.id);

  await setDoc(
    doc(
      { kind: 'postgres' },
      COLLECTIONS.admins,
      safeDocId(email.replace(/[^a-zA-Z0-9]/g, '_'))
    ),
    withTimestamps({
      id: adminId,
      email,
      name,
      role: 'super_admin',
      status: 'active',
    })
  );

  const admin: ActiveAdminContext = {
    uid: `admin_${adminId}`,
    id: adminId,
    email,
    name,
    role: 'super_admin',
  };
  const token = createSessionToken({ sub: adminId, role: 'admin', identifier: email });
  return { token, admin };
}

export async function loginAdmin(
  emailRaw: string,
  password: string
): Promise<{ token: string; admin: ActiveAdminContext }> {
  const email = String(emailRaw || '').trim().toLowerCase();
  if (!email || !password) throw new Error('Enter your administrator email and password.');

  const res = await queryPg<AuthCredentialRow>(
    `SELECT * FROM auth_credentials WHERE role = 'admin' AND (LOWER(identifier) = $1 OR LOWER(email) = $1) LIMIT 1`,
    [email]
  );
  if (res.rows.length === 0) {
    const countRes = await queryPg<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM auth_credentials WHERE role = 'admin' AND status = 'active'`
    );
    const hasDbAdmins = Number(countRes.rows[0]?.cnt || 0) > 0;
    const envOverride = !hasDbAdmins ? getEnvAdminOverride() : null;
    if (envOverride && email === envOverride.email && constantTimeTextEqual(password, envOverride.password)) {
      const admin: ActiveAdminContext = {
        uid: 'admin_env',
        id: 1,
        email,
        name: 'Bright Future Admin',
        role: 'super_admin',
      };
      const token = createSessionToken({ sub: 1, role: 'admin', identifier: email });
      return { token, admin };
    }
    throw new Error('Invalid administrator email or password.');
  }
  const row = res.rows[0];
  if (String(row.status).toLowerCase() !== 'active') {
    throw new Error('This administrator account is inactive.');
  }
  if (!verifyPassword(password, row.password_hash)) {
    throw new Error('Invalid administrator email or password.');
  }
  const adminId = Number(row.id);
  const admin: ActiveAdminContext = {
    uid: `admin_${adminId}`,
    id: adminId,
    email: row.email || row.identifier,
    name: row.display_name || 'Administrator',
    role: row.admin_role || 'admin',
  };
  const token = createSessionToken({ sub: adminId, role: 'admin', identifier: admin.email });
  return { token, admin };
}

export async function provisionStudentCredential(
  studentPk: number,
  studentCode: string,
  emailRaw: string | null,
  password: string,
  fullName: string,
  mustChangePassword = true
): Promise<{ uid: string; email: string }> {
  const code = normalizeCode(studentCode);
  const cleanEmail = emailRaw && emailRaw.includes('@') ? emailRaw.trim().toLowerCase() : null;
  const identifier = cleanEmail || code.toLowerCase();
  const hash = hashPassword(password);

  await queryPg(
    `INSERT INTO auth_credentials (role, identifier, email, password_hash, display_name, student_pk, status, must_change_password)
     VALUES ('student', $1, $2, $3, $4, $5, 'active', $6)
     ON CONFLICT (role, identifier)
     DO UPDATE SET
       email = COALESCE(EXCLUDED.email, auth_credentials.email),
       password_hash = EXCLUDED.password_hash,
       display_name = EXCLUDED.display_name,
       student_pk = EXCLUDED.student_pk,
       status = 'active',
       must_change_password = EXCLUDED.must_change_password,
       updated_at = NOW()`,
    [identifier, cleanEmail, hash, fullName, studentPk, mustChangePassword]
  );
  return { uid: `student_${studentPk}`, email: cleanEmail || '' };
}

export async function setStudentPasswordByAdmin(studentPk: number, newPassword: string): Promise<void> {
  if (!newPassword || newPassword.length < 6) {
    throw new Error('Temporary password must be at least 6 characters.');
  }
  const hash = hashPassword(newPassword);
  const updated = await queryPg(
    `UPDATE auth_credentials SET password_hash = $1, must_change_password = TRUE, updated_at = NOW() WHERE role = 'student' AND student_pk = $2 RETURNING id`,
    [hash, studentPk]
  );
  if (updated.rows.length === 0) {
    const snap = await getDoc(doc({ kind: 'postgres' }, COLLECTIONS.students, safeDocId(String(studentPk))));
    if (!snap.exists()) throw new Error('Student record not found.');
    const sd = snap.data() as Record<string, unknown>;
    await provisionStudentCredential(
      studentPk,
      String(sd.student_id || studentPk),
      sd.email ? String(sd.email) : null,
      newPassword,
      String(sd.full_name || 'Student'),
      true
    );
  }
}

export async function loginStudent(
  identifierRaw: string,
  password: string
): Promise<{ token: string; student: Record<string, unknown> }> {
  const trimmed = String(identifierRaw || '').trim();
  if (!trimmed || !password) throw new Error('Enter your Student ID or email and password.');

  const lower = trimmed.toLowerCase();
  const code = normalizeCode(trimmed);
  let studentDoc: Record<string, unknown> | null = null;
  let cred: AuthCredentialRow | null = null;

  const credRes = await queryPg<AuthCredentialRow>(
    `SELECT * FROM auth_credentials WHERE role = 'student' AND (LOWER(identifier) = $1 OR LOWER(email) = $1 OR UPPER(identifier) = $2) LIMIT 1`,
    [lower, code]
  );
  if (credRes.rows.length > 0) {
    cred = credRes.rows[0];
  } else {
    // Also lookup by studentCodes or student email in app_documents
    const codeSnap = code
      ? await getDoc(doc({ kind: 'postgres' }, COLLECTIONS.studentCodes, safeDocId(code)))
      : null;
    if (codeSnap?.exists()) {
      const spk = Number((codeSnap.data() as { student_pk?: number }).student_pk || 0);
      if (spk > 0) {
        const byPk = await queryPg<AuthCredentialRow>(
          `SELECT * FROM auth_credentials WHERE role = 'student' AND student_pk = $1 LIMIT 1`,
          [spk]
        );
        if (byPk.rows.length > 0) cred = byPk.rows[0];
      }
    }
  }

  if (!cred || !verifyPassword(password, cred.password_hash)) {
    throw new Error('Invalid Student ID/email or password.');
  }

  const spk = Number(cred.student_pk || 0);
  if (spk > 0) {
    const snap = await getDoc(doc({ kind: 'postgres' }, COLLECTIONS.students, safeDocId(String(spk))));
    if (snap.exists()) studentDoc = snap.data() as Record<string, unknown>;
  }
  if (!studentDoc) {
    const q = await getDocs(
      query(collection({ kind: 'postgres' }, COLLECTIONS.students), where('email', '==', lower), limit(1))
    );
    if (!q.empty) studentDoc = q.docs[0].data() as Record<string, unknown>;
  }
  if (!studentDoc) {
    throw new Error('Student profile was not found. Contact administration.');
  }

  if (studentDoc.archived_at) {
    throw new Error('This student account has been archived. Contact administration to restore access.');
  }
  const st = String(studentDoc.status || 'active').toLowerCase();
  if (st !== 'active') {
    throw new Error(`This student account is currently ${st}. Contact administration.`);
  }
  if (isExpiredDate(studentDoc.valid_until ? String(studentDoc.valid_until) : null)) {
    throw new Error('This student account validity period has expired. Contact administration to renew.');
  }

  const studentIdNum = Number(studentDoc.id || spk);
  const profile: Record<string, unknown> = {
    ...studentDoc,
    id: studentIdNum,
    must_change_password: cred.must_change_password ? 1 : Number(studentDoc.must_change_password || 0),
    days_remaining: computeDaysRemaining(studentDoc.valid_until ? String(studentDoc.valid_until) : null),
  };

  const token = createSessionToken({
    sub: studentIdNum,
    role: 'student',
    identifier: String(studentDoc.student_id || lower),
  });
  return { token, student: profile };
}

export async function updatePortalPasswordPg(
  session: SessionPayload,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (!newPassword || newPassword.length < 8) {
    throw new Error('New password must be at least 8 characters long.');
  }
  if (session.role === 'admin') {
    if (getEnvAdminOverride()) {
      throw new Error('Admin password is managed by server environment secrets.');
    }
    const res = await queryPg<AuthCredentialRow>(
      `SELECT * FROM auth_credentials WHERE role = 'admin' AND id = $1 LIMIT 1`,
      [session.sub]
    );
    if (res.rows.length === 0) throw new Error('Admin account not found.');
    if (!verifyPassword(currentPassword, res.rows[0].password_hash)) {
      throw new Error('Current password is incorrect.');
    }
    await queryPg(
      `UPDATE auth_credentials SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
      [hashPassword(newPassword), session.sub]
    );
    return;
  }

  const res = await queryPg<AuthCredentialRow>(
    `SELECT * FROM auth_credentials WHERE role = 'student' AND student_pk = $1 LIMIT 1`,
    [session.sub]
  );
  if (res.rows.length === 0) throw new Error('Student login account not found.');
  if (!verifyPassword(currentPassword, res.rows[0].password_hash)) {
    throw new Error('Current password is incorrect.');
  }
  await queryPg(
    `UPDATE auth_credentials SET password_hash = $1, must_change_password = FALSE, updated_at = NOW() WHERE id = $2`,
    [hashPassword(newPassword), res.rows[0].id]
  );
  const snap = await getDoc(doc({ kind: 'postgres' }, COLLECTIONS.students, safeDocId(String(session.sub))));
  if (snap.exists()) {
    await setDoc(
      doc({ kind: 'postgres' }, COLLECTIONS.students, safeDocId(String(session.sub))),
      { must_change_password: 0, updated_at: nowIso() },
      { merge: true }
    );
  }
}

export async function resolveAdminContextFromSession(session: SessionPayload): Promise<ActiveAdminContext | null> {
  if (session.role !== 'admin') return null;
  const envOverride = getEnvAdminOverride();
  if (envOverride && session.identifier.toLowerCase() === envOverride.email) {
    return {
      uid: 'admin_env',
      id: 1,
      email: envOverride.email,
      name: 'Bright Future Admin',
      role: 'super_admin',
    };
  }
  const res = await queryPg<AuthCredentialRow>(
    `SELECT * FROM auth_credentials WHERE role = 'admin' AND id = $1 LIMIT 1`,
    [session.sub]
  );
  if (res.rows.length === 0 || String(res.rows[0].status).toLowerCase() !== 'active') return null;
  const row = res.rows[0];
  return {
    uid: `admin_${row.id}`,
    id: Number(row.id),
    email: row.email || row.identifier,
    name: row.display_name || 'Administrator',
    role: row.admin_role || 'admin',
  };
}

export async function resolveStudentContextFromSession(
  session: SessionPayload
): Promise<ActiveStudentContext | null> {
  if (session.role !== 'student') return null;
  const docId = safeDocId(String(session.sub));
  const snap = await getDoc(doc({ kind: 'postgres' }, COLLECTIONS.students, docId));
  if (!snap.exists()) return null;
  const sd = snap.data() as Record<string, unknown>;
  if (sd.archived_at || String(sd.status || 'active').toLowerCase() !== 'active') return null;
  if (isExpiredDate(sd.valid_until ? String(sd.valid_until) : null)) return null;
  const credRes = await queryPg<AuthCredentialRow>(
    `SELECT must_change_password FROM auth_credentials WHERE role = 'student' AND student_pk = $1 LIMIT 1`,
    [session.sub]
  );
  const profile: Record<string, unknown> = {
    ...sd,
    id: Number(sd.id || session.sub),
    must_change_password: credRes.rows[0]?.must_change_password ? 1 : Number(sd.must_change_password || 0),
    days_remaining: computeDaysRemaining(sd.valid_until ? String(sd.valid_until) : null),
  };
  return {
    uid: String(sd.authUid || `student_${session.sub}`),
    docId,
    profile,
  };
}

export function verifySessionFromReq(req: Request): SessionPayload | null {
  const { token } = extractTokenFromRequest(req);
  if (!token) return null;
  return verifySessionToken(token);
}

export function hasSafeOriginForCookieMutation(req: Request): boolean {
  const { viaCookie } = extractTokenFromRequest(req);
  if (!viaCookie) return true;
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if (req.headers['x-requested-with']) return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}
