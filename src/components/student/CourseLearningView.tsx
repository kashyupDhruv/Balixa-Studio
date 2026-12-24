import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookMarked,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Clock,
  Code2,
  Compass,
  Copy,
  Download,
  FileText,
  FlaskConical,
  FolderGit2,
  Lock,
  Paperclip,
  PlayCircle,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { apiBlob, apiJson, formatBytes, formatDateShort } from '../../lib/api';
import { isValidSafeHttpUrl } from '../../shared/rules';
import type {
  AssessmentItem,
  AssessmentSessionItem,
  CourseItem,
  CourseResourceItem,
  GlossaryTermItem,
  LessonAttachmentItem,
  LessonItem,
  ModuleItem,
  NoteItem,
  PracticeExerciseItem,
  ProjectBriefItem,
  RoadmapStageItem,
  StudentNoteState,
} from '../../shared/types';
import { MarkdownViewer } from '../MarkdownViewer';
import { HandwrittenNotebookViewer } from './HandwrittenNotebookViewer';
import { SafeCodeSandbox } from './SafeCodeSandbox';

type CourseWorkspaceTab = 'overview' | 'roadmap' | 'lessons' | 'notebooks' | 'practice' | 'assessments';

export interface CourseDetailPayload {
  course: CourseItem;
  modules: ModuleItem[];
  notes: NoteItem[];
  roadmapStages: RoadmapStageItem[];
  exercises: PracticeExerciseItem[];
  assessments: AssessmentItem[];
  projectBriefs: ProjectBriefItem[];
  resources: CourseResourceItem[];
  glossary: GlossaryTermItem[];
  bundlePricing: {
    regularTotalInr: number;
    discountInr: number;
    bundlePriceInr: number;
    noteCount: number;
    allUnlocked: boolean;
    pendingBundle: boolean;
  };
}

interface CourseLearningViewProps {
  courseId: number;
  contentRevision?: number;
  onBack: () => void;
  onOpenNotesTab: (courseId: number) => void;
  onStartProjectBrief?: (brief: ProjectBriefItem, courseId: number) => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const CourseLearningView: React.FC<CourseLearningViewProps> = ({
  courseId,
  contentRevision = 1,
  onBack,
  onOpenNotesTab,
  onStartProjectBrief,
  onNotify,
}) => {
  const [data, setData] = useState<CourseDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<CourseWorkspaceTab>('lessons');
  const [activeLessonId, setActiveLessonId] = useState<number | null>(null);

  // Lesson quiz & assignment state
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [assignmentText, setAssignmentText] = useState('');
  const [savingProgress, setSavingProgress] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Notebook Reader modal
  const [readingNote, setReadingNote] = useState<NoteItem | null>(null);

  // Practice Lab filter & selection
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | 'Beginner' | 'Intermediate' | 'Advanced'>('All');
  const [selectedExerciseId, setSelectedExerciseId] = useState<number | null>(null);

  // Assessments engine & immutable session state
  const [activeAssessmentId, setActiveAssessmentId] = useState<number | null>(null);
  const [assessmentMode, setAssessmentMode] = useState<'practice' | 'graded'>('graded');
  const [activeSession, setActiveSession] = useState<AssessmentSessionItem | null>(null);
  const [startingSession, setStartingSession] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [assessmentAnswers, setAssessmentAnswers] = useState<Record<string, unknown>>({});
  const [submittingAssessment, setSubmittingAssessment] = useState(false);
  const [lastAttemptFeedback, setLastAttemptFeedback] = useState<{
    resultsPublished?: boolean;
    objectiveScore: number | null;
    finalScore: number | null;
    subjectiveStatus: string;
    weakTopics: string[];
    questionFeedback: Array<{ id: string; correct: boolean | null; explanation: string; topicTag: string }>;
  } | null>(null);

  const loadCourse = async (keepLessonId?: number | null, opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const res = await apiJson<CourseDetailPayload>(`/api/student/courses/${courseId}`);
      setData(res);
      const allLessons = res.modules.flatMap((m) => m.lessons);
      const targetId =
        keepLessonId && allLessons.some((l) => l.id === keepLessonId)
          ? keepLessonId
          : allLessons.find((l) => !l.completed)?.id ?? allLessons[0]?.id ?? null;
      setActiveLessonId(targetId);
      if (!opts?.silent) {
        const active = allLessons.find((l) => l.id === targetId);
        setAssignmentText(active?.assignment_submission || '');
        setQuizAnswers({});
      }

      if (res.exercises.length > 0 && !selectedExerciseId) {
        setSelectedExerciseId(res.exercises[0].id);
      }
      if (res.assessments.length > 0 && !activeAssessmentId) {
        setActiveAssessmentId(res.assessments[0].id);
        if (res.assessments[0].active_session) {
          setActiveSession(res.assessments[0].active_session);
        }
      }
    } catch (err) {
      if (!opts?.silent) {
        setError(err instanceof Error ? err.message : 'Unable to load course content.');
      }
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadCourse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId]);

