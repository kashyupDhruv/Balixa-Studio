import React, { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Code2, FileText, RefreshCw } from 'lucide-react';
import { apiJson, formatDateShort } from '../../lib/api';
import type { AssessmentAttemptItem, AssessmentQuestion } from '../../shared/types';

interface AdminGradingAttempt extends AssessmentAttemptItem {
  questions: AssessmentQuestion[];
}

interface AdminGradingExercise {
  id: number;
  student_id: number;
  student_code: string;
  student_name: string;
  course_title: string;
  exercise_title: string;
  difficulty: string;
  submission_text: string;
  submission_code: string;
  status: 'submitted' | 'reviewed';
  score: number | null;
  mentor_feedback: string | null;
  updated_at: string;
}

interface AdminGradingAssignment {
  id: number;
  student_code: string;
  student_name: string;
  course_title: string;
  lesson_title: string;
  assignment_submission: string;
  assignment_score: number | null;
  mentor_feedback: string | null;
  updated_at: string;
}

interface AdminGradingViewProps {
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const AdminGradingView: React.FC<AdminGradingViewProps> = ({ onNotify }) => {
  const [attempts, setAttempts] = useState<AdminGradingAttempt[]>([]);
  const [exercises, setExercises] = useState<AdminGradingExercise[]>([]);
  const [lessonAssignments, setLessonAssignments] = useState<AdminGradingAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [queueTab, setQueueTab] = useState<'attempts' | 'exercises' | 'assignments'>('attempts');

  const [scoreInputs, setScoreInputs] = useState<Record<string, string>>({});
  const [feedbackInputs, setFeedbackInputs] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const loadQueue = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{
        attempts?: AdminGradingAttempt[];
        exercises?: AdminGradingExercise[];
        lessonAssignments?: AdminGradingAssignment[];
      }>('/api/admin/grading');
      const nextAttempts = Array.isArray(res?.attempts) ? res.attempts : [];
      const nextExercises = Array.isArray(res?.exercises) ? res.exercises : [];
      const nextLessonAssignments = Array.isArray(res?.lessonAssignments) ? res.lessonAssignments : [];
      setAttempts(nextAttempts);
      setExercises(nextExercises);
      setLessonAssignments(nextLessonAssignments);

      const nextScores: Record<string, string> = {};
      const nextFeedback: Record<string, string> = {};
      nextAttempts.forEach((a) => {
        nextScores[`att-${a.id}`] = String(a.final_score ?? a.objective_score ?? 80);
        nextFeedback[`att-${a.id}`] = a.mentor_feedback || '';
      });
      nextExercises.forEach((ex) => {
        nextScores[`ex-${ex.id}`] = String(ex.score ?? 85);
        nextFeedback[`ex-${ex.id}`] = ex.mentor_feedback || '';
      });
      nextLessonAssignments.forEach((la) => {
        nextScores[`la-${la.id}`] = String(la.assignment_score ?? 85);
        nextFeedback[`la-${la.id}`] = la.mentor_feedback || '';
      });
      setScoreInputs(nextScores);
      setFeedbackInputs(nextFeedback);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load grading queue.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitGrade = async (kind: 'attempt' | 'exercise' | 'lesson-assignment', id: number, key: string) => {
    setSavingKey(key);
    try {
      const numericScore = Number(scoreInputs[key] ?? 80);
      const feedback = feedbackInputs[key] ?? '';
      const payload =
        kind === 'attempt'
          ? { finalScore: numericScore, mentorFeedback: feedback }
          : { score: numericScore, mentorFeedback: feedback };
      await apiJson(`/api/admin/grading/${kind}/${id}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onNotify('Grade and feedback saved; student notified.', 'ok');
      await loadQueue();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save grade.', 'err');
    } finally {
      setSavingKey(null);
    }
  };

  const pendingAttempts = attempts.filter((a) => a.subjective_status === 'pending_grading').length;
  const pendingExercises = exercises.filter((e) => e.status === 'submitted').length;
  const pendingAssignments = lessonAssignments.filter((l) => l.assignment_score === null).length;

  return (
    <div className="space-y-6 bx-panel-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50]">Mentor Grading Queue</h1>
          <p className="text-sm text-[#747B86] mt-1">
            Review subjective assessment answers, practical sandbox submissions, and lesson assignments.
          </p>
        </div>

        <button
          type="button"
          onClick={loadQueue}
          className="neu-btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Refresh Queue
        </button>
      </div>

      <div className="neu-inset p-1.5 rounded-2xl flex flex-wrap gap-1.5 w-fit max-w-full">
        <button
          type="button"
          onClick={() => setQueueTab('attempts')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs transition-all ${
            queueTab === 'attempts' ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
          }`}
        >
          <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
          Subjective Assessments ({pendingAttempts} pending / {attempts.length})
        </button>
        <button
          type="button"
          onClick={() => setQueueTab('exercises')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs transition-all ${
            queueTab === 'exercises' ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
          }`}
        >
          <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
          Practical Labs ({pendingExercises} pending / {exercises.length})
        </button>
        <button
          type="button"
          onClick={() => setQueueTab('assignments')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs transition-all ${
            queueTab === 'assignments' ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
          }`}
        >
          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
          Lesson Assignments ({pendingAssignments} pending / {lessonAssignments.length})
        </button>
      </div>

      {loading ? (
        <div className="h-64 rounded-3xl neu-card-static animate-pulse" />
      ) : queueTab === 'attempts' ? (
        attempts.length === 0 ? (
          <div className="neu-card-static rounded-3xl p-10 text-center text-sm text-[#747B86]">
            No graded assessments awaiting subjective review.
          </div>
        ) : (
          <div className="space-y-4">
            {attempts.map((att) => {
              const key = `att-${att.id}`;
              const subjectiveQs = (att.questions || []).filter(
                (q) => q.type === 'short_answer' || q.type === 'practical'
              );
              return (
                <article key={att.id} className="neu-card-static rounded-3xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DDE1EA] pb-3">
                    <div>
                      <p className="text-xs font-mono text-[#747B86]">
                        {att.student_name} ({att.student_code}) · {att.course_title}
                      </p>
                      <h2 className="font-display text-lg font-bold text-[#142B50] mt-0.5">{att.assessment_title}</h2>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-mono">
                      <span className="neu-inset px-3 py-1 rounded-lg text-[#142B50] font-semibold">
                        Objective: {att.objective_score ?? 0}%
                      </span>
                      <span
                        className={`px-3 py-1 rounded-lg font-semibold ${
                          att.subjective_status === 'graded'
                            ? 'bg-[#142B50] text-white'
                            : 'border border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {att.subjective_status === 'graded' ? `Final: ${att.final_score}%` : 'Pending Grading'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {(subjectiveQs.length > 0 ? subjectiveQs : att.questions || []).map((q) => (
                      <div key={q.id} className="neu-inset rounded-2xl p-4 space-y-1.5 text-xs">
                        <p className="font-semibold text-[#142B50]">
                          [{q.topicTag}] {q.prompt}
                        </p>
                        <p className="text-[#252A32] whitespace-pre-wrap">
                          Answer: {String(att.answers?.[q.id] ?? '— No response —')}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end pt-2">
                    <div className="sm:col-span-3">
                      <label htmlFor={`score-${key}`} className="block text-[11px] font-mono font-semibold text-[#142B50] mb-1">
                        Final Score (0–100)
                      </label>
                      <input
                        id={`score-${key}`}
                        type="number"
                        min={0}
                        max={100}
                        value={scoreInputs[key] ?? '80'}
                        onChange={(e) => setScoreInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                        className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <label htmlFor={`fb-${key}`} className="block text-[11px] font-mono font-semibold text-[#142B50] mb-1">
                        Mentor Feedback
                      </label>
                      <input
                        id={`fb-${key}`}
                        type="text"
                        value={feedbackInputs[key] ?? ''}
                        onChange={(e) => setFeedbackInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                        placeholder="Constructive review notes..."
                        className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="button"
                        disabled={savingKey === key}
                        onClick={() => submitGrade('attempt', att.id, key)}
                        className="neu-btn-primary w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {savingKey === key ? 'Saving...' : 'Save Grade'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : queueTab === 'exercises' ? (
        exercises.length === 0 ? (
          <div className="neu-card-static rounded-3xl p-10 text-center text-sm text-[#747B86]">
            No practical lab submissions yet.
          </div>
        ) : (
          <div className="space-y-4">
            {exercises.map((ex) => {
              const key = `ex-${ex.id}`;
              return (
                <article key={ex.id} className="neu-card-static rounded-3xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#DDE1EA] pb-3">
                    <div>
                      <p className="text-xs font-mono text-[#747B86]">
                        {ex.student_name} ({ex.student_code}) · {ex.course_title} · {ex.difficulty}
                      </p>
                      <h2 className="font-display text-lg font-bold text-[#142B50]">{ex.exercise_title}</h2>
                    </div>
                    <span className="font-mono text-xs font-semibold text-[#142B50]">
                      {ex.status === 'reviewed' ? `Reviewed (${ex.score}%)` : `Submitted · ${formatDateShort(ex.updated_at)}`}
                    </span>
                  </div>

                  {ex.submission_text && (
                    <div className="neu-inset rounded-2xl p-4 text-xs text-[#252A32] whitespace-pre-wrap">
                      {ex.submission_text}
                    </div>
                  )}
                  {ex.submission_code && (
                    <pre className="neu-inset rounded-2xl p-4 overflow-x-auto text-xs font-mono text-[#142B50]">
                      <code>{ex.submission_code}</code>
                    </pre>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-3">
                      <label htmlFor={`score-${key}`} className="block text-[11px] font-mono font-semibold text-[#142B50] mb-1">
                        Lab Score (0–100)
                      </label>
                      <input
                        id={`score-${key}`}
                        type="number"
                        min={0}
                        max={100}
                        value={scoreInputs[key] ?? '85'}
                        onChange={(e) => setScoreInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                        className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <label htmlFor={`fb-${key}`} className="block text-[11px] font-mono font-semibold text-[#142B50] mb-1">
                        Mentor Feedback
                      </label>
                      <input
                        id={`fb-${key}`}
                        type="text"
                        value={feedbackInputs[key] ?? ''}
                        onChange={(e) => setFeedbackInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                        placeholder="Code review comments..."
                        className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="button"
                        disabled={savingKey === key}
                        onClick={() => submitGrade('exercise', ex.id, key)}
                        className="neu-btn-primary w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {savingKey === key ? 'Saving...' : 'Save Review'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : lessonAssignments.length === 0 ? (
        <div className="neu-card-static rounded-3xl p-10 text-center text-sm text-[#747B86]">
          No lesson assignment responses submitted yet.
        </div>
      ) : (
        <div className="space-y-4">
          {lessonAssignments.map((la) => {
            const key = `la-${la.id}`;
            return (
              <article key={la.id} className="neu-card-static rounded-3xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#DDE1EA] pb-3">
                  <div>
                    <p className="text-xs font-mono text-[#747B86]">
                      {la.student_name} ({la.student_code}) · {la.course_title}
                    </p>
                    <h2 className="font-display text-lg font-bold text-[#142B50]">{la.lesson_title}</h2>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[#142B50]">
                    {la.assignment_score !== null ? `Scored ${la.assignment_score}%` : `Submitted · ${formatDateShort(la.updated_at)}`}
                  </span>
                </div>

                <div className="neu-inset rounded-2xl p-4 text-xs text-[#252A32] whitespace-pre-wrap">
                  {la.assignment_submission}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-3">
                    <label htmlFor={`score-${key}`} className="block text-[11px] font-mono font-semibold text-[#142B50] mb-1">
                      Score (0–100)
                    </label>
                    <input
                      id={`score-${key}`}
                      type="number"
                      min={0}
                      max={100}
                      value={scoreInputs[key] ?? '85'}
                      onChange={(e) => setScoreInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div className="sm:col-span-6">
                    <label htmlFor={`fb-${key}`} className="block text-[11px] font-mono font-semibold text-[#142B50] mb-1">
                      Mentor Feedback
                    </label>
                    <input
                      id={`fb-${key}`}
                      type="text"
                      value={feedbackInputs[key] ?? ''}
                      onChange={(e) => setFeedbackInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                      placeholder="Feedback on assignment..."
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      disabled={savingKey === key}
                      onClick={() => submitGrade('lesson-assignment', la.id, key)}
                      className="neu-btn-primary w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {savingKey === key ? 'Saving...' : 'Save Score'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
