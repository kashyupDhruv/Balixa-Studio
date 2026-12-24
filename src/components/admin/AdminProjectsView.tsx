import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  Github,
  Globe,
  Search,
  Star,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatBytes, formatDateShort } from '../../lib/api';
import { isValidSafeHttpUrl } from '../../shared/rules';
import type { CourseItem, ProjectFileItem, ProjectStatus, StudentProject } from '../../shared/types';
import { ModalPortal } from '../ModalPortal';

interface AdminProjectsViewProps {
  courses: CourseItem[];
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
  onUpdated?: () => void;
}

const STATUS_LABELS: Record<ProjectStatus, string> = {
  draft: 'Draft',
  pending_review: 'Pending Review',
  approved: 'Approved',
  rejected: 'Rejected',
  changes_requested: 'Changes Requested',
};

const STATUS_BADGE_CLASSES: Record<ProjectStatus, string> = {
  draft: 'bg-[#F1F2F6] text-[#747B86] border-[#DDE1EA]',
  pending_review: 'bg-amber-50 text-amber-800 border-amber-200',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
  changes_requested: 'bg-[#142B50]/10 text-[#142B50] border-[#142B50]/25',
};

export const AdminProjectsView: React.FC<AdminProjectsViewProps> = ({
  courses,
  onNotify,
  onUpdated,
}) => {
  const [projects, setProjects] = useState<StudentProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [courseFilter, setCourseFilter] = useState('all');
  const [query, setQuery] = useState('');

  // Review modal
  const [reviewing, setReviewing] = useState<StudentProject | null>(null);
  const [decision, setDecision] = useState<'approved' | 'changes_requested' | 'rejected'>('approved');
  const [privateFeedback, setPrivateFeedback] = useState('');
  const [publicFeedback, setPublicFeedback] = useState('');
  const [rating, setRating] = useState('5');
  const [isPublic, setIsPublic] = useState(false);
  const [previewImages, setPreviewImages] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const loadProjects = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ projects: StudentProject[] }>('/api/admin/projects');
      setProjects(res.projects);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load student projects.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      Object.values(previewImages).forEach((u) => URL.revokeObjectURL(u));
    };
  }, [previewImages]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (courseFilter !== 'all' && String(p.course_id) !== courseFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.student_code || '').toLowerCase().includes(q) ||
        (p.student_display_name || '').toLowerCase().includes(q) ||
        (p.course_title || '').toLowerCase().includes(q)
      );
    });
  }, [projects, statusFilter, courseFilter, query]);

  const openReviewModal = async (proj: StudentProject) => {
    Object.values(previewImages).forEach((u) => URL.revokeObjectURL(u));
    setPreviewImages({});
    setReviewing(proj);
    setDecision(
      proj.status === 'rejected'
        ? 'rejected'
        : proj.status === 'changes_requested'
          ? 'changes_requested'
          : 'approved'
    );
    setPrivateFeedback(proj.latest_review?.private_feedback || '');
    setPublicFeedback(proj.latest_review?.public_feedback || '');
    setRating(String(proj.latest_review?.rating || 5));
    setIsPublic(proj.is_public === 1);

    const imageFiles = (proj.files || []).filter(
      (f) => f.file_kind === 'thumbnail' || f.file_kind === 'screenshot'
    );
    const loaded: Record<number, string> = {};
    for (const f of imageFiles) {
      try {
        const { blob } = await apiBlob(`/api/admin/projects/${proj.id}/files/${f.id}`);
        loaded[f.id] = URL.createObjectURL(blob);
      } catch {
        // skip
      }
    }
    setPreviewImages(loaded);
  };

  const handleDownloadFile = async (projectId: number, file: ProjectFileItem) => {
    try {
      const { blob } = await apiBlob(`/api/admin/projects/${projectId}/files/${file.id}?download=1`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download project file.', 'err');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewing) return;
    setSubmitting(true);
    try {
      await apiJson(`/api/admin/projects/${reviewing.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          status: decision,
          privateFeedback,
          publicFeedback,
          rating: Number(rating) || 5,
          isPublic: decision === 'approved' && isPublic && reviewing.public_consent === 1,
        }),
      });
      onNotify(`Project "${reviewing.title}" updated (${STATUS_LABELS[decision]}).`, 'ok');
      setReviewing(null);
      await loadProjects();
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to submit review.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleShowcase = async (proj: StudentProject) => {
    try {
      const next = proj.is_public !== 1;
      await apiJson(`/api/admin/projects/${proj.id}/showcase`, {
        method: 'PATCH',
        body: JSON.stringify({ isPublic: next }),
      });
      onNotify(
        next ? `"${proj.title}" featured in Public Showcase.` : `"${proj.title}" removed from Public Showcase.`,
        'ok'
      );
      await loadProjects();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update showcase visibility.', 'err');
    }
  };

  return (
    <div className="space-y-6 bx-panel-enter">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50]">
          Student Project Review &amp; Showcase
        </h1>
        <p className="text-sm text-[#747B86] mt-1">
          Inspect submitted files, approve or request changes, and curate approved creations for the public landing page.
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="neu-inset flex flex-wrap items-center gap-1 p-1 rounded-xl w-fit max-w-full">
          {(['all', 'pending_review', 'changes_requested', 'approved', 'rejected', 'draft'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                statusFilter === st ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
              }`}
            >
              {st === 'all' ? 'All' : STATUS_LABELS[st]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            aria-label="Filter projects by course"
            className="neu-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.title}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="w-4 h-4 text-[#747B86] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title or student..."
              aria-label="Search student projects"
              className="neu-input w-56 pl-9 pr-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="neu-card-static rounded-2xl border border-[#DDE1EA] overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-[#747B86]">Loading submissions...</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#747B86]">No project submissions match this filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#DDE1EA] bg-[#F1F2F6] text-[#747B86]">
                  <th className="px-4 py-3 font-medium">Project</th>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Course</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Showcase</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id} className="border-b border-[#DDE1EA]/70 last:border-b-0 hover:bg-[#F6F5F1]">
                    <td className="px-4 py-3">
                      <p className="text-[#142B50] font-semibold">{p.title}</p>
                      <p className="text-[11px] text-[#747B86]">
                        {p.category} · {(p.files || []).length} file(s)
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-[#252A32] font-medium">
                        {(p as unknown as { student_name?: string }).student_name}
                      </p>
                      <p className="font-mono text-[11px] text-[#747B86]">
                        {p.student_code} {p.anonymous_author === 1 ? '· Anonymous' : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-[#747B86]">{p.course_title}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${STATUS_BADGE_CLASSES[p.status]}`}
                      >
                        {STATUS_LABELS[p.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {p.status === 'approved' && p.public_consent === 1 ? (
                        <button
                          type="button"
                          onClick={() => handleToggleShowcase(p)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] ${
                            p.is_public === 1
                              ? 'neu-btn-primary font-semibold'
                              : 'neu-btn-secondary'
                          }`}
                        >
                          <Globe className="w-3 h-3" aria-hidden="true" />
                          {p.is_public === 1 ? 'Featured' : 'Feature'}
                        </button>
                      ) : (
                        <span className="text-[#747B86]">
                          {p.public_consent !== 1 ? 'No Consent' : 'Not Approved'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openReviewModal(p)}
                        className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px]"
                      >
                        <Eye className="w-3 h-3" aria-hidden="true" />
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Review Modal */}
      {reviewing && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="adm-proj-review-title"
            className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
          >
            <div className="liquid-glass-floating bx-modal-enter w-full max-w-3xl rounded-3xl p-6 sm:p-8 my-auto space-y-6">
              <div className="flex items-start justify-between gap-4 border-b border-[#DDE1EA] pb-4">
                <div>
                  <p className="text-xs font-mono text-[#747B86]">
                    {reviewing.student_code} · {reviewing.course_title} · Submitted {formatDateShort(reviewing.submitted_at)}
                  </p>
                  <h2 id="adm-proj-review-title" className="font-display text-2xl font-bold text-[#142B50] mt-1">
                    {reviewing.title}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewing(null)}
                  aria-label="Close review modal"
                  className="neu-btn-secondary p-2 rounded-xl"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-sm text-[#252A32]">
                <p>{reviewing.short_description}</p>
                {reviewing.full_details && (
                  <p className="text-xs text-[#747B86] leading-relaxed whitespace-pre-line">
                    {reviewing.full_details}
                  </p>
                )}
                {reviewing.technologies.length > 0 && (
                  <p className="text-xs font-mono text-[#747B86]">
                    Stack: {reviewing.technologies.join(' · ')}
                  </p>
                )}
                <div className="flex flex-wrap gap-3 text-xs pt-1">
                  {reviewing.github_url && isValidSafeHttpUrl(reviewing.github_url) && (
                    <a
                      href={reviewing.github_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl"
                    >
                      <Github className="w-3.5 h-3.5" /> GitHub Repo
                    </a>
                  )}
                  {reviewing.live_url && isValidSafeHttpUrl(reviewing.live_url) && (
                    <a
                      href={reviewing.live_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Live URL
                    </a>
                  )}
                  {reviewing.demo_video_url && isValidSafeHttpUrl(reviewing.demo_video_url) && (
                    <a
                      href={reviewing.demo_video_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl"
                    >
                      Demo Video
                    </a>
                  )}
                </div>
              </div>

              {/* Attached Files & Previews */}
              {reviewing.files && reviewing.files.length > 0 && (
                <div className="space-y-3">
                  <p className="text-xs font-semibold text-[#142B50]">Attached Project Files (Private Vault)</p>
                  {Object.keys(previewImages).length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {Object.entries(previewImages).map(([fid, url]) => (
                        <img
                          key={fid}
                          src={url}
                          alt="Submitted project attachment"
                          className="rounded-xl border border-[#DDE1EA] aspect-video object-cover bg-[#F6F5F1]"
                        />
                      ))}
                    </div>
                  )}
                  <div className="space-y-2">
                    {reviewing.files.map((f) => (
                      <div key={f.id} className="neu-inset flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-xs">
                        <span className="text-[#252A32] truncate">
                          {f.file_name} ({f.file_kind} · {formatBytes(f.file_size)})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDownloadFile(reviewing.id, f)}
                          className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1 rounded-lg shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          Download
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmitReview} className="space-y-4 pt-4 border-t border-[#DDE1EA]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="rev-decision" className="block text-xs font-medium text-[#142B50] mb-1.5">
                      Review Decision
                    </label>
                    <select
                      id="rev-decision"
                      value={decision}
                      onChange={(e) => setDecision(e.target.value as typeof decision)}
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    >
                      <option value="approved">Approve Project</option>
                      <option value="changes_requested">Request Changes</option>
                      <option value="rejected">Reject Project</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="rev-rating" className="block text-xs font-medium text-[#142B50] mb-1.5">
                      Rating (1–5)
                    </label>
                    <div className="flex items-center gap-2">
                      <Star className="w-4 h-4 text-[#D6AD55] shrink-0" aria-hidden="true" />
                      <select
                        id="rev-rating"
                        value={rating}
                        onChange={(e) => setRating(e.target.value)}
                        className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                      >
                        {[5, 4, 3, 2, 1].map((r) => (
                          <option key={r} value={String(r)}>
                            {r} / 5
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="rev-priv" className="block text-xs font-medium text-[#142B50] mb-1.5">
                    Private Feedback (visible to student)
                  </label>
                  <textarea
                    id="rev-priv"
                    rows={2}
                    value={privateFeedback}
                    onChange={(e) => setPrivateFeedback(e.target.value)}
                    placeholder="Constructive guidance, code quality notes, or required fixes..."
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="rev-pub" className="block text-xs font-medium text-[#142B50] mb-1.5">
                    Public Showcase Review (optional, shown on Student Creations)
                  </label>
                  <textarea
                    id="rev-pub"
                    rows={2}
                    value={publicFeedback}
                    onChange={(e) => setPublicFeedback(e.target.value)}
                    placeholder="Mentor commendation shown publicly..."
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>

                <div className="neu-inset rounded-2xl p-3.5 text-xs">
                  <label className="flex items-start gap-2.5 cursor-pointer text-[#252A32]">
                    <input
                      type="checkbox"
                      disabled={decision !== 'approved' || reviewing.public_consent !== 1}
                      checked={isPublic && decision === 'approved' && reviewing.public_consent === 1}
                      onChange={(e) => setIsPublic(e.target.checked)}
                      className="mt-0.5 accent-[#142B50] disabled:opacity-40"
                    />
                    <span>
                      Feature in Public Student Creations Showcase
                      {reviewing.public_consent !== 1
                        ? ' (Disabled: student did not grant public showcase consent)'
                        : reviewing.anonymous_author === 1
                          ? ' (Will display as Anonymous Creator)'
                          : ''}
                    </span>
                  </label>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setReviewing(null)}
                    className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="neu-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    {submitting ? 'Saving...' : 'Save Review Decision'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
