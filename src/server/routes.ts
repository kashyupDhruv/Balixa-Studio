import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import {
  buildUpiPaymentUri,
  calculateBundlePricing,
  computeContentFreshnessBadge,
  computeCourseProgress,
  computeStudyPlannerStats,
  evaluateRoadmapStageEligibility,
  isAccountExpired,
  isContentVisibleToStudent,
  isExamWindowOpen,
  isValidSafeHttpUrl,
  normalizeUtr,
  sanitizeFilename,
  sanitizeRichTextInput,
  STANDARD_NOTE_PRICE_INR,
  toPublicCourseSlug,
  validatePasswordStrength,
  validateProjectMutation,
  validateUploadSignature,
} from '../shared/rules';
import type {
  AssessmentQuestion,
  NotebookChapterData,
  PublicCourseSectionsConfig,
  PublishStatus,
} from '../shared/types';
import {
  bumpContentRevision,
  logContentOperation,
  recordContentVersion,
  registerCentralCmsRoutes,
} from './cmsRoutes';
import { getSystemConfig, writeAuditLog } from './db';
import { registerFeeRoutes } from './feeRoutes';
import { registerLearningAndAdminCmsRoutes, safeJsonParse } from './learningRoutes';
import { streamGenuineNotePdf } from './pdfGenerator';
import { registerPublicCourseRoutes } from './publicCourseRoutes';
import { registerSimsAndInstituteRoutes } from './simsRoutes';
import {
  checkRateLimit,
  createSessionToken,
  hashPassword,
  resolvePrivateStoragePath,
  verifyPassword,
  verifySessionToken,
  type SessionPayload,
} from './security';
import { registerStudentImportAndLifecycleRoutes } from './studentImportRoutes';

type AuthedRequest = Request;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 55 * 1024 * 1024, // hard ceiling 55MB; per-type limit enforced via system_config
    files: 6,
  },
});

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

function getClientKey(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0] || req.ip || 'unknown';
  return ip.trim();
}

function safeDateSlice(value: unknown): string {
  return typeof value === 'string' && value.trim().length >= 10 ? value.trim().slice(0, 10) : 'N/A';
}

function constantTimeTextEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function logAuthError(code: string, route: string, err: unknown): void {
  const errObj = err as { code?: unknown; name?: unknown; message?: unknown } | null;
  console.error(
    '[AUTH_ERROR]',
    JSON.stringify({
      code,
      route,
      dbCode: typeof errObj?.code === 'string' ? errObj.code : undefined,
      name: err instanceof Error ? err.name : 'Error',
      message: err instanceof Error ? err.message : 'Unexpected authentication error',
    })
  );
}

function formatStudentAccountGate(student: {
  status?: unknown;
  valid_from?: unknown;
  valid_until?: unknown;
  archived_at?: unknown;
}): { status: number; code: string; error: string } | null {
  if (student.archived_at) {
    return {
      status: 403,
      code: 'ACCOUNT_ARCHIVED',
      error: 'This student account has been archived. Contact Bright Future Computer Training Centre administration to restore access.',
    };
  }
  const normalizedStatus = String(student.status ?? '').trim().toLowerCase();
  if (normalizedStatus === 'suspended') {
    return {
      status: 403,
      code: 'ACCOUNT_SUSPENDED',
      error: 'This student account has been suspended. Contact Bright Future Computer Training Centre administration.',
    };
  }
  if (normalizedStatus !== 'active') {
    return {
      status: 403,
      code: 'ACCOUNT_INACTIVE',
      error: 'This student account has been deactivated. Contact Bright Future Computer Training Centre administration.',
    };
  }

  const validFrom = typeof student.valid_from === 'string' ? student.valid_from : null;
  const validUntil = typeof student.valid_until === 'string' ? student.valid_until : null;
  const validity = isAccountExpired(validFrom, validUntil);
  if (validity.expired) {
    return {
      status: 403,
      code: 'ACCOUNT_EXPIRED',
      error: `Account validity expired on ${safeDateSlice(validUntil)}. Contact administration to renew access.`,
    };
  }
  if (validity.notYetActive) {
    return {
      status: 403,
      code: 'ACCOUNT_NOT_ACTIVE_YET',
      error: `Account validity starts on ${safeDateSlice(validFrom)}.`,
    };
  }
  return null;
}

