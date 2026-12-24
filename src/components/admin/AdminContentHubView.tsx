import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BellRing,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  FileWarning,
  History,
  Layers,
  Megaphone,
  Send,
  Trash2,
} from 'lucide-react';
import { apiJson, formatDateShort } from '../../lib/api';
import type {
  AnnouncementItem,
  CmsEntityType,
  ContentVersionItem,
  CourseItem,
  ModuleItem,
} from '../../shared/types';
import { VersionHistoryModal } from './VersionHistoryModal';

interface CmsDashboardPayload {
  contentRevision: number;
  counts: {
    totalCourses: number;
    activeCourses: number;
    totalModules: number;
    totalLessons: number;
    publishedLessons: number;
    draftItems: number;
    scheduledItems: number;
    archivedItems: number;
    pendingExamResults: number;
    failedOperations: number;
  };
  courseCompleteness: Array<{
    id: number;
    title: string;
    status: string;
    modules: number;
    lessons: number;
    notes: number;
    roadmapStages: number;
    assessments: number;
    exercises: number;
    projectBriefs: number;
    completenessPct: number;
  }>;
  recentVersions: Array<ContentVersionItem & { course_title?: string | null }>;
  scheduledQueue: Array<{
    entity_type: CmsEntityType;
    id: number;
    course_id: number;
    title: string;
    scheduled_at: string | null;
    publish_status: string;
  }>;
  operationLogs: Array<{
    id: number;
    operation: string;
    status: string;
    entity_type: string | null;
    entity_id: number | null;
    actor_email: string | null;
    message: string;
    created_at: string;
  }>;
}

interface AdminStudentLite {
  id: number;
  student_id: string;
  full_name: string;
  status: string;
  isExpired: boolean;
}

interface AdminCourseModulesLite {
  id: number;
  title: string;
  modules: ModuleItem[];
}

interface AdminContentHubViewProps {
  courses: CourseItem[];
  onNavigateToCourse: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const AdminContentHubView: React.FC<AdminContentHubViewProps> = ({
  courses,
  onNavigateToCourse,
  onNotify,
}) => {
  const [data, setData] = useState<CmsDashboardPayload | null>(null);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [students, setStudents] = useState<AdminStudentLite[]>([]);
  const [adminCourses, setAdminCourses] = useState<AdminCourseModulesLite[]>([]);
  const [loading, setLoading] = useState(true);

  // Announcement composer
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annBadge, setAnnBadge] = useState<AnnouncementItem['badge_label']>('ANNOUNCEMENT');
  const [annAudience, setAnnAudience] = useState<AnnouncementItem['audience_type']>('all');
  const [annCourseId, setAnnCourseId] = useState('');
  const [annModuleId, setAnnModuleId] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [sendingAnn, setSendingAnn] = useState(false);

  // Version history modal
  const [historyTarget, setHistoryTarget] = useState<{
    entityType: CmsEntityType;
    entityId: number;
    title: string;
  } | null>(null);

