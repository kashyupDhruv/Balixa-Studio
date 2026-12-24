import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { PLATFORM_CAREER_GUIDES } from './curriculum/careerAndGlossary';
import { ENGINEERING_COURSES } from './curriculum/engineeringCourses';
import { FRONTIER_COURSES } from './curriculum/frontierCourses';
import type { CourseCurriculumBundle } from './curriculum/types';
import { hashPassword, setRuntimeSigningSecret } from './security';

const ALL_CORE_COURSES: CourseCurriculumBundle[] = [...ENGINEERING_COURSES, ...FRONTIER_COURSES];

export function syncCatalogueAndSeedInitialData(db: Database.Database): void {
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const coreSlugs = ALL_CORE_COURSES.map((c) => c.slug);

    // Non-destructively archive any non-core legacy courses instead of deleting historical records
    const placeholders = coreSlugs.map(() => '?').join(',');
    db.prepare(
      `UPDATE courses SET status = 'archived', is_core_catalogue = 0, updated_at = ? WHERE slug NOT IN (${placeholders})`
    ).run(now, ...coreSlugs);

    const upsertCourse = db.prepare(`
      INSERT INTO courses (
        slug, title, short_description, full_description, icon_key, sort_order,
        status, is_core_catalogue, intro_markdown, prerequisites_json,
        learning_objectives_json, syllabus_summary, career_outlook_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET
        title = excluded.title,
        icon_key = excluded.icon_key,
        sort_order = excluded.sort_order,
        status = 'active',
        is_core_catalogue = 1,
        intro_markdown = CASE WHEN courses.intro_markdown = '' THEN excluded.intro_markdown ELSE courses.intro_markdown END,
        prerequisites_json = CASE WHEN courses.prerequisites_json = '[]' OR courses.prerequisites_json = '' THEN excluded.prerequisites_json ELSE courses.prerequisites_json END,
        learning_objectives_json = CASE WHEN courses.learning_objectives_json = '[]' OR courses.learning_objectives_json = '' THEN excluded.learning_objectives_json ELSE courses.learning_objectives_json END,
        syllabus_summary = CASE WHEN courses.syllabus_summary = '' THEN excluded.syllabus_summary ELSE courses.syllabus_summary END,
        career_outlook_json = CASE WHEN courses.career_outlook_json = '{}' OR courses.career_outlook_json = '' THEN excluded.career_outlook_json ELSE courses.career_outlook_json END,
        updated_at = excluded.updated_at
    `);

    const courseIdBySlug = new Map<string, number>();

    for (const c of ALL_CORE_COURSES) {
      upsertCourse.run(
        c.slug,
        c.title,
        c.short_description,
        c.full_description,
        c.icon_key,
        c.sort_order,
        c.intro_markdown,
        JSON.stringify(c.prerequisites),
        JSON.stringify(c.learning_objectives),
        c.syllabus_summary,
        JSON.stringify(c.career_outlook),
        now,
        now
      );

      const row = db.prepare('SELECT id FROM courses WHERE slug = ?').get(c.slug) as { id: number };
      const courseId = row.id;
      courseIdBySlug.set(c.slug, courseId);

      // Additive, idempotent module & lesson seeding (preserves existing module/lesson IDs & progress)
      let firstModuleId: number | null = null;
      let firstLessonId: number | null = null;

      c.modules.forEach((m, mIdx) => {
        const existingMod = db
          .prepare('SELECT id FROM modules WHERE course_id = ? AND title = ?')
          .get(courseId, m.title) as { id: number } | undefined;

        let moduleId: number;
        if (existingMod) {
          moduleId = existingMod.id;
        } else {
          const modRes = db
            .prepare(
              'INSERT INTO modules (course_id, title, description, sort_order, is_published, created_at) VALUES (?, ?, ?, ?, 1, ?)'
            )
            .run(courseId, m.title, m.description, mIdx + 1, now);
          moduleId = Number(modRes.lastInsertRowid);
        }
        if (firstModuleId === null) firstModuleId = moduleId;

        m.lessons.forEach((l, lIdx) => {
          const existingLesson = db
            .prepare('SELECT id FROM lessons WHERE module_id = ? AND title = ?')
            .get(moduleId, l.title) as { id: number } | undefined;

          let lessonId: number;
          if (existingLesson) {
            lessonId = existingLesson.id;
          } else {
            const lessonRes = db
              .prepare(
                `INSERT INTO lessons (
                  module_id, course_id, title, summary, content_markdown, video_url,
                  practical_exercise, code_example, code_language, diagram_svg,
                  assignment_prompt, quiz_json, duration_minutes, sort_order, is_published, created_at
                ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
              )
              .run(
                moduleId,
                courseId,
                l.title,
                l.summary,
                l.content_markdown,
                l.practical_exercise,
                l.code_example,
                l.code_language,
                l.diagram_svg,
                l.assignment_prompt,
                JSON.stringify(l.quiz),
                l.duration_minutes,
                lIdx + 1,
                now
              );
            lessonId = Number(lessonRes.lastInsertRowid);
          }
          if (firstLessonId === null) firstLessonId = lessonId;
        });
      });

      // Collect ordered lesson IDs across modules for deterministic roadmap gating
      const orderedLessons = db
        .prepare(
          `SELECT l.id
           FROM lessons l
           JOIN modules m ON m.id = l.module_id
           WHERE l.course_id = ?
           ORDER BY m.sort_order ASC, l.sort_order ASC, l.id ASC`
        )
        .all(courseId) as Array<{ id: number }>;
      const orderedLessonIds = orderedLessons.map((r) => r.id);

      // Notes & Structured Handwritten Notebooks (preserve existing IDs & entitlements)
      for (const n of c.notes) {
        const existingNote = db
          .prepare('SELECT id, notebook_json FROM notes WHERE course_id = ? AND title = ?')
          .get(courseId, n.title) as { id: number; notebook_json: string | null } | undefined;

        const notebookStr = JSON.stringify(n.notebook_data);
        if (existingNote) {
          if (!existingNote.notebook_json) {
            db.prepare('UPDATE notes SET notebook_json = ? WHERE id = ?').run(notebookStr, existingNote.id);
          }
        } else {
          db.prepare(
            `INSERT INTO notes (
              course_id, module_id, lesson_id, title, description, scope, is_paid, price_inr,
              content_markdown, notebook_json, pdf_storage_path, is_published, source_type, version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 'seed', 1, ?, ?)`
          ).run(
            courseId,
            n.scope === 'module' || n.scope === 'lesson' ? firstModuleId : null,
            n.scope === 'lesson' ? firstLessonId : null,
            n.title,
            n.description,
            n.scope,
            n.is_paid,
            n.price_inr,
            n.content_markdown,
            notebookStr,
            now,
            now
          );
        }
      }

      // Interactive Learning Roadmap Stages
      const roadmapCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM course_roadmap_stages WHERE course_id = ?').get(courseId) as {
          cnt: number;
        }
      ).cnt;
      if (roadmapCount === 0) {
        const insStage = db.prepare(`
          INSERT INTO course_roadmap_stages (
            course_id, stage_key, title, description, sort_order, estimated_hours,
            topics_json, required_skills_json, practical_tasks_json, milestone_checkpoints_json,
            required_lesson_ids_json, min_assessment_score, linked_project_title, next_action_label, is_published, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `);
        c.roadmapStages.forEach((stage, sIdx) => {
          const mappedLessonIds = stage.required_lesson_indices
            .map((idx) => orderedLessonIds[idx])
            .filter((id): id is number => typeof id === 'number');
          insStage.run(
            courseId,
            stage.stage_key,
            stage.title,
            stage.description,
            sIdx + 1,
            stage.estimated_hours,
            JSON.stringify(stage.topics),
            JSON.stringify(stage.required_skills),
            JSON.stringify(stage.practical_tasks),
            JSON.stringify(stage.milestone_checkpoints),
            JSON.stringify(mappedLessonIds),
            stage.min_assessment_score,
            stage.linked_project_title,
            stage.next_action_label,
            now
          );
        });
      }

      // Practice Exercises & Guided Labs
      const exerciseCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM practice_exercises WHERE course_id = ?').get(courseId) as {
          cnt: number;
        }
      ).cnt;
      if (exerciseCount === 0) {
        const insEx = db.prepare(`
          INSERT INTO practice_exercises (
            course_id, module_id, lesson_id, title, difficulty, sandbox_type,
            instructions_markdown, steps_json, starter_code, solution_code, challenge_prompt, is_published, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `);
        for (const ex of c.exercises) {
          insEx.run(
            courseId,
            firstModuleId,
            firstLessonId,
            ex.title,
            ex.difficulty,
            ex.sandbox_type,
            ex.instructions_markdown,
            JSON.stringify(ex.steps),
            ex.starter_code,
            ex.solution_code,
            ex.challenge_prompt,
            now
          );
        }
      }

      // Assessments (Chapter Quizzes, Module Tests, Final Exams)
      const assessmentCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM assessments WHERE course_id = ?').get(courseId) as { cnt: number }
      ).cnt;
      if (assessmentCount === 0) {
        const insAssess = db.prepare(`
          INSERT INTO assessments (
            course_id, module_id, title, assessment_type, description, questions_json,
            passing_score, max_attempts, allow_practice_mode, is_published, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
        `);
        for (const a of c.assessments) {
          insAssess.run(
            courseId,
            a.assessment_type === 'final_exam' ? null : firstModuleId,
            a.title,
            a.assessment_type,
            a.description,
            JSON.stringify(a.questions),
            a.passing_score,
            a.max_attempts,
            now
          );
        }
      }

      // Guided Project Briefs
      const briefCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM project_briefs WHERE course_id = ?').get(courseId) as { cnt: number }
      ).cnt;
      if (briefCount === 0) {
        const insBrief = db.prepare(`
          INSERT INTO project_briefs (
            course_id, title, level, objective, skills_json, tools_json, milestones_json,
            expected_output, grading_criteria_json, estimated_hours, is_published, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `);
        for (const pb of c.projectBriefs) {
          insBrief.run(
            courseId,
            pb.title,
            pb.level,
            pb.objective,
            JSON.stringify(pb.skills),
            JSON.stringify(pb.tools),
            JSON.stringify(pb.milestones),
            pb.expected_output,
            JSON.stringify(pb.grading_criteria),
            pb.estimated_hours,
            now
          );
        }
      }

      // Course Resource Library
      const resourceCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM course_resources WHERE course_id = ?').get(courseId) as { cnt: number }
      ).cnt;
      if (resourceCount === 0) {
        const insRes = db.prepare(`
          INSERT INTO course_resources (
            course_id, title, resource_type, summary, content_markdown, external_url, is_published, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
        `);
        for (const resItem of c.resources) {
          insRes.run(
            courseId,
            resItem.title,
            resItem.resource_type,
            resItem.summary,
            resItem.content_markdown,
            resItem.external_url,
            now
          );
        }
      }

      // Course Technical Glossary
      const glossaryCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM glossary_terms WHERE course_id = ?').get(courseId) as { cnt: number }
      ).cnt;
      if (glossaryCount === 0) {
        const insTerm = db.prepare(`
          INSERT INTO glossary_terms (course_id, term, definition, hinglish_note, example_usage, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const gt of c.glossary) {
          insTerm.run(courseId, gt.term, gt.definition, gt.hinglish_note, gt.example_usage, now);
        }
      }

      // Course-specific Career Roadmap Guide
      const courseGuideCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM career_guides WHERE course_id = ?').get(courseId) as { cnt: number }
      ).cnt;
      if (courseGuideCount === 0) {
        db.prepare(
          `INSERT INTO career_guides (course_id, category, title, content_markdown, qa_json, sort_order, created_at)
           VALUES (?, 'Career Roadmap', ?, ?, ?, 1, ?)`
        ).run(
          courseId,
          c.careerGuide.title,
          c.careerGuide.content_markdown,
          JSON.stringify(c.careerGuide.qa_items),
          now
        );
      }
    }

    // Platform-wide Career & Placement Preparation Guides (course_id IS NULL)
    const platformGuideCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM career_guides WHERE course_id IS NULL').get() as { cnt: number }
    ).cnt;
    if (platformGuideCount === 0) {
      const insPlatformGuide = db.prepare(`
        INSERT INTO career_guides (course_id, category, title, content_markdown, qa_json, sort_order, created_at)
        VALUES (NULL, ?, ?, ?, ?, ?, ?)
      `);
      for (const g of PLATFORM_CAREER_GUIDES) {
        insPlatformGuide.run(g.category, g.title, g.content_markdown, JSON.stringify(g.qa_items), g.sort_order, now);
      }
    }

    // Seed starter student records ONLY if no students exist yet (preserves existing data 100%)
    const existingStudents = (db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number }).cnt;
    if (existingStudents === 0) {
      const demoPass = process.env.SEED_STUDENT_PASS || 'Balixa@2026';
      const defaultHash = hashPassword(demoPass);

      const s1 = db
        .prepare(
          `INSERT INTO students (student_id, full_name, email, phone, avatar_url, password_hash, must_change_password, status, valid_from, valid_until, created_at, updated_at)
           VALUES ('BX-2026-001', 'Aarav Mehta', 'aarav.mehta@example.edu', '+91-98100-00101', NULL, ?, 0, 'active', '2026-01-01', '2027-06-30', ?, ?)`
        )
        .run(defaultHash, now, now);
      const s1Id = Number(s1.lastInsertRowid);

      const s2 = db
        .prepare(
          `INSERT INTO students (student_id, full_name, email, phone, avatar_url, password_hash, must_change_password, status, valid_from, valid_until, created_at, updated_at)
           VALUES ('BX-2026-002', 'Priya Nair', 'priya.nair@example.edu', '+91-98100-00102', NULL, ?, 1, 'active', '2026-02-01', '2027-06-30', ?, ?)`
        )
        .run(defaultHash, now, now);
      const s2Id = Number(s2.lastInsertRowid);

      const s3 = db
        .prepare(
          `INSERT INTO students (student_id, full_name, email, phone, avatar_url, password_hash, must_change_password, status, valid_from, valid_until, created_at, updated_at)
           VALUES ('BX-2026-003', 'Rohan Verma', 'rohan.verma@example.edu', '+91-98100-00103', NULL, ?, 0, 'active', '2025-01-01', '2026-01-15', ?, ?)`
        )
        .run(defaultHash, now, now);
      const s3Id = Number(s3.lastInsertRowid);

      const fullStackId = courseIdBySlug.get('full-stack-development')!;
      const aiId = courseIdBySlug.get('artificial-intelligence-ai')!;
      const cyberId = courseIdBySlug.get('cyber-security')!;
      const animId = courseIdBySlug.get('3d-animation')!;
      const progId = courseIdBySlug.get('programming-and-logic')!;
      const webDesId = courseIdBySlug.get('web-designing')!;

      const enrollStmt = db.prepare(
        'INSERT OR IGNORE INTO enrollments (student_id, course_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)'
      );
      for (const cid of [progId, fullStackId, aiId, cyberId]) {
        enrollStmt.run(s1Id, cid, 'system_seed', now);
      }
      for (const cid of [webDesId, animId]) {
        enrollStmt.run(s2Id, cid, 'system_seed', now);
      }
      enrollStmt.run(s3Id, progId, 'system_seed', now);

      const firstLesson = db
        .prepare('SELECT id, course_id FROM lessons WHERE course_id = ? ORDER BY sort_order ASC LIMIT 1')
        .get(progId) as { id: number; course_id: number } | undefined;
      if (firstLesson) {
        db.prepare(
          'INSERT OR IGNORE INTO lesson_progress (student_id, lesson_id, course_id, completed, quiz_score, updated_at) VALUES (?, ?, ?, 1, 100, ?)'
        ).run(s1Id, firstLesson.id, firstLesson.course_id, now);
      }

      db.prepare(
        'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
      ).run(
        'student',
        s1Id,
        'Courses Assigned',
        'You have been enrolled in Programming & Logic, Full Stack Development, Artificial Intelligence (AI), and Cyber Security.',
        'courses',
        fullStackId,
        now
      );

      // Seed 4 curated Student Creations showcase projects (approved & marked public by admin)
      const existingProjects = (db.prepare('SELECT COUNT(*) as cnt FROM student_projects').get() as { cnt: number }).cnt;
      if (existingProjects === 0) {
        const insertProj = db.prepare(`
          INSERT INTO student_projects (
            student_id, course_id, title, short_description, full_details, category,
            technologies_json, thumbnail_path, demo_video_url, github_url, live_url,
            status, is_public, public_consent, anonymous_author, submitted_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'approved', 1, 1, ?, ?, ?, ?)
        `);

        insertProj.run(
          s1Id,
          fullStackId,
          'Monolith Grid Telemetry Engine',
          'Real-time distributed build pipeline visualizer with zero-latency WebSocket event logs and SQLite audit persistence.',
          'Engineered a full-stack architecture featuring parameterized SQLite storage, responsive grid visualization, and deterministic state replay for student build pipelines.',
          'Full-Stack Applications',
          JSON.stringify(['TypeScript', 'React', 'Express', 'SQLite']),
          '/src/assets/images/showcase_fullstack_arch_1797513357843.jpg',
          'https://github.com/balixa-showcase/monolith-grid',
          'https://monolith-grid.example.dev',
          0,
          now,
          now,
          now
        );

        insertProj.run(
          s1Id,
          aiId,
          'Prism RAG Citation Verifier',
          'Grounded retrieval assistant that indexes technical PDFs and validates every claim against exact page citations.',
          'Built a hybrid lexical-semantic retrieval layer with strict JSON schema verification and automated evaluation benchmarks across 120 test queries.',
          'AI / ML Projects',
          JSON.stringify(['Python', 'TypeScript', 'Vector Search', 'Embeddings']),
          '/src/assets/images/showcase_ai_neural_1797513355852.jpg',
          'https://github.com/balixa-showcase/prism-rag',
          null,
          1,
          now,
          now,
          now
        );

        insertProj.run(
          s2Id,
          animId,
          'Obsidian Kinetic Torus Study',
          'Hard-surface subdivision study exploring anodized metallic roughness and three-point monochrome rim lighting.',
          'Created a clean quad-topology mechanical torus rig with physically based anisotropic shaders and 60fps orbital turntable camera motion.',
          '3D Models & Animation',
          JSON.stringify(['Blender', 'PBR Shaders', 'Cycles', 'Compositor']),
          '/src/assets/images/showcase_3d_motion_1797513358384.jpg',
          null,
          null,
          0,
          now,
          now,
          now
        );

        insertProj.run(
          s1Id,
          cyberId,
          'VaultGuard File Signature Inspector',
          'Automated upload firewall verifying binary magic bytes, archive traversal bounds, and polyglot file headers.',
          'Developed a defensive upload inspection module and threat-model audit suite capable of blocking disguised executables and path-traversal payloads.',
          'Cybersecurity Reports & Tools',
          JSON.stringify(['Node.js', 'Cryptography', 'Magic Bytes', 'OWASP']),
          '/src/assets/images/showcase_cyber_audit_1797513358416.jpg',
          'https://github.com/balixa-showcase/vaultguard',
          null,
          0,
          now,
          now,
          now
        );
      }
    }

    // Seed default weekly study planner tasks for Aarav (BX-2026-001) if he has 0 tasks
    const aarav = db.prepare("SELECT id FROM students WHERE student_id = 'BX-2026-001'").get() as
      | { id: number }
      | undefined;
    if (aarav) {
      const planCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM student_study_plans WHERE student_id = ?').get(aarav.id) as {
          cnt: number;
        }
      ).cnt;
      if (planCount === 0) {
        const progId = courseIdBySlug.get('programming-and-logic') || null;
        const fullStackId = courseIdBySlug.get('full-stack-development') || null;
        const aiId = courseIdBySlug.get('artificial-intelligence-ai') || null;
        const insPlan = db.prepare(`
          INSERT INTO student_study_plans (student_id, course_id, day_of_week, focus_topic, target_minutes, completed, notes, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        insPlan.run(
          aarav.id,
          progId,
          'Mon',
          'Review Big-O & Recursion Handwritten Notebook',
          45,
          1,
          'Bookmarked recurrence table on Page 2.',
          now
        );
        insPlan.run(
          aarav.id,
          fullStackId,
          'Wed',
          'Build Parameterized Ownership Route in Sandbox',
          60,
          0,
          'Focus on SQL injection defense and RBAC.',
          now
        );
        insPlan.run(
          aarav.id,
          aiId,
          'Fri',
          'Complete Cosine Similarity & RAG Quiz',
          45,
          0,
          'Target >= 80% before unlocking intermediate stage.',
          now
        );
        insPlan.run(
          aarav.id,
          fullStackId,
          'Sat',
          'Draft Issue Tracker Project Brief Milestones',
          90,
          0,
          'Prepare schema + screenshots for project review.',
          now
        );
      }

      // Seed initial Fee Ledger plans only if fee_accounts is currently empty (non-destructive)
      const feeCount = (db.prepare('SELECT COUNT(*) as cnt FROM fee_accounts').get() as { cnt: number }).cnt;
      if (feeCount === 0) {
        const priya = db.prepare("SELECT id FROM students WHERE student_id = 'BX-2026-002'").get() as
          | { id: number }
          | undefined;

        // Aarav: ₹28,000 base + ₹2,000 reg = ₹30,000 total; ₹10,000 paid -> ₹20,000 remaining (33.33%)
        const acc1 = db
          .prepare(
            `INSERT INTO fee_accounts (student_id, base_fee_paise, registration_fee_paise, due_date, notes, updated_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'system_seed', ?, ?)`
          )
          .run(aarav.id, 2800000, 200000, '2026-12-30', 'Full Stack + AI Track Standard Plan (3 Installments)', now, now);
        const acc1Id = Number(acc1.lastInsertRowid);

        const insInst = db.prepare(
          `INSERT INTO fee_installments (fee_account_id, student_id, installment_number, title, amount_paise, due_date, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'system_seed', ?, ?)`
        );
        insInst.run(acc1Id, aarav.id, 1, 'Admission & Module 1 Installment', 1000000, '2026-02-01', now, now);
        insInst.run(acc1Id, aarav.id, 2, 'Mid-Term Milestone Installment', 1000000, '2026-12-30', now, now);
        insInst.run(acc1Id, aarav.id, 3, 'Final Capstone & Certification Installment', 1000000, '2027-02-15', now, now);

        db.prepare(
          `INSERT INTO fee_payments (
            fee_account_id, student_id, amount_paise, payment_method, entry_source, reference_no,
            paid_at, status, receipt_number, student_note, admin_remark, verified_by, verified_at,
            previous_outstanding_paise, new_outstanding_paise, created_at
          ) VALUES (?, ?, ?, 'upi', 'admin_entry', ?, ?, 'approved', ?, ?, ?, 'Bright Future Admin Desk', ?, ?, ?, ?)`
        ).run(
          acc1Id,
          aarav.id,
          1000000,
          'UPI604829104821',
          '2026-01-18',
          'BX-REC-2026-0001',
          'First installment via UPI',
          'Verified against studio settlement ledger.',
          '2026-01-18T11:30:00.000Z',
          3000000,
          2000000,
          '2026-01-18T11:30:00.000Z'
        );

        if (priya) {
          // Priya: ₹22,000 base + ₹1,500 reg - ₹3,500 scholarship = ₹20,000 payable; ₹0 verified paid + ₹5,000 pending verification
          const acc2 = db
            .prepare(
              `INSERT INTO fee_accounts (student_id, base_fee_paise, registration_fee_paise, due_date, notes, updated_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'system_seed', ?, ?)`
            )
            .run(priya.id, 2200000, 150000, '2026-11-30', 'Design & 3D Studio Cohort with Merit Scholarship', now, now);
          const acc2Id = Number(acc2.lastInsertRowid);

          db.prepare(
            `INSERT INTO fee_adjustments (fee_account_id, student_id, adjustment_type, amount_paise, description, created_by, created_at)
             VALUES (?, ?, 'scholarship', ?, 'Portfolio Merit Scholarship Grant', 'system_seed', ?)`
          ).run(acc2Id, priya.id, 350000, now);

          insInst.run(acc2Id, priya.id, 1, 'First Installment (Design Foundations)', 1000000, '2026-03-01', now, now);
          insInst.run(acc2Id, priya.id, 2, 'Second Installment (3D Pipeline)', 1000000, '2027-01-15', now, now);

          db.prepare(
            `INSERT INTO fee_payments (
              fee_account_id, student_id, amount_paise, payment_method, entry_source, reference_no,
              paid_at, status, receipt_number, student_note, created_at
            ) VALUES (?, ?, ?, 'bank_transfer', 'student_claim', ?, ?, 'pending', NULL, ?, ?)`
          ).run(
            acc2Id,
            priya.id,
            500000,
            'NEFT260302BX019',
            '2026-12-15',
            'Partial transfer for Installment 1',
            now
          );
        }
      }
    }

    // Set exact initial editable durations on the 8 main courses ONLY if empty
    const durations: Record<string, string> = {
      'programming-and-logic': '6 months',
      'web-designing': '6 months',
      'web-development': '9 months',
      'full-stack-development': '12 months',
      'artificial-intelligence-ai': '9 months',
      'cyber-security': '18 months',
      'video-editing': '6 months',
      '3d-animation': '6 months',
    };
    const updateDur = db.prepare(
      "UPDATE courses SET estimated_duration = ? WHERE slug = ? AND COALESCE(estimated_duration, '') = ''"
    );
    for (const [slug, dur] of Object.entries(durations)) {
      updateDur.run(dur, slug);
    }

    // Seed initial Additional Courses (CCA, DCA, Tally with GST, ADCA, ADITSM) if table is empty
    const addCount = (db.prepare('SELECT COUNT(*) as cnt FROM additional_courses').get() as { cnt: number }).cnt;
    if (addCount === 0) {
      const insAdd = db.prepare(
        `INSERT INTO additional_courses (
          slug, title, short_description, duration_text, eligibility,
          syllabus_highlights_json, fee_info, sort_order, is_published, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      );
      const initialAdditional = [
        {
          slug: 'cca',
          title: 'CCA (Certificate in Computer Applications)',
          short_description: 'Fundamental computer literacy, Windows file systems, office productivity documents, spreadsheets, and safe internet workflows.',
          duration_text: '3 months',
          eligibility: 'Beginners & school learners',
          highlights: ['Computer Fundamentals & OS', 'Word Processing & Formatting', 'Spreadsheets & Formulas', 'Presentations & Internet Safety'],
        },
        {
          slug: 'dca',
          title: 'DCA (Diploma in Computer Applications)',
          short_description: 'Structured six-month diploma spanning computer architecture, office automation suites, relational databases, and introductory web tools.',
          duration_text: '6 months',
          eligibility: '10th / 12th pass or beginners',
          highlights: ['OS & Hardware Basics', 'MS Office Productivity', 'Database & SQL Intro', 'Internet & Digital Documentation'],
        },
        {
          slug: 'tally-with-gst',
          title: 'Tally with GST',
          short_description: 'Practical computerized accounting, vouchers, inventory control, ledger reconciliation, TDS basics, and GST billing workflows.',
          duration_text: '3 months',
          eligibility: 'Commerce learners & accounts aspirants',
          highlights: ['Accounting Principles & Ledgers', 'Voucher Entry & Inventory', 'GST Billing & Returns', 'Payroll & Financial Reports'],
        },
        {
          slug: 'adca',
          title: 'ADCA (Advanced Diploma in Computer Applications)',
          short_description: 'Comprehensive one-year diploma covering computing foundations, accounting tools, desktop publishing, web basics, and practical lab projects.',
          duration_text: '12 months',
          eligibility: '10th / 12th pass learners',
          highlights: ['Complete DCA Modules', 'Tally Prime & Accounting', 'Desktop Publishing & Graphics', 'Web Design & Coding Basics'],
        },
        {
          slug: 'aditsm',
          title: 'ADITSM (Advanced Diploma in IT & Systems Management)',
          short_description: 'Applied hardware troubleshooting, operating system administration, LAN networking, security hygiene, and systems management lab work.',
          duration_text: '12 months',
          eligibility: 'IT support & systems aspirants',
          highlights: ['PC Hardware Diagnostics', 'Windows & Linux Administration', 'Networking & Switching Basics', 'System Security & Backups'],
        },
      ];
      initialAdditional.forEach((ac, idx) => {
        insAdd.run(
          ac.slug,
          ac.title,
          ac.short_description,
          ac.duration_text,
          ac.eligibility,
          JSON.stringify(ac.highlights),
          'Contact institute desk (9992369151) for batch fee details',
          idx + 1,
          now,
          now
        );
      });
    }

    // Non-destructive brand copy normalization for previously seeded editorial text
    db.prepare(
      `UPDATE courses
       SET career_outlook_json = REPLACE(career_outlook_json, 'BALIXA STUDIO', 'Bright Future Computer Training Centre')
       WHERE career_outlook_json LIKE '%BALIXA STUDIO%'`
    ).run();
    db.prepare(
      `UPDATE career_guides
       SET content_markdown = REPLACE(content_markdown, 'BALIXA STUDIO', 'Bright Future Computer Training Centre')
       WHERE content_markdown LIKE '%BALIXA STUDIO%'`
    ).run();
    db.prepare(
      `UPDATE notes
       SET notebook_json = REPLACE(notebook_json, 'BALIXA STUDIO', 'Bright Future Computer Training Centre')
       WHERE notebook_json LIKE '%BALIXA STUDIO%'`
    ).run();
  });

  tx();

  // Ensure a persistent signing secret exists in SQLite system_config so serverless instances share the exact same key
  const existingSecret = db
    .prepare("SELECT value FROM system_config WHERE key = 'session_signing_secret'")
    .get() as { value: string } | undefined;
  if (existingSecret?.value && existingSecret.value.length >= 16) {
    setRuntimeSigningSecret(existingSecret.value);
  } else {
    const generated = crypto.randomBytes(32).toString('hex');
    db.prepare(
      `INSERT OR IGNORE INTO system_config (key, value, updated_at) VALUES ('session_signing_secret', ?, ?)`
    ).run(generated, now);
    const loaded = db
      .prepare("SELECT value FROM system_config WHERE key = 'session_signing_secret'")
      .get() as { value: string } | undefined;
    if (loaded?.value) {
      setRuntimeSigningSecret(loaded.value);
    }
  }
}
