import {
  DEFAULT_UPI_ID,
  DEFAULT_UPI_PAYEE,
  INITIAL_ADDITIONAL_COURSES,
  INITIAL_COURSE_DURATIONS_BY_SLUG,
  INSTITUTE_CONTACT_PHONE,
  INSTITUTE_NAME,
} from '../../shared/rules';
import { collection, db, doc, getDoc, getDocs, limit, query, writeBatch } from '../postgres/store';
import { COLLECTIONS } from './collections';
import { nowIso, safeDocId, withTimestamps } from './helpers';
import { DEFAULT_SITE_CONFIG } from './publicApi';

const STARTER_COURSES = [
  {
    id: 1,
    slug: 'programming-and-logic',
    course_code: 'BF-PROG',
    title: 'Programming & Logic',
    short_description: 'Master problem-solving, flowcharts, C/Python fundamentals, loops, functions, and clean data structures.',
    full_description: 'A hands-on foundation track covering algorithmic thinking, logic building, control structures, functions, arrays, debugging, and practical CLI projects.',
    icon_key: 'code',
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG['programming-and-logic'] || '3–6 Months',
    difficulty: 'Beginner',
    category: 'Programming',
    sort_order: 1,
  },
  {
    id: 2,
    slug: 'web-designing',
    course_code: 'BF-WEBD',
    title: 'Web Designing',
    short_description: 'Create responsive, accessible interfaces using modern HTML5, CSS3, Flexbox, Grid, and UI layout systems.',
    full_description: 'Design modern websites from wireframes to responsive production layouts with typography, color systems, CSS animations, and mobile-first workflows.',
    icon_key: 'palette',
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG['web-designing'] || '3–4 Months',
    difficulty: 'Beginner',
    category: 'Design',
    sort_order: 2,
  },
  {
    id: 3,
    slug: 'web-development',
    course_code: 'BF-WDEV',
    title: 'Web Development',
    short_description: 'Build interactive web applications with JavaScript, DOM manipulation, APIs, forms, and client state.',
    full_description: 'Move beyond static pages into dynamic web apps using modern ES6+ JavaScript, asynchronous REST API integration, validation, and browser storage.',
    icon_key: 'globe',
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG['web-development'] || '6 Months',
    difficulty: 'Intermediate',
    category: 'Development',
    sort_order: 3,
  },
  {
    id: 4,
    slug: 'full-stack-development',
    course_code: 'BF-FULL',
    title: 'Full Stack Development',
    short_description: 'End-to-end frontend, Node/Express backend APIs, PostgreSQL databases, authentication, and deployment.',
    full_description: 'Train as a complete full-stack builder with React, TypeScript, REST APIs, relational databases, authentication security, testing, and cloud deployment.',
    icon_key: 'layers',
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG['full-stack-development'] || '9–12 Months',
    difficulty: 'Advanced',
    category: 'Development',
    sort_order: 4,
  },
  {
    id: 5,
    slug: 'artificial-intelligence',
    course_code: 'BF-AI',
    title: 'Artificial Intelligence (AI)',
    short_description: 'Explore Python for AI, prompt engineering, machine learning concepts, and applied intelligent workflows.',
    full_description: 'Understand practical AI systems, data preparation, model evaluation, automation pipelines, and responsible real-world AI application building.',
    icon_key: 'sparkles',
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG['artificial-intelligence'] || '6 Months',
    difficulty: 'Intermediate',
    category: 'AI & Data',
    sort_order: 5,
  },
  {
    id: 6,
    slug: 'cyber-security',
    course_code: 'BF-CYBR',
    title: 'Cyber Security',
    short_description: 'Learn network fundamentals, web security, threat modeling, ethical defense, and safe system hardening.',
    full_description: 'Hands-on training covering security hygiene, encryption basics, OWASP risks, access control, Linux security essentials, and incident awareness.',
    icon_key: 'shield',
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG['cyber-security'] || '6 Months',
    difficulty: 'Intermediate',
    category: 'Security',
    sort_order: 6,
  },
  {
    id: 7,
    slug: 'video-editing',
    course_code: 'BF-VID',
    title: 'Video Editing',
    short_description: 'Edit engaging videos with timeline storytelling, audio mixing, color grading, captions, and motion graphics.',
    full_description: 'Practical post-production training covering cuts, transitions, sound design, lower thirds, color correction, and export workflows for web and media.',
    icon_key: 'film',
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG['video-editing'] || '3–4 Months',
    difficulty: 'Beginner',
    category: 'Media',
    sort_order: 7,
  },
  {
    id: 8,
    slug: '3d-animation',
    course_code: 'BF-3D',
    title: '3D Animation',
    short_description: 'Master 3D modeling, texturing, lighting, rigging, keyframe animation, and scene rendering fundamentals.',
    full_description: 'Build portfolio-ready 3D scenes and short animations using modeling pipelines, PBR materials, camera choreography, lighting, and rendering.',
    icon_key: 'box',
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG['3d-animation'] || '6 Months',
    difficulty: 'Intermediate',
    category: 'Media',
    sort_order: 8,
  },
];

