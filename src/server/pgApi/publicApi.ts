import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
} from '../postgres/store';
import { INSTITUTE_CONTACT_PHONE, INSTITUTE_NAME } from '../../shared/rules';
import type { CourseItem, PublicShowcaseProject } from '../../shared/types';
import { COLLECTIONS } from './collections';
import { db } from '../postgres/store';
const OperationType = { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' } as const;
function handleFirestoreError(err: unknown, op: string, p: string): never { const msg = err instanceof Error ? err.message : String(err); throw new Error(`Database ${op} failed (${p}): ${msg}`); }
import { nowIso, safeDocId, safeJsonParse, withTimestamps } from './helpers';

export const DEFAULT_SITE_CONFIG = {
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

export async function getDefaultSiteConfig() {
  return {
    ...DEFAULT_SITE_CONFIG,
    institute_name: INSTITUTE_NAME,
    contact_phone: INSTITUTE_CONTACT_PHONE,
  };
}

export async function handlePublicFirestoreGet(path: string, params: URLSearchParams): Promise<unknown | undefined> {
  if (path === '/api/public/landing' || path === '/api/courses' || path === '/api/public/courses') {
    try {
      const [coursesSnap, projectsSnap] = await Promise.all([
        getDocs(
          query(collection(db, COLLECTIONS.courses), where('status', '==', 'active'), limit(50))
        ),
        path === '/api/public/landing'
          ? getDocs(
              query(
                collection(db, COLLECTIONS.projects),
                where('status', '==', 'approved'),
                where('is_public', '==', 1),
                limit(24)
              )
            )
          : Promise.resolve(null),
      ]);

      const courses = coursesSnap.docs
        .map((d) => d.data() as unknown as CourseItem)
        .filter((c) => c.publish_status !== 'draft' && c.publish_status !== 'archived')
        .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));

      if (path === '/api/public/courses' || path === '/api/courses') {
        const publicCourses = courses.filter((c) => Number(c.is_public_syllabus ?? 1) === 1);
        return { courses: publicCourses };
      }

      const showcase = (projectsSnap?.docs || []).map((d) => d.data() as unknown as PublicShowcaseProject);
      return { courses, showcase };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, COLLECTIONS.courses);
    }
  }

  if (path === '/api/public/site') {
    try {
      const [siteSnap, addlSnap, branchSnap, gallerySnap, coursesSnap, projectsSnap] = await Promise.all([
        getDoc(doc(db, COLLECTIONS.adminSettings, 'site_config')),
        getDocs(query(collection(db, COLLECTIONS.additionalCourses), where('is_published', '==', 1), limit(50))),
        getDocs(query(collection(db, COLLECTIONS.branches), where('is_public', '==', 1), limit(30))),
        getDocs(query(collection(db, COLLECTIONS.gallery), where('is_published', '==', 1), limit(60))),
        getDocs(query(collection(db, COLLECTIONS.courses), where('status', '==', 'active'), limit(50))),
        getDocs(
          query(
            collection(db, COLLECTIONS.projects),
            where('status', '==', 'approved'),
            where('is_public', '==', 1),
            limit(50)
          )
        ),
      ]);

      const rawSite = siteSnap.exists() ? (siteSnap.data() as { value?: string }).value : null;
      const parsedSite = rawSite ? safeJsonParse<Record<string, unknown>>(rawSite, {}) : {};
      const site = { ...(await getDefaultSiteConfig()), ...parsedSite };

      const additionalCourses = addlSnap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));

      const branches = branchSnap.docs.map((d) => d.data() as Record<string, unknown>);
      const gallery = gallerySnap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));

      return {
        site,
        additionalCourses,
        branches,
        gallery,
        stats: {
          active_students: 0,
          total_students: 0,
          main_courses_count: coursesSnap.size,
          additional_courses_count: additionalCourses.length,
          approved_projects_count: projectsSnap.size,
          issued_certificates_count: 0,
          active_batches_count: 0,
          branches_count: branches.length,
        },
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `${COLLECTIONS.adminSettings}/site_config`);
    }
  }

  const courseSlugMatch = path.match(/^\/api\/public\/courses\/([^/]+)$/);
  if (courseSlugMatch) {
    const slug = decodeURIComponent(courseSlugMatch[1]).toLowerCase();
    try {
      const courseSnap = await getDocs(
        query(collection(db, COLLECTIONS.courses), where('slug', '==', slug), where('status', '==', 'active'), limit(1))
      );
      if (courseSnap.empty) {
        throw new Error('Course not found or not published.');
      }
      const course = courseSnap.docs[0].data() as Record<string, unknown>;
      if (
        Number(course.is_public_syllabus ?? 1) === 0 ||
        course.publish_status === 'draft' ||
        course.publish_status === 'archived'
      ) {
        throw new Error('Course syllabus is not publicly visible.');
      }
      const courseId = Number(course.id);

      const [roadmapSnap, moduleSnap, lessonSnap, briefsSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.roadmaps), where('course_id', '==', courseId), where('is_published', '==', 1), limit(100))),
        getDocs(query(collection(db, COLLECTIONS.modules), where('course_id', '==', courseId), where('is_published', '==', 1), limit(100))),
        getDocs(query(collection(db, COLLECTIONS.lessons), where('course_id', '==', courseId), where('is_published', '==', 1), limit(250))),
        getDocs(query(collection(db, COLLECTIONS.projectBriefs), where('course_id', '==', courseId), limit(50))),
      ]);

      const isPublicStatus = (item: Record<string, unknown>) =>
        item.publish_status !== 'draft' && item.publish_status !== 'archived';

      const stages = roadmapSnap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .filter(isPublicStatus)
        .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));

      const lessonsByMod = new Map<number, Array<Record<string, unknown>>>();
      for (const ldoc of lessonSnap.docs) {
        const l = ldoc.data() as Record<string, unknown>;
        if (!isPublicStatus(l)) continue;
        const mid = Number(l.module_id);
        const list = lessonsByMod.get(mid) || [];
        list.push({
          id: l.id,
          module_id: l.module_id,
          course_id: l.course_id,
          title: l.title,
          summary: l.summary || '',
          duration_minutes: l.duration_minutes || 25,
          sort_order: l.sort_order || 1,
        });
        lessonsByMod.set(mid, list);
      }

      const modules = moduleSnap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .filter(isPublicStatus)
        .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
        .map((m) => ({
          ...m,
          lessons: (lessonsByMod.get(Number(m.id)) || []).sort(
            (a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)
          ),
        }));

      const publicSections = safeJsonParse<Record<string, boolean>>(course.public_sections_json, {});

      return {
        course: {
          ...course,
          prerequisites: Array.isArray(course.prerequisites)
            ? course.prerequisites
            : safeJsonParse<string[]>(course.prerequisites_json, []),
          learning_objectives: Array.isArray(course.learning_objectives)
            ? course.learning_objectives
            : safeJsonParse<string[]>(course.learning_objectives_json, []),
          tools_and_technologies: Array.isArray(course.tools_and_technologies)
            ? course.tools_and_technologies
            : safeJsonParse<string[]>(course.tools_and_technologies_json, []),
          career_outlook: safeJsonParse<Record<string, unknown>>(course.career_outlook_json, {}),
          public_sections: publicSections,
        },
        roadmap: stages.map((st) => ({
          ...st,
          topics: Array.isArray(st.topics) ? st.topics : safeJsonParse<string[]>(st.topics_json, []),
          required_skills: Array.isArray(st.required_skills)
            ? st.required_skills
            : safeJsonParse<string[]>(st.required_skills_json, []),
          practical_tasks: Array.isArray(st.practical_tasks)
            ? st.practical_tasks
            : safeJsonParse<string[]>(st.practical_tasks_json, []),
          milestone_checkpoints: Array.isArray(st.milestone_checkpoints)
            ? st.milestone_checkpoints
            : safeJsonParse<string[]>(st.milestone_checkpoints_json, []),
        })),
        modules,
        projectBriefs: briefsSnap.docs
          .map((d) => d.data() as Record<string, unknown>)
          .filter(isPublicStatus),
      };
    } catch (err) {
      if (err instanceof Error && (err.message.includes('not found') || err.message.includes('not publicly visible'))) {
        throw err;
      }
      handleFirestoreError(err, OperationType.LIST, COLLECTIONS.courses);
    }
  }

  const verifyStudentMatch = path.match(/^\/api\/public\/verify\/student\/([^/]+)$/);
  if (verifyStudentMatch) {
    const token = safeDocId(decodeURIComponent(verifyStudentMatch[1]));
    try {
      const snap = await getDoc(doc(db, COLLECTIONS.idCards, token));
      if (!snap.exists()) {
        return { valid: false, status: 'not_found', message: 'No student ID card matched this verification token.' };
      }
      const card = snap.data() as Record<string, unknown>;
      return {
        valid: card.status === 'valid',
        status: card.status,
        card: {
          card_number: card.card_number,
          student_name: card.student_name_snapshot || card.full_name || '',
          student_id: card.student_code_snapshot || card.student_id_code || '',
          primary_course_title: card.primary_course_title || '',
          batch_name: card.batch_name || '',
          issue_date: card.issue_date,
          valid_until: card.valid_until,
          status: card.status,
          revoked_reason: card.revoked_reason || null,
          photo_data_url: card.photo_data_url || null,
        },
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `${COLLECTIONS.idCards}/${token}`);
    }
  }

  if (path === '/api/public/verify/certificate') {
    const code = safeDocId((params.get('code') || '').trim().toUpperCase());
    if (!code) return { valid: false, status: 'not_found', message: 'Enter a certificate code.' };
    try {
      const snap = await getDoc(doc(db, COLLECTIONS.certificates, code));
      if (!snap.exists()) {
        return { valid: false, status: 'not_found', message: 'Certificate code not found.' };
      }
      const cert = snap.data() as Record<string, unknown>;
      return {
        valid: cert.status === 'valid',
        status: cert.status,
        certificate: {
          certificate_code: cert.certificate_code,
          student_name: cert.student_name_snapshot,
          student_code: cert.student_code_snapshot,
          course_title: cert.course_title_snapshot,
          issue_date: cert.issue_date,
          grade_remark: cert.grade_remark,
          status: cert.status,
          revoked_reason: cert.revoked_reason || null,
        },
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `${COLLECTIONS.certificates}/${code}`);
    }
  }

  return undefined;
}

