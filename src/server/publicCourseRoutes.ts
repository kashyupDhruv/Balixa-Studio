import type Database from 'better-sqlite3';
import type express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  DEFAULT_PUBLIC_SECTIONS,
  isContentVisibleToStudent,
  resolveDbSlugCandidates,
  sanitizeRichTextInput,
  toPublicCourseSlug,
} from '../shared/rules';
import type {
  PublicCourseDetail,
  PublicCourseRoadmapStageSummary,
  PublicCourseSectionsConfig,
  PublishStatus,
} from '../shared/types';
import { bumpContentRevision, logContentOperation, recordContentVersion } from './cmsRoutes';
import { writeAuditLog } from './db';
import { safeJsonParse } from './learningRoutes';

function parsePublicSections(raw: unknown): PublicCourseSectionsConfig {
  const parsed = safeJsonParse<Partial<PublicCourseSectionsConfig>>(raw, {});
  return {
    show_overview: parsed.show_overview !== false,
    show_roadmap: parsed.show_roadmap !== false,
    show_syllabus: parsed.show_syllabus !== false,
    show_objectives: parsed.show_objectives !== false,
    show_skills: parsed.show_skills !== false,
    show_prerequisites: parsed.show_prerequisites !== false,
    show_tools: parsed.show_tools !== false,
    show_projects: parsed.show_projects !== false,
    show_duration: parsed.show_duration !== false,
    show_career: parsed.show_career !== false,
  };
}

