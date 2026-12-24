import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateInstallments,
  buildUpiPaymentUri,
  calculateBundlePricing,
  calculateFeeSummary,
  computeAttendanceStats,
  computeContentFreshnessBadge,
  computeCourseProgress,
  computeStudyPlannerStats,
  computeVersionDiff,
  evaluateCertificateEligibility,
  evaluateRoadmapStageEligibility,
  filterDroppedProjectFiles,
  formatAdmissionNumber,
  formatCertificateCode,
  formatStudentIdCode,
  inrToPaise,
  isAccountExpired,
  isContentVisibleToStudent,
  isExamWindowOpen,
  isValidSafeHttpUrl,
  neutralizeSpreadsheetCell,
  normalizeEnquiryMobile,
  paiseToInr,
  parseSpreadsheetDate,
  resolveDbSlugCandidates,
  resolveIdCardDisplayStatus,
  sanitizeFilename,
  sanitizeRichTextInput,
  scoreAssessmentSubmission,
  searchNotebookPages,
  suggestColumnMapping,
  toPublicCourseSlug,
  validateAndNormalizeImportRows,
  validateProjectMutation,
  validateUploadSignature,
} from './rules';

test('calculateBundlePricing applies 20% discount cleanly', () => {
  const result = calculateBundlePricing([100, 100, 100, 100, 100]);
  assert.equal(result.regularTotalInr, 500);
  assert.equal(result.discountInr, 100);
  assert.equal(result.bundlePriceInr, 400);
  assert.equal(result.noteCount, 5);

  const empty = calculateBundlePricing([]);
  assert.equal(empty.bundlePriceInr, 0);
});

test('isAccountExpired enforces date boundaries deterministically', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  assert.equal(isAccountExpired('2026-01-01', '2026-06-14', now).expired, true);
  assert.equal(isAccountExpired('2026-01-01', '2026-06-15', now).expired, false);
  assert.equal(isAccountExpired('2026-06-20', '2026-12-31', now).notYetActive, true);
});

test('computeCourseProgress ignores unknown lesson ids and calculates percentages', () => {
  const progress = computeCourseProgress([1, 2, 999], [1, 2, 3, 4]);
  assert.equal(progress.completedCount, 2);
  assert.equal(progress.pendingCount, 2);
  assert.equal(progress.totalCount, 4);
  assert.equal(progress.percentage, 50);
});

test('validateProjectMutation prevents editing approved public projects without re-review', () => {
  assert.equal(validateProjectMutation('approved', 'student', 'edit').allowed, false);
  assert.equal(validateProjectMutation('approved', 'student', 'delete').allowed, false);
  assert.equal(validateProjectMutation('draft', 'student', 'delete').allowed, true);

  const resubmit = validateProjectMutation('approved', 'student', 'submit');
  assert.equal(resubmit.allowed, true);
  assert.equal(resubmit.nextStatus, 'pending_review');

  assert.equal(validateProjectMutation('pending_review', 'admin', 'toggle_public').allowed, false);
  assert.equal(validateProjectMutation('approved', 'admin', 'toggle_public').allowed, true);
});

test('buildUpiPaymentUri formats exact UPI destination and INR amount', () => {
  const uri = buildUpiPaymentUri({
    upiId: '8447078126@fam',
    payeeName: 'BALIXA STUDIO',
    amountInr: 400,
    transactionNote: 'Course Bundle',
  });
  assert.match(uri, /^upi:\/\/pay\?/);
  assert.ok(uri.includes('pa=8447078126%40fam'));
  assert.ok(uri.includes('am=400.00'));
  assert.ok(uri.includes('cu=INR'));
});

test('sanitizeFilename and validateUploadSignature block path traversal and executables', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), '._._etc_passwd');

  const exeBuf = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);
  assert.equal(validateUploadSignature(exeBuf, 'malware.exe', 'application/octet-stream', 'project_file').valid, false);

  const htmlAsPdf = Buffer.from('<html><body>fake pdf</body></html>');
  assert.equal(validateUploadSignature(htmlAsPdf, 'notes.pdf', 'application/pdf', 'pdf').valid, false);

  const realPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj');
  assert.equal(validateUploadSignature(realPdf, 'notes.pdf', 'application/pdf', 'pdf').valid, true);

  const realPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(validateUploadSignature(realPng, 'shot.png', 'image/png', 'image').valid, true);
});

