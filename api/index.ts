import type { IncomingMessage, ServerResponse } from 'node:http';
import { getApiApp } from '../src/server/app';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  try {
    const rawUrl = req.url || '/';
    if (!rawUrl.startsWith('/api/') && rawUrl !== '/api' && !rawUrl.startsWith('/api?')) {
      req.url = `/api${rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`}`;
    }
    const app = getApiApp();
    app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
  } catch (err) {
    const errObj = err as { code?: unknown; name?: unknown; message?: unknown } | null;
    const code =
      typeof errObj?.code === 'string' && errObj.code
        ? errObj.code
        : 'SERVERLESS_INIT_FAILED';
    const message =
      err instanceof Error ? err.message : 'Unexpected server initialization error.';
    console.error(
      '[SERVERLESS_HANDLER_ERROR]',
      JSON.stringify({
        code,
        name: err instanceof Error ? err.name : 'Error',
        message,
        path: req.url || '/',
      })
    );
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          code,
          error: 'Authentication/API service temporarily unavailable. Check server logs for error code.',
        })
      );
    }
  }
}
