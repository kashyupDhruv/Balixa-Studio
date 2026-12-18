import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  FileCheck2,
  QrCode,
  Receipt,
  Upload,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import type {
  FeeAdjustmentItem,
  FeeInstallmentItem,
  FeeLedgerSummary,
  FeePaymentItem,
  FeePaymentMethod,
} from '../../shared/types';

interface StudentFeesResponse {
  summary: FeeLedgerSummary;
  adjustments: FeeAdjustmentItem[];
  installments: FeeInstallmentItem[];
  payments: FeePaymentItem[];
  paymentConfig: {
    upiId: string;
    payeeName: string;
    upiUri: string;
    qrDataUrl: string;
  };
}

interface MyFeesViewProps {
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

function formatCurrency(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export const MyFeesView: React.FC<MyFeesViewProps> = ({ onNotify }) => {
  const [data, setData] = useState<StudentFeesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [payModalOpen, setPayModalOpen] = useState(false);

  // Payment submission form
  const [amountInr, setAmountInr] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<FeePaymentMethod>('upi');
  const [referenceNo, setReferenceNo] = useState('');
  const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [studentNote, setStudentNote] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyReceiptId, setBusyReceiptId] = useState<number | null>(null);

  const loadFees = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiJson<StudentFeesResponse>('/api/student/fees');
      setData(res);
      if (res.summary.outstanding_inr > 0) {
        setAmountInr(String(res.summary.outstanding_inr));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load fee ledger.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadFees();
  }, [loadFees]);

