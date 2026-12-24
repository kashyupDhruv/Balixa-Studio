import type { PoolClient } from 'pg';
import { ensurePostgresReady, getPgPool, withPgTransaction } from './client';

export type DocumentData = Record<string, unknown>;

export interface PgDbHandle {
  kind: 'postgres';
}

export const db: PgDbHandle = { kind: 'postgres' };

export interface CollectionRef {
  kind: 'collection';
  name: string;
}

export interface DocRef {
  kind: 'doc';
  collection: string;
  id: string;
}

export type WhereOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'array-contains';

export interface WhereConstraint {
  kind: 'where';
  field: string;
  op: WhereOp;
  value: unknown;
}

export interface LimitConstraint {
  kind: 'limit';
  count: number;
}

export interface OrderByConstraint {
  kind: 'orderBy';
  field: string;
  dir: 'asc' | 'desc';
}

export type QueryConstraint = WhereConstraint | LimitConstraint | OrderByConstraint;

export interface PgQuery {
  kind: 'query';
  collection: string;
  wheres: WhereConstraint[];
  orderBys: OrderByConstraint[];
  limitCount: number | null;
}

export interface DocSnapshot<T = DocumentData> {
  id: string;
  ref: DocRef;
  exists(): boolean;
  data(): T;
}

export interface QuerySnapshot<T = DocumentData> {
  docs: DocSnapshot<T>[];
  size: number;
  empty: boolean;
}

const SERVER_TIMESTAMP_SENTINEL = Symbol('SERVER_TIMESTAMP');
const SAFE_FIELD_RE = /^[a-zA-Z0-9_]+$/;

export function serverTimestamp(): unknown {
  return SERVER_TIMESTAMP_SENTINEL;
}

function sanitizeFieldName(field: string): string {
  if (!SAFE_FIELD_RE.test(field)) {
    throw new Error(`Invalid field name: ${field}`);
  }
  return field;
}

function stripAndNormalizeData(raw: DocumentData): DocumentData {
  const iso = new Date().toISOString();
  const out: DocumentData = {};
  for (const [key, val] of Object.entries(raw)) {
    if (val === undefined) continue;
    if (val === SERVER_TIMESTAMP_SENTINEL) {
      out[key] = iso;
    } else if (Array.isArray(val)) {
      out[key] = val.map((item) =>
        item === SERVER_TIMESTAMP_SENTINEL
          ? iso
          : item && typeof item === 'object' && !Array.isArray(item)
            ? stripAndNormalizeData(item as DocumentData)
            : item
      );
    } else if (val && typeof val === 'object' && !(val instanceof Date)) {
      out[key] = stripAndNormalizeData(val as DocumentData);
    } else if (val instanceof Date) {
      out[key] = val.toISOString();
    } else {
      out[key] = val;
    }
  }
  return out;
}

function extractNumericId(data: DocumentData): number | null {
  const raw = data.id;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.trunc(raw);
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (Number.isSafeInteger(n)) return n;
  }
  return null;
}

export function collection(_db: PgDbHandle, name: string): CollectionRef {
  return { kind: 'collection', name };
}

export function doc(
  _dbOrColl: PgDbHandle | CollectionRef,
  collectionNameOrId: string,
  docId?: string
): DocRef {
  if (_dbOrColl.kind === 'collection') {
    return { kind: 'doc', collection: _dbOrColl.name, id: String(collectionNameOrId) };
  }
  if (!docId) {
    throw new Error(`Document ID required for collection "${collectionNameOrId}".`);
  }
  return { kind: 'doc', collection: collectionNameOrId, id: String(docId) };
}

export function where(field: string, op: WhereOp, value: unknown): WhereConstraint {
  sanitizeFieldName(field);
  return { kind: 'where', field, op, value };
}

export function limit(count: number): LimitConstraint {
  return { kind: 'limit', count: Math.max(0, Math.floor(Number(count) || 0)) };
}

export function orderBy(field: string, dir: 'asc' | 'desc' = 'asc'): OrderByConstraint {
  sanitizeFieldName(field);
  return { kind: 'orderBy', field, dir: dir === 'desc' ? 'desc' : 'asc' };
}

