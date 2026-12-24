import { GoogleGenAI } from '@google/genai';
import type Database from 'better-sqlite3';
import type express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  evaluateRoadmapStageEligibility,
  isContentVisibleToStudent,
  isValidSafeHttpUrl,
  sanitizeRichTextInput,
} from '../shared/rules';
import type { NotebookChapterData, PublishStatus } from '../shared/types';
import { bumpContentRevision, dispatchTargetedNotifications, recordContentVersion } from './cmsRoutes';
import { writeAuditLog } from './db';

export type LearningAuthedRequest = Request;

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getDraftSchema(draftKind: 'lesson' | 'notebook' | 'assessment' | 'project_brief') {
  if (draftKind === 'lesson') {
    return {
      type: 'object',
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        content_markdown: { type: 'string' },
        practical_exercise: { type: 'string' },
        code_example: { type: 'string' },
        code_language: { type: 'string' },
        assignment_prompt: { type: 'string' },
        duration_minutes: { type: 'number' },
      },
      required: ['title', 'summary', 'content_markdown', 'practical_exercise', 'assignment_prompt'],
    };
  }
  if (draftKind === 'notebook') {
    return {
      type: 'object',
      properties: {
        chapterLabel: { type: 'string' },
        chapterTitle: { type: 'string' },
        subtitle: { type: 'string' },
        estimatedReadMinutes: { type: 'number' },
        pages: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pageNumber: { type: 'number' },
              sectionLabel: { type: 'string' },
              heading: { type: 'string' },
              simpleIntro: { type: 'string' },
              hinglishNote: { type: 'string' },
              keyDefinitions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { term: { type: 'string' }, meaning: { type: 'string' } },
                  required: ['term', 'meaning'],
                },
              },
              stepByStep: { type: 'array', items: { type: 'string' } },
              realWorldExample: { type: 'string' },
              commonMistakes: { type: 'array', items: { type: 'string' } },
              tipsAndShortcuts: { type: 'array', items: { type: 'string' } },
              summaryPoints: { type: 'array', items: { type: 'string' } },
              practiceQuestions: { type: 'array', items: { type: 'string' } },
              interviewQuestions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { q: { type: 'string' }, hint: { type: 'string' } },
                  required: ['q', 'hint'],
                },
              },
              quickRevision: { type: 'array', items: { type: 'string' } },
            },
            required: ['pageNumber', 'sectionLabel', 'heading', 'simpleIntro', 'keyDefinitions', 'stepByStep', 'realWorldExample', 'quickRevision'],
          },
        },
      },
      required: ['chapterLabel', 'chapterTitle', 'subtitle', 'estimatedReadMinutes', 'pages'],
    };
  }
  if (draftKind === 'assessment') {
    return {
      type: 'object',
      properties: {
        title: { type: 'string' },
        assessment_type: { type: 'string', enum: ['chapter_quiz', 'module_test', 'final_exam', 'practical_assignment'] },
        description: { type: 'string' },
        passing_score: { type: 'number' },
        questions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              type: { type: 'string', enum: ['mcq', 'true_false', 'short_answer'] },
              topicTag: { type: 'string' },
              prompt: { type: 'string' },
              options: { type: 'array', items: { type: 'string' } },
              correctIndex: { type: 'number' },
              correctBool: { type: 'boolean' },
              explanation: { type: 'string' },
              points: { type: 'number' },
            },
            required: ['id', 'type', 'topicTag', 'prompt', 'explanation', 'points'],
          },
        },
      },
      required: ['title', 'assessment_type', 'description', 'questions'],
    };
  }
  return {
    type: 'object',
    properties: {
      title: { type: 'string' },
      level: { type: 'string', enum: ['Beginner', 'Intermediate', 'Advanced', 'Portfolio', 'Real-World'] },
      objective: { type: 'string' },
      skills: { type: 'array', items: { type: 'string' } },
      tools: { type: 'array', items: { type: 'string' } },
      milestones: { type: 'array', items: { type: 'string' } },
      expected_output: { type: 'string' },
      grading_criteria: { type: 'array', items: { type: 'string' } },
      estimated_hours: { type: 'number' },
    },
    required: ['title', 'level', 'objective', 'skills', 'tools', 'milestones', 'expected_output', 'grading_criteria'],
  };
}

