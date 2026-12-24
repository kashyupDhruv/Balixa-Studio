/**
 * Pure runtime normalizers for Firestore & API records.
 * Validates types strictly so legacy/incomplete documents never crash React components.
 */

export function ensureArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function ensureString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function ensureFiniteNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function ensureNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((item) => Number(item))
        .filter((n) => Number.isFinite(n) && n > 0)
    )
  );
}

export interface NormalizedAssignedCourse {
  id: number;
  title: string;
  slug: string;
  estimated_duration: string;
  batch_name: string;
  enrollment_status: string;
  course_start_date: string;
  expected_completion_date: string;
}

export interface NormalizedAdminStudent {
  id: number;
  student_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  status: 'active' | 'inactive';
  valid_from: string;
  valid_until: string;
  address: string | null;
  enrollment_date: string | null;
  notes: string | null;
  archived_at: string | null;
  archived_by: string | null;
  isArchived: boolean;
  last_login_at: string | null;
  assignedCourseIds: number[];
  assignedCourses: NormalizedAssignedCourse[];
  completedLessons: number;
  totalLessons: number;
  progressPct: number;
  isExpired: boolean;
  daysRemaining: number;
}

export function normalizeAdminStudentRow(raw: unknown): NormalizedAdminStudent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = ensureFiniteNumber(r.id, 0);
  if (id <= 0) return null;

  const assignedCourseIds = Array.isArray(r.assignedCourseIds)
    ? ensureNumberArray(r.assignedCourseIds)
    : Array.isArray(r.course_ids)
      ? ensureNumberArray(r.course_ids)
      : [];

  const assignedCourses: NormalizedAssignedCourse[] = ensureArray<Record<string, unknown>>(r.assignedCourses)
    .filter((c) => c && typeof c === 'object' && !Array.isArray(c))
    .map((c) => ({
      id: ensureFiniteNumber(c.id ?? c.course_id, 0),
      title: ensureString(c.title ?? c.course_title ?? c.course_name, 'Course'),
      slug: ensureString(c.slug, ''),
      estimated_duration: ensureString(c.estimated_duration ?? c.course_duration, ''),
      batch_name: ensureString(c.batch_name, ''),
      enrollment_status: ensureString(c.enrollment_status, 'active'),
      course_start_date: ensureString(c.course_start_date, ''),
      expected_completion_date: ensureString(c.expected_completion_date, ''),
    }))
    .filter((c) => c.id > 0);

  const mergedCourseIds =
    assignedCourseIds.length > 0
      ? assignedCourseIds
      : Array.from(new Set(assignedCourses.map((c) => c.id)));

  const validFrom = ensureString(r.valid_from, '');
  const validUntil = ensureString(r.valid_until, '');

  return {
    id,
    student_id: ensureString(r.student_id, `STU-${id}`),
    full_name: ensureString(r.full_name, 'Unnamed Student'),
    email: typeof r.email === 'string' ? r.email : null,
    phone: typeof r.phone === 'string' ? r.phone : null,
    status: r.status === 'inactive' ? 'inactive' : 'active',
    valid_from: validFrom,
    valid_until: validUntil,
    address: typeof r.address === 'string' ? r.address : null,
    enrollment_date: typeof r.enrollment_date === 'string' ? r.enrollment_date : null,
    notes: typeof r.notes === 'string' ? r.notes : null,
    archived_at: typeof r.archived_at === 'string' ? r.archived_at : null,
    archived_by: typeof r.archived_by === 'string' ? r.archived_by : null,
    isArchived: Boolean(r.isArchived ?? r.archived_at),
    last_login_at: typeof r.last_login_at === 'string' ? r.last_login_at : null,
    assignedCourseIds: mergedCourseIds,
    assignedCourses,
    completedLessons: ensureFiniteNumber(r.completedLessons, 0),
    totalLessons: ensureFiniteNumber(r.totalLessons, 0),
    progressPct: Math.min(100, Math.max(0, ensureFiniteNumber(r.progressPct, 0))),
    isExpired: Boolean(r.isExpired ?? r.is_expired),
    daysRemaining: ensureFiniteNumber(r.daysRemaining, 0),
  };
}

