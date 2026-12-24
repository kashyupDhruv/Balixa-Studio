import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Award,
  BookOpen,
  CalendarCheck2,
  ClipboardCheck,
  FolderGit2,
  IdCard,
  ShieldAlert,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import { normalizeFullStudentProfile } from '../../shared/normalizers';
import { ModalPortal } from '../ModalPortal';
import type { AdminStudentRow } from './AdminStudentsView';

interface FullStudentProfileResponse {
  student: AdminStudentRow & {
    father_name?: string | null;
    mother_name?: string | null;
    qualification?: string | null;
    admission_number?: string | null;
    emergency_contact?: string | null;
    photo_url?: string | null;
    address?: string | null;
    enrollment_date?: string | null;
    notes?: string | null;
    archived_at?: string | null;
    archived_by?: string | null;
  };
  enrollments: Array<{
    id: number;
    course_id: number;
    course_title: string;
    course_slug: string;
    estimated_duration: string;
    batch_code: string | null;
    batch_name: string | null;
    schedule_text: string | null;
    completion_status: string | null;
    assigned_at: string;
  }>;
  attendanceSummary: {
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    percentage: number | null;
  };
  attendanceRecords: Array<{
    id: number;
    attendance_date: string;
    course_title: string;
    status: string;
    remarks: string | null;
  }>;
  idCards: Array<{
    id: number;
    card_number: string;
    template_key: string;
    orientation: string;
    status: string;
    valid_until: string;
  }>;
  certificates: Array<{
    id: number;
    certificate_code: string;
    course_title: string;
    grade: string | null;
    issued_at: string;
    status: string;
  }>;
  examAttempts: Array<{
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
  feeLedger: {
    summary: {
      has_plan: boolean;
      total_payable_inr: number;
      net_paid_inr: number;
      outstanding_inr: number;
      status: string;
    };
    payments: Array<{
      id: number;
      amount_inr: number;
      payment_method: string;
      reference_no: string | null;
      paid_at: string;
      status: string;
      receipt_number: string | null;
    }>;
  };
  auditTimeline: Array<{
    id: number;
    action: string;
    actor_id: string;
    created_at: string;
  }>;
}

type ProfileSectionTab = 'overview' | 'academics' | 'credentials' | 'assessments' | 'audit';

export const StudentProfileModal: React.FC<{
  studentId: number;
  onClose: () => void;
}> = ({ studentId, onClose }) => {
  const [data, setData] = useState<FullStudentProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [section, setSection] = useState<ProfileSectionTab>('overview');
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const loadFullProfile = async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await apiJson<unknown>(`/api/admin/students/${studentId}/full-profile`);
      setData(normalizeFullStudentProfile(res) as FullStudentProfileResponse);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load student profile.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFullProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId]);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    const rawUrl = data?.student.photo_url;
    if (!rawUrl) {
      setPhotoPreviewUrl(null);
      return;
    }
    if (/^(data:|https?:\/\/)/i.test(rawUrl)) {
      setPhotoPreviewUrl(rawUrl);
      return;
    }
    apiBlob(rawUrl)
      .then(({ blob }) => {
        if (!active) return;
        objUrl = URL.createObjectURL(blob);
        setPhotoPreviewUrl(objUrl);
      })
      .catch(() => {
        if (active) setPhotoPreviewUrl(null);
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [data?.student.photo_url]);

  const handlePhotoUpload = async (file: File) => {
    setUploadingPhoto(true);
    try {
      const fd = new FormData();
      fd.append('photo', file);
      await apiJson(`/api/admin/students/${studentId}/photo`, {
        method: 'POST',
        body: fd,
      });
      await loadFullProfile();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to upload photo.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-profile-title"
        className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
      >
        <div className="liquid-glass-floating bx-modal-enter w-full max-w-4xl rounded-3xl p-6 sm:p-8 my-auto space-y-5">
          <div className="flex items-start justify-between gap-4 border-b border-[#DDE1EA] pb-4">
            <div className="flex items-center gap-3.5">
              <div className="w-14 h-14 rounded-2xl neu-inset flex items-center justify-center text-[#142B50] overflow-hidden shrink-0">
                {photoPreviewUrl ? (
                  <img src={photoPreviewUrl} alt={data?.student.full_name || 'Student photo'} className="w-full h-full object-cover" />
                ) : (
                  <User className="w-6 h-6" aria-hidden="true" />
                )}
              </div>
              <div>
                <h2 id="student-profile-title" className="font-display text-xl font-bold text-[#142B50]">
                  {data ? `${data.student.full_name} · ${data.student.student_id}` : 'Student Record'}
                </h2>
                <p className="text-xs text-[#747B86]">
                  Complete SIMS profile: admission identity, courses, attendance, ID cards, certificates &amp; assessments.
                </p>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close profile modal" className="neu-btn-secondary p-2 rounded-xl">
              <X className="w-4 h-4" />
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-[#747B86]">Loading complete SIMS profile...</div>
          ) : err || !data ? (
            <div className="p-6 text-center text-xs text-red-700 font-medium">{err || 'Profile unavailable.'}</div>
          ) : (
            <div className="space-y-5">
              {/* Section Switcher */}
              <div className="neu-inset inline-flex flex-wrap items-center gap-1 p-1 rounded-xl">
                {(
                  [
                    ['overview', 'Overview & Family'],
                    ['academics', 'Courses & Attendance'],
                    ['credentials', 'ID Cards & Certificates'],
                    ['assessments', 'Exams & Projects'],
                    ['audit', 'Audit Log'],
                  ] as Array<[ProfileSectionTab, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSection(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                      section === key ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {section === 'overview' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="neu-inset rounded-2xl p-3.5 space-y-1">
                      <p className="text-[#747B86] font-medium">Contact &amp; Address</p>
                      <p className="text-[#142B50] font-semibold">{data.student.email || 'No email'}</p>
                      <p className="text-[#252A32] font-mono">{data.student.phone || 'No mobile'}</p>
                      {data.student.emergency_contact && (
                        <p className="text-[#747B86]">Emergency: {data.student.emergency_contact}</p>
                      )}
                      {data.student.address && <p className="text-[#747B86]">{data.student.address}</p>}
                    </div>

                    <div className="neu-inset rounded-2xl p-3.5 space-y-1">
                      <p className="text-[#747B86] font-medium">Admission &amp; Validity</p>
                      {data.student.admission_number && (
                        <p className="text-[#142B50] font-mono font-semibold">Adm: {data.student.admission_number}</p>
                      )}
                      <p className="text-[#142B50] font-mono">
                        {formatDateShort(data.student.valid_from)} → {formatDateShort(data.student.valid_until)}
                      </p>
                      <p className="text-[#252A32]">
                        Status:{' '}
                        <strong className="text-[#142B50] uppercase">
                          {data.student.archived_at ? 'Archived' : data.student.status}
                        </strong>
                      </p>
                      {data.student.enrollment_date && (
                        <p className="text-[#747B86]">Enrolled: {formatDateShort(data.student.enrollment_date)}</p>
                      )}
                    </div>

                    <div className="neu-inset rounded-2xl p-3.5 space-y-1">
                      <p className="text-[#747B86] font-medium">Family &amp; Qualification</p>
                      <p className="text-[#252A32]">Father: {data.student.father_name || '—'}</p>
                      <p className="text-[#252A32]">Mother: {data.student.mother_name || '—'}</p>
                      <p className="text-[#252A32]">Qualification: {data.student.qualification || '—'}</p>
                    </div>
                  </div>

                  <div className="neu-card-static rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-[#142B50]">Student Passport Photo (Used on ID Card)</p>
                      <p className="text-[#747B86]">Upload PNG/JPEG/WebP portrait photo to display on digital &amp; printed ID cards.</p>
                    </div>
                    <label className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      {uploadingPhoto ? 'Uploading...' : photoPreviewUrl ? 'Replace Photo' : 'Upload Photo'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        disabled={uploadingPhoto}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handlePhotoUpload(f);
                        }}
                      />
                    </label>
                  </div>

                  {data.student.notes && (
                    <div className="neu-inset rounded-xl px-4 py-2.5 text-xs text-[#252A32]">
                      <span className="text-[#747B86] font-semibold mr-2">Admin Notes:</span>
                      {data.student.notes}
                    </div>
                  )}
                </div>
              )}

              {section === 'academics' && (
                <div className="space-y-4">
                  <div className="neu-card-static rounded-2xl p-4 space-y-3">
                    <h3 className="text-xs font-bold text-[#142B50] flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      Course Enrollments &amp; Batches ({data.enrollments.length})
                    </h3>
                    {data.enrollments.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No courses assigned.</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {data.enrollments.map((en) => (
                          <div key={en.id} className="neu-inset rounded-xl p-3 space-y-1 text-xs">
                            <div className="flex justify-between gap-2">
                              <span className="text-[#142B50] font-semibold">{en.course_title}</span>
                              <span className="font-mono text-[11px] uppercase text-[#747B86]">
                                {en.completion_status || 'in_progress'}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#747B86]">
                              Batch: {en.batch_name ? `${en.batch_name} (${en.batch_code || ''})` : 'Unassigned'}
                              {en.estimated_duration ? ` · ${en.estimated_duration}` : ''}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="neu-card-static rounded-2xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-[#142B50] flex items-center gap-1.5">
                        <CalendarCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Attendance Summary
                      </h3>
                      <span className="font-mono text-xs font-bold text-[#142B50]">
                        {data.attendanceSummary.percentage !== null ? `${data.attendanceSummary.percentage}%` : 'No records'} (
                        {data.attendanceSummary.present}P / {data.attendanceSummary.absent}A / {data.attendanceSummary.late}L)
                      </span>
                    </div>
                    {data.attendanceRecords.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No attendance marked yet.</p>
                    ) : (
                      <div className="max-h-44 overflow-y-auto space-y-1.5 text-xs">
                        {data.attendanceRecords.slice(0, 30).map((att) => (
                          <div key={att.id} className="neu-inset rounded-xl px-3 py-2 flex justify-between gap-2">
                            <span className="font-mono text-[#142B50]">{formatDateShort(att.attendance_date)}</span>
                            <span className="text-[#252A32] truncate">{att.course_title}</span>
                            <span className="font-mono uppercase font-semibold text-[#142B50]">{att.status}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {section === 'credentials' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="neu-card-static rounded-2xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold text-[#142B50] flex items-center gap-1.5">
                      <IdCard className="w-3.5 h-3.5" aria-hidden="true" />
                      Student ID Cards ({data.idCards.length})
                    </h3>
                    {data.idCards.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No ID cards issued yet. Use ID Card Studio to generate one.</p>
                    ) : (
                      <div className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
                        {data.idCards.map((c) => (
                          <div key={c.id} className="neu-inset rounded-xl px-3 py-2 flex justify-between gap-2">
                            <div>
                              <p className="font-mono font-semibold text-[#142B50]">{c.card_number}</p>
                              <p className="text-[11px] text-[#747B86]">
                                {c.template_key} · {c.orientation} · Valid until {formatDateShort(c.valid_until)}
                              </p>
                            </div>
                            <span className="font-mono uppercase text-[11px] font-semibold text-[#142B50]">
                              {c.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="neu-card-static rounded-2xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold text-[#142B50] flex items-center gap-1.5">
                      <Award className="w-3.5 h-3.5" aria-hidden="true" />
                      Certificates Issued ({data.certificates.length})
                    </h3>
                    {data.certificates.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No certificates issued yet.</p>
                    ) : (
                      <div className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
                        {data.certificates.map((cert) => (
                          <div key={cert.id} className="neu-inset rounded-xl px-3 py-2 flex justify-between gap-2">
                            <div>
                              <p className="font-mono font-semibold text-[#142B50]">{cert.certificate_code}</p>
                              <p className="text-[11px] text-[#747B86]">
                                {cert.course_title} {cert.grade ? `· Grade ${cert.grade}` : ''}
                              </p>
                            </div>
                            <span className="font-mono uppercase text-[11px] font-semibold text-[#142B50]">
                              {cert.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {section === 'assessments' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="neu-card-static rounded-2xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold text-[#142B50] flex items-center gap-1.5">
                      <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Recent Assessments ({data.examAttempts.length})
                    </h3>
                    {data.examAttempts.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No exam attempts recorded.</p>
                    ) : (
                      <div className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
                        {data.examAttempts.map((a) => (
                          <div key={a.id} className="neu-inset rounded-xl px-3 py-2 flex justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[#142B50] font-semibold truncate">{a.assessment_title}</p>
                              <p className="text-[10px] text-[#747B86]">{a.course_title}</p>
                            </div>
                            <span className="font-mono font-semibold text-[#142B50] shrink-0">
                              {a.final_score !== null ? `${a.final_score}%` : a.subjective_status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="neu-card-static rounded-2xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold text-[#142B50] flex items-center gap-1.5">
                      <FolderGit2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Submitted Projects ({data.projects.length})
                    </h3>
                    {data.projects.length === 0 ? (
                      <p className="text-xs text-[#747B86]">No project submissions yet.</p>
                    ) : (
                      <div className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
                        {data.projects.map((p) => (
                          <div key={p.id} className="neu-inset rounded-xl px-3 py-2 flex justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[#142B50] font-semibold truncate">{p.title}</p>
                              <p className="text-[10px] text-[#747B86]">{p.course_title}</p>
                            </div>
                            <span className="font-mono text-[11px] uppercase text-[#747B86] shrink-0">{p.status}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {section === 'audit' && (
                <div className="space-y-4">
                  {data.auditTimeline.length === 0 ? (
                    <div className="neu-card-static rounded-2xl p-6 text-center text-xs text-[#747B86]">
                      No audit events recorded for this student account yet.
                    </div>
                  ) : (
                    <div className="neu-card-static rounded-2xl p-4 space-y-2 text-xs">
                      <h3 className="font-bold text-[#142B50]">Account Audit Timeline</h3>
                      <div className="max-h-60 overflow-y-auto space-y-1.5">
                        {data.auditTimeline.map((log) => (
                          <div key={log.id} className="neu-inset rounded-xl px-3 py-2 flex justify-between gap-2">
                            <span className="font-mono font-semibold text-[#142B50]">{log.action}</span>
                            <span className="text-[#747B86] font-mono">
                              {log.actor_id} · {formatDateShort(log.created_at)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-[#DDE1EA]">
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
          <div className="flex items-start justify-between gap-4 border-b border-[#DDE1EA] pb-3">
            <div className="flex items-center gap-2.5 text-[#142B50]">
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
              <p key={t.id} className="text-[#142B50]">
                <span className="font-mono font-bold">{t.student_id}</span> · {t.full_name}
              </p>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <button
              type="button"
              onClick={() => setActionMode('archive')}
              className={`text-left p-4 rounded-2xl transition-all space-y-1.5 ${
                actionMode === 'archive' ? 'neu-btn-primary' : 'neu-inset text-[#252A32]'
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                <Archive className="w-4 h-4" aria-hidden="true" />
                <span>A. Archive / Deactivate (Safe)</span>
              </div>
              <p className={`text-[11px] leading-relaxed ${actionMode === 'archive' ? 'text-white/85' : 'text-[#747B86]'}`}>
                Immediately blocks login &amp; course access while preserving 100% of progress, exam results, projects, fees, and payment receipts. Can be restored anytime.
              </p>
            </button>

            <button
              type="button"
              disabled={!isSuperAdmin}
              onClick={() => setActionMode('permanent')}
              className={`text-left p-4 rounded-2xl transition-all space-y-1.5 disabled:opacity-45 ${
                actionMode === 'permanent'
                  ? 'border border-red-400 bg-red-50 text-red-900'
                  : 'neu-inset text-[#252A32]'
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                <span>B. Permanent Delete {isSuperAdmin ? '' : '(Super Admin Only)'}</span>
              </div>
              <p className={`text-[11px] leading-relaxed ${actionMode === 'permanent' ? 'text-red-800' : 'text-[#747B86]'}`}>
                Removes personal profile, login credentials, enrollments, and study records. Fee receipts &amp; UTR audit records are anonymized and retained for legal compliance.
              </p>
            </button>
          </div>

          {actionMode === 'permanent' && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4 space-y-2.5 text-xs">
              <div className="flex items-start gap-2 text-red-800">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <p>
                  This cannot be undone. Personal profile, login password, course progress, and uploaded project files will be removed. All payment receipts and audit logs remain preserved in the Retained Financial Ledger.
                </p>
              </div>
              <div>
                <label htmlFor="perm-del-confirm" className="block text-[11px] font-semibold text-red-900 mb-1">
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
            <div role="alert" className="px-3.5 py-2.5 rounded-xl border border-red-200 bg-red-50 text-xs text-red-700 font-medium">
              {err}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2 border-t border-[#DDE1EA]">
            <button type="button" onClick={onClose} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
              Cancel
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={handleConfirm}
              className={`px-5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 ${
                actionMode === 'permanent'
                  ? 'bg-red-600 hover:bg-red-700 text-white'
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