export function registerLearningAndAdminCmsRoutes(
  router: express.Router,
  db: Database.Database,
  requireStudent: RequestHandler,
  requireAdmin: RequestHandler,
  checkEnrollment: (studentId: number, courseId: number) => boolean,
  hasNoteAccess: (studentId: number, note: { id: number; course_id: number; is_paid: number }) => boolean
): void {
  // ==================== STUDENT LEARNING & SUCCESS ENDPOINTS ====================

  router.post('/student/roadmap/:stageId/complete', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const stageId = Number(req.params.stageId);
    const stage = db
      .prepare('SELECT * FROM course_roadmap_stages WHERE id = ?')
      .get(stageId) as Record<string, unknown> | undefined;

    if (
      !stage ||
      !isContentVisibleToStudent({
        is_published: Number(stage.is_published),
        publish_status: stage.publish_status as PublishStatus,
        scheduled_at: stage.scheduled_at as string | null,
      }) ||
      !checkEnrollment(studentId, Number(stage.course_id))
    ) {
      res.status(403).json({ error: 'Roadmap stage unavailable or course not assigned.' });
      return;
    }

    const courseId = Number(stage.course_id);
    const completedRows = db
      .prepare('SELECT lesson_id FROM lesson_progress WHERE student_id = ? AND course_id = ? AND completed = 1')
      .all(studentId, courseId) as Array<{ lesson_id: number }>;

    const bestScoreRow = db
      .prepare(
        `SELECT MAX(COALESCE(final_score, objective_score)) as best
         FROM assessment_attempts WHERE student_id = ? AND course_id = ? AND mode = 'graded' AND COALESCE(results_published, 1) = 1`
      )
      .get(studentId, courseId) as { best: number | null };

    const reqLessonIds = safeJsonParse<number[]>(stage.required_lesson_ids_json, []);
    const eligibility = evaluateRoadmapStageEligibility({
      requiredLessonIds: reqLessonIds,
      completedLessonIds: completedRows.map((r) => r.lesson_id),
      minAssessmentScore: Number(stage.min_assessment_score || 0),
      bestCourseAssessmentScore: bestScoreRow?.best ?? null,
    });

    const desiredCompleted = typeof req.body?.completed === 'boolean' ? req.body.completed : true;
    if (desiredCompleted && !eligibility.eligible) {
      res.status(400).json({
        error: 'Complete the stage requirements before marking this stage done.',
        missingRequirements: eligibility.missingRequirements,
      });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO student_roadmap_progress (student_id, stage_id, course_id, completed, completed_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(student_id, stage_id) DO UPDATE SET
         completed = excluded.completed,
         completed_at = excluded.completed_at`
    ).run(studentId, stageId, courseId, desiredCompleted ? 1 : 0, desiredCompleted ? now : null);

    res.json({ ok: true, completed: desiredCompleted });
  });

  router.put('/student/notes/:noteId/state', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const noteId = Number(req.params.noteId);
    const note = db
      .prepare('SELECT id, course_id, is_paid, is_published, publish_status, scheduled_at FROM notes WHERE id = ?')
      .get(noteId) as
      | {
          id: number;
          course_id: number;
          is_paid: number;
          is_published?: number;
          publish_status?: PublishStatus;
          scheduled_at?: string | null;
        }
      | undefined;

    if (!note || !isContentVisibleToStudent(note) || !checkEnrollment(studentId, note.course_id)) {
      res.status(403).json({ error: 'Note unavailable for your enrolled courses.' });
      return;
    }
    if (!hasNoteAccess(studentId, note)) {
      res.status(403).json({ error: 'Unlock this notebook before saving bookmarks or highlights.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM student_note_state WHERE student_id = ? AND note_id = ?')
      .get(studentId, noteId) as Record<string, unknown> | undefined;

    const { bookmarks, highlights, lastPage, completed } = req.body ?? {};

    const cleanBookmarks = Array.isArray(bookmarks)
      ? Array.from(new Set(bookmarks.map(Number).filter((n) => Number.isInteger(n) && n >= 1))).slice(0, 50)
      : safeJsonParse<number[]>(existing?.bookmarks_json, []);

    const cleanHighlights = Array.isArray(highlights)
      ? highlights.slice(0, 40).map((h: Record<string, unknown>) => ({
          id: String(h.id || Date.now()).slice(0, 60),
          pageNumber: Math.max(1, Number(h.pageNumber) || 1),
          snippet: String(h.snippet || '').trim().slice(0, 300),
          note: h.note ? String(h.note).trim().slice(0, 300) : '',
          createdAt: String(h.createdAt || new Date().toISOString()),
        }))
      : safeJsonParse(existing?.highlights_json, []);

    const nextPage = lastPage !== undefined ? Math.max(1, Number(lastPage) || 1) : Number(existing?.last_page || 1);
    const nextCompleted =
      completed !== undefined ? (completed ? 1 : 0) : Number(existing?.completed || 0);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO student_note_state (student_id, note_id, bookmarks_json, highlights_json, last_page, completed, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(student_id, note_id) DO UPDATE SET
         bookmarks_json = excluded.bookmarks_json,
         highlights_json = excluded.highlights_json,
         last_page = excluded.last_page,
         completed = excluded.completed,
         updated_at = excluded.updated_at`
    ).run(
      studentId,
      noteId,
      JSON.stringify(cleanBookmarks),
      JSON.stringify(cleanHighlights),
      nextPage,
      nextCompleted,
      now
    );

    res.json({
      ok: true,
      state: {
        bookmarks: cleanBookmarks,
        highlights: cleanHighlights,
        last_page: nextPage,
        completed: Boolean(nextCompleted),
      },
    });
  });

  router.post('/student/exercises/:exerciseId/submit', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const exerciseId = Number(req.params.exerciseId);
    const ex = db
      .prepare('SELECT id, course_id, is_published, publish_status, scheduled_at FROM practice_exercises WHERE id = ?')
      .get(exerciseId) as
      | { id: number; course_id: number; is_published?: number; publish_status?: PublishStatus; scheduled_at?: string | null }
      | undefined;

    if (!ex || !isContentVisibleToStudent(ex) || !checkEnrollment(studentId, ex.course_id)) {
      res.status(403).json({ error: 'Exercise unavailable or course not assigned.' });
      return;
    }

    const { submissionText, submissionCode } = req.body ?? {};
    const cleanText = String(submissionText || '').trim().slice(0, 6000);
    const cleanCode = String(submissionCode || '').slice(0, 12000);
    if (!cleanText && !cleanCode.trim()) {
      res.status(400).json({ error: 'Provide solution notes or code before submitting.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO student_exercise_submissions (
         student_id, exercise_id, course_id, submission_text, submission_code, status, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'submitted', ?)
       ON CONFLICT(student_id, exercise_id) DO UPDATE SET
         submission_text = excluded.submission_text,
         submission_code = excluded.submission_code,
         status = 'submitted',
         updated_at = excluded.updated_at`
    ).run(studentId, exerciseId, ex.course_id, cleanText, cleanCode, now);

    res.json({ ok: true, status: 'submitted', updated_at: now });
  });

  router.get('/student/resources-hub', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const now = new Date();
    const resourcesRaw = db
      .prepare(
        `SELECT cr.*, c.title as course_title
         FROM course_resources cr
         JOIN enrollments e ON e.course_id = cr.course_id AND e.student_id = ?
         JOIN courses c ON c.id = cr.course_id AND c.status = 'active'
         ORDER BY c.sort_order ASC, cr.id ASC`
      )
      .all(studentId) as Array<Record<string, unknown>>;
    const resources = resourcesRaw.filter((r) =>
      isContentVisibleToStudent(
        {
          is_published: Number(r.is_published),
          publish_status: r.publish_status as PublishStatus,
          scheduled_at: r.scheduled_at as string | null,
        },
        now
      )
    );

    const glossary = db
      .prepare(
        `SELECT gt.*, c.title as course_title
         FROM glossary_terms gt
         JOIN enrollments e ON e.course_id = gt.course_id AND e.student_id = ?
         JOIN courses c ON c.id = gt.course_id AND c.status = 'active'
         ORDER BY gt.term ASC`
      )
      .all(studentId);

    res.json({ resources, glossary });
  });

  router.get('/student/career-hub', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const rows = db
      .prepare(
        `SELECT cg.*, c.title as course_title
         FROM career_guides cg
         LEFT JOIN courses c ON c.id = cg.course_id
         WHERE cg.course_id IS NULL
            OR cg.course_id IN (SELECT course_id FROM enrollments WHERE student_id = ?)
         ORDER BY CASE WHEN cg.course_id IS NULL THEN 0 ELSE 1 END, cg.sort_order ASC, cg.id ASC`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    const guides = rows.map((r) => ({
      ...r,
      qa_items: safeJsonParse<Array<{ question: string; guidance: string }>>(r.qa_json, []),
    }));

    const outlookRows = db
      .prepare(
        `SELECT c.id, c.title, c.career_outlook_json
         FROM courses c
         JOIN enrollments e ON e.course_id = c.id AND e.student_id = ?
         WHERE c.status = 'active'
         ORDER BY c.sort_order ASC`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    const courseOutlooks = outlookRows.map((c) => ({
      course_id: c.id,
      course_title: c.title,
      outlook: safeJsonParse(c.career_outlook_json, { disclaimer: '', roles: [], skills_summary: '' }),
    }));

    res.json({ guides, courseOutlooks });
  });

  router.get('/student/study-plans', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const plans = db
      .prepare(
        `SELECT sp.*, c.title as course_title
         FROM student_study_plans sp
         LEFT JOIN courses c ON c.id = sp.course_id
         WHERE sp.student_id = ?
         ORDER BY CASE sp.day_of_week
           WHEN 'Mon' THEN 1 WHEN 'Tue' THEN 2 WHEN 'Wed' THEN 3 WHEN 'Thu' THEN 4
           WHEN 'Fri' THEN 5 WHEN 'Sat' THEN 6 ELSE 7 END, sp.id ASC`
      )
      .all(studentId);
    res.json({ plans });
  });

  router.post('/student/study-plans', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const { courseId, dayOfWeek, focusTopic, targetMinutes, notes } = req.body ?? {};
    const validDays = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    if (!validDays.has(String(dayOfWeek)) || !String(focusTopic || '').trim()) {
      res.status(400).json({ error: 'Valid day of week (Mon–Sun) and focus topic are required.' });
      return;
    }
    const cId = courseId ? Number(courseId) : null;
    if (cId && !checkEnrollment(studentId, cId)) {
      res.status(403).json({ error: 'Select one of your enrolled courses.' });
      return;
    }
    const mins = Math.min(480, Math.max(10, Number(targetMinutes) || 45));
    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO student_study_plans (student_id, course_id, day_of_week, focus_topic, target_minutes, completed, notes, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        studentId,
        cId,
        String(dayOfWeek),
        String(focusTopic).trim().slice(0, 200),
        mins,
        notes ? String(notes).trim().slice(0, 500) : null,
        now
      );
    res.json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  router.put('/student/study-plans/:planId', requireStudent, (req: Request, res: Response) => {
    const studentId = req.studentRow!.id;
    const planId = Number(req.params.planId);
    const existing = db
      .prepare('SELECT * FROM student_study_plans WHERE id = ? AND student_id = ?')
      .get(planId, studentId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Study plan task not found.' });
      return;
    }
    const { focusTopic, targetMinutes, completed, notes, dayOfWeek, courseId } = req.body ?? {};
    const validDays = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const nextDay = validDays.has(String(dayOfWeek)) ? String(dayOfWeek) : String(existing.day_of_week);
    const nextCourseId =
      courseId !== undefined ? (courseId ? Number(courseId) : null) : (existing.course_id as number | null);
    if (nextCourseId && !checkEnrollment(studentId, nextCourseId)) {
      res.status(403).json({ error: 'Select one of your enrolled courses.' });
      return;
    }
    db.prepare(
      `UPDATE student_study_plans
       SET course_id = ?, day_of_week = ?, focus_topic = ?, target_minutes = ?, completed = ?, notes = ?, updated_at = ?
       WHERE id = ? AND student_id = ?`
    ).run(
      nextCourseId,
      nextDay,
      String(focusTopic || existing.focus_topic).trim().slice(0, 200),
      targetMinutes !== undefined ? Math.min(480, Math.max(10, Number(targetMinutes) || 45)) : Number(existing.target_minutes),
      completed !== undefined ? (completed ? 1 : 0) : Number(existing.completed),
      notes !== undefined ? (notes ? String(notes).trim().slice(0, 500) : null) : existing.notes,
      new Date().toISOString(),
      planId,
      studentId
    );
    res.json({ ok: true });
  });

  router.delete('/student/study-plans/:planId', requireStudent, (req: Request, res: Response) => {
    db.prepare('DELETE FROM student_study_plans WHERE id = ? AND student_id = ?').run(
      Number(req.params.planId),
      req.studentRow!.id
    );
    res.json({ ok: true });
  });

  // ==================== ADMIN CMS ENDPOINTS ====================

  router.post('/admin/courses/:courseId/roadmap-stages', requireAdmin, (req, res) => {
    const courseId = Number(req.params.courseId);
    const {
      stageKey,
      title,
      description,
      estimatedHours,
      topics,
      requiredSkills,
      practicalTasks,
      milestoneCheckpoints,
      requiredLessonIds,
      minAssessmentScore,
      linkedProjectTitle,
      nextActionLabel,
      publishStatus,
      scheduledAt,
    } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: 'Stage title is required.' });
      return;
    }
    const maxOrder = (
      db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM course_roadmap_stages WHERE course_id = ?').get(courseId) as { m: number }
    ).m;
    const validStages = new Set(['BEGINNER', 'FOUNDATION', 'INTERMEDIATE', 'ADVANCED', 'PROFESSIONAL', 'PROJECTS', 'CAREER_READY']);
    const cleanKey = validStages.has(String(stageKey)) ? String(stageKey) : 'FOUNDATION';
    const pStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' ? publishStatus : 'published';
    const isPub = pStatus === 'draft' || pStatus === 'archived' ? 0 : 1;
    const now = new Date().toISOString();

    const ins = db
      .prepare(
        `INSERT INTO course_roadmap_stages (
          course_id, stage_key, title, description, sort_order, estimated_hours,
          topics_json, required_skills_json, practical_tasks_json, milestone_checkpoints_json,
          required_lesson_ids_json, min_assessment_score, linked_project_title, next_action_label,
          is_published, publish_status, scheduled_at, version, updated_by, updated_at, published_by, published_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .run(
        courseId,
        cleanKey,
        sanitizeRichTextInput(String(title).trim()),
        sanitizeRichTextInput(String(description || '').trim()),
        maxOrder + 1,
        Math.max(1, Number(estimatedHours) || 4),
        JSON.stringify(Array.isArray(topics) ? topics : []),
        JSON.stringify(Array.isArray(requiredSkills) ? requiredSkills : []),
        JSON.stringify(Array.isArray(practicalTasks) ? practicalTasks : []),
        JSON.stringify(Array.isArray(milestoneCheckpoints) ? milestoneCheckpoints : []),
        JSON.stringify(Array.isArray(requiredLessonIds) ? requiredLessonIds.map(Number).filter(Number.isInteger) : []),
        Math.max(0, Number(minAssessmentScore) || 0),
        linkedProjectTitle ? String(linkedProjectTitle).trim() : null,
        nextActionLabel ? String(nextActionLabel).trim() : 'Continue Course',
        isPub,
        pStatus,
        scheduledAt ? String(scheduledAt) : null,
        req.adminRow!.email,
        now,
        isPub ? req.adminRow!.email : null,
        isPub ? now : null,
        now
      );
    const id = Number(ins.lastInsertRowid);
    recordContentVersion(db, {
      entityType: 'roadmap_stage',
      entityId: id,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Created roadmap stage',
      markPublished: Boolean(isPub),
    });
    bumpContentRevision(db, { courseId, entityType: 'roadmap_stage', entityId: id, action: 'created' });
    res.json({ ok: true, id });
  });

  router.put('/admin/roadmap-stages/:stageId', requireAdmin, (req, res) => {
    const stageId = Number(req.params.stageId);
    const existing = db.prepare('SELECT * FROM course_roadmap_stages WHERE id = ?').get(stageId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Roadmap stage not found.' });
      return;
    }
    const {
      stageKey,
      title,
      description,
      estimatedHours,
      topics,
      requiredSkills,
      practicalTasks,
      milestoneCheckpoints,
      requiredLessonIds,
      minAssessmentScore,
      linkedProjectTitle,
      isPublished,
      publishStatus,
      scheduledAt,
      nextActionLabel,
    } = req.body ?? {};
    const validStages = new Set(['BEGINNER', 'FOUNDATION', 'INTERMEDIATE', 'ADVANCED', 'PROFESSIONAL', 'PROJECTS', 'CAREER_READY']);
    const nextKey = stageKey && validStages.has(String(stageKey)) ? String(stageKey) : String(existing.stage_key);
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
      `UPDATE course_roadmap_stages
       SET stage_key = ?, title = ?, description = ?, estimated_hours = ?,
           topics_json = ?, required_skills_json = ?, practical_tasks_json = ?,
           milestone_checkpoints_json = ?, required_lesson_ids_json = ?,
           min_assessment_score = ?, linked_project_title = ?, is_published = ?,
           publish_status = ?, scheduled_at = ?, next_action_label = ?,
           version = version + 1, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextKey,
      sanitizeRichTextInput(String(title || existing.title).trim()),
      sanitizeRichTextInput(String(description ?? existing.description).trim()),
      estimatedHours !== undefined ? Math.max(1, Number(estimatedHours) || 4) : existing.estimated_hours,
      Array.isArray(topics) ? JSON.stringify(topics) : String(existing.topics_json || '[]'),
      Array.isArray(requiredSkills) ? JSON.stringify(requiredSkills) : String(existing.required_skills_json || '[]'),
      Array.isArray(practicalTasks) ? JSON.stringify(practicalTasks) : String(existing.practical_tasks_json || '[]'),
      Array.isArray(milestoneCheckpoints)
        ? JSON.stringify(milestoneCheckpoints)
        : String(existing.milestone_checkpoints_json || '[]'),
      Array.isArray(requiredLessonIds)
        ? JSON.stringify(requiredLessonIds.map(Number).filter(Number.isInteger))
        : String(existing.required_lesson_ids_json || '[]'),
      minAssessmentScore !== undefined ? Math.max(0, Number(minAssessmentScore) || 0) : existing.min_assessment_score,
      linkedProjectTitle !== undefined ? (linkedProjectTitle ? String(linkedProjectTitle).trim() : null) : existing.linked_project_title,
      nextIsPublished,
      nextPublishStatus,
      scheduledAt !== undefined ? (scheduledAt ? String(scheduledAt) : null) : existing.scheduled_at,
      nextActionLabel !== undefined ? String(nextActionLabel || '').trim() : existing.next_action_label,
      req.adminRow!.email,
      now,
      stageId
    );
    recordContentVersion(db, {
      entityType: 'roadmap_stage',
      entityId: stageId,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Updated roadmap stage',
      markPublished: nextPublishStatus === 'published',
    });
    bumpContentRevision(db, {
      courseId: Number(existing.course_id),
      entityType: 'roadmap_stage',
      entityId: stageId,
      action: 'updated',
    });
    res.json({ ok: true });
  });

  router.delete('/admin/roadmap-stages/:stageId', requireAdmin, (req, res) => {
    const existing = db.prepare('SELECT course_id FROM course_roadmap_stages WHERE id = ?').get(Number(req.params.stageId)) as
      | { course_id: number }
      | undefined;
    db.prepare('DELETE FROM course_roadmap_stages WHERE id = ?').run(Number(req.params.stageId));
    if (existing) bumpContentRevision(db, { courseId: existing.course_id, entityType: 'roadmap_stage', action: 'deleted' });
    res.json({ ok: true });
  });

  router.post('/admin/courses/:courseId/exercises', requireAdmin, (req, res) => {
    const courseId = Number(req.params.courseId);
    const { title, difficulty, sandboxType, instructionsMarkdown, steps, starterCode, solutionCode, challengePrompt, publishStatus, scheduledAt } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: 'Exercise title is required.' });
      return;
    }
    const diff = difficulty === 'Intermediate' || difficulty === 'Advanced' ? difficulty : 'Beginner';
    const sbType = sandboxType === 'web' || sandboxType === 'javascript' ? sandboxType : 'checklist';
    const pStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' ? publishStatus : 'published';
    const isPub = pStatus === 'draft' || pStatus === 'archived' ? 0 : 1;
    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO practice_exercises (
          course_id, title, difficulty, sandbox_type, instructions_markdown, steps_json,
          starter_code, solution_code, challenge_prompt, is_published, publish_status, scheduled_at,
          version, updated_by, updated_at, published_by, published_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .run(
        courseId,
        sanitizeRichTextInput(String(title).trim()),
        diff,
        sbType,
        sanitizeRichTextInput(String(instructionsMarkdown || '').trim()),
        JSON.stringify(Array.isArray(steps) ? steps : []),
        String(starterCode || ''),
        String(solutionCode || ''),
        sanitizeRichTextInput(String(challengePrompt || '').trim()),
        isPub,
        pStatus,
        scheduledAt ? String(scheduledAt) : null,
        req.adminRow!.email,
        now,
        isPub ? req.adminRow!.email : null,
        isPub ? now : null,
        now
      );
    const id = Number(ins.lastInsertRowid);
    recordContentVersion(db, {
      entityType: 'exercise',
      entityId: id,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Created practical exercise',
      markPublished: Boolean(isPub),
    });
    bumpContentRevision(db, { courseId, entityType: 'exercise', entityId: id, action: 'created' });
    res.json({ ok: true, id });
  });

  router.delete('/admin/exercises/:exerciseId', requireAdmin, (req, res) => {
    const existing = db.prepare('SELECT course_id FROM practice_exercises WHERE id = ?').get(Number(req.params.exerciseId)) as
      | { course_id: number }
      | undefined;
    db.prepare('DELETE FROM practice_exercises WHERE id = ?').run(Number(req.params.exerciseId));
    if (existing) bumpContentRevision(db, { courseId: existing.course_id, entityType: 'exercise', action: 'deleted' });
    res.json({ ok: true });
  });

  router.post('/admin/courses/:courseId/assessments', requireAdmin, (req, res) => {
    const courseId = Number(req.params.courseId);
    const {
      moduleId,
      title,
      assessmentType,
      description,
      instructions,
      passingScore,
      maxAttempts,
      durationMinutes,
      negativeMarkingPct,
      randomizeQuestions,
      randomizeOptions,
      availableFrom,
      availableUntil,
      resultsPublished,
      allowPracticeMode,
      publishStatus,
      scheduledAt,
      notifyStudents,
      questions,
    } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: 'Assessment title is required.' });
      return;
    }
    const validTypes = new Set(['chapter_quiz', 'module_test', 'final_exam', 'practical_assignment']);
    const type = validTypes.has(String(assessmentType)) ? String(assessmentType) : 'module_test';
    const pStatus: PublishStatus =
      publishStatus === 'draft' || publishStatus === 'scheduled' || publishStatus === 'archived' ? publishStatus : 'published';
    const isPub = pStatus === 'draft' || pStatus === 'archived' ? 0 : 1;
    const now = new Date().toISOString();

    const ins = db
      .prepare(
        `INSERT INTO assessments (
          course_id, module_id, title, assessment_type, description, instructions, questions_json,
          passing_score, max_attempts, duration_minutes, negative_marking_pct,
          randomize_questions, randomize_options, available_from, available_until,
          results_published, allow_practice_mode, is_published, publish_status, scheduled_at,
          version, updated_by, updated_at, published_by, published_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .run(
        courseId,
        moduleId ? Number(moduleId) : null,
        sanitizeRichTextInput(String(title).trim()),
        type,
        sanitizeRichTextInput(String(description || '').trim()),
        sanitizeRichTextInput(String(instructions || '').trim()),
        JSON.stringify(Array.isArray(questions) ? questions : []),
        Math.min(100, Math.max(10, Number(passingScore) || 60)),
        Math.min(20, Math.max(1, Number(maxAttempts) || 3)),
        Math.min(360, Math.max(0, Number(durationMinutes ?? 30) || 0)),
        Math.min(100, Math.max(0, Number(negativeMarkingPct || 0))),
        randomizeQuestions ? 1 : 0,
        randomizeOptions ? 1 : 0,
        availableFrom ? String(availableFrom) : null,
        availableUntil ? String(availableUntil) : null,
        resultsPublished === false ? 0 : 1,
        allowPracticeMode === false ? 0 : 1,
        isPub,
        pStatus,
        scheduledAt ? String(scheduledAt) : null,
        req.adminRow!.email,
        now,
        isPub ? req.adminRow!.email : null,
        isPub ? now : null,
        now
      );
    const id = Number(ins.lastInsertRowid);
    recordContentVersion(db, {
      entityType: 'assessment',
      entityId: id,
      actorEmail: req.adminRow!.email,
      changeSummary: `Created ${type}`,
      markPublished: Boolean(isPub),
    });
    if (notifyStudents && isPub && pStatus === 'published') {
      dispatchTargetedNotifications(db, {
        audienceType: 'course',
        courseId,
        title: `New Exam / Quiz: ${String(title).trim()}`,
        message: `A new ${type.replace('_', ' ')} is now available in your course.`,
        badgeLabel: 'EXAM',
        linkView: 'courses',
        linkEntityId: courseId,
        createdBy: req.adminRow!.email,
      });
    }
    bumpContentRevision(db, { courseId, entityType: 'assessment', entityId: id, action: 'created' });
    res.json({ ok: true, id });
  });

  router.put('/admin/assessments/:assessmentId', requireAdmin, (req, res) => {
    const id = Number(req.params.assessmentId);
    const existing = db.prepare('SELECT * FROM assessments WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Assessment not found.' });
      return;
    }
    const {
      title,
      assessmentType,
      description,
      instructions,
      passingScore,
      maxAttempts,
      durationMinutes,
      negativeMarkingPct,
      randomizeQuestions,
      randomizeOptions,
      availableFrom,
      availableUntil,
      resultsPublished,
      allowPracticeMode,
      isPublished,
      publishStatus,
      scheduledAt,
      questions,
    } = req.body ?? {};
    const validTypes = new Set(['chapter_quiz', 'module_test', 'final_exam', 'practical_assignment']);
    const nextType = assessmentType && validTypes.has(String(assessmentType)) ? String(assessmentType) : String(existing.assessment_type);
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
      `UPDATE assessments SET
         title = ?, assessment_type = ?, description = ?, instructions = ?,
         passing_score = ?, max_attempts = ?, duration_minutes = ?, negative_marking_pct = ?,
         randomize_questions = ?, randomize_options = ?, available_from = ?, available_until = ?,
         results_published = ?, allow_practice_mode = ?, is_published = ?, publish_status = ?, scheduled_at = ?,
         questions_json = ?, version = version + 1, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      sanitizeRichTextInput(String(title || existing.title).trim()),
      nextType,
      sanitizeRichTextInput(String(description ?? existing.description).trim()),
      sanitizeRichTextInput(String(instructions ?? existing.instructions ?? '').trim()),
      passingScore !== undefined ? Math.min(100, Math.max(10, Number(passingScore))) : existing.passing_score,
      maxAttempts !== undefined ? Math.min(20, Math.max(1, Number(maxAttempts))) : existing.max_attempts,
      durationMinutes !== undefined ? Math.min(360, Math.max(0, Number(durationMinutes))) : Number(existing.duration_minutes ?? 30),
      negativeMarkingPct !== undefined ? Math.min(100, Math.max(0, Number(negativeMarkingPct))) : Number(existing.negative_marking_pct ?? 0),
      randomizeQuestions !== undefined ? (randomizeQuestions ? 1 : 0) : Number(existing.randomize_questions ?? 0),
      randomizeOptions !== undefined ? (randomizeOptions ? 1 : 0) : Number(existing.randomize_options ?? 0),
      availableFrom !== undefined ? (availableFrom ? String(availableFrom) : null) : existing.available_from,
      availableUntil !== undefined ? (availableUntil ? String(availableUntil) : null) : existing.available_until,
      resultsPublished !== undefined ? (resultsPublished ? 1 : 0) : Number(existing.results_published ?? 1),
      allowPracticeMode !== undefined ? (allowPracticeMode ? 1 : 0) : Number(existing.allow_practice_mode ?? 1),
      nextIsPublished,
      nextPublishStatus,
      scheduledAt !== undefined ? (scheduledAt ? String(scheduledAt) : null) : existing.scheduled_at,
      Array.isArray(questions) ? JSON.stringify(questions) : String(existing.questions_json),
      req.adminRow!.email,
      now,
      id
    );
    recordContentVersion(db, {
      entityType: 'assessment',
      entityId: id,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Updated assessment / question bank',
      markPublished: nextPublishStatus === 'published',
    });
    bumpContentRevision(db, {
      courseId: Number(existing.course_id),
      entityType: 'assessment',
      entityId: id,
      action: 'updated',
    });
    res.json({ ok: true });
  });

  router.delete('/admin/assessments/:assessmentId', requireAdmin, (req, res) => {
    const existing = db.prepare('SELECT course_id FROM assessments WHERE id = ?').get(Number(req.params.assessmentId)) as
      | { course_id: number }
      | undefined;
    db.prepare('DELETE FROM assessments WHERE id = ?').run(Number(req.params.assessmentId));
    if (existing) bumpContentRevision(db, { courseId: existing.course_id, entityType: 'assessment', action: 'deleted' });
    res.json({ ok: true });
  });

  router.post('/admin/courses/:courseId/project-briefs', requireAdmin, (req, res) => {
    const courseId = Number(req.params.courseId);
    const { title, level, objective, skills, tools, milestones, expectedOutput, gradingCriteria, estimatedHours, publishStatus } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: 'Project brief title is required.' });
      return;
    }
    const validLevels = new Set(['Beginner', 'Intermediate', 'Advanced', 'Portfolio', 'Real-World']);
    const cleanLevel = validLevels.has(String(level)) ? String(level) : 'Intermediate';
    const pStatus: PublishStatus = publishStatus === 'draft' ? 'draft' : 'published';
    const isPub = pStatus === 'draft' ? 0 : 1;
    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO project_briefs (
          course_id, title, level, objective, skills_json, tools_json, milestones_json,
          expected_output, grading_criteria_json, estimated_hours, is_published, publish_status,
          version, updated_by, updated_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .run(
        courseId,
        sanitizeRichTextInput(String(title).trim()),
        cleanLevel,
        sanitizeRichTextInput(String(objective || '').trim()),
        JSON.stringify(Array.isArray(skills) ? skills : []),
        JSON.stringify(Array.isArray(tools) ? tools : []),
        JSON.stringify(Array.isArray(milestones) ? milestones : []),
        sanitizeRichTextInput(String(expectedOutput || '').trim()),
        JSON.stringify(Array.isArray(gradingCriteria) ? gradingCriteria : []),
        Math.max(1, Number(estimatedHours) || 8),
        isPub,
        pStatus,
        req.adminRow!.email,
        now,
        now
      );
    const id = Number(ins.lastInsertRowid);
    recordContentVersion(db, {
      entityType: 'project_brief',
      entityId: id,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Created project brief',
      markPublished: Boolean(isPub),
    });
    bumpContentRevision(db, { courseId, entityType: 'project_brief', entityId: id, action: 'created' });
    res.json({ ok: true, id });
  });

  router.delete('/admin/project-briefs/:briefId', requireAdmin, (req, res) => {
    const existing = db.prepare('SELECT course_id FROM project_briefs WHERE id = ?').get(Number(req.params.briefId)) as
      | { course_id: number }
      | undefined;
    db.prepare('DELETE FROM project_briefs WHERE id = ?').run(Number(req.params.briefId));
    if (existing) bumpContentRevision(db, { courseId: existing.course_id, entityType: 'project_brief', action: 'deleted' });
    res.json({ ok: true });
  });

  router.post('/admin/courses/:courseId/resources', requireAdmin, (req, res) => {
    const courseId = Number(req.params.courseId);
    const { title, resourceType, summary, contentMarkdown, externalUrl, publishStatus } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: 'Resource title is required.' });
      return;
    }
    if (externalUrl && !isValidSafeHttpUrl(String(externalUrl))) {
      res.status(400).json({ error: 'External URL must use http:// or https://' });
      return;
    }
    const validTypes = new Set(['cheat_sheet', 'formula_sheet', 'revision_guide', 'syntax_reference', 'code_snippet', 'template', 'dataset', 'official_doc']);
    const type = validTypes.has(String(resourceType)) ? String(resourceType) : 'cheat_sheet';
    const pStatus: PublishStatus = publishStatus === 'draft' ? 'draft' : 'published';
    const isPub = pStatus === 'draft' ? 0 : 1;
    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO course_resources (
          course_id, title, resource_type, summary, content_markdown, external_url,
          is_published, publish_status, version, updated_by, updated_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .run(
        courseId,
        sanitizeRichTextInput(String(title).trim()),
        type,
        sanitizeRichTextInput(String(summary || '').trim()),
        sanitizeRichTextInput(String(contentMarkdown || '').trim()),
        externalUrl ? String(externalUrl).trim() : null,
        isPub,
        pStatus,
        req.adminRow!.email,
        now,
        now
      );
    const id = Number(ins.lastInsertRowid);
    recordContentVersion(db, {
      entityType: 'resource',
      entityId: id,
      actorEmail: req.adminRow!.email,
      changeSummary: 'Created course resource',
      markPublished: Boolean(isPub),
    });
    bumpContentRevision(db, { courseId, entityType: 'resource', entityId: id, action: 'created' });
    res.json({ ok: true, id });
  });

  router.delete('/admin/resources/:resourceId', requireAdmin, (req, res) => {
    const existing = db.prepare('SELECT course_id FROM course_resources WHERE id = ?').get(Number(req.params.resourceId)) as
      | { course_id: number }
      | undefined;
    db.prepare('DELETE FROM course_resources WHERE id = ?').run(Number(req.params.resourceId));
    if (existing) bumpContentRevision(db, { courseId: existing.course_id, entityType: 'resource', action: 'deleted' });
    res.json({ ok: true });
  });

  router.post('/admin/courses/:courseId/glossary', requireAdmin, (req, res) => {
    const courseId = Number(req.params.courseId);
    const { term, definition, hinglishNote, exampleUsage } = req.body ?? {};
    if (!term?.trim() || !definition?.trim()) {
      res.status(400).json({ error: 'Term and definition are required.' });
      return;
    }
    const ins = db
      .prepare(
        'INSERT INTO glossary_terms (course_id, term, definition, hinglish_note, example_usage, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        courseId,
        String(term).trim(),
        String(definition).trim(),
        hinglishNote ? String(hinglishNote).trim() : null,
        exampleUsage ? String(exampleUsage).trim() : null,
        new Date().toISOString()
      );
    res.json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  router.delete('/admin/glossary/:termId', requireAdmin, (req, res) => {
    db.prepare('DELETE FROM glossary_terms WHERE id = ?').run(Number(req.params.termId));
    res.json({ ok: true });
  });

  // ==================== ADMIN GRADING QUEUE ====================

  router.get('/admin/grading', requireAdmin, (_req, res) => {
    const attemptRows = db
      .prepare(
        `SELECT aa.*, a.title as assessment_title, a.questions_json, c.title as course_title,
                s.student_id as student_code, s.full_name as student_name
         FROM assessment_attempts aa
         JOIN assessments a ON a.id = aa.assessment_id
         JOIN courses c ON c.id = aa.course_id
         JOIN students s ON s.id = aa.student_id
         WHERE aa.mode = 'graded' AND aa.subjective_status IN ('pending_grading', 'graded')
         ORDER BY CASE WHEN aa.subjective_status = 'pending_grading' THEN 0 ELSE 1 END, aa.created_at DESC
         LIMIT 50`
      )
      .all() as Array<Record<string, unknown>>;

    const attempts = attemptRows.map((r) => ({
      ...r,
      answers: safeJsonParse(r.answers_json, {}),
      weak_topics: safeJsonParse(r.weak_topics_json, []),
      questions: safeJsonParse(r.questions_json, []),
    }));

    const exercises = db
      .prepare(
        `SELECT es.*, pe.title as exercise_title, pe.difficulty, c.title as course_title,
                s.student_id as student_code, s.full_name as student_name
         FROM student_exercise_submissions es
         JOIN practice_exercises pe ON pe.id = es.exercise_id
         JOIN courses c ON c.id = es.course_id
         JOIN students s ON s.id = es.student_id
         ORDER BY CASE WHEN es.status = 'submitted' THEN 0 ELSE 1 END, es.updated_at DESC
         LIMIT 50`
      )
      .all();

    const lessonAssignments = db
      .prepare(
        `SELECT lp.id, lp.student_id, lp.lesson_id, lp.course_id, lp.assignment_submission,
                lp.assignment_score, lp.mentor_feedback, lp.updated_at,
                l.title as lesson_title, c.title as course_title,
                s.student_id as student_code, s.full_name as student_name
         FROM lesson_progress lp
         JOIN lessons l ON l.id = lp.lesson_id
         JOIN courses c ON c.id = lp.course_id
         JOIN students s ON s.id = lp.student_id
         WHERE lp.assignment_submission IS NOT NULL AND TRIM(lp.assignment_submission) != ''
         ORDER BY CASE WHEN lp.assignment_score IS NULL THEN 0 ELSE 1 END, lp.updated_at DESC
         LIMIT 50`
      )
      .all();

    res.json({ attempts, exercises, lessonAssignments });
  });

  router.post('/admin/grading/attempt/:attemptId', requireAdmin, (req: Request, res: Response) => {
    const attemptId = Number(req.params.attemptId);
    const { finalScore, mentorFeedback } = req.body ?? {};
    const scoreNum = Math.min(100, Math.max(0, Math.round(Number(finalScore))));
    if (!Number.isFinite(scoreNum)) {
      res.status(400).json({ error: 'Valid numeric score (0–100) is required.' });
      return;
    }
    const existing = db
      .prepare('SELECT id, student_id, course_id FROM assessment_attempts WHERE id = ?')
      .get(attemptId) as { id: number; student_id: number; course_id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Attempt not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE assessment_attempts
       SET final_score = ?, subjective_status = 'graded', mentor_feedback = ?, graded_by = ?, graded_at = ?
       WHERE id = ?`
    ).run(
      scoreNum,
      mentorFeedback ? String(mentorFeedback).trim().slice(0, 1500) : null,
      req.adminRow!.email,
      now,
      attemptId
    );
    db.prepare(
      'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(
      'student',
      existing.student_id,
      'Assessment Graded',
      `Your assessment submission was graded (${scoreNum}%).${mentorFeedback ? ' Feedback added.' : ''}`,
      'courses',
      existing.course_id,
      now
    );
    writeAuditLog(db, 'admin', req.adminRow!.email, 'ASSESSMENT_GRADED', 'assessment_attempt', String(attemptId), {
      finalScore: scoreNum,
    });
    res.json({ ok: true });
  });

  router.post('/admin/grading/exercise/:submissionId', requireAdmin, (req: Request, res: Response) => {
    const submissionId = Number(req.params.submissionId);
    const { score, mentorFeedback } = req.body ?? {};
    const scoreNum = Math.min(100, Math.max(0, Math.round(Number(score))));
    if (!Number.isFinite(scoreNum)) {
      res.status(400).json({ error: 'Valid numeric score (0–100) is required.' });
      return;
    }
    const existing = db
      .prepare('SELECT id, student_id, course_id FROM student_exercise_submissions WHERE id = ?')
      .get(submissionId) as { id: number; student_id: number; course_id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Submission not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE student_exercise_submissions SET status = 'reviewed', score = ?, mentor_feedback = ?, updated_at = ? WHERE id = ?`
    ).run(scoreNum, mentorFeedback ? String(mentorFeedback).trim().slice(0, 1500) : null, now, submissionId);
    db.prepare(
      'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(
      'student',
      existing.student_id,
      'Lab Exercise Reviewed',
      `Your practical exercise submission scored ${scoreNum}%.`,
      'courses',
      existing.course_id,
      now
    );
    res.json({ ok: true });
  });

  router.post('/admin/grading/lesson-assignment/:progressId', requireAdmin, (req: Request, res: Response) => {
    const progressId = Number(req.params.progressId);
    const { score, mentorFeedback } = req.body ?? {};
    const scoreNum = Math.min(100, Math.max(0, Math.round(Number(score))));
    if (!Number.isFinite(scoreNum)) {
      res.status(400).json({ error: 'Valid numeric score (0–100) is required.' });
      return;
    }
    const existing = db
      .prepare('SELECT id, student_id, course_id FROM lesson_progress WHERE id = ?')
      .get(progressId) as { id: number; student_id: number; course_id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Assignment submission not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE lesson_progress SET assignment_score = ?, mentor_feedback = ?, updated_at = ? WHERE id = ?'
    ).run(scoreNum, mentorFeedback ? String(mentorFeedback).trim().slice(0, 1500) : null, now, progressId);
    db.prepare(
      'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(
      'student',
      existing.student_id,
      'Lesson Assignment Reviewed',
      `Your lesson assignment received ${scoreNum}%.`,
      'courses',
      existing.course_id,
      now
    );
    res.json({ ok: true });
  });

  // ==================== ADMIN GEMINI AI DRAFT ASSISTANT ====================

  router.get('/admin/ai-drafts', requireAdmin, (_req, res) => {
    const draftRows = db
      .prepare(
        `SELECT d.*, c.title as course_title
         FROM ai_content_drafts d
         JOIN courses c ON c.id = d.course_id
         ORDER BY CASE WHEN d.status = 'draft' THEN 0 ELSE 1 END, d.created_at DESC
         LIMIT 40`
      )
      .all() as Array<Record<string, unknown>>;

    const rows = draftRows.map((r) => ({
      ...r,
      payload: safeJsonParse(r.payload_json, {}),
    }));
    res.json({ drafts: rows });
  });

  router.post('/admin/ai-drafts/generate', requireAdmin, async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in server environment secrets.',
      });
      return;
    }

    const { courseId, draftKind, topicPrompt, targetLevel } = req.body ?? {};
    const cId = Number(courseId);
    const course = db.prepare('SELECT id, title, short_description FROM courses WHERE id = ?').get(cId) as
      | { id: number; title: string; short_description: string }
      | undefined;

    if (!course) {
      res.status(404).json({ error: 'Select a valid course first.' });
      return;
    }

    const validKinds = new Set(['lesson', 'notebook', 'assessment', 'project_brief']);
    const cleanKind = (validKinds.has(String(draftKind)) ? String(draftKind) : 'lesson') as
      | 'lesson'
      | 'notebook'
      | 'assessment'
      | 'project_brief';
    const cleanTopic = String(topicPrompt || '').trim().slice(0, 500);
    if (cleanTopic.length < 4) {
      res.status(400).json({ error: 'Provide a clear topic prompt (min 4 characters).' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const systemInstruction =
        'You are a senior curriculum author at Bright Future Computer Training Centre. Produce accurate, structured, beginner-friendly yet technically sound educational drafts in valid JSON matching the requested schema. Include Hinglish intuition notes inside notebook chapters where helpful, clear real-world analogies, and defensive/ethical best practices. Never include job/salary guarantees or placeholder lorem ipsum.';

      const userPrompt = `Course: ${course.title} (${course.short_description})
Target Level: ${String(targetLevel || 'Beginner to Intermediate')}
Draft Type: ${cleanKind}
Topic / Objective: ${cleanTopic}

Generate a complete, detailed educational ${cleanKind} draft ready for human instructor review.`;

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: userPrompt,
        system_instruction: systemInstruction,
        response_format: getDraftSchema(cleanKind) as Record<string, unknown>,
        store: false,
      });

      const interactionObj = interaction as unknown as {
        outputs?: Array<{ type?: string; text?: string }>;
      };
      const outputs = interactionObj.outputs || [];
      const textOut = [...outputs].reverse().find((o) => o.type === 'text' && o.text)?.text;
      if (!textOut) {
        res.status(502).json({ error: 'Model returned an empty response.' });
        return;
      }

      const parsedPayload = JSON.parse(textOut) as Record<string, unknown>;
      const draftTitle = String(
        parsedPayload.title || parsedPayload.chapterTitle || cleanTopic
      ).slice(0, 180);
      const now = new Date().toISOString();

      const ins = db
        .prepare(
          `INSERT INTO ai_content_drafts (course_id, draft_kind, title, payload_json, status, created_by, created_at)
           VALUES (?, ?, ?, ?, 'draft', ?, ?)`
        )
        .run(cId, cleanKind, draftTitle, JSON.stringify(parsedPayload), req.adminRow!.email, now);

      writeAuditLog(db, 'admin', req.adminRow!.email, 'AI_DRAFT_GENERATED', 'ai_draft', String(ins.lastInsertRowid), {
        courseId: cId,
        draftKind: cleanKind,
      });

      res.json({
        ok: true,
        draft: {
          id: Number(ins.lastInsertRowid),
          course_id: cId,
          course_title: course.title,
          draft_kind: cleanKind,
          title: draftTitle,
          payload: parsedPayload,
          status: 'draft',
          created_by: req.adminRow!.email,
          created_at: now,
          published_at: null,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate AI curriculum draft.';
      res.status(502).json({ error: msg });
    }
  });

  router.put('/admin/ai-drafts/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM ai_content_drafts WHERE id = ?').get(id) as
      | { id: number; status: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Draft not found.' });
      return;
    }
    const { title, payload } = req.body ?? {};
    db.prepare('UPDATE ai_content_drafts SET title = ?, payload_json = ? WHERE id = ?').run(
      String(title || '').trim() || 'Untitled Draft',
      JSON.stringify(payload || {}),
      id
    );
    res.json({ ok: true });
  });

  router.post('/admin/ai-drafts/:id/publish', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const draft = db.prepare('SELECT * FROM ai_content_drafts WHERE id = ?').get(id) as
      | {
          id: number;
          course_id: number;
          draft_kind: 'lesson' | 'notebook' | 'assessment' | 'project_brief';
          title: string;
          payload_json: string;
          status: string;
        }
      | undefined;
    if (!draft) {
      res.status(404).json({ error: 'Draft not found.' });
      return;
    }

    const payload = safeJsonParse<Record<string, unknown>>(draft.payload_json, {});
    const moduleId = req.body?.moduleId ? Number(req.body.moduleId) : null;
    const isPaid = req.body?.isPaid ? 1 : 0;
    const publishVisible = req.body?.publishVisible === false ? 0 : 1;
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      if (draft.draft_kind === 'lesson') {
        let targetModId = moduleId;
        if (!targetModId) {
          const firstMod = db
            .prepare('SELECT id FROM modules WHERE course_id = ? ORDER BY sort_order ASC LIMIT 1')
            .get(draft.course_id) as { id: number } | undefined;
          if (!firstMod) {
            const modIns = db
              .prepare('INSERT INTO modules (course_id, title, description, sort_order, is_published, created_at) VALUES (?, ?, ?, 1, 1, ?)')
              .run(draft.course_id, 'Module 01. Studio Lessons', 'Added via Admin CMS', now);
            targetModId = Number(modIns.lastInsertRowid);
          } else {
            targetModId = firstMod.id;
          }
        }
        const maxOrder = (
          db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM lessons WHERE module_id = ?').get(targetModId) as { m: number }
        ).m;
        db.prepare(
          `INSERT INTO lessons (
            module_id, course_id, title, summary, content_markdown, practical_exercise,
            code_example, code_language, assignment_prompt, quiz_json, duration_minutes, sort_order, is_published, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)`
        ).run(
          targetModId,
          draft.course_id,
          String(payload.title || draft.title),
          String(payload.summary || ''),
          String(payload.content_markdown || ''),
          String(payload.practical_exercise || ''),
          String(payload.code_example || ''),
          String(payload.code_language || 'typescript'),
          String(payload.assignment_prompt || ''),
          Math.max(10, Number(payload.duration_minutes) || 25),
          maxOrder + 1,
          publishVisible,
          now
        );
      } else if (draft.draft_kind === 'notebook') {
        const nb = payload as unknown as NotebookChapterData;
        const firstPage = Array.isArray(nb.pages) && nb.pages[0] ? nb.pages[0] : null;
        const summaryMd = `# ${nb.chapterTitle || draft.title}\n\n${nb.subtitle || ''}\n\n${firstPage?.simpleIntro || ''}`;
        db.prepare(
          `INSERT INTO notes (
            course_id, title, description, scope, is_paid, price_inr, content_markdown,
            notebook_json, is_published, source_type, version, created_at, updated_at
          ) VALUES (?, ?, ?, 'module', ?, ?, ?, ?, ?, 'ai_approved', 1, ?, ?)`
        ).run(
          draft.course_id,
          String(nb.chapterTitle || draft.title),
          String(nb.subtitle || 'Structured classroom notebook chapter.'),
          isPaid,
          isPaid ? 100 : 0,
          summaryMd,
          JSON.stringify(nb),
          publishVisible,
          now,
          now
        );
      } else if (draft.draft_kind === 'assessment') {
        db.prepare(
          `INSERT INTO assessments (
            course_id, title, assessment_type, description, questions_json,
            passing_score, max_attempts, allow_practice_mode, is_published, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 3, 1, ?, ?)`
        ).run(
          draft.course_id,
          String(payload.title || draft.title),
          String(payload.assessment_type || 'module_test'),
          String(payload.description || ''),
          JSON.stringify(Array.isArray(payload.questions) ? payload.questions : []),
          Math.min(100, Math.max(10, Number(payload.passing_score) || 60)),
          publishVisible,
          now
        );
      } else {
        db.prepare(
          `INSERT INTO project_briefs (
            course_id, title, level, objective, skills_json, tools_json, milestones_json,
            expected_output, grading_criteria_json, estimated_hours, is_published, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          draft.course_id,
          String(payload.title || draft.title),
          String(payload.level || 'Intermediate'),
          String(payload.objective || ''),
          JSON.stringify(Array.isArray(payload.skills) ? payload.skills : []),
          JSON.stringify(Array.isArray(payload.tools) ? payload.tools : []),
          JSON.stringify(Array.isArray(payload.milestones) ? payload.milestones : []),
          String(payload.expected_output || ''),
          JSON.stringify(Array.isArray(payload.grading_criteria) ? payload.grading_criteria : []),
          Math.max(1, Number(payload.estimated_hours) || 8),
          publishVisible,
          now
        );
      }

      db.prepare("UPDATE ai_content_drafts SET status = 'published', published_at = ? WHERE id = ?").run(now, id);
      bumpContentRevision(db, {
        courseId: draft.course_id,
        entityType: draft.draft_kind,
        action: 'ai_draft_published',
      });
      writeAuditLog(db, 'admin', req.adminRow!.email, 'AI_DRAFT_PUBLISHED', 'ai_draft', String(id), {
        draftKind: draft.draft_kind,
        publishVisible,
      });
    });

    tx();
    res.json({ ok: true });
  });

  router.delete('/admin/ai-drafts/:id', requireAdmin, (req, res) => {
    db.prepare("UPDATE ai_content_drafts SET status = 'discarded' WHERE id = ?").run(Number(req.params.id));
    res.json({ ok: true });
  });
}
