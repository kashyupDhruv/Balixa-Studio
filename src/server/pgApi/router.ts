import express, { type Request, type Response, type Router } from 'express';
import multer from 'multer';
import { DatabaseNotConfiguredError, ensurePostgresReady, isPostgresConfigured } from '../postgres/client';
import { checkRateLimit } from '../security';
import { handleAdminFirestoreRequest, type FirestoreBlobResponse } from './adminApi';
import {
  claimFirstAdmin,
  clearSessionCookie,
  getAdminStatus,
  hasSafeOriginForCookieMutation,
  loginAdmin,
  loginStudent,
  resolveAdminContextFromSession,
  resolveStudentContextFromSession,
  setSessionCookie,
  updatePortalPasswordPg,
  verifySessionFromReq,
} from './auth';
import { handlePublicFirestoreRequest } from './publicApi';
import { syncStarterDataToPostgres } from './seedSync';
import { handleStudentFirestoreRequest } from './studentApi';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 6,
  },
});

function getClientKey(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0] || req.ip || 'unknown';
  return ip.trim();
}

function buildFormDataFromExpress(req: Request): { body: Record<string, unknown>; formData?: FormData } {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  const isMultipart = ct.includes('multipart/form-data');
  const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if (!isMultipart) {
    return { body: rawBody };
  }

  const fd = new FormData();
  for (const [k, v] of Object.entries(rawBody)) {
    if (Array.isArray(v)) {
      for (const item of v) fd.append(k, String(item));
    } else if (v !== undefined && v !== null) {
      fd.append(k, String(v));
    }
  }
  const files = (req.files || []) as Express.Multer.File[];
  for (const f of files) {
    const fileObj = new File([new Uint8Array(f.buffer)], f.originalname, {
      type: f.mimetype || 'application/octet-stream',
    });
    fd.append(f.fieldname, fileObj);
  }
  return { body: rawBody, formData: fd };
}

async function sendBlob(res: Response, blobRes: FirestoreBlobResponse): Promise<void> {
  const buf = Buffer.from(await blobRes.blob.arrayBuffer());
  res.setHeader('Content-Type', blobRes.contentType || 'application/octet-stream');
  if (blobRes.filename) {
    const safeName = blobRes.filename.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  }
  res.status(200).send(buf);
}

