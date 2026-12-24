import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Ban,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  Layers,
  Plus,
  RefreshCw,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import { ensureArray, normalizeAdminStudentRow } from '../../shared/normalizers';
import type {
  AdmissionEnquiryItem,
  AttendanceStatus,
  BatchItem,
  BranchItem,
  CertificateItem,
  CourseItem,
} from '../../shared/types';
import { ModalPortal } from '../ModalPortal';
import { CourseMultiSelectPicker } from './CourseMultiSelectPicker';

interface AdminSimsViewProps {
  courses: CourseItem[];
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
  initialEnquiryToConvert?: AdmissionEnquiryItem | null;
  onClearEnquiryToConvert?: () => void;
  onStudentAdmitted?: () => void;
}

type SimsTab = 'admission' | 'course_students' | 'batches' | 'attendance' | 'certificates';

interface CourseStudentRow {
  id: number;
  student_id: string;
  admission_number: string | null;
  full_name: string;
  phone: string | null;
  email: string | null;
  status: string;
  valid_until: string;
  enrollment_id: number;
  batch_id: number | null;
  batch_name: string | null;
  batch_code: string | null;
  instructor_name: string | null;
  completion_status: string | null;
  completedLessons: number;
  totalLessons: number;
  progressPct: number;
  attendancePct: number;
  bestScore: number | null;
  certificateEligibleComputed: boolean;
  eligibilityReasons: string[];
  issuedCertificate: { id: number; certificate_code: string; status: string } | null;
  feeStatus: string;
  outstandingInr: number;
}

interface AttendanceEntryRow {
  student_id: number;
  student_code: string;
  student_name: string;
  batch_id: number | null;
  batch_name: string | null;
  attendance_date: string;
  status: AttendanceStatus | null;
  remarks: string;
  monthly_percentage: number;
  monthly_total_days: number;
}

interface SimpleStudentOption {
  id: number;
  student_id: string;
  full_name: string;
  status: string;
  assignedCourseIds: number[];
}

