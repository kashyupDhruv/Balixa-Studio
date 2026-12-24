import { Pool, type PoolClient, type PoolConfig } from 'pg';

export class DatabaseNotConfiguredError extends Error {
  code = 'DB_NOT_CONFIGURED';
  status = 503;

  constructor(
    message = 'PostgreSQL database is not configured. Add DATABASE_URL in Settings → Secrets and restart the server.'
  ) {
    super(message);
    this.name = 'DatabaseNotConfiguredError';
  }
}

let pool: Pool | null = null;
let initPromise: Promise<void> | null = null;

export function getPostgresConnectionString(): string | null {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.POSTGRES_URL,
    process.env.POSTGRES_URL_NON_POOLING,
    process.env.POSTGRES_PRISMA_URL,
  ];
  for (const raw of candidates) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed) return trimmed;
  }
  return null;
}

export function isPostgresConfigured(): boolean {
  return Boolean(getPostgresConnectionString());
}

function shouldUseSsl(connectionString: string): boolean {
  if (/sslmode=disable/i.test(connectionString)) return false;
  if (/localhost|127\.0\.0\.1/i.test(connectionString) && !/sslmode=require/i.test(connectionString)) {
    return false;
  }
  return true;
}

export function getPgPool(): Pool {
  if (pool) return pool;
  const connectionString = getPostgresConnectionString();
  if (!connectionString) {
    throw new DatabaseNotConfiguredError();
  }
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const config: PoolConfig = {
    connectionString,
    max: isServerless ? 3 : 10,
    idleTimeoutMillis: isServerless ? 10_000 : 30_000,
    connectionTimeoutMillis: 15_000,
    allowExitOnIdle: isServerless,
  };
  if (shouldUseSsl(connectionString)) {
    config.ssl = { rejectUnauthorized: false };
  }
  pool = new Pool(config);
  pool.on('error', (err) => {
    console.error('[PG_POOL_ERROR]', err instanceof Error ? err.message : String(err));
  });
  return pool;
}

async function runSchemaMigrations(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS app_documents (
      collection TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      numeric_id BIGINT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (collection, doc_id)
    );
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_app_documents_collection
      ON app_documents (collection);
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_app_documents_collection_numid
      ON app_documents (collection, numeric_id);
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_app_documents_data_gin
      ON app_documents USING GIN (data);
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS auth_credentials (
      id BIGSERIAL PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('admin', 'student')),
      identifier TEXT NOT NULL,
      email TEXT,
      password_hash TEXT NOT NULL,
      display_name TEXT,
      admin_role TEXT DEFAULT 'super_admin',
      student_pk BIGINT,
      status TEXT NOT NULL DEFAULT 'active',
      must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (role, identifier)
    );
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_auth_credentials_email
      ON auth_credentials (LOWER(email));
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_auth_credentials_student_pk
      ON auth_credentials (student_pk);
  `);
}

export async function ensurePostgresReady(): Promise<void> {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }
  if (!initPromise) {
    initPromise = (async () => {
      const client = await getPgPool().connect();
      try {
        await runSchemaMigrations(client);
      } catch (err) {
        initPromise = null;
        throw err;
      } finally {
        client.release();
      }
    })();
  }
  await initPromise;
}

export async function queryPg<T extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<{ rows: T[]; rowCount: number }> {
  await ensurePostgresReady();
  const res = await getPgPool().query(text, params);
  return { rows: res.rows as T[], rowCount: res.rowCount ?? 0 };
}

export async function withPgTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensurePostgresReady();
  const client = await getPgPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function checkPostgresHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  if (!isPostgresConfigured()) {
    return { configured: false, connected: false, error: 'DATABASE_URL not set' };
  }
  try {
    await ensurePostgresReady();
    await getPgPool().query('SELECT 1');
    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : 'Connection failed',
    };
  }
}
