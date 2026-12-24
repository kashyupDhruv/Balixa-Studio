import { auth } from './config';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function formatFriendlyFirestoreError(error: unknown, fallback = 'Database operation failed.'): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'Permission denied by Firestore security rules. Please ensure you are signed in with an authorized verified account.';
  }
  if (lower.includes('quota') || lower.includes('resource-exhausted')) {
    return 'Daily Firestore free-tier quota exceeded. Quota resets at midnight Pacific time.';
  }
  if (lower.includes('offline') || lower.includes('unavailable')) {
    return 'Unable to reach Cloud Firestore. Check your internet connection and try again.';
  }
  if (lower.includes('exceeds') || lower.includes('maximum size') || lower.includes('1048576')) {
    return 'This record exceeds the Firestore 1 MB document size limit. Reduce text or upload a smaller image (max 350 KB).';
  }
  if (lower.includes('already-exists')) {
    return 'A record with the same unique ID already exists.';
  }
  return raw || fallback;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(formatFriendlyFirestoreError(error));
}
