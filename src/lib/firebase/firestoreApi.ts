import { handleAdminFirestoreRequest, type FirestoreBlobResponse } from './adminApi';
import { resolveActiveSession, updatePortalPassword } from './authService';
import { auth } from './config';
import { handlePublicFirestoreGet, handlePublicFirestoreWrite } from './publicApi';
import { handleStudentFirestoreRequest } from './studentApi';

export interface FirestoreRouteResult {
  handled: boolean;
  data?: unknown;
  blob?: FirestoreBlobResponse;
}

function parseUrl(rawUrl: string): { path: string; params: URLSearchParams } {
  const [pathPart, qs] = rawUrl.split('?');
  return {
    path: pathPart.replace(/\/+$/, '') || '/',
    params: new URLSearchParams(qs || ''),
  };
}

function parseBody(body: BodyInit | null | undefined): { json: Record<string, unknown>; formData?: FormData } {
  if (!body) return { json: {} };
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    return { json: {}, formData: body };
  }
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return { json: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {} };
    } catch {
      return { json: {} };
    }
  }
  return { json: {} };
}

export async function dispatchFirestoreApi(
  rawUrl: string,
  options: RequestInit = {}
): Promise<FirestoreRouteResult> {
  const { path, params } = parseUrl(rawUrl);
  const method = (options.method || 'GET').toUpperCase();
  const { json, formData } = parseBody(options.body);

  // Auth status / me / password update handled directly by Firebase Auth
  if (path === '/api/auth/admin-status' && method === 'GET') {
    return { handled: true, data: { needsSetup: false, provider: 'firebase_email_password' } };
  }
  if (path === '/api/auth/me' && method === 'GET') {
    const session = await resolveActiveSession(auth.currentUser);
    if (!session) throw new Error('Not authenticated.');
    return { handled: true, data: { role: session.role, user: session.user } };
  }
  if (path === '/api/auth/student/change-password' && method === 'POST' && auth.currentUser) {
    await updatePortalPassword(String(json.currentPassword || ''), String(json.newPassword || ''));
    return { handled: true, data: { ok: true } };
  }

  // Public routes
  if (path.startsWith('/api/public/') || path === '/api/courses') {
    if (method === 'GET') {
      const data = await handlePublicFirestoreGet(path, params);
      if (data !== undefined) return { handled: true, data };
    } else {
      const data = await handlePublicFirestoreWrite(path, method, json);
      if (data !== undefined) return { handled: true, data };
    }
  }

  // Admin routes
  if (path.startsWith('/api/admin/')) {
    return handleAdminFirestoreRequest(path, method, params, json, formData);
  }

  // Student routes
  if (path.startsWith('/api/student/')) {
    return handleStudentFirestoreRequest(path, method, params, json, formData);
  }

  return { handled: false };
}
