import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from '../postgres/store';
import { queryPg } from '../postgres/client';
import { hashPassword } from '../security';
import type { ActiveAdminContext } from './auth';
import { COLLECTIONS } from './collections';
import { db } from '../postgres/store';
import {
  buildCsvBlob,
  escapeHtml,
  makePrintableHtmlBlob,
  nextAdminNumericId,
  nowIso,
  parseNumberId,
  randomToken,
  safeDocId,
  safeJsonParse,
  safeSlug,
  withTimestamps,
} from './helpers';
import { storeFileSafely } from './storageAdapter';
import type { FirestoreBlobResponse } from './adminApi';

async function readAll(coll: string, max = 500): Promise<Array<Record<string, unknown>>> {
  const snap = await getDocs(query(collection(db, coll), limit(max)));
  return snap.docs.map((d) => ({ _docId: d.id, ...(d.data() as Record<string, unknown>) }));
}

async function findById(coll: string, id: number): Promise<{ docId: string; data: Record<string, unknown> } | null> {
  const direct = await getDoc(doc(db, coll, safeDocId(String(id))));
  if (direct.exists()) return { docId: direct.id, data: direct.data() as Record<string, unknown> };
  const q = await getDocs(query(collection(db, coll), where('id', '==', id), limit(1)));
  if (q.empty) return null;
  return { docId: q.docs[0].id, data: q.docs[0].data() as Record<string, unknown> };
}