test('isValidSafeHttpUrl blocks javascript and data schemes', () => {
  assert.equal(isValidSafeHttpUrl('https://github.com/balixa/project'), true);
  assert.equal(isValidSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isValidSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
});

test('filterDroppedProjectFiles accepts allowed formats and rejects blocked executables and oversized files', () => {
  const result = filterDroppedProjectFiles(
    [
      { name: 'cover.png', size: 1024 },
      { name: 'payload.exe', size: 512 },
      { name: 'report.pdf', size: 2048 },
      { name: 'demo.mp4', size: 100 * 1024 * 1024 },
      { name: 'bundle.zip', size: 4096 },
    ],
    'project_file',
    5,
    50 * 1024 * 1024
  );
  assert.deepEqual(
    result.accepted.map((f) => f.name),
    ['cover.png', 'report.pdf', 'bundle.zip']
  );
  assert.equal(result.rejectedReasons.length, 2);

  const imageCheck = filterDroppedProjectFiles(
    [
      { name: 'thumb.webp', size: 1200 },
      { name: 'doc.pdf', size: 1200 },
    ],
    'image',
    1
  );
  assert.deepEqual(
    imageCheck.accepted.map((f) => f.name),
    ['thumb.webp']
  );
  assert.equal(imageCheck.rejectedReasons.length, 1);
});

test('evaluateRoadmapStageEligibility checks required lessons and assessment thresholds', () => {
  const blocked = evaluateRoadmapStageEligibility({
    requiredLessonIds: [10, 11],
    completedLessonIds: [10],
    minAssessmentScore: 70,
    bestCourseAssessmentScore: 65,
  });
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.missingRequirements.length, 2);

  const ready = evaluateRoadmapStageEligibility({
    requiredLessonIds: [10, 11],
    completedLessonIds: [10, 11],
    minAssessmentScore: 70,
    bestCourseAssessmentScore: 80,
  });
  assert.equal(ready.eligible, true);
  assert.equal(ready.missingRequirements.length, 0);
});

test('scoreAssessmentSubmission scores objective questions, flags weak topics, and detects subjective prompts', () => {
  const res = scoreAssessmentSubmission(
    [
      { id: 'q1', type: 'mcq', topicTag: 'Arrays', correctIndex: 1, points: 2 },
      { id: 'q2', type: 'true_false', topicTag: 'Recursion', correctBool: true, points: 2 },
      { id: 'q3', type: 'short_answer', topicTag: 'System Design', points: 4 },
    ],
    { q1: 1, q2: false, q3: 'Use indexed lookup' }
  );
  assert.equal(res.objectiveScorePct, 50);
  assert.equal(res.hasSubjective, true);
  assert.deepEqual(res.weakTopics, ['Recursion']);
});

test('computeStudyPlannerStats and searchNotebookPages compute accurate totals and search hits', () => {
  const stats = computeStudyPlannerStats([
    { target_minutes: 45, completed: 1, day_of_week: 'Mon' },
    { target_minutes: 45, completed: 0, day_of_week: 'Wed' },
  ]);
  assert.equal(stats.totalPlannedMinutes, 90);
  assert.equal(stats.completedMinutes, 45);
  assert.equal(stats.completionPct, 50);
  assert.equal(stats.activeDaysPlanned, 2);

  const hits = searchNotebookPages(
    [
      { pageNumber: 1, heading: 'Memory Stack', simpleIntro: 'Frames', hinglishNote: 'Samjho' },
      { pageNumber: 2, heading: 'SQL Joins', simpleIntro: 'Combine rows' },
    ],
    'joins'
  );
  assert.deepEqual(hits, [2]);
});