export async function handlePublicFirestoreWrite(
  path: string,
  method: string,
  body: Record<string, unknown>
): Promise<unknown | undefined> {
  if (method !== 'POST') return undefined;

  if (path === '/api/public/contact') {
    const docId = `cnt_${Date.now()}_${Math.floor(Math.random() * 999)}`;
    const payload = withTimestamps({
      id: Date.now(),
      name: String(body.name || '').trim().slice(0, 160),
      email: String(body.email || '').trim().slice(0, 200),
      subject: String(body.subject || 'General Enquiry').trim().slice(0, 200),
      message: String(body.message || '').trim().slice(0, 4000),
      created_at: nowIso(),
    });
    if (!payload.message) throw new Error('Please enter a message.');
    try {
      await setDoc(doc(db, COLLECTIONS.contactInquiries, docId), payload);
      return { ok: true, message: 'Thank you. Your message has been received.' };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `${COLLECTIONS.contactInquiries}/${docId}`);
    }
  }

  if (path === '/api/public/admission-enquiry') {
    const docId = `adm_${Date.now()}_${Math.floor(Math.random() * 999)}`;
    const message = String(body.message || 'Interested in admission.').trim().slice(0, 4000);
    const payload = withTimestamps({
      id: Date.now(),
      student_name: String(body.student_name || body.name || '').trim().slice(0, 160),
      mobile: String(body.mobile || body.phone || '').trim().slice(0, 40),
      email: String(body.email || '').trim().slice(0, 200),
      interested_course: String(body.interested_course || body.course || '').trim().slice(0, 200),
      preferred_branch: String(body.preferred_branch || '').trim().slice(0, 160),
      preferred_batch: String(body.preferred_batch || '').trim().slice(0, 160),
      qualification: String(body.qualification || '').trim().slice(0, 160),
      message,
      status: 'New',
      assigned_to: '',
      follow_up_notes: '',
      is_duplicate: 0,
      created_at: nowIso(),
    });
    if (!payload.student_name || !payload.mobile) {
      throw new Error('Student name and mobile number are required.');
    }
    try {
      await setDoc(doc(db, COLLECTIONS.admissionEnquiries, docId), payload);
      return { ok: true, id: payload.id, message: 'Admission enquiry submitted successfully.' };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `${COLLECTIONS.admissionEnquiries}/${docId}`);
    }
  }

  if (path === '/api/public/franchise-enquiry') {
    const docId = `frn_${Date.now()}_${Math.floor(Math.random() * 999)}`;
    const message = String(body.message || 'Interested in franchise opportunity.').trim().slice(0, 4000);
    const payload = withTimestamps({
      id: Date.now(),
      applicant_name: String(body.applicant_name || body.name || '').trim().slice(0, 160),
      organization_name: String(body.organization_name || '').trim().slice(0, 200),
      mobile: String(body.mobile || '').trim().slice(0, 40),
      email: String(body.email || '').trim().slice(0, 200),
      city: String(body.city || '').trim().slice(0, 120),
      state: String(body.state || '').trim().slice(0, 120),
      experience: String(body.experience || '').trim().slice(0, 1000),
      message,
      status: 'New',
      admin_notes: '',
      created_at: nowIso(),
    });
    if (!payload.applicant_name || !payload.mobile) {
      throw new Error('Applicant name and mobile number are required.');
    }
    try {
      await setDoc(doc(db, COLLECTIONS.franchiseInquiries, docId), payload);
      return { ok: true, id: payload.id, message: 'Franchise enquiry submitted successfully.' };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `${COLLECTIONS.franchiseInquiries}/${docId}`);
    }
  }

  return undefined;
}

export async function handlePublicFirestoreRequest(
  path: string,
  method: string,
  params: URLSearchParams,
  body: Record<string, unknown>
): Promise<{ handled: boolean; data?: unknown }> {
  if (method === 'GET' || method === 'HEAD') {
    const data = await handlePublicFirestoreGet(path, params);
    return data !== undefined ? { handled: true, data } : { handled: false };
  }
  const data = await handlePublicFirestoreWrite(path, method, body);
  return data !== undefined ? { handled: true, data } : { handled: false };
}

