import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  History,
  KeyRound,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import type {
  CourseItem,
  RetainedFinancialRecordItem,
  StudentImportBatchItem,
} from '../../shared/types';
import { ModalPortal } from '../ModalPortal';
import { BulkStudentImportModal } from './BulkStudentImportModal';
import { StudentDeleteConfirmModal, StudentProfileModal } from './StudentProfileAndDeleteModals';

export interface AdminStudentRow {
  id: number;
  student_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  status: 'active' | 'inactive';
  valid_from: string;
  valid_until: string;
  address?: string | null;
  enrollment_date?: string | null;
  notes?: string | null;
  archived_at?: string | null;
  archived_by?: string | null;
  isArchived?: boolean;
  last_login_at: string | null;
  assignedCourseIds: number[];
  completedLessons: number;
  totalLessons: number;
  progressPct: number;
  isExpired: boolean;
  daysRemaining: number;
}

interface AdminStudentsViewProps {
  courses: CourseItem[];
  adminRole?: string;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

type StudentsSubTab = 'directory' | 'import_history' | 'retained_audit';

export const AdminStudentsView: React.FC<AdminStudentsViewProps> = ({
  courses,
  adminRole,
  onNotify,
}) => {
  const isSuperAdmin = adminRole === 'super_admin';
  const [subTab, setSubTab] = useState<StudentsSubTab>('directory');
  const [students, setStudents] = useState<AdminStudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'expired' | 'inactive' | 'archived'>('all');
  const [courseFilter, setCourseFilter] = useState<string>('');

  // Multi-select
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Sub-views data
  const [importHistory, setImportHistory] = useState<StudentImportBatchItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [retainedRecords, setRetainedRecords] = useState<RetainedFinancialRecordItem[]>([]);
  const [retainedLoading, setRetainedLoading] = useState(false);

  // Modals
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [profileStudentId, setProfileStudentId] = useState<number | null>(null);
  const [deleteTargets, setDeleteTargets] = useState<AdminStudentRow[] | null>(null);

  // Create/Edit Student Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminStudentRow | null>(null);
  const [studentId, setStudentId] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [validFrom, setValidFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [validUntil, setValidUntil] = useState(() =>
    new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10)
  );
  const [address, setAddress] = useState('');
  const [enrollmentDate, setEnrollmentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [assignedCourseIds, setAssignedCourseIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<AdminStudentRow | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [resetting, setResetting] = useState(false);

  const loadStudents = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ students: AdminStudentRow[] }>('/api/admin/students');
      setStudents(res.students);
      setSelectedIds((prev) => prev.filter((id) => res.students.some((s) => s.id === id)));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load students.', 'err');
    } finally {
      setLoading(false);
    }
  };

  const loadImportHistory = async () => {
    setHistoryLoading(true);
    try {
      const res = await apiJson<{ history: StudentImportBatchItem[] }>('/api/admin/students/import/history');
      setImportHistory(res.history);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load import history.', 'err');
    } finally {
      setHistoryLoading(false);
    }
  };

  const loadRetainedRecords = async () => {
    setRetainedLoading(true);
    try {
      const res = await apiJson<{ records: RetainedFinancialRecordItem[] }>(
        '/api/admin/students/retained-financial-records'
      );
      setRetainedRecords(res.records);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load retained financial records.', 'err');
    } finally {
      setRetainedLoading(false);
    }
  };

  useEffect(() => {
    loadStudents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (subTab === 'import_history') loadImportHistory();
    else if (subTab === 'retained_audit') loadRetainedRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab]);

