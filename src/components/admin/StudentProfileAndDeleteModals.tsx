import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  ClipboardCheck,
  FolderGit2,
  ShieldAlert,
  Trash2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { apiJson, formatDateShort } from '../../lib/api';
import { ModalPortal } from '../ModalPortal';
import type { AdminStudentRow } from './AdminStudentsView';

interface StudentProfileData {
  student: AdminStudentRow & {
    address?: string | null;
    enrollment_date?: string | null;
    notes?: string | null;
    archived_at?: string | null;
    archived_by?: string | null;
  };
  courses: Array<{
    id: number;
    title: string;
    slug: string;
    assigned_at: string;
    total_lessons: number;
    completed_lessons: number;
  }>;
  assessments: Array<{
    id: number;
    assessment_title: string;
    course_title: string;
    mode: string;
    final_score: number | null;
    subjective_status: string;
    created_at: string;
  }>;
  projects: Array<{
    id: number;
    title: string;
    course_title: string;
    category: string;
    status: string;
    updated_at: string;
  }>;
  feeSummary: {
    has_plan: boolean;
    total_payable_inr: number;
    net_paid_inr: number;
    outstanding_inr: number;
    status: string;
  };
  feePayments: Array<{
    id: number;
    amount_inr: number;
    payment_method: string;
    reference_no: string | null;
    paid_at: string;
    status: string;
    receipt_number: string | null;
  }>;
}

