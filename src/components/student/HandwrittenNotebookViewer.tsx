import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Highlighter,
  Languages,
  Lightbulb,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { apiJson } from '../../lib/api';
import { searchNotebookPages } from '../../shared/rules';
import type { NoteItem, StudentNoteHighlight, StudentNoteState } from '../../shared/types';
import { MarkdownViewer } from '../MarkdownViewer';
import { ModalPortal } from '../ModalPortal';

interface HandwrittenNotebookViewerProps {
  note: NoteItem;
  onClose: () => void;
  onDownloadPdf?: () => void;
  readOnlyPreview?: boolean;
  onStateUpdated?: (noteId: number, nextState: StudentNoteState) => void;
  onNotify?: (msg: string, type?: 'ok' | 'err') => void;
}

export const HandwrittenNotebookViewer: React.FC<HandwrittenNotebookViewerProps> = ({
  note,
  onClose,
  onDownloadPdf,
  readOnlyPreview = false,
  onStateUpdated,
  onNotify,
}) => {
  const notebook = note.notebook_data;
  const pages = useMemo(() => notebook?.pages || [], [notebook]);

  const [currentPage, setCurrentPage] = useState<number>(() => {
    const saved = note.student_state?.last_page || 1;
    return pages.some((p) => p.pageNumber === saved) ? saved : pages[0]?.pageNumber || 1;
  });
  const [bookmarks, setBookmarks] = useState<number[]>(note.student_state?.bookmarks || []);
  const [highlights, setHighlights] = useState<StudentNoteHighlight[]>(note.student_state?.highlights || []);
  const [completed, setCompleted] = useState<boolean>(Boolean(note.student_state?.completed));

  const [showHinglish, setShowHinglish] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightComposerOpen, setHighlightComposerOpen] = useState(false);
  const [highlightSnippet, setHighlightSnippet] = useState('');
  const [highlightNote, setHighlightNote] = useState('');
  const [revealedHints, setRevealedHints] = useState<Record<number, boolean>>({});
  const [savingState, setSavingState] = useState(false);

  useEffect(() => {
    const saved = note.student_state?.last_page || 1;
    setCurrentPage(pages.some((p) => p.pageNumber === saved) ? saved : pages[0]?.pageNumber || 1);
    setBookmarks(note.student_state?.bookmarks || []);
    setHighlights(note.student_state?.highlights || []);
    setCompleted(Boolean(note.student_state?.completed));
  }, [note, pages]);

  const matchingPages = useMemo(() => searchNotebookPages(pages, searchQuery), [pages, searchQuery]);

  const activePageData = useMemo(
    () => pages.find((p) => p.pageNumber === currentPage) || pages[0] || null,
    [pages, currentPage]
  );

  const persistState = async (next: {
    bookmarks?: number[];
    highlights?: StudentNoteHighlight[];
    lastPage?: number;
    completed?: boolean;
  }) => {
    if (readOnlyPreview) return;
    setSavingState(true);
    try {
      const res = await apiJson<{ ok: boolean; state: StudentNoteState }>(`/api/student/notes/${note.id}/state`, {
        method: 'PUT',
        body: JSON.stringify(next),
      });
      setBookmarks(res.state.bookmarks);
      setHighlights(res.state.highlights);
      setCompleted(res.state.completed);
      onStateUpdated?.(note.id, res.state);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to save notebook state.', 'err');
    } finally {
      setSavingState(false);
    }
  };

  const handleNavigatePage = (targetPage: number) => {
    setCurrentPage(targetPage);
    setRevealedHints({});
    if (!readOnlyPreview) {
      void persistState({ lastPage: targetPage });
    }
  };

  const handleToggleBookmark = () => {
    if (!activePageData) return;
    const pNum = activePageData.pageNumber;
    const nextBookmarks = bookmarks.includes(pNum)
      ? bookmarks.filter((b) => b !== pNum)
      : [...bookmarks, pNum].sort((a, b) => a - b);
    setBookmarks(nextBookmarks);
    void persistState({ bookmarks: nextBookmarks, lastPage: pNum });
    onNotify?.(bookmarks.includes(pNum) ? `Removed bookmark on Page ${pNum}.` : `Bookmarked Page ${pNum}.`, 'ok');
  };

  const handleAddHighlight = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePageData || !highlightSnippet.trim()) return;
    const entry: StudentNoteHighlight = {
      id: `${Date.now()}`,
      pageNumber: activePageData.pageNumber,
      snippet: highlightSnippet.trim(),
      note: highlightNote.trim(),
      createdAt: new Date().toISOString(),
    };
    const nextHighlights = [entry, ...highlights];
    setHighlights(nextHighlights);
    setHighlightSnippet('');
    setHighlightNote('');
    setHighlightComposerOpen(false);
    void persistState({ highlights: nextHighlights, lastPage: activePageData.pageNumber });
    onNotify?.('Highlight saved to your notebook.', 'ok');
  };

  const handleRemoveHighlight = (id: string) => {
    const nextHighlights = highlights.filter((h) => h.id !== id);
    setHighlights(nextHighlights);
    void persistState({ highlights: nextHighlights });
  };

  const handleToggleCompleted = () => {
    const nextCompleted = !completed;
    setCompleted(nextCompleted);
    void persistState({ completed: nextCompleted, lastPage: currentPage });
    onNotify?.(nextCompleted ? 'Notebook chapter marked complete.' : 'Chapter marked in progress.', 'ok');
  };

  const pageHighlights = highlights.filter((h) => h.pageNumber === activePageData?.pageNumber);
  const isCurrentBookmarked = activePageData ? bookmarks.includes(activePageData.pageNumber) : false;

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="notebook-reader-title"
        className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-start justify-center p-2 sm:p-5 overflow-y-auto"
      >
        <div className="liquid-glass-floating bx-modal-enter w-full max-w-6xl rounded-3xl p-4 sm:p-6 my-auto space-y-4">
          {/* Reader Controls Header */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 border-b border-[#DDE1EA] pb-4">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-mono tracking-[0.14em] text-[#747B86] truncate">
                {notebook?.chapterLabel || 'NOTEBOOK'} · {note.course_title || 'Bright Future'}
                {readOnlyPreview ? ' · ADMIN PREVIEW' : ''}
              </p>
              <h2 id="notebook-reader-title" className="font-display text-lg sm:text-xl font-bold text-[#142B50] truncate">
                {notebook?.chapterTitle || note.title}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {notebook && (
                <button
                  type="button"
                  onClick={() => setShowHinglish((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium whitespace-nowrap ${
                    showHinglish ? 'neu-btn-primary font-semibold' : 'neu-btn-secondary'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" aria-hidden="true" />
                  {showHinglish ? 'English + Hinglish' : 'English Only'}
                </button>
              )}

              {!readOnlyPreview && activePageData && (
                <>
                  <button
                    type="button"
                    disabled={savingState}
                    onClick={handleToggleBookmark}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium whitespace-nowrap ${
                      isCurrentBookmarked ? 'neu-btn-primary font-semibold' : 'neu-btn-secondary'
                    }`}
                  >
                    {isCurrentBookmarked ? (
                      <BookmarkCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {isCurrentBookmarked ? 'Bookmarked' : 'Bookmark Page'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setHighlightComposerOpen((v) => !v)}
                    className="neu-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium whitespace-nowrap"
                  >
                    <Highlighter className="w-3.5 h-3.5" aria-hidden="true" />
                    Add Note
                  </button>

                  <button
                    type="button"
                    disabled={savingState}
                    onClick={handleToggleCompleted}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium whitespace-nowrap ${
                      completed ? 'neu-btn-primary font-semibold' : 'neu-btn-secondary'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {completed ? 'Completed' : 'Mark Done'}
                  </button>
                </>
              )}

              {onDownloadPdf && (
                <button
                  type="button"
                  onClick={onDownloadPdf}
                  className="neu-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  A4 PDF
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close notebook reader"
                className="neu-btn-secondary p-1.5 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Search & Quick Page Strip */}
          {pages.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-[#747B86] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search inside this notebook..."
                  aria-label="Search notebook pages"
                  className="neu-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {pages.map((p) => {
                  const isMatch = matchingPages.includes(p.pageNumber);
                  const isActive = p.pageNumber === activePageData?.pageNumber;
                  const isBookmarked = bookmarks.includes(p.pageNumber);
                  return (
                    <button
                      key={p.pageNumber}
                      type="button"
                      onClick={() => handleNavigatePage(p.pageNumber)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono transition-all inline-flex items-center gap-1 ${
                        isActive
                          ? 'neu-btn-primary font-bold'
                          : isMatch
                            ? 'neu-btn-secondary text-[#142B50]'
                            : 'bg-[#EDEEF1] text-[#747B86] opacity-60'
                      }`}
                    >
                      P{p.pageNumber}
                      {isBookmarked && <BookmarkCheck className="w-3 h-3" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Optional Add Highlight Note Drawer */}
          {highlightComposerOpen && activePageData && (
            <form onSubmit={handleAddHighlight} className="neu-inset rounded-2xl p-4 space-y-3">
              <p className="text-xs font-semibold text-[#142B50]">
                Save Highlight / Margin Note on Page {activePageData.pageNumber}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={highlightSnippet}
                  onChange={(e) => setHighlightSnippet(e.target.value)}
                  placeholder="Key phrase or formula to highlight..."
                  className="neu-input px-3 py-2 rounded-xl text-xs"
                />
                <input
                  type="text"
                  value={highlightNote}
                  onChange={(e) => setHighlightNote(e.target.value)}
                  placeholder="Your personal reminder note (optional)..."
                  className="neu-input px-3 py-2 rounded-xl text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setHighlightComposerOpen(false)}
                  className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs"
                >
                  Cancel
                </button>
                <button type="submit" className="neu-btn-primary px-4 py-1.5 rounded-xl text-xs font-semibold">
                  Save Highlight
                </button>
              </div>
            </form>
          )}

          {/* Notebook Ruled Paper Canvas (or Markdown fallback if no structured notebook) */}
          {!activePageData ? (
            <div className="neu-inset rounded-2xl p-6 max-h-[65vh] overflow-y-auto">
              <MarkdownViewer content={note.content_markdown} />
            </div>
          ) : (
            <div className="bx-notebook-sheet rounded-2xl p-5 sm:p-8 pl-10 sm:pl-20 max-h-[66vh] overflow-y-auto space-y-6">
              {/* Top Notebook Page Header Stamp */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#1d4ed8]/20 pb-3">
                <div>
                  <span className="font-handwriting text-sm font-bold bx-notebook-red uppercase tracking-wider">
                    {activePageData.sectionLabel} · Page {activePageData.pageNumber} of {pages.length}
                  </span>
                  <h3 className="font-handwriting text-2xl sm:text-3xl font-bold bx-notebook-red leading-snug mt-0.5">
                    {activePageData.heading}
                  </h3>
                </div>
                <div className="text-right font-mono text-[11px] text-[#334155] space-y-0.5">
                  <p>Est. Read: {notebook?.estimatedReadMinutes || 12} min</p>
                  {isCurrentBookmarked && (
                    <p className="font-bold text-[#b42318]">★ Bookmarked Page</p>
                  )}
                </div>
              </div>

              {/* Simple Introduction */}
              <div className="space-y-2">
                <p className="font-handwriting text-base font-bold bx-notebook-red">1. Simple Introduction</p>
                <p className="text-sm sm:text-[15px] bx-notebook-blue-ink leading-[1.9] font-medium">
                  {activePageData.simpleIntro}
                </p>
                {showHinglish && activePageData.hinglishNote && (
                  <div className="mt-2 rounded-xl border border-[#b42318]/25 bg-[#fff5e9] px-4 py-2.5 text-xs sm:text-sm text-[#431407] leading-relaxed">
                    <span className="font-handwriting font-bold bx-notebook-red mr-1.5">
                      Desi / Hinglish Intuition:
                    </span>
                    {activePageData.hinglishNote}
                  </div>
                )}
              </div>

              {/* Key Definitions */}
              {activePageData.keyDefinitions?.length > 0 && (
                <div className="space-y-2">
                  <p className="font-handwriting text-base font-bold bx-notebook-red">
                    2. Important Definitions
                  </p>
                  <div className="space-y-2">
                    {activePageData.keyDefinitions.map((def, idx) => (
                      <div key={idx} className="text-sm leading-relaxed bx-notebook-blue-ink">
                        <span className="font-bold bx-notebook-underline mr-2">{def.term}:</span>
                        <span>{def.meaning}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Step-by-Step Guide */}
              {activePageData.stepByStep?.length > 0 && (
                <div className="space-y-2">
                  <p className="font-handwriting text-base font-bold bx-notebook-red">
                    3. Step-by-Step Explanation
                  </p>
                  <ol className="space-y-2">
                    {activePageData.stepByStep.map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2.5 text-sm bx-notebook-blue-ink leading-relaxed">
                        <span className="w-5 h-5 rounded-full border border-[#b42318] text-[#b42318] font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Real-World Example */}
              {activePageData.realWorldExample && (
                <div className="rounded-xl border border-[#1d4ed8]/25 bg-white/75 p-4 space-y-1">
                  <p className="font-handwriting text-sm font-bold bx-notebook-red">4. Real-World Analogy</p>
                  <p className="text-sm bx-notebook-blue-ink leading-relaxed">
                    <span className="bx-notebook-highlight">{activePageData.realWorldExample}</span>
                  </p>
                </div>
              )}

              {/* Diagram SVG */}
              {activePageData.diagramSvg && (
                <div className="rounded-xl border border-[#162d6b]/20 bg-[#101218] p-4 space-y-2">
                  <p className="font-mono text-[11px] text-[#BFC3C9] uppercase tracking-wider">
                    Visual Concept Diagram
                  </p>
                  <div className="flex justify-center overflow-x-auto">
                    <img
                      src={`data:image/svg+xml;utf8,${encodeURIComponent(activePageData.diagramSvg)}`}
                      alt={`${activePageData.heading} diagram`}
                      className="max-w-full h-auto max-h-44"
                    />
                  </div>
                </div>
              )}

              {/* Comparison Table */}
              {activePageData.tableData && activePageData.tableData.headers?.length > 0 && (
                <div className="space-y-2">
                  <p className="font-handwriting text-base font-bold bx-notebook-red">
                    5. Comparison Table
                  </p>
                  <div className="overflow-x-auto rounded-xl border border-[#1d4ed8]/30 bg-white/85">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-[#162447] text-white">
                          {activePageData.tableData.headers.map((h, i) => (
                            <th key={i} className="px-3 py-2 font-semibold border-r border-white/15 last:border-r-0">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {activePageData.tableData.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="border-t border-[#1d4ed8]/15 even:bg-[#f1f5f9]/70">
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-3 py-2 text-[#0f172a] font-medium">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Code or Formula Reference */}
              {activePageData.codeOrFormula?.snippet && (
                <div className="space-y-1.5">
                  <p className="font-handwriting text-base font-bold bx-notebook-red">
                    6. {activePageData.codeOrFormula.label}
                  </p>
                  <pre className="rounded-xl bg-[#0f172a] text-[#f8fafc] p-4 overflow-x-auto text-xs font-mono leading-relaxed border border-[#334155]">
                    <code>{activePageData.codeOrFormula.snippet}</code>
                  </pre>
                </div>
              )}

              {/* Mistakes & Tips */}
              {(activePageData.commonMistakes?.length > 0 || activePageData.tipsAndShortcuts?.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {activePageData.commonMistakes?.length > 0 && (
                    <div className="rounded-xl border border-[#b42318]/30 bg-[#fef2f2]/85 p-4 space-y-2">
                      <p className="font-handwriting text-sm font-bold bx-notebook-red flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4" aria-hidden="true" />
                        Common Mistakes to Avoid
                      </p>
                      <ul className="space-y-1.5 text-xs text-[#7f1d1d] list-disc pl-4">
                        {activePageData.commonMistakes.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {activePageData.tipsAndShortcuts?.length > 0 && (
                    <div className="rounded-xl border border-[#1d4ed8]/30 bg-[#eff6ff]/85 p-4 space-y-2">
                      <p className="font-handwriting text-sm font-bold text-[#1e3a8a] flex items-center gap-1.5">
                        <Lightbulb className="w-4 h-4" aria-hidden="true" />
                        Tips & Pro Shortcuts
                      </p>
                      <ul className="space-y-1.5 text-xs text-[#1e3a8a] list-disc pl-4">
                        {activePageData.tipsAndShortcuts.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Summary & Quick Revision */}
              {(activePageData.summaryPoints?.length > 0 || activePageData.quickRevision?.length > 0) && (
                <div className="rounded-xl border border-[#162447]/20 bg-white/80 p-4 space-y-3">
                  {activePageData.summaryPoints?.length > 0 && (
                    <div>
                      <p className="font-handwriting text-sm font-bold bx-notebook-red">Chapter Summary</p>
                      <ul className="mt-1 space-y-1 text-xs bx-notebook-blue-ink list-disc pl-4">
                        {activePageData.summaryPoints.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activePageData.quickRevision?.length > 0 && (
                    <div className="pt-2 border-t border-[#162447]/15">
                      <p className="font-handwriting text-sm font-bold text-[#1e3a8a] flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        60-Second Quick Revision
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {activePageData.quickRevision.map((qr, i) => (
                          <span
                            key={i}
                            className="inline-block rounded-lg border border-[#1d4ed8]/25 bg-[#eff6ff] px-2.5 py-1 text-[11px] font-medium text-[#1e3a8a]"
                          >
                            {qr}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Practice & Interview Questions */}
              {(activePageData.practiceQuestions?.length > 0 || activePageData.interviewQuestions?.length > 0) && (
                <div className="space-y-3 border-t-2 border-dashed border-[#162447]/20 pt-4">
                  {activePageData.practiceQuestions?.length > 0 && (
                    <div>
                      <p className="font-handwriting text-sm font-bold bx-notebook-red">Practice Questions</p>
                      <ul className="mt-1 space-y-1 text-xs bx-notebook-blue-ink list-decimal pl-4">
                        {activePageData.practiceQuestions.map((pq, i) => (
                          <li key={i}>{pq}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activePageData.interviewQuestions?.length > 0 && (
                    <div className="space-y-2">
                      <p className="font-handwriting text-sm font-bold text-[#1e3a8a]">
                        Interview Checkpoints
                      </p>
                      {activePageData.interviewQuestions.map((iq, i) => (
                        <div key={i} className="rounded-xl border border-[#162447]/15 bg-white/85 p-3 text-xs space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-[#0f172a]">Q: {iq.q}</p>
                            <button
                              type="button"
                              onClick={() => setRevealedHints((prev) => ({ ...prev, [i]: !prev[i] }))}
                              className="shrink-0 text-[11px] font-mono underline text-[#1d4ed8]"
                            >
                              {revealedHints[i] ? 'Hide Hint' : 'Show Hint'}
                            </button>
                          </div>
                          {revealedHints[i] && (
                            <p className="text-[#1e3a8a] bg-[#eff6ff] rounded-lg px-2.5 py-1.5">{iq.hint}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Student Personal Margin Notes on This Page */}
              {pageHighlights.length > 0 && (
                <div className="rounded-xl border border-[#ca8a04]/40 bg-[#fefce8] p-4 space-y-2">
                  <p className="font-handwriting text-sm font-bold text-[#854d0e]">
                    Your Highlighted Notes (Page {activePageData.pageNumber})
                  </p>
                  {pageHighlights.map((hl) => (
                    <div key={hl.id} className="flex items-start justify-between gap-2 text-xs text-[#713f12]">
                      <div>
                        <span className="bx-notebook-highlight font-semibold">{hl.snippet}</span>
                        {hl.note && <span className="ml-2 italic">— {hl.note}</span>}
                      </div>
                      {!readOnlyPreview && (
                        <button
                          type="button"
                          onClick={() => handleRemoveHighlight(hl.id)}
                          className="text-[11px] underline text-[#b42318] shrink-0"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Bottom Page Controls */}
          {pages.length > 1 && activePageData && (
            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={activePageData.pageNumber <= pages[0].pageNumber}
                onClick={() => {
                  const idx = pages.findIndex((p) => p.pageNumber === activePageData.pageNumber);
                  if (idx > 0) handleNavigatePage(pages[idx - 1].pageNumber);
                }}
                className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                Previous Page
              </button>

              <span className="font-mono text-xs text-[#747B86] tabular-nums">
                Page {activePageData.pageNumber} / {pages.length}
              </span>

              <button
                type="button"
                disabled={activePageData.pageNumber >= pages[pages.length - 1].pageNumber}
                onClick={() => {
                  const idx = pages.findIndex((p) => p.pageNumber === activePageData.pageNumber);
                  if (idx >= 0 && idx < pages.length - 1) handleNavigatePage(pages[idx + 1].pageNumber);
                }}
                className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-40"
              >
                Next Page
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>
    </ModalPortal>
  );
};
