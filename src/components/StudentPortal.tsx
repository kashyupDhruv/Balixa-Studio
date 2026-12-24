import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  FileText,
  FolderGit2,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  Settings,
  User,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../lib/api';
import type { CourseItem, NotificationItem, ProjectBriefItem, StudentProfile } from '../shared/types';
import { InstituteLogo } from './BalixaLogo';
import { CourseIcon } from './CourseIcon';
import { CourseLearningView } from './student/CourseLearningView';
import { MyIdCardView } from './student/MyIdCardView';
import { MyProjectsView } from './student/MyProjectsView';
import { NotesPaymentView } from './student/NotesPaymentView';
import { ResourceCenterView } from './student/ResourceCenterView';

type StudentTab =
  | 'overview'
  | 'idcard'
  | 'courses'
  | 'notes'
  | 'resources'
  | 'projects'
  | 'notifications'
  | 'profile';

interface DashboardResponse {
  profile: StudentProfile & { days_remaining: number };
  summary: {
    assignedCourses: number;
    completedLessons: number;
    pendingLessons: number;
    overallProgressPct: number;
    unreadNotifications: number;
    projectsTotal: number;
    projectsApproved: number;
    projectsPending: number;
    bookmarkedNotesCount?: number;
    pendingAssessments?: number;
    weakTopics?: string[];
    studyPlanStats?: {
      totalTasks: number;
      completedTasks: number;
      totalPlannedMinutes?: number;
      totalMinutes?: number;
      completedMinutes: number;
      completionPct: number;
    };
    nextRecommendedLesson?: {
      lesson_id: number;
      lesson_title: string;
      course_id: number;
      course_title: string;
    } | null;
  };
  courses: Array<
    CourseItem & {
      completed_count: number;
      pending_count: number;
      progress_pct: number;
      batch_name?: string | null;
      enrollment_status?: string | null;
      course_start_date?: string | null;
      expected_completion_date?: string | null;
    }
  >;
  recentActivity: Array<{
    updated_at: string;
    lesson_title: string;
    course_title: string;
    completed: number;
    quiz_score: number | null;
  }>;
}

interface SimsOverviewResponse {
  enrollments: Array<{
    course_id: number;
    course_title: string;
    batch_code?: string | null;
    batch_name?: string | null;
    schedule_text?: string | null;
    batch_instructor?: string | null;
    instructor_name?: string | null;
    completion_status?: string | null;
  }>;
  attendanceStats: {
    totalDays: number;
    presentDays: number;
    lateDays: number;
    absentDays: number;
    excusedDays: number;
    percentage: number;
  };
  certificates: Array<{
    id: number;
    certificate_code: string;
    course_title_snapshot: string;
    issue_date: string;
    grade_remark: string;
    status: string;
  }>;
  feeSummary: {
    has_plan: boolean;
    outstanding_inr: number;
    net_paid_inr: number;
  };
  siteConfig?: {
    razorpay_enabled?: boolean;
  };
}

interface StudentPortalProps {
  onLogout: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({ onLogout, onNotify }) => {
  const [tab, setTab] = useState<StudentTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [simsOverview, setSimsOverview] = useState<SimsOverviewResponse | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCourseId, setActiveCourseId] = useState<number | null>(null);
  const [notesCourseFilter, setNotesCourseFilter] = useState<number | null>(null);
  const [contentRevision, setContentRevision] = useState<number>(1);
  const [busyCertCode, setBusyCertCode] = useState<string | null>(null);
  const [pendingProjectBrief, setPendingProjectBrief] = useState<{
    courseId: number;
    brief: ProjectBriefItem;
  } | null>(null);

