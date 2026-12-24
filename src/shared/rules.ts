import type {
  AssessmentQuestionType,
  ProjectStatus,
  PublicCourseSectionsConfig,
  PublishStatus,
  StudentImportFieldKey,
  StudentImportRowPreview,
  UserRole,
} from './types';

export const INSTITUTE_NAME = 'Bright Future Computer Training Centre';
export const INSTITUTE_CONTACT_PHONE = '9992369151';

export const CORE_COURSE_TITLES = [
  'Programming & Logic',
  'Web Designing',
  'Web Development',
  'Full Stack Development',
  'Artificial Intelligence (AI)',
  'Cyber Security',
  'Video Editing',
  '3D Animation',
] as const;

export const INITIAL_COURSE_DURATIONS_BY_SLUG: Record<string, string> = {
  'programming-and-logic': '6 months',
  'web-designing': '6 months',
  'web-development': '9 months',
  'full-stack-development': '12 months',
  'artificial-intelligence-ai': '9 months',
  'cyber-security': '18 months',
  'video-editing': '6 months',
  '3d-animation': '6 months',
};

export const INITIAL_ADDITIONAL_COURSES = [
  {
    slug: 'cca',
    title: 'CCA (Certificate in Computer Applications)',
    duration_text: '3 months',
    eligibility: 'Basic literacy / school students / beginners',
    short_description: 'Fundamental computer literacy, Windows file systems, office productivity documents, spreadsheets, and safe internet workflows.',
    syllabus_highlights: ['Computer Fundamentals & OS', 'Word Processing & Formatting', 'Spreadsheets & Formulas', 'Presentations & Internet Safety'],
  },
  {
    slug: 'dca',
    title: 'DCA (Diploma in Computer Applications)',
    duration_text: '6 months',
    eligibility: '10th / 12th pass or beginners seeking practical office & computing skills',
    short_description: 'Structured six-month diploma spanning computer architecture, office automation suites, relational databases, and introductory web tools.',
    syllabus_highlights: ['Operating Systems & Hardware Basics', 'MS Office & LibreOffice Productivity', 'Database Fundamentals & SQL Intro', 'Internet, Email & Digital Documentation'],
  },
  {
    slug: 'tally-with-gst',
    title: 'Tally with GST',
    duration_text: '3 months',
    eligibility: 'Commerce learners, accounts assistants, and business owners',
    short_description: 'Practical computerized accounting, vouchers, inventory control, ledger reconciliation, TDS basics, and GST billing workflows.',
    syllabus_highlights: ['Accounting Principles & Ledgers', 'Voucher Entry & Inventory Control', 'GST Billing, Returns & Input Credit', 'Payroll, Banking & Financial Statements'],
  },
  {
    slug: 'adca',
    title: 'ADCA (Advanced Diploma in Computer Applications)',
    duration_text: '12 months',
    eligibility: '10th / 12th pass learners aiming for full career-oriented computer training',
    short_description: 'Comprehensive one-year diploma covering computing foundations, accounting tools, desktop publishing, web basics, and practical lab projects.',
    syllabus_highlights: ['Complete DCA & Office Automation', 'Tally Prime & Accounting Workflows', 'Desktop Publishing & Graphic Layout', 'Web Design Basics & Programming Intro'],
  },
  {
    slug: 'aditsm',
    title: 'ADITSM (Advanced Diploma in IT & Systems Management)',
    duration_text: '12 months',
    eligibility: 'Students pursuing IT support, hardware networking, and systems administration',
    short_description: 'Applied hardware troubleshooting, operating system administration, LAN networking, security hygiene, and systems management lab work.',
    syllabus_highlights: ['PC Hardware Assembly & Diagnostics', 'Windows & Linux Systems Administration', 'Networking Protocols & Switching Basics', 'System Security & Backup Operations'],
  },
] as const;

export const DEFAULT_UPI_ID = '8447078126@fam';
export const DEFAULT_UPI_PAYEE = INSTITUTE_NAME;
export const STANDARD_NOTE_PRICE_INR = 100;
export const BUNDLE_DISCOUNT_RATE = 0.2;

export function calculateBundlePricing(paidNotePricesInr: number[]): {
  regularTotalInr: number;
  discountInr: number;
  bundlePriceInr: number;
  noteCount: number;
} {
  const validPrices = paidNotePricesInr.filter((p) => Number.isFinite(p) && p > 0);
  const regularTotalInr = validPrices.reduce((sum, p) => sum + Math.round(p), 0);
  if (regularTotalInr <= 0) {
    return {
      regularTotalInr: 0,
      discountInr: 0,
      bundlePriceInr: 0,
      noteCount: 0,
    };
  }
  const bundlePriceInr = Math.round(regularTotalInr * (1 - BUNDLE_DISCOUNT_RATE));
  const discountInr = regularTotalInr - bundlePriceInr;
  return {
    regularTotalInr,
    discountInr,
    bundlePriceInr,
    noteCount: validPrices.length,
  };
}

export function isAccountExpired(
  validFrom: string | null | undefined,
  validUntil: string | null | undefined,
  now: Date = new Date()
): { expired: boolean; notYetActive: boolean; daysRemaining: number } {
  const todayStr = now.toISOString().slice(0, 10);
  const notYetActive = Boolean(validFrom && todayStr < validFrom.slice(0, 10));
  if (!validUntil) {
    return { expired: false, notYetActive, daysRemaining: 365 };
  }
  const expiryDateStr = validUntil.slice(0, 10);
  const expired = todayStr > expiryDateStr;

  const msPerDay = 24 * 60 * 60 * 1000;
  const todayUtc = Date.parse(`${todayStr}T00:00:00Z`);
  const expiryUtc = Date.parse(`${expiryDateStr}T00:00:00Z`);
  const daysRemaining = Math.round((expiryUtc - todayUtc) / msPerDay);

  return { expired, notYetActive, daysRemaining };
}

