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
  Mail,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { apiJson } from '../lib/api';
import type { PublicCourseDetail } from '../shared/types';
import { BalixaLogo } from './BalixaLogo';
import { CourseIcon } from './CourseIcon';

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

  const canonicalHref = window.location.origin + window.location.pathname;
  let canonical = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = canonicalHref;

  const ldId = 'balixa-course-jsonld';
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

  // Enrollment / Access Inquiry Form
  const [inqName, setInqName] = useState('');
  const [inqEmail, setInqEmail] = useState('');
  const [inqMessage, setInqMessage] = useState('');
  const [inqSending, setInqSending] = useState(false);
  const [inqFeedback, setInqFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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
            title: 'Courses & Roadmaps – BALIXA STUDIO',
            description:
              'Explore structured beginner-to-advanced course roadmaps, complete published syllabi, tools, and capstone projects across 8 tracks at BALIXA STUDIO.',
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'ItemList',
              name: 'BALIXA STUDIO Public Course Catalogue',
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
            title: `${res.course.title} Syllabus & Roadmap – BALIXA STUDIO`,
            description: res.course.short_description.slice(0, 158),
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'Course',
              name: res.course.title,
              description: res.course.short_description,
              provider: {
                '@type': 'Organization',
                name: 'BALIXA STUDIO',
              },
            },
          });
        })
        .catch((err) => {
          if (!cancelled) {
            setDetail(null);
            setNotFoundError(err instanceof Error ? err.message : 'Public course syllabus unavailable.');
            updateSeoHeadTags({
              title: 'Course Unavailable – BALIXA STUDIO',
              description: 'The requested public course syllabus is unavailable or private.',
              jsonLd: null,
            });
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
      const res = await apiJson<{ ok: boolean; message: string }>('/api/public/contact', {
        method: 'POST',
        token: null,
        body: JSON.stringify({
          name: inqName,
          email: inqEmail,
          subject: `Course Access Request: ${detail?.title || courseSlug || 'BALIXA STUDIO'}`,
          message: inqMessage,
        }),
      });
      setInqFeedback({ type: 'ok', text: res.message });
      setInqName('');
      setInqEmail('');
      setInqMessage('');
    } catch (err) {
      setInqFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to send inquiry right now.',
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

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#F5F5F5] flex flex-col">
      {/* Top Navigation */}
      {!previewCourse && (
        <header className="sticky top-3 z-40 px-4 sm:px-6 lg:px-8 pointer-events-none">
          <div className="max-w-7xl mx-auto pointer-events-auto">
            <div className="liquid-glass-floating rounded-2xl h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={onNavigateHome}
                className="flex items-center gap-3 whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-xl"
              >
                <BalixaLogo size={32} />
                <span className="font-display text-sm sm:text-base font-bold tracking-[0.14em] text-white">
                  BALIXA STUDIO
                </span>
              </button>

              <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-[#BFC3C9]" aria-label="Course Public Navigation">
                <button type="button" onClick={onNavigateHome} className="hover:text-white transition-colors">
                  Home
                </button>
                <button
                  type="button"
                  onClick={onNavigateCoursesIndex}
                  className={`transition-colors ${!courseSlug ? 'text-white font-semibold' : 'hover:text-white'}`}
                >
                  All Courses &amp; Syllabi
                </button>
                {detail && (
                  <a href="#enrollment-access" className="hover:text-white transition-colors">
                    Get Course Access
                  </a>
                )}
              </nav>

              <button
                type="button"
                onClick={() => onOpenLogin('student')}
                className="neu-btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
              >
                Student Login
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>
      )}

      {previewCourse && (
        <div className="sticky top-0 z-40 px-4 py-3 bg-[#101014]/95 border-b border-white/15 flex items-center justify-between gap-4">
          <div className="text-xs text-[#F5F5F5]">
            <span className="font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-white/10 text-white mr-2">
              Admin Public Preview
            </span>
            Viewing how <strong className="text-white">{previewCourse.title}</strong> renders on{' '}
            <span className="font-mono text-[#BFC3C9]">/courses/{previewCourse.public_slug}</span>
          </div>
          {onClosePreview && (
            <button
              type="button"
              onClick={onClosePreview}
              className="neu-btn-primary px-4 py-1.5 rounded-xl text-xs font-semibold"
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
          <section className="liquid-glass rounded-3xl p-8 sm:p-12 text-center space-y-4 max-w-2xl mx-auto">
            <div className="w-12 h-12 rounded-2xl neu-inset flex items-center justify-center mx-auto text-white">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-bold text-white">
              Course Syllabus Unavailable or Private
            </h1>
            <p className="text-sm text-[#BFC3C9] leading-relaxed">{notFoundError}</p>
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
                className="neu-btn-secondary px-5 py-2.5 rounded-xl text-xs font-medium"
              >
                Student Login
              </button>
            </div>
          </section>
        )}

        {/* PUBLIC COURSES INDEX (/courses) */}
        {!loading && !notFoundError && !courseSlug && !detail && (
          <div className="space-y-8 bx-panel-enter">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-6">
              <div>
                <button
                  type="button"
                  onClick={onNavigateHome}
                  className="inline-flex items-center gap-1.5 text-xs text-[#BFC3C9] hover:text-white mb-3"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  Back to Home
                </button>
                <p className="text-xs font-mono tracking-[0.22em] text-[#BFC3C9]">PUBLIC CURRICULUM CATALOGUE</p>
                <h1 className="font-display text-3xl sm:text-4xl font-bold text-white mt-1">
                  Course Roadmaps &amp; Published Syllabi
                </h1>
                <p className="text-sm text-[#BFC3C9] mt-2 max-w-2xl">
                  Inspect full beginner-to-advanced roadmaps, module breakdowns, tools covered, and capstone project expectations with zero account required.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenLogin('student')}
                className="neu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold shrink-0"
              >
                Student Login
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {indexCourses.length === 0 ? (
              <div className="liquid-glass rounded-2xl p-10 text-center text-sm text-[#BFC3C9]">
                No public course syllabi are currently published.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                {indexCourses.map((c, idx) => (
                  <article
                    key={c.id}
                    className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-5"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="w-11 h-11 rounded-xl neu-inset flex items-center justify-center text-white">
                          <CourseIcon iconKey={c.icon_key} className="w-5 h-5" />
                        </div>
                        <span className="font-mono text-xs text-[#8E939B] tabular-nums">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                      </div>

                      <h2 className="font-display text-lg font-bold text-white">{c.title}</h2>
                      <p className="text-xs text-[#BFC3C9] leading-relaxed line-clamp-3">
                        {c.short_description}
                      </p>

                      {c.tools_and_technologies.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {c.tools_and_technologies.slice(0, 4).map((tool) => (
                            <span
                              key={tool}
                              className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10px] font-mono text-[#D2D5DA]"
                            >
                              {tool}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-3 pt-4 border-t border-white/10">
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#BFC3C9]">
                        <span>{c.module_count} Modules · {c.chapter_count} Chapters</span>
                        <span>{c.total_estimated_hours}h</span>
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
            )}
          </div>
        )}

        {/* SINGLE COURSE PUBLIC SYLLABUS & ROADMAP DETAIL (/courses/:slug) */}
        {!loading && !notFoundError && detail && (
          <div className="space-y-10 bx-panel-enter">
            {/* Breadcrumb */}
            {!previewCourse && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#BFC3C9]">
                <button type="button" onClick={onNavigateHome} className="hover:text-white">
                  Home
                </button>
                <span aria-hidden="true">/</span>
                <button type="button" onClick={onNavigateCoursesIndex} className="hover:text-white">
                  Courses
                </button>
                <span aria-hidden="true">/</span>
                <span className="text-white font-medium">{detail.title}</span>
              </div>
            )}

            {/* Hero Course Overview */}
            <section className="liquid-glass rounded-3xl p-6 sm:p-10 space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
                <div className="space-y-4 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl neu-inset flex items-center justify-center text-white shrink-0">
                      <CourseIcon iconKey={detail.icon_key} className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-[11px] font-mono tracking-[0.22em] text-[#BFC3C9] uppercase">
                        BALIXA STUDIO SYLLABUS &amp; ROADMAP
                      </p>
                      <h1 className="font-display text-2xl sm:text-4xl font-bold text-white mt-0.5">
                        {detail.title}
                      </h1>
                    </div>
                  </div>

                  <p className="text-sm sm:text-base text-[#E5E7EB] leading-relaxed">
                    {sec.show_overview ? detail.full_description || detail.short_description : detail.short_description}
                  </p>

                  {sec.show_overview && detail.intro_markdown && (
                    <div className="neu-inset rounded-2xl p-4 text-xs sm:text-sm text-[#BFC3C9] leading-relaxed whitespace-pre-line">
                      {detail.intro_markdown}
                    </div>
                  )}
                </div>

                {/* Quick Metrics + Action Card */}
                <div className="w-full lg:w-80 shrink-0 neu-card-static rounded-2xl p-5 space-y-4">
                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="neu-inset rounded-xl p-3">
                      <p className="font-mono text-lg font-bold text-white tabular-nums">{detail.module_count}</p>
                      <p className="text-[11px] text-[#BFC3C9]">Modules</p>
                    </div>
                    <div className="neu-inset rounded-xl p-3">
                      <p className="font-mono text-lg font-bold text-white tabular-nums">{detail.chapter_count}</p>
                      <p className="text-[11px] text-[#BFC3C9]">Chapters</p>
                    </div>
                    <div className="neu-inset rounded-xl p-3">
                      <p className="font-mono text-lg font-bold text-white tabular-nums">{detail.roadmap_stages.length}</p>
                      <p className="text-[11px] text-[#BFC3C9]">Roadmap Stages</p>
                    </div>
                    <div className="neu-inset rounded-xl p-3">
                      <p className="font-mono text-lg font-bold text-white tabular-nums">{detail.projects.length}</p>
                      <p className="text-[11px] text-[#BFC3C9]">Projects</p>
                    </div>
                  </div>

                  {sec.show_duration && detail.estimated_duration && (
                    <div className="flex items-center gap-2.5 text-xs text-[#F5F5F5] px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10">
                      <Clock className="w-4 h-4 text-[#BFC3C9] shrink-0" aria-hidden="true" />
                      <span>{detail.estimated_duration}</span>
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
                      className="neu-btn-secondary w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-medium"
                    >
                      Get Course Access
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
                    <div className="flex items-center gap-2 text-white">
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Learning Objectives</h2>
                    </div>
                    <ul className="space-y-2 text-xs sm:text-sm text-[#D2D5DA]">
                      {detail.learning_objectives.map((obj, i) => (
                        <li key={i} className="flex items-start gap-2.5">
                          <CheckCircle2 className="w-4 h-4 text-white shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{obj}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {sec.show_prerequisites && detail.prerequisites.length > 0 && (
                  <div className="neu-card-static rounded-2xl p-6 space-y-3">
                    <div className="flex items-center gap-2 text-white">
                      <Layers className="w-4 h-4" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Prerequisites</h2>
                    </div>
                    <ul className="space-y-2 text-xs sm:text-sm text-[#D2D5DA]">
                      {detail.prerequisites.map((pre, i) => (
                        <li key={i} className="flex items-start gap-2.5">
                          <span className="font-mono text-xs text-[#8E939B] mt-0.5">0{i + 1}</span>
                          <span>{pre}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {sec.show_skills && detail.skills.length > 0 && (
                  <div className="neu-card-static rounded-2xl p-6 space-y-3">
                    <div className="flex items-center gap-2 text-white">
                      <Compass className="w-4 h-4" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Skills You Will Develop</h2>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {detail.skills.map((skill) => (
                        <span
                          key={skill}
                          className="px-3 py-1.5 rounded-xl neu-inset text-xs text-[#F5F5F5]"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {sec.show_tools && detail.tools_and_technologies.length > 0 && (
                  <div className="neu-card-static rounded-2xl p-6 space-y-3">
                    <div className="flex items-center gap-2 text-white">
                      <Wrench className="w-4 h-4" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Tools &amp; Technologies Covered</h2>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {detail.tools_and_technologies.map((tool) => (
                        <span
                          key={tool}
                          className="px-3 py-1.5 rounded-xl bg-white/[0.06] border border-white/15 font-mono text-xs text-white"
                        >
                          {tool}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Interactive Beginner-to-Advanced Learning Roadmap Timeline */}
            {sec.show_roadmap && detail.roadmap_stages.length > 0 && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono tracking-[0.2em] text-[#BFC3C9]">STEP-BY-STEP PROGRESSION</p>
                    <h2 className="font-display text-2xl font-bold text-white mt-0.5">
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
                    className="neu-btn-secondary px-3.5 py-1.5 rounded-xl text-xs"
                  >
                    {detail.roadmap_stages.every((s) => expandedStageIds[s.id]) ? 'Collapse All' : 'Expand All Stages'}
                  </button>
                </div>

                <div className="relative pl-4 sm:pl-6 border-l border-white/15 space-y-4">
                  {detail.roadmap_stages.map((st, idx) => {
                    const isOpen = Boolean(expandedStageIds[st.id]);
                    return (
                      <div key={st.id} className="relative">
                        <span
                          aria-hidden="true"
                          className="w-3 h-3 rounded-full bg-white border-2 border-[#080808] absolute -left-[22px] sm:-left-[30px] top-5"
                        />
                        <div className="neu-card-static rounded-2xl overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedStageIds((prev) => ({ ...prev, [st.id]: !prev[st.id] }))
                            }
                            aria-expanded={isOpen}
                            className="w-full text-left px-5 py-4 flex items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-white text-black font-semibold">
                                  Stage {idx + 1} · {st.stage_key.replace('_', ' ')}
                                </span>
                                <span className="font-mono text-[11px] text-[#BFC3C9]">
                                  ~{st.estimated_hours} hrs
                                </span>
                              </div>
                              <h3 className="font-display text-base sm:text-lg font-semibold text-white">
                                {st.title}
                              </h3>
                              <p className="text-xs text-[#BFC3C9]">{st.description}</p>
                            </div>
                            {isOpen ? (
                              <ChevronUp className="w-4 h-4 text-[#BFC3C9] shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-[#BFC3C9] shrink-0" />
                            )}
                          </button>

                          {isOpen && (
                            <div className="px-5 pb-5 pt-2 border-t border-white/10 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                              {st.topics.length > 0 && (
                                <div className="neu-inset rounded-xl p-3.5 space-y-1.5">
                                  <p className="font-semibold text-white">Topics Covered</p>
                                  <ul className="space-y-1 text-[#BFC3C9]">
                                    {st.topics.map((t, i) => (
                                      <li key={i}>• {t}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {st.practical_tasks.length > 0 && (
                                <div className="neu-inset rounded-xl p-3.5 space-y-1.5">
                                  <p className="font-semibold text-white">Practical Exercises</p>
                                  <ul className="space-y-1 text-[#BFC3C9]">
                                    {st.practical_tasks.map((t, i) => (
                                      <li key={i}>• {t}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              <div className="neu-inset rounded-xl p-3.5 space-y-1.5">
                                <p className="font-semibold text-white">Milestones &amp; Project</p>
                                <ul className="space-y-1 text-[#BFC3C9]">
                                  {st.milestone_checkpoints.map((m, i) => (
                                    <li key={i}>✓ {m}</li>
                                  ))}
                                </ul>
                                {st.linked_project_title && (
                                  <p className="pt-1 text-[11px] font-mono text-white">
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

            {/* Complete Published Syllabus */}
            {sec.show_syllabus && detail.modules.length > 0 && (
              <section className="space-y-4">
                <div>
                  <p className="text-xs font-mono tracking-[0.2em] text-[#BFC3C9]">COMPLETE PUBLISHED CURRICULUM</p>
                  <h2 className="font-display text-2xl font-bold text-white mt-0.5">
                    Modules &amp; Chapter Syllabus
                  </h2>
                  {detail.syllabus_summary && (
                    <p className="text-xs sm:text-sm text-[#BFC3C9] mt-1">{detail.syllabus_summary}</p>
                  )}
                </div>

                <div className="space-y-3">
                  {detail.modules.map((mod, mIdx) => {
                    const isOpen = Boolean(expandedModuleIds[mod.id]);
                    return (
                      <div key={mod.id} className="liquid-glass rounded-2xl overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedModuleIds((prev) => ({ ...prev, [mod.id]: !prev[mod.id] }))
                          }
                          aria-expanded={isOpen}
                          className="w-full text-left px-5 py-4 flex items-center justify-between gap-4 hover:bg-white/[0.03] transition-colors"
                        >
                          <div className="space-y-1">
                            <p className="font-mono text-[11px] text-[#8E939B]">
                              MODULE {String(mIdx + 1).padStart(2, '0')} · {mod.chapters.length} CHAPTER(S)
                            </p>
                            <h3 className="font-display text-base sm:text-lg font-bold text-white">{mod.title}</h3>
                            {mod.description && <p className="text-xs text-[#BFC3C9]">{mod.description}</p>}
                          </div>
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4 text-[#BFC3C9] shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[#BFC3C9] shrink-0" />
                          )}
                        </button>

                        {isOpen && (
                          <div className="px-5 pb-4 pt-2 border-t border-white/10 space-y-2">
                            {mod.chapters.length === 0 ? (
                              <p className="text-xs text-[#8E939B] py-2">
                                Chapters are currently scheduled or being prepared.
                              </p>
                            ) : (
                              mod.chapters.map((ch, cIdx) => (
                                <div
                                  key={ch.id}
                                  className="neu-inset rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                                >
                                  <div className="space-y-0.5 max-w-3xl">
                                    <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-white">
                                      <BookOpen className="w-3.5 h-3.5 text-[#BFC3C9] shrink-0" aria-hidden="true" />
                                      <span>
                                        {mIdx + 1}.{cIdx + 1} {ch.title}
                                      </span>
                                    </div>
                                    {ch.summary && <p className="text-xs text-[#BFC3C9] pl-5">{ch.summary}</p>}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="font-mono text-[11px] text-[#8E939B]">
                                      {ch.duration_minutes} min
                                    </span>
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-[#BFC3C9]">
                                      <Lock className="w-3 h-3" aria-hidden="true" />
                                      Enrolled Access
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

            {/* Practical Projects & Career Outcomes */}
            {(sec.show_projects && detail.projects.length > 0) || (sec.show_career && detail.career_outlook.roles.length > 0) ? (
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {sec.show_projects && detail.projects.length > 0 && (
                  <div className={`${sec.show_career && detail.career_outlook.roles.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} neu-card-static rounded-2xl p-6 space-y-4`}>
                    <div className="flex items-center gap-2 text-white">
                      <FolderGit2 className="w-4 h-4" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Capstone &amp; Practical Project Titles</h2>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {detail.projects.map((p) => (
                        <div key={p.id} className="neu-inset rounded-xl p-4 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#BFC3C9]">
                            <span className="uppercase">{p.level}</span>
                            <span>~{p.estimated_hours}h</span>
                          </div>
                          <h3 className="text-sm font-semibold text-white">{p.title}</h3>
                          <p className="text-xs text-[#BFC3C9] leading-relaxed">{p.objective}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {sec.show_career && (detail.career_outlook.roles.length > 0 || detail.career_outlook.skills_summary) && (
                  <div className={`${sec.show_projects && detail.projects.length > 0 ? 'lg:col-span-5' : 'lg:col-span-12'} neu-card-static rounded-2xl p-6 space-y-4`}>
                    <div className="flex items-center gap-2 text-white">
                      <Briefcase className="w-4 h-4" aria-hidden="true" />
                      <h2 className="font-display text-lg font-bold">Career Outcomes &amp; Roles</h2>
                    </div>
                    {detail.career_outlook.skills_summary && (
                      <p className="text-xs text-[#BFC3C9] leading-relaxed">
                        {detail.career_outlook.skills_summary}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {detail.career_outlook.roles.map((r) => (
                        <span
                          key={r}
                          className="px-3 py-1.5 rounded-xl bg-white/[0.06] border border-white/10 text-xs text-white"
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                    {detail.career_outlook.disclaimer && (
                      <p className="text-[11px] text-[#8E939B] leading-relaxed pt-1">
                        {detail.career_outlook.disclaimer}
                      </p>
                    )}
                  </div>
                )}
              </section>
            ) : null}

            {/* Protected Content Gate + Real Contact / Enrollment Request */}
            {!previewCourse && (
              <section id="enrollment-access" className="liquid-glass rounded-3xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
                <div className="lg:col-span-5 space-y-4">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-white/[0.06] border border-white/15 text-[11px] font-mono text-white">
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    LOGIN-PROTECTED STUDY MATERIAL
                  </div>
                  <h2 className="font-display text-2xl font-bold text-white">
                    Ready to Start Learning {detail.title}?
                  </h2>
                  <p className="text-xs sm:text-sm text-[#BFC3C9] leading-relaxed">
                    Full interactive lessons, handwritten classroom notebooks, A4 downloadable PDFs, code labs, timed exams, and mentor-reviewed assignments are unlocked exclusively inside the Student Portal.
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
                      href="mailto:rdshah.work@gmail.com"
                      className="neu-inset inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs text-[#F5F5F5] hover:text-white transition-colors"
                    >
                      <Mail className="w-3.5 h-3.5 text-[#BFC3C9]" aria-hidden="true" />
                      <span>rdshah.work@gmail.com</span>
                    </a>
                  </div>
                </div>

                <form onSubmit={handleInquiry} className="lg:col-span-7 neu-card-static rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex items-center gap-2 text-white">
                    <Mail className="w-4 h-4" aria-hidden="true" />
                    <h3 className="font-display text-base font-bold">Contact Admissions for Enrollment</h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="pub-inq-name" className="block text-xs text-[#F5F5F5] mb-1">
                        Full Name
                      </label>
                      <input
                        id="pub-inq-name"
                        type="text"
                        required
                        value={inqName}
                        onChange={(e) => setInqName(e.target.value)}
                        placeholder="Your name"
                        className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="pub-inq-email" className="block text-xs text-[#F5F5F5] mb-1">
                        Email Address
                      </label>
                      <input
                        id="pub-inq-email"
                        type="email"
                        required
                        value={inqEmail}
                        onChange={(e) => setInqEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="pub-inq-msg" className="block text-xs text-[#F5F5F5] mb-1">
                      Message / Batch Preference
                    </label>
                    <textarea
                      id="pub-inq-msg"
                      rows={3}
                      required
                      value={inqMessage}
                      onChange={(e) => setInqMessage(e.target.value)}
                      placeholder={`I would like to enroll in ${detail.title}...`}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>

                  {inqFeedback && (
                    <div
                      role="status"
                      className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                        inqFeedback.type === 'ok'
                          ? 'border-white/25 bg-white/[0.06] text-white'
                          : 'border-red-400/40 bg-red-500/10 text-red-200'
                      }`}
                    >
                      {inqFeedback.text}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={inqSending}
                      className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                    >
                      {inqSending ? 'Sending...' : 'Request Course Access'}
                    </button>
                  </div>
                </form>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
