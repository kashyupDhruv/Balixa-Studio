import React, { useEffect, useState } from 'react';
import {
  Bell,
  BookOpen,
  ClipboardCheck,
  CreditCard,
  FolderCheck,
  Globe,
  IdCard,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiJson, formatDateShort } from '../lib/api';
import type { AdmissionEnquiryItem, CourseItem, NotificationItem } from '../shared/types';
import { InstituteLogo } from './BalixaLogo';
import { ErrorBoundary } from './ErrorBoundary';
import type { AdminUser } from './LoginModal';
import { AdminContentHubView } from './admin/AdminContentHubView';
import { AdminCoursesView } from './admin/AdminCoursesView';
import { AdminGradingView } from './admin/AdminGradingView';
import { AdminIdCardStudioView } from './admin/AdminIdCardStudioView';
import { AdminOperationsView } from './admin/AdminOperationsView';
import { AdminPaymentsView } from './admin/AdminPaymentsView';
import { AdminProjectsView } from './admin/AdminProjectsView';
import { AdminSimsView } from './admin/AdminSimsView';
import { AdminStudentsView } from './admin/AdminStudentsView';

type AdminTab =
  | 'overview'
  | 'sims'
  | 'idcards'
  | 'operations'
  | 'students'
  | 'courses'
  | 'cms_hub'
  | 'grading'
  | 'payments'
  | 'projects'
  | 'notifications'
  | 'settings';

interface AdminOverviewResponse {
  stats: {
    totalStudents: number;
    activeStudents: number;
    expiredStudents: number;
    activeCourses: number;
    pendingPayments: number;
    approvedPaymentsCount: number;
    approvedPaymentsTotalInr: number;
    totalProjects: number;
    pendingProjects: number;
    unreadNotifications: number;
  };
  recentActivity: Array<{
    updated_at: string;
    student_code: string;
    student_name: string;
    lesson_title: string;
    course_title: string;
    completed: number;
  }>;
  recentUploads: Array<{
    id: number;
    title: string;
    status: string;
    updated_at: string;
    student_code: string;
    student_name: string;
    course_title: string;
  }>;
  auditLogs: Array<{
    id: number;
    actor_type: string;
    actor_id: string;
    action: string;
    target_type: string;
    target_id: string;
    created_at: string;
  }>;
}

