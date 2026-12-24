import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_UPI_ID, DEFAULT_UPI_PAYEE } from '../shared/rules';

let dbInstance: Database.Database | null = null;
let cachedReadOnlyEnv: boolean | null = null;

export function isReadOnlyRuntime(): boolean {
  if (cachedReadOnlyEnv !== null) return cachedReadOnlyEnv;
  if (
    process.env.VERCEL === '1' ||
    Boolean(process.env.VERCEL_ENV) ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)
  ) {
    cachedReadOnlyEnv = true;
    return true;
  }
  const probeDir = path.resolve(process.cwd(), 'data');
  try {
    fs.mkdirSync(probeDir, { recursive: true });
    fs.accessSync(probeDir, fs.constants.W_OK);
    cachedReadOnlyEnv = false;
  } catch {
    cachedReadOnlyEnv = true;
  }
  return cachedReadOnlyEnv;
}

export class DatabaseInitError extends Error {
  code: 'DB_COPY_FAILED' | 'DB_OPEN_FAILED' | 'DB_MIGRATION_FAILED';

  constructor(code: 'DB_COPY_FAILED' | 'DB_OPEN_FAILED' | 'DB_MIGRATION_FAILED', message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'DatabaseInitError';
    this.code = code;
  }
}

export function getDbPath(): string {
  const bundledDir = path.resolve(process.cwd(), 'data');
  const bundledDb = path.join(bundledDir, 'balixa.db');

  if (!isReadOnlyRuntime()) {
    fs.mkdirSync(bundledDir, { recursive: true });
    return bundledDb;
  }

  const tmpDir = path.join(os.tmpdir(), 'balixa-data');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmpDb = path.join(tmpDir, 'balixa.db');

  const tmpNeedsSeed =
    !fs.existsSync(tmpDb) ||
    (() => {
      try {
        return fs.statSync(tmpDb).size === 0;
      } catch {
        return true;
      }
    })();

  // Seed writable /tmp SQLite database atomically from bundled data/balixa.db once per cold start
  if (tmpNeedsSeed && fs.existsSync(bundledDb)) {
    try {
      const stagedDb = `${tmpDb}.tmp-${process.pid}-${Date.now()}`;
      fs.copyFileSync(bundledDb, stagedDb);
      for (const suffix of ['-wal', '-shm']) {
        const srcSidecar = `${bundledDb}${suffix}`;
        const dstSidecar = `${tmpDb}${suffix}`;
        if (fs.existsSync(srcSidecar) && fs.statSync(srcSidecar).size > 0) {
          fs.copyFileSync(srcSidecar, dstSidecar);
        }
      }
      fs.renameSync(stagedDb, tmpDb);
    } catch (err) {
      throw new DatabaseInitError('DB_COPY_FAILED', 'Failed to stage database into temporary runtime directory.', err);
    }
  }
  return tmpDb;
}

