import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileArchive,
  FileText,
  Github,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Send,
  Star,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { apiBlob, apiJson, formatBytes, formatDateShort } from '../../lib/api';
import { filterDroppedProjectFiles, isValidSafeHttpUrl } from '../../shared/rules';
import type { CourseItem, ProjectBriefItem, ProjectFileItem, ProjectStatus, StudentProject } from '../../shared/types';
import { BalixaLogo } from '../BalixaLogo';
import { ModalPortal } from '../ModalPortal';

const PROJECT_CATEGORIES = [
  'HTML/CSS/JavaScript Websites',
  'React & Full-Stack Applications',
  'Python Applications',
  'AI / ML Projects',
  'Cybersecurity Reports & Tools',
  'Video Editing Work',
  '3D Models & Animation',
  'Other Practical Projects',
];

const STATUS_META: Record<
  ProjectStatus,
  { label: string; icon: React.ComponentType<{ className?: string }>; badgeClass: string }
> = {
  draft: {
    label: 'Draft',
    icon: FileText,
    badgeClass: 'border-white/15 bg-white/[0.04] text-[#BFC3C9]',
  },
  pending_review: {
    label: 'Pending Review',
    icon: Clock,
    badgeClass: 'border-white/30 bg-white/[0.08] text-white',
  },
  approved: {
    label: 'Approved',
    icon: CheckCircle2,
    badgeClass: 'border-white/50 bg-white text-black',
  },
  changes_requested: {
    label: 'Changes Requested',
    icon: AlertTriangle,
    badgeClass: 'border-amber-300/40 bg-amber-300/10 text-amber-100',
  },
  rejected: {
    label: 'Rejected',
    icon: XCircle,
    badgeClass: 'border-red-400/45 bg-red-500/15 text-red-200',
  },
};

interface MyProjectsViewProps {
  courses: CourseItem[];
  initialBrief?: { courseId: number; brief: ProjectBriefItem } | null;
  onClearInitialBrief?: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const MyProjectsView: React.FC<MyProjectsViewProps> = ({
  courses,
  initialBrief = null,
  onClearInitialBrief,
  onNotify,
}) => {
  const [projects, setProjects] = useState<StudentProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [thumbObjectUrls, setThumbObjectUrls] = useState<Record<number, string>>({});

  // Detail modal
  const [viewingProject, setViewingProject] = useState<StudentProject | null>(null);

  // Create/Edit modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<StudentProject | null>(null);
  const [courseId, setCourseId] = useState<string>(courses[0] ? String(courses[0].id) : '');
  const [title, setTitle] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [fullDetails, setFullDetails] = useState('');
  const [category, setCategory] = useState(PROJECT_CATEGORIES[0]);
  const [technologies, setTechnologies] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [liveUrl, setLiveUrl] = useState('');
  const [demoVideoUrl, setDemoVideoUrl] = useState('');
  const [publicConsent, setPublicConsent] = useState(true);
  const [anonymousAuthor, setAnonymousAuthor] = useState(false);
  const [thumbnailFile, setThumbnailFile] = useState<File | null>(null);
  const [extraFiles, setExtraFiles] = useState<File[]>([]);
  const [isDraggingZone, setIsDraggingZone] = useState(false);

  // Interactive local file previews
  const [localThumbPreviewUrl, setLocalThumbPreviewUrl] = useState<string | null>(null);
  const [localExtraImagePreviews, setLocalExtraImagePreviews] = useState<Array<{ name: string; url: string }>>([]);

  // Multi-step upload progress
  const [saving, setSaving] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const thumbInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);