interface AdminPortalProps {
  admin: AdminUser;
  courses: CourseItem[];
  onCoursesChanged: () => void;
  onLogout: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  admin,
  courses,
  onCoursesChanged,
  onLogout,
  onNotify,
}) => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [enquiryToConvert, setEnquiryToConvert] = useState<AdmissionEnquiryItem | null>(null);

  // Settings state
  const [upiId, setUpiId] = useState('');
  const [upiPayeeName, setUpiPayeeName] = useState('');
  const [maxUploadMb, setMaxUploadMb] = useState('25');
  const [maxVideoUploadMb, setMaxVideoUploadMb] = useState('50');
  const [savingSettings, setSavingSettings] = useState(false);
  const [syncingDefaults, setSyncingDefaults] = useState(false);

  const loadAdminOverview = async () => {
    setLoading(true);
    try {
      const [ov, notif, cfg] = await Promise.all([
        apiJson<AdminOverviewResponse>('/api/admin/overview'),
        apiJson<{ notifications: NotificationItem[] }>('/api/admin/notifications'),
        apiJson<{ config: Record<string, string> }>('/api/admin/settings'),
      ]);
      setOverview(ov);
      setNotifications(notif.notifications);
      setUpiId(cfg.config.upi_id || '');
      setUpiPayeeName(cfg.config.upi_payee_name || '');
      setMaxUploadMb(cfg.config.max_upload_mb || '25');
      setMaxVideoUploadMb(cfg.config.max_video_upload_mb || '50');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load admin overview.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAdminOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleMarkAllRead = async () => {
    await apiJson('/api/admin/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    onNotify('Admin notifications marked read.', 'ok');
  };

  const handleMarkOneRead = async (n: NotificationItem) => {
    if (n.is_read === 0) {
      await apiJson(`/api/admin/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)));
    }
    if (n.link_view === 'payments') setTab('payments');
    else if (n.link_view === 'projects') setTab('projects');
    else if (n.link_view === 'grading') setTab('grading');
    else if (n.link_view === 'operations') setTab('operations');
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await apiJson('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          upiId,
          upiPayeeName,
          maxUploadMb: Number(maxUploadMb),
          maxVideoUploadMb: Number(maxVideoUploadMb),
        }),
      });
      onNotify('Platform configuration saved to PostgreSQL.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update settings.', 'err');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSyncDefaults = async () => {
    setSyncingDefaults(true);
    try {
      const res = await apiJson<{ coursesAdded: number; additionalAdded: number; settingsAdded: number }>(
        '/api/admin/sync-defaults',
        { method: 'POST' }
      );
      await Promise.all([loadAdminOverview(), onCoursesChanged()]);
      onNotify(
        `Sync complete: added ${res.coursesAdded} course(s), ${res.additionalAdded} short course(s), and ${res.settingsAdded} setting(s) without overwriting existing data.`,
        'ok'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to sync default data.', 'err');
    } finally {
      setSyncingDefaults(false);
    }
  };

  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const navItems: Array<{
    id: AdminTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: 'Overview', shortLabel: 'Overview', icon: LayoutDashboard },
    { id: 'sims', label: 'SIMS & Admissions', shortLabel: 'SIMS', icon: UserPlus },
    { id: 'idcards', label: 'ID Card Studio', shortLabel: 'ID Cards', icon: IdCard },
    { id: 'operations', label: 'Enquiries & Ops', shortLabel: 'Ops CMS', icon: Globe },
    { id: 'students', label: 'Students Directory', shortLabel: 'Students', icon: Users },
    { id: 'courses', label: 'Course Builder', shortLabel: 'Courses', icon: BookOpen },
    { id: 'cms_hub', label: 'Content Hub', shortLabel: 'CMS Hub', icon: Layers },
    { id: 'grading', label: 'Grading Queue', shortLabel: 'Grading', icon: ClipboardCheck },
    {
      id: 'payments',
      label: overview?.stats.pendingPayments
        ? `Notes Payments (${overview.stats.pendingPayments})`
        : 'Notes Payments',
      shortLabel: 'Notes Pay',
      icon: CreditCard,
    },
    {
      id: 'projects',
      label: overview?.stats.pendingProjects
        ? `Project Review (${overview.stats.pendingProjects})`
        : 'Project Review',
      shortLabel: 'Projects',
      icon: FolderCheck,
    },
    {
      id: 'notifications',
      label: unreadCount > 0 ? `Notifications (${unreadCount})` : 'Notifications',
      shortLabel: 'Alerts',
      icon: Bell,
    },
    { id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Settings },
  ];

  const mobileDockItems = navItems.filter((item) =>
    (['overview', 'sims', 'idcards', 'students', 'courses'] as AdminTab[]).includes(item.id)
  );

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex lg:p-4 lg:gap-5">
      {/* Floating Bento Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 sticky top-4 h-[calc(100vh-2rem)] rounded-3xl bx-sidebar-glass flex-col justify-between p-5">
        <div className="space-y-5 min-h-0 flex flex-col">
          <div className="flex items-center gap-3 px-1">
            <InstituteLogo size={38} />
            <div className="min-w-0">
              <p className="font-display text-xs font-bold leading-tight text-[#142B50] truncate">
                Bright Future
              </p>
              <p className="text-[10px] tracking-[0.14em] text-[#747B86] font-semibold uppercase">
                Admin &amp; SIMS
              </p>
            </div>
          </div>

          <nav className="space-y-1 overflow-y-auto pr-1" aria-label="Admin Navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-xs transition-all whitespace-nowrap ${
                    active
                      ? 'neu-btn-primary font-semibold'
                      : 'text-[#252A32] hover:bg-[#142B50]/5 hover:text-[#142B50] font-medium'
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
          <div className="neu-inset rounded-2xl p-3.5 text-xs space-y-0.5">
            <p className="font-semibold text-[#142B50] truncate">{admin.name}</p>
            <p className="text-[11px] text-[#747B86] truncate">{admin.email}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="neu-btn-secondary w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-2 lg:top-0 z-30 mx-3 sm:mx-6 lg:mx-0">
          <div className="liquid-glass-floating rounded-2xl h-14 px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen((v) => !v)}
                aria-label="Toggle admin menu"
                className="lg:hidden neu-btn-secondary p-2 rounded-xl shrink-0"
              >
                {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </button>
              <span className="text-xs font-mono font-semibold text-[#142B50] truncate">
                ADMIN / {navItems.find((n) => n.id === tab)?.label}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setTab('notifications')}
              aria-label={`Admin notifications (${unreadCount} unread)`}
              className="neu-btn-secondary relative p-2 rounded-xl shrink-0"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#142B50] text-white font-mono text-[10px] font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>

          {mobileNavOpen && (
            <div className="lg:hidden mt-2 liquid-glass-floating bx-panel-enter rounded-2xl p-3 space-y-1.5 max-h-[75vh] overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium ${
                      tab === item.id
                        ? 'neu-btn-primary font-semibold'
                        : 'text-[#252A32] hover:bg-[#142B50]/5'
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
          <ErrorBoundary key={tab} fallbackTitle={`Unable to load ${navItems.find((n) => n.id === tab)?.label || 'this section'}`} onReset={() => setTab('overview')}>
          {tab === 'overview' ? (
            loading || !overview ? (
              <div className="h-64 rounded-3xl neu-card-static animate-pulse" />
            ) : (
              <div className="space-y-8 bx-panel-enter">
                <div className="bf-bento-royal rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-5 text-white">
                  <div>
                    <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#D6AD55]">
                      Bright Future Computer Training Centre · Command Center
                    </p>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1">
                      Institute Overview
                    </h1>
                    <p className="text-sm text-white/80 mt-1">
                      Live admissions, ID card operations, certificates, and student learning insights.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={() => setTab('sims')}
                      className="neu-btn-gold inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold"
                    >
                      <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                      Admissions Desk
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('idcards')}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-white/15 hover:bg-white/25 text-white border border-white/25 transition-colors"
                    >
                      ID Card Studio
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('payments')}
                      className="px-4 py-2.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/20 transition-colors"
                    >
                      Verify Payments ({overview.stats.pendingPayments})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('projects')}
                      className="px-4 py-2.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/20 transition-colors"
                    >
                      Review Projects ({overview.stats.pendingProjects})
                    </button>
                  </div>
                </div>

                {/* Neumorphic KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    {
                      label: 'Students (Active / Expired)',
                      value: `${overview.stats.totalStudents} (${overview.stats.activeStudents} / ${overview.stats.expiredStudents})`,
                      icon: Users,
                    },
                    { label: 'Core Courses', value: String(overview.stats.activeCourses), icon: BookOpen },
                    {
                      label: 'Payments (Pending / Approved)',
                      value: `${overview.stats.pendingPayments} / ${overview.stats.approvedPaymentsCount} (₹${overview.stats.approvedPaymentsTotalInr})`,
                      icon: CreditCard,
                    },
                    {
                      label: 'Projects (Total / Pending)',
                      value: `${overview.stats.totalProjects} / ${overview.stats.pendingProjects}`,
                      icon: FolderCheck,
                    },
                  ].map((kpi) => {
                    const KpiIcon = kpi.icon;
                    return (
                      <div key={kpi.label} className="neu-card rounded-2xl p-5 flex items-start justify-between gap-3">
                        <div>
                          <p className="text-xs text-[#747B86] font-medium">{kpi.label}</p>
                          <p className="mt-2 font-mono text-lg sm:text-xl font-bold text-[#142B50] tabular-nums">
                            {kpi.value}
                          </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl neu-inset flex items-center justify-center shrink-0">
                          <KpiIcon className="w-4 h-4 text-[#142B50]" aria-hidden="true" />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Recent Student Activity */}
                  <section className="liquid-glass rounded-2xl p-6 space-y-4">
                    <h2 className="font-display text-base font-bold text-[#142B50]">Recent Student Activity</h2>
                    {overview.recentActivity.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No recent lesson activity.</p>
                    ) : (
                      <div className="divide-y divide-[#DDE1EA]">
                        {overview.recentActivity.map((a, idx) => (
                          <div key={idx} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <p className="text-[#142B50] font-semibold truncate">
                                {a.student_name} ({a.student_code})
                              </p>
                              <p className="text-[#747B86] truncate mt-0.5">
                                {a.course_title} · {a.lesson_title}
                              </p>
                            </div>
                            <span className="font-mono text-[#747B86] shrink-0 tabular-nums">
                              {formatDateShort(a.updated_at)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Recent Project Uploads */}
                  <section className="liquid-glass rounded-2xl p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-base font-bold text-[#142B50]">Recent Project Uploads</h2>
                      <button
                        type="button"
                        onClick={() => setTab('projects')}
                        className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs font-medium"
                      >
                        Review queue
                      </button>
                    </div>
                    {overview.recentUploads.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No project uploads yet.</p>
                    ) : (
                      <div className="divide-y divide-[#DDE1EA]">
                        {overview.recentUploads.map((u) => (
                          <div key={u.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <p className="text-[#142B50] font-semibold truncate">{u.title}</p>
                              <p className="text-[#747B86] truncate mt-0.5">
                                {u.student_name} ({u.student_code}) · {u.course_title}
                              </p>
                            </div>
                            <span className="font-mono text-[#142B50] font-semibold shrink-0 uppercase text-[11px]">
                              {u.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                {/* Audit Log */}
                <section className="liquid-glass rounded-2xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-[#142B50]">Recent Audit Log</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[#DDE1EA] bg-[#F1F2F6] text-[#747B86]">
                          <th className="py-2.5 px-3 font-semibold rounded-tl-xl">Action</th>
                          <th className="py-2.5 px-3 font-semibold">Actor</th>
                          <th className="py-2.5 px-3 font-semibold">Target</th>
                          <th className="py-2.5 px-3 font-semibold text-right rounded-tr-xl">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.auditLogs.map((log) => (
                          <tr key={log.id} className="border-b border-[#DDE1EA] last:border-b-0">
                            <td className="py-2.5 px-3 font-mono font-semibold text-[#142B50]">{log.action}</td>
                            <td className="py-2.5 px-3 text-[#252A32]">{log.actor_id}</td>
                            <td className="py-2.5 px-3 font-mono text-[#747B86]">
                              {log.target_type}#{log.target_id}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[#747B86] text-right tabular-nums">
                              {formatDateShort(log.created_at)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )
          ) : tab === 'sims' ? (
            <AdminSimsView
              courses={courses}
              onNotify={onNotify}
              initialEnquiryToConvert={enquiryToConvert}
              onClearEnquiryToConvert={() => setEnquiryToConvert(null)}
              onStudentAdmitted={loadAdminOverview}
            />
          ) : tab === 'idcards' ? (
            <AdminIdCardStudioView onNotify={onNotify} />
          ) : tab === 'operations' ? (
            <AdminOperationsView
              adminRole={admin.role}
              onNotify={onNotify}
              onConvertEnquiry={(enq) => {
                setEnquiryToConvert(enq);
                setTab('sims');
              }}
              onSiteUpdated={onCoursesChanged}
            />
          ) : tab === 'cms_hub' ? (
            <AdminContentHubView
              courses={courses}
              onNavigateToCourse={() => setTab('courses')}
              onNotify={onNotify}
            />
          ) : tab === 'students' ? (
            <AdminStudentsView courses={courses} adminRole={admin.role} onNotify={onNotify} />
          ) : tab === 'courses' ? (
            <AdminCoursesView onCoursesChanged={onCoursesChanged} onNotify={onNotify} />
          ) : tab === 'grading' ? (
            <AdminGradingView onNotify={onNotify} />
          ) : tab === 'payments' ? (
            <AdminPaymentsView onNotify={onNotify} onUpdated={loadAdminOverview} />
          ) : tab === 'projects' ? (
            <AdminProjectsView courses={courses} onNotify={onNotify} onUpdated={loadAdminOverview} />
          ) : tab === 'notifications' ? (
            <div className="space-y-6 bx-panel-enter">
              <div className="flex items-center justify-between">
                <h1 className="font-display text-2xl font-bold text-[#142B50]">Admin Notifications</h1>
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
              <div className="liquid-glass rounded-2xl divide-y divide-[#DDE1EA] overflow-hidden">
                {notifications.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#747B86]">No admin notifications yet.</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleMarkOneRead(n)}
                      className={`w-full text-left px-6 py-4 flex items-start justify-between gap-4 hover:bg-[#142B50]/[0.03] ${
                        n.is_read === 0 ? 'bg-[#F6F5F1]' : ''
                      }`}
                    >
                      <div>
                        <p className="text-sm font-semibold text-[#142B50]">
                          {n.is_read === 0 ? '• ' : ''}
                          {n.title}
                        </p>
                        <p className="text-xs text-[#747B86] mt-1">{n.message}</p>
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
            <div className="max-w-xl space-y-6 bx-panel-enter">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#142B50]">Platform Settings</h1>
                <p className="text-sm text-[#747B86] mt-1">
                  Configure manual UPI verification destination and upload size ceilings.
                </p>
              </div>
              <form onSubmit={handleSaveSettings} className="neu-card-static rounded-3xl p-6 sm:p-8 space-y-4">
                <div>
                  <label htmlFor="cfg-upi" className="block text-xs font-semibold text-[#142B50] mb-1.5">
                    Authorized UPI ID
                  </label>
                  <input
                    id="cfg-upi"
                    type="text"
                    required
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-payee" className="block text-xs font-semibold text-[#142B50] mb-1.5">
                    UPI Payee Display Name
                  </label>
                  <input
                    id="cfg-payee"
                    type="text"
                    required
                    value={upiPayeeName}
                    onChange={(e) => setUpiPayeeName(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="cfg-max-file" className="block text-xs font-semibold text-[#142B50] mb-1.5">
                      Max File Upload (MB)
                    </label>
                    <input
                      id="cfg-max-file"
                      type="number"
                      min={1}
                      max={50}
                      value={maxUploadMb}
                      onChange={(e) => setMaxUploadMb(e.target.value)}
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-max-vid" className="block text-xs font-semibold text-[#142B50] mb-1.5">
                      Max Video Upload (MB)
                    </label>
                    <input
                      id="cfg-max-vid"
                      type="number"
                      min={5}
                      max={55}
                      value={maxVideoUploadMb}
                      onChange={(e) => setMaxVideoUploadMb(e.target.value)}
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    {savingSettings ? 'Saving...' : 'Save Platform Settings'}
                  </button>
                </div>
              </form>

              <div className="neu-card-static rounded-3xl p-6 sm:p-8 space-y-3">
                <h2 className="font-display text-base font-bold text-[#142B50]">Initial Catalogue Import</h2>
                <p className="text-xs text-[#747B86] leading-relaxed">
                  Import missing default courses and institute configuration into PostgreSQL without overwriting or resetting any existing records.
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={syncingDefaults}
                    onClick={handleSyncDefaults}
                    className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    {syncingDefaults ? 'Syncing...' : 'Import Missing Default Courses'}
                  </button>
                </div>
              </div>
            </div>
          )}
          </ErrorBoundary>
        </main>
      </div>

      {/* Compact Mobile Bottom Dock */}
      <nav
        aria-label="Admin Mobile Navigation"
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
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium transition-all ${
                active ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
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