export function computeCourseProgress(
  completedLessonIds: Iterable<number>,
  totalLessonIds: Iterable<number>
): { completedCount: number; pendingCount: number; totalCount: number; percentage: number } {
  const totalSet = new Set(totalLessonIds);
  const completedSet = new Set<number>();
  for (const id of completedLessonIds) {
    if (totalSet.has(id)) {
      completedSet.add(id);
    }
  }
  const totalCount = totalSet.size;
  const completedCount = completedSet.size;
  const pendingCount = Math.max(0, totalCount - completedCount);
  const percentage = totalCount === 0 ? 0 : Math.round((completedCount / totalCount) * 100);
  return { completedCount, pendingCount, totalCount, percentage };
}

export function validateProjectMutation(
  currentStatus: ProjectStatus,
  actorRole: UserRole,
  action: 'edit' | 'submit' | 'delete' | 'approve' | 'reject' | 'request_changes' | 'toggle_public'
): { allowed: boolean; nextStatus?: ProjectStatus; reason?: string } {
  if (actorRole === 'student') {
    if (action === 'delete') {
      if (currentStatus === 'draft') {
        return { allowed: true };
      }
      return { allowed: false, reason: 'Only draft projects can be deleted.' };
    }
    if (action === 'edit') {
      if (currentStatus === 'draft' || currentStatus === 'rejected' || currentStatus === 'changes_requested') {
        return { allowed: true, nextStatus: currentStatus };
      }
      if (currentStatus === 'pending_review') {
        return { allowed: false, reason: 'Projects under review cannot be edited until reviewed.' };
      }
      return {
        allowed: false,
        reason: 'Approved projects cannot be modified without submitting for re-review.',
      };
    }
    if (action === 'submit') {
      if (
        currentStatus === 'draft' ||
        currentStatus === 'rejected' ||
        currentStatus === 'changes_requested' ||
        currentStatus === 'approved'
      ) {
        return { allowed: true, nextStatus: 'pending_review' };
      }
      return { allowed: false, reason: 'Project is already pending review.' };
    }
    return { allowed: false, reason: 'Students cannot perform review actions.' };
  }

  // Admin actions
  if (action === 'approve') {
    return { allowed: true, nextStatus: 'approved' };
  }
  if (action === 'reject') {
    return { allowed: true, nextStatus: 'rejected' };
  }
  if (action === 'request_changes') {
    return { allowed: true, nextStatus: 'changes_requested' };
  }
  if (action === 'toggle_public') {
    if (currentStatus !== 'approved') {
      return { allowed: false, reason: 'Only approved projects can be featured publicly.' };
    }
    return { allowed: true, nextStatus: 'approved' };
  }
  return { allowed: true, nextStatus: currentStatus };
}

export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amountInr: number;
  transactionNote: string;
}): string {
  const amount = Math.max(1, Math.round(params.amountInr)).toFixed(2);
  const query = new URLSearchParams({
    pa: params.upiId.trim(),
    pn: params.payeeName.trim(),
    am: amount,
    cu: 'INR',
    tn: params.transactionNote.trim().slice(0, 64),
  });
  return `upi://pay?${query.toString()}`;
}

export function sanitizeFilename(rawName: string): string {
  const base = rawName.replace(/[/\\]/g, '_').replace(/\.\.+/g, '.');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+/, '');
  return (cleaned || 'file').slice(0, 120);
}

const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.sh',
  '.bash',
  '.ps1',
  '.msi',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.php',
  '.py',
  '.rb',
  '.pl',
  '.cgi',
  '.html',
  '.htm',
  '.svg',
  '.jar',
  '.apk',
  '.vbs',
  '.scr',
]);

export function validateUploadSignature(
  buffer: Buffer,
  filename: string,
  declaredMime: string,
  allowedKind: 'image' | 'pdf' | 'project_file'
): { valid: boolean; detectedKind?: 'thumbnail' | 'screenshot' | 'document' | 'archive' | 'video'; reason?: string } {
  const lower = filename.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';

  if (!ext || BLOCKED_EXTENSIONS.has(ext)) {
    return { valid: false, reason: `File extension "${ext || 'none'}" is not permitted.` };
  }

  if (buffer.length < 4) {
    return { valid: false, reason: 'Uploaded file is empty or corrupted.' };
  }

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const isPdf = buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  const isZip =
    (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) ||
    (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x05 && buffer[3] === 0x06);
  const isMp4 =
    buffer.length >= 8 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
  const isWebm =
    buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;

  if (allowedKind === 'image') {
    if ((ext === '.jpg' || ext === '.jpeg') && isJpeg) return { valid: true, detectedKind: 'screenshot' };
    if (ext === '.png' && isPng) return { valid: true, detectedKind: 'screenshot' };
    if (ext === '.webp' && isWebp) return { valid: true, detectedKind: 'screenshot' };
    return { valid: false, reason: 'Only valid JPG, JPEG, PNG, or WEBP images are allowed.' };
  }

  if (allowedKind === 'pdf') {
    if (ext === '.pdf' && isPdf) return { valid: true, detectedKind: 'document' };
    return { valid: false, reason: 'Uploaded file must be a genuine PDF document (%PDF header).' };
  }

  // project_file
  if ((ext === '.jpg' || ext === '.jpeg') && isJpeg) return { valid: true, detectedKind: 'screenshot' };
  if (ext === '.png' && isPng) return { valid: true, detectedKind: 'screenshot' };
  if (ext === '.webp' && isWebp) return { valid: true, detectedKind: 'screenshot' };
  if (ext === '.pdf' && isPdf) return { valid: true, detectedKind: 'document' };
  if (ext === '.zip' && isZip) return { valid: true, detectedKind: 'archive' };
  if (ext === '.mp4' && isMp4) return { valid: true, detectedKind: 'video' };
  if (ext === '.webm' && isWebm) return { valid: true, detectedKind: 'video' };

  return {
    valid: false,
    reason: `File "${sanitizeFilename(filename)}" (${declaredMime}) does not match an allowed format (JPG, PNG, WEBP, PDF, ZIP, MP4, WEBM).`,
  };
}

