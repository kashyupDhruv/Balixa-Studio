import React, { useEffect, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  BookMarked,
  BookOpen,
  CalendarClock,
  Compass,
  Edit3,
  Eye,
  FileText,
  FlaskConical,
  History,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiJson, formatBytes, formatDateShort } from '../../lib/api';
import type {
  AiContentDraftItem,
  AssessmentItem,
  CmsEntityType,
  CourseItem,
  CourseResourceItem,
  GlossaryTermItem,
  LessonAttachmentItem,
  LessonItem,
  ModuleItem,
  NotebookChapterData,
  NoteItem,
  PracticeExerciseItem,
  ProjectBriefItem,
  PublicCourseDetail,
  PublicCourseSectionsConfig,
  PublishStatus,
  RoadmapStageItem,
} from '../../shared/types';
import { DEFAULT_PUBLIC_SECTIONS } from '../../shared/rules';
import { ensureArray } from '../../shared/normalizers';
import { COURSE_ICON_OPTIONS, CourseIcon } from '../CourseIcon';
import { ModalPortal } from '../ModalPortal';
import { PublicCoursesView } from '../PublicCoursesView';
import { HandwrittenNotebookViewer } from '../student/HandwrittenNotebookViewer';
import { ExamBuilderModal } from './ExamBuilderModal';
import { VersionHistoryModal } from './VersionHistoryModal';

interface AdminCourseFull extends CourseItem {
  enrolledCount: number;
  modules: ModuleItem[];
  notes: NoteItem[];
  roadmapStages: RoadmapStageItem[];
  exercises: PracticeExerciseItem[];
  assessments: AssessmentItem[];
  projectBriefs: ProjectBriefItem[];
  resources: CourseResourceItem[];
  glossary: GlossaryTermItem[];
}

type CmsSubTab = 'modules' | 'notes' | 'ecosystem' | 'ai_studio';

