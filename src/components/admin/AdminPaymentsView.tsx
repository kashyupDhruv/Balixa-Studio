import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Eye, X, XCircle } from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import type { PaymentRecord } from '../../shared/types';
import { ModalPortal } from '../ModalPortal';

interface AdminPaymentsViewProps {
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
  onUpdated?: () => void;
}

export const AdminPaymentsView: React.FC<AdminPaymentsViewProps> = ({ onNotify, onUpdated }) => {
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');

  const [inspecting, setInspecting] = useState<PaymentRecord | null>(null);
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadPayments = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ payments: PaymentRecord[] }>('/api/admin/payments');
      setPayments(res.payments);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load payments.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPayments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (screenshotUrl) URL.revokeObjectURL(screenshotUrl);
    };
  }, [screenshotUrl]);

  const filtered = useMemo(
    () => payments.filter((p) => (filter === 'all' ? true : p.status === filter)),
    [payments, filter]
  );

  const openInspect = async (p: PaymentRecord) => {
    setInspecting(p);
    setRemark(p.admin_remark || '');
    if (screenshotUrl) {
      URL.revokeObjectURL(screenshotUrl);
      setScreenshotUrl(null);
    }
    if (p.has_screenshot) {
      try {
        const { blob } = await apiBlob(`/api/admin/payments/${p.id}/screenshot`);
        setScreenshotUrl(URL.createObjectURL(blob));
      } catch {
        setScreenshotUrl(null);
      }
    }
  };

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!inspecting) return;
    setSubmitting(true);
    try {
      await apiJson(`/api/admin/payments/${inspecting.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, remark }),
      });
      onNotify(
        decision === 'approved'
          ? `Payment UTR ${inspecting.utr} approved and PDF entitlement created.`
          : `Payment UTR ${inspecting.utr} rejected.`,
        'ok'
      );
      setInspecting(null);
      await loadPayments();
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to process decision.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 bx-panel-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">UPI Payments & Entitlements</h1>
          <p className="text-sm text-[#BFC3C9] mt-1">
            Verify UTRs against bank/UPI receipts before approving paid PDF and full-course bundle access.
          </p>
        </div>

        <div className="neu-inset flex items-center gap-1 p-1 rounded-xl w-fit">
          {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-all ${
                filter === st ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9] hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className="liquid-glass rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-[#8E939B]">Loading payment records...</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#8E939B]">No payments match this filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-white/10 bg-black/35 text-[#BFC3C9]">
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Resource</th>
                  <th className="px-4 py-3 font-medium">UTR</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                  <th className="px-4 py-3 font-medium">Paid At</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id} className="border-b border-white/5 last:border-b-0 hover:bg-white/[0.03]">
                    <td className="px-4 py-3">
                      <p className="text-white font-medium">{p.student_name}</p>
                      <p className="font-mono text-[11px] text-[#8E939B]">{p.student_code}</p>
                    </td>
                    <td className="px-4 py-3 text-[#F5F5F5]">
                      {p.purchase_type === 'course_bundle'
                        ? `${p.course_title} (Full Bundle)`
                        : p.note_title || p.course_title}
                    </td>
                    <td className="px-4 py-3 font-mono text-white">{p.utr}</td>
                    <td className="px-4 py-3 font-mono text-right text-white tabular-nums">₹{p.amount_inr}</td>
                    <td className="px-4 py-3 font-mono text-[#BFC3C9] tabular-nums">
                      {formatDateShort(p.paid_at)}
                    </td>
                    <td className="px-4 py-3 capitalize font-medium text-white">{p.status}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openInspect(p)}
                        className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px]"
                      >
                        <Eye className="w-3 h-3" aria-hidden="true" />
                        {p.status === 'pending' ? 'Verify' : 'Inspect'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {inspecting && (
        <ModalPortal>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pay-inspect-title"
          className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
        >
          <div className="liquid-glass-floating bx-modal-enter w-full max-w-xl rounded-3xl p-6 sm:p-8 my-auto space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="text-xs font-mono text-[#BFC3C9]">
                  {inspecting.student_code} · {inspecting.student_name}
                </p>
                <h2 id="pay-inspect-title" className="font-display text-xl font-bold text-white mt-1">
                  Payment UTR: {inspecting.utr}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInspecting(null)}
                aria-label="Close payment inspection"
                className="neu-btn-secondary p-2 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs neu-inset rounded-2xl p-4">
              <div>
                <p className="text-[#8E939B]">Expected UPI ID</p>
                <p className="font-mono text-white mt-0.5">{inspecting.upi_id}</p>
              </div>
              <div>
                <p className="text-[#8E939B]">Amount</p>
                <p className="font-mono text-white font-semibold mt-0.5 tabular-nums">₹{inspecting.amount_inr}</p>
              </div>
              <div>
                <p className="text-[#8E939B]">Paid At</p>
                <p className="font-mono text-[#F5F5F5] mt-0.5">{inspecting.paid_at}</p>
              </div>
              <div>
                <p className="text-[#8E939B]">Current Status</p>
                <p className="capitalize text-white mt-0.5">{inspecting.status}</p>
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-[#F5F5F5] mb-2">Submitted Payment Screenshot</p>
              {screenshotUrl ? (
                <img
                  src={screenshotUrl}
                  alt={`Payment screenshot for UTR ${inspecting.utr}`}
                  className="max-h-72 w-full object-contain rounded-2xl border border-white/10 bg-black"
                />
              ) : (
                <div className="neu-inset p-6 rounded-2xl text-center text-xs text-[#8E939B]">
                  Screenshot unavailable.
                </div>
              )}
            </div>

            <div>
              <label htmlFor="adm-pay-remark" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                Internal / Student Remark
              </label>
              <input
                id="adm-pay-remark"
                type="text"
                disabled={inspecting.status !== 'pending'}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="e.g. Verified in bank statement or UTR not found"
                className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm disabled:opacity-60"
              />
            </div>

            {inspecting.status === 'pending' && (
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-white/10">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDecision('rejected')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-red-400/40 text-xs font-semibold text-red-200 hover:bg-red-500/15 disabled:opacity-50"
                >
                  <XCircle className="w-4 h-4" aria-hidden="true" />
                  Reject Payment
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDecision('approved')}
                  className="neu-btn-primary inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  Approve & Unlock PDF
                </button>
              </div>
            )}
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
