import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookmarkCheck,
  CalendarDays,
  CheckCircle2,
  Circle,
  Clock,
  Plus,
  Trash2,
} from 'lucide-react';
import { apiJson } from '../../lib/api';
import { computeStudyPlannerStats } from '../../shared/rules';
import type { CourseItem, StudyPlanItem } from '../../shared/types';

const DAYS_OF_WEEK: Array<StudyPlanItem['day_of_week']> = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface StudyPlannerViewProps {
  courses: CourseItem[];
  weakTopics: string[];
  bookmarkedNotesCount: number;
  pendingAssessments: number;
  nextRecommendedLesson: {
    lesson_id: number;
    lesson_title: string;
    course_id: number;
    course_title: string;
  } | null;
  onOpenCourse: (courseId: number) => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const StudyPlannerView: React.FC<StudyPlannerViewProps> = ({
  courses,
  weakTopics,
  bookmarkedNotesCount,
  pendingAssessments,
  nextRecommendedLesson,
  onOpenCourse,
  onNotify,
}) => {
  const [plans, setPlans] = useState<StudyPlanItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [dayOfWeek, setDayOfWeek] = useState<StudyPlanItem['day_of_week']>('Mon');
  const [courseId, setCourseId] = useState<string>(courses[0] ? String(courses[0].id) : '');
  const [focusTopic, setFocusTopic] = useState('');
  const [targetMinutes, setTargetMinutes] = useState('45');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadPlans = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ plans: StudyPlanItem[] }>('/api/student/study-plans');
      setPlans(res.plans);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load weekly study plan.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlans();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stats = useMemo(() => computeStudyPlannerStats(plans), [plans]);

  const handleAddPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!focusTopic.trim()) return;
    setSaving(true);
    try {
      await apiJson('/api/student/study-plans', {
        method: 'POST',
        body: JSON.stringify({
          courseId: courseId ? Number(courseId) : null,
          dayOfWeek,
          focusTopic: focusTopic.trim(),
          targetMinutes: Number(targetMinutes) || 45,
          notes: notes.trim() || null,
        }),
      });
      setFocusTopic('');
      setNotes('');
      onNotify('Study goal added to your weekly plan.', 'ok');
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save study goal.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCompleted = async (item: StudyPlanItem) => {
    try {
      await apiJson(`/api/student/study-plans/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ completed: item.completed !== 1 }),
      });
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update task.', 'err');
    }
  };

  const handleDeletePlan = async (planId: number) => {
    try {
      await apiJson(`/api/student/study-plans/${planId}`, { method: 'DELETE' });
      onNotify('Study task removed.', 'ok');
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete task.', 'err');
    }
  };

  return (
    <div className="space-y-6 bx-panel-enter">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
          Progress Tracker & Weekly Study Planner
        </h1>
        <p className="text-sm text-[#BFC3C9] mt-1">
          Inspect weak quiz topics, saved notebook bookmarks, next recommended lessons, and customize your Mon–Sun study rhythm.
        </p>
      </div>

      {/* Personalized Action & Insights Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="neu-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between text-xs text-[#BFC3C9]">
            <span>Weekly Completion</span>
            <Clock className="w-4 h-4 text-white" aria-hidden="true" />
          </div>
          <p className="font-mono text-2xl font-bold text-white tabular-nums">
            {stats.completionPct}% ({stats.completedMinutes}/{stats.totalPlannedMinutes} min)
          </p>
          <div className="w-full h-2 rounded-full neu-progress-track overflow-hidden">
            <div className="h-full rounded-full neu-progress-fill" style={{ width: `${stats.completionPct}%` }} />
          </div>
          <p className="text-[11px] font-mono text-[#8E939B]">
            {stats.completedTasks}/{stats.totalTasks} tasks across {stats.activeDaysPlanned} days
          </p>
        </div>

        <div className="neu-card rounded-2xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs text-[#BFC3C9]">
            <span>Revision Focus & Bookmarks</span>
            <BookmarkCheck className="w-4 h-4 text-white" aria-hidden="true" />
          </div>
          <p className="font-mono text-lg font-bold text-white tabular-nums">
            {bookmarkedNotesCount} Notebook(s) Bookmarked · {pendingAssessments} Pending Test(s)
          </p>
          {weakTopics.length > 0 ? (
            <div className="flex items-start gap-2 text-xs text-amber-200/90 pt-1">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Weak Topics: {weakTopics.join(', ')}</span>
            </div>
          ) : (
            <p className="text-xs text-[#8E939B]">No weak quiz topics flagged yet.</p>
          )}
        </div>

        <div className="neu-card rounded-2xl p-5 flex flex-col justify-between gap-3">
          <div>
            <p className="text-xs text-[#BFC3C9]">Next Recommended Lesson</p>
            <p className="font-display text-base font-semibold text-white mt-1">
              {nextRecommendedLesson ? nextRecommendedLesson.lesson_title : 'All Assigned Lessons Complete!'}
            </p>
            {nextRecommendedLesson && (
              <p className="text-xs text-[#8E939B] mt-0.5">{nextRecommendedLesson.course_title}</p>
            )}
          </div>
          {nextRecommendedLesson && (
            <button
              type="button"
              onClick={() => onOpenCourse(nextRecommendedLesson.course_id)}
              className="neu-btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              Resume Lesson
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Add Weekly Study Goal Form */}
      <form onSubmit={handleAddPlan} className="liquid-glass rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2 text-xs font-mono text-[#BFC3C9]">
          <CalendarDays className="w-4 h-4 text-white" aria-hidden="true" />
          ADD WEEKLY STUDY BLOCK
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <select
            value={dayOfWeek}
            onChange={(e) => setDayOfWeek(e.target.value as StudyPlanItem['day_of_week'])}
            aria-label="Study day"
            className="neu-input px-3 py-2.5 rounded-xl text-xs"
          >
            {DAYS_OF_WEEK.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={courseId}
            onChange={(e) => setCourseId(e.target.value)}
            aria-label="Study course"
            className="neu-input px-3 py-2.5 rounded-xl text-xs"
          >
            <option value="">General Study</option>
            {courses.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.title}
              </option>
            ))}
          </select>

          <input
            type="text"
            required
            value={focusTopic}
            onChange={(e) => setFocusTopic(e.target.value)}
            placeholder="Focus topic (e.g. Revise RAG Notes)"
            aria-label="Focus topic"
            className="neu-input px-3 py-2.5 rounded-xl text-xs lg:col-span-2"
          />

          <input
            type="number"
            min={10}
            max={480}
            value={targetMinutes}
            onChange={(e) => setTargetMinutes(e.target.value)}
            placeholder="Minutes"
            aria-label="Target minutes"
            className="neu-input px-3 py-2.5 rounded-xl text-xs font-mono"
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional checklist note or page reminder..."
            aria-label="Optional notes"
            className="neu-input flex-1 px-3.5 py-2.5 rounded-xl text-xs"
          />
          <button
            type="submit"
            disabled={saving}
            className="neu-btn-primary inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold shrink-0 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            {saving ? 'Adding...' : 'Add Study Task'}
          </button>
        </div>
      </form>

      {/* Mon–Sun Planner Schedule */}
      {loading ? (
        <div className="h-52 rounded-3xl neu-card-static animate-pulse" />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {DAYS_OF_WEEK.map((day) => {
            const dayItems = plans.filter((p) => p.day_of_week === day);
            return (
              <div key={day} className="neu-card-static rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-white/10 pb-2">
                  <span className="font-display text-sm font-bold text-white">{day}</span>
                  <span className="font-mono text-[11px] text-[#8E939B]">
                    {dayItems.reduce((s, p) => s + p.target_minutes, 0)} min
                  </span>
                </div>

                {dayItems.length === 0 ? (
                  <p className="text-xs text-[#8E939B] py-2">No study tasks scheduled.</p>
                ) : (
                  <div className="space-y-2">
                    {dayItems.map((item) => (
                      <div key={item.id} className="neu-inset rounded-xl p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleCompleted(item)}
                            className="flex items-start gap-2 text-left flex-1 min-w-0"
                          >
                            {item.completed === 1 ? (
                              <CheckCircle2 className="w-4 h-4 text-white shrink-0 mt-0.5" />
                            ) : (
                              <Circle className="w-4 h-4 text-[#8E939B] shrink-0 mt-0.5" />
                            )}
                            <span
                              className={`text-xs font-medium leading-snug ${
                                item.completed === 1 ? 'line-through text-[#8E939B]' : 'text-white'
                              }`}
                            >
                              {item.focus_topic}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePlan(item.id)}
                            aria-label={`Delete ${item.focus_topic}`}
                            className="text-[#8E939B] hover:text-red-300 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono text-[#8E939B] pl-6">
                          <span>{item.course_title || 'General'}</span>
                          <span>{item.target_minutes} min</span>
                        </div>
                        {item.notes && <p className="text-[11px] text-[#BFC3C9] pl-6">{item.notes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