export async function handleAdminSimsFirestore(
  path: string,
  method: string,
  params: URLSearchParams,
  body: Record<string, unknown>,
  formData: FormData | undefined,
  adminCtx: ActiveAdminContext
): Promise<{ handled: boolean; data?: unknown; blob?: FirestoreBlobResponse }> {
  const isSimsPath =
    path.startsWith('/api/admin/site-config') ||
    path.startsWith('/api/admin/additional-courses') ||
    path.startsWith('/api/admin/branches') ||
    path.startsWith('/api/admin/batches') ||
    path.startsWith('/api/admin/attendance') ||
    path.startsWith('/api/admin/id-cards') ||
    path.startsWith('/api/admin/certificates') ||
    path.startsWith('/api/admin/admissions') ||
    path.startsWith('/api/admin/franchise-inquiries') ||
    path.startsWith('/api/admin/gallery') ||
    path.startsWith('/api/admin/staff') ||
    path.startsWith('/api/admin/reports');

  if (!isSimsPath) return { handled: false };

  const admin = adminCtx;
  const actor = admin.email;

  // ---- SITE CONFIG ----
  if (path === '/api/admin/site-config' && method === 'GET') {
    const snap = await getDoc(doc(db, COLLECTIONS.adminSettings, 'site_config'));
    const site = snap.exists() ? safeJsonParse<Record<string, unknown>>((snap.data() as { value?: string }).value, {}) : {};
    return { handled: true, data: { site } };
  }
  if (path === '/api/admin/site-config' && method === 'PUT') {
    const savedSite = (body.site || body) as Record<string, unknown>;
    await setDoc(doc(db, COLLECTIONS.adminSettings, 'site_config'), {
      key: 'site_config',
      value: JSON.stringify(savedSite),
      updated_at: nowIso(),
    });
    return { handled: true, data: { ok: true, site: savedSite } };
  }

  // ---- ADDITIONAL COURSES ----
  if (path === '/api/admin/additional-courses' && method === 'GET') {
    const list = await readAll(COLLECTIONS.additionalCourses, 100);
    return { handled: true, data: { additionalCourses: list.sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)) } };
  }
  if (path === '/api/admin/additional-courses' && method === 'POST') {
    const id = await nextAdminNumericId(COLLECTIONS.additionalCourses);
    const title = String(body.title || '').trim();
    if (!title) throw new Error('Title is required.');
    await setDoc(
      doc(db, COLLECTIONS.additionalCourses, safeDocId(String(id))),
      withTimestamps({
        ...body,
        id,
        slug: safeSlug(String(body.slug || title)),
        title,
        is_published: Number(body.is_published ?? 1),
        sort_order: Number(body.sort_order || id),
      })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const addlMatch = path.match(/^\/api\/admin\/additional-courses\/(\d+)$/);
  if (addlMatch) {
    const found = await findById(COLLECTIONS.additionalCourses, parseNumberId(addlMatch[1]));
    if (!found) throw new Error('Additional course not found.');
    if (method === 'PUT') {
      await updateDoc(doc(db, COLLECTIONS.additionalCourses, found.docId), withTimestamps(body, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === 'DELETE') {
      await deleteDoc(doc(db, COLLECTIONS.additionalCourses, found.docId));
      return { handled: true, data: { ok: true } };
    }
  }

  // ---- BRANCHES ----
  if (path === '/api/admin/branches' && method === 'GET') {
    return { handled: true, data: { branches: await readAll(COLLECTIONS.branches, 100) } };
  }
  if (path === '/api/admin/branches' && method === 'POST') {
    const id = await nextAdminNumericId(COLLECTIONS.branches);
    await setDoc(
      doc(db, COLLECTIONS.branches, safeDocId(String(id))),
      withTimestamps({
        ...body,
        id,
        branch_code: String(body.branch_code || `BR-${id}`).toUpperCase(),
        is_public: Number(body.is_public ?? 1),
        status: String(body.status || 'active'),
      })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const brMatch = path.match(/^\/api\/admin\/branches\/(\d+)$/);
  if (brMatch) {
    const found = await findById(COLLECTIONS.branches, parseNumberId(brMatch[1]));
    if (!found) throw new Error('Branch not found.');
    if (method === 'PUT') {
      await updateDoc(doc(db, COLLECTIONS.branches, found.docId), withTimestamps(body, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === 'DELETE') {
      await deleteDoc(doc(db, COLLECTIONS.branches, found.docId));
      return { handled: true, data: { ok: true } };
    }
  }

  // ---- BATCHES ----
  if (path === '/api/admin/batches' && method === 'GET') {
    const [batches, courses, batchStudents] = await Promise.all([
      readAll(COLLECTIONS.batches, 200),
      readAll(COLLECTIONS.courses, 100),
      readAll(COLLECTIONS.batchStudents, 500),
    ]);
    const cMap = new Map(courses.map((c) => [Number(c.id), c]));
    return {
      handled: true,
      data: {
        batches: batches.map((b) => ({
          ...b,
          course_title: cMap.get(Number(b.course_id))?.title || 'Course',
          student_count: batchStudents.filter((bs) => Number(bs.batch_id) === Number(b.id)).length,
        })),
      },
    };
  }
  if (path === '/api/admin/batches' && method === 'POST') {
    const id = await nextAdminNumericId(COLLECTIONS.batches);
    await setDoc(
      doc(db, COLLECTIONS.batches, safeDocId(String(id))),
      withTimestamps({
        ...body,
        id,
        course_id: Number(body.course_id || 0),
        batch_code: String(body.batch_code || `BAT-${id}`).toUpperCase(),
        status: String(body.status || 'active'),
      })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const batchAssignMatch = path.match(/^\/api\/admin\/batches\/(\d+)\/students$/);
  if (batchAssignMatch && method === 'POST') {
    const batchId = parseNumberId(batchAssignMatch[1]);
    const foundBatch = await findById(COLLECTIONS.batches, batchId);
    if (!foundBatch) throw new Error('Batch not found.');
    const studentIds: number[] = Array.isArray(body.studentIds) ? body.studentIds.map(Number) : [];
    const batch = writeBatch(db);
    for (const sid of studentIds) {
      const s = await findById(COLLECTIONS.students, sid);
      batch.set(
        doc(db, COLLECTIONS.batchStudents, `${batchId}_${sid}`),
        withTimestamps({
          id: batchId * 10000 + sid,
          batch_id: batchId,
          student_id: sid,
          course_id: Number(foundBatch.data.course_id || 0),
          ownerUid: String(s?.data.authUid || ''),
          assigned_at: nowIso(),
        })
      );
    }
    await batch.commit();
    return { handled: true, data: { ok: true, count: studentIds.length } };
  }
  const batchExportMatch = path.match(/^\/api\/admin\/batches\/(\d+)\/export$/);
  if (batchExportMatch && method === 'GET') {
    const batchId = parseNumberId(batchExportMatch[1]);
    const [bs, students] = await Promise.all([readAll(COLLECTIONS.batchStudents, 500), readAll(COLLECTIONS.students, 500)]);
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const assigned = bs.filter((x) => Number(x.batch_id) === batchId).map((x) => sMap.get(Number(x.student_id))).filter(Boolean) as Array<Record<string, unknown>>;
    const blob = buildCsvBlob(
      ['Student ID', 'Full Name', 'Email', 'Phone'],
      assigned.map((s) => [s.student_id, s.full_name, s.email, s.phone])
    );
    return { handled: true, blob: { blob, contentType: 'text/csv;charset=utf-8', filename: `Batch_${batchId}_Students.csv` } };
  }
  const batchMatch = path.match(/^\/api\/admin\/batches\/(\d+)$/);
  if (batchMatch && method === 'PUT') {
    const found = await findById(COLLECTIONS.batches, parseNumberId(batchMatch[1]));
    if (!found) throw new Error('Batch not found.');
    await updateDoc(doc(db, COLLECTIONS.batches, found.docId), withTimestamps(body, false));
    return { handled: true, data: { ok: true } };
  }

  // ---- ATTENDANCE ----
  if (path === '/api/admin/attendance' && method === 'GET') {
    const courseId = Number(params.get('courseId') || 0);
    const batchId = Number(params.get('batchId') || 0);
    const date = params.get('date') || '';
    const monthPrefix = date ? date.slice(0, 7) : '';
    const [all, students, enrollments, batchStudents] = await Promise.all([
      readAll(COLLECTIONS.attendance, 1000),
      readAll(COLLECTIONS.students, 500),
      readAll(COLLECTIONS.enrollments, 1000),
      batchId ? readAll(COLLECTIONS.batchStudents, 500) : Promise.resolve([]),
    ]);
    const filtered = all.filter(
      (a) => (!courseId || Number(a.course_id) === courseId) && (!date || a.attendance_date === date)
    );
    const activeEnrollments = enrollments.filter(
      (e) =>
        String(e.enrollment_status || 'active').toLowerCase() !== 'removed' &&
        (!courseId || Number(e.course_id) === courseId)
    );
    const enrolledIds = new Set(activeEnrollments.map((e) => Number(e.student_id)));
    if (batchId) {
      const inBatch = new Set(
        batchStudents.filter((bs) => Number(bs.batch_id) === batchId).map((bs) => Number(bs.student_id))
      );
      for (const sid of Array.from(enrolledIds)) {
        if (!inBatch.has(sid)) enrolledIds.delete(sid);
      }
    }
    const sMap = new Map(filtered.map((a) => [Number(a.student_id), a]));
    const roster = students
      .filter((s) => enrolledIds.has(Number(s.id)) && s.status !== 'archived')
      .map((s) => {
        const sid = Number(s.id);
        const monthRows = all.filter(
          (a) =>
            Number(a.student_id) === sid &&
            (!courseId || Number(a.course_id) === courseId) &&
            (!monthPrefix || String(a.attendance_date || '').startsWith(monthPrefix))
        );
        const monthlyPresent = monthRows.filter((a) => a.status === 'present' || a.status === 'late').length;
        return {
          student_id: sid,
          student_code: String(s.student_id || ''),
          full_name: String(s.full_name || ''),
          status: sMap.get(sid)?.status || 'present',
          remarks: String(sMap.get(sid)?.remarks || ''),
          monthly_present_days: monthlyPresent,
          monthly_total_days: monthRows.length,
        };
      });
    return { handled: true, data: { records: roster, roster, rawRecords: filtered } };
  }
  if (path === '/api/admin/attendance/mark' && method === 'POST') {
    const courseId = Number(body.course_id || body.courseId || 0);
    const date = String(body.attendance_date || body.date || nowIso().slice(0, 10));
    const entries = Array.isArray(body.records) ? (body.records as Array<Record<string, unknown>>) : [];
    const batch = writeBatch(db);
    let saved = 0;
    for (const r of entries) {
      const sid = Number(r.student_id || r.studentId || 0);
      if (!sid) continue;
      const s = await findById(COLLECTIONS.students, sid);
      batch.set(
        doc(db, COLLECTIONS.attendance, `${courseId}_${sid}_${safeDocId(date)}`),
        withTimestamps({
          course_id: courseId,
          student_id: sid,
          ownerUid: String(s?.data.authUid || ''),
          attendance_date: date,
          status: String(r.status || 'present'),
          remarks: String(r.remarks || ''),
          marked_by: actor,
        })
      );
      saved += 1;
    }
    await batch.commit();
    return { handled: true, data: { ok: true, saved, count: saved } };
  }
  if (path === '/api/admin/attendance/export' && method === 'GET') {
    const all = await readAll(COLLECTIONS.attendance, 1000);
    const blob = buildCsvBlob(
      ['Date', 'Course ID', 'Student ID', 'Status', 'Remarks'],
      all.map((a) => [a.attendance_date, a.course_id, a.student_id, a.status, a.remarks])
    );
    return { handled: true, blob: { blob, contentType: 'text/csv;charset=utf-8', filename: `BrightFuture_Attendance.csv` } };
  }

  // ---- ID CARDS ----
  if (path === '/api/admin/id-cards' && method === 'GET') {
    const cards = await readAll(COLLECTIONS.idCards, 500);
    return {
      handled: true,
      data: {
        cards: cards
          .map((c): Record<string, unknown> => ({
            ...c,
            student_name: String(c.student_name_snapshot || c.student_name || ''),
            student_code: String(c.student_code_snapshot || c.student_code || ''),
          }))
          .sort((a, b) => Number(b.id || 0) - Number(a.id || 0)),
      },
    };
  }
  if ((path === '/api/admin/id-cards' || path === '/api/admin/id-cards/bulk-generate') && method === 'POST') {
    const isBulk = path.endsWith('/bulk-generate');
    const onlyMissing = Boolean(body.onlyMissing ?? true);
    const [allStudents, existingCards] = await Promise.all([
      readAll(COLLECTIONS.students, 1000),
      isBulk && onlyMissing ? readAll(COLLECTIONS.idCards, 1000) : Promise.resolve([]),
    ]);
    const validStudentCardSet = new Set(
      existingCards.filter((c) => c.status === 'valid').map((c) => Number(c.student_id))
    );
    const ids: number[] = isBulk
      ? Array.isArray(body.studentIds) && body.studentIds.length > 0
        ? body.studentIds.map(Number)
        : allStudents.filter((s) => s.status === 'active').map((s) => Number(s.id))
      : [Number(body.student_id || body.studentId || 0)].filter((n) => n > 0);

    const created: Array<Record<string, unknown>> = [];
    let skipped = 0;
    for (const sid of ids) {
      if (isBulk && onlyMissing && validStudentCardSet.has(sid)) {
        skipped += 1;
        continue;
      }
      const s = await findById(COLLECTIONS.students, sid);
      if (!s) {
        skipped += 1;
        continue;
      }
      const id = await nextAdminNumericId(COLLECTIONS.idCards);
      const token = randomToken('BFID');
      const cardNumber = `BF-ID-${String(id).padStart(4, '0')}`;
      const cardData = withTimestamps({
        id,
        student_id: sid,
        ownerUid: String(s.data.authUid || ''),
        student_name_snapshot: String(s.data.full_name || ''),
        student_code_snapshot: String(s.data.student_id || ''),
        photo_data_url: s.data.photo_data_url || null,
        card_number: cardNumber,
        verification_token: token,
        template_key: String(body.template_key || body.templateKey || 'royal_gold'),
        orientation: String(body.orientation || 'horizontal'),
        issue_date: nowIso().slice(0, 10),
        valid_until: String(body.valid_until || body.validUntil || s.data.valid_until || '2027-12-31'),
        primary_course_title: String(body.primary_course_title || body.primaryCourseTitle || ''),
        batch_name: String(body.batch_name || body.batchName || ''),
        emergency_contact: String(body.emergency_contact || body.emergencyContact || ''),
        is_reissue: Boolean(body.is_reissue || body.isReissue),
        status: 'valid',
        generated_by: actor,
      });
      await setDoc(doc(db, COLLECTIONS.idCards, safeDocId(token)), cardData);
      created.push(cardData);
    }
    return {
      handled: true,
      data: {
        ok: true,
        id: created[0] ? Number(created[0].id) : null,
        cardNumber: created[0] ? String(created[0].card_number) : '',
        card: created[0] || null,
        count: created.length,
        generated: created.length,
        skipped,
      },
    };
  }
  const idCardPdfMatch = path.match(/^\/api\/admin\/id-cards\/(\d+)\/pdf$/);
  if (idCardPdfMatch && method === 'GET') {
    const found = await findById(COLLECTIONS.idCards, parseNumberId(idCardPdfMatch[1]));
    if (!found) throw new Error('ID Card not found.');
    const c = found.data;
    const blob = makePrintableHtmlBlob(
      'Student Identity Card',
      `<div class="card"><strong>${escapeHtml(c.student_name_snapshot)}</strong><br/>Student ID: ${escapeHtml(c.student_code_snapshot)}<br/>Card No: ${escapeHtml(c.card_number)}<br/>Course: ${escapeHtml(c.primary_course_title || '—')}<br/>Valid Until: ${escapeHtml(c.valid_until)}<br/>Verification Token: ${escapeHtml(c.verification_token)}</div>`
    );
    return { handled: true, blob: { blob, contentType: 'text/html;charset=utf-8', filename: `IDCard_${safeDocId(String(c.card_number || 'card'))}.html` } };
  }
  const idCardRevokeMatch = path.match(/^\/api\/admin\/id-cards\/(\d+)\/revoke$/);
  if (idCardRevokeMatch && method === 'POST') {
    const found = await findById(COLLECTIONS.idCards, parseNumberId(idCardRevokeMatch[1]));
    if (!found) throw new Error('ID Card not found.');
    await updateDoc(doc(db, COLLECTIONS.idCards, found.docId), withTimestamps({ status: 'revoked', revoked_reason: String(body.reason || ''), revoked_by: actor, revoked_at: nowIso() }, false));
    return { handled: true, data: { ok: true } };
  }
  const idCardMatch = path.match(/^\/api\/admin\/id-cards\/(\d+)$/);
  if (idCardMatch && method === 'PUT') {
    const found = await findById(COLLECTIONS.idCards, parseNumberId(idCardMatch[1]));
    if (!found) throw new Error('ID Card not found.');
    const patch: Record<string, unknown> = {};
    if (body.templateKey !== undefined || body.template_key !== undefined) patch.template_key = String(body.templateKey ?? body.template_key);
    if (body.orientation !== undefined) patch.orientation = String(body.orientation);
    if (body.primaryCourseTitle !== undefined || body.primary_course_title !== undefined) {
      patch.primary_course_title = String(body.primaryCourseTitle ?? body.primary_course_title);
    }
    if (body.batchName !== undefined || body.batch_name !== undefined) patch.batch_name = String(body.batchName ?? body.batch_name);
    if (body.validUntil !== undefined || body.valid_until !== undefined) patch.valid_until = String(body.validUntil ?? body.valid_until);
    if (body.emergencyContact !== undefined || body.emergency_contact !== undefined) {
      patch.emergency_contact = String(body.emergencyContact ?? body.emergency_contact);
    }
    if (body.status !== undefined) patch.status = String(body.status);
    await updateDoc(doc(db, COLLECTIONS.idCards, found.docId), withTimestamps(patch, false));
    return { handled: true, data: { ok: true } };
  }

  // ---- CERTIFICATES ----
  if (path === '/api/admin/certificates' && method === 'GET') {
    const certs = await readAll(COLLECTIONS.certificates, 500);
    return { handled: true, data: { certificates: certs.sort((a, b) => Number(b.id || 0) - Number(a.id || 0)) } };
  }
  if (path === '/api/admin/certificates' && method === 'POST') {
    const sid = Number(body.student_id || body.studentId || 0);
    const cid = Number(body.course_id || body.courseId || 0);
    const [s, c] = await Promise.all([findById(COLLECTIONS.students, sid), findById(COLLECTIONS.courses, cid)]);
    if (!s || !c) throw new Error('Valid student and course are required.');
    const id = await nextAdminNumericId(COLLECTIONS.certificates);
    const code = String(
      body.certificate_code || body.certificateCode || `BF-CERT-${new Date().getFullYear()}-${String(id).padStart(4, '0')}`
    ).toUpperCase();
    const certData = withTimestamps({
      id,
      certificate_code: code,
      verification_token: randomToken('BFC'),
      student_id: sid,
      course_id: cid,
      ownerUid: String(s.data.authUid || ''),
      student_name_snapshot: String(s.data.full_name || ''),
      student_code_snapshot: String(s.data.student_id || ''),
      course_title_snapshot: String(c.data.title || ''),
      issue_date: String(body.issue_date || body.issueDate || nowIso().slice(0, 10)),
      grade_remark: String(body.grade_remark || body.gradeRemark || 'Completed'),
      status: 'valid',
      issued_by: actor,
    });
    await setDoc(doc(db, COLLECTIONS.certificates, safeDocId(code)), certData);
    return { handled: true, data: { ok: true, certificateCode: code, certificate: certData } };
  }
  const certRevokeMatch = path.match(/^\/api\/admin\/certificates\/(\d+)\/revoke$/);
  if (certRevokeMatch && method === 'POST') {
    const found = await findById(COLLECTIONS.certificates, parseNumberId(certRevokeMatch[1]));
    if (!found) throw new Error('Certificate not found.');
    await updateDoc(doc(db, COLLECTIONS.certificates, found.docId), withTimestamps({ status: 'revoked', revoked_reason: String(body.reason || ''), revoked_by: actor, revoked_at: nowIso() }, false));
    return { handled: true, data: { ok: true } };
  }
  const certPdfMatch = path.match(/^\/api\/admin\/certificates\/([^/]+)\/pdf$/);
  if (certPdfMatch && method === 'GET') {
    const code = safeDocId(decodeURIComponent(certPdfMatch[1]).toUpperCase());
    const snap = await getDoc(doc(db, COLLECTIONS.certificates, code));
    if (!snap.exists()) throw new Error('Certificate not found.');
    const c = snap.data() as Record<string, unknown>;
    const blob = makePrintableHtmlBlob(
      'Certificate of Completion',
      `<div class="card"><h2>${escapeHtml(c.student_name_snapshot)}</h2><p>Student ID: ${escapeHtml(c.student_code_snapshot)}</p><p>Has successfully completed <strong>${escapeHtml(c.course_title_snapshot)}</strong></p><p>Grade / Remark: ${escapeHtml(c.grade_remark)} · Issue Date: ${escapeHtml(c.issue_date)}</p><p>Certificate Code: <strong>${escapeHtml(c.certificate_code)}</strong></p></div>`
    );
    return { handled: true, blob: { blob, contentType: 'text/html;charset=utf-8', filename: `Certificate_${code}.html` } };
  }

  // ---- ADMISSION & FRANCHISE ENQUIRIES ----
  if (path === '/api/admin/admissions' && method === 'GET') {
    const enquiries = await readAll(COLLECTIONS.admissionEnquiries, 300);
    return { handled: true, data: { enquiries: enquiries.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))) } };
  }
  if (path === '/api/admin/admissions/export' && method === 'GET') {
    const enquiries = await readAll(COLLECTIONS.admissionEnquiries, 500);
    const blob = buildCsvBlob(
      ['Name', 'Mobile', 'Email', 'Course', 'Status', 'Created'],
      enquiries.map((e) => [e.student_name, e.mobile, e.email, e.interested_course, e.status, e.created_at])
    );
    return { handled: true, blob: { blob, contentType: 'text/csv;charset=utf-8', filename: 'BrightFuture_Admissions.csv' } };
  }
  const admMatch = path.match(/^\/api\/admin\/admissions\/(\d+)$/);
  if (admMatch && method === 'PUT') {
    const found = await findById(COLLECTIONS.admissionEnquiries, parseNumberId(admMatch[1]));
    if (!found) throw new Error('Enquiry not found.');
    await updateDoc(doc(db, COLLECTIONS.admissionEnquiries, found.docId), withTimestamps(body, false));
    return { handled: true, data: { ok: true } };
  }

  if (path === '/api/admin/franchise-inquiries' && method === 'GET') {
    const list = await readAll(COLLECTIONS.franchiseInquiries, 200);
    return { handled: true, data: { inquiries: list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))) } };
  }
  const frnMatch = path.match(/^\/api\/admin\/franchise-inquiries\/(\d+)$/);
  if (frnMatch && method === 'PUT') {
    const found = await findById(COLLECTIONS.franchiseInquiries, parseNumberId(frnMatch[1]));
    if (!found) throw new Error('Franchise inquiry not found.');
    await updateDoc(doc(db, COLLECTIONS.franchiseInquiries, found.docId), withTimestamps(body, false));
    return { handled: true, data: { ok: true } };
  }

  // ---- GALLERY ----
  if (path === '/api/admin/gallery' && method === 'GET') {
    const list = (await readAll(COLLECTIONS.gallery, 100)).sort(
      (a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)
    );
    return { handled: true, data: { gallery: list, items: list } };
  }
  if (path === '/api/admin/gallery' && method === 'POST') {
    const id = await nextAdminNumericId(COLLECTIONS.gallery);
    let itemData: Record<string, unknown> = { ...body };
    if (formData) {
      itemData = {
        title: String(formData.get('title') || 'Institute Photo'),
        category: String(formData.get('category') || 'Institute'),
        caption: String(formData.get('caption') || ''),
        is_published: Number(formData.get('is_published') ?? 1),
      };
      const file = formData.get('image') || formData.get('file');
      if (file instanceof File && file.size > 0) {
        const stored = await storeFileSafely(file, 'gallery');
        itemData.image_url = stored.url;
        itemData.mime_type = stored.mimeType;
      }
    }
    await setDoc(doc(db, COLLECTIONS.gallery, safeDocId(String(id))), withTimestamps({ ...itemData, id, sort_order: id }));
    return { handled: true, data: { ok: true, id } };
  }
  const galMatch = path.match(/^\/api\/admin\/gallery\/(\d+)$/);
  if (galMatch) {
    const found = await findById(COLLECTIONS.gallery, parseNumberId(galMatch[1]));
    if (method === 'PATCH' || method === 'PUT') {
      if (!found) throw new Error('Gallery item not found.');
      const patch: Record<string, unknown> = {};
      if (body.isPublished !== undefined || body.is_published !== undefined) {
        patch.is_published = Number((body.isPublished ?? body.is_published) ? 1 : 0);
      }
      if (body.title !== undefined) patch.title = String(body.title).trim();
      if (body.category !== undefined) patch.category = String(body.category).trim();
      if (body.caption !== undefined) patch.caption = String(body.caption).trim();
      await updateDoc(doc(db, COLLECTIONS.gallery, found.docId), withTimestamps(patch, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === 'DELETE') {
      if (found) await deleteDoc(doc(db, COLLECTIONS.gallery, found.docId));
      return { handled: true, data: { ok: true } };
    }
  }

  // ---- STAFF / ADMINS ----
  if (path === '/api/admin/staff' && method === 'GET') {
    const res = await queryPg<{
      id: string | number;
      identifier: string;
      email: string | null;
      display_name: string | null;
      admin_role: string | null;
      status: string;
      created_at: string;
    }>(
      `SELECT id, identifier, email, display_name, admin_role, status, created_at
       FROM auth_credentials WHERE role = 'admin' ORDER BY id ASC`
    );
    const staff = res.rows.map((r) => ({
      id: Number(r.id),
      email: r.email || r.identifier,
      name: r.display_name || 'Staff Admin',
      role: r.admin_role || 'admin',
      status: r.status || 'active',
      created_at: r.created_at,
    }));
    return { handled: true, data: { staff } };
  }
  if (path === '/api/admin/staff' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || 'Staff Admin').trim() || 'Staff Admin';
    const role = String(body.role || 'admin').trim() || 'admin';
    const password = String(body.password || '');
    if (!email || !email.includes('@')) throw new Error('Enter a valid staff email address.');
    if (password.length < 8) throw new Error('Staff password must be at least 8 characters.');
    const hash = hashPassword(password);
    const inserted = await queryPg<{ id: string | number }>(
      `INSERT INTO auth_credentials (role, identifier, email, password_hash, display_name, admin_role, status, must_change_password)
       VALUES ('admin', $1, $1, $2, $3, $4, 'active', FALSE)
       ON CONFLICT (role, identifier)
       DO UPDATE SET display_name = EXCLUDED.display_name, admin_role = EXCLUDED.admin_role, password_hash = EXCLUDED.password_hash, status = 'active', updated_at = NOW()
       RETURNING id`,
      [email, hash, name, role]
    );
    const id = Number(inserted.rows[0]?.id || Date.now());
    await setDoc(
      doc(db, COLLECTIONS.admins, safeDocId(email.replace(/[^a-zA-Z0-9]/g, '_'))),
      withTimestamps({ id, email, name, role, status: 'active' })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const staffPatchMatch = path.match(/^\/api\/admin\/staff\/([^/]+)$/);
  if (staffPatchMatch && (method === 'PATCH' || method === 'PUT')) {
    const rawId = decodeURIComponent(staffPatchMatch[1]);
    const numericId = Number(rawId);
    const nextStatus = String(body.status || 'active').toLowerCase() === 'inactive' ? 'inactive' : 'active';
    const rowRes = Number.isFinite(numericId)
      ? await queryPg<{ id: string | number; email: string | null; identifier: string }>(
          `SELECT id, email, identifier FROM auth_credentials WHERE role = 'admin' AND id = $1 LIMIT 1`,
          [numericId]
        )
      : await queryPg<{ id: string | number; email: string | null; identifier: string }>(
          `SELECT id, email, identifier FROM auth_credentials WHERE role = 'admin' AND LOWER(identifier) = $1 LIMIT 1`,
          [rawId.toLowerCase()]
        );
    if (rowRes.rows.length === 0) throw new Error('Staff account not found.');
    const found = rowRes.rows[0];
    const foundEmail = String(found.email || found.identifier || '').toLowerCase();
    if (foundEmail === 'devilkashyup@gmail.com' && nextStatus !== 'active') {
      throw new Error('The primary owner administrator account cannot be deactivated.');
    }
    await queryPg(
      `UPDATE auth_credentials SET status = $1, updated_at = NOW() WHERE id = $2`,
      [nextStatus, found.id]
    );
    await setDoc(
      doc(db, COLLECTIONS.admins, safeDocId(foundEmail.replace(/[^a-zA-Z0-9]/g, '_'))),
      withTimestamps({ status: nextStatus }, false),
      { merge: true }
    );
    return { handled: true, data: { ok: true } };
  }

  // ---- REPORTS ----
  if (path === '/api/admin/reports' && method === 'GET') {
    const [students, courses, enrollments, payments, certs, idCards, enquiries] = await Promise.all([
      readAll(COLLECTIONS.students),
      readAll(COLLECTIONS.courses),
      readAll(COLLECTIONS.enrollments, 1000),
      readAll(COLLECTIONS.payments),
      readAll(COLLECTIONS.certificates),
      readAll(COLLECTIONS.idCards),
      readAll(COLLECTIONS.admissionEnquiries, 500),
    ]);
    const activeEnrollments = enrollments.filter(
      (e) => String(e.enrollment_status || 'active').toLowerCase() !== 'removed'
    );
    const enquiryCountByStatus = new Map<string, number>();
    for (const enq of enquiries) {
      const st = String(enq.status || 'New');
      enquiryCountByStatus.set(st, (enquiryCountByStatus.get(st) || 0) + 1);
    }
    const studentsByStatus = {
      active: students.filter((s) => s.status === 'active').length,
      inactive: students.filter((s) => s.status === 'inactive').length,
      archived: students.filter((s) => s.status === 'archived').length,
      total: students.length,
    };
    const courseWiseEnrollment = courses
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
      .map((c) => {
        const cid = Number(c.id);
        const courseEnrs = activeEnrollments.filter((e) => Number(e.course_id) === cid);
        return {
          id: cid,
          course_id: cid,
          title: String(c.title || 'Course'),
          estimated_duration: String(c.estimated_duration || ''),
          enrolled_count: courseEnrs.length,
          enrolled: courseEnrs.length,
          completed_count: courseEnrs.filter((e) => e.completion_status === 'completed').length,
        };
      });
    const noteSalesInr = payments
      .filter((p) => p.payment_category === 'note' && p.status === 'approved')
      .reduce((sum, p) => sum + Number(p.amount_inr || Math.round(Number(p.amount_paise || 0) / 100)), 0);

    return {
      handled: true,
      data: {
        studentsByStatus,
        courseWiseEnrollment,
        enquiriesByStatus: Array.from(enquiryCountByStatus.entries()).map(([status, cnt]) => ({ status, cnt })),
        idCardStats: {
          valid_cards: idCards.filter((c) => c.status === 'valid').length,
          revoked_cards: idCards.filter((c) => c.status === 'revoked').length,
          reissued_cards: idCards.filter((c) => c.status === 'reissued').length,
        },
        validCertificatesCount: certs.filter((c) => c.status === 'valid').length,
        noteSalesInr,
        summary: {
          totalStudents: students.length,
          activeStudents: studentsByStatus.active,
          totalCourses: courses.length,
          totalEnrollments: activeEnrollments.length,
          issuedCertificates: certs.length,
          noteSalesInr,
        },
        courseSummary: courseWiseEnrollment,
      },
    };
  }
  if (path === '/api/admin/reports/export' && method === 'GET') {
    const type = params.get('type') || 'course_summary';
    const [courses, enrollments, payments] = await Promise.all([
      readAll(COLLECTIONS.courses),
      readAll(COLLECTIONS.enrollments, 1000),
      readAll(COLLECTIONS.payments),
    ]);
    const activeEnrollments = enrollments.filter(
      (e) => String(e.enrollment_status || 'active').toLowerCase() !== 'removed'
    );
    const blob =
      type === 'note_payments'
        ? buildCsvBlob(
            ['Payment ID', 'Student ID', 'Amount INR', 'UTR', 'Status', 'Paid At'],
            payments
              .filter((p) => p.payment_category === 'note')
              .map((p) => [p.id, p.student_id, p.amount_inr || Math.round(Number(p.amount_paise || 0) / 100), p.utr || '', p.status, p.paid_at])
          )
        : buildCsvBlob(
            ['Course ID', 'Course Title', 'Duration', 'Enrolled Students', 'Completed'],
            courses.map((c) => {
              const cEnrs = activeEnrollments.filter((e) => Number(e.course_id) === Number(c.id));
              return [
                c.id,
                c.title,
                c.estimated_duration || '',
                cEnrs.length,
                cEnrs.filter((e) => e.completion_status === 'completed').length,
              ];
            })
          );
    return { handled: true, blob: { blob, contentType: 'text/csv;charset=utf-8', filename: `BrightFuture_${safeDocId(type)}.csv` } };
  }

  return { handled: false };
}
