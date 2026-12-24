import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ExternalLink, FileCode2, Library, Search, X } from 'lucide-react';
import { apiJson } from '../../lib/api';
import { isValidSafeHttpUrl } from '../../shared/rules';
import type { CourseItem, CourseResourceItem, GlossaryTermItem } from '../../shared/types';
import { MarkdownViewer } from '../MarkdownViewer';
import { ModalPortal } from '../ModalPortal';

interface ResourceCenterViewProps {
  courses: CourseItem[];
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const ResourceCenterView: React.FC<ResourceCenterViewProps> = ({ courses, onNotify }) => {
  const [resources, setResources] = useState<CourseResourceItem[]>([]);
  const [glossary, setGlossary] = useState<GlossaryTermItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSubTab, setActiveSubTab] = useState<'resources' | 'glossary'>('resources');
  const [courseFilter, setCourseFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [readingResource, setReadingResource] = useState<CourseResourceItem | null>(null);

  useEffect(() => {
    setLoading(true);
    apiJson<{ resources: CourseResourceItem[]; glossary: GlossaryTermItem[] }>('/api/student/resources-hub')
      .then((res) => {
        setResources(res.resources);
        setGlossary(res.glossary);
      })
      .catch((err) => onNotify(err instanceof Error ? err.message : 'Unable to load resources.', 'err'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredResources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return resources.filter((r) => {
      if (courseFilter !== 'all' && String(r.course_id) !== courseFilter) return false;
      if (q && !`${r.title} ${r.summary} ${r.resource_type}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [resources, courseFilter, searchQuery]);

  const filteredGlossary = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return glossary.filter((g) => {
      if (courseFilter !== 'all' && String(g.course_id) !== courseFilter) return false;
      if (q && !`${g.term} ${g.definition} ${g.hinglish_note || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [glossary, courseFilter, searchQuery]);

  return (
    <div className="space-y-6 bx-panel-enter">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50]">
            Student Resource Center & Technical Glossary
          </h1>
          <p className="text-sm text-[#747B86] mt-1">
            Quick revision cheat sheets, formula references, official documentation links, and searchable technical definitions.
          </p>
        </div>

        <div className="neu-inset p-1 rounded-xl flex items-center gap-1 w-fit">
          <button
            type="button"
            onClick={() => setActiveSubTab('resources')}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
              activeSubTab === 'resources' ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
            Cheat Sheets & Docs ({filteredResources.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('glossary')}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
              activeSubTab === 'glossary' ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
            }`}
          >
            <Library className="w-3.5 h-3.5" aria-hidden="true" />
            Glossary ({filteredGlossary.length})
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#747B86] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              activeSubTab === 'resources'
                ? 'Search cheat sheets, syntax, docs...'
                : 'Search technical terms or Hinglish notes...'
            }
            aria-label="Search resources or glossary"
            className="neu-input w-full pl-10 pr-4 py-2.5 rounded-xl text-xs"
          />
        </div>

        <select
          value={courseFilter}
          onChange={(e) => setCourseFilter(e.target.value)}
          aria-label="Filter resources by course"
          className="neu-input px-3.5 py-2.5 rounded-xl text-xs"
        >
          <option value="all">All Assigned Courses</option>
          {courses.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.title}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-36 rounded-2xl neu-card-static animate-pulse" />
          ))}
        </div>
      ) : activeSubTab === 'resources' ? (
        filteredResources.length === 0 ? (
          <div className="neu-card-static rounded-2xl p-10 text-center text-sm text-[#747B86]">
            No study resources match your filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredResources.map((r) => (
              <article key={r.id} className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#747B86]">
                    <span>{r.course_title}</span>
                    <span className="uppercase text-[#142B50] font-semibold">{r.resource_type.replace('_', ' ')}</span>
                  </div>
                  <h2 className="font-display text-lg font-semibold text-[#142B50] mt-2">{r.title}</h2>
                  <p className="text-xs sm:text-sm text-[#747B86] mt-1 leading-relaxed">{r.summary}</p>
                </div>

                <div className="pt-3 border-t border-[#DDE1EA] flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setReadingResource(r)}
                    className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
                  >
                    <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                    Read Guide
                  </button>
                  {r.external_url && isValidSafeHttpUrl(r.external_url) && (
                    <a
                      href={r.external_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      Official Reference
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        )
      ) : filteredGlossary.length === 0 ? (
        <div className="neu-card-static rounded-2xl p-10 text-center text-sm text-[#747B86]">
          No glossary terms match your search.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredGlossary.map((g) => (
            <article key={g.id} className="neu-card-static rounded-2xl p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#142B50]">{g.term}</h2>
                <span className="text-[11px] font-mono text-[#747B86]">{g.course_title}</span>
              </div>
              <p className="text-xs sm:text-sm text-[#252A32] leading-relaxed">{g.definition}</p>
              {g.hinglish_note && (
                <p className="text-xs text-[#252A32] neu-inset rounded-xl px-3 py-2">
                  <span className="font-semibold text-[#142B50]">Intuition: </span>
                  {g.hinglish_note}
                </p>
              )}
              {g.example_usage && (
                <p className="text-[11px] font-mono text-[#747B86] pt-1">Example: {g.example_usage}</p>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Markdown Resource Reader Modal */}
      {readingResource && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="res-modal-title"
            className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
          >
            <div className="liquid-glass-floating bx-modal-enter w-full max-w-3xl rounded-3xl p-6 sm:p-8 my-auto space-y-5">
              <div className="flex items-start justify-between gap-4 border-b border-[#DDE1EA] pb-4">
                <div>
                  <p className="text-xs font-mono text-[#747B86]">
                    {readingResource.course_title} · {readingResource.resource_type.replace('_', ' ').toUpperCase()}
                  </p>
                  <h3 id="res-modal-title" className="font-display text-xl font-bold text-[#142B50] mt-1">
                    {readingResource.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setReadingResource(null)}
                  aria-label="Close resource reader"
                  className="neu-btn-secondary p-2 rounded-xl"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="max-h-[65vh] overflow-y-auto pr-1">
                <MarkdownViewer content={readingResource.content_markdown} />
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
