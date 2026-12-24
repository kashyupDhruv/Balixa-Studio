import { doc, getDoc, writeBatch } from 'firebase/firestore';
import { DEFAULT_UPI_ID, DEFAULT_UPI_PAYEE, INSTITUTE_CONTACT_PHONE, INSTITUTE_NAME } from '../../shared/rules';
import { COLLECTIONS } from './collections';
import { db } from './config';
import { nowIso, safeDocId, withTimestamps } from './helpers';
import { DEFAULT_SITE_CONFIG } from './publicApi';

export interface SyncStarterResult {
  coursesAdded: number;
  additionalAdded: number;
  settingsAdded: number;
}

/**
 * Non-destructive, admin-triggered sync that imports starter catalogue courses
 * and default institute settings from the app's existing server endpoints ONLY
 * for documents that do not already exist in Cloud Firestore.
 */
export async function syncMissingDefaultsToFirestore(): Promise<SyncStarterResult> {
  const batch = writeBatch(db);
  let coursesAdded = 0;
  let additionalAdded = 0;
  let settingsAdded = 0;
  const now = nowIso();

  const settingsToEnsure: Array<[string, string]> = [
    ['upi_id', DEFAULT_UPI_ID],
    ['upi_payee_name', DEFAULT_UPI_PAYEE],
    ['max_upload_mb', '25'],
    ['max_video_upload_mb', '50'],
    ['student_id_prefix', 'BF'],
    ['content_revision', '1'],
    [
      'site_config',
      JSON.stringify({
        ...DEFAULT_SITE_CONFIG,
        institute_name: INSTITUTE_NAME,
        contact_phone: INSTITUTE_CONTACT_PHONE,
      }),
    ],
  ];

  for (const [key, value] of settingsToEnsure) {
    const ref = doc(db, COLLECTIONS.adminSettings, key);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      batch.set(ref, { key, value, updated_at: now });
      settingsAdded += 1;
    }
  }

  // Pull existing bundled course definitions non-destructively (read-only fetch)
  const [landingRes, siteRes] = await Promise.all([
    fetch('/api/public/landing').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('/api/public/site').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  const rawCourses = Array.isArray(landingRes?.courses) ? landingRes.courses : [];
  for (const c of rawCourses as Array<Record<string, unknown>>) {
    const id = Number(c.id || coursesAdded + 1);
    const ref = doc(db, COLLECTIONS.courses, safeDocId(String(id)));
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      batch.set(
        ref,
        withTimestamps({
          ...c,
          id,
          status: c.status || 'active',
          publish_status: c.publish_status || 'published',
          is_public_syllabus: Number(c.is_public_syllabus ?? 1),
        })
      );
      coursesAdded += 1;
    }
  }

  const rawAddl = Array.isArray(siteRes?.additionalCourses) ? siteRes.additionalCourses : [];
  for (const ac of rawAddl as Array<Record<string, unknown>>) {
    const id = Number(ac.id || additionalAdded + 1);
    const ref = doc(db, COLLECTIONS.additionalCourses, safeDocId(String(id)));
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      batch.set(ref, withTimestamps({ ...ac, id, is_published: Number(ac.is_published ?? 1) }));
      additionalAdded += 1;
    }
  }

  if (coursesAdded > 0 || additionalAdded > 0 || settingsAdded > 0) {
    // Advance counters so subsequent admin creates never collide with synced numeric IDs
    if (rawCourses.length > 0) {
      const maxCourseId = Math.max(...rawCourses.map((c: Record<string, unknown>) => Number(c.id || 0)));
      const cRef = doc(db, COLLECTIONS.counters, 'courses');
      const cSnap = await getDoc(cRef);
      const cur = cSnap.exists() ? Number((cSnap.data() as { value?: number }).value || 0) : 0;
      if (maxCourseId > cur) batch.set(cRef, { value: maxCourseId });
    }
    if (rawAddl.length > 0) {
      const maxAcId = Math.max(...rawAddl.map((c: Record<string, unknown>) => Number(c.id || 0)));
      const aRef = doc(db, COLLECTIONS.counters, 'additionalCourses');
      const aSnap = await getDoc(aRef);
      const cur = aSnap.exists() ? Number((aSnap.data() as { value?: number }).value || 0) : 0;
      if (maxAcId > cur) batch.set(aRef, { value: maxAcId });
    }
    await batch.commit();
  }

  return { coursesAdded, additionalAdded, settingsAdded };
}