test('calculateFeeSummary and allocateInstallments compute exact paise ledger and installment statuses', () => {
  const summary = calculateFeeSummary({
    baseFeePaise: inrToPaise(28000),
    registrationFeePaise: inrToPaise(2000),
    additionalChargesPaise: 0,
    discountsPaise: 0,
    scholarshipsPaise: 0,
    waiversPaise: 0,
    verifiedPaidPaise: inrToPaise(10000),
    refundedPaise: 0,
  });
  assert.equal(paiseToInr(summary.totalPayablePaise), 30000);
  assert.equal(paiseToInr(summary.netPaidPaise), 10000);
  assert.equal(paiseToInr(summary.outstandingPaise), 20000);
  assert.equal(summary.progressPct, 33.33);
  assert.equal(summary.status, 'partial');

  const withRefundAndDiscount = calculateFeeSummary({
    baseFeePaise: inrToPaise(22000),
    registrationFeePaise: inrToPaise(1500),
    additionalChargesPaise: inrToPaise(500),
    discountsPaise: inrToPaise(2000),
    scholarshipsPaise: inrToPaise(2000),
    waiversPaise: 0,
    verifiedPaidPaise: inrToPaise(5000),
    refundedPaise: inrToPaise(5000),
  });
  assert.equal(paiseToInr(withRefundAndDiscount.totalPayablePaise), 20000);
  assert.equal(paiseToInr(withRefundAndDiscount.outstandingPaise), 20000);
  assert.equal(withRefundAndDiscount.status, 'unpaid');

  const inst = allocateInstallments(
    [
      { id: 1, fee_account_id: 1, student_id: 1, installment_number: 1, title: 'Inst 1', amount_paise: inrToPaise(10000), due_date: '2026-02-01' },
      { id: 2, fee_account_id: 1, student_id: 1, installment_number: 2, title: 'Inst 2', amount_paise: inrToPaise(10000), due_date: '2026-05-01' },
      { id: 3, fee_account_id: 1, student_id: 1, installment_number: 3, title: 'Inst 3', amount_paise: inrToPaise(10000), due_date: '2026-12-30' },
    ],
    inrToPaise(12500),
    '2026-06-15'
  );
  assert.equal(inst[0].status, 'Paid');
  assert.equal(inst[1].status, 'Overdue');
  assert.equal(inst[1].paid_inr, 2500);
  assert.equal(inst[1].remaining_inr, 7500);
  assert.equal(inst[2].status, 'Upcoming');
});

test('scoreAssessmentSubmission handles multi_select, fill_blank, matching, and negative marking', () => {
  const res = scoreAssessmentSubmission(
    [
      { id: 'q1', type: 'multi_select', topicTag: 'DOM', correctIndices: [0, 2], points: 4 },
      { id: 'q2', type: 'fill_blank', topicTag: 'HTTP', acceptedAnswers: ['200', '200 OK'], points: 4 },
      {
        id: 'q3',
        type: 'matching',
        topicTag: 'SQL',
        pairs: [
          { left: 'SELECT', right: 'Read rows' },
          { left: 'INSERT', right: 'Add rows' },
        ],
        points: 4,
      },
      { id: 'q4', type: 'mcq', topicTag: 'Security', correctIndex: 1, points: 4 },
    ],
    {
      q1: [2, 0],
      q2: ' 200 ok ',
      q3: { SELECT: 'Read rows', INSERT: 'Add rows' },
      q4: 0, // wrong attempted answer with 25% negative marking (-1 pt)
    },
    { negativeMarkingPct: 25 }
  );
  // 4 + 4 + 4 - 1 = 11 out of 16 => 69%
  assert.equal(res.earnedObjectivePoints, 11);
  assert.equal(res.totalObjectivePoints, 16);
  assert.equal(res.objectiveScorePct, 69);
  assert.equal(res.hasSubjective, false);
  assert.deepEqual(res.weakTopics, ['Security']);
});