export function buildPublicCourseDetail(
  db: Database.Database,
  courseRow: Record<string, unknown>,
  options?: { isAdminPreview?: boolean }
): PublicCourseDetail | null {
  const now = new Date();
  const isPreview = Boolean(options?.isAdminPreview);

  if (!isPreview) {
    if (String(courseRow.status) !== 'active') return null;
    if (Number(courseRow.is_public_syllabus ?? 1) !== 1) return null;
    if (
      !isContentVisibleToStudent(
        {
          is_published: String(courseRow.status) === 'active' ? 1 : 0,
          publish_status: (courseRow.publish_status as string | null | undefined) || 'published',
          scheduled_at: (courseRow.scheduled_at as string | null | undefined) || null,
        },
        now
      )
    ) {
      return null;
    }
  }

  const courseId = Number(courseRow.id);
  const sections = parsePublicSections(courseRow.public_sections_json);

  const rawModules = db
    .prepare(
      `SELECT id, title, description, sort_order, is_published, publish_status, scheduled_at
       FROM modules WHERE course_id = ? ORDER BY sort_order ASC, id ASC`
    )
    .all(courseId) as Array<Record<string, unknown>>;

  const visibleModules = rawModules.filter((m) =>
    isPreview
      ? true
      : isContentVisibleToStudent(
          {
            is_published: Number(m.is_published ?? 1),
            publish_status: (m.publish_status as string | null | undefined) || null,
            scheduled_at: (m.scheduled_at as string | null | undefined) || null,
          },
          now
        )
  );

  let totalChapterMinutes = 0;
  let chapterCount = 0;

  // Strictly project ONLY chapter titles, short summaries, and estimated minutes (NO lesson body, code, notes, quizzes)
  const publicModules = visibleModules.map((m) => {
    const rawLessons = db
      .prepare(
        `SELECT id, title, summary, duration_minutes, sort_order, is_published, publish_status, scheduled_at
         FROM lessons WHERE module_id = ? ORDER BY sort_order ASC, id ASC`
      )
      .all(m.id) as Array<Record<string, unknown>>;

    const chapters = rawLessons
      .filter((l) =>
        isPreview
          ? true
          : isContentVisibleToStudent(
              {
                is_published: Number(l.is_published ?? 1),
                publish_status: (l.publish_status as string | null | undefined) || null,
                scheduled_at: (l.scheduled_at as string | null | undefined) || null,
              },
              now
            )
      )
      .map((l) => {
        const mins = Number(l.duration_minutes || 25);
        totalChapterMinutes += mins;
        chapterCount += 1;
        return {
          id: Number(l.id),
          title: String(l.title || ''),
          summary: String(l.summary || ''),
          duration_minutes: mins,
          sort_order: Number(l.sort_order || 1),
        };
      });

    return {
      id: Number(m.id),
      title: String(m.title || ''),
      description: String(m.description || ''),
      sort_order: Number(m.sort_order || 1),
      chapters,
    };
  });

  const rawStages = db
    .prepare(
      `SELECT id, stage_key, title, description, sort_order, estimated_hours, topics_json,
              required_skills_json, practical_tasks_json, milestone_checkpoints_json,
              linked_project_title, is_published, publish_status, scheduled_at
       FROM course_roadmap_stages WHERE course_id = ? ORDER BY sort_order ASC, id ASC`
    )
    .all(courseId) as Array<Record<string, unknown>>;

  const visibleStages: PublicCourseRoadmapStageSummary[] = rawStages
    .filter((s) =>
      isPreview
        ? true
        : isContentVisibleToStudent(
            {
              is_published: Number(s.is_published ?? 1),
              publish_status: (s.publish_status as string | null | undefined) || null,
              scheduled_at: (s.scheduled_at as string | null | undefined) || null,
            },
            now
          )
    )
    .map((s) => ({
      id: Number(s.id),
      stage_key: s.stage_key as PublicCourseRoadmapStageSummary['stage_key'],
      title: String(s.title || ''),
      description: String(s.description || ''),
      sort_order: Number(s.sort_order || 1),
      estimated_hours: Number(s.estimated_hours || 4),
      topics: safeJsonParse<string[]>(s.topics_json, []),
      required_skills: safeJsonParse<string[]>(s.required_skills_json, []),
      practical_tasks: safeJsonParse<string[]>(s.practical_tasks_json, []),
      milestone_checkpoints: safeJsonParse<string[]>(s.milestone_checkpoints_json, []),
      linked_project_title: s.linked_project_title ? String(s.linked_project_title) : null,
    }));

  const rawBriefs = db
    .prepare(
      `SELECT id, title, level, objective, skills_json, tools_json, estimated_hours,
              is_published, publish_status, scheduled_at
       FROM project_briefs WHERE course_id = ? ORDER BY id ASC`
    )
    .all(courseId) as Array<Record<string, unknown>>;

  const publicProjects = rawBriefs
    .filter((p) =>
      isPreview
        ? true
        : isContentVisibleToStudent(
            {
              is_published: Number(p.is_published ?? 1),
              publish_status: (p.publish_status as string | null | undefined) || null,
              scheduled_at: (p.scheduled_at as string | null | undefined) || null,
            },
            now
          )
    )
    .map((p) => ({
      id: Number(p.id),
      title: String(p.title || ''),
      level: String(p.level || 'Beginner'),
      objective: String(p.objective || ''),
      skills: safeJsonParse<string[]>(p.skills_json, []),
      tools: safeJsonParse<string[]>(p.tools_json, []),
      estimated_hours: Number(p.estimated_hours || 8),
    }));

  const customTools = safeJsonParse<string[]>(courseRow.tools_and_technologies_json, []);
  const derivedTools = Array.from(
    new Set([
      ...customTools,
      ...publicProjects.flatMap((p) => p.tools),
    ])
  ).filter(Boolean);

  const derivedSkills = Array.from(
    new Set([
      ...visibleStages.flatMap((st) => st.required_skills),
      ...publicProjects.flatMap((p) => p.skills),
    ])
  ).filter(Boolean);

  const totalRoadmapHours = visibleStages.reduce((sum, st) => sum + (Number(st.estimated_hours) || 0), 0);
  const totalEstimatedHours =
    totalRoadmapHours > 0 ? totalRoadmapHours : Math.max(4, Math.round(totalChapterMinutes / 60));

  const configuredDuration = String(courseRow.estimated_duration || '').trim();
  const estimatedDuration =
    configuredDuration || `${totalEstimatedHours} Hours (${Math.max(4, Math.ceil(totalEstimatedHours / 6))} Weeks Self-Paced)`;

  const prerequisites = safeJsonParse<string[]>(courseRow.prerequisites_json, []);
  const learningObjectives = safeJsonParse<string[]>(courseRow.learning_objectives_json, []);
  const careerOutlook = safeJsonParse<{
    disclaimer: string;
    roles: string[];
    skills_summary: string;
  }>(courseRow.career_outlook_json, {
    disclaimer: '',
    roles: [],
    skills_summary: '',
  });

  // Never expose fields whose public section toggle is disabled when non-preview visitor requests the course
  return {
    id: courseId,
    slug: String(courseRow.slug),
    public_slug: toPublicCourseSlug(String(courseRow.slug)),
    title: String(courseRow.title),
    short_description: String(courseRow.short_description || ''),
    full_description: sections.show_overview || isPreview ? String(courseRow.full_description || '') : '',
    intro_markdown: sections.show_overview || isPreview ? String(courseRow.intro_markdown || '') : '',
    syllabus_summary: sections.show_syllabus || isPreview ? String(courseRow.syllabus_summary || '') : '',
    estimated_duration: sections.show_duration || isPreview ? estimatedDuration : '',
    prerequisites: sections.show_prerequisites || isPreview ? prerequisites : [],
    learning_objectives: sections.show_objectives || isPreview ? learningObjectives : [],
    tools_and_technologies: sections.show_tools || isPreview ? derivedTools : [],
    skills: sections.show_skills || isPreview ? derivedSkills : [],
    career_outlook:
      sections.show_career || isPreview
        ? careerOutlook
        : { disclaimer: '', roles: [], skills_summary: '' },
    icon_key: String(courseRow.icon_key || 'code'),
    public_sections: sections,
    modules: sections.show_syllabus || isPreview ? publicModules : [],
    roadmap_stages: sections.show_roadmap || isPreview ? visibleStages : [],
    projects: sections.show_projects || isPreview ? publicProjects : [],
    module_count: publicModules.length,
    chapter_count: chapterCount,
    total_estimated_hours: totalEstimatedHours,
    is_preview: isPreview || undefined,
  };
}