  const loadHub = async () => {
    setLoading(true);
    try {
      const [dashRes, annRes, stuRes, crsRes] = await Promise.all([
        apiJson<CmsDashboardPayload>('/api/admin/cms/dashboard'),
        apiJson<{ announcements: AnnouncementItem[] }>('/api/admin/announcements'),
        apiJson<{ students: AdminStudentLite[] }>('/api/admin/students'),
        apiJson<{ courses: AdminCourseModulesLite[] }>('/api/admin/courses'),
      ]);
      const rawCounts = (dashRes?.counts || {}) as Partial<CmsDashboardPayload['counts']>;
      setData({
        contentRevision: Number(dashRes?.contentRevision ?? 1),
        counts: {
          totalCourses: Number(rawCounts.totalCourses ?? 0),
          activeCourses: Number(rawCounts.activeCourses ?? 0),
          totalModules: Number(rawCounts.totalModules ?? 0),
          totalLessons: Number(rawCounts.totalLessons ?? 0),
          publishedLessons: Number(rawCounts.publishedLessons ?? 0),
          draftItems: Number(rawCounts.draftItems ?? 0),
          scheduledItems: Number(rawCounts.scheduledItems ?? 0),
          archivedItems: Number(rawCounts.archivedItems ?? 0),
          pendingExamResults: Number(rawCounts.pendingExamResults ?? 0),
          failedOperations: Number(rawCounts.failedOperations ?? 0),
        },
        courseCompleteness: Array.isArray(dashRes?.courseCompleteness) ? dashRes.courseCompleteness : [],
        recentVersions: Array.isArray(dashRes?.recentVersions) ? dashRes.recentVersions : [],
        scheduledQueue: Array.isArray(dashRes?.scheduledQueue) ? dashRes.scheduledQueue : [],
        operationLogs: Array.isArray(dashRes?.operationLogs) ? dashRes.operationLogs : [],
      });
      setAnnouncements(Array.isArray(annRes?.announcements) ? annRes.announcements : []);
      setStudents(Array.isArray(stuRes?.students) ? stuRes.students : []);
      setAdminCourses(
        Array.isArray(crsRes?.courses)
          ? crsRes.courses.map((c) => ({ ...c, modules: Array.isArray(c?.modules) ? c.modules : [] }))
          : []
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load CMS hub.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePublishNow = async (entityType: CmsEntityType, entityId: number, title: string) => {
    try {
      await apiJson('/api/admin/cms/lifecycle', {
        method: 'POST',
        body: JSON.stringify({
          entityType,
          entityId,
          action: 'publish',
          notifyStudents: true,
        }),
      });
      onNotify(`Published "${title}" and notified eligible students.`, 'ok');
      await loadHub();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to publish scheduled item.', 'err');
    }
  };

  const handleSendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annMessage.trim()) return;
    setSendingAnn(true);
    try {
      const res = await apiJson<{ ok: boolean; deliveredCount: number }>('/api/admin/announcements', {
        method: 'POST',
        body: JSON.stringify({
          title: annTitle.trim(),
          message: annMessage.trim(),
          badgeLabel: annBadge,
          audienceType: annAudience,
          courseId: annCourseId ? Number(annCourseId) : null,
          moduleId: annModuleId ? Number(annModuleId) : null,
          targetStudentIds: annAudience === 'students' ? selectedStudentIds : [],
        }),
      });
      onNotify(`Announcement published (${res.deliveredCount} eligible active students notified).`, 'ok');
      setAnnTitle('');
      setAnnMessage('');
      setSelectedStudentIds([]);
      await loadHub();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to send announcement.', 'err');
    } finally {
      setSendingAnn(false);
    }
  };

  const handleDeleteAnnouncement = async (id: number) => {
    try {
      await apiJson(`/api/admin/announcements/${id}`, { method: 'DELETE' });
      onNotify('Announcement deleted.', 'ok');
      await loadHub();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete announcement.', 'err');
    }
  };

  const selectedCourseObj = adminCourses.find((c) => String(c.id) === annCourseId);

  if (loading || !data) {
    return <div className="h-72 rounded-3xl neu-card-static animate-pulse" />;
  }

  return (
    <div className="space-y-6 bx-panel-enter">
      <div className="bf-bento-royal rounded-3xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-white">
        <div>
          <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#D6AD55]">
            CENTRAL CONTENT COMMAND · LIVE REVISION #{data.contentRevision}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">
            CMS Control Hub &amp; Announcements
          </h1>
          <p className="text-sm text-white/80 mt-1">
            Monitor curriculum completeness, publish scheduled releases, roll back content versions, and dispatch targeted live updates.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateToCourse}
          className="neu-btn-gold inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold shrink-0"
        >
          <BookOpen className="w-4 h-4" aria-hidden="true" />
          Open Course Builder
        </button>
      </div>

      {/* CMS KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {[
          { label: 'Active Courses', value: `${data.counts.activeCourses}/${data.counts.totalCourses}`, icon: Layers },
          { label: 'Published Lessons', value: `${data.counts.publishedLessons}/${data.counts.totalLessons}`, icon: CheckCircle2 },
          { label: 'Draft Items', value: String(data.counts.draftItems), icon: FileWarning },
          { label: 'Scheduled Queue', value: String(data.counts.scheduledItems), icon: CalendarClock },
          { label: 'Archived Items', value: String(data.counts.archivedItems), icon: Archive },
          { label: 'Failed Uploads/Ops', value: String(data.counts.failedOperations), icon: AlertTriangle },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="neu-card rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#747B86] font-medium">{kpi.label}</span>
                <Icon className="w-4 h-4 text-[#142B50]" aria-hidden="true" />
              </div>
              <p className="font-mono text-xl font-bold text-[#142B50] tabular-nums">{kpi.value}</p>
            </div>
          );
        })}
      </div>

      {/* Course Completeness Matrix */}
      <section className="neu-card-static rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#142B50]">Curriculum Completeness Matrix</h2>
            <p className="text-xs text-[#747B86]">
              Tracks published modules, lessons, handwritten notebooks, roadmap stages, assessments, labs, and project briefs per course.
            </p>
          </div>
          {data.counts.pendingExamResults > 0 && (
            <span className="px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-xs font-mono font-semibold text-amber-800">
              {data.counts.pendingExamResults} exam(s) with withheld results
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#DDE1EA] bg-[#F1F2F6] text-[#747B86] font-mono text-[11px]">
                <th className="py-2.5 px-3 font-semibold rounded-tl-xl">Course</th>
                <th className="py-2.5 px-3 font-semibold">Modules</th>
                <th className="py-2.5 px-3 font-semibold">Lessons</th>
                <th className="py-2.5 px-3 font-semibold">Notes</th>
                <th className="py-2.5 px-3 font-semibold">Roadmap</th>
                <th className="py-2.5 px-3 font-semibold">Exams</th>
                <th className="py-2.5 px-3 font-semibold">Labs</th>
                <th className="py-2.5 px-3 font-semibold">Briefs</th>
                <th className="py-2.5 px-3 font-semibold text-right rounded-tr-xl">Readiness</th>
              </tr>
            </thead>
            <tbody>
              {data.courseCompleteness.map((c) => (
                <tr key={c.id} className="border-b border-[#DDE1EA] last:border-b-0">
                  <td className="py-2.5 px-3 font-semibold text-[#142B50]">{c.title}</td>
                  <td className="py-2.5 px-3 font-mono text-[#252A32] tabular-nums">{c.modules}</td>
                  <td className="py-2.5 px-3 font-mono text-[#252A32] tabular-nums">{c.lessons}</td>
                  <td className="py-2.5 px-3 font-mono text-[#252A32] tabular-nums">{c.notes}</td>
                  <td className="py-2.5 px-3 font-mono text-[#252A32] tabular-nums">{c.roadmapStages}</td>
                  <td className="py-2.5 px-3 font-mono text-[#252A32] tabular-nums">{c.assessments}</td>
                  <td className="py-2.5 px-3 font-mono text-[#252A32] tabular-nums">{c.exercises}</td>
                  <td className="py-2.5 px-3 font-mono text-[#252A32] tabular-nums">{c.projectBriefs}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-[#142B50] font-bold tabular-nums">
                    {c.completenessPct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Targeted Announcements + Scheduled Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 neu-card-static rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-[#142B50]" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold text-[#142B50]">Targeted Student Announcements</h2>
          </div>

          <form onSubmit={handleSendAnnouncement} className="neu-inset rounded-2xl p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-8">
                <label className="block text-[11px] font-semibold text-[#142B50] mb-1">Announcement Headline</label>
                <input
                  type="text"
                  required
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="e.g. Live Assessment Window Open for Module 02"
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-[#142B50] mb-1">Badge Label</label>
                <select
                  value={annBadge}
                  onChange={(e) => setAnnBadge(e.target.value as AnnouncementItem['badge_label'])}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="ANNOUNCEMENT">ANNOUNCEMENT</option>
                  <option value="NEW">NEW</option>
                  <option value="UPDATED">UPDATED</option>
                  <option value="EXAM">EXAM</option>
                  <option value="RESULT">RESULT</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[#142B50] mb-1">Audience Scope</label>
                <select
                  value={annAudience}
                  onChange={(e) => setAnnAudience(e.target.value as AnnouncementItem['audience_type'])}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="all">All Active Students</option>
                  <option value="course">Specific Course</option>
                  <option value="module">Specific Module</option>
                  <option value="students">Selected Students</option>
                </select>
              </div>

              {(annAudience === 'course' || annAudience === 'module') && (
                <div>
                  <label className="block text-[11px] font-semibold text-[#142B50] mb-1">Course</label>
                  <select
                    required
                    value={annCourseId}
                    onChange={(e) => {
                      setAnnCourseId(e.target.value);
                      setAnnModuleId('');
                    }}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="">Select course...</option>
                    {(Array.isArray(courses) ? courses : []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {annAudience === 'module' && selectedCourseObj && (
                <div>
                  <label className="block text-[11px] font-semibold text-[#142B50] mb-1">Module</label>
                  <select
                    required
                    value={annModuleId}
                    onChange={(e) => setAnnModuleId(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="">Select module...</option>
                    {(Array.isArray(selectedCourseObj.modules) ? selectedCourseObj.modules : []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {annAudience === 'students' && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[#142B50]">Select Active Student Recipients</p>
                <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                  {students
                    .filter((s) => s.status === 'active' && !s.isExpired)
                    .map((s) => {
                      const checked = selectedStudentIds.includes(s.id);
                      return (
                        <label
                          key={s.id}
                          className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-[#DDE1EA] text-[11px] text-[#142B50] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedStudentIds((prev) =>
                                checked ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                              )
                            }
                            className="accent-[#142B50]"
                          />
                          <span className="truncate font-medium">
                            {s.student_id} · {s.full_name}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-[#142B50] mb-1">Message</label>
              <textarea
                rows={3}
                required
                value={annMessage}
                onChange={(e) => setAnnMessage(e.target.value)}
                placeholder="Write a clear academic update or exam instruction..."
                className="neu-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={sendingAnn}
                className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                {sendingAnn ? 'Dispatching...' : 'Publish & Push Live Notification'}
              </button>
            </div>
          </form>

          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {announcements.map((a) => (
              <div key={a.id} className="neu-inset rounded-xl px-4 py-3 flex items-start justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-[#142B50] text-white font-mono text-[10px] font-bold">
                      {a.badge_label}
                    </span>
                    <span className="font-semibold text-[#142B50]">{a.title}</span>
                    <span className="font-mono text-[10px] text-[#747B86] uppercase">
                      {a.audience_type}
                      {a.course_title ? ` · ${a.course_title}` : ''}
                    </span>
                  </div>
                  <p className="text-[#252A32]">{a.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteAnnouncement(a.id)}
                  aria-label={`Delete announcement ${a.title}`}
                  className="text-red-700 hover:text-red-800 p-1 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Scheduled Publishing Queue */}
        <section className="lg:col-span-5 neu-card-static rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-[#142B50]" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold text-[#142B50]">
              Scheduled Publishing Queue ({data.scheduledQueue.length})
            </h2>
          </div>

          {data.scheduledQueue.length === 0 ? (
            <div className="neu-inset rounded-2xl p-6 text-center text-xs text-[#747B86]">
              No items scheduled for future release. Schedule lessons, notebooks, roadmap stages, or exams inside Course Builder.
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.scheduledQueue.map((item) => (
                <div
                  key={`${item.entity_type}-${item.id}`}
                  className="neu-inset rounded-2xl p-3.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-[10px] uppercase text-[#747B86]">
                      {item.entity_type.replace('_', ' ')} · Releases {formatDateShort(item.scheduled_at)}
                    </p>
                    <p className="font-semibold text-[#142B50] truncate mt-0.5">{item.title}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setHistoryTarget({
                          entityType: item.entity_type,
                          entityId: item.id,
                          title: item.title,
                        })
                      }
                      className="neu-btn-secondary p-1.5 rounded-lg"
                      aria-label={`Version history for ${item.title}`}
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePublishNow(item.entity_type, item.id, item.title)}
                      className="neu-btn-primary px-2.5 py-1.5 rounded-lg text-[11px] font-semibold"
                    >
                      Publish Now
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Failed / Content Operation Logs */}
          <div className="pt-3 border-t border-[#DDE1EA] space-y-2.5">
            <h3 className="text-xs font-mono uppercase tracking-[0.15em] text-[#747B86] font-semibold">
              Recent Content Operations &amp; Upload Logs
            </h3>
            {data.operationLogs.length === 0 ? (
              <p className="text-xs text-[#747B86]">No content operations recorded yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {data.operationLogs.map((op) => (
                  <div key={op.id} className="neu-inset rounded-xl px-3 py-2 text-[11px] flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span
                        className={`font-mono font-bold mr-2 ${
                          op.status === 'failed' ? 'text-red-700' : 'text-[#142B50]'
                        }`}
                      >
                        [{op.status.toUpperCase()}]
                      </span>
                      <span className="text-[#252A32]">{op.message}</span>
                    </div>
                    <span className="font-mono text-[#747B86] shrink-0">{formatDateShort(op.created_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Recent Content Versions & Rollback Table */}
      <section className="liquid-glass rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-lg font-bold text-[#142B50]">
            Recent Content Revisions &amp; Rollback Audit
          </h2>
        </div>
        {data.recentVersions.length === 0 ? (
          <p className="text-xs text-[#747B86]">No content edits logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#DDE1EA] bg-[#F1F2F6] text-[#747B86] font-mono text-[11px]">
                  <th className="py-2.5 px-3 font-semibold rounded-tl-xl">Entity</th>
                  <th className="py-2.5 px-3 font-semibold">Title</th>
                  <th className="py-2.5 px-3 font-semibold">Version</th>
                  <th className="py-2.5 px-3 font-semibold">Change Summary</th>
                  <th className="py-2.5 px-3 font-semibold">Author</th>
                  <th className="py-2.5 px-3 font-semibold text-right rounded-tr-xl">History</th>
                </tr>
              </thead>
              <tbody>
                {data.recentVersions.map((v) => (
                  <tr key={v.id} className="border-b border-[#DDE1EA] last:border-b-0">
                    <td className="py-2.5 px-3 font-mono text-[11px] uppercase text-[#747B86]">
                      {v.entity_type.replace('_', ' ')}#{v.entity_id}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#142B50]">{v.title}</td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[#142B50]">v{v.version_number}</td>
                    <td className="py-2.5 px-3 text-[#252A32]">{v.change_summary}</td>
                    <td className="py-2.5 px-3 text-[#747B86]">{v.created_by}</td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setHistoryTarget({
                            entityType: v.entity_type,
                            entityId: v.entity_id,
                            title: v.title,
                          })
                        }
                        className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                      >
                        <History className="w-3 h-3" aria-hidden="true" />
                        Versions
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {historyTarget && (
        <VersionHistoryModal
          entityType={historyTarget.entityType}
          entityId={historyTarget.entityId}
          entityTitle={historyTarget.title}
          onClose={() => setHistoryTarget(null)}
          onRolledBack={loadHub}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
