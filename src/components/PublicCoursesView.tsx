import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  FolderGit2,
  Layers,
  Lock,
  Phone,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { apiJson } from '../lib/api';
import { INSTITUTE_CONTACT_PHONE, INSTITUTE_NAME, INITIAL_ADDITIONAL_COURSES } from '../shared/rules';
import type { AdditionalCourseItem, PublicCourseDetail } from '../shared/types';
import { CourseIcon } from './CourseIcon';
import { PublicFooter, PublicHeader } from './PublicVerificationAndPages';

interface PublicCourseIndexCard {
  id: number;
  slug: string;
  public_slug: string;
  title: string;
  short_description: string;
  full_description: string;
  icon_key: string;
  estimated_duration: string;
  tools_and_technologies: string[];
  skills: string[];
  module_count: number;
  chapter_count: number;
  roadmap_stage_count: number;
  project_count: number;
  total_estimated_hours: number;
}

interface PublicCoursesViewProps {
  courseSlug?: string | null;
  previewCourse?: PublicCourseDetail | null;
  additionalCourses?: AdditionalCourseItem[];
  onNavigate?: (path: string) => void;
  onNavigateHome: () => void;
  onNavigateCoursesIndex: () => void;
  onNavigateCourseSlug: (slug: string) => void;
  onOpenLogin: (initialRole?: 'student' | 'admin') => void;
  onClosePreview?: () => void;
}

function updateSeoHeadTags(opts: { title: string; description: string; jsonLd?: Record<string, unknown> | null }) {
  if (typeof document === 'undefined') return;
  document.title = opts.title;

  const setMeta = (selector: string, attr: 'name' | 'property', key: string, content: string) => {
    let el = document.querySelector(selector) as HTMLMetaElement | null;
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.content = content;
  };

  setMeta('meta[name="description"]', 'name', 'description', opts.description);
  setMeta('meta[property="og:title"]', 'property', 'og:title', opts.title);
  setMeta('meta[property="og:description"]', 'property', 'og:description', opts.description);

  const ldId = 'bf-course-jsonld';
  const prevLd = document.getElementById(ldId);
  if (prevLd) prevLd.remove();
  if (opts.jsonLd) {
    const script = document.createElement('script');
    script.id = ldId;
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify(opts.jsonLd);
    document.head.appendChild(script);
  }
}

