import 'dotenv/config';
import express, { type Express } from 'express';
import { getDb } from './db';
import { createApiRouter } from './routes';
import { ensureStorageDirs } from './security';
import { syncCatalogueAndSeedInitialData } from './seedData';

let cachedApiApp: Express | null = null;

export function getApiApp(): Express {
  if (cachedApiApp) return cachedApiApp;

  ensureStorageDirs();
  const db = getDb();
  syncCatalogueAndSeedInitialData(db);

  const app = express();
  app.set('trust proxy', 1);

  // Normalize Vercel rewrite paths (/api/index?__api_path=...) and pre-parsed bodies
  app.use((req, _res, next) => {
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

    // If serverless runtime already consumed & parsed req.body, mark _body so express.json skips re-reading drained stream
    if (req.body !== undefined && req.body !== null && !(req as express.Request & { _body?: boolean })._body) {
      if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
        (req as express.Request & { _body?: boolean })._body = true;
      }
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use('/api', createApiRouter(db));

  // Explicit 404 for unknown API paths so HTML fallback never masks backend errors
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  cachedApiApp = app;
  return app;
}
