import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from '../postgres/store';
import ExcelJS from 'exceljs';
import {
  DEFAULT_UPI_ID,
  DEFAULT_UPI_PAYEE,
  INSTITUTE_CONTACT_PHONE,
  suggestColumnMapping,
  validateAndNormalizeImportRows,
} from '../../shared/rules';
import type { StudentImportFieldKey, StudentImportRowPreview } from '../../shared/types';
import { provisionStudentCredential, setStudentPasswordByAdmin, type ActiveAdminContext } from './auth';
import { COLLECTIONS } from './collections';
import { db } from '../postgres/store';
const OperationType = { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' } as const;
function handleFirestoreError(err: unknown, op: string, p: string): never { const msg = err instanceof Error ? err.message : String(err); throw new Error(`Database ${op} failed (${p}): ${msg}`); }
import {
  buildCsvBlob,
  computeDaysRemaining,
  dataUrlToBlob,
  isExpiredDate,
  nextAdminNumericId,
  normalizeCode,
  nowIso,
  parseCsvText,
  parseNumberId,
  safeDocId,
  safeJsonParse,
  safeSlug,
  withTimestamps,
} from './helpers';
import { storeFileSafely } from './storageAdapter';
import { handleAdminSimsFirestore } from './adminSimsApi';

export interface FirestoreBlobResponse {
  blob: Blob;
  contentType: string;
  filename: string | null;
}

export async function logAdminAudit(
  actor: string,
  action: string,
  targetType: string,
  targetId: string | number,
  details: Record<string, unknown> = {}
): Promise<void> {
  const id = Date.now() * 1000 + Math.floor(Math.random() * 999);
  await setDoc(doc(db, COLLECTIONS.auditLogs, safeDocId(String(id))), {
    id,
    actor_type: 'admin',
    actor_id: actor,
    action,
    target_type: targetType,
    target_id: String(targetId),
    details_json: JSON.stringify(details),
    created_at: nowIso(),
    _server_created_at: serverTimestamp(),
  });
}

async function notifyStudentById(
  studentId: number,
  title: string,
  message: string,
  type = 'info',
  ownerUidHint = ''
): Promise<boolean> {
  if (!studentId) return false;
  let ownerUid = ownerUidHint;
  if (!ownerUid) {
    const direct = await getDoc(doc(db, COLLECTIONS.students, safeDocId(String(studentId))));
    if (direct.exists()) {
      ownerUid = String((direct.data() as { authUid?: string }).authUid || '');
    }
  }
  const id = Date.now() * 1000 + Math.floor(Math.random() * 999);
  await setDoc(doc(db, COLLECTIONS.notifications, safeDocId(String(id))), {
    id,
    recipient_type: 'student',
    student_id: studentId,
    ownerUid,
    title,
    message,
    type,
    is_read: 0,
    created_at: nowIso(),
    _server_created_at: serverTimestamp(),
  });
  return true;
}

async function bumpContentRevision(): Promise<number> {
  const ref = doc(db, COLLECTIONS.adminSettings, 'content_revision');
  const snap = await getDoc(ref);
  const current = snap.exists() ? Number((snap.data() as { value?: string }).value || 1) : 1;
  const next = current + 1;
  await setDoc(ref, { key: 'content_revision', value: String(next), updated_at: nowIso() });
  return next;
}

async function saveContentVersion(
  entityType: string,
  entityId: number,
  courseId: number,
  title: string,
  snapshot: Record<string, unknown>,
  actor: string,
  changeSummary = 'Updated'
): Promise<number> {
  const verNum = Number(snapshot.version || 1);
  const id = Date.now() * 1000 + Math.floor(Math.random() * 999);
  await setDoc(doc(db, COLLECTIONS.contentVersions, safeDocId(String(id))), {
    id,
    entity_type: entityType,
    entity_id: entityId,
    course_id: courseId,
    version_number: verNum,
    publish_status: String(snapshot.publish_status || 'published'),
    title,
    snapshot_json: JSON.stringify(snapshot),
    change_summary: changeSummary,
    created_by: actor,
    published_by: snapshot.publish_status === 'published' ? actor : null,
    published_at: snapshot.publish_status === 'published' ? nowIso() : null,
    created_at: nowIso(),
    _server_created_at: serverTimestamp(),
  });
  return id;
}

async function readCollectionDocs(collName: string, max = 500): Promise<Array<Record<string, unknown>>> {
  try {
    const snap = await getDocs(query(collection(db, collName), limit(max)));
    return snap.docs.map((d) => ({ _docId: d.id, ...(d.data() as Record<string, unknown>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collName);
  }
}

async function findDocByNumericId(collName: string, numericId: number): Promise<{ docId: string; data: Record<string, unknown> } | null> {
  const directRef = doc(db, collName, safeDocId(String(numericId)));
  const directSnap = await getDoc(directRef);
  if (directSnap.exists()) {
    return { docId: directSnap.id, data: directSnap.data() as Record<string, unknown> };
  }
  const qSnap = await getDocs(query(collection(db, collName), where('id', '==', numericId), limit(1)));
  if (qSnap.empty) return null;
  return { docId: qSnap.docs[0].id, data: qSnap.docs[0].data() as Record<string, unknown> };
}

function computeFeeSummary(
  account: Record<string, unknown> | null,
  adjustments: Array<Record<string, unknown>>,
  payments: Array<Record<string, unknown>>,
  installments: Array<Record<string, unknown>>
) {
  const basePaise = Number(account?.base_fee_paise || 0);
  const regPaise = Number(account?.registration_fee_paise || 0);
  let chargesPaise = 0;
  let discountsPaise = 0;
  for (const adj of adjustments) {
    const amt = Number(adj.amount_paise || 0);
    if (adj.adjustment_type === 'charge' || adj.adjustment_type === 'correction') chargesPaise += amt;
    else discountsPaise += amt;
  }
  const grossPaise = Math.max(0, basePaise + regPaise + chargesPaise - discountsPaise);
  const approvedPaidPaise = payments
    .filter((p) => p.status === 'approved')
    .reduce((sum, p) => sum + Number(p.amount_paise || 0), 0);
  const refundedPaise = payments
    .filter((p) => p.status === 'refunded')
    .reduce((sum, p) => sum + Number(p.amount_paise || 0), 0);
  const pendingPaise = payments
    .filter((p) => p.status === 'pending')
    .reduce((sum, p) => sum + Number(p.amount_paise || 0), 0);
  const netPaidPaise = Math.max(0, approvedPaidPaise);
  const outstandingPaise = Math.max(0, grossPaise - netPaidPaise);

  let fee_status = 'unconfigured';
  if (account) {
    if (grossPaise === 0) fee_status = 'settled';
    else if (outstandingPaise === 0) fee_status = 'paid';
    else if (pendingPaise > 0) fee_status = 'pending_verification';
    else if (netPaidPaise > 0) fee_status = 'partial';
    else fee_status = 'unpaid';
  }

  return {
    has_plan: Boolean(account),
    base_fee_inr: Math.round(basePaise / 100),
    registration_fee_inr: Math.round(regPaise / 100),
    total_fee_inr: Math.round(grossPaise / 100),
    charges_inr: Math.round(chargesPaise / 100),
    discounts_inr: Math.round(discountsPaise / 100),
    approved_paid_inr: Math.round(approvedPaidPaise / 100),
    refunded_inr: Math.round(refundedPaise / 100),
    pending_verification_inr: Math.round(pendingPaise / 100),
    net_paid_inr: Math.round(netPaidPaise / 100),
    outstanding_inr: Math.round(outstandingPaise / 100),
    installments_count: installments.length,
    due_date: account?.due_date || null,
    fee_status,
  };
}

export async function handleAdminFirestoreRequest(
  path: string,
  method: string,
  params: URLSearchParams,
  body: Record<string, unknown>,
  formData: FormData | undefined,
  adminCtx: ActiveAdminContext
): Promise<{ handled: boolean; data?: unknown; blob?: FirestoreBlobResponse }> {
  const simsRes = await handleAdminSimsFirestore(path, method, params, body, formData, adminCtx);
  if (simsRes.handled) return simsRes;

  const admin = adminCtx;
  const actor = admin.email;

  // ---- OVERVIEW ----
  if (path === '/api/admin/overview' && method === 'GET') {
    const [students, courses, payments, projects, notifications, auditLogs] = await Promise.all([
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.courses),
      readCollectionDocs(COLLECTIONS.payments),
      readCollectionDocs(COLLECTIONS.projects),
      readCollectionDocs(COLLECTIONS.notifications),
      readCollectionDocs(COLLECTIONS.auditLogs, 50),
    ]);
    const notePayments = payments.filter((p) => p.payment_category === 'note');
    const approvedNotePayments = notePayments.filter((p) => p.status === 'approved');
    const adminNotifs = notifications.filter((n) => n.recipient_type === 'admin');
    const studentMap = new Map(students.map((s) => [Number(s.id), s]));
    const courseMap = new Map(courses.map((c) => [Number(c.id), c]));

    return {
      handled: true,
      data: {
        stats: {
          totalStudents: students.length,
          activeStudents: students.filter((s) => s.status === 'active' && !isExpiredDate(String(s.valid_until || ''))).length,
          expiredStudents: students.filter((s) => isExpiredDate(String(s.valid_until || ''))).length,
          activeCourses: courses.filter((c) => c.status === 'active').length,
          pendingPayments: notePayments.filter((p) => p.status === 'pending').length,
          approvedPaymentsCount: approvedNotePayments.length,
          approvedPaymentsTotalInr: approvedNotePayments.reduce((sum, p) => sum + Number(p.amount_inr || 0), 0),
          totalProjects: projects.length,
          pendingProjects: projects.filter((p) => p.status === 'pending_review').length,
          unreadNotifications: adminNotifs.filter((n) => Number(n.is_read || 0) === 0).length,
        },
        recentActivity: [],
        recentUploads: projects
          .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
          .slice(0, 8)
          .map((p) => ({
            id: p.id,
            title: p.title,
            status: p.status,
            updated_at: p.updated_at || p.created_at,
            student_code: studentMap.get(Number(p.student_id))?.student_id || '—',
            student_name: studentMap.get(Number(p.student_id))?.full_name || 'Student',
            course_title: courseMap.get(Number(p.course_id))?.title || 'Course',
          })),
        auditLogs: auditLogs
          .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
          .slice(0, 20),
      },
    };
  }

  // ---- SETTINGS ----
  if (path === '/api/admin/settings' && method === 'GET') {
    const docs = await readCollectionDocs(COLLECTIONS.adminSettings, 50);
    const config: Record<string, string> = {
      upi_id: DEFAULT_UPI_ID,
      upi_payee_name: DEFAULT_UPI_PAYEE,
      max_upload_mb: '25',
      max_video_upload_mb: '50',
      student_id_prefix: 'BF',
    };
    for (const d of docs) {
      if (d.key && typeof d.value === 'string') config[String(d.key)] = d.value;
    }
    return { handled: true, data: { config } };
  }

  if (path === '/api/admin/settings' && method === 'PUT') {
    const batch = writeBatch(db);
    const now = nowIso();
    const pairs: Array<[string, string]> = [
      ['upi_id', String(body.upiId ?? DEFAULT_UPI_ID).trim()],
      ['upi_payee_name', String(body.upiPayeeName ?? DEFAULT_UPI_PAYEE).trim()],
      ['max_upload_mb', String(body.maxUploadMb ?? 25)],
      ['max_video_upload_mb', String(body.maxVideoUploadMb ?? 50)],
    ];
    for (const [k, v] of pairs) {
      batch.set(doc(db, COLLECTIONS.adminSettings, k), { key: k, value: v, updated_at: now });
    }
    await batch.commit();
    await logAdminAudit(actor, 'update_settings', 'settings', 'platform');
    return { handled: true, data: { ok: true } };
  }

  // ---- NOTIFICATIONS ----
  if (path === '/api/admin/notifications' && method === 'GET') {
    const all = await readCollectionDocs(COLLECTIONS.notifications, 200);
    const list = all
      .filter((n) => n.recipient_type === 'admin')
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return { handled: true, data: { notifications: list } };
  }
  if (path === '/api/admin/notifications/read-all' && method === 'POST') {
    const all = await readCollectionDocs(COLLECTIONS.notifications, 200);
    const unread = all.filter((n) => n.recipient_type === 'admin' && Number(n.is_read || 0) === 0);
    if (unread.length > 0) {
      const batch = writeBatch(db);
      for (const n of unread) {
        batch.update(doc(db, COLLECTIONS.notifications, String(n._docId)), { is_read: 1 });
      }
      await batch.commit();
    }
    return { handled: true, data: { ok: true } };
  }
  const notifReadMatch = path.match(/^\/api\/admin\/notifications\/(\d+)\/read$/);
  if (notifReadMatch && method === 'POST') {
    const found = await findDocByNumericId(COLLECTIONS.notifications, parseNumberId(notifReadMatch[1]));
    if (found) await updateDoc(doc(db, COLLECTIONS.notifications, found.docId), { is_read: 1 });
    return { handled: true, data: { ok: true } };
  }

  // ---- STUDENTS DIRECTORY ----
  if (path === '/api/admin/students' && method === 'GET') {
    const [students, enrollments, courses, lessons, progress] = await Promise.all([
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.enrollments, 1000),
      readCollectionDocs(COLLECTIONS.courses, 200),
      readCollectionDocs(COLLECTIONS.lessons, 500),
      readCollectionDocs(COLLECTIONS.lessonProgress, 1000),
    ]);
    const courseMap = new Map(courses.map((c) => [Number(c.id), c]));
    const lessonsByCourse = new Map<number, number>();
    for (const l of lessons) {
      if (Number(l.is_published ?? 1) === 1) {
        const cid = Number(l.course_id);
        lessonsByCourse.set(cid, (lessonsByCourse.get(cid) || 0) + 1);
      }
    }
    const mapped: Array<Record<string, unknown>> = students
      .map((s) => {
        const sid = Number(s.id);
        const myActiveEnr = enrollments.filter(
          (e) =>
            Number(e.student_id) === sid &&
            e.enrollment_status !== 'removed' &&
            e.enrollment_status !== 'archived'
        );
        const assignedCourseIds = Array.from(new Set(myActiveEnr.map((e) => Number(e.course_id))));
        const totalLessons = assignedCourseIds.reduce((sum, cid) => sum + (lessonsByCourse.get(cid) || 0), 0);
        const completedLessons = progress.filter(
          (p) =>
            Number(p.student_id) === sid &&
            assignedCourseIds.includes(Number(p.course_id)) &&
            Number(p.completed || 0) === 1
        ).length;
        const progressPct = totalLessons > 0 ? Math.min(100, Math.round((completedLessons / totalLessons) * 100)) : 0;
        const isExpired = isExpiredDate(String(s.valid_until || ''));
        const isArchived = Boolean(s.archived_at);
        return {
          ...s,
          course_ids: assignedCourseIds,
          assignedCourseIds,
          assignedCourses: myActiveEnr.map((e) => {
            const c = courseMap.get(Number(e.course_id));
            return {
              id: Number(e.course_id),
              course_doc_id: String(e.course_doc_id || c?._docId || e.course_id),
              title: String(c?.title || e.course_title || 'Course'),
              slug: String(c?.slug || ''),
              estimated_duration: String(c?.estimated_duration || e.course_duration || ''),
              batch_name: String(e.batch_name || ''),
              enrollment_status: String(e.enrollment_status || 'active'),
              course_start_date: String(e.course_start_date || ''),
              expected_completion_date: String(e.expected_completion_date || ''),
            };
          }),
          courses: assignedCourseIds.map((cid) => ({
            id: cid,
            title: String(courseMap.get(cid)?.title || 'Course'),
            slug: String(courseMap.get(cid)?.slug || ''),
          })),
          completedLessons,
          totalLessons,
          progressPct,
          is_expired: isExpired,
          isExpired,
          isArchived,
          daysRemaining: computeDaysRemaining(String(s.valid_until || '')),
        } as Record<string, unknown>;
      })
      .sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
    return { handled: true, data: { students: mapped } };
  }

  if ((path === '/api/admin/students' || path === '/api/admin/students/admit') && method === 'POST') {
    const fullName = String(body.fullName || body.full_name || '').trim();
    if (!fullName) throw new Error('Student full name is required.');
    const rawCode = String(body.studentId || body.student_id || '').trim();
    const generatedId = await nextAdminNumericId('students');
    const code = normalizeCode(rawCode || `BF-${new Date().getFullYear()}-${String(generatedId).padStart(3, '0')}`);
    if (!code) throw new Error('Valid Student ID is required.');

    const courseIds: number[] = Array.from(
      new Set(
        Array.isArray(body.courseIds)
          ? body.courseIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)
          : body.course_id
            ? [Number(body.course_id)]
            : []
      )
    );

    const now = nowIso();
    const validFrom = String(body.validFrom || body.valid_from || now.slice(0, 10));
    const validUntil = String(
      body.validUntil || body.valid_until || new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10)
    );
    const enrollmentDate = String(body.enrollmentDate || body.enrollment_date || now.slice(0, 10));
    const email = String(body.email || '').trim().toLowerCase();
    const batchId = body.batch_id || body.batchId ? Number(body.batch_id || body.batchId) : null;
    let batchName = String(body.batch_name || body.batchName || '').trim();
    const startDate = String(body.course_start_date || body.startDate || validFrom);
    const endDate = String(body.expected_completion_date || body.endDate || validUntil);

    // Fetch actual course records (and optional batch) from Firestore to store canonical snapshots
    const [courseDocs, batchDoc] = await Promise.all([
      courseIds.length > 0 ? readCollectionDocs(COLLECTIONS.courses, 200) : Promise.resolve([]),
      batchId && !batchName ? findDocByNumericId(COLLECTIONS.batches, batchId) : Promise.resolve(null),
    ]);
    if (!batchName && batchDoc) {
      batchName = String(batchDoc.data.batch_name || batchDoc.data.batch_code || '').trim();
    }
    const courseMap = new Map(courseDocs.map((c) => [Number(c.id), c]));

    const studentDocRef = doc(db, COLLECTIONS.students, safeDocId(String(generatedId)));
    const codeDocRef = doc(db, COLLECTIONS.studentCodes, safeDocId(code));

    try {
      await runTransaction(db, async (tx) => {
        const existingCode = await tx.get(codeDocRef);
        if (existingCode.exists()) {
          throw new Error(`Duplicate Student ID "${code}". Each student must have a unique Student ID.`);
        }
        tx.set(
          studentDocRef,
          withTimestamps({
            id: generatedId,
            student_id: code,
            admission_number: String(body.admission_number || code),
            full_name: fullName,
            email,
            phone: String(body.phone || '').trim(),
            alt_phone: String(body.alt_phone || '').trim(),
            father_name: String(body.father_name || '').trim(),
            mother_name: String(body.mother_name || '').trim(),
            date_of_birth: String(body.date_of_birth || '').trim(),
            gender: String(body.gender || '').trim(),
            address: String(body.address || '').trim(),
            city: String(body.city || '').trim(),
            state: String(body.state || '').trim(),
            pin_code: String(body.pin_code || '').trim(),
            qualification: String(body.qualification || '').trim(),
            school_college: String(body.school_college || '').trim(),
            passing_year: String(body.passing_year || '').trim(),
            previous_marks: String(body.previous_marks || '').trim(),
            emergency_contact: String(body.emergency_contact || '').trim(),
            branch_id: body.branch_id ? Number(body.branch_id) : null,
            notes: String(body.notes || '').trim(),
            status: body.status === 'inactive' ? 'inactive' : 'active',
            valid_from: validFrom,
            valid_until: validUntil,
            enrollment_date: enrollmentDate,
            must_change_password: 0,
            authUid: '',
            created_at: now,
          })
        );
        tx.set(codeDocRef, {
          studentDocId: studentDocRef.id,
          studentNumericId: generatedId,
          studentCode: code,
        });

        for (const cid of courseIds) {
          const course = courseMap.get(cid);
          const enrRef = doc(db, COLLECTIONS.enrollments, `${generatedId}_${cid}`);
          tx.set(
            enrRef,
            withTimestamps({
              id: generatedId * 1000 + cid,
              student_id: generatedId,
              student_doc_id: studentDocRef.id,
              student_code: code,
              student_email: email,
              course_id: cid,
              course_doc_id: String(course?._docId || cid),
              course_title: String(course?.title || `Course ${cid}`),
              course_name: String(course?.title || `Course ${cid}`),
              course_duration: String(course?.estimated_duration || ''),
              ownerUid: '',
              batch_id: batchId,
              batch_name: batchName,
              instructor_name: String(body.instructor_name || body.instructorName || ''),
              assigned_by: actor,
              assigned_at: now,
              enrollment_date: enrollmentDate,
              course_start_date: startDate,
              expected_completion_date: endDate,
              enrollment_status: 'active',
              completion_status: 'in_progress',
              certificate_eligible: 0,
            })
          );
        }
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('Duplicate Student ID')) throw err;
      handleFirestoreError(err, OperationType.CREATE, `${COLLECTIONS.students}/${generatedId}`);
    }

    // Optionally provision Firebase Email/Password account using a secondary app instance
    const initialPassword = String(body.temporaryPassword || body.password || '').trim();
    let authAccountCreated = false;
    let authAccountNote = '';
    if (initialPassword.length >= 6) {
      try {
        const provisioned = await provisionStudentCredential(generatedId, code, email || null, initialPassword, String(body.fullName || body.full_name || 'Student'), true);
        if (provisioned?.uid) {
          authAccountCreated = true;
          await updateDoc(studentDocRef, { authUid: provisioned.uid });
          const enrBatch = writeBatch(db);
          for (const cid of courseIds) {
            enrBatch.update(doc(db, COLLECTIONS.enrollments, `${generatedId}_${cid}`), { ownerUid: provisioned.uid });
          }
          if (courseIds.length > 0) await enrBatch.commit();
        } else {
          authAccountNote = 'An authentication account already exists for this email; it will link automatically after verification.';
        }
      } catch (err) {
        authAccountNote = err instanceof Error ? err.message : 'Unable to provision login account automatically.';
      }
    }

    await logAdminAudit(actor, 'create_student', 'student', generatedId, {
      student_id: code,
      courseIds,
      authAccountCreated,
    });
    return {
      handled: true,
      data: {
        id: generatedId,
        studentId: code,
        student_id: code,
        full_name: fullName,
        email,
        status: 'active',
        assignedCourseIds: courseIds,
        authAccountCreated,
        authAccountNote: authAccountNote || undefined,
        ok: true,
      },
    };
  }

  const studentIdMatch = path.match(/^\/api\/admin\/students\/(\d+)$/);
  if (studentIdMatch && method === 'PUT') {
    const id = parseNumberId(studentIdMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error('Student not found.');
    const patch: Record<string, unknown> = {};
    const fields = [
      'full_name', 'email', 'phone', 'alt_phone', 'father_name', 'mother_name',
      'date_of_birth', 'gender', 'address', 'city', 'state', 'pin_code',
      'qualification', 'school_college', 'passing_year', 'previous_marks',
      'emergency_contact', 'notes', 'valid_from', 'valid_until', 'admission_number', 'enrollment_date',
    ];
    for (const f of fields) {
      if (body[f] !== undefined) patch[f] = typeof body[f] === 'string' ? body[f].trim() : body[f];
    }
    if (body.fullName !== undefined) patch.full_name = String(body.fullName).trim();
    if (body.validFrom !== undefined) patch.valid_from = String(body.validFrom);
    if (body.validUntil !== undefined) patch.valid_until = String(body.validUntil);
    if (body.enrollmentDate !== undefined) patch.enrollment_date = String(body.enrollmentDate);
    if (body.email !== undefined) patch.email = String(body.email).trim().toLowerCase();
    if (body.status === 'active' || body.status === 'inactive') patch.status = body.status;
    if (body.branch_id !== undefined) patch.branch_id = body.branch_id ? Number(body.branch_id) : null;

    await updateDoc(doc(db, COLLECTIONS.students, found.docId), withTimestamps(patch, false));

    if (Array.isArray(body.courseIds)) {
      const targetCourseIds = new Set(body.courseIds.map(Number).filter((n) => Number.isFinite(n) && n > 0));
      const [existingEnr, courseDocs] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.enrollments), where('student_id', '==', id), limit(100))),
        readCollectionDocs(COLLECTIONS.courses, 200),
      ]);
      const courseMap = new Map(courseDocs.map((c) => [Number(c.id), c]));
      const ownerUid = String(found.data.authUid || '');
      const studentCode = String(found.data.student_id || '');
      const studentEmail = String(patch.email ?? found.data.email ?? '').trim().toLowerCase();
      const batchId = body.batch_id || body.batchId ? Number(body.batch_id || body.batchId) : undefined;
      const batchName = body.batch_name !== undefined || body.batchName !== undefined ? String(body.batch_name ?? body.batchName ?? '').trim() : undefined;
      const startDate = body.course_start_date !== undefined || body.startDate !== undefined ? String(body.course_start_date ?? body.startDate ?? '') : undefined;
      const endDate = body.expected_completion_date !== undefined || body.endDate !== undefined ? String(body.expected_completion_date ?? body.endDate ?? '') : undefined;
      const now = nowIso();

      const batch = writeBatch(db);
      const existingByCourse = new Map<number, { ref: typeof existingEnr.docs[0]['ref']; data: Record<string, unknown> }>();
      for (const d of existingEnr.docs) {
        const ed = d.data() as Record<string, unknown>;
        const cid = Number(ed.course_id);
        existingByCourse.set(cid, { ref: d.ref, data: ed });
        if (!targetCourseIds.has(cid)) {
          // Preserve enrollment history instead of hard-deleting records
          if (ed.enrollment_status !== 'removed') {
            batch.update(d.ref, {
              enrollment_status: 'removed',
              removed_at: now,
              removed_by: actor,
              updated_at: now,
            });
          }
        } else {
          // Reactivate or refresh existing enrollment metadata cleanly
          const course = courseMap.get(cid);
          const enrPatch: Record<string, unknown> = {
            enrollment_status: 'active',
            student_email: studentEmail,
            ownerUid: ownerUid || String(ed.ownerUid || ''),
            course_title: String(course?.title || ed.course_title || `Course ${cid}`),
            course_name: String(course?.title || ed.course_name || `Course ${cid}`),
            course_duration: String(course?.estimated_duration || ed.course_duration || ''),
            removed_at: null,
            removed_by: null,
            updated_at: now,
          };
          if (batchId !== undefined) enrPatch.batch_id = batchId;
          if (batchName !== undefined) enrPatch.batch_name = batchName;
          if (startDate !== undefined && startDate) enrPatch.course_start_date = startDate;
          if (endDate !== undefined && endDate) enrPatch.expected_completion_date = endDate;
          batch.update(d.ref, enrPatch);
        }
      }

      for (const cid of targetCourseIds) {
        if (!existingByCourse.has(cid)) {
          const course = courseMap.get(cid);
          batch.set(
            doc(db, COLLECTIONS.enrollments, `${id}_${cid}`),
            withTimestamps({
              id: id * 1000 + cid,
              student_id: id,
              student_doc_id: found.docId,
              student_code: studentCode,
              student_email: studentEmail,
              course_id: cid,
              course_doc_id: String(course?._docId || cid),
              course_title: String(course?.title || `Course ${cid}`),
              course_name: String(course?.title || `Course ${cid}`),
              course_duration: String(course?.estimated_duration || ''),
              ownerUid,
              batch_id: batchId ?? null,
              batch_name: batchName ?? '',
              assigned_by: actor,
              assigned_at: now,
              enrollment_date: String(patch.enrollment_date || found.data.enrollment_date || now.slice(0, 10)),
              course_start_date: startDate || String(patch.valid_from || found.data.valid_from || now.slice(0, 10)),
              expected_completion_date: endDate || String(patch.valid_until || found.data.valid_until || ''),
              enrollment_status: 'active',
              completion_status: 'in_progress',
              certificate_eligible: 0,
            })
          );
        }
      }
      await batch.commit();
    }

    await logAdminAudit(actor, 'update_student', 'student', id);
    return { handled: true, data: { ok: true } };
  }

  if (studentIdMatch && method === 'DELETE') {
    const id = parseNumberId(studentIdMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error('Student not found.');
    const confirmCode = (params.get('confirmStudentId') || '').trim().toUpperCase();
    if (confirmCode && confirmCode !== String(found.data.student_id || '').toUpperCase()) {
      throw new Error('Confirmation Student ID does not match.');
    }

    // Preserve historical financial records before deleting student record
    const paySnap = await getDocs(query(collection(db, COLLECTIONS.payments), where('student_id', '==', id), limit(200)));
    const batch = writeBatch(db);
    for (const p of paySnap.docs) {
      const pd = p.data() as Record<string, unknown>;
      const retId = `ret_${Date.now()}_${p.id}`;
      batch.set(doc(db, COLLECTIONS.retainedFinancialRecords, retId), {
        id: Date.now(),
        original_student_pk: id,
        student_code: String(found.data.student_id || ''),
        record_kind: pd.payment_category === 'fee' ? 'fee_payment' : 'note_payment',
        receipt_or_ref: String(pd.receipt_number || pd.utr || pd.reference_no || ''),
        amount_inr: Number(pd.amount_inr || (Number(pd.amount_paise || 0) / 100)),
        status: String(pd.status || ''),
        paid_at: String(pd.paid_at || ''),
        summary_json: JSON.stringify(pd),
        retained_reason: 'student_deleted_by_admin',
        deleted_by: actor,
        deleted_at: nowIso(),
      });
    }
    const studentCode = String(found.data.student_id || '');
    const codeKey = studentCode ? safeDocId(normalizeCode(studentCode)) : '';
    if (codeKey) {
      batch.delete(doc(db, COLLECTIONS.studentCodes, codeKey));
    }
    batch.delete(doc(db, COLLECTIONS.students, found.docId));
    await batch.commit();
    await logAdminAudit(actor, 'delete_student', 'student', id, { retainedPayments: paySnap.size });
    return {
      handled: true,
      data: {
        ok: true,
        deletedStudentId: studentCode || String(id),
        retainedFinancialRecords: paySnap.size,
        retainedFinancialCount: paySnap.size,
      },
    };
  }

  const studentPhotoMatch = path.match(/^\/api\/admin\/students\/(\d+)\/photo$/);
  if (studentPhotoMatch && method === 'POST' && formData) {
    const id = parseNumberId(studentPhotoMatch[1]);
    const file = formData.get('photo') || formData.get('file');
    if (!(file instanceof File)) throw new Error('Please choose a student photograph.');
    const stored = await storeFileSafely(file, 'student_photos');
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error('Student not found.');
    await updateDoc(doc(db, COLLECTIONS.students, found.docId), withTimestamps({ photo_data_url: stored.url, avatar_url: stored.url }, false));
    return { handled: true, data: { ok: true, photo_url: stored.url } };
  }

  const studentProfileMatch = path.match(/^\/api\/admin\/students\/(\d+)\/(profile|full-profile)$/);
  if (studentProfileMatch && method === 'GET') {
    const id = parseNumberId(studentProfileMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error('Student not found.');
    const [enrollments, courses, payments, attendance, certs, idCards, feeSnap, attempts, projects, auditSnap] =
      await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.enrollments), where('student_id', '==', id), limit(50))),
        readCollectionDocs(COLLECTIONS.courses),
        getDocs(query(collection(db, COLLECTIONS.payments), where('student_id', '==', id), limit(100))),
        getDocs(query(collection(db, COLLECTIONS.attendance), where('student_id', '==', id), limit(200))),
        getDocs(query(collection(db, COLLECTIONS.certificates), where('student_id', '==', id), limit(50))),
        getDocs(query(collection(db, COLLECTIONS.idCards), where('student_id', '==', id), limit(20))),
        getDoc(doc(db, COLLECTIONS.fees, safeDocId(String(id)))),
        getDocs(query(collection(db, COLLECTIONS.examAttempts), where('student_id', '==', id), limit(50))),
        getDocs(query(collection(db, COLLECTIONS.projects), where('student_id', '==', id), limit(50))),
        getDocs(query(collection(db, COLLECTIONS.auditLogs), where('target_id', '==', String(id)), limit(30))),
      ]);
    const courseMap = new Map(courses.map((c) => [Number(c.id), c]));
    const allEnrollments = enrollments.docs.map((d) => {
      const e = d.data() as Record<string, unknown>;
      const course = courseMap.get(Number(e.course_id));
      return {
        ...e,
        enrollment_id: e.id,
        course_doc_id: String(e.course_doc_id || course?._docId || e.course_id),
        course_title: String(course?.title || e.course_title || 'Course'),
        course_slug: String(course?.slug || ''),
        estimated_duration: String(course?.estimated_duration || e.course_duration || ''),
        enrollment_status: String(e.enrollment_status || 'active'),
      };
    });
    const activeEnrollments = allEnrollments.filter(
      (e) => e.enrollment_status !== 'removed' && e.enrollment_status !== 'archived'
    );
    const attendanceRecords = attendance.docs
      .map((d) => {
        const a = d.data() as Record<string, unknown>;
        return {
          ...a,
          course_title: String(courseMap.get(Number(a.course_id))?.title || a.course_title || 'Course'),
        };
      })
      .sort((a, b) => String((b as Record<string, unknown>).attendance_date || '').localeCompare(String((a as Record<string, unknown>).attendance_date || '')));
    const attTotal = attendanceRecords.length;
    const attPresent = attendanceRecords.filter((a) => (a as Record<string, unknown>).status === 'present').length;
    const attAbsent = attendanceRecords.filter((a) => (a as Record<string, unknown>).status === 'absent').length;
    const attLate = attendanceRecords.filter((a) => (a as Record<string, unknown>).status === 'late').length;
    const attExcused = attendanceRecords.filter((a) => (a as Record<string, unknown>).status === 'excused').length;

    const paymentRows = payments.docs.map((d) => d.data() as Record<string, unknown>);
    const feeAccountData = feeSnap.exists() ? (feeSnap.data() as Record<string, unknown>) : null;
    const feePayments = paymentRows.filter((p) => p.payment_category === 'fee' || !p.payment_category);
    const computedFee = computeFeeSummary(feeAccountData, [], feePayments, []);

    return {
      handled: true,
      data: {
        student: found.data,
        enrollments: activeEnrollments,
        enrollmentHistory: allEnrollments,
        attendanceSummary: {
          total: attTotal,
          present: attPresent,
          absent: attAbsent,
          late: attLate,
          excused: attExcused,
          percentage: attTotal > 0 ? Math.round(((attPresent + attLate) / attTotal) * 100) : null,
        },
        attendanceRecords,
        attendance: attendanceRecords,
        payments: paymentRows,
        certificates: certs.docs.map((d) => {
          const c = d.data() as Record<string, unknown>;
          return {
            ...c,
            course_title: String(c.course_title || c.course_title_snapshot || 'Course'),
            issued_at: String(c.issued_at || c.issue_date || ''),
            grade: c.grade || c.grade_remark || null,
          };
        }),
        idCards: idCards.docs.map((d) => d.data()),
        examAttempts: attempts.docs.map((d) => {
          const a = d.data() as Record<string, unknown>;
          return {
            ...a,
            course_title: String(courseMap.get(Number(a.course_id))?.title || a.course_title || 'Course'),
          };
        }),
        projects: projects.docs.map((d) => {
          const p = d.data() as Record<string, unknown>;
          return {
            ...p,
            course_title: String(courseMap.get(Number(p.course_id))?.title || p.course_title || 'Course'),
          };
        }),
        feeAccount: feeAccountData,
        feeLedger: {
          summary: {
            has_plan: computedFee.has_plan,
            total_payable_inr: computedFee.total_fee_inr,
            net_paid_inr: computedFee.net_paid_inr,
            outstanding_inr: computedFee.outstanding_inr,
            status: computedFee.fee_status,
          },
          payments: feePayments.map((p) => ({
            ...p,
            amount_inr: Number(p.amount_inr ?? (Number(p.amount_paise || 0) / 100)),
          })),
        },
        auditTimeline: auditSnap.docs
          .map((d) => d.data() as Record<string, unknown>)
          .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))),
      },
    };
  }

  const studentArchiveMatch = path.match(/^\/api\/admin\/students\/(\d+)\/(archive|restore)$/);
  if (studentArchiveMatch && method === 'POST') {
    const id = parseNumberId(studentArchiveMatch[1]);
    const action = studentArchiveMatch[2];
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error('Student not found.');
    await updateDoc(
      doc(db, COLLECTIONS.students, found.docId),
      withTimestamps(
        action === 'archive'
          ? { status: 'inactive', archived_at: nowIso(), archived_by: actor }
          : { status: 'active', archived_at: null, archived_by: null },
        false
      )
    );
    await logAdminAudit(actor, `${action}_student`, 'student', id);
    return { handled: true, data: { ok: true } };
  }

  if (path === '/api/admin/students/bulk-archive' && method === 'POST') {
    const ids = Array.isArray(body.studentIds) ? body.studentIds.map(Number) : [];
    const batch = writeBatch(db);
    for (const id of ids) {
      const f = await findDocByNumericId(COLLECTIONS.students, id);
      if (f) batch.update(doc(db, COLLECTIONS.students, f.docId), withTimestamps({ status: 'inactive', archived_at: nowIso(), archived_by: actor }, false));
    }
    await batch.commit();
    return { handled: true, data: { ok: true, count: ids.length, archivedCount: ids.length } };
  }

  if (path === '/api/admin/students/bulk-restore' && method === 'POST') {
    const ids = Array.isArray(body.studentIds) ? body.studentIds.map(Number) : [];
    const batch = writeBatch(db);
    for (const id of ids) {
      const f = await findDocByNumericId(COLLECTIONS.students, id);
      if (f) batch.update(doc(db, COLLECTIONS.students, f.docId), withTimestamps({ status: 'active', archived_at: null, archived_by: null }, false));
    }
    await batch.commit();
    return { handled: true, data: { ok: true, count: ids.length, restoredCount: ids.length } };
  }

  if (path === '/api/admin/students/bulk-delete' && method === 'POST') {
    const confirmPhrase = String(body.confirmPhrase || '').trim().toUpperCase();
    if (confirmPhrase !== 'PERMANENT DELETE') {
      throw new Error('Please type "PERMANENT DELETE" to confirm bulk deletion.');
    }
    const ids = Array.isArray(body.studentIds)
      ? Array.from(new Set(body.studentIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)))
      : [];
    let deletedCount = 0;
    let retainedFinancialRecords = 0;
    for (const id of ids) {
      const found = await findDocByNumericId(COLLECTIONS.students, id);
      if (!found) continue;
      const studentCode = String(found.data.student_id || '');
      const paySnap = await getDocs(query(collection(db, COLLECTIONS.payments), where('student_id', '==', id), limit(200)));
      const batch = writeBatch(db);
      for (const p of paySnap.docs) {
        const pd = p.data() as Record<string, unknown>;
        const retId = `ret_${Date.now()}_${id}_${p.id}`;
        batch.set(doc(db, COLLECTIONS.retainedFinancialRecords, retId), {
          id: Date.now(),
          original_student_pk: id,
          student_code: studentCode,
          record_kind: pd.payment_category === 'fee' ? 'fee_payment' : 'note_payment',
          receipt_or_ref: String(pd.receipt_number || pd.utr || pd.reference_no || ''),
          amount_inr: Number(pd.amount_inr || (Number(pd.amount_paise || 0) / 100)),
          status: String(pd.status || ''),
          paid_at: String(pd.paid_at || ''),
          summary_json: JSON.stringify(pd),
          retained_reason: 'student_bulk_deleted_by_admin',
          deleted_by: actor,
          deleted_at: nowIso(),
        });
      }
      if (studentCode) {
        batch.delete(doc(db, COLLECTIONS.studentCodes, safeDocId(normalizeCode(studentCode))));
      }
      batch.delete(doc(db, COLLECTIONS.students, found.docId));
      await batch.commit();
      deletedCount += 1;
      retainedFinancialRecords += paySnap.size;
      await logAdminAudit(actor, 'bulk_delete_student', 'student', id, { retainedPayments: paySnap.size });
    }
    return {
      handled: true,
      data: { ok: true, deletedCount, retainedFinancialRecords },
    };
  }

  const resetPwMatch = path.match(/^\/api\/admin\/students\/(\d+)\/reset-password$/);
  if (path === '/api/admin/students/reset-password' || resetPwMatch) {
    let targetEmail = String(body.email || '').trim();
    if (!targetEmail && resetPwMatch) {
      const id = parseNumberId(resetPwMatch[1]);
      const found = await findDocByNumericId(COLLECTIONS.students, id);
      targetEmail = String(found?.data?.email || '').trim();
    } else if (!targetEmail && body.studentId) {
      const found = await findDocByNumericId(COLLECTIONS.students, Number(body.studentId));
      targetEmail = String(found?.data?.email || '').trim();
    }
    const studentPk = resetPwMatch ? parseNumberId(resetPwMatch[1]) : Number(body.studentId || 0);
    const newPass = String(body.newPassword || body.temporaryPassword || body.password || '').trim();
    if (!studentPk) {
      throw new Error('Student ID is required to reset password.');
    }
    if (newPass.length < 6) {
      throw new Error('Provide a temporary password of at least 6 characters.');
    }
    await setStudentPasswordByAdmin(studentPk, newPass);
    await logAdminAudit(actor, 'reset_student_password', 'student', studentPk, { email: targetEmail || null });
    return {
      handled: true,
      data: {
        ok: true,
        message: 'Temporary password updated in PostgreSQL. Share it securely with the student.',
      },
    };
  }

  if (path === '/api/admin/students/export' && method === 'GET') {
    const students = await readCollectionDocs(COLLECTIONS.students, 1000);
    const blob = buildCsvBlob(
      ['Student ID', 'Full Name', 'Email', 'Phone', 'Status', 'Valid From', 'Valid Until'],
      students.map((s) => [s.student_id, s.full_name, s.email, s.phone, s.status, s.valid_from, s.valid_until])
    );
    return {
      handled: true,
      blob: { blob, contentType: 'text/csv;charset=utf-8', filename: `BrightFuture_Students_${nowIso().slice(0, 10)}.csv` },
    };
  }

  if (path === '/api/admin/students/import/template' && method === 'GET') {
    const blob = buildCsvBlob(
      ['student_id', 'full_name', 'email', 'phone', 'valid_from', 'valid_until'],
      [['BF-2026-101', 'Sample Student', 'student@example.com', '9876543210', nowIso().slice(0, 10), '2027-12-31']]
    );
    return {
      handled: true,
      blob: { blob, contentType: 'text/csv;charset=utf-8', filename: 'BrightFuture_Student_Import_Template.csv' },
    };
  }

  if (path === '/api/admin/students/import/preview' && method === 'POST' && formData) {
    const file = formData.get('file');
    if (!(file instanceof File)) throw new Error('Please upload a CSV or XLSX spreadsheet.');
    const lowerName = file.name.toLowerCase();
    let headers: string[] = [];
    let rawRows: Array<{ rowNumber: number; cells: Record<string, unknown> }> = [];

    if (lowerName.endsWith('.xlsx')) {
      const wb = new ExcelJS.Workbook();
      const arrayBuf = await file.arrayBuffer();
      await wb.xlsx.load(arrayBuf as unknown as Parameters<typeof wb.xlsx.load>[0]);
      const sheet = wb.worksheets[0];
      if (!sheet) throw new Error('The uploaded workbook contains no sheets.');
      const headerRow = sheet.getRow(1);
      const colHeaders: string[] = [];
      headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        colHeaders[colNumber] = String(cell.text || cell.value || `Column_${colNumber}`).trim();
      });
      headers = colHeaders.filter(Boolean);
      sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber === 1) return;
        const cells: Record<string, unknown> = {};
        let hasAny = false;
        colHeaders.forEach((h, colIdx) => {
          if (!h) return;
          const v = row.getCell(colIdx).value;
          const val = v && typeof v === 'object' && 'text' in v ? String((v as { text: unknown }).text) : v;
          if (val !== null && val !== undefined && String(val).trim() !== '') hasAny = true;
          cells[h] = val ?? '';
        });
        if (hasAny) rawRows.push({ rowNumber, cells });
      });
    } else {
      const text = await file.text();
      const parsed = parseCsvText(text);
      headers = parsed[0] ? Object.keys(parsed[0]) : [];
      rawRows = parsed.slice(0, 500).map((cells, idx) => ({ rowNumber: idx + 2, cells }));
    }

    const [courses, students] = await Promise.all([
      readCollectionDocs(COLLECTIONS.courses, 100),
      readCollectionDocs(COLLECTIONS.students, 1000),
    ]);
    const suggestedMapping = suggestColumnMapping(headers);
    const previewRows = validateAndNormalizeImportRows({
      rawRows,
      columnMapping: suggestedMapping,
      courses: courses.map((c) => ({ id: Number(c.id), slug: String(c.slug || ''), title: String(c.title || '') })),
      existingStudents: students.map((s) => ({
        id: Number(s.id),
        student_id: String(s.student_id || ''),
        email: s.email ? String(s.email) : null,
      })),
    });

    return {
      handled: true,
      data: {
        fileName: file.name,
        totalRows: previewRows.length,
        validNewCount: previewRows.filter((r) => r.rowStatus === 'valid_new').length,
        validUpdateCount: previewRows.filter((r) => r.rowStatus === 'valid_update').length,
        duplicateCount: previewRows.filter((r) => r.rowStatus === 'duplicate').length,
        invalidCount: previewRows.filter((r) => r.rowStatus === 'invalid').length,
        detectedHeaders: headers,
        suggestedMapping,
        rows: previewRows,
      },
    };
  }

  if (path === '/api/admin/students/import/remap' && method === 'POST') {
    const fileName = String(body.fileName || 'students_import.csv');
    const headers = Array.isArray(body.headers) ? body.headers.map(String) : [];
    const rawRows = Array.isArray(body.rawRows)
      ? (body.rawRows as Array<{ rowNumber?: number; cells?: Record<string, unknown> }>).map((r, idx) => ({
          rowNumber: Number(r.rowNumber || idx + 2),
          cells: r.cells && typeof r.cells === 'object' ? r.cells : {},
        }))
      : [];
    const columnMapping = (
      body.columnMapping && typeof body.columnMapping === 'object' ? body.columnMapping : {}
    ) as Record<string, StudentImportFieldKey | ''>;
    const [courses, students] = await Promise.all([
      readCollectionDocs(COLLECTIONS.courses, 100),
      readCollectionDocs(COLLECTIONS.students, 1000),
    ]);
    const previewRows = validateAndNormalizeImportRows({
      rawRows,
      columnMapping,
      courses: courses.map((c) => ({ id: Number(c.id), slug: String(c.slug || ''), title: String(c.title || '') })),
      existingStudents: students.map((s) => ({
        id: Number(s.id),
        student_id: String(s.student_id || ''),
        email: s.email ? String(s.email) : null,
      })),
    });
    return {
      handled: true,
      data: {
        fileName,
        totalRows: previewRows.length,
        validNewCount: previewRows.filter((r) => r.rowStatus === 'valid_new').length,
        validUpdateCount: previewRows.filter((r) => r.rowStatus === 'valid_update').length,
        duplicateCount: previewRows.filter((r) => r.rowStatus === 'duplicate').length,
        invalidCount: previewRows.filter((r) => r.rowStatus === 'invalid').length,
        detectedHeaders: headers,
        suggestedMapping: columnMapping,
        rows: previewRows,
      },
    };
  }

  if (path === '/api/admin/students/import/execute' && method === 'POST') {
    const mode = String(body.mode || 'skip_duplicates');
    const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const generatedCredentials: Array<{ studentId: string; fullName: string; temporaryPassword: string }> = [];

    for (const row of rows) {
      const previewRow = row as Partial<StudentImportRowPreview>;
      const norm = previewRow.normalized;
      if (previewRow.rowStatus === 'invalid') {
        skippedCount += 1;
        continue;
      }
      if (previewRow.rowStatus === 'duplicate' && mode !== 'update_existing') {
        skippedCount += 1;
        continue;
      }
      const name = String(norm?.fullName || row.full_name || row.name || '').trim();
      if (!name) {
        skippedCount += 1;
        continue;
      }
      const email = String(norm?.email || row.email || '').trim();
      const studentCode = String(norm?.studentId || row.student_id || '').trim();
      const phone = String(norm?.phone || row.phone || '').trim();
      const validFrom = String(norm?.validFrom || row.valid_from || nowIso().slice(0, 10));
      const validUntil = String(norm?.validUntil || row.valid_until || '2027-12-31');
      const courseIds = Array.isArray(norm?.assignedCourseIds) ? norm.assignedCourseIds : [];
      const temporaryPassword = norm?.password || undefined;

      if (previewRow.rowStatus === 'valid_update' && mode === 'update_existing' && previewRow.existingStudentIdDb) {
        try {
          const existing = await findDocByNumericId(COLLECTIONS.students, previewRow.existingStudentIdDb);
          if (existing) {
            await updateDoc(
              doc(db, COLLECTIONS.students, existing.docId),
              withTimestamps({ full_name: name, email, phone, valid_from: validFrom, valid_until: validUntil }, false)
            );
            updatedCount += 1;
            continue;
          }
        } catch {
          failedCount += 1;
          continue;
        }
      }

      if (previewRow.rowStatus === 'valid_update' && mode !== 'update_existing') {
        skippedCount += 1;
        continue;
      }

      try {
        const res = await handleAdminFirestoreRequest(
          '/api/admin/students',
          'POST',
          new URLSearchParams(),
          {
            student_id: studentCode,
            full_name: name,
            email,
            phone,
            valid_from: validFrom,
            valid_until: validUntil,
            courseIds,
            ...(temporaryPassword ? { temporaryPassword } : {}),
          },
          undefined,
          adminCtx
        );
        importedCount += 1;
        const created = (res.data || {}) as { studentId?: string; student_id?: string; temporaryPassword?: string };
        if (created.temporaryPassword) {
          generatedCredentials.push({
            studentId: created.studentId || created.student_id || studentCode,
            fullName: name,
            temporaryPassword: created.temporaryPassword,
          });
        }
      } catch {
        failedCount += 1;
      }
    }
    const histId = await nextAdminNumericId('importHistory');
    await setDoc(
      doc(db, COLLECTIONS.importHistory, safeDocId(String(histId))),
      withTimestamps({
        id: histId,
        file_name: String(body.fileName || 'students_import.csv'),
        import_mode: mode,
        total_rows: rows.length,
        imported_count: importedCount,
        updated_count: updatedCount,
        skipped_count: skippedCount,
        failed_count: failedCount,
        status: 'completed',
        error_summary: null,
        imported_by: actor,
      })
    );
    return {
      handled: true,
      data: {
        ok: true,
        importedCount,
        updatedCount,
        skippedCount,
        failedCount,
        generatedCredentials,
      },
    };
  }

  if (path === '/api/admin/students/import/history' && method === 'GET') {
    const history = await readCollectionDocs(COLLECTIONS.importHistory, 50);
    return { handled: true, data: { history: history.sort((a, b) => Number(b.id) - Number(a.id)) } };
  }

  if (path === '/api/admin/students/retained-financial-records' && method === 'GET') {
    const records = await readCollectionDocs(COLLECTIONS.retainedFinancialRecords, 200);
    return { handled: true, data: { records } };
  }

  // ---- COURSES, MODULES, LESSONS, ROADMAPS, NOTES ----
  const normalizeStringList = (raw: unknown): string[] => {
    if (Array.isArray(raw)) {
      return raw.map((v) => String(v || '').trim()).filter(Boolean);
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return [];
      const parsed = safeJsonParse<unknown>(trimmed, null);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v || '').trim()).filter(Boolean);
      }
      return trimmed
        .split(/\r?\n|,/)
        .map((v) => v.trim())
        .filter(Boolean);
    }
    return [];
  };

  if (path === '/api/admin/courses' && method === 'GET') {
    const [courses, modules, lessons, roadmaps, notes, assessments, exercises, briefs, resources, glossary, enrollments] = await Promise.all([
      readCollectionDocs(COLLECTIONS.courses, 100),
      readCollectionDocs(COLLECTIONS.modules, 300),
      readCollectionDocs(COLLECTIONS.lessons, 500),
      readCollectionDocs(COLLECTIONS.roadmaps, 300),
      readCollectionDocs(COLLECTIONS.notes, 300),
      readCollectionDocs(COLLECTIONS.exams, 300),
      readCollectionDocs(COLLECTIONS.assignments, 300),
      readCollectionDocs(COLLECTIONS.projectBriefs, 200),
      readCollectionDocs(COLLECTIONS.resources, 200),
      readCollectionDocs(COLLECTIONS.glossary, 300),
      readCollectionDocs(COLLECTIONS.enrollments, 1000),
    ]);

    const enrolledCountByCourse = new Map<number, number>();
    for (const enr of enrollments) {
      if (String(enr.enrollment_status || 'active').toLowerCase() === 'removed') continue;
      const cid = Number(enr.course_id);
      if (!Number.isFinite(cid)) continue;
      enrolledCountByCourse.set(cid, (enrolledCountByCourse.get(cid) || 0) + 1);
    }

    const enriched = courses
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0) || Number(a.id || 0) - Number(b.id || 0))
      .map((c) => {
        const cid = Number(c.id);
        const cMods = modules
          .filter((m) => Number(m.course_id) === cid)
          .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
          .map((m) => ({
            ...m,
            lessons: lessons
              .filter((l) => Number(l.module_id) === Number(m.id))
              .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)),
          }));
        const cRoadmaps = roadmaps
          .filter((r) => Number(r.course_id) === cid)
          .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
        const cAssessments = assessments
          .filter((a) => Number(a.course_id) === cid)
          .map((a) => {
            let parsedQuestions: unknown[] = [];
            if (Array.isArray(a.questions)) parsedQuestions = a.questions;
            else if (typeof a.questions_json === 'string') {
              const parsed = safeJsonParse<unknown>(a.questions_json, []);
              if (Array.isArray(parsed)) parsedQuestions = parsed;
            }
            return { ...a, questions: parsedQuestions };
          });
        const cBriefs = briefs.filter((b) => Number(b.course_id) === cid);
        return {
          ...c,
          prerequisites: Array.isArray(c.prerequisites)
            ? c.prerequisites
            : safeJsonParse<string[]>(c.prerequisites_json, []),
          learning_objectives: Array.isArray(c.learning_objectives)
            ? c.learning_objectives
            : safeJsonParse<string[]>(c.learning_objectives_json, []),
          tools_and_technologies: Array.isArray(c.tools_and_technologies)
            ? c.tools_and_technologies
            : safeJsonParse<string[]>(c.tools_and_technologies_json, []),
          career_outlook:
            c.career_outlook && typeof c.career_outlook === 'object'
              ? c.career_outlook
              : safeJsonParse<Record<string, unknown>>(c.career_outlook_json, {}),
          public_sections:
            c.public_sections && typeof c.public_sections === 'object'
              ? c.public_sections
              : safeJsonParse<Record<string, boolean>>(c.public_sections_json, {}),
          enrolledCount: enrolledCountByCourse.get(cid) || 0,
          modules: cMods,
          roadmap_stages: cRoadmaps,
          roadmapStages: cRoadmaps,
          notes: notes.filter((n) => Number(n.course_id) === cid),
          assessments: cAssessments,
          exercises: exercises.filter((e) => Number(e.course_id) === cid),
          project_briefs: cBriefs,
          projectBriefs: cBriefs,
          resources: resources.filter((r) => Number(r.course_id) === cid),
          glossary: glossary.filter((g) => Number(g.course_id) === cid),
        };
      });
    return { handled: true, data: { courses: enriched } };
  }

  if (path === '/api/admin/courses' && method === 'POST') {
    const title = String(body.title || '').trim();
    if (!title) throw new Error('Course title is required.');

    const existingCourses = await readCollectionDocs(COLLECTIONS.courses, 100);
    const existingSlugs = new Set(existingCourses.map((c) => String(c.slug || '').toLowerCase()));
    const baseSlug = safeSlug(String(body.slug || title)) || `course-${Date.now()}`;
    let slug = baseSlug;
    let suffix = 2;
    while (existingSlugs.has(slug.toLowerCase())) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const id = await nextAdminNumericId('courses');
    const maxSort = existingCourses.reduce((max, c) => Math.max(max, Number(c.sort_order || 0)), 0);
    const status = String(body.status || 'active');
    const publishStatus = String(
      body.publish_status || body.publishStatus || (status === 'active' ? 'published' : status === 'archived' ? 'archived' : 'draft')
    );
    const prerequisites = normalizeStringList(body.prerequisites);
    const learningObjectives = normalizeStringList(body.learning_objectives ?? body.learningObjectives);
    const toolsAndTech = normalizeStringList(body.tools_and_technologies ?? body.toolsAndTechnologies);
    const isPublicSyllabus =
      body.is_public_syllabus !== undefined
        ? Number(body.is_public_syllabus ? 1 : 0)
        : body.isPublicSyllabus !== undefined
          ? Number(body.isPublicSyllabus ? 1 : 0)
          : 1;

    const docData = withTimestamps({
      id,
      slug,
      title,
      short_description: String(body.short_description ?? body.shortDescription ?? '').trim(),
      full_description: String(body.full_description ?? body.fullDescription ?? body.short_description ?? body.shortDescription ?? '').trim(),
      intro_markdown: String(body.intro_markdown ?? body.introMarkdown ?? '').trim(),
      syllabus_summary: String(body.syllabus_summary ?? body.syllabusSummary ?? '').trim(),
      icon_key: String(body.icon_key ?? body.iconKey ?? 'code'),
      sort_order: Number(body.sort_order ?? body.sortOrder ?? (maxSort + 1)) || maxSort + 1,
      status,
      publish_status: publishStatus,
      is_public_syllabus: isPublicSyllabus,
      is_core_catalogue: 0,
      estimated_duration: String(body.estimated_duration ?? body.estimatedDuration ?? '').trim(),
      default_fee_inr: 0,
      prerequisites_json: JSON.stringify(prerequisites),
      learning_objectives_json: JSON.stringify(learningObjectives),
      tools_and_technologies_json: JSON.stringify(toolsAndTech),
      career_outlook_json: JSON.stringify(body.career_outlook ?? body.careerOutlook ?? {}),
      public_sections_json: JSON.stringify(body.public_sections ?? body.publicSections ?? {}),
      version: 1,
      updated_by: actor,
    });
    await setDoc(doc(db, COLLECTIONS.courses, safeDocId(String(id))), docData);
    await saveContentVersion('course', id, id, title, docData, actor, 'Created course');
    await bumpContentRevision();
    await logAdminAudit(actor, 'create_course', 'course', id, { title, slug });
    return {
      handled: true,
      data: {
        ok: true,
        id,
        course: {
          ...docData,
          prerequisites,
          learning_objectives: learningObjectives,
          tools_and_technologies: toolsAndTech,
          enrolledCount: 0,
          modules: [],
          roadmap_stages: [],
          roadmapStages: [],
          notes: [],
          assessments: [],
          exercises: [],
          project_briefs: [],
          projectBriefs: [],
          resources: [],
          glossary: [],
        },
      },
    };
  }

  const courseUpdateMatch = path.match(/^\/api\/admin\/courses\/(\d+)$/);
  if (courseUpdateMatch && method === 'PUT') {
    const id = parseNumberId(courseUpdateMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.courses, id);
    if (!found) throw new Error('Course not found.');
    const nextVer = Number(found.data.version || 1) + 1;

    const updates: Record<string, unknown> = {
      version: nextVer,
      updated_by: actor,
    };

    if (body.title !== undefined) {
      const nextTitle = String(body.title || '').trim();
      if (!nextTitle) throw new Error('Course title cannot be empty.');
      updates.title = nextTitle;
    }

    if (body.slug !== undefined) {
      const nextSlug = safeSlug(String(body.slug || ''));
      if (!nextSlug) throw new Error('Course slug cannot be empty.');
      if (nextSlug !== String(found.data.slug || '').toLowerCase()) {
        const allCourses = await readCollectionDocs(COLLECTIONS.courses, 100);
        const duplicate = allCourses.find(
          (c) => Number(c.id) !== id && String(c.slug || '').toLowerCase() === nextSlug
        );
        if (duplicate) {
          throw new Error(`Slug "${nextSlug}" is already used by "${String(duplicate.title || 'another course')}".`);
        }
      }
      updates.slug = nextSlug;
    }

    if (body.short_description !== undefined || body.shortDescription !== undefined) {
      updates.short_description = String(body.short_description ?? body.shortDescription ?? '').trim();
    }
    if (body.full_description !== undefined || body.fullDescription !== undefined) {
      updates.full_description = String(body.full_description ?? body.fullDescription ?? '').trim();
    }
    if (body.intro_markdown !== undefined || body.introMarkdown !== undefined) {
      updates.intro_markdown = String(body.intro_markdown ?? body.introMarkdown ?? '').trim();
    }
    if (body.syllabus_summary !== undefined || body.syllabusSummary !== undefined) {
      updates.syllabus_summary = String(body.syllabus_summary ?? body.syllabusSummary ?? '').trim();
    }
    if (body.icon_key !== undefined || body.iconKey !== undefined) {
      updates.icon_key = String(body.icon_key ?? body.iconKey ?? 'code');
    }
    if (body.sort_order !== undefined || body.sortOrder !== undefined) {
      const parsedOrder = Number(body.sort_order ?? body.sortOrder);
      if (Number.isFinite(parsedOrder)) updates.sort_order = parsedOrder;
    }
    if (body.status !== undefined) {
      const nextStatus = String(body.status);
      updates.status = nextStatus;
      if (body.publish_status === undefined && body.publishStatus === undefined) {
        updates.publish_status = nextStatus === 'active' ? 'published' : nextStatus === 'archived' ? 'archived' : 'draft';
      }
    }
    if (body.publish_status !== undefined || body.publishStatus !== undefined) {
      updates.publish_status = String(body.publish_status ?? body.publishStatus);
    }
    if (body.is_public_syllabus !== undefined || body.isPublicSyllabus !== undefined) {
      const raw = body.is_public_syllabus ?? body.isPublicSyllabus;
      updates.is_public_syllabus = Number(raw ? 1 : 0);
    }
    if (body.estimated_duration !== undefined || body.estimatedDuration !== undefined) {
      updates.estimated_duration = String(body.estimated_duration ?? body.estimatedDuration ?? '').trim();
    }
    if (body.prerequisites !== undefined || body.prerequisites_json !== undefined) {
      const list = normalizeStringList(body.prerequisites ?? body.prerequisites_json);
      updates.prerequisites_json = JSON.stringify(list);
    }
    if (
      body.learning_objectives !== undefined ||
      body.learningObjectives !== undefined ||
      body.learning_objectives_json !== undefined
    ) {
      const list = normalizeStringList(
        body.learning_objectives ?? body.learningObjectives ?? body.learning_objectives_json
      );
      updates.learning_objectives_json = JSON.stringify(list);
    }
    if (
      body.tools_and_technologies !== undefined ||
      body.toolsAndTechnologies !== undefined ||
      body.tools_and_technologies_json !== undefined
    ) {
      const list = normalizeStringList(
        body.tools_and_technologies ?? body.toolsAndTechnologies ?? body.tools_and_technologies_json
      );
      updates.tools_and_technologies_json = JSON.stringify(list);
    }
    if (body.career_outlook !== undefined || body.careerOutlook !== undefined) {
      updates.career_outlook_json = JSON.stringify(body.career_outlook ?? body.careerOutlook ?? {});
    }
    if (body.public_sections !== undefined || body.publicSections !== undefined) {
      updates.public_sections_json = JSON.stringify(body.public_sections ?? body.publicSections ?? {});
    }

    const patch = withTimestamps(updates, false);
    await updateDoc(doc(db, COLLECTIONS.courses, found.docId), patch);
    await saveContentVersion(
      'course',
      id,
      id,
      String(updates.title || found.data.title || ''),
      { ...found.data, ...patch },
      actor,
      'Updated course details'
    );
    await bumpContentRevision();
    await logAdminAudit(actor, 'update_course', 'course', id, { fields: Object.keys(updates) });
    return { handled: true, data: { ok: true } };
  }

  if (courseUpdateMatch && method === 'DELETE') {
    const id = parseNumberId(courseUpdateMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.courses, id);
    if (!found) throw new Error('Course not found.');
    const force = params.get('force') === '1';

    const enrSnap = await getDocs(
      query(collection(db, COLLECTIONS.enrollments), where('course_id', '==', id), limit(200))
    );
    const activeEnrollments = enrSnap.docs.filter(
      (d) => String((d.data() as Record<string, unknown>).enrollment_status || 'active').toLowerCase() !== 'removed'
    );

    if (activeEnrollments.length > 0 && !force) {
      throw new Error(
        `This course currently has ${activeEnrollments.length} active student enrollment(s). Archive it instead or confirm permanent removal.`
      );
    }

    await deleteDoc(doc(db, COLLECTIONS.courses, found.docId));

    // Clean up orphaned curriculum sub-docs belonging exclusively to this course
    // while preserving historical student enrollments, submissions, attempts, and certificates.
    const subColls = [
      COLLECTIONS.modules,
      COLLECTIONS.lessons,
      COLLECTIONS.roadmaps,
      COLLECTIONS.notes,
      COLLECTIONS.assignments,
      COLLECTIONS.exams,
      COLLECTIONS.projectBriefs,
      COLLECTIONS.resources,
      COLLECTIONS.glossary,
    ];
    for (const sc of subColls) {
      const snap = await getDocs(query(collection(db, sc), where('course_id', '==', id), limit(300)));
      if (!snap.empty) {
        const batch = writeBatch(db);
        for (const d of snap.docs) batch.delete(d.ref);
        await batch.commit();
      }
    }

    await bumpContentRevision();
    await logAdminAudit(actor, 'delete_course', 'course', id, {
      title: found.data.title || '',
      slug: found.data.slug || '',
      activeEnrollmentsAtDelete: activeEnrollments.length,
    });
    return { handled: true, data: { ok: true, id } };
  }

  const courseStudentsMatch = path.match(/^\/api\/admin\/courses\/(\d+)\/students$/);
  if (courseStudentsMatch && method === 'GET') {
    const courseId = parseNumberId(courseStudentsMatch[1]);
    const [enrollments, students, lessons, progress, batches, certs] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.enrollments), where('course_id', '==', courseId), limit(500))),
      readCollectionDocs(COLLECTIONS.students, 500),
      getDocs(query(collection(db, COLLECTIONS.lessons), where('course_id', '==', courseId), limit(300))),
      getDocs(query(collection(db, COLLECTIONS.lessonProgress), where('course_id', '==', courseId), limit(1000))),
      readCollectionDocs(COLLECTIONS.batches, 200),
      getDocs(query(collection(db, COLLECTIONS.certificates), where('course_id', '==', courseId), limit(500))),
    ]);
    const totalLessons = lessons.docs.filter(
      (d) => Number((d.data() as Record<string, unknown>).is_published ?? 1) === 1
    ).length;
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const bMap = new Map(batches.map((b) => [Number(b.id), b]));
    const certByStudent = new Map(
      certs.docs
        .map((d) => d.data() as Record<string, unknown>)
        .filter((c) => c.status === 'valid')
        .map((c) => [Number(c.student_id), c])
    );

    const rows = enrollments.docs
      .map((d): Record<string, unknown> & { _docId: string } => ({ _docId: d.id, ...(d.data() as Record<string, unknown>) }))
      .filter((e) => String(e.enrollment_status || 'active').toLowerCase() !== 'removed')
      .map((e) => {
        const sid = Number(e.student_id);
        const s = sMap.get(sid);
        const done = progress.docs.filter((pd) => {
          const p = pd.data() as Record<string, unknown>;
          return Number(p.student_id) === sid && Number(p.completed || 0) === 1;
        }).length;
        const batchId = e.batch_id ? Number(e.batch_id) : null;
        const batch = batchId ? bMap.get(batchId) : undefined;
        const cert = certByStudent.get(sid);
        return {
          enrollment_id: e.id ?? e._docId,
          _docId: e._docId,
          student_db_id: sid,
          student_id: String(s?.student_id || e.student_code || '—'),
          full_name: String(s?.full_name || 'Student'),
          phone: String(s?.phone || ''),
          email: String(s?.email || e.student_email || ''),
          status: String(s?.status || 'active'),
          enrollment_status: String(e.enrollment_status || 'active'),
          completion_status: String(e.completion_status || 'in_progress'),
          certificate_eligible: Number(e.certificate_eligible || 0),
          batch_id: batchId,
          batch_name: String(batch?.batch_name || e.batch_name || ''),
          instructor_name: String(e.instructor_name || ''),
          completed_lessons: done,
          progress_pct: totalLessons > 0 ? Math.min(100, Math.round((done / totalLessons) * 100)) : 0,
          certificate_code: cert ? String(cert.certificate_code || '') : null,
        };
      });

    return { handled: true, data: { totalLessons, students: rows } };
  }

  const enrollmentCompletionMatch = path.match(/^\/api\/admin\/enrollments\/([^/]+)\/completion$/);
  if (enrollmentCompletionMatch && (method === 'POST' || method === 'PUT')) {
    const rawId = decodeURIComponent(enrollmentCompletionMatch[1]);
    let foundRef = doc(db, COLLECTIONS.enrollments, safeDocId(rawId));
    let snap = await getDoc(foundRef);
    if (!snap.exists() && Number.isFinite(Number(rawId))) {
      const q = await getDocs(
        query(collection(db, COLLECTIONS.enrollments), where('id', '==', Number(rawId)), limit(1))
      );
      if (!q.empty) {
        foundRef = q.docs[0].ref;
        snap = q.docs[0];
      }
    }
    if (!snap.exists()) throw new Error('Enrollment record not found.');
    const patch: Record<string, unknown> = {
      completion_status: String(body.completionStatus ?? body.completion_status ?? 'in_progress'),
      certificate_eligible: Number((body.certificateEligible ?? body.certificate_eligible) ? 1 : 0),
      instructor_name: String(body.instructorName ?? body.instructor_name ?? '').trim(),
    };
    const nextBatchId = body.batchId ?? body.batch_id;
    if (nextBatchId) {
      const bid = Number(nextBatchId);
      const bFound = await findDocByNumericId(COLLECTIONS.batches, bid);
      patch.batch_id = bid;
      patch.batch_name = bFound ? String(bFound.data.batch_name || '') : '';
    } else if (nextBatchId === null || nextBatchId === '') {
      patch.batch_id = null;
      patch.batch_name = '';
    }
    await updateDoc(foundRef, withTimestamps(patch, false));
    await logAdminAudit(actor, 'update_enrollment_completion', 'enrollment', rawId, patch);
    return { handled: true, data: { ok: true } };
  }

  const coursePublicSettingsMatch = path.match(/^\/api\/admin\/courses\/(\d+)\/public-settings$/);
  if (coursePublicSettingsMatch && method === 'PUT') {
    const id = parseNumberId(coursePublicSettingsMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.courses, id);
    if (!found) throw new Error('Course not found.');

    const rawIsPublic = body.is_public_syllabus ?? body.isPublicSyllabus;
    const isPublic = rawIsPublic === undefined ? Number(found.data.is_public_syllabus ?? 1) : Number(rawIsPublic ? 1 : 0);
    const toolsRaw = body.tools_and_technologies ?? body.toolsAndTechnologies ?? body.tools_and_technologies_json;
    const toolsJson =
      toolsRaw === undefined
        ? String(found.data.tools_and_technologies_json || '[]')
        : JSON.stringify(normalizeStringList(toolsRaw));
    const sectionsRaw = body.public_sections ?? body.publicSections ?? body.public_sections_json;
    const sectionsJson =
      sectionsRaw === undefined
        ? String(found.data.public_sections_json || '{}')
        : typeof sectionsRaw === 'string'
          ? sectionsRaw
          : JSON.stringify(sectionsRaw || {});

    const patchData: Record<string, unknown> = {
      is_public_syllabus: isPublic,
      estimated_duration: String(body.estimated_duration ?? body.estimatedDuration ?? found.data.estimated_duration ?? '').trim(),
      tools_and_technologies_json: toolsJson,
      public_sections_json: sectionsJson,
      updated_by: actor,
    };
    if (body.status !== undefined) patchData.status = String(body.status);
    if (body.publish_status !== undefined || body.publishStatus !== undefined) {
      patchData.publish_status = String(body.publish_status ?? body.publishStatus);
    }
    if (body.scheduled_at !== undefined || body.scheduledAt !== undefined) {
      patchData.scheduled_at = body.scheduled_at ?? body.scheduledAt ?? null;
    }

    await updateDoc(doc(db, COLLECTIONS.courses, found.docId), withTimestamps(patchData, false));
    await bumpContentRevision();
    await logAdminAudit(actor, 'update_course_public_settings', 'course', id);
    return { handled: true, data: { ok: true } };
  }

  const coursePublicPreviewMatch = path.match(/^\/api\/admin\/courses\/(\d+)\/public-preview$/);
  if (coursePublicPreviewMatch && method === 'GET') {
    const id = parseNumberId(coursePublicPreviewMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.courses, id);
    if (!found) throw new Error('Course not found.');
    const [modules, lessons, roadmaps, briefs] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.modules), where('course_id', '==', id), limit(100))),
      getDocs(query(collection(db, COLLECTIONS.lessons), where('course_id', '==', id), limit(250))),
      getDocs(query(collection(db, COLLECTIONS.roadmaps), where('course_id', '==', id), limit(100))),
      getDocs(query(collection(db, COLLECTIONS.projectBriefs), where('course_id', '==', id), limit(50))),
    ]);

    const c = found.data;
    const lessonList = lessons.docs.map((d) => d.data() as Record<string, unknown>);
    const moduleList = modules.docs
      .map((d) => d.data() as Record<string, unknown>)
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
      .map((m) => ({
        ...m,
        lessons: lessonList
          .filter((l) => Number(l.module_id) === Number(m.id))
          .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)),
      }));
    const stageList = roadmaps.docs
      .map((d) => d.data() as Record<string, unknown>)
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
      .map((st) => ({
        ...st,
        topics: safeJsonParse<string[]>(st.topics_json, []),
        required_skills: safeJsonParse<string[]>(st.required_skills_json, []),
        practical_tasks: safeJsonParse<string[]>(st.practical_tasks_json, []),
        milestone_checkpoints: safeJsonParse<string[]>(st.milestone_checkpoints_json, []),
      }));

    return {
      handled: true,
      data: {
        course: {
          ...c,
          prerequisites: safeJsonParse<string[]>(c.prerequisites_json, []),
          learning_objectives: safeJsonParse<string[]>(c.learning_objectives_json, []),
          tools_and_technologies: safeJsonParse<string[]>(c.tools_and_technologies_json, []),
          career_outlook: safeJsonParse<Record<string, unknown>>(c.career_outlook_json, {}),
          public_sections: safeJsonParse<Record<string, boolean>>(c.public_sections_json, {}),
          modules: moduleList,
          roadmap: stageList,
          roadmap_stages: stageList,
          project_briefs: briefs.docs.map((d) => d.data()),
        },
      },
    };
  }

  // Generic sub-collection create helper for course resources
  const courseSubCreate = path.match(/^\/api\/admin\/courses\/(\d+)\/(modules|roadmap-stages|exercises|assessments|resources|glossary)$/);
  if (courseSubCreate && method === 'POST') {
    const courseId = parseNumberId(courseSubCreate[1]);
    const kind = courseSubCreate[2];
    const collMap: Record<string, string> = {
      modules: COLLECTIONS.modules,
      'roadmap-stages': COLLECTIONS.roadmaps,
      exercises: COLLECTIONS.assignments,
      assessments: COLLECTIONS.exams,
      resources: COLLECTIONS.resources,
      glossary: COLLECTIONS.glossary,
    };
    const coll = collMap[kind];
    const id = await nextAdminNumericId(coll);
    const payload = withTimestamps({
      ...body,
      id,
      course_id: courseId,
      is_published: Number(body.is_published ?? 1),
      publish_status: String(body.publish_status || (Number(body.is_published ?? 1) === 1 ? 'published' : 'draft')),
      version: 1,
      updated_by: actor,
    });
    await setDoc(doc(db, coll, safeDocId(String(id))), payload);
    await bumpContentRevision();
    await logAdminAudit(actor, `create_${kind}`, kind, id, { courseId });
    return { handled: true, data: { ok: true, id, item: payload } };
  }

  const modLessonsMatch = path.match(/^\/api\/admin\/modules\/(\d+)\/lessons$/);
  if (modLessonsMatch && method === 'POST') {
    const moduleId = parseNumberId(modLessonsMatch[1]);
    const mod = await findDocByNumericId(COLLECTIONS.modules, moduleId);
    if (!mod) throw new Error('Module not found.');
    const id = await nextAdminNumericId(COLLECTIONS.lessons);
    const payload = withTimestamps({
      ...body,
      id,
      module_id: moduleId,
      course_id: Number(mod.data.course_id || body.course_id || 0),
      is_published: Number(body.is_published ?? 1),
      publish_status: String(body.publish_status || 'published'),
      version: 1,
      updated_by: actor,
    });
    await setDoc(doc(db, COLLECTIONS.lessons, safeDocId(String(id))), payload);
    await bumpContentRevision();
    return { handled: true, data: { ok: true, id, lesson: payload } };
  }

  const lessonAttachMatch = path.match(/^\/api\/admin\/lessons\/(\d+)\/attachments$/);
  if (lessonAttachMatch && method === 'POST') {
    const lessonId = parseNumberId(lessonAttachMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.lessons, lessonId);
    if (!found) throw new Error('Lesson not found.');
    const existing = Array.isArray(found.data.attachments)
      ? (found.data.attachments as Array<Record<string, unknown>>)
      : [];
    let newAttachment: Record<string, unknown>;
    if (formData) {
      const file = formData.get('file') || formData.get('attachment');
      if (!(file instanceof File) || file.size <= 0) throw new Error('Select a file to attach.');
      const stored = await storeFileSafely(file, 'lesson_attachments');
      newAttachment = {
        id: Date.now() + Math.floor(Math.random() * 999),
        lesson_id: lessonId,
        file_name: stored.fileName,
        mime_type: stored.mimeType,
        file_size: stored.fileSize,
        url: stored.url,
        created_at: nowIso(),
      };
    } else {
      const url = String(body.url || '').trim();
      if (!url) throw new Error('Attachment URL or file is required.');
      newAttachment = {
        id: Date.now() + Math.floor(Math.random() * 999),
        lesson_id: lessonId,
        file_name: String(body.file_name || body.title || 'Attachment').trim(),
        mime_type: String(body.mime_type || 'text/uri-list'),
        file_size: 0,
        url,
        created_at: nowIso(),
      };
    }
    const nextAttachments = [...existing, newAttachment];
    await updateDoc(doc(db, COLLECTIONS.lessons, found.docId), withTimestamps({ attachments: nextAttachments }, false));
    await bumpContentRevision();
    return { handled: true, data: { ok: true, attachment: newAttachment, attachments: nextAttachments } };
  }

  const lessonAttachDelMatch = path.match(/^\/api\/admin\/lesson-attachments\/(\d+)$/);
  if (lessonAttachDelMatch && method === 'DELETE') {
    const attId = parseNumberId(lessonAttachDelMatch[1]);
    const allLessons = await readCollectionDocs(COLLECTIONS.lessons, 500);
    for (const l of allLessons) {
      const atts = Array.isArray(l.attachments) ? (l.attachments as Array<Record<string, unknown>>) : [];
      const filtered = atts.filter((a) => Number(a.id) !== attId);
      if (filtered.length !== atts.length) {
        await updateDoc(doc(db, COLLECTIONS.lessons, String(l._docId)), withTimestamps({ attachments: filtered }, false));
        await bumpContentRevision();
        return { handled: true, data: { ok: true } };
      }
    }
    throw new Error('Attachment not found.');
  }

  const entityCrudMatch = path.match(/^\/api\/admin\/(modules|lessons|roadmap-stages|exercises|assessments|project-briefs|resources|glossary)\/(\d+)$/);
  if (entityCrudMatch) {
    const kind = entityCrudMatch[1];
    const id = parseNumberId(entityCrudMatch[2]);
    const collMap: Record<string, string> = {
      modules: COLLECTIONS.modules,
      lessons: COLLECTIONS.lessons,
      'roadmap-stages': COLLECTIONS.roadmaps,
      exercises: COLLECTIONS.assignments,
      assessments: COLLECTIONS.exams,
      'project-briefs': COLLECTIONS.projectBriefs,
      resources: COLLECTIONS.resources,
      glossary: COLLECTIONS.glossary,
    };
    const versionTypeMap: Record<string, string> = {
      modules: 'module',
      lessons: 'lesson',
      'roadmap-stages': 'roadmap_stage',
      exercises: 'exercise',
      assessments: 'assessment',
      'project-briefs': 'project_brief',
      resources: 'resource',
      glossary: 'glossary',
    };
    const coll = collMap[kind];
    const found = await findDocByNumericId(coll, id);
    if (!found) throw new Error(`${kind} record not found.`);
    if (method === 'PUT') {
      const nextVer = Number(found.data.version || 1) + 1;
      const patch = withTimestamps({ ...body, version: nextVer, updated_by: actor }, false);
      await updateDoc(doc(db, coll, found.docId), patch);
      await saveContentVersion(
        versionTypeMap[kind] || kind,
        id,
        Number(found.data.course_id || body.course_id || 0),
        String(body.title || found.data.title || found.data.term || kind),
        { ...found.data, ...patch },
        actor,
        `Updated ${kind}`
      ).catch(() => {});
      await bumpContentRevision();
      return { handled: true, data: { ok: true } };
    }
    if (method === 'DELETE') {
      await deleteDoc(doc(db, coll, found.docId));
      await bumpContentRevision();
      await logAdminAudit(actor, `delete_${kind}`, kind, id);
      return { handled: true, data: { ok: true } };
    }
  }

  const publishResultsMatch = path.match(/^\/api\/admin\/assessments\/(\d+)\/publish-results$/);
  if (publishResultsMatch && method === 'POST') {
    const assessmentId = parseNumberId(publishResultsMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.exams, assessmentId);
    if (found) await updateDoc(doc(db, COLLECTIONS.exams, found.docId), { results_published: 1, updated_at: nowIso() });
    const attempts = await getDocs(query(collection(db, COLLECTIONS.examAttempts), where('assessment_id', '==', assessmentId), limit(500)));
    const batch = writeBatch(db);
    for (const d of attempts.docs) {
      batch.update(d.ref, { results_published: 1 });
    }
    await batch.commit();
    return { handled: true, data: { ok: true, updatedCount: attempts.size } };
  }

  // ---- NOTES ----
  if (path === '/api/admin/notes' && method === 'POST') {
    const id = await nextAdminNumericId(COLLECTIONS.notes);
    let data: Record<string, unknown> = { ...body };
    if (formData) {
      data = {
        course_id: Number(formData.get('course_id') || formData.get('courseId') || 0),
        module_id: formData.get('module_id') ? Number(formData.get('module_id')) : null,
        lesson_id: formData.get('lesson_id') ? Number(formData.get('lesson_id')) : null,
        title: String(formData.get('title') || ''),
        description: String(formData.get('description') || ''),
        scope: String(formData.get('scope') || 'course'),
        is_paid: Number(formData.get('is_paid') || 0),
        price_inr: Number(formData.get('price_inr') || 100),
        content_markdown: String(formData.get('content_markdown') || ''),
        is_published: Number(formData.get('is_published') ?? 1),
      };
      const file = formData.get('pdf');
      if (file instanceof File && file.size > 0) {
        const stored = await storeFileSafely(file, 'notes');
        data.pdf_data_url = stored.url;
        data.pdf_file_name = stored.fileName;
      }
    }
    const payload = withTimestamps({ ...data, id, version: 1, publish_status: Number(data.is_published ?? 1) === 1 ? 'published' : 'draft', updated_by: actor });
    await setDoc(doc(db, COLLECTIONS.notes, safeDocId(String(id))), payload);
    await bumpContentRevision();
    return { handled: true, data: { ok: true, id, note: payload } };
  }

  const noteUpdateMatch = path.match(/^\/api\/admin\/notes\/(\d+)$/);
  if (noteUpdateMatch && method === 'PUT') {
    const id = parseNumberId(noteUpdateMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.notes, id);
    if (!found) throw new Error('Note not found.');
    let patch: Record<string, unknown> = { ...body };
    if (formData) {
      patch = {};
      formData.forEach((v, k) => {
        if (typeof v === 'string') patch[k] = v;
      });
      if (patch.is_published !== undefined) patch.is_published = Number(patch.is_published);
      if (patch.is_paid !== undefined) patch.is_paid = Number(patch.is_paid);
      if (patch.price_inr !== undefined) patch.price_inr = Number(patch.price_inr);
      if (patch.course_id !== undefined) patch.course_id = Number(patch.course_id);
      if (patch.module_id !== undefined) patch.module_id = patch.module_id ? Number(patch.module_id) : null;
      if (patch.lesson_id !== undefined) patch.lesson_id = patch.lesson_id ? Number(patch.lesson_id) : null;
      const file = formData.get('pdf');
      if (file instanceof File && file.size > 0) {
        const stored = await storeFileSafely(file, 'notes');
        patch.pdf_data_url = stored.url;
        patch.pdf_file_name = stored.fileName;
      }
    }
    const nextPatch = withTimestamps({ ...patch, version: Number(found.data.version || 1) + 1, updated_by: actor }, false);
    await updateDoc(doc(db, COLLECTIONS.notes, found.docId), nextPatch);
    await saveContentVersion('note', id, Number(found.data.course_id || 0), String(patch.title || found.data.title || 'Note'), { ...found.data, ...nextPatch }, actor, 'Updated note').catch(() => {});
    await bumpContentRevision();
    return { handled: true, data: { ok: true } };
  }
  if (noteUpdateMatch && method === 'DELETE') {
    const id = parseNumberId(noteUpdateMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.notes, id);
    if (found) await deleteDoc(doc(db, COLLECTIONS.notes, found.docId));
    await bumpContentRevision();
    await logAdminAudit(actor, 'delete_note', 'note', id);
    return { handled: true, data: { ok: true } };
  }

  // ---- CMS HUB ----
  if (path === '/api/admin/cms/dashboard' && method === 'GET') {
    const [courses, modules, lessons, notes, roadmaps, assessments, exercises, projectBriefs, versions, auditLogs, revSnap] =
      await Promise.all([
        readCollectionDocs(COLLECTIONS.courses, 100),
        readCollectionDocs(COLLECTIONS.modules, 300),
        readCollectionDocs(COLLECTIONS.lessons, 500),
        readCollectionDocs(COLLECTIONS.notes, 300),
        readCollectionDocs(COLLECTIONS.roadmaps, 200),
        readCollectionDocs(COLLECTIONS.exams, 200),
        readCollectionDocs(COLLECTIONS.assignments, 200),
        readCollectionDocs(COLLECTIONS.projectBriefs, 200),
        readCollectionDocs(COLLECTIONS.contentVersions, 50),
        readCollectionDocs(COLLECTIONS.auditLogs, 50),
        getDoc(doc(db, COLLECTIONS.adminSettings, 'content_revision')),
      ]);

    const contentRevision = revSnap.exists()
      ? Number((revSnap.data() as { value?: string | number }).value || 1)
      : 1;
    const courseTitleMap = new Map(courses.map((c) => [Number(c.id), String(c.title || 'Course')]));

    const statusOf = (item: Record<string, unknown>): string => {
      const ps = String(item.publish_status || '').toLowerCase();
      if (ps) return ps;
      if (String(item.status || '').toLowerCase() === 'archived') return 'archived';
      return Number(item.is_published ?? 1) === 1 ? 'published' : 'draft';
    };

    const isPublishedItem = (item: Record<string, unknown>): boolean => statusOf(item) === 'published';

    const taggedItems: Array<{ entity_type: string; item: Record<string, unknown> }> = [
      ...modules.map((item) => ({ entity_type: 'module', item })),
      ...lessons.map((item) => ({ entity_type: 'lesson', item })),
      ...notes.map((item) => ({ entity_type: 'note', item })),
      ...roadmaps.map((item) => ({ entity_type: 'roadmap_stage', item })),
      ...assessments.map((item) => ({ entity_type: 'assessment', item })),
      ...exercises.map((item) => ({ entity_type: 'exercise', item })),
      ...projectBriefs.map((item) => ({ entity_type: 'project_brief', item })),
    ];

    const draftItems = taggedItems.filter(({ item }) => statusOf(item) === 'draft').length;
    const scheduledItems = taggedItems.filter(({ item }) => statusOf(item) === 'scheduled').length;
    const archivedItems =
      taggedItems.filter(({ item }) => statusOf(item) === 'archived').length +
      courses.filter((c) => String(c.status || '').toLowerCase() === 'archived').length;
    const pendingExamResults = assessments.filter((a) => Number(a.results_published ?? 1) === 0).length;

    const operationLogs = [...auditLogs]
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, 25)
      .map((l) => {
        const action = String(l.action || l.operation || 'update');
        const targetType = l.target_type ? String(l.target_type) : l.entity_type ? String(l.entity_type) : null;
        const targetIdRaw = l.target_id ?? l.entity_id ?? null;
        const targetId = targetIdRaw !== null && Number.isFinite(Number(targetIdRaw)) ? Number(targetIdRaw) : null;
        const opStatus = String(l.status || 'ok').toLowerCase();
        return {
          id: Number(l.id || Date.now()),
          operation: action,
          status: opStatus,
          entity_type: targetType,
          entity_id: targetId,
          actor_email: String(l.actor_id || l.actor_email || actor || ''),
          message: String(l.message || `${action.replace(/_/g, ' ')}${targetType ? ` · ${targetType}${targetId ? `#${targetId}` : ''}` : ''}`),
          created_at: String(l.created_at || nowIso()),
        };
      });

    const failedOperations = operationLogs.filter((l) => l.status === 'failed').length;

    const courseCompleteness = courses.map((c) => {
      const cid = Number(c.id || 0);
      const mCount = modules.filter((m) => Number(m.course_id) === cid && statusOf(m) !== 'archived').length;
      const lCount = lessons.filter((l) => Number(l.course_id) === cid && isPublishedItem(l)).length;
      const nCount = notes.filter((n) => Number(n.course_id) === cid && isPublishedItem(n)).length;
      const rCount = roadmaps.filter((r) => Number(r.course_id) === cid && statusOf(r) !== 'archived').length;
      const aCount = assessments.filter((a) => Number(a.course_id) === cid && statusOf(a) !== 'archived').length;
      const eCount = exercises.filter((e) => Number(e.course_id) === cid && statusOf(e) !== 'archived').length;
      const bCount = projectBriefs.filter((b) => Number(b.course_id) === cid && statusOf(b) !== 'archived').length;
      const filled = [mCount, lCount, nCount, rCount, aCount, eCount, bCount].filter((n) => n > 0).length;
      return {
        id: cid,
        title: String(c.title || 'Untitled Course'),
        status: String(c.status || 'active'),
        modules: mCount,
        lessons: lCount,
        notes: nCount,
        roadmapStages: rCount,
        assessments: aCount,
        exercises: eCount,
        projectBriefs: bCount,
        completenessPct: Math.round((filled / 7) * 100),
      };
    });

    const scheduledQueue = taggedItems
      .filter(({ item }) => statusOf(item) === 'scheduled')
      .map(({ entity_type, item }) => ({
        entity_type,
        id: Number(item.id || 0),
        course_id: Number(item.course_id || 0),
        title: String(item.title || `${entity_type} #${item.id || ''}`),
        scheduled_at: item.scheduled_at ? String(item.scheduled_at) : null,
        publish_status: 'scheduled',
      }))
      .sort((a, b) => String(a.scheduled_at || '').localeCompare(String(b.scheduled_at || '')));

    const recentVersions = [...versions]
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, 25)
      .map((v) => ({
        ...v,
        id: Number(v.id || 0),
        entity_id: Number(v.entity_id || 0),
        course_id: Number(v.course_id || 0),
        version_number: Number(v.version_number || 1),
        title: String(v.title || 'Untitled'),
        change_summary: String(v.change_summary || 'Updated'),
        created_by: String(v.created_by || 'Admin'),
        course_title: courseTitleMap.get(Number(v.course_id || 0)) || null,
      }));

    return {
      handled: true,
      data: {
        contentRevision,
        counts: {
          totalCourses: courses.length,
          activeCourses: courses.filter((c) => String(c.status || '').toLowerCase() === 'active').length,
          totalModules: modules.length,
          totalLessons: lessons.length,
          publishedLessons: lessons.filter(isPublishedItem).length,
          draftItems,
          scheduledItems,
          archivedItems,
          pendingExamResults,
          failedOperations,
        },
        courseCompleteness,
        recentVersions,
        scheduledQueue,
        operationLogs,
      },
    };
  }

  if (path === '/api/admin/cms/lifecycle' && method === 'POST') {
    const entityType = String(body.entityType || body.entity_type || '');
    const entityId = Number(body.entityId || body.entity_id || 0);
    const rawAction = String(body.action || '').toLowerCase();
    const actionToStatus: Record<string, string> = {
      publish: 'published',
      unpublish: 'draft',
      draft: 'draft',
      schedule: 'scheduled',
      archive: 'archived',
      restore: 'draft',
    };
    const status = actionToStatus[rawAction] || String(body.status || body.publish_status || 'published');
    const collMap: Record<string, string> = {
      course: COLLECTIONS.courses,
      module: COLLECTIONS.modules,
      lesson: COLLECTIONS.lessons,
      note: COLLECTIONS.notes,
      roadmap_stage: COLLECTIONS.roadmaps,
      assessment: COLLECTIONS.exams,
      exercise: COLLECTIONS.assignments,
      project_brief: COLLECTIONS.projectBriefs,
      resource: COLLECTIONS.resources,
    };
    const coll = collMap[entityType];
    if (!coll || !entityId) throw new Error('Invalid lifecycle request.');
    const found = await findDocByNumericId(coll, entityId);
    if (!found) throw new Error('Item not found.');
    const nextVer = Number(found.data.version || 1) + 1;
    const patch = withTimestamps(
      {
        publish_status: status,
        is_published: status === 'published' ? 1 : 0,
        ...(entityType === 'course'
          ? { status: status === 'published' ? 'active' : status === 'archived' ? 'archived' : 'draft' }
          : {}),
        published_at: status === 'published' ? nowIso() : found.data.published_at || null,
        published_by: status === 'published' ? actor : found.data.published_by || null,
        scheduled_at: status === 'scheduled' ? String(body.scheduledAt || '') : null,
        archived_at: status === 'archived' ? nowIso() : null,
        version: nextVer,
        updated_by: actor,
      },
      false
    );
    await updateDoc(doc(db, coll, found.docId), patch);
    await saveContentVersion(
      entityType,
      entityId,
      Number(found.data.course_id || entityId),
      String(found.data.title || entityType),
      { ...found.data, ...patch },
      actor,
      `Lifecycle: ${rawAction || status}`
    ).catch(() => {});
    await bumpContentRevision();
    return { handled: true, data: { ok: true, status } };
  }

  if (path === '/api/admin/cms/reorder' && method === 'POST') {
    const entityType = String(body.entityType || '');
    const orderedIds: number[] = Array.isArray(body.orderedIds) ? body.orderedIds.map(Number) : [];
    const coll =
      entityType === 'course'
        ? COLLECTIONS.courses
        : entityType === 'module'
          ? COLLECTIONS.modules
          : entityType === 'lesson'
            ? COLLECTIONS.lessons
            : COLLECTIONS.roadmaps;
    const batch = writeBatch(db);
    for (let i = 0; i < orderedIds.length; i += 1) {
      const f = await findDocByNumericId(coll, orderedIds[i]);
      if (f) batch.update(doc(db, coll, f.docId), { sort_order: i + 1, updated_at: nowIso() });
    }
    await batch.commit();
    await bumpContentRevision();
    return { handled: true, data: { ok: true } };
  }

  const verMatch = path.match(/^\/api\/admin\/cms\/versions\/([^/]+)\/(\d+)$/);
  if (verMatch && method === 'GET') {
    const entityType = verMatch[1];
    const entityId = parseNumberId(verMatch[2]);
    const all = await getDocs(
      query(
        collection(db, COLLECTIONS.contentVersions),
        where('entity_type', '==', entityType),
        where('entity_id', '==', entityId),
        limit(50)
      )
    );
    const versions = all.docs
      .map((d) => d.data() as Record<string, unknown>)
      .sort((a, b) => Number(b.version_number || 0) - Number(a.version_number || 0) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return { handled: true, data: { versions } };
  }

  const rollbackMatch = path.match(/^\/api\/admin\/cms\/versions\/(\d+)\/rollback$/);
  if (rollbackMatch && method === 'POST') {
    const verId = parseNumberId(rollbackMatch[1]);
    const foundVer = await findDocByNumericId(COLLECTIONS.contentVersions, verId);
    if (!foundVer) throw new Error('Version snapshot not found.');
    const v = foundVer.data;
    const entityType = String(v.entity_type || '');
    const entityId = Number(v.entity_id || 0);
    const collMap: Record<string, string> = {
      course: COLLECTIONS.courses,
      module: COLLECTIONS.modules,
      lesson: COLLECTIONS.lessons,
      note: COLLECTIONS.notes,
      roadmap_stage: COLLECTIONS.roadmaps,
      assessment: COLLECTIONS.exams,
      exercise: COLLECTIONS.assignments,
      project_brief: COLLECTIONS.projectBriefs,
      resource: COLLECTIONS.resources,
      glossary: COLLECTIONS.glossary,
    };
    const coll = collMap[entityType];
    if (!coll || !entityId) throw new Error('Cannot rollback this entity type.');
    const target = await findDocByNumericId(coll, entityId);
    if (!target) throw new Error('Target item no longer exists.');
    const snapshot = safeJsonParse<Record<string, unknown>>(v.snapshot_json, {});
    const { _docId: _ignore, _server_created_at: _sc, _server_updated_at: _su, ...restored } = snapshot;
    const nextVer = Number(target.data.version || 1) + 1;
    const patch = withTimestamps({ ...restored, id: entityId, version: nextVer, updated_by: actor }, false);
    await updateDoc(doc(db, coll, target.docId), patch);
    await saveContentVersion(entityType, entityId, Number(v.course_id || entityId), String(v.title || ''), { ...target.data, ...patch }, actor, `Rolled back to v${v.version_number || 1}`).catch(() => {});
    await bumpContentRevision();
    await logAdminAudit(actor, 'rollback_version', entityType, entityId, { versionId: verId });
    return { handled: true, data: { ok: true } };
  }

  if (path === '/api/admin/announcements' && method === 'GET') {
    const announcements = await readCollectionDocs(COLLECTIONS.announcements, 100);
    return { handled: true, data: { announcements: announcements.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))) } };
  }
  if (path === '/api/admin/announcements' && method === 'POST') {
    const id = await nextAdminNumericId(COLLECTIONS.announcements);
    const title = String(body.title || '').trim();
    const message = String(body.message || '').trim();
    const audienceType = String(body.audience_type || 'all');
    const courseId = body.course_id ? Number(body.course_id) : null;
    const payload = withTimestamps({
      id,
      title,
      message,
      badge_label: String(body.badge_label || 'ANNOUNCEMENT'),
      audience_type: audienceType,
      course_id: courseId,
      status: String(body.status || 'published'),
      created_by: actor,
      published_by: actor,
      published_at: nowIso(),
    });
    await setDoc(doc(db, COLLECTIONS.announcements, safeDocId(String(id))), payload);

    // Deliver notification docs to targeted active students
    let deliveredCount = 0;
    if (payload.status === 'published') {
      const students = await readCollectionDocs(COLLECTIONS.students, 300);
      let targetStudents = students.filter((s) => s.status === 'active');
      if (audienceType === 'course' && courseId) {
        const enrs = await getDocs(query(collection(db, COLLECTIONS.enrollments), where('course_id', '==', courseId), limit(500)));
        const enrolledIds = new Set(
          enrs.docs
            .map((d) => d.data() as Record<string, unknown>)
            .filter((e) => String(e.enrollment_status || 'active').toLowerCase() !== 'removed')
            .map((e) => Number(e.student_id))
        );
        targetStudents = targetStudents.filter((s) => enrolledIds.has(Number(s.id)));
      }
      const batch = writeBatch(db);
      for (const s of targetStudents.slice(0, 200)) {
        const nid = Date.now() * 1000 + Math.floor(Math.random() * 999) + deliveredCount;
        batch.set(doc(db, COLLECTIONS.notifications, safeDocId(String(nid))), {
          id: nid,
          recipient_type: 'student',
          student_id: Number(s.id),
          ownerUid: String(s.authUid || ''),
          title,
          message,
          type: 'announcement',
          is_read: 0,
          created_at: nowIso(),
          _server_created_at: serverTimestamp(),
        });
        deliveredCount += 1;
      }
      if (deliveredCount > 0) await batch.commit();
    }

    await bumpContentRevision();
    return { handled: true, data: { ok: true, id, announcement: payload, deliveredCount } };
  }
  const annDelMatch = path.match(/^\/api\/admin\/announcements\/(\d+)$/);
  if (annDelMatch && method === 'DELETE') {
    const found = await findDocByNumericId(COLLECTIONS.announcements, parseNumberId(annDelMatch[1]));
    if (found) await deleteDoc(doc(db, COLLECTIONS.announcements, found.docId));
    return { handled: true, data: { ok: true } };
  }

  // ---- GRADING ----
  if (path === '/api/admin/grading' && method === 'GET') {
    const [submissions, attempts, progress, students, courses, assessments, exercises, lessons] = await Promise.all([
      readCollectionDocs(COLLECTIONS.submissions, 200),
      readCollectionDocs(COLLECTIONS.examAttempts, 200),
      readCollectionDocs(COLLECTIONS.lessonProgress, 300),
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.courses),
      readCollectionDocs(COLLECTIONS.exams),
      readCollectionDocs(COLLECTIONS.assignments),
      readCollectionDocs(COLLECTIONS.lessons, 500),
    ]);
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const cMap = new Map(courses.map((c) => [Number(c.id), c]));
    const aMap = new Map(assessments.map((a) => [Number(a.id), a]));
    const eMap = new Map(exercises.map((e) => [Number(e.id), e]));
    const lMap = new Map(lessons.map((l) => [Number(l.id), l]));

    const mappedAttempts = attempts
      .map((a) => {
        const assessment = aMap.get(Number(a.assessment_id));
        const rawQuestions = Array.isArray(assessment?.questions)
          ? assessment?.questions
          : safeJsonParse<unknown[]>(assessment?.questions_json, []);
        const rawAnswers =
          a.answers && typeof a.answers === 'object'
            ? (a.answers as Record<string, unknown>)
            : safeJsonParse<Record<string, unknown>>(a.answers_json, {});
        return {
          ...a,
          id: Number(a.id || 0),
          student_name: String(sMap.get(Number(a.student_id))?.full_name || 'Student'),
          student_code: String(sMap.get(Number(a.student_id))?.student_id || '—'),
          course_title: String(cMap.get(Number(a.course_id))?.title || 'Course'),
          assessment_title: String(assessment?.title || 'Assessment'),
          questions: Array.isArray(rawQuestions) ? rawQuestions : [],
          answers: rawAnswers && typeof rawAnswers === 'object' ? rawAnswers : {},
          objective_score: a.objective_score !== undefined && a.objective_score !== null ? Number(a.objective_score) : null,
          final_score: a.final_score !== undefined && a.final_score !== null ? Number(a.final_score) : null,
          subjective_status: String(a.subjective_status || 'pending_grading'),
          mentor_feedback: a.mentor_feedback ? String(a.mentor_feedback) : '',
        };
      })
      .sort((a, b) => String((b as Record<string, unknown>).created_at || '').localeCompare(String((a as Record<string, unknown>).created_at || '')));

    const mappedExercises = submissions
      .map((s) => {
        const ex = eMap.get(Number(s.exercise_id));
        return {
          ...s,
          id: Number(s.id || 0),
          student_id: Number(s.student_id || 0),
          student_name: String(sMap.get(Number(s.student_id))?.full_name || 'Student'),
          student_code: String(sMap.get(Number(s.student_id))?.student_id || '—'),
          course_title: String(cMap.get(Number(s.course_id))?.title || 'Course'),
          exercise_title: String(ex?.title || 'Exercise'),
          difficulty: String(ex?.difficulty || 'Standard'),
          submission_text: String(s.submission_text || ''),
          submission_code: String(s.submission_code || ''),
          status: s.status === 'reviewed' ? 'reviewed' : 'submitted',
          score: s.score !== undefined && s.score !== null ? Number(s.score) : null,
          mentor_feedback: s.mentor_feedback ? String(s.mentor_feedback) : null,
          updated_at: String(s.updated_at || s.created_at || ''),
        };
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

    const mappedLessonAssignments = progress
      .filter((p) => String(p.assignment_submission || '').trim().length > 0)
      .map((p) => {
        const lesson = lMap.get(Number(p.lesson_id));
        return {
          ...p,
          id: Number(p.id || 0),
          student_code: String(sMap.get(Number(p.student_id))?.student_id || '—'),
          student_name: String(sMap.get(Number(p.student_id))?.full_name || 'Student'),
          course_title: String(cMap.get(Number(p.course_id))?.title || 'Course'),
          lesson_title: String(lesson?.title || 'Lesson Assignment'),
          assignment_submission: String(p.assignment_submission || ''),
          assignment_score:
            p.assignment_score !== undefined && p.assignment_score !== null ? Number(p.assignment_score) : null,
          mentor_feedback: p.mentor_feedback ? String(p.mentor_feedback) : null,
          updated_at: String(p.updated_at || p.created_at || ''),
        };
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

    return {
      handled: true,
      data: {
        attempts: mappedAttempts,
        exercises: mappedExercises,
        lessonAssignments: mappedLessonAssignments,
      },
    };
  }

  const gradeMatch = path.match(/^\/api\/admin\/grading\/(attempt|assessment|exercise|lesson-assignment)\/(\d+)$/);
  if (gradeMatch && method === 'POST') {
    const kind = gradeMatch[1];
    const id = parseNumberId(gradeMatch[2]);
    const isAttempt = kind === 'attempt' || kind === 'assessment';
    const isLessonAssignment = kind === 'lesson-assignment';
    const coll = isAttempt
      ? COLLECTIONS.examAttempts
      : isLessonAssignment
        ? COLLECTIONS.lessonProgress
        : COLLECTIONS.submissions;
    const found = await findDocByNumericId(coll, id);
    if (!found) throw new Error('Submission not found.');
    const score = Number(isAttempt ? (body.finalScore ?? body.score ?? 0) : (body.score ?? body.finalScore ?? 0));
    const feedback = String(body.mentorFeedback ?? body.feedback ?? '').trim();
    const patch = isAttempt
      ? { subjective_status: 'graded', final_score: score, mentor_feedback: feedback, graded_by: actor, graded_at: nowIso() }
      : isLessonAssignment
        ? { assignment_score: score, mentor_feedback: feedback, reviewed_by: actor, reviewed_at: nowIso() }
        : { status: 'reviewed', score, mentor_feedback: feedback, reviewed_by: actor, reviewed_at: nowIso() };
    await updateDoc(doc(db, coll, found.docId), withTimestamps(patch, false));
    await notifyStudentById(
      Number(found.data.student_id),
      isAttempt ? 'Assessment Graded' : isLessonAssignment ? 'Assignment Graded' : 'Exercise Reviewed',
      `Your ${isLessonAssignment ? 'lesson assignment' : kind} submission was graded (${score}%). ${feedback}`.trim(),
      'grade',
      String(found.data.ownerUid || '')
    ).catch(() => {});
    return { handled: true, data: { ok: true } };
  }

  // ---- NOTES PAYMENTS ----
  if (path === '/api/admin/payments' && method === 'GET') {
    const [payments, students, courses, notes] = await Promise.all([
      readCollectionDocs(COLLECTIONS.payments, 500),
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.courses),
      readCollectionDocs(COLLECTIONS.notes),
    ]);
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const cMap = new Map(courses.map((c) => [Number(c.id), c]));
    const nMap = new Map(notes.map((n) => [Number(n.id), n]));
    return {
      handled: true,
      data: {
        payments: payments
          .filter((p) => p.payment_category === 'note')
          .map((p) => ({
            ...p,
            has_screenshot: Boolean(p.screenshot_data_url),
            student_name: sMap.get(Number(p.student_id))?.full_name || 'Student',
            student_code: sMap.get(Number(p.student_id))?.student_id || '—',
            course_title: cMap.get(Number(p.course_id))?.title || 'Course',
            note_title: p.note_id ? nMap.get(Number(p.note_id))?.title || 'Note' : 'Full Course Notes Bundle',
          })),
      },
    };
  }

  const notePayScreenshotMatch = path.match(/^\/api\/admin\/payments\/(\d+)\/screenshot$/);
  if (notePayScreenshotMatch && method === 'GET') {
    const pid = parseNumberId(notePayScreenshotMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.payments, pid);
    if (!found) throw new Error('Payment not found.');
    const rawUrl = String(found.data.screenshot_data_url || '');
    if (!rawUrl) throw new Error('No payment screenshot was uploaded.');
    if (rawUrl.startsWith('data:')) {
      const { blob, mimeType } = dataUrlToBlob(rawUrl, 'image/jpeg');
      return { handled: true, blob: { blob, contentType: mimeType, filename: `payment_${pid}.jpg` } };
    }
    const res = await fetch(rawUrl);
    if (!res.ok) throw new Error('Unable to fetch external payment screenshot.');
    const blob = await res.blob();
    return { handled: true, blob: { blob, contentType: blob.type || 'image/jpeg', filename: `payment_${pid}.jpg` } };
  }

  const notePayReviewMatch = path.match(/^\/api\/admin\/payments\/(\d+)\/review$/);
  if (notePayReviewMatch && method === 'POST') {
    const pid = parseNumberId(notePayReviewMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.payments, pid);
    if (!found) throw new Error('Payment not found.');
    const status = String(body.decision || body.status || 'approved');
    if (status !== 'approved' && status !== 'rejected') {
      throw new Error('Payment decision must be approved or rejected.');
    }
    const adminRemark = String(body.remark ?? body.admin_remark ?? '').trim();
    const batch = writeBatch(db);
    batch.update(
      doc(db, COLLECTIONS.payments, found.docId),
      withTimestamps({ status, admin_remark: adminRemark, reviewed_by: actor, reviewed_at: nowIso() }, false)
    );
    if (status === 'approved') {
      const entId = `ent_${found.data.student_id}_${found.data.course_id}_${found.data.note_id || 'bundle'}`;
      batch.set(
        doc(db, COLLECTIONS.noteEntitlements, entId),
        withTimestamps({
          id: pid,
          student_id: Number(found.data.student_id),
          course_id: Number(found.data.course_id),
          note_id: found.data.note_id ? Number(found.data.note_id) : null,
          ownerUid: String(found.data.ownerUid || ''),
          entitlement_type: String(found.data.purchase_type || 'course_bundle'),
          payment_id: pid,
          granted_by: actor,
        })
      );
    }
    await batch.commit();
    await notifyStudentById(
      Number(found.data.student_id),
      status === 'approved' ? 'Notes Payment Approved' : 'Notes Payment Update',
      status === 'approved'
        ? 'Your study notes purchase has been approved and unlocked.'
        : `Your payment status was updated to ${status}. ${String(body.admin_remark || '')}`.trim(),
      'payment',
      String(found.data.ownerUid || '')
    ).catch(() => {});
    return { handled: true, data: { ok: true } };
  }

  // ---- PROJECTS REVIEW ----
  if (path === '/api/admin/projects' && method === 'GET') {
    const [projects, students, courses] = await Promise.all([
      readCollectionDocs(COLLECTIONS.projects),
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.courses),
    ]);
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const cMap = new Map(courses.map((c) => [Number(c.id), c]));
    return {
      handled: true,
      data: {
        projects: projects.map((p) => ({
          ...p,
          student_name: sMap.get(Number(p.student_id))?.full_name || 'Student',
          student_display_name: sMap.get(Number(p.student_id))?.full_name || 'Student',
          student_code: sMap.get(Number(p.student_id))?.student_id || '—',
          course_title: cMap.get(Number(p.course_id))?.title || 'Course',
          files: Array.isArray(p.files) ? p.files : [],
        })),
      },
    };
  }

  const projFileMatch = path.match(/^\/api\/admin\/projects\/(\d+)\/files\/([^/]+)$/);
  if (projFileMatch && method === 'GET') {
    const pid = parseNumberId(projFileMatch[1]);
    const fid = decodeURIComponent(projFileMatch[2]);
    const found = await findDocByNumericId(COLLECTIONS.projects, pid);
    if (!found) throw new Error('Project not found.');
    const files = Array.isArray(found.data.files) ? (found.data.files as Array<Record<string, unknown>>) : [];
    const file = files.find((f) => String(f.id) === fid);
    if (!file || !file.url) throw new Error('Project file not found.');
    const rawUrl = String(file.url);
    const filename = String(file.file_name || file.original_name || file.filename || `project_file_${fid}`);
    if (rawUrl.startsWith('data:')) {
      const { blob, mimeType } = dataUrlToBlob(rawUrl, String(file.mime_type || 'application/octet-stream'));
      return { handled: true, blob: { blob, contentType: mimeType, filename } };
    }
    const res = await fetch(rawUrl);
    if (!res.ok) throw new Error('Unable to load external project file.');
    const blob = await res.blob();
    return { handled: true, blob: { blob, contentType: blob.type || String(file.mime_type || 'application/octet-stream'), filename } };
  }

  const projReviewMatch = path.match(/^\/api\/admin\/projects\/(\d+)\/review$/);
  if (projReviewMatch && method === 'POST') {
    const pid = parseNumberId(projReviewMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.projects, pid);
    if (!found) throw new Error('Project not found.');
    const status = String(body.status || 'approved');
    const privateFeedback = String(body.privateFeedback ?? body.private_feedback ?? '').trim();
    const publicFeedback = String(body.publicFeedback ?? body.public_feedback ?? '').trim();
    const feedback = publicFeedback || privateFeedback;
    const ratingVal = body.rating ? Number(body.rating) : null;
    const wantPublic = Boolean(body.isPublic ?? body.is_public);
    const hasConsent = Number(found.data.public_consent ?? 0) === 1;
    const isPublicNext = status === 'approved' && wantPublic && hasConsent ? 1 : 0;
    const reviewedAt = nowIso();
    await updateDoc(
      doc(db, COLLECTIONS.projects, found.docId),
      withTimestamps(
        {
          status,
          admin_feedback: feedback,
          rating: ratingVal,
          is_public: isPublicNext,
          latest_review: {
            decision: status,
            private_feedback: privateFeedback,
            public_feedback: publicFeedback,
            rating: ratingVal,
            reviewed_by: actor,
            reviewed_at: reviewedAt,
          },
          reviewed_by: actor,
          reviewed_at: reviewedAt,
        },
        false
      )
    );
    await notifyStudentById(
      Number(found.data.student_id),
      'Project Review Updated',
      `Your project "${String(found.data.title || 'Project')}" is now ${status}. ${feedback}`.trim(),
      'project',
      String(found.data.ownerUid || '')
    ).catch(() => {});
    return { handled: true, data: { ok: true } };
  }

  const projShowcaseMatch = path.match(/^\/api\/admin\/projects\/(\d+)\/showcase$/);
  if (projShowcaseMatch && method === 'PATCH') {
    const pid = parseNumberId(projShowcaseMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.projects, pid);
    if (!found) throw new Error('Project not found.');
    const nextPublic = Boolean(body.isPublic ?? body.is_public);
    await updateDoc(
      doc(db, COLLECTIONS.projects, found.docId),
      withTimestamps({ is_public: nextPublic ? 1 : 0 }, false)
    );
    return { handled: true, data: { ok: true } };
  }

  // ---- AI DRAFTS ----
  if (path === '/api/admin/ai-drafts' && method === 'GET') {
    const drafts = await readCollectionDocs(COLLECTIONS.aiDrafts, 100);
    return { handled: true, data: { drafts: drafts.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))) } };
  }
  const aiDraftIdMatch = path.match(/^\/api\/admin\/ai-drafts\/(\d+)$/);
  if (aiDraftIdMatch) {
    const did = parseNumberId(aiDraftIdMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.aiDrafts, did);
    if (method === 'PUT') {
      if (!found) throw new Error('Draft not found.');
      await updateDoc(
        doc(db, COLLECTIONS.aiDrafts, found.docId),
        withTimestamps(
          {
            title: String(body.title ?? found.data.title ?? '').trim(),
            payload_json: JSON.stringify(body.payload ?? body.payload_json ?? {}),
            updated_by: actor,
          },
          false
        )
      );
      return { handled: true, data: { ok: true } };
    }
    if (method === 'DELETE') {
      if (found) await deleteDoc(doc(db, COLLECTIONS.aiDrafts, found.docId));
      return { handled: true, data: { ok: true } };
    }
  }
  const aiDraftPublishMatch = path.match(/^\/api\/admin\/ai-drafts\/(\d+)\/publish$/);
  if (aiDraftPublishMatch && method === 'POST') {
    const did = parseNumberId(aiDraftPublishMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.aiDrafts, did);
    if (!found) throw new Error('Draft not found.');
    const payload = safeJsonParse<Record<string, unknown>>(found.data.payload_json, {});
    const courseId = Number(found.data.course_id || 0);
    const kind = String(found.data.kind || 'notebook');
    const isPub = body.publishVisible === false ? 0 : 1;
    if (kind === 'notebook') {
      const nid = await nextAdminNumericId(COLLECTIONS.notes);
      await setDoc(
        doc(db, COLLECTIONS.notes, safeDocId(String(nid))),
        withTimestamps({
          id: nid,
          course_id: courseId,
          title: String(found.data.title || 'Draft Notebook'),
          description: String(payload.description || ''),
          scope: 'course',
          content_markdown: String(payload.content_markdown || ''),
          notebook_json: typeof payload.notebook_json === 'string' ? payload.notebook_json : JSON.stringify(payload),
          is_paid: 0,
          is_published: isPub,
          publish_status: isPub ? 'published' : 'draft',
          version: 1,
          updated_by: actor,
        })
      );
    } else if (kind === 'assessment') {
      const aid = await nextAdminNumericId(COLLECTIONS.exams);
      await setDoc(
        doc(db, COLLECTIONS.exams, safeDocId(String(aid))),
        withTimestamps({
          id: aid,
          course_id: courseId,
          title: String(found.data.title || 'Draft Assessment'),
          questions_json: JSON.stringify(Array.isArray(payload.questions) ? payload.questions : []),
          is_published: isPub,
          publish_status: isPub ? 'published' : 'draft',
          version: 1,
          updated_by: actor,
        })
      );
    }
    await updateDoc(
      doc(db, COLLECTIONS.aiDrafts, found.docId),
      withTimestamps({ status: 'published', published_at: nowIso(), published_by: actor }, false)
    );
    await bumpContentRevision();
    return { handled: true, data: { ok: true } };
  }

  return { handled: false };
}
