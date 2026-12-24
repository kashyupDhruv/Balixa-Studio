import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import type express from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type multer from 'multer';
import {
  computeAttendanceStats,
  escapeCsvCell,
  evaluateCertificateEligibility,
  formatAdmissionNumber,
  formatCertificateCode,
  formatStudentIdCode,
  inrToPaise,
  INSTITUTE_CONTACT_PHONE,
  INSTITUTE_NAME,
  neutralizeSpreadsheetCell,
  normalizeEnquiryMobile,
  paiseToInr,
  resolveIdCardDisplayStatus,
  sanitizeFilename,
  validateMobileNumber,
  validatePasswordStrength,
  validateUploadSignature,
} from '../shared/rules';
import type {
  AttendanceStatus,
  IdCardOrientation,
  IdCardTemplateKey,
  InstituteSiteConfig,
} from '../shared/types';
import { getSystemConfig, writeAuditLog } from './db';
import { computeStudentFeeLedger } from './feeRoutes';
import { safeJsonParse } from './learningRoutes';
import { streamCertificatePdf, streamStudentIdCardPdf } from './pdfGenerator';
import { hashPassword, resolvePrivateStoragePath, verifyRazorpaySignature } from './security';

const DEFAULT_SITE_CONFIG: InstituteSiteConfig = {
  institute_name: INSTITUTE_NAME,
  tagline: 'Practical Computer Education & Career-Oriented Training',
  contact_phone: INSTITUTE_CONTACT_PHONE,
  student_id_prefix: 'BF',
  about_intro:
    'Bright Future Computer Training Centre provides structured, hands-on computer education across core software engineering, web technologies, artificial intelligence, cyber security, digital media, and foundational office skills.',
  vision:
    'To build confident, self-reliant learners equipped with practical digital and technical proficiency for real-world responsibilities.',
  mission:
    'Deliver disciplined classroom and guided lab instruction combining clear conceptual notes, interactive practice, real projects, and fair assessments.',
  teaching_methodology:
    'Every topic moves from concept clarity and bilingual-friendly classroom notebooks to guided practical labs, assignments, assessments, and mentor-reviewed student projects.',
  infrastructure:
    'Structured computer training labs, projector-assisted concept briefings, downloadable offline A4 study notes, and centralized online student LMS access.',
  training_approach:
    'Learn step by step from fundamentals to project execution with individual progress tracking, batch mentoring, and transparent attendance records.',
  faculty: [],
  achievements: [],
  franchise_enabled: false,
  franchise_intro:
    'Organizations and educators interested in partnering with Bright Future Computer Training Centre may submit an authorized franchise inquiry below.',
  franchise_benefits: [
    'Structured 8-track technology curriculum plus diploma courses (CCA, DCA, Tally with GST, ADCA, ADITSM)',
    'Centralized LMS, digital Student ID cards, examination system, and verified certificate management',
    'Standardized practical labs, A4 study notebooks, and academic operations guidance',
  ],
  franchise_requirements: [
    'Dedicated classroom and computer laboratory space',
    'Qualified teaching faculty and student support coordinator',
    'Commitment to Bright Future Computer Training Centre academic quality standards',
  ],
  stats_display_note: 'All institute metrics below reflect verified database records or admin-approved summaries.',
  razorpay_enabled: false,
  razorpay_key_id: '',
};

function readSiteConfig(db: Database.Database): InstituteSiteConfig {
  const cfg = getSystemConfig(db);
  const parsed = safeJsonParse<Partial<InstituteSiteConfig>>(cfg.institute_site_config, {});
  return {
    ...DEFAULT_SITE_CONFIG,
    ...parsed,
    institute_name: parsed.institute_name?.trim() || INSTITUTE_NAME,
    contact_phone: parsed.contact_phone?.trim() || INSTITUTE_CONTACT_PHONE,
    student_id_prefix: (cfg.student_id_prefix || parsed.student_id_prefix || 'BF').trim().toUpperCase(),
    faculty: Array.isArray(parsed.faculty) ? parsed.faculty : [],
    achievements: Array.isArray(parsed.achievements) ? parsed.achievements : [],
    franchise_benefits: Array.isArray(parsed.franchise_benefits) ? parsed.franchise_benefits : DEFAULT_SITE_CONFIG.franchise_benefits,
    franchise_requirements: Array.isArray(parsed.franchise_requirements)
      ? parsed.franchise_requirements
      : DEFAULT_SITE_CONFIG.franchise_requirements,
  };
}

function nextSequentialStudentId(db: Database.Database, prefix: string): { studentId: string; admissionNumber: string } {
  const year = new Date().getUTCFullYear();
  const cleanPrefix = (prefix || 'BF').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'BF';
  const existingCodes = db.prepare('SELECT student_id, admission_number FROM students').all() as Array<{
    student_id: string;
    admission_number?: string | null;
  }>;

  let maxSeq = existingCodes.length;
  const studentPattern = new RegExp(`^${cleanPrefix}-${year}-(\\d+)$`, 'i');
  let maxAdmSeq = existingCodes.length;
  const admPattern = new RegExp(`^ADM-${year}-(\\d+)$`, 'i');

  for (const row of existingCodes) {
    const m = String(row.student_id || '').match(studentPattern);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
    if (row.admission_number) {
      const am = String(row.admission_number).match(admPattern);
      if (am) {
        const n = Number(am[1]);
        if (Number.isFinite(n) && n > maxAdmSeq) maxAdmSeq = n;
      }
    }
  }

  let seq = maxSeq + 1;
  let studentId = formatStudentIdCode(cleanPrefix, year, seq);
  while (db.prepare('SELECT id FROM students WHERE upper(student_id) = ?').get(studentId)) {
    seq++;
    studentId = formatStudentIdCode(cleanPrefix, year, seq);
  }

  let admSeq = maxAdmSeq + 1;
  let admissionNumber = formatAdmissionNumber(year, admSeq);
  while (db.prepare('SELECT id FROM students WHERE upper(admission_number) = ?').get(admissionNumber)) {
    admSeq++;
    admissionNumber = formatAdmissionNumber(year, admSeq);
  }

  return { studentId, admissionNumber };
}