function ensureColumn(db: Database.Database, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  let db: Database.Database;
  try {
    db = new Database(getDbPath());
    try {
      db.pragma(isReadOnlyRuntime() ? 'journal_mode = DELETE' : 'journal_mode = WAL');
    } catch {
      // If WAL-to-DELETE conversion encounters a read-only sidecar edge case, continue safely
    }
    db.pragma('foreign_keys = ON');
  } catch (err) {
    if (err instanceof DatabaseInitError) throw err;
    throw new DatabaseInitError('DB_OPEN_FAILED', 'Unable to open SQLite database.', err);
  }

  try {
    db.exec(`
    CREATE TABLE IF NOT EXISTS system_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'super_admin',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      avatar_url TEXT,
      password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      valid_from TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      short_description TEXT NOT NULL,
      full_description TEXT NOT NULL,
      icon_key TEXT NOT NULL DEFAULT 'code',
      sort_order INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'draft')),
      is_core_catalogue INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      assigned_by TEXT NOT NULL DEFAULT 'admin',
      assigned_at TEXT NOT NULL,
      UNIQUE(student_id, course_id)
    );

    CREATE TABLE IF NOT EXISTS modules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      content_markdown TEXT NOT NULL DEFAULT '',
      video_url TEXT,
      practical_exercise TEXT,
      code_example TEXT,
      code_language TEXT DEFAULT 'typescript',
      diagram_svg TEXT,
      assignment_prompt TEXT,
      quiz_json TEXT NOT NULL DEFAULT '[]',
      duration_minutes INTEGER NOT NULL DEFAULT 25,
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lesson_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      completed INTEGER NOT NULL DEFAULT 0,
      quiz_score INTEGER,
      quiz_answers_json TEXT,
      assignment_submission TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, lesson_id)
    );

    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      module_id INTEGER REFERENCES modules(id) ON DELETE SET NULL,
      lesson_id INTEGER REFERENCES lessons(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      scope TEXT NOT NULL DEFAULT 'lesson' CHECK (scope IN ('lesson', 'module', 'course')),
      is_paid INTEGER NOT NULL DEFAULT 0,
      price_inr INTEGER NOT NULL DEFAULT 100,
      content_markdown TEXT NOT NULL DEFAULT '',
      pdf_storage_path TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL,
      purchase_type TEXT NOT NULL CHECK (purchase_type IN ('note', 'course_bundle')),
      amount_inr INTEGER NOT NULL,
      upi_id TEXT NOT NULL,
      utr TEXT NOT NULL UNIQUE,
      paid_at TEXT NOT NULL,
      screenshot_storage_path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      admin_remark TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS note_entitlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      note_id INTEGER REFERENCES notes(id) ON DELETE CASCADE,
      entitlement_type TEXT NOT NULL CHECK (entitlement_type IN ('note', 'course_bundle')),
      payment_id INTEGER REFERENCES payments(id) ON DELETE SET NULL,
      granted_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
      title TEXT NOT NULL,
      short_description TEXT NOT NULL,
      full_details TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      technologies_json TEXT NOT NULL DEFAULT '[]',
      thumbnail_path TEXT,
      demo_video_url TEXT,
      github_url TEXT,
      live_url TEXT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'approved', 'rejected', 'changes_requested')),
      is_public INTEGER NOT NULL DEFAULT 0,
      public_consent INTEGER NOT NULL DEFAULT 0,
      anonymous_author INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES student_projects(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      file_kind TEXT NOT NULL CHECK (file_kind IN ('thumbnail', 'screenshot', 'document', 'archive', 'video')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES student_projects(id) ON DELETE CASCADE,
      admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      admin_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('approved', 'rejected', 'changes_requested')),
      private_feedback TEXT,
      public_feedback TEXT,
      rating INTEGER,
      reviewed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_type TEXT NOT NULL CHECK (recipient_type IN ('student', 'admin')),
      recipient_id INTEGER,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link_view TEXT,
      link_entity_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_type TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contact_inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS course_roadmap_stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      stage_key TEXT NOT NULL CHECK (stage_key IN ('BEGINNER', 'FOUNDATION', 'INTERMEDIATE', 'ADVANCED', 'PROFESSIONAL', 'PROJECTS', 'CAREER_READY')),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 1,
      estimated_hours INTEGER NOT NULL DEFAULT 4,
      topics_json TEXT NOT NULL DEFAULT '[]',
      required_skills_json TEXT NOT NULL DEFAULT '[]',
      practical_tasks_json TEXT NOT NULL DEFAULT '[]',
      milestone_checkpoints_json TEXT NOT NULL DEFAULT '[]',
      required_lesson_ids_json TEXT NOT NULL DEFAULT '[]',
      min_assessment_score INTEGER NOT NULL DEFAULT 0,
      linked_project_title TEXT,
      next_action_label TEXT,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_roadmap_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      stage_id INTEGER NOT NULL REFERENCES course_roadmap_stages(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      completed INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      UNIQUE(student_id, stage_id)
    );

    CREATE TABLE IF NOT EXISTS student_note_state (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      bookmarks_json TEXT NOT NULL DEFAULT '[]',
      highlights_json TEXT NOT NULL DEFAULT '[]',
      last_page INTEGER NOT NULL DEFAULT 1,
      completed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, note_id)
    );

    CREATE TABLE IF NOT EXISTS practice_exercises (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      module_id INTEGER REFERENCES modules(id) ON DELETE SET NULL,
      lesson_id INTEGER REFERENCES lessons(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      difficulty TEXT NOT NULL DEFAULT 'Beginner' CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced')),
      sandbox_type TEXT NOT NULL DEFAULT 'checklist' CHECK (sandbox_type IN ('web', 'javascript', 'checklist')),
      instructions_markdown TEXT NOT NULL DEFAULT '',
      steps_json TEXT NOT NULL DEFAULT '[]',
      starter_code TEXT NOT NULL DEFAULT '',
      solution_code TEXT NOT NULL DEFAULT '',
      challenge_prompt TEXT NOT NULL DEFAULT '',
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_exercise_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      exercise_id INTEGER NOT NULL REFERENCES practice_exercises(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      submission_text TEXT NOT NULL DEFAULT '',
      submission_code TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'reviewed')),
      score INTEGER,
      mentor_feedback TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, exercise_id)
    );

    CREATE TABLE IF NOT EXISTS assessments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      module_id INTEGER REFERENCES modules(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      assessment_type TEXT NOT NULL DEFAULT 'module_test' CHECK (assessment_type IN ('chapter_quiz', 'module_test', 'final_exam', 'practical_assignment')),
      description TEXT NOT NULL DEFAULT '',
      questions_json TEXT NOT NULL DEFAULT '[]',
      passing_score INTEGER NOT NULL DEFAULT 60,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      allow_practice_mode INTEGER NOT NULL DEFAULT 1,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assessment_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      assessment_id INTEGER NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      mode TEXT NOT NULL DEFAULT 'graded' CHECK (mode IN ('practice', 'graded')),
      answers_json TEXT NOT NULL DEFAULT '{}',
      objective_score INTEGER,
      final_score INTEGER,
      weak_topics_json TEXT NOT NULL DEFAULT '[]',
      subjective_status TEXT NOT NULL DEFAULT 'none' CHECK (subjective_status IN ('none', 'pending_grading', 'graded')),
      mentor_feedback TEXT,
      graded_by TEXT,
      created_at TEXT NOT NULL,
      graded_at TEXT
    );

    CREATE TABLE IF NOT EXISTS project_briefs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'Intermediate' CHECK (level IN ('Beginner', 'Intermediate', 'Advanced', 'Portfolio', 'Real-World')),
      objective TEXT NOT NULL DEFAULT '',
      skills_json TEXT NOT NULL DEFAULT '[]',
      tools_json TEXT NOT NULL DEFAULT '[]',
      milestones_json TEXT NOT NULL DEFAULT '[]',
      expected_output TEXT NOT NULL DEFAULT '',
      grading_criteria_json TEXT NOT NULL DEFAULT '[]',
      estimated_hours INTEGER NOT NULL DEFAULT 8,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS course_resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      resource_type TEXT NOT NULL DEFAULT 'cheat_sheet' CHECK (resource_type IN ('cheat_sheet', 'formula_sheet', 'revision_guide', 'syntax_reference', 'code_snippet', 'template', 'dataset', 'official_doc')),
      summary TEXT NOT NULL DEFAULT '',
      content_markdown TEXT NOT NULL DEFAULT '',
      external_url TEXT,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS glossary_terms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      term TEXT NOT NULL,
      definition TEXT NOT NULL,
      hinglish_note TEXT,
      example_usage TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS career_guides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER REFERENCES courses(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      content_markdown TEXT NOT NULL DEFAULT '',
      qa_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_study_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
      day_of_week TEXT NOT NULL CHECK (day_of_week IN ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')),
      focus_topic TEXT NOT NULL,
      target_minutes INTEGER NOT NULL DEFAULT 45,
      completed INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_content_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      draft_kind TEXT NOT NULL CHECK (draft_kind IN ('lesson', 'notebook', 'assessment', 'project_brief')),
      title TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'discarded')),
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      published_at TEXT
    );

    CREATE TABLE IF NOT EXISTS fee_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
      base_fee_paise INTEGER NOT NULL DEFAULT 0,
      registration_fee_paise INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      notes TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fee_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fee_account_id INTEGER NOT NULL REFERENCES fee_accounts(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('charge', 'discount', 'scholarship', 'waiver', 'correction')),
      amount_paise INTEGER NOT NULL,
      description TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fee_installments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fee_account_id INTEGER NOT NULL REFERENCES fee_accounts(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      installment_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fee_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fee_account_id INTEGER NOT NULL REFERENCES fee_accounts(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      amount_paise INTEGER NOT NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('upi', 'bank_transfer', 'cash', 'card')),
      entry_source TEXT NOT NULL DEFAULT 'student_claim' CHECK (entry_source IN ('student_claim', 'admin_entry')),
      reference_no TEXT,
      paid_at TEXT NOT NULL,
      screenshot_storage_path TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'refunded')),
      receipt_number TEXT UNIQUE,
      student_note TEXT,
      admin_remark TEXT,
      verified_by TEXT,
      verified_at TEXT,
      refunded_by TEXT,
      refunded_at TEXT,
      refund_reason TEXT,
      previous_outstanding_paise INTEGER,
      new_outstanding_paise INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_enrollments_student ON enrollments(student_id);
    CREATE INDEX IF NOT EXISTS idx_lessons_course ON lessons(course_id);
    CREATE INDEX IF NOT EXISTS idx_progress_student ON lesson_progress(student_id, course_id);
    CREATE INDEX IF NOT EXISTS idx_notes_course ON notes(course_id);
    CREATE INDEX IF NOT EXISTS idx_payments_student_status ON payments(student_id, status);
    CREATE INDEX IF NOT EXISTS idx_entitlements_student ON note_entitlements(student_id, course_id);
    CREATE INDEX IF NOT EXISTS idx_projects_student ON student_projects(student_id, status);
    CREATE INDEX IF NOT EXISTS idx_projects_public ON student_projects(status, is_public);
    CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_type, recipient_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_roadmap_course ON course_roadmap_stages(course_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_assessments_course ON assessments(course_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_student ON assessment_attempts(student_id, assessment_id);
    CREATE INDEX IF NOT EXISTS idx_resources_course ON course_resources(course_id);
    CREATE INDEX IF NOT EXISTS idx_study_plan_student ON student_study_plans(student_id, day_of_week);
    CREATE INDEX IF NOT EXISTS idx_fee_payments_student_status ON fee_payments(student_id, status);
    CREATE INDEX IF NOT EXISTS idx_fee_installments_student ON fee_installments(student_id, installment_number);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fee_payments_active_ref ON fee_payments(reference_no) WHERE reference_no IS NOT NULL AND reference_no != '' AND status IN ('pending', 'approved');
  `);

  // Safe additive column checks for forward/backward compatibility
  ensureColumn(db, 'student_projects', 'public_consent', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'courses', 'is_core_catalogue', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'courses', 'intro_markdown', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'courses', 'prerequisites_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'courses', 'learning_objectives_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'courses', 'syllabus_summary', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'courses', 'career_outlook_json', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, 'notes', 'notebook_json', 'TEXT');
  ensureColumn(db, 'notes', 'is_published', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'notes', 'source_type', "TEXT NOT NULL DEFAULT 'seed'");
  ensureColumn(db, 'lesson_progress', 'mentor_feedback', 'TEXT');
  ensureColumn(db, 'lesson_progress', 'assignment_score', 'INTEGER');

  // Central CMS lifecycle, versioning, scheduling & exam engine schema additions
  const lifecycleTables = [
    'courses',
    'modules',
    'lessons',
    'notes',
    'course_roadmap_stages',
    'assessments',
    'practice_exercises',
    'project_briefs',
    'course_resources',
  ];
  for (const tbl of lifecycleTables) {
    if (tbl !== 'notes') {
      ensureColumn(db, tbl, 'version', 'INTEGER NOT NULL DEFAULT 1');
    }
    ensureColumn(db, tbl, 'publish_status', "TEXT NOT NULL DEFAULT 'published'");
    ensureColumn(db, tbl, 'scheduled_at', 'TEXT');
    ensureColumn(db, tbl, 'published_at', 'TEXT');
    ensureColumn(db, tbl, 'published_by', 'TEXT');
    ensureColumn(db, tbl, 'updated_by', 'TEXT');
    if (tbl !== 'courses' && tbl !== 'notes') {
      ensureColumn(db, tbl, 'updated_at', 'TEXT');
    }
    ensureColumn(db, tbl, 'archived_at', 'TEXT');
  }

  ensureColumn(db, 'lessons', 'requires_review', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'assessments', 'duration_minutes', 'INTEGER NOT NULL DEFAULT 30');
  ensureColumn(db, 'assessments', 'negative_marking_pct', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'assessments', 'randomize_questions', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'assessments', 'randomize_options', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'assessments', 'instructions', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'assessments', 'available_from', 'TEXT');
  ensureColumn(db, 'assessments', 'available_until', 'TEXT');
  ensureColumn(db, 'assessments', 'results_published', 'INTEGER NOT NULL DEFAULT 1');

  ensureColumn(db, 'assessment_attempts', 'session_id', 'INTEGER');
  ensureColumn(db, 'assessment_attempts', 'assessment_version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'assessment_attempts', 'results_published', 'INTEGER NOT NULL DEFAULT 1');

  ensureColumn(db, 'notifications', 'badge_label', 'TEXT');
  ensureColumn(db, 'notifications', 'audience_type', 'TEXT');
  ensureColumn(db, 'notifications', 'course_id', 'INTEGER');
  ensureColumn(db, 'notifications', 'module_id', 'INTEGER');
  ensureColumn(db, 'notifications', 'created_by', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS content_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      course_id INTEGER NOT NULL DEFAULT 0,
      version_number INTEGER NOT NULL DEFAULT 1,
      publish_status TEXT NOT NULL DEFAULT 'published',
      title TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL,
      change_summary TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      published_by TEXT,
      published_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lesson_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      attachment_kind TEXT NOT NULL DEFAULT 'document',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assessment_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      assessment_id INTEGER NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      mode TEXT NOT NULL DEFAULT 'graded' CHECK (mode IN ('practice', 'graded')),
      assessment_version INTEGER NOT NULL DEFAULT 1,
      snapshot_title TEXT NOT NULL,
      snapshot_instructions TEXT NOT NULL DEFAULT '',
      snapshot_passing_score INTEGER NOT NULL DEFAULT 60,
      snapshot_duration_minutes INTEGER NOT NULL DEFAULT 30,
      snapshot_negative_marking_pct INTEGER NOT NULL DEFAULT 0,
      snapshot_questions_json TEXT NOT NULL DEFAULT '[]',
      option_order_map_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'expired')),
      started_at TEXT NOT NULL,
      expires_at TEXT,
      submitted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      badge_label TEXT NOT NULL DEFAULT 'ANNOUNCEMENT',
      audience_type TEXT NOT NULL DEFAULT 'all' CHECK (audience_type IN ('all', 'course', 'module', 'students')),
      course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
      module_id INTEGER REFERENCES modules(id) ON DELETE SET NULL,
      target_student_ids_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
      created_by TEXT NOT NULL,
      published_by TEXT,
      published_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_operation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
      entity_type TEXT,
      entity_id INTEGER,
      actor_email TEXT,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_content_versions_entity ON content_versions(entity_type, entity_id, version_number DESC);
    CREATE INDEX IF NOT EXISTS idx_lesson_attachments_lesson ON lesson_attachments(lesson_id);
    CREATE INDEX IF NOT EXISTS idx_assessment_sessions_lookup ON assessment_sessions(student_id, assessment_id, status);
    CREATE INDEX IF NOT EXISTS idx_announcements_status ON announcements(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_content_op_logs ON content_operation_logs(status, created_at DESC);
  `);

  // Synchronize draft flag for any rows already marked unpublished
  for (const tbl of ['modules', 'lessons', 'notes', 'course_roadmap_stages', 'assessments', 'practice_exercises', 'project_briefs', 'course_resources']) {
    db.exec(`UPDATE ${tbl} SET publish_status = 'draft' WHERE COALESCE(is_published, 1) = 0 AND publish_status = 'published'`);
  }

  // Public Syllabus Controls on courses
  ensureColumn(db, 'courses', 'is_public_syllabus', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'courses', 'estimated_duration', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'courses', 'tools_and_technologies_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'courses', 'public_sections_json', "TEXT NOT NULL DEFAULT '{}'");

  // Extended Student Profile, Admission & Course Enrollment metadata (non-destructive)
  ensureColumn(db, 'students', 'address', 'TEXT');
  ensureColumn(db, 'students', 'enrollment_date', 'TEXT');
  ensureColumn(db, 'students', 'notes', 'TEXT');
  ensureColumn(db, 'students', 'archived_at', 'TEXT');
  ensureColumn(db, 'students', 'archived_by', 'TEXT');
  ensureColumn(db, 'students', 'admission_number', 'TEXT');
  ensureColumn(db, 'students', 'father_name', 'TEXT');
  ensureColumn(db, 'students', 'mother_name', 'TEXT');
  ensureColumn(db, 'students', 'date_of_birth', 'TEXT');
  ensureColumn(db, 'students', 'gender', 'TEXT');
  ensureColumn(db, 'students', 'photo_path', 'TEXT');
  ensureColumn(db, 'students', 'alt_phone', 'TEXT');
  ensureColumn(db, 'students', 'city', 'TEXT');
  ensureColumn(db, 'students', 'state', 'TEXT');
  ensureColumn(db, 'students', 'pin_code', 'TEXT');
  ensureColumn(db, 'students', 'qualification', 'TEXT');
  ensureColumn(db, 'students', 'school_college', 'TEXT');
  ensureColumn(db, 'students', 'passing_year', 'TEXT');
  ensureColumn(db, 'students', 'previous_marks', 'TEXT');
  ensureColumn(db, 'students', 'branch_id', 'INTEGER');
  ensureColumn(db, 'students', 'emergency_contact', 'TEXT');

  ensureColumn(db, 'enrollments', 'batch_id', 'INTEGER');
  ensureColumn(db, 'enrollments', 'instructor_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'enrollments', 'course_start_date', 'TEXT');
  ensureColumn(db, 'enrollments', 'expected_completion_date', 'TEXT');
  ensureColumn(db, 'enrollments', 'completion_status', "TEXT NOT NULL DEFAULT 'in_progress'");
  ensureColumn(db, 'enrollments', 'completed_at', 'TEXT');
  ensureColumn(db, 'enrollments', 'certificate_eligible', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn(db, 'courses', 'default_fee_inr', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'admins', 'status', "TEXT NOT NULL DEFAULT 'active'");

  db.exec(`
    CREATE TABLE IF NOT EXISTS student_import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_name TEXT NOT NULL,
      import_mode TEXT NOT NULL,
      total_rows INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
      error_summary TEXT,
      imported_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS retained_financial_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      original_student_pk INTEGER NOT NULL,
      student_code TEXT NOT NULL,
      record_kind TEXT NOT NULL CHECK (record_kind IN ('fee_payment', 'note_payment', 'fee_account_summary')),
      receipt_or_ref TEXT,
      amount_inr REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      paid_at TEXT,
      summary_json TEXT NOT NULL DEFAULT '{}',
      retained_reason TEXT NOT NULL,
      deleted_by TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS additional_courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      short_description TEXT NOT NULL DEFAULT '',
      duration_text TEXT NOT NULL DEFAULT '3 months',
      eligibility TEXT NOT NULL DEFAULT '',
      syllabus_highlights_json TEXT NOT NULL DEFAULT '[]',
      fee_info TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '',
      courses_summary TEXT NOT NULL DEFAULT '',
      timings TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      is_public INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      batch_code TEXT NOT NULL UNIQUE,
      batch_name TEXT NOT NULL,
      instructor_name TEXT NOT NULL DEFAULT '',
      schedule_text TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS batch_students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      assigned_at TEXT NOT NULL,
      UNIQUE(batch_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS student_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      attendance_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
      remarks TEXT,
      marked_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(course_id, student_id, attendance_date)
    );

    CREATE TABLE IF NOT EXISTS student_id_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      card_number TEXT NOT NULL UNIQUE,
      verification_token TEXT NOT NULL UNIQUE,
      template_key TEXT NOT NULL DEFAULT 'royal_gold' CHECK (template_key IN ('royal_gold', 'white_navy', 'minimal_premium')),
      orientation TEXT NOT NULL DEFAULT 'horizontal' CHECK (orientation IN ('horizontal', 'vertical')),
      issue_date TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      primary_course_title TEXT NOT NULL DEFAULT '',
      batch_name TEXT NOT NULL DEFAULT '',
      admission_number TEXT NOT NULL DEFAULT '',
      emergency_contact TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'revoked', 'reissued')),
      revoked_reason TEXT,
      generated_by TEXT NOT NULL,
      revoked_by TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_id_card_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES student_id_cards(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      certificate_code TEXT NOT NULL UNIQUE,
      verification_token TEXT NOT NULL UNIQUE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
      student_name_snapshot TEXT NOT NULL,
      student_code_snapshot TEXT NOT NULL,
      course_title_snapshot TEXT NOT NULL,
      issue_date TEXT NOT NULL,
      grade_remark TEXT NOT NULL DEFAULT 'Completed',
      status TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'revoked')),
      revoked_reason TEXT,
      issued_by TEXT NOT NULL,
      revoked_by TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admission_enquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      email TEXT,
      interested_course TEXT NOT NULL,
      preferred_branch TEXT NOT NULL DEFAULT '',
      preferred_batch TEXT NOT NULL DEFAULT '',
      qualification TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Contacted', 'Interested', 'Follow-up Required', 'Admitted', 'Not Interested')),
      assigned_to TEXT NOT NULL DEFAULT '',
      follow_up_notes TEXT NOT NULL DEFAULT '',
      is_duplicate INTEGER NOT NULL DEFAULT 0,
      converted_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admission_enquiry_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      enquiry_id INTEGER NOT NULL REFERENCES admission_enquiries(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS franchise_inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      applicant_name TEXT NOT NULL,
      organization_name TEXT NOT NULL DEFAULT '',
      mobile TEXT NOT NULL,
      email TEXT,
      city TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT '',
      experience TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Contacted', 'Under Review', 'Approved', 'Closed')),
      admin_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gallery_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Institute',
      caption TEXT NOT NULL DEFAULT '',
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      is_published INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS online_payment_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL DEFAULT 'razorpay',
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      fee_account_id INTEGER REFERENCES fee_accounts(id) ON DELETE SET NULL,
      order_id TEXT NOT NULL UNIQUE,
      payment_id TEXT,
      signature_verified INTEGER NOT NULL DEFAULT 0,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'failed', 'webhook_verified')),
      raw_payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_student_imports_created ON student_import_batches(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_retained_fin_code ON retained_financial_records(student_code, deleted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_batches_course ON batches(course_id, status);
    CREATE INDEX IF NOT EXISTS idx_attendance_course_date ON student_attendance(course_id, attendance_date);
    CREATE INDEX IF NOT EXISTS idx_attendance_student ON student_attendance(student_id, attendance_date DESC);
    CREATE INDEX IF NOT EXISTS idx_id_cards_student ON student_id_cards(student_id, status);
    CREATE INDEX IF NOT EXISTS idx_id_cards_token ON student_id_cards(verification_token);
    CREATE INDEX IF NOT EXISTS idx_certs_code ON certificates(certificate_code);
    CREATE INDEX IF NOT EXISTS idx_certs_student ON certificates(student_id, course_id);
    CREATE INDEX IF NOT EXISTS idx_enquiries_status ON admission_enquiries(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_enquiries_mobile ON admission_enquiries(mobile);
    CREATE INDEX IF NOT EXISTS idx_gallery_pub ON gallery_items(is_published, sort_order);
  `);

  const now = new Date().toISOString();
  const insertConfig = db.prepare('INSERT OR IGNORE INTO system_config (key, value, updated_at) VALUES (?, ?, ?)');
  insertConfig.run('upi_id', DEFAULT_UPI_ID, now);
  insertConfig.run('upi_payee_name', DEFAULT_UPI_PAYEE, now);
  insertConfig.run('max_upload_mb', '25', now);
  insertConfig.run('max_video_upload_mb', '50', now);
  insertConfig.run('content_revision', '1', now);
  insertConfig.run('student_id_prefix', 'BF', now);

  // Cleanly re-label legacy default UPI payee if never customized by user
  db.prepare(
    "UPDATE system_config SET value = ?, updated_at = ? WHERE key = 'upi_payee_name' AND value = 'BALIXA STUDIO'"
  ).run(DEFAULT_UPI_PAYEE, now);

  const defaultSiteConfig = JSON.stringify({
    institute_name: 'Bright Future Computer Training Centre',
    tagline: 'Practical Computer Education & Career-Oriented Training',
    contact_phone: '9992369151',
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
  });
  insertConfig.run('institute_site_config', defaultSiteConfig, now);

  dbInstance = db;
  return db;
  } catch (err) {
    try {
      db.close();
    } catch {
      // ignore close error
    }
    if (err instanceof DatabaseInitError) throw err;
    throw new DatabaseInitError('DB_MIGRATION_FAILED', 'Database schema verification failed.', err);
  }
}

export function getSystemConfig(db: Database.Database): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM system_config').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export function writeAuditLog(
  db: Database.Database,
  actorType: string,
  actorId: string,
  action: string,
  targetType: string,
  targetId: string,
  details: Record<string, unknown> = {}
): void {
  db.prepare(
    'INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(actorType, actorId, action, targetType, targetId, JSON.stringify(details), new Date().toISOString());
}
