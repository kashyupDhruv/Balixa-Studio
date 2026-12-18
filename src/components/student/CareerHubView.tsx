import React, { useEffect, useMemo, useState } from 'react';
import { Briefcase, ChevronDown, ChevronUp, Info } from 'lucide-react';
import { apiJson } from '../../lib/api';
import type { CareerGuideItem } from '../../shared/types';
import { MarkdownViewer } from '../MarkdownViewer';

interface CareerHubPayload {
  guides: CareerGuideItem[];
  courseOutlooks: Array<{
    course_id: number;
    course_title: string;
    outlook: { disclaimer: string; roles: string[]; skills_summary: string };
  }>;
}

interface CareerHubViewProps {
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const CareerHubView: React.FC<CareerHubViewProps> = ({ onNotify }) => {
  const [data, setData] = useState<CareerHubPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [openQaMap, setOpenQaMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setLoading(true);
    apiJson<CareerHubPayload>('/api/student/career-hub')
      .then(setData)
      .catch((err) => onNotify(err instanceof Error ? err.message : 'Unable to load Career Hub.', 'err'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const categories = useMemo(() => {
    if (!data) return ['All'];
    return ['All', ...Array.from(new Set(data.guides.map((g) => g.category)))];
  }, [data]);

  const filteredGuides = useMemo(() => {
    if (!data) return [];
    return data.guides.filter((g) => (categoryFilter === 'All' ? true : g.category === categoryFilter));
  }, [data, categoryFilter]);

  return (
    <div className="space-y-6 bx-panel-enter">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
          Career & Placement Preparation Hub
        </h1>
        <p className="text-sm text-[#BFC3C9] mt-1">
          Practical guidance on resumes, portfolio storytelling, GitHub hygiene, technical & HR interviews, and sustainable freelancing.
        </p>
      </div>

      {/* Transparent Educational Disclaimer */}
      <div className="liquid-glass rounded-2xl p-4 flex items-start gap-3 text-xs text-[#F5F5F5]">
        <Info className="w-4 h-4 text-white shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <span className="font-semibold text-white">Educational Guidance Notice: </span>
          All career roadmaps, interview checklists, and role summaries below are educational preparation resources designed to strengthen your skills and portfolio. BALIXA STUDIO does not guarantee job placement, internships, or fixed compensation outcomes.
        </p>
      </div>

      {loading || !data ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-44 rounded-2xl neu-card-static animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* Role Outlooks for Assigned Courses */}
          {data.courseOutlooks.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-mono tracking-[0.18em] text-[#BFC3C9]">
                ASSIGNED TRACKS — TARGET SKILL PATHWAYS
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {data.courseOutlooks.map((co) => (
                  <div key={co.course_id} className="neu-card-static rounded-2xl p-5 space-y-2.5">
                    <div className="flex items-center gap-2 text-white font-display font-semibold text-base">
                      <Briefcase className="w-4 h-4" aria-hidden="true" />
                      {co.course_title}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(co.outlook.roles || []).map((role, i) => (
                        <span key={i} className="neu-inset px-2.5 py-1 rounded-lg text-xs text-white">
                          {role}
                        </span>
                      ))}
                    </div>
                    <p className="text-xs text-[#BFC3C9] leading-relaxed">{co.outlook.skills_summary}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Category Filter Pills (Recessed Groove) */}
          <div className="neu-inset p-1.5 rounded-2xl flex flex-wrap gap-1.5 w-fit">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium ${
                  categoryFilter === cat ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9] hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Preparation Guides & Interview Q&A */}
          <div className="space-y-5">
            {filteredGuides.map((g) => (
              <article key={g.id} className="neu-card-static rounded-3xl p-6 space-y-4">
                <div className="border-b border-white/10 pb-3">
                  <p className="text-[11px] font-mono text-[#BFC3C9]">
                    {g.category.toUpperCase()}
                    {g.course_title ? ` · ${g.course_title}` : ' · GENERAL STUDIO GUIDE'}
                  </p>
                  <h3 className="font-display text-xl font-bold text-white mt-1">{g.title}</h3>
                </div>

                <MarkdownViewer content={g.content_markdown} />

                {g.qa_items && g.qa_items.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <p className="text-xs font-mono text-[#BFC3C9]">PRACTICE Q&A</p>
                    {g.qa_items.map((qa, qIdx) => {
                      const key = `${g.id}-${qIdx}`;
                      const isOpen = Boolean(openQaMap[key]);
                      return (
                        <div key={key} className="neu-inset rounded-2xl overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setOpenQaMap((prev) => ({ ...prev, [key]: !prev[key] }))}
                            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left text-xs font-semibold text-white hover:bg-white/[0.03]"
                          >
                            <span>Q: {qa.question}</span>
                            {isOpen ? (
                              <ChevronUp className="w-4 h-4 shrink-0 text-[#BFC3C9]" />
                            ) : (
                              <ChevronDown className="w-4 h-4 shrink-0 text-[#BFC3C9]" />
                            )}
                          </button>
                          {isOpen && (
                            <div className="px-4 pb-3.5 text-xs text-[#BFC3C9] leading-relaxed border-t border-white/5 pt-2.5">
                              {qa.guidance}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
