import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  FolderGit2,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  Settings,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { apiJson, formatDateShort, getAuthToken } from '../lib/api';
import type { CourseItem, NotificationItem, ProjectBriefItem, StudentProfile } from '../shared/types';
import { BalixaLogo } from './BalixaLogo';
import { CourseIcon } from './CourseIcon';
import { CareerHubView } from './student/CareerHubView';
import { CourseLearningView } from './student/CourseLearningView';
import { MyFeesView } from './student/MyFeesView';
import { MyProjectsView } from './student/MyProjectsView';
import { NotesPaymentView } from './student/NotesPaymentView';
import { ResourceCenterView } from './student/ResourceCenterView';
import { StudyPlannerView } from './student/StudyPlannerView';

type StudentTab =
  | 'overview'
  | 'courses'
  | 'notes'
  | 'resources'
  | 'planner'
  | 'career'
  | 'projects'
  | 'fees'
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
  courses: Array<CourseItem & { completed_count: number; pending_count: number; progress_pct: number }>;
  recentActivity: Array<{
    updated_at: string;
    lesson_title: string;
    course_title: string;
    completed: number;
    quiz_score: number | null;
  }>;
}

interface StudentPortalProps {
  onLogout: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({ onLogout, onNotify }) => {
  const [tab, setTab] = useState<StudentTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCourseId, setActiveCourseId] = useState<number | null>(null);
  const [notesCourseFilter, setNotesCourseFilter] = useState<number | null>(null);
  const [contentRevision, setContentRevision] = useState<number>(1);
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
      const [dash, notif, statusRes] = await Promise.all([
        apiJson<DashboardResponse>('/api/student/dashboard'),
        apiJson<{ notifications: NotificationItem[] }>('/api/student/notifications'),
        apiJson<{ contentRevision: number }>('/api/student/updates/status').catch(() => ({ contentRevision: 1 })),
      ]);
      setDashboard(dash);
      setNotifications(notif.notifications);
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

