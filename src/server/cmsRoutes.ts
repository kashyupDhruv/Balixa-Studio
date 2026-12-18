import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import type express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import type multer from 'multer';
import {
  computeVersionDiff,
  isAccountExpired,
  isContentVisibleToStudent,
  isExamWindowOpen,
  sanitizeFilename,
  sanitizeRichTextInput,
  scoreAssessmentSubmission,
  validateUploadSignature,
} from '../shared/rules';
import type { AssessmentQuestion, CmsEntityType, PublishStatus } from '../shared/types';
import { writeAuditLog } from './db';
import { safeJsonParse } from './learningRoutes';
import { resolvePrivateStoragePath } from './security';

export const cmsUpdateBus = new EventEmitter();
cmsUpdateBus.setMaxListeners(200);

export interface ContentUpdateEvent {
  revision: number;
  courseId: number | null;
  entityType: string;
  entityId: number | null;
  action: string;
  timestamp: string;
}

const ENTITY_CONFIG: Record<
  CmsEntityType,
  {
    table: string;
    hasIsPublished: boolean;
    hasCourseId: boolean;
    rollbackColumns: string[];
  }
> = {
  course: {
    table: 'courses',
    hasIsPublished: false,
    hasCourseId: false,
    rollbackColumns: [
      'title',
      'short_description',
      'full_description',
      'intro_markdown',
      'prerequisites_json',
      'learning_objectives_json',
      'syllabus_summary',
      'status',
      'publish_status',
      'scheduled_at',
    ],
  },
  module: {
    table: 'modules',
    hasIsPublished: true,
    hasCourseId: true,
    rollbackColumns: ['title', 'description', 'sort_order', 'is_published', 'publish_status', 'scheduled_at'],
  },
  lesson: {
    table: 'lessons',
    hasIsPublished: true,
    hasCourseId: true,
    rollbackColumns: [
      'title',
      'summary',
      'content_markdown',
      'video_url',
      'practical_exercise',
      'code_example',
      'code_language',
      'assignment_prompt',
      'quiz_json',
      'duration_minutes',
      'sort_order',
      'is_published',
      'publish_status',
      'scheduled_at',
      'requires_review',
    ],
  },
  note: {
    table: 'notes',
    hasIsPublished: true,
    hasCourseId: true,
    rollbackColumns: [
      'title',
      'description',
      'scope',
      'is_paid',
      'price_inr',
      'content_markdown',
      'notebook_json',
      'is_published',
      'publish_status',
      'scheduled_at',
    ],
  },
  roadmap_stage: {
    table: 'course_roadmap_stages',
    hasIsPublished: true,
    hasCourseId: true,
    rollbackColumns: [
      'stage_key',
      'title',
      'description',
      'sort_order',
      'estimated_hours',
      'topics_json',
      'required_skills_json',
      'practical_tasks_json',
      'milestone_checkpoints_json',
      'required_lesson_ids_json',
      'min_assessment_score',
      'linked_project_title',
      'next_action_label',
      'is_published',
      'publish_status',
      'scheduled_at',
    ],
  },
  assessment: {
    table: 'assessments',
    hasIsPublished: true,
    hasCourseId: true,
    rollbackColumns: [
      'title',
      'assessment_type',
      'description',
      'instructions',
      'questions_json',
      'passing_score',
      'max_attempts',
      'duration_minutes',
      'negative_marking_pct',
      'randomize_questions',
      'randomize_options',
      'available_from',
      'available_until',
      'results_published',
      'allow_practice_mode',
      'is_published',
      'publish_status',
      'scheduled_at',
    ],
  },
  exercise: {
    table: 'practice_exercises',
    hasIsPublished: true,
    hasCourseId: true,
    rollbackColumns: [
      'title',
      'difficulty',
      'sandbox_type',
      'instructions_markdown',
      'steps_json',
      'starter_code',
      'solution_code',
      'challenge_prompt',
      'is_published',
      'publish_status',
      'scheduled_at',
    ],
  },
  project_brief: {
    table: 'project_briefs',
    hasIsPublished: true,
    hasCourseId: true,
    rollbackColumns: [
      'title',
      'level',
      'objective',
      'skills_json',
      'tools_json',
      'milestones_json',
      'expected_output',
      'grading_criteria_json',
      'estimated_hours',
      'is_published',
      'publish_status',
      'scheduled_at',
    ],
  },
  resource: {
    table: 'course_resources',
    hasIsPublished: true,
    hasCourseId: true,
    rollbackColumns: [
      'title',
      'resource_type',
      'summary',
      'content_markdown',
      'external_url',
      'is_published',
      'publish_status',
      'scheduled_at',
    ],
  },
};

export function isValidEntityType(raw: unknown): raw is CmsEntityType {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(ENTITY_CONFIG, raw);
}

export function canAdminPublish(role: string | undefined): boolean {
  const clean = String(role || 'super_admin').toLowerCase();
  return clean === 'super_admin' || clean === 'publisher' || clean === 'admin';
}

export function requirePublishPermission(req: Request, res: Response): boolean {
  if (!canAdminPublish(req.adminRow?.role)) {
    res.status(403).json({
      error: 'Publishing, scheduling, archiving, and rollback require Publisher or Super Admin privileges.',
    });
    return false;
  }
  return true;
}