export function query(coll: CollectionRef, ...constraints: QueryConstraint[]): PgQuery {
  const wheres: WhereConstraint[] = [];
  const orderBys: OrderByConstraint[] = [];
  let limitCount: number | null = null;
  for (const c of constraints) {
    if (c.kind === 'where') wheres.push(c);
    else if (c.kind === 'orderBy') orderBys.push(c);
    else if (c.kind === 'limit') limitCount = c.count;
  }
  return { kind: 'query', collection: coll.name, wheres, orderBys, limitCount };
}

function makeSnapshot<T = DocumentData>(ref: DocRef, rowData: DocumentData | null): DocSnapshot<T> {
  return {
    id: ref.id,
    ref,
    exists: () => rowData !== null,
    data: () => (rowData ?? {}) as T,
  };
}

function matchesWhere(data: DocumentData, w: WhereConstraint): boolean {
  const actual = data[w.field];
  if (w.op === '==') {
    if (actual === w.value) return true;
    if (actual === undefined && w.value === null) return false;
    return false;
  }
  if (w.op === '!=') return actual !== w.value;
  if (w.op === 'in') {
    return Array.isArray(w.value) && w.value.includes(actual);
  }
  if (w.op === 'array-contains') {
    return Array.isArray(actual) && actual.includes(w.value);
  }
  if (actual === undefined || actual === null || w.value === undefined || w.value === null) {
    return false;
  }
  if (typeof actual === 'number' && typeof w.value === 'number') {
    if (w.op === '<') return actual < w.value;
    if (w.op === '<=') return actual <= w.value;
    if (w.op === '>') return actual > w.value;
    if (w.op === '>=') return actual >= w.value;
  }
  const a = String(actual);
  const b = String(w.value);
  if (w.op === '<') return a < b;
  if (w.op === '<=') return a <= b;
  if (w.op === '>') return a > b;
  if (w.op === '>=') return a >= b;
  return false;
}

function buildSqlWhereClause(
  wheres: WhereConstraint[],
  params: unknown[]
): { clause: string; needsJsFilter: boolean } {
  const parts: string[] = [];
  let needsJsFilter = false;

  for (const w of wheres) {
    const field = sanitizeFieldName(w.field);
    if (w.op === '==') {
      if (typeof w.value === 'string' || typeof w.value === 'number' || typeof w.value === 'boolean') {
        params.push(JSON.stringify({ [field]: w.value }));
        parts.push(`data @> $${params.length}::jsonb`);
      } else if (w.value === null) {
        params.push(field);
        parts.push(`(data ? $${params.length} AND data->$${params.length} = 'null'::jsonb)`);
      } else {
        needsJsFilter = true;
      }
    } else if (w.op === 'array-contains') {
      if (
        typeof w.value === 'string' ||
        typeof w.value === 'number' ||
        typeof w.value === 'boolean'
      ) {
        params.push(JSON.stringify({ [field]: [w.value] }));
        parts.push(`data @> $${params.length}::jsonb`);
      } else {
        needsJsFilter = true;
      }
    } else if (w.op === 'in' && Array.isArray(w.value) && w.value.length > 0) {
      const orParts: string[] = [];
      for (const v of w.value) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          params.push(JSON.stringify({ [field]: v }));
          orParts.push(`data @> $${params.length}::jsonb`);
        } else {
          needsJsFilter = true;
        }
      }
      if (orParts.length > 0) parts.push(`(${orParts.join(' OR ')})`);
    } else {
      needsJsFilter = true;
    }
  }

  return { clause: parts.length > 0 ? ` AND ${parts.join(' AND ')}` : '', needsJsFilter };
}

