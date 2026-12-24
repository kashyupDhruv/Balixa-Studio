import React, { useState } from 'react';
import { Eye, Plus, Trash2, X } from 'lucide-react';
import { apiJson } from '../../lib/api';
import type {
  AssessmentItem,
  AssessmentQuestion,
  AssessmentQuestionType,
  ModuleItem,
  PublishStatus,
} from '../../shared/types';
import { ModalPortal } from '../ModalPortal';

interface ExamBuilderModalProps {
  courseId: number;
  modules: ModuleItem[];
  assessment?: AssessmentItem | null;
  onClose: () => void;
  onSaved: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

const QUESTION_TYPES: Array<{ value: AssessmentQuestionType; label: string }> = [
  { value: 'mcq', label: 'Multiple Choice (Single)' },
  { value: 'multi_select', label: 'Multi-Select Checkboxes' },
  { value: 'true_false', label: 'True / False' },
  { value: 'fill_blank', label: 'Fill in the Blank' },
  { value: 'short_answer', label: 'Short Answer (Mentor Graded)' },
  { value: 'long_answer', label: 'Long Essay Answer (Mentor Graded)' },
  { value: 'matching', label: 'Match the Following' },
  { value: 'code', label: 'Code Submission' },
  { value: 'practical', label: 'Practical Lab Deliverable' },
];

function createEmptyQuestion(idx: number): AssessmentQuestion {
  return {
    id: `q-${Date.now()}-${idx}`,
    type: 'mcq',
    topicTag: 'Core Concept',
    prompt: '',
    options: ['Option A', 'Option B', 'Option C', 'Option D'],
    correctIndex: 0,
    correctIndices: [0],
    correctBool: true,
    acceptedAnswers: [''],
    pairs: [
      { left: 'Concept A', right: 'Definition A' },
      { left: 'Concept B', right: 'Definition B' },
    ],
    starterCode: '',
    explanation: '',
    points: 2,
  };
}

export const ExamBuilderModal: React.FC<ExamBuilderModalProps> = ({
  courseId,
  modules,
  assessment,
  onClose,
  onSaved,
  onNotify,
}) => {
  const [title, setTitle] = useState(assessment?.title || '');
  const [assessmentType, setAssessmentType] = useState<AssessmentItem['assessment_type']>(
    assessment?.assessment_type || 'module_test'
  );
  const [moduleId, setModuleId] = useState(assessment?.module_id ? String(assessment.module_id) : '');
  const [description, setDescription] = useState(assessment?.description || '');
  const [instructions, setInstructions] = useState(
    assessment?.instructions || 'Read every question carefully before submitting.'
  );
  const [passingScore, setPassingScore] = useState(String(assessment?.passing_score ?? 60));
  const [maxAttempts, setMaxAttempts] = useState(String(assessment?.max_attempts ?? 3));
  const [durationMinutes, setDurationMinutes] = useState(String(assessment?.duration_minutes ?? 30));
  const [negativeMarkingPct, setNegativeMarkingPct] = useState(String(assessment?.negative_marking_pct ?? 0));
  const [randomizeQuestions, setRandomizeQuestions] = useState(Boolean(assessment?.randomize_questions));
  const [randomizeOptions, setRandomizeOptions] = useState(Boolean(assessment?.randomize_options));
  const [allowPracticeMode, setAllowPracticeMode] = useState(assessment ? assessment.allow_practice_mode !== 0 : true);
  const [resultsPublished, setResultsPublished] = useState(assessment ? assessment.results_published !== 0 : true);
  const [availableFrom, setAvailableFrom] = useState(assessment?.available_from ? assessment.available_from.slice(0, 16) : '');
  const [availableUntil, setAvailableUntil] = useState(assessment?.available_until ? assessment.available_until.slice(0, 16) : '');
  const [publishStatus, setPublishStatus] = useState<PublishStatus>(
    assessment?.publish_status || (assessment?.is_published === 0 ? 'draft' : 'published')
  );
  const [scheduledAt, setScheduledAt] = useState(assessment?.scheduled_at ? assessment.scheduled_at.slice(0, 16) : '');
  const [notifyStudents, setNotifyStudents] = useState(!assessment);
  const [previewMode, setPreviewMode] = useState(false);

  const [questions, setQuestions] = useState<AssessmentQuestion[]>(
    assessment?.questions && assessment.questions.length > 0
      ? assessment.questions
      : [createEmptyQuestion(1)]
  );
  const [saving, setSaving] = useState(false);

  const updateQuestion = (index: number, patch: Partial<AssessmentQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      onNotify('Exam or quiz title is required.', 'err');
      return;
    }
    const validQuestions = questions.filter((q) => q.prompt.trim().length > 0);
    if (validQuestions.length === 0) {
      onNotify('Add at least one question with a prompt.', 'err');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        moduleId: moduleId ? Number(moduleId) : null,
        title: title.trim(),
        assessmentType,
        description: description.trim(),
        instructions: instructions.trim(),
        passingScore: Number(passingScore) || 60,
        maxAttempts: Number(maxAttempts) || 3,
        durationMinutes: Math.max(0, Number(durationMinutes) || 0),
        negativeMarkingPct: Math.max(0, Math.min(100, Number(negativeMarkingPct) || 0)),
        randomizeQuestions,
        randomizeOptions,
        allowPracticeMode,
        resultsPublished,
        availableFrom: availableFrom ? new Date(availableFrom).toISOString() : null,
        availableUntil: availableUntil ? new Date(availableUntil).toISOString() : null,
        publishStatus,
        scheduledAt: publishStatus === 'scheduled' && scheduledAt ? new Date(scheduledAt).toISOString() : null,
        notifyStudents,
        questions: validQuestions,
      };

      if (assessment) {
        await apiJson(`/api/admin/assessments/${assessment.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('Exam & question bank updated.', 'ok');
      } else {
        await apiJson(`/api/admin/courses/${courseId}/assessments`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('New exam created.', 'ok');
      }
      onSaved();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save exam.', 'err');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Exam and Quiz Builder"
        className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
      >
        <form
          onSubmit={handleSave}
          className="liquid-glass-floating bx-modal-enter w-full max-w-4xl rounded-3xl p-6 my-auto space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DDE1EA] pb-4">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#747B86]">
                CENTRAL EXAM &amp; QUIZ BUILDER
              </p>
              <h3 className="font-display text-lg font-bold text-[#142B50] mt-0.5">
                {assessment ? `Edit: ${assessment.title}` : 'Create Quiz or Timed Exam'}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewMode((v) => !v)}
                className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs"
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                {previewMode ? 'Back to Editor' : 'Preview Student Exam'}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close exam builder"
                className="neu-btn-secondary p-1.5 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {previewMode ? (
            <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1">
              <div className="neu-inset rounded-2xl p-5 space-y-2">
                <p className="text-[11px] font-mono text-[#747B86]">
                  {assessmentType.replace('_', ' ').toUpperCase()} · Pass {passingScore}% ·{' '}
                  {Number(durationMinutes) > 0 ? `${durationMinutes} min timed` : 'Untimed'}
                  {Number(negativeMarkingPct) > 0 ? ` · -${negativeMarkingPct}% negative marking` : ''}
                </p>
                <h4 className="font-display text-xl font-bold text-[#142B50]">{title || 'Untitled Exam'}</h4>
                {description && <p className="text-xs text-[#747B86]">{description}</p>}
                {instructions && (
                  <p className="text-xs text-[#252A32] border-t border-[#DDE1EA] pt-2">
                    Instructions: {instructions}
                  </p>
                )}
              </div>
              {questions.map((q, idx) => (
                <div key={q.id} className="neu-inset rounded-2xl p-4 space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <p className="text-sm font-semibold text-[#142B50]">
                      {idx + 1}. {q.prompt || '(No question text yet)'}
                    </p>
                    <span className="font-mono text-[#747B86] shrink-0">
                      {q.type} · {q.points}pt
                    </span>
                  </div>
                  {(q.type === 'mcq' || q.type === 'multi_select') && q.options && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                      {q.options.map((o, i) => (
                        <div key={i} className="px-3 py-1.5 rounded-lg bg-white border border-[#DDE1EA] text-[#252A32]">
                          {o}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-5 max-h-[68vh] overflow-y-auto pr-1">
              {/* Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-6">
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Assessment Title</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Module 02 Mastery Exam"
                    className="neu-input w-full px-3.5 py-2 rounded-xl text-sm"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Assessment Type</label>
                  <select
                    value={assessmentType}
                    onChange={(e) => setAssessmentType(e.target.value as AssessmentItem['assessment_type'])}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="chapter_quiz">Chapter Quiz</option>
                    <option value="module_test">Module Test</option>
                    <option value="final_exam">Final Exam</option>
                    <option value="practical_assignment">Practical Assignment</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Linked Module</label>
                  <select
                    value={moduleId}
                    onChange={(e) => setModuleId(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="">Course-wide</option>
                    {modules.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Description</label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Covers variables, closures, and async patterns"
                    className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Exam Instructions</label>
                  <input
                    type="text"
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Passing Score (%)</label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={passingScore}
                    onChange={(e) => setPassingScore(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Max Graded Attempts</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={maxAttempts}
                    onChange={(e) => setMaxAttempts(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Timer (min, 0=none)</label>
                  <input
                    type="number"
                    min={0}
                    max={360}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#142B50] mb-1">Negative Mark (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={negativeMarkingPct}
                    onChange={(e) => setNegativeMarkingPct(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>

              {/* Scheduling & Publication */}
              <div className="neu-inset rounded-2xl p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#142B50] mb-1">Publish Status</label>
                    <select
                      value={publishStatus}
                      onChange={(e) => setPublishStatus(e.target.value as PublishStatus)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="published">Published</option>
                      <option value="draft">Draft (Hidden)</option>
                      <option value="scheduled">Scheduled Publish</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                  {publishStatus === 'scheduled' && (
                    <div>
                      <label className="block text-xs font-semibold text-[#142B50] mb-1">Publish At (Local)</label>
                      <input
                        type="datetime-local"
                        value={scheduledAt}
                        onChange={(e) => setScheduledAt(e.target.value)}
                        className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-semibold text-[#142B50] mb-1">Exam Window Opens</label>
                    <input
                      type="datetime-local"
                      value={availableFrom}
                      onChange={(e) => setAvailableFrom(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#142B50] mb-1">Exam Window Closes</label>
                    <input
                      type="datetime-local"
                      value={availableUntil}
                      onChange={(e) => setAvailableUntil(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 text-xs text-[#252A32] pt-1">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={randomizeQuestions}
                      onChange={(e) => setRandomizeQuestions(e.target.checked)}
                      className="accent-[#142B50]"
                    />
                    Randomize Question Order
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={randomizeOptions}
                      onChange={(e) => setRandomizeOptions(e.target.checked)}
                      className="accent-[#142B50]"
                    />
                    Randomize Options
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={allowPracticeMode}
                      onChange={(e) => setAllowPracticeMode(e.target.checked)}
                      className="accent-[#142B50]"
                    />
                    Allow Practice Mode
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={resultsPublished}
                      onChange={(e) => setResultsPublished(e.target.checked)}
                      className="accent-[#142B50]"
                    />
                    Publish Results Immediately
                  </label>
                  {!assessment && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={notifyStudents}
                        onChange={(e) => setNotifyStudents(e.target.checked)}
                        className="accent-[#142B50]"
                      />
                      Notify Enrolled Students
                    </label>
                  )}
                </div>
              </div>

              {/* Question Bank Editor */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-sm font-bold text-[#142B50]">
                    Question Bank ({questions.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => setQuestions((prev) => [...prev, createEmptyQuestion(prev.length + 1)])}
                    className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add Question
                  </button>
                </div>

                {questions.map((q, qIdx) => (
                  <div key={q.id} className="neu-inset rounded-2xl p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[#142B50] font-bold">Question {qIdx + 1}</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={q.type}
                          onChange={(e) => {
                            const nextType = e.target.value as AssessmentQuestionType;
                            updateQuestion(qIdx, {
                              type: nextType,
                              options:
                                (nextType === 'mcq' || nextType === 'multi_select') && (!q.options || q.options.length === 0)
                                  ? ['Option A', 'Option B', 'Option C', 'Option D']
                                  : q.options,
                              pairs:
                                nextType === 'matching' && (!q.pairs || q.pairs.length === 0)
                                  ? [
                                      { left: 'Item 1', right: 'Match 1' },
                                      { left: 'Item 2', right: 'Match 2' },
                                    ]
                                  : q.pairs,
                            });
                          }}
                          aria-label={`Question ${qIdx + 1} type`}
                          className="neu-input px-2.5 py-1.5 rounded-lg text-xs"
                        >
                          {QUESTION_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={q.topicTag}
                          onChange={(e) => updateQuestion(qIdx, { topicTag: e.target.value })}
                          placeholder="Topic Tag"
                          className="neu-input w-28 px-2.5 py-1.5 rounded-lg text-xs"
                        />
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={q.points}
                          onChange={(e) => updateQuestion(qIdx, { points: Math.max(1, Number(e.target.value) || 1) })}
                          aria-label={`Question ${qIdx + 1} marks`}
                          className="neu-input w-16 px-2 py-1.5 rounded-lg text-xs font-mono"
                        />
                        {questions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setQuestions((prev) => prev.filter((_, idx) => idx !== qIdx))}
                            aria-label={`Remove question ${qIdx + 1}`}
                            className="p-1.5 text-red-700 hover:text-red-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      required
                      value={q.prompt}
                      onChange={(e) => updateQuestion(qIdx, { prompt: e.target.value })}
                      placeholder="Enter question prompt..."
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    />

                    {(q.type === 'mcq' || q.type === 'multi_select') && (
                      <div className="space-y-2">
                        <p className="text-[11px] text-[#747B86] font-medium">
                          {q.type === 'mcq'
                            ? 'Options (select the single correct answer):'
                            : 'Options (check all correct answers):'}
                        </p>
                        {(q.options || []).map((opt, oIdx) => {
                          const isSelected =
                            q.type === 'mcq'
                              ? q.correctIndex === oIdx
                              : (q.correctIndices || []).includes(oIdx);
                          return (
                            <div key={oIdx} className="flex items-center gap-2">
                              <input
                                type={q.type === 'mcq' ? 'radio' : 'checkbox'}
                                name={`correct-${q.id}`}
                                checked={isSelected}
                                onChange={() => {
                                  if (q.type === 'mcq') {
                                    updateQuestion(qIdx, { correctIndex: oIdx });
                                  } else {
                                    const current = new Set(q.correctIndices || []);
                                    if (current.has(oIdx)) current.delete(oIdx);
                                    else current.add(oIdx);
                                    updateQuestion(qIdx, { correctIndices: Array.from(current).sort((a, b) => a - b) });
                                  }
                                }}
                                className="accent-[#142B50]"
                              />
                              <input
                                type="text"
                                value={opt}
                                onChange={(e) => {
                                  const next = [...(q.options || [])];
                                  next[oIdx] = e.target.value;
                                  updateQuestion(qIdx, { options: next });
                                }}
                                className="neu-input flex-1 px-3 py-1.5 rounded-lg text-xs"
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {q.type === 'true_false' && (
                      <div className="flex items-center gap-4">
                        <span className="text-[#747B86] font-medium">Correct Answer:</span>
                        {[true, false].map((val) => (
                          <label key={String(val)} className="flex items-center gap-1.5 text-[#142B50] font-medium">
                            <input
                              type="radio"
                              name={`tf-${q.id}`}
                              checked={Boolean(q.correctBool) === val}
                              onChange={() => updateQuestion(qIdx, { correctBool: val })}
                              className="accent-[#142B50]"
                            />
                            {val ? 'True' : 'False'}
                          </label>
                        ))}
                      </div>
                    )}

                    {q.type === 'fill_blank' && (
                      <div>
                        <label className="block text-[11px] text-[#747B86] font-medium mb-1">
                          Accepted Answers (comma-separated, case-insensitive)
                        </label>
                        <input
                          type="text"
                          value={(q.acceptedAnswers || []).join(', ')}
                          onChange={(e) =>
                            updateQuestion(qIdx, {
                              acceptedAnswers: e.target.value
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                          placeholder="e.g. closure, lexical closure"
                          className="neu-input w-full px-3 py-1.5 rounded-lg text-xs"
                        />
                      </div>
                    )}

                    {q.type === 'matching' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-[#747B86] font-medium">
                            Matching Pairs (Left Term → Correct Right Match)
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateQuestion(qIdx, {
                                pairs: [...(q.pairs || []), { left: 'Term', right: 'Definition' }],
                              })
                            }
                            className="neu-btn-secondary px-2 py-1 rounded-lg text-[10px]"
                          >
                            + Pair
                          </button>
                        </div>
                        {(q.pairs || []).map((pair, pIdx) => (
                          <div key={pIdx} className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={pair.left}
                              onChange={(e) => {
                                const next = [...(q.pairs || [])];
                                next[pIdx] = { ...next[pIdx], left: e.target.value };
                                updateQuestion(qIdx, { pairs: next });
                              }}
                              placeholder="Left prompt"
                              className="neu-input px-2.5 py-1.5 rounded-lg text-xs"
                            />
                            <input
                              type="text"
                              value={pair.right}
                              onChange={(e) => {
                                const next = [...(q.pairs || [])];
                                next[pIdx] = { ...next[pIdx], right: e.target.value };
                                updateQuestion(qIdx, { pairs: next });
                              }}
                              placeholder="Right match"
                              className="neu-input px-2.5 py-1.5 rounded-lg text-xs"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {q.type === 'code' && (
                      <div>
                        <label className="block text-[11px] text-[#747B86] font-medium mb-1">
                          Starter Code Template (optional)
                        </label>
                        <textarea
                          rows={2}
                          value={q.starterCode || ''}
                          onChange={(e) => updateQuestion(qIdx, { starterCode: e.target.value })}
                          placeholder="function solve(input) { ... }"
                          className="neu-input w-full px-3 py-1.5 rounded-lg text-xs font-mono"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] text-[#747B86] font-medium mb-1">
                        Answer Key Explanation / Solution Note
                      </label>
                      <input
                        type="text"
                        value={q.explanation}
                        onChange={(e) => updateQuestion(qIdx, { explanation: e.target.value })}
                        placeholder="Shown to students when results are published or in Practice Mode..."
                        className="neu-input w-full px-3 py-1.5 rounded-lg text-xs"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-[#DDE1EA]">
            <button type="button" onClick={onClose} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Saving...' : assessment ? 'Save Exam Updates' : 'Create Assessment'}
            </button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
};