export function createApiRouter(db: Database.Database): express.Router {
  const router = express.Router();

  const requireStudent = (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const token = getBearerToken(req);
      const payload = verifySessionToken(token);
      if (!payload || payload.role !== 'student') {
        res.status(401).json({ code: 'AUTH_REQUIRED', error: 'Student authentication required.' });
        return;
      }
      const student = db.prepare('SELECT * FROM students WHERE id = ?').get(payload.sub) as
        | AuthedRequest['studentRow']
        | undefined;
      if (!student) {
        res.status(401).json({ code: 'STUDENT_NOT_FOUND', error: 'Student account not found.' });
        return;
      }
      const gateError = formatStudentAccountGate(student);
      if (gateError) {
        res.status(gateError.status).json({ code: gateError.code, error: gateError.error });
        return;
      }
      req.session = payload;
      req.studentRow = student;
      next();
    } catch (err) {
      logAuthError('AUTH_MIDDLEWARE_STUDENT_FAILED', req.path, err);
      res.status(500).json({ code: 'AUTH_MIDDLEWARE_STUDENT_FAILED', error: 'Unable to verify student session.' });
    }
  };

  const requireAdmin = (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const token = getBearerToken(req);
      const payload = verifySessionToken(token);
      if (!payload || payload.role !== 'admin') {
        res.status(401).json({ code: 'AUTH_REQUIRED', error: 'Administrator authentication required.' });
        return;
      }
      if (payload.sub === 0 && process.env.ADMIN_EMAIL?.trim()) {
        req.session = payload;
        req.adminRow = {
          id: 0,
          email: process.env.ADMIN_EMAIL.trim().toLowerCase(),
          name: 'Institute Administrator',
          role: 'super_admin',
        };
        next();
        return;
      }
      const admin = db.prepare('SELECT id, email, name, role FROM admins WHERE id = ?').get(payload.sub) as
        | AuthedRequest['adminRow']
        | undefined;
      if (!admin) {
        res.status(401).json({ code: 'ADMIN_NOT_FOUND', error: 'Administrator account not found.' });
        return;
      }
      req.session = payload;
      req.adminRow = admin;
      next();
    } catch (err) {
      logAuthError('AUTH_MIDDLEWARE_ADMIN_FAILED', req.path, err);
      res.status(500).json({ code: 'AUTH_MIDDLEWARE_ADMIN_FAILED', error: 'Unable to verify administrator session.' });
    }
  };

  const checkEnrollment = (studentId: number, courseId: number): boolean => {
    const row = db
      .prepare('SELECT id FROM enrollments WHERE student_id = ? AND course_id = ?')
      .get(studentId, courseId);
    return Boolean(row);
  };

  const hasNoteAccess = (studentId: number, note: { id: number; course_id: number; is_paid: number }): boolean => {
    if (note.is_paid === 0) return true;
    const ent = db
      .prepare(
        `SELECT id FROM note_entitlements
         WHERE student_id = ? AND (note_id = ? OR (course_id = ? AND entitlement_type = 'course_bundle'))
         LIMIT 1`
      )
      .get(studentId, note.id, note.course_id);
    return Boolean(ent);
  };

  // ==================== PUBLIC ENDPOINTS ====================

  router.get('/public/landing', (_req, res) => {
    const now = new Date();
    const rawCourses = db
      .prepare(
        `SELECT c.id, c.slug, c.title, c.short_description, c.full_description, c.icon_key, c.sort_order,
                c.status, c.is_core_catalogue, c.is_public_syllabus, c.estimated_duration,
                c.publish_status, c.scheduled_at,
          (SELECT COUNT(*) FROM modules m WHERE m.course_id = c.id AND m.is_published = 1 AND COALESCE(m.publish_status, 'published') = 'published') as module_count,
          (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id AND l.is_published = 1 AND COALESCE(l.publish_status, 'published') = 'published') as lesson_count
         FROM courses c
         WHERE c.status = 'active' AND c.is_core_catalogue = 1 AND COALESCE(c.is_public_syllabus, 1) = 1
         ORDER BY c.sort_order ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const courses = rawCourses
      .filter((c) =>
        isContentVisibleToStudent(
          {
            is_published: 1,
            publish_status: (c.publish_status as string | null | undefined) || 'published',
            scheduled_at: (c.scheduled_at as string | null | undefined) || null,
          },
          now
        )
      )
      .map((c) => ({
        ...c,
        public_slug: toPublicCourseSlug(String(c.slug || '')),
      }));

    const showcaseRows = db
      .prepare(
        `SELECT p.id, p.title, p.short_description, p.full_details, p.category, p.course_id,
          c.title as course_title, p.technologies_json, p.thumbnail_path,
          p.github_url, p.live_url, p.demo_video_url, p.anonymous_author, p.submitted_at,
          s.full_name as student_name,
          (SELECT pr.public_feedback FROM project_reviews pr WHERE pr.project_id = p.id ORDER BY pr.reviewed_at DESC LIMIT 1) as public_feedback,
          (SELECT pr.rating FROM project_reviews pr WHERE pr.project_id = p.id ORDER BY pr.reviewed_at DESC LIMIT 1) as rating
         FROM student_projects p
         JOIN courses c ON c.id = p.course_id
         JOIN students s ON s.id = p.student_id
         WHERE p.status = 'approved' AND p.is_public = 1 AND p.public_consent = 1
         ORDER BY p.submitted_at DESC, p.id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const showcase = showcaseRows.map((row) => {
      const files = db
        .prepare(
          `SELECT id, file_kind FROM project_files
           WHERE project_id = ? AND file_kind IN ('thumbnail', 'screenshot')
           ORDER BY id ASC`
        )
        .all(row.id) as Array<{ id: number; file_kind: string }>;

      let thumbnailUrl: string | null = null;
      const thumbPath = row.thumbnail_path as string | null;
      if (thumbPath && thumbPath.startsWith('/src/assets/')) {
        thumbnailUrl = thumbPath;
      } else {
        const thumbFile = files.find((f) => f.file_kind === 'thumbnail') || files[0];
        if (thumbFile) {
          thumbnailUrl = `/api/public/projects/${row.id}/media/${thumbFile.id}`;
        }
      }

      const screenshotUrls = files
        .filter((f) => f.file_kind === 'screenshot')
        .map((f) => `/api/public/projects/${row.id}/media/${f.id}`);

      let technologies: string[] = [];
      try {
        technologies = JSON.parse(String(row.technologies_json || '[]'));
      } catch {
        technologies = [];
      }

      return {
        id: row.id,
        title: row.title,
        short_description: row.short_description,
        full_details: row.full_details,
        category: row.category,
        course_id: row.course_id,
        course_title: row.course_title,
        technologies,
        author_label: Number(row.anonymous_author) === 1 ? 'Anonymous Creator' : String(row.student_name),
        thumbnail_url: thumbnailUrl,
        screenshot_urls: screenshotUrls,
        github_url: row.github_url,
        live_url: row.live_url,
        demo_video_url: row.demo_video_url,
        public_feedback: row.public_feedback,
        rating: row.rating,
        submitted_at: row.submitted_at,
      };
    });

    res.json({ courses, showcase });
  });

  router.get('/public/projects/:projectId/media/:fileId', (req, res) => {
    const projectId = Number(req.params.projectId);
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(projectId) || !Number.isInteger(fileId)) {
      res.status(400).json({ error: 'Invalid identifier.' });
      return;
    }
    const file = db
      .prepare(
        `SELECT pf.storage_path, pf.mime_type, pf.file_name
         FROM project_files pf
         JOIN student_projects sp ON sp.id = pf.project_id
         WHERE pf.id = ? AND pf.project_id = ?
           AND sp.status = 'approved' AND sp.is_public = 1 AND sp.public_consent = 1
           AND pf.file_kind IN ('thumbnail', 'screenshot')`
      )
      .get(fileId, projectId) as { storage_path: string; mime_type: string; file_name: string } | undefined;

    if (!file) {
      res.status(404).json({ error: 'Public project media not found.' });
      return;
    }
    try {
      const fullPath = resolvePrivateStoragePath('projects', file.storage_path);
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Media file missing on disk.' });
        return;
      }
      res.setHeader('Content-Type', file.mime_type);
      res.setHeader('Cache-Control', 'public, max-age=300');
      fs.createReadStream(fullPath).pipe(res);
    } catch {
      res.status(403).json({ error: 'Access denied.' });
    }
  });

  router.post('/public/contact', (req, res) => {
    if (!checkRateLimit(`contact:${getClientKey(req)}`, 10, 60_000)) {
      res.status(429).json({ error: 'Too many inquiries submitted. Please wait a minute.' });
      return;
    }
    const { name, email, subject, message } = req.body ?? {};
    if (!name?.trim() || !email?.trim() || !subject?.trim() || !message?.trim()) {
      res.status(400).json({ error: 'Name, email, subject, and message are required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    db.prepare(
      'INSERT INTO contact_inquiries (name, email, subject, message, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(
      String(name).trim().slice(0, 120),
      String(email).trim().slice(0, 180),
      String(subject).trim().slice(0, 180),
      String(message).trim().slice(0, 2000),
      new Date().toISOString()
    );
    res.json({ ok: true, message: 'Inquiry recorded. Our admissions desk will respond shortly.' });
  });

  // ==================== AUTHENTICATION ENDPOINTS ====================

  router.get('/auth/admin-status', (_req, res) => {
    try {
      const envConfigured = Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
      const adminCount = (db.prepare('SELECT COUNT(*) as cnt FROM admins').get() as { cnt: number }).cnt;
      res.json({
        needsSetup: !envConfigured && adminCount === 0,
      });
    } catch (err) {
      logAuthError('AUTH_ADMIN_STATUS_FAILED', '/api/auth/admin-status', err);
      res.status(500).json({ code: 'AUTH_ADMIN_STATUS_FAILED', error: 'Unable to check administrator configuration.' });
    }
  });

  router.post('/auth/admin-setup', (req, res) => {
    try {
      const envConfigured = Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
      const adminCount = (db.prepare('SELECT COUNT(*) as cnt FROM admins').get() as { cnt: number }).cnt;
      if (envConfigured || adminCount > 0) {
        res.status(403).json({ code: 'ADMIN_ALREADY_CONFIGURED', error: 'Administrator account is already configured.' });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const cleanEmail = String(body.email || '').trim().toLowerCase();
      const cleanName = String(body.name || 'Institute Administrator').trim().slice(0, 100);
      const rawPassword = String(body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ code: 'INVALID_EMAIL', error: 'Valid administrator email is required.' });
        return;
      }
      const pwCheck = validatePasswordStrength(rawPassword);
      if (!pwCheck.valid) {
        res.status(400).json({ code: 'WEAK_PASSWORD', error: pwCheck.reason });
        return;
      }

      const now = new Date().toISOString();
      const passwordHash = hashPassword(rawPassword);
      const result = db
        .prepare('INSERT INTO admins (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(cleanEmail, cleanName, passwordHash, 'super_admin', now);
      const adminId = Number(result.lastInsertRowid);

      try {
        writeAuditLog(db, 'admin', String(adminId), 'ADMIN_FIRST_RUN_CLAIMED', 'admin', String(adminId), {
          email: cleanEmail,
        });
      } catch (auditErr) {
        logAuthError('AUTH_AUDIT_WRITE_FAILED', '/api/auth/admin-setup', auditErr);
      }

      const token = createSessionToken({ sub: adminId, role: 'admin', identifier: cleanEmail });
      res.json({
        token,
        admin: { id: adminId, email: cleanEmail, name: cleanName, role: 'super_admin' },
      });
    } catch (err) {
      logAuthError('AUTH_ADMIN_SETUP_FAILED', '/api/auth/admin-setup', err);
      res.status(500).json({ code: 'AUTH_ADMIN_SETUP_FAILED', error: 'Unable to complete administrator setup.' });
    }
  });

  router.post('/auth/admin-login', (req, res) => {
    try {
      if (!checkRateLimit(`admin-login:${getClientKey(req)}`, 12, 60_000)) {
        res.status(429).json({ code: 'RATE_LIMITED', error: 'Too many login attempts. Please wait a minute.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const cleanEmail = String(body.email || '').trim().toLowerCase();
      const rawPassword = String(body.password || '');
      if (!cleanEmail || !rawPassword) {
        res.status(400).json({ code: 'MISSING_CREDENTIALS', error: 'Email and password are required.' });
        return;
      }

      // Environment-configured admin override takes precedence if both ADMIN_EMAIL and ADMIN_PASSWORD are set
      const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
      const envPass = process.env.ADMIN_PASSWORD?.trim();
      if (envEmail && envPass) {
        const emailMatch = cleanEmail === envEmail;
        const passMatch = constantTimeTextEqual(rawPassword, envPass);
        if (emailMatch && passMatch) {
          const token = createSessionToken({ sub: 0, role: 'admin', identifier: envEmail });
          try {
            writeAuditLog(db, 'admin', envEmail, 'ADMIN_LOGIN', 'admin', '0', { source: 'env' });
          } catch (auditErr) {
            logAuthError('AUTH_AUDIT_WRITE_FAILED', '/api/auth/admin-login', auditErr);
          }
          res.json({
            token,
            admin: { id: 0, email: envEmail, name: 'Institute Administrator', role: 'super_admin' },
          });
          return;
        }
      }

      const admin = db
        .prepare('SELECT id, email, name, password_hash, role FROM admins WHERE lower(email) = ?')
        .get(cleanEmail) as
        | { id: number; email: string; name: string; password_hash: string | null; role: string }
        | undefined;

      if (!admin || !verifyPassword(rawPassword, admin.password_hash)) {
        res.status(401).json({ code: 'INVALID_ADMIN_CREDENTIALS', error: 'Invalid administrator email or password.' });
        return;
      }

      try {
        writeAuditLog(db, 'admin', String(admin.id), 'ADMIN_LOGIN', 'admin', String(admin.id));
      } catch (auditErr) {
        logAuthError('AUTH_AUDIT_WRITE_FAILED', '/api/auth/admin-login', auditErr);
      }
      const token = createSessionToken({ sub: admin.id, role: 'admin', identifier: admin.email });
      res.json({
        token,
        admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      });
    } catch (err) {
      logAuthError('AUTH_ADMIN_LOGIN_FAILED', '/api/auth/admin-login', err);
      res.status(500).json({ code: 'AUTH_ADMIN_LOGIN_FAILED', error: 'Unable to complete administrator sign-in right now.' });
    }
  });

  router.post('/auth/student-login', (req, res) => {
    try {
      if (!checkRateLimit(`student-login:${getClientKey(req)}`, 15, 60_000)) {
        res.status(429).json({ code: 'RATE_LIMITED', error: 'Too many login attempts. Please wait a minute.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const cleanId = String(body.studentId || '').trim().toUpperCase();
      const rawPassword = String(body.password || '');
      if (!cleanId || !rawPassword) {
        res.status(400).json({ code: 'MISSING_CREDENTIALS', error: 'Student ID and password are required.' });
        return;
      }

      const student = db
        .prepare('SELECT * FROM students WHERE upper(student_id) = ?')
        .get(cleanId) as (AuthedRequest['studentRow'] & { password_hash?: string | null }) | undefined;

      if (!student || !verifyPassword(rawPassword, student.password_hash)) {
        res.status(401).json({ code: 'INVALID_STUDENT_CREDENTIALS', error: 'Invalid Student ID or password.' });
        return;
      }

      const gateError = formatStudentAccountGate(student);
      if (gateError) {
        res.status(gateError.status).json({ code: gateError.code, error: gateError.error });
        return;
      }

      const now = new Date().toISOString();
      try {
        db.prepare('UPDATE students SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, student.id);
      } catch (updateErr) {
        logAuthError('AUTH_LOGIN_TIMESTAMP_FAILED', '/api/auth/student-login', updateErr);
      }

      // Create expiry reminder notification if <= 14 days remain and no reminder sent today
      const validFrom = typeof student.valid_from === 'string' ? student.valid_from : null;
      const validUntil = typeof student.valid_until === 'string' ? student.valid_until : null;
      const validity = isAccountExpired(validFrom, validUntil);
      if (validUntil && validity.daysRemaining >= 0 && validity.daysRemaining <= 14) {
        try {
          const todayPrefix = now.slice(0, 10);
          const existingReminder = db
            .prepare(
              `SELECT id FROM notifications
               WHERE recipient_type = 'student' AND recipient_id = ? AND title = 'Account Expiry Reminder' AND created_at LIKE ?`
            )
            .get(student.id, `${todayPrefix}%`);
          if (!existingReminder) {
            db.prepare(
              'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, NULL, 0, ?)'
            ).run(
              'student',
              student.id,
              'Account Expiry Reminder',
              `Your student access expires in ${validity.daysRemaining} day(s) on ${safeDateSlice(validUntil)}.`,
              'profile',
              now
            );
          }
        } catch (notifErr) {
          logAuthError('AUTH_REMINDER_INSERT_FAILED', '/api/auth/student-login', notifErr);
        }
      }

      const token = createSessionToken({ sub: student.id, role: 'student', identifier: student.student_id });
      res.json({
        token,
        student: {
          id: student.id,
          student_id: student.student_id,
          full_name: student.full_name,
          email: student.email,
          phone: student.phone,
          avatar_url: student.avatar_url,
          must_change_password: student.must_change_password,
          status: student.status,
          valid_from: student.valid_from,
          valid_until: student.valid_until,
          last_login_at: now,
          created_at: student.created_at,
        },
      });
    } catch (err) {
      logAuthError('AUTH_STUDENT_LOGIN_FAILED', '/api/auth/student-login', err);
      res.status(500).json({ code: 'AUTH_STUDENT_LOGIN_FAILED', error: 'Unable to complete student sign-in right now.' });
    }
  });

  router.get('/auth/me', (req: AuthedRequest, res) => {
    try {
      const token = getBearerToken(req);
      const payload = verifySessionToken(token);
      if (!payload) {
        res.status(401).json({ code: 'INVALID_SESSION', error: 'Invalid or expired session.' });
        return;
      }
      if (payload.role === 'admin') {
        if (payload.sub === 0 && process.env.ADMIN_EMAIL?.trim()) {
          res.json({
            role: 'admin',
            user: {
              id: 0,
              email: process.env.ADMIN_EMAIL.trim().toLowerCase(),
              name: 'Institute Administrator',
              role: 'super_admin',
            },
          });
          return;
        }
        const admin = db.prepare('SELECT id, email, name, role FROM admins WHERE id = ?').get(payload.sub);
        if (!admin) {
          res.status(401).json({ code: 'ADMIN_NOT_FOUND', error: 'Administrator not found.' });
          return;
        }
        res.json({ role: 'admin', user: admin });
        return;
      }

      const student = db
        .prepare(
          'SELECT id, student_id, full_name, email, phone, avatar_url, must_change_password, status, valid_from, valid_until, archived_at, last_login_at, created_at FROM students WHERE id = ?'
        )
        .get(payload.sub) as (AuthedRequest['studentRow'] & { archived_at?: string | null }) | undefined;
      if (!student) {
        res.status(401).json({ code: 'STUDENT_NOT_FOUND', error: 'Student account not found.' });
        return;
      }
      const gateError = formatStudentAccountGate(student);
      if (gateError) {
        res.status(gateError.status).json({ code: gateError.code, error: gateError.error });
        return;
      }
      const { archived_at: _archivedAt, ...safeStudent } = student;
      res.json({ role: 'student', user: safeStudent });
    } catch (err) {
      logAuthError('AUTH_SESSION_CHECK_FAILED', '/api/auth/me', err);
      res.status(500).json({ code: 'AUTH_SESSION_CHECK_FAILED', error: 'Unable to verify session.' });
    }
  });

  router.post('/auth/student/change-password', requireStudent, (req: AuthedRequest, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      const student = db
        .prepare('SELECT id, password_hash FROM students WHERE id = ?')
        .get(req.studentRow!.id) as { id: number; password_hash: string | null } | undefined;

      if (!student || !verifyPassword(currentPassword, student.password_hash)) {
        res.status(400).json({ code: 'INVALID_CURRENT_PASSWORD', error: 'Current password is incorrect.' });
        return;
      }
      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.valid) {
        res.status(400).json({ code: 'WEAK_PASSWORD', error: pwCheck.reason });
        return;
      }

      const now = new Date().toISOString();
      db.prepare('UPDATE students SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(
        hashPassword(newPassword),
        now,
        student.id
      );
      try {
        writeAuditLog(db, 'student', req.studentRow!.student_id, 'STUDENT_PASSWORD_CHANGED', 'student', String(student.id));
      } catch (auditErr) {
        logAuthError('AUTH_AUDIT_WRITE_FAILED', '/api/auth/student/change-password', auditErr);
      }
      res.json({ ok: true });
    } catch (err) {
      logAuthError('AUTH_CHANGE_PASSWORD_FAILED', '/api/auth/student/change-password', err);
      res.status(500).json({ code: 'AUTH_CHANGE_PASSWORD_FAILED', error: 'Unable to update password right now.' });
    }
  });

  // ==================== STUDENT ENDPOINTS ====================

  router.get('/student/dashboard', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const assignedCourses = db
      .prepare(
        `SELECT c.id, c.slug, c.title, c.short_description, c.full_description, c.icon_key, c.sort_order, c.status, c.is_core_catalogue
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id
         WHERE e.student_id = ? AND c.status = 'active'
         ORDER BY c.sort_order ASC`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    let totalCompletedLessons = 0;
    let totalLessonsAll = 0;
    const nowDate = new Date();

    const enrichedCourses = assignedCourses.map((course) => {
      const modRows = db
        .prepare('SELECT id, is_published, publish_status, scheduled_at FROM modules WHERE course_id = ?')
        .all(course.id) as Array<{ id: number; is_published?: number; publish_status?: string; scheduled_at?: string | null }>;
      const visibleModIds = new Set(modRows.filter((m) => isContentVisibleToStudent(m, nowDate)).map((m) => m.id));

      const allLessonRows = db
        .prepare('SELECT id, module_id, is_published, publish_status, scheduled_at FROM lessons WHERE course_id = ?')
        .all(course.id) as Array<{ id: number; module_id: number; is_published?: number; publish_status?: string; scheduled_at?: string | null }>;
      const lessonRows = allLessonRows.filter((l) => visibleModIds.has(l.module_id) && isContentVisibleToStudent(l, nowDate));

      const completedRows = db
        .prepare('SELECT lesson_id FROM lesson_progress WHERE student_id = ? AND course_id = ? AND completed = 1')
        .all(studentId, course.id) as Array<{ lesson_id: number }>;

      const stats = computeCourseProgress(
        completedRows.map((r) => r.lesson_id),
        lessonRows.map((r) => r.id)
      );
      totalCompletedLessons += stats.completedCount;
      totalLessonsAll += stats.totalCount;

      return {
        ...course,
        module_count: visibleModIds.size,
        lesson_count: stats.totalCount,
        completed_count: stats.completedCount,
        pending_count: stats.pendingCount,
        progress_pct: stats.percentage,
      };
    });

    const recentActivity = db
      .prepare(
        `SELECT lp.updated_at, l.title as lesson_title, c.title as course_title, lp.completed, lp.quiz_score
         FROM lesson_progress lp
         JOIN lessons l ON l.id = lp.lesson_id
         JOIN courses c ON c.id = lp.course_id
         WHERE lp.student_id = ?
         ORDER BY lp.updated_at DESC
         LIMIT 6`
      )
      .all(studentId);

    const unreadNotifications = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM notifications WHERE recipient_type = 'student' AND recipient_id = ? AND is_read = 0")
        .get(studentId) as { cnt: number }
    ).cnt;

    const projectStats = db
      .prepare(
        `SELECT COUNT(*) as total,
          SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved,
          SUM(CASE WHEN status = 'pending_review' THEN 1 ELSE 0 END) as pending
         FROM student_projects WHERE student_id = ?`
      )
      .get(studentId) as { total: number; approved: number | null; pending: number | null };

    const studyPlanRows = db
      .prepare('SELECT target_minutes, completed, day_of_week FROM student_study_plans WHERE student_id = ?')
      .all(studentId) as Array<{ target_minutes: number; completed: number; day_of_week: string }>;
    const studyPlanStats = computeStudyPlannerStats(studyPlanRows);

    const bookmarkedNotesCount = (
      db
        .prepare(
          "SELECT COUNT(*) as cnt FROM student_note_state WHERE student_id = ? AND bookmarks_json != '[]' AND bookmarks_json != ''"
        )
        .get(studentId) as { cnt: number }
    ).cnt;

    const weakTopicRows = db
      .prepare(
        `SELECT weak_topics_json FROM assessment_attempts
         WHERE student_id = ? ORDER BY created_at DESC LIMIT 6`
      )
      .all(studentId) as Array<{ weak_topics_json: string }>;
    const weakTopicsSet = new Set<string>();
    for (const row of weakTopicRows) {
      for (const t of safeJsonParse<string[]>(row.weak_topics_json, [])) {
        weakTopicsSet.add(t);
      }
    }

    const allAssessmentRows = db
      .prepare(
        `SELECT a.id, a.is_published, a.publish_status, a.scheduled_at
         FROM assessments a
         JOIN enrollments e ON e.course_id = a.course_id AND e.student_id = ?`
      )
      .all(studentId) as Array<{ id: number; is_published?: number; publish_status?: string; scheduled_at?: string | null }>;
    const visibleAssessments = allAssessmentRows.filter((a) => isContentVisibleToStudent(a, nowDate));
    const totalCourseAssessments = visibleAssessments.length;

    const completedAssessmentIds = (
      db
        .prepare("SELECT COUNT(DISTINCT assessment_id) as cnt FROM assessment_attempts WHERE student_id = ? AND mode = 'graded'")
        .get(studentId) as { cnt: number }
    ).cnt;

    const nextLessonCandidates = db
      .prepare(
        `SELECT l.id as lesson_id, l.title as lesson_title, c.id as course_id, c.title as course_title,
                l.is_published, l.publish_status, l.scheduled_at,
                m.is_published as mod_is_published, m.publish_status as mod_publish_status, m.scheduled_at as mod_scheduled_at
         FROM lessons l
         JOIN modules m ON m.id = l.module_id
         JOIN enrollments e ON e.course_id = l.course_id AND e.student_id = ?
         JOIN courses c ON c.id = l.course_id AND c.status = 'active'
         LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id AND lp.student_id = ?
         WHERE COALESCE(lp.completed, 0) = 0
         ORDER BY c.sort_order ASC, m.sort_order ASC, l.sort_order ASC`
      )
      .all(studentId, studentId) as Array<Record<string, unknown>>;

    const nextLesson =
      nextLessonCandidates.find(
        (cand) =>
          isContentVisibleToStudent(
            {
              is_published: Number(cand.is_published),
              publish_status: cand.publish_status as string,
              scheduled_at: cand.scheduled_at as string | null,
            },
            nowDate
          ) &&
          isContentVisibleToStudent(
            {
              is_published: Number(cand.mod_is_published),
              publish_status: cand.mod_publish_status as string,
              scheduled_at: cand.mod_scheduled_at as string | null,
            },
            nowDate
          )
      ) || null;

    const validity = isAccountExpired(req.studentRow!.valid_from, req.studentRow!.valid_until);

    res.json({
      profile: {
        id: req.studentRow!.id,
        student_id: req.studentRow!.student_id,
        full_name: req.studentRow!.full_name,
        email: req.studentRow!.email,
        phone: req.studentRow!.phone,
        avatar_url: req.studentRow!.avatar_url,
        must_change_password: req.studentRow!.must_change_password,
        status: req.studentRow!.status,
        valid_from: req.studentRow!.valid_from,
        valid_until: req.studentRow!.valid_until,
        days_remaining: validity.daysRemaining,
      },
      summary: {
        assignedCourses: enrichedCourses.length,
        completedLessons: totalCompletedLessons,
        pendingLessons: Math.max(0, totalLessonsAll - totalCompletedLessons),
        overallProgressPct: totalLessonsAll === 0 ? 0 : Math.round((totalCompletedLessons / totalLessonsAll) * 100),
        unreadNotifications,
        projectsTotal: projectStats.total || 0,
        projectsApproved: projectStats.approved || 0,
        projectsPending: projectStats.pending || 0,
        bookmarkedNotesCount,
        pendingAssessments: Math.max(0, totalCourseAssessments - completedAssessmentIds),
        weakTopics: Array.from(weakTopicsSet).slice(0, 6),
        studyPlanStats,
        nextRecommendedLesson: nextLesson,
      },
      courses: enrichedCourses,
      recentActivity,
    });
  });

  router.get('/student/courses/:courseId', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const courseId = Number(req.params.courseId);
    if (!Number.isInteger(courseId) || !checkEnrollment(studentId, courseId)) {
      res.status(403).json({ error: 'You are not enrolled in this course.' });
      return;
    }

    const courseRow = db.prepare("SELECT * FROM courses WHERE id = ? AND status = 'active'").get(courseId) as
      | Record<string, unknown>
      | undefined;
    if (!courseRow) {
      res.status(404).json({ error: 'Course not found or archived.' });
      return;
    }

    const course = {
      ...courseRow,
      prerequisites: safeJsonParse<string[]>(courseRow.prerequisites_json, []),
      learning_objectives: safeJsonParse<string[]>(courseRow.learning_objectives_json, []),
      career_outlook: safeJsonParse(courseRow.career_outlook_json, {
        disclaimer: '',
        roles: [],
        skills_summary: '',
      }),
    };

    const nowDate = new Date();
    const modulesRaw = db
      .prepare('SELECT * FROM modules WHERE course_id = ? ORDER BY sort_order ASC, id ASC')
      .all(courseId) as Array<Record<string, unknown>>;
    const modules = modulesRaw.filter((m) =>
      isContentVisibleToStudent(
        {
          is_published: Number(m.is_published),
          publish_status: m.publish_status as PublishStatus,
          scheduled_at: m.scheduled_at as string | null,
        },
        nowDate
      )
    );

    const progressRows = db
      .prepare('SELECT * FROM lesson_progress WHERE student_id = ? AND course_id = ?')
      .all(studentId, courseId) as Array<Record<string, unknown>>;
    const progressByLesson = new Map<number, Record<string, unknown>>();
    const completedLessonIds: number[] = [];
    for (const p of progressRows) {
      progressByLesson.set(Number(p.lesson_id), p);
      if (Number(p.completed) === 1) completedLessonIds.push(Number(p.lesson_id));
    }

    const attachmentRows = db
      .prepare(
        'SELECT id, lesson_id, course_id, file_name, mime_type, file_size, attachment_kind, created_at FROM lesson_attachments WHERE course_id = ? ORDER BY id ASC'
      )
      .all(courseId) as Array<Record<string, unknown>>;
    const attachmentsByLesson = new Map<number, Array<Record<string, unknown>>>();
    for (const att of attachmentRows) {
      const lid = Number(att.lesson_id);
      const list = attachmentsByLesson.get(lid) || [];
      list.push(att);
      attachmentsByLesson.set(lid, list);
    }

    const enrichedModules = modules.map((mod) => {
      const lessonsRaw = db
        .prepare('SELECT * FROM lessons WHERE module_id = ? ORDER BY sort_order ASC, id ASC')
        .all(mod.id) as Array<Record<string, unknown>>;
      const lessons = lessonsRaw.filter((l) =>
        isContentVisibleToStudent(
          {
            is_published: Number(l.is_published),
            publish_status: l.publish_status as PublishStatus,
            scheduled_at: l.scheduled_at as string | null,
          },
          nowDate
        )
      );
      return {
        ...mod,
        lessons: lessons.map((l) => {
          const prog = progressByLesson.get(Number(l.id));
          let quizQuestions = [];
          try {
            quizQuestions = JSON.parse(String(l.quiz_json || '[]'));
          } catch {
            quizQuestions = [];
          }
          const badge = computeContentFreshnessBadge(
            {
              version: Number(l.version || 1),
              createdAt: l.created_at as string | null,
              updatedAt: (l.updated_at as string | null) || null,
              requiresReview: Number(l.requires_review || 0),
            },
            nowDate
          );
          return {
            ...l,
            badge,
            attachments: attachmentsByLesson.get(Number(l.id)) || [],
            quiz_questions: quizQuestions,
            completed: Boolean(prog && Number(prog.completed) === 1),
            quiz_score: prog ? prog.quiz_score : null,
            assignment_submission: prog ? prog.assignment_submission : null,
            mentor_feedback: prog ? prog.mentor_feedback : null,
            assignment_score: prog ? prog.assignment_score : null,
          };
        }),
      };
    });

    const notesRawAll = db
      .prepare('SELECT * FROM notes WHERE course_id = ? ORDER BY is_paid ASC, id ASC')
      .all(courseId) as Array<{
      id: number;
      course_id: number;
      module_id: number | null;
      lesson_id: number | null;
      title: string;
      description: string;
      scope: string;
      is_paid: number;
      price_inr: number;
      content_markdown: string;
      notebook_json: string | null;
      pdf_storage_path: string | null;
      is_published?: number;
      publish_status?: PublishStatus;
      scheduled_at?: string | null;
      version: number;
      created_at: string;
      updated_at: string;
    }>;
    const notesRaw = notesRawAll.filter((n) => isContentVisibleToStudent(n, nowDate));

    const noteStates = db
      .prepare('SELECT * FROM student_note_state WHERE student_id = ?')
      .all(studentId) as Array<Record<string, unknown>>;
    const noteStateMap = new Map<number, Record<string, unknown>>();
    for (const st of noteStates) {
      noteStateMap.set(Number(st.note_id), st);
    }

    const pendingPayments = db
      .prepare("SELECT note_id, purchase_type FROM payments WHERE student_id = ? AND course_id = ? AND status = 'pending'")
      .all(studentId, courseId) as Array<{ note_id: number | null; purchase_type: string }>;

    const hasPendingBundle = pendingPayments.some((p) => p.purchase_type === 'course_bundle');

    const notes = notesRaw.map((n) => {
      const unlocked = hasNoteAccess(studentId, n);
      const st = noteStateMap.get(n.id);
      const badge = computeContentFreshnessBadge(
        { version: n.version, createdAt: n.created_at, updatedAt: n.updated_at },
        nowDate
      );
      return {
        id: n.id,
        course_id: n.course_id,
        module_id: n.module_id,
        lesson_id: n.lesson_id,
        title: n.title,
        description: n.description,
        scope: n.scope,
        is_paid: n.is_paid,
        price_inr: n.price_inr,
        content_markdown: unlocked ? n.content_markdown : '',
        notebook_data: unlocked ? safeJsonParse<NotebookChapterData | null>(n.notebook_json, null) : null,
        student_state: st
          ? {
              bookmarks: safeJsonParse<number[]>(st.bookmarks_json, []),
              highlights: safeJsonParse(st.highlights_json, []),
              last_page: Number(st.last_page || 1),
              completed: Boolean(st.completed),
            }
          : { bookmarks: [], highlights: [], last_page: 1, completed: false },
        has_custom_pdf: Boolean(n.pdf_storage_path),
        unlocked,
        pending_payment: hasPendingBundle || pendingPayments.some((p) => p.note_id === n.id),
        version: n.version,
        badge: badge === 'REVIEW' ? 'UPDATED' : badge,
        updated_at: n.updated_at,
      };
    });

    const paidPrices = notesRaw.filter((n) => n.is_paid === 1).map((n) => n.price_inr || STANDARD_NOTE_PRICE_INR);
    const bundlePricing = calculateBundlePricing(paidPrices);
    const allPaidUnlocked = notes.filter((n) => n.is_paid === 1).every((n) => n.unlocked);

    // Assessments & Attempts (strip answer keys + mask unpublished results + include active immutable session)
    const assessmentsRawAll = db
      .prepare('SELECT * FROM assessments WHERE course_id = ? ORDER BY id ASC')
      .all(courseId) as Array<Record<string, unknown>>;
    const assessmentsRaw = assessmentsRawAll.filter((a) =>
      isContentVisibleToStudent(
        {
          is_published: Number(a.is_published),
          publish_status: a.publish_status as PublishStatus,
          scheduled_at: a.scheduled_at as string | null,
        },
        nowDate
      )
    );

    const attemptsRows = db
      .prepare('SELECT * FROM assessment_attempts WHERE student_id = ? AND course_id = ? ORDER BY created_at DESC')
      .all(studentId, courseId) as Array<Record<string, unknown>>;

    const activeSessions = db
      .prepare("SELECT * FROM assessment_sessions WHERE student_id = ? AND course_id = ? AND status = 'in_progress'")
      .all(studentId, courseId) as Array<Record<string, unknown>>;
    const activeSessionMap = new Map<number, Record<string, unknown>>();
    for (const sess of activeSessions) {
      activeSessionMap.set(Number(sess.assessment_id), sess);
    }

    let bestGradedScore: number | null = null;
    for (const att of attemptsRows) {
      if (att.mode === 'graded' && Number(att.results_published ?? 1) === 1) {
        const s =
          att.final_score !== null
            ? Number(att.final_score)
            : att.objective_score !== null
              ? Number(att.objective_score)
              : null;
        if (s !== null && (bestGradedScore === null || s > bestGradedScore)) bestGradedScore = s;
      }
    }

    const assessments = assessmentsRaw.map((a) => {
      const parsedQs = safeJsonParse<AssessmentQuestion[]>(a.questions_json, []);
      const safeQuestions = parsedQs.map((q) => ({
        id: q.id,
        type: q.type,
        topicTag: q.topicTag,
        prompt: q.prompt,
        options: q.options,
        rightOptions: q.pairs ? q.pairs.map((p) => p.right) : undefined,
        pairs: q.pairs ? q.pairs.map((p) => ({ left: p.left, right: '' })) : undefined,
        starterCode: q.starterCode,
        points: q.points,
      }));
      const assessmentResPub = Number(a.results_published ?? 1) === 1;
      const myAttempts = attemptsRows
        .filter((att) => Number(att.assessment_id) === Number(a.id))
        .map((att) => {
          const canSeeResult = assessmentResPub && Number(att.results_published ?? 1) === 1;
          return {
            ...att,
            answers: safeJsonParse(att.answers_json, {}),
            objective_score: canSeeResult ? att.objective_score : null,
            final_score: canSeeResult ? att.final_score : null,
            weak_topics: canSeeResult ? safeJsonParse<string[]>(att.weak_topics_json, []) : [],
            mentor_feedback: canSeeResult ? att.mentor_feedback : null,
            results_published: canSeeResult ? 1 : 0,
          };
        });
      const win = isExamWindowOpen(
        {
          available_from: a.available_from as string | null,
          available_until: a.available_until as string | null,
        },
        nowDate
      );
      const sessRow = activeSessionMap.get(Number(a.id));
      const badgeRaw = computeContentFreshnessBadge(
        { version: Number(a.version || 1), createdAt: a.created_at as string | null, updatedAt: a.updated_at as string | null },
        nowDate
      );
      return {
        ...a,
        badge: a.assessment_type === 'final_exam' && win.open ? 'EXAM' : badgeRaw === 'REVIEW' ? 'UPDATED' : badgeRaw,
        window_state: win.state,
        active_session: sessRow
          ? {
              id: Number(sessRow.id),
              assessment_id: Number(sessRow.assessment_id),
              mode: sessRow.mode,
              assessment_version: Number(sessRow.assessment_version),
              snapshot_title: sessRow.snapshot_title,
              snapshot_instructions: sessRow.snapshot_instructions,
              snapshot_passing_score: Number(sessRow.snapshot_passing_score),
              snapshot_duration_minutes: Number(sessRow.snapshot_duration_minutes),
              snapshot_negative_marking_pct: Number(sessRow.snapshot_negative_marking_pct),
              questions: safeJsonParse<AssessmentQuestion[]>(sessRow.snapshot_questions_json, []).map((q) => ({
                id: q.id,
                type: q.type,
                topicTag: q.topicTag,
                prompt: q.prompt,
                options: q.options,
                rightOptions: q.pairs ? q.pairs.map((p) => p.right) : undefined,
                pairs: q.pairs ? q.pairs.map((p) => ({ left: p.left, right: '' })) : undefined,
                starterCode: q.starterCode,
                points: q.points,
              })),
              status: sessRow.status,
              started_at: sessRow.started_at,
              expires_at: sessRow.expires_at,
            }
          : null,
        questions: safeQuestions,
        attempts: myAttempts,
      };
    });

    // Roadmap stages with deterministic gating & scheduling checks
    const stagesRawAll = db
      .prepare('SELECT * FROM course_roadmap_stages WHERE course_id = ? ORDER BY sort_order ASC, id ASC')
      .all(courseId) as Array<Record<string, unknown>>;
    const stagesRaw = stagesRawAll.filter((st) =>
      isContentVisibleToStudent(
        {
          is_published: Number(st.is_published),
          publish_status: st.publish_status as PublishStatus,
          scheduled_at: st.scheduled_at as string | null,
        },
        nowDate
      )
    );
    const roadmapProgressRows = db
      .prepare('SELECT stage_id, completed FROM student_roadmap_progress WHERE student_id = ? AND course_id = ?')
      .all(studentId, courseId) as Array<{ stage_id: number; completed: number }>;
    const roadmapDoneSet = new Set(roadmapProgressRows.filter((r) => r.completed === 1).map((r) => r.stage_id));

    const roadmapStages = stagesRaw.map((st) => {
      const reqIds = safeJsonParse<number[]>(st.required_lesson_ids_json, []);
      const elig = evaluateRoadmapStageEligibility({
        requiredLessonIds: reqIds,
        completedLessonIds,
        minAssessmentScore: Number(st.min_assessment_score || 0),
        bestCourseAssessmentScore: bestGradedScore,
      });
      const stBadge = computeContentFreshnessBadge(
        { version: Number(st.version || 1), createdAt: st.created_at as string | null, updatedAt: st.updated_at as string | null },
        nowDate
      );
      return {
        ...st,
        badge: stBadge === 'REVIEW' ? 'UPDATED' : stBadge,
        topics: safeJsonParse<string[]>(st.topics_json, []),
        required_skills: safeJsonParse<string[]>(st.required_skills_json, []),
        practical_tasks: safeJsonParse<string[]>(st.practical_tasks_json, []),
        milestone_checkpoints: safeJsonParse<string[]>(st.milestone_checkpoints_json, []),
        required_lesson_ids: reqIds,
        completed: roadmapDoneSet.has(Number(st.id)),
        eligible: elig.eligible,
        missing_requirements: elig.missingRequirements,
      };
    });

    // Exercises & Submissions
    const exRowsRaw = db
      .prepare('SELECT * FROM practice_exercises WHERE course_id = ? ORDER BY id ASC')
      .all(courseId) as Array<Record<string, unknown>>;
    const exRows = exRowsRaw.filter((ex) =>
      isContentVisibleToStudent(
        {
          is_published: Number(ex.is_published),
          publish_status: ex.publish_status as PublishStatus,
          scheduled_at: ex.scheduled_at as string | null,
        },
        nowDate
      )
    );
    const subRows = db
      .prepare('SELECT * FROM student_exercise_submissions WHERE student_id = ? AND course_id = ?')
      .all(studentId, courseId) as Array<Record<string, unknown>>;
    const subMap = new Map<number, Record<string, unknown>>();
    for (const s of subRows) subMap.set(Number(s.exercise_id), s);

    const exercises = exRows.map((ex) => ({
      ...ex,
      steps: safeJsonParse<string[]>(ex.steps_json, []),
      submission: subMap.get(Number(ex.id)) || null,
    }));

    const projectBriefRowsRaw = db
      .prepare('SELECT * FROM project_briefs WHERE course_id = ? ORDER BY id ASC')
      .all(courseId) as Array<Record<string, unknown>>;
    const projectBriefs = projectBriefRowsRaw
      .filter((pb) =>
        isContentVisibleToStudent(
          {
            is_published: Number(pb.is_published),
            publish_status: pb.publish_status as PublishStatus,
            scheduled_at: pb.scheduled_at as string | null,
          },
          nowDate
        )
      )
      .map((pb) => ({
        ...pb,
        skills: safeJsonParse<string[]>(pb.skills_json, []),
        tools: safeJsonParse<string[]>(pb.tools_json, []),
        milestones: safeJsonParse<string[]>(pb.milestones_json, []),
        grading_criteria: safeJsonParse<string[]>(pb.grading_criteria_json, []),
      }));

    const resourcesRaw = db
      .prepare('SELECT * FROM course_resources WHERE course_id = ? ORDER BY id ASC')
      .all(courseId) as Array<Record<string, unknown>>;
    const resources = resourcesRaw.filter((r) =>
      isContentVisibleToStudent(
        {
          is_published: Number(r.is_published),
          publish_status: r.publish_status as PublishStatus,
          scheduled_at: r.scheduled_at as string | null,
        },
        nowDate
      )
    );

    const glossary = db
      .prepare('SELECT * FROM glossary_terms WHERE course_id = ? ORDER BY term ASC')
      .all(courseId);

    res.json({
      course,
      modules: enrichedModules,
      notes,
      roadmapStages,
      exercises,
      assessments,
      projectBriefs,
      resources,
      glossary,
      bundlePricing: {
        ...bundlePricing,
        allUnlocked: allPaidUnlocked,
        pendingBundle: hasPendingBundle,
      },
    });
  });

  router.post('/student/lessons/:lessonId/progress', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const lessonId = Number(req.params.lessonId);
    const lesson = db
      .prepare(
        `SELECT l.id, l.course_id, l.quiz_json, l.is_published, l.publish_status, l.scheduled_at,
                m.is_published as mod_is_published, m.publish_status as mod_publish_status, m.scheduled_at as mod_scheduled_at
         FROM lessons l
         JOIN modules m ON m.id = l.module_id
         WHERE l.id = ?`
      )
      .get(lessonId) as Record<string, unknown> | undefined;

    const visible =
      lesson &&
      isContentVisibleToStudent({
        is_published: Number(lesson.is_published),
        publish_status: lesson.publish_status as PublishStatus,
        scheduled_at: lesson.scheduled_at as string | null,
      }) &&
      isContentVisibleToStudent({
        is_published: Number(lesson.mod_is_published),
        publish_status: lesson.mod_publish_status as PublishStatus,
        scheduled_at: lesson.mod_scheduled_at as string | null,
      });

    if (!visible || !checkEnrollment(studentId, Number(lesson.course_id))) {
      res.status(403).json({ error: 'Lesson unavailable or course not assigned.' });
      return;
    }

    const { completed, quizAnswers, assignmentSubmission } = req.body ?? {};
    const finalLessonId = Number(lesson.id);
    const finalCourseId = Number(lesson.course_id);
    let quizScore: number | null = null;
    if (Array.isArray(quizAnswers)) {
      try {
        const questions = JSON.parse(String(lesson.quiz_json || '[]')) as Array<{ correctIndex: number }>;
        if (questions.length > 0) {
          let correct = 0;
          questions.forEach((q, idx) => {
            if (quizAnswers[idx] === q.correctIndex) correct++;
          });
          quizScore = Math.round((correct / questions.length) * 100);
        }
      } catch {
        quizScore = null;
      }
    }

    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT * FROM lesson_progress WHERE student_id = ? AND lesson_id = ?')
      .get(studentId, finalLessonId) as Record<string, unknown> | undefined;

    const finalCompleted = typeof completed === 'boolean' ? (completed ? 1 : 0) : existing ? Number(existing.completed) : 1;
    const finalQuizScore = quizScore !== null ? quizScore : existing ? (existing.quiz_score as number | null) : null;
    const finalAnswers = Array.isArray(quizAnswers)
      ? JSON.stringify(quizAnswers)
      : existing
        ? (existing.quiz_answers_json as string | null)
        : null;
    const finalAssignment =
      typeof assignmentSubmission === 'string'
        ? assignmentSubmission.trim().slice(0, 4000)
        : existing
          ? (existing.assignment_submission as string | null)
          : null;

    db.prepare(
      `INSERT INTO lesson_progress (student_id, lesson_id, course_id, completed, quiz_score, quiz_answers_json, assignment_submission, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(student_id, lesson_id) DO UPDATE SET
         completed = excluded.completed,
         quiz_score = excluded.quiz_score,
         quiz_answers_json = excluded.quiz_answers_json,
         assignment_submission = excluded.assignment_submission,
         updated_at = excluded.updated_at`
    ).run(studentId, finalLessonId, finalCourseId, finalCompleted, finalQuizScore, finalAnswers, finalAssignment, now);

    res.json({ ok: true, completed: Boolean(finalCompleted), quiz_score: finalQuizScore });
  });

  router.get('/student/notes', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const nowDate = new Date();
    const rowsAll = db
      .prepare(
        `SELECT n.*, c.title as course_title, m.title as module_title, l.title as lesson_title
         FROM notes n
         JOIN enrollments e ON e.course_id = n.course_id AND e.student_id = ?
         JOIN courses c ON c.id = n.course_id AND c.status = 'active'
         LEFT JOIN modules m ON m.id = n.module_id
         LEFT JOIN lessons l ON l.id = n.lesson_id
         ORDER BY c.sort_order ASC, n.is_paid ASC, n.id ASC`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    const rows = rowsAll.filter((r) =>
      isContentVisibleToStudent(
        {
          is_published: r.is_published === undefined ? 1 : Number(r.is_published),
          publish_status: r.publish_status as PublishStatus,
          scheduled_at: r.scheduled_at as string | null,
        },
        nowDate
      )
    );

    const pending = db
      .prepare("SELECT course_id, note_id, purchase_type FROM payments WHERE student_id = ? AND status = 'pending'")
      .all(studentId) as Array<{ course_id: number; note_id: number | null; purchase_type: string }>;

    const noteStates = db
      .prepare('SELECT * FROM student_note_state WHERE student_id = ?')
      .all(studentId) as Array<Record<string, unknown>>;
    const noteStateMap = new Map<number, Record<string, unknown>>();
    for (const st of noteStates) noteStateMap.set(Number(st.note_id), st);

    const notes = rows.map((r) => {
      const unlocked = hasNoteAccess(studentId, {
        id: Number(r.id),
        course_id: Number(r.course_id),
        is_paid: Number(r.is_paid),
      });
      const isPending = pending.some(
        (p) =>
          (p.purchase_type === 'course_bundle' && p.course_id === Number(r.course_id)) || p.note_id === Number(r.id)
      );
      const st = noteStateMap.get(Number(r.id));
      const badgeRaw = computeContentFreshnessBadge(
        {
          version: Number(r.version || 1),
          createdAt: r.created_at as string | null,
          updatedAt: r.updated_at as string | null,
        },
        nowDate
      );
      return {
        id: r.id,
        course_id: r.course_id,
        course_title: r.course_title,
        module_id: r.module_id,
        module_title: r.module_title,
        lesson_id: r.lesson_id,
        lesson_title: r.lesson_title,
        title: r.title,
        description: r.description,
        scope: r.scope,
        is_paid: r.is_paid,
        price_inr: r.price_inr,
        content_markdown: unlocked ? r.content_markdown : '',
        notebook_data: unlocked ? safeJsonParse<NotebookChapterData | null>(r.notebook_json, null) : null,
        student_state: st
          ? {
              bookmarks: safeJsonParse<number[]>(st.bookmarks_json, []),
              highlights: safeJsonParse(st.highlights_json, []),
              last_page: Number(st.last_page || 1),
              completed: Boolean(st.completed),
            }
          : { bookmarks: [], highlights: [], last_page: 1, completed: false },
        has_custom_pdf: Boolean(r.pdf_storage_path),
        unlocked,
        pending_payment: isPending,
        version: r.version,
        badge: badgeRaw === 'REVIEW' ? 'UPDATED' : badgeRaw,
        updated_at: r.updated_at,
      };
    });

    res.json({ notes });
  });

  router.get('/student/notes/:noteId/pdf', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const noteId = Number(req.params.noteId);
    const disposition = req.query.disposition === 'inline' ? 'inline' : 'attachment';

    const note = db
      .prepare(
        `SELECT n.*, c.title as course_title, m.title as module_title, l.title as lesson_title,
                l.code_example, l.code_language
         FROM notes n
         JOIN courses c ON c.id = n.course_id
         LEFT JOIN modules m ON m.id = n.module_id
         LEFT JOIN lessons l ON l.id = n.lesson_id
         WHERE n.id = ?`
      )
      .get(noteId) as
      | {
          id: number;
          course_id: number;
          course_title: string;
          module_title: string | null;
          lesson_title: string | null;
          title: string;
          scope: string;
          is_paid: number;
          is_published?: number;
          publish_status?: PublishStatus;
          scheduled_at?: string | null;
          content_markdown: string;
          notebook_json: string | null;
          pdf_storage_path: string | null;
          version: number;
          updated_at: string;
          code_example: string | null;
          code_language: string | null;
        }
      | undefined;

    if (!note || !isContentVisibleToStudent(note) || !checkEnrollment(studentId, note.course_id)) {
      res.status(403).json({ error: 'Note unavailable for your enrolled courses.' });
      return;
    }

    if (!hasNoteAccess(studentId, note)) {
      res.status(403).json({ error: 'Purchase approval required before downloading this PDF.' });
      return;
    }

    if (note.pdf_storage_path) {
      try {
        const fullPath = resolvePrivateStoragePath('notes', note.pdf_storage_path);
        if (fs.existsSync(fullPath)) {
          const safeFile = note.title.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'balixa-notes';
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `${disposition}; filename="${safeFile}.pdf"`);
          res.setHeader('Cache-Control', 'private, no-store');
          fs.createReadStream(fullPath).pipe(res);
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid note file reference.' });
        return;
      }
    }

    streamGenuineNotePdf(
      res,
      {
        title: note.title,
        courseTitle: note.course_title,
        moduleTitle: note.module_title,
        lessonTitle: note.lesson_title,
        scope: note.scope,
        version: note.version,
        updatedAt: note.updated_at,
        contentMarkdown: note.content_markdown,
        notebookData: safeJsonParse<NotebookChapterData | null>(note.notebook_json, null),
        codeExample: note.code_example,
        codeLanguage: note.code_language,
      },
      disposition
    );
  });

  router.post('/student/payments/qr', requireStudent, async (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const { courseId, purchaseType, noteId } = req.body ?? {};
    const cId = Number(courseId);
    if (!Number.isInteger(cId) || !checkEnrollment(studentId, cId)) {
      res.status(403).json({ error: 'Course not assigned to your account.' });
      return;
    }

    const course = db.prepare('SELECT id, title FROM courses WHERE id = ?').get(cId) as
      | { id: number; title: string }
      | undefined;
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }

    let amountInr = 0;
    let label = '';

    if (purchaseType === 'course_bundle') {
      const paidNotes = db
        .prepare('SELECT price_inr FROM notes WHERE course_id = ? AND is_paid = 1')
        .all(cId) as Array<{ price_inr: number }>;
      const pricing = calculateBundlePricing(paidNotes.map((n) => n.price_inr || STANDARD_NOTE_PRICE_INR));
      if (pricing.bundlePriceInr <= 0) {
        res.status(400).json({ error: 'This course has no paid notes to bundle.' });
        return;
      }
      amountInr = pricing.bundlePriceInr;
      label = `${course.title} Full PDF Bundle`;
    } else if (purchaseType === 'note') {
      const nId = Number(noteId);
      const note = db
        .prepare('SELECT id, title, price_inr, is_paid FROM notes WHERE id = ? AND course_id = ?')
        .get(nId, cId) as { id: number; title: string; price_inr: number; is_paid: number } | undefined;
      if (!note || note.is_paid !== 1) {
        res.status(400).json({ error: 'Invalid paid note selected.' });
        return;
      }
      amountInr = note.price_inr || STANDARD_NOTE_PRICE_INR;
      label = note.title;
    } else {
      res.status(400).json({ error: 'Invalid purchase type.' });
      return;
    }

    const config = getSystemConfig(db);
    const upiId = config.upi_id || '8447078126@fam';
    const payeeName = config.upi_payee_name || 'Bright Future Computer Training Centre';
    const upiUri = buildUpiPaymentUri({
      upiId,
      payeeName,
      amountInr,
      transactionNote: `${req.studentRow!.student_id} ${label}`,
    });

    const qrDataUrl = await QRCode.toDataURL(upiUri, {
      width: 280,
      margin: 2,
      color: { dark: '#050505', light: '#FFFFFF' },
    });

    res.json({
      upiId,
      payeeName,
      amountInr,
      label,
      upiUri,
      qrDataUrl,
    });
  });

  router.post('/student/payments', requireStudent, upload.single('screenshot'), (req: AuthedRequest, res) => {
    if (!checkRateLimit(`payment:${req.studentRow!.id}`, 10, 60_000)) {
      res.status(429).json({ error: 'Too many payment submissions. Please wait before retrying.' });
      return;
    }

    const studentId = req.studentRow!.id;
    const { courseId, purchaseType, noteId, utr, paidAt, submittedAmount } = req.body ?? {};
    const cId = Number(courseId);
    if (!Number.isInteger(cId) || !checkEnrollment(studentId, cId)) {
      res.status(403).json({ error: 'Course not assigned to your account.' });
      return;
    }

    const cleanUtr = normalizeUtr(String(utr || ''));
    if (cleanUtr.length < 6 || cleanUtr.length > 40 || !/^[A-Z0-9-]+$/.test(cleanUtr)) {
      res.status(400).json({ error: 'Enter a valid alphanumeric UTR / transaction ID (6–40 characters).' });
      return;
    }

    const existingUtr = db.prepare('SELECT id FROM payments WHERE utr = ?').get(cleanUtr);
    if (existingUtr) {
      res.status(409).json({ error: 'This UTR / transaction ID has already been submitted.' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'Payment screenshot image (JPG, PNG, or WEBP) is required.' });
      return;
    }

    const imgCheck = validateUploadSignature(req.file.buffer, req.file.originalname, req.file.mimetype, 'image');
    if (!imgCheck.valid) {
      res.status(400).json({ error: imgCheck.reason });
      return;
    }

    let authoritativeAmount = 0;
    let resolvedNoteId: number | null = null;
    if (purchaseType === 'course_bundle') {
      const paidNotes = db
        .prepare('SELECT price_inr FROM notes WHERE course_id = ? AND is_paid = 1')
        .all(cId) as Array<{ price_inr: number }>;
      const pricing = calculateBundlePricing(paidNotes.map((n) => n.price_inr || STANDARD_NOTE_PRICE_INR));
      authoritativeAmount = pricing.bundlePriceInr;
    } else if (purchaseType === 'note') {
      const nId = Number(noteId);
      const note = db
        .prepare('SELECT id, price_inr, is_paid FROM notes WHERE id = ? AND course_id = ?')
        .get(nId, cId) as { id: number; price_inr: number; is_paid: number } | undefined;
      if (!note || note.is_paid !== 1) {
        res.status(400).json({ error: 'Selected note is invalid or free.' });
        return;
      }
      authoritativeAmount = note.price_inr || STANDARD_NOTE_PRICE_INR;
      resolvedNoteId = note.id;
    } else {
      res.status(400).json({ error: 'Invalid purchase type.' });
      return;
    }

    if (authoritativeAmount <= 0 || Number(submittedAmount) !== authoritativeAmount) {
      res.status(400).json({
        error: `Exact payment amount must be ₹${authoritativeAmount}.`,
      });
      return;
    }

    const paidAtClean = String(paidAt || '').trim();
    if (!paidAtClean) {
      res.status(400).json({ error: 'Payment date and time is required.' });
      return;
    }

    const ext = path.extname(req.file.originalname).toLowerCase() || '.png';
    const storedName = `${Date.now()}_${crypto.randomUUID()}_${sanitizeFilename(req.file.originalname)}${
      req.file.originalname.endsWith(ext) ? '' : ext
    }`;
    const fullPath = resolvePrivateStoragePath('payments', storedName);
    fs.writeFileSync(fullPath, req.file.buffer);

    const config = getSystemConfig(db);
    const upiId = config.upi_id || '8447078126@fam';
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO payments (
          student_id, course_id, note_id, purchase_type, amount_inr, upi_id, utr, paid_at,
          screenshot_storage_path, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      )
      .run(studentId, cId, resolvedNoteId, purchaseType, authoritativeAmount, upiId, cleanUtr, paidAtClean, storedName, now);

    const paymentId = Number(result.lastInsertRowid);

    db.prepare(
      'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, NULL, ?, ?, ?, ?, 0, ?)'
    ).run(
      'admin',
      'New Payment Pending Verification',
      `${req.studentRow!.full_name} (${req.studentRow!.student_id}) submitted UTR ${cleanUtr} for ₹${authoritativeAmount}.`,
      'payments',
      paymentId,
      now
    );

    writeAuditLog(db, 'student', req.studentRow!.student_id, 'PAYMENT_SUBMITTED', 'payment', String(paymentId), {
      utr: cleanUtr,
      amountInr: authoritativeAmount,
      purchaseType,
    });

    res.json({ ok: true, paymentId, status: 'pending' });
  });

  router.get('/student/payments', requireStudent, (req: AuthedRequest, res) => {
    const payments = db
      .prepare(
        `SELECT p.id, p.course_id, c.title as course_title, p.note_id, n.title as note_title,
                p.purchase_type, p.amount_inr, p.upi_id, p.utr, p.paid_at,
                p.status, p.admin_remark, p.reviewed_at, p.created_at
         FROM payments p
         JOIN courses c ON c.id = p.course_id
         LEFT JOIN notes n ON n.id = p.note_id
         WHERE p.student_id = ?
         ORDER BY p.created_at DESC`
      )
      .all(req.studentRow!.id);
    res.json({ payments });
  });

  // ==================== STUDENT PROJECT SYSTEM ====================

  router.get('/student/projects', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const rows = db
      .prepare(
        `SELECT sp.*, c.title as course_title
         FROM student_projects sp
         JOIN courses c ON c.id = sp.course_id
         WHERE sp.student_id = ?
         ORDER BY sp.updated_at DESC`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    const projects = rows.map((p) => {
      const files = db
        .prepare('SELECT id, project_id, file_name, mime_type, file_size, file_kind, created_at FROM project_files WHERE project_id = ? ORDER BY id ASC')
        .all(p.id) as Array<{ id: number; file_kind: string }>;
      const latestReview = db
        .prepare('SELECT * FROM project_reviews WHERE project_id = ? ORDER BY reviewed_at DESC LIMIT 1')
        .get(p.id) || null;
      let technologies: string[] = [];
      try {
        technologies = JSON.parse(String(p.technologies_json || '[]'));
      } catch {
        technologies = [];
      }
      const thumbFile = files.find((f) => f.file_kind === 'thumbnail') || files.find((f) => f.file_kind === 'screenshot');
      return {
        ...p,
        technologies,
        thumbnail_url: thumbFile ? `/api/student/projects/${p.id}/files/${thumbFile.id}` : p.thumbnail_path,
        files,
        latest_review: latestReview,
      };
    });

    res.json({ projects });
  });

  router.post('/student/projects', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const {
      courseId,
      title,
      shortDescription,
      fullDetails,
      category,
      technologies,
      githubUrl,
      liveUrl,
      demoVideoUrl,
      publicConsent,
      anonymousAuthor,
      submitForReview,
    } = req.body ?? {};

    const cId = Number(courseId);
    if (!Number.isInteger(cId) || !checkEnrollment(studentId, cId)) {
      res.status(403).json({ error: 'Select one of your assigned courses.' });
      return;
    }

    const cleanTitle = String(title || '').trim();
    const cleanShort = String(shortDescription || '').trim();
    const cleanCategory = String(category || '').trim();
    if (cleanTitle.length < 3 || cleanShort.length < 10 || !cleanCategory) {
      res.status(400).json({ error: 'Project title, description (min 10 chars), and category are required.' });
      return;
    }

    for (const urlVal of [githubUrl, liveUrl, demoVideoUrl]) {
      if (urlVal && !isValidSafeHttpUrl(String(urlVal))) {
        res.status(400).json({ error: 'URLs must use valid http:// or https:// addresses.' });
        return;
      }
    }

    const techList = Array.isArray(technologies)
      ? technologies.map((t) => String(t).trim()).filter(Boolean).slice(0, 15)
      : String(technologies || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 15);

    const status = submitForReview ? 'pending_review' : 'draft';
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO student_projects (
          student_id, course_id, title, short_description, full_details, category,
          technologies_json, thumbnail_path, demo_video_url, github_url, live_url,
          status, is_public, public_consent, anonymous_author, submitted_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
      )
      .run(
        studentId,
        cId,
        cleanTitle.slice(0, 160),
        cleanShort.slice(0, 400),
        String(fullDetails || '').trim().slice(0, 8000),
        cleanCategory.slice(0, 100),
        JSON.stringify(techList),
        demoVideoUrl ? String(demoVideoUrl).trim().slice(0, 500) : null,
        githubUrl ? String(githubUrl).trim().slice(0, 500) : null,
        liveUrl ? String(liveUrl).trim().slice(0, 500) : null,
        status,
        publicConsent ? 1 : 0,
        anonymousAuthor ? 1 : 0,
        submitForReview ? now : null,
        now,
        now
      );

    const projectId = Number(result.lastInsertRowid);

    if (submitForReview) {
      db.prepare(
        'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, NULL, ?, ?, ?, ?, 0, ?)'
      ).run(
        'admin',
        'New Project Submitted',
        `${req.studentRow!.full_name} submitted "${cleanTitle}" for review.`,
        'projects',
        projectId,
        now
      );
      db.prepare(
        'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
      ).run(
        'student',
        studentId,
        'Project Submitted for Review',
        `Your project "${cleanTitle}" is now pending admin review.`,
        'projects',
        projectId,
        now
      );
    }

    writeAuditLog(db, 'student', req.studentRow!.student_id, 'PROJECT_CREATED', 'project', String(projectId), {
      status,
    });

    res.json({ ok: true, projectId, status });
  });

  router.put('/student/projects/:projectId', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const projectId = Number(req.params.projectId);
    const existing = db
      .prepare('SELECT * FROM student_projects WHERE id = ? AND student_id = ?')
      .get(projectId, studentId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const {
      courseId,
      title,
      shortDescription,
      fullDetails,
      category,
      technologies,
      githubUrl,
      liveUrl,
      demoVideoUrl,
      publicConsent,
      anonymousAuthor,
      submitForReview,
    } = req.body ?? {};

    const action = submitForReview ? 'submit' : 'edit';
    const check = validateProjectMutation(existing.status as never, 'student', action);
    if (!check.allowed) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const cId = courseId ? Number(courseId) : Number(existing.course_id);
    if (!checkEnrollment(studentId, cId)) {
      res.status(403).json({ error: 'Selected course is not assigned to you.' });
      return;
    }

    for (const urlVal of [githubUrl, liveUrl, demoVideoUrl]) {
      if (urlVal && !isValidSafeHttpUrl(String(urlVal))) {
        res.status(400).json({ error: 'URLs must use valid http:// or https:// addresses.' });
        return;
      }
    }

    const techList = Array.isArray(technologies)
      ? technologies.map((t) => String(t).trim()).filter(Boolean).slice(0, 15)
      : String(technologies || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 15);

    const nextStatus = check.nextStatus || existing.status;
    const now = new Date().toISOString();

    // If re-submitting an approved project, unpublish from public showcase until re-approved
    const nextIsPublic = nextStatus === 'approved' ? Number(existing.is_public) : 0;

    db.prepare(
      `UPDATE student_projects SET
        course_id = ?, title = ?, short_description = ?, full_details = ?, category = ?,
        technologies_json = ?, demo_video_url = ?, github_url = ?, live_url = ?,
        status = ?, is_public = ?, public_consent = ?, anonymous_author = ?,
        submitted_at = CASE WHEN ? = 'pending_review' THEN ? ELSE submitted_at END,
        updated_at = ?
       WHERE id = ? AND student_id = ?`
    ).run(
      cId,
      String(title || existing.title).trim().slice(0, 160),
      String(shortDescription || existing.short_description).trim().slice(0, 400),
      String(fullDetails ?? existing.full_details).trim().slice(0, 8000),
      String(category || existing.category).trim().slice(0, 100),
      JSON.stringify(techList),
      demoVideoUrl ? String(demoVideoUrl).trim().slice(0, 500) : null,
      githubUrl ? String(githubUrl).trim().slice(0, 500) : null,
      liveUrl ? String(liveUrl).trim().slice(0, 500) : null,
      nextStatus,
      nextIsPublic,
      publicConsent ? 1 : 0,
      anonymousAuthor ? 1 : 0,
      nextStatus,
      now,
      now,
      projectId,
      studentId
    );

    if (nextStatus === 'pending_review') {
      db.prepare(
        'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, NULL, ?, ?, ?, ?, 0, ?)'
      ).run(
        'admin',
        'Project Submitted for Review',
        `${req.studentRow!.full_name} submitted "${String(title || existing.title).trim()}" for review.`,
        'projects',
        projectId,
        now
      );
    }

    res.json({ ok: true, status: nextStatus });
  });

  router.delete('/student/projects/:projectId', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const projectId = Number(req.params.projectId);
    const existing = db
      .prepare('SELECT id, status FROM student_projects WHERE id = ? AND student_id = ?')
      .get(projectId, studentId) as { id: number; status: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const check = validateProjectMutation(existing.status as never, 'student', 'delete');
    if (!check.allowed) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const files = db
      .prepare('SELECT storage_path FROM project_files WHERE project_id = ?')
      .all(projectId) as Array<{ storage_path: string }>;
    for (const f of files) {
      try {
        const p = resolvePrivateStoragePath('projects', f.storage_path);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore missing file cleanup
      }
    }

    db.prepare('DELETE FROM student_projects WHERE id = ? AND student_id = ?').run(projectId, studentId);
    res.json({ ok: true });
  });

  router.post(
    '/student/projects/:projectId/files',
    requireStudent,
    upload.array('files', 5),
    (req: AuthedRequest, res) => {
      const studentId = req.studentRow!.id;
      const projectId = Number(req.params.projectId);
      const project = db
        .prepare('SELECT id, status FROM student_projects WHERE id = ? AND student_id = ?')
        .get(projectId, studentId) as { id: number; status: string } | undefined;
      if (!project) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      const editCheck = validateProjectMutation(project.status as never, 'student', 'edit');
      if (!editCheck.allowed && project.status !== 'pending_review') {
        res.status(403).json({ error: editCheck.reason });
        return;
      }

      const uploaded = (req.files as Express.Multer.File[]) || [];
      if (uploaded.length === 0) {
        res.status(400).json({ error: 'No files attached.' });
        return;
      }

      const config = getSystemConfig(db);
      const maxUploadBytes = Number(config.max_upload_mb || 25) * 1024 * 1024;
      const maxVideoBytes = Number(config.max_video_upload_mb || 50) * 1024 * 1024;
      const preferredKind = String(req.body?.fileRole || '');

      const savedFiles: Array<Record<string, unknown>> = [];
      const now = new Date().toISOString();

      for (const file of uploaded) {
        const validation = validateUploadSignature(file.buffer, file.originalname, file.mimetype, 'project_file');
        if (!validation.valid || !validation.detectedKind) {
          res.status(400).json({ error: validation.reason || 'Invalid file type.' });
          return;
        }
        const limit = validation.detectedKind === 'video' ? maxVideoBytes : maxUploadBytes;
        if (file.size > limit) {
          res.status(400).json({
            error: `File "${sanitizeFilename(file.originalname)}" exceeds the ${Math.round(limit / (1024 * 1024))}MB limit.`,
          });
          return;
        }

        const kind =
          preferredKind === 'thumbnail' && validation.detectedKind === 'screenshot'
            ? 'thumbnail'
            : validation.detectedKind;

        const safeName = sanitizeFilename(file.originalname);
        const storedName = `${projectId}_${Date.now()}_${crypto.randomUUID()}_${safeName}`;
        const fullPath = resolvePrivateStoragePath('projects', storedName);
        fs.writeFileSync(fullPath, file.buffer);

        const ins = db
          .prepare(
            'INSERT INTO project_files (project_id, file_name, storage_path, mime_type, file_size, file_kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
          )
          .run(projectId, safeName, storedName, file.mimetype, file.size, kind, now);

        savedFiles.push({
          id: Number(ins.lastInsertRowid),
          file_name: safeName,
          file_kind: kind,
          file_size: file.size,
        });
      }

      res.json({ ok: true, files: savedFiles });
    }
  );

  router.get('/student/projects/:projectId/files/:fileId', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const projectId = Number(req.params.projectId);
    const fileId = Number(req.params.fileId);
    const row = db
      .prepare(
        `SELECT pf.* FROM project_files pf
         JOIN student_projects sp ON sp.id = pf.project_id
         WHERE pf.id = ? AND pf.project_id = ? AND sp.student_id = ?`
      )
      .get(fileId, projectId, studentId) as
      | { storage_path: string; mime_type: string; file_name: string }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Project file not found.' });
      return;
    }

    const fullPath = resolvePrivateStoragePath('projects', row.storage_path);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'File not found on storage.' });
      return;
    }
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${sanitizeFilename(row.file_name)}"`);
    fs.createReadStream(fullPath).pipe(res);
  });

  router.delete('/student/projects/:projectId/files/:fileId', requireStudent, (req: AuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const projectId = Number(req.params.projectId);
    const fileId = Number(req.params.fileId);

    const project = db
      .prepare('SELECT id, status FROM student_projects WHERE id = ? AND student_id = ?')
      .get(projectId, studentId) as { id: number; status: string } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const editCheck = validateProjectMutation(project.status as never, 'student', 'edit');
    if (!editCheck.allowed) {
      res.status(403).json({ error: editCheck.reason });
      return;
    }

    const fileRow = db
      .prepare('SELECT id, storage_path FROM project_files WHERE id = ? AND project_id = ?')
      .get(fileId, projectId) as { id: number; storage_path: string } | undefined;
    if (!fileRow) {
      res.status(404).json({ error: 'Project file not found.' });
      return;
    }

    try {
      const fullPath = resolvePrivateStoragePath('projects', fileRow.storage_path);
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // ignore missing file cleanup
    }

    db.prepare('DELETE FROM project_files WHERE id = ? AND project_id = ?').run(fileId, projectId);
    res.json({ ok: true });
  });

  router.get('/student/notifications', requireStudent, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT id, title, message, badge_label, audience_type, course_id, module_id,
                link_view, link_entity_id, is_read, created_at
         FROM notifications
         WHERE recipient_type = 'student' AND recipient_id = ?
         ORDER BY created_at DESC LIMIT 50`
      )
      .all(req.studentRow!.id);
    res.json({ notifications: rows });
  });

  router.post('/student/notifications/read-all', requireStudent, (req: AuthedRequest, res) => {
    db.prepare("UPDATE notifications SET is_read = 1 WHERE recipient_type = 'student' AND recipient_id = ?").run(
      req.studentRow!.id
    );
    res.json({ ok: true });
  });

  router.post('/student/notifications/:id/read', requireStudent, (req: AuthedRequest, res) => {
    db.prepare(
      "UPDATE notifications SET is_read = 1 WHERE id = ? AND recipient_type = 'student' AND recipient_id = ?"
    ).run(Number(req.params.id), req.studentRow!.id);
    res.json({ ok: true });
  });

  router.put('/student/profile', requireStudent, (req: AuthedRequest, res) => {
    const { fullName, email, phone } = req.body ?? {};
    const cleanName = String(fullName || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    const cleanEmail = email ? String(email).trim().slice(0, 180) : null;
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Invalid email format.' });
      return;
    }
    const cleanPhone = phone ? String(phone).trim().slice(0, 32) : null;
    db.prepare('UPDATE students SET full_name = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?').run(
      cleanName.slice(0, 120),
      cleanEmail,
      cleanPhone,
      new Date().toISOString(),
      req.studentRow!.id
    );
    res.json({ ok: true });
  });

  // ==================== ADMIN ENDPOINTS ====================

  router.get('/admin/overview', requireAdmin, (_req, res) => {
    const students = db
      .prepare('SELECT id, status, valid_from, valid_until FROM students')
      .all() as Array<{ id: number; status: string; valid_from: string; valid_until: string }>;

    let activeStudents = 0;
    let expiredStudents = 0;
    for (const s of students) {
      if (s.status !== 'active') continue;
      if (isAccountExpired(s.valid_from, s.valid_until).expired) expiredStudents++;
      else activeStudents++;
    }

    const activeCourses = (
      db.prepare("SELECT COUNT(*) as cnt FROM courses WHERE status = 'active' AND is_core_catalogue = 1").get() as {
        cnt: number;
      }
    ).cnt;
    const pendingPayments = (
      db.prepare("SELECT COUNT(*) as cnt FROM payments WHERE status = 'pending'").get() as { cnt: number }
    ).cnt;
    const approvedPayments = db
      .prepare("SELECT COUNT(*) as cnt, COALESCE(SUM(amount_inr), 0) as total FROM payments WHERE status = 'approved'")
      .get() as { cnt: number; total: number };
    const totalProjects = (
      db.prepare('SELECT COUNT(*) as cnt FROM student_projects').get() as { cnt: number }
    ).cnt;
    const pendingProjects = (
      db.prepare("SELECT COUNT(*) as cnt FROM student_projects WHERE status = 'pending_review'").get() as { cnt: number }
    ).cnt;
    const unreadNotifications = (
      db.prepare("SELECT COUNT(*) as cnt FROM notifications WHERE recipient_type = 'admin' AND is_read = 0").get() as {
        cnt: number;
      }
    ).cnt;

    const recentActivity = db
      .prepare(
        `SELECT lp.updated_at, s.student_id as student_code, s.full_name as student_name,
                l.title as lesson_title, c.title as course_title, lp.completed
         FROM lesson_progress lp
         JOIN students s ON s.id = lp.student_id
         JOIN lessons l ON l.id = lp.lesson_id
         JOIN courses c ON c.id = lp.course_id
         ORDER BY lp.updated_at DESC
         LIMIT 8`
      )
      .all();

    const recentUploads = db
      .prepare(
        `SELECT sp.id, sp.title, sp.status, sp.updated_at, s.student_id as student_code, s.full_name as student_name, c.title as course_title
         FROM student_projects sp
         JOIN students s ON s.id = sp.student_id
         JOIN courses c ON c.id = sp.course_id
         ORDER BY sp.updated_at DESC
         LIMIT 6`
      )
      .all();

    const auditLogs = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 12')
      .all();

    res.json({
      stats: {
        totalStudents: students.length,
        activeStudents,
        expiredStudents,
        activeCourses,
        pendingPayments,
        approvedPaymentsCount: approvedPayments.cnt,
        approvedPaymentsTotalInr: approvedPayments.total,
        totalProjects,
        pendingProjects,
        unreadNotifications,
      },
      recentActivity,
      recentUploads,
      auditLogs,
    });
  });

  router.get('/admin/students', requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, student_id, full_name, email, phone, avatar_url, must_change_password, status,
                valid_from, valid_until, address, enrollment_date, notes, archived_at, archived_by,
                last_login_at, created_at
         FROM students ORDER BY id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const students = rows.map((s) => {
      const assigned = db
        .prepare('SELECT course_id FROM enrollments WHERE student_id = ?')
        .all(s.id) as Array<{ course_id: number }>;
      const totalLessons = (
        db
          .prepare(
            `SELECT COUNT(*) as cnt FROM lessons l
             JOIN enrollments e ON e.course_id = l.course_id
             WHERE e.student_id = ? AND l.is_published = 1`
          )
          .get(s.id) as { cnt: number }
      ).cnt;
      const completedLessons = (
        db
          .prepare('SELECT COUNT(*) as cnt FROM lesson_progress WHERE student_id = ? AND completed = 1')
          .get(s.id) as { cnt: number }
      ).cnt;

      const validity = isAccountExpired(String(s.valid_from), String(s.valid_until));
      return {
        ...s,
        assignedCourseIds: assigned.map((a) => a.course_id),
        completedLessons,
        totalLessons,
        progressPct: totalLessons === 0 ? 0 : Math.round((completedLessons / totalLessons) * 100),
        isExpired: validity.expired,
        isArchived: Boolean(s.archived_at),
        daysRemaining: validity.daysRemaining,
      };
    });

    res.json({ students });
  });

  router.post('/admin/students', requireAdmin, (req: AuthedRequest, res) => {
    const {
      studentId,
      fullName,
      email,
      phone,
      temporaryPassword,
      validFrom,
      validUntil,
      address,
      enrollmentDate,
      notes,
      courseIds,
    } = req.body ?? {};
    const cleanName = String(fullName || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Student full name is required.' });
      return;
    }

    const pwCheck = validatePasswordStrength(String(temporaryPassword || ''));
    if (!pwCheck.valid) {
      res.status(400).json({ error: `Temporary password error: ${pwCheck.reason}` });
      return;
    }

    let generatedId = String(studentId || '').trim().toUpperCase();
    if (!generatedId) {
      const cfgPrefix = (getSystemConfig(db).student_id_prefix || 'BF').trim().toUpperCase();
      const count = (db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number }).cnt + 1;
      generatedId = `${cfgPrefix}-${new Date().getFullYear()}-${String(count).padStart(4, '0')}`;
      while (db.prepare('SELECT id FROM students WHERE student_id = ?').get(generatedId)) {
        generatedId = `${cfgPrefix}-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
      }
    }

    if (db.prepare('SELECT id FROM students WHERE upper(student_id) = ?').get(generatedId)) {
      res.status(409).json({ error: `Student ID "${generatedId}" already exists.` });
      return;
    }

    const now = new Date().toISOString();
    const vFrom = String(validFrom || now.slice(0, 10)).slice(0, 10);
    const defaultUntil = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
    const vUntil = String(validUntil || defaultUntil).slice(0, 10);
    const mustChangeFlag = req.body?.requirePasswordChange === true ? 1 : 0;

    const tx = db.transaction(() => {
      const result = db
        .prepare(
          `INSERT INTO students (
            student_id, full_name, email, phone, avatar_url, password_hash, must_change_password,
            status, valid_from, valid_until, address, enrollment_date, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          generatedId,
          cleanName.slice(0, 120),
          email ? String(email).trim().slice(0, 180) : null,
          phone ? String(phone).trim().slice(0, 32) : null,
          hashPassword(String(temporaryPassword)),
          mustChangeFlag,
          vFrom,
          vUntil,
          address ? String(address).trim().slice(0, 300) : null,
          enrollmentDate ? String(enrollmentDate).slice(0, 10) : vFrom,
          notes ? String(notes).trim().slice(0, 500) : null,
          now,
          now
        );
      const newId = Number(result.lastInsertRowid);

      const coursesArr = Array.isArray(courseIds) ? courseIds.map(Number).filter(Number.isInteger) : [];
      const enroll = db.prepare(
        'INSERT OR IGNORE INTO enrollments (student_id, course_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)'
      );
      for (const cId of coursesArr) {
        enroll.run(newId, cId, req.adminRow!.email, now);
      }

      if (coursesArr.length > 0) {
        db.prepare(
          'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, NULL, 0, ?)'
        ).run(
          'student',
          newId,
          'Courses Assigned',
          `Welcome to Bright Future Computer Training Centre. ${coursesArr.length} course(s) have been assigned to your account.`,
          'courses',
          now
        );
      }

      writeAuditLog(db, 'admin', req.adminRow!.email, 'STUDENT_CREATED', 'student', String(newId), {
        studentId: generatedId,
        courseCount: coursesArr.length,
      });

      return newId;
    });

    const newStudentId = tx();
    res.json({ ok: true, id: newStudentId, studentId: generatedId });
  });

  router.put('/admin/students/:id', requireAdmin, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const { fullName, email, phone, status, validFrom, validUntil, address, enrollmentDate, notes, courseIds } =
      req.body ?? {};
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      const nextStatus = status === 'inactive' ? 'inactive' : 'active';
      db.prepare(
        `UPDATE students
         SET full_name = ?, email = ?, phone = ?, status = ?, valid_from = ?, valid_until = ?,
             address = ?, enrollment_date = ?, notes = ?,
             archived_at = CASE WHEN ? = 'active' THEN NULL ELSE archived_at END,
             archived_by = CASE WHEN ? = 'active' THEN NULL ELSE archived_by END,
             updated_at = ?
         WHERE id = ?`
      ).run(
        String(fullName || existing.full_name).trim().slice(0, 120),
        email !== undefined ? (email ? String(email).trim().slice(0, 180) : null) : existing.email,
        phone !== undefined ? (phone ? String(phone).trim().slice(0, 32) : null) : existing.phone,
        nextStatus,
        String(validFrom || existing.valid_from).slice(0, 10),
        String(validUntil || existing.valid_until).slice(0, 10),
        address !== undefined ? (address ? String(address).trim().slice(0, 300) : null) : existing.address,
        enrollmentDate !== undefined
          ? enrollmentDate
            ? String(enrollmentDate).slice(0, 10)
            : null
          : existing.enrollment_date,
        notes !== undefined ? (notes ? String(notes).trim().slice(0, 500) : null) : existing.notes,
        nextStatus,
        nextStatus,
        now,
        id
      );

      if (Array.isArray(courseIds)) {
        const current = db
          .prepare('SELECT course_id FROM enrollments WHERE student_id = ?')
          .all(id) as Array<{ course_id: number }>;
        const currentSet = new Set(current.map((c) => c.course_id));
        const targetSet = new Set(courseIds.map(Number).filter(Number.isInteger));

        for (const cId of currentSet) {
          if (!targetSet.has(cId)) {
            db.prepare('DELETE FROM enrollments WHERE student_id = ? AND course_id = ?').run(id, cId);
          }
        }
        let added = 0;
        for (const cId of targetSet) {
          if (!currentSet.has(cId)) {
            db.prepare('INSERT INTO enrollments (student_id, course_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)').run(
              id,
              cId,
              req.adminRow!.email,
              now
            );
            added++;
          }
        }
        if (added > 0) {
          db.prepare(
            'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, NULL, 0, ?)'
          ).run(
            'student',
            id,
            'New Course Assigned',
            `${added} new course(s) have been assigned to your Bright Future student account.`,
            'courses',
            now
          );
        }
      }

      writeAuditLog(db, 'admin', req.adminRow!.email, 'STUDENT_UPDATED', 'student', String(id), {
        status,
        validUntil,
      });
    });

    tx();
    res.json({ ok: true });
  });

  router.post('/admin/students/:id/reset-password', requireAdmin, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { newPassword } = req.body ?? {};
    const pwCheck = validatePasswordStrength(String(newPassword || ''));
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.reason });
      return;
    }
    const existing = db.prepare('SELECT id, student_id FROM students WHERE id = ?').get(id) as
      | { id: number; student_id: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const requireChange = req.body?.requirePasswordChange === true ? 1 : 0;
    db.prepare('UPDATE students SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(String(newPassword)),
      requireChange,
      new Date().toISOString(),
      id
    );
    writeAuditLog(db, 'admin', req.adminRow!.email, 'STUDENT_PASSWORD_RESET', 'student', String(id), {
      studentId: existing.student_id,
    });
    res.json({ ok: true });
  });

  // Admin Course, Module, Lesson & Notes CMS
  router.get('/admin/courses', requireAdmin, (_req, res) => {
    const courses = db
      .prepare('SELECT * FROM courses ORDER BY is_core_catalogue DESC, sort_order ASC, id ASC')
      .all() as Array<Record<string, unknown>>;

    const enriched = courses.map((c) => {
      const modules = db
        .prepare('SELECT * FROM modules WHERE course_id = ? ORDER BY sort_order ASC, id ASC')
        .all(c.id) as Array<Record<string, unknown>>;
      const modulesWithLessons = modules.map((m) => {
        const lessonsRaw = db
          .prepare('SELECT * FROM lessons WHERE module_id = ? ORDER BY sort_order ASC, id ASC')
          .all(m.id) as Array<Record<string, unknown>>;
        const lessons = lessonsRaw.map((l) => ({
          ...l,
          attachments: db
            .prepare(
              'SELECT id, lesson_id, course_id, file_name, mime_type, file_size, attachment_kind, created_at FROM lesson_attachments WHERE lesson_id = ? ORDER BY id ASC'
            )
            .all(l.id),
        }));
        return { ...m, lessons };
      });
      const notes = (db.prepare('SELECT * FROM notes WHERE course_id = ? ORDER BY id ASC').all(c.id) as Array<Record<string, unknown>>).map((n) => ({
        ...n,
        notebook_data: safeJsonParse<NotebookChapterData | null>(n.notebook_json, null),
      }));
      const roadmapStages = (db.prepare('SELECT * FROM course_roadmap_stages WHERE course_id = ? ORDER BY sort_order ASC').all(c.id) as Array<Record<string, unknown>>).map((st) => ({
        ...st,
        topics: safeJsonParse<string[]>(st.topics_json, []),
        required_skills: safeJsonParse<string[]>(st.required_skills_json, []),
        practical_tasks: safeJsonParse<string[]>(st.practical_tasks_json, []),
        milestone_checkpoints: safeJsonParse<string[]>(st.milestone_checkpoints_json, []),
        required_lesson_ids: safeJsonParse<number[]>(st.required_lesson_ids_json, []),
      }));
      const exercises = (db.prepare('SELECT * FROM practice_exercises WHERE course_id = ? ORDER BY id ASC').all(c.id) as Array<Record<string, unknown>>).map((ex) => ({
        ...ex,
        steps: safeJsonParse<string[]>(ex.steps_json, []),
      }));
      const assessments = (db.prepare('SELECT * FROM assessments WHERE course_id = ? ORDER BY id ASC').all(c.id) as Array<Record<string, unknown>>).map((a) => ({
        ...a,
        questions: safeJsonParse(a.questions_json, []),
      }));
      const projectBriefs = (db.prepare('SELECT * FROM project_briefs WHERE course_id = ? ORDER BY id ASC').all(c.id) as Array<Record<string, unknown>>).map((pb) => ({
        ...pb,
        skills: safeJsonParse<string[]>(pb.skills_json, []),
        tools: safeJsonParse<string[]>(pb.tools_json, []),
        milestones: safeJsonParse<string[]>(pb.milestones_json, []),
        grading_criteria: safeJsonParse<string[]>(pb.grading_criteria_json, []),
      }));
      const resources = db.prepare('SELECT * FROM course_resources WHERE course_id = ? ORDER BY id ASC').all(c.id);
      const glossary = db.prepare('SELECT * FROM glossary_terms WHERE course_id = ? ORDER BY term ASC').all(c.id);
      const enrolledCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM enrollments WHERE course_id = ?').get(c.id) as { cnt: number }
      ).cnt;
      return {
        ...c,
        prerequisites: safeJsonParse<string[]>(c.prerequisites_json, []),
        learning_objectives: safeJsonParse<string[]>(c.learning_objectives_json, []),
        tools_and_technologies: safeJsonParse<string[]>(c.tools_and_technologies_json, []),
        public_sections: safeJsonParse<Partial<PublicCourseSectionsConfig>>(c.public_sections_json, {}),
        career_outlook: safeJsonParse(c.career_outlook_json, { disclaimer: '', roles: [], skills_summary: '' }),
        modules: modulesWithLessons,
        notes,
        roadmapStages,
        exercises,
        assessments,
        projectBriefs,
        resources,
        glossary,
        enrolledCount,
      };
    });

    res.json({ courses: enriched });
  });

  router.put('/admin/courses/:id', requireAdmin, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM courses WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const {
      title,
      shortDescription,
      fullDescription,
      status,
      introMarkdown,
      prerequisites,
      learningObjectives,
      syllabusSummary,
    } = req.body ?? {};
    const nextStatus = status === 'archived' || status === 'draft' ? status : 'active';
    const nextPublishStatus: PublishStatus =
      nextStatus === 'archived' ? 'archived' : nextStatus === 'draft' ? 'draft' : 'published';
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE courses SET
        title = ?, short_description = ?, full_description = ?, status = ?, publish_status = ?,
        intro_markdown = ?, prerequisites_json = ?, learning_objectives_json = ?, syllabus_summary = ?,
        version = version + 1, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      sanitizeRichTextInput(String(title || existing.title).trim()).slice(0, 140),
      sanitizeRichTextInput(String(shortDescription || existing.short_description).trim()).slice(0, 400),
      sanitizeRichTextInput(String(fullDescription || existing.full_description).trim()).slice(0, 2000),
      nextStatus,
      nextPublishStatus,
      introMarkdown !== undefined
        ? sanitizeRichTextInput(String(introMarkdown).trim()).slice(0, 4000)
        : String(existing.intro_markdown || ''),
      Array.isArray(prerequisites) ? JSON.stringify(prerequisites) : String(existing.prerequisites_json || '[]'),
      Array.isArray(learningObjectives) ? JSON.stringify(learningObjectives) : String(existing.learning_objectives_json || '[]'),
      syllabusSummary !== undefined
        ? sanitizeRichTextInput(String(syllabusSummary).trim()).slice(0, 1000)
        : String(existing.syllabus_summary || ''),
      req.adminRow!.email,
      now,
      id
    );
    recordContentVersion(db, {
      entityType: 'course',
      entityId: id,
      actorEmail: req.adminRow!.email,
      changeSummary: `Updated course details (${nextStatus})`,
      markPublished: nextStatus === 'active',
    });
    bumpContentRevision(db, { courseId: id, entityType: 'course', entityId: id, action: 'updated' });
    writeAuditLog(db, 'admin', req.adminRow!.email, 'COURSE_UPDATED', 'course', String(id), { nextStatus });
    res.json({ ok: true });
  });

  router.post('/admin/courses/:courseId/modules', requireAdmin, (req, res) => {
    const courseId = Number(req.params.courseId);
    const { title, description, sortOrder, publishStatus, scheduledAt } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: 'Module title is required.' });
      return;
    }
    const maxOrder = (
      db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM modules WHERE course_id = ?').get(courseId) as {
        m: number;
      }
    ).m;
    const pStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' ? publishStatus : 'published';
    const isPub = pStatus === 'draft' || pStatus === 'archived' ? 0 : 1;
    const now = new Date().toISOString();
    const resIns = db
      .prepare(
        `INSERT INTO modules (
           course_id, title, description, sort_order, is_published, publish_status, scheduled_at,
           version, updated_by, updated_at, published_by, published_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .run(
        courseId,
        sanitizeRichTextInput(String(title).trim()),
        sanitizeRichTextInput(String(description || '').trim()),
        Number(sortOrder) || maxOrder + 1,
        isPub,
        pStatus,
        scheduledAt ? String(scheduledAt) : null,
        req.adminRow!.email,
        now,
        isPub ? req.adminRow!.email : null,
        isPub ? now : null,
        now
      );
    const modId = Number(resIns.lastInsertRowid);
    recordContentVersion(db, {
      entityType: 'module',
      entityId: modId,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Created module',
      markPublished: Boolean(isPub),
    });
    bumpContentRevision(db, { courseId, entityType: 'module', entityId: modId, action: 'created' });
    res.json({ ok: true, id: modId });
  });

  router.put('/admin/modules/:moduleId', requireAdmin, (req, res) => {
    const moduleId = Number(req.params.moduleId);
    const { title, description, sortOrder, isPublished, publishStatus, scheduledAt } = req.body ?? {};
    const existing = db.prepare('SELECT * FROM modules WHERE id = ?').get(moduleId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Module not found.' });
      return;
    }
    const nextPublishStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' || publishStatus === 'published'
        ? publishStatus
        : isPublished === false
          ? 'draft'
          : isPublished === true
            ? 'published'
            : ((existing.publish_status as PublishStatus) || 'published');
    const nextIsPublished = nextPublishStatus === 'draft' || nextPublishStatus === 'archived' ? 0 : 1;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE modules SET title = ?, description = ?, sort_order = ?, is_published = ?,
         publish_status = ?, scheduled_at = ?, version = version + 1, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      sanitizeRichTextInput(String(title || existing.title).trim()),
      sanitizeRichTextInput(String(description ?? existing.description).trim()),
      Number(sortOrder ?? existing.sort_order),
      nextIsPublished,
      nextPublishStatus,
      scheduledAt !== undefined ? (scheduledAt ? String(scheduledAt) : null) : existing.scheduled_at,
      req.adminRow!.email,
      now,
      moduleId
    );
    recordContentVersion(db, {
      entityType: 'module',
      entityId: moduleId,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Updated module',
      markPublished: nextPublishStatus === 'published',
    });
    bumpContentRevision(db, { courseId: Number(existing.course_id), entityType: 'module', entityId: moduleId, action: 'updated' });
    res.json({ ok: true });
  });

  router.post('/admin/modules/:moduleId/lessons', requireAdmin, (req, res) => {
    const moduleId = Number(req.params.moduleId);
    const mod = db.prepare('SELECT id, course_id FROM modules WHERE id = ?').get(moduleId) as
      | { id: number; course_id: number }
      | undefined;
    if (!mod) {
      res.status(404).json({ error: 'Module not found.' });
      return;
    }
    const {
      title,
      summary,
      contentMarkdown,
      videoUrl,
      practicalExercise,
      codeExample,
      codeLanguage,
      assignmentPrompt,
      durationMinutes,
      quizQuestions,
      publishStatus,
      scheduledAt,
      notifyStudents,
    } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: 'Lesson title is required.' });
      return;
    }
    if (videoUrl && !isValidSafeHttpUrl(String(videoUrl))) {
      res.status(400).json({ error: 'Video URL must use http:// or https://' });
      return;
    }

    const maxOrder = (
      db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM lessons WHERE module_id = ?').get(moduleId) as {
        m: number;
      }
    ).m;
    const pStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' ? publishStatus : 'published';
    const isPub = pStatus === 'draft' || pStatus === 'archived' ? 0 : 1;
    const now = new Date().toISOString();
    const resIns = db
      .prepare(
        `INSERT INTO lessons (
          module_id, course_id, title, summary, content_markdown, video_url,
          practical_exercise, code_example, code_language, assignment_prompt,
          quiz_json, duration_minutes, sort_order, is_published, publish_status, scheduled_at,
          version, updated_by, updated_at, published_by, published_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .run(
        moduleId,
        mod.course_id,
        sanitizeRichTextInput(String(title).trim()),
        sanitizeRichTextInput(String(summary || '').trim()),
        sanitizeRichTextInput(String(contentMarkdown || '').trim()),
        videoUrl ? String(videoUrl).trim() : null,
        practicalExercise ? sanitizeRichTextInput(String(practicalExercise).trim()) : null,
        codeExample ? String(codeExample) : null,
        codeLanguage ? String(codeLanguage).trim() : 'typescript',
        assignmentPrompt ? sanitizeRichTextInput(String(assignmentPrompt).trim()) : null,
        Array.isArray(quizQuestions) ? JSON.stringify(quizQuestions) : '[]',
        Number(durationMinutes) || 25,
        maxOrder + 1,
        isPub,
        pStatus,
        scheduledAt ? String(scheduledAt) : null,
        req.adminRow!.email,
        now,
        isPub ? req.adminRow!.email : null,
        isPub ? now : null,
        now
      );

    const lessonId = Number(resIns.lastInsertRowid);
    recordContentVersion(db, {
      entityType: 'lesson',
      entityId: lessonId,
      actorEmail: req.adminRow!.email,
      changeSummary: `Created lesson (${pStatus})`,
      markPublished: Boolean(isPub),
    });

    if (pStatus === 'published' && notifyStudents !== false) {
      const enrolled = db
        .prepare('SELECT student_id FROM enrollments WHERE course_id = ?')
        .all(mod.course_id) as Array<{ student_id: number }>;
      const notify = db.prepare(
        `INSERT INTO notifications (recipient_type, recipient_id, title, message, badge_label, audience_type, course_id, module_id, link_view, link_entity_id, is_read, created_by, created_at)
         VALUES ('student', ?, ?, ?, 'NEW', 'course', ?, ?, 'courses', ?, 0, ?, ?)`
      );
      for (const e of enrolled) {
        notify.run(
          e.student_id,
          'New Lesson Published',
          `New lesson added: ${String(title).trim()}`,
          mod.course_id,
          moduleId,
          mod.course_id,
          req.adminRow!.email,
          now
        );
      }
    }

    bumpContentRevision(db, { courseId: mod.course_id, entityType: 'lesson', entityId: lessonId, action: 'created' });
    res.json({ ok: true, id: lessonId });
  });

  router.put('/admin/lessons/:lessonId', requireAdmin, (req, res) => {
    const lessonId = Number(req.params.lessonId);
    const existing = db.prepare('SELECT * FROM lessons WHERE id = ?').get(lessonId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Lesson not found.' });
      return;
    }
    const {
      title,
      summary,
      contentMarkdown,
      videoUrl,
      practicalExercise,
      codeExample,
      codeLanguage,
      assignmentPrompt,
      durationMinutes,
      quizQuestions,
      isPublished,
      publishStatus,
      scheduledAt,
      requiresReview,
      notifyStudents,
      sortOrder,
    } = req.body ?? {};
    if (videoUrl && !isValidSafeHttpUrl(String(videoUrl))) {
      res.status(400).json({ error: 'Video URL must use http:// or https://' });
      return;
    }
    const nextPublishStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' || publishStatus === 'published'
        ? publishStatus
        : isPublished === false
          ? 'draft'
          : isPublished === true
            ? 'published'
            : ((existing.publish_status as PublishStatus) || 'published');
    const nextIsPublished = nextPublishStatus === 'draft' || nextPublishStatus === 'archived' ? 0 : 1;
    const nextQuizJson = Array.isArray(quizQuestions) ? JSON.stringify(quizQuestions) : String(existing.quiz_json || '[]');
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE lessons SET
         title = ?, summary = ?, content_markdown = ?, video_url = ?, practical_exercise = ?,
         code_example = ?, code_language = ?, assignment_prompt = ?, duration_minutes = ?, quiz_json = ?,
         is_published = ?, publish_status = ?, scheduled_at = ?, requires_review = ?, sort_order = ?,
         version = version + 1, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      sanitizeRichTextInput(String(title || existing.title).trim()),
      sanitizeRichTextInput(String(summary ?? existing.summary).trim()),
      sanitizeRichTextInput(String(contentMarkdown ?? existing.content_markdown).trim()),
      videoUrl !== undefined ? (videoUrl ? String(videoUrl).trim() : null) : existing.video_url,
      practicalExercise !== undefined
        ? practicalExercise
          ? sanitizeRichTextInput(String(practicalExercise).trim())
          : null
        : existing.practical_exercise,
      codeExample !== undefined ? (codeExample ? String(codeExample) : null) : existing.code_example,
      codeLanguage !== undefined ? String(codeLanguage || 'typescript').trim() : existing.code_language,
      assignmentPrompt !== undefined
        ? assignmentPrompt
          ? sanitizeRichTextInput(String(assignmentPrompt).trim())
          : null
        : existing.assignment_prompt,
      durationMinutes !== undefined ? Math.max(1, Number(durationMinutes) || 25) : existing.duration_minutes,
      nextQuizJson,
      nextIsPublished,
      nextPublishStatus,
      scheduledAt !== undefined ? (scheduledAt ? String(scheduledAt) : null) : existing.scheduled_at,
      requiresReview !== undefined ? (requiresReview ? 1 : 0) : Number(existing.requires_review || 0),
      Number(sortOrder ?? existing.sort_order),
      req.adminRow!.email,
      now,
      lessonId
    );
    recordContentVersion(db, {
      entityType: 'lesson',
      entityId: lessonId,
      actorEmail: req.adminRow!.email,
      changeSummary: requiresReview ? 'Updated lesson (Review Recommended)' : 'Updated lesson',
      markPublished: nextPublishStatus === 'published',
    });
    if (notifyStudents && nextPublishStatus === 'published') {
      const enrolled = db
        .prepare('SELECT student_id FROM enrollments WHERE course_id = ?')
        .all(Number(existing.course_id)) as Array<{ student_id: number }>;
      const notify = db.prepare(
        `INSERT INTO notifications (recipient_type, recipient_id, title, message, badge_label, audience_type, course_id, link_view, link_entity_id, is_read, created_by, created_at)
         VALUES ('student', ?, ?, ?, ?, 'course', ?, 'courses', ?, 0, ?, ?)`
      );
      for (const e of enrolled) {
        notify.run(
          e.student_id,
          `Lesson Updated: ${String(title || existing.title).trim()}`,
          requiresReview
            ? `Important curriculum revision added — please review "${String(title || existing.title).trim()}".`
            : `Updated study content is now live for "${String(title || existing.title).trim()}".`,
          requiresReview ? 'UPDATED' : 'UPDATED',
          Number(existing.course_id),
          Number(existing.course_id),
          req.adminRow!.email,
          now
        );
      }
    }
    bumpContentRevision(db, { courseId: Number(existing.course_id), entityType: 'lesson', entityId: lessonId, action: 'updated' });
    res.json({ ok: true });
  });

  router.post('/admin/notes', requireAdmin, upload.single('pdf'), (req: AuthedRequest, res) => {
    const {
      courseId,
      moduleId,
      lessonId,
      title,
      description,
      scope,
      isPaid,
      priceInr,
      contentMarkdown,
      notebookData,
      publishStatus,
      scheduledAt,
    } = req.body ?? {};
    const cId = Number(courseId);
    if (!Number.isInteger(cId) || !title?.trim()) {
      res.status(400).json({ error: 'Course and note title are required.' });
      return;
    }

    let pdfStoragePath: string | null = null;
    if (req.file) {
      const pdfCheck = validateUploadSignature(req.file.buffer, req.file.originalname, req.file.mimetype, 'pdf');
      if (!pdfCheck.valid) {
        logContentOperation(db, {
          operation: 'NOTE_PDF_UPLOAD',
          status: 'failed',
          entityType: 'note',
          actorEmail: req.adminRow!.email,
          message: pdfCheck.reason || 'Invalid PDF upload.',
        });
        res.status(400).json({ error: pdfCheck.reason });
        return;
      }
      const storedName = `note_${Date.now()}_${crypto.randomUUID()}_${sanitizeFilename(req.file.originalname)}`;
      fs.writeFileSync(resolvePrivateStoragePath('notes', storedName), req.file.buffer);
      pdfStoragePath = storedName;
    }

    const paidFlag = isPaid === '1' || isPaid === true || isPaid === 'true' ? 1 : 0;
    const finalPrice = paidFlag ? Math.max(1, Number(priceInr) || STANDARD_NOTE_PRICE_INR) : 0;
    const cleanScope = scope === 'course' || scope === 'module' ? scope : 'lesson';
    const pStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' ? publishStatus : 'published';
    const isPub = pStatus === 'draft' || pStatus === 'archived' ? 0 : 1;
    let cleanNotebookJson: string | null = null;
    if (notebookData !== undefined && notebookData !== null && String(notebookData).trim()) {
      cleanNotebookJson = typeof notebookData === 'string' ? notebookData : JSON.stringify(notebookData);
    }
    const now = new Date().toISOString();

    const ins = db
      .prepare(
        `INSERT INTO notes (
          course_id, module_id, lesson_id, title, description, scope, is_paid, price_inr,
          content_markdown, notebook_json, pdf_storage_path, is_published, publish_status, scheduled_at,
          version, updated_by, published_by, published_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .run(
        cId,
        moduleId ? Number(moduleId) : null,
        lessonId ? Number(lessonId) : null,
        sanitizeRichTextInput(String(title).trim()),
        sanitizeRichTextInput(String(description || '').trim()),
        cleanScope,
        paidFlag,
        finalPrice,
        sanitizeRichTextInput(String(contentMarkdown || `# ${String(title).trim()}\n\n${String(description || '').trim()}`)),
        cleanNotebookJson,
        pdfStoragePath,
        isPub,
        pStatus,
        scheduledAt ? String(scheduledAt) : null,
        req.adminRow!.email,
        isPub ? req.adminRow!.email : null,
        isPub ? now : null,
        now,
        now
      );

    const noteId = Number(ins.lastInsertRowid);
    recordContentVersion(db, {
      entityType: 'note',
      entityId: noteId,
      actorEmail: req.adminRow!.email,
      changeSummary: `Created note (${pStatus})`,
      markPublished: Boolean(isPub),
    });

    if (pStatus === 'published') {
      const enrolled = db.prepare('SELECT student_id FROM enrollments WHERE course_id = ?').all(cId) as Array<{
        student_id: number;
      }>;
      const notify = db.prepare(
        `INSERT INTO notifications (recipient_type, recipient_id, title, message, badge_label, audience_type, course_id, link_view, link_entity_id, is_read, created_by, created_at)
         VALUES ('student', ?, ?, ?, 'NEW', 'course', ?, 'notes', ?, 0, ?, ?)`
      );
      for (const e of enrolled) {
        notify.run(
          e.student_id,
          'New Study Notes Added',
          `Notes published: ${String(title).trim()}`,
          cId,
          noteId,
          req.adminRow!.email,
          now
        );
      }
    }

    bumpContentRevision(db, { courseId: cId, entityType: 'note', entityId: noteId, action: 'created' });
    writeAuditLog(db, 'admin', req.adminRow!.email, 'NOTE_CREATED', 'note', String(noteId), {
      isPaid: paidFlag,
      priceInr: finalPrice,
    });

    res.json({ ok: true, id: noteId });
  });

  router.put('/admin/notes/:noteId', requireAdmin, upload.single('pdf'), (req: AuthedRequest, res) => {
    const noteId = Number(req.params.noteId);
    const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }

    const { title, description, isPaid, priceInr, contentMarkdown, notebookData, isPublished, publishStatus, scheduledAt } = req.body ?? {};
    let pdfStoragePath = existing.pdf_storage_path as string | null;

    if (req.file) {
      const pdfCheck = validateUploadSignature(req.file.buffer, req.file.originalname, req.file.mimetype, 'pdf');
      if (!pdfCheck.valid) {
        logContentOperation(db, {
          operation: 'NOTE_PDF_UPLOAD',
          status: 'failed',
          entityType: 'note',
          entityId: noteId,
          actorEmail: req.adminRow!.email,
          message: pdfCheck.reason || 'Invalid PDF upload.',
        });
        res.status(400).json({ error: pdfCheck.reason });
        return;
      }
      const storedName = `note_${Date.now()}_${crypto.randomUUID()}_${sanitizeFilename(req.file.originalname)}`;
      fs.writeFileSync(resolvePrivateStoragePath('notes', storedName), req.file.buffer);
      pdfStoragePath = storedName;
    }

    const paidFlag = isPaid !== undefined ? (isPaid === '1' || isPaid === true || isPaid === 'true' ? 1 : 0) : Number(existing.is_paid);
    const finalPrice = paidFlag ? Math.max(1, Number(priceInr || existing.price_inr) || STANDARD_NOTE_PRICE_INR) : 0;
    const nextPublishStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' || publishStatus === 'published'
        ? publishStatus
        : isPublished === '0' || isPublished === false || isPublished === 'false'
          ? 'draft'
          : isPublished === '1' || isPublished === true || isPublished === 'true'
            ? 'published'
            : ((existing.publish_status as PublishStatus) || 'published');
    const nextPublished = nextPublishStatus === 'draft' || nextPublishStatus === 'archived' ? 0 : 1;
    let nextNotebookJson = existing.notebook_json as string | null;
    if (notebookData !== undefined) {
      nextNotebookJson =
        notebookData === null
          ? null
          : typeof notebookData === 'string'
            ? notebookData
            : JSON.stringify(notebookData);
    }
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE notes SET title = ?, description = ?, is_paid = ?, price_inr = ?, content_markdown = ?, notebook_json = ?,
         is_published = ?, publish_status = ?, scheduled_at = ?, pdf_storage_path = ?, version = version + 1, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      sanitizeRichTextInput(String(title || existing.title).trim()),
      sanitizeRichTextInput(String(description ?? existing.description).trim()),
      paidFlag,
      finalPrice,
      sanitizeRichTextInput(String(contentMarkdown ?? existing.content_markdown)),
      nextNotebookJson,
      nextPublished,
      nextPublishStatus,
      scheduledAt !== undefined ? (scheduledAt ? String(scheduledAt) : null) : existing.scheduled_at,
      pdfStoragePath,
      req.adminRow!.email,
      now,
      noteId
    );

    recordContentVersion(db, {
      entityType: 'note',
      entityId: noteId,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Updated note / PDF',
      markPublished: nextPublishStatus === 'published',
    });
    bumpContentRevision(db, { courseId: Number(existing.course_id), entityType: 'note', entityId: noteId, action: 'updated' });
    writeAuditLog(db, 'admin', req.adminRow!.email, 'NOTE_UPDATED', 'note', String(noteId));
    res.json({ ok: true });
  });

  // Admin Payments & Entitlements
  router.get('/admin/payments', requireAdmin, (_req, res) => {
    const payments = db
      .prepare(
        `SELECT p.*, s.student_id as student_code, s.full_name as student_name,
                c.title as course_title, n.title as note_title
         FROM payments p
         JOIN students s ON s.id = p.student_id
         JOIN courses c ON c.id = p.course_id
         LEFT JOIN notes n ON n.id = p.note_id
         ORDER BY CASE WHEN p.status = 'pending' THEN 0 ELSE 1 END, p.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      payments: payments.map((p) => ({
        ...p,
        has_screenshot: Boolean(p.screenshot_storage_path),
      })),
    });
  });

  router.get('/admin/payments/:paymentId/screenshot', requireAdmin, (req, res) => {
    const paymentId = Number(req.params.paymentId);
    const payment = db
      .prepare('SELECT screenshot_storage_path FROM payments WHERE id = ?')
      .get(paymentId) as { screenshot_storage_path: string } | undefined;
    if (!payment || !payment.screenshot_storage_path) {
      res.status(404).json({ error: 'Payment screenshot not found.' });
      return;
    }
    const fullPath = resolvePrivateStoragePath('payments', payment.screenshot_storage_path);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Screenshot file missing.' });
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(fullPath).pipe(res);
  });

  router.post('/admin/payments/:paymentId/review', requireAdmin, (req: AuthedRequest, res) => {
    const paymentId = Number(req.params.paymentId);
    const { decision, remark } = req.body ?? {};
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be approved or rejected.' });
      return;
    }

    const payment = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(paymentId) as
      | {
          id: number;
          student_id: number;
          course_id: number;
          note_id: number | null;
          purchase_type: 'note' | 'course_bundle';
          amount_inr: number;
          utr: string;
          status: string;
        }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    if (payment.status !== 'pending') {
      res.status(400).json({ error: `Payment has already been ${payment.status}.` });
      return;
    }

    const now = new Date().toISOString();
    const cleanRemark = remark ? String(remark).trim().slice(0, 500) : null;

    const tx = db.transaction(() => {
      db.prepare(
        'UPDATE payments SET status = ?, admin_remark = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'
      ).run(decision, cleanRemark, req.adminRow!.email, now, paymentId);

      if (decision === 'approved') {
        db.prepare(
          `INSERT INTO note_entitlements (student_id, course_id, note_id, entitlement_type, payment_id, granted_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          payment.student_id,
          payment.course_id,
          payment.purchase_type === 'note' ? payment.note_id : null,
          payment.purchase_type,
          paymentId,
          req.adminRow!.email,
          now
        );

        db.prepare(
          'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
        ).run(
          'student',
          payment.student_id,
          'Payment Approved & PDF Unlocked',
          `Your payment (UTR ${payment.utr}, ₹${payment.amount_inr}) has been verified. Your PDF access is now unlocked.`,
          'notes',
          payment.course_id,
          now
        );
      } else {
        db.prepare(
          'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
        ).run(
          'student',
          payment.student_id,
          'Payment Rejected',
          `Payment UTR ${payment.utr} could not be verified.${cleanRemark ? ` Remark: ${cleanRemark}` : ''}`,
          'notes',
          payment.course_id,
          now
        );
      }

      writeAuditLog(db, 'admin', req.adminRow!.email, `PAYMENT_${decision.toUpperCase()}`, 'payment', String(paymentId), {
        utr: payment.utr,
        remark: cleanRemark,
      });
    });

    tx();
    res.json({ ok: true, status: decision });
  });

  // Admin Project Review & Public Showcase Curation
  router.get('/admin/projects', requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT sp.*, s.student_id as student_code, s.full_name as student_name, c.title as course_title
         FROM student_projects sp
         JOIN students s ON s.id = sp.student_id
         JOIN courses c ON c.id = sp.course_id
         ORDER BY CASE WHEN sp.status = 'pending_review' THEN 0 ELSE 1 END, sp.updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const projects = rows.map((p) => {
      const files = db
        .prepare('SELECT id, project_id, file_name, mime_type, file_size, file_kind, created_at FROM project_files WHERE project_id = ?')
        .all(p.id) as Array<{ id: number; file_kind: string }>;
      const latestReview = db
        .prepare('SELECT * FROM project_reviews WHERE project_id = ? ORDER BY reviewed_at DESC LIMIT 1')
        .get(p.id) || null;
      let technologies: string[] = [];
      try {
        technologies = JSON.parse(String(p.technologies_json || '[]'));
      } catch {
        technologies = [];
      }
      const thumbFile = files.find((f) => f.file_kind === 'thumbnail') || files.find((f) => f.file_kind === 'screenshot');
      return {
        ...p,
        technologies,
        thumbnail_url: thumbFile ? `/api/admin/projects/${p.id}/files/${thumbFile.id}` : p.thumbnail_path,
        files,
        latest_review: latestReview,
      };
    });

    res.json({ projects });
  });

  router.get('/admin/projects/:projectId/files/:fileId', requireAdmin, (req, res) => {
    const projectId = Number(req.params.projectId);
    const fileId = Number(req.params.fileId);
    const download = req.query.download === '1';

    const row = db
      .prepare('SELECT storage_path, mime_type, file_name FROM project_files WHERE id = ? AND project_id = ?')
      .get(fileId, projectId) as { storage_path: string; mime_type: string; file_name: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Project file not found.' });
      return;
    }

    const fullPath = resolvePrivateStoragePath('projects', row.storage_path);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'File missing on disk.' });
      return;
    }
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${sanitizeFilename(row.file_name)}"`
    );
    fs.createReadStream(fullPath).pipe(res);
  });

  router.post('/admin/projects/:projectId/review', requireAdmin, (req: AuthedRequest, res) => {
    const projectId = Number(req.params.projectId);
    const { status, privateFeedback, publicFeedback, rating, isPublic } = req.body ?? {};
    if (status !== 'approved' && status !== 'rejected' && status !== 'changes_requested') {
      res.status(400).json({ error: 'Review status must be approved, rejected, or changes_requested.' });
      return;
    }

    const project = db
      .prepare('SELECT * FROM student_projects WHERE id = ?')
      .get(projectId) as
      | { id: number; student_id: number; title: string; public_consent: number }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const now = new Date().toISOString();
    const finalIsPublic = status === 'approved' && Boolean(isPublic) && project.public_consent === 1 ? 1 : 0;
    const cleanRating = rating ? Math.min(5, Math.max(1, Number(rating))) : null;

    const tx = db.transaction(() => {
      db.prepare('UPDATE student_projects SET status = ?, is_public = ?, updated_at = ? WHERE id = ?').run(
        status,
        finalIsPublic,
        now,
        projectId
      );

      db.prepare(
        `INSERT INTO project_reviews (project_id, admin_id, admin_name, status, private_feedback, public_feedback, rating, reviewed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        projectId,
        req.adminRow!.id || null,
        req.adminRow!.name,
        status,
        privateFeedback ? String(privateFeedback).trim().slice(0, 2000) : null,
        publicFeedback ? String(publicFeedback).trim().slice(0, 1000) : null,
        cleanRating,
        now
      );

      const notifTitle =
        status === 'approved'
          ? 'Project Approved'
          : status === 'changes_requested'
            ? 'Project Changes Requested'
            : 'Project Rejected';
      const notifMsg =
        status === 'approved'
          ? `Your project "${project.title}" has been approved${finalIsPublic ? ' and featured in Student Creations' : ''}.`
          : `Your project "${project.title}" received review feedback (${status.replace('_', ' ')}).`;

      db.prepare(
        'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
      ).run('student', project.student_id, notifTitle, notifMsg, 'projects', projectId, now);

      writeAuditLog(db, 'admin', req.adminRow!.email, `PROJECT_${status.toUpperCase()}`, 'project', String(projectId), {
        isPublic: finalIsPublic,
      });
    });

    tx();
    res.json({ ok: true, status, isPublic: Boolean(finalIsPublic) });
  });

  router.patch('/admin/projects/:projectId/showcase', requireAdmin, (req: AuthedRequest, res) => {
    const projectId = Number(req.params.projectId);
    const { isPublic } = req.body ?? {};
    const project = db
      .prepare('SELECT id, status, public_consent FROM student_projects WHERE id = ?')
      .get(projectId) as { id: number; status: string; public_consent: number } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const check = validateProjectMutation(project.status as never, 'admin', 'toggle_public');
    if (!check.allowed) {
      res.status(400).json({ error: check.reason });
      return;
    }
    if (isPublic && project.public_consent !== 1) {
      res.status(400).json({ error: 'Student did not consent to public showcase display.' });
      return;
    }

    const nextVal = isPublic ? 1 : 0;
    db.prepare('UPDATE student_projects SET is_public = ?, updated_at = ? WHERE id = ?').run(
      nextVal,
      new Date().toISOString(),
      projectId
    );
    writeAuditLog(db, 'admin', req.adminRow!.email, 'PROJECT_SHOWCASE_TOGGLED', 'project', String(projectId), {
      isPublic: nextVal,
    });
    res.json({ ok: true, isPublic: Boolean(nextVal) });
  });

  // Admin Settings & Notifications
  router.get('/admin/settings', requireAdmin, (_req, res) => {
    res.json({ config: getSystemConfig(db) });
  });

  router.put('/admin/settings', requireAdmin, (req: AuthedRequest, res) => {
    const { upiId, upiPayeeName, maxUploadMb, maxVideoUploadMb } = req.body ?? {};
    const now = new Date().toISOString();
    const upsert = db.prepare(
      'INSERT INTO system_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );
    if (upiId && String(upiId).includes('@')) {
      upsert.run('upi_id', String(upiId).trim(), now);
    }
    if (upiPayeeName && String(upiPayeeName).trim()) {
      upsert.run('upi_payee_name', String(upiPayeeName).trim(), now);
    }
    if (maxUploadMb && Number(maxUploadMb) >= 1 && Number(maxUploadMb) <= 50) {
      upsert.run('max_upload_mb', String(Math.round(Number(maxUploadMb))), now);
    }
    if (maxVideoUploadMb && Number(maxVideoUploadMb) >= 5 && Number(maxVideoUploadMb) <= 55) {
      upsert.run('max_video_upload_mb', String(Math.round(Number(maxVideoUploadMb))), now);
    }
    writeAuditLog(db, 'admin', req.adminRow!.email, 'SETTINGS_UPDATED', 'system_config', 'global');
    res.json({ ok: true, config: getSystemConfig(db) });
  });

  router.get('/admin/notifications', requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        "SELECT id, title, message, link_view, link_entity_id, is_read, created_at FROM notifications WHERE recipient_type = 'admin' ORDER BY created_at DESC LIMIT 40"
      )
      .all();
    res.json({ notifications: rows });
  });

  router.post('/admin/notifications/read-all', requireAdmin, (_req, res) => {
    db.prepare("UPDATE notifications SET is_read = 1 WHERE recipient_type = 'admin'").run();
    res.json({ ok: true });
  });

  router.post('/admin/notifications/:id/read', requireAdmin, (req, res) => {
    db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND recipient_type = 'admin'").run(
      Number(req.params.id)
    );
    res.json({ ok: true });
  });

  registerLearningAndAdminCmsRoutes(
    router,
    db,
    requireStudent,
    requireAdmin,
    checkEnrollment,
    hasNoteAccess
  );

  registerCentralCmsRoutes(router, db, upload, requireStudent, requireAdmin, checkEnrollment);

  registerFeeRoutes(router, db, upload, requireStudent, requireAdmin);

  registerPublicCourseRoutes(router, db, requireAdmin);

  registerStudentImportAndLifecycleRoutes(router, db, upload, requireAdmin);

  registerSimsAndInstituteRoutes(router, db, upload, requireAdmin, requireStudent);

  return router;
}
