import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ensureArray,
  normalizeAdminStudentRow,
  normalizeCourseOption,
  normalizeFullStudentProfile,
} from './normalizers.ts';

test('ensureArray returns empty array for undefined, null, and non-array objects', () => {
  assert.deepEqual(ensureArray(undefined), []);
  assert.deepEqual(ensureArray(null), []);
  assert.deepEqual(ensureArray({ foo: 'bar' }), []);
  assert.deepEqual(ensureArray('not-an-array'), []);
  assert.deepEqual(ensureArray([1, 2]), [1, 2]);
});

test('normalizeAdminStudentRow handles legacy Firestore student doc missing assignedCourseIds and dates', () => {
  const row = normalizeAdminStudentRow({
    id: 42,
    student_id: 'BF-2026-042',
    full_name: 'Asha Verma',
    course_ids: [1, 3, 3, 'invalid'],
  });
  assert.ok(row);
  assert.equal(row.id, 42);
  assert.deepEqual(row.assignedCourseIds, [1, 3]);
  assert.deepEqual(row.assignedCourses, []);
  assert.equal(row.assignedCourseIds.length, 2);
  assert.equal(row.valid_from, '');
  assert.equal(row.valid_until, '');
  assert.equal(row.status, 'active');
  assert.equal(row.progressPct, 0);
});

test('normalizeAdminStudentRow returns null for malformed entries without valid id', () => {
  assert.equal(normalizeAdminStudentRow(null), null);
  assert.equal(normalizeAdminStudentRow(undefined), null);
  assert.equal(normalizeAdminStudentRow([]), null);
  assert.equal(normalizeAdminStudentRow({ full_name: 'Broken' }), null);
});

test('normalizeFullStudentProfile provides safe defaults for missing Firestore sub-collections', () => {
  const profile = normalizeFullStudentProfile({
    student: { id: 7, student_id: 'BF-2026-007', full_name: 'Rohan' },
    attendance: [{ id: 1, attendance_date: '2026-12-01', status: 'present' }],
    payments: [{ id: 9, amount_paise: 500000, status: 'approved', payment_method: 'upi' }],
  });
  assert.deepEqual(profile.enrollments, []);
  assert.deepEqual(profile.examAttempts, []);
  assert.deepEqual(profile.projects, []);
  assert.deepEqual(profile.idCards, []);
  assert.deepEqual(profile.certificates, []);
  assert.deepEqual(profile.auditTimeline, []);
  assert.equal(profile.attendanceRecords.length, 1);
  assert.equal(profile.attendanceSummary.percentage, 100);
  assert.equal(profile.feeLedger.payments.length, 1);
  assert.equal(profile.feeLedger.summary.net_paid_inr, 5000);
});

test('normalizeCourseOption defaults missing optional course arrays cleanly', () => {
  const course = normalizeCourseOption({ id: 5, title: 'Cyber Security' });
  assert.ok(course);
  assert.equal(course.title, 'Cyber Security');
  assert.equal(course.slug, '');
  assert.equal(course.estimated_duration, '');
  assert.deepEqual(course.modules, []);
  assert.deepEqual(course.notes, []);
  assert.deepEqual(course.roadmapStages, []);
  assert.equal(normalizeCourseOption({ title: 'No ID' }), null);
});