  const activeCourses = useMemo(() => courses.filter((c) => c.status === 'active'), [courses]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const courseIdNum = courseFilter ? Number(courseFilter) : null;
    return students.filter((s) => {
      const isArchived = Boolean(s.isArchived || s.archived_at);
      if (statusFilter === 'active' && (s.status !== 'active' || s.isExpired || isArchived)) return false;
      if (statusFilter === 'expired' && (!s.isExpired || isArchived)) return false;
      if (statusFilter === 'inactive' && (s.status !== 'inactive' || isArchived)) return false;
      if (statusFilter === 'archived' && !isArchived) return false;
      if (courseIdNum && !s.assignedCourseIds.includes(courseIdNum)) return false;
      if (!q) return true;
      return (
        s.student_id.toLowerCase().includes(q) ||
        s.full_name.toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q)
      );
    });
  }, [students, query, statusFilter, courseFilter]);

  const filteredIds = useMemo(() => filtered.map((s) => s.id), [filtered]);
  const allVisibleSelected =
    filteredIds.length > 0 && filteredIds.every((id) => selectedIds.includes(id));

  const selectedStudents = useMemo(
    () => students.filter((s) => selectedIds.includes(s.id)),
    [students, selectedIds]
  );

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const toggleSelectRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const downloadFileFromApi = async (url: string, fallbackName: string) => {
    try {
      const { blob, filename } = await apiBlob(url);
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename || fallbackName;
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download file.', 'err');
    }
  };

  const handleExport = (format: 'xlsx' | 'csv') => {
    const params = new URLSearchParams({ format, status: statusFilter });
    if (query.trim()) params.set('q', query.trim());
    if (courseFilter) params.set('courseId', courseFilter);
    downloadFileFromApi(
      `/api/admin/students/export?${params.toString()}`,
      `balixa_students_export.${format}`
    );
  };

  const handleBulkArchive = async () => {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiJson<{ archivedCount: number }>('/api/admin/students/bulk-archive', {
        method: 'POST',
        body: JSON.stringify({ studentIds: selectedIds }),
      });
      onNotify(`${res.archivedCount} student(s) archived safely.`, 'ok');
      setSelectedIds([]);
      await loadStudents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk archive failed.', 'err');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkRestore = async () => {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiJson<{ restoredCount: number }>('/api/admin/students/bulk-restore', {
        method: 'POST',
        body: JSON.stringify({ studentIds: selectedIds }),
      });
      onNotify(`${res.restoredCount} student(s) restored to active status.`, 'ok');
      setSelectedIds([]);
      await loadStudents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk restore failed.', 'err');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRestoreOne = async (s: AdminStudentRow) => {
    try {
      await apiJson(`/api/admin/students/${s.id}/restore`, { method: 'POST' });
      onNotify(`Student ${s.student_id} restored to active status.`, 'ok');
      await loadStudents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to restore student.', 'err');
    }
  };

  const openCreate = () => {
    setEditing(null);
    setStudentId('');
    setFullName('');
    setEmail('');
    setPhone('');
    setTempPassword('');
    const today = new Date().toISOString().slice(0, 10);
    setValidFrom(today);
    setValidUntil(new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10));
    setEnrollmentDate(today);
    setAddress('');
    setNotes('');
    setStatus('active');
    setAssignedCourseIds([]);
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (s: AdminStudentRow) => {
    setEditing(s);
    setStudentId(s.student_id);
    setFullName(s.full_name);
    setEmail(s.email || '');
    setPhone(s.phone || '');
    setTempPassword('');
    setValidFrom(s.valid_from.slice(0, 10));
    setValidUntil(s.valid_until.slice(0, 10));
    setEnrollmentDate(s.enrollment_date ? s.enrollment_date.slice(0, 10) : s.valid_from.slice(0, 10));
    setAddress(s.address || '');
    setNotes(s.notes || '');
    setStatus(s.status);
    setAssignedCourseIds(s.assignedCourseIds);
    setFormErr(null);
    setModalOpen(true);
  };

  const toggleCourse = (cid: number) => {
    setAssignedCourseIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    setSaving(true);
    try {
      if (editing) {
        await apiJson(`/api/admin/students/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            fullName,
            email,
            phone,
            status,
            validFrom,
            validUntil,
            address,
            enrollmentDate,
            notes,
            courseIds: assignedCourseIds,
          }),
        });
        onNotify(`Student ${editing.student_id} updated.`, 'ok');
      } else {
        const res = await apiJson<{ studentId: string }>('/api/admin/students', {
          method: 'POST',
          body: JSON.stringify({
            studentId: studentId.trim() || undefined,
            fullName,
            email,
            phone,
            temporaryPassword: tempPassword,
            validFrom,
            validUntil,
            address,
            enrollmentDate,
            notes,
            courseIds: assignedCourseIds,
          }),
        });
        onNotify(`Student account ${res.studentId} created.`, 'ok');
      }
      setModalOpen(false);
      await loadStudents();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Unable to save student.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetting(true);
    try {
      await apiJson(`/api/admin/students/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPasswordVal }),
      });
      onNotify(`Temporary password reset for ${resetTarget.student_id}.`, 'ok');
      setResetTarget(null);
      setResetPasswordVal('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reset password.', 'err');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6 bx-panel-enter">
      {/* Header + Action Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">Student Management</h1>
          <p className="text-sm text-[#BFC3C9] mt-1">
            Bulk XLSX/CSV student import, individual lifecycle controls, course assignments, and credential management.
          </p>
        </div>

        <div className="flex flex-wrap items-center xl:justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            Import Students
          </button>
          <button
            type="button"
            onClick={() =>
              downloadFileFromApi('/api/admin/students/import/template?format=xlsx', 'balixa_student_import_template.xlsx')
            }
            className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            Download Template
          </button>
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium whitespace-nowrap"
          >
            CSV
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Create Student
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="neu-inset inline-flex flex-wrap items-center gap-1 p-1 rounded-xl">
        <button
          type="button"
          onClick={() => setSubTab('directory')}
          className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-all ${
            subTab === 'directory' ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9] hover:text-white'
          }`}
        >
          Students Directory ({students.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('import_history')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-all ${
            subTab === 'import_history' ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9] hover:text-white'
          }`}
        >
          <History className="w-3.5 h-3.5" aria-hidden="true" />
          Import History
        </button>
        <button
          type="button"
          onClick={() => setSubTab('retained_audit')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-all ${
            subTab === 'retained_audit' ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9] hover:text-white'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
          Retained Financial Audit
        </button>
      </div>

      {subTab === 'directory' ? (
        <>
          {/* Filters */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="neu-inset flex flex-wrap items-center gap-1 p-1 rounded-xl w-fit">
              {(['all', 'active', 'expired', 'inactive', 'archived'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-all ${
                    statusFilter === st ? 'neu-btn-primary font-semibold' : 'text-[#BFC3C9] hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Filter by assigned course"
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="neu-input px-3 py-2 rounded-xl text-xs"
              >
                <option value="">All Courses</option>
                {courses.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.title}
                  </option>
                ))}
              </select>

              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-4 h-4 text-[#8E939B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search ID, name, email, phone..."
                  aria-label="Search students"
                  className="neu-input w-full sm:w-64 pl-9 pr-3 py-2 rounded-xl text-xs"
                />
              </div>
            </div>
          </div>

          {/* Bulk Selection Toolbar */}
          {selectedIds.length > 0 && (
            <div className="liquid-glass-floating rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border border-white/25">
              <span className="text-xs font-semibold text-white font-mono">
                {selectedIds.length} student{selectedIds.length === 1 ? '' : 's'} selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={handleBulkArchive}
                  className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs"
                >
                  <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                  Bulk Archive
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={handleBulkRestore}
                  className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Bulk Restore
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => setDeleteTargets(selectedStudents)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-red-400/40 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  {isSuperAdmin ? 'Bulk Delete / Archive' : 'Manage Selected'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs text-[#BFC3C9] hover:text-white px-2"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Liquid-Glass Table */}
          <div className="liquid-glass rounded-2xl overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-xs text-[#8E939B]">Loading students...</div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#8E939B]">No students match this filter.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 bg-black/35 text-[#BFC3C9]">
                      <th className="pl-4 pr-2 py-3 w-8">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          aria-label="Select all visible students"
                          className="accent-white"
                        />
                      </th>
                      <th className="px-3 py-3 font-medium">Student ID</th>
                      <th className="px-3 py-3 font-medium">Full Name &amp; Contact</th>
                      <th className="px-3 py-3 font-medium text-right">Courses</th>
                      <th className="px-3 py-3 font-medium text-right">Progress</th>
                      <th className="px-3 py-3 font-medium">Validity</th>
                      <th className="px-3 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((s) => {
                      const isArchived = Boolean(s.isArchived || s.archived_at);
                      const checked = selectedIds.includes(s.id);
                      return (
                        <tr key={s.id} className="border-b border-white/5 last:border-b-0 hover:bg-white/[0.03]">
                          <td className="pl-4 pr-2 py-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectRow(s.id)}
                              aria-label={`Select student ${s.student_id}`}
                              className="accent-white"
                            />
                          </td>
                          <td className="px-3 py-3 font-mono font-semibold text-white whitespace-nowrap">
                            {s.student_id}
                          </td>
                          <td className="px-3 py-3">
                            <p className="text-white font-medium">{s.full_name}</p>
                            <p className="text-[11px] text-[#8E939B]">
                              {s.email || '—'} {s.phone ? `· ${s.phone}` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-3 font-mono text-right text-[#F5F5F5] tabular-nums">
                            {s.assignedCourseIds.length}
                          </td>
                          <td className="px-3 py-3 font-mono text-right text-white tabular-nums whitespace-nowrap">
                            {s.progressPct}% ({s.completedLessons}/{s.totalLessons})
                          </td>
                          <td className="px-3 py-3 font-mono text-[#BFC3C9] tabular-nums whitespace-nowrap">
                            {formatDateShort(s.valid_from)} → {formatDateShort(s.valid_until)}
                          </td>
                          <td className="px-3 py-3 font-medium whitespace-nowrap">
                            {isArchived ? (
                              <span className="text-[#8E939B]">Archived</span>
                            ) : s.status === 'inactive' ? (
                              <span className="text-[#8E939B]">Deactivated</span>
                            ) : s.isExpired ? (
                              <span className="text-red-300">Expired</span>
                            ) : (
                              <span className="text-white">Active ({s.daysRemaining}d)</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setProfileStudentId(s.id)}
                                aria-label={`View profile for ${s.student_id}`}
                                className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px]"
                              >
                                <Eye className="w-3 h-3" aria-hidden="true" />
                                Profile
                              </button>
                              <button
                                type="button"
                                onClick={() => openEdit(s)}
                                aria-label={`Edit ${s.student_id}`}
                                className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px]"
                              >
                                <Edit3 className="w-3 h-3" aria-hidden="true" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetTarget(s);
                                  setResetPasswordVal('');
                                }}
                                aria-label={`Reset password for ${s.student_id}`}
                                className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px]"
                              >
                                <KeyRound className="w-3 h-3" aria-hidden="true" />
                                Password
                              </button>
                              {isArchived ? (
                                <button
                                  type="button"
                                  onClick={() => handleRestoreOne(s)}
                                  aria-label={`Restore ${s.student_id}`}
                                  className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] text-white"
                                >
                                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                  Restore
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTargets([s])}
                                  aria-label={`Archive or delete ${s.student_id}`}
                                  className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] text-red-200 hover:text-white"
                                >
                                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                                  Manage
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : subTab === 'import_history' ? (
        <div className="liquid-glass rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between bg-black/30">
            <h2 className="text-xs font-semibold text-white">Bulk Student Import Batches</h2>
            <button
              type="button"
              onClick={loadImportHistory}
              className="neu-btn-secondary px-3 py-1 rounded-lg text-[11px]"
            >
              Refresh
            </button>
          </div>
          {historyLoading ? (
            <div className="p-8 text-center text-xs text-[#8E939B]">Loading import history...</div>
          ) : importHistory.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#8E939B]">No bulk imports recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-[#BFC3C9] bg-black/25">
                    <th className="px-4 py-3 font-medium">File</th>
                    <th className="px-4 py-3 font-medium">Mode</th>
                    <th className="px-4 py-3 font-medium text-right">Rows</th>
                    <th className="px-4 py-3 font-medium text-right">Added / Updated / Skipped</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Imported By</th>
                    <th className="px-4 py-3 font-medium text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {importHistory.map((b) => (
                    <tr key={b.id} className="border-b border-white/5 last:border-b-0">
                      <td className="px-4 py-3 font-mono text-white">{b.file_name}</td>
                      <td className="px-4 py-3 font-mono text-[#BFC3C9]">{b.import_mode}</td>
                      <td className="px-4 py-3 font-mono text-right text-white tabular-nums">{b.total_rows}</td>
                      <td className="px-4 py-3 font-mono text-right text-[#D2D5DA] tabular-nums">
                        +{b.imported_count} / ~{b.updated_count} / -{b.skipped_count}
                      </td>
                      <td className="px-4 py-3 font-mono uppercase text-[11px]">
                        <span className={b.status === 'completed' ? 'text-white' : 'text-red-300'}>{b.status}</span>
                      </td>
                      <td className="px-4 py-3 text-[#BFC3C9]">{b.imported_by}</td>
                      <td className="px-4 py-3 font-mono text-[#8E939B] text-right tabular-nums">
                        {formatDateShort(b.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="liquid-glass rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between bg-black/30">
            <div>
              <h2 className="text-xs font-semibold text-white">Retained Financial Audit Records</h2>
              <p className="text-[11px] text-[#8E939B]">
                Anonymized payment receipts and fee ledger snapshots preserved after permanent student deletions.
              </p>
            </div>
            <button
              type="button"
              onClick={loadRetainedRecords}
              className="neu-btn-secondary px-3 py-1 rounded-lg text-[11px]"
            >
              Refresh
            </button>
          </div>
          {retainedLoading ? (
            <div className="p-8 text-center text-xs text-[#8E939B]">Loading retained records...</div>
          ) : retainedRecords.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#8E939B]">
              No retained financial deletion records yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-[#BFC3C9] bg-black/25">
                    <th className="px-4 py-3 font-medium">Student ID</th>
                    <th className="px-4 py-3 font-medium">Record Kind</th>
                    <th className="px-4 py-3 font-medium">Receipt / UTR</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                    <th className="px-4 py-3 font-medium">Deleted By</th>
                    <th className="px-4 py-3 font-medium text-right">Deleted At</th>
                  </tr>
                </thead>
                <tbody>
                  {retainedRecords.map((r) => (
                    <tr key={r.id} className="border-b border-white/5 last:border-b-0">
                      <td className="px-4 py-3 font-mono text-white">{r.student_code}</td>
                      <td className="px-4 py-3 font-mono text-[#BFC3C9]">{r.record_kind}</td>
                      <td className="px-4 py-3 font-mono text-white">{r.receipt_or_ref || '—'}</td>
                      <td className="px-4 py-3 font-mono text-right text-white tabular-nums">
                        {r.amount_inr !== null ? `₹${r.amount_inr.toLocaleString('en-IN')}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-[#BFC3C9]">{r.deleted_by}</td>
                      <td className="px-4 py-3 font-mono text-[#8E939B] text-right tabular-nums">
                        {formatDateShort(r.deleted_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Bulk Import Modal */}
      {importModalOpen && (
        <BulkStudentImportModal
          onClose={() => setImportModalOpen(false)}
          onImported={() => {
            loadStudents();
            if (subTab === 'import_history') loadImportHistory();
          }}
          onNotify={onNotify}
        />
      )}

      {/* Student Profile Modal */}
      {profileStudentId !== null && (
        <StudentProfileModal studentId={profileStudentId} onClose={() => setProfileStudentId(null)} />
      )}

      {/* Archive / Permanent Delete Modal */}
      {deleteTargets && deleteTargets.length > 0 && (
        <StudentDeleteConfirmModal
          targets={deleteTargets}
          isSuperAdmin={isSuperAdmin}
          onClose={() => setDeleteTargets(null)}
          onCompleted={() => {
            setSelectedIds([]);
            loadStudents();
            if (subTab === 'retained_audit') loadRetainedRecords();
          }}
          onNotify={onNotify}
        />
      )}

      {/* Create/Edit Student Modal */}
      {modalOpen && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="stu-modal-title"
            className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
          >
            <div className="liquid-glass-floating bx-modal-enter w-full max-w-2xl rounded-3xl p-6 sm:p-8 my-auto space-y-5">
              <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
                <h2 id="stu-modal-title" className="font-display text-xl font-bold text-white">
                  {editing ? `Edit Student · ${editing.student_id}` : 'Create Student Account'}
                </h2>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close student modal"
                  className="neu-btn-secondary p-2 rounded-xl"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {formErr && (
                <div role="alert" className="px-4 py-3 rounded-xl border border-red-400/40 bg-red-500/10 text-xs text-red-200">
                  {formErr}
                </div>
              )}

              <form onSubmit={handleSave} className="space-y-4">
                {!editing && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="st-id" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                        Student ID (blank = auto-generate)
                      </label>
                      <input
                        id="st-id"
                        type="text"
                        value={studentId}
                        onChange={(e) => setStudentId(e.target.value)}
                        placeholder="BX-2026-004"
                        className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="st-pw" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                        Temporary Password (min 8 chars)
                      </label>
                      <input
                        id="st-pw"
                        type="text"
                        required
                        minLength={8}
                        value={tempPassword}
                        onChange={(e) => setTempPassword(e.target.value)}
                        placeholder="Initial password"
                        className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="st-name" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="st-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="st-email" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Email
                    </label>
                    <input
                      id="st-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="st-phone" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Mobile Number
                    </label>
                    <input
                      id="st-phone"
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="st-vfrom" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Valid From
                    </label>
                    <input
                      id="st-vfrom"
                      type="date"
                      required
                      value={validFrom}
                      onChange={(e) => setValidFrom(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="st-vuntil" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Expiry Date
                    </label>
                    <input
                      id="st-vuntil"
                      type="date"
                      required
                      value={validUntil}
                      onChange={(e) => setValidUntil(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="st-enroll-date" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Enrollment Date
                    </label>
                    <input
                      id="st-enroll-date"
                      type="date"
                      value={enrollmentDate}
                      onChange={(e) => setEnrollmentDate(e.target.value)}
                      className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="st-address" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Address / City
                    </label>
                    <input
                      id="st-address"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="City, State"
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="st-notes" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Admin Notes
                    </label>
                    <input
                      id="st-notes"
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Batch, counselor, scholarship..."
                      className="neu-input w-full px-3.5 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                {editing && (
                  <div>
                    <label htmlFor="st-status" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                      Account Status
                    </label>
                    <select
                      id="st-status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value === 'inactive' ? 'inactive' : 'active')}
                      className="neu-input w-full sm:w-56 px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Deactivated</option>
                    </select>
                  </div>
                )}

                <div>
                  <p className="text-xs font-medium text-[#F5F5F5] mb-2">Assign Courses</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                    {activeCourses.map((c) => {
                      const checked = assignedCourseIds.includes(c.id);
                      return (
                        <label
                          key={c.id}
                          className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs cursor-pointer transition-all ${
                            checked ? 'neu-card-static border-white/35 text-white' : 'neu-inset text-[#BFC3C9]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCourse(c.id)}
                            className="accent-white"
                          />
                          <span className="truncate">{c.title}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="neu-btn-secondary px-4 py-2 rounded-xl text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Student'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-pw-title"
            className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-center justify-center p-4"
          >
            <div className="liquid-glass-floating bx-modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 id="reset-pw-title" className="font-display text-lg font-bold text-white">
                  Reset Password · {resetTarget.student_id}
                </h2>
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  aria-label="Close reset password modal"
                  className="neu-btn-secondary p-1.5 rounded-xl"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-[#BFC3C9]">
                The student will be required to change this temporary password on their next login.
              </p>
              <form onSubmit={handleResetPassword} className="space-y-4">
                <div>
                  <label htmlFor="rp-val" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    New Temporary Password (min 8 chars)
                  </label>
                  <input
                    id="rp-val"
                    type="text"
                    required
                    minLength={8}
                    value={resetPasswordVal}
                    onChange={(e) => setResetPasswordVal(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setResetTarget(null)}
                    className="neu-btn-secondary px-4 py-2 rounded-xl text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={resetting}
                    className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    {resetting ? 'Resetting...' : 'Reset Password'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