export const StudentProfileModal: React.FC<{
  studentId: number;
  onClose: () => void;
}> = ({ studentId, onClose }) => {
  const [data, setData] = useState<StudentProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    apiJson<StudentProfileData>(`/api/admin/students/${studentId}/profile`)
      .then((res) => setData(res))
      .catch((e) => setErr(e instanceof Error ? e.message : 'Unable to load student profile.'))
      .finally(() => setLoading(false));
  }, [studentId]);

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-profile-title"
        className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
      >
        <div className="liquid-glass-floating bx-modal-enter w-full max-w-4xl rounded-3xl p-6 sm:p-8 my-auto space-y-5">
          <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl neu-inset flex items-center justify-center text-white">
                <User className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 id="student-profile-title" className="font-display text-xl font-bold text-white">
                  {data ? `${data.student.full_name} · ${data.student.student_id}` : 'Student Record'}
                </h2>
                <p className="text-xs text-[#BFC3C9]">
                  Academic progress, assessment results, projects, and fee payment ledger.
                </p>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close profile modal" className="neu-btn-secondary p-2 rounded-xl">
              <X className="w-4 h-4" />
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-[#8E939B]">Loading complete profile...</div>
          ) : err || !data ? (
            <div className="p-6 text-center text-xs text-red-300">{err || 'Profile unavailable.'}</div>
          ) : (
            <div className="space-y-5">
              {/* Identity & Validity Details */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="neu-inset rounded-2xl p-3.5 space-y-1">
                  <p className="text-[#8E939B]">Contact</p>
                  <p className="text-white">{data.student.email || 'No email'}</p>
                  <p className="text-[#BFC3C9] font-mono">{data.student.phone || 'No mobile'}</p>
                  {data.student.address && <p className="text-[#8E939B]">{data.student.address}</p>}
                </div>
                <div className="neu-inset rounded-2xl p-3.5 space-y-1">
                  <p className="text-[#8E939B]">Enrollment &amp; Validity</p>
                  <p className="text-white font-mono">
                    {formatDateShort(data.student.valid_from)} → {formatDateShort(data.student.valid_until)}
                  </p>
                  <p className="text-[#BFC3C9]">
                    Status: <strong className="text-white">{data.student.archived_at ? 'Archived' : data.student.status}</strong>
                  </p>
                  {data.student.enrollment_date && (
                    <p className="text-[#8E939B]">Enrolled: {formatDateShort(data.student.enrollment_date)}</p>
                  )}
                </div>
                <div className="neu-inset rounded-2xl p-3.5 space-y-1">
                  <p className="text-[#8E939B] flex items-center gap-1.5">
                    <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
                    Fee Summary
                  </p>
                  {data.feeSummary.has_plan ? (
                    <>
                      <p className="text-white font-mono">
                        Paid ₹{data.feeSummary.net_paid_inr.toLocaleString('en-IN')} / ₹{data.feeSummary.total_payable_inr.toLocaleString('en-IN')}
                      </p>
                      <p className="text-[#BFC3C9] font-mono">
                        Outstanding: ₹{data.feeSummary.outstanding_inr.toLocaleString('en-IN')}
                      </p>
                    </>
                  ) : (
                    <p className="text-[#8E939B]">No fee plan assigned</p>
                  )}
                </div>
              </div>

              {data.student.notes && (
                <div className="neu-inset rounded-xl px-4 py-2.5 text-xs text-[#D2D5DA]">
                  <span className="text-[#8E939B] font-medium mr-2">Admin Notes:</span>
                  {data.student.notes}
                </div>
              )}

              {/* Courses & Progress */}
              <div className="neu-card-static rounded-2xl p-4 space-y-3">
                <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  Assigned Courses ({data.courses.length})
                </h3>
                {data.courses.length === 0 ? (
                  <p className="text-xs text-[#8E939B]">No courses assigned.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {data.courses.map((c) => {
                      const pct = c.total_lessons > 0 ? Math.round((c.completed_lessons / c.total_lessons) * 100) : 0;
                      return (
                        <div key={c.id} className="neu-inset rounded-xl p-3 space-y-1.5 text-xs">
                          <div className="flex justify-between gap-2">
                            <span className="text-white font-medium">{c.title}</span>
                            <span className="font-mono text-[#BFC3C9]">{pct}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                            <div className="h-full bg-white" style={{ width: `${pct}%` }} />
                          </div>
                          <p className="text-[11px] text-[#8E939B]">
                            {c.completed_lessons}/{c.total_lessons} lessons completed
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Assessments & Projects */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="neu-card-static rounded-2xl p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Recent Assessments ({data.assessments.length})
                  </h3>
                  {data.assessments.length === 0 ? (
                    <p className="text-xs text-[#8E939B]">No exam attempts recorded.</p>
                  ) : (
                    <div className="space-y-1.5 text-xs max-h-40 overflow-y-auto">
                      {data.assessments.map((a) => (
                        <div key={a.id} className="neu-inset rounded-xl px-3 py-2 flex justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-white truncate">{a.assessment_title}</p>
                            <p className="text-[10px] text-[#8E939B]">{a.course_title}</p>
                          </div>
                          <span className="font-mono text-white shrink-0">
                            {a.final_score !== null ? `${a.final_score}%` : a.subjective_status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="neu-card-static rounded-2xl p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <FolderGit2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Submitted Projects ({data.projects.length})
                  </h3>
                  {data.projects.length === 0 ? (
                    <p className="text-xs text-[#8E939B]">No project submissions yet.</p>
                  ) : (
                    <div className="space-y-1.5 text-xs max-h-40 overflow-y-auto">
                      {data.projects.map((p) => (
                        <div key={p.id} className="neu-inset rounded-xl px-3 py-2 flex justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-white truncate">{p.title}</p>
                            <p className="text-[10px] text-[#8E939B]">{p.course_title}</p>
                          </div>
                          <span className="font-mono text-[11px] uppercase text-[#BFC3C9] shrink-0">{p.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {data.feePayments.length > 0 && (
                <div className="neu-card-static rounded-2xl p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-white">Fee Payment History</h3>
                  <div className="max-h-36 overflow-y-auto space-y-1.5 text-xs">
                    {data.feePayments.map((fp) => (
                      <div key={fp.id} className="neu-inset rounded-xl px-3 py-2 flex flex-wrap justify-between gap-2">
                        <span className="font-mono text-white">₹{fp.amount_inr.toLocaleString('en-IN')}</span>
                        <span className="text-[#BFC3C9] uppercase font-mono">{fp.payment_method} · {fp.reference_no || '—'}</span>
                        <span className="text-[#8E939B] font-mono">{formatDateShort(fp.paid_at)} · {fp.status}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-white/10">
            <button type="button" onClick={onClose} className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold">
              Close Profile
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};

interface StudentDeleteConfirmModalProps {
  targets: AdminStudentRow[];
  isSuperAdmin: boolean;
  onClose: () => void;
  onCompleted: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const StudentDeleteConfirmModal: React.FC<StudentDeleteConfirmModalProps> = ({
  targets,
  isSuperAdmin,
  onClose,
  onCompleted,
  onNotify,
}) => {
  const isBulk = targets.length > 1;
  const singleTarget = targets[0];
  const [actionMode, setActionMode] = useState<'archive' | 'permanent'>('archive');
  const [confirmInput, setConfirmInput] = useState('');
  const [processing, setProcessing] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const requiredPhrase = isBulk ? 'PERMANENT DELETE' : singleTarget?.student_id || '';

  const handleConfirm = async () => {
    setErr(null);
    setProcessing(true);
    try {
      if (actionMode === 'archive') {
        if (isBulk) {
          const res = await apiJson<{ archivedCount: number }>('/api/admin/students/bulk-archive', {
            method: 'POST',
            body: JSON.stringify({ studentIds: targets.map((t) => t.id) }),
          });
          onNotify(`${res.archivedCount} student(s) archived. Login blocked while preserving all records.`, 'ok');
        } else if (singleTarget) {
          await apiJson(`/api/admin/students/${singleTarget.id}/archive`, { method: 'POST' });
          onNotify(`Student ${singleTarget.student_id} archived cleanly.`, 'ok');
        }
      } else {
        if (!isSuperAdmin) {
          setErr('Permanent deletion requires Super Admin permission.');
          setProcessing(false);
          return;
        }
        if (confirmInput.trim().toUpperCase() !== requiredPhrase.toUpperCase()) {
          setErr(`Please type "${requiredPhrase}" to confirm permanent deletion.`);
          setProcessing(false);
          return;
        }
        if (isBulk) {
          const res = await apiJson<{ deletedCount: number; retainedFinancialRecords: number }>(
            '/api/admin/students/bulk-delete',
            {
              method: 'POST',
              body: JSON.stringify({
                studentIds: targets.map((t) => t.id),
                confirmPhrase: confirmInput.trim(),
              }),
            }
          );
          onNotify(
            `${res.deletedCount} student(s) permanently deleted (${res.retainedFinancialRecords} financial records retained).`,
            'ok'
          );
        } else if (singleTarget) {
          const res = await apiJson<{ deletedStudentId: string; retainedFinancialRecords: number }>(
            `/api/admin/students/${singleTarget.id}?confirmStudentId=${encodeURIComponent(confirmInput.trim())}`,
            { method: 'DELETE' }
          );
          onNotify(
            `Student ${res.deletedStudentId} permanently deleted (${res.retainedFinancialRecords} financial records retained).`,
            'ok'
          );
        }
      }
      onCompleted();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Operation failed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="stu-delete-title"
        className="fixed inset-0 z-[90] liquid-glass-backdrop flex items-center justify-center p-4"
      >
        <div className="liquid-glass-floating bx-modal-enter w-full max-w-xl rounded-3xl p-6 sm:p-7 space-y-5">
          <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2.5 text-white">
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
              <h2 id="stu-delete-title" className="font-display text-lg font-bold">
                {isBulk ? `Manage ${targets.length} Selected Students` : `Manage Account · ${singleTarget?.student_id}`}
              </h2>
            </div>
            <button type="button" onClick={onClose} aria-label="Close confirmation modal" className="neu-btn-secondary p-1.5 rounded-xl">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="neu-inset rounded-2xl p-3.5 text-xs space-y-1 max-h-28 overflow-y-auto">
            {targets.map((t) => (
              <p key={t.id} className="text-white">
                <span className="font-mono font-semibold">{t.student_id}</span> · {t.full_name}
              </p>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <button
              type="button"
              onClick={() => setActionMode('archive')}
              className={`text-left p-4 rounded-2xl transition-all space-y-1.5 ${
                actionMode === 'archive' ? 'neu-btn-primary' : 'neu-inset text-[#D2D5DA]'
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                <Archive className="w-4 h-4" aria-hidden="true" />
                <span>A. Archive / Deactivate (Safe)</span>
              </div>
              <p className={`text-[11px] leading-relaxed ${actionMode === 'archive' ? 'text-black/80' : 'text-[#8E939B]'}`}>
                Immediately blocks login &amp; course access while preserving 100% of progress, exam results, projects, fees, and payment receipts. Can be restored anytime.
              </p>
            </button>

            <button
              type="button"
              disabled={!isSuperAdmin}
              onClick={() => setActionMode('permanent')}
              className={`text-left p-4 rounded-2xl transition-all space-y-1.5 disabled:opacity-45 ${
                actionMode === 'permanent' ? 'border border-red-400/60 bg-red-500/20 text-white' : 'neu-inset text-[#D2D5DA]'
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                <span>B. Permanent Delete {isSuperAdmin ? '' : '(Super Admin Only)'}</span>
              </div>
              <p className="text-[11px] leading-relaxed text-[#BFC3C9]">
                Removes personal profile, login credentials, enrollments, and study records. Fee receipts &amp; UTR audit records are anonymized and retained for legal compliance.
              </p>
            </button>
          </div>

          {actionMode === 'permanent' && (
            <div className="rounded-2xl border border-red-400/35 bg-red-500/10 p-4 space-y-2.5 text-xs">
              <div className="flex items-start gap-2 text-red-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <p>
                  This cannot be undone. Personal profile, login password, course progress, and uploaded project files will be removed. All payment receipts and audit logs remain preserved in the Retained Financial Ledger.
                </p>
              </div>
              <div>
                <label htmlFor="perm-del-confirm" className="block text-[11px] font-medium text-white mb-1">
                  Type <span className="font-mono font-bold">{requiredPhrase}</span> to confirm:
                </label>
                <input
                  id="perm-del-confirm"
                  type="text"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  placeholder={requiredPhrase}
                  className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono"
                />
              </div>
            </div>
          )}

          {err && (
            <div role="alert" className="px-3.5 py-2.5 rounded-xl border border-red-400/40 bg-red-500/10 text-xs text-red-200">
              {err}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2 border-t border-white/10">
            <button type="button" onClick={onClose} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
              Cancel
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={handleConfirm}
              className={`px-5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 ${
                actionMode === 'permanent'
                  ? 'bg-red-500 hover:bg-red-400 text-white'
                  : 'neu-btn-primary'
              }`}
            >
              {processing
                ? 'Processing...'
                : actionMode === 'permanent'
                  ? 'Permanently Delete'
                  : isBulk
                    ? 'Archive Selected'
                    : 'Archive Student'}
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