function handleRouteError(res: Response, err: unknown): void {
  if (err instanceof DatabaseNotConfiguredError) {
    res.status(503).json({ code: err.code, error: err.message });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Request failed.';
  const lower = msg.toLowerCase();
  const status = lower.includes('not found')
    ? 404
    : lower.includes('unauthorized') || lower.includes('sign in') || lower.includes('invalid administrator') || lower.includes('invalid student id')
      ? 401
      : lower.includes('permission') || lower.includes('forbidden') || lower.includes('expired') || lower.includes('archived') || lower.includes('inactive') || lower.includes('suspended')
        ? 403
        : 400;
  res.status(status).json({ error: msg });
}

let seedInitPromise: Promise<void> | null = null;
async function ensureReadyAndSeeded(): Promise<void> {
  await ensurePostgresReady();
  if (!seedInitPromise) {
    seedInitPromise = syncStarterDataToPostgres(false)
      .then(() => undefined)
      .catch((err) => {
        seedInitPromise = null;
        console.error('[PG_SEED_ERROR]', err instanceof Error ? err.message : String(err));
      });
  }
  await seedInitPromise;
}

export function createPgApiRouter(): Router {
  const router = express.Router();

  // CSRF Origin protection for cookie-authenticated mutations
  router.use((req, res, next) => {
    if (!hasSafeOriginForCookieMutation(req)) {
      res.status(403).json({ error: 'Cross-origin state-changing request rejected.' });
      return;
    }
    next();
  });

  // Ensure Postgres schema & initial defaults exist when configured
  router.use(async (_req, res, next) => {
    if (!isPostgresConfigured()) {
      res.status(503).json({
        code: 'DB_NOT_CONFIGURED',
        error: 'PostgreSQL is not configured. Set DATABASE_URL in .env.local or Settings → Secrets.',
      });
      return;
    }
    try {
      await ensureReadyAndSeeded();
      next();
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ---- AUTH ROUTES ----
  router.get('/auth/admin-status', async (_req, res) => {
    try {
      res.json(await getAdminStatus());
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/auth/admin-setup', async (req, res) => {
    try {
      if (!checkRateLimit(`admin-setup:${getClientKey(req)}`, 10, 60_000)) {
        res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
        return;
      }
      const { email, name, password } = (req.body || {}) as Record<string, string>;
      const result = await claimFirstAdmin(email, name, password);
      setSessionCookie(res, result.token);
      res.status(201).json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/auth/admin-login', async (req, res) => {
    try {
      if (!checkRateLimit(`admin-login:${getClientKey(req)}`, 15, 60_000)) {
        res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
        return;
      }
      const { email, password } = (req.body || {}) as Record<string, string>;
      const result = await loginAdmin(email, password);
      setSessionCookie(res, result.token);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/auth/student-login', async (req, res) => {
    try {
      if (!checkRateLimit(`student-login:${getClientKey(req)}`, 20, 60_000)) {
        res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
        return;
      }
      const body = (req.body || {}) as Record<string, string>;
      const identifier = body.studentId || body.identifier || body.email || '';
      const result = await loginStudent(identifier, body.password || '');
      setSessionCookie(res, result.token);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/auth/me', async (req, res) => {
    try {
      const session = verifySessionFromReq(req);
      if (!session) {
        res.json({ authenticated: false, role: null, user: null });
        return;
      }
      if (session.role === 'admin') {
        const admin = await resolveAdminContextFromSession(session);
        if (!admin) {
          clearSessionCookie(res);
          res.json({ authenticated: false, role: null, user: null });
          return;
        }
        res.json({ authenticated: true, role: 'admin', user: admin });
        return;
      }
      const student = await resolveStudentContextFromSession(session);
      if (!student) {
        clearSessionCookie(res);
        res.json({ authenticated: false, role: null, user: null });
        return;
      }
      res.json({ authenticated: true, role: 'student', user: student.profile });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  const handleChangePassword = async (req: Request, res: Response) => {
    try {
      const session = verifySessionFromReq(req);
      if (!session) {
        res.status(401).json({ error: 'Please sign in first.' });
        return;
      }
      const { currentPassword, newPassword } = (req.body || {}) as Record<string, string>;
      await updatePortalPasswordPg(session, currentPassword || '', newPassword || '');
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  };
  router.post('/auth/change-password', handleChangePassword);
  router.post('/auth/student/change-password', handleChangePassword);

  router.post('/auth/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // ---- ADMIN SYNC DEFAULTS ----
  router.post('/admin/sync-defaults', async (req, res) => {
    try {
      const session = verifySessionFromReq(req);
      const admin = session ? await resolveAdminContextFromSession(session) : null;
      if (!admin) {
        res.status(401).json({ error: 'Administrator sign-in required.' });
        return;
      }
      res.json(await syncStarterDataToPostgres(true));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ---- DISPATCHER FOR /api/public/*, /api/student/*, /api/admin/* ----
  router.all('*', upload.any(), async (req, res) => {
    try {
      const fullApiPath = `/api${req.path.replace(/\/+$/, '') || '/'}`;
      const method = req.method.toUpperCase();
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(req.query || {})) {
        if (Array.isArray(v)) {
          for (const item of v) params.append(k, String(item));
        } else if (v !== undefined) {
          params.set(k, String(v));
        }
      }
      const { body, formData } = buildFormDataFromExpress(req);

      if (fullApiPath.startsWith('/api/public/')) {
        const result = await handlePublicFirestoreRequest(fullApiPath, method, params, body);
        if (!result.handled) {
          res.status(404).json({ code: 'API_NOT_FOUND', error: `Public endpoint not found: ${fullApiPath}` });
          return;
        }
        res.json(result.data ?? { ok: true });
        return;
      }

      if (fullApiPath.startsWith('/api/student/')) {
        const session = verifySessionFromReq(req);
        const studentCtx = session ? await resolveStudentContextFromSession(session) : null;
        if (!studentCtx) {
          res.status(401).json({ error: 'Active student sign-in required.' });
          return;
        }
        const result = await handleStudentFirestoreRequest(fullApiPath, method, params, body, formData, studentCtx);
        if (!result.handled) {
          res.status(404).json({ code: 'API_NOT_FOUND', error: `Student endpoint not found: ${fullApiPath}` });
          return;
        }
        if (result.blob) {
          await sendBlob(res, result.blob);
          return;
        }
        res.json(result.data ?? { ok: true });
        return;
      }

      if (fullApiPath.startsWith('/api/admin/')) {
        const session = verifySessionFromReq(req);
        const adminCtx = session ? await resolveAdminContextFromSession(session) : null;
        if (!adminCtx) {
          res.status(401).json({ error: 'Administrator sign-in required.' });
          return;
        }
        const result = await handleAdminFirestoreRequest(fullApiPath, method, params, body, formData, adminCtx);
        if (!result.handled) {
          res.status(404).json({ code: 'API_NOT_FOUND', error: `Admin endpoint not found: ${fullApiPath}` });
          return;
        }
        if (result.blob) {
          await sendBlob(res, result.blob);
          return;
        }
        res.json(result.data ?? { ok: true });
        return;
      }

      res.status(404).json({ code: 'API_NOT_FOUND', error: `API endpoint not found: ${fullApiPath}` });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  return router;
}