  // Profile Settings form
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Password Change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const loadDashboard = async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const [dash, notif, simsRes, statusRes] = await Promise.all([
        apiJson<DashboardResponse>('/api/student/dashboard'),
        apiJson<{ notifications: NotificationItem[] }>('/api/student/notifications'),
        apiJson<SimsOverviewResponse>('/api/student/sims-overview').catch(() => null),
        apiJson<{ contentRevision: number }>('/api/student/updates/status').catch(() => ({ contentRevision: 1 })),
      ]);
      setDashboard(dash);
      setNotifications(notif.notifications);
      if (simsRes) setSimsOverview(simsRes);
      setContentRevision(statusRes.contentRevision || 1);
      if (!opts?.silent) {
        setFullName(dash.profile.full_name || '');
        setEmail(dash.profile.email || '');
        setPhone(dash.profile.phone || '');
      }
    } catch (err) {
      if (!opts?.silent) {
        onNotify(err instanceof Error ? err.message : 'Failed to load student dashboard.', 'err');
      }
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Periodic revision polling & window-focus revalidation (Firestore-safe, zero SSE 404 errors)
  useEffect(() => {
    let cancelled = false;

    const applyRevisionUpdate = (nextRev: number, announce = true) => {
      setContentRevision((prev) => {
        if (nextRev > prev) {
          loadDashboard({ silent: true });
          if (announce) onNotify('New curriculum update synced live.', 'ok');
          return nextRev;
        }
        return prev;
      });
    };

    const checkStatus = async () => {
      try {
        const res = await apiJson<{ contentRevision: number; unreadNotifications: number }>('/api/student/updates/status');
        if (!cancelled) applyRevisionUpdate(res.contentRevision, false);
      } catch {
        // ignore transient network check failures
      }
    };

    const pollInterval = setInterval(checkStatus, 30_000);
    const onFocus = () => {
      checkStatus();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      clearInterval(pollInterval);
      window.removeEventListener('focus', onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleMarkNotificationRead = async (n: NotificationItem) => {
    if (n.is_read === 0) {
      await apiJson(`/api/student/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)));
    }
    if (n.link_view === 'courses') {
      setTab('courses');
      if (n.link_entity_id) setActiveCourseId(n.link_entity_id);
    } else if (n.link_view === 'notes') {
      setTab('notes');
    } else if (n.link_view === 'projects') {
      setTab('projects');
    } else if (n.link_view === 'idcard') {
      setTab('idcard');
    } else if (n.link_view === 'profile') {
      setTab('profile');
    }
  };

  const handleMarkAllRead = async () => {
    await apiJson('/api/student/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    onNotify('All notifications marked read.', 'ok');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiJson('/api/student/profile', {
        method: 'PUT',
        body: JSON.stringify({ fullName, email, phone }),
      });
      onNotify('Profile settings saved.', 'ok');
      await loadDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save profile.', 'err');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    try {
      await apiJson('/api/auth/student/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      onNotify('Password updated securely.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to change password.', 'err');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleDownloadCertificate = async (certCode: string) => {
    setBusyCertCode(certCode);
    try {
      const { blob, filename } = await apiBlob(`/api/student/certificates/${encodeURIComponent(certCode)}/pdf`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `${certCode}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      onNotify(`Certificate ${certCode} downloaded.`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download certificate.', 'err');
    } finally {
      setBusyCertCode(null);
    }
  };

  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const navItems: Array<{ id: StudentTab; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
    { id: 'idcard', label: 'My ID Card', shortLabel: 'ID Card', icon: CreditCard },
    { id: 'courses', label: 'My Courses', shortLabel: 'Courses', icon: BookOpen },
    { id: 'notes', label: 'Notes & PDFs', shortLabel: 'Notes', icon: FileText },
    { id: 'resources', label: 'Resources & Glossary', shortLabel: 'Resources', icon: Library },
    { id: 'projects', label: 'My Projects', shortLabel: 'Projects', icon: FolderGit2 },
    { id: 'notifications', label: unreadCount > 0 ? `Notifications (${unreadCount})` : 'Notifications', shortLabel: 'Alerts', icon: Bell },
    { id: 'profile', label: 'Profile Settings', shortLabel: 'Profile', icon: Settings },
  ];

  const mobileDockItems = navItems.filter((item) =>
    (['overview', 'idcard', 'courses', 'notes', 'projects'] as StudentTab[]).includes(item.id)
  );

  const initials = (dashboard?.profile.full_name || 'BF')
    .split(' ')
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex lg:p-4 lg:gap-5">
      {/* Warm Editorial Floating Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 sticky top-4 h-[calc(100vh-2rem)] rounded-3xl bx-sidebar-glass flex-col justify-between p-5 no-print">
        <div className="space-y-6 overflow-y-auto pr-1">
          <div className="flex items-center gap-3 px-1.5">
            <InstituteLogo size={36} />
            <div className="min-w-0">
              <p className="font-display text-sm font-bold tracking-[0.06em] text-[#142B50] truncate">BRIGHT FUTURE</p>
              <p className="text-[10px] tracking-[0.16em] text-[#747B86] uppercase">STUDENT PORTAL</p>
            </div>
          </div>

          <nav className="space-y-1" aria-label="Student Workspace Navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    if (item.id !== 'courses') setActiveCourseId(null);
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs transition-all whitespace-nowrap ${
                    active
                      ? 'neu-btn-primary font-semibold'
                      : 'text-[#252A32] hover:bg-[#142B50]/8 hover:text-[#142B50] font-medium'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 pt-3 border-t border-[#DDE1EA]">
          {dashboard && (
            <div className="neu-inset rounded-2xl p-3.5 space-y-1 text-xs">
              <p className="font-semibold text-[#142B50] truncate">{dashboard.profile.full_name}</p>
              <p className="font-mono text-[11px] text-[#252A32]">{dashboard.profile.student_id}</p>
              <p className="text-[11px] text-[#747B86]">
                Valid until {formatDateShort(dashboard.profile.valid_until)}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="neu-btn-secondary w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Floating Header */}
        <header className="sticky top-2 lg:top-0 z-30 mx-3 sm:mx-6 lg:mx-0 no-print">
          <div className="liquid-glass-floating rounded-2xl h-14 px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen((v) => !v)}
                aria-label="Toggle workspace menu"
                className="lg:hidden neu-btn-secondary p-2 rounded-xl shrink-0"
              >
                {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </button>
              <span className="text-xs font-mono text-[#747B86] truncate">
                BRIGHT FUTURE / <span className="text-[#142B50] font-semibold">{navItems.find((n) => n.id === tab)?.label}</span>
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setTab('idcard')}
                className="hidden sm:inline-flex neu-btn-secondary items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold"
              >
                <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                ID Card
              </button>
              <button
                type="button"
                onClick={() => setTab('notifications')}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="neu-btn-secondary relative p-2 rounded-xl"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#D6AD55] text-[#0B1930] font-mono text-[10px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab('profile')}
                className="neu-btn-secondary flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-xl"
              >
                <span className="w-6 h-6 rounded-lg bg-[#142B50] text-white font-mono text-[11px] font-bold flex items-center justify-center">
                  {initials}
                </span>
                <span className="hidden sm:inline text-xs font-mono text-[#142B50] font-semibold">
                  {dashboard?.profile.student_id || 'Student'}
                </span>
              </button>
            </div>
          </div>

          {mobileNavOpen && (
            <div className="lg:hidden mt-2 liquid-glass-floating bx-panel-enter rounded-2xl p-3 space-y-1.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileNavOpen(false);
                      if (item.id !== 'courses') setActiveCourseId(null);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium ${
                      tab === item.id ? 'neu-btn-primary font-semibold' : 'text-[#252A32] hover:bg-[#142B50]/8'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={onLogout}
                className="neu-btn-secondary w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs text-red-700"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          )}
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-2 pt-5 pb-24 lg:pb-8">
          {loading || !dashboard ? (
            <div className="space-y-4">
              <div className="h-32 rounded-3xl neu-card-static animate-pulse" />
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-28 rounded-2xl neu-card-static animate-pulse" />
                ))}
              </div>
            </div>
          ) : tab === 'overview' ? (
            <div className="space-y-7 bx-panel-enter">
              {/* Royal Navy Welcome Bento Banner */}
              <div className="bf-bento-royal rounded-3xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-white/10 border border-[#D6AD55]/45 font-display text-lg font-bold text-white flex items-center justify-center shrink-0">
                    {initials}
                  </div>
                  <div>
                    <p className="text-xs font-mono text-[#D6AD55]">
                      {dashboard.profile.student_id} · Active Account
                    </p>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">
                      Welcome back, {dashboard.profile.full_name}
                    </h1>
                    <p className="text-xs text-white/80 mt-1.5 leading-relaxed">
                      <Calendar className="inline w-3.5 h-3.5 mr-1.5 -mt-0.5 text-[#D6AD55]" aria-hidden="true" />
                      Validity: {formatDateShort(dashboard.profile.valid_from)} to{' '}
                      {formatDateShort(dashboard.profile.valid_until)} (
                      <span className="font-mono tabular-nums text-white font-semibold">
                        {dashboard.profile.days_remaining} days left
                      </span>
                      )
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setTab('idcard')}
                    className="neu-btn-gold px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5"
                  >
                    <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                    My ID Card
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('projects')}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-white/10 text-white border border-white/25 hover:bg-white/20 whitespace-nowrap"
                  >
                    Upload Project
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('notes')}
                    className="px-4 py-2.5 rounded-xl text-xs font-medium bg-white/10 text-white border border-white/20 hover:bg-white/20 whitespace-nowrap"
                  >
                    Browse Notes & PDFs
                  </button>
                </div>
              </div>

              {/* KPI Bento Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: 'Assigned Courses',
                    value: String(dashboard.summary.assignedCourses),
                    sub: 'Active tracks',
                    icon: BookOpen,
                  },
                  {
                    label: 'Overall Progress',
                    value: `${dashboard.summary.overallProgressPct}%`,
                    sub: `${dashboard.summary.completedLessons} of ${
                      dashboard.summary.completedLessons + dashboard.summary.pendingLessons
                    } lessons`,
                    icon: CheckCircle2,
                  },
                  {
                    label: 'Attendance Rate',
                    value: `${simsOverview?.attendanceStats.percentage ?? 0}%`,
                    sub: simsOverview?.attendanceStats.totalDays
                      ? `${simsOverview.attendanceStats.presentDays} present · ${simsOverview.attendanceStats.totalDays} marked`
                      : 'No sessions marked yet',
                    icon: Calendar,
                  },
                  {
                    label: 'My Projects',
                    value: String(dashboard.summary.projectsTotal),
                    sub: `${dashboard.summary.projectsApproved} approved`,
                    icon: FolderGit2,
                  },
                ].map((kpi) => {
                  const KpiIcon = kpi.icon;
                  return (
                    <div key={kpi.label} className="neu-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2.5 h-full">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs text-[#747B86] leading-snug">{kpi.label}</p>
                        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl neu-inset flex items-center justify-center shrink-0">
                          <KpiIcon className="w-4 h-4 text-[#142B50]" aria-hidden="true" />
                        </div>
                      </div>
                      <div>
                        <p className="font-mono text-xl sm:text-2xl font-bold text-[#142B50] tabular-nums">
                          {kpi.value}
                        </p>
                        <p className="mt-0.5 text-[11px] font-mono text-[#747B86]">{kpi.sub}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Learning Momentum & Quick Hubs */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="neu-card-static rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-[11px] font-mono tracking-[0.16em] text-[#747B86]">NEXT RECOMMENDED LESSON</p>
                    {dashboard.summary.nextRecommendedLesson ? (
                      <>
                        <p className="font-display text-base font-semibold text-[#142B50]">
                          {dashboard.summary.nextRecommendedLesson.lesson_title}
                        </p>
                        <p className="text-xs text-[#747B86]">
                          {dashboard.summary.nextRecommendedLesson.course_title}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-[#747B86]">
                        All assigned lessons completed. Review notebooks or attempt final projects!
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (dashboard.summary.nextRecommendedLesson) {
                        setActiveCourseId(dashboard.summary.nextRecommendedLesson.course_id);
                      }
                      setTab('courses');
                    }}
                    className="neu-btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold w-fit"
                  >
                    {dashboard.summary.nextRecommendedLesson ? 'Resume Lesson' : 'Open Courses'}
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="neu-card-static rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#747B86]">
                      <span>NOTES &amp; LEARNING LIBRARY</span>
                      <span className="text-[#142B50] font-semibold tabular-nums">
                        {dashboard.summary.bookmarkedNotesCount ?? 0} saved
                      </span>
                    </div>
                    <p className="font-display text-base font-semibold text-[#142B50] tabular-nums">
                      {dashboard.summary.assignedCourses ?? 0} course{(dashboard.summary.assignedCourses ?? 0) === 1 ? '' : 's'} · {dashboard.summary.completedLessons ?? 0} lessons done
                    </p>
                    <p className="text-xs text-[#747B86]">
                      Access your published course notes, bookmarks, and revision materials in one place.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('notes')}
                    className="neu-btn-secondary inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium w-fit"
                  >
                    Open Notes Library
                  </button>
                </div>

                <div className="neu-card-static rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#747B86]">
                      <span>QUIZZES &amp; HUBS</span>
                      <span className="text-[#142B50] font-semibold tabular-nums">
                        {`${dashboard.summary.pendingAssessments ?? 0} quizzes open`}
                      </span>
                    </div>
                    {dashboard.summary.weakTopics && dashboard.summary.weakTopics.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {dashboard.summary.weakTopics.slice(0, 4).map((wt) => (
                          <span key={wt} className="neu-inset px-2.5 py-1 rounded-lg text-[11px] text-[#142B50] font-medium">
                            {wt}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[#747B86]">
                        Explore cheat sheets, glossary, quizzes, or track your course projects.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setTab('resources')}
                      className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs font-medium"
                    >
                      Resources
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('projects')}
                      className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs font-medium"
                    >
                      My Projects
                    </button>
                  </div>
                </div>
              </div>

              {/* Earned Certificates (if any issued) */}
              {simsOverview && simsOverview.certificates.length > 0 && (
                <section className="space-y-3">
                  <h2 className="font-display text-lg font-semibold text-[#142B50]">Earned Certificates</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {simsOverview.certificates.map((cert) => (
                      <div key={cert.id} className="neu-card rounded-2xl p-5 flex items-center justify-between gap-4">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 text-xs font-mono text-[#747B86]">
                            <Award className="w-4 h-4 text-[#D6AD55] shrink-0" aria-hidden="true" />
                            <span>{cert.certificate_code}</span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                cert.status === 'revoked' ? 'bg-red-100 text-red-900' : 'bg-emerald-100 text-emerald-900'
                              }`}
                            >
                              {cert.status === 'revoked' ? 'Revoked' : 'Valid'}
                            </span>
                          </div>
                          <p className="font-display text-base font-bold text-[#142B50] truncate">
                            {cert.course_title_snapshot}
                          </p>
                          <p className="text-xs text-[#747B86]">
                            Issued {formatDateShort(cert.issue_date)} · Grade: {cert.grade_remark}
                          </p>
                        </div>
                        {cert.status !== 'revoked' && (
                          <button
                            type="button"
                            disabled={busyCertCode === cert.certificate_code}
                            onClick={() => handleDownloadCertificate(cert.certificate_code)}
                            className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0 disabled:opacity-50"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            {busyCertCode === cert.certificate_code ? 'Preparing...' : 'PDF'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Assigned Courses */}
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="font-display text-lg font-semibold text-[#142B50]">Assigned Courses</h2>
                  <button
                    type="button"
                    onClick={() => setTab('courses')}
                    className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs font-medium"
                  >
                    View all
                  </button>
                </div>

                {dashboard.courses.length === 0 ? (
                  <div className="neu-card-static rounded-2xl p-8 text-center text-sm text-[#747B86]">
                    No courses are currently assigned to your Student ID. Contact administration.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {dashboard.courses.map((c) => {
                      const simEnroll = simsOverview?.enrollments.find((e) => e.course_id === c.id);
                      return (
                        <div
                          key={c.id}
                          className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-5"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-3 mb-4">
                              <div className="w-11 h-11 rounded-xl neu-inset flex items-center justify-center">
                                <CourseIcon iconKey={c.icon_key} className="w-5 h-5 text-[#142B50]" />
                              </div>
                              <span className="font-mono text-xs font-bold text-[#142B50] tabular-nums">{c.progress_pct}%</span>
                            </div>
                            <h3 className="font-display text-lg font-semibold text-[#142B50]">{c.title}</h3>
                            <p className="mt-1.5 text-xs text-[#747B86] line-clamp-2 leading-relaxed">
                              {c.short_description}
                            </p>
                            <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px] font-mono">
                              {c.estimated_duration && (
                                <span className="text-[#142B50] bg-[#F1F2F6] px-2.5 py-1 rounded-lg">
                                  {c.estimated_duration}
                                </span>
                              )}
                              {(simEnroll?.batch_name || c.batch_name || simEnroll?.batch_instructor || simEnroll?.instructor_name) && (
                                <span className="text-[#142B50] bg-[#F1F2F6] px-2.5 py-1 rounded-lg">
                                  {simEnroll?.batch_name || c.batch_name
                                    ? `Batch: ${simEnroll?.batch_name || c.batch_name}`
                                    : 'Assigned Track'}
                                  {simEnroll?.batch_instructor || simEnroll?.instructor_name
                                    ? ` · Mentor: ${simEnroll.batch_instructor || simEnroll.instructor_name}`
                                    : ''}
                                </span>
                              )}
                              <span className="text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-lg capitalize">
                                {c.enrollment_status || 'active'}
                              </span>
                            </div>
                            {(c.course_start_date || c.expected_completion_date) && (
                              <p className="mt-1.5 text-[11px] font-mono text-[#747B86]">
                                {c.course_start_date ? `Start: ${formatDateShort(c.course_start_date)}` : ''}
                                {c.course_start_date && c.expected_completion_date ? ' · ' : ''}
                                {c.expected_completion_date ? `Target: ${formatDateShort(c.expected_completion_date)}` : ''}
                              </p>
                            )}
                          </div>

                          <div className="space-y-3.5">
                            <div className="w-full h-2 rounded-full neu-progress-track overflow-hidden">
                              <div
                                className="h-full rounded-full neu-progress-fill"
                                style={{ width: `${c.progress_pct}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between gap-3 text-xs">
                              <span className="font-mono text-[#747B86] tabular-nums">
                                {c.completed_count} completed · {c.pending_count} pending
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveCourseId(c.id);
                                  setTab('courses');
                                }}
                                className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                              >
                                Continue Learning
                                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Recent Learning Activity */}
              <section className="space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#142B50]">Recent Learning Activity</h2>
                <div className="neu-card-static rounded-2xl divide-y divide-[#DDE1EA] overflow-hidden">
                  {dashboard.recentActivity.length === 0 ? (
                    <p className="p-6 text-xs text-[#747B86]">
                      Complete lessons or quizzes to see your learning history here.
                    </p>
                  ) : (
                    dashboard.recentActivity.map((act, idx) => (
                      <div key={idx} className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
                        <div>
                          <p className="text-[#142B50] font-semibold">{act.lesson_title}</p>
                          <p className="text-[#747B86] mt-0.5">{act.course_title}</p>
                        </div>
                        <div className="text-right font-mono text-[#747B86] tabular-nums">
                          <p className="text-[#142B50] font-semibold">
                            {act.completed ? 'Completed' : 'Saved'}
                            {act.quiz_score !== null ? ` · ${act.quiz_score}%` : ''}
                          </p>
                          <p className="mt-0.5">{formatDateShort(act.updated_at)}</p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          ) : tab === 'idcard' ? (
            <MyIdCardView onNotify={onNotify} />
          ) : tab === 'courses' ? (
            activeCourseId ? (
              <CourseLearningView
                courseId={activeCourseId}
                contentRevision={contentRevision}
                onBack={() => {
                  setActiveCourseId(null);
                  loadDashboard();
                }}
                onOpenNotesTab={(cid) => {
                  setNotesCourseFilter(cid);
                  setTab('notes');
                }}
                onStartProjectBrief={(brief, cid) => {
                  setPendingProjectBrief({ courseId: cid, brief });
                  setTab('projects');
                }}
                onNotify={onNotify}
              />
            ) : (
              <div className="space-y-6 bx-panel-enter">
                <div>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50]">My Assigned Courses</h1>
                  <p className="text-sm text-[#747B86] mt-1">
                    Access your enrolled Bright Future Computer Training Centre tracks, interactive lessons, quizzes, and assignments.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {dashboard.courses.map((c) => (
                    <div
                      key={c.id}
                      className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-3 mb-4">
                          <div className="w-11 h-11 rounded-xl neu-inset flex items-center justify-center">
                            <CourseIcon iconKey={c.icon_key} className="w-5 h-5 text-[#142B50]" />
                          </div>
                          <span className="font-mono text-xs text-[#142B50] font-semibold tabular-nums">
                            {c.completed_count}/{c.lesson_count} lessons · {c.progress_pct}%
                          </span>
                        </div>
                        <h2 className="font-display text-xl font-semibold text-[#142B50]">{c.title}</h2>
                        <p className="mt-2 text-sm text-[#747B86] leading-relaxed">{c.full_description}</p>
                        <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-mono">
                          {c.estimated_duration && (
                            <span className="text-[#142B50] bg-[#F1F2F6] px-2.5 py-1 rounded-lg">
                              {c.estimated_duration}
                            </span>
                          )}
                          {c.batch_name && (
                            <span className="text-[#142B50] bg-[#F1F2F6] px-2.5 py-1 rounded-lg">
                              Batch: {c.batch_name}
                            </span>
                          )}
                          <span className="text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-lg capitalize">
                            {c.enrollment_status || 'active'}
                          </span>
                        </div>
                        {(c.course_start_date || c.expected_completion_date) && (
                          <p className="mt-1.5 text-[11px] font-mono text-[#747B86]">
                            {c.course_start_date ? `Start: ${formatDateShort(c.course_start_date)}` : ''}
                            {c.course_start_date && c.expected_completion_date ? ' · ' : ''}
                            {c.expected_completion_date ? `Target: ${formatDateShort(c.expected_completion_date)}` : ''}
                          </p>
                        )}
                      </div>
                      <div className="space-y-3">
                        <div className="w-full h-2 rounded-full neu-progress-track overflow-hidden">
                          <div
                            className="h-full rounded-full neu-progress-fill"
                            style={{ width: `${c.progress_pct}%` }}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveCourseId(c.id)}
                          className="neu-btn-primary w-full py-2.5 px-4 rounded-xl text-xs font-semibold"
                        >
                          Continue Learning
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          ) : tab === 'notes' ? (
            <NotesPaymentView
              courses={dashboard.courses}
              initialCourseFilter={notesCourseFilter}
              contentRevision={contentRevision}
              onNotify={onNotify}
            />
          ) : tab === 'resources' ? (
            <ResourceCenterView courses={dashboard.courses} onNotify={onNotify} />
          ) : tab === 'projects' ? (
            <MyProjectsView
              courses={dashboard.courses}
              initialBrief={pendingProjectBrief}
              onClearInitialBrief={() => setPendingProjectBrief(null)}
              onNotify={onNotify}
            />
          ) : tab === 'notifications' ? (
            <div className="space-y-6 bx-panel-enter">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#142B50]">Notifications</h1>
                  <p className="text-sm text-[#747B86] mt-1">
                    Course assignments, project feedback, and validity reminders.
                  </p>
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="neu-btn-secondary px-4 py-2 rounded-xl text-xs font-medium"
                  >
                    Mark All Read
                  </button>
                )}
              </div>

              <div className="neu-card-static rounded-2xl divide-y divide-[#DDE1EA] overflow-hidden">
                {notifications.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#747B86]">No notifications yet.</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleMarkNotificationRead(n)}
                      className={`w-full text-left px-6 py-4 flex items-start justify-between gap-4 hover:bg-[#F6F5F1] transition-colors ${
                        n.is_read === 0 ? 'bg-[#142B50]/[0.04]' : ''
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {n.badge_label && (
                            <span className="px-2 py-0.5 rounded bg-[#142B50] text-white font-mono text-[10px] font-bold">
                              {n.badge_label}
                            </span>
                          )}
                          <p className="text-sm font-semibold text-[#142B50]">
                            {n.is_read === 0 ? '• ' : ''}
                            {n.title}
                          </p>
                        </div>
                        <p className="text-xs text-[#747B86]">{n.message}</p>
                      </div>
                      <span className="text-[11px] font-mono text-[#747B86] shrink-0 tabular-nums">
                        {formatDateShort(n.created_at)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="max-w-2xl space-y-6 bx-panel-enter">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#142B50]">Profile & Security Settings</h1>
                <p className="text-sm text-[#747B86] mt-1">
                  Manage your display profile, view account validity, and update your password.
                </p>
              </div>

              <div className="neu-card-static rounded-2xl p-6 space-y-3 text-xs">
                <div className="flex items-center gap-2 font-semibold text-[#142B50]">
                  <User className="w-4 h-4" aria-hidden="true" />
                  Account Status & Validity
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <div className="neu-inset rounded-xl p-3">
                    <p className="text-[#747B86]">Student ID</p>
                    <p className="font-mono font-bold text-[#142B50] mt-0.5">{dashboard.profile.student_id}</p>
                  </div>
                  <div className="neu-inset rounded-xl p-3">
                    <p className="text-[#747B86]">Valid From</p>
                    <p className="font-mono font-semibold text-[#142B50] mt-0.5">{formatDateShort(dashboard.profile.valid_from)}</p>
                  </div>
                  <div className="neu-inset rounded-xl p-3">
                    <p className="text-[#747B86]">Expiry Date</p>
                    <p className="font-mono font-semibold text-[#142B50] mt-0.5">
                      {formatDateShort(dashboard.profile.valid_until)} ({dashboard.profile.days_remaining}d)
                    </p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} className="neu-card-static rounded-2xl p-6 space-y-4">
                <h2 className="font-display text-base font-semibold text-[#142B50]">Profile Information</h2>
                <div>
                  <label htmlFor="prof-name" className="block text-xs font-medium text-[#252A32] mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="prof-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="prof-email" className="block text-xs font-medium text-[#252A32] mb-1.5">
                      Email
                    </label>
                    <input
                      id="prof-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-phone" className="block text-xs font-medium text-[#252A32] mb-1.5">
                      Phone
                    </label>
                    <input
                      id="prof-phone"
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    {savingProfile ? 'Saving...' : 'Save Profile'}
                  </button>
                </div>
              </form>

              <form onSubmit={handleChangePassword} className="neu-card-static rounded-2xl p-6 space-y-4">
                <h2 className="font-display text-base font-semibold text-[#142B50]">Change Password</h2>
                <div>
                  <label htmlFor="prof-curr-pw" className="block text-xs font-medium text-[#252A32] mb-1.5">
                    Current Password
                  </label>
                  <input
                    id="prof-curr-pw"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="prof-new-pw" className="block text-xs font-medium text-[#252A32] mb-1.5">
                    New Password (min 8 characters)
                  </label>
                  <input
                    id="prof-new-pw"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="neu-btn-secondary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {savingPassword ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </main>
      </div>

      {/* Compact Mobile Bottom Dock */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-2 inset-x-3 z-30 h-14 rounded-2xl liquid-glass-floating grid grid-cols-5 items-center px-1 no-print"
      >
        {mobileDockItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setMobileNavOpen(false);
                if (item.id !== 'courses') setActiveCourseId(null);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium transition-all ${
                active ? 'neu-btn-primary font-semibold' : 'text-[#747B86]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
