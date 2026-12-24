import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { apiJson } from '../../lib/api';
import type { PracticeExerciseItem } from '../../shared/types';

interface SafeCodeSandboxProps {
  exercise: PracticeExerciseItem;
  onSubmitted: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const SafeCodeSandbox: React.FC<SafeCodeSandboxProps> = ({
  exercise,
  onSubmitted,
  onNotify,
}) => {
  const [code, setCode] = useState(exercise.submission?.submission_code || exercise.starter_code || '');
  const [notes, setNotes] = useState(exercise.submission?.submission_text || '');
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});
  const [showSolution, setShowSolution] = useState(false);
  const [consoleLines, setConsoleLines] = useState<string[]>([]);
  const [runNonce, setRunNonce] = useState(0);
  const [runToken, setRunToken] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setCode(exercise.submission?.submission_code || exercise.starter_code || '');
    setNotes(exercise.submission?.submission_text || '');
    setShowSolution(false);
    setConsoleLines([]);
    setRunNonce(0);
  }, [exercise]);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (!event.data || typeof event.data !== 'object') return;
      if (event.data.token !== runToken) return;
      if (event.data.kind === 'bx-sandbox-log') {
        setConsoleLines((prev) => [...prev.slice(-40), String(event.data.text)]);
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [runToken]);

  const sandboxSrcDoc = useMemo(() => {
    if (runNonce === 0) return '';
    if (exercise.sandbox_type === 'web') {
      return `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:system-ui,sans-serif;margin:16px;background:#FFFFFF;color:#252A32;}</style></head><body>${code}</body></html>`;
    }
    if (exercise.sandbox_type === 'javascript') {
      const safeToken = JSON.stringify(runToken);
      const escapedUserCode = code.replace(/<\/script>/gi, '<\\/script>');
      return `<!doctype html><html><head><meta charset="utf-8"></head><body><script>
        (function(){
          var token = ${safeToken};
          function send(prefix, args){
            try {
              var text = Array.prototype.slice.call(args).map(function(a){
                if (typeof a === 'object') return JSON.stringify(a);
                return String(a);
              }).join(' ');
              window.parent.postMessage({ kind: 'bx-sandbox-log', token: token, text: prefix + text }, '*');
            } catch (err) {}
          }
          console.log = function(){ send('', arguments); };
          console.warn = function(){ send('[warn] ', arguments); };
          console.error = function(){ send('[error] ', arguments); };
          try {
            ${escapedUserCode}
          } catch (e) {
            send('[Exception] ', [e && e.message ? e.message : String(e)]);
          }
        })();
      </script></body></html>`;
    }
    return '';
  }, [code, exercise.sandbox_type, runNonce, runToken]);

  const handleRun = () => {
    setConsoleLines([]);
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setRunToken(token);
    setRunNonce((n) => n + 1);
  };

  const handleReset = () => {
    setCode(exercise.starter_code || '');
    setConsoleLines([]);
    setRunNonce(0);
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      const completedChecklistSummary =
        exercise.sandbox_type === 'checklist'
          ? `Checklist completed (${Object.values(checkedSteps).filter(Boolean).length}/${exercise.steps.length}). ${notes}`.trim()
          : notes;
      await apiJson(`/api/student/exercises/${exercise.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          submissionText: completedChecklistSummary || 'Completed sandbox practice.',
          submissionCode: exercise.sandbox_type === 'checklist' ? '' : code,
        }),
      });
      onNotify('Practice submission saved for mentor review.', 'ok');
      onSubmitted();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save submission.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="neu-card-static rounded-3xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#DDE1EA] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#747B86]">
            <span className="px-2 py-0.5 rounded bg-[#142B50]/10 text-[#142B50] font-semibold">{exercise.difficulty}</span>
            <span>·</span>
            <span className="uppercase">{exercise.sandbox_type} LAB</span>
            {exercise.submission && (
              <>
                <span>·</span>
                <span className="text-[#142B50] font-semibold">
                  {exercise.submission.status === 'reviewed'
                    ? `Reviewed (${exercise.submission.score ?? 0}%)`
                    : 'Submitted'}
                </span>
              </>
            )}
          </div>
          <h3 className="font-display text-xl font-bold text-[#142B50] mt-1.5">{exercise.title}</h3>
          <p className="text-xs sm:text-sm text-[#747B86] mt-1">{exercise.instructions_markdown}</p>
        </div>

        <button
          type="button"
          onClick={() => setShowSolution((s) => !s)}
          className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs shrink-0"
        >
          {showSolution ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          {showSolution ? 'Hide Solution' : 'Reveal Hint / Solution'}
        </button>
      </div>

      {/* Step-by-Step Guided Instructions */}
      {exercise.steps.length > 0 && (
        <div className="neu-inset rounded-2xl p-4 space-y-2">
          <p className="text-xs font-mono text-[#747B86]">GUIDED STEPS</p>
          <div className="space-y-2">
            {exercise.steps.map((step, idx) => (
              <label
                key={idx}
                className="flex items-start gap-2.5 text-xs text-[#252A32] cursor-pointer leading-relaxed"
              >
                <input
                  type="checkbox"
                  checked={Boolean(checkedSteps[idx])}
                  onChange={(e) => setCheckedSteps((prev) => ({ ...prev, [idx]: e.target.checked }))}
                  className="mt-0.5 accent-[#142B50]"
                />
                <span>{step}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Client-Only Isolated Sandbox (HTML/CSS/JS) */}
      {(exercise.sandbox_type === 'web' || exercise.sandbox_type === 'javascript') && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#747B86]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#142B50]" aria-hidden="true" />
              Isolated Browser Sandbox (runs strictly inside sandboxed iframe)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReset}
                className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
              <button
                type="button"
                onClick={handleRun}
                className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                Run in Sandbox
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <textarea
              rows={10}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              aria-label="Sandbox code editor"
              className="neu-input w-full p-3.5 rounded-2xl text-xs font-mono leading-relaxed"
            />

            {exercise.sandbox_type === 'web' ? (
              <div className="rounded-2xl border border-[#DDE1EA] bg-white overflow-hidden min-h-[220px] flex flex-col">
                <div className="px-3 py-1.5 border-b border-[#DDE1EA] bg-[#F6F5F1] text-[11px] font-mono text-[#747B86]">
                  Live DOM Preview
                </div>
                {runNonce > 0 ? (
                  <iframe
                    key={runNonce}
                    title={`${exercise.title} sandbox preview`}
                    sandbox="allow-scripts"
                    srcDoc={sandboxSrcDoc}
                    className="w-full flex-1 min-h-[190px] bg-white"
                  />
                ) : (
                  <div className="flex-1 flex items-center justify-center p-6 text-xs text-[#747B86]">
                    Click "Run in Sandbox" to render your HTML/CSS safely.
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-[#0B1930] border border-[#142B50] p-4 flex flex-col min-h-[220px]">
                <div className="flex items-center gap-2 text-[11px] font-mono text-[#D6AD55] pb-2 border-b border-white/15">
                  <Terminal className="w-3.5 h-3.5" />
                  Console Output
                </div>
                <div className="flex-1 pt-2 font-mono text-xs text-white space-y-1 overflow-y-auto">
                  {consoleLines.length === 0 ? (
                    <span className="text-white/60">Click "Run in Sandbox" to inspect console output.</span>
                  ) : (
                    consoleLines.map((line, i) => <div key={i}>{line}</div>)
                  )}
                </div>
                {runNonce > 0 && (
                  <iframe
                    key={runNonce}
                    title={`${exercise.title} js runner`}
                    sandbox="allow-scripts"
                    srcDoc={sandboxSrcDoc}
                    className="hidden"
                  />
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Optional Solution Reveal */}
      {showSolution && exercise.solution_code && (
        <div className="rounded-2xl p-4 space-y-2 border border-[#142B50]/20 bg-[#0B1930] text-white">
          <p className="text-xs font-mono text-[#D6AD55]">REFERENCE SOLUTION / GUIDE</p>
          <pre className="text-xs font-mono text-white/95 overflow-x-auto leading-relaxed whitespace-pre-wrap">
            {exercise.solution_code}
          </pre>
        </div>
      )}

      {/* Challenge Prompt + Student Notes Submission */}
      <div className="neu-inset rounded-2xl p-4 space-y-3">
        <p className="text-xs font-semibold text-[#142B50]">Challenge Reflection & Submission</p>
        {exercise.challenge_prompt && (
          <p className="text-xs text-[#747B86]">{exercise.challenge_prompt}</p>
        )}
        <textarea
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Document your observations, test outputs, or deliverables link..."
          aria-label="Practice reflection notes"
          className="neu-input w-full px-3.5 py-2.5 rounded-xl text-xs"
        />

        {exercise.submission?.mentor_feedback && (
          <div className="rounded-xl border border-[#DDE1EA] bg-white p-3 text-xs text-[#252A32]">
            <span className="font-semibold text-[#142B50]">Mentor Feedback: </span>
            {exercise.submission.mentor_feedback}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
          >
            {exercise.submission ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
            {submitting ? 'Saving...' : exercise.submission ? 'Update Practice Submission' : 'Submit Practice Solution'}
          </button>
        </div>
      </div>
    </div>
  );
};
