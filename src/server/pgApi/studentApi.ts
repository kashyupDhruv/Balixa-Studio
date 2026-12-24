import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from '../postgres/store';
import { DEFAULT_UPI_ID, DEFAULT_UPI_PAYEE } from '../../shared/rules';
import type { ActiveStudentContext } from './auth';
import { COLLECTIONS } from './collections';
import { db } from '../postgres/store';
import {
  computeDaysRemaining,
  dataUrlToBlob,
  escapeHtml,
  generateClientNumericId,
  makePrintableHtmlBlob,
  nowIso,
  parseNumberId,
  safeDocId,
  safeJsonParse,
  withTimestamps,
} from './helpers';
import { storeFileSafely } from './storageAdapter';
import type { FirestoreBlobResponse } from './adminApi';

async function readOwned(coll: string, uid: string, max = 200): Promise<Array<Record<string, unknown>>> {
  const snap = await getDocs(query(collection(db, coll), where('ownerUid', '==', uid), limit(max)));
  return snap.docs.map((d) => ({ _docId: d.id, ...(d.data() as Record<string, unknown>) }));
}

async function readCourseScoped(coll: string, courseId: number, max = 200): Promise<Array<Record<string, unknown>>> {
  const snap = await getDocs(query(collection(db, coll), where('course_id', '==', courseId), limit(max)));
  return snap.docs.map((d) => ({ _docId: d.id, ...(d.data() as Record<string, unknown>) }));
}

