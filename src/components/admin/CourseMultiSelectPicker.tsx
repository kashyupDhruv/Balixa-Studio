import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, BookOpen, Check, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { apiJson } from '../../lib/api';
import { ensureArray, normalizeCourseOption } from '../../shared/normalizers';
import type { CourseItem } from '../../shared/types';

interface CourseMultiSelectPickerProps {
  selectedIds: number[];
  onChange: (ids: number[]) => void;
  label?: string;
  required?: boolean;
  helperText?: string;
  maxHeightClass?: string;
  onCoursesLoaded?: (courses: CourseItem[]) => void;
}

export const CourseMultiSelectPicker: React.FC<CourseMultiSelectPickerProps> = ({
  selectedIds,
  onChange,
  label = 'Assign Courses',
  required = false,
  helperText,
  maxHeightClass = 'max-h-56',
  onCoursesLoaded,
}) => {
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const onCoursesLoadedRef = React.useRef(onCoursesLoaded);
  onCoursesLoadedRef.current = onCoursesLoaded;

  const fetchCourses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiJson<{ courses?: unknown[] }>('/api/admin/courses');
      const list = ensureArray(res?.courses)
        .map((item) => normalizeCourseOption(item))
        .filter((item): item is Record<string, unknown> => item !== null) as unknown as CourseItem[];
      // Only expose eligible active, non-archived courses for assignment
      const eligible = list.filter(
        (c) =>
          (c.status === 'active' || !c.status) &&
          (c as CourseItem & { publish_status?: string }).publish_status !== 'archived'
      );
      setCourses(eligible);
      onCoursesLoadedRef.current?.(eligible);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load courses from Cloud Firestore. Please check connection and retry.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCourses();
  }, [fetchCourses]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter(
      (c) =>
        (c.title || '').toLowerCase().includes(q) ||
        (c.slug || '').toLowerCase().includes(q) ||
        (c.estimated_duration || '').toLowerCase().includes(q)
    );
  }, [courses, search]);

  const selectedCourses = useMemo(
    () => selectedIds.map((id) => courses.find((c) => c.id === id) || null),
    [selectedIds, courses]
  );

  const toggleCourse = (courseId: number) => {
    if (selectedIds.includes(courseId)) {
      onChange(selectedIds.filter((id) => id !== courseId));
    } else {
      onChange([...selectedIds, courseId]);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-[#142B50]">
            {label}
            {required ? ' *' : ''}
            {selectedIds.length > 0 && (
              <span className="ml-2 font-mono text-[11px] font-medium text-[#747B86]">
                ({selectedIds.length} selected)
              </span>
            )}
          </p>
          {helperText && <p className="text-[11px] text-[#747B86] mt-0.5">{helperText}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-[11px] font-medium text-[#747B86] hover:text-[#142B50] px-2 py-1"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={fetchCourses}
            disabled={loading}
            aria-label="Refresh courses from Firestore"
            className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {/* Selected Course Chips */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedIds.map((id, idx) => {
            const c = selectedCourses[idx];
            return (
              <span
                key={id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#142B50] text-white text-[11px] font-medium"
              >
                <span className="truncate max-w-[180px]">{c ? c.title : `Course #${id}`}</span>
                <button
                  type="button"
                  onClick={() => onChange(selectedIds.filter((x) => x !== id))}
                  aria-label={`Remove ${c ? c.title : `Course ${id}`}`}
                  className="hover:text-[#D6AD55]"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Search Box */}
      {!loading && !error && courses.length > 0 && (
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-[#747B86] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search courses by name, code, or duration..."
            aria-label="Search courses"
            className="neu-input w-full pl-8 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
      )}

      {/* States: Loading / Error / Empty / List */}
      {loading ? (
        <div className="neu-inset rounded-xl px-4 py-6 flex items-center justify-center gap-2 text-xs text-[#747B86]">
          <Loader2 className="w-4 h-4 animate-spin text-[#142B50]" aria-hidden="true" />
          <span>Loading courses from Cloud Firestore...</span>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-red-700"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={fetchCourses}
            className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-300 bg-white text-red-700 font-semibold hover:bg-red-50"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : courses.length === 0 ? (
        <div className="neu-inset rounded-xl px-4 py-5 text-center space-y-1.5">
          <BookOpen className="w-5 h-5 text-[#747B86] mx-auto" aria-hidden="true" />
          <p className="text-xs font-semibold text-[#142B50]">No courses available</p>
          <p className="text-[11px] text-[#747B86] leading-relaxed">
            No active courses were found in Cloud Firestore. Create courses in Course Builder or use{' '}
            <span className="font-semibold text-[#142B50]">Import Missing Default Courses</span> inside Admin Settings.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="neu-inset rounded-xl px-4 py-4 text-center text-xs text-[#747B86]">
          No courses match &ldquo;{search.trim()}&rdquo;.
        </div>
      ) : (
        <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2 overflow-y-auto pr-1 ${maxHeightClass}`}>
          {filtered.map((c) => {
            const checked = selectedIds.includes(c.id);
            const publishStatus = (c as CourseItem & { publish_status?: string }).publish_status;
            const isDraft = publishStatus && publishStatus !== 'published';
            return (
              <label
                key={c.id}
                className={`flex items-start gap-2.5 px-3 py-2.5 rounded-xl text-xs cursor-pointer transition-all border ${
                  checked
                    ? 'border-[#142B50] bg-[#142B50]/6 text-[#142B50]'
                    : 'border-transparent neu-inset text-[#252A32] hover:border-[#DDE1EA]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleCourse(c.id)}
                  className="sr-only"
                />
                <span
                  className={`mt-0.5 w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                    checked
                      ? 'bg-[#142B50] border-[#142B50] text-white'
                      : 'bg-white border-[#C8CED8]'
                  }`}
                  aria-hidden="true"
                >
                  {checked && <Check className="w-3 h-3" strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate ${checked ? 'font-semibold text-[#142B50]' : 'font-medium'}`}>
                    {c.title}
                  </span>
                  <span className="block text-[10px] font-mono text-[#747B86] truncate mt-0.5">
                    {[c.slug ? c.slug.toUpperCase() : '', c.estimated_duration || '', isDraft ? 'DRAFT' : '']
                      .filter(Boolean)
                      .join(' · ') || 'Active course'}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
};
