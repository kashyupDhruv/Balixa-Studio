import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  Plus,
  Receipt,
  RotateCcw,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import type {
  FeeAdjustmentItem,
  FeeAdjustmentType,
  FeeInstallmentItem,
  FeeLedgerSummary,
  FeePaymentItem,
  FeePaymentMethod,
} from '../../shared/types';

interface AdminLedgerRow {
  student: {
    id: number;
    student_id: string;
    full_name: string;
    status: string;
    valid_until: string;
  };
  courses: Array<{ id: number; title: string }>;
  summary: FeeLedgerSummary;
  adjustments: FeeAdjustmentItem[];
  installments: FeeInstallmentItem[];
  payments: FeePaymentItem[];
}

interface AdminFeesResponse {
  report: {
    totalAssignedInr: number;
    totalCollectedInr: number;
    totalPendingInr: number;
    totalOutstandingInr: number;
    overdueAccountsCount: number;
    pendingVerificationsCount: number;
  };
  studentLedgers: AdminLedgerRow[];
  payments: FeePaymentItem[];
}

interface AdminFeesViewProps {
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
  onUpdated?: () => void;
}

function fmtInr(val: number): string {
  return `₹${val.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export const AdminFeesView: React.FC<AdminFeesViewProps> = ({ onNotify, onUpdated }) => {
  const [data, setData] = useState<AdminFeesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<'ledger' | 'verifications' | 'receipts'>('ledger');

  // Selected student drawer/modal
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);

  // Plan editor
  const [baseFeeInr, setBaseFeeInr] = useState('');
  const [regFeeInr, setRegFeeInr] = useState('');
  const [planDueDate, setPlanDueDate] = useState('');
  const [planNotes, setPlanNotes] = useState('');
  const [savingPlan, setSavingPlan] = useState(false);

  // Adjustment editor
  const [adjType, setAdjType] = useState<FeeAdjustmentType>('discount');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjDesc, setAdjDesc] = useState('');
  const [savingAdj, setSavingAdj] = useState(false);

  // Offline / Cash payment form
  const [offAmount, setOffAmount] = useState('');
  const [offMethod, setOffMethod] = useState<FeePaymentMethod>('cash');
  const [offRef, setOffRef] = useState('');
  const [offDate, setOffDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [offRemark, setOffRemark] = useState('');
  const [savingOffline, setSavingOffline] = useState(false);

  // Installment builder rows
  const [instRows, setInstRows] = useState<Array<{ title: string; amountInr: string; dueDate: string }>>([]);
  const [savingInst, setSavingInst] = useState(false);

  // Screenshot preview modal & verification remarks
  const [screenshotPreviewUrl, setScreenshotPreviewUrl] = useState<string | null>(null);
  const [remarksById, setRemarksById] = useState<Record<number, string>>({});
  const [busyPaymentId, setBusyPaymentId] = useState<number | null>(null);

  const loadFees = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiJson<AdminFeesResponse>('/api/admin/fees');
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load financial ledger.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadFees();
  }, [loadFees]);

  const activeLedger = data?.studentLedgers.find((l) => l.student.id === selectedStudentId) || null;

  const openManageStudent = (row: AdminLedgerRow) => {
    setSelectedStudentId(row.student.id);
    setBaseFeeInr(String(row.summary.base_fee_inr || 25000));
    setRegFeeInr(String(row.summary.registration_fee_inr || 1500));
    setPlanDueDate(row.summary.next_due_date?.slice(0, 10) || '2026-12-31');
    setPlanNotes(row.summary.notes || '');
    setInstRows(
      row.installments.map((inst) => ({
        title: inst.title,
        amountInr: String(inst.amount_inr),
        dueDate: inst.due_date.slice(0, 10),
      }))
    );
    setOffAmount(row.summary.outstanding_inr > 0 ? String(row.summary.outstanding_inr) : '');
    setOffRef('');
    setOffRemark('');
    setAdjAmount('');
    setAdjDesc('');
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLedger) return;
    setSavingPlan(true);
    try {
      await apiJson('/api/admin/fees/account', {
        method: 'POST',
        body: JSON.stringify({
          studentId: activeLedger.student.id,
          baseFeeInr: Number(baseFeeInr),
          registrationFeeInr: Number(regFeeInr),
          dueDate: planDueDate,
          notes: planNotes,
        }),
      });
      onNotify('Student fee plan updated.', 'ok');
      await loadFees();
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save fee plan.', 'err');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleAddAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLedger) return;
    setSavingAdj(true);
    try {
      await apiJson(`/api/admin/fees/${activeLedger.student.id}/adjustments`, {
        method: 'POST',
        body: JSON.stringify({
          adjustmentType: adjType,
          amountInr: Number(adjAmount),
          description: adjDesc,
        }),
      });
      setAdjAmount('');
      setAdjDesc('');
      onNotify('Audited fee adjustment recorded.', 'ok');
      await loadFees();
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record adjustment.', 'err');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleSaveInstallments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLedger) return;
    setSavingInst(true);
    try {
      await apiJson(`/api/admin/fees/${activeLedger.student.id}/installments`, {
        method: 'PUT',
        body: JSON.stringify({
          installments: instRows.map((r) => ({
            title: r.title,
            amountInr: Number(r.amountInr),
            dueDate: r.dueDate,
          })),
        }),
      });
      onNotify('Installment schedule saved.', 'ok');
      await loadFees();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update installments.', 'err');
    } finally {
      setSavingInst(false);
    }
  };

  const handleRecordOffline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLedger) return;
    setSavingOffline(true);
    try {
      const res = await apiJson<{ receiptNumber: string }>(
        `/api/admin/fees/${activeLedger.student.id}/offline-payment`,
        {
          method: 'POST',
          body: JSON.stringify({
            amountInr: Number(offAmount),
            paymentMethod: offMethod,
            referenceNo: offRef || null,
            paidAt: offDate,
            remark: offRemark,
          }),
        }
      );
      setOffAmount('');
      setOffRef('');
      setOffRemark('');
      onNotify(`Verified receipt ${res.receiptNumber} issued.`, 'ok');
      await loadFees();
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record offline payment.', 'err');
    } finally {
      setSavingOffline(false);
    }
  };

  const handleReviewPayment = async (paymentId: number, decision: 'approved' | 'rejected' | 'refunded') => {
    setBusyPaymentId(paymentId);
    try {
      const res = await apiJson<{ receiptNumber: string | null }>(`/api/admin/fees/payments/${paymentId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          remark: remarksById[paymentId] || '',
        }),
      });
      onNotify(
        decision === 'approved'
          ? `Fee payment verified (${res.receiptNumber || 'receipt generated'}).`
          : `Fee payment marked ${decision}.`,
        'ok'
      );
      await loadFees();
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Review action failed.', 'err');
    } finally {
      setBusyPaymentId(null);
    }
  };

  const handleViewScreenshot = async (paymentId: number) => {
    try {
      const { blob } = await apiBlob(`/api/admin/fees/payments/${paymentId}/screenshot`);
      const url = URL.createObjectURL(blob);
      if (screenshotPreviewUrl) URL.revokeObjectURL(screenshotPreviewUrl);
      setScreenshotPreviewUrl(url);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Screenshot unavailable.', 'err');
    }
  };

  const handleDownloadReceipt = async (payment: FeePaymentItem) => {
    try {
      const { blob, filename } = await apiBlob(`/api/admin/fees/payments/${payment.id}/receipt`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `${payment.receipt_number || `Receipt_${payment.id}`}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download receipt.', 'err');
    }
  };

  const handleExportCsv = () => {
    if (!data) return;
    const header = [
      'Student ID',
      'Student Name',
      'Status',
      'Base Fee (INR)',
      'Reg Fee (INR)',
      'Charges (INR)',
      'Discounts+Scholarships+Waivers (INR)',
      'Total Payable (INR)',
      'Net Paid (INR)',
      'Outstanding (INR)',
      'Next Due Date',
    ];
    const rows = data.studentLedgers.map((l) => [
      l.student.student_id,
      `"${l.student.full_name.replace(/"/g, '""')}"`,
      l.summary.status,
      l.summary.base_fee_inr,
      l.summary.registration_fee_inr,
      l.summary.additional_charges_inr,
      l.summary.discounts_inr + l.summary.scholarships_inr + l.summary.waivers_inr,
      l.summary.total_payable_inr,
      l.summary.net_paid_inr,
      l.summary.outstanding_inr,
      l.summary.next_due_date || '',
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BALIXA_Fee_Ledger_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    onNotify('Fee ledger CSV exported.', 'ok');
  };

  if (loading || !data) {
    return <div className="h-64 rounded-3xl neu-card-static animate-pulse" />;
  }

  const pendingPayments = data.payments.filter((p) => p.status === 'pending');

  return (
    <div className="space-y-6 bx-panel-enter">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Fee Management & Ledger</h1>
          <p className="text-sm text-[#BFC3C9] mt-1">
            Assign fee plans, record offline cash/bank receipts, verify student UPI claims, and export financial reports.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="neu-btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium shrink-0"
        >
          <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
          Export Ledger CSV
        </button>
      </div>

      {/* Financial Report KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Fees Assigned', value: fmtInr(data.report.totalAssignedInr), sub: 'Net payable across cohorts' },
          { label: 'Verified Collections', value: fmtInr(data.report.totalCollectedInr), sub: 'Approved cash, bank & UPI' },
          {
            label: 'Total Outstanding',
            value: fmtInr(data.report.totalOutstandingInr),
            sub: `${data.report.overdueAccountsCount} overdue account(s)`,
          },
          {
            label: 'Pending Verification',
            value: `${data.report.pendingVerificationsCount} (${fmtInr(data.report.totalPendingInr)})`,
            sub: 'Awaiting admin bank check',
          },
        ].map((k) => (
          <div key={k.label} className="neu-card rounded-2xl p-5 space-y-1">
            <p className="text-xs text-[#BFC3C9]">{k.label}</p>
            <p className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums">{k.value}</p>
            <p className="text-[11px] font-mono text-[#8E939B]">{k.sub}</p>
          </div>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="neu-inset inline-flex p-1.5 rounded-2xl gap-1.5">
        {[
          { id: 'ledger', label: 'Student Fee Ledger' },
          { id: 'verifications', label: `Pending Claims (${pendingPayments.length})` },
          { id: 'receipts', label: `All Transactions (${data.payments.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
              subTab === t.id ? 'neu-btn-primary' : 'text-[#BFC3C9] hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'ledger' && (
        <div className="liquid-glass rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-white/10 text-[#BFC3C9]">
                <th className="py-3.5 px-4 font-medium">Student</th>
                <th className="py-3.5 px-4 font-medium">Tracks</th>
                <th className="py-3.5 px-4 font-medium text-right">Total Payable</th>
                <th className="py-3.5 px-4 font-medium text-right">Net Paid</th>
                <th className="py-3.5 px-4 font-medium text-right">Outstanding</th>
                <th className="py-3.5 px-4 font-medium">Status</th>
                <th className="py-3.5 px-4 font-medium text-right">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {data.studentLedgers.map((row) => (
                <tr key={row.student.id} className="hover:bg-white/[0.02]">
                  <td className="py-3.5 px-4">
                    <p className="font-semibold text-white">{row.student.full_name}</p>
                    <p className="font-mono text-[11px] text-[#8E939B]">{row.student.student_id}</p>
                  </td>
                  <td className="py-3.5 px-4 text-[#BFC3C9] max-w-[200px] truncate">
                    {row.courses.map((c) => c.title).join(', ') || 'No courses assigned'}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-white text-right tabular-nums">
                    {row.summary.has_plan ? fmtInr(row.summary.total_payable_inr) : '—'}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-white text-right tabular-nums">
                    {row.summary.has_plan ? fmtInr(row.summary.net_paid_inr) : '—'}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-[#BFC3C9] font-semibold text-right tabular-nums">
                    {row.summary.has_plan ? fmtInr(row.summary.outstanding_inr) : '—'}
                  </td>
                  <td className="py-3.5 px-4 font-mono">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
                        row.summary.status === 'paid'
                          ? 'bg-white text-black font-semibold'
                          : row.summary.status === 'overdue'
                            ? 'bg-white/[0.16] text-white border border-white/35 font-semibold'
                            : row.summary.status === 'partial'
                              ? 'bg-white/[0.1] text-[#F5F5F5] border border-white/20'
                              : 'bg-white/[0.05] text-[#BFC3C9] border border-white/10'
                      }`}
                    >
                      {row.summary.status.toUpperCase()}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => openManageStudent(row)}
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium"
                    >
                      <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
                      {row.summary.has_plan ? 'Manage Ledger' : 'Assign Fee Plan'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'verifications' && (
        <div className="space-y-4">
          {pendingPayments.length === 0 ? (
            <div className="neu-card-static rounded-2xl p-8 text-center text-xs text-[#8E939B]">
              No pending student fee verification claims.
            </div>
          ) : (
            pendingPayments.map((p) => (
              <div key={p.id} className="neu-card-static rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-white">{p.student_code}</span>
                    <span className="text-sm font-semibold text-white">{p.student_name}</span>
                    <span className="px-2.5 py-0.5 rounded-md bg-white/[0.12] text-white border border-white/25 font-mono text-[11px]">
                      PENDING VERIFICATION
                    </span>
                  </div>
                  <p className="text-xs text-[#BFC3C9]">
                    Amount: <strong className="font-mono text-white">{fmtInr(p.amount_inr)}</strong> · Method:{' '}
                    <span className="uppercase font-mono">{p.payment_method.replace('_', ' ')}</span> · Ref:{' '}
                    <span className="font-mono text-white">{p.reference_no || 'N/A'}</span> · Paid:{' '}
                    {formatDateShort(p.paid_at)}
                  </p>
                  {p.student_note && <p className="text-xs text-[#8E939B]">Student Note: {p.student_note}</p>}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  {p.has_screenshot && (
                    <button
                      type="button"
                      onClick={() => handleViewScreenshot(p.id)}
                      className="neu-btn-secondary inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      Proof
                    </button>
                  )}
                  <input
                    type="text"
                    aria-label={`Verification remark for payment ${p.id}`}
                    placeholder="Admin remark (optional)"
                    value={remarksById[p.id] || ''}
                    onChange={(e) => setRemarksById((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    className="neu-input px-3 py-2 rounded-xl text-xs min-w-[170px]"
                  />
                  <button
                    type="button"
                    disabled={busyPaymentId === p.id}
                    onClick={() => handleReviewPayment(p.id, 'approved')}
                    className="neu-btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busyPaymentId === p.id}
                    onClick={() => handleReviewPayment(p.id, 'rejected')}
                    className="neu-btn-secondary inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs text-[#F5F5F5] disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Reject
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'receipts' && (
        <div className="liquid-glass rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-white/10 text-[#BFC3C9]">
                <th className="py-3 px-4 font-medium">Receipt</th>
                <th className="py-3 px-4 font-medium">Student</th>
                <th className="py-3 px-4 font-medium">Method & Ref</th>
                <th className="py-3 px-4 font-medium text-right">Amount</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 px-4 font-mono text-white">
                    {p.receipt_number || `TXN-${p.id}`}
                    <p className="text-[10px] text-[#8E939B]">{formatDateShort(p.paid_at)}</p>
                  </td>
                  <td className="py-3 px-4">
                    <span className="text-white font-medium">{p.student_name}</span>
                    <p className="font-mono text-[11px] text-[#8E939B]">{p.student_code}</p>
                  </td>
                  <td className="py-3 px-4 font-mono">
                    <span className="uppercase text-white">{p.payment_method.replace('_', ' ')}</span>
                    <p className="text-[11px] text-[#8E939B]">{p.reference_no || 'OFFLINE'}</p>
                  </td>
                  <td className="py-3 px-4 font-mono text-white font-semibold text-right tabular-nums">
                    {fmtInr(p.amount_inr)}
                  </td>
                  <td className="py-3 px-4 font-mono uppercase text-[11px]">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-md ${
                        p.status === 'approved'
                          ? 'bg-white text-black font-semibold'
                          : p.status === 'pending'
                            ? 'bg-white/[0.12] text-white border border-white/25'
                            : 'bg-white/[0.06] text-[#BFC3C9] border border-white/15'
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                    {p.status === 'approved' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDownloadReceipt(p)}
                          className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                          PDF
                        </button>
                        <button
                          type="button"
                          disabled={busyPaymentId === p.id}
                          onClick={() => handleReviewPayment(p.id, 'refunded')}
                          className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-[#F5F5F5]"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          Refund
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Manage Student Fee Account Modal */}
      {activeLedger && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Manage Fee Ledger for ${activeLedger.student.full_name}`}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="liquid-glass-floating bx-modal-enter w-full max-w-4xl rounded-3xl p-6 sm:p-8 space-y-6 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="text-[11px] font-mono text-[#BFC3C9]">{activeLedger.student.student_id}</p>
                <h2 className="font-display text-xl font-bold text-white">
                  {activeLedger.student.full_name} — Student Financial Ledger
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentId(null)}
                aria-label="Close student ledger"
                className="neu-btn-secondary p-2 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeLedger.summary.has_plan && (
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="neu-inset rounded-xl p-3">
                  <p className="text-[#8E939B]">Total Payable</p>
                  <p className="font-mono text-base font-bold text-white">
                    {fmtInr(activeLedger.summary.total_payable_inr)}
                  </p>
                </div>
                <div className="neu-inset rounded-xl p-3">
                  <p className="text-[#8E939B]">Net Verified Paid</p>
                  <p className="font-mono text-base font-bold text-white">
                    {fmtInr(activeLedger.summary.net_paid_inr)}
                  </p>
                </div>
                <div className="neu-inset rounded-xl p-3">
                  <p className="text-[#8E939B]">Remaining Balance</p>
                  <p className="font-mono text-base font-bold text-white">
                    {fmtInr(activeLedger.summary.outstanding_inr)}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* 1. Fee Plan Assignment */}
              <form onSubmit={handleSavePlan} className="neu-card-static rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-semibold text-white">1. Base Course & Registration Fees</h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="adm-base-fee" className="block text-[11px] text-[#BFC3C9] mb-1">
                      Course Fee (INR)
                    </label>
                    <input
                      id="adm-base-fee"
                      type="number"
                      min={0}
                      required
                      value={baseFeeInr}
                      onChange={(e) => setBaseFeeInr(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-reg-fee" className="block text-[11px] text-[#BFC3C9] mb-1">
                      Registration Fee (INR)
                    </label>
                    <input
                      id="adm-reg-fee"
                      type="number"
                      min={0}
                      required
                      value={regFeeInr}
                      onChange={(e) => setRegFeeInr(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="adm-due-date" className="block text-[11px] text-[#BFC3C9] mb-1">
                    Final Due Date
                  </label>
                  <input
                    id="adm-due-date"
                    type="date"
                    value={planDueDate}
                    onChange={(e) => setPlanDueDate(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="adm-fee-notes" className="block text-[11px] text-[#BFC3C9] mb-1">
                    Ledger Remarks
                  </label>
                  <input
                    id="adm-fee-notes"
                    type="text"
                    value={planNotes}
                    onChange={(e) => setPlanNotes(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="neu-btn-primary w-full py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  {savingPlan ? 'Saving...' : 'Save Fee Plan'}
                </button>
              </form>

              {/* 2. Record Offline / Cash / Bank Receipt */}
              <form onSubmit={handleRecordOffline} className="neu-card-static rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-semibold text-white">
                  2. Record Verified Offline / Cash / Bank Payment
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="adm-off-amt" className="block text-[11px] text-[#BFC3C9] mb-1">
                      Amount (INR)
                    </label>
                    <input
                      id="adm-off-amt"
                      type="number"
                      min={1}
                      required
                      value={offAmount}
                      onChange={(e) => setOffAmount(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-off-method" className="block text-[11px] text-[#BFC3C9] mb-1">
                      Method
                    </label>
                    <select
                      id="adm-off-method"
                      value={offMethod}
                      onChange={(e) => setOffMethod(e.target.value as FeePaymentMethod)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="cash">Cash Desk</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="upi">Verified UPI</option>
                      <option value="card">Card / POS</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="adm-off-ref" className="block text-[11px] text-[#BFC3C9] mb-1">
                      Reference / UTR (Optional for cash)
                    </label>
                    <input
                      id="adm-off-ref"
                      type="text"
                      value={offRef}
                      onChange={(e) => setOffRef(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-off-date" className="block text-[11px] text-[#BFC3C9] mb-1">
                      Payment Date
                    </label>
                    <input
                      id="adm-off-date"
                      type="date"
                      required
                      value={offDate}
                      onChange={(e) => setOffDate(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                </div>
                <input
                  type="text"
                  aria-label="Offline payment remark"
                  placeholder="Receipt remark (e.g. Received at studio counter)"
                  value={offRemark}
                  onChange={(e) => setOffRemark(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
                <button
                  type="submit"
                  disabled={savingOffline || !activeLedger.summary.has_plan}
                  className="neu-btn-primary w-full py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  <Receipt className="inline w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                  {savingOffline ? 'Issuing Receipt...' : 'Record Payment & Issue Receipt'}
                </button>
              </form>

              {/* 3. Audited Adjustments */}
              <form onSubmit={handleAddAdjustment} className="neu-card-static rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-semibold text-white">3. Discounts, Scholarships & Charges</h3>
                <div className="grid grid-cols-2 gap-3">
                  <select
                    aria-label="Adjustment type"
                    value={adjType}
                    onChange={(e) => setAdjType(e.target.value as FeeAdjustmentType)}
                    className="neu-input px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="discount">Discount (-)</option>
                    <option value="scholarship">Scholarship (-)</option>
                    <option value="waiver">Fee Waiver (-)</option>
                    <option value="charge">Additional Charge (+)</option>
                    <option value="correction">Audited Correction (+/-)</option>
                  </select>
                  <input
                    type="number"
                    required
                    aria-label="Adjustment INR amount"
                    placeholder="Amount INR"
                    value={adjAmount}
                    onChange={(e) => setAdjAmount(e.target.value)}
                    className="neu-input px-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <input
                  type="text"
                  required
                  aria-label="Adjustment reason"
                  placeholder="Audit description (e.g. Early-bird cohort discount)"
                  value={adjDesc}
                  onChange={(e) => setAdjDesc(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
                <button
                  type="submit"
                  disabled={savingAdj || !activeLedger.summary.has_plan}
                  className="neu-btn-secondary w-full py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  {savingAdj ? 'Adding...' : 'Add Audited Adjustment'}
                </button>
              </form>

              {/* 4. Installment Plan */}
              <form onSubmit={handleSaveInstallments} className="neu-card-static rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-white">4. Installment Schedule</h3>
                  <button
                    type="button"
                    onClick={() =>
                      setInstRows((prev) => [
                        ...prev,
                        {
                          title: `Installment ${prev.length + 1}`,
                          amountInr: '5000',
                          dueDate: '2026-12-31',
                        },
                      ])
                    }
                    className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                  >
                    <Plus className="w-3 h-3" /> Add Row
                  </button>
                </div>
                <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                  {instRows.map((row, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        required
                        value={row.title}
                        onChange={(e) =>
                          setInstRows((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                        }
                        className="neu-input col-span-5 px-2.5 py-1.5 rounded-lg text-xs"
                      />
                      <input
                        type="number"
                        required
                        min={1}
                        value={row.amountInr}
                        onChange={(e) =>
                          setInstRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, amountInr: e.target.value } : x))
                          )
                        }
                        className="neu-input col-span-3 px-2.5 py-1.5 rounded-lg text-xs font-mono"
                      />
                      <input
                        type="date"
                        required
                        value={row.dueDate}
                        onChange={(e) =>
                          setInstRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, dueDate: e.target.value } : x))
                          )
                        }
                        className="neu-input col-span-3 px-2 py-1.5 rounded-lg text-[11px] font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setInstRows((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Remove installment"
                        className="col-span-1 text-[#BFC3C9] hover:text-white p-1"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={savingInst || !activeLedger.summary.has_plan}
                  className="neu-btn-secondary w-full py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  {savingInst ? 'Saving...' : 'Save Installment Plan'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Screenshot Proof Lightbox */}
      {screenshotPreviewUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Payment Proof Screenshot"
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="liquid-glass-floating max-w-lg w-full rounded-3xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-mono text-white">Submitted Payment Screenshot</p>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(screenshotPreviewUrl);
                  setScreenshotPreviewUrl(null);
                }}
                aria-label="Close screenshot preview"
                className="neu-btn-secondary p-1.5 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img src={screenshotPreviewUrl} alt="Payment proof" className="w-full rounded-2xl max-h-[70vh] object-contain" />
          </div>
        </div>
      )}
    </div>
  );
};
