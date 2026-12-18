import 'dotenv/config';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { DatabaseInitError, getDb, isReadOnlyRuntime } from './db';
import { createApiRouter } from './routes';
import { ensureStorageDirs } from './security';
import { syncCatalogueAndSeedInitialData } from './seedData';

let cachedApiApp: Express | null = null;

function isJsonContentType(req: Request): boolean {
  const ct = req.headers['content-type'];
  return typeof ct === 'string' && ct.toLowerCase().includes('application/json');
}

export function getApiApp(): Express {
  if (cachedApiApp) return cachedApiApp;

  ensureStorageDirs();
  const db = getDb();
  syncCatalogueAndSeedInitialData(db);

  const app = express();
  app.set('trust proxy', 1);

  // Normalize Vercel rewrite paths (/api/index?__api_path=...) and pre-parsed bodies
  app.use((req, res, next) => {
    const rawUrl = req.url || '/';
    const qIdx = rawUrl.indexOf('?');
    const pathPart = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const queryStr = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '';

    if (pathPart === '/api/index' || pathPart === '/api/index/' || pathPart === '/index') {
      const params = new URLSearchParams(queryStr);
      const rewrittenPath = params.get('__api_path') || '';
      params.delete('__api_path');
      const cleanSub = rewrittenPath.replace(/^\/+/, '');
      const remaining = params.toString();
      req.url = `/api/${cleanSub}${remaining ? `?${remaining}` : ''}`;
    } else if (queryStr.includes('__api_path=')) {
      const params = new URLSearchParams(queryStr);
      params.delete('__api_path');
      const remaining = params.toString();
      req.url = `${pathPart}${remaining ? `?${remaining}` : ''}`;
    }

    // Handle serverless runtimes that pre-read req.body (as object, JSON string, or Buffer)
    const mutableReq = req as Request & { _body?: boolean };
    if (req.body !== undefined && req.body !== null && !mutableReq._body) {
      if (typeof req.body === 'string') {
        if (isJsonContentType(req)) {
          try {
            req.body = req.body.trim() ? JSON.parse(req.body) : {};
          } catch {
            res.status(400).json({ code: 'INVALID_JSON', error: 'Invalid JSON request payload.' });
            return;
          }
        }
        mutableReq._body = true;
      } else if (Buffer.isBuffer(req.body)) {
        if (isJsonContentType(req)) {
          try {
            const raw = req.body.toString('utf8').trim();
            req.body = raw ? JSON.parse(raw) : {};
          } catch {
            res.status(400).json({ code: 'INVALID_JSON', error: 'Invalid JSON request payload.' });
            return;
          }
        }
        mutableReq._body = true;
      } else if (typeof req.body === 'object') {
        mutableReq._body = true;
      }
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: isReadOnlyRuntime() ? 'serverless' : 'node',
      database: 'sqlite',
    });
  });

  app.use('/api', createApiRouter(db));

  // Explicit 404 for unknown API paths so HTML fallback never masks backend errors
  app.use('/api', (_req, res) => {
    res.status(404).json({ code: 'API_NOT_FOUND', error: 'API endpoint not found.' });
  });

  // Global Express JSON error middleware so unexpected throws never fall back to HTML 500
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const e = err as { status?: number; statusCode?: number; code?: string; type?: string; name?: string; message?: string } | null;

    if (e?.type === 'entity.parse.failed' || (err instanceof SyntaxError && e?.status === 400)) {
      res.status(400).json({ code: 'INVALID_JSON', error: 'Invalid JSON request payload.' });
      return;
    }

    if (err instanceof DatabaseInitError) {
      console.error(
        '[API_DB_ERROR]',
        JSON.stringify({ code: err.code, method: req.method, path: req.path, message: err.message })
      );
      if (!res.headersSent) {
        res.status(503).json({
          code: err.code,
          error: 'Database service unavailable. Please try again shortly.',
        });
      }
      return;
    }

    const status =
      typeof e?.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 600
        ? e.statusCode
        : typeof e?.status === 'number' && e.status >= 400 && e.status < 600
          ? e.status
          : 500;
    const code = typeof e?.code === 'string' && e.code ? e.code : 'INTERNAL_SERVER_ERROR';
    const message = err instanceof Error ? err.message : 'Unexpected server error.';

    console.error(
      '[API_ERROR]',
      JSON.stringify({
        code,
        status,
        method: req.method,
        path: req.path,
        name: err instanceof Error ? err.name : 'Error',
        message,
      })
    );

    if (!res.headersSent) {
      res.status(status).json({
        code,
        error: status >= 500 ? 'Internal server error. Check server logs for details.' : message,
      });
    }
  });

  cachedApiApp = app;
  return app;
}
