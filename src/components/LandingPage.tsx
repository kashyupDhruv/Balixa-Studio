import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileText,
  Github,
  Lock,
  Mail,
  Menu,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { apiJson } from '../lib/api';
import { isValidSafeHttpUrl, toPublicCourseSlug } from '../shared/rules';
import type { CourseItem, PublicShowcaseProject } from '../shared/types';
import { BalixaLogo } from './BalixaLogo';
import { CourseIcon } from './CourseIcon';
import { ModalPortal } from './ModalPortal';

interface LandingPageProps {
  courses: CourseItem[];
  showcase: PublicShowcaseProject[];
  loading: boolean;
  onOpenPublicCourses?: () => void;
  onOpenCoursePage?: (slug: string) => void;
  onOpenLogin: (initialRole?: 'student' | 'admin') => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  courses,
  showcase,
  loading,
  onOpenPublicCourses,
  onOpenCoursePage,
  onOpenLogin,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState<CourseItem | null>(null);
  const [selectedProject, setSelectedProject] = useState<PublicShowcaseProject | null>(null);
  const [showcaseFilter, setShowcaseFilter] = useState<string>('all');
  const [showcaseQuery, setShowcaseQuery] = useState('');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<number, boolean>>({});

  // Contact form state
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactSubject, setContactSubject] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactSending, setContactSending] = useState(false);
  const [contactFeedback, setContactFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactFeedback(null);
    setContactSending(true);
    try {
      const res = await apiJson<{ ok: boolean; message: string }>('/api/public/contact', {
        method: 'POST',
        body: JSON.stringify({
          name: contactName,
          email: contactEmail,
          subject: contactSubject,
          message: contactMessage,
        }),
      });
      setContactFeedback({ type: 'ok', text: res.message });
      setContactName('');
      setContactEmail('');
      setContactSubject('');
      setContactMessage('');
    } catch (err) {
      setContactFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to send inquiry right now.',
      });
    } finally {
      setContactSending(false);
    }
  };

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#F5F5F5] flex flex-col">
      {/* Floating Liquid-Glass Top Navigation (Strict 3-Zone Contract) */}
      <header className="sticky top-3 z-40 px-4 sm:px-6 lg:px-8 pointer-events-none">
        <div className="max-w-7xl mx-auto pointer-events-auto">
          <div className="liquid-glass-floating rounded-2xl h-16 px-4 sm:px-6 flex items-center justify-between gap-6">
            {/* Zone 1: Brand Mark + Single-Line Wordmark */}
            <a
              href="#top"
              className="flex items-center gap-3 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-xl"
            >
              <BalixaLogo size={34} />
              <span className="font-display text-sm sm:text-base font-bold tracking-[0.14em] text-white">
                BALIXA STUDIO
              </span>
            </a>

            {/* Zone 2: 4 Single-line Text Navigation Links */}
            <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#BFC3C9]" aria-label="Primary Navigation">
              <a href="#courses" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
                Courses
              </a>
              <a href="#creations" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
                Student Creations
              </a>
              <a href="#how-it-works" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
                How It Works
              </a>
              <a href="#contact" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
                Contact
              </a>
            </nav>

            {/* Zone 3: 1 Primary Action */}
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onOpenLogin('student')}
                className="neu-btn-primary hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Student Login
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="neu-btn-secondary md:hidden p-2 rounded-xl"
                aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={mobileMenuOpen}
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <div className="md:hidden mt-2 liquid-glass-floating bx-panel-enter rounded-2xl p-4 space-y-3">
              <div className="flex flex-col space-y-2 text-sm text-[#BFC3C9]">
                <a href="#courses" onClick={() => setMobileMenuOpen(false)} className="px-2 py-1.5 rounded-lg hover:bg-white/5 hover:text-white">
                  Courses
                </a>
                <a href="#creations" onClick={() => setMobileMenuOpen(false)} className="px-2 py-1.5 rounded-lg hover:bg-white/5 hover:text-white">
                  Student Creations
                </a>
                <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)} className="px-2 py-1.5 rounded-lg hover:bg-white/5 hover:text-white">
                  How It Works
                </a>
                <a href="#contact" onClick={() => setMobileMenuOpen(false)} className="px-2 py-1.5 rounded-lg hover:bg-white/5 hover:text-white">
                  Contact
                </a>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenLogin('student');
                }}
                className="neu-btn-primary w-full py-2.5 px-4 rounded-xl text-sm font-semibold"
              >
                Student Login
              </button>
            </div>
          )}
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="relative border-b border-white/10 overflow-hidden">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-14 lg:pt-14 lg:pb-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              <div className="lg:col-span-6 flex flex-col justify-center">
                <p className="text-xs font-mono tracking-[0.28em] text-[#BFC3C9] mb-4">
                  CREATE • LEARN • INNOVATE
                </p>
                <h1 className="font-display text-[clamp(2.25rem,4vw,3.6rem)] font-bold leading-[1.08] tracking-tight text-white [text-wrap:balance]">
                  Build Skills. Create Projects. Shape Your Future.
                </h1>
                <p className="mt-6 text-base sm:text-lg text-[#BFC3C9] leading-relaxed max-w-2xl">
                  BALIXA STUDIO is an independent learning workspace for disciplined builders. Master eight structured engineering and creative tracks through interactive labs, downloadable A4 study notes, and mentor-reviewed student project showcases.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => onOpenLogin('student')}
                    className="neu-btn-primary inline-flex items-center gap-2.5 px-6 py-3 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0"
                  >
                    Access Student Portal
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <a
                    href="#courses"
                    className="neu-btn-secondary inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-medium whitespace-nowrap shrink-0"
                  >
                    Explore 8 Courses
                  </a>
                </div>

                <div className="mt-10 grid grid-cols-3 gap-3 sm:gap-4 max-w-xl">
                  {[
                    { value: '08', label: 'Core Tracks' },
                    { value: 'A4 PDF', label: 'Verified Notes' },
                    { value: '100%', label: 'Admin-Reviewed Work' },
                  ].map((item) => (
                    <div key={item.label} className="neu-card-static rounded-2xl px-4 py-3.5">
                      <p className="font-mono text-xl sm:text-2xl font-semibold text-white tabular-nums">
                        {item.value}
                      </p>
                      <p className="text-[11px] sm:text-xs text-[#BFC3C9] mt-1">{item.label}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="w-full rounded-3xl overflow-hidden liquid-glass p-2 sm:p-2.5">
                  <div className="rounded-2xl overflow-hidden neu-inset">
                    <div className="relative w-full aspect-video bg-[#080808]">
                      {!heroImgFailed ? (
                        <img
                          src="/assets/aistudio/748e1812-2384-4658-a72e-41595897419c_263af367.png"
                          alt="BALIXA STUDIO metallic monochrome emblem"
                          referrerPolicy="no-referrer"
                          onError={() => setHeroImgFailed(true)}
                          className="w-full h-full object-contain object-center"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-[#0B0B0B] p-8">
                          <BalixaLogo size={96} />
                          <p className="mt-4 font-display text-lg tracking-[0.22em] text-white">BALIXA STUDIO</p>
                        </div>
                      )}
                    </div>
                    <div className="border-t border-white/10 bg-[#0C0C0E]/90 px-5 py-3.5 flex items-center justify-between gap-4 text-xs text-[#BFC3C9]">
                      <span>Private Cohort Enrollment</span>
                      <span aria-hidden="true">·</span>
                      <span>Student ID Access Only</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Explore 8 Core Courses */}
        <section id="courses" className="py-16 lg:py-20 border-b border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
              <div>
                <p className="text-xs font-mono tracking-[0.2em] text-[#BFC3C9] mb-2">ACTIVE CURRICULUM</p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white [text-wrap:balance]">
                  Eight Disciplines Built for Real Output
                </h2>
              </div>
              <div className="flex flex-col items-start md:items-end gap-3 max-w-md">
                <p className="text-sm text-[#BFC3C9]">
                  Each track combines structured modules, code labs, diagrams, quizzes, downloadable notes, and capstone project submissions.
                </p>
                {onOpenPublicCourses && (
                  <button
                    type="button"
                    onClick={onOpenPublicCourses}
                    className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-white"
                  >
                    View All Public Roadmaps &amp; Syllabi
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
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
                {courses.map((course, idx) => (
                  <article
                    key={course.id}
                    className="neu-card rounded-2xl p-6 flex flex-col justify-between overflow-hidden"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3 mb-5">
                        <div className="w-11 h-11 rounded-xl neu-inset flex items-center justify-center text-white">
                          <CourseIcon iconKey={course.icon_key} className="w-5 h-5" />
                        </div>
                        <span className="font-mono text-xs text-[#8E939B] tabular-nums">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                      </div>

                      <h3 className="font-display text-lg font-semibold text-white">
                        {course.title}
                      </h3>
                      <p className="mt-2 text-sm text-[#BFC3C9] leading-relaxed line-clamp-3">
                        {course.short_description}
                      </p>
                    </div>

                    <div className="mt-6 pt-4 border-t border-white/10 flex items-center justify-between gap-2">
                      <span className="text-xs text-[#8E939B] font-mono tabular-nums">
                        {course.module_count ?? 1} mod · {course.lesson_count ?? 1}{' '}
                        {(course.lesson_count ?? 1) === 1 ? 'lesson' : 'lessons'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenCoursePage) {
                            onOpenCoursePage(toPublicCourseSlug(course.slug));
                          } else {
                            setSelectedCourse(course);
                          }
                        }}
                        className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-white whitespace-nowrap shrink-0"
                      >
                        Roadmap &amp; Syllabus
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Public Student Creations Showcase */}
        <section id="creations" className="py-16 lg:py-20 border-b border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
              <div>
                <p className="text-xs font-mono tracking-[0.2em] text-[#BFC3C9] mb-2">STUDENT CREATIONS</p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white [text-wrap:balance]">
                  Verified Work Built Inside the Studio
                </h2>
                <p className="text-sm text-[#BFC3C9] mt-2 max-w-2xl">
                  Only projects reviewed and approved by BALIXA STUDIO mentors—with explicit student publication consent—appear in this showcase.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#8E939B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={showcaseQuery}
                    onChange={(e) => setShowcaseQuery(e.target.value)}
                    placeholder="Search projects or tech..."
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
                  <option value="all">All 8 Courses</option>
                  {courses.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredShowcase.length === 0 ? (
              <div className="liquid-glass rounded-2xl p-12 text-center">
                <p className="text-sm text-[#F5F5F5]">No published student projects match the current filter.</p>
                <button
                  type="button"
                  onClick={() => {
                    setShowcaseFilter('all');
                    setShowcaseQuery('');
                  }}
                  className="neu-btn-secondary mt-4 px-4 py-2 rounded-xl text-xs font-medium"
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
                      className="liquid-glass rounded-2xl overflow-hidden flex flex-col justify-between hover:border-white/25 transition-all"
                    >
                      <div>
                        <div className="aspect-[16/9] bg-[#101012] relative overflow-hidden border-b border-white/10">
                          {project.thumbnail_url && !thumbFailed ? (
                            <img
                              src={project.thumbnail_url}
                              alt={`${project.title} preview`}
                              referrerPolicy="no-referrer"
                              onError={() => setFailedThumbIds((prev) => ({ ...prev, [project.id]: true }))}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center neu-inset">
                              <BalixaLogo size={42} />
                              <p className="mt-3 text-xs font-mono text-[#BFC3C9]">{project.category}</p>
                            </div>
                          )}
                        </div>

                        <div className="p-6">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#BFC3C9] mb-2">
                            <span>{project.author_label}</span>
                            <span aria-hidden="true">·</span>
                            <span>{project.course_title}</span>
                            <span aria-hidden="true">·</span>
                            <span>{project.category}</span>
                          </div>

                          <h3 className="font-display text-xl font-semibold text-white">
                            {project.title}
                          </h3>
                          <p className="mt-2 text-sm text-[#BFC3C9] leading-relaxed">
                            {project.short_description}
                          </p>

                          {project.technologies.length > 0 && (
                            <p className="mt-4 text-xs font-mono text-[#8E939B]">
                              {project.technologies.join(' · ')}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="px-6 py-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedProject(project)}
                          className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                        >
                          View Project
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <div className="flex items-center gap-2.5 text-xs">
                          {project.github_url && isValidSafeHttpUrl(project.github_url) && (
                            <a
                              href={project.github_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap"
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
                              className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap"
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

        {/* How It Works & Platform Architecture */}
        <section id="how-it-works" className="py-16 lg:py-20 border-b border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
              <div className="lg:col-span-5">
                <p className="text-xs font-mono tracking-[0.2em] text-[#BFC3C9] mb-2">HOW IT WORKS</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
                  Controlled Access, Real Mastery, Verified Showcase.
                </h2>
                <p className="mt-4 text-sm text-[#BFC3C9] leading-relaxed">
                  BALIXA STUDIO eliminates open-signup noise. Every student seat is provisioned by administration with explicit course assignments, validity windows, and private study repositories.
                </p>

                <div className="mt-8 neu-card-static rounded-2xl p-6 space-y-5">
                  <div className="flex items-start gap-3.5">
                    <div className="w-9 h-9 rounded-xl neu-inset flex items-center justify-center shrink-0">
                      <Lock className="w-4 h-4 text-white" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-white">No Public Self-Registration</p>
                      <p className="text-xs text-[#BFC3C9] mt-0.5 leading-relaxed">
                        Student IDs and temporary passwords are issued directly by the BALIXA STUDIO admin desk.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3.5">
                    <div className="w-9 h-9 rounded-xl neu-inset flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-4 h-4 text-white" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-white">First-Login Security Enforcement</p>
                      <p className="text-xs text-[#BFC3C9] mt-0.5 leading-relaxed">
                        Students set a personal password immediately on first sign-in before accessing courses.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
                {[
                  {
                    step: '01. Admin-Provisioned Seat',
                    icon: Lock,
                    desc: 'Receive your unique Student ID, assigned courses, and account validity window from administration.',
                  },
                  {
                    step: '02. Guided Modules & Labs',
                    icon: BookOpen,
                    desc: 'Work through video lessons, text guides, SVG architecture diagrams, code labs, and quizzes with persistent progress.',
                  },
                  {
                    step: '03. Genuine A4 PDF Notes',
                    icon: FileText,
                    desc: 'Read free course notes online or unlock paid module PDFs and 20%-off full bundles via verified UPI QR checkout.',
                  },
                  {
                    step: '04. Project Upload & Review',
                    icon: Upload,
                    desc: 'Submit real codebases, reports, videos, or 3D renders for mentor feedback and optional public showcase curation.',
                  },
                  {
                    step: '05. Private File Vault',
                    icon: ShieldCheck,
                    desc: 'Screenshots, payment receipts, and uploaded ZIP archives are stored privately with server-enforced access control.',
                  },
                  {
                    step: '06. Anonymous Showcase Option',
                    icon: Sparkles,
                    desc: 'Students control public consent and may publish approved creations under their name or as Anonymous Creator.',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.step}
                      className="neu-card rounded-2xl p-6 flex flex-col justify-between"
                    >
                      <div>
                        <div className="w-10 h-10 rounded-xl neu-inset flex items-center justify-center mb-4">
                          <Icon className="w-5 h-5 text-white" aria-hidden="true" />
                        </div>
                        <h3 className="font-display text-base font-semibold text-white">{item.step}</h3>
                        <p className="mt-2 text-xs sm:text-sm text-[#BFC3C9] leading-relaxed">{item.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Contact & Admissions Inquiry Section */}
        <section id="contact" className="py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
              <div className="lg:col-span-5">
                <p className="text-xs font-mono tracking-[0.2em] text-[#BFC3C9] mb-2">ADMISSIONS & SUPPORT</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
                  Request Seat Provisioning or Support
                </h2>
                <p className="mt-4 text-sm text-[#BFC3C9] leading-relaxed">
                  Already enrolled? Sign in with your assigned Student ID. Looking to join a cohort or extend an expired account? Send a note to the admissions desk.
                </p>

                <div className="mt-8 space-y-3 text-sm text-[#F5F5F5]">
                  <a
                    href="mailto:rdshah.work@gmail.com"
                    className="neu-inset inline-flex items-center gap-3 px-4 py-2.5 rounded-xl hover:text-white transition-colors"
                  >
                    <Mail className="w-4 h-4 text-[#BFC3C9]" aria-hidden="true" />
                    <span>rdshah.work@gmail.com</span>
                  </a>
                </div>

                <div className="mt-8">
                  <button
                    type="button"
                    onClick={() => onOpenLogin('student')}
                    className="neu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold"
                  >
                    Sign In as Student
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="lg:col-span-7">
                <form
                  onSubmit={handleContactSubmit}
                  className="neu-card-static rounded-3xl p-6 sm:p-8 space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="contact-name" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                        Full Name
                      </label>
                      <input
                        id="contact-name"
                        type="text"
                        required
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="Your name"
                        className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="contact-email" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                        Email Address
                      </label>
                      <input
                        id="contact-email"
                        type="email"
                        required
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="contact-subject" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Subject
                    </label>
                    <input
                      id="contact-subject"
                      type="text"
                      required
                      value={contactSubject}
                      onChange={(e) => setContactSubject(e.target.value)}
                      placeholder="Course enrollment or validity renewal"
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    />
                  </div>

                  <div>
                    <label htmlFor="contact-message" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Message
                    </label>
                    <textarea
                      id="contact-message"
                      rows={4}
                      required
                      value={contactMessage}
                      onChange={(e) => setContactMessage(e.target.value)}
                      placeholder="Tell us which course track you are interested in..."
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    />
                  </div>

                  {contactFeedback && (
                    <div
                      role="status"
                      className={`px-4 py-3 rounded-xl border text-xs flex items-center gap-2 ${
                        contactFeedback.type === 'ok'
                          ? 'border-white/25 bg-white/[0.06] text-white'
                          : 'border-red-400/40 bg-red-500/10 text-red-200'
                      }`}
                    >
                      {contactFeedback.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                      <span>{contactFeedback.text}</span>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={contactSending}
                      className="neu-btn-primary px-6 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                    >
                      {contactSending ? 'Sending...' : 'Send Inquiry'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Monochrome Footer */}
      <footer className="border-t border-white/10 bg-[#060607] py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <BalixaLogo size={30} />
            <div>
              <p className="font-display text-sm font-semibold tracking-[0.12em] text-white">BALIXA STUDIO</p>
              <p className="text-[11px] text-[#8E939B] tracking-[0.2em]">CREATE • LEARN • INNOVATE</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-[#BFC3C9]">
            <a href="#courses" className="hover:text-white transition-colors">Courses</a>
            <a href="#creations" className="hover:text-white transition-colors">Student Creations</a>
            <button
              type="button"
              onClick={() => onOpenLogin('student')}
              className="hover:text-white transition-colors"
            >
              Student Login
            </button>
            <button
              type="button"
              onClick={() => onOpenLogin('admin')}
              className="hover:text-white transition-colors"
            >
              Admin Console
            </button>
            <span className="text-[#8E939B]">© {new Date().getFullYear()} BALIXA STUDIO</span>
          </div>
        </div>
      </footer>

      {/* Course Syllabus Preview Modal */}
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
                <div className="w-11 h-11 rounded-xl neu-inset flex items-center justify-center text-white">
                  <CourseIcon iconKey={selectedCourse.icon_key} />
                </div>
                <div>
                  <h3 id="course-modal-title" className="font-display text-xl font-bold text-white">
                    {selectedCourse.title}
                  </h3>
                  <p className="text-xs font-mono text-[#BFC3C9] mt-0.5">
                    {selectedCourse.module_count ?? 1} module(s) · {selectedCourse.lesson_count ?? 1} lesson(s)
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

            <p className="text-sm text-[#F5F5F5] leading-relaxed">{selectedCourse.full_description}</p>

            <div className="neu-inset rounded-2xl p-4 text-xs text-[#BFC3C9] space-y-1.5">
              <p className="text-white font-medium">Included in this track:</p>
              <p>• Structured lessons, code labs, and architecture diagrams</p>
              <p>• Practical exercises, assignments, and graded quizzes</p>
              <p>• Downloadable A4 study notes and student project submission</p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setSelectedCourse(null)}
                className="neu-btn-secondary px-4 py-2 rounded-xl text-xs font-medium"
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
            <div className="aspect-[16/9] bg-[#121214] relative border-b border-white/10">
              {selectedProject.thumbnail_url ? (
                <img
                  src={selectedProject.thumbnail_url}
                  alt={selectedProject.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center neu-inset">
                  <BalixaLogo size={56} />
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
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#BFC3C9] mb-2">
                  <span>{selectedProject.author_label}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedProject.course_title}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedProject.category}</span>
                </div>
                <h3 id="showcase-modal-title" className="font-display text-2xl font-bold text-white">
                  {selectedProject.title}
                </h3>
              </div>

              <p className="text-sm text-[#F5F5F5] leading-relaxed">
                {selectedProject.full_details || selectedProject.short_description}
              </p>

              {selectedProject.technologies.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-[#8E939B] mb-1">Technologies & Tools</p>
                  <p className="text-xs font-mono text-[#F5F5F5]">
                    {selectedProject.technologies.join(' · ')}
                  </p>
                </div>
              )}

              {(selectedProject.public_feedback || selectedProject.rating) && (
                <div className="neu-inset rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-xs font-medium text-white">Mentor Review</span>
                    {selectedProject.rating && (
                      <span className="inline-flex items-center gap-1 text-xs font-mono text-[#F5F5F5] tabular-nums">
                        <Star className="w-3.5 h-3.5 fill-white text-white" aria-hidden="true" />
                        {selectedProject.rating}/5
                      </span>
                    )}
                  </div>
                  {selectedProject.public_feedback && (
                    <p className="text-xs text-[#BFC3C9] leading-relaxed">{selectedProject.public_feedback}</p>
                  )}
                </div>
              )}

              {selectedProject.screenshot_urls.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-[#8E939B] mb-2">Project Screenshots</p>
                  <div className="grid grid-cols-2 gap-3">
                    {selectedProject.screenshot_urls.map((url, idx) => (
                      <img
                        key={idx}
                        src={url}
                        alt={`${selectedProject.title} screenshot ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="rounded-xl border border-white/10 aspect-video object-cover bg-[#121212]"
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  {selectedProject.github_url && isValidSafeHttpUrl(selectedProject.github_url) && (
                    <a
                      href={selectedProject.github_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium"
                    >
                      <Github className="w-3.5 h-3.5" aria-hidden="true" />
                      GitHub Repository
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
                  {selectedProject.demo_video_url && isValidSafeHttpUrl(selectedProject.demo_video_url) && (
                    <a
                      href={selectedProject.demo_video_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium"
                    >
                      Demo Video
                    </a>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedProject(null)}
                  className="neu-btn-secondary px-4 py-2 rounded-xl text-xs"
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