interface AdminCoursesViewProps {
  onCoursesChanged: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const AdminCoursesView: React.FC<AdminCoursesViewProps> = ({ onCoursesChanged, onNotify }) => {
  const [courses, setCourses] = useState<AdminCourseFull[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [cmsTab, setCmsTab] = useState<CmsSubTab>('modules');
  const [loading, setLoading] = useState(true);

  // Course overview metadata editor
  const [courseMetaOpen, setCourseMetaOpen] = useState(false);
  const [metaIntro, setMetaIntro] = useState('');
  const [metaSyllabus, setMetaSyllabus] = useState('');
  const [metaPrereqs, setMetaPrereqs] = useState('');
  const [metaObjectives, setMetaObjectives] = useState('');

  // Full Create / Edit Course modal & sidebar search/delete state
  const [courseSearch, setCourseSearch] = useState('');
  const [courseModal, setCourseModal] = useState<{ course?: AdminCourseFull } | null>(null);
  const [cTitle, setCTitle] = useState('');
  const [cSlug, setCSlug] = useState('');
  const [cSlugManual, setCSlugManual] = useState(false);
  const [cShortDesc, setCShortDesc] = useState('');
  const [cFullDesc, setCFullDesc] = useState('');
  const [cDuration, setCDuration] = useState('');
  const [cIconKey, setCIconKey] = useState('code');
  const [cOrder, setCOrder] = useState('1');
  const [cStatus, setCStatus] = useState<'active' | 'draft' | 'archived'>('active');
  const [cIsPublic, setCIsPublic] = useState(true);
  const [cTools, setCTools] = useState('');
  const [cPrereqs, setCPrereqs] = useState('');
  const [cObjectives, setCObjectives] = useState('');
  const [deleteCourseTarget, setDeleteCourseTarget] = useState<AdminCourseFull | null>(null);
  const [deletingCourse, setDeletingCourse] = useState(false);
  const [reorderingCourse, setReorderingCourse] = useState(false);

  // Module modal
  const [modModal, setModModal] = useState<{ module?: ModuleItem } | null>(null);
  const [modTitle, setModTitle] = useState('');
  const [modDesc, setModDesc] = useState('');
  const [modOrder, setModOrder] = useState('1');
  const [modPublished, setModPublished] = useState(true);
  const [modPublishStatus, setModPublishStatus] = useState<PublishStatus>('published');
  const [modScheduledAt, setModScheduledAt] = useState('');

  // Lesson modal
  const [lessonModal, setLessonModal] = useState<{ moduleId: number; lesson?: LessonItem } | null>(null);
  const [lesTitle, setLesTitle] = useState('');
  const [lesSummary, setLesSummary] = useState('');
  const [lesMarkdown, setLesMarkdown] = useState('');
  const [lesVideo, setLesVideo] = useState('');
  const [lesExercise, setLesExercise] = useState('');
  const [lesCode, setLesCode] = useState('');
  const [lesLang, setLesLang] = useState('typescript');
  const [lesAssign, setLesAssign] = useState('');
  const [lesDuration, setLesDuration] = useState('25');
  const [lesOrder, setLesOrder] = useState('1');
  const [lesPublished, setLesPublished] = useState(true);
  const [lesPublishStatus, setLesPublishStatus] = useState<PublishStatus>('published');
  const [lesScheduledAt, setLesScheduledAt] = useState('');
  const [lesRequiresReview, setLesRequiresReview] = useState(false);
  const [lesNotifyStudents, setLesNotifyStudents] = useState(false);
  const [lesAttachments, setLesAttachments] = useState<LessonAttachmentItem[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  // Note modal & Student Notebook Preview
  const [noteModal, setNoteModal] = useState<{ note?: NoteItem } | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteDesc, setNoteDesc] = useState('');
  const [noteScope, setNoteScope] = useState<'lesson' | 'module' | 'course'>('module');
  const [noteModuleId, setNoteModuleId] = useState('');
  const [noteLessonId, setNoteLessonId] = useState('');
  const [notePaid, setNotePaid] = useState(false);
  const [notePrice, setNotePrice] = useState('100');
  const [noteMarkdown, setNoteMarkdown] = useState('');
  const [noteJsonText, setNoteJsonText] = useState('');
  const [notePublished, setNotePublished] = useState(true);
  const [notePublishStatus, setNotePublishStatus] = useState<PublishStatus>('published');
  const [noteScheduledAt, setNoteScheduledAt] = useState('');
  const [notePdfFile, setNotePdfFile] = useState<File | null>(null);
  const [previewingNote, setPreviewingNote] = useState<NoteItem | null>(null);

  // Central CMS modals (Version History, Schedule, Roadmap Stage Editor, Exam Builder)
  const [historyModal, setHistoryModal] = useState<{ entityType: CmsEntityType; entityId: number; title: string } | null>(null);
  const [scheduleModal, setScheduleModal] = useState<{ entityType: CmsEntityType; entityId: number; title: string } | null>(null);
  const [scheduleDateTime, setScheduleDateTime] = useState('');
  const [examModal, setExamModal] = useState<{ courseId: number; assessment?: AssessmentItem } | null>(null);
  const [stageModal, setStageModal] = useState<{ stage: RoadmapStageItem } | null>(null);
  const [editStKey, setEditStKey] = useState<RoadmapStageItem['stage_key']>('BEGINNER');
  const [editStTitle, setEditStTitle] = useState('');
  const [editStDesc, setEditStDesc] = useState('');
  const [editStHours, setEditStHours] = useState('6');
  const [editStTopics, setEditStTopics] = useState('');
  const [editStSkills, setEditStSkills] = useState('');
  const [editStTasks, setEditStTasks] = useState('');
  const [editStMilestones, setEditStMilestones] = useState('');
  const [editStRequiredLessons, setEditStRequiredLessons] = useState<number[]>([]);
  const [editStMinScore, setEditStMinScore] = useState('0');
  const [editStProjectTitle, setEditStProjectTitle] = useState('');
  const [editStNextLabel, setEditStNextLabel] = useState('');
  const [editStPublishStatus, setEditStPublishStatus] = useState<PublishStatus>('published');

  // Ecosystem quick-create forms
  const [stageTitle, setStageTitle] = useState('');
  const [stageKey, setStageKey] = useState<RoadmapStageItem['stage_key']>('INTERMEDIATE');
  const [stageHours, setStageHours] = useState('6');
  const [stageDesc, setStageDesc] = useState('');

  const [exTitle, setExTitle] = useState('');
  const [exDiff, setExDiff] = useState<'Beginner' | 'Intermediate' | 'Advanced'>('Beginner');
  const [exType, setExType] = useState<'web' | 'javascript' | 'checklist'>('javascript');
  const [exPrompt, setExPrompt] = useState('');

  const [resTitle, setResTitle] = useState('');
  const [resType, setResType] = useState<CourseResourceItem['resource_type']>('cheat_sheet');
  const [resSummary, setResSummary] = useState('');
  const [resContent, setResContent] = useState('');
  const [resUrl, setResUrl] = useState('');

  const [termName, setTermName] = useState('');
  const [termDef, setTermDef] = useState('');
  const [termHinglish, setTermHinglish] = useState('');

  // AI Draft Studio
  const [aiDrafts, setAiDrafts] = useState<AiContentDraftItem[]>([]);
  const [aiKind, setAiKind] = useState<'lesson' | 'notebook' | 'assessment' | 'project_brief'>('notebook');
  const [aiTargetLevel, setAiTargetLevel] = useState('Beginner to Intermediate');
  const [aiPrompt, setAiPrompt] = useState('');
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<AiContentDraftItem | null>(null);
  const [draftEditTitle, setDraftEditTitle] = useState('');
  const [draftEditJson, setDraftEditJson] = useState('');

  // Public Syllabus Visibility & Preview controls
  const [publicSettingsOpen, setPublicSettingsOpen] = useState(false);
  const [pubStatus, setPubStatus] = useState<'active' | 'draft' | 'archived'>('active');
  const [pubIsPublic, setPubIsPublic] = useState(true);
  const [pubPublishStatus, setPubPublishStatus] = useState<PublishStatus>('published');
  const [pubScheduledAt, setPubScheduledAt] = useState('');
  const [pubDuration, setPubDuration] = useState('');
  const [pubTools, setPubTools] = useState('');
  const [pubSections, setPubSections] = useState<PublicCourseSectionsConfig>(DEFAULT_PUBLIC_SECTIONS);
  const [publicPreviewCourse, setPublicPreviewCourse] = useState<PublicCourseDetail | null>(null);

  const [saving, setSaving] = useState(false);

  const slugifyTitle = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);

  const normalizeAdminCourse = (raw: AdminCourseFull): AdminCourseFull => ({
    ...raw,
    enrolledCount: Number(raw.enrolledCount || 0),
    modules: ensureArray<ModuleItem>(raw.modules).map((m) => ({
      ...m,
      lessons: ensureArray<LessonItem>(m.lessons),
    })),
    notes: ensureArray<NoteItem>(raw.notes),
    roadmapStages: ensureArray<RoadmapStageItem>(
      raw.roadmapStages ?? (raw as unknown as { roadmap_stages?: RoadmapStageItem[] }).roadmap_stages
    ),
    exercises: ensureArray<PracticeExerciseItem>(raw.exercises),
    assessments: ensureArray<AssessmentItem>(raw.assessments).map((a) => ({
      ...a,
      questions: ensureArray(a.questions),
    })),
    projectBriefs: ensureArray<ProjectBriefItem>(
      raw.projectBriefs ?? (raw as unknown as { project_briefs?: ProjectBriefItem[] }).project_briefs
    ),
    resources: ensureArray<CourseResourceItem>(raw.resources),
    glossary: ensureArray<GlossaryTermItem>(raw.glossary),
    prerequisites: ensureArray<string>(raw.prerequisites),
    learning_objectives: ensureArray<string>(raw.learning_objectives),
    tools_and_technologies: ensureArray<string>(raw.tools_and_technologies),
  });

  const loadCourses = async (preferredSelectedId?: number | null) => {
    setLoading(true);
    try {
      const [coursesRes, draftsRes] = await Promise.all([
        apiJson<{ courses: AdminCourseFull[] }>('/api/admin/courses'),
        apiJson<{ drafts: AiContentDraftItem[] }>('/api/admin/ai-drafts'),
      ]);
      const normalized = ensureArray<AdminCourseFull>(coursesRes?.courses).map(normalizeAdminCourse);
      setCourses(normalized);
      setAiDrafts(ensureArray<AiContentDraftItem>(draftsRes?.drafts));
      setSelectedId((prev) => {
        if (preferredSelectedId !== undefined) {
          if (preferredSelectedId === null) return normalized[0]?.id ?? null;
          if (normalized.some((c) => c.id === preferredSelectedId)) return preferredSelectedId;
        }
        if (prev && normalized.some((c) => c.id === prev)) return prev;
        return normalized[0]?.id ?? null;
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load courses.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCourses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const normalizedCourseSearch = courseSearch.trim().toLowerCase();
  const filteredCourses = normalizedCourseSearch
    ? courses.filter(
        (c) =>
          (c.title || '').toLowerCase().includes(normalizedCourseSearch) ||
          (c.slug || '').toLowerCase().includes(normalizedCourseSearch) ||
          (c.short_description || '').toLowerCase().includes(normalizedCourseSearch)
      )
    : courses;
  const selectedCourse = courses.find((c) => c.id === selectedId) || courses[0] || null;
  const courseDrafts = selectedCourse ? aiDrafts.filter((d) => d.course_id === selectedCourse.id) : aiDrafts;

  const openCreateCourseModal = () => {
    setCTitle('');
    setCSlug('');
    setCSlugManual(false);
    setCShortDesc('');
    setCFullDesc('');
    setCDuration('');
    setCIconKey('code');
    setCOrder(String(courses.length + 1));
    setCStatus('active');
    setCIsPublic(true);
    setCTools('');
    setCPrereqs('');
    setCObjectives('');
    setCourseModal({});
  };

  const openEditCourseModal = (course: AdminCourseFull) => {
    setCTitle(course.title || '');
    setCSlug(course.slug || '');
    setCSlugManual(true);
    setCShortDesc(course.short_description || '');
    setCFullDesc(course.full_description || '');
    setCDuration(course.estimated_duration || '');
    setCIconKey(course.icon_key || 'code');
    setCOrder(String(course.sort_order || 1));
    setCStatus((course.status as 'active' | 'draft' | 'archived') || 'active');
    setCIsPublic(course.is_public_syllabus !== 0);
    setCTools(ensureArray<string>(course.tools_and_technologies).join(', '));
    setCPrereqs(ensureArray<string>(course.prerequisites).join('\n'));
    setCObjectives(ensureArray<string>(course.learning_objectives).join('\n'));
    setCourseModal({ course });
  };

  const handleSaveCourseModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = cTitle.trim();
    if (!trimmedTitle) {
      onNotify('Please enter a course title.', 'err');
      return;
    }
    const finalSlug = slugifyTitle(cSlug || trimmedTitle);
    if (!finalSlug) {
      onNotify('Please enter a valid course slug/code.', 'err');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: trimmedTitle,
        slug: finalSlug,
        short_description: cShortDesc.trim(),
        full_description: cFullDesc.trim() || cShortDesc.trim(),
        estimated_duration: cDuration.trim(),
        icon_key: cIconKey || 'code',
        sort_order: Number(cOrder) > 0 ? Number(cOrder) : courses.length + 1,
        status: cStatus,
        publish_status: cStatus === 'active' ? 'published' : cStatus === 'archived' ? 'archived' : 'draft',
        is_public_syllabus: cIsPublic ? 1 : 0,
        tools_and_technologies: cTools
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        prerequisites: cPrereqs
          .split('\n')
          .map((p) => p.trim())
          .filter(Boolean),
        learning_objectives: cObjectives
          .split('\n')
          .map((o) => o.trim())
          .filter(Boolean),
      };

      if (courseModal?.course) {
        const targetId = courseModal.course.id;
        await apiJson(`/api/admin/courses/${targetId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify(`Course "${trimmedTitle}" updated.`, 'ok');
        setCourseModal(null);
        await loadCourses(targetId);
      } else {
        const res = await apiJson<{ ok: boolean; id: number }>('/api/admin/courses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify(`Course "${trimmedTitle}" created.`, 'ok');
        setCourseModal(null);
        await loadCourses(res?.id ?? null);
      }
      onCoursesChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save course.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCourse = async () => {
    if (!deleteCourseTarget) return;
    setDeletingCourse(true);
    try {
      const hasEnrollments = (deleteCourseTarget.enrolledCount || 0) > 0;
      await apiJson(`/api/admin/courses/${deleteCourseTarget.id}${hasEnrollments ? '?force=1' : ''}`, {
        method: 'DELETE',
      });
      onNotify(`Course "${deleteCourseTarget.title}" deleted.`, 'ok');
      const deletedId = deleteCourseTarget.id;
      setDeleteCourseTarget(null);
      await loadCourses(selectedId === deletedId ? null : selectedId);
      onCoursesChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete course.', 'err');
    } finally {
      setDeletingCourse(false);
    }
  };

  const handleReorderCourse = async (index: number, direction: -1 | 1) => {
    const swapIdx = index + direction;
    if (swapIdx < 0 || swapIdx >= courses.length || reorderingCourse) return;
    const orderedIds = courses.map((c) => c.id);
    const tmp = orderedIds[index];
    orderedIds[index] = orderedIds[swapIdx];
    orderedIds[swapIdx] = tmp;
    setReorderingCourse(true);
    try {
      await apiJson('/api/admin/cms/reorder', {
        method: 'POST',
        body: JSON.stringify({ entityType: 'course', orderedIds }),
      });
      await loadCourses(selectedId);
      onCoursesChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reorder courses.', 'err');
    } finally {
      setReorderingCourse(false);
    }
  };

  const handleToggleCourseStatus = async (course: AdminCourseFull, nextStatus: 'active' | 'archived' | 'draft') => {
    try {
      await apiJson(`/api/admin/courses/${course.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      onNotify(`Course status updated to ${nextStatus}.`, 'ok');
      await loadCourses(course.id);
      onCoursesChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update course.', 'err');
    }
  };

  const handleSaveCourseMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse) return;
    setSaving(true);
    try {
      await apiJson(`/api/admin/courses/${selectedCourse.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          introMarkdown: metaIntro,
          syllabusSummary: metaSyllabus,
          prerequisites: metaPrereqs
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          learningObjectives: metaObjectives
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      onNotify('Course overview & syllabus metadata saved.', 'ok');
      setCourseMetaOpen(false);
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save course metadata.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const openPublicSettingsModal = (course: AdminCourseFull) => {
    setPubStatus(course.status);
    setPubIsPublic(course.is_public_syllabus !== 0);
    setPubPublishStatus(course.publish_status || (course.status === 'active' ? 'published' : course.status === 'archived' ? 'archived' : 'draft'));
    setPubScheduledAt(course.scheduled_at ? course.scheduled_at.slice(0, 16) : '');
    setPubDuration(course.estimated_duration || '');
    setPubTools((course.tools_and_technologies || []).join(', '));
    setPubSections({ ...DEFAULT_PUBLIC_SECTIONS, ...(course.public_sections || {}) });
    setPublicSettingsOpen(true);
  };

  const handleSavePublicSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse) return;
    setSaving(true);
    try {
      await apiJson(`/api/admin/courses/${selectedCourse.id}/public-settings`, {
        method: 'PUT',
        body: JSON.stringify({
          status: pubStatus,
          publishStatus: pubPublishStatus,
          scheduledAt: pubPublishStatus === 'scheduled' && pubScheduledAt ? new Date(pubScheduledAt).toISOString() : null,
          isPublicSyllabus: pubIsPublic,
          estimatedDuration: pubDuration.trim(),
          toolsAndTechnologies: pubTools
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          publicSections: pubSections,
        }),
      });
      onNotify('Public syllabus visibility & roadmap display settings saved.', 'ok');
      setPublicSettingsOpen(false);
      await loadCourses();
      onCoursesChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save public visibility settings.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handlePreviewPublicPage = async (courseId: number) => {
    try {
      const res = await apiJson<{ course: PublicCourseDetail }>(`/api/admin/courses/${courseId}/public-preview`);
      setPublicPreviewCourse(res.course);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load public course preview.', 'err');
    }
  };

  const handleReorder = async (
    entityType: 'module' | 'lesson' | 'roadmap_stage',
    ids: number[],
    index: number,
    direction: -1 | 1,
    courseId: number,
    moduleId?: number
  ) => {
    const swapIdx = index + direction;
    if (swapIdx < 0 || swapIdx >= ids.length) return;
    const nextOrder = [...ids];
    const tmp = nextOrder[index];
    nextOrder[index] = nextOrder[swapIdx];
    nextOrder[swapIdx] = tmp;
    try {
      await apiJson('/api/admin/cms/reorder', {
        method: 'POST',
        body: JSON.stringify({ entityType, courseId, moduleId, orderedIds: nextOrder }),
      });
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reorder items.', 'err');
    }
  };

  const handleLifecycleAction = async (
    entityType: CmsEntityType,
    entityId: number,
    action: 'publish' | 'unpublish' | 'schedule' | 'archive' | 'restore',
    scheduledAt?: string,
    notifyStudents?: boolean
  ) => {
    try {
      await apiJson('/api/admin/cms/lifecycle', {
        method: 'POST',
        body: JSON.stringify({
          entityType,
          entityId,
          action,
          scheduledAt,
          notifyStudents: Boolean(notifyStudents),
        }),
      });
      onNotify(`${entityType.replace('_', ' ')} ${action} completed.`, 'ok');
      await loadCourses();
      onCoursesChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update lifecycle status.', 'err');
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleModal || !scheduleDateTime) return;
    await handleLifecycleAction(
      scheduleModal.entityType,
      scheduleModal.entityId,
      'schedule',
      new Date(scheduleDateTime).toISOString()
    );
    setScheduleModal(null);
  };

  const handleToggleResultsPublished = async (assessment: AssessmentItem) => {
    const nextPublished = assessment.results_published === 0;
    try {
      await apiJson(`/api/admin/assessments/${assessment.id}/publish-results`, {
        method: 'POST',
        body: JSON.stringify({ published: nextPublished }),
      });
      onNotify(nextPublished ? 'Exam results published to students.' : 'Exam results hidden until review.', 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update exam results visibility.', 'err');
    }
  };

  const handleUploadLessonAttachment = async (lessonId: number, file: File) => {
    setUploadingAttachment(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson<{ ok: boolean; attachment: LessonAttachmentItem }>(
        `/api/admin/lessons/${lessonId}/attachments`,
        { method: 'POST', body: fd }
      );
      setLesAttachments((prev) => [...prev, res.attachment]);
      onNotify(`Attached "${res.attachment.file_name}" to lesson.`, 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to upload attachment.', 'err');
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleDeleteLessonAttachment = async (attachmentId: number) => {
    try {
      await apiJson(`/api/admin/lesson-attachments/${attachmentId}`, { method: 'DELETE' });
      setLesAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
      onNotify('Attachment removed.', 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to remove attachment.', 'err');
    }
  };

  const handleSaveEditedStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stageModal) return;
    setSaving(true);
    try {
      await apiJson(`/api/admin/roadmap-stages/${stageModal.stage.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          stageKey: editStKey,
          title: editStTitle.trim(),
          description: editStDesc.trim(),
          estimatedHours: Number(editStHours) || 6,
          topics: editStTopics.split('\n').map((s) => s.trim()).filter(Boolean),
          requiredSkills: editStSkills.split('\n').map((s) => s.trim()).filter(Boolean),
          practicalTasks: editStTasks.split('\n').map((s) => s.trim()).filter(Boolean),
          milestoneCheckpoints: editStMilestones.split('\n').map((s) => s.trim()).filter(Boolean),
          requiredLessonIds: editStRequiredLessons,
          minAssessmentScore: Number(editStMinScore) || 0,
          linkedProjectTitle: editStProjectTitle.trim() || null,
          nextActionLabel: editStNextLabel.trim() || null,
          publishStatus: editStPublishStatus,
        }),
      });
      setStageModal(null);
      onNotify('Roadmap stage updated.', 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update roadmap stage.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveModule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse || !modModal) return;
    setSaving(true);
    try {
      if (modModal.module) {
        await apiJson(`/api/admin/modules/${modModal.module.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: modTitle,
            description: modDesc,
            sortOrder: Number(modOrder) || 1,
            isPublished: modPublishStatus !== 'draft' && modPublishStatus !== 'archived',
            publishStatus: modPublishStatus,
            scheduledAt: modPublishStatus === 'scheduled' && modScheduledAt ? new Date(modScheduledAt).toISOString() : null,
          }),
        });
        onNotify('Module updated.', 'ok');
      } else {
        await apiJson(`/api/admin/courses/${selectedCourse.id}/modules`, {
          method: 'POST',
          body: JSON.stringify({
            title: modTitle,
            description: modDesc,
            sortOrder: Number(modOrder) || 1,
            publishStatus: modPublishStatus,
            scheduledAt: modPublishStatus === 'scheduled' && modScheduledAt ? new Date(modScheduledAt).toISOString() : null,
          }),
        });
        onNotify('Module created.', 'ok');
      }
      setModModal(null);
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save module.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lessonModal) return;
    setSaving(true);
    try {
      const payload = {
        title: lesTitle,
        summary: lesSummary,
        contentMarkdown: lesMarkdown,
        videoUrl: lesVideo,
        practicalExercise: lesExercise,
        codeExample: lesCode,
        codeLanguage: lesLang,
        assignmentPrompt: lesAssign,
        durationMinutes: Number(lesDuration) || 25,
        sortOrder: Number(lesOrder) || 1,
        isPublished: lesPublishStatus !== 'draft' && lesPublishStatus !== 'archived',
        publishStatus: lesPublishStatus,
        scheduledAt: lesPublishStatus === 'scheduled' && lesScheduledAt ? new Date(lesScheduledAt).toISOString() : null,
        requiresReview: lesRequiresReview,
        notifyStudents: lesNotifyStudents,
      };
      if (lessonModal.lesson) {
        await apiJson(`/api/admin/lessons/${lessonModal.lesson.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('Lesson updated.', 'ok');
      } else {
        await apiJson(`/api/admin/modules/${lessonModal.moduleId}/lessons`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('Lesson created.', 'ok');
      }
      setLessonModal(null);
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save lesson.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse || !noteModal) return;
    if (noteJsonText.trim()) {
      try {
        JSON.parse(noteJsonText);
      } catch {
        onNotify('Structured Notebook JSON is invalid JSON.', 'err');
        return;
      }
    }
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('courseId', String(selectedCourse.id));
      if (noteModuleId) fd.append('moduleId', noteModuleId);
      if (noteLessonId) fd.append('lessonId', noteLessonId);
      fd.append('title', noteTitle);
      fd.append('description', noteDesc);
      fd.append('scope', noteScope);
      fd.append('isPaid', notePaid ? '1' : '0');
      fd.append('priceInr', notePaid ? notePrice || '100' : '0');
      fd.append('isPublished', notePublishStatus !== 'draft' && notePublishStatus !== 'archived' ? '1' : '0');
      fd.append('publishStatus', notePublishStatus);
      if (notePublishStatus === 'scheduled' && noteScheduledAt) {
        fd.append('scheduledAt', new Date(noteScheduledAt).toISOString());
      }
      fd.append('contentMarkdown', noteMarkdown);
      if (noteJsonText.trim()) fd.append('notebookData', noteJsonText.trim());
      if (notePdfFile) fd.append('pdf', notePdfFile);

      if (noteModal.note) {
        await apiJson(`/api/admin/notes/${noteModal.note.id}`, { method: 'PUT', body: fd });
        onNotify('Study note updated.', 'ok');
      } else {
        await apiJson('/api/admin/notes', { method: 'POST', body: fd });
        onNotify('Study note created.', 'ok');
      }
      setNoteModal(null);
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save note.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleNotePublish = async (note: NoteItem) => {
    const nextAction = note.is_published === 0 || note.publish_status === 'draft' ? 'publish' : 'unpublish';
    await handleLifecycleAction('note', note.id, nextAction);
  };

  const handleAddRoadmapStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse || !stageTitle.trim()) return;
    try {
      await apiJson(`/api/admin/courses/${selectedCourse.id}/roadmap-stages`, {
        method: 'POST',
        body: JSON.stringify({
          stageKey,
          title: stageTitle,
          description: stageDesc,
          estimatedHours: Number(stageHours) || 6,
        }),
      });
      setStageTitle('');
      setStageDesc('');
      onNotify('Roadmap stage added.', 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add stage.', 'err');
    }
  };

  const handleAddExercise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse || !exTitle.trim()) return;
    try {
      await apiJson(`/api/admin/courses/${selectedCourse.id}/exercises`, {
        method: 'POST',
        body: JSON.stringify({
          title: exTitle,
          difficulty: exDiff,
          sandboxType: exType,
          instructionsMarkdown: exPrompt,
          challengePrompt: exPrompt,
          steps: ['Read the brief carefully', 'Build and test in the sandbox', 'Submit your solution'],
        }),
      });
      setExTitle('');
      setExPrompt('');
      onNotify('Practice exercise added.', 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add exercise.', 'err');
    }
  };

  const handleAddResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse || !resTitle.trim()) return;
    try {
      await apiJson(`/api/admin/courses/${selectedCourse.id}/resources`, {
        method: 'POST',
        body: JSON.stringify({
          title: resTitle,
          resourceType: resType,
          summary: resSummary,
          contentMarkdown: resContent,
          externalUrl: resUrl,
        }),
      });
      setResTitle('');
      setResSummary('');
      setResContent('');
      setResUrl('');
      onNotify('Resource added to Student Center.', 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add resource.', 'err');
    }
  };

  const handleAddGlossary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse || !termName.trim() || !termDef.trim()) return;
    try {
      await apiJson(`/api/admin/courses/${selectedCourse.id}/glossary`, {
        method: 'POST',
        body: JSON.stringify({
          term: termName,
          definition: termDef,
          hinglishNote: termHinglish,
        }),
      });
      setTermName('');
      setTermDef('');
      setTermHinglish('');
      onNotify('Glossary term added.', 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add term.', 'err');
    }
  };

  const handleDeleteSubItem = async (endpoint: string, label: string) => {
    try {
      await apiJson(endpoint, { method: 'DELETE' });
      onNotify(`${label} removed.`, 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `Unable to remove ${label}.`, 'err');
    }
  };

  const handleGenerateAiDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse) return;
    setAiError(null);
    setGeneratingAi(true);
    try {
      await apiJson('/api/admin/ai-drafts/generate', {
        method: 'POST',
        body: JSON.stringify({
          courseId: selectedCourse.id,
          draftKind: aiKind,
          topicPrompt: aiPrompt,
          targetLevel: aiTargetLevel,
        }),
      });
      setAiPrompt('');
      onNotify('Unpublished AI draft created for human review.', 'ok');
      await loadCourses();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate AI draft.');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleSaveEditedDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDraft) return;
    try {
      const parsed = JSON.parse(draftEditJson);
      await apiJson(`/api/admin/ai-drafts/${editingDraft.id}`, {
        method: 'PUT',
        body: JSON.stringify({ title: draftEditTitle, payload: parsed }),
      });
      setEditingDraft(null);
      onNotify('Draft changes saved.', 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid JSON or unable to save draft.', 'err');
    }
  };

  const handlePublishDraft = async (draft: AiContentDraftItem) => {
    try {
      await apiJson(`/api/admin/ai-drafts/${draft.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publishVisible: true }),
      });
      onNotify(`Draft "${draft.title}" published into ${draft.course_title || 'course'}!`, 'ok');
      await loadCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to publish draft.', 'err');
    }
  };

  return (
    <div className="space-y-6 bx-panel-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50]">
            Courses, Syllabus &amp; Content Manager
          </h1>
          <p className="text-sm text-[#747B86] mt-1">
            Add, customize, reorder, archive, or delete courses for Bright Future Computer Training Centre. Changes sync live to Firestore, public pages, and student enrollment.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateCourseModal}
          className="neu-btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-semibold shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          New Course
        </button>
      </div>

      {loading ? (
        <div className="h-64 rounded-3xl neu-card-static animate-pulse" />
      ) : courses.length === 0 ? (
        <div className="neu-card-static rounded-3xl p-10 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl neu-inset flex items-center justify-center text-[#142B50]">
            <BookOpen className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h2 className="font-display text-xl font-bold text-[#142B50]">No courses created yet</h2>
            <p className="text-sm text-[#747B86]">
              Create your first course to customize its syllabus, modules, lessons, handwritten notes, and make it available for student assignment.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={openCreateCourseModal}
              className="neu-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-2xl text-xs font-semibold"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Create First Course
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Course Selector */}
          <aside className="lg:col-span-4 neu-card-static rounded-3xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <p className="text-xs font-bold text-[#142B50]">Courses ({courses.length})</p>
              <button
                type="button"
                onClick={openCreateCourseModal}
                className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                Add
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#747B86] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                type="text"
                value={courseSearch}
                onChange={(e) => setCourseSearch(e.target.value)}
                placeholder="Search courses..."
                aria-label="Search courses"
                className="neu-input w-full pl-8 pr-3 py-2 rounded-xl text-xs"
              />
            </div>

            {filteredCourses.length === 0 ? (
              <p className="text-xs text-[#747B86] text-center py-6">No courses match &ldquo;{courseSearch}&rdquo;.</p>
            ) : (
              <div className="space-y-1.5">
                {filteredCourses.map((c) => {
                  const active = selectedCourse?.id === c.id;
                  const fullIdx = courses.findIndex((item) => item.id === c.id);
                  return (
                    <div
                      key={c.id}
                      className={`rounded-2xl p-2.5 transition-all ${
                        active ? 'bg-[#142B50] text-white shadow-sm' : 'hover:bg-[#F1F2F6] text-[#252A32]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedId(c.id)}
                        className="w-full text-left flex items-start gap-2.5"
                      >
                        <span
                          className={`mt-0.5 w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            active ? 'bg-white/15 text-[#D6AD55]' : 'bg-[#EEF1F7] text-[#142B50]'
                          }`}
                        >
                          <CourseIcon iconKey={c.icon_key || 'code'} className="w-4 h-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-xs truncate">{c.title}</span>
                            <span
                              className={`font-mono text-[10px] uppercase shrink-0 ${
                                active ? 'text-[#D6AD55]' : 'text-[#747B86]'
                              }`}
                            >
                              {c.status}
                            </span>
                          </div>
                          <p
                            className={`text-[10px] font-mono mt-0.5 truncate ${
                              active ? 'text-white/70' : 'text-[#747B86]'
                            }`}
                          >
                            {c.slug}
                            {c.estimated_duration ? ` · ${c.estimated_duration}` : ''}
                          </p>
                          <p
                            className={`text-[11px] font-mono mt-1 tabular-nums ${
                              active ? 'text-white/75' : 'text-[#747B86]'
                            }`}
                          >
                            {c.modules.length} mod · {c.notes.length} notes · {c.enrolledCount ?? 0} students
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center justify-end gap-1 mt-2 pt-1.5 border-t border-current/10">
                        <button
                          type="button"
                          disabled={Boolean(normalizedCourseSearch) || fullIdx <= 0 || reorderingCourse}
                          onClick={() => handleReorderCourse(fullIdx, -1)}
                          aria-label={`Move ${c.title} up`}
                          title="Move up"
                          className={`p-1 rounded-lg disabled:opacity-30 ${
                            active ? 'hover:bg-white/15 text-white' : 'hover:bg-white text-[#142B50]'
                          }`}
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(normalizedCourseSearch) || fullIdx < 0 || fullIdx >= courses.length - 1 || reorderingCourse}
                          onClick={() => handleReorderCourse(fullIdx, 1)}
                          aria-label={`Move ${c.title} down`}
                          title="Move down"
                          className={`p-1 rounded-lg disabled:opacity-30 ${
                            active ? 'hover:bg-white/15 text-white' : 'hover:bg-white text-[#142B50]'
                          }`}
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditCourseModal(c)}
                          aria-label={`Edit ${c.title}`}
                          title="Edit course details"
                          className={`p-1 rounded-lg ${
                            active ? 'hover:bg-white/15 text-white' : 'hover:bg-white text-[#142B50]'
                          }`}
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteCourseTarget(c)}
                          aria-label={`Delete ${c.title}`}
                          title="Delete course"
                          className={`p-1 rounded-lg ${
                            active ? 'hover:bg-red-500/30 text-red-200' : 'hover:bg-red-50 text-red-600'
                          }`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Selected Course Editor */}
          {selectedCourse && (
            <div className="lg:col-span-8 space-y-6">
              <div className="neu-card-static rounded-3xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-[#142B50] text-[#D6AD55] flex items-center justify-center shrink-0">
                      <CourseIcon iconKey={selectedCourse.icon_key || 'code'} className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs font-mono text-[#747B86]">
                        Slug: {selectedCourse.slug} · Status: {selectedCourse.status}
                        {selectedCourse.estimated_duration ? ` · ${selectedCourse.estimated_duration}` : ''}
                        {` · ${selectedCourse.enrolledCount ?? 0} enrolled`}
                      </p>
                      <h2 className="font-display text-xl font-bold text-[#142B50] mt-1">{selectedCourse.title}</h2>
                      <p className="text-xs text-[#747B86] mt-1">{selectedCourse.short_description || 'No short description added yet.'}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditCourseModal(selectedCourse)}
                      className="neu-btn-primary inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-xs font-semibold"
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      Edit Course
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePreviewPublicPage(selectedCourse.id)}
                      className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      Preview Public
                    </button>
                    <button
                      type="button"
                      onClick={() => openPublicSettingsModal(selectedCourse)}
                      className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs"
                    >
                      Public Access ({selectedCourse.is_public_syllabus === 0 ? 'Private' : 'Public'})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setHistoryModal({
                          entityType: 'course',
                          entityId: selectedCourse.id,
                          title: selectedCourse.title,
                        })
                      }
                      className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs"
                    >
                      <History className="w-3.5 h-3.5" aria-hidden="true" />
                      History
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMetaIntro(selectedCourse.intro_markdown || '');
                        setMetaSyllabus(selectedCourse.syllabus_summary || '');
                        setMetaPrereqs((selectedCourse.prerequisites || []).join('\n'));
                        setMetaObjectives((selectedCourse.learning_objectives || []).join('\n'));
                        setCourseMetaOpen(true);
                      }}
                      className="neu-btn-secondary px-3.5 py-1.5 rounded-xl text-xs"
                    >
                      Edit Syllabus Info
                    </button>
                    {selectedCourse.status !== 'active' && (
                      <button
                        type="button"
                        onClick={() => handleToggleCourseStatus(selectedCourse, 'active')}
                        className="neu-btn-primary px-3.5 py-1.5 rounded-xl text-xs font-semibold"
                      >
                        Publish
                      </button>
                    )}
                    {selectedCourse.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => handleToggleCourseStatus(selectedCourse, 'archived')}
                        className="neu-btn-secondary px-3.5 py-1.5 rounded-xl text-xs"
                      >
                        Archive
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeleteCourseTarget(selectedCourse)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </div>

                {/* CMS Sub-Tabs */}
                <div className="neu-inset p-1.5 rounded-2xl flex flex-wrap gap-1.5" role="tablist" aria-label="Course CMS Sections">
                  {(
                    [
                      { id: 'modules', label: 'Modules & Lessons', icon: BookOpen },
                      { id: 'notes', label: `Handwritten Notes (${selectedCourse.notes.length})`, icon: BookMarked },
                      { id: 'ecosystem', label: 'Roadmap, Exams & Labs', icon: Compass },
                      { id: 'ai_studio', label: `Curriculum Drafts (${courseDrafts.filter((d) => d.status === 'draft').length})`, icon: Sparkles },
                    ] as Array<{ id: CmsSubTab; label: string; icon: React.ComponentType<{ className?: string }> }>
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = cmsTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setCmsTab(t.id)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs transition-all ${
                          active ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* SUBTAB 1: MODULES & LESSONS */}
              {cmsTab === 'modules' && (
                <div className="neu-card-static rounded-3xl p-6 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <h3 className="font-display text-base font-bold text-[#142B50]">Modules &amp; Lessons</h3>
                    <button
                      type="button"
                      onClick={() => {
                        setModTitle('');
                        setModDesc('');
                        setModOrder(String(selectedCourse.modules.length + 1));
                        setModPublished(true);
                        setModPublishStatus('published');
                        setModScheduledAt('');
                        setModModal({});
                      }}
                      className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Add Module
                    </button>
                  </div>

                  {selectedCourse.modules.map((mod, mIdx) => {
                    const modStatus = mod.publish_status || (mod.is_published === 0 ? 'draft' : 'published');
                    const modIds = selectedCourse.modules.map((m) => m.id);
                    const lessonIds = mod.lessons.map((l) => l.id);
                    return (
                      <div key={mod.id} className="neu-inset rounded-2xl p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-bold text-[#142B50]">{mod.title}</p>
                              <span className="px-2 py-0.5 rounded-full bg-white border border-[#DDE1EA] font-mono text-[10px] uppercase text-[#142B50]">
                                {modStatus}
                              </span>
                            </div>
                            <p className="text-xs text-[#747B86] mt-0.5">{mod.description}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={mIdx === 0}
                              onClick={() => handleReorder('module', modIds, mIdx, -1, selectedCourse.id)}
                              aria-label={`Move ${mod.title} up`}
                              className="neu-btn-secondary p-1.5 rounded-lg disabled:opacity-35"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={mIdx === selectedCourse.modules.length - 1}
                              onClick={() => handleReorder('module', modIds, mIdx, 1, selectedCourse.id)}
                              aria-label={`Move ${mod.title} down`}
                              className="neu-btn-secondary p-1.5 rounded-lg disabled:opacity-35"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setHistoryModal({ entityType: 'module', entityId: mod.id, title: mod.title })
                              }
                              aria-label={`History for ${mod.title}`}
                              className="neu-btn-secondary p-1.5 rounded-lg"
                            >
                              <History className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setModTitle(mod.title);
                                setModDesc(mod.description);
                                setModOrder(String(mod.sort_order));
                                setModPublished(mod.is_published === 1);
                                setModPublishStatus(modStatus);
                                setModScheduledAt(mod.scheduled_at ? mod.scheduled_at.slice(0, 16) : '');
                                setModModal({ module: mod });
                              }}
                              className="neu-btn-secondary px-2.5 py-1 rounded-lg text-[11px]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setLesTitle('');
                                setLesSummary('');
                                setLesMarkdown('');
                                setLesVideo('');
                                setLesExercise('');
                                setLesCode('');
                                setLesLang('typescript');
                                setLesAssign('');
                                setLesDuration('25');
                                setLesOrder(String(mod.lessons.length + 1));
                                setLesPublished(true);
                                setLesPublishStatus('published');
                                setLesScheduledAt('');
                                setLesRequiresReview(false);
                                setLesNotifyStudents(true);
                                setLesAttachments([]);
                                setLessonModal({ moduleId: mod.id });
                              }}
                              className="neu-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                            >
                              + Lesson
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {mod.lessons.map((l, lIdx) => {
                            const lStatus = l.publish_status || (l.is_published === 0 ? 'draft' : 'published');
                            return (
                              <div
                                key={l.id}
                                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white border border-[#DDE1EA] text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <span className="text-[#142B50] font-semibold">{l.title}</span>
                                  <span className="ml-2 font-mono text-[11px] text-[#747B86]">
                                    #{l.sort_order} · {lStatus.toUpperCase()}
                                    {l.version ? ` · v${l.version}` : ''}
                                    {l.attachments && l.attachments.length > 0 ? ` · ${l.attachments.length} file(s)` : ''}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={lIdx === 0}
                                    onClick={() => handleReorder('lesson', lessonIds, lIdx, -1, selectedCourse.id, mod.id)}
                                    aria-label={`Move ${l.title} up`}
                                    className="neu-btn-secondary p-1 rounded-lg disabled:opacity-35"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={lIdx === mod.lessons.length - 1}
                                    onClick={() => handleReorder('lesson', lessonIds, lIdx, 1, selectedCourse.id, mod.id)}
                                    aria-label={`Move ${l.title} down`}
                                    className="neu-btn-secondary p-1 rounded-lg disabled:opacity-35"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleLifecycleAction(
                                        'lesson',
                                        l.id,
                                        lStatus === 'published' ? 'unpublish' : 'publish',
                                        undefined,
                                        lStatus !== 'published'
                                      )
                                    }
                                    className="neu-btn-secondary px-2 py-1 rounded-lg text-[11px]"
                                  >
                                    {lStatus === 'published' ? 'Unpublish' : 'Publish'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setScheduleDateTime(l.scheduled_at ? l.scheduled_at.slice(0, 16) : '');
                                      setScheduleModal({ entityType: 'lesson', entityId: l.id, title: l.title });
                                    }}
                                    aria-label={`Schedule ${l.title}`}
                                    className="neu-btn-secondary p-1 rounded-lg"
                                  >
                                    <CalendarClock className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleLifecycleAction(
                                        'lesson',
                                        l.id,
                                        lStatus === 'archived' ? 'restore' : 'archive'
                                      )
                                    }
                                    aria-label={lStatus === 'archived' ? `Restore ${l.title}` : `Archive ${l.title}`}
                                    className="neu-btn-secondary p-1 rounded-lg"
                                  >
                                    {lStatus === 'archived' ? <RotateCcw className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setHistoryModal({ entityType: 'lesson', entityId: l.id, title: l.title })}
                                    aria-label={`Version history for ${l.title}`}
                                    className="neu-btn-secondary p-1 rounded-lg"
                                  >
                                    <History className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLesTitle(l.title);
                                      setLesSummary(l.summary);
                                      setLesMarkdown(l.content_markdown);
                                      setLesVideo(l.video_url || '');
                                      setLesExercise(l.practical_exercise || '');
                                      setLesCode(l.code_example || '');
                                      setLesLang(l.code_language || 'typescript');
                                      setLesAssign(l.assignment_prompt || '');
                                      setLesDuration(String(l.duration_minutes || 25));
                                      setLesOrder(String(l.sort_order));
                                      setLesPublished(l.is_published === 1);
                                      setLesPublishStatus(lStatus);
                                      setLesScheduledAt(l.scheduled_at ? l.scheduled_at.slice(0, 16) : '');
                                      setLesRequiresReview(Boolean(l.requires_review));
                                      setLesNotifyStudents(false);
                                      setLesAttachments(l.attachments || []);
                                      setLessonModal({ moduleId: mod.id, lesson: l });
                                    }}
                                    className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg shrink-0"
                                  >
                                    <Edit3 className="w-3 h-3" aria-hidden="true" />
                                    Edit
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* SUBTAB 2: HANDWRITTEN NOTES & STUDENT PREVIEW */}
              {cmsTab === 'notes' && (
                <div className="neu-card-static rounded-3xl p-6 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <h3 className="font-display text-base font-bold text-[#142B50]">Handwritten Notebooks &amp; PDFs</h3>
                    <button
                      type="button"
                      onClick={() => {
                        setNoteTitle('');
                        setNoteDesc('');
                        setNoteScope('module');
                        setNoteModuleId(selectedCourse.modules[0] ? String(selectedCourse.modules[0].id) : '');
                        setNoteLessonId('');
                        setNotePaid(false);
                        setNotePrice('100');
                        setNoteMarkdown('');
                        setNoteJsonText('');
                        setNotePublished(true);
                        setNotePublishStatus('published');
                        setNoteScheduledAt('');
                        setNotePdfFile(null);
                        setNoteModal({});
                      }}
                      className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Add Note / PDF
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {selectedCourse.notes.map((n) => {
                      const nStatus = n.publish_status || (n.is_published === 0 ? 'draft' : 'published');
                      return (
                        <div
                          key={n.id}
                          className="neu-inset flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 rounded-2xl text-xs"
                        >
                          <div className="min-w-0">
                            <p className="text-[#142B50] font-bold flex items-center gap-2">
                              <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">{n.title}</span>
                            </p>
                            <p className="text-[#747B86] mt-0.5 font-mono">
                              {n.scope} · {n.is_paid === 1 ? `Paid (₹${n.price_inr})` : 'Free'} · v{n.version} ·{' '}
                              {nStatus.toUpperCase()}
                              {n.notebook_data ? ` · ${n.notebook_data.pages?.length || 1} pages` : ''}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewingNote({ ...n, course_title: selectedCourse.title })}
                              className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl"
                            >
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => setHistoryModal({ entityType: 'note', entityId: n.id, title: n.title })}
                              className="neu-btn-secondary p-1.5 rounded-xl"
                              aria-label={`Version history for ${n.title}`}
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setScheduleDateTime(n.scheduled_at ? n.scheduled_at.slice(0, 16) : '');
                                setScheduleModal({ entityType: 'note', entityId: n.id, title: n.title });
                              }}
                              className="neu-btn-secondary p-1.5 rounded-xl"
                              aria-label={`Schedule ${n.title}`}
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleNotePublish(n)}
                              className="neu-btn-secondary px-2.5 py-1.5 rounded-xl"
                            >
                              {n.is_published === 0 || nStatus === 'draft' ? 'Publish' : 'Unpublish'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setNoteTitle(n.title);
                                setNoteDesc(n.description);
                                setNoteScope(n.scope);
                                setNoteModuleId(n.module_id ? String(n.module_id) : '');
                                setNoteLessonId(n.lesson_id ? String(n.lesson_id) : '');
                                setNotePaid(n.is_paid === 1);
                                setNotePrice(String(n.price_inr || 100));
                                setNoteMarkdown(n.content_markdown);
                                setNoteJsonText(n.notebook_data ? JSON.stringify(n.notebook_data, null, 2) : '');
                                setNotePublished(n.is_published !== 0);
                                setNotePublishStatus(nStatus);
                                setNoteScheduledAt(n.scheduled_at ? n.scheduled_at.slice(0, 16) : '');
                                setNotePdfFile(null);
                                setNoteModal({ note: n });
                              }}
                              className="neu-btn-primary px-3 py-1.5 rounded-xl font-semibold"
                            >
                              Edit / PDF
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SUBTAB 3: ROADMAP, PRACTICE LABS, ASSESSMENTS, BRIEFS, RESOURCES & GLOSSARY */}
              {cmsTab === 'ecosystem' && (
                <div className="space-y-6">
                  {/* Roadmap Stages */}
                  <div className="neu-card-static rounded-3xl p-6 space-y-4">
                    <h3 className="font-display text-base font-bold text-[#142B50]">
                      Interactive Roadmap Stages ({selectedCourse.roadmapStages?.length || 0})
                    </h3>
                    <div className="space-y-2">
                      {(selectedCourse.roadmapStages || []).map((st, sIdx) => {
                        const stageIds = (selectedCourse.roadmapStages || []).map((s) => s.id);
                        const stStatus = st.publish_status || (st.is_published === 0 ? 'draft' : 'published');
                        return (
                          <div
                            key={st.id}
                            className="neu-inset rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#142B50] text-white font-bold mr-2">
                                {st.stage_key}
                              </span>
                              <span className="font-semibold text-[#142B50]">{st.title}</span>
                              <span className="text-[#747B86] ml-2">
                                ~{st.estimated_hours}h · {stStatus.toUpperCase()}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={sIdx === 0}
                                onClick={() => handleReorder('roadmap_stage', stageIds, sIdx, -1, selectedCourse.id)}
                                className="neu-btn-secondary p-1 rounded-lg disabled:opacity-35"
                                aria-label={`Move stage ${st.title} up`}
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={sIdx === stageIds.length - 1}
                                onClick={() => handleReorder('roadmap_stage', stageIds, sIdx, 1, selectedCourse.id)}
                                className="neu-btn-secondary p-1 rounded-lg disabled:opacity-35"
                                aria-label={`Move stage ${st.title} down`}
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setHistoryModal({ entityType: 'roadmap_stage', entityId: st.id, title: st.title })
                                }
                                className="neu-btn-secondary p-1 rounded-lg"
                                aria-label={`Version history for ${st.title}`}
                              >
                                <History className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditStKey(st.stage_key);
                                  setEditStTitle(st.title);
                                  setEditStDesc(st.description || '');
                                  setEditStHours(String(st.estimated_hours || 6));
                                  setEditStTopics((st.topics || []).join('\n'));
                                  setEditStSkills((st.required_skills || []).join('\n'));
                                  setEditStTasks((st.practical_tasks || []).join('\n'));
                                  setEditStMilestones((st.milestone_checkpoints || []).join('\n'));
                                  setEditStRequiredLessons(st.required_lesson_ids || []);
                                  setEditStMinScore(String(st.min_assessment_score || 0));
                                  setEditStProjectTitle(st.linked_project_title || '');
                                  setEditStNextLabel(st.next_action_label || '');
                                  setEditStPublishStatus(stStatus);
                                  setStageModal({ stage: st });
                                }}
                                className="neu-btn-secondary px-2 py-1 rounded-lg text-[11px]"
                              >
                                Edit Stage
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSubItem(`/api/admin/roadmap-stages/${st.id}`, 'Roadmap stage')}
                                aria-label={`Delete stage ${st.title}`}
                                className="text-red-600 hover:text-red-700 hover:bg-red-50 rounded-lg p-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <form onSubmit={handleAddRoadmapStage} className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2 border-t border-[#DDE1EA]">
                      <select
                        value={stageKey}
                        onChange={(e) => setStageKey(e.target.value as RoadmapStageItem['stage_key'])}
                        aria-label="Roadmap stage key"
                        className="neu-input sm:col-span-3 px-3 py-2 rounded-xl text-xs"
                      >
                        {(['BEGINNER', 'FOUNDATION', 'INTERMEDIATE', 'ADVANCED', 'PROFESSIONAL', 'PROJECTS', 'CAREER_READY'] as const).map((k) => (
                          <option key={k} value={k}>{k}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        required
                        value={stageTitle}
                        onChange={(e) => setStageTitle(e.target.value)}
                        placeholder="New stage title..."
                        className="neu-input sm:col-span-5 px-3 py-2 rounded-xl text-xs"
                      />
                      <input
                        type="number"
                        min={1}
                        value={stageHours}
                        onChange={(e) => setStageHours(e.target.value)}
                        placeholder="Hours"
                        className="neu-input sm:col-span-2 px-3 py-2 rounded-xl text-xs font-mono"
                      />
                      <button type="submit" className="neu-btn-primary sm:col-span-2 px-3 py-2 rounded-xl text-xs font-semibold">
                        Add Stage
                      </button>
                    </form>
                  </div>

                  {/* Practice Labs */}
                  <div className="neu-card-static rounded-3xl p-6 space-y-4">
                    <h3 className="font-display text-base font-bold text-[#142B50] flex items-center gap-2">
                      <FlaskConical className="w-4 h-4" aria-hidden="true" />
                      Practice Labs ({selectedCourse.exercises?.length || 0})
                    </h3>
                    <div className="space-y-2">
                      {(selectedCourse.exercises || []).map((ex) => (
                        <div key={ex.id} className="neu-inset rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div>
                            <span className="font-semibold text-[#142B50]">{ex.title}</span>
                            <span className="ml-2 font-mono text-[11px] text-[#747B86]">
                              {ex.difficulty} · {ex.sandbox_type.toUpperCase()}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteSubItem(`/api/admin/exercises/${ex.id}`, 'Exercise')}
                            aria-label={`Delete exercise ${ex.title}`}
                            className="text-red-600 hover:text-red-700 hover:bg-red-50 rounded-lg p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <form onSubmit={handleAddExercise} className="space-y-2 pt-2 border-t border-[#DDE1EA]">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          type="text"
                          required
                          value={exTitle}
                          onChange={(e) => setExTitle(e.target.value)}
                          placeholder="Practice lab title..."
                          className="neu-input sm:col-span-6 px-3 py-2 rounded-xl text-xs"
                        />
                        <select
                          value={exDiff}
                          onChange={(e) => setExDiff(e.target.value as 'Beginner' | 'Intermediate' | 'Advanced')}
                          className="neu-input sm:col-span-3 px-3 py-2 rounded-xl text-xs"
                        >
                          <option value="Beginner">Beginner</option>
                          <option value="Intermediate">Intermediate</option>
                          <option value="Advanced">Advanced</option>
                        </select>
                        <select
                          value={exType}
                          onChange={(e) => setExType(e.target.value as 'web' | 'javascript' | 'checklist')}
                          className="neu-input sm:col-span-3 px-3 py-2 rounded-xl text-xs"
                        >
                          <option value="javascript">JavaScript Sandbox</option>
                          <option value="web">Web HTML/CSS/JS</option>
                          <option value="checklist">Guided Checklist</option>
                        </select>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={exPrompt}
                          onChange={(e) => setExPrompt(e.target.value)}
                          placeholder="Challenge prompt & expected outcome..."
                          className="neu-input flex-1 px-3 py-2 rounded-xl text-xs"
                        />
                        <button type="submit" className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold shrink-0">
                          Add Lab
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Assessments & Project Briefs Summary */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="neu-card-static rounded-3xl p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-[#142B50]">
                          Quizzes &amp; Exams ({selectedCourse.assessments?.length || 0})
                        </h3>
                        <button
                          type="button"
                          onClick={() => setExamModal({ courseId: selectedCourse.id })}
                          className="neu-btn-primary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                        >
                          <Plus className="w-3 h-3" aria-hidden="true" />
                          Create Exam
                        </button>
                      </div>
                      <div className="space-y-2">
                        {(selectedCourse.assessments || []).map((a) => {
                          const aStatus = a.publish_status || (a.is_published === 0 ? 'draft' : 'published');
                          return (
                            <div key={a.id} className="neu-inset rounded-xl px-3 py-2.5 space-y-1.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-semibold text-[#142B50]">
                                  {a.title} ({Array.isArray(a.questions) ? a.questions.length : 0} Qs)
                                </span>
                                <span className="font-mono text-[10px] text-[#747B86] uppercase shrink-0">
                                  {aStatus}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className="font-mono text-[#747B86]">
                                  {a.duration_minutes || 0}m · Pass {a.passing_score}%
                                  {a.results_published === 0 ? ' · Results Hidden' : ''}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleResultsPublished(a)}
                                    className="neu-btn-secondary px-2 py-0.5 rounded-lg text-[10px]"
                                  >
                                    {a.results_published === 0 ? 'Publish Results' : 'Hide Results'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setHistoryModal({ entityType: 'assessment', entityId: a.id, title: a.title })
                                    }
                                    aria-label={`History for ${a.title}`}
                                    className="neu-btn-secondary p-1 rounded-lg"
                                  >
                                    <History className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setExamModal({ courseId: selectedCourse.id, assessment: a })}
                                    className="neu-btn-secondary px-2 py-0.5 rounded-lg text-[10px]"
                                  >
                                    Edit Exam
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSubItem(`/api/admin/assessments/${a.id}`, 'Assessment')}
                                    aria-label={`Delete assessment ${a.title}`}
                                    className="text-red-600 hover:text-red-700 hover:bg-red-50 rounded p-1 shrink-0"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="neu-card-static rounded-3xl p-5 space-y-3">
                      <h3 className="font-display text-sm font-bold text-[#142B50]">
                        Project Briefs ({selectedCourse.projectBriefs?.length || 0})
                      </h3>
                      <div className="space-y-1.5">
                        {(selectedCourse.projectBriefs || []).map((pb) => (
                          <div key={pb.id} className="neu-inset rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs">
                            <span className="truncate text-[#142B50] font-medium">
                              {pb.title} · <span className="text-[#747B86] font-normal">{pb.level}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteSubItem(`/api/admin/project-briefs/${pb.id}`, 'Project brief')}
                              aria-label={`Delete brief ${pb.title}`}
                              className="text-red-600 hover:text-red-700 hover:bg-red-50 rounded p-1 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Resources & Glossary */}
                  <div className="neu-card-static rounded-3xl p-6 space-y-4">
                    <h3 className="font-display text-base font-bold text-[#142B50]">
                      Course Resources ({selectedCourse.resources?.length || 0}) &amp; Glossary ({selectedCourse.glossary?.length || 0})
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <form onSubmit={handleAddResource} className="neu-inset rounded-2xl p-4 space-y-2.5">
                        <p className="text-xs font-bold text-[#142B50]">Add Resource / Cheat Sheet</p>
                        <input
                          type="text"
                          required
                          value={resTitle}
                          onChange={(e) => setResTitle(e.target.value)}
                          placeholder="Resource title..."
                          className="neu-input w-full px-3 py-1.5 rounded-xl text-xs"
                        />
                        <select
                          value={resType}
                          onChange={(e) => setResType(e.target.value as CourseResourceItem['resource_type'])}
                          className="neu-input w-full px-3 py-1.5 rounded-xl text-xs"
                        >
                          <option value="cheat_sheet">Cheat Sheet</option>
                          <option value="formula_sheet">Formula Sheet</option>
                          <option value="revision_guide">Revision Guide</option>
                          <option value="syntax_reference">Syntax Reference</option>
                          <option value="official_doc">Official Doc Link</option>
                        </select>
                        <input
                          type="text"
                          value={resSummary}
                          onChange={(e) => setResSummary(e.target.value)}
                          placeholder="Short summary..."
                          className="neu-input w-full px-3 py-1.5 rounded-xl text-xs"
                        />
                        <input
                          type="url"
                          value={resUrl}
                          onChange={(e) => setResUrl(e.target.value)}
                          placeholder="Official URL (optional)..."
                          className="neu-input w-full px-3 py-1.5 rounded-xl text-xs"
                        />
                        <textarea
                          rows={2}
                          value={resContent}
                          onChange={(e) => setResContent(e.target.value)}
                          placeholder="Markdown content (optional)..."
                          className="neu-input w-full px-3 py-1.5 rounded-xl text-xs font-mono"
                        />
                        <button type="submit" className="neu-btn-primary px-3.5 py-1.5 rounded-xl text-xs font-semibold">
                          Add Resource
                        </button>
                      </form>

                      <form onSubmit={handleAddGlossary} className="neu-inset rounded-2xl p-4 space-y-2.5">
                        <p className="text-xs font-bold text-[#142B50]">Add Glossary Term</p>
                        <input
                          type="text"
                          required
                          value={termName}
                          onChange={(e) => setTermName(e.target.value)}
                          placeholder="Technical term (e.g. Recursion)..."
                          className="neu-input w-full px-3 py-1.5 rounded-xl text-xs"
                        />
                        <textarea
                          rows={2}
                          required
                          value={termDef}
                          onChange={(e) => setTermDef(e.target.value)}
                          placeholder="Clear beginner-friendly definition..."
                          className="neu-input w-full px-3 py-1.5 rounded-xl text-xs"
                        />
                        <input
                          type="text"
                          value={termHinglish}
                          onChange={(e) => setTermHinglish(e.target.value)}
                          placeholder="Hinglish memory hook (optional)..."
                          className="neu-input w-full px-3 py-1.5 rounded-xl text-xs"
                        />
                        <button type="submit" className="neu-btn-primary px-3.5 py-1.5 rounded-xl text-xs font-semibold">
                          Add Term
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              )}

              {/* SUBTAB 4: CURRICULUM DRAFT GENERATOR */}
              {cmsTab === 'ai_studio' && (
                <div className="space-y-6">
                  <div className="neu-card-static rounded-3xl p-6 space-y-4">
                    <div>
                      <p className="text-[11px] font-mono tracking-[0.16em] text-[#747B86]">INSTRUCTOR ASSISTANT</p>
                      <h3 className="font-display text-lg font-bold text-[#142B50] mt-0.5">
                        Curriculum Draft Builder ({selectedCourse.title})
                      </h3>
                      <p className="text-xs text-[#747B86] mt-1">
                        Generate structured drafts for human review. Drafts remain strictly unpublished until an admin inspects and publishes them.
                      </p>
                    </div>

                    {aiError && (
                      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                        {aiError}
                      </div>
                    )}

                    <form onSubmit={handleGenerateAiDraft} className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="ai-kind" className="block text-xs font-medium text-[#142B50] mb-1">
                            Draft Type
                          </label>
                          <select
                            id="ai-kind"
                            value={aiKind}
                            onChange={(e) => setAiKind(e.target.value as 'lesson' | 'notebook' | 'assessment' | 'project_brief')}
                            className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                          >
                            <option value="notebook">Handwritten Notebook Chapter</option>
                            <option value="lesson">Interactive Lesson</option>
                            <option value="assessment">Quiz / Module Assessment</option>
                            <option value="project_brief">Guided Project Brief</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="ai-level" className="block text-xs font-medium text-[#142B50] mb-1">
                            Target Level
                          </label>
                          <input
                            id="ai-level"
                            type="text"
                            value={aiTargetLevel}
                            onChange={(e) => setAiTargetLevel(e.target.value)}
                            className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                          />
                        </div>
                      </div>
                      <div>
                        <label htmlFor="ai-topic" className="block text-xs font-medium text-[#142B50] mb-1">
                          Topic &amp; Learning Objective Prompt
                        </label>
                        <textarea
                          id="ai-topic"
                          rows={3}
                          required
                          minLength={4}
                          value={aiPrompt}
                          onChange={(e) => setAiPrompt(e.target.value)}
                          placeholder="e.g. Explain JavaScript Closures and Event Loop with real-world restaurant analogy, Hinglish intuition notes, and common mistakes..."
                          className="neu-input w-full px-3.5 py-2.5 rounded-xl text-xs"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={generatingAi}
                          className="neu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                        >
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                          {generatingAi ? 'Generating Draft...' : 'Generate Unpublished Draft'}
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Drafts Review Queue */}
                  <div className="neu-card-static rounded-3xl p-6 space-y-4">
                    <h3 className="font-display text-base font-bold text-[#142B50]">
                      Saved Drafts for {selectedCourse.title} ({courseDrafts.length})
                    </h3>
                    {courseDrafts.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No curriculum drafts created for this course yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {courseDrafts.map((d) => (
                          <div key={d.id} className="neu-inset rounded-2xl p-4 space-y-3 text-xs">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <p className="font-mono text-[10px] uppercase tracking-wider text-[#747B86]">
                                  {d.draft_kind.replace('_', ' ')} · {d.status} · {formatDateShort(d.created_at)}
                                </p>
                                <p className="text-sm font-bold text-[#142B50] mt-0.5">{d.title}</p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {d.draft_kind === 'notebook' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewingNote({
                                        id: -d.id,
                                        course_id: d.course_id,
                                        course_title: selectedCourse.title,
                                        module_id: null,
                                        lesson_id: null,
                                        title: d.title,
                                        description: 'Draft Preview',
                                        scope: 'module',
                                        is_paid: 0,
                                        price_inr: 0,
                                        content_markdown: '',
                                        notebook_data: d.payload as unknown as NotebookChapterData,
                                        version: 1,
                                        updated_at: d.created_at,
                                      })
                                    }
                                    className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-xl"
                                  >
                                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                    Preview Notebook
                                  </button>
                                )}
                                {d.status === 'draft' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingDraft(d);
                                        setDraftEditTitle(d.title);
                                        setDraftEditJson(JSON.stringify(d.payload, null, 2));
                                      }}
                                      className="neu-btn-secondary px-3 py-1.5 rounded-xl"
                                    >
                                      Inspect / Edit JSON
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handlePublishDraft(d)}
                                      className="neu-btn-primary px-3.5 py-1.5 rounded-xl font-semibold"
                                    >
                                      Publish to Course
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteSubItem(`/api/admin/ai-drafts/${d.id}`, 'Draft')}
                                      className="px-3 py-1.5 rounded-xl border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 font-semibold"
                                    >
                                      Discard
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Student Read-Only Handwritten Notebook Preview */}
      {previewingNote && (
        <HandwrittenNotebookViewer
          note={previewingNote}
          readOnlyPreview
          onClose={() => setPreviewingNote(null)}
        />
      )}

      {/* Course Overview / Syllabus Metadata Modal */}
      {courseMetaOpen && selectedCourse && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto">
            <form onSubmit={handleSaveCourseMeta} className="liquid-glass-floating bx-modal-enter w-full max-w-xl rounded-3xl p-6 my-auto space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#142B50]">Edit Course Syllabus &amp; Objectives</h3>
                <button type="button" onClick={() => setCourseMetaOpen(false)} aria-label="Close syllabus modal" className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Course Introduction</label>
                <textarea rows={3} value={metaIntro} onChange={(e) => setMetaIntro(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Complete Syllabus Path Summary</label>
                <textarea rows={2} value={metaSyllabus} onChange={(e) => setMetaSyllabus(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Prerequisites (one per line)</label>
                <textarea rows={3} value={metaPrereqs} onChange={(e) => setMetaPrereqs(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Learning Objectives (one per line)</label>
                <textarea rows={3} value={metaObjectives} onChange={(e) => setMetaObjectives(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCourseMetaOpen(false)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Save Overview</button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* AI Draft JSON Editor Modal */}
      {editingDraft && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto">
            <form onSubmit={handleSaveEditedDraft} className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl p-6 my-auto space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#142B50]">Review &amp; Edit Curriculum Draft</h3>
                <button type="button" onClick={() => setEditingDraft(null)} aria-label="Close draft modal" className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Draft Title</label>
                <input type="text" required value={draftEditTitle} onChange={(e) => setDraftEditTitle(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Structured JSON Payload</label>
                <textarea rows={14} value={draftEditJson} onChange={(e) => setDraftEditJson(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono" />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditingDraft(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Save Draft</button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Module Modal */}
      {modModal && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleSaveModule} className="liquid-glass-floating bx-modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#142B50]">
                  {modModal.module ? 'Edit Module' : 'New Module'}
                </h3>
                <button type="button" onClick={() => setModModal(null)} aria-label="Close module modal" className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Module Title</label>
                <input type="text" required value={modTitle} onChange={(e) => setModTitle(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Description</label>
                <textarea rows={2} value={modDesc} onChange={(e) => setModDesc(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Order</label>
                  <input type="number" min={1} value={modOrder} onChange={(e) => setModOrder(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Publish Status</label>
                  <select
                    value={modPublishStatus}
                    onChange={(e) => {
                      const val = e.target.value as PublishStatus;
                      setModPublishStatus(val);
                      setModPublished(val === 'published' || val === 'scheduled');
                    }}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                {modPublishStatus === 'scheduled' && (
                  <div>
                    <label className="block text-xs font-medium text-[#142B50] mb-1">Publish At</label>
                    <input
                      type="datetime-local"
                      value={modScheduledAt}
                      onChange={(e) => setModScheduledAt(e.target.value)}
                      className="neu-input w-full px-2.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModModal(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Save</button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Lesson Modal */}
      {lessonModal && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto">
            <form onSubmit={handleSaveLesson} className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl p-6 my-auto space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#142B50]">
                  {lessonModal.lesson ? 'Edit Lesson & Attachments' : 'Add Lesson'}
                </h3>
                <button type="button" onClick={() => setLessonModal(null)} aria-label="Close lesson modal" className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Lesson Title</label>
                  <input type="text" required value={lesTitle} onChange={(e) => setLesTitle(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Duration (min)</label>
                  <input type="number" min={1} value={lesDuration} onChange={(e) => setLesDuration(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Summary</label>
                <input type="text" value={lesSummary} onChange={(e) => setLesSummary(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Lesson Content (Markdown)</label>
                <textarea rows={4} value={lesMarkdown} onChange={(e) => setLesMarkdown(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Video URL (optional)</label>
                  <input type="url" value={lesVideo} onChange={(e) => setLesVideo(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Code Language</label>
                  <input type="text" value={lesLang} onChange={(e) => setLesLang(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-xs" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Source Code Example</label>
                <textarea rows={3} value={lesCode} onChange={(e) => setLesCode(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Practical Exercise</label>
                  <input type="text" value={lesExercise} onChange={(e) => setLesExercise(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Assignment Prompt</label>
                  <input type="text" value={lesAssign} onChange={(e) => setLesAssign(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-xs" />
                </div>
              </div>

              {lessonModal.lesson && (
                <div className="neu-inset rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#142B50] flex items-center gap-1.5">
                      <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                      Lesson Attachments ({lesAttachments.length})
                    </span>
                    <label className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] cursor-pointer">
                      <Upload className="w-3 h-3" aria-hidden="true" />
                      {uploadingAttachment ? 'Uploading...' : 'Attach PDF / Image / ZIP'}
                      <input
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.webp,.mp4,.webm,.zip"
                        disabled={uploadingAttachment}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file && lessonModal.lesson) {
                            handleUploadLessonAttachment(lessonModal.lesson.id, file);
                          }
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  {lesAttachments.length > 0 && (
                    <div className="space-y-1.5">
                      {lesAttachments.map((att) => (
                        <div key={att.id} className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-white border border-[#DDE1EA] text-[11px]">
                          <span className="text-[#252A32] truncate">
                            {att.file_name} · {formatBytes(att.file_size)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteLessonAttachment(att.id)}
                            className="text-red-600 hover:text-red-700 p-1"
                            aria-label={`Remove attachment ${att.file_name}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Publish Status</label>
                  <select
                    value={lesPublishStatus}
                    onChange={(e) => {
                      const val = e.target.value as PublishStatus;
                      setLesPublishStatus(val);
                      setLesPublished(val === 'published' || val === 'scheduled');
                    }}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                {lesPublishStatus === 'scheduled' ? (
                  <div>
                    <label className="block text-xs font-medium text-[#142B50] mb-1">Publish At</label>
                    <input
                      type="datetime-local"
                      value={lesScheduledAt}
                      onChange={(e) => setLesScheduledAt(e.target.value)}
                      className="neu-input w-full px-2.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-[#142B50] mb-1">Sort Order</label>
                    <input type="number" min={1} value={lesOrder} onChange={(e) => setLesOrder(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                  </div>
                )}
                <div className="space-y-1.5 text-xs">
                  <label className="flex items-center gap-2 text-[#252A32]">
                    <input type="checkbox" checked={lesRequiresReview} onChange={(e) => setLesRequiresReview(e.target.checked)} className="accent-[#142B50]" />
                    Flag &quot;Review Recommended&quot;
                  </label>
                  <label className="flex items-center gap-2 text-[#747B86]">
                    <input type="checkbox" checked={lesNotifyStudents} onChange={(e) => setLesNotifyStudents(e.target.checked)} className="accent-[#142B50]" />
                    Notify Enrolled Students
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setLessonModal(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Save Lesson</button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Note / Handwritten Notebook / PDF Modal */}
      {noteModal && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto">
            <form onSubmit={handleSaveNote} className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl p-6 my-auto space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#142B50]">
                  {noteModal.note ? 'Edit Study Note / Notebook' : 'Create Study Note / PDF'}
                </h3>
                <button type="button" onClick={() => setNoteModal(null)} aria-label="Close note modal" className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Note Title</label>
                <input type="text" required value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Short Description</label>
                <input type="text" value={noteDesc} onChange={(e) => setNoteDesc(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-sm" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-center">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Scope</label>
                  <select value={noteScope} onChange={(e) => setNoteScope(e.target.value as 'lesson' | 'module' | 'course')} className="neu-input w-full px-3 py-2 rounded-xl text-xs">
                    <option value="lesson">Lesson</option>
                    <option value="module">Module</option>
                    <option value="course">Course</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Publish Status</label>
                  <select
                    value={notePublishStatus}
                    onChange={(e) => {
                      const val = e.target.value as PublishStatus;
                      setNotePublishStatus(val);
                      setNotePublished(val === 'published' || val === 'scheduled');
                    }}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs text-[#252A32] mt-5">
                  <input type="checkbox" checked={notePaid} onChange={(e) => setNotePaid(e.target.checked)} className="accent-[#142B50]" />
                  Paid Access
                </label>
                {notePaid && (
                  <div>
                    <label className="block text-xs font-medium text-[#142B50] mb-1">Price (INR)</label>
                    <input type="number" min={1} value={notePrice} onChange={(e) => setNotePrice(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono" />
                  </div>
                )}
              </div>
              {notePublishStatus === 'scheduled' && (
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Scheduled Publish Time</label>
                  <input
                    type="datetime-local"
                    value={noteScheduledAt}
                    onChange={(e) => setNoteScheduledAt(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Online Reader &amp; Auto-PDF Markdown Content</label>
                <textarea rows={3} value={noteMarkdown} onChange={(e) => setNoteMarkdown(e.target.value)} className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Structured Handwritten Notebook JSON (optional)</label>
                <textarea rows={4} value={noteJsonText} onChange={(e) => setNoteJsonText(e.target.value)} placeholder='{"chapterLabel":"CH-01","chapterTitle":"...","pages":[...]}' className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Optional Custom PDF Upload (application/pdf)</label>
                <label className="neu-inset flex items-center gap-2 px-3.5 py-3 rounded-2xl border border-dashed border-[#DDE1EA] cursor-pointer text-xs text-[#252A32]">
                  <Upload className="w-4 h-4 shrink-0 text-[#142B50]" aria-hidden="true" />
                  <span className="truncate">{notePdfFile ? notePdfFile.name : 'Upload .pdf file (optional)...'}</span>
                  <input type="file" accept="application/pdf,.pdf" onChange={(e) => setNotePdfFile(e.target.files?.[0] || null)} className="sr-only" />
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setNoteModal(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Save Note</button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Roadmap Stage Full Edit Modal */}
      {stageModal && selectedCourse && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto">
            <form onSubmit={handleSaveEditedStage} className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl p-6 my-auto space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#142B50]">Edit Roadmap Stage</h3>
                <button type="button" onClick={() => setStageModal(null)} aria-label="Close stage modal" className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Stage Key</label>
                  <select value={editStKey} onChange={(e) => setEditStKey(e.target.value as RoadmapStageItem['stage_key'])} className="neu-input w-full px-3 py-2 rounded-xl text-xs">
                    {(['BEGINNER', 'FOUNDATION', 'INTERMEDIATE', 'ADVANCED', 'PROFESSIONAL', 'PROJECTS', 'CAREER_READY'] as const).map((k) => (
                      <option key={k} value={k}>{k}</option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Stage Title</label>
                  <input type="text" required value={editStTitle} onChange={(e) => setEditStTitle(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Description</label>
                <textarea rows={2} value={editStDesc} onChange={(e) => setEditStDesc(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Est. Hours</label>
                  <input type="number" min={1} value={editStHours} onChange={(e) => setEditStHours(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Min Quiz Score (%)</label>
                  <input type="number" min={0} max={100} value={editStMinScore} onChange={(e) => setEditStMinScore(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Publish Status</label>
                  <select value={editStPublishStatus} onChange={(e) => setEditStPublishStatus(e.target.value as PublishStatus)} className="neu-input w-full px-3 py-2 rounded-xl text-xs">
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Next Action Label</label>
                  <input type="text" value={editStNextLabel} onChange={(e) => setEditStNextLabel(e.target.value)} placeholder="Open Labs" className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Topics (one per line)</label>
                  <textarea rows={3} value={editStTopics} onChange={(e) => setEditStTopics(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Practical Tasks (one per line)</label>
                  <textarea rows={3} value={editStTasks} onChange={(e) => setEditStTasks(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Required Skills (one per line)</label>
                  <textarea rows={2} value={editStSkills} onChange={(e) => setEditStSkills(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Milestones (one per line)</label>
                  <textarea rows={2} value={editStMilestones} onChange={(e) => setEditStMilestones(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Linked Project Title (optional)</label>
                <input type="text" value={editStProjectTitle} onChange={(e) => setEditStProjectTitle(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#142B50]">Required Lessons for Stage Completion</p>
                <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {selectedCourse.modules.flatMap((m) => m.lessons).map((les) => {
                    const checked = editStRequiredLessons.includes(les.id);
                    return (
                      <label key={les.id} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#F1F2F6] border border-[#DDE1EA] text-[11px] text-[#142B50] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setEditStRequiredLessons((prev) =>
                              checked ? prev.filter((id) => id !== les.id) : [...prev, les.id]
                            )
                          }
                          className="accent-[#142B50]"
                        />
                        <span className="truncate">{les.title}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setStageModal(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Save Stage</button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Schedule Publish Modal */}
      {scheduleModal && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleSaveSchedule} className="liquid-glass-floating bx-modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#142B50]">Schedule Publication</h3>
                <button type="button" onClick={() => setScheduleModal(null)} aria-label="Close schedule modal" className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-[#747B86]">
                Students will not see <span className="text-[#142B50] font-semibold">{scheduleModal.title}</span> until the scheduled release time.
              </p>
              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Release Date &amp; Time</label>
                <input
                  type="datetime-local"
                  required
                  value={scheduleDateTime}
                  onChange={(e) => setScheduleDateTime(e.target.value)}
                  className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setScheduleModal(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Save Schedule</button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Exam & Quiz Builder Modal */}
      {examModal && selectedCourse && (
        <ExamBuilderModal
          courseId={examModal.courseId}
          modules={selectedCourse.modules}
          assessment={examModal.assessment}
          onClose={() => setExamModal(null)}
          onSaved={loadCourses}
          onNotify={onNotify}
        />
      )}

      {/* Content Version History & Rollback Modal */}
      {historyModal && (
        <VersionHistoryModal
          entityType={historyModal.entityType}
          entityId={historyModal.entityId}
          entityTitle={historyModal.title}
          onClose={() => setHistoryModal(null)}
          onRolledBack={() => {
            loadCourses();
            onCoursesChanged();
          }}
          onNotify={onNotify}
        />
      )}

      {/* Public Syllabus & Visibility Controls Modal */}
      {publicSettingsOpen && selectedCourse && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto">
            <form onSubmit={handleSavePublicSettings} className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl p-6 sm:p-7 my-auto space-y-5">
              <div className="flex items-start justify-between gap-4 border-b border-[#DDE1EA] pb-3">
                <div>
                  <h3 className="font-display text-lg font-bold text-[#142B50]">
                    Public Syllabus &amp; Visibility · {selectedCourse.title}
                  </h3>
                  <p className="text-xs text-[#747B86] mt-0.5">
                    Control whether visitors can view this roadmap and syllabus without login, and toggle visible sections.
                  </p>
                </div>
                <button type="button" onClick={() => setPublicSettingsOpen(false)} aria-label="Close public visibility modal" className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Course Publication</label>
                  <select
                    value={pubStatus}
                    onChange={(e) => {
                      const val = e.target.value as 'active' | 'draft' | 'archived';
                      setPubStatus(val);
                      if (val === 'active' && pubPublishStatus !== 'scheduled') setPubPublishStatus('published');
                      if (val === 'draft') setPubPublishStatus('draft');
                      if (val === 'archived') setPubPublishStatus('archived');
                    }}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="active">Published (Active)</option>
                    <option value="draft">Unpublished (Draft)</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Release Schedule</label>
                  <select
                    value={pubPublishStatus}
                    onChange={(e) => setPubPublishStatus(e.target.value as PublishStatus)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="published">Immediate</option>
                    <option value="scheduled">Scheduled Date</option>
                    <option value="draft">Draft</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-2.5 w-full px-3 py-2 rounded-xl neu-inset text-xs text-[#142B50] font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pubIsPublic}
                      onChange={(e) => setPubIsPublic(e.target.checked)}
                      className="accent-[#142B50]"
                    />
                    <span>Public on /courses</span>
                  </label>
                </div>
              </div>

              {pubPublishStatus === 'scheduled' && (
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Scheduled Public Release</label>
                  <input
                    type="datetime-local"
                    required
                    value={pubScheduledAt}
                    onChange={(e) => setPubScheduledAt(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Estimated Duration (Public Display)</label>
                  <input
                    type="text"
                    value={pubDuration}
                    onChange={(e) => setPubDuration(e.target.value)}
                    placeholder="e.g., 12 Weeks · 64 Hours"
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Tools &amp; Technologies (comma-separated)</label>
                  <input
                    type="text"
                    value={pubTools}
                    onChange={(e) => setPubTools(e.target.value)}
                    placeholder="React, TypeScript, Express, SQLite"
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-[#142B50]">Public Page Sections Visibility</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(
                    [
                      ['show_overview', 'Course Overview'],
                      ['show_roadmap', 'Learning Roadmap'],
                      ['show_syllabus', 'Modules & Chapters'],
                      ['show_objectives', 'Learning Objectives'],
                      ['show_skills', 'Skills Developed'],
                      ['show_prerequisites', 'Prerequisites'],
                      ['show_tools', 'Tools & Technologies'],
                      ['show_projects', 'Project Titles'],
                      ['show_duration', 'Estimated Duration'],
                      ['show_career', 'Career Outcomes'],
                    ] as Array<[keyof PublicCourseSectionsConfig, string]>
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl neu-inset text-[11px] text-[#252A32] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={pubSections[key]}
                        onChange={(e) =>
                          setPubSections((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="accent-[#142B50]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap justify-between gap-2 pt-3 border-t border-[#DDE1EA]">
                <button
                  type="button"
                  onClick={() => handlePreviewPublicPage(selectedCourse.id)}
                  className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs"
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  Preview Public Page
                </button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setPublicSettingsOpen(false)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
                    Cancel
                  </button>
                  <button type="submit" disabled={saving} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">
                    {saving ? 'Saving...' : 'Save Public Settings'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Create / Edit Course Modal */}
      {courseModal && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="course-editor-modal-title"
            className="fixed inset-0 z-[90] bg-[#142B50]/55 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleSaveCourseModal}
              className="w-full max-w-2xl max-h-[90vh] overflow-y-auto neu-card-static rounded-3xl p-6 space-y-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="course-editor-modal-title" className="font-display text-lg font-bold text-[#142B50]">
                    {courseModal.course ? `Edit Course: ${courseModal.course.title}` : 'Create New Course'}
                  </h2>
                  <p className="text-xs text-[#747B86] mt-0.5">
                    Saved directly to Cloud Firestore. Active courses appear in Student Course Assignment and public course pages.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCourseModal(null)}
                  aria-label="Close course modal"
                  className="neu-btn-secondary p-1.5 rounded-xl"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">
                    Course Title <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={cTitle}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCTitle(val);
                      if (!cSlugManual) setCSlug(slugifyTitle(val));
                    }}
                    placeholder="e.g., Full Stack Development"
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">
                    Course Slug / Code <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={cSlug}
                    onChange={(e) => {
                      setCSlugManual(true);
                      setCSlug(e.target.value);
                    }}
                    placeholder="e.g., full-stack-development"
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Short Description</label>
                <input
                  type="text"
                  value={cShortDesc}
                  onChange={(e) => setCShortDesc(e.target.value)}
                  placeholder="One-line summary shown on course cards and dropdowns"
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">Full Description</label>
                <textarea
                  rows={3}
                  value={cFullDesc}
                  onChange={(e) => setCFullDesc(e.target.value)}
                  placeholder="Detailed overview of what students will learn and build in this course"
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Estimated Duration</label>
                  <input
                    type="text"
                    value={cDuration}
                    onChange={(e) => setCDuration(e.target.value)}
                    placeholder="e.g., 6 Months"
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Status</label>
                  <select
                    value={cStatus}
                    onChange={(e) => setCStatus(e.target.value as 'active' | 'draft' | 'archived')}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="active">Active (Published)</option>
                    <option value="draft">Draft (Hidden)</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">Display Order</label>
                  <input
                    type="number"
                    min={1}
                    value={cOrder}
                    onChange={(e) => setCOrder(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#142B50]">Course Icon</label>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {COURSE_ICON_OPTIONS.map((opt) => {
                    const selected = cIconKey === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setCIconKey(opt.key)}
                        className={`flex flex-col items-center gap-1 p-2 rounded-xl border text-[10px] transition-all ${
                          selected
                            ? 'bg-[#142B50] text-[#D6AD55] border-[#142B50]'
                            : 'bg-white text-[#252A32] border-[#DDE1EA] hover:border-[#142B50]/40'
                        }`}
                      >
                        <CourseIcon iconKey={opt.key} className="w-4 h-4" />
                        <span className={`truncate max-w-full ${selected ? 'text-white' : 'text-[#747B86]'}`}>
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl neu-inset text-xs text-[#142B50] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={cIsPublic}
                  onChange={(e) => setCIsPublic(e.target.checked)}
                  className="accent-[#142B50]"
                />
                <span>Show on public Courses &amp; Syllabus pages</span>
              </label>

              <div>
                <label className="block text-xs font-medium text-[#142B50] mb-1">
                  Tools &amp; Technologies (comma-separated)
                </label>
                <input
                  type="text"
                  value={cTools}
                  onChange={(e) => setCTools(e.target.value)}
                  placeholder="e.g., HTML, CSS, JavaScript, React, Node.js"
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">
                    Prerequisites (one per line)
                  </label>
                  <textarea
                    rows={3}
                    value={cPrereqs}
                    onChange={(e) => setCPrereqs(e.target.value)}
                    placeholder="Basic computer knowledge&#10;Interest in problem solving"
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#142B50] mb-1">
                    Learning Objectives (one per line)
                  </label>
                  <textarea
                    rows={3}
                    value={cObjectives}
                    onChange={(e) => setCObjectives(e.target.value)}
                    placeholder="Build responsive websites&#10;Deploy production applications"
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#DDE1EA]">
                <button
                  type="button"
                  onClick={() => setCourseModal(null)}
                  className="neu-btn-secondary px-4 py-2 rounded-xl text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold"
                >
                  {saving ? 'Saving...' : courseModal.course ? 'Save Changes' : 'Create Course'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Delete Course Confirmation Modal */}
      {deleteCourseTarget && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-course-modal-title"
            className="fixed inset-0 z-[92] bg-[#142B50]/60 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md neu-card-static rounded-3xl p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 id="delete-course-modal-title" className="font-display text-lg font-bold text-[#142B50]">
                    Delete Course?
                  </h2>
                  <p className="text-xs text-[#747B86] mt-1">
                    You are about to permanently remove <strong className="text-[#142B50]">{deleteCourseTarget.title}</strong> ({deleteCourseTarget.slug}) from the course catalogue.
                  </p>
                </div>
              </div>

              {(deleteCourseTarget.enrolledCount || 0) > 0 && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
                  <strong>{deleteCourseTarget.enrolledCount} active student enrollment(s)</strong> reference this course. Existing historical enrollment records are retained in the database, but archiving this course is safer if you want students to keep viewing it.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteCourseTarget(null)}
                  disabled={deletingCourse}
                  className="neu-btn-secondary px-4 py-2 rounded-xl text-xs"
                >
                  Cancel
                </button>
                {deleteCourseTarget.status !== 'archived' && (
                  <button
                    type="button"
                    disabled={deletingCourse}
                    onClick={async () => {
                      const target = deleteCourseTarget;
                      setDeleteCourseTarget(null);
                      await handleToggleCourseStatus(target, 'archived');
                    }}
                    className="neu-btn-secondary inline-flex items-center gap-1 px-4 py-2 rounded-xl text-xs font-semibold text-[#142B50]"
                  >
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    Archive Instead
                  </button>
                )}
                <button
                  type="button"
                  disabled={deletingCourse}
                  onClick={handleDeleteCourse}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
                >
                  {deletingCourse ? 'Deleting...' : 'Delete Permanently'}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Live Admin Preview of Public Course Page */}
      {publicPreviewCourse && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[95] bg-[#F6F5F1] text-[#252A32] overflow-y-auto">
            <PublicCoursesView
              previewCourse={publicPreviewCourse}
              onNavigateHome={() => setPublicPreviewCourse(null)}
              onNavigateCoursesIndex={() => setPublicPreviewCourse(null)}
              onNavigateCourseSlug={() => {}}
              onOpenLogin={() => {}}
              onClosePreview={() => setPublicPreviewCourse(null)}
            />
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
