import type { IncomingMessage, ServerResponse } from 'node:http';
import { getApiApp } from '../src/server/app';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const rawUrl = req.url || '/';
  if (!rawUrl.startsWith('/api/') && rawUrl !== '/api' && !rawUrl.startsWith('/api?')) {
    req.url = `/api${rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`}`;
  }
  const app = getApiApp();
  app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
