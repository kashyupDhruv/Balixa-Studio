import { dispatchFirestoreApi } from './firebase/firestoreApi';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const SESSION_TOKEN_KEY = 'bfctc_session_token';

function readStoredToken(): string | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(SESSION_TOKEN_KEY) : null;
  } catch {
    return null;
  }
}

let inMemoryAuthToken: string | null = readStoredToken();

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
  try {
    if (typeof window !== 'undefined') {
      if (token) {
        window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
      } else {
        window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
      }
    }
  } catch {
    // ignore restricted storage contexts
  }
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken ?? readStoredToken();
}

async function parseErrorResponse(res: Response): Promise<never> {
  let message = `Request failed (${res.status})`;
  let code: string | undefined;
  const contentType = res.headers.get('Content-Type') || '';
  if (contentType.includes('application/json')) {
    try {
      const data = await res.json();
      if (data?.error) message = String(data.error);
      if (data?.code) code = String(data.code);
    } catch {
      // malformed JSON error payload
    }
  } else if (res.status === 404) {
    message = 'API endpoint not found (404). Verify backend /api routing is active.';
  }
  throw new ApiError(message, res.status, code);
}

export async function apiJson<T = unknown>(
  url: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  if (url.startsWith('/api/')) {
    const fsResult = await dispatchFirestoreApi(url, options);
    if (fsResult.handled) {
      return fsResult.data as T;
    }
  }

  const headers = new Headers(options.headers || {});
  const token = options.token !== undefined ? options.token : getAuthToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  if (!res.ok) {
    return parseErrorResponse(res);
  }
  const contentType = res.headers.get('Content-Type') || '';
  if (!contentType.includes('application/json')) {
    throw new ApiError('Server returned a non-JSON response for an API endpoint.', 502);
  }
  return (await res.json()) as T;
}

export async function apiBlob(
  url: string,
  tokenOverride?: string | null
): Promise<{ blob: Blob; contentType: string; filename: string | null }> {
  if (url.startsWith('/api/')) {
    const fsResult = await dispatchFirestoreApi(url, { method: 'GET' });
    if (fsResult.handled && fsResult.blob) {
      return fsResult.blob;
    }
  }

  const headers = new Headers();
  const token = tokenOverride !== undefined ? tokenOverride : getAuthToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    return parseErrorResponse(res);
  }

  const contentType = res.headers.get('Content-Type') || 'application/octet-stream';
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : null;
  const blob = await res.blob();
  return { blob, contentType, filename };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 10);
}