  const loadProjects = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ projects: StudentProject[] }>('/api/student/projects');
      setProjects(res.projects);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load projects.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!initialBrief) return;
    const { courseId: briefCourseId, brief } = initialBrief;
    setEditingProject(null);
    setCourseId(String(briefCourseId));
    setTitle(brief.title);
    setShortDescription(brief.objective.slice(0, 220));
    const detailsLines = [
      `Objective: ${brief.objective}`,
      `Expected Output: ${brief.expected_output}`,
      brief.milestones.length > 0 ? `Milestones:\n- ${brief.milestones.join('\n- ')}` : '',
      brief.grading_criteria.length > 0 ? `Grading Criteria:\n- ${brief.grading_criteria.join('\n- ')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    setFullDetails(detailsLines);
    setTechnologies(brief.tools.join(', '));
    setGithubUrl('');
    setLiveUrl('');
    setDemoVideoUrl('');
    setPublicConsent(true);
    setAnonymousAuthor(false);
    setThumbnailFile(null);
    setExtraFiles([]);
    setUploadPct(0);
    setUploadStage(null);
    setFormError(null);
    setEditorOpen(true);
    onClearInitialBrief?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialBrief]);

  // Load private project thumbnail previews securely with Bearer token
  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    const loadPrivateThumbs = async () => {
      const nextMap: Record<number, string> = {};
      for (const proj of projects) {
        if (proj.thumbnail_url && proj.thumbnail_url.startsWith('/api/student/projects/')) {
          try {
            const { blob } = await apiBlob(proj.thumbnail_url);
            if (!cancelled) {
              const objUrl = URL.createObjectURL(blob);
              createdUrls.push(objUrl);
              nextMap[proj.id] = objUrl;
            }
          } catch {
            // ignore missing thumb
          }
        }
      }
      if (!cancelled) setThumbObjectUrls(nextMap);
    };

    loadPrivateThumbs();
    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [projects]);

  // Manage local client preview URL for selected/dropped thumbnail
  useEffect(() => {
    if (!thumbnailFile) {
      setLocalThumbPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(thumbnailFile);
    setLocalThumbPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [thumbnailFile]);

  // Manage local client preview URLs for dropped/selected image attachments
  useEffect(() => {
    const imgFiles = extraFiles.filter((f) => /\.(jpe?g|png|webp)$/i.test(f.name));
    const entries = imgFiles.map((f) => ({ name: f.name, url: URL.createObjectURL(f) }));
    setLocalExtraImagePreviews(entries);
    return () => {
      entries.forEach((e) => URL.revokeObjectURL(e.url));
    };
  }, [extraFiles]);

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => (statusFilter === 'all' ? true : p.status === statusFilter));
  }, [projects, statusFilter]);

  const openCreateModal = () => {
    setEditingProject(null);
    setCourseId(courses[0] ? String(courses[0].id) : '');
    setTitle('');
    setShortDescription('');
    setFullDetails('');
    setCategory(PROJECT_CATEGORIES[0]);
    setTechnologies('');
    setGithubUrl('');
    setLiveUrl('');
    setDemoVideoUrl('');
    setPublicConsent(true);
    setAnonymousAuthor(false);
    setThumbnailFile(null);
    setExtraFiles([]);
    setUploadPct(0);
    setUploadStage(null);
    setFormError(null);
    setEditorOpen(true);
  };

  const openEditModal = (project: StudentProject) => {
    setEditingProject(project);
    setCourseId(String(project.course_id));
    setTitle(project.title);
    setShortDescription(project.short_description);
    setFullDetails(project.full_details || '');
    setCategory(project.category);
    setTechnologies(project.technologies.join(', '));
    setGithubUrl(project.github_url || '');
    setLiveUrl(project.live_url || '');
    setDemoVideoUrl(project.demo_video_url || '');
    setPublicConsent(project.public_consent === 1);
    setAnonymousAuthor(project.anonymous_author === 1);
    setThumbnailFile(null);
    setExtraFiles([]);
    setUploadPct(0);
    setUploadStage(null);
    setFormError(null);
    setEditorOpen(true);
  };

  const applySelectedThumbnail = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const { accepted, rejectedReasons } = filterDroppedProjectFiles(Array.from(files), 'image', 1);
    if (rejectedReasons.length > 0) {
      setFormError(rejectedReasons[0]);
      return;
    }
    if (accepted[0]) {
      setFormError(null);
      setThumbnailFile(accepted[0]);
    }
  };

  const applySelectedAttachments = (incoming: File[]) => {
    if (incoming.length === 0) return;
    const combined = [...extraFiles, ...incoming];
    const { accepted, rejectedReasons } = filterDroppedProjectFiles(combined, 'project_file', 5);
    if (rejectedReasons.length > 0) {
      setFormError(rejectedReasons[0]);
    } else {
      setFormError(null);
    }
    setExtraFiles(accepted);
  };

  const handleZoneDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingZone(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length === 0) return;

    const { accepted, rejectedReasons } = filterDroppedProjectFiles(dropped, 'project_file', 6);
    if (rejectedReasons.length > 0) {
      setFormError(rejectedReasons[0]);
    } else {
      setFormError(null);
    }

    if (accepted.length === 0) return;
    const remaining: File[] = [];
    let assignedThumb = thumbnailFile;

    for (const file of accepted) {
      if (!assignedThumb && /\.(jpe?g|png|webp)$/i.test(file.name)) {
        assignedThumb = file;
        setThumbnailFile(file);
      } else {
        remaining.push(file);
      }
    }

    if (remaining.length > 0) {
      setExtraFiles((prev) => [...prev, ...remaining].slice(0, 5));
    }
  };

  const handleSaveProject = async (submitForReview: boolean) => {
    setFormError(null);
    if (!courseId) {
      setFormError('Please select one of your assigned courses.');
      return;
    }
    setSaving(true);
    setUploadPct(20);
    setUploadStage('Saving project details...');
    try {
      let targetProjectId: number;
      const bodyPayload = {
        courseId: Number(courseId),
        title,
        shortDescription,
        fullDetails,
        category,
        technologies,
        githubUrl,
        liveUrl,
        demoVideoUrl,
        publicConsent,
        anonymousAuthor,
        submitForReview,
      };

      if (editingProject) {
        await apiJson(`/api/student/projects/${editingProject.id}`, {
          method: 'PUT',
          body: JSON.stringify(bodyPayload),
        });
        targetProjectId = editingProject.id;
      } else {
        const created = await apiJson<{ projectId: number }>('/api/student/projects', {
          method: 'POST',
          body: JSON.stringify(bodyPayload),
        });
        targetProjectId = created.projectId;
      }

      if (thumbnailFile) {
        setUploadPct(55);
        setUploadStage('Uploading cover thumbnail...');
        const fd = new FormData();
        fd.append('fileRole', 'thumbnail');
        fd.append('files', thumbnailFile);
        await apiJson(`/api/student/projects/${targetProjectId}/files`, {
          method: 'POST',
          body: fd,
        });
      }

      if (extraFiles.length > 0) {
        setUploadPct(85);
        setUploadStage(`Uploading ${extraFiles.length} attachment(s)...`);
        const fd = new FormData();
        fd.append('fileRole', 'attachment');
        extraFiles.forEach((f) => fd.append('files', f));
        await apiJson(`/api/student/projects/${targetProjectId}/files`, {
          method: 'POST',
          body: fd,
        });
      }

      setUploadPct(100);
      setUploadStage('Upload complete');
      onNotify(
        submitForReview ? 'Project submitted for admin review.' : 'Project saved as draft.',
        'ok'
      );
      setEditorOpen(false);
      await loadProjects();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save project.');
      setUploadPct(0);
      setUploadStage(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDraft = async (project: StudentProject) => {
    try {
      await apiJson(`/api/student/projects/${project.id}`, { method: 'DELETE' });
      onNotify('Draft deleted.', 'ok');
      await loadProjects();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete draft.', 'err');
    }
  };

  const handleRemoveExistingFile = async (projectId: number, fileId: number) => {
    try {
      await apiJson(`/api/student/projects/${projectId}/files/${fileId}`, { method: 'DELETE' });
      onNotify('Attachment removed.', 'ok');
      await loadProjects();
      if (editingProject && editingProject.id === projectId) {
        setEditingProject((prev) =>
          prev ? { ...prev, files: (prev.files || []).filter((f) => f.id !== fileId) } : null
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete file.', 'err');
    }
  };

  const handleDownloadFile = async (projectId: number, file: ProjectFileItem) => {
    try {
      const { blob } = await apiBlob(`/api/student/projects/${projectId}/files/${file.id}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download file.', 'err');
    }
  };

  const handleRequestReReview = async (project: StudentProject) => {
    try {
      await apiJson(`/api/student/projects/${project.id}`, {
        method: 'PUT',
        body: JSON.stringify({ submitForReview: true }),
      });
      onNotify('Project unlocked for editing and sent back to review queue.', 'ok');
      await loadProjects();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to re-submit project.', 'err');
    }
  };

  return (
    <div className="space-y-6 bx-panel-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">My Projects</h1>
          <p className="text-sm text-[#BFC3C9] mt-1">
            Upload your course creations for mentor review. Approved projects with consent can be featured publicly.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          disabled={courses.length === 0}
          className="neu-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Upload New Project
        </button>
      </div>

      {/* Recessed Neumorphic Filter Groove */}
      <div className="neu-inset flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl w-fit max-w-full">
        {(['all', 'draft', 'pending_review', 'changes_requested', 'approved', 'rejected'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-all whitespace-nowrap ${
              statusFilter === st ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9] hover:text-white'
            }`}
          >
            {st === 'all' ? 'All' : STATUS_META[st].label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-64 rounded-2xl neu-card-static animate-pulse" />
          ))}
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="liquid-glass rounded-3xl p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl neu-inset flex items-center justify-center mx-auto">
            <Upload className="w-5 h-5 text-white" aria-hidden="true" />
          </div>
          <p className="text-sm text-[#F5F5F5]">No projects in this view yet.</p>
          <button
            type="button"
            onClick={openCreateModal}
            className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold"
          >
            Create Your First Project
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {filteredProjects.map((proj) => {
            const resolvedThumb =
              thumbObjectUrls[proj.id] ||
              (proj.thumbnail_url && proj.thumbnail_url.startsWith('/src/assets/') ? proj.thumbnail_url : null);
            const canEdit =
              proj.status === 'draft' || proj.status === 'rejected' || proj.status === 'changes_requested';
            const statusInfo = STATUS_META[proj.status];
            const StatusIcon = statusInfo.icon;

            return (
              <article
                key={proj.id}
                className="neu-card rounded-2xl overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="aspect-[16/9] bg-[#101012] border-b border-white/10 overflow-hidden relative">
                    {resolvedThumb ? (
                      <img
                        src={resolvedThumb}
                        alt={proj.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-4 neu-inset">
                        <BalixaLogo size={36} />
                        <p className="mt-2 text-xs font-mono text-[#8E939B]">{proj.category}</p>
                      </div>
                    )}
                  </div>

                  <div className="p-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#BFC3C9]">
                        {proj.course_title} · {proj.category}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-mono text-[11px] font-semibold ${statusInfo.badgeClass}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {statusInfo.label}
                          {proj.is_public === 1 ? ' · Public' : ''}
                        </span>
                      </span>
                    </div>

                    <h3 className="font-display text-lg font-semibold text-white">{proj.title}</h3>
                    <p className="text-sm text-[#BFC3C9] line-clamp-2">{proj.short_description}</p>

                    {proj.technologies.length > 0 && (
                      <p className="text-xs font-mono text-[#8E939B]">{proj.technologies.join(' · ')}</p>
                    )}

                    {proj.latest_review && (
                      <div className="neu-inset rounded-xl p-3.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white">
                            Review by {proj.latest_review.admin_name}
                          </span>
                          {proj.latest_review.rating && (
                            <span className="inline-flex items-center gap-1 font-mono text-white tabular-nums">
                              <Star className="w-3 h-3 fill-white" aria-hidden="true" /> {proj.latest_review.rating}/5
                            </span>
                          )}
                        </div>
                        {proj.latest_review.private_feedback && (
                          <p className="text-[#BFC3C9] leading-relaxed">{proj.latest_review.private_feedback}</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="px-6 py-4 border-t border-white/10 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setViewingProject(proj)}
                    className="neu-btn-secondary px-3.5 py-2 rounded-xl text-xs font-medium"
                  >
                    Details ({proj.files?.length || 0} files)
                  </button>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openEditModal(proj)}
                      className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      Edit & Resubmit
                    </button>
                  )}

                  {proj.status === 'approved' && (
                    <button
                      type="button"
                      onClick={() => handleRequestReReview(proj)}
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      Request Re-Review
                    </button>
                  )}

                  {proj.status === 'draft' && (
                    <button
                      type="button"
                      onClick={() => handleDeleteDraft(proj)}
                      aria-label={`Delete draft ${proj.title}`}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-red-400/35 text-xs text-red-200 hover:bg-red-500/15 ml-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Liquid-Glass Project Upload / Edit Modal */}
      {editorOpen && (
        <ModalPortal>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="proj-editor-title"
          className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
        >
          <div className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl p-6 sm:p-8 my-auto space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="text-[11px] font-mono tracking-[0.2em] text-[#BFC3C9]">PROJECT SUBMISSION STUDIO</p>
                <h2 id="proj-editor-title" className="font-display text-xl font-bold text-white mt-1">
                  {editingProject ? `Edit Project: ${editingProject.title}` : 'Upload Student Project'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Close project editor"
                className="neu-btn-secondary p-2 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div role="alert" className="px-4 py-3 rounded-xl border border-red-400/40 bg-red-500/10 text-xs text-red-200">
                {formError}
              </div>
            )}

            {/* Large Liquid-Glass Drag-and-Drop Upload Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingZone(true);
              }}
              onDragLeave={() => setIsDraggingZone(false)}
              onDrop={handleZoneDrop}
              className={`rounded-2xl p-6 text-center transition-all border-2 border-dashed ${
                isDraggingZone
                  ? 'border-white bg-white/[0.08] scale-[1.01]'
                  : 'border-white/20 bg-white/[0.03] hover:border-white/35'
              }`}
            >
              <div className="w-12 h-12 rounded-2xl neu-inset flex items-center justify-center mx-auto mb-3">
                <Upload className="w-5 h-5 text-white" aria-hidden="true" />
              </div>
              <p className="font-display text-sm font-semibold text-white">
                {isDraggingZone
                  ? 'Drop files to attach to your project'
                  : 'Drag & drop thumbnail image or project files here'}
              </p>
              <p className="text-xs text-[#BFC3C9] mt-1">
                Accepts JPG, PNG, WEBP, PDF, ZIP, MP4, WEBM · Executables blocked
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => thumbInputRef.current?.click()}
                  className="neu-btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium"
                >
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  {thumbnailFile ? 'Change Cover Image' : 'Select Cover Image'}
                </button>
                <button
                  type="button"
                  onClick={() => filesInputRef.current?.click()}
                  className="neu-btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium"
                >
                  <FileArchive className="w-3.5 h-3.5" aria-hidden="true" />
                  Browse Project Files ({extraFiles.length}/5)
                </button>
              </div>

              <input
                ref={thumbInputRef}
                id="proj-thumb"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => applySelectedThumbnail(e.target.files)}
                className="sr-only"
              />
              <input
                ref={filesInputRef}
                id="proj-files"
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.webp,.pdf,.zip,.mp4,.webm"
                onChange={(e) => applySelectedAttachments(Array.from(e.target.files || []))}
                className="sr-only"
              />

              {/* Interactive Selected Files & Image Previews */}
              {(localThumbPreviewUrl || extraFiles.length > 0) && (
                <div className="mt-5 pt-4 border-t border-white/10 text-left space-y-3">
                  {localThumbPreviewUrl && thumbnailFile && (
                    <div className="neu-inset rounded-xl p-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={localThumbPreviewUrl}
                          alt="Selected cover thumbnail preview"
                          className="w-16 h-11 rounded-lg object-cover border border-white/15 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            Cover: {thumbnailFile.name}
                          </p>
                          <p className="text-[11px] font-mono text-[#8E939B]">
                            {formatBytes(thumbnailFile.size)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setThumbnailFile(null)}
                        aria-label="Remove selected cover image"
                        className="neu-btn-secondary p-1.5 rounded-lg"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {localExtraImagePreviews.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {localExtraImagePreviews.map((img) => (
                        <img
                          key={img.url}
                          src={img.url}
                          alt={img.name}
                          className="aspect-video rounded-lg object-cover border border-white/15 bg-black"
                        />
                      ))}
                    </div>
                  )}

                  {extraFiles.length > 0 && (
                    <div className="space-y-1.5">
                      {extraFiles.map((f, idx) => (
                        <div
                          key={`${f.name}-${idx}`}
                          className="neu-inset rounded-xl px-3 py-2 flex items-center justify-between gap-3 text-xs"
                        >
                          <span className="text-[#F5F5F5] truncate">
                            {f.name} · <span className="font-mono text-[#8E939B]">{formatBytes(f.size)}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setExtraFiles((prev) => prev.filter((_, i) => i !== idx))}
                            aria-label={`Remove ${f.name}`}
                            className="text-red-300 hover:text-red-200 shrink-0"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Project Details Form */}
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="proj-course" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Related Course
                  </label>
                  <select
                    id="proj-course"
                    value={courseId}
                    onChange={(e) => setCourseId(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="proj-cat" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Project Category
                  </label>
                  <select
                    id="proj-cat"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  >
                    {PROJECT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="proj-title" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Project Title
                </label>
                <input
                  id="proj-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Zero-Trust File Vault"
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <label htmlFor="proj-short" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Short Description (min 10 chars)
                </label>
                <input
                  id="proj-short"
                  type="text"
                  required
                  value={shortDescription}
                  onChange={(e) => setShortDescription(e.target.value)}
                  placeholder="Concise one-sentence summary of what you built"
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <label htmlFor="proj-details" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Full Project Details
                </label>
                <textarea
                  id="proj-details"
                  rows={4}
                  value={fullDetails}
                  onChange={(e) => setFullDetails(e.target.value)}
                  placeholder="Architecture, implementation approach, challenges solved..."
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <label htmlFor="proj-tech" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Technologies & Tools Used (comma-separated)
                </label>
                <input
                  id="proj-tech"
                  type="text"
                  value={technologies}
                  onChange={(e) => setTechnologies(e.target.value)}
                  placeholder="React, TypeScript, Express, SQLite"
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="proj-git" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    GitHub URL (optional)
                  </label>
                  <input
                    id="proj-git"
                    type="url"
                    value={githubUrl}
                    onChange={(e) => setGithubUrl(e.target.value)}
                    placeholder="https://github.com/..."
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="proj-live" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Live URL (optional)
                  </label>
                  <input
                    id="proj-live"
                    type="url"
                    value={liveUrl}
                    onChange={(e) => setLiveUrl(e.target.value)}
                    placeholder="https://..."
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="proj-vid" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Demo Video URL (optional)
                  </label>
                  <input
                    id="proj-vid"
                    type="url"
                    value={demoVideoUrl}
                    onChange={(e) => setDemoVideoUrl(e.target.value)}
                    placeholder="https://..."
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
              </div>

              {editingProject && editingProject.files && editingProject.files.length > 0 && (
                <div className="neu-inset rounded-2xl p-4 space-y-2">
                  <p className="text-xs font-medium text-[#F5F5F5]">Existing Uploaded Files</p>
                  {editingProject.files.map((f) => (
                    <div key={f.id} className="flex items-center justify-between gap-3 text-xs">
                      <span className="text-[#BFC3C9] truncate">
                        {f.file_name} ({f.file_kind} · {formatBytes(f.file_size)})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveExistingFile(editingProject.id, f.id)}
                        className="text-red-300 hover:text-red-200 shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="neu-inset rounded-2xl p-4 space-y-2.5 text-xs">
                <label className="flex items-start gap-2.5 cursor-pointer text-[#F5F5F5]">
                  <input
                    type="checkbox"
                    checked={publicConsent}
                    onChange={(e) => setPublicConsent(e.target.checked)}
                    className="mt-0.5 accent-white"
                  />
                  <span>
                    I consent to BALIXA STUDIO featuring this project in the public Student Creations showcase if approved by administration.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 cursor-pointer text-[#BFC3C9]">
                  <input
                    type="checkbox"
                    checked={anonymousAuthor}
                    onChange={(e) => setAnonymousAuthor(e.target.checked)}
                    className="mt-0.5 accent-white"
                  />
                  <span>Publish as Anonymous Creator (hide my display name on public showcase).</span>
                </label>
              </div>
            </div>

            {uploadStage && (
              <div className="neu-inset rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-white font-medium">{uploadStage}</span>
                  <span className="font-mono text-[#BFC3C9] tabular-nums">{uploadPct}%</span>
                </div>
                <div className="w-full h-2 rounded-full neu-progress-track overflow-hidden">
                  <div className="h-full rounded-full neu-progress-fill" style={{ width: `${uploadPct}%` }} />
                </div>
              </div>
            )}

            <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveProject(false)}
                className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveProject(true)}
                className="neu-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                {saving ? 'Uploading...' : 'Submit for Review'}
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* Liquid-Glass Project Detail Modal */}
      {viewingProject && (
        <ModalPortal>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="proj-detail-title"
          className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
        >
          <div className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl p-6 sm:p-8 my-auto space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="text-xs font-mono text-[#BFC3C9]">
                  {viewingProject.course_title} · {STATUS_META[viewingProject.status].label} · Submitted{' '}
                  {formatDateShort(viewingProject.submitted_at)}
                </p>
                <h3 id="proj-detail-title" className="font-display text-xl font-bold text-white mt-1">
                  {viewingProject.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setViewingProject(null)}
                aria-label="Close project detail"
                className="neu-btn-secondary p-2 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[#F5F5F5] leading-relaxed">
              {viewingProject.full_details || viewingProject.short_description}
            </p>

            <div className="flex flex-wrap gap-3 text-xs">
              {viewingProject.github_url && isValidSafeHttpUrl(viewingProject.github_url) && (
                <a
                  href={viewingProject.github_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl"
                >
                  <Github className="w-3.5 h-3.5" aria-hidden="true" />
                  GitHub
                </a>
              )}
              {viewingProject.live_url && isValidSafeHttpUrl(viewingProject.live_url) && (
                <a
                  href={viewingProject.live_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  Live Demo
                </a>
              )}
            </div>

            {viewingProject.files && viewingProject.files.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#BFC3C9]">Private Uploaded Files</p>
                <div className="space-y-2">
                  {viewingProject.files.map((f) => (
                    <div
                      key={f.id}
                      className="neu-inset flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-xs"
                    >
                      <span className="text-[#F5F5F5] truncate">
                        {f.file_name} ({f.file_kind} · {formatBytes(f.file_size)})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(viewingProject.id, f)}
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
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