export async function handleStudentFirestoreRequest(
  path: string,
  method: string,
  _params: URLSearchParams,
  body: Record<string, unknown>,
  formData: FormData | undefined,
  studentCtx: ActiveStudentContext
): Promise<{ handled: boolean; data?: unknown; blob?: FirestoreBlobResponse }> {
  if (!path.startsWith('/api/student/')) return { handled: false };

  const { uid, docId, profile } = studentCtx;
  const sid = Number(profile.id);

  if (path === '/api/student/updates/status' && method === 'GET') {
    const revSnap = await getDoc(doc(db, COLLECTIONS.adminSettings, 'content_revision'));
    const notifs = await readOwned(COLLECTIONS.notifications, uid, 50);
    return {
      handled: true,
      data: {
        contentRevision: revSnap.exists() ? Number((revSnap.data() as { value?: string }).value || 1) : 1,
        unreadNotifications: notifs.filter((n) => Number(n.is_read || 0) === 0).length,
      },
    };
  }

  if (path === '/api/student/dashboard' && method === 'GET') {
    const [enrollments, coursesSnap, lessonsSnap, progress, notifs, projects, studyPlans, attempts, noteState] = await Promise.all([
      readOwned(COLLECTIONS.enrollments, uid, 50),
      getDocs(query(collection(db, COLLECTIONS.courses), limit(100))),
      getDocs(query(collection(db, COLLECTIONS.lessons), where('is_published', '==', 1), limit(500))),
      readOwned(COLLECTIONS.lessonProgress, uid, 300),
      readOwned(COLLECTIONS.notifications, uid, 100),
      readOwned(COLLECTIONS.projects, uid, 100),
      readOwned(COLLECTIONS.studyPlans, uid, 100),
      readOwned(COLLECTIONS.examAttempts, uid, 100),
      readOwned(COLLECTIONS.noteState, uid, 100),
    ]);
    const cMap = new Map(coursesSnap.docs.map((d) => [Number((d.data() as { id?: number }).id), d.data() as Record<string, unknown>]));
    const lessonsByCourse = new Map<number, number>();
    for (const ld of lessonsSnap.docs) {
      const cid = Number((ld.data() as { course_id?: number }).course_id);
      lessonsByCourse.set(cid, (lessonsByCourse.get(cid) || 0) + 1);
    }

    const activeEnrollments = enrollments.filter(
      (e) => e.enrollment_status !== 'removed' && e.enrollment_status !== 'archived'
    );

    const assignedCourses = activeEnrollments
      .map((e) => {
        const cid = Number(e.course_id);
        const c = cMap.get(cid);
        if (!c) return null;
        const total = lessonsByCourse.get(cid) || 0;
        const done = progress.filter((p) => Number(p.course_id) === cid && Number(p.completed || 0) === 1).length;
        return {
          ...c,
          estimated_duration: String(c.estimated_duration || e.course_duration || ''),
          batch_name: String(e.batch_name || ''),
          enrollment_status: String(e.enrollment_status || 'active'),
          course_start_date: String(e.course_start_date || ''),
          expected_completion_date: String(e.expected_completion_date || ''),
          completed_count: done,
          pending_count: Math.max(0, total - done),
          progress_pct: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0,
        };
      })
      .filter(Boolean);

    const assignedCourseIds = new Set(activeEnrollments.map((e) => Number(e.course_id)));
    const totalLessonsAll = Array.from(assignedCourseIds).reduce((sum, cid) => sum + (lessonsByCourse.get(cid) || 0), 0);
    const completedLessons = progress.filter(
      (p) => assignedCourseIds.has(Number(p.course_id)) && Number(p.completed || 0) === 1
    ).length;
    const completedPlans = studyPlans.filter((sp) => Number(sp.completed || 0) === 1).length;
    const totalMinutes = studyPlans.reduce((s, sp) => s + Number(sp.target_minutes || 0), 0);
    const doneMinutes = studyPlans.filter((sp) => Number(sp.completed || 0) === 1).reduce((s, sp) => s + Number(sp.target_minutes || 0), 0);

    return {
      handled: true,
      data: {
        profile: {
          ...profile,
          days_remaining: computeDaysRemaining(
            typeof profile.valid_until === 'string' ? profile.valid_until : null
          ),
        },
        summary: {
          assignedCourses: assignedCourses.length,
          completedLessons,
          pendingLessons: Math.max(0, totalLessonsAll - completedLessons),
          overallProgressPct: totalLessonsAll > 0 ? Math.min(100, Math.round((completedLessons / totalLessonsAll) * 100)) : 0,
          unreadNotifications: notifs.filter((n) => Number(n.is_read || 0) === 0).length,
          projectsTotal: projects.length,
          projectsApproved: projects.filter((p) => p.status === 'approved').length,
          projectsPending: projects.filter((p) => p.status === 'pending_review').length,
          bookmarkedNotesCount: noteState.filter((ns) => Array.isArray(ns.bookmarks) && ns.bookmarks.length > 0).length,
          pendingAssessments: attempts.filter((a) => a.subjective_status === 'pending_grading').length,
          studyPlanStats: {
            totalTasks: studyPlans.length,
            completedTasks: completedPlans,
            totalMinutes,
            completedMinutes: doneMinutes,
            completionPct: studyPlans.length > 0 ? Math.round((completedPlans / studyPlans.length) * 100) : 0,
          },
          nextRecommendedLesson: null,
        },
        courses: assignedCourses,
        recentActivity: progress
          .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
          .slice(0, 8),
      },
    };
  }

  if (path === '/api/student/sims-overview' && method === 'GET') {
    const [enrollments, coursesSnap, attendance, certs] = await Promise.all([
      readOwned(COLLECTIONS.enrollments, uid, 50),
      getDocs(query(collection(db, COLLECTIONS.courses), limit(100))),
      readOwned(COLLECTIONS.attendance, uid, 200),
      readOwned(COLLECTIONS.certificates, uid, 50),
    ]);
    const cMap = new Map(coursesSnap.docs.map((d) => [Number((d.data() as { id?: number }).id), d.data() as Record<string, unknown>]));
    const activeEnrollments = enrollments.filter(
      (e) => e.enrollment_status !== 'removed' && e.enrollment_status !== 'archived'
    );
    const totalDays = attendance.length;
    const presentDays = attendance.filter((a) => a.status === 'present').length;
    const lateDays = attendance.filter((a) => a.status === 'late').length;
    const absentDays = attendance.filter((a) => a.status === 'absent').length;
    const excusedDays = attendance.filter((a) => a.status === 'excused').length;

    return {
      handled: true,
      data: {
        enrollments: activeEnrollments.map((e) => {
          const c = cMap.get(Number(e.course_id));
          return {
            course_id: e.course_id,
            course_title: String(c?.title || e.course_title || 'Course'),
            estimated_duration: String(c?.estimated_duration || e.course_duration || ''),
            batch_name: String(e.batch_name || ''),
            course_start_date: String(e.course_start_date || ''),
            expected_completion_date: String(e.expected_completion_date || ''),
            enrollment_status: String(e.enrollment_status || 'active'),
            instructor_name: e.instructor_name || '',
            completion_status: e.completion_status || 'in_progress',
          };
        }),
        attendanceStats: {
          totalDays,
          presentDays,
          lateDays,
          absentDays,
          excusedDays,
          percentage: totalDays > 0 ? Math.round(((presentDays + lateDays) / totalDays) * 100) : 0,
        },
        certificates: certs,
        feeSummary: {
          has_plan: false,
          outstanding_inr: 0,
          net_paid_inr: 0,
        },
        siteConfig: { razorpay_enabled: false },
      },
    };
  }

  const courseDetailMatch = path.match(/^\/api\/student\/courses\/(\d+)$/);
  if (courseDetailMatch && method === 'GET') {
    const courseId = parseNumberId(courseDetailMatch[1]);
    const [courseSnap, modules, lessons, roadmaps, notes, exercises, assessments, briefs, resources, glossary, lessonProg, roadProg, subs, attempts] = await Promise.all([
      getDoc(doc(db, COLLECTIONS.courses, safeDocId(String(courseId)))),
      readCourseScoped(COLLECTIONS.modules, courseId, 100),
      readCourseScoped(COLLECTIONS.lessons, courseId, 250),
      readCourseScoped(COLLECTIONS.roadmaps, courseId, 100),
      readCourseScoped(COLLECTIONS.notes, courseId, 100),
      readCourseScoped(COLLECTIONS.assignments, courseId, 100),
      readCourseScoped(COLLECTIONS.exams, courseId, 100),
      readCourseScoped(COLLECTIONS.projectBriefs, courseId, 100),
      readCourseScoped(COLLECTIONS.resources, courseId, 100),
      readCourseScoped(COLLECTIONS.glossary, courseId, 200),
      readOwned(COLLECTIONS.lessonProgress, uid, 300),
      readOwned(COLLECTIONS.roadmapProgress, uid, 100),
      readOwned(COLLECTIONS.submissions, uid, 100),
      readOwned(COLLECTIONS.examAttempts, uid, 100),
    ]);
    if (!courseSnap.exists()) throw new Error('Course not found.');
    const rawCourse = courseSnap.data() as Record<string, unknown>;
    const normalizedCourse = {
      ...rawCourse,
      prerequisites: safeJsonParse<string[]>(rawCourse.prerequisites_json ?? rawCourse.prerequisites, []),
      learning_objectives: safeJsonParse<string[]>(rawCourse.learning_objectives_json ?? rawCourse.learning_objectives, []),
      tools_and_technologies: safeJsonParse<string[]>(rawCourse.tools_and_technologies_json ?? rawCourse.tools_and_technologies, []),
    };
    const isItemPublished = (item: Record<string, unknown>) => {
      const pub = item.publish_status;
      if (pub === 'draft' || pub === 'archived') return false;
      return Number(item.is_published ?? 1) === 1;
    };
    const progMap = new Map(lessonProg.filter((p) => Number(p.course_id) === courseId).map((p) => [Number(p.lesson_id), p]));
    const roadDone = new Set(roadProg.filter((r) => Number(r.course_id) === courseId && Number(r.completed || 0) === 1).map((r) => Number(r.stage_id)));
    const enrichedMods = modules
      .filter(isItemPublished)
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
      .map((m) => ({
        ...m,
        lessons: lessons
          .filter((l) => Number(l.module_id) === Number(m.id) && isItemPublished(l))
          .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
          .map((l) => ({
            ...l,
            attachments: Array.isArray(l.attachments) ? l.attachments : safeJsonParse<unknown[]>(l.attachments_json, []),
            progress: progMap.get(Number(l.id)) || null,
          })),
      }));

    return {
      handled: true,
      data: {
        course: normalizedCourse,
        modules: enrichedMods,
        roadmap: roadmaps
          .filter(isItemPublished)
          .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
          .map((r) => ({
            ...r,
            topics: safeJsonParse<string[]>(r.topics_json ?? r.topics, []),
            required_skills: safeJsonParse<string[]>(r.required_skills_json ?? r.required_skills, []),
            practical_tasks: safeJsonParse<string[]>(r.practical_tasks_json ?? r.practical_tasks, []),
            milestone_checkpoints: safeJsonParse<string[]>(r.milestone_checkpoints_json ?? r.milestone_checkpoints, []),
            completed: roadDone.has(Number(r.id)) ? 1 : 0,
          })),
        notes: notes.filter(isItemPublished),
        exercises: exercises
          .filter(isItemPublished)
          .map((e) => ({ ...e, submission: subs.find((s) => Number(s.exercise_id) === Number(e.id)) || null })),
        assessments: assessments
          .filter(isItemPublished)
          .map((a) => ({
            ...a,
            questions: safeJsonParse<unknown[]>(a.questions_json ?? a.questions, []),
            attempts: attempts.filter((at) => Number(at.assessment_id) === Number(a.id)),
          })),
        projectBriefs: briefs.filter((b) => b.publish_status !== 'draft' && b.publish_status !== 'archived'),
        resources: resources.filter((r) => r.publish_status !== 'draft' && r.publish_status !== 'archived'),
        glossary: glossary.filter((g) => g.publish_status !== 'draft' && g.publish_status !== 'archived'),
      },
    };
  }

  const lessonAttMatch = path.match(/^\/api\/student\/lessons\/(\d+)\/attachments\/([^/]+)$/);
  if (lessonAttMatch && method === 'GET') {
    const lessonId = parseNumberId(lessonAttMatch[1]);
    const attId = decodeURIComponent(lessonAttMatch[2]);
    const lessonSnap = await getDoc(doc(db, COLLECTIONS.lessons, safeDocId(String(lessonId))));
    if (!lessonSnap.exists()) throw new Error('Lesson not found.');
    const lessonData = lessonSnap.data() as Record<string, unknown>;
    const attachments = Array.isArray(lessonData.attachments)
      ? (lessonData.attachments as Array<Record<string, unknown>>)
      : safeJsonParse<Array<Record<string, unknown>>>(lessonData.attachments_json, []);
    const att = attachments.find((x) => String(x.id) === attId);
    if (!att) throw new Error('Attachment not found.');
    const url = String(att.url || att.data_url || '');
    if (!url) throw new Error('Attachment file is unavailable.');
    if (url.startsWith('data:')) {
      const { blob, mimeType } = dataUrlToBlob(url, String(att.mime_type || 'application/octet-stream'));
      return {
        handled: true,
        blob: { blob, contentType: mimeType, filename: String(att.filename || att.title || 'attachment') },
      };
    }
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('Unable to download external attachment.');
    const blob = await resp.blob();
    return {
      handled: true,
      blob: {
        blob,
        contentType: blob.type || String(att.mime_type || 'application/octet-stream'),
        filename: String(att.filename || att.title || 'attachment'),
      },
    };
  }

  const lessonProgMatch = path.match(/^\/api\/student\/lessons\/(\d+)\/progress$/);
  if (lessonProgMatch && method === 'POST') {
    const lessonId = parseNumberId(lessonProgMatch[1]);
    const lessonSnap = await getDoc(doc(db, COLLECTIONS.lessons, safeDocId(String(lessonId))));
    const courseId = lessonSnap.exists() ? Number((lessonSnap.data() as { course_id?: number }).course_id) : Number(body.course_id || 0);
    await setDoc(
      doc(db, COLLECTIONS.lessonProgress, `${sid}_${lessonId}`),
      withTimestamps({
        id: sid * 10000 + lessonId,
        student_id: sid,
        lesson_id: lessonId,
        course_id: courseId,
        ownerUid: uid,
        completed: body.completed ? 1 : 0,
        quiz_score: body.quiz_score ?? null,
        quiz_answers_json: body.quiz_answers ? JSON.stringify(body.quiz_answers) : null,
        assignment_submission: body.assignment_submission ?? null,
      })
    );
    return { handled: true, data: { ok: true } };
  }

  const roadmapDoneMatch = path.match(/^\/api\/student\/roadmap\/(\d+)\/complete$/);
  if (roadmapDoneMatch && method === 'POST') {
    const stageId = parseNumberId(roadmapDoneMatch[1]);
    const stageSnap = await getDoc(doc(db, COLLECTIONS.roadmaps, safeDocId(String(stageId))));
    const courseId = stageSnap.exists() ? Number((stageSnap.data() as { course_id?: number }).course_id) : Number(body.course_id || 0);
    await setDoc(
      doc(db, COLLECTIONS.roadmapProgress, `${sid}_${stageId}`),
      withTimestamps({
        student_id: sid,
        stage_id: stageId,
        course_id: courseId,
        ownerUid: uid,
        completed: body.completed === false ? 0 : 1,
        completed_at: nowIso(),
      })
    );
    return { handled: true, data: { ok: true } };
  }

  const exSubmitMatch = path.match(/^\/api\/student\/exercises\/(\d+)\/submit$/);
  if (exSubmitMatch && method === 'POST') {
    const exId = parseNumberId(exSubmitMatch[1]);
    const exSnap = await getDoc(doc(db, COLLECTIONS.assignments, safeDocId(String(exId))));
    const courseId = exSnap.exists() ? Number((exSnap.data() as { course_id?: number }).course_id) : Number(body.course_id || 0);
    await setDoc(
      doc(db, COLLECTIONS.submissions, `${sid}_${exId}`),
      withTimestamps({
        id: generateClientNumericId(),
        student_id: sid,
        exercise_id: exId,
        course_id: courseId,
        ownerUid: uid,
        submission_text: String(body.submission_text || ''),
        submission_code: String(body.submission_code || ''),
        status: 'submitted',
      })
    );
    return { handled: true, data: { ok: true } };
  }

  // ---- ASSESSMENTS ----
  const startMatch = path.match(/^\/api\/student\/assessments\/(\d+)\/start$/);
  if (startMatch && method === 'POST') {
    const assessmentId = parseNumberId(startMatch[1]);
    const snap = await getDoc(doc(db, COLLECTIONS.exams, safeDocId(String(assessmentId))));
    if (!snap.exists()) throw new Error('Assessment not found.');
    const a = snap.data() as Record<string, unknown>;
    const sessionId = generateClientNumericId();
    const sessionData = withTimestamps({
      id: sessionId,
      student_id: sid,
      assessment_id: assessmentId,
      course_id: Number(a.course_id || 0),
      ownerUid: uid,
      mode: String(body.mode || 'graded'),
      snapshot_title: String(a.title || ''),
      snapshot_questions_json: typeof a.questions_json === 'string' ? a.questions_json : JSON.stringify(a.questions || []),
      status: 'in_progress',
      started_at: nowIso(),
    });
    await setDoc(doc(db, COLLECTIONS.examSessions, safeDocId(String(sessionId))), sessionData);
    return { handled: true, data: { session: sessionData, questions: safeJsonParse(sessionData.snapshot_questions_json, []) } };
  }

  const submitMatch = path.match(/^\/api\/student\/assessments\/(\d+)\/submit$/);
  if (submitMatch && method === 'POST') {
    const assessmentId = parseNumberId(submitMatch[1]);
    const snap = await getDoc(doc(db, COLLECTIONS.exams, safeDocId(String(assessmentId))));
    if (!snap.exists()) throw new Error('Assessment not found.');
    const a = snap.data() as Record<string, unknown>;
    const questions = safeJsonParse<
      Array<{
        id?: string;
        type?: string;
        correctIndex?: number;
        correctIndices?: number[];
        answer?: string;
        correctAnswer?: string;
        topic?: string;
      }>
    >(a.questions_json ?? a.questions, []);
    const answers = (body.answers || {}) as Record<string, unknown>;
    let objectiveTotal = 0;
    let correct = 0;
    let hasSubjective = false;
    const weakTopics: string[] = [];

    questions.forEach((q, idx) => {
      const given = answers[String(q.id ?? idx)];
      const qType = String(q.type || 'mcq').toLowerCase();
      if (qType === 'subjective' || qType === 'short_answer' || qType === 'essay' || qType === 'long_answer') {
        hasSubjective = true;
        return;
      }
      objectiveTotal += 1;
      if (qType === 'multi_select' || Array.isArray(q.correctIndices)) {
        const expected = Array.isArray(q.correctIndices) ? [...q.correctIndices].map(Number).sort((x, y) => x - y) : [];
        const actual = Array.isArray(given) ? [...given].map(Number).sort((x, y) => x - y) : [];
        const ok = expected.length > 0 && expected.length === actual.length && expected.every((v, i) => v === actual[i]);
        if (ok) correct += 1;
        else if (q.topic) weakTopics.push(q.topic);
      } else if (qType === 'fill_blank' || qType === 'text' || (q.correctIndex === undefined && (q.correctAnswer || q.answer))) {
        const expected = String(q.correctAnswer ?? q.answer ?? '').trim().toLowerCase();
        const actual = String(given ?? '').trim().toLowerCase();
        if (expected && actual === expected) correct += 1;
        else if (q.topic) weakTopics.push(q.topic);
      } else if (q.correctIndex !== undefined && Number(given) === Number(q.correctIndex)) {
        correct += 1;
      } else if (q.topic) {
        weakTopics.push(q.topic);
      }
    });

    const score = objectiveTotal > 0 ? Math.round((correct / objectiveTotal) * 100) : 0;
    const subjectiveStatus = hasSubjective ? 'pending_grading' : 'none';
    const resultsPublished = hasSubjective ? 0 : 1;
    const uniqueWeakTopics = Array.from(new Set(weakTopics));
    const attemptId = generateClientNumericId();
    await setDoc(
      doc(db, COLLECTIONS.examAttempts, safeDocId(String(attemptId))),
      withTimestamps({
        id: attemptId,
        student_id: sid,
        assessment_id: assessmentId,
        course_id: Number(a.course_id || 0),
        ownerUid: uid,
        mode: String(body.mode || 'graded'),
        answers_json: JSON.stringify(answers),
        objective_score: score,
        final_score: hasSubjective ? null : score,
        weak_topics_json: JSON.stringify(uniqueWeakTopics),
        subjective_status: subjectiveStatus,
        results_published: resultsPublished,
      })
    );
    return {
      handled: true,
      data: {
        ok: true,
        id: attemptId,
        score,
        weakTopics: uniqueWeakTopics,
        subjective_status: subjectiveStatus,
        results_published: resultsPublished,
      },
    };
  }

  // ---- NOTES & ENTITLEMENTS ----
  if (path === '/api/student/notes' && method === 'GET') {
    const [notesSnap, ents, states, coursesSnap] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.notes), limit(200))),
      readOwned(COLLECTIONS.noteEntitlements, uid, 100),
      readOwned(COLLECTIONS.noteState, uid, 100),
      getDocs(query(collection(db, COLLECTIONS.courses), where('status', '==', 'active'), limit(50))),
    ]);
    const cMap = new Map(coursesSnap.docs.map((d) => [Number((d.data() as { id?: number }).id), d.data() as Record<string, unknown>]));
    const unlockedIds = new Set(ents.map((e) => Number(e.note_id || 0)));
    const unlockedCourses = new Set(ents.filter((e) => e.entitlement_type === 'course_bundle').map((e) => Number(e.course_id)));
    const notes = notesSnap.docs
      .map((d) => d.data() as Record<string, unknown>)
      .filter((n) => Number(n.is_published ?? 1) === 1)
      .map((n) => ({
        ...n,
        course_title: String(cMap.get(Number(n.course_id))?.title || 'Course'),
        is_unlocked: Number(n.is_paid || 0) === 0 || unlockedIds.has(Number(n.id)) || unlockedCourses.has(Number(n.course_id)),
        state: states.find((s) => Number(s.note_id) === Number(n.id)) || null,
      }));
    return { handled: true, data: { notes } };
  }

  const notePdfMatch = path.match(/^\/api\/student\/notes\/(\d+)\/pdf$/);
  if (notePdfMatch && method === 'GET') {
    const noteId = parseNumberId(notePdfMatch[1]);
    const [noteSnap, ents] = await Promise.all([
      getDoc(doc(db, COLLECTIONS.notes, safeDocId(String(noteId)))),
      readOwned(COLLECTIONS.noteEntitlements, uid, 100),
    ]);
    if (!noteSnap.exists()) throw new Error('Note not found.');
    const note = noteSnap.data() as Record<string, unknown>;
    if (Number(note.is_published ?? 1) !== 1 || note.publish_status === 'draft' || note.publish_status === 'archived') {
      throw new Error('This note is not published.');
    }
    const unlocked =
      Number(note.is_paid || 0) === 0 ||
      ents.some(
        (e) =>
          Number(e.note_id || 0) === noteId ||
          (e.entitlement_type === 'course_bundle' && Number(e.course_id) === Number(note.course_id))
      );
    if (!unlocked) throw new Error('Please unlock this note before downloading.');
    const dataUrl = String(note.pdf_data_url || note.pdf_url || '');
    if (!dataUrl) throw new Error('No PDF file is attached to this note yet.');
    const filename = `${String(note.title || `note_${noteId}`).replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`;
    if (dataUrl.startsWith('data:')) {
      const { blob, mimeType } = dataUrlToBlob(dataUrl, 'application/pdf');
      return { handled: true, blob: { blob, contentType: mimeType, filename } };
    }
    const resp = await fetch(dataUrl);
    if (!resp.ok) throw new Error('Unable to fetch external note PDF.');
    const blob = await resp.blob();
    return { handled: true, blob: { blob, contentType: blob.type || 'application/pdf', filename } };
  }

  const noteStateMatch = path.match(/^\/api\/student\/notes\/(\d+)\/state$/);
  if (noteStateMatch && method === 'POST') {
    const noteId = parseNumberId(noteStateMatch[1]);
    const ref = doc(db, COLLECTIONS.noteState, `${sid}_${noteId}`);
    const existingSnap = await getDoc(ref);
    const existing = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : {};
    await setDoc(
      ref,
      withTimestamps({
        student_id: sid,
        note_id: noteId,
        ownerUid: uid,
        bookmarks: Array.isArray(body.bookmarks) ? body.bookmarks : Array.isArray(existing.bookmarks) ? existing.bookmarks : [],
        highlights: Array.isArray(body.highlights) ? body.highlights : Array.isArray(existing.highlights) ? existing.highlights : [],
        last_page: body.last_page !== undefined ? Number(body.last_page) : Number(existing.last_page || 1),
        completed: body.completed !== undefined ? (body.completed ? 1 : 0) : Number(existing.completed || 0),
      }),
      { merge: true }
    );
    return { handled: true, data: { ok: true } };
  }

  if (path === '/api/student/payments/qr' && method === 'POST') {
    const upiSnap = await getDoc(doc(db, COLLECTIONS.adminSettings, 'upi_id'));
    const payeeSnap = await getDoc(doc(db, COLLECTIONS.adminSettings, 'upi_payee_name'));
    const upiId = upiSnap.exists() ? String((upiSnap.data() as { value?: string }).value || DEFAULT_UPI_ID) : DEFAULT_UPI_ID;
    const payee = payeeSnap.exists() ? String((payeeSnap.data() as { value?: string }).value || DEFAULT_UPI_PAYEE) : DEFAULT_UPI_PAYEE;
    const amount = Number(body.amountInr || 100);
    return {
      handled: true,
      data: {
        upiId,
        payeeName: payee,
        amountInr: amount,
        upiLink: `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payee)}&am=${amount}&cu=INR`,
      },
    };
  }

  if (path === '/api/student/payments' && method === 'GET') {
    const pays = await readOwned(COLLECTIONS.payments, uid, 100);
    return { handled: true, data: { payments: pays.filter((p) => p.payment_category === 'note') } };
  }

  if (path === '/api/student/payments' && method === 'POST') {
    const id = generateClientNumericId();
    let screenshotUrl = '';
    if (formData) {
      const f = formData.get('screenshot');
      if (f instanceof File && f.size > 0) {
        screenshotUrl = (await storeFileSafely(f, 'payment_proofs')).url;
      }
    }
    const payload = withTimestamps({
      id,
      student_id: sid,
      course_id: Number(formData?.get('courseId') || body.courseId || 0),
      note_id: formData?.get('noteId') || body.noteId ? Number(formData?.get('noteId') || body.noteId) : null,
      ownerUid: uid,
      payment_category: 'note',
      purchase_type: String(formData?.get('purchaseType') || body.purchaseType || 'note'),
      amount_inr: Number(formData?.get('amountInr') || body.amountInr || 100),
      amount_paise: Math.round(Number(formData?.get('amountInr') || body.amountInr || 100) * 100),
      upi_id: String(formData?.get('upiId') || body.upiId || DEFAULT_UPI_ID),
      utr: String(formData?.get('utr') || body.utr || ''),
      paid_at: nowIso(),
      screenshot_data_url: screenshotUrl,
      status: 'pending',
    });
    await setDoc(doc(db, COLLECTIONS.payments, safeDocId(String(id))), payload);
    return { handled: true, data: { ok: true, id } };
  }

  // ---- PROJECTS ----
  if (path === '/api/student/projects' && method === 'GET') {
    const projects = await readOwned(COLLECTIONS.projects, uid, 100);
    return { handled: true, data: { projects } };
  }
  if (path === '/api/student/projects' && method === 'POST') {
    const id = generateClientNumericId();
    const {
      rating: _r,
      admin_feedback: _af,
      is_public: _ip,
      reviewed_by: _rb,
      reviewed_at: _ra,
      ownerUid: _ou,
      student_id: _si,
      ...safeBody
    } = body;
    const payload = withTimestamps({
      ...safeBody,
      id,
      student_id: sid,
      course_id: Number(body.course_id || 0),
      ownerUid: uid,
      files: Array.isArray(safeBody.files) ? safeBody.files : [],
      status: body.status === 'pending_review' ? 'pending_review' : 'draft',
      is_public: 0,
    });
    await setDoc(doc(db, COLLECTIONS.projects, safeDocId(String(id))), payload);
    return { handled: true, data: { ok: true, id, projectId: id, project: payload } };
  }

  const stuProjFileDelMatch = path.match(/^\/api\/student\/projects\/(\d+)\/files\/([^/]+)$/);
  if (stuProjFileDelMatch) {
    const pid = parseNumberId(stuProjFileDelMatch[1]);
    const fileId = decodeURIComponent(stuProjFileDelMatch[2]);
    const ref = doc(db, COLLECTIONS.projects, safeDocId(String(pid)));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Project not found.');
    const proj = snap.data() as Record<string, unknown>;
    if (String(proj.ownerUid || '') !== uid && Number(proj.student_id) !== sid) {
      throw new Error('You do not have permission to access this project.');
    }
    const files = Array.isArray(proj.files) ? (proj.files as Array<Record<string, unknown>>) : [];
    if (method === 'GET') {
      const target = files.find((f) => String(f.id) === fileId);
      if (!target) throw new Error('Project file not found.');
      const url = String(target.url || target.data_url || '');
      if (!url) throw new Error('Project file content is unavailable.');
      if (url.startsWith('data:')) {
        const { blob, mimeType } = dataUrlToBlob(url, String(target.mime_type || 'application/octet-stream'));
        return {
          handled: true,
          blob: { blob, contentType: mimeType, filename: String(target.filename || target.name || 'project-file') },
        };
      }
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('Unable to download external project file.');
      const blob = await resp.blob();
      return {
        handled: true,
        blob: {
          blob,
          contentType: blob.type || String(target.mime_type || 'application/octet-stream'),
          filename: String(target.filename || target.name || 'project-file'),
        },
      };
    }
    if (method === 'DELETE') {
      const nextFiles = files.filter((f) => String(f.id) !== fileId);
      await updateDoc(ref, withTimestamps({ files: nextFiles }, false));
      return { handled: true, data: { ok: true, files: nextFiles } };
    }
  }

  const stuProjFilesMatch = path.match(/^\/api\/student\/projects\/(\d+)\/files$/);
  if (stuProjFilesMatch && method === 'POST' && formData) {
    const pid = parseNumberId(stuProjFilesMatch[1]);
    const ref = doc(db, COLLECTIONS.projects, safeDocId(String(pid)));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Project not found.');
    const proj = snap.data() as Record<string, unknown>;
    if (String(proj.ownerUid || '') !== uid && Number(proj.student_id) !== sid) {
      throw new Error('You do not have permission to upload to this project.');
    }
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) throw new Error('Select a file to upload.');
    const stored = await storeFileSafely(file, 'project_files');
    const existingFiles = Array.isArray(proj.files) ? (proj.files as Array<Record<string, unknown>>) : [];
    const newEntry = {
      id: `pf_${generateClientNumericId()}`,
      filename: file.name,
      mime_type: file.type || 'application/octet-stream',
      size: file.size,
      url: stored.url,
      uploaded_at: nowIso(),
    };
    const nextFiles = [...existingFiles, newEntry];
    await updateDoc(ref, withTimestamps({ files: nextFiles }, false));
    return { handled: true, data: { ok: true, file: newEntry, files: nextFiles } };
  }

  const stuProjMatch = path.match(/^\/api\/student\/projects\/(\d+)$/);
  if (stuProjMatch) {
    const pid = parseNumberId(stuProjMatch[1]);
    const ref = doc(db, COLLECTIONS.projects, safeDocId(String(pid)));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Project not found.');
    const existing = snap.data() as Record<string, unknown>;
    if (String(existing.ownerUid || '') !== uid && Number(existing.student_id) !== sid) {
      throw new Error('You do not have permission to modify this project.');
    }
    if (method === 'PUT') {
      const {
        rating: _r,
        admin_feedback: _af,
        is_public: _ip,
        reviewed_by: _rb,
        reviewed_at: _ra,
        ownerUid: _ou,
        student_id: _si,
        ...safeBody
      } = body;
      const nextStatus =
        body.status === 'pending_review' || body.status === 'draft'
          ? body.status
          : existing.status === 'pending_review'
            ? 'pending_review'
            : 'draft';
      await updateDoc(ref, withTimestamps({ ...safeBody, status: nextStatus }, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === 'DELETE') {
      await deleteDoc(ref);
      return { handled: true, data: { ok: true } };
    }
  }

  // ---- STUDY PLANS ----
  if (path === '/api/student/study-plans' && method === 'GET') {
    return { handled: true, data: { plans: await readOwned(COLLECTIONS.studyPlans, uid, 100) } };
  }
  if (path === '/api/student/study-plans' && method === 'POST') {
    const id = generateClientNumericId();
    await setDoc(
      doc(db, COLLECTIONS.studyPlans, safeDocId(String(id))),
      withTimestamps({ ...body, id, student_id: sid, ownerUid: uid, completed: 0 })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const planMatch = path.match(/^\/api\/student\/study-plans\/(\d+)$/);
  if (planMatch) {
    const ref = doc(db, COLLECTIONS.studyPlans, safeDocId(planMatch[1]));
    if (method === 'PUT') {
      await updateDoc(ref, withTimestamps(body, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === 'DELETE') {
      await deleteDoc(ref);
      return { handled: true, data: { ok: true } };
    }
  }

  // ---- RESOURCES & CAREER HUB ----
  if (path === '/api/student/resources-hub' && method === 'GET') {
    const [resSnap, glosSnap] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.resources), limit(200))),
      getDocs(query(collection(db, COLLECTIONS.glossary), limit(200))),
    ]);
    return {
      handled: true,
      data: {
        resources: resSnap.docs.map((d) => d.data()),
        glossary: glosSnap.docs.map((d) => d.data()),
      },
    };
  }
  if (path === '/api/student/career-hub' && method === 'GET') {
    const snap = await getDocs(query(collection(db, COLLECTIONS.careerGuides), limit(100)));
    return { handled: true, data: { guides: snap.docs.map((d) => d.data()) } };
  }

  // ---- ID CARD ----
  if (path === '/api/student/id-card' && method === 'GET') {
    const cards = await readOwned(COLLECTIONS.idCards, uid, 10);
    return { handled: true, data: { card: cards.find((c) => c.status === 'valid') || cards[0] || null } };
  }
  if (path === '/api/student/id-card/pdf' && method === 'GET') {
    const cards = await readOwned(COLLECTIONS.idCards, uid, 10);
    const card = cards.find((c) => c.status === 'valid') || cards[0];
    if (!card) throw new Error('No ID card has been issued yet.');
    const blob = makePrintableHtmlBlob(
      'Student Identity Card',
      `<div class="card"><strong>${escapeHtml(profile.full_name)}</strong><br/>ID: ${escapeHtml(profile.student_id)}<br/>Card No: ${escapeHtml(card.card_number)}<br/>Valid Until: ${escapeHtml(card.valid_until)}</div>`
    );
    return { handled: true, blob: { blob, contentType: 'text/html;charset=utf-8', filename: `My_ID_Card.html` } };
  }

  const certPdfMatch = path.match(/^\/api\/student\/certificates\/([^/]+)\/pdf$/);
  if (certPdfMatch && method === 'GET') {
    const certCode = decodeURIComponent(certPdfMatch[1]).trim();
    const certs = await readOwned(COLLECTIONS.certificates, uid, 50);
    const cert = certs.find((c) => String(c.certificate_code || '').toUpperCase() === certCode.toUpperCase());
    if (!cert) throw new Error('Certificate not found.');
    const blob = makePrintableHtmlBlob(
      'Certificate of Completion',
      `<div class="card" style="text-align:center;padding:36px 24px">
        <p style="font-size:12px;letter-spacing:2px;color:#747B86;text-transform:uppercase">Bright Future Computer Training Centre</p>
        <h2 style="font-size:26px;margin:12px 0;color:#142B50">${escapeHtml(profile.full_name)}</h2>
        <p>Student ID: <strong>${escapeHtml(profile.student_id)}</strong></p>
        <p style="margin:18px 0">has successfully completed the course</p>
        <h3 style="font-size:20px;color:#142B50">${escapeHtml(cert.course_title || 'Training Program')}</h3>
        <p style="margin-top:18px">Grade / Remark: <strong>${escapeHtml(cert.grade_remark || 'Satisfactory')}</strong></p>
        <p>Issue Date: ${escapeHtml(cert.issue_date || '')} · Certificate Code: <strong>${escapeHtml(cert.certificate_code)}</strong></p>
        <p style="margin-top:12px;font-size:12px;color:#5f6672">Status: ${escapeHtml(cert.status || 'valid')}</p>
      </div>`
    );
    return {
      handled: true,
      blob: {
        blob,
        contentType: 'text/html;charset=utf-8',
        filename: `Certificate_${certCode.replace(/[^a-zA-Z0-9_-]/g, '_')}.html`,
      },
    };
  }

  // ---- NOTIFICATIONS ----
  if (path === '/api/student/notifications' && method === 'GET') {
    const list = await readOwned(COLLECTIONS.notifications, uid, 100);
    return { handled: true, data: { notifications: list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))) } };
  }
  if (path === '/api/student/notifications/read-all' && method === 'POST') {
    const list = await readOwned(COLLECTIONS.notifications, uid, 100);
    const unread = list.filter((n) => Number(n.is_read || 0) === 0);
    if (unread.length > 0) {
      const batch = writeBatch(db);
      for (const n of unread) batch.update(doc(db, COLLECTIONS.notifications, String(n._docId)), { is_read: 1 });
      await batch.commit();
    }
    return { handled: true, data: { ok: true } };
  }
  const nReadMatch = path.match(/^\/api\/student\/notifications\/(\d+)\/read$/);
  if (nReadMatch && method === 'POST') {
    const found = await getDoc(doc(db, COLLECTIONS.notifications, safeDocId(nReadMatch[1])));
    if (found.exists()) await updateDoc(found.ref, { is_read: 1 });
    return { handled: true, data: { ok: true } };
  }

  // ---- PROFILE ----
  if (path === '/api/student/profile' && method === 'PUT') {
    await updateDoc(
      doc(db, COLLECTIONS.students, docId),
      withTimestamps(
        {
          full_name: String(body.fullName || body.full_name || profile.full_name).trim(),
          phone: String(body.phone ?? profile.phone ?? '').trim(),
        },
        false
      )
    );
    return { handled: true, data: { ok: true } };
  }

  if (path === '/api/student/photo' && method === 'POST' && formData) {
    const file = formData.get('photo') || formData.get('file');
    if (!(file instanceof File)) throw new Error('Select a photo file.');
    const stored = await storeFileSafely(file, 'student_photos');
    await updateDoc(doc(db, COLLECTIONS.students, docId), withTimestamps({ photo_data_url: stored.url }, false));
    return { handled: true, data: { ok: true, photo_url: stored.url } };
  }

  return { handled: false };
}
