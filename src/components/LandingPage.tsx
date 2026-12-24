import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Award,
  BookOpen,
  Clock,
  ExternalLink,
  FileText,
  Github,
  GraduationCap,
  Lock,
  Phone,
  QrCode,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Upload,
  X,
} from 'lucide-react';
import type { PublicSiteData } from '../App';
import heroWarmStudio from '../assets/images/hero_warm_studio_1797657655336.jpg';
import {
  INITIAL_ADDITIONAL_COURSES,
  INITIAL_COURSE_DURATIONS_BY_SLUG,
  INSTITUTE_CONTACT_PHONE,
  INSTITUTE_NAME,
  isValidSafeHttpUrl,
  toPublicCourseSlug,
} from '../shared/rules';
import type { CourseItem, PublicShowcaseProject } from '../shared/types';
import { InstituteLogo } from './BalixaLogo';
import { CourseIcon } from './CourseIcon';
import { ModalPortal } from './ModalPortal';
import { AdmissionEnquiryFormCard, PublicFooter, PublicHeader } from './PublicVerificationAndPages';

interface LandingPageProps {
  courses: CourseItem[];
  showcase: PublicShowcaseProject[];
  siteData?: PublicSiteData | null;
  loading: boolean;
  onNavigate?: (path: string) => void;
  onOpenPublicCourses?: () => void;
  onOpenCoursePage?: (slug: string) => void;
  onOpenLogin: (initialRole?: 'student' | 'admin') => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  courses,
  showcase,
  siteData = null,
  loading,
  onNavigate,
  onOpenPublicCourses,
  onOpenCoursePage,
  onOpenLogin,
}) => {
  const [selectedCourse, setSelectedCourse] = useState<CourseItem | null>(null);
  const [selectedProject, setSelectedProject] = useState<PublicShowcaseProject | null>(null);
  const [showcaseFilter, setShowcaseFilter] = useState<string>('all');
  const [showcaseQuery, setShowcaseQuery] = useState('');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<number, boolean>>({});

  const go = (path: string) => {
    if (onNavigate) onNavigate(path);
  };

  const site = siteData?.site;
  const additionalCourses =
    siteData?.additionalCourses && siteData.additionalCourses.length > 0
      ? siteData.additionalCourses
      : INITIAL_ADDITIONAL_COURSES.map((c, idx) => ({ id: idx + 1, ...c, is_published: true }));

  const filteredShowcase = useMemo(() => {
    const q = showcaseQuery.trim().toLowerCase();
    return showcase.filter((proj) => {
      if (showcaseFilter !== 'all' && String(proj.course_id) !== showcaseFilter) return false;
      if (!q) return true;
      return (
        proj.title.toLowerCase().includes(q) ||
        proj.short_description.toLowerCase().includes(q) ||
        proj.course_title.toLowerCase().includes(q) ||
        proj.technologies.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [showcase, showcaseFilter, showcaseQuery]);

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex flex-col">
      <PublicHeader activePath="/" onNavigate={go} onOpenLogin={onOpenLogin} />

      <main id="top" className="flex-1">
        {/* Hero Bento Section */}
        <section className="border-b border-[#DDE1EA]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-14 lg:pt-14 lg:pb-18">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              <div className="lg:col-span-6 space-y-6">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#142B50]">
                  {INSTITUTE_NAME}
                </p>
                <h1 className="font-display text-[clamp(2.25rem,4.1vw,3.55rem)] font-extrabold leading-[1.08] tracking-tight text-[#0B1930] [text-wrap:balance]">
                  Build Your Skills. Shape Your Future.
                </h1>
                <p className="text-base sm:text-lg text-[#747B86] leading-relaxed max-w-2xl">
                  {site?.about_intro ||
                    'Practical computer training across 8 structured technology tracks and career diploma programs. Learn with guided computer labs, handwritten-style A4 study notes, real projects, online exams, and verified certificates.'}
                </p>

                <div className="flex flex-wrap items-center gap-3.5 pt-1">
                  <button
                    type="button"
                    onClick={() => (onOpenPublicCourses ? onOpenPublicCourses() : go('/courses'))}
                    className="neu-btn-primary inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0"
                  >
                    Explore All Courses
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <a
                    href="#admissions-enquiry"
                    className="neu-btn-gold inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-bold whitespace-nowrap shrink-0"
                  >
                    Admission Enquiry
                  </a>
                  <button
                    type="button"
                    onClick={() => onOpenLogin('student')}
                    className="neu-btn-secondary inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0"
                  >
                    Student Portal
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 pt-2 max-w-xl">
                  <div className="neu-card-static rounded-2xl px-4 py-3.5 min-w-0">
                    <p className="font-display text-xl sm:text-2xl font-extrabold text-[#142B50] tabular-nums">
                      08 + {additionalCourses.length}
                    </p>
                    <p className="text-[11px] sm:text-xs text-[#747B86] font-medium mt-0.5">
                      Career &amp; Diploma Tracks
                    </p>
                  </div>
                  <div className="neu-card-static rounded-2xl px-4 py-3.5 min-w-0">
                    <p className="font-display text-xl sm:text-2xl font-extrabold text-[#142B50] tabular-nums">
                      A4 PDF
                    </p>
                    <p className="text-[11px] sm:text-xs text-[#747B86] font-medium mt-0.5">
                      Structured Study Notes
                    </p>
                  </div>
                  <div className="neu-card-static rounded-2xl px-4 py-3.5 min-w-0 col-span-2 sm:col-span-1">
                    <a
                      href={`tel:${INSTITUTE_CONTACT_PHONE}`}
                      className="font-mono text-base sm:text-lg font-bold text-[#142B50] hover:underline tabular-nums whitespace-nowrap block"
                    >
                      {INSTITUTE_CONTACT_PHONE}
                    </a>
                    <p className="text-[11px] sm:text-xs text-[#747B86] font-medium mt-0.5">
                      Institute Contact
                    </p>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="neu-card-static rounded-3xl p-2.5 sm:p-3">
                  <div className="rounded-2xl overflow-hidden border border-[#DDE1EA] bg-[#EDEEF1]">
                    <div className="relative w-full aspect-[16/10]">
                      {!heroImgFailed ? (
                        <img
                          src={heroWarmStudio}
                          alt="Bright Future Computer Training Centre practical workstation lab"
                          onError={() => setHeroImgFailed(true)}
                          className="w-full h-full object-cover object-center"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-white p-8">
                          <InstituteLogo size={88} />
                          <p className="mt-4 font-display text-base font-bold text-[#142B50]">
                            {INSTITUTE_NAME}
                          </p>
                        </div>
                      )}
                    </div>
                    <div className="bg-[#142B50] text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <span className="font-semibold">Guided Computer Labs &amp; Student LMS</span>
                      <span className="font-mono text-[#D6AD55] font-semibold">
                        Call: {site?.contact_phone || INSTITUTE_CONTACT_PHONE}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Quick Institute Capabilities Bento Strip */}
        <section className="py-14 border-b border-[#DDE1EA] bg-white/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">ABOUT &amp; METHODOLOGY</p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50] mt-1">
                  Structured Training Designed for Real Skills
                </h2>
              </div>
              <button
                type="button"
                onClick={() => go('/about')}
                className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold self-start md:self-auto"
              >
                Read Vision &amp; Faculty Details
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
              <div className="md:col-span-5 bf-bento-royal rounded-3xl p-7 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="w-11 h-11 rounded-2xl bg-white/10 flex items-center justify-center text-[#D6AD55]">
                    <GraduationCap className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h3 className="font-display text-xl font-bold text-white">Our Mission &amp; Teaching Approach</h3>
                  <p className="text-sm text-slate-200 leading-relaxed">
                    {site?.mission ||
                      'Deliver disciplined classroom and guided lab instruction combining clear conceptual notes, interactive practice, real projects, and fair assessments.'}
                  </p>
                </div>
                <p className="text-xs text-[#D6AD55] font-medium pt-2 border-t border-white/15">
                  {site?.vision || 'Building confident, self-reliant learners with practical technical fluency.'}
                </p>
              </div>

              <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
                {[
                  {
                    icon: BookOpen,
                    title: 'Step-by-Step Roadmaps',
                    body: site?.teaching_methodology ||
                      'Progress logically from beginner concepts and ruled notebooks to lab exercises, quizzes, and capstones.',
                  },
                  {
                    icon: FileText,
                    title: 'Handwritten-Style A4 Notes',
                    body: 'Inspect lessons online or download clean A4 classroom study notes prepared by instructors.',
                  },
                  {
                    icon: QrCode,
                    title: 'QR Student ID & Certificates',
                    body: 'Every student receives a verifiable digital ID card and course completion certificate record.',
                  },
                  {
                    icon: ShieldCheck,
                    title: 'Attendance & Progress Tracking',
                    body: site?.infrastructure ||
                      'Track attendance, exam attempts, project reviews, and certificates in one unified Student Portal.',
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <div key={card.title} className="neu-card-static rounded-2xl p-5 space-y-2.5">
                      <div className="w-10 h-10 rounded-xl neu-inset flex items-center justify-center text-[#142B50]">
                        <Icon className="w-5 h-5" aria-hidden="true" />
                      </div>
                      <h3 className="font-display text-base font-bold text-[#142B50]">{card.title}</h3>
                      <p className="text-xs sm:text-sm text-[#747B86] leading-relaxed">{card.body}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 8 Core Courses Bento Grid */}
        <section id="courses" className="py-16 lg:py-20 border-b border-[#DDE1EA]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">MAIN CAREER TRACKS</p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#142B50] mt-1">
                  Eight Core Computer &amp; Technology Courses
                </h2>
              </div>
              <div className="flex flex-col items-start md:items-end gap-3 max-w-md">
                <p className="text-sm text-[#747B86]">
                  Explore public beginner-to-advanced roadmaps and complete syllabi before enrollment—no login required.
                </p>
                <button
                  type="button"
                  onClick={() => (onOpenPublicCourses ? onOpenPublicCourses() : go('/courses'))}
                  className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  View All Roadmaps &amp; Syllabi
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-56 rounded-2xl neu-card-static animate-pulse p-6" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                {courses.map((course, idx) => {
                  const pubSlug = toPublicCourseSlug(course.slug);
                  const durationLabel =
                    course.estimated_duration || INITIAL_COURSE_DURATIONS_BY_SLUG[pubSlug] || '6 months';
                  return (
                    <article
                      key={course.id}
                      className="neu-card rounded-2xl p-6 flex flex-col justify-between overflow-hidden"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-3 mb-4">
                          <div className="w-11 h-11 rounded-xl bg-[#142B50] text-[#D6AD55] flex items-center justify-center shadow-sm">
                            <CourseIcon iconKey={course.icon_key} className="w-5 h-5" />
                          </div>
                          <span className="font-mono text-xs font-semibold text-[#747B86] tabular-nums">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                        </div>

                        <h3 className="font-display text-lg font-bold text-[#142B50]">{course.title}</h3>
                        <p className="mt-2 text-xs sm:text-sm text-[#747B86] leading-relaxed line-clamp-3">
                          {course.short_description}
                        </p>
                      </div>

                      <div className="mt-5 pt-4 border-t border-[#EDEEF1] space-y-3">
                        <div className="flex items-center justify-between text-xs text-[#747B86] font-mono tabular-nums">
                          <span className="inline-flex items-center gap-1 text-[#142B50] font-semibold">
                            <Clock className="w-3.5 h-3.5 text-[#D6AD55]" aria-hidden="true" />
                            {durationLabel}
                          </span>
                          <span>
                            {course.module_count ?? 1} mod · {course.lesson_count ?? 1} lessons
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenCoursePage) onOpenCoursePage(pubSlug);
                            else setSelectedCourse(course);
                          }}
                          className="neu-btn-secondary w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold"
                        >
                          View Syllabus &amp; Roadmap
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Additional Certificate & Diploma Programs (CCA, DCA, Tally with GST, ADCA, ADITSM) */}
        <section id="additional-courses" className="py-16 border-b border-[#DDE1EA] bg-white/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">
                  CERTIFICATE &amp; DIPLOMA PROGRAMS
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50] mt-1">
                  Office, Accounting &amp; Diploma Courses
                </h2>
                <p className="text-sm text-[#747B86] mt-1">
                  Job-oriented computer fundamentals, accounting with GST, and one-year comprehensive diplomas.
                </p>
              </div>
              <a
                href="#admissions-enquiry"
                className="neu-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold self-start md:self-auto"
              >
                Enquire for Batch Dates
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
              {additionalCourses.map((ac) => (
                <article key={ac.slug} className="neu-card rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#142B50] bg-[#EFE3C4]/60 px-2.5 py-1 rounded-lg">
                        {ac.duration_text}
                      </span>
                    </div>
                    <h3 className="font-display text-base font-bold text-[#142B50]">{ac.title}</h3>
                    <p className="text-xs text-[#747B86] leading-relaxed">{ac.short_description}</p>
                    {ac.syllabus_highlights && ac.syllabus_highlights.length > 0 && (
                      <ul className="pt-2 space-y-1 text-[11px] text-[#252A32]">
                        {ac.syllabus_highlights.slice(0, 3).map((item, i) => (
                          <li key={i} className="truncate">• {item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="pt-3 border-t border-[#EDEEF1] flex items-center justify-between text-[11px]">
                    <span className="text-[#747B86]">{ac.eligibility || 'Open Admission'}</span>
                    <a href="#admissions-enquiry" className="font-semibold text-[#142B50] hover:underline">
                      Apply →
                    </a>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Live Database Institute Snapshot & Verification CTA */}
        <section className="py-14 border-b border-[#DDE1EA]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7 neu-card-static rounded-3xl p-7 flex flex-col justify-between gap-6">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">VERIFIED INSTITUTE RECORDS</p>
                <h2 className="font-display text-2xl font-bold text-[#142B50] mt-1">
                  Transparent Live Portal Summary
                </h2>
                <p className="text-xs text-[#747B86] mt-1">
                  {site?.stats_display_note || 'Metrics below reflect verified records inside the institute system.'}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                {[
                  { label: 'Active Students', value: siteData?.stats.active_students ?? 0 },
                  { label: 'Core Courses', value: siteData?.stats.main_courses_count ?? courses.length },
                  { label: 'Approved Projects', value: siteData?.stats.approved_projects_count ?? showcase.length },
                  { label: 'Issued Certificates', value: siteData?.stats.issued_certificates_count ?? 0 },
                ].map((stat) => (
                  <div key={stat.label} className="neu-inset rounded-2xl p-4 text-center">
                    <p className="font-display text-2xl font-extrabold text-[#142B50] tabular-nums">
                      {stat.value}
                    </p>
                    <p className="text-[11px] font-medium text-[#747B86] mt-1">{stat.label}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 bf-bento-royal rounded-3xl p-7 flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <div className="w-11 h-11 rounded-2xl bg-white/10 flex items-center justify-center text-[#D6AD55]">
                  <Award className="w-6 h-6" aria-hidden="true" />
                </div>
                <h2 className="font-display text-xl font-bold text-white">
                  Instant Certificate &amp; ID Verification
                </h2>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  Employers and guardians can verify official Bright Future Computer Training Centre certificates or scan any Student ID QR code.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => go('/verify/certificate')}
                  className="neu-btn-gold inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold"
                >
                  <QrCode className="w-4 h-4" aria-hidden="true" />
                  Verify Certificate
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Approved Student Projects Showcase */}
        <section id="creations" className="py-16 lg:py-20 border-b border-[#DDE1EA]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">STUDENT SHOWCASE</p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#142B50] mt-1">
                  Mentor-Approved Student Projects
                </h2>
                <p className="text-sm text-[#747B86] mt-1.5 max-w-2xl">
                  Only projects reviewed and approved by faculty mentors with student publication consent appear here.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#747B86] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={showcaseQuery}
                    onChange={(e) => setShowcaseQuery(e.target.value)}
                    placeholder="Search projects or tools..."
                    aria-label="Search student projects"
                    className="neu-input w-full sm:w-56 pl-9 pr-3 py-2.5 rounded-xl text-sm"
                  />
                </div>
                <select
                  value={showcaseFilter}
                  onChange={(e) => setShowcaseFilter(e.target.value)}
                  aria-label="Filter showcase by course"
                  className="neu-input px-3.5 py-2.5 rounded-xl text-sm"
                >
                  <option value="all">All Courses</option>
                  {courses.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredShowcase.length === 0 ? (
              <div className="neu-card-static rounded-2xl p-10 text-center space-y-3">
                <p className="text-sm text-[#747B86]">No published student projects match the current filter.</p>
                <button
                  type="button"
                  onClick={() => {
                    setShowcaseFilter('all');
                    setShowcaseQuery('');
                  }}
                  className="neu-btn-secondary px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {filteredShowcase.map((project) => {
                  const thumbFailed = failedThumbIds[project.id];
                  return (
                    <article
                      key={project.id}
                      className="neu-card rounded-2xl overflow-hidden flex flex-col justify-between"
                    >
                      <div>
                        <div className="aspect-[16/9] bg-[#EDEEF1] relative overflow-hidden border-b border-[#DDE1EA]">
                          {project.thumbnail_url && !thumbFailed ? (
                            <img
                              src={project.thumbnail_url}
                              alt={`${project.title} preview`}
                              referrerPolicy="no-referrer"
                              onError={() => setFailedThumbIds((prev) => ({ ...prev, [project.id]: true }))}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-white">
                              <InstituteLogo size={46} />
                              <p className="mt-2.5 text-xs font-mono font-semibold text-[#142B50]">
                                {project.category}
                              </p>
                            </div>
                          )}
                        </div>

                        <div className="p-6">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#747B86] mb-2">
                            <span className="font-semibold text-[#142B50]">{project.author_label}</span>
                            <span aria-hidden="true">·</span>
                            <span>{project.course_title}</span>
                          </div>

                          <h3 className="font-display text-xl font-bold text-[#142B50]">{project.title}</h3>
                          <p className="mt-2 text-sm text-[#747B86] leading-relaxed">{project.short_description}</p>

                          {project.technologies.length > 0 && (
                            <p className="mt-3 text-xs font-mono text-[#7599C8]">
                              {project.technologies.join(' · ')}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="px-6 py-4 border-t border-[#EDEEF1] flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedProject(project)}
                          className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                        >
                          Inspect Project
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <div className="flex items-center gap-2 text-xs">
                          {project.github_url && isValidSafeHttpUrl(project.github_url) && (
                            <a
                              href={project.github_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium"
                            >
                              <Github className="w-3.5 h-3.5" aria-hidden="true" />
                              GitHub
                            </a>
                          )}
                          {project.live_url && isValidSafeHttpUrl(project.live_url) && (
                            <a
                              href={project.live_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium"
                            >
                              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                              Live Demo
                            </a>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Campus Gallery (Displayed when populated by admin) */}
        {siteData && siteData.gallery.length > 0 && (
          <section className="py-14 border-b border-[#DDE1EA] bg-white/50">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-2xl font-bold text-[#142B50]">Campus &amp; Lab Gallery</h2>
                <button
                  type="button"
                  onClick={() => go('/gallery')}
                  className="text-xs font-semibold text-[#142B50] hover:underline"
                >
                  View Full Gallery →
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {siteData.gallery.slice(0, 3).map((g) => (
                  <div key={g.id} className="neu-card rounded-2xl overflow-hidden">
                    <img src={g.image_url} alt={g.title} className="w-full aspect-video object-cover" />
                    <div className="p-4">
                      <p className="text-[11px] font-semibold uppercase text-[#7599C8]">{g.category}</p>
                      <p className="font-display text-sm font-bold text-[#142B50]">{g.title}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Admissions & Contact Section */}
        <section id="admissions-enquiry" className="py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-xs font-bold uppercase tracking-wider text-[#7599C8]">ADMISSIONS &amp; HELP DESK</p>
              <h2 className="font-display text-3xl font-bold text-[#142B50] [text-wrap:balance]">
                Enquire for Admission or Batch Guidance
              </h2>
              <p className="text-sm text-[#747B86] leading-relaxed">
                Whether you want to enroll in our 8 career tracks or foundational courses like CCA, DCA, Tally with GST, ADCA, or ADITSM, submit an enquiry or call our contact desk.
              </p>

              <div className="neu-card-static rounded-2xl p-5 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#747B86]">Verified Contact</p>
                <a
                  href={`tel:${INSTITUTE_CONTACT_PHONE}`}
                  className="inline-flex items-center gap-3 text-lg font-bold text-[#142B50] hover:underline"
                >
                  <span className="w-10 h-10 rounded-xl bg-[#142B50] text-[#D6AD55] flex items-center justify-center">
                    <Phone className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <span>{INSTITUTE_CONTACT_PHONE}</span>
                </a>
                <p className="text-xs text-[#747B86]">
                  Student accounts, Student ID cards, and course access are provisioned by {INSTITUTE_NAME} administration.
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onOpenLogin('student')}
                  className="neu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold"
                >
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  Student Portal Sign In
                </button>
                <button
                  type="button"
                  onClick={() => go('/verify/certificate')}
                  className="neu-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold"
                >
                  <Award className="w-3.5 h-3.5" aria-hidden="true" />
                  Verify Certificate
                </button>
              </div>
            </div>

            <div className="lg:col-span-7">
              <AdmissionEnquiryFormCard courses={courses} siteData={siteData} />
            </div>
          </div>
        </section>
      </main>

      <PublicFooter onNavigate={go} onOpenLogin={onOpenLogin} />

      {/* Fallback Course Quick Modal */}
      {selectedCourse && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="course-modal-title"
            className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-center justify-center p-4"
          >
            <div className="liquid-glass-floating bx-modal-enter w-full max-w-lg rounded-3xl p-6 sm:p-8 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-[#142B50] text-[#D6AD55] flex items-center justify-center">
                    <CourseIcon iconKey={selectedCourse.icon_key} />
                  </div>
                  <div>
                    <h3 id="course-modal-title" className="font-display text-xl font-bold text-[#142B50]">
                      {selectedCourse.title}
                    </h3>
                    <p className="text-xs font-mono text-[#747B86] mt-0.5">
                      {selectedCourse.estimated_duration || 'Structured Track'} · {selectedCourse.module_count ?? 1} module(s)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCourse(null)}
                  aria-label="Close course preview"
                  className="neu-btn-secondary p-2 rounded-xl"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-[#252A32] leading-relaxed">{selectedCourse.full_description}</p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedCourse(null)}
                  className="neu-btn-secondary px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCourse(null);
                    onOpenLogin('student');
                  }}
                  className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold"
                >
                  Sign In to Access
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Public Student Creation Detail Modal */}
      {selectedProject && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="showcase-modal-title"
            className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
          >
            <div className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl overflow-hidden my-auto">
              <div className="aspect-[16/9] bg-[#EDEEF1] relative border-b border-[#DDE1EA]">
                {selectedProject.thumbnail_url ? (
                  <img
                    src={selectedProject.thumbnail_url}
                    alt={selectedProject.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-white">
                    <InstituteLogo size={56} />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedProject(null)}
                  aria-label="Close project details"
                  className="neu-btn-secondary absolute top-4 right-4 p-2 rounded-xl"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 sm:p-8 space-y-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#747B86] mb-1.5">
                    <span className="font-semibold text-[#142B50]">{selectedProject.author_label}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedProject.course_title}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedProject.category}</span>
                  </div>
                  <h3 id="showcase-modal-title" className="font-display text-2xl font-bold text-[#142B50]">
                    {selectedProject.title}
                  </h3>
                </div>

                <p className="text-sm text-[#252A32] leading-relaxed">
                  {selectedProject.full_details || selectedProject.short_description}
                </p>

                {selectedProject.technologies.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-[#747B86] mb-1">Technologies &amp; Tools</p>
                    <p className="text-xs font-mono text-[#142B50]">{selectedProject.technologies.join(' · ')}</p>
                  </div>
                )}

                {(selectedProject.public_feedback || selectedProject.rating) && (
                  <div className="neu-inset rounded-2xl p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-xs font-bold text-[#142B50]">Faculty Mentor Review</span>
                      {selectedProject.rating && (
                        <span className="inline-flex items-center gap-1 text-xs font-mono text-[#142B50] tabular-nums font-bold">
                          <Star className="w-3.5 h-3.5 fill-[#D6AD55] text-[#D6AD55]" aria-hidden="true" />
                          {selectedProject.rating}/5
                        </span>
                      )}
                    </div>
                    {selectedProject.public_feedback && (
                      <p className="text-xs text-[#747B86] leading-relaxed">{selectedProject.public_feedback}</p>
                    )}
                  </div>
                )}

                <div className="pt-3 border-t border-[#EDEEF1] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    {selectedProject.github_url && isValidSafeHttpUrl(selectedProject.github_url) && (
                      <a
                        href={selectedProject.github_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                      >
                        <Github className="w-3.5 h-3.5" aria-hidden="true" />
                        GitHub
                      </a>
                    )}
                    {selectedProject.live_url && isValidSafeHttpUrl(selectedProject.live_url) && (
                      <a
                        href={selectedProject.live_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        Live Project
                      </a>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedProject(null)}
                    className="neu-btn-secondary px-4 py-2 rounded-xl text-xs font-semibold"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