  useEffect(() => {
    if (contentRevision > 1) {
      loadCourse(activeLessonId, { silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentRevision]);

  const allLessons: LessonItem[] = useMemo(() => (data ? data.modules.flatMap((m) => m.lessons) : []), [data]);
  const activeLesson = allLessons.find((l) => l.id === activeLessonId) || null;
  const completedCount = allLessons.filter((l) => l.completed).length;
  const totalCount = allLessons.length;
  const progressPct = totalCount === 0 ? 0 : Math.round((completedCount / totalCount) * 100);

  const filteredExercises = useMemo(() => {
    if (!data) return [];
    return data.exercises.filter((ex) => (difficultyFilter === 'All' ? true : ex.difficulty === difficultyFilter));
  }, [data, difficultyFilter]);

  const activeExercise = useMemo(() => {
    return filteredExercises.find((e) => e.id === selectedExerciseId) || filteredExercises[0] || null;
  }, [filteredExercises, selectedExerciseId]);

  const activeAssessment = useMemo(() => {
    if (!data) return null;
    return data.assessments.find((a) => a.id === activeAssessmentId) || data.assessments[0] || null;
  }, [data, activeAssessmentId]);

  const displayedSession =
    activeSession && activeAssessment && activeSession.assessment_id === activeAssessment.id && activeSession.mode === assessmentMode
      ? activeSession
      : activeAssessment?.active_session && activeAssessment.active_session.mode === assessmentMode
        ? activeAssessment.active_session
        : null;

  useEffect(() => {
    if (!displayedSession?.expires_at) {
      setRemainingSeconds(null);
      return;
    }
    const updateTick = () => {
      const secs = Math.max(0, Math.floor((Date.parse(displayedSession.expires_at!) - Date.now()) / 1000));
      setRemainingSeconds(secs);
    };
    updateTick();
    const timer = setInterval(updateTick, 1000);
    return () => clearInterval(timer);
  }, [displayedSession?.id, displayedSession?.expires_at]);

  const handleSelectLesson = (lesson: LessonItem) => {
    setActiveLessonId(lesson.id);
    setAssignmentText(lesson.assignment_submission || '');
    setQuizAnswers({});
    setCopiedCode(false);
  };

  const handleDownloadAttachment = async (lessonId: number, att: LessonAttachmentItem) => {
    try {
      const { blob, filename } = await apiBlob(`/api/student/lessons/${lessonId}/attachments/${att.id}?download=1`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || att.file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      onNotify(`Downloaded ${att.file_name}.`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download attachment.', 'err');
    }
  };

  const handleSaveProgress = async (options: { toggleComplete?: boolean; submitQuiz?: boolean; saveAssignment?: boolean }) => {
    if (!activeLesson) return;
    setSavingProgress(true);
    try {
      const payload: Record<string, unknown> = {};
      if (options.toggleComplete !== undefined) {
        payload.completed = !activeLesson.completed;
      } else {
        payload.completed = activeLesson.completed || options.submitQuiz || false;
      }
      if (options.submitQuiz && activeLesson.quiz_questions.length > 0) {
        payload.quizAnswers = activeLesson.quiz_questions.map((_, idx) =>
          quizAnswers[idx] !== undefined ? quizAnswers[idx] : -1
        );
      }
      if (options.saveAssignment) {
        payload.assignmentSubmission = assignmentText;
      }

      const res = await apiJson<{ ok: boolean; completed: boolean; quiz_score: number | null }>(
        `/api/student/lessons/${activeLesson.id}/progress`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );

      if (options.submitQuiz && res.quiz_score !== null) {
        onNotify(`Quiz graded: ${res.quiz_score}% saved.`, 'ok');
      } else if (options.saveAssignment) {
        onNotify('Assignment response saved.', 'ok');
      } else {
        onNotify(res.completed ? 'Lesson marked completed.' : 'Lesson marked in progress.', 'ok');
      }
      await loadCourse(activeLesson.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save progress.', 'err');
    } finally {
      setSavingProgress(false);
    }
  };

  const handleToggleRoadmapStage = async (stage: RoadmapStageItem) => {
    try {
      await apiJson(`/api/student/roadmap/${stage.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({ completed: !stage.completed }),
      });
      onNotify(!stage.completed ? `Stage "${stage.title}" completed!` : `Stage "${stage.title}" reopened.`, 'ok');
      await loadCourse(activeLessonId);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Complete stage requirements first.', 'err');
    }
  };

  const handleDownloadNotePdf = async (note: NoteItem) => {
    try {
      const { blob, filename } = await apiBlob(`/api/student/notes/${note.id}/pdf?disposition=attachment`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `${note.title.replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      onNotify('Handwritten PDF downloaded.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download PDF.', 'err');
    }
  };

  const handleStartExamSession = async () => {
    if (!activeAssessment) return;
    setStartingSession(true);
    try {
      const res = await apiJson<{ session: AssessmentSessionItem }>(
        `/api/student/assessments/${activeAssessment.id}/start`,
        {
          method: 'POST',
          body: JSON.stringify({ mode: assessmentMode }),
        }
      );
      setActiveSession(res.session);
      setLastAttemptFeedback(null);
      onNotify(
        res.session.expires_at
          ? `Timed exam session started (v${res.session.assessment_version} snapshot locked).`
          : `Exam session started (v${res.session.assessment_version} snapshot locked).`,
        'ok'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to start exam session.', 'err');
    } finally {
      setStartingSession(false);
    }
  };

  const handleSubmitAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAssessment) return;
    setSubmittingAssessment(true);
    try {
      const res = await apiJson<{
        ok: boolean;
        resultsPublished?: boolean;
        objectiveScore: number | null;
        finalScore: number | null;
        subjectiveStatus: string;
        weakTopics: string[];
        questionFeedback: Array<{ id: string; correct: boolean | null; explanation: string; topicTag: string }>;
      }>(`/api/student/assessments/${activeAssessment.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          sessionId: displayedSession?.id,
          mode: assessmentMode,
          answers: assessmentAnswers,
        }),
      });
      setLastAttemptFeedback(res);
      setActiveSession(null);
      if (res.resultsPublished === false) {
        onNotify('Exam submitted! Official scores will appear once Admin publishes results.', 'ok');
      } else {
        onNotify(
          res.subjectiveStatus === 'pending_grading'
            ? `Objective part scored ${res.objectiveScore ?? 0}%. Subjective answers sent to mentor.`
            : `Assessment scored ${res.finalScore ?? res.objectiveScore ?? 0}% (${assessmentMode}).`,
          'ok'
        );
      }
      await loadCourse(activeLessonId, { silent: true });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to submit assessment.', 'err');
    } finally {
      setSubmittingAssessment(false);
    }
  };

  const handleNoteStateUpdated = (noteId: number, nextState: StudentNoteState) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            notes: prev.notes.map((n) => (n.id === noteId ? { ...n, student_state: nextState } : n)),
          }
        : prev
    );
    setReadingNote((prev) => (prev && prev.id === noteId ? { ...prev, student_state: nextState } : prev));
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-3xl neu-card-static animate-pulse" />
        <div className="h-96 rounded-3xl neu-card-static animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-900 space-y-4">
        <p>{error || 'Course unavailable.'}</p>
        <button type="button" onClick={onBack} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
          Back to Courses
        </button>
      </div>
    );
  }

  const tabs: Array<{ id: CourseWorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview & Syllabus', icon: Sparkles },
    { id: 'roadmap', label: `Roadmap (${data.roadmapStages.filter((s) => s.completed).length}/${data.roadmapStages.length})`, icon: Compass },
    { id: 'lessons', label: 'Modules & Lessons', icon: BookOpen },
    { id: 'notebooks', label: `Handwritten Notes (${data.notes.length})`, icon: BookMarked },
    { id: 'practice', label: `Practice Labs (${data.exercises.length})`, icon: FlaskConical },
    { id: 'assessments', label: 'Quizzes & Projects', icon: Award },
  ];

  return (
    <div className="space-y-6 bx-panel-enter">
      {/* Course Header */}
      <div className="neu-card-static rounded-3xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <button
              type="button"
              onClick={onBack}
              className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Back to My Courses
            </button>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50]">{data.course.title}</h1>
            <p className="text-sm text-[#747B86] max-w-3xl">{data.course.full_description}</p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <div className="neu-inset rounded-2xl px-4 py-3">
              <div className="flex items-center justify-between gap-6 text-xs text-[#747B86] mb-1.5">
                <span>Course Progress</span>
                <span className="font-mono text-[#142B50] font-semibold tabular-nums">
                  {completedCount}/{totalCount} ({progressPct}%)
                </span>
              </div>
              <div className="w-40 h-2 rounded-full neu-progress-track overflow-hidden">
                <div className="h-full rounded-full neu-progress-fill" style={{ width: `${progressPct}%` }} />
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenNotesTab(courseId)}
              className="neu-btn-secondary inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl text-xs font-semibold whitespace-nowrap"
            >
              <FileText className="w-4 h-4" aria-hidden="true" />
              Notes & Payment ({data.notes.length})
            </button>
          </div>
        </div>

        {/* Workspace Navigation Tabs */}
        <div className="neu-inset p-1.5 rounded-2xl flex flex-wrap gap-1.5" role="tablist" aria-label="Course Sections">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = workspaceTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setWorkspaceTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs transition-all whitespace-nowrap ${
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

      {/* TAB 1: OVERVIEW & SYLLABUS */}
      {workspaceTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-6">
            <div className="neu-card-static rounded-3xl p-6 space-y-4">
              <h2 className="font-display text-xl font-bold text-[#142B50]">Course Introduction</h2>
              <p className="text-sm text-[#252A32] leading-relaxed">
                {data.course.intro_markdown || data.course.full_description}
              </p>
              {data.course.syllabus_summary && (
                <div className="neu-inset rounded-2xl p-4">
                  <p className="text-xs font-mono text-[#747B86] mb-1">COMPLETE SYLLABUS PATH</p>
                  <p className="text-xs sm:text-sm text-[#142B50] font-medium leading-relaxed">{data.course.syllabus_summary}</p>
                </div>
              )}
            </div>

            {data.course.learning_objectives && data.course.learning_objectives.length > 0 && (
              <div className="neu-card-static rounded-3xl p-6 space-y-3">
                <h3 className="font-display text-lg font-semibold text-[#142B50]">What You Will Master</h3>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {data.course.learning_objectives.map((obj, idx) => (
                    <li key={idx} className="neu-inset rounded-xl p-3.5 text-xs text-[#252A32] flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-[#142B50] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{obj}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="neu-card-static rounded-3xl p-6 space-y-3">
              <h3 className="font-display text-lg font-semibold text-[#142B50]">Module Map ({data.modules.length} Modules)</h3>
              <div className="space-y-3">
                {data.modules.map((m) => (
                  <div key={m.id} className="neu-inset rounded-2xl p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-[#142B50]">{m.title}</p>
                      <span className="font-mono text-[11px] text-[#747B86]">{m.lessons.length} lessons</span>
                    </div>
                    <p className="text-xs text-[#747B86]">{m.description}</p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {m.lessons.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => {
                            handleSelectLesson(l);
                            setWorkspaceTab('lessons');
                          }}
                          className="neu-btn-secondary px-2.5 py-1 rounded-lg text-[11px]"
                        >
                          {l.completed ? '✓ ' : ''}
                          {l.title}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 space-y-5">
            {data.course.prerequisites && data.course.prerequisites.length > 0 && (
              <div className="neu-card-static rounded-3xl p-5 space-y-3">
                <h3 className="text-xs font-mono tracking-[0.16em] text-[#747B86]">PREREQUISITES</h3>
                <ul className="space-y-2 text-xs text-[#252A32] list-disc pl-4">
                  {data.course.prerequisites.map((pre, i) => (
                    <li key={i}>{pre}</li>
                  ))}
                </ul>
              </div>
            )}

            {data.course.career_outlook && data.course.career_outlook.roles?.length > 0 && (
              <div className="neu-card-static rounded-3xl p-5 space-y-3">
                <h3 className="text-xs font-mono tracking-[0.16em] text-[#747B86]">CAREER OUTLOOK</h3>
                <div className="flex flex-wrap gap-1.5">
                  {data.course.career_outlook.roles.map((role, i) => (
                    <span key={i} className="neu-inset px-2.5 py-1 rounded-lg text-xs text-[#142B50] font-medium">
                      {role}
                    </span>
                  ))}
                </div>
                <p className="text-xs text-[#747B86] leading-relaxed">{data.course.career_outlook.skills_summary}</p>
                <p className="text-[11px] text-[#747B86] italic border-t border-[#DDE1EA] pt-2">
                  {data.course.career_outlook.disclaimer}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: INTERACTIVE ROADMAP */}
      {workspaceTab === 'roadmap' && (
        <div className="space-y-4">
          <div className="neu-card-static rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <p className="text-[#252A32]">
              Follow each stage sequentially from Beginner to Career-Ready. Durations shown are self-paced estimates, not fixed guarantees.
            </p>
            <span className="font-mono font-semibold text-[#142B50] shrink-0">
              {data.roadmapStages.filter((s) => s.completed).length} / {data.roadmapStages.length} Completed
            </span>
          </div>

          {data.roadmapStages.length === 0 ? (
            <div className="neu-card-static rounded-3xl p-10 text-center text-sm text-[#747B86]">
              No roadmap stages configured for this course yet.
            </div>
          ) : (
            <div className="space-y-4">
              {data.roadmapStages.map((stage, idx) => (
                <div
                  key={stage.id}
                  className={`neu-card-static rounded-3xl p-5 sm:p-6 space-y-4 border ${
                    stage.completed ? 'border-emerald-300' : 'border-[#DDE1EA]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                        <span className="px-2.5 py-0.5 rounded bg-[#142B50] text-white font-bold">
                          STAGE {idx + 1} · {stage.stage_key.replace('_', ' ')}
                        </span>
                        <span className="text-[#747B86]">Est. ~{stage.estimated_hours} hrs (self-paced)</span>
                        {stage.min_assessment_score > 0 && (
                          <span className="text-[#747B86]">· Min Quiz Gate: {stage.min_assessment_score}%</span>
                        )}
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#142B50]">{stage.title}</h3>
                      <p className="text-xs sm:text-sm text-[#747B86]">{stage.description}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleRoadmapStage(stage)}
                        className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold ${
                          stage.completed
                            ? 'neu-btn-primary'
                            : stage.eligible
                              ? 'neu-btn-secondary border-[#142B50]/40 text-[#142B50]'
                              : 'neu-inset text-[#747B86]'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {stage.completed ? 'Stage Completed' : 'Mark Stage Complete'}
                      </button>

                      {stage.next_action_label && (
                        <button
                          type="button"
                          onClick={() => setWorkspaceTab(stage.stage_key === 'PROJECTS' ? 'assessments' : 'lessons')}
                          className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs"
                        >
                          {stage.next_action_label}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {!stage.completed && stage.missing_requirements && stage.missing_requirements.length > 0 && (
                    <div className="rounded-xl px-4 py-2.5 flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                      <div>
                        <span className="font-semibold">Stage Gate: </span>
                        {stage.missing_requirements.join(' · ')}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                    <div className="neu-inset rounded-2xl p-3.5 space-y-1.5">
                      <p className="font-mono text-[11px] text-[#747B86]">TOPICS</p>
                      <ul className="space-y-1 text-[#252A32] list-disc pl-4">
                        {stage.topics.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="neu-inset rounded-2xl p-3.5 space-y-1.5">
                      <p className="font-mono text-[11px] text-[#747B86]">SKILLS & PRACTICAL TASKS</p>
                      <ul className="space-y-1 text-[#252A32] list-disc pl-4">
                        {stage.practical_tasks.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="neu-inset rounded-2xl p-3.5 space-y-1.5">
                      <p className="font-mono text-[11px] text-[#747B86]">MILESTONE CHECKPOINTS</p>
                      <ul className="space-y-1 text-[#252A32] list-disc pl-4">
                        {stage.milestone_checkpoints.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                      {stage.linked_project_title && (
                        <p className="pt-1 text-[11px] font-mono text-[#142B50] font-semibold">
                          Linked Project: {stage.linked_project_title}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MODULES & LESSONS */}
      {workspaceTab === 'lessons' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <aside className="lg:col-span-4 neu-card-static rounded-3xl p-4 space-y-4">
            <h2 className="text-xs font-mono tracking-[0.18em] text-[#747B86] px-2 pt-1">MODULES & LESSONS</h2>
            {data.modules.length === 0 ? (
              <p className="text-xs text-[#747B86] px-2 py-4">No modules published yet.</p>
            ) : (
              <div className="space-y-4">
                {data.modules.map((mod) => (
                  <div key={mod.id} className="space-y-1.5">
                    <div className="px-2 py-1">
                      <p className="text-xs font-semibold text-[#142B50]">{mod.title}</p>
                      {mod.description && <p className="text-[11px] text-[#747B86] mt-0.5">{mod.description}</p>}
                    </div>
                    <div className="space-y-1.5">
                      {mod.lessons.map((lesson) => {
                        const isActive = lesson.id === activeLesson?.id;
                        return (
                          <button
                            key={lesson.id}
                            type="button"
                            onClick={() => handleSelectLesson(lesson)}
                            className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs transition-all flex items-start gap-2.5 ${
                              isActive
                                ? 'neu-btn-primary font-semibold'
                                : 'hover:bg-[#F1F2F6] text-[#252A32]'
                            }`}
                          >
                            {lesson.completed ? (
                              <CheckCircle2
                                className={`w-4 h-4 shrink-0 mt-0.5 ${isActive ? 'text-[#D6AD55]' : 'text-emerald-600'}`}
                                aria-hidden="true"
                              />
                            ) : (
                              <Circle
                                className={`w-4 h-4 shrink-0 mt-0.5 ${isActive ? 'text-white/70' : 'text-[#747B86]'}`}
                                aria-hidden="true"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-medium leading-snug">{lesson.title}</p>
                                {lesson.badge && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold ${
                                      isActive ? 'bg-[#D6AD55] text-[#0B1930]' : 'bg-[#142B50] text-white'
                                    }`}
                                  >
                                    {lesson.badge}
                                  </span>
                                )}
                              </div>
                              <p
                                className={`text-[11px] font-mono mt-0.5 tabular-nums ${
                                  isActive ? 'text-white/75' : 'text-[#747B86]'
                                }`}
                              >
                                ~{lesson.duration_minutes} min
                                {lesson.quiz_score !== null && lesson.quiz_score !== undefined
                                  ? ` · Quiz ${lesson.quiz_score}%`
                                  : ''}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>

          <div className="lg:col-span-8 space-y-6">
            {!activeLesson ? (
              <div className="neu-card-static rounded-3xl p-10 text-center text-sm text-[#747B86]">
                Select a lesson from the curriculum to begin learning.
              </div>
            ) : (
              <div className="neu-card-static rounded-3xl p-6 sm:p-8 space-y-7">
                {(activeLesson.badge === 'REVIEW' || activeLesson.requires_review === 1) && (
                  <div className="rounded-2xl px-4 py-3 flex items-center gap-3 text-xs border border-[#D6AD55]/45 bg-[#FAF7EE] text-[#142B50]">
                    <Sparkles className="w-4 h-4 shrink-0 text-[#D6AD55]" aria-hidden="true" />
                    <span>
                      <strong>Updated — Review Recommended:</strong> New concepts or corrections were added to this lesson by Bright Future Computer Training Centre.
                    </span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-[#DDE1EA]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#747B86] tabular-nums">
                      <span>
                        Est. ~{activeLesson.duration_minutes} min
                        {activeLesson.completed ? ' · Completed' : ' · In Progress'}
                      </span>
                      {activeLesson.badge && (
                        <span className="px-2 py-0.5 rounded bg-[#142B50] text-white text-[10px] font-bold">
                          {activeLesson.badge}
                        </span>
                      )}
                    </div>
                    <h2 className="mt-1 font-display text-2xl font-bold text-[#142B50]">{activeLesson.title}</h2>
                    {activeLesson.summary && <p className="mt-2 text-sm text-[#747B86]">{activeLesson.summary}</p>}
                  </div>

                  <button
                    type="button"
                    disabled={savingProgress}
                    onClick={() => handleSaveProgress({ toggleComplete: true })}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
                      activeLesson.completed ? 'neu-btn-secondary' : 'neu-btn-primary'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    {activeLesson.completed ? 'Completed' : 'Mark Complete'}
                  </button>
                </div>

                {activeLesson.video_url && isValidSafeHttpUrl(activeLesson.video_url) && (
                  <div className="neu-inset rounded-2xl p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <PlayCircle className="w-5 h-5 text-[#142B50] shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#142B50]">Video Lesson Available</p>
                        <p className="text-[11px] text-[#747B86] truncate max-w-md">{activeLesson.video_url}</p>
                      </div>
                    </div>
                    <a
                      href={activeLesson.video_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="neu-btn-primary px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      Watch Video
                    </a>
                  </div>
                )}

                <MarkdownViewer content={activeLesson.content_markdown} />

                {activeLesson.diagram_svg && (
                  <div className="neu-inset rounded-2xl p-5 space-y-3">
                    <p className="text-xs font-mono text-[#747B86]">ARCHITECTURE DIAGRAM</p>
                    <div className="flex justify-center overflow-x-auto bg-[#0B1930] rounded-xl p-4">
                      <img
                        src={`data:image/svg+xml;utf8,${encodeURIComponent(activeLesson.diagram_svg)}`}
                        alt={`${activeLesson.title} diagram`}
                        className="max-w-full h-auto max-h-48"
                      />
                    </div>
                  </div>
                )}

                {activeLesson.code_example && (
                  <div className="rounded-2xl overflow-hidden border border-[#142B50]/20 bg-[#0B1930]">
                    <div className="px-4 py-2.5 border-b border-white/15 flex items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-2 text-xs font-mono text-[#D6AD55]">
                        <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Source Example · {activeLesson.code_language || 'code'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(activeLesson.code_example || '');
                          setCopiedCode(true);
                          setTimeout(() => setCopiedCode(false), 1800);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] bg-white/10 text-white hover:bg-white/20 inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        {copiedCode ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className="p-4 overflow-x-auto text-xs font-mono text-[#F5F5F5] leading-relaxed">
                      <code>{activeLesson.code_example}</code>
                    </pre>
                  </div>
                )}

                {activeLesson.attachments && activeLesson.attachments.length > 0 && (
                  <div className="neu-inset rounded-2xl p-4 space-y-2.5">
                    <p className="text-xs font-mono text-[#747B86] flex items-center gap-1.5">
                      <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                      LESSON RESOURCES & ATTACHMENTS ({activeLesson.attachments.length})
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {activeLesson.attachments.map((att) => (
                        <button
                          key={att.id}
                          type="button"
                          onClick={() => handleDownloadAttachment(activeLesson.id, att)}
                          className="neu-btn-secondary flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs"
                        >
                          <span className="truncate font-medium">{att.file_name}</span>
                          <span className="font-mono text-[10px] text-[#747B86] shrink-0">
                            {formatBytes(att.file_size)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeLesson.practical_exercise && (
                  <div className="neu-inset rounded-2xl p-5 space-y-2">
                    <p className="text-xs font-semibold text-[#142B50] flex items-center gap-2">
                      <Terminal className="w-4 h-4" aria-hidden="true" />
                      Practical Exercise
                    </p>
                    <p className="text-sm text-[#252A32] leading-relaxed">{activeLesson.practical_exercise}</p>
                  </div>
                )}

                {activeLesson.assignment_prompt && (
                  <div className="neu-inset rounded-2xl p-5 space-y-3">
                    <p className="text-xs font-semibold text-[#142B50] flex items-center gap-2">
                      <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
                      Assignment
                    </p>
                    <p className="text-sm text-[#252A32]">{activeLesson.assignment_prompt}</p>
                    <textarea
                      rows={3}
                      value={assignmentText}
                      onChange={(e) => setAssignmentText(e.target.value)}
                      placeholder="Write your solution notes, repository link, or analysis..."
                      aria-label="Assignment submission"
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingProgress}
                        onClick={() => handleSaveProgress({ saveAssignment: true })}
                        className="neu-btn-secondary px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                      >
                        Save Assignment
                      </button>
                    </div>
                  </div>
                )}

                {activeLesson.quiz_questions.length > 0 && (
                  <div className="neu-inset rounded-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between gap-4">
                      <p className="text-xs font-semibold text-[#142B50]">Lesson Check Quiz</p>
                      {activeLesson.quiz_score !== null && activeLesson.quiz_score !== undefined && (
                        <span className="text-xs font-mono text-[#142B50] font-semibold tabular-nums">
                          Last Score: {activeLesson.quiz_score}%
                        </span>
                      )}
                    </div>

                    <div className="space-y-4">
                      {activeLesson.quiz_questions.map((q, qIdx) => (
                        <fieldset key={q.id || qIdx} className="space-y-2 border-t border-[#DDE1EA] pt-3 first:border-t-0 first:pt-0">
                          <legend className="text-sm font-medium text-[#142B50]">
                            {qIdx + 1}. {q.question}
                          </legend>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                            {q.options.map((opt, oIdx) => {
                              const selected = quizAnswers[qIdx] === oIdx;
                              return (
                                <label
                                  key={oIdx}
                                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs cursor-pointer transition-all ${
                                    selected ? 'neu-btn-primary font-semibold' : 'neu-btn-secondary text-[#252A32]'
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name={`quiz-${activeLesson.id}-${qIdx}`}
                                    checked={selected}
                                    onChange={() => setQuizAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))}
                                    className="accent-[#142B50]"
                                  />
                                  <span>{opt}</span>
                                </label>
                              );
                            })}
                          </div>
                        </fieldset>
                      ))}
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        disabled={savingProgress}
                        onClick={() => handleSaveProgress({ submitQuiz: true })}
                        className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                      >
                        Submit Quiz & Save Progress
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: HANDWRITTEN NOTES LIBRARY */}
      {workspaceTab === 'notebooks' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {data.notes.length === 0 ? (
            <div className="md:col-span-2 neu-card-static rounded-3xl p-10 text-center text-sm text-[#747B86]">
              No handwritten chapters available yet for this course.
            </div>
          ) : (
            data.notes.map((note) => (
              <article key={note.id} className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-mono text-[#747B86]">
                    <span>{note.scope.toUpperCase()} NOTEBOOK</span>
                    <span className="text-[#142B50] font-semibold">
                      {note.is_paid === 0
                        ? 'Free'
                        : note.unlocked
                          ? 'Unlocked'
                          : note.pending_payment
                            ? 'Pending Verification'
                            : `₹${note.price_inr}`}
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#142B50]">{note.title}</h3>
                  <p className="text-xs sm:text-sm text-[#747B86] leading-relaxed">{note.description}</p>
                  {note.unlocked && note.student_state && (
                    <p className="text-[11px] font-mono text-[#747B86] pt-1">
                      {note.notebook_data?.pages?.length || 1} pages · {note.student_state.bookmarks.length} bookmarked ·{' '}
                      {note.student_state.completed ? 'Completed' : `Last read Page ${note.student_state.last_page}`}
                    </p>
                  )}
                </div>

                <div className="pt-4 border-t border-[#DDE1EA] flex flex-wrap items-center gap-2.5">
                  {note.unlocked ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setReadingNote(note)}
                        className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                      >
                        <BookMarked className="w-3.5 h-3.5" aria-hidden="true" />
                        Open Handwritten Notebook
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadNotePdf(note)}
                        className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        PDF
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenNotesTab(courseId)}
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                    >
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      {note.pending_payment ? 'View Pending Verification' : `Unlock via UPI (₹${note.price_inr})`}
                    </button>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      )}

      {/* TAB 5: PRACTICE EXERCISES & SAFE SANDBOX */}
      {workspaceTab === 'practice' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="neu-inset p-1 rounded-xl flex items-center gap-1">
              {(['All', 'Beginner', 'Intermediate', 'Advanced'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficultyFilter(lvl)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                    difficultyFilter === lvl ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
            <span className="text-xs font-mono text-[#747B86]">
              {filteredExercises.length} exercise(s)
            </span>
          </div>

          {filteredExercises.length === 0 ? (
            <div className="neu-card-static rounded-3xl p-10 text-center text-sm text-[#747B86]">
              No practice labs match this difficulty filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-4 space-y-2.5">
                {filteredExercises.map((ex) => {
                  const selected = activeExercise?.id === ex.id;
                  return (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => setSelectedExerciseId(ex.id)}
                      className={`w-full text-left p-4 rounded-2xl transition-all space-y-1.5 ${
                        selected ? 'neu-btn-primary' : 'neu-card'
                      }`}
                    >
                      <div
                        className={`flex items-center justify-between gap-2 text-[11px] font-mono ${
                          selected ? 'text-white/80' : 'text-[#747B86]'
                        }`}
                      >
                        <span>{ex.difficulty}</span>
                        <span>{ex.submission ? 'Submitted' : ex.sandbox_type.toUpperCase()}</span>
                      </div>
                      <p className={`text-sm font-semibold ${selected ? 'text-white' : 'text-[#142B50]'}`}>{ex.title}</p>
                    </button>
                  );
                })}
              </div>

              <div className="lg:col-span-8">
                {activeExercise && (
                  <SafeCodeSandbox
                    exercise={activeExercise}
                    onSubmitted={() => loadCourse(activeLessonId)}
                    onNotify={onNotify}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 6: ASSESSMENTS & PROJECT BRIEFS */}
      {workspaceTab === 'assessments' && (
        <div className="space-y-8">
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-[#142B50]">Module & Final Assessments</h2>
                <p className="text-xs text-[#747B86]">
                  Switch between Practice Mode (unlimited review) and Graded Mode (counts toward roadmap stage gates).
                </p>
              </div>
              <div className="neu-inset p-1 rounded-xl flex items-center gap-1">
                {(['graded', 'practice'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setAssessmentMode(m);
                      setLastAttemptFeedback(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs capitalize ${
                      assessmentMode === m ? 'neu-btn-primary font-semibold' : 'text-[#747B86]'
                    }`}
                  >
                    {m} Mode
                  </button>
                ))}
              </div>
            </div>

            {data.assessments.length === 0 ? (
              <div className="neu-card-static rounded-2xl p-8 text-center text-xs text-[#747B86]">
                No assessments configured for this course.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-4 space-y-2.5">
                  {data.assessments.map((a) => {
                    const active = activeAssessment?.id === a.id;
                    const gradedAttempts = (a.attempts || []).filter((att) => att.mode === 'graded');
                    const best = gradedAttempts.reduce<number | null>((acc, att) => {
                      const val = att.final_score ?? att.objective_score;
                      if (val === null || val === undefined) return acc;
                      return acc === null || val > acc ? val : acc;
                    }, null);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setActiveAssessmentId(a.id);
                          setAssessmentAnswers({});
                          setLastAttemptFeedback(null);
                        }}
                        className={`w-full text-left p-4 rounded-2xl transition-all space-y-1.5 ${
                          active ? 'neu-btn-primary' : 'neu-card'
                        }`}
                      >
                        <div
                          className={`flex items-center justify-between gap-2 text-[11px] font-mono ${
                            active ? 'text-white/80' : 'text-[#747B86]'
                          }`}
                        >
                          <span>{a.assessment_type.replace('_', ' ').toUpperCase()}</span>
                          <div className="flex items-center gap-1.5">
                            {a.badge && (
                              <span className="px-1.5 py-0.5 rounded bg-[#D6AD55] text-[#0B1930] text-[9px] font-bold">
                                {a.badge}
                              </span>
                            )}
                            <span>Pass {a.passing_score}%</span>
                          </div>
                        </div>
                        <p className={`text-sm font-semibold ${active ? 'text-white' : 'text-[#142B50]'}`}>{a.title}</p>
                        <p className={`text-[11px] font-mono ${active ? 'text-white/75' : 'text-[#747B86]'}`}>
                          Graded Attempts: {gradedAttempts.length}/{a.max_attempts}
                          {a.duration_minutes ? ` · ${a.duration_minutes}m` : ''}
                          {best !== null ? ` · Best ${best}%` : ''}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {activeAssessment && (() => {
                  const activeQuestions = displayedSession ? displayedSession.questions : activeAssessment.questions;
                  const winState = activeAssessment.window_state || 'open';
                  const hasStartedOrUntimed =
                    Boolean(displayedSession) || !(activeAssessment.duration_minutes && activeAssessment.duration_minutes > 0);
                  return (
                    <div className="lg:col-span-8 neu-card-static rounded-3xl p-6 space-y-5">
                      <div className="border-b border-[#DDE1EA] pb-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#747B86]">
                          <span>
                            {assessmentMode === 'practice' ? 'PRACTICE MODE' : 'GRADED ASSESSMENT'} ·{' '}
                            {activeQuestions.length} Question(s)
                            {activeAssessment.negative_marking_pct ? ` · -${activeAssessment.negative_marking_pct}% negative marking` : ''}
                          </span>
                          {displayedSession && (
                            <span className="px-2.5 py-0.5 rounded bg-[#142B50] text-white text-[10px] font-bold flex items-center gap-1">
                              <Clock className="w-3 h-3" aria-hidden="true" />
                              {remainingSeconds !== null
                                ? `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')} left`
                                : `Locked v${displayedSession.assessment_version}`}
                            </span>
                          )}
                        </div>
                        <h3 className="font-display text-xl font-bold text-[#142B50]">{activeAssessment.title}</h3>
                        <p className="text-xs text-[#747B86]">{activeAssessment.description}</p>
                        {activeAssessment.instructions && (
                          <p className="text-xs text-[#252A32] neu-inset rounded-xl px-3 py-2">
                            {activeAssessment.instructions}
                          </p>
                        )}
                        {(activeAssessment.available_from || activeAssessment.available_until) && (
                          <p className="text-[11px] font-mono text-[#747B86] flex items-center gap-1.5">
                            <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                            Window ({winState.toUpperCase()}):{' '}
                            {activeAssessment.available_from ? formatDateShort(activeAssessment.available_from) : 'Anytime'} →{' '}
                            {activeAssessment.available_until ? formatDateShort(activeAssessment.available_until) : 'No deadline'}
                          </p>
                        )}
                      </div>

                      {winState !== 'open' ? (
                        <div className="neu-inset rounded-2xl p-6 text-center text-xs text-[#747B86] space-y-1">
                          <p className="text-sm font-semibold text-[#142B50]">
                            {winState === 'upcoming' ? 'Exam Window Not Yet Open' : 'Exam Window Closed'}
                          </p>
                          <p>
                            {winState === 'upcoming'
                              ? `Scheduled to open on ${formatDateShort(activeAssessment.available_from)}.`
                              : 'Submissions for this assessment window are now closed.'}
                          </p>
                        </div>
                      ) : !displayedSession && (activeAssessment.duration_minutes || 0) > 0 ? (
                        <div className="neu-inset rounded-2xl p-6 space-y-3 text-center">
                          <p className="text-sm font-semibold text-[#142B50]">
                            Timed Assessment ({activeAssessment.duration_minutes} minutes)
                          </p>
                          <p className="text-xs text-[#747B86] max-w-md mx-auto">
                            Starting locks an immutable question snapshot for your attempt so mid-exam curriculum updates never interrupt your session.
                          </p>
                          <button
                            type="button"
                            disabled={startingSession}
                            onClick={handleStartExamSession}
                            className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                          >
                            {startingSession ? 'Locking Exam Session...' : `Start ${assessmentMode === 'practice' ? 'Practice' : 'Timed Exam'}`}
                          </button>
                        </div>
                      ) : (
                        <form onSubmit={handleSubmitAssessment} className="space-y-5">
                          {!displayedSession && (
                            <div className="flex items-center justify-between gap-3 neu-inset rounded-xl px-4 py-2.5 text-xs">
                              <span className="text-[#747B86]">
                                Lock an immutable snapshot session or submit directly below.
                              </span>
                              <button
                                type="button"
                                disabled={startingSession}
                                onClick={handleStartExamSession}
                                className="neu-btn-secondary px-3 py-1 rounded-lg text-[11px]"
                              >
                                {startingSession ? 'Starting...' : 'Lock Session'}
                              </button>
                            </div>
                          )}

                          {activeQuestions.map((q, idx) => {
                            const fb = lastAttemptFeedback?.questionFeedback.find((f) => f.id === q.id);
                            return (
                              <div key={q.id} className="neu-inset rounded-2xl p-4 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                  <p className="text-sm font-medium text-[#142B50]">
                                    {idx + 1}. {q.prompt}
                                  </p>
                                  <span className="text-[11px] font-mono text-[#747B86] shrink-0">
                                    {q.topicTag} · {q.points}pt
                                  </span>
                                </div>

                                {q.type === 'mcq' && q.options && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {q.options.map((opt, oIdx) => (
                                      <label
                                        key={oIdx}
                                        className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs cursor-pointer ${
                                          assessmentAnswers[q.id] === oIdx
                                            ? 'neu-btn-primary font-semibold'
                                            : 'neu-btn-secondary text-[#252A32]'
                                        }`}
                                      >
                                        <input
                                          type="radio"
                                          name={`ass-${activeAssessment.id}-${q.id}`}
                                          checked={assessmentAnswers[q.id] === oIdx}
                                          onChange={() => setAssessmentAnswers((prev) => ({ ...prev, [q.id]: oIdx }))}
                                          className="accent-[#142B50]"
                                        />
                                        <span>{opt}</span>
                                      </label>
                                    ))}
                                  </div>
                                )}

                                {q.type === 'multi_select' && q.options && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {q.options.map((opt, oIdx) => {
                                      const selectedArr = Array.isArray(assessmentAnswers[q.id])
                                        ? (assessmentAnswers[q.id] as number[])
                                        : [];
                                      const checked = selectedArr.includes(oIdx);
                                      return (
                                        <label
                                          key={oIdx}
                                          className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs cursor-pointer ${
                                            checked ? 'neu-btn-primary font-semibold' : 'neu-btn-secondary text-[#252A32]'
                                          }`}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() => {
                                              const next = checked
                                                ? selectedArr.filter((i) => i !== oIdx)
                                                : [...selectedArr, oIdx];
                                              setAssessmentAnswers((prev) => ({ ...prev, [q.id]: next }));
                                            }}
                                            className="accent-[#142B50]"
                                          />
                                          <span>{opt}</span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                )}

                                {q.type === 'true_false' && (
                                  <div className="flex gap-3">
                                    {[true, false].map((val) => (
                                      <label
                                        key={String(val)}
                                        className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs cursor-pointer ${
                                          assessmentAnswers[q.id] === val
                                            ? 'neu-btn-primary font-semibold'
                                            : 'neu-btn-secondary text-[#252A32]'
                                        }`}
                                      >
                                        <input
                                          type="radio"
                                          name={`ass-${activeAssessment.id}-${q.id}`}
                                          checked={assessmentAnswers[q.id] === val}
                                          onChange={() => setAssessmentAnswers((prev) => ({ ...prev, [q.id]: val }))}
                                          className="accent-[#142B50]"
                                        />
                                        <span>{val ? 'True' : 'False'}</span>
                                      </label>
                                    ))}
                                  </div>
                                )}

                                {q.type === 'fill_blank' && (
                                  <input
                                    type="text"
                                    value={String(assessmentAnswers[q.id] || '')}
                                    onChange={(e) => setAssessmentAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                    placeholder="Type the exact answer..."
                                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                                  />
                                )}

                                {q.type === 'matching' && q.pairs && (
                                  <div className="space-y-2">
                                    {q.pairs.map((pair, pIdx) => {
                                      const currentMap =
                                        typeof assessmentAnswers[q.id] === 'object' && assessmentAnswers[q.id]
                                          ? (assessmentAnswers[q.id] as Record<string, string>)
                                          : {};
                                      const rightChoices = q.rightOptions || q.pairs!.map((p) => p.right).filter(Boolean);
                                      return (
                                        <div key={pIdx} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                                          <span className="text-xs text-[#142B50] font-medium">{pair.left}</span>
                                          <select
                                            value={currentMap[pair.left] || ''}
                                            onChange={(e) =>
                                              setAssessmentAnswers((prev) => ({
                                                ...prev,
                                                [q.id]: { ...currentMap, [pair.left]: e.target.value },
                                              }))
                                            }
                                            className="neu-input px-3 py-1.5 rounded-xl text-xs"
                                          >
                                            <option value="">Select match...</option>
                                            {rightChoices.map((rc) => (
                                              <option key={rc} value={rc}>
                                                {rc}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {(q.type === 'short_answer' ||
                                  q.type === 'long_answer' ||
                                  q.type === 'code' ||
                                  q.type === 'practical') && (
                                  <textarea
                                    rows={q.type === 'long_answer' || q.type === 'code' ? 5 : 3}
                                    value={
                                      assessmentAnswers[q.id] !== undefined
                                        ? String(assessmentAnswers[q.id])
                                        : q.type === 'code' && q.starterCode
                                          ? q.starterCode
                                          : ''
                                    }
                                    onChange={(e) => setAssessmentAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                    placeholder={
                                      q.type === 'code'
                                        ? 'Write your code implementation...'
                                        : 'Write a concise, clear technical explanation...'
                                    }
                                    className={`neu-input w-full px-3 py-2 rounded-xl text-xs ${
                                      q.type === 'code' ? 'font-mono' : ''
                                    }`}
                                  />
                                )}

                                {fb && (
                                  <div
                                    className={`rounded-xl px-3 py-2 text-xs border ${
                                      fb.correct === true
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                        : fb.correct === false
                                          ? 'border-red-200 bg-red-50 text-red-900'
                                          : 'border-[#DDE1EA] bg-white text-[#252A32]'
                                    }`}
                                  >
                                    <span className="font-semibold">
                                      {fb.correct === true ? 'Correct: ' : fb.correct === false ? 'Needs Review: ' : 'Submitted for Mentor Review: '}
                                    </span>
                                    {fb.explanation}
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {lastAttemptFeedback && lastAttemptFeedback.resultsPublished === false && (
                            <div className="neu-inset rounded-2xl p-4 text-xs text-[#142B50]">
                              Your answers are safely recorded. Official scores and feedback will be shown here once your instructor publishes results.
                            </div>
                          )}

                          {lastAttemptFeedback && lastAttemptFeedback.weakTopics.length > 0 && (
                            <div className="neu-inset rounded-2xl p-4 text-xs space-y-1">
                              <p className="font-semibold text-[#142B50]">Topics Recommended for Revision</p>
                              <p className="text-[#747B86]">{lastAttemptFeedback.weakTopics.join(', ')}</p>
                            </div>
                          )}

                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={submittingAssessment || !hasStartedOrUntimed}
                              className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                            >
                              {submittingAssessment ? 'Grading...' : `Submit ${assessmentMode === 'practice' ? 'Practice' : 'Graded'} Attempt`}
                            </button>
                          </div>
                        </form>
                      )}

                      {activeAssessment.attempts && activeAssessment.attempts.length > 0 && (
                        <div className="border-t border-[#DDE1EA] pt-4 space-y-2">
                          <p className="text-xs font-mono text-[#747B86]">RECENT ATTEMPTS</p>
                          <div className="space-y-2">
                            {activeAssessment.attempts.slice(0, 4).map((att) => (
                              <div key={att.id} className="neu-inset rounded-xl px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[#142B50] font-mono font-medium">
                                  {att.mode.toUpperCase()} ·{' '}
                                  {att.results_published === 0
                                    ? 'Result Pending Admin Release'
                                    : `Objective ${att.objective_score ?? '—'}%${
                                        att.final_score !== null ? ` · Final ${att.final_score}%` : ''
                                      }`}
                                  {att.subjective_status === 'pending_grading' ? ' · Awaiting Mentor Grade' : ''}
                                </span>
                                <span className="text-[#747B86] font-mono">{formatDateShort(att.created_at)}</span>
                                {att.mentor_feedback && (
                                  <p className="w-full text-[#747B86] pt-1">Mentor: {att.mentor_feedback}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <div>
              <h2 className="font-display text-xl font-bold text-[#142B50]">Guided Course Project Briefs</h2>
              <p className="text-xs text-[#747B86]">
                Build real portfolio deliverables aligned with this course and submit them directly to My Projects.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {data.projectBriefs.map((pb) => (
                <article key={pb.id} className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#747B86]">
                      <span className="px-2 py-0.5 rounded bg-[#142B50]/10 text-[#142B50] font-semibold">{pb.level}</span>
                      <span>Est. ~{pb.estimated_hours} hrs</span>
                    </div>
                    <h3 className="font-display text-lg font-bold text-[#142B50]">{pb.title}</h3>
                    <p className="text-xs sm:text-sm text-[#747B86] leading-relaxed">{pb.objective}</p>
                    <div className="neu-inset rounded-xl p-3 space-y-1.5 text-xs">
                      <p className="font-mono text-[11px] text-[#747B86]">MILESTONES</p>
                      <ul className="list-disc pl-4 space-y-1 text-[#252A32]">
                        {pb.milestones.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    </div>
                    <p className="text-[11px] font-mono text-[#747B86]">Tools: {pb.tools.join(' · ')}</p>
                  </div>

                  {onStartProjectBrief && (
                    <button
                      type="button"
                      onClick={() => onStartProjectBrief(pb, courseId)}
                      className="neu-btn-primary w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold"
                    >
                      <FolderGit2 className="w-4 h-4" aria-hidden="true" />
                      Start Project Brief in My Projects
                    </button>
                  )}
                </article>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Handwritten Notebook Viewer Modal */}
      {readingNote && (
        <HandwrittenNotebookViewer
          note={{ ...readingNote, course_title: data.course.title }}
          onClose={() => setReadingNote(null)}
          onDownloadPdf={() => handleDownloadNotePdf(readingNote)}
          onStateUpdated={handleNoteStateUpdated}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