type QueryRunner = {
  query: (text: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
};

async function getDocInternal(runner: QueryRunner, ref: DocRef, forUpdate = false): Promise<DocSnapshot> {
  const lock = forUpdate ? ' FOR UPDATE' : '';
  const res = await runner.query(
    `SELECT doc_id, data FROM app_documents WHERE collection = $1 AND doc_id = $2${lock}`,
    [ref.collection, ref.id]
  );
  if (res.rows.length === 0) return makeSnapshot(ref, null);
  const row = res.rows[0];
  return makeSnapshot(ref, (row.data as DocumentData) ?? {});
}

async function setDocInternal(
  runner: QueryRunner,
  ref: DocRef,
  data: DocumentData,
  options?: { merge?: boolean }
): Promise<void> {
  const normalized = stripAndNormalizeData(data);
  const numericId = extractNumericId(normalized);
  if (options?.merge) {
    await runner.query(
      `INSERT INTO app_documents (collection, doc_id, data, numeric_id, created_at, updated_at)
       VALUES ($1, $2, $3::jsonb, $4, NOW(), NOW())
       ON CONFLICT (collection, doc_id)
       DO UPDATE SET
         data = app_documents.data || EXCLUDED.data,
         numeric_id = COALESCE(EXCLUDED.numeric_id, app_documents.numeric_id),
         updated_at = NOW()`,
      [ref.collection, ref.id, JSON.stringify(normalized), numericId]
    );
  } else {
    await runner.query(
      `INSERT INTO app_documents (collection, doc_id, data, numeric_id, created_at, updated_at)
       VALUES ($1, $2, $3::jsonb, $4, NOW(), NOW())
       ON CONFLICT (collection, doc_id)
       DO UPDATE SET
         data = EXCLUDED.data,
         numeric_id = EXCLUDED.numeric_id,
         updated_at = NOW()`,
      [ref.collection, ref.id, JSON.stringify(normalized), numericId]
    );
  }
}

async function updateDocInternal(
  runner: QueryRunner,
  ref: DocRef,
  patch: DocumentData
): Promise<void> {
  const normalized = stripAndNormalizeData(patch);
  const numericId = extractNumericId(normalized);
  const res = await runner.query(
    `UPDATE app_documents
     SET data = app_documents.data || $3::jsonb,
         numeric_id = COALESCE($4, app_documents.numeric_id),
         updated_at = NOW()
     WHERE collection = $1 AND doc_id = $2
     RETURNING doc_id`,
    [ref.collection, ref.id, JSON.stringify(normalized), numericId]
  );
  if (res.rows.length === 0) {
    await setDocInternal(runner, ref, normalized, { merge: false });
  }
}

async function deleteDocInternal(runner: QueryRunner, ref: DocRef): Promise<void> {
  await runner.query(
    `DELETE FROM app_documents WHERE collection = $1 AND doc_id = $2`,
    [ref.collection, ref.id]
  );
}

export async function getDoc<T = DocumentData>(ref: DocRef): Promise<DocSnapshot<T>> {
  await ensurePostgresReady();
  return (await getDocInternal(getPgPool(), ref)) as DocSnapshot<T>;
}

export async function getDocs<T = DocumentData>(target: CollectionRef | PgQuery): Promise<QuerySnapshot<T>> {
  await ensurePostgresReady();
  const collName = target.kind === 'collection' ? target.name : target.collection;
  const wheres = target.kind === 'query' ? target.wheres : [];
  const orderBys = target.kind === 'query' ? target.orderBys : [];
  const limitCount = target.kind === 'query' ? target.limitCount : null;

  const params: unknown[] = [collName];
  const { clause, needsJsFilter } = buildSqlWhereClause(wheres, params);
  let sql = `SELECT doc_id, data FROM app_documents WHERE collection = $1${clause}`;

  if (!needsJsFilter && orderBys.length === 0 && limitCount !== null) {
    params.push(limitCount);
    sql += ` LIMIT $${params.length}`;
  }

  const res = await getPgPool().query(sql, params);
  let docs = res.rows.map((row) =>
    makeSnapshot<T>(
      { kind: 'doc', collection: collName, id: String(row.doc_id) },
      (row.data as DocumentData) ?? {}
    )
  );

  if (needsJsFilter && wheres.length > 0) {
    docs = docs.filter((snap) => wheres.every((w) => matchesWhere(snap.data() as DocumentData, w)));
  }

  if (orderBys.length > 0) {
    docs.sort((a, b) => {
      const da = a.data() as DocumentData;
      const db = b.data() as DocumentData;
      for (const ob of orderBys) {
        const va = da[ob.field];
        const vb = db[ob.field];
        let cmp = 0;
        if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
        else cmp = String(va ?? '').localeCompare(String(vb ?? ''));
        if (cmp !== 0) return ob.dir === 'desc' ? -cmp : cmp;
      }
      return 0;
    });
  }

  if (limitCount !== null && docs.length > limitCount) {
    docs = docs.slice(0, limitCount);
  }

  return { docs, size: docs.length, empty: docs.length === 0 };
}

export async function setDoc(
  ref: DocRef,
  data: DocumentData,
  options?: { merge?: boolean }
): Promise<void> {
  await ensurePostgresReady();
  await setDocInternal(getPgPool(), ref, data, options);
}

export async function updateDoc(ref: DocRef, patch: DocumentData): Promise<void> {
  await ensurePostgresReady();
  await updateDocInternal(getPgPool(), ref, patch);
}

export async function deleteDoc(ref: DocRef): Promise<void> {
  await ensurePostgresReady();
  await deleteDocInternal(getPgPool(), ref);
}

type BatchOp =
  | { kind: 'set'; ref: DocRef; data: DocumentData; options?: { merge?: boolean } }
  | { kind: 'update'; ref: DocRef; patch: DocumentData }
  | { kind: 'delete'; ref: DocRef };

export interface WriteBatch {
  set(ref: DocRef, data: DocumentData, options?: { merge?: boolean }): WriteBatch;
  update(ref: DocRef, patch: DocumentData): WriteBatch;
  delete(ref: DocRef): WriteBatch;
  commit(): Promise<void>;
}

export function writeBatch(_db: PgDbHandle): WriteBatch {
  const ops: BatchOp[] = [];
  const batch: WriteBatch = {
    set(ref, data, options) {
      ops.push({ kind: 'set', ref, data, options });
      return batch;
    },
    update(ref, patch) {
      ops.push({ kind: 'update', ref, patch });
      return batch;
    },
    delete(ref) {
      ops.push({ kind: 'delete', ref });
      return batch;
    },
    async commit() {
      if (ops.length === 0) return;
      await withPgTransaction(async (client: PoolClient) => {
        for (const op of ops) {
          if (op.kind === 'set') await setDocInternal(client, op.ref, op.data, op.options);
          else if (op.kind === 'update') await updateDocInternal(client, op.ref, op.patch);
          else await deleteDocInternal(client, op.ref);
        }
      });
    },
  };
  return batch;
}

export interface PgTransaction {
  get<T = DocumentData>(ref: DocRef): Promise<DocSnapshot<T>>;
  set(ref: DocRef, data: DocumentData, options?: { merge?: boolean }): PgTransaction;
  update(ref: DocRef, patch: DocumentData): PgTransaction;
  delete(ref: DocRef): PgTransaction;
}

export async function runTransaction<T>(
  _db: PgDbHandle,
  fn: (tx: PgTransaction) => Promise<T>
): Promise<T> {
  return withPgTransaction(async (client: PoolClient) => {
    const ops: BatchOp[] = [];
    const tx: PgTransaction = {
      async get<D = DocumentData>(ref: DocRef) {
        return (await getDocInternal(client, ref, true)) as DocSnapshot<D>;
      },
      set(ref, data, options) {
        ops.push({ kind: 'set', ref, data, options });
        return tx;
      },
      update(ref, patch) {
        ops.push({ kind: 'update', ref, patch });
        return tx;
      },
      delete(ref) {
        ops.push({ kind: 'delete', ref });
        return tx;
      },
    };
    const result = await fn(tx);
    for (const op of ops) {
      if (op.kind === 'set') await setDocInternal(client, op.ref, op.data, op.options);
      else if (op.kind === 'update') await updateDocInternal(client, op.ref, op.patch);
      else await deleteDocInternal(client, op.ref);
    }
    return result;
  });
}

// Export matching pure filter helper for unit testing without live DB
export const __test = { matchesWhere, buildSqlWhereClause, stripAndNormalizeData, extractNumericId };