  // Authenticated SSE live update listener + focus/periodic revalidation fallback
  useEffect(() => {
    let cancelled = false;
    let activeController: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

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

    const connectSse = async () => {
      const token = getAuthToken();
      if (!token || cancelled) return;
      activeController = new AbortController();
      try {
        const response = await fetch('/api/student/updates/stream', {
          headers: { Authorization: `Bearer ${token}` },
          signal: activeController.signal,
        });
        if (!response.ok || !response.body) {
          throw new Error('SSE unavailable');
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const lines = frame.split('\n');
            let evtName = 'message';
            let dataStr = '';
            for (const line of lines) {
              if (line.startsWith('event:')) evtName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (!dataStr) continue;
            try {
              const parsed = JSON.parse(dataStr) as { revision?: number; contentRevision?: number };
              if (evtName === 'content_updated' && typeof parsed.revision === 'number') {
                applyRevisionUpdate(parsed.revision, true);
              } else if (evtName === 'connected' && typeof parsed.contentRevision === 'number') {
                applyRevisionUpdate(parsed.contentRevision, false);
              }
            } catch {
              // ignore heartbeat/non-json frames
            }
          }
        }
      } catch {
        // reconnect smoothly on transient drop
      }
      if (!cancelled) {
        reconnectTimer = setTimeout(connectSse, 8000);
      }
    };

    connectSse();
    const pollInterval = setInterval(checkStatus, 30_000);
    const onFocus = () => {
      checkStatus();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      activeController?.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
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
    } else if (n.link_view === 'fees') {
      setTab('fees');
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

  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const navItems: Array<{ id: StudentTab; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
    { id: 'courses', label: 'My Courses', shortLabel: 'Courses', icon: BookOpen },
    { id: 'notes', label: 'Notes & PDFs', shortLabel: 'Notes', icon: FileText },
    { id: 'resources', label: 'Resources & Glossary', shortLabel: 'Resources', icon: Library },
    { id: 'planner', label: 'Study Planner', shortLabel: 'Planner', icon: Clock },
    { id: 'career', label: 'Career Hub', shortLabel: 'Career', icon: Briefcase },
    { id: 'projects', label: 'My Projects', shortLabel: 'Projects', icon: FolderGit2 },
    { id: 'fees', label: 'My Fees & Receipts', shortLabel: 'Fees', icon: Wallet },
    { id: 'notifications', label: unreadCount > 0 ? `Notifications (${unreadCount})` : 'Notifications', shortLabel: 'Alerts', icon: Bell },
    { id: 'profile', label: 'Profile Settings', shortLabel: 'Profile', icon: Settings },
  ];

  const mobileDockItems = navItems.filter((item) =>
    (['overview', 'courses', 'notes', 'planner', 'projects'] as StudentTab[]).includes(item.id)
  );

  const initials = (dashboard?.profile.full_name || 'BX')
    .split(' ')
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#F5F5F5] flex lg:p-4 lg:gap-5">
      {/* Floating Liquid-Glass Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 sticky top-4 h-[calc(100vh-2rem)] rounded-3xl bx-sidebar-glass flex-col justify-between p-5">
        <div className="space-y-7">
          <div className="flex items-center gap-3 px-1.5">
            <BalixaLogo size={36} />
            <div>
              <p className="font-display text-sm font-bold tracking-[0.14em] text-white">BALIXA STUDIO</p>
              <p className="text-[10px] tracking-[0.2em] text-[#BFC3C9]">STUDENT PORTAL</p>
            </div>
          </div>

          <nav className="space-y-1.5" aria-label="Student Workspace Navigation">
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
                      : 'text-[#BFC3C9] hover:bg-white/[0.06] hover:text-white font-medium'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3">
          {dashboard && (
            <div className="neu-inset rounded-2xl p-3.5 space-y-1 text-xs">
              <p className="font-semibold text-white truncate">{dashboard.profile.full_name}</p>
              <p className="font-mono text-[11px] text-[#BFC3C9]">{dashboard.profile.student_id}</p>
              <p className="text-[11px] text-[#8E939B]">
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
        {/* Floating Liquid-Glass Header */}
        <header className="sticky top-2 lg:top-0 z-30 mx-3 sm:mx-6 lg:mx-0">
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
              <span className="text-xs font-mono text-[#BFC3C9] truncate">
                BALIXA STUDIO / {navItems.find((n) => n.id === tab)?.label}
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setTab('notifications')}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="neu-btn-secondary relative p-2 rounded-xl"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-white text-black font-mono text-[10px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab('profile')}
                className="neu-btn-secondary flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-xl"
              >
                <span className="w-6 h-6 rounded-lg bg-white text-black font-mono text-[11px] font-bold flex items-center justify-center">
                  {initials}
                </span>
                <span className="hidden sm:inline text-xs font-mono text-[#F5F5F5]">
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
                      tab === item.id ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9] hover:bg-white/5'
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
                className="neu-btn-secondary w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs text-red-300"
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
            <div className="space-y-8 bx-panel-enter">
              {/* Liquid-Glass Welcome Panel */}
              <div className="liquid-glass rounded-3xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl neu-inset font-display text-lg font-bold text-white flex items-center justify-center shrink-0">
                    {initials}
                  </div>
                  <div>
                    <p className="text-xs font-mono text-[#BFC3C9]">
                      {dashboard.profile.student_id} · Active Account
                    </p>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">
                      Welcome back, {dashboard.profile.full_name}
                    </h1>
                    <p className="text-xs text-[#BFC3C9] mt-1.5 leading-relaxed">
                      <Calendar className="inline w-3.5 h-3.5 mr-1.5 -mt-0.5 text-[#BFC3C9]" aria-hidden="true" />
                      Validity: {formatDateShort(dashboard.profile.valid_from)} to{' '}
                      {formatDateShort(dashboard.profile.valid_until)} (
                      <span className="font-mono tabular-nums text-white">
                        {dashboard.profile.days_remaining} days left
                      </span>
                      )
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setTab('projects')}
                    className="neu-btn-primary px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap"
                  >
                    Upload Project
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('notes')}
                    className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap"
                  >
                    Browse Notes & PDFs
                  </button>
                </div>
              </div>

              {/* Neumorphic KPI Widgets */}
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
                    sub: 'Course completion',
                    icon: CheckCircle2,
                  },
                  {
                    label: 'Lessons Completed',
                    value: `${dashboard.summary.completedLessons} / ${
                      dashboard.summary.completedLessons + dashboard.summary.pendingLessons
                    }`,
                    sub: 'Syllabus lessons',
                    icon: LayoutDashboard,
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
                        <p className="text-xs text-[#BFC3C9] leading-snug">{kpi.label}</p>
                        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl neu-inset flex items-center justify-center shrink-0">
                          <KpiIcon className="w-4 h-4 text-[#F5F5F5]" aria-hidden="true" />
                        </div>
                      </div>
                      <div>
                        <p className="font-mono text-xl sm:text-2xl font-bold text-white tabular-nums">
                          {kpi.value}
                        </p>
                        <p className="mt-0.5 text-[11px] font-mono text-[#8E939B]">{kpi.sub}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Learning Momentum & Quick Hubs */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="liquid-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-[11px] font-mono tracking-[0.16em] text-[#BFC3C9]">NEXT RECOMMENDED LESSON</p>
                    {dashboard.summary.nextRecommendedLesson ? (
                      <>
                        <p className="font-display text-base font-semibold text-white">
                          {dashboard.summary.nextRecommendedLesson.lesson_title}
                        </p>
                        <p className="text-xs text-[#BFC3C9]">
                          {dashboard.summary.nextRecommendedLesson.course_title}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-[#BFC3C9]">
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
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#BFC3C9]">
                      <span>WEEKLY STUDY PLANNER</span>
                      <span className="text-white tabular-nums">
                        {dashboard.summary.studyPlanStats?.completionPct ?? 0}%
                      </span>
                    </div>
                    <p className="font-display text-base font-semibold text-white tabular-nums">
                      {dashboard.summary.studyPlanStats?.completedMinutes ?? 0} /{' '}
                      {dashboard.summary.studyPlanStats?.totalPlannedMinutes ??
                        dashboard.summary.studyPlanStats?.totalMinutes ??
                        0}{' '}
                      mins logged
                    </p>
                    <p className="text-xs text-[#BFC3C9]">
                      {dashboard.summary.studyPlanStats?.completedTasks ?? 0} of{' '}
                      {dashboard.summary.studyPlanStats?.totalTasks ?? 0} weekly blocks completed ·{' '}
                      {dashboard.summary.bookmarkedNotesCount ?? 0} notebooks bookmarked
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('planner')}
                    className="neu-btn-secondary inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium w-fit"
                  >
                    Open Study Planner
                  </button>
                </div>

                <div className="neu-card-static rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#BFC3C9]">
                      <span>FOCUS TOPICS & HUBS</span>
                      <span className="text-white tabular-nums">
                        {dashboard.summary.pendingAssessments ?? 0} quizzes open
                      </span>
                    </div>
                    {dashboard.summary.weakTopics && dashboard.summary.weakTopics.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {dashboard.summary.weakTopics.slice(0, 4).map((wt) => (
                          <span key={wt} className="neu-inset px-2.5 py-1 rounded-lg text-[11px] text-white">
                            {wt}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[#BFC3C9]">
                        No weak assessment topics flagged yet. Explore cheat sheets, glossary, and placement prep.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setTab('resources')}
                      className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs font-medium"
                    >
                      Resources & Glossary
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('career')}
                      className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs font-medium"
                    >
                      Career Hub
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('fees')}
                      className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs font-medium"
                    >
                      My Fees
                    </button>
                  </div>
                </div>
              </div>

              {/* Interactive Hybrid Course Cards */}
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="font-display text-lg font-semibold text-white">Assigned Courses</h2>
                  <button
                    type="button"
                    onClick={() => setTab('courses')}
                    className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs font-medium"
                  >
                    View all
                  </button>
                </div>

                {dashboard.courses.length === 0 ? (
                  <div className="neu-card-static rounded-2xl p-8 text-center text-sm text-[#BFC3C9]">
                    No courses are currently assigned to your Student ID. Contact administration.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {dashboard.courses.map((c) => (
                      <div
                        key={c.id}
                        className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-5"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-3 mb-4">
                            <div className="w-11 h-11 rounded-xl neu-inset flex items-center justify-center">
                              <CourseIcon iconKey={c.icon_key} className="w-5 h-5 text-white" />
                            </div>
                            <span className="font-mono text-xs text-white tabular-nums">{c.progress_pct}%</span>
                          </div>
                          <h3 className="font-display text-lg font-semibold text-white">{c.title}</h3>
                          <p className="mt-1.5 text-xs text-[#BFC3C9] line-clamp-2 leading-relaxed">
                            {c.short_description}
                          </p>
                        </div>

                        <div className="space-y-3.5">
                          <div className="w-full h-2 rounded-full neu-progress-track overflow-hidden">
                            <div
                              className="h-full rounded-full neu-progress-fill"
                              style={{ width: `${c.progress_pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <span className="font-mono text-[#8E939B] tabular-nums">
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
                    ))}
                  </div>
                )}
              </section>

              {/* Recent Learning Activity (Liquid Glass Panel) */}
              <section className="space-y-3">
                <h2 className="font-display text-lg font-semibold text-white">Recent Learning Activity</h2>
                <div className="liquid-glass rounded-2xl divide-y divide-white/10 overflow-hidden">
                  {dashboard.recentActivity.length === 0 ? (
                    <p className="p-6 text-xs text-[#8E939B]">
                      Complete lessons or quizzes to see your learning history here.
                    </p>
                  ) : (
                    dashboard.recentActivity.map((act, idx) => (
                      <div key={idx} className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
                        <div>
                          <p className="text-white font-medium">{act.lesson_title}</p>
                          <p className="text-[#BFC3C9] mt-0.5">{act.course_title}</p>
                        </div>
                        <div className="text-right font-mono text-[#BFC3C9] tabular-nums">
                          <p className="text-white">
                            {act.completed ? 'Completed' : 'Saved'}
                            {act.quiz_score !== null ? ` · ${act.quiz_score}%` : ''}
                          </p>
                          <p className="mt-0.5 text-[#8E939B]">{formatDateShort(act.updated_at)}</p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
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
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">My Assigned Courses</h1>
                  <p className="text-sm text-[#BFC3C9] mt-1">
                    Access your enrolled BALIXA STUDIO tracks, interactive lessons, quizzes, and assignments.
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
                            <CourseIcon iconKey={c.icon_key} className="w-5 h-5 text-white" />
                          </div>
                          <span className="font-mono text-xs text-[#F5F5F5] tabular-nums">
                            {c.completed_count}/{c.lesson_count} lessons · {c.progress_pct}%
                          </span>
                        </div>
                        <h2 className="font-display text-xl font-semibold text-white">{c.title}</h2>
                        <p className="mt-2 text-sm text-[#BFC3C9] leading-relaxed">{c.full_description}</p>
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
          ) : tab === 'planner' ? (
            <StudyPlannerView
              courses={dashboard.courses}
              weakTopics={dashboard.summary.weakTopics || []}
              bookmarkedNotesCount={dashboard.summary.bookmarkedNotesCount || 0}
              pendingAssessments={dashboard.summary.pendingAssessments || 0}
              nextRecommendedLesson={dashboard.summary.nextRecommendedLesson || null}
              onOpenCourse={(cid) => {
                setActiveCourseId(cid);
                setTab('courses');
              }}
              onNotify={onNotify}
            />
          ) : tab === 'career' ? (
            <CareerHubView onNotify={onNotify} />
          ) : tab === 'projects' ? (
            <MyProjectsView
              courses={dashboard.courses}
              initialBrief={pendingProjectBrief}
              onClearInitialBrief={() => setPendingProjectBrief(null)}
              onNotify={onNotify}
            />
          ) : tab === 'fees' ? (
            <MyFeesView onNotify={onNotify} />
          ) : tab === 'notifications' ? (
            <div className="space-y-6 bx-panel-enter">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-white">Notifications</h1>
                  <p className="text-sm text-[#BFC3C9] mt-1">
                    Course assignments, payment verifications, project feedback, and validity reminders.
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

              <div className="liquid-glass rounded-2xl divide-y divide-white/10 overflow-hidden">
                {notifications.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#8E939B]">No notifications yet.</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleMarkNotificationRead(n)}
                      className={`w-full text-left px-6 py-4 flex items-start justify-between gap-4 hover:bg-white/[0.05] transition-colors ${
                        n.is_read === 0 ? 'bg-white/[0.04]' : ''
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {n.badge_label && (
                            <span className="px-2 py-0.5 rounded bg-white text-black font-mono text-[10px] font-bold">
                              {n.badge_label}
                            </span>
                          )}
                          <p className="text-sm font-semibold text-white">
                            {n.is_read === 0 ? '• ' : ''}
                            {n.title}
                          </p>
                        </div>
                        <p className="text-xs text-[#BFC3C9]">{n.message}</p>
                      </div>
                      <span className="text-[11px] font-mono text-[#8E939B] shrink-0 tabular-nums">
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
                <h1 className="font-display text-2xl font-bold text-white">Profile & Security Settings</h1>
                <p className="text-sm text-[#BFC3C9] mt-1">
                  Manage your display profile, view account validity, and update your password.
                </p>
              </div>

              <div className="liquid-glass rounded-2xl p-6 space-y-3 text-xs">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <User className="w-4 h-4" aria-hidden="true" />
                  Account Status & Validity
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <div className="neu-inset rounded-xl p-3">
                    <p className="text-[#8E939B]">Student ID</p>
                    <p className="font-mono text-white mt-0.5">{dashboard.profile.student_id}</p>
                  </div>
                  <div className="neu-inset rounded-xl p-3">
                    <p className="text-[#8E939B]">Valid From</p>
                    <p className="font-mono text-white mt-0.5">{formatDateShort(dashboard.profile.valid_from)}</p>
                  </div>
                  <div className="neu-inset rounded-xl p-3">
                    <p className="text-[#8E939B]">Expiry Date</p>
                    <p className="font-mono text-white mt-0.5">
                      {formatDateShort(dashboard.profile.valid_until)} ({dashboard.profile.days_remaining}d)
                    </p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} className="neu-card-static rounded-2xl p-6 space-y-4">
                <h2 className="font-display text-base font-semibold text-white">Profile Information</h2>
                <div>
                  <label htmlFor="prof-name" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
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
                    <label htmlFor="prof-email" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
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
                    <label htmlFor="prof-phone" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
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
                <h2 className="font-display text-base font-semibold text-white">Change Password</h2>
                <div>
                  <label htmlFor="prof-curr-pw" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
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
                  <label htmlFor="prof-new-pw" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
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

      {/* Compact Liquid-Glass Mobile Bottom Dock (aggregate fixed chrome <= 116px) */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-2 inset-x-3 z-30 h-14 rounded-2xl liquid-glass-floating grid grid-cols-5 items-center px-1"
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
                active ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9]'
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