function nextSequentialCardNumber(db: Database.Database): string {
  const year = new Date().getUTCFullYear();
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM student_id_cards').get() as { cnt: number };
  let seq = (countRow?.cnt || 0) + 1;
  let candidate = `BF-ID-${year}-${String(seq).padStart(4, '0')}`;
  while (db.prepare('SELECT id FROM student_id_cards WHERE card_number = ?').get(candidate)) {
    seq++;
    candidate = `BF-ID-${year}-${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

function nextSequentialCertCode(db: Database.Database): string {
  const year = new Date().getUTCFullYear();
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM certificates').get() as { cnt: number };
  let seq = (countRow?.cnt || 0) + 1;
  let candidate = formatCertificateCode(year, seq);
  while (db.prepare('SELECT id FROM certificates WHERE certificate_code = ?').get(candidate)) {
    seq++;
    candidate = formatCertificateCode(year, seq);
  }
  return candidate;
}

function buildVerifyBaseUrl(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function registerSimsAndInstituteRoutes(
  router: express.Router,
  db: Database.Database,
  upload: multer.Multer,
  requireAdmin: RequestHandler,
  requireStudent: RequestHandler
): void {
  const requireSuperAdmin = (req: Request, res: Response, next: NextFunction) => {
    requireAdmin(req, res, () => {
      if (req.adminRow?.role !== 'super_admin') {
        res.status(403).json({ error: 'Super Administrator role required for this action.' });
        return;
      }
      next();
    });
  };

  // ==================== PUBLIC INSTITUTE SITE & VERIFICATION ====================

  router.get('/public/site', (_req, res) => {
    const config = readSiteConfig(db);

    const additionalCourses = (
      db
        .prepare('SELECT * FROM additional_courses WHERE is_published = 1 ORDER BY sort_order ASC, id ASC')
        .all() as Array<Record<string, unknown>>
    ).map((r) => ({
      ...r,
      syllabus_highlights: safeJsonParse<string[]>(r.syllabus_highlights_json, []),
    }));

    const branches = db
      .prepare("SELECT * FROM branches WHERE is_public = 1 AND status = 'active' ORDER BY id ASC")
      .all();

    const gallery = (
      db
        .prepare('SELECT id, title, category, caption, is_published, sort_order, created_at FROM gallery_items WHERE is_published = 1 ORDER BY sort_order ASC, id DESC')
        .all() as Array<Record<string, unknown>>
    ).map((g) => ({
      ...g,
      image_url: `/api/public/gallery/${g.id}/image`,
    }));

    const stats = {
      active_students: (
        db.prepare("SELECT COUNT(*) as cnt FROM students WHERE status = 'active' AND archived_at IS NULL").get() as {
          cnt: number;
        }
      ).cnt,
      total_students: (
        db.prepare('SELECT COUNT(*) as cnt FROM students WHERE archived_at IS NULL').get() as { cnt: number }
      ).cnt,
      main_courses_count: (
        db
          .prepare("SELECT COUNT(*) as cnt FROM courses WHERE status = 'active' AND is_core_catalogue = 1 AND COALESCE(is_public_syllabus, 1) = 1")
          .get() as { cnt: number }
      ).cnt,
      additional_courses_count: additionalCourses.length,
      approved_projects_count: (
        db.prepare("SELECT COUNT(*) as cnt FROM student_projects WHERE status = 'approved'").get() as { cnt: number }
      ).cnt,
      issued_certificates_count: (
        db.prepare("SELECT COUNT(*) as cnt FROM certificates WHERE status = 'valid'").get() as { cnt: number }
      ).cnt,
      active_batches_count: (
        db.prepare("SELECT COUNT(*) as cnt FROM batches WHERE status = 'active'").get() as { cnt: number }
      ).cnt,
      branches_count: branches.length,
    };

    res.json({
      site: config,
      additionalCourses,
      branches,
      gallery,
      stats,
    });
  });

  router.get('/public/gallery/:id/image', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid image ID.' });
      return;
    }
    const row = db
      .prepare('SELECT storage_path, mime_type FROM gallery_items WHERE id = ? AND is_published = 1')
      .get(id) as { storage_path: string; mime_type: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Gallery item not found.' });
      return;
    }
    try {
      const fullPath = resolvePrivateStoragePath('gallery', row.storage_path);
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Gallery image missing on disk.' });
        return;
      }
      res.setHeader('Content-Type', row.mime_type);
      res.setHeader('Cache-Control', 'public, max-age=300');
      fs.createReadStream(fullPath).pipe(res);
    } catch {
      res.status(403).json({ error: 'Invalid gallery image reference.' });
    }
  });

  router.post('/public/admission-enquiry', (req, res) => {
    const { studentName, mobile, email, interestedCourse, preferredBranch, preferredBatch, qualification, message } =
      req.body ?? {};
    const cleanName = String(studentName || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Student full name is required.' });
      return;
    }
    const mobileCheck = validateMobileNumber(String(mobile || ''));
    if (!mobileCheck.valid || !mobileCheck.normalized) {
      res.status(400).json({ error: 'Valid 7-15 digit mobile number is required.' });
      return;
    }
    const cleanCourse = String(interestedCourse || '').trim();
    if (!cleanCourse) {
      res.status(400).json({ error: 'Please select a course of interest.' });
      return;
    }
    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Invalid email address format.' });
      return;
    }

    const normMobile = normalizeEnquiryMobile(mobileCheck.normalized);
    const recentDup = db
      .prepare(
        `SELECT id FROM admission_enquiries
         WHERE (mobile LIKE ? OR (? IS NOT NULL AND lower(email) = ?))
           AND lower(interested_course) = ?
           AND status != 'Not Interested'
         LIMIT 1`
      )
      .get(`%${normMobile}`, cleanEmail, cleanEmail, cleanCourse.toLowerCase()) as { id: number } | undefined;

    const now = new Date().toISOString();
    const isDuplicate = recentDup ? 1 : 0;

    const result = db
      .prepare(
        `INSERT INTO admission_enquiries (
          student_name, mobile, email, interested_course, preferred_branch, preferred_batch,
          qualification, message, status, assigned_to, follow_up_notes, is_duplicate, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'New', '', '', ?, ?, ?)`
      )
      .run(
        cleanName.slice(0, 120),
        mobileCheck.normalized,
        cleanEmail,
        cleanCourse.slice(0, 140),
        String(preferredBranch || '').trim().slice(0, 120),
        String(preferredBatch || '').trim().slice(0, 120),
        String(qualification || '').trim().slice(0, 120),
        String(message || '').trim().slice(0, 1000),
        isDuplicate,
        now,
        now
      );
    const enquiryId = Number(result.lastInsertRowid);

    db.prepare(
      'INSERT INTO admission_enquiry_logs (enquiry_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(enquiryId, 'New', isDuplicate ? 'Submitted from public portal (potential duplicate detected)' : 'Submitted from public portal', 'public_applicant', now);

    db.prepare(
      'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, NULL, ?, ?, ?, ?, 0, ?)'
    ).run(
      'admin',
      'New Admission Enquiry',
      `${cleanName} (${mobileCheck.normalized}) enquired for ${cleanCourse}.`,
      'admissions',
      enquiryId,
      now
    );

    res.json({
      ok: true,
      id: enquiryId,
      isDuplicate: Boolean(isDuplicate),
      message: `Thank you. Your admission enquiry for ${cleanCourse} has been recorded. Our team will reach out shortly, or call ${INSTITUTE_CONTACT_PHONE}.`,
    });
  });

  router.post('/public/franchise-enquiry', (req, res) => {
    const { applicantName, organizationName, mobile, email, city, state, experience, message } = req.body ?? {};
    const cleanName = String(applicantName || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Applicant name is required.' });
      return;
    }
    const mobileCheck = validateMobileNumber(String(mobile || ''));
    if (!mobileCheck.valid || !mobileCheck.normalized) {
      res.status(400).json({ error: 'Valid mobile number is required.' });
      return;
    }
    const now = new Date().toISOString();
    const resIns = db
      .prepare(
        `INSERT INTO franchise_inquiries (
          applicant_name, organization_name, mobile, email, city, state, experience, message,
          status, admin_notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'New', '', ?, ?)`
      )
      .run(
        cleanName.slice(0, 120),
        String(organizationName || '').trim().slice(0, 140),
        mobileCheck.normalized,
        email ? String(email).trim().slice(0, 180) : null,
        String(city || '').trim().slice(0, 100),
        String(state || '').trim().slice(0, 100),
        String(experience || '').trim().slice(0, 300),
        String(message || '').trim().slice(0, 1500),
        now,
        now
      );

    db.prepare(
      'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, NULL, ?, ?, ?, ?, 0, ?)'
    ).run(
      'admin',
      'New Franchise Inquiry',
      `${cleanName} (${String(city || 'Location unspecified').trim()}) submitted a franchise inquiry.`,
      'franchise',
      Number(resIns.lastInsertRowid),
      now
    );

    res.json({ ok: true, message: 'Franchise inquiry recorded. Bright Future administration will review it.' });
  });

  // Public Student ID Card QR Verification (Strictly exposes non-sensitive fields only)
  router.get('/public/verify/student/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 6) {
      res.status(400).json({ error: 'Invalid verification token.' });
      return;
    }
    const card = db
      .prepare(
        `SELECT c.card_number, c.issue_date, c.valid_until, c.primary_course_title, c.status, c.revoked_reason,
                s.student_id as student_code, s.full_name as student_name, s.status as account_status, s.archived_at
         FROM student_id_cards c
         JOIN students s ON s.id = c.student_id
         WHERE c.verification_token = ?`
      )
      .get(token) as
      | {
          card_number: string;
          issue_date: string;
          valid_until: string;
          primary_course_title: string;
          status: string;
          revoked_reason: string | null;
          student_code: string;
          student_name: string;
          account_status: string;
          archived_at: string | null;
        }
      | undefined;

    if (!card) {
      res.status(404).json({ error: 'No Student ID card found matching this verification QR code.' });
      return;
    }

    let displayStatus = resolveIdCardDisplayStatus({
      status: card.status,
      validUntil: card.valid_until,
    });
    if (card.archived_at || card.account_status !== 'active') {
      displayStatus = 'Revoked';
    }

    const site = readSiteConfig(db);
    res.json({
      valid: displayStatus === 'Valid',
      institute_name: site.institute_name,
      contact_phone: site.contact_phone,
      student_name: card.student_name,
      student_id: card.student_code,
      primary_course: card.primary_course_title || 'Computer Training Program',
      issue_date: card.issue_date,
      valid_until: card.valid_until,
      status: displayStatus,
      revoked_reason: displayStatus === 'Revoked' ? card.revoked_reason || 'Card revoked or student account inactive' : null,
      card_number: card.card_number,
    });
  });

  // Public Certificate Verification
  router.get('/public/verify/certificate', (req, res) => {
    const code = String(req.query.code || req.query.token || '').trim();
    if (!code) {
      res.status(400).json({ error: 'Enter a certificate number or scan QR token.' });
      return;
    }
    const cert = db
      .prepare(
        `SELECT certificate_code, student_name_snapshot, student_code_snapshot, course_title_snapshot,
                issue_date, grade_remark, status, revoked_reason
         FROM certificates
         WHERE upper(certificate_code) = upper(?) OR verification_token = ?`
      )
      .get(code, code) as
      | {
          certificate_code: string;
          student_name_snapshot: string;
          student_code_snapshot: string;
          course_title_snapshot: string;
          issue_date: string;
          grade_remark: string;
          status: string;
          revoked_reason: string | null;
        }
      | undefined;

    if (!cert) {
      res.status(404).json({ found: false, error: 'Certificate not found.' });
      return;
    }

    const site = readSiteConfig(db);
    res.json({
      found: true,
      institute_name: site.institute_name,
      certificate_code: cert.certificate_code,
      student_name: cert.student_name_snapshot,
      student_id: cert.student_code_snapshot,
      course_name: cert.course_title_snapshot,
      issue_date: cert.issue_date,
      grade_remark: cert.grade_remark,
      status: cert.status === 'revoked' ? 'Revoked' : 'Valid',
      revoked_reason: cert.status === 'revoked' ? cert.revoked_reason : null,
    });
  });

  // ==================== STUDENT SIMS, ID CARD & CERTIFICATES ====================

  router.get('/student/photo', requireStudent, (req, res) => {
    const s = db.prepare('SELECT photo_path FROM students WHERE id = ?').get(req.studentRow!.id) as
      | { photo_path: string | null }
      | undefined;
    if (!s?.photo_path) {
      res.status(404).json({ error: 'No student photo uploaded.' });
      return;
    }
    try {
      const fullPath = resolvePrivateStoragePath('student_photos', s.photo_path);
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Student photo missing on disk.' });
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.setHeader('Content-Type', ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      fs.createReadStream(fullPath).pipe(res);
    } catch {
      res.status(403).json({ error: 'Invalid photo reference.' });
    }
  });

  router.get('/student/sims-overview', requireStudent, (req, res) => {
    const studentId = req.studentRow!.id;
    const enrollments = db
      .prepare(
        `SELECT e.*, c.title as course_title, c.slug as course_slug, c.estimated_duration,
                b.batch_code, b.batch_name, b.schedule_text, b.instructor_name as batch_instructor
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id
         LEFT JOIN batches b ON b.id = e.batch_id
         WHERE e.student_id = ?
         ORDER BY c.sort_order ASC`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    const attendanceRecords = db
      .prepare(
        `SELECT sa.*, c.title as course_title, b.batch_name
         FROM student_attendance sa
         JOIN courses c ON c.id = sa.course_id
         LEFT JOIN batches b ON b.id = sa.batch_id
         WHERE sa.student_id = ?
         ORDER BY sa.attendance_date DESC LIMIT 90`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    const attendanceStats = computeAttendanceStats(
      attendanceRecords.map((r) => ({ status: String(r.status || '') }))
    );

    const certificates = db
      .prepare('SELECT * FROM certificates WHERE student_id = ? ORDER BY issue_date DESC, id DESC')
      .all(studentId);

    const feeSummary = computeStudentFeeLedger(db, studentId).summary;
    const site = readSiteConfig(db);

    res.json({
      enrollments,
      attendanceRecords,
      attendanceStats,
      certificates,
      feeSummary,
      siteConfig: {
        institute_name: site.institute_name,
        contact_phone: site.contact_phone,
        razorpay_enabled: site.razorpay_enabled,
        razorpay_key_id: site.razorpay_key_id,
      },
    });
  });

  router.get('/student/id-card', requireStudent, (req, res) => {
    const studentId = req.studentRow!.id;
    const card = db
      .prepare(
        `SELECT c.*, s.student_id as student_code, s.full_name as student_name, s.photo_path, s.valid_until as account_valid_until
         FROM student_id_cards c
         JOIN students s ON s.id = c.student_id
         WHERE c.student_id = ? AND c.status != 'reissued'
         ORDER BY c.id DESC LIMIT 1`
      )
      .get(studentId) as Record<string, unknown> | undefined;

    if (!card) {
      res.json({ card: null });
      return;
    }

    const displayStatus = resolveIdCardDisplayStatus({
      status: String(card.status),
      validUntil: String(card.valid_until || ''),
    });

    res.json({
      card: {
        ...card,
        has_photo: Boolean(card.photo_path),
        photo_url: card.photo_path ? '/api/student/photo' : null,
        display_status: displayStatus,
        verify_path: `/verify/student/${card.verification_token}`,
      },
    });
  });

  router.get('/student/id-card/pdf', requireStudent, async (req, res) => {
    const studentId = req.studentRow!.id;
    const card = db
      .prepare(
        `SELECT c.*, s.student_id as student_code, s.full_name as student_name, s.photo_path
         FROM student_id_cards c
         JOIN students s ON s.id = c.student_id
         WHERE c.student_id = ? AND c.status != 'reissued'
         ORDER BY c.id DESC LIMIT 1`
      )
      .get(studentId) as Record<string, unknown> | undefined;

    if (!card) {
      res.status(404).json({ error: 'No Student ID card has been issued for your account yet.' });
      return;
    }

    let photoAbs: string | null = null;
    if (card.photo_path) {
      try {
        photoAbs = resolvePrivateStoragePath('student_photos', String(card.photo_path));
      } catch {
        photoAbs = null;
      }
    }

    await streamStudentIdCardPdf(res, {
      cardNumber: String(card.card_number),
      studentCode: String(card.student_code),
      studentName: String(card.student_name),
      admissionNumber: String(card.admission_number || ''),
      primaryCourseTitle: String(card.primary_course_title || ''),
      batchName: String(card.batch_name || ''),
      issueDate: String(card.issue_date),
      validUntil: String(card.valid_until),
      emergencyContact: String(card.emergency_contact || ''),
      templateKey: (card.template_key as IdCardTemplateKey) || 'royal_gold',
      orientation: (card.orientation as IdCardOrientation) || 'horizontal',
      verifyUrl: `${buildVerifyBaseUrl(req)}/verify/student/${card.verification_token}`,
      photoAbsolutePath: photoAbs,
    });
  });

  router.get('/student/certificates/:code/pdf', requireStudent, async (req, res) => {
    const cert = db
      .prepare('SELECT * FROM certificates WHERE certificate_code = ? AND student_id = ?')
      .get(String(req.params.code || ''), req.studentRow!.id) as Record<string, unknown> | undefined;
    if (!cert) {
      res.status(404).json({ error: 'Certificate not found.' });
      return;
    }
    if (cert.status === 'revoked') {
      res.status(403).json({ error: 'Revoked certificates cannot be downloaded.' });
      return;
    }
    await streamCertificatePdf(res, {
      certificateCode: String(cert.certificate_code),
      studentName: String(cert.student_name_snapshot),
      studentCode: String(cert.student_code_snapshot),
      courseTitle: String(cert.course_title_snapshot),
      issueDate: String(cert.issue_date),
      gradeRemark: String(cert.grade_remark || 'Completed'),
      verifyUrl: `${buildVerifyBaseUrl(req)}/verify/certificate?code=${encodeURIComponent(String(cert.certificate_code))}`,
    });
  });

  // ==================== ADMIN SIMS: FULL ADMISSION & CENTRAL PROFILE ====================

  router.post('/admin/students/admit', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    const fullName = String(body.fullName || '').trim();
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Student full name is required.' });
      return;
    }
    const mobileCheck = validateMobileNumber(String(body.phone || ''));
    if (!mobileCheck.valid) {
      res.status(400).json({ error: 'Invalid mobile number format.' });
      return;
    }

    const createLogin = body.createLogin !== false;
    const rawPassword = String(body.temporaryPassword || 'Bright@2026');
    if (createLogin) {
      const pw = validatePasswordStrength(rawPassword);
      if (!pw.valid) {
        res.status(400).json({ error: pw.reason });
        return;
      }
    }

    const site = readSiteConfig(db);
    const seq = nextSequentialStudentId(db, String(body.studentIdPrefix || site.student_id_prefix || 'BF'));
    const studentCode = body.studentId ? String(body.studentId).trim().toUpperCase() : seq.studentId;
    const admissionNumber = body.admissionNumber ? String(body.admissionNumber).trim().toUpperCase() : seq.admissionNumber;

    if (db.prepare('SELECT id FROM students WHERE upper(student_id) = ?').get(studentCode)) {
      res.status(409).json({ error: `Student ID "${studentCode}" already exists.` });
      return;
    }

    const now = new Date().toISOString();
    const vFrom = String(body.validFrom || now.slice(0, 10)).slice(0, 10);
    const defaultUntil = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
    const vUntil = String(body.validUntil || defaultUntil).slice(0, 10);
    const mustChange = body.requirePasswordChange === true ? 1 : 0;
    const status = body.status === 'inactive' ? 'inactive' : 'active';

    const courseIds = Array.isArray(body.courseIds) ? body.courseIds.map(Number).filter(Number.isInteger) : [];
    const batchId = body.batchId ? Number(body.batchId) : null;
    const branchId = body.branchId ? Number(body.branchId) : null;
    const enquiryId = body.enquiryId ? Number(body.enquiryId) : null;

    const tx = db.transaction(() => {
      const passwordHash = hashPassword(createLogin ? rawPassword : crypto.randomBytes(12).toString('hex'));
      const ins = db
        .prepare(
          `INSERT INTO students (
            student_id, admission_number, full_name, father_name, mother_name, date_of_birth, gender,
            email, phone, alt_phone, address, city, state, pin_code,
            qualification, school_college, passing_year, previous_marks,
            branch_id, emergency_contact, enrollment_date, notes,
            password_hash, must_change_password, status, valid_from, valid_until,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          studentCode,
          admissionNumber,
          fullName.slice(0, 120),
          body.fatherName ? String(body.fatherName).trim().slice(0, 120) : null,
          body.motherName ? String(body.motherName).trim().slice(0, 120) : null,
          body.dateOfBirth ? String(body.dateOfBirth).slice(0, 10) : null,
          body.gender ? String(body.gender).slice(0, 20) : null,
          body.email ? String(body.email).trim().toLowerCase().slice(0, 180) : null,
          mobileCheck.normalized,
          body.altPhone ? String(body.altPhone).trim().slice(0, 32) : null,
          body.address ? String(body.address).trim().slice(0, 300) : null,
          body.city ? String(body.city).trim().slice(0, 100) : null,
          body.state ? String(body.state).trim().slice(0, 100) : null,
          body.pinCode ? String(body.pinCode).trim().slice(0, 20) : null,
          body.qualification ? String(body.qualification).trim().slice(0, 120) : null,
          body.schoolCollege ? String(body.schoolCollege).trim().slice(0, 160) : null,
          body.passingYear ? String(body.passingYear).trim().slice(0, 16) : null,
          body.previousMarks ? String(body.previousMarks).trim().slice(0, 40) : null,
          branchId,
          body.emergencyContact ? String(body.emergencyContact).trim().slice(0, 60) : null,
          body.enrollmentDate ? String(body.enrollmentDate).slice(0, 10) : vFrom,
          body.notes ? String(body.notes).trim().slice(0, 500) : null,
          passwordHash,
          mustChange,
          status,
          vFrom,
          vUntil,
          now,
          now
        );

      const newStudentId = Number(ins.lastInsertRowid);

      const enrollStmt = db.prepare(
        `INSERT OR IGNORE INTO enrollments (student_id, course_id, batch_id, instructor_name, course_start_date, assigned_by, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const cId of courseIds) {
        enrollStmt.run(
          newStudentId,
          cId,
          batchId,
          String(body.instructorName || '').trim().slice(0, 120),
          vFrom,
          req.adminRow!.email,
          now
        );
        if (batchId) {
          db.prepare('INSERT OR IGNORE INTO batch_students (batch_id, student_id, course_id, assigned_at) VALUES (?, ?, ?, ?)').run(
            batchId,
            newStudentId,
            cId,
            now
          );
        }
      }

      const totalFeeInr = Number(body.totalFeeInr || 0);
      const discountInr = Number(body.discountInr || 0);
      const regFeeInr = Number(body.registrationFeeInr || 0);
      if (totalFeeInr > 0 || regFeeInr > 0) {
        const feeRes = db
          .prepare(
            `INSERT INTO fee_accounts (student_id, base_fee_paise, registration_fee_paise, due_date, notes, updated_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            newStudentId,
            inrToPaise(totalFeeInr),
            inrToPaise(regFeeInr),
            body.feeDueDate ? String(body.feeDueDate).slice(0, 10) : null,
            String(body.feeNotes || '').trim(),
            req.adminRow!.email,
            now,
            now
          );
        if (discountInr > 0) {
          db.prepare(
            `INSERT INTO fee_adjustments (fee_account_id, student_id, adjustment_type, amount_paise, description, created_by, created_at)
             VALUES (?, ?, 'discount', ?, ?, ?, ?)`
          ).run(Number(feeRes.lastInsertRowid), newStudentId, inrToPaise(discountInr), 'Admission discount', req.adminRow!.email, now);
        }
      }

      if (enquiryId) {
        db.prepare(
          "UPDATE admission_enquiries SET status = 'Admitted', converted_student_id = ?, updated_at = ? WHERE id = ?"
        ).run(newStudentId, now, enquiryId);
        db.prepare(
          'INSERT INTO admission_enquiry_logs (enquiry_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)'
        ).run(enquiryId, 'Admitted', `Converted to Student ${studentCode}`, req.adminRow!.email, now);
      }

      if (courseIds.length > 0) {
        db.prepare(
          'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
        ).run(
          'student',
          newStudentId,
          'Welcome to Bright Future Computer Training Centre',
          `Your Student ID is ${studentCode}. ${courseIds.length} course(s) have been assigned to your account.`,
          'courses',
          now
        );
      }

      writeAuditLog(db, 'admin', req.adminRow!.email, 'STUDENT_ADMITTED', 'student', String(newStudentId), {
        studentId: studentCode,
        admissionNumber,
        courseCount: courseIds.length,
      });

      return newStudentId;
    });

    const newId = tx();
    res.json({ ok: true, id: newId, studentId: studentCode, admissionNumber });
  });

  router.post('/admin/students/:id/photo', requireAdmin, upload.single('photo'), (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, student_id FROM students WHERE id = ?').get(id) as
      | { id: number; student_id: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Photo file is required.' });
      return;
    }
    const sig = validateUploadSignature(file.buffer, file.originalname || 'photo.jpg', file.mimetype, 'image');
    if (!sig.valid) {
      res.status(400).json({ error: sig.reason });
      return;
    }
    const ext = path.extname(sanitizeFilename(file.originalname || 'photo.jpg')).toLowerCase() || '.jpg';
    const relName = `${existing.student_id}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
    const dest = resolvePrivateStoragePath('student_photos', relName);
    fs.writeFileSync(dest, file.buffer);

    db.prepare('UPDATE students SET photo_path = ?, updated_at = ? WHERE id = ?').run(relName, new Date().toISOString(), id);
    writeAuditLog(db, 'admin', req.adminRow!.email, 'STUDENT_PHOTO_UPLOADED', 'student', String(id));
    res.json({ ok: true, photoUrl: `/api/admin/students/${id}/photo` });
  });

  router.get('/admin/students/:id/photo', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const s = db.prepare('SELECT photo_path FROM students WHERE id = ?').get(id) as
      | { photo_path: string | null }
      | undefined;
    if (!s?.photo_path) {
      res.status(404).json({ error: 'Student photo not found.' });
      return;
    }
    try {
      const fullPath = resolvePrivateStoragePath('student_photos', s.photo_path);
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Photo missing on disk.' });
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.setHeader('Content-Type', ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=120');
      fs.createReadStream(fullPath).pipe(res);
    } catch {
      res.status(403).json({ error: 'Invalid photo reference.' });
    }
  });

  router.get('/admin/students/:id/full-profile', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const student = db.prepare('SELECT * FROM students WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    delete student.password_hash;

    const enrollments = db
      .prepare(
        `SELECT e.*, c.title as course_title, c.slug as course_slug, c.estimated_duration,
                b.batch_code, b.batch_name, b.schedule_text
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id
         LEFT JOIN batches b ON b.id = e.batch_id
         WHERE e.student_id = ?
         ORDER BY c.sort_order ASC`
      )
      .all(id);

    const attendanceRecords = db
      .prepare(
        `SELECT sa.*, c.title as course_title
         FROM student_attendance sa
         JOIN courses c ON c.id = sa.course_id
         WHERE sa.student_id = ?
         ORDER BY sa.attendance_date DESC LIMIT 120`
      )
      .all(id) as Array<Record<string, unknown>>;

    const idCards = db
      .prepare('SELECT * FROM student_id_cards WHERE student_id = ? ORDER BY id DESC')
      .all(id);

    const certificates = db
      .prepare('SELECT * FROM certificates WHERE student_id = ? ORDER BY id DESC')
      .all(id);

    const examAttempts = db
      .prepare(
        `SELECT aa.*, a.title as assessment_title, c.title as course_title
         FROM assessment_attempts aa
         JOIN assessments a ON a.id = aa.assessment_id
         JOIN courses c ON c.id = aa.course_id
         WHERE aa.student_id = ?
         ORDER BY aa.created_at DESC`
      )
      .all(id);

    const projects = db
      .prepare(
        `SELECT sp.*, c.title as course_title
         FROM student_projects sp
         JOIN courses c ON c.id = sp.course_id
         WHERE sp.student_id = ?
         ORDER BY sp.created_at DESC`
      )
      .all(id);

    const notePurchases = db
      .prepare(
        `SELECT ne.*, c.title as course_title, n.title as note_title
         FROM note_entitlements ne
         JOIN courses c ON c.id = ne.course_id
         LEFT JOIN notes n ON n.id = ne.note_id
         WHERE ne.student_id = ?
         ORDER BY ne.created_at DESC`
      )
      .all(id);

    const feeLedger = computeStudentFeeLedger(db, id);
    const auditTimeline = db
      .prepare(
        `SELECT * FROM audit_logs
         WHERE (target_type = 'student' AND target_id = ?) OR (actor_type = 'student' AND actor_id = ?)
         ORDER BY created_at DESC LIMIT 60`
      )
      .all(String(id), String(student.student_id));

    res.json({
      student: {
        ...student,
        photo_url: student.photo_path ? `/api/admin/students/${id}/photo` : null,
      },
      enrollments,
      attendanceSummary: computeAttendanceStats(attendanceRecords.map((r) => ({ status: String(r.status || '') }))),
      attendanceRecords,
      idCards,
      certificates,
      examAttempts,
      projects,
      notePurchases,
      feeLedger,
      auditTimeline,
    });
  });

  // ==================== COURSE-WISE STUDENTS & COMPLETION ====================

  router.get('/admin/courses/:courseId/students', requireAdmin, (req, res) => {
    const courseId = Number(req.params.courseId);
    const course = db.prepare('SELECT id, title, slug, estimated_duration FROM courses WHERE id = ?').get(courseId);
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }

    const totalLessons = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM lessons WHERE course_id = ? AND is_published = 1 AND COALESCE(archived_at, '') = ''")
        .get(courseId) as { cnt: number }
    ).cnt;

    const rows = db
      .prepare(
        `SELECT s.id, s.student_id, s.admission_number, s.full_name, s.phone, s.email, s.status, s.valid_until,
                e.id as enrollment_id, e.batch_id, e.instructor_name, e.course_start_date, e.expected_completion_date,
                e.completion_status, e.completed_at, e.certificate_eligible,
                b.batch_name, b.batch_code
         FROM enrollments e
         JOIN students s ON s.id = e.student_id
         LEFT JOIN batches b ON b.id = e.batch_id
         WHERE e.course_id = ? AND s.archived_at IS NULL
         ORDER BY s.full_name ASC`
      )
      .all(courseId) as Array<Record<string, unknown>>;

    const enriched = rows.map((r) => {
      const completedLessons = (
        db
          .prepare('SELECT COUNT(*) as cnt FROM lesson_progress WHERE student_id = ? AND course_id = ? AND completed = 1')
          .get(r.id, courseId) as { cnt: number }
      ).cnt;

      const attRows = db
        .prepare('SELECT status FROM student_attendance WHERE student_id = ? AND course_id = ?')
        .all(r.id, courseId) as Array<{ status: string }>;
      const att = computeAttendanceStats(attRows);

      const bestExamRow = db
        .prepare(
          "SELECT MAX(COALESCE(final_score, objective_score)) as best_score FROM assessment_attempts WHERE student_id = ? AND course_id = ? AND mode = 'graded'"
        )
        .get(r.id, courseId) as { best_score: number | null };

      const eligibility = evaluateCertificateEligibility({
        completedLessons,
        totalLessons,
        attendancePct: att.percentage,
        bestAssessmentScore: bestExamRow?.best_score ?? null,
      });

      const cert = db
        .prepare("SELECT id, certificate_code, status FROM certificates WHERE student_id = ? AND course_id = ? AND status = 'valid' LIMIT 1")
        .get(r.id, courseId);

      const feeSummary = computeStudentFeeLedger(db, Number(r.id)).summary;

      return {
        ...r,
        completedLessons,
        totalLessons,
        progressPct: totalLessons === 0 ? 0 : Math.round((completedLessons / totalLessons) * 100),
        attendancePct: att.percentage,
        bestScore: bestExamRow?.best_score ?? null,
        certificateEligibleComputed: eligibility.eligible,
        eligibilityReasons: eligibility.reasons,
        issuedCertificate: cert || null,
        feeStatus: feeSummary.status,
        outstandingInr: feeSummary.outstanding_inr,
      };
    });

    res.json({ course, totalLessons, students: enriched });
  });

  router.post('/admin/enrollments/:enrollmentId/completion', requireAdmin, (req, res) => {
    const enrollmentId = Number(req.params.enrollmentId);
    const { completionStatus, batchId, instructorName, expectedCompletionDate, certificateEligible } = req.body ?? {};
    const existing = db.prepare('SELECT * FROM enrollments WHERE id = ?').get(enrollmentId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Enrollment not found.' });
      return;
    }
    const nextStatus = ['in_progress', 'completed', 'dropped'].includes(String(completionStatus))
      ? String(completionStatus)
      : String(existing.completion_status || 'in_progress');
    const now = new Date().toISOString();
    const completedAt = nextStatus === 'completed' ? String(existing.completed_at || now) : null;

    db.prepare(
      `UPDATE enrollments
       SET completion_status = ?, completed_at = ?, batch_id = ?, instructor_name = ?, expected_completion_date = ?, certificate_eligible = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      completedAt,
      batchId !== undefined ? (batchId ? Number(batchId) : null) : existing.batch_id,
      instructorName !== undefined ? String(instructorName).trim().slice(0, 120) : existing.instructor_name,
      expectedCompletionDate !== undefined ? (expectedCompletionDate ? String(expectedCompletionDate).slice(0, 10) : null) : existing.expected_completion_date,
      certificateEligible !== undefined ? (certificateEligible ? 1 : 0) : nextStatus === 'completed' ? 1 : 0,
      enrollmentId
    );
    res.json({ ok: true });
  });

  // ==================== BATCHES MANAGEMENT ====================

  router.get('/admin/batches', requireAdmin, (req, res) => {
    const courseId = req.query.courseId ? Number(req.query.courseId) : null;
    const rows = db
      .prepare(
        `SELECT b.*, c.title as course_title, br.name as branch_name,
                (SELECT COUNT(*) FROM batch_students bs WHERE bs.batch_id = b.id) as student_count
         FROM batches b
         JOIN courses c ON c.id = b.course_id
         LEFT JOIN branches br ON br.id = b.branch_id
         ${courseId ? 'WHERE b.course_id = ?' : ''}
         ORDER BY b.created_at DESC, b.id DESC`
      )
      .all(...(courseId ? [courseId] : []));
    res.json({ batches: rows });
  });

  router.post('/admin/batches', requireAdmin, (req, res) => {
    const { courseId, branchId, batchCode, batchName, instructorName, scheduleText, startDate, endDate, status } = req.body ?? {};
    const cId = Number(courseId);
    if (!Number.isInteger(cId) || !String(batchName || '').trim()) {
      res.status(400).json({ error: 'Course and Batch Name are required.' });
      return;
    }
    const cleanCode =
      String(batchCode || '').trim().toUpperCase() ||
      `B-${new Date().getUTCFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    if (db.prepare('SELECT id FROM batches WHERE batch_code = ?').get(cleanCode)) {
      res.status(409).json({ error: `Batch code "${cleanCode}" already exists.` });
      return;
    }
    const now = new Date().toISOString();
    const resIns = db
      .prepare(
        `INSERT INTO batches (course_id, branch_id, batch_code, batch_name, instructor_name, schedule_text, start_date, end_date, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        cId,
        branchId ? Number(branchId) : null,
        cleanCode,
        String(batchName).trim().slice(0, 120),
        String(instructorName || '').trim().slice(0, 120),
        String(scheduleText || '').trim().slice(0, 160),
        String(startDate || now.slice(0, 10)).slice(0, 10),
        String(endDate || '').slice(0, 10),
        ['active', 'completed', 'archived'].includes(String(status)) ? String(status) : 'active',
        now,
        now
      );
    res.json({ ok: true, id: Number(resIns.lastInsertRowid), batchCode: cleanCode });
  });

  router.put('/admin/batches/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM batches WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Batch not found.' });
      return;
    }
    const { batchName, instructorName, scheduleText, startDate, endDate, status, branchId } = req.body ?? {};
    db.prepare(
      `UPDATE batches
       SET batch_name = ?, instructor_name = ?, schedule_text = ?, start_date = ?, end_date = ?, status = ?, branch_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      String(batchName || existing.batch_name).trim().slice(0, 120),
      instructorName !== undefined ? String(instructorName).trim().slice(0, 120) : existing.instructor_name,
      scheduleText !== undefined ? String(scheduleText).trim().slice(0, 160) : existing.schedule_text,
      startDate !== undefined ? String(startDate).slice(0, 10) : existing.start_date,
      endDate !== undefined ? String(endDate).slice(0, 10) : existing.end_date,
      ['active', 'completed', 'archived'].includes(String(status)) ? String(status) : existing.status,
      branchId !== undefined ? (branchId ? Number(branchId) : null) : existing.branch_id,
      new Date().toISOString(),
      id
    );
    res.json({ ok: true });
  });

  router.post('/admin/batches/:id/students', requireAdmin, (req, res) => {
    const batchId = Number(req.params.id);
    const batch = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as
      | { id: number; course_id: number; instructor_name: string }
      | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch not found.' });
      return;
    }
    const studentIds = Array.isArray(req.body?.studentIds) ? req.body.studentIds.map(Number).filter(Number.isInteger) : [];
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM batch_students WHERE batch_id = ?').run(batchId);
      const ins = db.prepare('INSERT OR IGNORE INTO batch_students (batch_id, student_id, course_id, assigned_at) VALUES (?, ?, ?, ?)');
      for (const sid of studentIds) {
        ins.run(batchId, sid, batch.course_id, now);
        db.prepare('INSERT OR IGNORE INTO enrollments (student_id, course_id, batch_id, instructor_name, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?, ?)').run(
          sid,
          batch.course_id,
          batchId,
          batch.instructor_name,
          req.adminRow!.email,
          now
        );
        db.prepare('UPDATE enrollments SET batch_id = ? WHERE student_id = ? AND course_id = ?').run(
          batchId,
          sid,
          batch.course_id
        );
      }
    });
    tx();
    res.json({ ok: true, count: studentIds.length });
  });

  router.get('/admin/batches/:id/export', requireAdmin, async (req, res) => {
    const batchId = Number(req.params.id);
    const batch = db
      .prepare('SELECT b.*, c.title as course_title FROM batches b JOIN courses c ON c.id = b.course_id WHERE b.id = ?')
      .get(batchId) as Record<string, unknown> | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch not found.' });
      return;
    }
    const students = db
      .prepare(
        `SELECT s.student_id, s.admission_number, s.full_name, s.phone, s.email, s.status, bs.assigned_at
         FROM batch_students bs
         JOIN students s ON s.id = bs.student_id
         WHERE bs.batch_id = ?
         ORDER BY s.full_name ASC`
      )
      .all(batchId) as Array<Record<string, unknown>>;

    const wb = new ExcelJS.Workbook();
    wb.creator = INSTITUTE_NAME;
    const ws = wb.addWorksheet('Batch Roster');
    ws.addRow([`Bright Future Computer Training Centre — Batch: ${batch.batch_name} (${batch.batch_code})`]);
    ws.addRow([`Course: ${batch.course_title}`, `Schedule: ${batch.schedule_text || '—'}`, `Instructor: ${batch.instructor_name || '—'}`]);
    ws.addRow([]);
    ws.addRow(['Student ID', 'Admission No', 'Student Name', 'Mobile', 'Email', 'Account Status', 'Assigned Date']);
    ws.getRow(4).font = { bold: true };
    for (const s of students) {
      ws.addRow([
        neutralizeSpreadsheetCell(s.student_id),
        neutralizeSpreadsheetCell(s.admission_number || ''),
        neutralizeSpreadsheetCell(s.full_name),
        neutralizeSpreadsheetCell(s.phone || ''),
        neutralizeSpreadsheetCell(s.email || ''),
        neutralizeSpreadsheetCell(s.status),
        neutralizeSpreadsheetCell(String(s.assigned_at || '').slice(0, 10)),
      ]);
    }
    ws.columns.forEach((col) => {
      col.width = 22;
    });
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Batch_${sanitizeFilename(String(batch.batch_code))}_Roster.xlsx"`);
    res.send(Buffer.from(buf));
  });

  // ==================== ATTENDANCE MANAGEMENT ====================

  router.get('/admin/attendance', requireAdmin, (req, res) => {
    const courseId = Number(req.query.courseId);
    const date = String(req.query.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const batchId = req.query.batchId ? Number(req.query.batchId) : null;
    if (!Number.isInteger(courseId)) {
      res.status(400).json({ error: 'courseId is required.' });
      return;
    }

    const students = db
      .prepare(
        `SELECT s.id, s.student_id, s.full_name, e.batch_id, b.batch_name
         FROM enrollments e
         JOIN students s ON s.id = e.student_id
         LEFT JOIN batches b ON b.id = e.batch_id
         WHERE e.course_id = ? AND s.archived_at IS NULL
           ${batchId ? 'AND e.batch_id = ?' : ''}
         ORDER BY s.full_name ASC`
      )
      .all(...(batchId ? [courseId, batchId] : [courseId])) as Array<Record<string, unknown>>;

    const existingMarks = db
      .prepare('SELECT * FROM student_attendance WHERE course_id = ? AND attendance_date = ?')
      .all(courseId, date) as Array<Record<string, unknown>>;
    const markMap = new Map(existingMarks.map((m) => [Number(m.student_id), m]));

    const monthPrefix = date.slice(0, 7);
    const rows = students.map((s) => {
      const m = markMap.get(Number(s.id));
      const monthly = db
        .prepare('SELECT status FROM student_attendance WHERE course_id = ? AND student_id = ? AND attendance_date LIKE ?')
        .all(courseId, s.id, `${monthPrefix}%`) as Array<{ status: string }>;
      const monthlyStats = computeAttendanceStats(monthly);

      return {
        student_id: Number(s.id),
        student_code: s.student_id,
        student_name: s.full_name,
        batch_id: s.batch_id,
        batch_name: s.batch_name,
        attendance_date: date,
        status: (m?.status as AttendanceStatus) || null,
        remarks: (m?.remarks as string) || '',
        monthly_percentage: monthlyStats.percentage,
        monthly_total_days: monthlyStats.total,
      };
    });

    res.json({ date, courseId, records: rows });
  });

  router.post('/admin/attendance/mark', requireAdmin, (req, res) => {
    const { courseId, batchId, date, entries } = req.body ?? {};
    const cId = Number(courseId);
    const cleanDate = String(date || '').slice(0, 10);
    if (!Number.isInteger(cId) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !Array.isArray(entries)) {
      res.status(400).json({ error: 'courseId, valid YYYY-MM-DD date, and entries array are required.' });
      return;
    }
    const now = new Date().toISOString();
    const upsert = db.prepare(
      `INSERT INTO student_attendance (course_id, batch_id, student_id, attendance_date, status, remarks, marked_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(course_id, student_id, attendance_date) DO UPDATE SET
         status = excluded.status,
         batch_id = excluded.batch_id,
         remarks = excluded.remarks,
         marked_by = excluded.marked_by,
         updated_at = excluded.updated_at`
    );

    const tx = db.transaction(() => {
      let saved = 0;
      for (const entry of entries) {
        const sid = Number(entry?.studentId);
        const st = String(entry?.status || '').toLowerCase();
        if (!Number.isInteger(sid) || !['present', 'absent', 'late', 'excused'].includes(st)) continue;
        upsert.run(
          cId,
          batchId ? Number(batchId) : entry.batchId ? Number(entry.batchId) : null,
          sid,
          cleanDate,
          st,
          entry.remarks ? String(entry.remarks).trim().slice(0, 200) : null,
          req.adminRow!.email,
          now,
          now
        );
        saved++;
      }
      return saved;
    });

    const count = tx();
    writeAuditLog(db, 'admin', req.adminRow!.email, 'ATTENDANCE_MARKED', 'course', String(cId), {
      date: cleanDate,
      count,
    });
    res.json({ ok: true, saved: count });
  });

  router.get('/admin/attendance/export', requireAdmin, async (req, res) => {
    const courseId = req.query.courseId ? Number(req.query.courseId) : null;
    const month = String(req.query.month || new Date().toISOString().slice(0, 7)).slice(0, 7);

    const rows = db
      .prepare(
        `SELECT sa.attendance_date, sa.status, sa.remarks, sa.marked_by,
                s.student_id as student_code, s.full_name, c.title as course_title, b.batch_name
         FROM student_attendance sa
         JOIN students s ON s.id = sa.student_id
         JOIN courses c ON c.id = sa.course_id
         LEFT JOIN batches b ON b.id = sa.batch_id
         WHERE sa.attendance_date LIKE ? ${courseId ? 'AND sa.course_id = ?' : ''}
         ORDER BY sa.attendance_date DESC, s.full_name ASC`
      )
      .all(...(courseId ? [`${month}%`, courseId] : [`${month}%`])) as Array<Record<string, unknown>>;

    const wb = new ExcelJS.Workbook();
    wb.creator = INSTITUTE_NAME;
    const ws = wb.addWorksheet('Attendance');
    ws.addRow(['Date', 'Course', 'Batch', 'Student ID', 'Student Name', 'Status', 'Remarks', 'Marked By']);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      ws.addRow([
        neutralizeSpreadsheetCell(r.attendance_date),
        neutralizeSpreadsheetCell(r.course_title),
        neutralizeSpreadsheetCell(r.batch_name || ''),
        neutralizeSpreadsheetCell(r.student_code),
        neutralizeSpreadsheetCell(r.full_name),
        neutralizeSpreadsheetCell(String(r.status).toUpperCase()),
        neutralizeSpreadsheetCell(r.remarks || ''),
        neutralizeSpreadsheetCell(r.marked_by),
      ]);
    }
    ws.columns.forEach((c) => {
      c.width = 20;
    });
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="BrightFuture_Attendance_${month}.xlsx"`);
    res.send(Buffer.from(buf));
  });

  // ==================== STUDENT ID CARD STUDIO & MANAGEMENT ====================

  router.get('/admin/id-cards', requireAdmin, (_req, res) => {
    const cards = db
      .prepare(
        `SELECT c.*, s.student_id as student_code, s.full_name as student_name, s.photo_path, s.status as account_status, s.archived_at
         FROM student_id_cards c
         JOIN students s ON s.id = c.student_id
         ORDER BY c.id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      cards: cards.map((c) => ({
        ...c,
        has_photo: Boolean(c.photo_path),
        photo_url: c.photo_path ? `/api/admin/students/${c.student_id}/photo` : null,
        display_status:
          c.archived_at || c.account_status !== 'active'
            ? 'Revoked'
            : resolveIdCardDisplayStatus({ status: String(c.status), validUntil: String(c.valid_until || '') }),
        verify_path: `/verify/student/${c.verification_token}`,
      })),
    });
  });

  function issueIdCardForStudent(params: {
    studentDbId: number;
    templateKey: IdCardTemplateKey;
    orientation: IdCardOrientation;
    validUntil?: string;
    primaryCourseTitle?: string;
    batchName?: string;
    emergencyContact?: string;
    actorEmail: string;
    isReissue?: boolean;
  }): { id: number; cardNumber: string; verificationToken: string } {
    const student = db.prepare('SELECT * FROM students WHERE id = ?').get(params.studentDbId) as
      | Record<string, unknown>
      | undefined;
    if (!student) throw new Error('Student not found.');

    const now = new Date().toISOString();
    const issueDate = now.slice(0, 10);
    const validUntil = String(params.validUntil || student.valid_until || issueDate).slice(0, 10);

    let courseTitle = String(params.primaryCourseTitle || '').trim();
    let batchName = String(params.batchName || '').trim();
    if (!courseTitle) {
      const enr = db
        .prepare(
          `SELECT c.title, b.batch_name
           FROM enrollments e
           JOIN courses c ON c.id = e.course_id
           LEFT JOIN batches b ON b.id = e.batch_id
           WHERE e.student_id = ?
           ORDER BY c.sort_order ASC LIMIT 1`
        )
        .get(params.studentDbId) as { title?: string; batch_name?: string } | undefined;
      courseTitle = enr?.title || 'Computer Training Program';
      if (!batchName && enr?.batch_name) batchName = enr.batch_name;
    }

    const cardNumber = nextSequentialCardNumber(db);
    const verificationToken = crypto.randomBytes(12).toString('hex');

    const tx = db.transaction(() => {
      db.prepare("UPDATE student_id_cards SET status = 'reissued', updated_at = ? WHERE student_id = ? AND status = 'valid'").run(
        now,
        params.studentDbId
      );
      const ins = db
        .prepare(
          `INSERT INTO student_id_cards (
            student_id, card_number, verification_token, template_key, orientation, issue_date, valid_until,
            primary_course_title, batch_name, admission_number, emergency_contact, status, generated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'valid', ?, ?, ?)`
        )
        .run(
          params.studentDbId,
          cardNumber,
          verificationToken,
          params.templateKey,
          params.orientation,
          issueDate,
          validUntil,
          courseTitle.slice(0, 140),
          batchName.slice(0, 120),
          String(student.admission_number || '').slice(0, 60),
          String(params.emergencyContact || student.emergency_contact || student.phone || '').slice(0, 60),
          params.actorEmail,
          now,
          now
        );
      const cardId = Number(ins.lastInsertRowid);
      db.prepare(
        'INSERT INTO student_id_card_history (card_id, student_id, action, actor, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        cardId,
        params.studentDbId,
        params.isReissue ? 'CARD_REISSUED' : 'CARD_ISSUED',
        params.actorEmail,
        JSON.stringify({ cardNumber, templateKey: params.templateKey, orientation: params.orientation }),
        now
      );
      writeAuditLog(db, 'admin', params.actorEmail, params.isReissue ? 'ID_CARD_REISSUED' : 'ID_CARD_ISSUED', 'student', String(params.studentDbId), {
        cardNumber,
      });
      return cardId;
    });

    const cardId = tx();
    return { id: cardId, cardNumber, verificationToken };
  }

  router.post('/admin/id-cards', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    const studentId = Number(body.studentId);
    if (!Number.isInteger(studentId)) {
      res.status(400).json({ error: 'studentId is required.' });
      return;
    }
    const templateKey: IdCardTemplateKey = ['royal_gold', 'white_navy', 'minimal_premium'].includes(body.templateKey)
      ? body.templateKey
      : 'royal_gold';
    const orientation: IdCardOrientation = body.orientation === 'vertical' ? 'vertical' : 'horizontal';

    try {
      const issued = issueIdCardForStudent({
        studentDbId: studentId,
        templateKey,
        orientation,
        validUntil: body.validUntil,
        primaryCourseTitle: body.primaryCourseTitle,
        batchName: body.batchName,
        emergencyContact: body.emergencyContact,
        actorEmail: req.adminRow!.email,
        isReissue: Boolean(body.isReissue),
      });
      res.json({ ok: true, ...issued });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Unable to issue card.' });
    }
  });

  router.put('/admin/id-cards/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM student_id_cards WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'ID Card not found.' });
      return;
    }
    const body = req.body ?? {};
    const templateKey = ['royal_gold', 'white_navy', 'minimal_premium'].includes(body.templateKey)
      ? body.templateKey
      : existing.template_key;
    const orientation = body.orientation === 'vertical' || body.orientation === 'horizontal' ? body.orientation : existing.orientation;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE student_id_cards
       SET template_key = ?, orientation = ?, valid_until = ?, primary_course_title = ?, batch_name = ?,
           admission_number = ?, emergency_contact = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      templateKey,
      orientation,
      body.validUntil ? String(body.validUntil).slice(0, 10) : existing.valid_until,
      body.primaryCourseTitle !== undefined ? String(body.primaryCourseTitle).trim().slice(0, 140) : existing.primary_course_title,
      body.batchName !== undefined ? String(body.batchName).trim().slice(0, 120) : existing.batch_name,
      body.admissionNumber !== undefined ? String(body.admissionNumber).trim().slice(0, 60) : existing.admission_number,
      body.emergencyContact !== undefined ? String(body.emergencyContact).trim().slice(0, 60) : existing.emergency_contact,
      now,
      id
    );
    db.prepare(
      'INSERT INTO student_id_card_history (card_id, student_id, action, actor, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, existing.student_id, 'CARD_UPDATED', req.adminRow!.email, JSON.stringify({ templateKey, orientation }), now);
    res.json({ ok: true });
  });

  router.post('/admin/id-cards/:id/revoke', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM student_id_cards WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'ID Card not found.' });
      return;
    }
    const reason = String(req.body?.reason || 'Revoked by administration').trim().slice(0, 240);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE student_id_cards SET status = 'revoked', revoked_reason = ?, revoked_by = ?, revoked_at = ?, updated_at = ? WHERE id = ?`
    ).run(reason, req.adminRow!.email, now, now, id);
    db.prepare(
      'INSERT INTO student_id_card_history (card_id, student_id, action, actor, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, existing.student_id, 'CARD_REVOKED', req.adminRow!.email, JSON.stringify({ reason }), now);
    writeAuditLog(db, 'admin', req.adminRow!.email, 'ID_CARD_REVOKED', 'student', String(existing.student_id), {
      cardNumber: existing.card_number,
      reason,
    });
    res.json({ ok: true });
  });

  router.post('/admin/id-cards/bulk-generate', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    const templateKey: IdCardTemplateKey = ['royal_gold', 'white_navy', 'minimal_premium'].includes(body.templateKey)
      ? body.templateKey
      : 'royal_gold';
    const orientation: IdCardOrientation = body.orientation === 'vertical' ? 'vertical' : 'horizontal';
    const onlyMissing = body.onlyMissing !== false;
    const requestedIds = Array.isArray(body.studentIds) ? body.studentIds.map(Number).filter(Number.isInteger) : null;

    const students = db
      .prepare("SELECT id FROM students WHERE status = 'active' AND archived_at IS NULL")
      .all() as Array<{ id: number }>;

    const targetIds = requestedIds && requestedIds.length > 0 ? requestedIds : students.map((s) => s.id);
    let generated = 0;
    let skipped = 0;

    for (const sid of targetIds) {
      if (onlyMissing) {
        const hasValid = db
          .prepare("SELECT id FROM student_id_cards WHERE student_id = ? AND status = 'valid' LIMIT 1")
          .get(sid);
        if (hasValid) {
          skipped++;
          continue;
        }
      }
      try {
        issueIdCardForStudent({
          studentDbId: sid,
          templateKey,
          orientation,
          actorEmail: req.adminRow!.email,
        });
        generated++;
      } catch {
        skipped++;
      }
    }

    res.json({ ok: true, generated, skipped });
  });

  router.get('/admin/id-cards/:id/pdf', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const card = db
      .prepare(
        `SELECT c.*, s.student_id as student_code, s.full_name as student_name, s.photo_path
         FROM student_id_cards c
         JOIN students s ON s.id = c.student_id
         WHERE c.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    if (!card) {
      res.status(404).json({ error: 'ID Card not found.' });
      return;
    }

    let photoAbs: string | null = null;
    if (card.photo_path) {
      try {
        photoAbs = resolvePrivateStoragePath('student_photos', String(card.photo_path));
      } catch {
        photoAbs = null;
      }
    }

    await streamStudentIdCardPdf(res, {
      cardNumber: String(card.card_number),
      studentCode: String(card.student_code),
      studentName: String(card.student_name),
      admissionNumber: String(card.admission_number || ''),
      primaryCourseTitle: String(card.primary_course_title || ''),
      batchName: String(card.batch_name || ''),
      issueDate: String(card.issue_date),
      validUntil: String(card.valid_until),
      emergencyContact: String(card.emergency_contact || ''),
      templateKey: (card.template_key as IdCardTemplateKey) || 'royal_gold',
      orientation: (card.orientation as IdCardOrientation) || 'horizontal',
      verifyUrl: `${buildVerifyBaseUrl(req)}/verify/student/${card.verification_token}`,
      photoAbsolutePath: photoAbs,
    });
  });

  // ==================== ADMISSION ENQUIRIES CRM ====================

  router.get('/admin/admissions', requireAdmin, (req, res) => {
    const status = String(req.query.status || 'all');
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = db
      .prepare('SELECT * FROM admission_enquiries ORDER BY created_at DESC, id DESC')
      .all() as Array<Record<string, unknown>>;

    const filtered = rows.filter((r) => {
      if (status !== 'all' && r.status !== status) return false;
      if (q) {
        const hay = `${r.student_name} ${r.mobile} ${r.email || ''} ${r.interested_course}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    res.json({ enquiries: filtered });
  });

  router.patch('/admin/admissions/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM admission_enquiries WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Enquiry not found.' });
      return;
    }
    const { status, assignedTo, followUpNotes } = req.body ?? {};
    const validStatuses = ['New', 'Contacted', 'Interested', 'Follow-up Required', 'Admitted', 'Not Interested'];
    const nextStatus = validStatuses.includes(String(status)) ? String(status) : String(existing.status);
    const now = new Date().toISOString();

    db.prepare(
      'UPDATE admission_enquiries SET status = ?, assigned_to = ?, follow_up_notes = ?, updated_at = ? WHERE id = ?'
    ).run(
      nextStatus,
      assignedTo !== undefined ? String(assignedTo).trim().slice(0, 120) : existing.assigned_to,
      followUpNotes !== undefined ? String(followUpNotes).trim().slice(0, 1000) : existing.follow_up_notes,
      now,
      id
    );

    db.prepare(
      'INSERT INTO admission_enquiry_logs (enquiry_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, nextStatus, String(followUpNotes || '').trim().slice(0, 300), req.adminRow!.email, now);

    res.json({ ok: true });
  });

  router.get('/admin/admissions/export', requireAdmin, async (_req, res) => {
    const rows = db.prepare('SELECT * FROM admission_enquiries ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    const wb = new ExcelJS.Workbook();
    wb.creator = INSTITUTE_NAME;
    const ws = wb.addWorksheet('Admission Enquiries');
    ws.addRow(['ID', 'Student Name', 'Mobile', 'Email', 'Interested Course', 'Branch', 'Qualification', 'Status', 'Duplicate Flag', 'Notes', 'Date']);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      ws.addRow([
        r.id,
        neutralizeSpreadsheetCell(r.student_name),
        neutralizeSpreadsheetCell(r.mobile),
        neutralizeSpreadsheetCell(r.email || ''),
        neutralizeSpreadsheetCell(r.interested_course),
        neutralizeSpreadsheetCell(r.preferred_branch || ''),
        neutralizeSpreadsheetCell(r.qualification || ''),
        neutralizeSpreadsheetCell(r.status),
        r.is_duplicate ? 'Possible Duplicate' : 'Unique',
        neutralizeSpreadsheetCell(r.follow_up_notes || ''),
        String(r.created_at).slice(0, 10),
      ]);
    }
    ws.columns.forEach((c) => {
      c.width = 20;
    });
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="BrightFuture_Admissions_Enquiries.xlsx"');
    res.send(Buffer.from(buf));
  });

  // ==================== CERTIFICATES MANAGEMENT ====================

  router.get('/admin/certificates', requireAdmin, (_req, res) => {
    const certs = db.prepare('SELECT * FROM certificates ORDER BY issue_date DESC, id DESC').all();
    res.json({ certificates: certs });
  });

  router.post('/admin/certificates', requireAdmin, (req, res) => {
    const { studentId, courseId, issueDate, gradeRemark } = req.body ?? {};
    const sId = Number(studentId);
    const cId = Number(courseId);
    if (!Number.isInteger(sId) || !Number.isInteger(cId)) {
      res.status(400).json({ error: 'studentId and courseId are required.' });
      return;
    }
    const student = db.prepare('SELECT id, student_id, full_name FROM students WHERE id = ?').get(sId) as
      | { id: number; student_id: string; full_name: string }
      | undefined;
    const course = db.prepare('SELECT id, title FROM courses WHERE id = ?').get(cId) as
      | { id: number; title: string }
      | undefined;
    if (!student || !course) {
      res.status(404).json({ error: 'Student or Course not found.' });
      return;
    }

    const certCode = nextSequentialCertCode(db);
    const token = crypto.randomBytes(10).toString('hex');
    const now = new Date().toISOString();
    const cleanIssueDate = String(issueDate || now.slice(0, 10)).slice(0, 10);

    const ins = db
      .prepare(
        `INSERT INTO certificates (
          certificate_code, verification_token, student_id, course_id,
          student_name_snapshot, student_code_snapshot, course_title_snapshot,
          issue_date, grade_remark, status, issued_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'valid', ?, ?, ?)`
      )
      .run(
        certCode,
        token,
        sId,
        cId,
        student.full_name,
        student.student_id,
        course.title,
        cleanIssueDate,
        String(gradeRemark || 'Successfully Completed').trim().slice(0, 80),
        req.adminRow!.email,
        now,
        now
      );

    db.prepare(
      "UPDATE enrollments SET completion_status = 'completed', completed_at = COALESCE(completed_at, ?), certificate_eligible = 1 WHERE student_id = ? AND course_id = ?"
    ).run(now, sId, cId);

    db.prepare(
      'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
    ).run(
      'student',
      sId,
      'Course Certificate Issued',
      `Your completion certificate ${certCode} for ${course.title} is now ready to download.`,
      'overview',
      now
    );

    writeAuditLog(db, 'admin', req.adminRow!.email, 'CERTIFICATE_ISSUED', 'certificate', String(ins.lastInsertRowid), {
      certCode,
      studentCode: student.student_id,
      courseTitle: course.title,
    });

    res.json({ ok: true, id: Number(ins.lastInsertRowid), certificateCode: certCode });
  });

  router.post('/admin/certificates/:id/revoke', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const reason = String(req.body?.reason || 'Revoked by administration').trim().slice(0, 200);
    const now = new Date().toISOString();
    db.prepare(
      "UPDATE certificates SET status = 'revoked', revoked_reason = ?, revoked_by = ?, revoked_at = ?, updated_at = ? WHERE id = ?"
    ).run(reason, req.adminRow!.email, now, now, id);
    writeAuditLog(db, 'admin', req.adminRow!.email, 'CERTIFICATE_REVOKED', 'certificate', String(id), { reason });
    res.json({ ok: true });
  });

  router.get('/admin/certificates/:code/pdf', requireAdmin, async (req, res) => {
    const cert = db
      .prepare('SELECT * FROM certificates WHERE certificate_code = ?')
      .get(String(req.params.code || '')) as Record<string, unknown> | undefined;
    if (!cert) {
      res.status(404).json({ error: 'Certificate not found.' });
      return;
    }
    await streamCertificatePdf(res, {
      certificateCode: String(cert.certificate_code),
      studentName: String(cert.student_name_snapshot),
      studentCode: String(cert.student_code_snapshot),
      courseTitle: String(cert.course_title_snapshot),
      issueDate: String(cert.issue_date),
      gradeRemark: String(cert.grade_remark || 'Completed'),
      verifyUrl: `${buildVerifyBaseUrl(req)}/verify/certificate?code=${encodeURIComponent(String(cert.certificate_code))}`,
    });
  });

  // ==================== ADDITIONAL COURSES, GALLERY, BRANCHES, FRANCHISE ====================

  router.get('/admin/additional-courses', requireAdmin, (_req, res) => {
    const rows = (
      db.prepare('SELECT * FROM additional_courses ORDER BY sort_order ASC, id ASC').all() as Array<Record<string, unknown>>
    ).map((r) => ({
      ...r,
      syllabus_highlights: safeJsonParse<string[]>(r.syllabus_highlights_json, []),
    }));
    res.json({ additionalCourses: rows });
  });

  router.post('/admin/additional-courses', requireAdmin, (req, res) => {
    const { title, slug, shortDescription, durationText, eligibility, syllabusHighlights, feeInfo, sortOrder, isPublished } =
      req.body ?? {};
    const cleanTitle = String(title || '').trim();
    if (cleanTitle.length < 2) {
      res.status(400).json({ error: 'Course title is required.' });
      return;
    }
    const cleanSlug =
      String(slug || cleanTitle)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || `course-${Date.now()}`;

    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO additional_courses (
          slug, title, short_description, duration_text, eligibility, syllabus_highlights_json,
          fee_info, sort_order, is_published, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        cleanSlug,
        cleanTitle.slice(0, 140),
        String(shortDescription || '').trim().slice(0, 500),
        String(durationText || '3 months').trim().slice(0, 60),
        String(eligibility || '').trim().slice(0, 180),
        JSON.stringify(Array.isArray(syllabusHighlights) ? syllabusHighlights : []),
        String(feeInfo || '').trim().slice(0, 120),
        Number(sortOrder || 10),
        isPublished === false ? 0 : 1,
        now,
        now
      );
    res.json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  router.put('/admin/additional-courses/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM additional_courses WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Additional course not found.' });
      return;
    }
    const { title, shortDescription, durationText, eligibility, syllabusHighlights, feeInfo, sortOrder, isPublished } = req.body ?? {};
    db.prepare(
      `UPDATE additional_courses
       SET title = ?, short_description = ?, duration_text = ?, eligibility = ?, syllabus_highlights_json = ?,
           fee_info = ?, sort_order = ?, is_published = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      title !== undefined ? String(title).trim().slice(0, 140) : existing.title,
      shortDescription !== undefined ? String(shortDescription).trim().slice(0, 500) : existing.short_description,
      durationText !== undefined ? String(durationText).trim().slice(0, 60) : existing.duration_text,
      eligibility !== undefined ? String(eligibility).trim().slice(0, 180) : existing.eligibility,
      syllabusHighlights !== undefined ? JSON.stringify(syllabusHighlights) : existing.syllabus_highlights_json,
      feeInfo !== undefined ? String(feeInfo).trim().slice(0, 120) : existing.fee_info,
      sortOrder !== undefined ? Number(sortOrder) : existing.sort_order,
      isPublished !== undefined ? (isPublished ? 1 : 0) : existing.is_published,
      new Date().toISOString(),
      id
    );
    res.json({ ok: true });
  });

  router.delete('/admin/additional-courses/:id', requireAdmin, (req, res) => {
    db.prepare('DELETE FROM additional_courses WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/admin/gallery', requireAdmin, (_req, res) => {
    const rows = (db.prepare('SELECT * FROM gallery_items ORDER BY sort_order ASC, id DESC').all() as Array<Record<string, unknown>>).map(
      (g) => ({
        ...g,
        image_url: `/api/public/gallery/${g.id}/image`,
      })
    );
    res.json({ gallery: rows });
  });

  router.post('/admin/gallery', requireAdmin, upload.single('image'), (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Gallery image file is required.' });
      return;
    }
    const sig = validateUploadSignature(file.buffer, file.originalname || 'gallery.jpg', file.mimetype, 'image');
    if (!sig.valid) {
      res.status(400).json({ error: sig.reason });
      return;
    }
    const ext = path.extname(sanitizeFilename(file.originalname || 'gallery.jpg')).toLowerCase() || '.jpg';
    const relName = `gal_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
    fs.writeFileSync(resolvePrivateStoragePath('gallery', relName), file.buffer);

    const title = String(req.body?.title || 'Institute Campus Highlight').trim().slice(0, 120);
    const category = String(req.body?.category || 'Institute').trim().slice(0, 60);
    const caption = String(req.body?.caption || '').trim().slice(0, 300);
    const isPublished = req.body?.isPublished === 'false' || req.body?.isPublished === false ? 0 : 1;
    const now = new Date().toISOString();

    const ins = db
      .prepare(
        `INSERT INTO gallery_items (title, category, caption, storage_path, mime_type, is_published, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(title, category, caption, relName, file.mimetype || 'image/jpeg', isPublished, now);

    res.json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  router.patch('/admin/gallery/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM gallery_items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Gallery item not found.' });
      return;
    }
    const { title, category, caption, isPublished } = req.body ?? {};
    db.prepare('UPDATE gallery_items SET title = ?, category = ?, caption = ?, is_published = ? WHERE id = ?').run(
      title !== undefined ? String(title).trim().slice(0, 120) : existing.title,
      category !== undefined ? String(category).trim().slice(0, 60) : existing.category,
      caption !== undefined ? String(caption).trim().slice(0, 300) : existing.caption,
      isPublished !== undefined ? (isPublished ? 1 : 0) : existing.is_published,
      id
    );
    res.json({ ok: true });
  });

  router.delete('/admin/gallery/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT storage_path FROM gallery_items WHERE id = ?').get(id) as
      | { storage_path: string }
      | undefined;
    if (row) {
      try {
        const p = resolvePrivateStoragePath('gallery', row.storage_path);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore missing disk artifact
      }
      db.prepare('DELETE FROM gallery_items WHERE id = ?').run(id);
    }
    res.json({ ok: true });
  });

  router.get('/admin/branches', requireAdmin, (_req, res) => {
    res.json({ branches: db.prepare('SELECT * FROM branches ORDER BY id ASC').all() });
  });

  router.post('/admin/branches', requireAdmin, (req, res) => {
    const { branchCode, name, city, address, contactPhone, coursesSummary, timings, status, isPublic } = req.body ?? {};
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Branch name is required.' });
      return;
    }
    const cleanCode =
      String(branchCode || '').trim().toUpperCase() || `BR-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO branches (branch_code, name, city, address, contact_phone, courses_summary, timings, status, is_public, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        cleanCode,
        cleanName.slice(0, 120),
        String(city || '').trim().slice(0, 80),
        String(address || '').trim().slice(0, 260),
        String(contactPhone || INSTITUTE_CONTACT_PHONE).trim().slice(0, 40),
        String(coursesSummary || '').trim().slice(0, 240),
        String(timings || '').trim().slice(0, 120),
        status === 'inactive' ? 'inactive' : 'active',
        isPublic === false ? 0 : 1,
        now,
        now
      );
    res.json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  router.put('/admin/branches/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM branches WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const { name, city, address, contactPhone, coursesSummary, timings, status, isPublic } = req.body ?? {};
    db.prepare(
      `UPDATE branches SET name = ?, city = ?, address = ?, contact_phone = ?, courses_summary = ?, timings = ?, status = ?, is_public = ?, updated_at = ? WHERE id = ?`
    ).run(
      name !== undefined ? String(name).trim().slice(0, 120) : existing.name,
      city !== undefined ? String(city).trim().slice(0, 80) : existing.city,
      address !== undefined ? String(address).trim().slice(0, 260) : existing.address,
      contactPhone !== undefined ? String(contactPhone).trim().slice(0, 40) : existing.contact_phone,
      coursesSummary !== undefined ? String(coursesSummary).trim().slice(0, 240) : existing.courses_summary,
      timings !== undefined ? String(timings).trim().slice(0, 120) : existing.timings,
      status === 'inactive' ? 'inactive' : 'active',
      isPublic !== undefined ? (isPublic ? 1 : 0) : existing.is_public,
      new Date().toISOString(),
      id
    );
    res.json({ ok: true });
  });

  router.delete('/admin/branches/:id', requireAdmin, (req, res) => {
    db.prepare('DELETE FROM branches WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/admin/franchise-inquiries', requireAdmin, (_req, res) => {
    res.json({
      inquiries: db.prepare('SELECT * FROM franchise_inquiries ORDER BY created_at DESC').all(),
    });
  });

  router.patch('/admin/franchise-inquiries/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const { status, adminNotes } = req.body ?? {};
    const valid = ['New', 'Contacted', 'Under Review', 'Approved', 'Closed'];
    db.prepare('UPDATE franchise_inquiries SET status = COALESCE(?, status), admin_notes = COALESCE(?, admin_notes), updated_at = ? WHERE id = ?').run(
      valid.includes(String(status)) ? String(status) : null,
      adminNotes !== undefined ? String(adminNotes).trim().slice(0, 1000) : null,
      new Date().toISOString(),
      id
    );
    res.json({ ok: true });
  });

  // ==================== WEBSITE SETTINGS, STAFF & REPORTS ====================

  router.get('/admin/site-config', requireAdmin, (_req, res) => {
    res.json({ site: readSiteConfig(db) });
  });

  router.put('/admin/site-config', requireAdmin, (req, res) => {
    const incoming = req.body?.site ?? req.body ?? {};
    const current = readSiteConfig(db);
    const merged: InstituteSiteConfig = {
      ...current,
      ...incoming,
      institute_name: String(incoming.institute_name || current.institute_name || INSTITUTE_NAME).trim().slice(0, 140),
      contact_phone: String(incoming.contact_phone || current.contact_phone || INSTITUTE_CONTACT_PHONE).trim().slice(0, 40),
      student_id_prefix: String(incoming.student_id_prefix || current.student_id_prefix || 'BF')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 6) || 'BF',
      faculty: Array.isArray(incoming.faculty) ? incoming.faculty : current.faculty,
      achievements: Array.isArray(incoming.achievements) ? incoming.achievements : current.achievements,
      franchise_benefits: Array.isArray(incoming.franchise_benefits) ? incoming.franchise_benefits : current.franchise_benefits,
      franchise_requirements: Array.isArray(incoming.franchise_requirements)
        ? incoming.franchise_requirements
        : current.franchise_requirements,
    };
    const now = new Date().toISOString();
    const upsert = db.prepare(
      'INSERT INTO system_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );
    upsert.run('institute_site_config', JSON.stringify(merged), now);
    upsert.run('student_id_prefix', merged.student_id_prefix, now);
    writeAuditLog(db, 'admin', req.adminRow!.email, 'SITE_CONFIG_UPDATED', 'system_config', 'institute_site_config');
    res.json({ ok: true, site: merged });
  });

  router.get('/admin/staff', requireAdmin, (_req, res) => {
    const staff = db
      .prepare("SELECT id, email, name, role, COALESCE(status, 'active') as status, created_at FROM admins ORDER BY id ASC")
      .all();
    res.json({ staff });
  });

  router.post('/admin/staff', requireSuperAdmin, (req, res) => {
    const { email, name, role, password } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanName.length < 2) {
      res.status(400).json({ error: 'Valid name and email are required.' });
      return;
    }
    const pw = validatePasswordStrength(String(password || ''));
    if (!pw.valid) {
      res.status(400).json({ error: pw.reason });
      return;
    }
    if (db.prepare('SELECT id FROM admins WHERE lower(email) = ?').get(cleanEmail)) {
      res.status(409).json({ error: 'A staff account with this email already exists.' });
      return;
    }
    const allowedRoles = ['super_admin', 'admin', 'instructor'];
    const safeRole = allowedRoles.includes(String(role)) ? String(role) : 'admin';
    const now = new Date().toISOString();
    const ins = db
      .prepare("INSERT INTO admins (email, name, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)")
      .run(cleanEmail, cleanName.slice(0, 100), hashPassword(String(password)), safeRole, now);
    writeAuditLog(db, 'admin', req.adminRow!.email, 'STAFF_CREATED', 'admin', String(ins.lastInsertRowid), {
      email: cleanEmail,
      role: safeRole,
    });
    res.json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  router.patch('/admin/staff/:id', requireSuperAdmin, (req, res) => {
    const id = Number(req.params.id);
    const { role, status } = req.body ?? {};
    const allowedRoles = ['super_admin', 'admin', 'instructor'];
    const nextRole = allowedRoles.includes(String(role)) ? String(role) : null;
    const nextStatus = status === 'inactive' || status === 'active' ? status : null;
    db.prepare('UPDATE admins SET role = COALESCE(?, role), status = COALESCE(?, status) WHERE id = ?').run(
      nextRole,
      nextStatus,
      id
    );
    res.json({ ok: true });
  });

  router.get('/admin/reports', requireAdmin, (_req, res) => {
    const studentsByStatus = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'active' AND archived_at IS NULL THEN 1 ELSE 0 END) as active,
           SUM(CASE WHEN status != 'active' AND archived_at IS NULL THEN 1 ELSE 0 END) as inactive,
           SUM(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END) as archived,
           COUNT(*) as total
         FROM students`
      )
      .get();

    const courseWiseEnrollment = db
      .prepare(
        `SELECT c.id, c.title, c.estimated_duration,
                COUNT(e.id) as enrolled_count,
                SUM(CASE WHEN e.completion_status = 'completed' THEN 1 ELSE 0 END) as completed_count
         FROM courses c
         LEFT JOIN enrollments e ON e.course_id = c.id
         WHERE c.is_core_catalogue = 1
         GROUP BY c.id
         ORDER BY c.sort_order ASC`
      )
      .all();

    const enquiriesByStatus = db
      .prepare('SELECT status, COUNT(*) as cnt FROM admission_enquiries GROUP BY status')
      .all();

    const idCardStats = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'valid' THEN 1 ELSE 0 END) as valid_cards,
           SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) as revoked_cards,
           SUM(CASE WHEN status = 'reissued' THEN 1 ELSE 0 END) as reissued_cards
         FROM student_id_cards`
      )
      .get();

    const certCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM certificates WHERE status = 'valid'").get() as { cnt: number }
    ).cnt;

    const feePaidPaise = (
      db.prepare("SELECT COALESCE(SUM(amount_paise), 0) as total FROM fee_payments WHERE status = 'approved'").get() as {
        total: number;
      }
    ).total;

    const noteSalesInr = (
      db.prepare("SELECT COALESCE(SUM(amount_inr), 0) as total FROM payments WHERE status = 'approved'").get() as {
        total: number;
      }
    ).total;

    res.json({
      studentsByStatus,
      courseWiseEnrollment,
      enquiriesByStatus,
      idCardStats,
      validCertificatesCount: certCount,
      feeCollectedInr: paiseToInr(feePaidPaise),
      noteSalesInr,
    });
  });

  router.get('/admin/reports/export', requireAdmin, async (req, res) => {
    const type = String(req.query.type || 'course_summary');
    const wb = new ExcelJS.Workbook();
    wb.creator = INSTITUTE_NAME;
    const ws = wb.addWorksheet('Institute Report');

    if (type === 'fee_summary') {
      ws.addRow(['Student ID', 'Student Name', 'Total Payable (INR)', 'Net Paid (INR)', 'Outstanding (INR)', 'Status']);
      ws.getRow(1).font = { bold: true };
      const students = db.prepare('SELECT id, student_id, full_name FROM students WHERE archived_at IS NULL ORDER BY id ASC').all() as Array<{
        id: number;
        student_id: string;
        full_name: string;
      }>;
      for (const s of students) {
        const fee = computeStudentFeeLedger(db, s.id).summary;
        ws.addRow([
          neutralizeSpreadsheetCell(s.student_id),
          neutralizeSpreadsheetCell(s.full_name),
          fee.total_payable_inr,
          fee.net_paid_inr,
          fee.outstanding_inr,
          fee.status,
        ]);
      }
    } else {
      ws.addRow(['Course Title', 'Duration', 'Enrolled Students', 'Completed Students']);
      ws.getRow(1).font = { bold: true };
      const rows = db
        .prepare(
          `SELECT c.title, c.estimated_duration, COUNT(e.id) as enrolled,
                  SUM(CASE WHEN e.completion_status = 'completed' THEN 1 ELSE 0 END) as completed
           FROM courses c LEFT JOIN enrollments e ON e.course_id = c.id
           GROUP BY c.id ORDER BY c.sort_order ASC`
        )
        .all() as Array<Record<string, unknown>>;
      for (const r of rows) {
        ws.addRow([
          neutralizeSpreadsheetCell(r.title),
          neutralizeSpreadsheetCell(r.estimated_duration || ''),
          Number(r.enrolled || 0),
          Number(r.completed || 0),
        ]);
      }
    }
    ws.columns.forEach((c) => {
      c.width = 24;
    });
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="BrightFuture_${sanitizeFilename(type)}.xlsx"`);
    res.send(Buffer.from(buf));
  });

  // ==================== RAZORPAY CONFIGURABLE CHECKOUT & WEBHOOK ====================

  router.post('/payments/razorpay/order', requireStudent, async (req, res) => {
    const site = readSiteConfig(db);
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    const keyId = site.razorpay_key_id?.trim() || process.env.RAZORPAY_KEY_ID?.trim();
    if (!site.razorpay_enabled || !keyId || !keySecret) {
      res.status(400).json({
        error: 'Online Razorpay checkout is not active yet. Please use UPI / Manual Fee Verification.',
      });
      return;
    }

    const amountInr = Number(req.body?.amountInr);
    if (!Number.isFinite(amountInr) || amountInr < 1 || amountInr > 500000) {
      res.status(400).json({ error: 'Valid payment amount between ₹1 and ₹5,00,000 is required.' });
      return;
    }
    const amountPaise = inrToPaise(amountInr);
    const receiptRef = `BF-${req.studentRow!.student_id}-${Date.now()}`.slice(0, 40);

    try {
      const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: receiptRef,
          notes: {
            student_id: req.studentRow!.student_id,
            institute: site.institute_name,
          },
        }),
      });
      const rzpJson = (await rzpRes.json()) as { id?: string; error?: { description?: string } };
      if (!rzpRes.ok || !rzpJson.id) {
        res.status(502).json({ error: rzpJson.error?.description || 'Razorpay order creation failed.' });
        return;
      }

      const feeAcc = db.prepare('SELECT id FROM fee_accounts WHERE student_id = ?').get(req.studentRow!.id) as
        | { id: number }
        | undefined;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO online_payment_orders (provider, student_id, fee_account_id, order_id, amount_paise, currency, status, created_at, updated_at)
         VALUES ('razorpay', ?, ?, ?, ?, 'INR', 'created', ?, ?)`
      ).run(req.studentRow!.id, feeAcc?.id || null, rzpJson.id, amountPaise, now, now);

      res.json({
        orderId: rzpJson.id,
        amountPaise,
        currency: 'INR',
        keyId,
        studentName: req.studentRow!.full_name,
        studentCode: req.studentRow!.student_id,
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach Razorpay gateway right now.' });
    }
  });

  router.post('/payments/razorpay/verify', requireStudent, (req, res) => {
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    const { orderId, paymentId, signature } = req.body ?? {};
    if (!keySecret || !orderId || !paymentId || !signature) {
      res.status(400).json({ error: 'Payment verification parameters missing.' });
      return;
    }

    const valid = verifyRazorpaySignature(`${orderId}|${paymentId}`, String(signature), keySecret);
    if (!valid) {
      res.status(400).json({ error: 'Invalid payment signature.' });
      return;
    }

    const order = db
      .prepare('SELECT * FROM online_payment_orders WHERE order_id = ? AND student_id = ?')
      .get(String(orderId), req.studentRow!.id) as Record<string, unknown> | undefined;
    if (!order) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE online_payment_orders SET payment_id = ?, signature_verified = 1, status = 'paid', updated_at = ? WHERE id = ?`
    ).run(String(paymentId), now, order.id);

    if (order.fee_account_id) {
      const existingPayment = db.prepare('SELECT id FROM fee_payments WHERE reference_no = ?').get(String(paymentId));
      if (!existingPayment) {
        const ledgerBefore = computeStudentFeeLedger(db, req.studentRow!.id);
        const amountPaise = Number(order.amount_paise);
        const newOutstanding = Math.max(0, ledgerBefore.summaryPaise.outstandingPaise - amountPaise);
        const receiptNo = `BF-RZP-${new Date().getUTCFullYear()}-${String(order.id).padStart(4, '0')}`;
        db.prepare(
          `INSERT INTO fee_payments (
            fee_account_id, student_id, amount_paise, payment_method, entry_source, reference_no,
            paid_at, status, receipt_number, student_note, admin_remark, verified_by, verified_at,
            previous_outstanding_paise, new_outstanding_paise, created_at
          ) VALUES (?, ?, ?, 'card', 'admin_entry', ?, ?, 'approved', ?, 'Razorpay online payment', 'Auto-verified via Razorpay HMAC signature', 'Razorpay Gateway', ?, ?, ?, ?)`
        ).run(
          order.fee_account_id,
          req.studentRow!.id,
          amountPaise,
          String(paymentId),
          now.slice(0, 10),
          receiptNo,
          now,
          ledgerBefore.summaryPaise.outstandingPaise,
          newOutstanding,
          now
        );
      }
    }

    res.json({ ok: true });
  });
}