export const AdminSimsView: React.FC<AdminSimsViewProps> = ({
  courses,
  onNotify,
  initialEnquiryToConvert,
  onClearEnquiryToConvert,
  onStudentAdmitted,
}) => {
  const [tab, setTab] = useState<SimsTab>('admission');
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [studentsList, setStudentsList] = useState<SimpleStudentOption[]>([]);

  // --- Admission Form State ---
  const today = new Date().toISOString().slice(0, 10);
  const nextYear = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [altPhone, setAltPhone] = useState('');
  const [email, setEmail] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState('');
  const [qualification, setQualification] = useState('');
  const [schoolCollege, setSchoolCollege] = useState('');
  const [passingYear, setPassingYear] = useState('');
  const [previousMarks, setPreviousMarks] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [branchId, setBranchId] = useState('');
  const [enrollmentDate, setEnrollmentDate] = useState(today);
  const [validFrom, setValidFrom] = useState(today);
  const [validUntil, setValidUntil] = useState(nextYear);
  const [admNotes, setAdmNotes] = useState('');
  const [createLogin, setCreateLogin] = useState(true);
  const [temporaryPassword, setTemporaryPassword] = useState('Bright@2026');
  const [requirePasswordChange, setRequirePasswordChange] = useState(false);
  const [studentIdOverride, setStudentIdOverride] = useState('');
  const [selectedCourseIds, setSelectedCourseIds] = useState<number[]>([]);
  const [admBatchId, setAdmBatchId] = useState('');
  const [admInstructor, setAdmInstructor] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [enquiryId, setEnquiryId] = useState<number | null>(null);
  const [admitting, setAdmitting] = useState(false);
  const [admittedResult, setAdmittedResult] = useState<{
    id: number;
    studentId: string;
    admissionNumber: string;
    fullName: string;
  } | null>(null);

  // --- Course-Wise Students ---
  const [cwCourseId, setCwCourseId] = useState<string>(courses[0] ? String(courses[0].id) : '');
  const [cwStudents, setCwStudents] = useState<CourseStudentRow[]>([]);
  const [cwTotalLessons, setCwTotalLessons] = useState(0);
  const [cwLoading, setCwLoading] = useState(false);
  const [editingEnrollment, setEditingEnrollment] = useState<CourseStudentRow | null>(null);
  const [enrStatus, setEnrStatus] = useState<'in_progress' | 'completed' | 'dropped'>('in_progress');
  const [enrBatchId, setEnrBatchId] = useState('');
  const [enrInstructor, setEnrInstructor] = useState('');
  const [enrEligible, setEnrEligible] = useState(false);
  const [savingEnr, setSavingEnr] = useState(false);

  // --- Batches ---
  const [batchFilterCourse, setBatchFilterCourse] = useState('');
  const [batchModal, setBatchModal] = useState<{ batch?: BatchItem } | null>(null);
  const [bCourseId, setBCourseId] = useState(courses[0] ? String(courses[0].id) : '');
  const [bBranchId, setBBranchId] = useState('');
  const [bCode, setBCode] = useState('');
  const [bName, setBName] = useState('');
  const [bInstructor, setBInstructor] = useState('');
  const [bSchedule, setBSchedule] = useState('');
  const [bStart, setBStart] = useState(today);
  const [bEnd, setBEnd] = useState(nextYear);
  const [bStatus, setBStatus] = useState<'active' | 'completed' | 'archived'>('active');
  const [savingBatch, setSavingBatch] = useState(false);
  const [assignBatchTarget, setAssignBatchTarget] = useState<BatchItem | null>(null);
  const [assignStudentIds, setAssignStudentIds] = useState<number[]>([]);
  const [savingAssign, setSavingAssign] = useState(false);

  // --- Attendance ---
  const [attCourseId, setAttCourseId] = useState(courses[0] ? String(courses[0].id) : '');
  const [attBatchId, setAttBatchId] = useState('');
  const [attDate, setAttDate] = useState(today);
  const [attRecords, setAttRecords] = useState<AttendanceEntryRow[]>([]);
  const [attDraft, setAttDraft] = useState<Record<number, { status: AttendanceStatus; remarks: string }>>({});
  const [attLoading, setAttLoading] = useState(false);
  const [attSaving, setAttSaving] = useState(false);

  // --- Certificates ---
  const [certs, setCerts] = useState<CertificateItem[]>([]);
  const [certsLoading, setCertsLoading] = useState(false);
  const [certStudentId, setCertStudentId] = useState('');
  const [certCourseId, setCertCourseId] = useState(courses[0] ? String(courses[0].id) : '');
  const [certIssueDate, setCertIssueDate] = useState(today);
  const [certGradeRemark, setCertGradeRemark] = useState('Successfully Completed');
  const [issuingCert, setIssuingCert] = useState(false);
  const [revokeCertTarget, setRevokeCertTarget] = useState<CertificateItem | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const activeCourses = useMemo(() => courses.filter((c) => c.status === 'active'), [courses]);

  const loadBaseLists = useCallback(async () => {
    try {
      const [brRes, bRes, stRes] = await Promise.all([
        apiJson<{ branches?: BranchItem[] }>('/api/admin/branches'),
        apiJson<{ batches?: BatchItem[] }>('/api/admin/batches'),
        apiJson<{ students?: unknown[] }>('/api/admin/students'),
      ]);
      setBranches(ensureArray<BranchItem>(brRes?.branches));
      setBatches(ensureArray<BatchItem>(bRes?.batches));
      setStudentsList(
        ensureArray(stRes?.students)
          .map((row) => normalizeAdminStudentRow(row))
          .filter((row): row is NonNullable<typeof row> => row !== null)
      );
    } catch {
      // handled per tab
    }
  }, []);

  useEffect(() => {
    loadBaseLists();
  }, [loadBaseLists]);

  useEffect(() => {
    if (!cwCourseId && activeCourses[0]) setCwCourseId(String(activeCourses[0].id));
    if (!attCourseId && activeCourses[0]) setAttCourseId(String(activeCourses[0].id));
    if (!bCourseId && activeCourses[0]) setBCourseId(String(activeCourses[0].id));
    if (!certCourseId && activeCourses[0]) setCertCourseId(String(activeCourses[0].id));
  }, [activeCourses, cwCourseId, attCourseId, bCourseId, certCourseId]);

  useEffect(() => {
    if (!initialEnquiryToConvert) return;
    setTab('admission');
    setFullName(initialEnquiryToConvert.student_name || '');
    setPhone(initialEnquiryToConvert.mobile || '');
    setEmail(initialEnquiryToConvert.email || '');
    setQualification(initialEnquiryToConvert.qualification || '');
    setAdmNotes(
      [initialEnquiryToConvert.message, initialEnquiryToConvert.follow_up_notes].filter(Boolean).join(' · ')
    );
    setEnquiryId(initialEnquiryToConvert.id);
    const matchedCourse = activeCourses.find((c) =>
      c.title.toLowerCase().includes((initialEnquiryToConvert.interested_course || '').toLowerCase())
    );
    if (matchedCourse) setSelectedCourseIds([matchedCourse.id]);
    const matchedBranch = branches.find((b) =>
      b.name.toLowerCase().includes((initialEnquiryToConvert.preferred_branch || '').toLowerCase())
    );
    if (matchedBranch) setBranchId(String(matchedBranch.id));
  }, [initialEnquiryToConvert, activeCourses, branches]);

  const loadCourseStudents = useCallback(async () => {
    if (!cwCourseId) return;
    setCwLoading(true);
    try {
      const res = await apiJson<{ totalLessons: number; students: CourseStudentRow[] }>(
        `/api/admin/courses/${cwCourseId}/students`
      );
      setCwTotalLessons(res.totalLessons);
      setCwStudents(res.students);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load course students.', 'err');
    } finally {
      setCwLoading(false);
    }
  }, [cwCourseId, onNotify]);

  const loadAttendance = useCallback(async () => {
    if (!attCourseId) return;
    setAttLoading(true);
    try {
      const params = new URLSearchParams({ courseId: attCourseId, date: attDate });
      if (attBatchId) params.set('batchId', attBatchId);
      const res = await apiJson<{ records: AttendanceEntryRow[] }>(`/api/admin/attendance?${params.toString()}`);
      setAttRecords(res.records);
      const next: Record<number, { status: AttendanceStatus; remarks: string }> = {};
      res.records.forEach((r) => {
        next[r.student_id] = {
          status: r.status || 'present',
          remarks: r.remarks || '',
        };
      });
      setAttDraft(next);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load attendance register.', 'err');
    } finally {
      setAttLoading(false);
    }
  }, [attCourseId, attBatchId, attDate, onNotify]);

  const loadCertificates = useCallback(async () => {
    setCertsLoading(true);
    try {
      const res = await apiJson<{ certificates: CertificateItem[] }>('/api/admin/certificates');
      setCerts(res.certificates);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load certificates.', 'err');
    } finally {
      setCertsLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (tab === 'course_students') loadCourseStudents();
    else if (tab === 'attendance') loadAttendance();
    else if (tab === 'certificates') loadCertificates();
  }, [tab, loadCourseStudents, loadAttendance, loadCertificates]);

  const handleAdmitStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdmitting(true);
    setAdmittedResult(null);
    try {
      const res = await apiJson<{ ok: boolean; id: number; studentId: string; admissionNumber: string }>(
        '/api/admin/students/admit',
        {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            phone,
            altPhone: altPhone || undefined,
            email: email || undefined,
            fatherName: fatherName || undefined,
            motherName: motherName || undefined,
            dateOfBirth: dateOfBirth || undefined,
            gender: gender || undefined,
            qualification: qualification || undefined,
            schoolCollege: schoolCollege || undefined,
            passingYear: passingYear || undefined,
            previousMarks: previousMarks || undefined,
            address: address || undefined,
            city: city || undefined,
            state: stateName || undefined,
            pinCode: pinCode || undefined,
            emergencyContact: emergencyContact || undefined,
            branchId: branchId ? Number(branchId) : null,
            enrollmentDate,
            validFrom,
            validUntil,
            notes: admNotes || undefined,
            createLogin,
            temporaryPassword: createLogin ? temporaryPassword : undefined,
            requirePasswordChange,
            studentId: studentIdOverride.trim() || undefined,
            courseIds: selectedCourseIds,
            batchId: admBatchId ? Number(admBatchId) : null,
            instructorName: admInstructor || undefined,
            enquiryId,
          }),
        }
      );

      if (photoFile && res.id) {
        const fd = new FormData();
        fd.append('photo', photoFile);
        await apiJson(`/api/admin/students/${res.id}/photo`, { method: 'POST', body: fd }).catch(() => {
          onNotify('Student admitted, but photo upload failed. You can re-upload inside Profile.', 'err');
        });
      }

      setAdmittedResult({
        id: res.id,
        studentId: res.studentId,
        admissionNumber: res.admissionNumber,
        fullName,
      });
      onNotify(`Admission completed: ${res.studentId} (${res.admissionNumber}).`, 'ok');

      // Reset form
      setFullName('');
      setPhone('');
      setAltPhone('');
      setEmail('');
      setFatherName('');
      setMotherName('');
      setDateOfBirth('');
      setGender('');
      setQualification('');
      setSchoolCollege('');
      setPassingYear('');
      setPreviousMarks('');
      setAddress('');
      setCity('');
      setStateName('');
      setPinCode('');
      setEmergencyContact('');
      setAdmNotes('');
      setStudentIdOverride('');
      setSelectedCourseIds([]);
      setPhotoFile(null);
      setEnquiryId(null);
      onClearEnquiryToConvert?.();
      onStudentAdmitted?.();
      await loadBaseLists();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to admit student.', 'err');
    } finally {
      setAdmitting(false);
    }
  };

  const handleSaveEnrollmentStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEnrollment) return;
    setSavingEnr(true);
    try {
      await apiJson(`/api/admin/enrollments/${editingEnrollment.enrollment_id}/completion`, {
        method: 'POST',
        body: JSON.stringify({
          completionStatus: enrStatus,
          batchId: enrBatchId ? Number(enrBatchId) : null,
          instructorName: enrInstructor,
          certificateEligible: enrEligible,
        }),
      });
      onNotify(`Enrollment updated for ${editingEnrollment.student_id}.`, 'ok');
      setEditingEnrollment(null);
      await loadCourseStudents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update enrollment.', 'err');
    } finally {
      setSavingEnr(false);
    }
  };

  const handleQuickIssueCertificate = async (studentId: number, courseId: number) => {
    try {
      const res = await apiJson<{ certificateCode: string }>('/api/admin/certificates', {
        method: 'POST',
        body: JSON.stringify({ studentId, courseId, issueDate: today, gradeRemark: 'Successfully Completed' }),
      });
      onNotify(`Certificate ${res.certificateCode} issued!`, 'ok');
      await loadCourseStudents();
      if (tab === 'certificates') await loadCertificates();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to issue certificate.', 'err');
    }
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBatch(true);
    try {
      if (batchModal?.batch) {
        await apiJson(`/api/admin/batches/${batchModal.batch.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            branchId: bBranchId ? Number(bBranchId) : null,
            batchName: bName,
            instructorName: bInstructor,
            scheduleText: bSchedule,
            startDate: bStart,
            endDate: bEnd,
            status: bStatus,
          }),
        });
        onNotify('Batch updated.', 'ok');
      } else {
        await apiJson('/api/admin/batches', {
          method: 'POST',
          body: JSON.stringify({
            courseId: Number(bCourseId),
            branchId: bBranchId ? Number(bBranchId) : null,
            batchCode: bCode.trim() || undefined,
            batchName: bName,
            instructorName: bInstructor,
            scheduleText: bSchedule,
            startDate: bStart,
            endDate: bEnd,
            status: bStatus,
          }),
        });
        onNotify('New batch created.', 'ok');
      }
      setBatchModal(null);
      await loadBaseLists();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save batch.', 'err');
    } finally {
      setSavingBatch(false);
    }
  };

  const handleAssignStudentsToBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignBatchTarget) return;
    setSavingAssign(true);
    try {
      const res = await apiJson<{ count: number }>(`/api/admin/batches/${assignBatchTarget.id}/students`, {
        method: 'POST',
        body: JSON.stringify({ studentIds: assignStudentIds }),
      });
      onNotify(`${res.count} student(s) assigned to ${assignBatchTarget.batch_name}.`, 'ok');
      setAssignBatchTarget(null);
      await loadBaseLists();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to assign batch roster.', 'err');
    } finally {
      setSavingAssign(false);
    }
  };

  const downloadFromApi = async (url: string, fallbackName: string) => {
    try {
      const { blob, filename } = await apiBlob(url);
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename || fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Download failed.', 'err');
    }
  };

  const handleSaveAttendance = async () => {
    if (!attCourseId) return;
    setAttSaving(true);
    try {
      const entries = attRecords.map((r) => ({
        studentId: r.student_id,
        status: attDraft[r.student_id]?.status || 'present',
        remarks: attDraft[r.student_id]?.remarks || '',
      }));
      const res = await apiJson<{ saved: number }>('/api/admin/attendance/mark', {
        method: 'POST',
        body: JSON.stringify({
          courseId: Number(attCourseId),
          batchId: attBatchId ? Number(attBatchId) : null,
          date: attDate,
          entries,
        }),
      });
      onNotify(`Saved attendance for ${res.saved} student(s).`, 'ok');
      await loadAttendance();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save attendance.', 'err');
    } finally {
      setAttSaving(false);
    }
  };

  const handleIssueCertificateForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!certStudentId || !certCourseId) return;
    setIssuingCert(true);
    try {
      const res = await apiJson<{ certificateCode: string }>('/api/admin/certificates', {
        method: 'POST',
        body: JSON.stringify({
          studentId: Number(certStudentId),
          courseId: Number(certCourseId),
          issueDate: certIssueDate,
          gradeRemark: certGradeRemark,
        }),
      });
      onNotify(`Certificate ${res.certificateCode} issued!`, 'ok');
      setCertStudentId('');
      await loadCertificates();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to issue certificate.', 'err');
    } finally {
      setIssuingCert(false);
    }
  };

  const handleRevokeCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeCertTarget) return;
    try {
      await apiJson(`/api/admin/certificates/${revokeCertTarget.id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason: revokeReason || 'Revoked by administration' }),
      });
      onNotify(`Certificate ${revokeCertTarget.certificate_code} revoked.`, 'ok');
      setRevokeCertTarget(null);
      setRevokeReason('');
      await loadCertificates();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to revoke certificate.', 'err');
    }
  };

  const filteredBatches = useMemo(
    () => batches.filter((b) => (!batchFilterCourse ? true : String(b.course_id) === batchFilterCourse)),
    [batches, batchFilterCourse]
  );

  return (
    <div className="space-y-6 bx-panel-enter">
      {/* Header */}
      <div className="neu-card-static rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#747B86]">
            STUDENT INFORMATION MANAGEMENT SYSTEM
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50] mt-0.5">
            Admissions, Batches, Attendance &amp; Certificates
          </h1>
          <p className="text-sm text-[#747B86] mt-1">
            Complete institute enrollment desk: admit students, track course-wise readiness, manage batches, record daily attendance, and issue verifiable certificates.
          </p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="neu-inset inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl">
        {(
          [
            { id: 'admission', label: 'New Admission', icon: UserPlus },
            { id: 'course_students', label: 'Course-Wise Students', icon: BookOpen },
            { id: 'batches', label: `Batches (${batches.length})`, icon: Layers },
            { id: 'attendance', label: 'Attendance Register', icon: CalendarCheck2 },
            { id: 'certificates', label: 'Certificates', icon: Award },
          ] as Array<{ id: SimsTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs transition-all ${
                active ? 'neu-btn-primary font-semibold' : 'text-[#252A32] hover:bg-white/70 font-medium'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: NEW ADMISSION */}
      {tab === 'admission' && (
        <div className="space-y-5">
          {enquiryId && (
            <div className="neu-card-static rounded-2xl p-4 border-l-4 border-[#D6AD55] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <p className="font-semibold text-[#142B50]">Converting Admission Enquiry #{enquiryId}</p>
                <p className="text-[#747B86]">Submitting this form will admit the student and automatically mark the enquiry as Admitted.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEnquiryId(null);
                  onClearEnquiryToConvert?.();
                }}
                className="neu-btn-secondary px-3 py-1.5 rounded-xl text-xs"
              >
                Unlink Enquiry
              </button>
            </div>
          )}

          {admittedResult && (
            <div
              role="status"
              className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 flex flex-wrap items-center justify-between gap-4 text-xs text-emerald-900"
            >
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-display text-sm font-bold text-emerald-950">
                    Admission Successful · {admittedResult.fullName}
                  </p>
                  <p className="mt-0.5 font-mono">
                    Student ID: <strong>{admittedResult.studentId}</strong> · Admission No:{' '}
                    <strong>{admittedResult.admissionNumber}</strong>
                  </p>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleAdmitStudent} className="neu-card-static rounded-3xl p-6 sm:p-8 space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Personal & Parent Details */}
              <div className="space-y-4">
                <h2 className="font-display text-base font-bold text-[#142B50] border-b border-[#DDE1EA] pb-2">
                  1. Personal &amp; Family Information
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="adm-fullname" className="block text-xs font-medium text-[#252A32] mb-1">
                      Student Full Name *
                    </label>
                    <input
                      id="adm-fullname"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Full legal name"
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-phone" className="block text-xs font-medium text-[#252A32] mb-1">
                      Mobile Number *
                    </label>
                    <input
                      id="adm-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="10-digit mobile number"
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-alt-phone" className="block text-xs font-medium text-[#252A32] mb-1">
                      Alternate / Parent Phone
                    </label>
                    <input
                      id="adm-alt-phone"
                      type="tel"
                      value={altPhone}
                      onChange={(e) => setAltPhone(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-email" className="block text-xs font-medium text-[#252A32] mb-1">
                      Email Address
                    </label>
                    <input
                      id="adm-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-emergency" className="block text-xs font-medium text-[#252A32] mb-1">
                      Emergency Contact (For ID Card)
                    </label>
                    <input
                      id="adm-emergency"
                      type="text"
                      value={emergencyContact}
                      onChange={(e) => setEmergencyContact(e.target.value)}
                      placeholder="9992369151 or guardian number"
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-father" className="block text-xs font-medium text-[#252A32] mb-1">
                      Father&apos;s Name
                    </label>
                    <input
                      id="adm-father"
                      type="text"
                      value={fatherName}
                      onChange={(e) => setFatherName(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-mother" className="block text-xs font-medium text-[#252A32] mb-1">
                      Mother&apos;s Name
                    </label>
                    <input
                      id="adm-mother"
                      type="text"
                      value={motherName}
                      onChange={(e) => setMotherName(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-dob" className="block text-xs font-medium text-[#252A32] mb-1">
                      Date of Birth
                    </label>
                    <input
                      id="adm-dob"
                      type="date"
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-gender" className="block text-xs font-medium text-[#252A32] mb-1">
                      Gender
                    </label>
                    <select
                      id="adm-gender"
                      value={gender}
                      onChange={(e) => setGender(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="">Select...</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>

                {/* Photo upload */}
                <div>
                  <p className="text-xs font-medium text-[#252A32] mb-1">Passport Photo (Optional, used on Digital ID Card)</p>
                  <label className="neu-inset flex items-center gap-2.5 px-4 py-3 rounded-xl border border-dashed border-[#142B50]/25 cursor-pointer text-xs text-[#252A32]">
                    <Upload className="w-4 h-4 text-[#142B50] shrink-0" aria-hidden="true" />
                    <span className="truncate">{photoFile ? photoFile.name : 'Choose JPG/PNG/WebP photo...'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
                    />
                  </label>
                </div>
              </div>

              {/* Address & Academic Background */}
              <div className="space-y-4">
                <h2 className="font-display text-base font-bold text-[#142B50] border-b border-[#DDE1EA] pb-2">
                  2. Address &amp; Educational Background
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="adm-addr" className="block text-xs font-medium text-[#252A32] mb-1">
                      Residential Address
                    </label>
                    <input
                      id="adm-addr"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-city" className="block text-xs font-medium text-[#252A32] mb-1">
                      City
                    </label>
                    <input
                      id="adm-city"
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-state" className="block text-xs font-medium text-[#252A32] mb-1">
                      State &amp; PIN
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        id="adm-state"
                        type="text"
                        placeholder="State"
                        value={stateName}
                        onChange={(e) => setStateName(e.target.value)}
                        className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                      <input
                        type="text"
                        placeholder="PIN Code"
                        aria-label="PIN Code"
                        value={pinCode}
                        onChange={(e) => setPinCode(e.target.value)}
                        className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="adm-qual" className="block text-xs font-medium text-[#252A32] mb-1">
                      Highest Qualification
                    </label>
                    <input
                      id="adm-qual"
                      type="text"
                      placeholder="10th / 12th / Graduate"
                      value={qualification}
                      onChange={(e) => setQualification(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-school" className="block text-xs font-medium text-[#252A32] mb-1">
                      School / College Name
                    </label>
                    <input
                      id="adm-school"
                      type="text"
                      value={schoolCollege}
                      onChange={(e) => setSchoolCollege(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-year" className="block text-xs font-medium text-[#252A32] mb-1">
                      Passing Year
                    </label>
                    <input
                      id="adm-year"
                      type="text"
                      value={passingYear}
                      onChange={(e) => setPassingYear(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-marks" className="block text-xs font-medium text-[#252A32] mb-1">
                      Percentage / Grade
                    </label>
                    <input
                      id="adm-marks"
                      type="text"
                      value={previousMarks}
                      onChange={(e) => setPreviousMarks(e.target.value)}
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="adm-notes" className="block text-xs font-medium text-[#252A32] mb-1">
                      Counselor / Office Remarks
                    </label>
                    <input
                      id="adm-notes"
                      type="text"
                      value={admNotes}
                      onChange={(e) => setAdmNotes(e.target.value)}
                      placeholder="Scholarship notes, timing preference, documents verified..."
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Section 3: Course Assignment & Login Credentials */}
            <div className="space-y-4 pt-4 border-t border-[#DDE1EA]">
              <div className="space-y-4">
                <h2 className="font-display text-base font-bold text-[#142B50] border-b border-[#DDE1EA] pb-2">
                  3. Course, Batch &amp; Portal Credentials
                </h2>
                <CourseMultiSelectPicker
                  label="Assign Courses"
                  required
                  selectedIds={selectedCourseIds}
                  onChange={setSelectedCourseIds}
                  helperText="Loaded live from Cloud Firestore. Select one or more courses for this admission."
                  maxHeightClass="max-h-48"
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="adm-branch" className="block text-xs font-medium text-[#252A32] mb-1">
                      Branch
                    </label>
                    <select
                      id="adm-branch"
                      value={branchId}
                      onChange={(e) => setBranchId(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="">Main Campus</option>
                      {branches.map((br) => (
                        <option key={br.id} value={String(br.id)}>
                          {br.name} ({br.city})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="adm-batch" className="block text-xs font-medium text-[#252A32] mb-1">
                      Batch (Optional)
                    </label>
                    <select
                      id="adm-batch"
                      value={admBatchId}
                      onChange={(e) => setAdmBatchId(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="">Assign later</option>
                      {batches.map((b) => (
                        <option key={b.id} value={String(b.id)}>
                          {b.batch_code} · {b.batch_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="adm-inst" className="block text-xs font-medium text-[#252A32] mb-1">
                      Instructor
                    </label>
                    <input
                      id="adm-inst"
                      type="text"
                      value={admInstructor}
                      onChange={(e) => setAdmInstructor(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="adm-stuid" className="block text-xs font-medium text-[#252A32] mb-1">
                      Student ID (blank=auto)
                    </label>
                    <input
                      id="adm-stuid"
                      type="text"
                      placeholder="BF-2026-..."
                      value={studentIdOverride}
                      onChange={(e) => setStudentIdOverride(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-enrdate" className="block text-xs font-medium text-[#252A32] mb-1">
                      Admission Date
                    </label>
                    <input
                      id="adm-enrdate"
                      type="date"
                      value={enrollmentDate}
                      onChange={(e) => setEnrollmentDate(e.target.value)}
                      className="neu-input w-full px-2.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-vfrom" className="block text-xs font-medium text-[#252A32] mb-1">
                      Valid From
                    </label>
                    <input
                      id="adm-vfrom"
                      type="date"
                      value={validFrom}
                      onChange={(e) => setValidFrom(e.target.value)}
                      className="neu-input w-full px-2.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-vuntil" className="block text-xs font-medium text-[#252A32] mb-1">
                      Valid Until
                    </label>
                    <input
                      id="adm-vuntil"
                      type="date"
                      value={validUntil}
                      onChange={(e) => setValidUntil(e.target.value)}
                      className="neu-input w-full px-2.5 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="neu-inset rounded-2xl p-3.5 space-y-2.5 text-xs">
                  <label className="flex items-center gap-2 font-semibold text-[#142B50] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createLogin}
                      onChange={(e) => setCreateLogin(e.target.checked)}
                      className="accent-[#142B50]"
                    />
                    Create Student Portal Login Account Immediately
                  </label>
                  {createLogin && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label htmlFor="adm-temppw" className="block text-[11px] text-[#747B86] mb-1">
                          Temporary Password (min 8 chars)
                        </label>
                        <input
                          id="adm-temppw"
                          type="text"
                          required={createLogin}
                          minLength={8}
                          value={temporaryPassword}
                          onChange={(e) => setTemporaryPassword(e.target.value)}
                          className="neu-input w-full px-3 py-1.5 rounded-lg text-xs font-mono"
                        />
                      </div>
                      <label className="flex items-center gap-2 text-[11px] text-[#252A32] sm:mt-5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={requirePasswordChange}
                          onChange={(e) => setRequirePasswordChange(e.target.checked)}
                          className="accent-[#142B50]"
                        />
                        Require password change on 1st login
                      </label>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end pt-3">
                <button
                  type="submit"
                  disabled={admitting}
                  className="neu-btn-primary inline-flex items-center gap-2 px-6 py-3 rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                  {admitting ? 'Creating Admission Record...' : 'Admit Student & Generate ID'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: COURSE-WISE STUDENTS */}
      {tab === 'course_students' && (
        <div className="space-y-5">
          <div className="neu-card-static rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="cw-course-select" className="text-xs font-semibold text-[#142B50]">
                Select Course:
              </label>
              <select
                id="cw-course-select"
                value={cwCourseId}
                onChange={(e) => setCwCourseId(e.target.value)}
                className="neu-input px-3.5 py-2 rounded-xl text-xs font-medium min-w-[240px]"
              >
                {activeCourses.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.title}
                  </option>
                ))}
              </select>
              <span className="text-xs font-mono text-[#747B86]">
                {cwStudents.length} student(s) · {cwTotalLessons} published lessons
              </span>
            </div>
            <button
              type="button"
              onClick={loadCourseStudents}
              className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>

          <div className="neu-card-static rounded-2xl overflow-hidden">
            {cwLoading ? (
              <div className="p-8 text-center text-xs text-[#747B86]">Loading course-wise student tracker...</div>
            ) : cwStudents.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#747B86]">No active students enrolled in this course yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[880px]">
                  <thead>
                    <tr className="border-b border-[#DDE1EA] bg-[#F1F2F6] text-[#747B86]">
                      <th className="px-4 py-3 font-medium">Student</th>
                      <th className="px-4 py-3 font-medium">Batch / Instructor</th>
                      <th className="px-4 py-3 font-medium text-right">Lessons</th>
                      <th className="px-4 py-3 font-medium text-right">Attendance</th>
                      <th className="px-4 py-3 font-medium text-right">Best Exam</th>
                      <th className="px-4 py-3 font-medium">Cert Status</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDE1EA]">
                    {cwStudents.map((st) => (
                      <tr key={st.enrollment_id} className="hover:bg-[#F6F5F1]">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#142B50]">{st.full_name}</p>
                          <p className="font-mono text-[11px] text-[#747B86]">
                            {st.student_id} {st.admission_number ? `· ${st.admission_number}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-[#252A32]">
                          <p>{st.batch_name || 'Unassigned'}</p>
                          <p className="text-[11px] text-[#747B86]">{st.instructor_name || '—'}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-right text-[#142B50] tabular-nums">
                          {st.progressPct}% ({st.completedLessons}/{st.totalLessons})
                        </td>
                        <td className="px-4 py-3 font-mono text-right text-[#252A32] tabular-nums">
                          {st.attendancePct}%
                        </td>
                        <td className="px-4 py-3 font-mono text-right text-[#252A32] tabular-nums">
                          {st.bestScore !== null ? `${st.bestScore}%` : '—'}
                        </td>
                        <td className="px-4 py-3 space-y-1">
                          <span className="inline-block px-2 py-0.5 rounded bg-[#F1F2F6] border border-[#DDE1EA] font-mono text-[10px] uppercase text-[#142B50]">
                            {st.completion_status || 'in_progress'}
                          </span>
                          {st.issuedCertificate ? (
                            <p className="text-[11px] font-mono text-emerald-700 font-semibold">
                              Cert: {st.issuedCertificate.certificate_code}
                            </p>
                          ) : st.certificateEligibleComputed ? (
                            <p className="text-[11px] text-emerald-700 font-medium">Certificate Ready</p>
                          ) : (
                            <p className="text-[10px] text-[#747B86]" title={ensureArray<string>(st.eligibilityReasons).join(', ')}>
                              {ensureArray<string>(st.eligibilityReasons)[0] || 'In progress'}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEnrollment(st);
                              setEnrStatus((st.completion_status as 'in_progress' | 'completed' | 'dropped') || 'in_progress');
                              setEnrBatchId(st.batch_id ? String(st.batch_id) : '');
                              setEnrInstructor(st.instructor_name || '');
                              setEnrEligible(st.certificateEligibleComputed);
                            }}
                            className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px]"
                          >
                            <Edit3 className="w-3 h-3" aria-hidden="true" />
                            Update
                          </button>
                          {!st.issuedCertificate && (
                            <button
                              type="button"
                              onClick={() => handleQuickIssueCertificate(st.id, Number(cwCourseId))}
                              className="neu-btn-primary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold"
                            >
                              <Award className="w-3 h-3" aria-hidden="true" />
                              Issue Cert
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: BATCHES */}
      {tab === 'batches' && (
        <div className="space-y-5">
          <div className="neu-card-static rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filter batches by course"
                value={batchFilterCourse}
                onChange={(e) => setBatchFilterCourse(e.target.value)}
                className="neu-input px-3.5 py-2 rounded-xl text-xs"
              >
                <option value="">All Courses</option>
                {activeCourses.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => {
                setBCourseId(activeCourses[0] ? String(activeCourses[0].id) : '');
                setBBranchId('');
                setBCode('');
                setBName('');
                setBInstructor('');
                setBSchedule('Mon-Sat · 10:00 AM - 12:00 PM');
                setBStart(today);
                setBEnd(nextYear);
                setBStatus('active');
                setBatchModal({});
              }}
              className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Create Batch
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredBatches.length === 0 ? (
              <div className="col-span-full neu-card-static rounded-2xl p-8 text-center text-xs text-[#747B86]">
                No batches created yet.
              </div>
            ) : (
              filteredBatches.map((b) => (
                <div key={b.id} className="neu-card rounded-2xl p-5 space-y-3 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#142B50]/10 text-[#142B50]">
                        {b.batch_code}
                      </span>
                      <span className="font-mono text-[10px] uppercase text-[#747B86]">{b.status}</span>
                    </div>
                    <h3 className="font-display text-base font-bold text-[#142B50]">{b.batch_name}</h3>
                    <p className="text-xs font-medium text-[#252A32]">{b.course_title}</p>
                    <p className="text-[11px] text-[#747B86]">
                      Instructor: {b.instructor_name || 'TBA'} · {b.schedule_text || 'Flexible'}
                    </p>
                    <p className="text-[11px] font-mono text-[#747B86]">
                      {b.student_count || 0} student(s) · Start: {formatDateShort(b.start_date)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-3 border-t border-[#DDE1EA]">
                    <button
                      type="button"
                      onClick={() => {
                        setAssignBatchTarget(b);
                        setAssignStudentIds(
                          studentsList
                            .filter((s) => ensureArray<number>(s.assignedCourseIds).includes(b.course_id))
                            .slice(0, 0)
                            .map((s) => s.id)
                        );
                      }}
                      className="neu-btn-primary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold"
                    >
                      <Users className="w-3 h-3" aria-hidden="true" />
                      Assign Students
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBCourseId(String(b.course_id));
                        setBBranchId(b.branch_id ? String(b.branch_id) : '');
                        setBCode(b.batch_code);
                        setBName(b.batch_name);
                        setBInstructor(b.instructor_name);
                        setBSchedule(b.schedule_text);
                        setBStart(b.start_date);
                        setBEnd(b.end_date);
                        setBStatus(b.status);
                        setBatchModal({ batch: b });
                      }}
                      className="neu-btn-secondary px-2.5 py-1.5 rounded-lg text-[11px]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadFromApi(`/api/admin/batches/${b.id}/export`, `Batch_${b.batch_code}.xlsx`)}
                      className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px]"
                    >
                      <FileSpreadsheet className="w-3 h-3" aria-hidden="true" />
                      Excel
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ATTENDANCE */}
      {tab === 'attendance' && (
        <div className="space-y-5">
          <div className="neu-card-static rounded-2xl p-5 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="att-course" className="block text-[11px] font-medium text-[#747B86] mb-1">
                  Course
                </label>
                <select
                  id="att-course"
                  value={attCourseId}
                  onChange={(e) => {
                    setAttCourseId(e.target.value);
                    setAttBatchId('');
                  }}
                  className="neu-input px-3 py-2 rounded-xl text-xs min-w-[200px]"
                >
                  {activeCourses.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="att-batch" className="block text-[11px] font-medium text-[#747B86] mb-1">
                  Batch Filter
                </label>
                <select
                  id="att-batch"
                  value={attBatchId}
                  onChange={(e) => setAttBatchId(e.target.value)}
                  className="neu-input px-3 py-2 rounded-xl text-xs"
                >
                  <option value="">All Batches</option>
                  {batches
                    .filter((b) => String(b.course_id) === attCourseId)
                    .map((b) => (
                      <option key={b.id} value={String(b.id)}>
                        {b.batch_name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label htmlFor="att-date" className="block text-[11px] font-medium text-[#747B86] mb-1">
                  Attendance Date
                </label>
                <input
                  id="att-date"
                  type="date"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="neu-input px-3 py-2 rounded-xl text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = { ...attDraft };
                  attRecords.forEach((r) => {
                    next[r.student_id] = { status: 'present', remarks: next[r.student_id]?.remarks || '' };
                  });
                  setAttDraft(next);
                }}
                className="neu-btn-secondary px-3 py-2 rounded-xl text-xs"
              >
                Mark All Present
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadFromApi(
                    `/api/admin/attendance/export?month=${attDate.slice(0, 7)}&courseId=${attCourseId}`,
                    `BrightFuture_Attendance_${attDate.slice(0, 7)}.xlsx`
                  )
                }
                className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                Export Monthly Excel
              </button>
              <button
                type="button"
                disabled={attSaving || attRecords.length === 0}
                onClick={handleSaveAttendance}
                className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                {attSaving ? 'Saving...' : 'Save Attendance'}
              </button>
            </div>
          </div>

          <div className="neu-card-static rounded-2xl overflow-hidden">
            {attLoading ? (
              <div className="p-8 text-center text-xs text-[#747B86]">Loading student roster...</div>
            ) : attRecords.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#747B86]">No enrolled students found for this selection.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[760px]">
                  <thead>
                    <tr className="border-b border-[#DDE1EA] bg-[#F1F2F6] text-[#747B86]">
                      <th className="px-4 py-3 font-medium">Student</th>
                      <th className="px-4 py-3 font-medium">Batch</th>
                      <th className="px-4 py-3 font-medium">Month %</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDE1EA]">
                    {attRecords.map((r) => {
                      const entry = attDraft[r.student_id] || { status: 'present', remarks: '' };
                      return (
                        <tr key={r.student_id} className="hover:bg-[#F6F5F1]">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[#142B50]">{r.student_name}</p>
                            <p className="font-mono text-[11px] text-[#747B86]">{r.student_code}</p>
                          </td>
                          <td className="px-4 py-3 text-[#252A32]">{r.batch_name || '—'}</td>
                          <td className="px-4 py-3 font-mono text-[#142B50] font-semibold">
                            {r.monthly_percentage}% ({r.monthly_total_days}d)
                          </td>
                          <td className="px-4 py-3">
                            <div className="inline-flex gap-1">
                              {(['present', 'absent', 'late', 'excused'] as AttendanceStatus[]).map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() =>
                                    setAttDraft((prev) => ({
                                      ...prev,
                                      [r.student_id]: { ...entry, status: st },
                                    }))
                                  }
                                  className={`px-2.5 py-1 rounded-lg text-[11px] capitalize font-medium border transition-all ${
                                    entry.status === st
                                      ? st === 'absent'
                                        ? 'bg-red-600 text-white border-red-700'
                                        : 'bg-[#142B50] text-white border-[#0B1930]'
                                      : 'bg-white text-[#252A32] border-[#DDE1EA]'
                                  }`}
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="text"
                              value={entry.remarks}
                              onChange={(e) =>
                                setAttDraft((prev) => ({
                                  ...prev,
                                  [r.student_id]: { ...entry, remarks: e.target.value },
                                }))
                              }
                              placeholder="Optional note..."
                              className="neu-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: CERTIFICATES */}
      {tab === 'certificates' && (
        <div className="space-y-6">
          <form onSubmit={handleIssueCertificateForm} className="neu-card-static rounded-2xl p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-[#142B50]">Issue Verifiable Course Certificate</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div>
                <label htmlFor="cert-stu" className="block text-xs font-medium text-[#252A32] mb-1">
                  Student
                </label>
                <select
                  id="cert-stu"
                  required
                  value={certStudentId}
                  onChange={(e) => setCertStudentId(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="">Select student...</option>
                  {studentsList.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.student_id} · {s.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="cert-course" className="block text-xs font-medium text-[#252A32] mb-1">
                  Completed Course
                </label>
                <select
                  id="cert-course"
                  required
                  value={certCourseId}
                  onChange={(e) => setCertCourseId(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  {activeCourses.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="cert-date" className="block text-xs font-medium text-[#252A32] mb-1">
                  Issue Date
                </label>
                <input
                  id="cert-date"
                  type="date"
                  required
                  value={certIssueDate}
                  onChange={(e) => setCertIssueDate(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="cert-grade" className="block text-xs font-medium text-[#252A32] mb-1">
                  Grade / Remark
                </label>
                <input
                  id="cert-grade"
                  type="text"
                  required
                  value={certGradeRemark}
                  onChange={(e) => setCertGradeRemark(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={issuingCert}
                className="neu-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                <Award className="w-3.5 h-3.5" aria-hidden="true" />
                {issuingCert ? 'Issuing Certificate...' : 'Issue Certificate'}
              </button>
            </div>
          </form>

          <div className="neu-card-static rounded-2xl overflow-hidden">
            {certsLoading ? (
              <div className="p-8 text-center text-xs text-[#747B86]">Loading issued certificates...</div>
            ) : certs.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#747B86]">No certificates issued yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[780px]">
                  <thead>
                    <tr className="border-b border-[#DDE1EA] bg-[#F1F2F6] text-[#747B86]">
                      <th className="px-4 py-3 font-medium">Certificate Code</th>
                      <th className="px-4 py-3 font-medium">Student</th>
                      <th className="px-4 py-3 font-medium">Course &amp; Grade</th>
                      <th className="px-4 py-3 font-medium">Issued</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDE1EA]">
                    {certs.map((c) => (
                      <tr key={c.id} className="hover:bg-[#F6F5F1]">
                        <td className="px-4 py-3 font-mono font-bold text-[#142B50]">{c.certificate_code}</td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#142B50]">{c.student_name_snapshot}</p>
                          <p className="font-mono text-[11px] text-[#747B86]">{c.student_code_snapshot}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-[#252A32] font-medium">{c.course_title_snapshot}</p>
                          <p className="text-[11px] text-[#747B86]">{c.grade_remark}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-[#747B86]">{formatDateShort(c.issue_date)}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase font-semibold ${
                              c.status === 'valid'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                            }`}
                          >
                            {c.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              downloadFromApi(
                                `/api/admin/certificates/${encodeURIComponent(c.certificate_code)}/pdf`,
                                `${c.certificate_code}.pdf`
                              )
                            }
                            className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                          >
                            <Download className="w-3 h-3" aria-hidden="true" />
                            PDF
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const url = `${window.location.origin}/verify/certificate?code=${encodeURIComponent(
                                c.certificate_code
                              )}`;
                              await navigator.clipboard.writeText(url).catch(() => {});
                              onNotify('Certificate verify link copied.', 'ok');
                            }}
                            className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                          >
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            Verify Link
                          </button>
                          {c.status === 'valid' && (
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeCertTarget(c);
                                setRevokeReason('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                            >
                              <Ban className="w-3 h-3" aria-hidden="true" />
                              Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Update Enrollment Completion */}
      {editingEnrollment && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleSaveEnrollmentStatus} className="liquid-glass-floating bx-modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#DDE1EA] pb-3">
                <h3 className="font-display text-lg font-bold text-[#142B50]">
                  Update Status · {editingEnrollment.student_id}
                </h3>
                <button type="button" onClick={() => setEditingEnrollment(null)} className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Completion Status</label>
                <select
                  value={enrStatus}
                  onChange={(e) => setEnrStatus(e.target.value as 'in_progress' | 'completed' | 'dropped')}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                  <option value="dropped">Dropped</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Batch</label>
                <select
                  value={enrBatchId}
                  onChange={(e) => setEnrBatchId(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="">Unassigned</option>
                  {batches
                    .filter((b) => String(b.course_id) === cwCourseId)
                    .map((b) => (
                      <option key={b.id} value={String(b.id)}>
                        {b.batch_code} · {b.batch_name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Instructor</label>
                <input
                  type="text"
                  value={enrInstructor}
                  onChange={(e) => setEnrInstructor(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-[#252A32]">
                <input
                  type="checkbox"
                  checked={enrEligible}
                  onChange={(e) => setEnrEligible(e.target.checked)}
                  className="accent-[#142B50]"
                />
                Mark Certificate Eligible
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingEnrollment(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
                  Cancel
                </button>
                <button type="submit" disabled={savingEnr} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">
                  {savingEnr ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Modal: Create/Edit Batch */}
      {batchModal && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleSaveBatch} className="liquid-glass-floating bx-modal-enter w-full max-w-lg rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#DDE1EA] pb-3">
                <h3 className="font-display text-lg font-bold text-[#142B50]">
                  {batchModal.batch ? `Edit Batch · ${batchModal.batch.batch_code}` : 'Create Training Batch'}
                </h3>
                <button type="button" onClick={() => setBatchModal(null)} className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              {!batchModal.batch && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#252A32] mb-1">Course *</label>
                    <select
                      required
                      value={bCourseId}
                      onChange={(e) => setBCourseId(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      {activeCourses.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#252A32] mb-1">Batch Code (blank=auto)</label>
                    <input
                      type="text"
                      value={bCode}
                      onChange={(e) => setBCode(e.target.value)}
                      placeholder="B-2026-WD1"
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Batch Name *</label>
                <input
                  type="text"
                  required
                  value={bName}
                  onChange={(e) => setBName(e.target.value)}
                  placeholder="Morning Web Batch A"
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Instructor Name</label>
                  <input
                    type="text"
                    value={bInstructor}
                    onChange={(e) => setBInstructor(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Branch</label>
                  <select
                    value={bBranchId}
                    onChange={(e) => setBBranchId(e.target.value)}
                    className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="">Main Campus</option>
                    {branches.map((br) => (
                      <option key={br.id} value={String(br.id)}>
                        {br.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Timing &amp; Days Schedule</label>
                <input
                  type="text"
                  value={bSchedule}
                  onChange={(e) => setBSchedule(e.target.value)}
                  className="neu-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Start Date</label>
                  <input type="date" value={bStart} onChange={(e) => setBStart(e.target.value)} className="neu-input w-full px-2.5 py-2 rounded-xl text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">End Date</label>
                  <input type="date" value={bEnd} onChange={(e) => setBEnd(e.target.value)} className="neu-input w-full px-2.5 py-2 rounded-xl text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Status</label>
                  <select value={bStatus} onChange={(e) => setBStatus(e.target.value as typeof bStatus)} className="neu-input w-full px-2.5 py-2 rounded-xl text-xs">
                    <option value="active">Active</option>
                    <option value="completed">Completed</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setBatchModal(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
                  Cancel
                </button>
                <button type="submit" disabled={savingBatch} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">
                  {savingBatch ? 'Saving...' : 'Save Batch'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Modal: Assign Students to Batch */}
      {assignBatchTarget && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleAssignStudentsToBatch} className="liquid-glass-floating bx-modal-enter w-full max-w-lg rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#DDE1EA] pb-3">
                <div>
                  <h3 className="font-display text-lg font-bold text-[#142B50]">
                    Assign Roster · {assignBatchTarget.batch_name}
                  </h3>
                  <p className="text-xs text-[#747B86]">{assignBatchTarget.course_title}</p>
                </div>
                <button type="button" onClick={() => setAssignBatchTarget(null)} className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                {studentsList.map((s) => {
                  const checked = assignStudentIds.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs cursor-pointer border ${
                        checked ? 'bg-[#142B50] text-white border-[#142B50]' : 'neu-inset text-[#252A32] border-[#DDE1EA]'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setAssignStudentIds((prev) =>
                              checked ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                            )
                          }
                          className="accent-[#D6AD55]"
                        />
                        <span className="font-mono font-semibold">{s.student_id}</span>
                        <span className="truncate">{s.full_name}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAssignBatchTarget(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
                  Cancel
                </button>
                <button type="submit" disabled={savingAssign} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">
                  {savingAssign ? 'Updating...' : `Save Roster (${assignStudentIds.length})`}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Modal: Revoke Certificate */}
      {revokeCertTarget && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleRevokeCertificate} className="liquid-glass-floating bx-modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
              <h3 className="font-display text-lg font-bold text-[#142B50]">
                Revoke Certificate · {revokeCertTarget.certificate_code}
              </h3>
              <p className="text-xs text-[#747B86]">
                Public verification for this code will immediately display <strong>Revoked</strong> with your reason.
              </p>
              <input
                type="text"
                required
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Reason for revocation..."
                className="neu-input w-full px-3.5 py-2.5 rounded-xl text-xs"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRevokeCertTarget(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-xl text-xs font-semibold bg-red-600 text-white hover:bg-red-700">
                  Revoke Certificate
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