export function bumpContentRevision(
  db: Database.Database,
  payload: { courseId?: number | null; entityType: string; entityId?: number | null; action: string }
): number {
  const now = new Date().toISOString();
  const row = db.prepare("SELECT value FROM system_config WHERE key = 'content_revision'").get() as
    | { value: string }
    | undefined;
  const nextRevision = (Number(row?.value) || 1) + 1;
  db.prepare(
    `INSERT INTO system_config (key, value, updated_at) VALUES ('content_revision', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(String(nextRevision), now);

  const event: ContentUpdateEvent = {
    revision: nextRevision,
    courseId: payload.courseId ?? null,
    entityType: payload.entityType,
    entityId: payload.entityId ?? null,
    action: payload.action,
    timestamp: now,
  };
  cmsUpdateBus.emit('content_updated', event);
  return nextRevision;
}

export function recordContentVersion(
  db: Database.Database,
  params: {
    entityType: CmsEntityType;
    entityId: number;
    actorEmail: string;
    changeSummary: string;
    markPublished?: boolean;
  }
): number | null {
  const cfg = ENTITY_CONFIG[params.entityType];
  if (!cfg) return null;
  const row = db.prepare(`SELECT * FROM ${cfg.table} WHERE id = ?`).get(params.entityId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const now = new Date().toISOString();
  const courseId = cfg.hasCourseId ? Number(row.course_id || 0) : Number(row.id || 0);
  const versionNumber = Math.max(1, Number(row.version || 1));
  const publishStatus = String(
    row.publish_status || (cfg.hasIsPublished && Number(row.is_published) === 0 ? 'draft' : 'published')
  );
  const title = String(row.title || row.term || `${params.entityType} #${params.entityId}`);

  const ins = db
    .prepare(
      `INSERT INTO content_versions (
         entity_type, entity_id, course_id, version_number, publish_status,
         title, snapshot_json, change_summary, created_by, published_by, published_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.entityType,
      params.entityId,
      courseId,
      versionNumber,
      publishStatus,
      title,
      JSON.stringify(row),
      params.changeSummary.slice(0, 280),
      params.actorEmail,
      params.markPublished ? params.actorEmail : (row.published_by as string | null) || null,
      params.markPublished ? now : (row.published_at as string | null) || null,
      now
    );
  return Number(ins.lastInsertRowid);
}

export function logContentOperation(
  db: Database.Database,
  params: {
    operation: string;
    status: 'success' | 'failed';
    entityType?: string;
    entityId?: number | null;
    actorEmail?: string;
    message: string;
  }
): void {
  db.prepare(
    `INSERT INTO content_operation_logs (operation, status, entity_type, entity_id, actor_email, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.operation.slice(0, 80),
    params.status,
    params.entityType || null,
    params.entityId ?? null,
    params.actorEmail || null,
    params.message.slice(0, 500),
    new Date().toISOString()
  );
}

export function resolveEligibleStudentIds(
  db: Database.Database,
  params: {
    audienceType: 'all' | 'course' | 'module' | 'students';
    courseId?: number | null;
    moduleId?: number | null;
    targetStudentIds?: number[];
  }
): number[] {
  const now = new Date();
  let rows: Array<{ id: number; status: string; valid_from: string; valid_until: string }> = [];

  if (params.audienceType === 'all') {
    rows = db.prepare("SELECT id, status, valid_from, valid_until FROM students WHERE status = 'active'").all() as typeof rows;
  } else if (params.audienceType === 'course' && params.courseId) {
    rows = db
      .prepare(
        `SELECT s.id, s.status, s.valid_from, s.valid_until
         FROM students s
         JOIN enrollments e ON e.student_id = s.id AND e.course_id = ?
         WHERE s.status = 'active'`
      )
      .all(params.courseId) as typeof rows;
  } else if (params.audienceType === 'module' && params.moduleId) {
    const mod = db.prepare('SELECT course_id FROM modules WHERE id = ?').get(params.moduleId) as
      | { course_id: number }
      | undefined;
    if (mod) {
      rows = db
        .prepare(
          `SELECT s.id, s.status, s.valid_from, s.valid_until
           FROM students s
           JOIN enrollments e ON e.student_id = s.id AND e.course_id = ?
           WHERE s.status = 'active'`
        )
        .all(mod.course_id) as typeof rows;
    }
  } else if (params.audienceType === 'students' && Array.isArray(params.targetStudentIds) && params.targetStudentIds.length > 0) {
    const cleanIds = Array.from(new Set(params.targetStudentIds.map(Number).filter(Number.isInteger)));
    if (cleanIds.length > 0) {
      const placeholders = cleanIds.map(() => '?').join(',');
      if (params.courseId) {
        rows = db
          .prepare(
            `SELECT s.id, s.status, s.valid_from, s.valid_until
             FROM students s
             JOIN enrollments e ON e.student_id = s.id AND e.course_id = ?
             WHERE s.status = 'active' AND s.id IN (${placeholders})`
          )
          .all(params.courseId, ...cleanIds) as typeof rows;
      } else {
        rows = db
          .prepare(`SELECT id, status, valid_from, valid_until FROM students WHERE status = 'active' AND id IN (${placeholders})`)
          .all(...cleanIds) as typeof rows;
      }
    }
  }

  return rows.filter((s) => !isAccountExpired(s.valid_from, s.valid_until, now).expired).map((s) => s.id);
}

export function dispatchTargetedNotifications(
  db: Database.Database,
  params: {
    audienceType: 'all' | 'course' | 'module' | 'students';
    courseId?: number | null;
    moduleId?: number | null;
    targetStudentIds?: number[];
    title: string;
    message: string;
    badgeLabel: 'ANNOUNCEMENT' | 'EXAM' | 'NEW' | 'UPDATED' | 'RESULT';
    linkView?: string | null;
    linkEntityId?: number | null;
    createdBy: string;
  }
): number {
  const recipientIds = resolveEligibleStudentIds(db, params);
  if (recipientIds.length === 0) return 0;

  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO notifications (
       recipient_type, recipient_id, title, message, badge_label, audience_type,
       course_id, module_id, link_view, link_entity_id, is_read, created_by, created_at
     ) VALUES ('student', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  );
  for (const sid of recipientIds) {
    stmt.run(
      sid,
      params.title.slice(0, 140),
      params.message.slice(0, 1000),
      params.badgeLabel,
      params.audienceType,
      params.courseId ?? null,
      params.moduleId ?? null,
      params.linkView ?? 'courses',
      params.linkEntityId ?? params.courseId ?? null,
      params.createdBy,
      now
    );
  }
  return recipientIds.length;
}

function shuffleWithSeed<T>(arr: T[]): Array<{ item: T; originalIndex: number }> {
  const indexed = arr.map((item, idx) => ({ item, originalIndex: idx }));
  for (let i = indexed.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = indexed[i];
    indexed[i] = indexed[j];
    indexed[j] = tmp;
  }
  return indexed;
}

export function registerCentralCmsRoutes(
  router: express.Router,
  db: Database.Database,
  upload: multer.Multer,
  requireStudent: RequestHandler,
  requireAdmin: RequestHandler,
  checkEnrollment: (studentId: number, courseId: number) => boolean
): void {
  // ==================== CENTRAL ADMIN CMS COMMAND DASHBOARD ====================

  router.get('/admin/cms/dashboard', requireAdmin, (_req: Request, res: Response) => {
    const courses = db
      .prepare('SELECT id, title, status, is_core_catalogue FROM courses ORDER BY sort_order ASC, id ASC')
      .all() as Array<{ id: number; title: string; status: string; is_core_catalogue: number }>;

    const counts = {
      totalCourses: courses.length,
      activeCourses: courses.filter((c) => c.status === 'active').length,
      totalModules: (db.prepare('SELECT COUNT(*) as cnt FROM modules').get() as { cnt: number }).cnt,
      totalLessons: (db.prepare('SELECT COUNT(*) as cnt FROM lessons').get() as { cnt: number }).cnt,
      publishedLessons: (db.prepare("SELECT COUNT(*) as cnt FROM lessons WHERE COALESCE(publish_status, 'published') = 'published' AND is_published = 1").get() as { cnt: number }).cnt,
      draftItems: (
        (db.prepare("SELECT COUNT(*) as cnt FROM lessons WHERE publish_status = 'draft' OR is_published = 0").get() as { cnt: number }).cnt +
        (db.prepare("SELECT COUNT(*) as cnt FROM notes WHERE publish_status = 'draft' OR is_published = 0").get() as { cnt: number }).cnt +
        (db.prepare("SELECT COUNT(*) as cnt FROM assessments WHERE publish_status = 'draft' OR is_published = 0").get() as { cnt: number }).cnt +
        (db.prepare("SELECT COUNT(*) as cnt FROM modules WHERE publish_status = 'draft' OR is_published = 0").get() as { cnt: number }).cnt
      ),
      scheduledItems: (
        (db.prepare("SELECT COUNT(*) as cnt FROM lessons WHERE publish_status = 'scheduled'").get() as { cnt: number }).cnt +
        (db.prepare("SELECT COUNT(*) as cnt FROM notes WHERE publish_status = 'scheduled'").get() as { cnt: number }).cnt +
        (db.prepare("SELECT COUNT(*) as cnt FROM assessments WHERE publish_status = 'scheduled'").get() as { cnt: number }).cnt +
        (db.prepare("SELECT COUNT(*) as cnt FROM course_roadmap_stages WHERE publish_status = 'scheduled'").get() as { cnt: number }).cnt
      ),
      archivedItems: (
        (db.prepare("SELECT COUNT(*) as cnt FROM lessons WHERE publish_status = 'archived'").get() as { cnt: number }).cnt +
        (db.prepare("SELECT COUNT(*) as cnt FROM notes WHERE publish_status = 'archived'").get() as { cnt: number }).cnt +
        (db.prepare("SELECT COUNT(*) as cnt FROM assessments WHERE publish_status = 'archived'").get() as { cnt: number }).cnt
      ),
      pendingExamResults: (
        db.prepare('SELECT COUNT(*) as cnt FROM assessments WHERE COALESCE(results_published, 1) = 0').get() as { cnt: number }
      ).cnt,
      failedOperations: (
        db.prepare("SELECT COUNT(*) as cnt FROM content_operation_logs WHERE status = 'failed'").get() as { cnt: number }
      ).cnt,
    };

    const courseCompleteness = courses.map((c) => {
      const modules = (db.prepare('SELECT COUNT(*) as cnt FROM modules WHERE course_id = ? AND is_published = 1').get(c.id) as { cnt: number }).cnt;
      const lessons = (db.prepare('SELECT COUNT(*) as cnt FROM lessons WHERE course_id = ? AND is_published = 1').get(c.id) as { cnt: number }).cnt;
      const notes = (db.prepare('SELECT COUNT(*) as cnt FROM notes WHERE course_id = ? AND COALESCE(is_published, 1) = 1').get(c.id) as { cnt: number }).cnt;
      const roadmapStages = (db.prepare('SELECT COUNT(*) as cnt FROM course_roadmap_stages WHERE course_id = ? AND is_published = 1').get(c.id) as { cnt: number }).cnt;
      const assessments = (db.prepare('SELECT COUNT(*) as cnt FROM assessments WHERE course_id = ? AND is_published = 1').get(c.id) as { cnt: number }).cnt;
      const exercises = (db.prepare('SELECT COUNT(*) as cnt FROM practice_exercises WHERE course_id = ? AND is_published = 1').get(c.id) as { cnt: number }).cnt;
      const projectBriefs = (db.prepare('SELECT COUNT(*) as cnt FROM project_briefs WHERE course_id = ? AND is_published = 1').get(c.id) as { cnt: number }).cnt;
      const scoreParts = [modules > 0, lessons >= 3, notes > 0, roadmapStages > 0, assessments > 0, exercises > 0, projectBriefs > 0];
      const completenessPct = Math.round((scoreParts.filter(Boolean).length / scoreParts.length) * 100);
      return {
        id: c.id,
        title: c.title,
        status: c.status,
        modules,
        lessons,
        notes,
        roadmapStages,
        assessments,
        exercises,
        projectBriefs,
        completenessPct,
      };
    });

    const recentVersions = db
      .prepare(
        `SELECT cv.id, cv.entity_type, cv.entity_id, cv.course_id, cv.version_number, cv.publish_status,
                cv.title, cv.change_summary, cv.created_by, cv.published_by, cv.published_at, cv.created_at,
                c.title as course_title
         FROM content_versions cv
         LEFT JOIN courses c ON c.id = cv.course_id
         ORDER BY cv.created_at DESC, cv.id DESC
         LIMIT 25`
      )
      .all();

    const scheduledQueue = [
      ...(db.prepare("SELECT 'lesson' as entity_type, id, course_id, title, scheduled_at, publish_status FROM lessons WHERE publish_status = 'scheduled'").all() as Array<Record<string, unknown>>),
      ...(db.prepare("SELECT 'note' as entity_type, id, course_id, title, scheduled_at, publish_status FROM notes WHERE publish_status = 'scheduled'").all() as Array<Record<string, unknown>>),
      ...(db.prepare("SELECT 'assessment' as entity_type, id, course_id, title, scheduled_at, publish_status FROM assessments WHERE publish_status = 'scheduled'").all() as Array<Record<string, unknown>>),
      ...(db.prepare("SELECT 'roadmap_stage' as entity_type, id, course_id, title, scheduled_at, publish_status FROM course_roadmap_stages WHERE publish_status = 'scheduled'").all() as Array<Record<string, unknown>>),
    ].sort((a, b) => String(a.scheduled_at || '').localeCompare(String(b.scheduled_at || '')));

    const operationLogs = db
      .prepare('SELECT * FROM content_operation_logs ORDER BY created_at DESC, id DESC LIMIT 20')
      .all();

    const revRow = db.prepare("SELECT value FROM system_config WHERE key = 'content_revision'").get() as { value: string } | undefined;

    res.json({
      contentRevision: Number(revRow?.value || 1),
      counts,
      courseCompleteness,
      recentVersions,
      scheduledQueue,
      operationLogs,
    });
  });

  // ==================== REORDERING ====================

  router.post('/admin/cms/reorder', requireAdmin, (req: Request, res: Response) => {
    const { entityType, courseId, moduleId, orderedIds } = req.body ?? {};
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      res.status(400).json({ error: 'orderedIds array is required.' });
      return;
    }
    const cleanIds = orderedIds.map(Number).filter(Number.isInteger);
    if (cleanIds.length === 0) {
      res.status(400).json({ error: 'Invalid orderedIds provided.' });
      return;
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      if (entityType === 'module') {
        const stmt = db.prepare('UPDATE modules SET sort_order = ?, updated_at = ?, updated_by = ? WHERE id = ? AND course_id = ?');
        cleanIds.forEach((id, idx) => stmt.run(idx + 1, now, req.adminRow!.email, id, Number(courseId)));
      } else if (entityType === 'lesson') {
        const stmt = db.prepare('UPDATE lessons SET sort_order = ?, updated_at = ?, updated_by = ? WHERE id = ? AND module_id = ?');
        cleanIds.forEach((id, idx) => stmt.run(idx + 1, now, req.adminRow!.email, id, Number(moduleId)));
      } else if (entityType === 'roadmap_stage') {
        const stmt = db.prepare('UPDATE course_roadmap_stages SET sort_order = ?, updated_at = ?, updated_by = ? WHERE id = ? AND course_id = ?');
        cleanIds.forEach((id, idx) => stmt.run(idx + 1, now, req.adminRow!.email, id, Number(courseId)));
      } else {
        throw new Error('Unsupported reorder entityType');
      }
      bumpContentRevision(db, {
        courseId: courseId ? Number(courseId) : null,
        entityType: String(entityType),
        action: 'reordered',
      });
    });

    try {
      tx();
      writeAuditLog(db, 'admin', req.adminRow!.email, 'CMS_REORDERED', String(entityType), String(courseId || moduleId || ''), {
        orderedIds: cleanIds,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Reorder failed.' });
    }
  });

  // ==================== LIFECYCLE CONTROL (PUBLISH / UNPUBLISH / SCHEDULE / ARCHIVE / RESTORE) ====================

  router.post('/admin/cms/lifecycle', requireAdmin, (req: Request, res: Response) => {
    if (!requirePublishPermission(req, res)) return;

    const { entityType, entityId, action, scheduledAt, notifyStudents, notificationMessage, requiresReview } = req.body ?? {};
    if (!isValidEntityType(entityType)) {
      res.status(400).json({ error: 'Invalid content entity type.' });
      return;
    }
    const id = Number(entityId);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid entity ID.' });
      return;
    }

    const cfg = ENTITY_CONFIG[entityType];
    const existing = db.prepare(`SELECT * FROM ${cfg.table} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: `${entityType} not found.` });
      return;
    }

    const validActions = new Set(['publish', 'unpublish', 'schedule', 'archive', 'restore']);
    if (!validActions.has(String(action))) {
      res.status(400).json({ error: 'Invalid lifecycle action.' });
      return;
    }

    let nextPublishStatus: PublishStatus = 'published';
    let nextIsPublished = 1;
    let nextScheduledAt: string | null = null;
    const now = new Date().toISOString();

    if (action === 'unpublish') {
      nextPublishStatus = 'draft';
      nextIsPublished = 0;
    } else if (action === 'archive') {
      nextPublishStatus = 'archived';
      nextIsPublished = 0;
    } else if (action === 'schedule') {
      const cleanDate = scheduledAt ? new Date(String(scheduledAt)) : null;
      if (!cleanDate || Number.isNaN(cleanDate.getTime())) {
        res.status(400).json({ error: 'Provide a valid ISO scheduled publish timestamp.' });
        return;
      }
      nextPublishStatus = 'scheduled';
      nextIsPublished = 1;
      nextScheduledAt = cleanDate.toISOString();
    } else if (action === 'publish' || action === 'restore') {
      nextPublishStatus = 'published';
      nextIsPublished = 1;
    }

    const courseId = cfg.hasCourseId ? Number(existing.course_id || 0) : Number(existing.id);

    const tx = db.transaction(() => {
      if (entityType === 'course') {
        const courseStatus = nextPublishStatus === 'published' ? 'active' : nextPublishStatus === 'archived' ? 'archived' : 'draft';
        db.prepare(
          `UPDATE courses SET status = ?, publish_status = ?, scheduled_at = ?, version = version + 1,
             published_at = COALESCE(?, published_at), published_by = COALESCE(?, published_by),
             updated_by = ?, updated_at = ?, archived_at = ?
           WHERE id = ?`
        ).run(
          courseStatus,
          nextPublishStatus,
          nextScheduledAt,
          action === 'publish' ? now : null,
          action === 'publish' ? req.adminRow!.email : null,
          req.adminRow!.email,
          now,
          action === 'archive' ? now : null,
          id
        );
      } else if (entityType === 'lesson') {
        const reviewFlag = requiresReview !== undefined ? (requiresReview ? 1 : 0) : Number(existing.requires_review || 0);
        db.prepare(
          `UPDATE lessons SET is_published = ?, publish_status = ?, scheduled_at = ?, requires_review = ?,
             version = version + 1, published_at = COALESCE(?, published_at), published_by = COALESCE(?, published_by),
             updated_by = ?, updated_at = ?, archived_at = ?
           WHERE id = ?`
        ).run(
          nextIsPublished,
          nextPublishStatus,
          nextScheduledAt,
          reviewFlag,
          action === 'publish' ? now : null,
          action === 'publish' ? req.adminRow!.email : null,
          req.adminRow!.email,
          now,
          action === 'archive' ? now : null,
          id
        );
      } else {
        db.prepare(
          `UPDATE ${cfg.table} SET is_published = ?, publish_status = ?, scheduled_at = ?,
             version = version + 1, published_at = COALESCE(?, published_at), published_by = COALESCE(?, published_by),
             updated_by = ?, updated_at = ?, archived_at = ?
           WHERE id = ?`
        ).run(
          nextIsPublished,
          nextPublishStatus,
          nextScheduledAt,
          action === 'publish' ? now : null,
          action === 'publish' ? req.adminRow!.email : null,
          req.adminRow!.email,
          now,
          action === 'archive' ? now : null,
          id
        );
      }

      recordContentVersion(db, {
        entityType,
        entityId: id,
        actorEmail: req.adminRow!.email,
        changeSummary: `${action.toUpperCase()} (${nextPublishStatus})${nextScheduledAt ? ` @ ${nextScheduledAt.slice(0, 16)}` : ''}`,
        markPublished: action === 'publish' || action === 'restore',
      });

      if (notifyStudents && (action === 'publish' || action === 'restore')) {
        const itemTitle = String(existing.title || entityType);
        dispatchTargetedNotifications(db, {
          audienceType: 'course',
          courseId,
          title: `Updated ${entityType.replace('_', ' ')}: ${itemTitle}`,
          message: notificationMessage ? String(notificationMessage).trim() : `${itemTitle} has been published in your course.`,
          badgeLabel: Number(existing.version || 1) > 1 ? 'UPDATED' : 'NEW',
          linkView: entityType === 'note' ? 'notes' : 'courses',
          linkEntityId: courseId,
          createdBy: req.adminRow!.email,
        });
      }

      bumpContentRevision(db, { courseId, entityType, entityId: id, action: String(action) });
      logContentOperation(db, {
        operation: `LIFECYCLE_${String(action).toUpperCase()}`,
        status: 'success',
        entityType,
        entityId: id,
        actorEmail: req.adminRow!.email,
        message: `${entityType} #${id} moved to ${nextPublishStatus}`,
      });
    });

    tx();
    res.json({ ok: true, publish_status: nextPublishStatus, scheduled_at: nextScheduledAt });
  });

  // ==================== VERSION HISTORY, DIFF & ROLLBACK ====================

  router.get('/admin/cms/versions/:entityType/:entityId', requireAdmin, (req: Request, res: Response) => {
    const entityType = req.params.entityType;
    const entityId = Number(req.params.entityId);
    if (!isValidEntityType(entityType) || !Number.isInteger(entityId)) {
      res.status(400).json({ error: 'Invalid version target.' });
      return;
    }

    const rows = db
      .prepare(
        `SELECT * FROM content_versions WHERE entity_type = ? AND entity_id = ?
         ORDER BY version_number DESC, id DESC LIMIT 30`
      )
      .all(entityType, entityId) as Array<Record<string, unknown>>;

    const versions = rows.map((row, idx) => {
      const snap = safeJsonParse<Record<string, unknown>>(row.snapshot_json, {});
      const prevRow = rows[idx + 1];
      const prevSnap = prevRow ? safeJsonParse<Record<string, unknown>>(prevRow.snapshot_json, {}) : null;
      return {
        id: Number(row.id),
        entity_type: row.entity_type,
        entity_id: Number(row.entity_id),
        course_id: Number(row.course_id),
        version_number: Number(row.version_number),
        publish_status: row.publish_status,
        title: row.title,
        snapshot: snap,
        diffs_from_previous: prevSnap ? computeVersionDiff(prevSnap, snap) : [],
        change_summary: row.change_summary,
        created_by: row.created_by,
        published_by: row.published_by,
        published_at: row.published_at,
        created_at: row.created_at,
      };
    });

    res.json({ versions });
  });

  router.post('/admin/cms/versions/:versionId/rollback', requireAdmin, (req: Request, res: Response) => {
    if (!requirePublishPermission(req, res)) return;
    const versionId = Number(req.params.versionId);
    const versionRow = db.prepare('SELECT * FROM content_versions WHERE id = ?').get(versionId) as
      | Record<string, unknown>
      | undefined;
    if (!versionRow || !isValidEntityType(versionRow.entity_type)) {
      res.status(404).json({ error: 'Version snapshot not found.' });
      return;
    }

    const entityType = versionRow.entity_type;
    const entityId = Number(versionRow.entity_id);
    const cfg = ENTITY_CONFIG[entityType];
    const current = db.prepare(`SELECT * FROM ${cfg.table} WHERE id = ?`).get(entityId) as
      | Record<string, unknown>
      | undefined;
    if (!current) {
      res.status(404).json({ error: 'Target content record no longer exists.' });
      return;
    }

    const snap = safeJsonParse<Record<string, unknown>>(versionRow.snapshot_json, {});
    const now = new Date().toISOString();
    const courseId = cfg.hasCourseId ? Number(current.course_id || 0) : Number(current.id);

    const tx = db.transaction(() => {
      const setClauses = cfg.rollbackColumns
        .filter((col) => Object.prototype.hasOwnProperty.call(snap, col))
        .map((col) => `${col} = ?`);
      const values = cfg.rollbackColumns
        .filter((col) => Object.prototype.hasOwnProperty.call(snap, col))
        .map((col) => snap[col]);

      setClauses.push('version = version + 1', 'updated_at = ?', 'updated_by = ?');
      values.push(now, req.adminRow!.email, entityId);

      db.prepare(`UPDATE ${cfg.table} SET ${setClauses.join(', ')} WHERE id = ?`).run(...values);

      recordContentVersion(db, {
        entityType,
        entityId,
        actorEmail: req.adminRow!.email,
        changeSummary: `Rolled back to v${Number(versionRow.version_number)}`,
        markPublished: true,
      });

      bumpContentRevision(db, { courseId, entityType, entityId, action: 'rollback' });
      writeAuditLog(db, 'admin', req.adminRow!.email, 'CONTENT_ROLLBACK', entityType, String(entityId), {
        restoredVersion: Number(versionRow.version_number),
      });
    });

    tx();
    res.json({ ok: true, restoredVersion: Number(versionRow.version_number) });
  });

  // ==================== LESSON ATTACHMENTS ====================

  router.post(
    '/admin/lessons/:lessonId/attachments',
    requireAdmin,
    upload.single('file'),
    (req: Request, res: Response) => {
      const lessonId = Number(req.params.lessonId);
      const lesson = db.prepare('SELECT id, course_id, title FROM lessons WHERE id = ?').get(lessonId) as
        | { id: number; course_id: number; title: string }
        | undefined;
      if (!lesson) {
        res.status(404).json({ error: 'Lesson not found.' });
        return;
      }
      if (!req.file) {
        logContentOperation(db, {
          operation: 'LESSON_ATTACHMENT_UPLOAD',
          status: 'failed',
          entityType: 'lesson',
          entityId: lessonId,
          actorEmail: req.adminRow!.email,
          message: 'No file provided in lesson attachment upload.',
        });
        res.status(400).json({ error: 'Please select a file (PDF, JPG, PNG, WEBP, MP4, WEBM, or ZIP).' });
        return;
      }

      const validation = validateUploadSignature(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        'project_file'
      );
      if (!validation.valid) {
        logContentOperation(db, {
          operation: 'LESSON_ATTACHMENT_UPLOAD',
          status: 'failed',
          entityType: 'lesson',
          entityId: lessonId,
          actorEmail: req.adminRow!.email,
          message: validation.reason || 'Invalid attachment format.',
        });
        res.status(400).json({ error: validation.reason || 'Unsupported attachment format.' });
        return;
      }

      const safeName = sanitizeFilename(req.file.originalname);
      const storedName = `lesson_${lessonId}_${Date.now()}_${crypto.randomUUID()}_${safeName}`;
      const fullPath = resolvePrivateStoragePath('lesson_attachments', storedName);
      fs.writeFileSync(fullPath, req.file.buffer);

      const attachmentKind =
        validation.detectedKind === 'document'
          ? 'pdf'
          : validation.detectedKind === 'screenshot'
            ? 'image'
            : validation.detectedKind === 'video'
              ? 'video'
              : 'document';
      const now = new Date().toISOString();

      const ins = db
        .prepare(
          `INSERT INTO lesson_attachments (
             lesson_id, course_id, file_name, storage_path, mime_type, file_size, attachment_kind, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(lessonId, lesson.course_id, safeName, storedName, req.file.mimetype, req.file.size, attachmentKind, now);

      db.prepare('UPDATE lessons SET version = version + 1, updated_at = ?, updated_by = ? WHERE id = ?').run(
        now,
        req.adminRow!.email,
        lessonId
      );
      bumpContentRevision(db, { courseId: lesson.course_id, entityType: 'lesson', entityId: lessonId, action: 'attachment_added' });
      logContentOperation(db, {
        operation: 'LESSON_ATTACHMENT_UPLOAD',
        status: 'success',
        entityType: 'lesson',
        entityId: lessonId,
        actorEmail: req.adminRow!.email,
        message: `Uploaded ${safeName} (${attachmentKind})`,
      });

      res.json({
        ok: true,
        attachment: {
          id: Number(ins.lastInsertRowid),
          lesson_id: lessonId,
          course_id: lesson.course_id,
          file_name: safeName,
          mime_type: req.file.mimetype,
          file_size: req.file.size,
          attachment_kind: attachmentKind,
          created_at: now,
        },
      });
    }
  );

  router.delete('/admin/lesson-attachments/:attachmentId', requireAdmin, (req: Request, res: Response) => {
    const attachmentId = Number(req.params.attachmentId);
    const row = db
      .prepare('SELECT id, lesson_id, course_id, storage_path FROM lesson_attachments WHERE id = ?')
      .get(attachmentId) as { id: number; lesson_id: number; course_id: number; storage_path: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    try {
      const fullPath = resolvePrivateStoragePath('lesson_attachments', row.storage_path);
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // ignore missing file
    }
    db.prepare('DELETE FROM lesson_attachments WHERE id = ?').run(attachmentId);
    bumpContentRevision(db, { courseId: row.course_id, entityType: 'lesson', entityId: row.lesson_id, action: 'attachment_deleted' });
    res.json({ ok: true });
  });

  router.get('/student/lessons/:lessonId/attachments/:attachmentId', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const lessonId = Number(req.params.lessonId);
    const attachmentId = Number(req.params.attachmentId);

    const row = db
      .prepare(
        `SELECT la.*, l.is_published, l.publish_status, l.scheduled_at,
                m.is_published as mod_is_published, m.publish_status as mod_publish_status, m.scheduled_at as mod_scheduled_at
         FROM lesson_attachments la
         JOIN lessons l ON l.id = la.lesson_id
         JOIN modules m ON m.id = l.module_id
         WHERE la.id = ? AND la.lesson_id = ?`
      )
      .get(attachmentId, lessonId) as Record<string, unknown> | undefined;

    if (!row || !checkEnrollment(studentId, Number(row.course_id))) {
      res.status(403).json({ error: 'Lesson attachment unavailable or course not assigned.' });
      return;
    }

    const now = new Date();
    const visible =
      isContentVisibleToStudent(
        {
          is_published: Number(row.is_published),
          publish_status: row.publish_status as PublishStatus,
          scheduled_at: row.scheduled_at as string | null,
        },
        now
      ) &&
      isContentVisibleToStudent(
        {
          is_published: Number(row.mod_is_published),
          publish_status: row.mod_publish_status as PublishStatus,
          scheduled_at: row.mod_scheduled_at as string | null,
        },
        now
      );

    if (!visible) {
      res.status(403).json({ error: 'This lesson content is not currently published.' });
      return;
    }

    try {
      const fullPath = resolvePrivateStoragePath('lesson_attachments', String(row.storage_path));
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Attachment file missing on server.' });
        return;
      }
      const disposition = req.query.download === '1' ? 'attachment' : 'inline';
      res.setHeader('Content-Type', String(row.mime_type || 'application/octet-stream'));
      res.setHeader('Content-Disposition', `${disposition}; filename="${sanitizeFilename(String(row.file_name))}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      fs.createReadStream(fullPath).pipe(res);
    } catch {
      res.status(403).json({ error: 'Access denied.' });
    }
  });

  // ==================== EXAM RESULT PUBLICATION & ANNOUNCEMENTS ====================

  router.post('/admin/assessments/:assessmentId/publish-results', requireAdmin, (req: Request, res: Response) => {
    if (!requirePublishPermission(req, res)) return;
    const assessmentId = Number(req.params.assessmentId);
    const assessment = db.prepare('SELECT id, course_id, title FROM assessments WHERE id = ?').get(assessmentId) as
      | { id: number; course_id: number; title: string }
      | undefined;
    if (!assessment) {
      res.status(404).json({ error: 'Assessment not found.' });
      return;
    }
    const published = req.body?.published !== false ? 1 : 0;
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare('UPDATE assessments SET results_published = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(
        published,
        now,
        req.adminRow!.email,
        assessmentId
      );
      db.prepare('UPDATE assessment_attempts SET results_published = ? WHERE assessment_id = ?').run(published, assessmentId);

      if (published === 1) {
        const attemptedStudents = db
          .prepare("SELECT DISTINCT student_id FROM assessment_attempts WHERE assessment_id = ? AND mode = 'graded'")
          .all(assessmentId) as Array<{ student_id: number }>;
        if (attemptedStudents.length > 0) {
          dispatchTargetedNotifications(db, {
            audienceType: 'students',
            courseId: assessment.course_id,
            targetStudentIds: attemptedStudents.map((s) => s.student_id),
            title: `Results Published: ${assessment.title}`,
            message: `Your graded exam results and feedback for "${assessment.title}" are now available.`,
            badgeLabel: 'RESULT',
            linkView: 'courses',
            linkEntityId: assessment.course_id,
            createdBy: req.adminRow!.email,
          });
        }
      }
      bumpContentRevision(db, {
        courseId: assessment.course_id,
        entityType: 'assessment',
        entityId: assessmentId,
        action: published ? 'results_published' : 'results_hidden',
      });
    });

    tx();
    res.json({ ok: true, results_published: Boolean(published) });
  });

  router.get('/admin/announcements', requireAdmin, (_req: Request, res: Response) => {
    const rows = db
      .prepare(
        `SELECT a.*, c.title as course_title, m.title as module_title
         FROM announcements a
         LEFT JOIN courses c ON c.id = a.course_id
         LEFT JOIN modules m ON m.id = a.module_id
         ORDER BY a.created_at DESC, a.id DESC LIMIT 50`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      announcements: rows.map((r) => ({
        ...r,
        target_student_ids: safeJsonParse<number[]>(r.target_student_ids_json, []),
      })),
    });
  });

  router.post('/admin/announcements', requireAdmin, (req: Request, res: Response) => {
    const { title, message, badgeLabel, audienceType, courseId, moduleId, targetStudentIds } = req.body ?? {};
    const cleanTitle = sanitizeRichTextInput(String(title || '').trim()).slice(0, 140);
    const cleanMsg = sanitizeRichTextInput(String(message || '').trim()).slice(0, 1200);
    if (cleanTitle.length < 3 || cleanMsg.length < 3) {
      res.status(400).json({ error: 'Announcement title and message are required.' });
      return;
    }

    const validAudiences = new Set(['all', 'course', 'module', 'students']);
    const audience = (validAudiences.has(String(audienceType)) ? String(audienceType) : 'all') as
      | 'all'
      | 'course'
      | 'module'
      | 'students';

    const validBadges = new Set(['ANNOUNCEMENT', 'EXAM', 'NEW', 'UPDATED', 'RESULT']);
    const badge = (validBadges.has(String(badgeLabel)) ? String(badgeLabel) : 'ANNOUNCEMENT') as
      | 'ANNOUNCEMENT'
      | 'EXAM'
      | 'NEW'
      | 'UPDATED'
      | 'RESULT';

    const cId = courseId ? Number(courseId) : null;
    const mId = moduleId ? Number(moduleId) : null;
    const studentIds = Array.isArray(targetStudentIds)
      ? targetStudentIds.map(Number).filter(Number.isInteger)
      : [];

    const now = new Date().toISOString();
    let deliveredCount = 0;

    const tx = db.transaction(() => {
      const ins = db
        .prepare(
          `INSERT INTO announcements (
             title, message, badge_label, audience_type, course_id, module_id,
             target_student_ids_json, status, created_by, published_by, published_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?, ?)`
        )
        .run(
          cleanTitle,
          cleanMsg,
          badge,
          audience,
          cId,
          mId,
          JSON.stringify(studentIds),
          req.adminRow!.email,
          req.adminRow!.email,
          now,
          now
        );

      deliveredCount = dispatchTargetedNotifications(db, {
        audienceType: audience,
        courseId: cId,
        moduleId: mId,
        targetStudentIds: studentIds,
        title: cleanTitle,
        message: cleanMsg,
        badgeLabel: badge,
        linkView: cId ? 'courses' : 'notifications',
        linkEntityId: cId,
        createdBy: req.adminRow!.email,
      });

      bumpContentRevision(db, {
        courseId: cId,
        entityType: 'announcement',
        entityId: Number(ins.lastInsertRowid),
        action: 'announcement_published',
      });
      writeAuditLog(db, 'admin', req.adminRow!.email, 'ANNOUNCEMENT_PUBLISHED', 'announcement', String(ins.lastInsertRowid), {
        audience,
        deliveredCount,
      });
      return Number(ins.lastInsertRowid);
    });

    const id = tx();
    res.json({ ok: true, id, deliveredCount });
  });

  router.delete('/admin/announcements/:id', requireAdmin, (req: Request, res: Response) => {
    db.prepare('DELETE FROM announcements WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // ==================== IMMUTABLE EXAM SESSIONS & SCORING ====================

  router.post('/student/assessments/:assessmentId/start', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const assessmentId = Number(req.params.assessmentId);
    const assessment = db.prepare('SELECT * FROM assessments WHERE id = ?').get(assessmentId) as
      | Record<string, unknown>
      | undefined;

    if (!assessment || !checkEnrollment(studentId, Number(assessment.course_id))) {
      res.status(403).json({ error: 'Assessment unavailable or course not assigned.' });
      return;
    }

    const now = new Date();
    if (
      !isContentVisibleToStudent(
        {
          is_published: Number(assessment.is_published),
          publish_status: assessment.publish_status as PublishStatus,
          scheduled_at: assessment.scheduled_at as string | null,
        },
        now
      )
    ) {
      res.status(403).json({ error: 'This assessment is not currently published.' });
      return;
    }

    const windowCheck = isExamWindowOpen(
      {
        available_from: assessment.available_from as string | null,
        available_until: assessment.available_until as string | null,
      },
      now
    );
    if (!windowCheck.open) {
      res.status(403).json({
        error:
          windowCheck.state === 'upcoming'
            ? `This exam opens on ${String(assessment.available_from).slice(0, 16).replace('T', ' ')}.`
            : 'This exam window has closed.',
      });
      return;
    }

    const mode = req.body?.mode === 'practice' && Number(assessment.allow_practice_mode) === 1 ? 'practice' : 'graded';
    const maxAttempts = Math.max(1, Number(assessment.max_attempts || 3));
    if (mode === 'graded') {
      const priorCount = (
        db
          .prepare("SELECT COUNT(*) as cnt FROM assessment_attempts WHERE student_id = ? AND assessment_id = ? AND mode = 'graded'")
          .get(studentId, assessmentId) as { cnt: number }
      ).cnt;
      if (priorCount >= maxAttempts) {
        res.status(400).json({ error: `Maximum graded attempts (${maxAttempts}) reached.` });
        return;
      }
    }

    // Resume active in-progress session if present & unexpired
    const existingSession = db
      .prepare(
        `SELECT * FROM assessment_sessions
         WHERE student_id = ? AND assessment_id = ? AND mode = ? AND status = 'in_progress'
         ORDER BY id DESC LIMIT 1`
      )
      .get(studentId, assessmentId, mode) as Record<string, unknown> | undefined;

    if (existingSession) {
      const expiresMs = existingSession.expires_at ? Date.parse(String(existingSession.expires_at)) : null;
      if (!expiresMs || expiresMs > now.getTime()) {
        const snapQs = safeJsonParse<AssessmentQuestion[]>(existingSession.snapshot_questions_json, []);
        const optionMap = safeJsonParse<Record<string, number[]>>(existingSession.option_order_map_json, {});
        res.json({
          session: {
            id: Number(existingSession.id),
            assessment_id: assessmentId,
            mode,
            assessment_version: Number(existingSession.assessment_version),
            snapshot_title: existingSession.snapshot_title,
            snapshot_instructions: existingSession.snapshot_instructions,
            snapshot_passing_score: Number(existingSession.snapshot_passing_score),
            snapshot_duration_minutes: Number(existingSession.snapshot_duration_minutes),
            snapshot_negative_marking_pct: Number(existingSession.snapshot_negative_marking_pct),
            questions: snapQs.map((q) => {
              const order = optionMap[q.id];
              const mappedOptions =
                Array.isArray(q.options) && Array.isArray(order)
                  ? order.map((origIdx) => q.options![origIdx])
                  : q.options;
              return {
                id: q.id,
                type: q.type,
                topicTag: q.topicTag,
                prompt: q.prompt,
                options: mappedOptions,
                rightOptions: q.rightOptions || (q.pairs ? shuffleWithSeed(q.pairs.map((p) => p.right)).map((x) => x.item) : undefined),
                pairs: q.pairs ? q.pairs.map((p) => ({ left: p.left, right: '' })) : undefined,
                starterCode: q.starterCode,
                points: q.points,
              };
            }),
            status: 'in_progress',
            started_at: existingSession.started_at,
            expires_at: existingSession.expires_at,
          },
        });
        return;
      }
      // Mark stale expired session before opening a fresh one
      db.prepare("UPDATE assessment_sessions SET status = 'expired' WHERE id = ?").run(existingSession.id);
    }

    const rawQuestions = safeJsonParse<AssessmentQuestion[]>(assessment.questions_json, []);
    const orderedQuestions =
      Number(assessment.randomize_questions || 0) === 1
        ? shuffleWithSeed(rawQuestions).map((entry) => entry.item)
        : rawQuestions;

    const optionOrderMap: Record<string, number[]> = {};
    const sanitizedForStudent = orderedQuestions.map((q) => {
      let displayOptions = q.options;
      if (Array.isArray(q.options) && q.options.length > 1 && Number(assessment.randomize_options || 0) === 1) {
        const shuffled = shuffleWithSeed(q.options);
        optionOrderMap[q.id] = shuffled.map((s) => s.originalIndex);
        displayOptions = shuffled.map((s) => s.item);
      }
      return {
        id: q.id,
        type: q.type,
        topicTag: q.topicTag,
        prompt: q.prompt,
        options: displayOptions,
        rightOptions: q.pairs ? shuffleWithSeed(q.pairs.map((p) => p.right)).map((s) => s.item) : undefined,
        pairs: q.pairs ? q.pairs.map((p) => ({ left: p.left, right: '' })) : undefined,
        starterCode: q.starterCode,
        points: q.points,
      };
    });

    const durationMinutes = Math.max(0, Number(assessment.duration_minutes || 0));
    const expiresAt =
      durationMinutes > 0 ? new Date(now.getTime() + durationMinutes * 60_000).toISOString() : null;

    const ins = db
      .prepare(
        `INSERT INTO assessment_sessions (
           student_id, assessment_id, course_id, mode, assessment_version,
           snapshot_title, snapshot_instructions, snapshot_passing_score,
           snapshot_duration_minutes, snapshot_negative_marking_pct,
           snapshot_questions_json, option_order_map_json, status, started_at, expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_progress', ?, ?)`
      )
      .run(
        studentId,
        assessmentId,
        Number(assessment.course_id),
        mode,
        Number(assessment.version || 1),
        String(assessment.title),
        String(assessment.instructions || ''),
        Number(assessment.passing_score || 60),
        durationMinutes,
        Number(assessment.negative_marking_pct || 0),
        JSON.stringify(orderedQuestions),
        JSON.stringify(optionOrderMap),
        now.toISOString(),
        expiresAt
      );

    res.json({
      session: {
        id: Number(ins.lastInsertRowid),
        assessment_id: assessmentId,
        mode,
        assessment_version: Number(assessment.version || 1),
        snapshot_title: String(assessment.title),
        snapshot_instructions: String(assessment.instructions || ''),
        snapshot_passing_score: Number(assessment.passing_score || 60),
        snapshot_duration_minutes: durationMinutes,
        snapshot_negative_marking_pct: Number(assessment.negative_marking_pct || 0),
        questions: sanitizedForStudent,
        status: 'in_progress',
        started_at: now.toISOString(),
        expires_at: expiresAt,
      },
    });
  });

  router.post('/student/assessments/:assessmentId/submit', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const assessmentId = Number(req.params.assessmentId);
    const assessment = db.prepare('SELECT * FROM assessments WHERE id = ?').get(assessmentId) as
      | Record<string, unknown>
      | undefined;

    if (!assessment || !checkEnrollment(studentId, Number(assessment.course_id))) {
      res.status(403).json({ error: 'Assessment unavailable or course not assigned.' });
      return;
    }

    const sessionId = req.body?.sessionId ? Number(req.body.sessionId) : null;
    const activeSession = sessionId
      ? (db
          .prepare('SELECT * FROM assessment_sessions WHERE id = ? AND student_id = ? AND assessment_id = ?')
          .get(sessionId, studentId, assessmentId) as Record<string, unknown> | undefined)
      : (db
          .prepare(
            "SELECT * FROM assessment_sessions WHERE student_id = ? AND assessment_id = ? AND status = 'in_progress' ORDER BY id DESC LIMIT 1"
          )
          .get(studentId, assessmentId) as Record<string, unknown> | undefined);

    // If no active frozen session exists, enforce live publish & window checks before accepting direct submit
    const now = new Date();
    if (!activeSession) {
      if (
        !isContentVisibleToStudent(
          {
            is_published: Number(assessment.is_published),
            publish_status: assessment.publish_status as PublishStatus,
            scheduled_at: assessment.scheduled_at as string | null,
          },
          now
        )
      ) {
        res.status(403).json({ error: 'Assessment unavailable or not published.' });
        return;
      }
      const win = isExamWindowOpen(
        {
          available_from: assessment.available_from as string | null,
          available_until: assessment.available_until as string | null,
        },
        now
      );
      if (!win.open) {
        res.status(403).json({ error: win.state === 'upcoming' ? 'Exam window has not opened yet.' : 'Exam window closed.' });
        return;
      }
    } else if (activeSession.status === 'submitted') {
      res.status(409).json({ error: 'This exam session has already been submitted.' });
      return;
    }

    const mode = activeSession
      ? (String(activeSession.mode) as 'practice' | 'graded')
      : req.body?.mode === 'practice' && Number(assessment.allow_practice_mode) === 1
        ? 'practice'
        : 'graded';
    const maxAttempts = Math.max(1, Number(assessment.max_attempts || 3));

    if (mode === 'graded') {
      const priorCount = (
        db
          .prepare("SELECT COUNT(*) as cnt FROM assessment_attempts WHERE student_id = ? AND assessment_id = ? AND mode = 'graded'")
          .get(studentId, assessmentId) as { cnt: number }
      ).cnt;
      if (priorCount >= maxAttempts) {
        res.status(400).json({
          error: `Maximum graded attempts (${maxAttempts}) reached. Use Practice Mode for review.`,
        });
        return;
      }
    }

    // Score strictly against the frozen session snapshot when an active session was started!
    const questions = activeSession
      ? safeJsonParse<AssessmentQuestion[]>(activeSession.snapshot_questions_json, [])
      : safeJsonParse<AssessmentQuestion[]>(assessment.questions_json, []);
    const optionOrderMap = activeSession
      ? safeJsonParse<Record<string, number[]>>(activeSession.option_order_map_json, {})
      : {};
    const negativeMarkingPct = activeSession
      ? Number(activeSession.snapshot_negative_marking_pct || 0)
      : Number(assessment.negative_marking_pct || 0);
    const assessmentVersion = activeSession
      ? Number(activeSession.assessment_version || 1)
      : Number(assessment.version || 1);

    const rawAnswers =
      typeof req.body?.answers === 'object' && req.body.answers ? (req.body.answers as Record<string, unknown>) : {};

    // Un-shuffle option indices back to canonical question indices for scoring & storage
    const canonicalAnswers: Record<string, unknown> = { ...rawAnswers };
    for (const q of questions) {
      const map = optionOrderMap[q.id];
      if (!Array.isArray(map)) continue;
      if (q.type === 'mcq' && typeof rawAnswers[q.id] === 'number') {
        const mappedIdx = map[Number(rawAnswers[q.id])];
        if (mappedIdx !== undefined) canonicalAnswers[q.id] = mappedIdx;
      } else if (q.type === 'multi_select' && Array.isArray(rawAnswers[q.id])) {
        canonicalAnswers[q.id] = (rawAnswers[q.id] as number[])
          .map((idx) => map[Number(idx)])
          .filter((idx) => idx !== undefined);
      }
    }

    const scoring = scoreAssessmentSubmission(questions, canonicalAnswers, { negativeMarkingPct });
    const subjectiveStatus = scoring.hasSubjective ? 'pending_grading' : 'none';
    const initialFinalScore = scoring.hasSubjective ? null : scoring.objectiveScorePct;
    const resultsPublished = Number(assessment.results_published ?? 1);
    const nowIso = now.toISOString();

    const ins = db
      .prepare(
        `INSERT INTO assessment_attempts (
           student_id, assessment_id, course_id, session_id, assessment_version, mode, answers_json,
           objective_score, final_score, results_published, weak_topics_json, subjective_status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        studentId,
        assessmentId,
        Number(assessment.course_id),
        activeSession ? Number(activeSession.id) : null,
        assessmentVersion,
        mode,
        JSON.stringify(canonicalAnswers),
        scoring.objectiveScorePct,
        initialFinalScore,
        resultsPublished,
        JSON.stringify(scoring.weakTopics),
        subjectiveStatus,
        nowIso
      );

    if (activeSession) {
      db.prepare("UPDATE assessment_sessions SET status = 'submitted', submitted_at = ? WHERE id = ?").run(
        nowIso,
        activeSession.id
      );
    }

    const attemptId = Number(ins.lastInsertRowid);

    if (scoring.hasSubjective && mode === 'graded') {
      db.prepare(
        `INSERT INTO notifications (recipient_type, recipient_id, title, message, badge_label, link_view, link_entity_id, is_read, created_at)
         VALUES ('admin', NULL, ?, ?, 'EXAM', 'grading', ?, 0, ?)`
      ).run(
        'Assessment Pending Grading',
        `${req.studentRow!.full_name} (${req.studentRow!.student_id}) submitted "${String(assessment.title)}" with subjective answers.`,
        attemptId,
        nowIso
      );
    }

    const showResultsImmediately = resultsPublished === 1 || mode === 'practice';
    const feedbackByQuestion = showResultsImmediately
      ? questions.map((q) => {
          const resItem = scoring.questionResults.find((r) => r.id === q.id);
          return {
            id: q.id,
            correct: resItem?.correct ?? null,
            explanation: q.explanation,
            topicTag: q.topicTag,
          };
        })
      : [];

    res.json({
      ok: true,
      attemptId,
      sessionId: activeSession ? Number(activeSession.id) : null,
      assessmentVersion,
      mode,
      resultsPublished: showResultsImmediately,
      objectiveScore: showResultsImmediately ? scoring.objectiveScorePct : null,
      finalScore: showResultsImmediately ? initialFinalScore : null,
      subjectiveStatus,
      weakTopics: showResultsImmediately ? scoring.weakTopics : [],
      questionFeedback: feedbackByQuestion,
    });
  });

  // ==================== STUDENT LIVE UPDATES (STATUS + AUTHENTICATED SSE STREAM) ====================

  router.get('/student/updates/status', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const revRow = db.prepare("SELECT value FROM system_config WHERE key = 'content_revision'").get() as
      | { value: string }
      | undefined;
    const unreadNotifications = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM notifications WHERE recipient_type = 'student' AND recipient_id = ? AND is_read = 0")
        .get(studentId) as { cnt: number }
    ).cnt;

    res.json({
      contentRevision: Number(revRow?.value || 1),
      unreadNotifications,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/student/updates/stream', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const revRow = db.prepare("SELECT value FROM system_config WHERE key = 'content_revision'").get() as
      | { value: string }
      | undefined;
    res.write(
      `event: connected\ndata: ${JSON.stringify({ contentRevision: Number(revRow?.value || 1), timestamp: new Date().toISOString() })}\n\n`
    );

    const onUpdate = (evt: ContentUpdateEvent) => {
      if (evt.courseId && !checkEnrollment(studentId, evt.courseId)) {
        return;
      }
      const unreadNotifications = (
        db
          .prepare("SELECT COUNT(*) as cnt FROM notifications WHERE recipient_type = 'student' AND recipient_id = ? AND is_read = 0")
          .get(studentId) as { cnt: number }
      ).cnt;
      res.write(`event: content_updated\ndata: ${JSON.stringify({ ...evt, unreadNotifications })}\n\n`);
    };

    cmsUpdateBus.on('content_updated', onUpdate);
    const heartbeat = setInterval(() => {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      cmsUpdateBus.off('content_updated', onUpdate);
    });
  });
}