export interface SyncStarterResult {
  coursesAdded: number;
  additionalAdded: number;
  settingsAdded: number;
}

/**
 * Non-destructive starter seed for Neon PostgreSQL.
 * Only inserts default settings, courses, and diploma programs when missing.
 */
export async function syncStarterDataToPostgres(forceCheckCourses = false): Promise<SyncStarterResult> {
  const batch = writeBatch(db);
  let coursesAdded = 0;
  let additionalAdded = 0;
  let settingsAdded = 0;
  const now = nowIso();

  const settingsToEnsure: Array<[string, string]> = [
    ['upi_id', DEFAULT_UPI_ID],
    ['upi_payee_name', DEFAULT_UPI_PAYEE],
    ['max_upload_mb', '25'],
    ['max_video_upload_mb', '50'],
    ['student_id_prefix', 'BF'],
    ['content_revision', '1'],
    [
      'site_config',
      JSON.stringify({
        ...DEFAULT_SITE_CONFIG,
        institute_name: INSTITUTE_NAME,
        contact_phone: INSTITUTE_CONTACT_PHONE,
        franchise_enabled: false,
      }),
    ],
  ];

  for (const [key, value] of settingsToEnsure) {
    const ref = doc(db, COLLECTIONS.adminSettings, key);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      batch.set(ref, { key, value, updated_at: now });
      settingsAdded += 1;
    }
  }

  const existingCoursesSnap = await getDocs(query(collection(db, COLLECTIONS.courses), limit(5)));
  if (forceCheckCourses || existingCoursesSnap.empty) {
    for (const c of STARTER_COURSES) {
      const ref = doc(db, COLLECTIONS.courses, safeDocId(String(c.id)));
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(
          ref,
          withTimestamps({
            ...c,
            status: 'active',
            publish_status: 'published',
            is_public_syllabus: 1,
            prerequisites: [],
            learning_objectives: [],
            tools_and_technologies: [],
            career_outlook: {},
            public_sections: {},
          })
        );
        coursesAdded += 1;
      }
    }
  }

  const existingAddlSnap = await getDocs(query(collection(db, COLLECTIONS.additionalCourses), limit(5)));
  if (forceCheckCourses || existingAddlSnap.empty) {
    for (let i = 0; i < INITIAL_ADDITIONAL_COURSES.length; i += 1) {
      const ac = INITIAL_ADDITIONAL_COURSES[i];
      const id = i + 1;
      const ref = doc(db, COLLECTIONS.additionalCourses, safeDocId(String(id)));
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(
          ref,
          withTimestamps({
            id,
            slug: ac.slug,
            title: ac.title,
            description: ac.short_description,
            short_description: ac.short_description,
            duration_text: ac.duration_text,
            eligibility: ac.eligibility,
            fee_text: '',
            highlights: [...ac.syllabus_highlights],
            syllabus_highlights: [...ac.syllabus_highlights],
            syllabus_highlights_json: JSON.stringify(ac.syllabus_highlights),
            sort_order: id,
            is_published: 1,
          })
        );
        additionalAdded += 1;
      }
    }
  }

  if (coursesAdded > 0 || additionalAdded > 0 || settingsAdded > 0) {
    const cCounterRef = doc(db, COLLECTIONS.counters, 'courses');
    const cCounterSnap = await getDoc(cCounterRef);
    const curC = cCounterSnap.exists() ? Number((cCounterSnap.data() as { value?: number }).value || 0) : 0;
    if (STARTER_COURSES.length > curC) batch.set(cCounterRef, { value: STARTER_COURSES.length });

    const aCounterRef = doc(db, COLLECTIONS.counters, 'additionalCourses');
    const aCounterSnap = await getDoc(aCounterRef);
    const curA = aCounterSnap.exists() ? Number((aCounterSnap.data() as { value?: number }).value || 0) : 0;
    if (INITIAL_ADDITIONAL_COURSES.length > curA) batch.set(aCounterRef, { value: INITIAL_ADDITIONAL_COURSES.length });

    await batch.commit();
  }

  return { coursesAdded, additionalAdded, settingsAdded };
}