export function registerPublicCourseRoutes(
  router: express.Router,
  db: Database.Database,
  requireAdmin: RequestHandler
): void {
  // Public Courses Index (No Login Required; returns ONLY published public courses)
  router.get('/public/courses', (_req, res) => {
    const now = new Date();
    const rows = db
      .prepare(
        `SELECT * FROM courses
         WHERE status = 'active' AND COALESCE(is_public_syllabus, 1) = 1
         ORDER BY is_core_catalogue DESC, sort_order ASC, id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const courses = rows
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
      .map((c) => {
        const detail = buildPublicCourseDetail(db, c, { isAdminPreview: false });
        if (!detail) return null;
        return {
          id: detail.id,
          slug: detail.slug,
          public_slug: detail.public_slug,
          title: detail.title,
          short_description: detail.short_description,
          full_description: detail.full_description,
          icon_key: detail.icon_key,
          estimated_duration: detail.estimated_duration,
          tools_and_technologies: detail.tools_and_technologies.slice(0, 6),
          skills: detail.skills.slice(0, 6),
          module_count: detail.module_count,
          chapter_count: detail.chapter_count,
          roadmap_stage_count: detail.roadmap_stages.length,
          project_count: detail.projects.length,
          total_estimated_hours: detail.total_estimated_hours,
        };
      })
      .filter(Boolean);

    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({ courses });
  });

  // Public Single Course Syllabus & Roadmap (No Login Required)
  router.get('/public/courses/:slug', (req, res) => {
    const candidates = resolveDbSlugCandidates(String(req.params.slug || ''));
    const placeholders = candidates.map(() => '?').join(',');
    const courseRow = db
      .prepare(`SELECT * FROM courses WHERE lower(slug) IN (${placeholders}) LIMIT 1`)
      .get(...candidates) as Record<string, unknown> | undefined;

    if (!courseRow) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json({ error: 'Public course syllabus not found.' });
      return;
    }

    const detail = buildPublicCourseDetail(db, courseRow, { isAdminPreview: false });
    if (!detail) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json({ error: 'This course syllabus is currently unpublished or private.' });
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({ course: detail });
  });

  // Admin: Preview Public Course Page before publishing (never cached)
  router.get('/admin/courses/:id/public-preview', requireAdmin, (req: Request, res: Response) => {
    const courseId = Number(req.params.id);
    const courseRow = db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId) as
      | Record<string, unknown>
      | undefined;
    if (!courseRow) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const detail = buildPublicCourseDetail(db, courseRow, { isAdminPreview: true });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ course: detail });
  });

  // Admin: Update Public Course Visibility, Schedule, Duration, Tools & Section Controls
  router.put('/admin/courses/:id/public-settings', requireAdmin, (req: Request, res: Response) => {
    const courseId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }

    const {
      status,
      publishStatus,
      scheduledAt,
      isPublicSyllabus,
      estimatedDuration,
      toolsAndTechnologies,
      publicSections,
      changeSummary,
    } = req.body ?? {};

    const nextStatus =
      status === 'draft' || status === 'archived' || status === 'active'
        ? status
        : String(existing.status || 'active');

    const nextPublishStatus: PublishStatus =
      publishStatus === 'draft' ||
      publishStatus === 'scheduled' ||
      publishStatus === 'published' ||
      publishStatus === 'archived'
        ? publishStatus
        : nextStatus === 'active'
          ? 'published'
          : nextStatus === 'archived'
            ? 'archived'
            : 'draft';

    const nextScheduledAt =
      nextPublishStatus === 'scheduled' && scheduledAt ? String(scheduledAt).trim() : null;
    const nextPublicFlag =
      isPublicSyllabus !== undefined
        ? isPublicSyllabus
          ? 1
          : 0
        : Number(existing.is_public_syllabus ?? 1);
    const nextDuration =
      estimatedDuration !== undefined
        ? sanitizeRichTextInput(String(estimatedDuration).trim()).slice(0, 120)
        : String(existing.estimated_duration || '');

    const nextTools = Array.isArray(toolsAndTechnologies)
      ? toolsAndTechnologies.map((t) => String(t).trim()).filter(Boolean).slice(0, 40)
      : safeJsonParse<string[]>(existing.tools_and_technologies_json, []);

    const prevSections = parsePublicSections(existing.public_sections_json);
    const nextSections: PublicCourseSectionsConfig = publicSections
      ? {
          ...DEFAULT_PUBLIC_SECTIONS,
          ...prevSections,
          ...publicSections,
        }
      : prevSections;

    const now = new Date().toISOString();
    const adminEmail = req.adminRow!.email;
    const nextVersion = Number(existing.version || 1) + 1;

    db.prepare(
      `UPDATE courses
       SET status = ?, publish_status = ?, scheduled_at = ?, is_public_syllabus = ?,
           estimated_duration = ?, tools_and_technologies_json = ?, public_sections_json = ?,
           version = ?, updated_by = ?, updated_at = ?,
           published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ?) ELSE published_at END,
           published_by = CASE WHEN ? = 'published' THEN ? ELSE published_by END
       WHERE id = ?`
    ).run(
      nextStatus,
      nextPublishStatus,
      nextScheduledAt,
      nextPublicFlag,
      nextDuration,
      JSON.stringify(nextTools),
      JSON.stringify(nextSections),
      nextVersion,
      adminEmail,
      now,
      nextPublishStatus,
      now,
      nextPublishStatus,
      adminEmail,
      courseId
    );

    recordContentVersion(db, {
      entityType: 'course',
      entityId: courseId,
      actorEmail: adminEmail,
      changeSummary: String(changeSummary || 'Updated public syllabus visibility & roadmap display settings'),
      markPublished: nextPublishStatus === 'published',
    });
    bumpContentRevision(db, {
      courseId,
      entityType: 'course',
      entityId: courseId,
      action: 'public_settings_updated',
    });
    logContentOperation(db, {
      operation: 'update_public_course_settings',
      status: 'success',
      entityType: 'course',
      entityId: courseId,
      actorEmail: adminEmail,
      message: `Public syllabus=${nextPublicFlag}, status=${nextStatus}, publishStatus=${nextPublishStatus}`,
    });
    writeAuditLog(db, 'admin', adminEmail, 'COURSE_PUBLIC_SETTINGS_UPDATED', 'course', String(courseId), {
      status: nextStatus,
      publishStatus: nextPublishStatus,
      isPublicSyllabus: nextPublicFlag === 1,
    });

    res.json({ ok: true });
  });
}
