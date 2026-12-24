import React, { useEffect, useState } from 'react';
import { GitCommit, History, RotateCcw, X } from 'lucide-react';
import { apiJson, formatDateShort } from '../../lib/api';
import type { CmsEntityType, ContentVersionItem } from '../../shared/types';
import { ModalPortal } from '../ModalPortal';

interface VersionDiffItem {
  field: string;
  previous: string;
  next: string;
}

interface VersionEntry extends ContentVersionItem {
  diffs_from_previous?: VersionDiffItem[];
}

interface VersionHistoryModalProps {
  entityType: CmsEntityType;
  entityId: number;
  entityTitle: string;
  onClose: () => void;
  onRolledBack: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  entityType,
  entityId,
  entityTitle,
  onClose,
  onRolledBack,
  onNotify,
}) => {
  const [versions, setVersions] = useState<VersionEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [rollingBackId, setRollingBackId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const loadVersions = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ versions: VersionEntry[] }>(
        `/api/admin/cms/versions/${entityType}/${entityId}`
      );
      setVersions(res.versions);
      if (res.versions[0]) setExpandedId(res.versions[0].id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load version history.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadVersions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityType, entityId]);

  const handleRollback = async (v: VersionEntry) => {
    setRollingBackId(v.id);
    try {
      await apiJson(`/api/admin/cms/versions/${v.id}/rollback`, { method: 'POST' });
      onNotify(`Restored ${entityTitle} to v${v.version_number}.`, 'ok');
      onRolledBack();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rollback failed.', 'err');
    } finally {
      setRollingBackId(null);
    }
  };

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Content Version History"
        className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
      >
        <div className="liquid-glass-floating bx-modal-enter w-full max-w-3xl rounded-3xl p-6 my-auto space-y-5">
          <div className="flex items-start justify-between gap-4 border-b border-[#DDE1EA] pb-4">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#747B86] flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[#142B50]" aria-hidden="true" />
                {entityType.replace('_', ' ')} #{entityId} · Version Control
              </p>
              <h3 className="font-display text-lg font-bold text-[#142B50] mt-1">{entityTitle}</h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close version history modal"
              className="neu-btn-secondary p-1.5 rounded-xl shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {loading ? (
            <div className="h-44 rounded-2xl neu-inset animate-pulse" />
          ) : versions.length === 0 ? (
            <div className="neu-inset rounded-2xl p-6 text-center text-xs text-[#747B86]">
              No revision snapshots recorded for this item yet. Any save, publish, or lifecycle update will automatically create a snapshot here.
            </div>
          ) : (
            <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
              {versions.map((v, idx) => {
                const isLatest = idx === 0;
                const isExpanded = expandedId === v.id;
                const diffs = v.diffs_from_previous || [];
                return (
                  <div key={v.id} className="neu-inset rounded-2xl p-4 space-y-3 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#142B50] text-white font-mono text-[10px] font-bold">
                            <GitCommit className="w-3 h-3" aria-hidden="true" />
                            v{v.version_number}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#F1F2F6] border border-[#DDE1EA] text-[#142B50] font-mono text-[10px] uppercase font-semibold">
                            {v.publish_status}
                          </span>
                          {isLatest && (
                            <span className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 font-mono text-[10px] font-semibold">
                              CURRENT
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-[#747B86] tabular-nums">
                            {formatDateShort(v.created_at)}
                          </span>
                        </div>
                        <p className="text-[#142B50] font-semibold">{v.change_summary || v.title}</p>
                        <p className="text-[11px] text-[#747B86]">
                          Author: {v.created_by}
                          {v.published_by ? ` · Published by ${v.published_by}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : v.id)}
                          className="neu-btn-secondary px-3 py-1.5 rounded-xl text-[11px]"
                        >
                          {isExpanded ? 'Hide Snapshot' : `Inspect (${diffs.length} diffs)`}
                        </button>
                        {!isLatest && (
                          <button
                            type="button"
                            disabled={rollingBackId === v.id}
                            onClick={() => handleRollback(v)}
                            className="neu-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            {rollingBackId === v.id ? 'Restoring...' : `Rollback to v${v.version_number}`}
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-[#DDE1EA] pt-3 space-y-2.5">
                        {diffs.length > 0 ? (
                          <div className="space-y-1.5">
                            <p className="font-mono text-[10px] uppercase tracking-wider text-[#747B86] font-semibold">
                              Changes from previous version
                            </p>
                            {diffs.map((d) => (
                              <div key={d.field} className="rounded-xl bg-white border border-[#DDE1EA] p-2.5 space-y-1">
                                <p className="font-mono text-[11px] text-[#142B50] font-bold">{d.field}</p>
                                <p className="text-[11px] text-[#747B86] line-clamp-2">
                                  Prev: {d.previous || '—'}
                                </p>
                                <p className="text-[11px] text-[#252A32] line-clamp-2">
                                  New: {d.next || '—'}
                                </p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-[#747B86]">
                            Initial recorded snapshot or identical metadata state.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-[#DDE1EA]">
            <button type="button" onClick={onClose} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
              Close
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