export const PublicCoursesView: React.FC<PublicCoursesViewProps> = ({
  courseSlug,
  previewCourse,
  additionalCourses = [],
  onNavigate,
  onNavigateHome,
  onNavigateCoursesIndex,
  onNavigateCourseSlug,
  onOpenLogin,
  onClosePreview,
}) => {
  const [indexCourses, setIndexCourses] = useState<PublicCourseIndexCard[]>([]);
  const [detail, setDetail] = useState<PublicCourseDetail | null>(previewCourse || null);
  const [loading, setLoading] = useState(!previewCourse);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);

  const [expandedStageIds, setExpandedStageIds] = useState<Record<number, boolean>>({});
  const [expandedModuleIds, setExpandedModuleIds] = useState<Record<number, boolean>>({});

  // Public Admission Enquiry Form (No email required; uses mobile + DB enquiry CRM)
  const [inqName, setInqName] = useState('');
  const [inqMobile, setInqMobile] = useState('');
  const [inqQual, setInqQual] = useState('');
  const [inqMessage, setInqMessage] = useState('');
  const [inqSending, setInqSending] = useState(false);
  const [inqFeedback, setInqFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const dipList =
    additionalCourses.length > 0
      ? additionalCourses
      : INITIAL_ADDITIONAL_COURSES.map((c, idx) => ({ id: idx + 1, ...c, is_published: true }));

  useEffect(() => {
    if (previewCourse) {
      setDetail(previewCourse);
      setLoading(false);
      setNotFoundError(null);
      const firstMod = previewCourse.modules[0];
      const firstStage = previewCourse.roadmap_stages[0];
      if (firstMod) setExpandedModuleIds({ [firstMod.id]: true });
      if (firstStage) setExpandedStageIds({ [firstStage.id]: true });
      return;
    }

    let cancelled = false;
    setLoading(true);
    setNotFoundError(null);

    if (!courseSlug) {
      apiJson<{ courses: PublicCourseIndexCard[] }>('/api/public/courses', { token: null })
        .then((res) => {
          if (cancelled) return;
          setIndexCourses(res.courses);
          setDetail(null);
          updateSeoHeadTags({
            title: `Courses & Roadmaps – ${INSTITUTE_NAME}`,
            description:
              'Explore structured beginner-to-advanced course roadmaps, complete syllabi, and career diploma courses at Bright Future Computer Training Centre.',
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'ItemList',
              name: `${INSTITUTE_NAME} Public Course Catalogue`,
              itemListElement: res.courses.map((c, idx) => ({
                '@type': 'ListItem',
                position: idx + 1,
                name: c.title,
                url: `${window.location.origin}/courses/${c.public_slug}`,
              })),
            },
          });
        })
        .catch((err) => {
          if (!cancelled) {
            setNotFoundError(err instanceof Error ? err.message : 'Unable to load public courses.');
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      apiJson<{ course: PublicCourseDetail }>(`/api/public/courses/${encodeURIComponent(courseSlug)}`, {
        token: null,
      })
        .then((res) => {
          if (cancelled) return;
          setDetail(res.course);
          const firstMod = res.course.modules[0];
          const firstStage = res.course.roadmap_stages[0];
          setExpandedModuleIds(firstMod ? { [firstMod.id]: true } : {});
          setExpandedStageIds(firstStage ? { [firstStage.id]: true } : {});
          updateSeoHeadTags({
            title: `${res.course.title} Syllabus & Roadmap – ${INSTITUTE_NAME}`,
            description: res.course.short_description.slice(0, 158),
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'Course',
              name: res.course.title,
              description: res.course.short_description,
              provider: {
                '@type': 'Organization',
                name: INSTITUTE_NAME,
              },
            },
          });
        })
        .catch((err) => {
          if (!cancelled) {
            setDetail(null);
            setNotFoundError(err instanceof Error ? err.message : 'Public course syllabus unavailable.');
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [courseSlug, previewCourse]);

  const handleInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail && !courseSlug) return;
    setInqFeedback(null);
    setInqSending(true);
    try {
      const res = await apiJson<{ ok: boolean; message: string }>('/api/public/admission-enquiry', {
        method: 'POST',
        token: null,
        body: JSON.stringify({
          studentName: inqName,
          mobile: inqMobile,
          interestedCourse: detail?.title || courseSlug || 'Computer Course',
          qualification: inqQual,
          message: inqMessage,
        }),
      });
      setInqFeedback({ type: 'ok', text: res.message });
      setInqName('');
      setInqMobile('');
      setInqQual('');
      setInqMessage('');
    } catch (err) {
      setInqFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to submit admission enquiry.',
      });
    } finally {
      setInqSending(false);
    }
  };

  const sec = detail?.public_sections || {
    show_overview: true,
    show_roadmap: true,
    show_syllabus: true,
    show_objectives: true,
    show_skills: true,
    show_prerequisites: true,
    show_tools: true,
    show_projects: true,
    show_duration: true,
    show_career: true,
  };

  const handleNav = (path: string) => {
    if (onNavigate) onNavigate(path);
    else if (path === '/') onNavigateHome();
    else if (path === '/courses') onNavigateCoursesIndex();
  };

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex flex-col">
      {!previewCourse && (
        <PublicHeader activePath="/courses" onNavigate={handleNav} onOpenLogin={onOpenLogin} />
      )}

      {previewCourse && (
        <div className="sticky top-0 z-40 px-4 py-3 bg-[#142B50] text-white border-b border-[#D6AD55]/40 flex items-center justify-between gap-4">
          <div className="text-xs">
            <span className="font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-[#D6AD55] text-[#0B1930] font-bold mr-2">
              Admin Public Preview
            </span>
            Viewing how <strong>{previewCourse.title}</strong> appears on{' '}
            <span className="font-mono text-[#D6AD55]">/courses/{previewCourse.public_slug}</span>
          </div>
          {onClosePreview && (
            <button
              type="button"
              onClick={onClosePreview}
              className="neu-btn-gold px-4 py-1.5 rounded-xl text-xs font-bold"
            >
              Exit Preview
            </button>
          )}
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-10">
        {loading && (
          <div className="space-y-6">
            <div className="h-44 rounded-3xl neu-card-static animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-52 rounded-2xl neu-card-static animate-pulse" />
              ))}
            </div>
          </div>
        )}

        {!loading && notFoundError && (
          <section className="neu-card-static rounded-3xl p-8 sm:p-12 text-center space-y-4 max-w-2xl mx-auto">
            <div className="w-12 h-12 rounded-2xl neu-inset flex items-center justify-center mx-auto text-[#142B50]">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-bold text-[#142B50]">
              Course Syllabus Unavailable or Private
            </h1>
            <p className="text-sm text-[#747B86] leading-relaxed">{notFoundError}</p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={onNavigateCoursesIndex}
                className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold"
              >
                Browse Published Courses
              </button>
              <button
                type="button"
                onClick={() => onOpenLogin('student')}
                className="neu-btn-secondary px-5 py-2.5 rounded-xl text-xs font-semibold"
              >
                Student Login
              </button>
            </div>
          </section>
        )}

        {/* PUBLIC COURSES INDEX (/courses) */}
        {!loading && !notFoundError && !courseSlug && !detail && (
          <div className="space-y-10 bx-panel-enter">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#DDE1EA] pb-6">
              <div>
                <button
                  type="button"
                  onClick={onNavigateHome}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#747B86] hover:text-[#142B50] mb-2"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  Back to Home
                </button>
                <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">
                  {INSTITUTE_NAME} CURRICULUM
                </p>
                <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#142B50] mt-1">
                  Course Roadmaps &amp; Published Syllabi
                </h1>
                <p className="text-sm text-[#747B86] mt-2 max-w-2xl">
                  Review complete beginner-to-advanced roadmaps, module topics, practical projects, and course durations without logging in.
                </p>
              </div>
              <a
                href={`tel:${INSTITUTE_CONTACT_PHONE}`}
                className="neu-btn-gold inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold shrink-0"
              >
                <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                Admissions: {INSTITUTE_CONTACT_PHONE}
              </a>
            </div>

            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold text-[#142B50]">8 Core Technology Courses</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                {indexCourses.map((c, idx) => (
                  <article key={c.id} className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-5">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="w-11 h-11 rounded-xl bg-[#142B50] text-[#D6AD55] flex items-center justify-center">
                          <CourseIcon iconKey={c.icon_key} className="w-5 h-5" />
                        </div>
                        <span className="font-mono text-xs font-semibold text-[#747B86] tabular-nums">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                      </div>

                      <h3 className="font-display text-lg font-bold text-[#142B50]">{c.title}</h3>
                      <p className="text-xs text-[#747B86] leading-relaxed line-clamp-3">{c.short_description}</p>

                      {c.tools_and_technologies.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {c.tools_and_technologies.slice(0, 4).map((tool) => (
                            <span
                              key={tool}
                              className="px-2 py-0.5 rounded-md bg-[#F1F2F6] border border-[#DDE1EA] text-[10px] font-mono text-[#142B50]"
                            >
                              {tool}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-3 pt-4 border-t border-[#EDEEF1]">
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#747B86]">
                        <span>{c.module_count} Modules · {c.chapter_count} Lessons</span>
                        <span className="font-semibold text-[#142B50]">{c.estimated_duration || `${c.total_estimated_hours}h`}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigateCourseSlug(c.public_slug)}
                        className="neu-btn-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold"
                      >
                        View Roadmap &amp; Syllabus
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </div>

            <div className="space-y-4 pt-4">
              <h2 className="font-display text-xl font-bold text-[#142B50]">
                Certificate &amp; Diploma Computer Programs
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
                {dipList.map((ac) => (
                  <div key={ac.slug} className="neu-card-static rounded-2xl p-5 space-y-2.5">
                    <span className="inline-block font-mono text-[11px] font-bold text-[#142B50] bg-[#EFE3C4]/65 px-2.5 py-0.5 rounded-lg">
                      {ac.duration_text}
                    </span>
                    <h3 className="font-display text-base font-bold text-[#142B50]">{ac.title}</h3>
                    <p className="text-xs text-[#747B86] leading-relaxed">{ac.short_description}</p>
                    <button
                      type="button"
                      onClick={() => handleNav('/admissions')}
                      className="text-xs font-semibold text-[#142B50] hover:underline pt-1"
                    >
                      Request Admission Details →
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* SINGLE COURSE PUBLIC SYLLABUS & ROADMAP DETAIL (/courses/:slug) */}
        {!loading && !notFoundError && detail && (
          <div className="space-y-10 bx-panel-enter">
            {!previewCourse && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#747B86]">
                <button type="button" onClick={onNavigateHome} className="hover:text-[#142B50]">
                  Home
                </button>
                <span aria-hidden="true">/</span>
                <button type="button" onClick={onNavigateCoursesIndex} className="hover:text-[#142B50]">
                  Courses
                </button>
                <span aria-hidden="true">/</span>
                <span className="text-[#142B50] font-semibold">{detail.title}</span>
              </div>
            )}

            <section className="neu-card-static rounded-3xl p-6 sm:p-10 space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
                <div className="space-y-4 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-3.5">
                    <div className="w-12 h-12 rounded-2xl bg-[#142B50] text-[#D6AD55] flex items-center justify-center shrink-0">
                      <CourseIcon iconKey={detail.icon_key} className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#7599C8]">
                        {INSTITUTE_NAME} · SYLLABUS &amp; ROADMAP
                      </p>
                      <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#142B50] mt-0.5">
                        {detail.title}
                      </h1>
                    </div>
                  </div>

                  <p className="text-sm sm:text-base text-[#252A32] leading-relaxed">
                    {sec.show_overview ? detail.full_description || detail.short_description : detail.short_description}
                  </p>

                  {sec.show_overview && detail.intro_markdown && (
                    <div className="neu-inset rounded-2xl p-4 text-xs sm:text-sm text-[#747B86] leading-relaxed whitespace-pre-line">
                      {detail.intro_markdown}
                    </div>
                  )}
                </div>

                <div className="w-full lg:w-80 shrink-0 neu-inset rounded-2xl p-5 space-y-4">
                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="bg-white rounded-xl p-3 border border-[#DDE1EA]">
                      <p className="font-mono text-lg font-bold text-[#142B50] tabular-nums">{detail.module_count}</p>
                      <p className="text-[11px] text-[#747B86]">Modules</p>
                    </div>
                    <div className="bg-white rounded-xl p-3 border border-[#DDE1EA]">
                      <p className="font-mono text-lg font-bold text-[#142B50] tabular-nums">{detail.chapter_count}</p>
                      <p className="text-[11px] text-[#747B86]">Chapters</p>
                    </div>
                    <div className="bg-white rounded-xl p-3 border border-[#DDE1EA]">
                      <p className="font-mono text-lg font-bold text-[#142B50] tabular-nums">{detail.roadmap_stages.length}</p>
                      <p className="text-[11px] text-[#747B86]">Roadmap Stages</p>
                    </div>
                    <div className="bg-white rounded-xl p-3 border border-[#DDE1EA]">
                      <p className="font-mono text-lg font-bold text-[#142B50] tabular-nums">{detail.projects.length}</p>
                      <p className="text-[11px] text-[#747B86]">Projects</p>
                    </div>
                  </div>

                  {sec.show_duration && detail.estimated_duration && (
                    <div className="flex items-center gap-2.5 text-xs font-semibold text-[#142B50] px-3 py-2.5 rounded-xl bg-white border border-[#DDE1EA]">
                      <Clock className="w-4 h-4 text-[#D6AD55] shrink-0" aria-hidden="true" />
                      <span>Duration: {detail.estimated_duration}</span>
                    </div>
                  )}

                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenLogin('student')}
                      className="neu-btn-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold"
                    >
                      Student Login
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <a
                      href="#enrollment-access"
                      className="neu-btn-secondary w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold"
                    >
                      Admission Enquiry
                    </a>
                  </div>
                </div>
              </div>
            </section>

            {/* Objectives, Prerequisites, Skills, Tools */}
            {(sec.show_objectives || sec.show_prerequisites || sec.show_skills || sec.show_tools) && (
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {sec.show_objectives && detail.learning_objectives.length > 0 && (
                  <div className="neu-card-static rounded-2xl p-6 space-y-3">
                    <div className="flex items-center gap-2 text-[#142B50]">
                      <ShieldCheck className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Learning Objectives</h2>
                    </div>
                    <ul className="space-y-2 text-xs sm:text-sm text-[#252A32]">
                      {detail.learning_objectives.map((obj, i) => (
                        <li key={i} className="flex items-start gap-2.5">
                          <CheckCircle2 className="w-4 h-4 text-[#142B50] shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{obj}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {sec.show_prerequisites && detail.prerequisites.length > 0 && (
                  <div className="neu-card-static rounded-2xl p-6 space-y-3">
                    <div className="flex items-center gap-2 text-[#142B50]">
                      <Layers className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Prerequisites</h2>
                    </div>
                    <ul className="space-y-2 text-xs sm:text-sm text-[#252A32]">
                      {detail.prerequisites.map((pre, i) => (
                        <li key={i} className="flex items-start gap-2.5">
                          <span className="font-mono text-xs font-bold text-[#7599C8] mt-0.5">0{i + 1}</span>
                          <span>{pre}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {sec.show_skills && detail.skills.length > 0 && (
                  <div className="neu-card-static rounded-2xl p-6 space-y-3">
                    <div className="flex items-center gap-2 text-[#142B50]">
                      <Compass className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Skills Developed</h2>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {detail.skills.map((skill) => (
                        <span key={skill} className="px-3 py-1.5 rounded-xl neu-inset text-xs font-medium text-[#142B50]">
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {sec.show_tools && detail.tools_and_technologies.length > 0 && (
                  <div className="neu-card-static rounded-2xl p-6 space-y-3">
                    <div className="flex items-center gap-2 text-[#142B50]">
                      <Wrench className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Tools &amp; Technologies</h2>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {detail.tools_and_technologies.map((tool) => (
                        <span
                          key={tool}
                          className="px-3 py-1.5 rounded-xl bg-[#142B50] text-white font-mono text-xs"
                        >
                          {tool}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Roadmap Timeline */}
            {sec.show_roadmap && detail.roadmap_stages.length > 0 && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">STEP-BY-STEP PROGRESSION</p>
                    <h2 className="font-display text-2xl font-bold text-[#142B50] mt-0.5">
                      Beginner-to-Advanced Learning Roadmap
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const allOpen = detail.roadmap_stages.every((s) => expandedStageIds[s.id]);
                      const next: Record<number, boolean> = {};
                      detail.roadmap_stages.forEach((s) => {
                        next[s.id] = !allOpen;
                      });
                      setExpandedStageIds(next);
                    }}
                    className="neu-btn-secondary px-3.5 py-1.5 rounded-xl text-xs font-semibold"
                  >
                    {detail.roadmap_stages.every((s) => expandedStageIds[s.id]) ? 'Collapse All' : 'Expand All Stages'}
                  </button>
                </div>

                <div className="relative pl-4 sm:pl-6 border-l-2 border-[#142B50]/20 space-y-4">
                  {detail.roadmap_stages.map((st, idx) => {
                    const isOpen = Boolean(expandedStageIds[st.id]);
                    return (
                      <div key={st.id} className="relative">
                        <span
                          aria-hidden="true"
                          className="w-3.5 h-3.5 rounded-full bg-[#D6AD55] border-2 border-[#142B50] absolute -left-[23px] sm:-left-[31px] top-5"
                        />
                        <div className="neu-card-static rounded-2xl overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedStageIds((prev) => ({ ...prev, [st.id]: !prev[st.id] }))
                            }
                            aria-expanded={isOpen}
                            className="w-full text-left px-5 py-4 flex items-center justify-between gap-4 hover:bg-[#F6F5F1] transition-colors"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-0.5 rounded bg-[#142B50] text-[#D6AD55] font-bold">
                                  Stage {idx + 1} · {st.stage_key.replace('_', ' ')}
                                </span>
                                <span className="font-mono text-[11px] text-[#747B86]">~{st.estimated_hours} hrs</span>
                              </div>
                              <h3 className="font-display text-base sm:text-lg font-bold text-[#142B50]">
                                {st.title}
                              </h3>
                              <p className="text-xs text-[#747B86]">{st.description}</p>
                            </div>
                            {isOpen ? (
                              <ChevronUp className="w-4 h-4 text-[#142B50] shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-[#747B86] shrink-0" />
                            )}
                          </button>

                          {isOpen && (
                            <div className="px-5 pb-5 pt-3 border-t border-[#EDEEF1] grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                              {st.topics.length > 0 && (
                                <div className="neu-inset rounded-xl p-3.5 space-y-1.5">
                                  <p className="font-bold text-[#142B50]">Topics Covered</p>
                                  <ul className="space-y-1 text-[#252A32]">
                                    {st.topics.map((t, i) => (
                                      <li key={i}>• {t}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {st.practical_tasks.length > 0 && (
                                <div className="neu-inset rounded-xl p-3.5 space-y-1.5">
                                  <p className="font-bold text-[#142B50]">Practical Labs</p>
                                  <ul className="space-y-1 text-[#252A32]">
                                    {st.practical_tasks.map((t, i) => (
                                      <li key={i}>• {t}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              <div className="neu-inset rounded-xl p-3.5 space-y-1.5">
                                <p className="font-bold text-[#142B50]">Milestones</p>
                                <ul className="space-y-1 text-[#252A32]">
                                  {st.milestone_checkpoints.map((m, i) => (
                                    <li key={i}>✓ {m}</li>
                                  ))}
                                </ul>
                                {st.linked_project_title && (
                                  <p className="pt-1 text-[11px] font-mono font-semibold text-[#142B50]">
                                    Project: {st.linked_project_title}
                                  </p>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Published Syllabus */}
            {sec.show_syllabus && detail.modules.length > 0 && (
              <section className="space-y-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">COMPLETE CURRICULUM</p>
                  <h2 className="font-display text-2xl font-bold text-[#142B50] mt-0.5">
                    Modules &amp; Chapter Syllabus
                  </h2>
                  {detail.syllabus_summary && (
                    <p className="text-xs sm:text-sm text-[#747B86] mt-1">{detail.syllabus_summary}</p>
                  )}
                </div>

                <div className="space-y-3">
                  {detail.modules.map((mod, mIdx) => {
                    const isOpen = Boolean(expandedModuleIds[mod.id]);
                    return (
                      <div key={mod.id} className="neu-card-static rounded-2xl overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedModuleIds((prev) => ({ ...prev, [mod.id]: !prev[mod.id] }))
                          }
                          aria-expanded={isOpen}
                          className="w-full text-left px-5 py-4 flex items-center justify-between gap-4 hover:bg-[#F6F5F1] transition-colors"
                        >
                          <div className="space-y-1">
                            <p className="font-mono text-[11px] font-semibold text-[#7599C8]">
                              MODULE {String(mIdx + 1).padStart(2, '0')} · {mod.chapters.length} CHAPTER(S)
                            </p>
                            <h3 className="font-display text-base sm:text-lg font-bold text-[#142B50]">
                              {mod.title}
                            </h3>
                            {mod.description && <p className="text-xs text-[#747B86]">{mod.description}</p>}
                          </div>
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4 text-[#142B50] shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[#747B86] shrink-0" />
                          )}
                        </button>

                        {isOpen && (
                          <div className="px-5 pb-4 pt-3 border-t border-[#EDEEF1] space-y-2">
                            {mod.chapters.length === 0 ? (
                              <p className="text-xs text-[#747B86] py-2">
                                Chapters are currently scheduled or being prepared.
                              </p>
                            ) : (
                              mod.chapters.map((ch, cIdx) => (
                                <div
                                  key={ch.id}
                                  className="neu-inset rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                                >
                                  <div className="space-y-0.5 max-w-3xl">
                                    <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#142B50]">
                                      <BookOpen className="w-3.5 h-3.5 text-[#7599C8] shrink-0" aria-hidden="true" />
                                      <span>
                                        {mIdx + 1}.{cIdx + 1} {ch.title}
                                      </span>
                                    </div>
                                    {ch.summary && <p className="text-xs text-[#747B86] pl-5">{ch.summary}</p>}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="font-mono text-[11px] text-[#747B86]">{ch.duration_minutes} min</span>
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-white border border-[#DDE1EA] text-[10px] font-mono text-[#142B50]">
                                      <Lock className="w-3 h-3" aria-hidden="true" />
                                      Student Portal
                                    </span>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Projects & Career Outlook */}
            {(sec.show_projects && detail.projects.length > 0) ||
            (sec.show_career && detail.career_outlook.roles.length > 0) ? (
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {sec.show_projects && detail.projects.length > 0 && (
                  <div
                    className={`${
                      sec.show_career && detail.career_outlook.roles.length > 0
                        ? 'lg:col-span-7'
                        : 'lg:col-span-12'
                    } neu-card-static rounded-2xl p-6 space-y-4`}
                  >
                    <div className="flex items-center gap-2 text-[#142B50]">
                      <FolderGit2 className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Practical Project Titles</h2>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {detail.projects.map((p) => (
                        <div key={p.id} className="neu-inset rounded-xl p-4 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#7599C8]">
                            <span className="uppercase font-bold">{p.level}</span>
                            <span>~{p.estimated_hours}h</span>
                          </div>
                          <h3 className="text-sm font-bold text-[#142B50]">{p.title}</h3>
                          <p className="text-xs text-[#747B86] leading-relaxed">{p.objective}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {sec.show_career && (detail.career_outlook.roles.length > 0 || detail.career_outlook.skills_summary) && (
                  <div
                    className={`${
                      sec.show_projects && detail.projects.length > 0 ? 'lg:col-span-5' : 'lg:col-span-12'
                    } neu-card-static rounded-2xl p-6 space-y-4`}
                  >
                    <div className="flex items-center gap-2 text-[#142B50]">
                      <Briefcase className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Career Outcomes &amp; Roles</h2>
                    </div>
                    {detail.career_outlook.skills_summary && (
                      <p className="text-xs text-[#747B86] leading-relaxed">
                        {detail.career_outlook.skills_summary}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {detail.career_outlook.roles.map((r) => (
                        <span
                          key={r}
                          className="px-3 py-1.5 rounded-xl neu-inset text-xs font-semibold text-[#142B50]"
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                    {detail.career_outlook.disclaimer && (
                      <p className="text-[11px] text-[#747B86] leading-relaxed pt-1">
                        {detail.career_outlook.disclaimer}
                      </p>
                    )}
                  </div>
                )}
              </section>
            ) : null}

            {/* Admission Enquiry Gate */}
            {!previewCourse && (
              <section
                id="enrollment-access"
                className="neu-card-static rounded-3xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8"
              >
                <div className="lg:col-span-5 space-y-4">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[#EFE3C4]/60 text-[11px] font-bold text-[#142B50]">
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    ENROLLED STUDENT LEARNING PORTAL
                  </div>
                  <h2 className="font-display text-2xl font-bold text-[#142B50]">
                    Enroll in {detail.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#747B86] leading-relaxed">
                    Full lessons, handwritten-style notebooks, A4 downloadable PDFs, code labs, online assessments, and digital Student ID cards are unlocked upon admission.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => onOpenLogin('student')}
                      className="neu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold"
                    >
                      Student Login
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <a
                      href={`tel:${INSTITUTE_CONTACT_PHONE}`}
                      className="neu-btn-gold inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold"
                    >
                      <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                      {INSTITUTE_CONTACT_PHONE}
                    </a>
                  </div>
                </div>

                <form onSubmit={handleInquiry} className="lg:col-span-7 neu-inset rounded-2xl p-5 sm:p-6 space-y-4">
                  <h3 className="font-display text-base font-bold text-[#142B50]">
                    Course Admission Enquiry Form
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="pub-inq-name" className="block text-xs font-semibold text-[#142B50] mb-1">
                        Student Name *
                      </label>
                      <input
                        id="pub-inq-name"
                        type="text"
                        required
                        value={inqName}
                        onChange={(e) => setInqName(e.target.value)}
                        placeholder="Enter full name"
                        className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="pub-inq-mob" className="block text-xs font-semibold text-[#142B50] mb-1">
                        Mobile Number *
                      </label>
                      <input
                        id="pub-inq-mob"
                        type="tel"
                        required
                        value={inqMobile}
                        onChange={(e) => setInqMobile(e.target.value)}
                        placeholder="10-digit mobile number"
                        className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                      />
                    </div>
                  </div>
                  <input
                    type="text"
                    value={inqQual}
                    onChange={(e) => setInqQual(e.target.value)}
                    placeholder="Qualification (e.g., 12th Pass / Graduate)"
                    className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                  />
                  <textarea
                    rows={3}
                    value={inqMessage}
                    onChange={(e) => setInqMessage(e.target.value)}
                    placeholder={`I would like admission details for ${detail.title}...`}
                    className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                  />
                  {inqFeedback && (
                    <div
                      role="status"
                      className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                        inqFeedback.type === 'ok'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : 'border-red-200 bg-red-50 text-red-900'
                      }`}
                    >
                      {inqFeedback.text}
                    </div>
                  )}
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={inqSending}
                      className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                    >
                      {inqSending ? 'Submitting...' : 'Submit Enquiry'}
                    </button>
                  </div>
                </form>
              </section>
            )}
          </div>
        )}
      </main>

      {!previewCourse && <PublicFooter onNavigate={handleNav} onOpenLogin={onOpenLogin} />}
    </div>
  );
};