test('isContentVisibleToStudent and isExamWindowOpen enforce draft, archive, and scheduled windows', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  assert.equal(isContentVisibleToStudent({ publish_status: 'draft', is_published: 0 }, now), false);
  assert.equal(isContentVisibleToStudent({ publish_status: 'archived', is_published: 1 }, now), false);
  assert.equal(
    isContentVisibleToStudent({ publish_status: 'scheduled', scheduled_at: '2026-06-16T00:00:00Z', is_published: 1 }, now),
    false
  );
  assert.equal(
    isContentVisibleToStudent({ publish_status: 'scheduled', scheduled_at: '2026-06-15T10:00:00Z', is_published: 1 }, now),
    true
  );
  assert.equal(isContentVisibleToStudent({ publish_status: 'published', is_published: 1 }, now), true);

  assert.equal(isExamWindowOpen({ available_from: '2026-06-16T00:00:00Z' }, now).state, 'upcoming');
  assert.equal(isExamWindowOpen({ available_until: '2026-06-14T23:59:59Z' }, now).state, 'closed');
  assert.equal(
    isExamWindowOpen({ available_from: '2026-06-15T00:00:00Z', available_until: '2026-06-16T00:00:00Z' }, now).open,
    true
  );
});

test('computeContentFreshnessBadge, computeVersionDiff, and sanitizeRichTextInput behave safely', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  assert.equal(
    computeContentFreshnessBadge({ requiresReview: 1, version: 2, updatedAt: '2026-06-15T10:00:00Z' }, now),
    'REVIEW'
  );
  assert.equal(
    computeContentFreshnessBadge({ version: 2, updatedAt: '2026-06-14T10:00:00Z', createdAt: '2026-05-01T10:00:00Z' }, now),
    'UPDATED'
  );
  assert.equal(
    computeContentFreshnessBadge({ version: 1, createdAt: '2026-06-14T10:00:00Z' }, now),
    'NEW'
  );
  assert.equal(
    computeContentFreshnessBadge({ version: 1, createdAt: '2026-05-01T10:00:00Z', updatedAt: '2026-05-02T10:00:00Z' }, now),
    null
  );

  const diffs = computeVersionDiff(
    { title: 'Old Lesson', duration_minutes: 20, updated_at: '2026-06-01' },
    { title: 'New Lesson', duration_minutes: 30, updated_at: '2026-06-15' }
  );
  assert.equal(diffs.length, 2);
  assert.deepEqual(diffs[0], { field: 'title', before: 'Old Lesson', after: 'New Lesson' });

  const clean = sanitizeRichTextInput('<p onclick="alert(1)">Hello</p><script>evil()</script><a href="javascript:xss()">Link</a>');
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.equal(clean.includes('javascript:'), false);
});

test('toPublicCourseSlug and resolveDbSlugCandidates map all 8 public course routes accurately', () => {
  assert.equal(toPublicCourseSlug('artificial-intelligence-ai'), 'artificial-intelligence');
  assert.equal(toPublicCourseSlug('full-stack-development'), 'full-stack-development');
  assert.deepEqual(resolveDbSlugCandidates('artificial-intelligence'), [
    'artificial-intelligence-ai',
    'artificial-intelligence',
  ]);
  assert.deepEqual(resolveDbSlugCandidates('/cyber-security/'), ['cyber-security']);
});

test('neutralizeSpreadsheetCell blocks formula injection and parseSpreadsheetDate parses formats', () => {
  assert.equal(neutralizeSpreadsheetCell('=CMD("calc")'), '\'=CMD("calc")');
  assert.equal(neutralizeSpreadsheetCell('+1+1'), '\'+1+1');
  assert.equal(neutralizeSpreadsheetCell('@SUM(A1:A2)'), '\'@SUM(A1:A2)');
  assert.equal(neutralizeSpreadsheetCell('Aarav Mehta'), 'Aarav Mehta');

  assert.deepEqual(parseSpreadsheetDate('2026-08-15'), { valid: true, iso: '2026-08-15' });
  assert.deepEqual(parseSpreadsheetDate('15/08/2026'), { valid: true, iso: '2026-08-15' });
  assert.equal(parseSpreadsheetDate(46249).valid, true);
  assert.equal(parseSpreadsheetDate('not-a-date').valid, false);
});