export function normalizeCourseOption(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const id = ensureFiniteNumber(c.id, 0);
  if (id <= 0) return null;

  return {
    ...c,
    id,
    title: ensureString(c.title, `Course #${id}`),
    slug: ensureString(c.slug, ''),
    short_description: ensureString(c.short_description, ''),
    full_description: ensureString(c.full_description, ''),
    estimated_duration: ensureString(c.estimated_duration, ''),
    status: c.status === 'inactive' ? 'inactive' : 'active',
    publish_status: ensureString(c.publish_status, 'published'),
    modules: ensureArray(c.modules),
    notes: ensureArray(c.notes),
    roadmapStages: ensureArray(c.roadmapStages),
  };
}

export interface NormalizedFullStudentProfile {
  student: NormalizedAdminStudent & {
    father_name: string | null;
    mother_name: string | null;
    qualification: string | null;
    admission_number: string | null;
    emergency_contact: string | null;
    photo_url: string | null;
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
    enrollment_status: string;
    course_start_date: string;
    expected_completion_date: string;
    assigned_at: string;
  }>;
  enrollmentHistory: Array<{
    id: number;
    course_id: number;
    course_title: string;
    enrollment_status: string;
    assigned_at: string;
    removed_at: string | null;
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

export function normalizeFullStudentProfile(raw: unknown): NormalizedFullStudentProfile {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawStudent = (r.student && typeof r.student === 'object' && !Array.isArray(r.student)
    ? r.student
    : {}) as Record<string, unknown>;
  const baseStudent = normalizeAdminStudentRow({ ...rawStudent, id: ensureFiniteNumber(rawStudent.id, 1) })!;

  const enrollments = ensureArray<Record<string, unknown>>(r.enrollments)
    .filter((e) => e && typeof e === 'object' && !Array.isArray(e))
    .map((e, idx) => ({
      id: ensureFiniteNumber(e.id ?? e.enrollment_id, idx + 1),
      course_id: ensureFiniteNumber(e.course_id, 0),
      course_title: ensureString(e.course_title ?? e.course_name, 'Course'),
      course_slug: ensureString(e.course_slug, ''),
      estimated_duration: ensureString(e.estimated_duration ?? e.course_duration, ''),
      batch_code: typeof e.batch_code === 'string' ? e.batch_code : null,
      batch_name: typeof e.batch_name === 'string' && e.batch_name ? e.batch_name : null,
      schedule_text: typeof e.schedule_text === 'string' ? e.schedule_text : null,
      completion_status: typeof e.completion_status === 'string' ? e.completion_status : 'in_progress',
      enrollment_status: ensureString(e.enrollment_status, 'active'),
      course_start_date: ensureString(e.course_start_date, ''),
      expected_completion_date: ensureString(e.expected_completion_date, ''),
      assigned_at: ensureString(e.assigned_at, ''),
    }));

  const enrollmentHistory = ensureArray<Record<string, unknown>>(r.enrollmentHistory ?? r.enrollments)
    .filter((e) => e && typeof e === 'object' && !Array.isArray(e))
    .map((e, idx) => ({
      id: ensureFiniteNumber(e.id ?? e.enrollment_id, idx + 1),
      course_id: ensureFiniteNumber(e.course_id, 0),
      course_title: ensureString(e.course_title ?? e.course_name, 'Course'),
      enrollment_status: ensureString(e.enrollment_status, 'active'),
      assigned_at: ensureString(e.assigned_at, ''),
      removed_at: typeof e.removed_at === 'string' ? e.removed_at : null,
    }));

  const rawAttendance = ensureArray<Record<string, unknown>>(r.attendanceRecords ?? r.attendance)
    .filter((a) => a && typeof a === 'object' && !Array.isArray(a));
  const attendanceRecords = rawAttendance.map((a, idx) => ({
    id: ensureFiniteNumber(a.id, idx + 1),
    attendance_date: ensureString(a.attendance_date, ''),
    course_title: ensureString(a.course_title, 'Course'),
    status: ensureString(a.status, 'absent'),
    remarks: typeof a.remarks === 'string' ? a.remarks : null,
  }));

  const rawSummary = (r.attendanceSummary && typeof r.attendanceSummary === 'object'
    ? r.attendanceSummary
    : null) as Record<string, unknown> | null;
  const attTotal = rawSummary ? ensureFiniteNumber(rawSummary.total, attendanceRecords.length) : attendanceRecords.length;
  const attPresent = rawSummary
    ? ensureFiniteNumber(rawSummary.present, 0)
    : attendanceRecords.filter((a) => a.status === 'present').length;
  const attAbsent = rawSummary
    ? ensureFiniteNumber(rawSummary.absent, 0)
    : attendanceRecords.filter((a) => a.status === 'absent').length;
  const attLate = rawSummary
    ? ensureFiniteNumber(rawSummary.late, 0)
    : attendanceRecords.filter((a) => a.status === 'late').length;
  const attExcused = rawSummary
    ? ensureFiniteNumber(rawSummary.excused, 0)
    : attendanceRecords.filter((a) => a.status === 'excused').length;

  const rawFeeLedger = (r.feeLedger && typeof r.feeLedger === 'object' ? r.feeLedger : null) as Record<string, unknown> | null;
  const rawFeeSummary = (rawFeeLedger?.summary && typeof rawFeeLedger.summary === 'object'
    ? rawFeeLedger.summary
    : null) as Record<string, unknown> | null;
  const feePaymentsSource = ensureArray<Record<string, unknown>>(rawFeeLedger?.payments ?? r.payments)
    .filter((p) => p && typeof p === 'object' && !Array.isArray(p));
  const feePayments = feePaymentsSource.map((p, idx) => ({
    id: ensureFiniteNumber(p.id, idx + 1),
    amount_inr: ensureFiniteNumber(p.amount_inr ?? (Number(p.amount_paise || 0) / 100), 0),
    payment_method: ensureString(p.payment_method, 'upi'),
    reference_no: typeof p.reference_no === 'string' ? p.reference_no : typeof p.utr === 'string' ? p.utr : null,
    paid_at: ensureString(p.paid_at ?? p.created_at, ''),
    status: ensureString(p.status, 'pending'),
    receipt_number: typeof p.receipt_number === 'string' ? p.receipt_number : null,
  }));

  const feeAccount = (r.feeAccount && typeof r.feeAccount === 'object' ? r.feeAccount : null) as Record<string, unknown> | null;
  const totalFromAccount = feeAccount
    ? Math.round((ensureFiniteNumber(feeAccount.base_fee_paise, 0) + ensureFiniteNumber(feeAccount.registration_fee_paise, 0)) / 100)
    : 0;
  const paidApproved = feePayments
    .filter((p) => p.status === 'approved')
    .reduce((sum, p) => sum + p.amount_inr, 0);

  return {
    student: {
      ...baseStudent,
      father_name: typeof rawStudent.father_name === 'string' ? rawStudent.father_name : null,
      mother_name: typeof rawStudent.mother_name === 'string' ? rawStudent.mother_name : null,
      qualification: typeof rawStudent.qualification === 'string' ? rawStudent.qualification : null,
      admission_number: typeof rawStudent.admission_number === 'string' ? rawStudent.admission_number : null,
      emergency_contact: typeof rawStudent.emergency_contact === 'string' ? rawStudent.emergency_contact : null,
      photo_url: typeof rawStudent.photo_url === 'string'
        ? rawStudent.photo_url
        : typeof rawStudent.photo_data_url === 'string'
          ? rawStudent.photo_data_url
          : null,
    },
    enrollments,
    enrollmentHistory,
    attendanceSummary: {
      total: attTotal,
      present: attPresent,
      absent: attAbsent,
      late: attLate,
      excused: attExcused,
      percentage:
        rawSummary && rawSummary.percentage !== undefined
          ? (typeof rawSummary.percentage === 'number' ? rawSummary.percentage : null)
          : attTotal > 0
            ? Math.round(((attPresent + attLate) / attTotal) * 100)
            : null,
    },
    attendanceRecords,
    idCards: ensureArray<Record<string, unknown>>(r.idCards)
      .filter((c) => c && typeof c === 'object' && !Array.isArray(c))
      .map((c, idx) => ({
        id: ensureFiniteNumber(c.id, idx + 1),
        card_number: ensureString(c.card_number, '—'),
        template_key: ensureString(c.template_key, 'standard'),
        orientation: ensureString(c.orientation, 'portrait'),
        status: ensureString(c.status, 'active'),
        valid_until: ensureString(c.valid_until, ''),
      })),
    certificates: ensureArray<Record<string, unknown>>(r.certificates)
      .filter((c) => c && typeof c === 'object' && !Array.isArray(c))
      .map((c, idx) => ({
        id: ensureFiniteNumber(c.id, idx + 1),
        certificate_code: ensureString(c.certificate_code, '—'),
        course_title: ensureString(c.course_title ?? c.course_title_snapshot, 'Course'),
        grade: typeof c.grade === 'string' ? c.grade : typeof c.grade_remark === 'string' ? c.grade_remark : null,
        issued_at: ensureString(c.issued_at ?? c.issue_date, ''),
        status: ensureString(c.status, 'issued'),
      })),
    examAttempts: ensureArray<Record<string, unknown>>(r.examAttempts)
      .filter((a) => a && typeof a === 'object' && !Array.isArray(a))
      .map((a, idx) => ({
        id: ensureFiniteNumber(a.id, idx + 1),
        assessment_title: ensureString(a.assessment_title, 'Assessment'),
        course_title: ensureString(a.course_title, 'Course'),
        mode: ensureString(a.mode, 'quiz'),
        final_score: typeof a.final_score === 'number' ? a.final_score : null,
        subjective_status: ensureString(a.subjective_status, 'graded'),
        created_at: ensureString(a.created_at, ''),
      })),
    projects: ensureArray<Record<string, unknown>>(r.projects)
      .filter((p) => p && typeof p === 'object' && !Array.isArray(p))
      .map((p, idx) => ({
        id: ensureFiniteNumber(p.id, idx + 1),
        title: ensureString(p.title, 'Project'),
        course_title: ensureString(p.course_title, 'Course'),
        category: ensureString(p.category, 'web'),
        status: ensureString(p.status, 'pending_review'),
        updated_at: ensureString(p.updated_at ?? p.created_at, ''),
      })),
    feeLedger: {
      summary: {
        has_plan: rawFeeSummary ? Boolean(rawFeeSummary.has_plan) : Boolean(feeAccount),
        total_payable_inr: rawFeeSummary ? ensureFiniteNumber(rawFeeSummary.total_payable_inr, 0) : totalFromAccount,
        net_paid_inr: rawFeeSummary ? ensureFiniteNumber(rawFeeSummary.net_paid_inr, 0) : paidApproved,
        outstanding_inr: rawFeeSummary
          ? ensureFiniteNumber(rawFeeSummary.outstanding_inr, 0)
          : Math.max(0, totalFromAccount - paidApproved),
        status: rawFeeSummary ? ensureString(rawFeeSummary.status, 'unconfigured') : feeAccount ? 'active' : 'unconfigured',
      },
      payments: feePayments,
    },
    auditTimeline: ensureArray<Record<string, unknown>>(r.auditTimeline)
      .filter((l) => l && typeof l === 'object' && !Array.isArray(l))
      .map((l, idx) => ({
        id: ensureFiniteNumber(l.id, idx + 1),
        action: ensureString(l.action, 'event'),
        actor_id: ensureString(l.actor_id, 'system'),
        created_at: ensureString(l.created_at, ''),
      })),
  };
}