  const handleDownloadReceipt = async (payment: FeePaymentItem) => {
    setBusyReceiptId(payment.id);
    try {
      const { blob, filename } = await apiBlob(`/api/student/fees/payments/${payment.id}/receipt`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `${payment.receipt_number || `Receipt_${payment.id}`}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      onNotify(`Downloaded official receipt ${payment.receipt_number || ''}.`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download fee receipt.', 'err');
    } finally {
      setBusyReceiptId(null);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('amountInr', amountInr);
      formData.append('paymentMethod', paymentMethod);
      formData.append('referenceNo', referenceNo.trim());
      formData.append('paidAt', paidAt);
      if (studentNote.trim()) formData.append('studentNote', studentNote.trim());
      if (screenshotFile) formData.append('screenshot', screenshotFile);

      await apiJson('/api/student/fees/pay', {
        method: 'POST',
        body: formData,
      });

      setPayModalOpen(false);
      setReferenceNo('');
      setStudentNote('');
      setScreenshotFile(null);
      onNotify('Payment submitted for administrator verification. Balance updates once approved.', 'ok');
      await loadFees();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to submit payment claim.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-4 bx-panel-enter">
        <div className="h-28 rounded-3xl neu-card-static animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 rounded-2xl neu-card-static animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const { summary, installments, payments, adjustments, paymentConfig } = data;

  return (
    <div className="space-y-7 bx-panel-enter">
      {/* Header */}
      <div className="liquid-glass rounded-3xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono tracking-[0.18em] text-[#BFC3C9]">FINANCIAL LEDGER</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">My Fees & Receipts</h1>
          <p className="text-xs sm:text-sm text-[#BFC3C9] mt-1">
            Authoritative fee balance, installment milestones, payment verifications, and official A4 PDF receipts.
          </p>
        </div>

        {summary.has_plan && summary.outstanding_inr > 0 && (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setAmountInr(String(summary.outstanding_inr));
              setPayModalOpen(true);
            }}
            className="neu-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold shrink-0"
          >
            <CreditCard className="w-4 h-4" aria-hidden="true" />
            Submit Fee Payment
          </button>
        )}
      </div>

      {!summary.has_plan ? (
        <div className="neu-card-static rounded-2xl p-8 text-center space-y-2">
          <Receipt className="w-8 h-8 text-[#BFC3C9] mx-auto" aria-hidden="true" />
          <p className="font-display text-base font-semibold text-white">No Fee Plan Assigned Yet</p>
          <p className="text-xs text-[#BFC3C9] max-w-md mx-auto">
            Your admission fee plan will appear here once configured by BALIXA STUDIO administration.
          </p>
        </div>
      ) : (
        <>
          {/* Summary KPI Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                label: 'Total Fees Payable',
                value: formatCurrency(summary.total_payable_inr),
                sub: `Course ${formatCurrency(summary.base_fee_inr)} + Reg ${formatCurrency(summary.registration_fee_inr)}`,
              },
              {
                label: 'Verified Paid',
                value: formatCurrency(summary.net_paid_inr),
                sub: `${summary.progress_pct}% settled${summary.pending_claims_inr > 0 ? ` · ${formatCurrency(summary.pending_claims_inr)} pending` : ''}`,
              },
              {
                label: 'Remaining Balance',
                value: formatCurrency(summary.outstanding_inr),
                sub: summary.outstanding_inr === 0 ? 'Fully paid' : `Due ${formatDateShort(summary.next_due_date)}`,
              },
              {
                label: 'Account Status',
                value: summary.status.toUpperCase(),
                sub: summary.overdue_count > 0 ? `${summary.overdue_count} overdue installment(s)` : 'In good standing',
              },
            ].map((kpi) => (
              <div key={kpi.label} className="neu-card rounded-2xl p-5 space-y-1.5">
                <p className="text-xs text-[#BFC3C9]">{kpi.label}</p>
                <p className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums">{kpi.value}</p>
                <p className="text-[11px] font-mono text-[#8E939B]">{kpi.sub}</p>
              </div>
            ))}
          </div>

          {/* Payment Progress Bar & Fee Breakdown */}
          <div className="neu-card-static rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-white">Overall Fee Settlement Progress</span>
              <span className="font-mono text-white tabular-nums">{summary.progress_pct}% Paid</span>
            </div>
            <div className="w-full h-2.5 rounded-full neu-progress-track overflow-hidden">
              <div className="h-full rounded-full neu-progress-fill" style={{ width: `${summary.progress_pct}%` }} />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 text-xs">
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#8E939B]">Base Course Fee</p>
                <p className="font-mono text-white mt-0.5 tabular-nums">{formatCurrency(summary.base_fee_inr)}</p>
              </div>
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#8E939B]">Registration Fee</p>
                <p className="font-mono text-white mt-0.5 tabular-nums">{formatCurrency(summary.registration_fee_inr)}</p>
              </div>
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#8E939B]">Additional Charges</p>
                <p className="font-mono text-white mt-0.5 tabular-nums">{formatCurrency(summary.additional_charges_inr)}</p>
              </div>
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#8E939B]">Discounts / Scholarships</p>
                <p className="font-mono text-white mt-0.5 tabular-nums">
                  -{formatCurrency(summary.discounts_inr + summary.scholarships_inr + summary.waivers_inr)}
                </p>
              </div>
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#8E939B]">Next Due Date</p>
                <p className="font-mono text-white mt-0.5 tabular-nums">{formatDateShort(summary.next_due_date)}</p>
              </div>
            </div>
          </div>

          {/* Installment Schedule */}
          <section className="space-y-3">
            <h2 className="font-display text-lg font-semibold text-white">Installment Schedule</h2>
            <div className="liquid-glass rounded-2xl overflow-x-auto">
              {installments.length === 0 ? (
                <p className="p-6 text-xs text-[#8E939B]">No separate installment schedule configured.</p>
              ) : (
                <table className="w-full text-left text-xs border-collapse min-w-[600px]">
                  <thead>
                    <tr className="border-b border-white/10 text-[#BFC3C9]">
                      <th className="py-3 px-4 font-medium">#</th>
                      <th className="py-3 px-4 font-medium">Installment</th>
                      <th className="py-3 px-4 font-medium">Due Date</th>
                      <th className="py-3 px-4 font-medium text-right">Amount Due</th>
                      <th className="py-3 px-4 font-medium text-right">Paid</th>
                      <th className="py-3 px-4 font-medium text-right">Remaining</th>
                      <th className="py-3 px-4 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {installments.map((inst) => (
                      <tr key={inst.id}>
                        <td className="py-3 px-4 font-mono text-[#BFC3C9]">{inst.installment_number}</td>
                        <td className="py-3 px-4 font-medium text-white">{inst.title}</td>
                        <td className="py-3 px-4 font-mono text-[#BFC3C9] tabular-nums">
                          <Calendar className="inline w-3.5 h-3.5 mr-1.5 -mt-0.5" aria-hidden="true" />
                          {formatDateShort(inst.due_date)}
                        </td>
                        <td className="py-3 px-4 font-mono text-white text-right tabular-nums">
                          {formatCurrency(inst.amount_inr)}
                        </td>
                        <td className="py-3 px-4 font-mono text-white text-right tabular-nums">
                          {formatCurrency(inst.paid_inr)}
                        </td>
                        <td className="py-3 px-4 font-mono text-[#BFC3C9] text-right tabular-nums">
                          {formatCurrency(inst.remaining_inr)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
                              inst.status === 'Paid'
                                ? 'bg-white text-black font-semibold'
                                : inst.status === 'Overdue'
                                  ? 'bg-white/[0.16] text-white border border-white/35 font-semibold'
                                  : inst.status === 'Partially Paid'
                                    ? 'bg-white/[0.1] text-[#F5F5F5] border border-white/20'
                                    : 'bg-white/[0.05] text-[#BFC3C9] border border-white/10'
                            }`}
                          >
                            {inst.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          {/* Payment History & Official Receipts */}
          <section className="space-y-3">
            <h2 className="font-display text-lg font-semibold text-white">Payment History & Official Receipts</h2>
            <div className="liquid-glass rounded-2xl overflow-x-auto">
              {payments.length === 0 ? (
                <p className="p-6 text-xs text-[#8E939B]">No fee transactions recorded yet.</p>
              ) : (
                <table className="w-full text-left text-xs border-collapse min-w-[700px]">
                  <thead>
                    <tr className="border-b border-white/10 text-[#BFC3C9]">
                      <th className="py-3 px-4 font-medium">Receipt / ID</th>
                      <th className="py-3 px-4 font-medium">Date</th>
                      <th className="py-3 px-4 font-medium">Method & Ref</th>
                      <th className="py-3 px-4 font-medium text-right">Amount</th>
                      <th className="py-3 px-4 font-medium">Verification</th>
                      <th className="py-3 px-4 font-medium text-right">Official PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4 font-mono text-white">
                          {p.receipt_number || `TXN-${p.id}`}
                          <p className="text-[10px] text-[#8E939B]">
                            {p.entry_source === 'admin_entry' ? 'Admin Recorded' : 'Student Submitted'}
                          </p>
                        </td>
                        <td className="py-3 px-4 font-mono text-[#BFC3C9] tabular-nums">
                          {formatDateShort(p.paid_at)}
                        </td>
                        <td className="py-3 px-4">
                          <span className="text-white uppercase font-mono">{p.payment_method.replace('_', ' ')}</span>
                          <p className="font-mono text-[11px] text-[#8E939B]">{p.reference_no || 'Desk Entry'}</p>
                        </td>
                        <td className="py-3 px-4 font-mono text-white font-semibold text-right tabular-nums">
                          {formatCurrency(p.amount_inr)}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-mono text-[11px] ${
                              p.status === 'approved'
                                ? 'bg-white text-black font-semibold'
                                : p.status === 'pending'
                                  ? 'bg-white/[0.12] text-white border border-white/25'
                                  : p.status === 'refunded'
                                    ? 'bg-white/[0.06] text-[#BFC3C9] border border-white/15'
                                    : 'bg-white/[0.04] text-[#8E939B] border border-white/15 line-through'
                            }`}
                          >
                            {p.status === 'approved' && <CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
                            {p.status === 'rejected' && <AlertCircle className="w-3 h-3" aria-hidden="true" />}
                            {p.status === 'pending' ? 'Pending Verification' : p.status.toUpperCase()}
                          </span>
                          {p.admin_remark && <p className="text-[11px] text-[#8E939B] mt-1">{p.admin_remark}</p>}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {p.status === 'approved' && p.receipt_number ? (
                            <button
                              type="button"
                              disabled={busyReceiptId === p.id}
                              onClick={() => handleDownloadReceipt(p)}
                              className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium disabled:opacity-50"
                            >
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                              {busyReceiptId === p.id ? 'Generating...' : 'Receipt PDF'}
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#71717A] font-mono">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          {/* Adjustments / Scholarships / Waivers History */}
          {adjustments.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-white">Discounts, Scholarships & Ledger Adjustments</h2>
              <div className="neu-card-static rounded-2xl divide-y divide-white/10">
                {adjustments.map((adj) => (
                  <div key={adj.id} className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <p className="font-semibold text-white capitalize">
                        {adj.adjustment_type}: {adj.description}
                      </p>
                      <p className="text-[11px] text-[#8E939B]">
                        Applied {formatDateShort(adj.created_at)} by {adj.created_by}
                      </p>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-white">
                      {adj.adjustment_type === 'charge' ? '+' : '-'}
                      {formatCurrency(adj.amount_inr)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* Submit Fee Payment Modal */}
      {payModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Submit Course Fee Payment"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="liquid-glass-floating bx-modal-enter w-full max-w-lg rounded-3xl p-6 sm:p-7 space-y-5 my-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-mono text-[#BFC3C9]">MANUAL VERIFICATION LEDGER</p>
                <h2 className="font-display text-xl font-bold text-white mt-0.5">Submit Fee Payment Claim</h2>
              </div>
              <button
                type="button"
                onClick={() => setPayModalOpen(false)}
                aria-label="Close payment modal"
                className="neu-btn-secondary p-2 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* UPI QR & Destination */}
            <div className="neu-inset rounded-2xl p-4 flex flex-col sm:flex-row items-center gap-4">
              <img
                src={paymentConfig.qrDataUrl}
                alt="BALIXA STUDIO Official UPI QR Code"
                className="w-28 h-28 rounded-xl bg-white p-1.5 shrink-0"
              />
              <div className="text-xs space-y-1.5 text-center sm:text-left">
                <p className="font-semibold text-white flex items-center justify-center sm:justify-start gap-1.5">
                  <QrCode className="w-4 h-4" aria-hidden="true" />
                  Pay to {paymentConfig.payeeName}
                </p>
                <p className="font-mono text-white text-sm select-all">{paymentConfig.upiId}</p>
                <p className="text-[#BFC3C9] leading-relaxed">
                  After paying via UPI or bank transfer, enter your exact UTR/transaction reference below. Your balance
                  updates only after an administrator verifies the credit.
                </p>
              </div>
            </div>

            {formError && (
              <div
                role="alert"
                className="px-4 py-3 rounded-xl border border-white/30 bg-white/[0.08] text-xs text-white"
              >
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmitPayment} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="fee-pay-amt" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Amount Paid (INR)
                  </label>
                  <input
                    id="fee-pay-amt"
                    type="number"
                    min={1}
                    max={1000000}
                    step="0.01"
                    required
                    value={amountInr}
                    onChange={(e) => setAmountInr(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="fee-pay-method" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Payment Method
                  </label>
                  <select
                    id="fee-pay-method"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as FeePaymentMethod)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  >
                    <option value="upi">UPI Transfer</option>
                    <option value="bank_transfer">Bank Transfer (NEFT / IMPS)</option>
                    <option value="card">Card / POS</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="fee-pay-ref" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    UTR / Transaction Reference
                  </label>
                  <input
                    id="fee-pay-ref"
                    type="text"
                    required
                    minLength={6}
                    maxLength={64}
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    placeholder="e.g. 604829104822"
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="fee-pay-date" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Payment Date
                  </label>
                  <input
                    id="fee-pay-date"
                    type="date"
                    required
                    value={paidAt}
                    onChange={(e) => setPaidAt(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="fee-pay-note" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Note (Optional)
                </label>
                <input
                  id="fee-pay-note"
                  type="text"
                  value={studentNote}
                  onChange={(e) => setStudentNote(e.target.value)}
                  placeholder="Installment # or payer remark"
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <label htmlFor="fee-pay-proof" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Payment Screenshot (Optional · JPG, PNG, WEBP)
                </label>
                <label
                  htmlFor="fee-pay-proof"
                  className="neu-inset flex items-center justify-between px-4 py-3 rounded-xl text-xs cursor-pointer hover:bg-white/[0.03]"
                >
                  <span className="truncate text-[#BFC3C9]">
                    {screenshotFile ? screenshotFile.name : 'Choose receipt screenshot...'}
                  </span>
                  <Upload className="w-4 h-4 text-white shrink-0" aria-hidden="true" />
                </label>
                <input
                  id="fee-pay-proof"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => setScreenshotFile(e.target.files?.[0] || null)}
                  className="sr-only"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPayModalOpen(false)}
                  className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="neu-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                  {submitting ? 'Submitting...' : 'Submit for Verification'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