export function isValidSafeHttpUrl(urlStr: string): boolean {
  if (!urlStr || !urlStr.trim()) return true;
  try {
    const parsed = new URL(urlStr.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeUtr(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { valid: false, reason: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, reason: 'Password must not exceed 128 characters.' };
  }
  return { valid: true };
}

const CLIENT_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const CLIENT_PROJECT_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.zip', '.mp4', '.webm']);

export function filterDroppedProjectFiles<T extends { name: string; size: number }>(
  files: Iterable<T>,
  kind: 'image' | 'project_file',
  maxCount = 5,
  maxBytes = 50 * 1024 * 1024
): { accepted: T[]; rejectedReasons: string[] } {
  const allowedExts = kind === 'image' ? CLIENT_IMAGE_EXTENSIONS : CLIENT_PROJECT_EXTENSIONS;
  const accepted: T[] = [];
  const rejectedReasons: string[] = [];

  for (const file of files) {
    const lower = file.name.toLowerCase();
    const dotIdx = lower.lastIndexOf('.');
    const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';

    if (!ext || BLOCKED_EXTENSIONS.has(ext) || !allowedExts.has(ext)) {
      rejectedReasons.push(
        `"${file.name}" is not a supported ${kind === 'image' ? 'image (JPG, PNG, WEBP)' : 'project file (JPG, PNG, WEBP, PDF, ZIP, MP4, WEBM)'}.`
      );
      continue;
    }
    if (file.size <= 0 || file.size > maxBytes) {
      rejectedReasons.push(`"${file.name}" must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.`);
      continue;
    }
    if (accepted.length >= maxCount) {
      rejectedReasons.push(`Maximum ${maxCount} file(s) allowed per selection.`);
      break;
    }
    accepted.push(file);
  }

  return { accepted, rejectedReasons };
}

export function evaluateRoadmapStageEligibility(params: {
  requiredLessonIds: number[];
  completedLessonIds: Iterable<number>;
  minAssessmentScore: number;
  bestCourseAssessmentScore: number | null;
}): { eligible: boolean; missingRequirements: string[] } {
  const completedSet = new Set(params.completedLessonIds);
  const missingRequirements: string[] = [];

  const missingLessons = params.requiredLessonIds.filter((id) => !completedSet.has(id));
  if (missingLessons.length > 0) {
    missingRequirements.push(`Complete ${missingLessons.length} required lesson(s) first.`);
  }

  if (params.minAssessmentScore > 0) {
    const score = params.bestCourseAssessmentScore;
    if (score === null || score < params.minAssessmentScore) {
      missingRequirements.push(
        `Achieve at least ${params.minAssessmentScore}% on a course assessment (current best: ${score ?? 0}%).`
      );
    }
  }

  return {
    eligible: missingRequirements.length === 0,
    missingRequirements,
  };
}

export function scoreAssessmentSubmission(
  questions: Array<{
    id: string;
    type: AssessmentQuestionType;
    topicTag: string;
    correctIndex?: number;
    correctIndices?: number[];
    correctBool?: boolean;
    acceptedAnswers?: string[];
    pairs?: Array<{ left: string; right: string }>;
    points: number;
  }>,
  answers: Record<string, unknown>,
  options?: { negativeMarkingPct?: number }
): {
  objectiveScorePct: number | null;
  earnedObjectivePoints: number;
  totalObjectivePoints: number;
  hasSubjective: boolean;
  weakTopics: string[];
  questionResults: Array<{ id: string; correct: boolean | null; topicTag: string }>;
} {
  let earnedObjectivePoints = 0;
  let totalObjectivePoints = 0;
  let hasSubjective = false;
  const weakTopicSet = new Set<string>();
  const questionResults: Array<{ id: string; correct: boolean | null; topicTag: string }> = [];
  const negRate = Math.min(100, Math.max(0, Number(options?.negativeMarkingPct || 0))) / 100;

  for (const q of questions) {
    const pts = Math.max(1, Number(q.points) || 1);
    const ans = answers[q.id];

    if (q.type === 'mcq') {
      totalObjectivePoints += pts;
      const attempted = typeof ans === 'number' && ans >= 0;
      const isCorrect = attempted && ans === q.correctIndex;
      if (isCorrect) {
        earnedObjectivePoints += pts;
      } else {
        if (attempted && negRate > 0) earnedObjectivePoints -= pts * negRate;
        if (q.topicTag) weakTopicSet.add(q.topicTag);
      }
      questionResults.push({ id: q.id, correct: isCorrect, topicTag: q.topicTag });
    } else if (q.type === 'multi_select') {
      totalObjectivePoints += pts;
      const expected = Array.from(new Set((q.correctIndices || []).map(Number))).sort((a, b) => a - b);
      const selected = Array.isArray(ans)
        ? Array.from(new Set(ans.map(Number).filter(Number.isInteger))).sort((a, b) => a - b)
        : [];
      const attempted = selected.length > 0;
      const isCorrect =
        attempted &&
        expected.length === selected.length &&
        expected.every((val, idx) => val === selected[idx]);
      if (isCorrect) {
        earnedObjectivePoints += pts;
      } else {
        if (attempted && negRate > 0) earnedObjectivePoints -= pts * negRate;
        if (q.topicTag) weakTopicSet.add(q.topicTag);
      }
      questionResults.push({ id: q.id, correct: isCorrect, topicTag: q.topicTag });
    } else if (q.type === 'true_false') {
      totalObjectivePoints += pts;
      const attempted = typeof ans === 'boolean';
      const isCorrect = attempted && ans === q.correctBool;
      if (isCorrect) {
        earnedObjectivePoints += pts;
      } else {
        if (attempted && negRate > 0) earnedObjectivePoints -= pts * negRate;
        if (q.topicTag) weakTopicSet.add(q.topicTag);
      }
      questionResults.push({ id: q.id, correct: isCorrect, topicTag: q.topicTag });
    } else if (q.type === 'fill_blank') {
      totalObjectivePoints += pts;
      const given = typeof ans === 'string' ? ans.trim().toLowerCase() : '';
      const attempted = given.length > 0;
      const validSet = new Set((q.acceptedAnswers || []).map((a) => a.trim().toLowerCase()).filter(Boolean));
      const isCorrect = attempted && validSet.has(given);
      if (isCorrect) {
        earnedObjectivePoints += pts;
      } else {
        if (attempted && negRate > 0) earnedObjectivePoints -= pts * negRate;
        if (q.topicTag) weakTopicSet.add(q.topicTag);
      }
      questionResults.push({ id: q.id, correct: isCorrect, topicTag: q.topicTag });
    } else if (q.type === 'matching') {
      totalObjectivePoints += pts;
      const pairs = q.pairs || [];
      const givenMap = typeof ans === 'object' && ans !== null ? (ans as Record<string, string>) : {};
      const attempted = Object.values(givenMap).some((v) => String(v || '').trim().length > 0);
      const isCorrect =
        pairs.length > 0 &&
        pairs.every((p) => String(givenMap[p.left] || '').trim().toLowerCase() === p.right.trim().toLowerCase());
      if (isCorrect) {
        earnedObjectivePoints += pts;
      } else {
        if (attempted && negRate > 0) earnedObjectivePoints -= pts * negRate;
        if (q.topicTag) weakTopicSet.add(q.topicTag);
      }
      questionResults.push({ id: q.id, correct: isCorrect, topicTag: q.topicTag });
    } else {
      hasSubjective = true;
      questionResults.push({ id: q.id, correct: null, topicTag: q.topicTag });
    }
  }

  const clampedEarned = Math.max(0, Math.round(earnedObjectivePoints * 100) / 100);
  const objectiveScorePct =
    totalObjectivePoints > 0 ? Math.max(0, Math.round((clampedEarned / totalObjectivePoints) * 100)) : null;

  return {
    objectiveScorePct,
    earnedObjectivePoints: clampedEarned,
    totalObjectivePoints,
    hasSubjective,
    weakTopics: Array.from(weakTopicSet),
    questionResults,
  };
}

export function computeStudyPlannerStats(
  plans: Array<{ target_minutes: number; completed: number; day_of_week: string }>
): {
  totalPlannedMinutes: number;
  completedMinutes: number;
  completionPct: number;
  completedTasks: number;
  totalTasks: number;
  activeDaysPlanned: number;
} {
  let totalPlannedMinutes = 0;
  let completedMinutes = 0;
  let completedTasks = 0;
  const days = new Set<string>();

  for (const p of plans) {
    const mins = Math.max(0, Number(p.target_minutes) || 0);
    totalPlannedMinutes += mins;
    if (p.completed === 1) {
      completedMinutes += mins;
      completedTasks += 1;
    }
    if (p.day_of_week) days.add(p.day_of_week);
  }

  return {
    totalPlannedMinutes,
    completedMinutes,
    completionPct:
      totalPlannedMinutes === 0 ? 0 : Math.round((completedMinutes / totalPlannedMinutes) * 100),
    completedTasks,
    totalTasks: plans.length,
    activeDaysPlanned: days.size,
  };
}

export function searchNotebookPages(
  pages: Array<{
    pageNumber: number;
    heading: string;
    simpleIntro: string;
    hinglishNote?: string;
    stepByStep?: string[];
    realWorldExample?: string;
  }>,
  query: string
): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return pages.map((p) => p.pageNumber);
  return pages
    .filter((p) => {
      const haystack = [
        p.heading,
        p.simpleIntro,
        p.hinglishNote || '',
        p.realWorldExample || '',
        ...(p.stepByStep || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    })
    .map((p) => p.pageNumber);
}

export function inrToPaise(amountInr: number): number {
  if (!Number.isFinite(amountInr)) return 0;
  return Math.round(amountInr * 100);
}

export function paiseToInr(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function calculateFeeSummary(params: {
  baseFeePaise: number;
  registrationFeePaise: number;
  additionalChargesPaise: number;
  discountsPaise: number;
  scholarshipsPaise: number;
  waiversPaise: number;
  verifiedPaidPaise: number;
  refundedPaise: number;
}): {
  totalPayablePaise: number;
  netPaidPaise: number;
  outstandingPaise: number;
  progressPct: number;
  status: 'paid' | 'partial' | 'unpaid';
} {
  const gross =
    Math.max(0, Math.round(params.baseFeePaise)) +
    Math.max(0, Math.round(params.registrationFeePaise)) +
    Math.round(params.additionalChargesPaise);
  const deductions =
    Math.max(0, Math.round(params.discountsPaise)) +
    Math.max(0, Math.round(params.scholarshipsPaise)) +
    Math.max(0, Math.round(params.waiversPaise));

  const totalPayablePaise = Math.max(0, gross - deductions);
  const netPaidPaise = Math.max(
    0,
    Math.round(params.verifiedPaidPaise) - Math.max(0, Math.round(params.refundedPaise))
  );
  const outstandingPaise = Math.max(0, totalPayablePaise - netPaidPaise);

  let progressPct = 0;
  if (totalPayablePaise > 0) {
    progressPct = Math.min(100, Math.round((netPaidPaise / totalPayablePaise) * 10000) / 100);
  } else if (gross > 0) {
    progressPct = 100;
  }

  let status: 'paid' | 'partial' | 'unpaid' = 'unpaid';
  if (totalPayablePaise > 0 && outstandingPaise === 0) {
    status = 'paid';
  } else if (netPaidPaise > 0) {
    status = 'partial';
  }

  return {
    totalPayablePaise,
    netPaidPaise,
    outstandingPaise,
    progressPct,
    status,
  };
}

export function allocateInstallments(
  installments: Array<{
    id: number;
    fee_account_id: number;
    student_id: number;
    installment_number: number;
    title: string;
    amount_paise: number;
    due_date: string;
  }>,
  netPaidPaise: number,
  todayIso: string = new Date().toISOString().slice(0, 10)
): Array<{
  id: number;
  fee_account_id: number;
  student_id: number;
  installment_number: number;
  title: string;
  amount_paise: number;
  amount_inr: number;
  paid_inr: number;
  remaining_inr: number;
  due_date: string;
  status: 'Upcoming' | 'Due' | 'Partially Paid' | 'Paid' | 'Overdue';
}> {
  let pool = Math.max(0, Math.round(netPaidPaise));
  const sorted = [...installments].sort((a, b) => a.installment_number - b.installment_number);

  return sorted.map((inst) => {
    const duePaise = Math.max(0, Math.round(inst.amount_paise));
    const allocated = Math.min(duePaise, pool);
    pool -= allocated;
    const remPaise = duePaise - allocated;
    const dueDay = inst.due_date.slice(0, 10);

    let status: 'Upcoming' | 'Due' | 'Partially Paid' | 'Paid' | 'Overdue';
    if (remPaise === 0) {
      status = 'Paid';
    } else if (dueDay < todayIso) {
      status = 'Overdue';
    } else if (allocated > 0) {
      status = 'Partially Paid';
    } else if (dueDay === todayIso) {
      status = 'Due';
    } else {
      status = 'Upcoming';
    }

    return {
      ...inst,
      amount_inr: paiseToInr(duePaise),
      paid_inr: paiseToInr(allocated),
      remaining_inr: paiseToInr(remPaise),
      status,
    };
  });
}

export function isContentVisibleToStudent(
  item: {
    is_published?: number | null;
    publish_status?: PublishStatus | string | null;
    scheduled_at?: string | null;
  },
  now: Date = new Date()
): boolean {
  const status = item.publish_status ? String(item.publish_status) : item.is_published === 0 ? 'draft' : 'published';
  if (status === 'draft' || status === 'archived') return false;
  if (status === 'scheduled') {
    if (!item.scheduled_at) return false;
    const ts = Date.parse(item.scheduled_at);
    return Number.isFinite(ts) && ts <= now.getTime();
  }
  return item.is_published !== 0;
}

export function isExamWindowOpen(
  exam: { available_from?: string | null; available_until?: string | null },
  now: Date = new Date()
): { open: boolean; state: 'upcoming' | 'open' | 'closed' } {
  const nowMs = now.getTime();
  if (exam.available_from) {
    const startMs = Date.parse(exam.available_from);
    if (Number.isFinite(startMs) && nowMs < startMs) {
      return { open: false, state: 'upcoming' };
    }
  }
  if (exam.available_until) {
    const endMs = Date.parse(exam.available_until);
    if (Number.isFinite(endMs) && nowMs > endMs) {
      return { open: false, state: 'closed' };
    }
  }
  return { open: true, state: 'open' };
}

export function computeContentFreshnessBadge(
  params: { version?: number | null; createdAt?: string | null; updatedAt?: string | null; requiresReview?: number | null },
  now: Date = new Date()
): 'NEW' | 'UPDATED' | 'REVIEW' | null {
  if (params.requiresReview === 1) return 'REVIEW';
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const nowMs = now.getTime();
  const createdMs = params.createdAt ? Date.parse(params.createdAt) : NaN;
  const updatedMs = params.updatedAt ? Date.parse(params.updatedAt) : NaN;
  if ((params.version || 1) > 1 && Number.isFinite(updatedMs) && nowMs - updatedMs <= sevenDaysMs) {
    return 'UPDATED';
  }
  if (Number.isFinite(createdMs) && nowMs - createdMs <= sevenDaysMs) {
    return 'NEW';
  }
  return null;
}

export function computeVersionDiff(
  prevSnapshot: Record<string, unknown>,
  nextSnapshot: Record<string, unknown>
): Array<{ field: string; before: string; after: string }> {
  const ignore = new Set(['updated_at', 'updated_by', 'created_at', 'published_at', 'published_by', 'version']);
  const keys = Array.from(new Set([...Object.keys(prevSnapshot), ...Object.keys(nextSnapshot)])).filter(
    (k) => !ignore.has(k)
  );
  const diffs: Array<{ field: string; before: string; after: string }> = [];
  for (const key of keys) {
    const bStr =
      prevSnapshot[key] === undefined || prevSnapshot[key] === null
        ? ''
        : typeof prevSnapshot[key] === 'string'
          ? prevSnapshot[key]
          : JSON.stringify(prevSnapshot[key]);
    const aStr =
      nextSnapshot[key] === undefined || nextSnapshot[key] === null
        ? ''
        : typeof nextSnapshot[key] === 'string'
          ? nextSnapshot[key]
          : JSON.stringify(nextSnapshot[key]);
    if (bStr !== aStr) {
      diffs.push({
        field: key,
        before: bStr.slice(0, 240),
        after: aStr.slice(0, 240),
      });
    }
  }
  return diffs;
}

export function sanitizeRichTextInput(raw: string): string {
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

export const DEFAULT_PUBLIC_SECTIONS: PublicCourseSectionsConfig = {
  show_overview: true,
  show_roadmap: true,
  show_syllabus: true,
  show_objectives: true,
  show_skills: true,
  show_prerequisites: true,
  show_tools: true,
  show_projects: true,
  show_duration: true,
  show_career: true,
};

export function toPublicCourseSlug(dbSlug: string): string {
  const clean = dbSlug.trim().toLowerCase();
  if (clean === 'artificial-intelligence-ai') return 'artificial-intelligence';
  return clean;
}

export function resolveDbSlugCandidates(publicOrDbSlug: string): string[] {
  const clean = publicOrDbSlug.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  if (clean === 'artificial-intelligence' || clean === 'artificial-intelligence-ai') {
    return ['artificial-intelligence-ai', 'artificial-intelligence'];
  }
  return [clean];
}

export function neutralizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value).replace(/\0/g, '').trim();
  if (!str) return '';
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function escapeCsvCell(value: unknown): string {
  const safe = neutralizeSpreadsheetCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export const STUDENT_IMPORT_TEMPLATE_COLUMNS: Array<{
  key: StudentImportFieldKey;
  header: string;
  required: boolean;
  aliases: string[];
}> = [
  {
    key: 'fullName',
    header: 'Student Name',
    required: true,
    aliases: ['student name', 'full name', 'name', 'student_name', 'full_name'],
  },
  {
    key: 'studentId',
    header: 'Student ID',
    required: false,
    aliases: ['student id', 'student_id', 'id', 'enrollment id', 'roll no', 'roll number'],
  },
  {
    key: 'email',
    header: 'Email',
    required: false,
    aliases: ['email', 'email address', 'e-mail', 'student email'],
  },
  {
    key: 'phone',
    header: 'Mobile Number',
    required: false,
    aliases: ['mobile number', 'mobile', 'phone', 'phone number', 'contact', 'whatsapp'],
  },
  {
    key: 'password',
    header: 'Password',
    required: false,
    aliases: ['password', 'temp password', 'temporary password', 'passcode'],
  },
  {
    key: 'assignedCourses',
    header: 'Assigned Courses',
    required: false,
    aliases: ['assigned courses', 'courses', 'course', 'course list', 'assigned_courses'],
  },
  {
    key: 'status',
    header: 'Account Status',
    required: false,
    aliases: ['account status', 'status', 'account_status', 'state'],
  },
  {
    key: 'validFrom',
    header: 'Account Start Date',
    required: false,
    aliases: ['account start date', 'start date', 'valid from', 'valid_from'],
  },
  {
    key: 'validUntil',
    header: 'Account Expiry Date',
    required: false,
    aliases: ['account expiry date', 'expiry date', 'valid until', 'valid_until', 'end date'],
  },
  {
    key: 'address',
    header: 'Address',
    required: false,
    aliases: ['address', 'city', 'location', 'street address'],
  },
  {
    key: 'enrollmentDate',
    header: 'Enrollment Date',
    required: false,
    aliases: ['enrollment date', 'enrolled at', 'joined date', 'admission date', 'enrollment_date'],
  },
  {
    key: 'totalFeeInr',
    header: 'Total Course Fee',
    required: false,
    aliases: ['total course fee', 'course fee', 'total fee', 'fee', 'total_fee'],
  },
  {
    key: 'discountInr',
    header: 'Discount',
    required: false,
    aliases: ['discount', 'scholarship', 'fee discount'],
  },
  {
    key: 'notes',
    header: 'Notes',
    required: false,
    aliases: ['notes', 'remarks', 'admin notes', 'comment'],
  },
];

export function suggestColumnMapping(headers: string[]): Record<string, StudentImportFieldKey | ''> {
  const mapping: Record<string, StudentImportFieldKey | ''> = {};
  const usedFields = new Set<StudentImportFieldKey>();

  for (const rawHeader of headers) {
    const normalized = rawHeader.trim().toLowerCase().replace(/\s+/g, ' ');
    let matched: StudentImportFieldKey | '' = '';
    for (const def of STUDENT_IMPORT_TEMPLATE_COLUMNS) {
      if (usedFields.has(def.key)) continue;
      if (
        normalized === def.header.toLowerCase() ||
        normalized === def.key.toLowerCase() ||
        def.aliases.includes(normalized)
      ) {
        matched = def.key;
        usedFields.add(def.key);
        break;
      }
    }
    mapping[rawHeader] = matched;
  }
  return mapping;
}

export function parseSpreadsheetDate(raw: unknown): { valid: boolean; iso: string | null } {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { valid: true, iso: null };
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return { valid: true, iso: raw.toISOString().slice(0, 10) };
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel 1900 epoch serial number
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) {
      return { valid: true, iso: d.toISOString().slice(0, 10) };
    }
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const ts = Date.parse(`${s}T00:00:00Z`);
    if (Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === s) {
      return { valid: true, iso: s };
    }
    return { valid: false, iso: null };
  }
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const ts = Date.parse(`${iso}T00:00:00Z`);
      if (Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === iso) {
        return { valid: true, iso };
      }
    }
    return { valid: false, iso: null };
  }
  return { valid: false, iso: null };
}

export function validateMobileNumber(raw: string): { valid: boolean; normalized: string | null } {
  const clean = raw.trim();
  if (!clean) return { valid: true, normalized: null };
  const stripped = clean.replace(/[\s()-]/g, '');
  if (!/^\+?\d{7,15}$/.test(stripped)) {
    return { valid: false, normalized: null };
  }
  return { valid: true, normalized: clean.slice(0, 32) };
}

export function validateAndNormalizeImportRows(params: {
  rawRows: Array<{ rowNumber: number; cells: Record<string, unknown> }>;
  columnMapping: Record<string, StudentImportFieldKey | ''>;
  courses: Array<{ id: number; slug: string; title: string }>;
  existingStudents: Array<{ id: number; student_id: string; email: string | null }>;
  todayIso?: string;
}): StudentImportRowPreview[] {
  const todayIso = params.todayIso || new Date().toISOString().slice(0, 10);
  const defaultExpiryIso = new Date(Date.parse(`${todayIso}T00:00:00Z`) + 365 * 86400_000)
    .toISOString()
    .slice(0, 10);

  const courseLookup = new Map<string, { id: number; title: string }>();
  for (const c of params.courses) {
    courseLookup.set(String(c.id), { id: c.id, title: c.title });
    courseLookup.set(c.slug.toLowerCase(), { id: c.id, title: c.title });
    courseLookup.set(toPublicCourseSlug(c.slug).toLowerCase(), { id: c.id, title: c.title });
    courseLookup.set(c.title.toLowerCase(), { id: c.id, title: c.title });
  }

  const dbByStudentId = new Map<string, { id: number; email: string | null }>();
  const dbByEmail = new Map<string, { id: number; student_id: string }>();
  for (const s of params.existingStudents) {
    dbByStudentId.set(s.student_id.trim().toUpperCase(), { id: s.id, email: s.email });
    if (s.email && s.email.trim()) {
      dbByEmail.set(s.email.trim().toLowerCase(), { id: s.id, student_id: s.student_id });
    }
  }

  const seenStudentIdsInFile = new Map<string, number>();
  const seenEmailsInFile = new Map<string, number>();

  return params.rawRows.map(({ rowNumber, cells }) => {
    const mapped: Partial<Record<StudentImportFieldKey, unknown>> = {};
    const rawStrings: Record<string, string> = {};

    for (const [colName, val] of Object.entries(cells)) {
      const cleanStr = neutralizeSpreadsheetCell(val);
      rawStrings[colName] = cleanStr;
      const targetKey = params.columnMapping[colName];
      if (targetKey) {
        mapped[targetKey] = val;
      }
    }

    const errors: string[] = [];
    const warnings: string[] = [];

    const fullName = neutralizeSpreadsheetCell(mapped.fullName).replace(/^'/, '');
    if (fullName.length < 2) {
      errors.push('Student Name is required (minimum 2 characters).');
    }

    const rawStudentId = neutralizeSpreadsheetCell(mapped.studentId).replace(/^'/, '').toUpperCase();
    if (rawStudentId && !/^[A-Z0-9_-]{3,40}$/.test(rawStudentId)) {
      errors.push(`Student ID "${rawStudentId}" may only contain letters, numbers, hyphens, or underscores (3-40 chars).`);
    }

    const rawEmail = neutralizeSpreadsheetCell(mapped.email).replace(/^'/, '').toLowerCase();
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      errors.push(`Invalid email address "${rawEmail}".`);
    }

    const rawPhone = neutralizeSpreadsheetCell(mapped.phone).replace(/^'/, '');
    const phoneCheck = validateMobileNumber(rawPhone);
    if (!phoneCheck.valid) {
      errors.push(`Invalid mobile number "${rawPhone}" (expected 7-15 digits).`);
    }

    const rawPassword = mapped.password !== undefined && mapped.password !== null ? String(mapped.password).trim() : '';
    if (rawPassword && rawPassword.length < 8) {
      errors.push('Provided Password must be at least 8 characters long (or leave blank to auto-generate).');
    }

    // Parse courses (comma, semicolon, or pipe separated)
    const rawCoursesStr = neutralizeSpreadsheetCell(mapped.assignedCourses).replace(/^'/, '');
    const assignedCourseIds: number[] = [];
    const assignedCourseTitles: string[] = [];
    if (rawCoursesStr) {
      const tokens = rawCoursesStr
        .split(/[;|,]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      for (const tok of tokens) {
        const hit = courseLookup.get(tok.toLowerCase());
        if (!hit) {
          errors.push(`Unknown course "${tok}".`);
        } else if (!assignedCourseIds.includes(hit.id)) {
          assignedCourseIds.push(hit.id);
          assignedCourseTitles.push(hit.title);
        }
      }
    }

    const startParsed = parseSpreadsheetDate(mapped.validFrom);
    if (!startParsed.valid) {
      errors.push(`Invalid Account Start Date "${String(mapped.validFrom)}". Use YYYY-MM-DD.`);
    }
    const expiryParsed = parseSpreadsheetDate(mapped.validUntil);
    if (!expiryParsed.valid) {
      errors.push(`Invalid Account Expiry Date "${String(mapped.validUntil)}". Use YYYY-MM-DD.`);
    }
    const enrollParsed = parseSpreadsheetDate(mapped.enrollmentDate);
    if (!enrollParsed.valid) {
      errors.push(`Invalid Enrollment Date "${String(mapped.enrollmentDate)}". Use YYYY-MM-DD.`);
    }

    const validFrom = startParsed.iso || todayIso;
    const validUntil = expiryParsed.iso || defaultExpiryIso;
    if (startParsed.valid && expiryParsed.valid && validFrom > validUntil) {
      errors.push(`Account Start Date (${validFrom}) cannot be after Expiry Date (${validUntil}).`);
    }

    const rawStatus = neutralizeSpreadsheetCell(mapped.status).replace(/^'/, '').toLowerCase();
    let status: 'active' | 'inactive' = 'active';
    let archived = false;
    if (rawStatus) {
      if (rawStatus === 'active') {
        status = 'active';
      } else if (rawStatus === 'inactive' || rawStatus === 'deactivated' || rawStatus === 'suspended') {
        status = 'inactive';
      } else if (rawStatus === 'archived') {
        status = 'inactive';
        archived = true;
      } else {
        errors.push(`Invalid Account Status "${rawStatus}" (use active, inactive, or archived).`);
      }
    }

    const rawFee = neutralizeSpreadsheetCell(mapped.totalFeeInr).replace(/^'/, '').replace(/[,₹\s]/g, '');
    let totalFeeInr: number | null = null;
    if (rawFee) {
      const n = Number(rawFee);
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) {
        errors.push(`Invalid Total Course Fee "${rawFee}".`);
      } else {
        totalFeeInr = Math.round(n);
      }
    }

    const rawDiscount = neutralizeSpreadsheetCell(mapped.discountInr).replace(/^'/, '').replace(/[,₹\s]/g, '');
    let discountInr: number | null = null;
    if (rawDiscount) {
      const n = Number(rawDiscount);
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) {
        errors.push(`Invalid Discount "${rawDiscount}".`);
      } else {
        discountInr = Math.round(n);
      }
    }
    if (totalFeeInr !== null && discountInr !== null && discountInr > totalFeeInr) {
      errors.push(`Discount (${discountInr}) cannot exceed Total Course Fee (${totalFeeInr}).`);
    }

    // Duplicate detection inside spreadsheet
    let isDuplicate = false;
    if (rawStudentId) {
      const prevRow = seenStudentIdsInFile.get(rawStudentId);
      if (prevRow !== undefined) {
        errors.push(`Duplicate Student ID "${rawStudentId}" in file (first seen at row ${prevRow}).`);
        isDuplicate = true;
      } else {
        seenStudentIdsInFile.set(rawStudentId, rowNumber);
      }
    }
    if (rawEmail) {
      const prevEmailRow = seenEmailsInFile.get(rawEmail);
      if (prevEmailRow !== undefined) {
        errors.push(`Duplicate Email "${rawEmail}" in file (first seen at row ${prevEmailRow}).`);
        isDuplicate = true;
      } else {
        seenEmailsInFile.set(rawEmail, rowNumber);
      }
    }

    // Check against existing DB students
    const dbMatchId = rawStudentId ? dbByStudentId.get(rawStudentId) : undefined;
    const dbMatchEmail = rawEmail ? dbByEmail.get(rawEmail) : undefined;

    if (dbMatchEmail && (!dbMatchId || dbMatchEmail.id !== dbMatchId.id)) {
      errors.push(`Email "${rawEmail}" already belongs to existing student ${dbMatchEmail.student_id}.`);
      isDuplicate = true;
    }

    if (dbMatchId && !isDuplicate) {
      warnings.push(`Matches existing student ${rawStudentId}; will update if Update mode is selected, or skip in Add-only mode.`);
    }
    if (!rawStudentId) {
      warnings.push('Blank Student ID will be auto-generated.');
    }
    if (!rawPassword && !dbMatchId) {
      warnings.push('Blank Password will be securely auto-generated.');
    }

    const rowStatus: StudentImportRowPreview['rowStatus'] = isDuplicate
      ? 'duplicate'
      : errors.length > 0
        ? 'invalid'
        : dbMatchId
          ? 'valid_update'
          : 'valid_new';

    const address = neutralizeSpreadsheetCell(mapped.address).replace(/^'/, '') || null;
    const notes = neutralizeSpreadsheetCell(mapped.notes).replace(/^'/, '') || null;

    return {
      rowNumber,
      raw: rawStrings,
      normalized: {
        rowNumber,
        studentId: rawStudentId,
        fullName,
        email: rawEmail || null,
        phone: phoneCheck.normalized,
        password: rawPassword || null,
        assignedCourseIds,
        assignedCourseTitles,
        status,
        archived,
        validFrom,
        validUntil,
        address: address ? address.slice(0, 300) : null,
        enrollmentDate: enrollParsed.iso,
        totalFeeInr,
        discountInr,
        notes: notes ? notes.slice(0, 500) : null,
      },
      rowStatus,
      existingStudentIdDb: dbMatchId ? dbMatchId.id : null,
      errors,
      warnings,
    };
  });
}

export function normalizeEnquiryMobile(raw: string): string {
  return raw.replace(/[^\d]/g, '').slice(-10);
}

export function formatStudentIdCode(prefix: string, year: number, sequenceNumber: number): string {
  const cleanPrefix = (prefix || 'BF').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'BF';
  const safeSeq = Math.max(1, Math.floor(sequenceNumber));
  return `${cleanPrefix}-${year}-${String(safeSeq).padStart(4, '0')}`;
}

export function formatAdmissionNumber(year: number, sequenceNumber: number): string {
  const safeSeq = Math.max(1, Math.floor(sequenceNumber));
  return `ADM-${year}-${String(safeSeq).padStart(4, '0')}`;
}

export function formatCertificateCode(year: number, sequenceNumber: number): string {
  const safeSeq = Math.max(1, Math.floor(sequenceNumber));
  return `BF-CERT-${year}-${String(safeSeq).padStart(4, '0')}`;
}

export function resolveIdCardDisplayStatus(params: {
  status: string;
  validUntil: string | null | undefined;
  todayIso?: string;
}): 'Valid' | 'Expired' | 'Revoked' {
  const normalized = String(params.status || '').toLowerCase();
  if (normalized === 'revoked' || normalized === 'reissued') {
    return 'Revoked';
  }
  const todayStr = (params.todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  if (params.validUntil && params.validUntil.slice(0, 10) < todayStr) {
    return 'Expired';
  }
  return 'Valid';
}

export function evaluateCertificateEligibility(params: {
  completedLessons: number;
  totalLessons: number;
  attendancePct: number | null;
  bestAssessmentScore: number | null;
  minAttendancePct?: number;
  minAssessmentScore?: number;
}): {
  eligible: boolean;
  progressPct: number;
  reasons: string[];
} {
  const total = Math.max(0, params.totalLessons);
  const completed = Math.max(0, Math.min(total, params.completedLessons));
  const progressPct = total === 0 ? 100 : Math.round((completed / total) * 100);
  const reasons: string[] = [];

  if (total > 0 && completed < total) {
    reasons.push(`Complete all lessons (${completed}/${total} done).`);
  }
  const minAtt = params.minAttendancePct ?? 0;
  if (minAtt > 0 && params.attendancePct !== null && params.attendancePct < minAtt) {
    reasons.push(`Attendance ${params.attendancePct}% is below required ${minAtt}%.`);
  }
  const minScore = params.minAssessmentScore ?? 0;
  if (minScore > 0 && (params.bestAssessmentScore === null || params.bestAssessmentScore < minScore)) {
    reasons.push(`Assessment score (${params.bestAssessmentScore ?? 0}%) is below ${minScore}%.`);
  }

  return {
    eligible: reasons.length === 0,
    progressPct,
    reasons,
  };
}

export function computeAttendanceStats(
  records: Array<{ status: string }>
): {
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  percentage: number | null;
} {
  let present = 0;
  let absent = 0;
  let late = 0;
  let excused = 0;
  for (const r of records) {
    if (r.status === 'present') present++;
    else if (r.status === 'absent') absent++;
    else if (r.status === 'late') late++;
    else if (r.status === 'excused') excused++;
  }
  const total = present + absent + late + excused;
  if (total === 0) {
    return { total: 0, present: 0, absent: 0, late: 0, excused: 0, percentage: null };
  }
  const attendedUnits = present + late * 0.75 + excused * 0.5;
  return {
    total,
    present,
    absent,
    late,
    excused,
    percentage: Math.round((attendedUnits / total) * 100),
  };
}






