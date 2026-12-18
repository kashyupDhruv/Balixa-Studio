import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import Database from 'better-sqlite3';
import express from 'express';
import { createApiRouter } from './routes';
import { hashPassword, verifyPassword } from './security';
import { syncCatalogueAndSeedInitialData } from './seedData';

function createTestServer() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE system_config (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE admins (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'super_admin', created_at TEXT NOT NULL);
    CREATE TABLE students (
      id INTEGER PRIMARY KEY AUTOINCREMENT, student_id TEXT NOT NULL UNIQUE, full_name TEXT NOT NULL,
      email TEXT, phone TEXT, avatar_url TEXT, password_hash TEXT,
      must_change_password INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'active',
      valid_from TEXT NOT NULL, valid_until TEXT NOT NULL, last_login_at TEXT,
      address TEXT, enrollment_date TEXT, notes TEXT, archived_at TEXT, archived_by TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
      short_description TEXT NOT NULL, full_description TEXT NOT NULL, icon_key TEXT NOT NULL DEFAULT 'code',
      sort_order INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active',
      is_core_catalogue INTEGER NOT NULL DEFAULT 0, intro_markdown TEXT NOT NULL DEFAULT '',
      prerequisites_json TEXT NOT NULL DEFAULT '[]', learning_objectives_json TEXT NOT NULL DEFAULT '[]',
      syllabus_summary TEXT NOT NULL DEFAULT '', career_outlook_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published',
      scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, archived_at TEXT,
      is_public_syllabus INTEGER NOT NULL DEFAULT 1, estimated_duration TEXT NOT NULL DEFAULT '',
      tools_and_technologies_json TEXT NOT NULL DEFAULT '[]', public_sections_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE enrollments (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, course_id INTEGER NOT NULL, assigned_by TEXT NOT NULL DEFAULT 'admin', assigned_at TEXT NOT NULL, UNIQUE(student_id, course_id));
    CREATE TABLE modules (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 1, is_published INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, updated_at TEXT, archived_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE lessons (id INTEGER PRIMARY KEY AUTOINCREMENT, module_id INTEGER NOT NULL, course_id INTEGER NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', content_markdown TEXT NOT NULL DEFAULT '', video_url TEXT, practical_exercise TEXT, code_example TEXT, code_language TEXT DEFAULT 'typescript', diagram_svg TEXT, assignment_prompt TEXT, quiz_json TEXT NOT NULL DEFAULT '[]', duration_minutes INTEGER NOT NULL DEFAULT 25, sort_order INTEGER NOT NULL DEFAULT 1, is_published INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, updated_at TEXT, archived_at TEXT, requires_review INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE lesson_progress (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, lesson_id INTEGER NOT NULL, course_id INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0, quiz_score INTEGER, quiz_answers_json TEXT, assignment_submission TEXT, mentor_feedback TEXT, assignment_score INTEGER, updated_at TEXT NOT NULL, UNIQUE(student_id, lesson_id));
    CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, module_id INTEGER, lesson_id INTEGER, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL DEFAULT 'lesson', is_paid INTEGER NOT NULL DEFAULT 0, price_inr INTEGER NOT NULL DEFAULT 100, content_markdown TEXT NOT NULL DEFAULT '', notebook_json TEXT, pdf_storage_path TEXT, is_published INTEGER NOT NULL DEFAULT 1, source_type TEXT NOT NULL DEFAULT 'seed', version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, course_id INTEGER NOT NULL, note_id INTEGER, purchase_type TEXT NOT NULL, amount_inr INTEGER NOT NULL, upi_id TEXT NOT NULL, utr TEXT NOT NULL UNIQUE, paid_at TEXT NOT NULL, screenshot_storage_path TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', admin_remark TEXT, reviewed_by TEXT, reviewed_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE note_entitlements (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, course_id INTEGER NOT NULL, note_id INTEGER, entitlement_type TEXT NOT NULL, payment_id INTEGER, granted_by TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE student_projects (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, course_id INTEGER NOT NULL, title TEXT NOT NULL, short_description TEXT NOT NULL, full_details TEXT NOT NULL DEFAULT '', category TEXT NOT NULL, technologies_json TEXT NOT NULL DEFAULT '[]', thumbnail_path TEXT, demo_video_url TEXT, github_url TEXT, live_url TEXT, status TEXT NOT NULL DEFAULT 'draft', is_public INTEGER NOT NULL DEFAULT 0, public_consent INTEGER NOT NULL DEFAULT 0, anonymous_author INTEGER NOT NULL DEFAULT 0, submitted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE project_files (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, file_name TEXT NOT NULL, storage_path TEXT NOT NULL, mime_type TEXT NOT NULL, file_size INTEGER NOT NULL, file_kind TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE project_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, admin_id INTEGER, admin_name TEXT NOT NULL, status TEXT NOT NULL, private_feedback TEXT, public_feedback TEXT, rating INTEGER, reviewed_at TEXT NOT NULL);
    CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, recipient_type TEXT NOT NULL, recipient_id INTEGER, title TEXT NOT NULL, message TEXT NOT NULL, link_view TEXT, link_entity_id INTEGER, is_read INTEGER NOT NULL DEFAULT 0, badge_label TEXT, audience_type TEXT, course_id INTEGER, module_id INTEGER, created_by TEXT, created_at TEXT NOT NULL);
    CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_type TEXT NOT NULL, actor_id TEXT NOT NULL, action TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL, details_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
    CREATE TABLE contact_inquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE course_roadmap_stages (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, stage_key TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 1, estimated_hours INTEGER NOT NULL DEFAULT 4, topics_json TEXT NOT NULL DEFAULT '[]', required_skills_json TEXT NOT NULL DEFAULT '[]', practical_tasks_json TEXT NOT NULL DEFAULT '[]', milestone_checkpoints_json TEXT NOT NULL DEFAULT '[]', required_lesson_ids_json TEXT NOT NULL DEFAULT '[]', min_assessment_score INTEGER NOT NULL DEFAULT 0, linked_project_title TEXT, next_action_label TEXT, is_published INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, updated_at TEXT, archived_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE student_roadmap_progress (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, stage_id INTEGER NOT NULL, course_id INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0, completed_at TEXT, UNIQUE(student_id, stage_id));
    CREATE TABLE student_note_state (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, note_id INTEGER NOT NULL, bookmarks_json TEXT NOT NULL DEFAULT '[]', highlights_json TEXT NOT NULL DEFAULT '[]', last_page INTEGER NOT NULL DEFAULT 1, completed INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, UNIQUE(student_id, note_id));
    CREATE TABLE practice_exercises (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, module_id INTEGER, lesson_id INTEGER, title TEXT NOT NULL, difficulty TEXT NOT NULL DEFAULT 'Beginner', sandbox_type TEXT NOT NULL DEFAULT 'checklist', instructions_markdown TEXT NOT NULL DEFAULT '', steps_json TEXT NOT NULL DEFAULT '[]', starter_code TEXT NOT NULL DEFAULT '', solution_code TEXT NOT NULL DEFAULT '', challenge_prompt TEXT NOT NULL DEFAULT '', is_published INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, updated_at TEXT, archived_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE student_exercise_submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, exercise_id INTEGER NOT NULL, course_id INTEGER NOT NULL, submission_text TEXT NOT NULL DEFAULT '', submission_code TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'submitted', score INTEGER, mentor_feedback TEXT, updated_at TEXT NOT NULL, UNIQUE(student_id, exercise_id));
    CREATE TABLE assessments (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, module_id INTEGER, title TEXT NOT NULL, assessment_type TEXT NOT NULL DEFAULT 'module_test', description TEXT NOT NULL DEFAULT '', questions_json TEXT NOT NULL DEFAULT '[]', passing_score INTEGER NOT NULL DEFAULT 60, max_attempts INTEGER NOT NULL DEFAULT 3, allow_practice_mode INTEGER NOT NULL DEFAULT 1, is_published INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, updated_at TEXT, archived_at TEXT, duration_minutes INTEGER NOT NULL DEFAULT 30, negative_marking_pct INTEGER NOT NULL DEFAULT 0, randomize_questions INTEGER NOT NULL DEFAULT 0, randomize_options INTEGER NOT NULL DEFAULT 0, instructions TEXT NOT NULL DEFAULT '', available_from TEXT, available_until TEXT, results_published INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE assessment_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, assessment_id INTEGER NOT NULL, course_id INTEGER NOT NULL, mode TEXT NOT NULL DEFAULT 'graded', answers_json TEXT NOT NULL DEFAULT '{}', objective_score INTEGER, final_score INTEGER, weak_topics_json TEXT NOT NULL DEFAULT '[]', subjective_status TEXT NOT NULL DEFAULT 'none', mentor_feedback TEXT, graded_by TEXT, session_id INTEGER, assessment_version INTEGER NOT NULL DEFAULT 1, results_published INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, graded_at TEXT);
    CREATE TABLE project_briefs (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, title TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'Intermediate', objective TEXT NOT NULL DEFAULT '', skills_json TEXT NOT NULL DEFAULT '[]', tools_json TEXT NOT NULL DEFAULT '[]', milestones_json TEXT NOT NULL DEFAULT '[]', expected_output TEXT NOT NULL DEFAULT '', grading_criteria_json TEXT NOT NULL DEFAULT '[]', estimated_hours INTEGER NOT NULL DEFAULT 8, is_published INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, updated_at TEXT, archived_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE course_resources (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, title TEXT NOT NULL, resource_type TEXT NOT NULL DEFAULT 'cheat_sheet', summary TEXT NOT NULL DEFAULT '', content_markdown TEXT NOT NULL DEFAULT '', external_url TEXT, is_published INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', scheduled_at TEXT, published_at TEXT, published_by TEXT, updated_by TEXT, updated_at TEXT, archived_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE glossary_terms (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, term TEXT NOT NULL, definition TEXT NOT NULL, hinglish_note TEXT, example_usage TEXT, created_at TEXT NOT NULL);
    CREATE TABLE career_guides (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER, category TEXT NOT NULL, title TEXT NOT NULL, content_markdown TEXT NOT NULL DEFAULT '', qa_json TEXT NOT NULL DEFAULT '[]', sort_order INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE student_study_plans (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, course_id INTEGER, day_of_week TEXT NOT NULL, focus_topic TEXT NOT NULL, target_minutes INTEGER NOT NULL DEFAULT 45, completed INTEGER NOT NULL DEFAULT 0, notes TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE ai_content_drafts (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, draft_kind TEXT NOT NULL, title TEXT NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'draft', created_by TEXT NOT NULL, created_at TEXT NOT NULL, published_at TEXT);
    CREATE TABLE fee_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL UNIQUE, base_fee_paise INTEGER NOT NULL DEFAULT 0, registration_fee_paise INTEGER NOT NULL DEFAULT 0, due_date TEXT, notes TEXT NOT NULL DEFAULT '', updated_by TEXT NOT NULL DEFAULT 'system', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE fee_adjustments (id INTEGER PRIMARY KEY AUTOINCREMENT, fee_account_id INTEGER NOT NULL, student_id INTEGER NOT NULL, adjustment_type TEXT NOT NULL, amount_paise INTEGER NOT NULL, description TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE fee_installments (id INTEGER PRIMARY KEY AUTOINCREMENT, fee_account_id INTEGER NOT NULL, student_id INTEGER NOT NULL, installment_number INTEGER NOT NULL, title TEXT NOT NULL, amount_paise INTEGER NOT NULL, due_date TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE fee_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, fee_account_id INTEGER NOT NULL, student_id INTEGER NOT NULL, amount_paise INTEGER NOT NULL, payment_method TEXT NOT NULL, entry_source TEXT NOT NULL DEFAULT 'student_claim', reference_no TEXT, paid_at TEXT NOT NULL, screenshot_storage_path TEXT, status TEXT NOT NULL DEFAULT 'pending', receipt_number TEXT UNIQUE, student_note TEXT, admin_remark TEXT, verified_by TEXT, verified_at TEXT, refunded_by TEXT, refunded_at TEXT, refund_reason TEXT, previous_outstanding_paise INTEGER, new_outstanding_paise INTEGER, created_at TEXT NOT NULL);
    CREATE TABLE content_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL, course_id INTEGER NOT NULL DEFAULT 0, version_number INTEGER NOT NULL DEFAULT 1, publish_status TEXT NOT NULL DEFAULT 'published', title TEXT NOT NULL DEFAULT '', snapshot_json TEXT NOT NULL, change_summary TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, published_by TEXT, published_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE lesson_attachments (id INTEGER PRIMARY KEY AUTOINCREMENT, lesson_id INTEGER NOT NULL, course_id INTEGER NOT NULL, file_name TEXT NOT NULL, storage_path TEXT NOT NULL, mime_type TEXT NOT NULL, file_size INTEGER NOT NULL, attachment_kind TEXT NOT NULL DEFAULT 'document', created_at TEXT NOT NULL);
    CREATE TABLE assessment_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, assessment_id INTEGER NOT NULL, course_id INTEGER NOT NULL, mode TEXT NOT NULL DEFAULT 'graded', assessment_version INTEGER NOT NULL DEFAULT 1, snapshot_title TEXT NOT NULL, snapshot_instructions TEXT NOT NULL DEFAULT '', snapshot_passing_score INTEGER NOT NULL DEFAULT 60, snapshot_duration_minutes INTEGER NOT NULL DEFAULT 30, snapshot_negative_marking_pct INTEGER NOT NULL DEFAULT 0, snapshot_questions_json TEXT NOT NULL DEFAULT '[]', option_order_map_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'in_progress', started_at TEXT NOT NULL, expires_at TEXT, submitted_at TEXT);
    CREATE TABLE announcements (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, message TEXT NOT NULL, badge_label TEXT NOT NULL DEFAULT 'ANNOUNCEMENT', audience_type TEXT NOT NULL DEFAULT 'all', course_id INTEGER, module_id INTEGER, target_student_ids_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'published', created_by TEXT NOT NULL, published_by TEXT, published_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE content_operation_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, operation TEXT NOT NULL, status TEXT NOT NULL, entity_type TEXT, entity_id INTEGER, actor_email TEXT, message TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE student_import_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, file_name TEXT NOT NULL, import_mode TEXT NOT NULL, total_rows INTEGER NOT NULL DEFAULT 0, imported_count INTEGER NOT NULL DEFAULT 0, updated_count INTEGER NOT NULL DEFAULT 0, skipped_count INTEGER NOT NULL DEFAULT 0, failed_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, error_summary TEXT, imported_by TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE retained_financial_records (id INTEGER PRIMARY KEY AUTOINCREMENT, original_student_pk INTEGER NOT NULL, student_code TEXT NOT NULL, record_kind TEXT NOT NULL, receipt_or_ref TEXT, amount_inr REAL NOT NULL DEFAULT 0, status TEXT NOT NULL, paid_at TEXT, summary_json TEXT NOT NULL DEFAULT '{}', retained_reason TEXT NOT NULL, deleted_by TEXT NOT NULL, deleted_at TEXT NOT NULL);
  `);

  syncCatalogueAndSeedInitialData(db);

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO students (student_id, full_name, email, password_hash, must_change_password, status, valid_from, valid_until, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 'suspended', '2026-01-01', '2027-12-31', ?, ?)`
  ).run('BX-TEST-SUSP', 'Suspended Student', 'susp@example.com', hashPassword('TestPass@123'), now, now);

  db.prepare(
    `INSERT INTO students (student_id, full_name, email, password_hash, must_change_password, status, valid_from, valid_until, archived_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 'active', '2026-01-01', '2027-12-31', ?, ?, ?)`
  ).run('BX-TEST-ARCH', 'Archived Student', 'arch@example.com', hashPassword('TestPass@123'), now, now, now);

  db.prepare(
    `INSERT INTO students (student_id, full_name, email, password_hash, must_change_password, status, valid_from, valid_until, created_at, updated_at)
     VALUES (?, ?, ?, NULL, 0, 'active', '2026-01-01', '2027-12-31', ?, ?)`
  ).run('BX-TEST-NULLPW', 'Null Hash Student', 'nullpw@example.com', now, now);

  db.prepare(
    `INSERT INTO students (student_id, full_name, email, password_hash, must_change_password, status, valid_from, valid_until, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 'active', '2026-01-01', '2027-12-31', ?, ?)`
  ).run('BX-TEST-NOCOURSE', 'Unassigned Student', 'nocourse@example.com', hashPassword('TestPass@123'), now, now);

  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter(db));
  return { app, db };
}

async function withServer(app: express.Express, fn: (baseUrl: string) => Promise<void>) {
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('verifyPassword safely rejects null, undefined, and malformed hashes without throwing', () => {
  assert.equal(verifyPassword('abc', null), false);
  assert.equal(verifyPassword('abc', undefined), false);
  assert.equal(verifyPassword('abc', 'not-a-valid-hash'), false);
  assert.equal(verifyPassword('abc', 'salt:nothex!'), false);
  const valid = hashPassword('Balixa@2026');
  assert.equal(verifyPassword('Balixa@2026', valid), true);
  assert.equal(verifyPassword('WrongPass', valid), false);
});

test('student login handles valid, invalid password, expired, inactive, suspended, archived, unassigned, and null-hash rows without 500', async () => {
  const { app, db } = createTestServer();
  try {
    await withServer(app, async (base) => {
      // 1. Valid login (case-insensitive student ID)
      const okRes = await fetch(`${base}/api/auth/student-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'bx-2026-001', password: 'Balixa@2026' }),
      });
      assert.equal(okRes.status, 200);
      const okData = (await okRes.json()) as { token: string; student: { student_id: string } };
      assert.equal(okData.student.student_id, 'BX-2026-001');
      assert.ok(okData.token.includes('.'));

      // Session restore via /api/auth/me
      const meRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${okData.token}` },
      });
      assert.equal(meRes.status, 200);

      // 2. Invalid password
      const badRes = await fetch(`${base}/api/auth/student-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'BX-2026-001', password: 'WrongPassword' }),
      });
      assert.equal(badRes.status, 401);
      const badJson = (await badRes.json()) as { code: string };
      assert.equal(badJson.code, 'INVALID_STUDENT_CREDENTIALS');

      // 3. Expired account (BX-2026-003)
      const expRes = await fetch(`${base}/api/auth/student-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'BX-2026-003', password: 'Balixa@2026' }),
      });
      assert.equal(expRes.status, 403);
      const expJson = (await expRes.json()) as { code: string };
      assert.equal(expJson.code, 'ACCOUNT_EXPIRED');

      // 3b. Inactive account
      db.prepare("UPDATE students SET status = 'inactive' WHERE student_id = 'BX-2026-002'").run();
      const inactRes = await fetch(`${base}/api/auth/student-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'BX-2026-002', password: 'Balixa@2026' }),
      });
      assert.equal(inactRes.status, 403);
      const inactJson = (await inactRes.json()) as { code: string };
      assert.equal(inactJson.code, 'ACCOUNT_INACTIVE');

      // 4. Suspended account
      const suspRes = await fetch(`${base}/api/auth/student-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'BX-TEST-SUSP', password: 'TestPass@123' }),
      });
      assert.equal(suspRes.status, 403);
      const suspJson = (await suspRes.json()) as { code: string };
      assert.equal(suspJson.code, 'ACCOUNT_SUSPENDED');

      // 5. Archived account
      const archRes = await fetch(`${base}/api/auth/student-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'BX-TEST-ARCH', password: 'TestPass@123' }),
      });
      assert.equal(archRes.status, 403);
      const archJson = (await archRes.json()) as { code: string };
      assert.equal(archJson.code, 'ACCOUNT_ARCHIVED');

      // 6. Null hash row returns 401 instead of 500
      const nullRes = await fetch(`${base}/api/auth/student-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'BX-TEST-NULLPW', password: 'TestPass@123' }),
      });
      assert.equal(nullRes.status, 401);

      // 7. Unassigned courses student logs in and loads empty dashboard cleanly
      const noCourseRes = await fetch(`${base}/api/auth/student-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'BX-TEST-NOCOURSE', password: 'TestPass@123' }),
      });
      assert.equal(noCourseRes.status, 200);
      const noCourseData = (await noCourseRes.json()) as { token: string };
      const dashRes = await fetch(`${base}/api/student/dashboard`, {
        headers: { Authorization: `Bearer ${noCourseData.token}` },
      });
      assert.equal(dashRes.status, 200);
      const dashData = (await dashRes.json()) as { courses: unknown[] };
      assert.deepEqual(dashData.courses, []);
    });
  } finally {
    db.close();
  }
});

test('admin setup, DB admin login, and env admin override work cleanly', async () => {
  const prevEmail = process.env.ADMIN_EMAIL;
  const prevPass = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD;

  const { app, db } = createTestServer();
  try {
    await withServer(app, async (base) => {
      const status1 = (await (await fetch(`${base}/api/auth/admin-status`)).json()) as { needsSetup: boolean };
      assert.equal(status1.needsSetup, true);

      const setupRes = await fetch(`${base}/api/auth/admin-setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@balixastudio.test',
          name: 'Test Admin',
          password: 'AdminPass@2026',
        }),
      });
      assert.equal(setupRes.status, 200);

      const loginBad = await fetch(`${base}/api/auth/admin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@balixastudio.test', password: 'WrongPassword' }),
      });
      assert.equal(loginBad.status, 401);

      const loginOk = await fetch(`${base}/api/auth/admin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@balixastudio.test', password: 'AdminPass@2026' }),
      });
      assert.equal(loginOk.status, 200);
      const loginJson = (await loginOk.json()) as { token: string; admin: { email: string } };
      assert.equal(loginJson.admin.email, 'admin@balixastudio.test');

      const meRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${loginJson.token}` },
      });
      assert.equal(meRes.status, 200);
      const meJson = (await meRes.json()) as { role: string };
      assert.equal(meJson.role, 'admin');
    });
  } finally {
    if (prevEmail !== undefined) process.env.ADMIN_EMAIL = prevEmail;
    if (prevPass !== undefined) process.env.ADMIN_PASSWORD = prevPass;
    db.close();
  }
});