test('suggestColumnMapping and validateAndNormalizeImportRows catch duplicates, bad dates, unknown courses, and updates', () => {
  const headers = [
    'Student Name',
    'Student ID',
    'Email',
    'Mobile Number',
    'Assigned Courses',
    'Account Expiry Date',
  ];
  const mapping = suggestColumnMapping(headers);
  assert.equal(mapping['Student Name'], 'fullName');
  assert.equal(mapping['Mobile Number'], 'phone');

  const results = validateAndNormalizeImportRows({
    rawRows: [
      {
        rowNumber: 2,
        cells: {
          'Student Name': 'Neha Kapoor',
          'Student ID': 'BX-2026-090',
          Email: 'neha@example.edu',
          'Mobile Number': '+91 98111 22334',
          'Assigned Courses': 'Web Development, Cyber Security',
          'Account Expiry Date': '2027-06-30',
        },
      },
      {
        rowNumber: 3,
        cells: {
          'Student Name': 'Neha Duplicate',
          'Student ID': 'BX-2026-090',
          Email: 'neha2@example.edu',
          'Mobile Number': '9811122335',
          'Assigned Courses': 'Web Development',
          'Account Expiry Date': '2027-06-30',
        },
      },
      {
        rowNumber: 4,
        cells: {
          'Student Name': 'Aarav Mehta Updated',
          'Student ID': 'BX-2026-001',
          Email: 'aarav.mehta@example.edu',
          'Mobile Number': '9810000101',
          'Assigned Courses': 'Unknown Course 999',
          'Account Expiry Date': '2027-06-30',
        },
      },
    ],
    columnMapping: mapping,
    courses: [
      { id: 1, slug: 'web-development', title: 'Web Development' },
      { id: 2, slug: 'cyber-security', title: 'Cyber Security' },
    ],
    existingStudents: [{ id: 1, student_id: 'BX-2026-001', email: 'aarav.mehta@example.edu' }],
    todayIso: '2026-06-01',
  });

  assert.equal(results[0].rowStatus, 'valid_new');
  assert.deepEqual(results[0].normalized?.assignedCourseIds, [1, 2]);
  assert.equal(results[1].rowStatus, 'duplicate');
  assert.equal(results[2].rowStatus, 'invalid');
  assert.equal(results[2].errors.some((e) => e.includes('Unknown course')), true);
});

test('SIMS ID generators, ID card display status, attendance stats, and certificate eligibility are deterministic', () => {
  assert.equal(formatStudentIdCode('bf', 2026, 7), 'BF-2026-0007');
  assert.equal(formatAdmissionNumber(2026, 12), 'ADM-2026-0012');
  assert.equal(formatCertificateCode(2026, 3), 'BF-CERT-2026-0003');
  assert.equal(normalizeEnquiryMobile('+91 99923-69151'), '9992369151');

  assert.equal(resolveIdCardDisplayStatus({ status: 'valid', validUntil: '2027-01-01', todayIso: '2026-06-15' }), 'Valid');
  assert.equal(resolveIdCardDisplayStatus({ status: 'valid', validUntil: '2026-06-01', todayIso: '2026-06-15' }), 'Expired');
  assert.equal(resolveIdCardDisplayStatus({ status: 'revoked', validUntil: '2027-01-01', todayIso: '2026-06-15' }), 'Revoked');
  assert.equal(resolveIdCardDisplayStatus({ status: 'reissued', validUntil: '2027-01-01', todayIso: '2026-06-15' }), 'Revoked');

  const att = computeAttendanceStats([
    { status: 'present' },
    { status: 'present' },
    { status: 'absent' },
    { status: 'late' },
  ]);
  assert.equal(att.total, 4);
  assert.equal(att.present, 2);
  assert.equal(att.percentage, 69);

  const notEligible = evaluateCertificateEligibility({
    completedLessons: 5,
    totalLessons: 10,
    attendancePct: 60,
    bestAssessmentScore: 55,
    minAttendancePct: 75,
    minAssessmentScore: 60,
  });
  assert.equal(notEligible.eligible, false);
  assert.equal(notEligible.reasons.length, 3);

  const eligible = evaluateCertificateEligibility({
    completedLessons: 10,
    totalLessons: 10,
    attendancePct: 85,
    bestAssessmentScore: 82,
    minAttendancePct: 75,
    minAssessmentScore: 60,
  });
  assert.equal(eligible.eligible, true);
  assert.equal(eligible.progressPct, 100);
});


