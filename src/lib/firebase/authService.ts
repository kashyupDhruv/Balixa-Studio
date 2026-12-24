import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../../firebase-applet-config.json';
import type { AdminUser } from '../../components/LoginModal';
import type { StudentProfile } from '../../shared/types';
import { COLLECTIONS } from './collections';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL, db } from './config';
import { handleFirestoreError, OperationType } from './errors';
import { nowIso } from './helpers';

export interface ActivePortalSession {
  role: 'admin' | 'student';
  user: AdminUser | StudentProfile;
  firebaseUser: User;
  studentDocId?: string;
}

let cachedStudentDoc: { docId: string; profile: StudentProfile } | null = null;
let cachedAdminDoc: AdminUser | null = null;

export function clearCachedSession(): void {
  cachedStudentDoc = null;
  cachedAdminDoc = null;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email address or password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact Bright Future Computer Training Centre (9992369151).';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a few minutes and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Authentication Console. Enable it under Authentication → Sign-in method.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed.';
  }
}

export async function verifyIsAdmin(user: User): Promise<AdminUser | null> {
  const email = (user.email || '').trim().toLowerCase();
  if (!user.emailVerified) return null;

  if (email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    const admin: AdminUser = {
      id: 1,
      email: user.email || BOOTSTRAPPED_ADMIN_EMAIL,
      name: user.displayName || 'Institute Administrator',
      role: 'super_admin',
    };
    cachedAdminDoc = admin;
    return admin;
  }

  try {
    const snap = await getDoc(doc(db, COLLECTIONS.admins, user.uid));
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      if (data.status === 'inactive') return null;
      const admin: AdminUser = {
        id: Number(data.id || 1),
        email: String(data.email || user.email || ''),
        name: String(data.name || user.displayName || 'Administrator'),
        role: String(data.role || 'admin'),
      };
      cachedAdminDoc = admin;
      return admin;
    }
    return null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${COLLECTIONS.admins}/${user.uid}`);
  }
}

export async function resolveStudentByAuthUser(
  user: User
): Promise<{ docId: string; profile: StudentProfile } | null> {
  if (!user.emailVerified) return null;
  const emailLower = (user.email || '').trim().toLowerCase();

  try {
    // 1. Direct lookup by linked authUid
    const qUid = query(
      collection(db, COLLECTIONS.students),
      where('authUid', '==', user.uid),
      limit(1)
    );
    const snapUid = await getDocs(qUid);
    if (!snapUid.empty) {
      const d = snapUid.docs[0];
      const profile = d.data() as StudentProfile;
      cachedStudentDoc = { docId: d.id, profile };
      return cachedStudentDoc;
    }

    // 2. First-login linkage by verified email match
    if (!emailLower) return null;
    const qEmail = query(
      collection(db, COLLECTIONS.students),
      where('email', '==', user.email || emailLower),
      limit(1)
    );
    let snapEmail = await getDocs(qEmail);
    if (snapEmail.empty && user.email !== emailLower) {
      snapEmail = await getDocs(
        query(collection(db, COLLECTIONS.students), where('email', '==', emailLower), limit(1))
      );
    }
    if (snapEmail.empty) return null;

    const d = snapEmail.docs[0];
    const data = d.data() as Record<string, unknown>;
    if (data.authUid && data.authUid !== user.uid) {
      throw new Error('This student record is already linked to a different account.');
    }

    const now = nowIso();
    await updateDoc(doc(db, COLLECTIONS.students, d.id), {
      authUid: user.uid,
      last_login_at: now,
      updated_at: now,
      _server_updated_at: serverTimestamp(),
    });

    // Also link pre-assigned enrollments created by admin before first student login
    try {
      const enrSnap = await getDocs(
        query(collection(db, COLLECTIONS.enrollments), where('student_email', '==', emailLower), limit(50))
      );
      for (const eDoc of enrSnap.docs) {
        const eData = eDoc.data() as Record<string, unknown>;
        if (!eData.ownerUid) {
          await updateDoc(doc(db, COLLECTIONS.enrollments, eDoc.id), {
            ownerUid: user.uid,
            updated_at: now,
          });
        }
      }
    } catch {
      // non-fatal if already linked or no pre-assigned enrollments exist
    }

    const profile = { ...data, authUid: user.uid, last_login_at: now, updated_at: now } as unknown as StudentProfile;
    cachedStudentDoc = { docId: d.id, profile };
    return cachedStudentDoc;
  } catch (err) {
    if (err instanceof Error && err.message.includes('already linked')) throw err;
    handleFirestoreError(err, OperationType.LIST, COLLECTIONS.students);
  }
}

export async function signInWithEmailPasswordForPortal(
  requestedRole: 'admin' | 'student',
  emailRaw: string,
  password: string
): Promise<ActivePortalSession> {
  const email = emailRaw.trim();
  let user: User;
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    user = cred.user;
  } catch (err) {
    throw new Error(mapFirebaseAuthError(err));
  }

  if (!user.emailVerified) {
    // Keep error informative so user can request a verification link
    const verificationErr = new Error(
      `Your email (${user.email || email}) is not verified yet. Please check your inbox and verify your email, or click "Resend Verification Email" below.`
    );
    (verificationErr as { code?: string }).code = 'EMAIL_NOT_VERIFIED';
    throw verificationErr;
  }

  if (requestedRole === 'admin') {
    const admin = await verifyIsAdmin(user);
    if (!admin) {
      await signOut(auth);
      throw new Error(
        `Access denied for ${user.email || 'this account'}. Please sign in with an authorized administrator account.`
      );
    }
    return { role: 'admin', user: admin, firebaseUser: user };
  }

  const studentMatch = await resolveStudentByAuthUser(user);
  if (!studentMatch) {
    await signOut(auth);
    throw new Error(
      `No student record is registered with ${user.email || 'this email'}. Ask the Bright Future admission office to add your email to your student profile.`
    );
  }
  if (studentMatch.profile.status === 'inactive') {
    await signOut(auth);
    throw new Error('Your student account is currently inactive. Contact Bright Future Computer Training Centre (9992369151).');
  }

  return {
    role: 'student',
    user: studentMatch.profile,
    firebaseUser: user,
    studentDocId: studentMatch.docId,
  };
}

export async function sendPortalPasswordReset(emailRaw: string): Promise<void> {
  const email = emailRaw.trim();
  if (!email || !email.includes('@')) {
    throw new Error('Enter your registered email address first.');
  }
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (err) {
    throw new Error(mapFirebaseAuthError(err));
  }
}

export async function resendPortalVerificationEmail(): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in with your email and password first to resend the verification email.');
  }
  await sendEmailVerification(user);
}

export async function updatePortalPassword(currentPassword: string, newPassword: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('No active email/password session found.');
  }
  if (!newPassword || newPassword.length < 8) {
    throw new Error('New password must be at least 8 characters long.');
  }
  try {
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
  } catch (err) {
    throw new Error(mapFirebaseAuthError(err));
  }
}

/**
 * Provisions a Firebase Auth Email/Password login for a student using a secondary
 * app instance so the currently signed-in administrator is never signed out.
 */
export async function provisionStudentAuthAccount(
  emailRaw: string,
  password: string
): Promise<{ uid: string } | null> {
  const email = emailRaw.trim().toLowerCase();
  if (!email || !email.includes('@') || !password || password.length < 6) {
    return null;
  }
  const secondaryName = 'bfctc-student-provisioning';
  const secondaryApp = getApps().some((a) => a.name === secondaryName)
    ? getApp(secondaryName)
    : initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    await sendEmailVerification(cred.user).catch(() => {});
    const uid = cred.user.uid;
    await signOut(secondaryAuth).catch(() => {});
    return { uid };
  } catch (err) {
    await signOut(secondaryAuth).catch(() => {});
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/email-already-in-use') {
      return null;
    }
    throw new Error(mapFirebaseAuthError(err));
  }
}

export async function resolveActiveSession(user: User | null): Promise<ActivePortalSession | null> {
  if (!user || !user.emailVerified) {
    clearCachedSession();
    return null;
  }

  const admin = await verifyIsAdmin(user).catch(() => null);
  if (admin) {
    return { role: 'admin', user: admin, firebaseUser: user };
  }

  const studentMatch = await resolveStudentByAuthUser(user).catch(() => null);
  if (studentMatch && studentMatch.profile.status === 'active') {
    return {
      role: 'student',
      user: studentMatch.profile,
      firebaseUser: user,
      studentDocId: studentMatch.docId,
    };
  }

  return null;
}

export async function getActiveStudentContext(): Promise<{
  uid: string;
  docId: string;
  profile: StudentProfile;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in to continue.');
  if (cachedStudentDoc && (cachedStudentDoc.profile as unknown as Record<string, unknown>).authUid === user.uid) {
    return { uid: user.uid, docId: cachedStudentDoc.docId, profile: cachedStudentDoc.profile };
  }
  const resolved = await resolveStudentByAuthUser(user);
  if (!resolved) {
    throw new Error('Active student record not found. Please sign in again.');
  }
  return { uid: user.uid, docId: resolved.docId, profile: resolved.profile };
}

export async function getActiveAdminContext(): Promise<AdminUser> {
  const user = auth.currentUser;
  if (!user) throw new Error('Administrator sign-in required.');
  if (cachedAdminDoc) return cachedAdminDoc;
  const admin = await verifyIsAdmin(user);
  if (!admin) throw new Error('Administrator privileges required for this action.');
  return admin;
}

export async function signOutFirebase(): Promise<void> {
  clearCachedSession();
  await signOut(auth);
}

export function subscribeAuthState(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}
