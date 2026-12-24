// src/server/app.ts
import dotenv from "dotenv";
import express2 from "express";

// src/server/postgres/client.ts
import { Pool } from "pg";
var DatabaseNotConfiguredError = class extends Error {
  constructor(message = "PostgreSQL database is not configured. Add DATABASE_URL in Settings \u2192 Secrets and restart the server.") {
    super(message);
    this.code = "DB_NOT_CONFIGURED";
    this.status = 503;
    this.name = "DatabaseNotConfiguredError";
  }
};
var pool = null;
var initPromise = null;
function getPostgresConnectionString() {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.POSTGRES_URL,
    process.env.POSTGRES_URL_NON_POOLING,
    process.env.POSTGRES_PRISMA_URL
  ];
  for (const raw of candidates) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (trimmed) return trimmed;
  }
  return null;
}
function isPostgresConfigured() {
  return Boolean(getPostgresConnectionString());
}
function shouldUseSsl(connectionString) {
  if (/sslmode=disable/i.test(connectionString)) return false;
  if (/localhost|127\.0\.0\.1/i.test(connectionString) && !/sslmode=require/i.test(connectionString)) {
    return false;
  }
  return true;
}
function getPgPool() {
  if (pool) return pool;
  const connectionString = getPostgresConnectionString();
  if (!connectionString) {
    throw new DatabaseNotConfiguredError();
  }
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const config = {
    connectionString,
    max: isServerless ? 3 : 10,
    idleTimeoutMillis: isServerless ? 1e4 : 3e4,
    connectionTimeoutMillis: 15e3,
    allowExitOnIdle: isServerless
  };
  if (shouldUseSsl(connectionString)) {
    config.ssl = { rejectUnauthorized: false };
  }
  pool = new Pool(config);
  pool.on("error", (err) => {
    console.error("[PG_POOL_ERROR]", err instanceof Error ? err.message : String(err));
  });
  return pool;
}
async function runSchemaMigrations(client) {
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
async function ensurePostgresReady() {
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
async function queryPg(text, params = []) {
  await ensurePostgresReady();
  const res = await getPgPool().query(text, params);
  return { rows: res.rows, rowCount: res.rowCount ?? 0 };
}
async function withPgTransaction(fn) {
  await ensurePostgresReady();
  const client = await getPgPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {
    });
    throw err;
  } finally {
    client.release();
  }
}
async function checkPostgresHealth() {
  if (!isPostgresConfigured()) {
    return { configured: false, connected: false, error: "DATABASE_URL not set" };
  }
  try {
    await ensurePostgresReady();
    await getPgPool().query("SELECT 1");
    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : "Connection failed"
    };
  }
}

// src/server/pgApi/router.ts
import express from "express";
import multer from "multer";

// src/server/security.ts
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
function isReadOnlyRuntime() {
  return Boolean(
    process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY || process.env.READONLY_RUNTIME
  );
}
var EPHEMERAL_SECRET = crypto.randomBytes(32).toString("hex");
var runtimeDbSigningSecret = null;
function getSigningSecret() {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  if (runtimeDbSigningSecret) return runtimeDbSigningSecret;
  const dbSeed = process.env.DATABASE_URL?.trim() || process.env.DATABASE_URL_UNPOOLED?.trim() || process.env.POSTGRES_URL?.trim();
  if (dbSeed) {
    return crypto.createHmac("sha256", "bf-session-key-v1").update(dbSeed).digest("hex");
  }
  return EPHEMERAL_SECRET;
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  if (typeof password !== "string" || typeof storedHash !== "string" || !storedHash) {
    return false;
  }
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex)) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
function createSessionToken(payload, ttlHours = 12) {
  const now = Math.floor(Date.now() / 1e3);
  const fullPayload = {
    ...payload,
    iat: now,
    exp: now + ttlHours * 3600
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getSigningSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}
function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", getSigningSecret()).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    const now = Math.floor(Date.now() / 1e3);
    if (!parsed || typeof parsed.sub !== "number" || typeof parsed.exp !== "number") return null;
    if (parsed.exp < now) return null;
    if (parsed.role !== "student" && parsed.role !== "admin") return null;
    return parsed;
  } catch {
    return null;
  }
}
function getPrivateStorageRoot() {
  if (!isReadOnlyRuntime()) {
    return path.resolve(process.cwd(), "storage", "private");
  }
  return path.join(os.tmpdir(), "balixa-storage", "private");
}
var PRIVATE_STORAGE_ROOT = getPrivateStorageRoot();
var rateBuckets = /* @__PURE__ */ new Map();
function checkRateLimit(key, maxRequests, windowMs) {
  const now = Date.now();
  const timestamps = rateBuckets.get(key) ?? [];
  const active = timestamps.filter((t) => now - t < windowMs);
  if (active.length >= maxRequests) {
    rateBuckets.set(key, active);
    return false;
  }
  active.push(now);
  rateBuckets.set(key, active);
  return true;
}

// src/server/postgres/store.ts
var db = { kind: "postgres" };
var SERVER_TIMESTAMP_SENTINEL = Symbol("SERVER_TIMESTAMP");
var SAFE_FIELD_RE = /^[a-zA-Z0-9_]+$/;
function serverTimestamp() {
  return SERVER_TIMESTAMP_SENTINEL;
}
function sanitizeFieldName(field) {
  if (!SAFE_FIELD_RE.test(field)) {
    throw new Error(`Invalid field name: ${field}`);
  }
  return field;
}
function stripAndNormalizeData(raw) {
  const iso = (/* @__PURE__ */ new Date()).toISOString();
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    if (val === void 0) continue;
    if (val === SERVER_TIMESTAMP_SENTINEL) {
      out[key] = iso;
    } else if (Array.isArray(val)) {
      out[key] = val.map(
        (item) => item === SERVER_TIMESTAMP_SENTINEL ? iso : item && typeof item === "object" && !Array.isArray(item) ? stripAndNormalizeData(item) : item
      );
    } else if (val && typeof val === "object" && !(val instanceof Date)) {
      out[key] = stripAndNormalizeData(val);
    } else if (val instanceof Date) {
      out[key] = val.toISOString();
    } else {
      out[key] = val;
    }
  }
  return out;
}
function extractNumericId(data) {
  const raw = data.id;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.trunc(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (Number.isSafeInteger(n)) return n;
  }
  return null;
}
function collection(_db, name) {
  return { kind: "collection", name };
}
function doc(_dbOrColl, collectionNameOrId, docId) {
  if (_dbOrColl.kind === "collection") {
    return { kind: "doc", collection: _dbOrColl.name, id: String(collectionNameOrId) };
  }
  if (!docId) {
    throw new Error(`Document ID required for collection "${collectionNameOrId}".`);
  }
  return { kind: "doc", collection: collectionNameOrId, id: String(docId) };
}
function where(field, op, value) {
  sanitizeFieldName(field);
  return { kind: "where", field, op, value };
}
function limit(count) {
  return { kind: "limit", count: Math.max(0, Math.floor(Number(count) || 0)) };
}
function query(coll, ...constraints) {
  const wheres = [];
  const orderBys = [];
  let limitCount = null;
  for (const c of constraints) {
    if (c.kind === "where") wheres.push(c);
    else if (c.kind === "orderBy") orderBys.push(c);
    else if (c.kind === "limit") limitCount = c.count;
  }
  return { kind: "query", collection: coll.name, wheres, orderBys, limitCount };
}
function makeSnapshot(ref, rowData) {
  return {
    id: ref.id,
    ref,
    exists: () => rowData !== null,
    data: () => rowData ?? {}
  };
}
function matchesWhere(data, w) {
  const actual = data[w.field];
  if (w.op === "==") {
    if (actual === w.value) return true;
    if (actual === void 0 && w.value === null) return false;
    return false;
  }
  if (w.op === "!=") return actual !== w.value;
  if (w.op === "in") {
    return Array.isArray(w.value) && w.value.includes(actual);
  }
  if (w.op === "array-contains") {
    return Array.isArray(actual) && actual.includes(w.value);
  }
  if (actual === void 0 || actual === null || w.value === void 0 || w.value === null) {
    return false;
  }
  if (typeof actual === "number" && typeof w.value === "number") {
    if (w.op === "<") return actual < w.value;
    if (w.op === "<=") return actual <= w.value;
    if (w.op === ">") return actual > w.value;
    if (w.op === ">=") return actual >= w.value;
  }
  const a = String(actual);
  const b = String(w.value);
  if (w.op === "<") return a < b;
  if (w.op === "<=") return a <= b;
  if (w.op === ">") return a > b;
  if (w.op === ">=") return a >= b;
  return false;
}
function buildSqlWhereClause(wheres, params) {
  const parts = [];
  let needsJsFilter = false;
  for (const w of wheres) {
    const field = sanitizeFieldName(w.field);
    if (w.op === "==") {
      if (typeof w.value === "string" || typeof w.value === "number" || typeof w.value === "boolean") {
        params.push(JSON.stringify({ [field]: w.value }));
        parts.push(`data @> $${params.length}::jsonb`);
      } else if (w.value === null) {
        params.push(field);
        parts.push(`(data ? $${params.length} AND data->$${params.length} = 'null'::jsonb)`);
      } else {
        needsJsFilter = true;
      }
    } else if (w.op === "array-contains") {
      if (typeof w.value === "string" || typeof w.value === "number" || typeof w.value === "boolean") {
        params.push(JSON.stringify({ [field]: [w.value] }));
        parts.push(`data @> $${params.length}::jsonb`);
      } else {
        needsJsFilter = true;
      }
    } else if (w.op === "in" && Array.isArray(w.value) && w.value.length > 0) {
      const orParts = [];
      for (const v of w.value) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          params.push(JSON.stringify({ [field]: v }));
          orParts.push(`data @> $${params.length}::jsonb`);
        } else {
          needsJsFilter = true;
        }
      }
      if (orParts.length > 0) parts.push(`(${orParts.join(" OR ")})`);
    } else {
      needsJsFilter = true;
    }
  }
  return { clause: parts.length > 0 ? ` AND ${parts.join(" AND ")}` : "", needsJsFilter };
}
async function getDocInternal(runner, ref, forUpdate = false) {
  const lock = forUpdate ? " FOR UPDATE" : "";
  const res = await runner.query(
    `SELECT doc_id, data FROM app_documents WHERE collection = $1 AND doc_id = $2${lock}`,
    [ref.collection, ref.id]
  );
  if (res.rows.length === 0) return makeSnapshot(ref, null);
  const row = res.rows[0];
  return makeSnapshot(ref, row.data ?? {});
}
async function setDocInternal(runner, ref, data, options) {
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
async function updateDocInternal(runner, ref, patch) {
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
async function deleteDocInternal(runner, ref) {
  await runner.query(
    `DELETE FROM app_documents WHERE collection = $1 AND doc_id = $2`,
    [ref.collection, ref.id]
  );
}
async function getDoc(ref) {
  await ensurePostgresReady();
  return await getDocInternal(getPgPool(), ref);
}
async function getDocs(target) {
  await ensurePostgresReady();
  const collName = target.kind === "collection" ? target.name : target.collection;
  const wheres = target.kind === "query" ? target.wheres : [];
  const orderBys = target.kind === "query" ? target.orderBys : [];
  const limitCount = target.kind === "query" ? target.limitCount : null;
  const params = [collName];
  const { clause, needsJsFilter } = buildSqlWhereClause(wheres, params);
  let sql = `SELECT doc_id, data FROM app_documents WHERE collection = $1${clause}`;
  if (!needsJsFilter && orderBys.length === 0 && limitCount !== null) {
    params.push(limitCount);
    sql += ` LIMIT $${params.length}`;
  }
  const res = await getPgPool().query(sql, params);
  let docs = res.rows.map(
    (row) => makeSnapshot(
      { kind: "doc", collection: collName, id: String(row.doc_id) },
      row.data ?? {}
    )
  );
  if (needsJsFilter && wheres.length > 0) {
    docs = docs.filter((snap) => wheres.every((w) => matchesWhere(snap.data(), w)));
  }
  if (orderBys.length > 0) {
    docs.sort((a, b) => {
      const da = a.data();
      const db2 = b.data();
      for (const ob of orderBys) {
        const va = da[ob.field];
        const vb = db2[ob.field];
        let cmp = 0;
        if (typeof va === "number" && typeof vb === "number") cmp = va - vb;
        else cmp = String(va ?? "").localeCompare(String(vb ?? ""));
        if (cmp !== 0) return ob.dir === "desc" ? -cmp : cmp;
      }
      return 0;
    });
  }
  if (limitCount !== null && docs.length > limitCount) {
    docs = docs.slice(0, limitCount);
  }
  return { docs, size: docs.length, empty: docs.length === 0 };
}
async function setDoc(ref, data, options) {
  await ensurePostgresReady();
  await setDocInternal(getPgPool(), ref, data, options);
}
async function updateDoc(ref, patch) {
  await ensurePostgresReady();
  await updateDocInternal(getPgPool(), ref, patch);
}
async function deleteDoc(ref) {
  await ensurePostgresReady();
  await deleteDocInternal(getPgPool(), ref);
}
function writeBatch(_db) {
  const ops = [];
  const batch = {
    set(ref, data, options) {
      ops.push({ kind: "set", ref, data, options });
      return batch;
    },
    update(ref, patch) {
      ops.push({ kind: "update", ref, patch });
      return batch;
    },
    delete(ref) {
      ops.push({ kind: "delete", ref });
      return batch;
    },
    async commit() {
      if (ops.length === 0) return;
      await withPgTransaction(async (client) => {
        for (const op of ops) {
          if (op.kind === "set") await setDocInternal(client, op.ref, op.data, op.options);
          else if (op.kind === "update") await updateDocInternal(client, op.ref, op.patch);
          else await deleteDocInternal(client, op.ref);
        }
      });
    }
  };
  return batch;
}
async function runTransaction(_db, fn) {
  return withPgTransaction(async (client) => {
    const ops = [];
    const tx = {
      async get(ref) {
        return await getDocInternal(client, ref, true);
      },
      set(ref, data, options) {
        ops.push({ kind: "set", ref, data, options });
        return tx;
      },
      update(ref, patch) {
        ops.push({ kind: "update", ref, patch });
        return tx;
      },
      delete(ref) {
        ops.push({ kind: "delete", ref });
        return tx;
      }
    };
    const result = await fn(tx);
    for (const op of ops) {
      if (op.kind === "set") await setDocInternal(client, op.ref, op.data, op.options);
      else if (op.kind === "update") await updateDocInternal(client, op.ref, op.patch);
      else await deleteDocInternal(client, op.ref);
    }
    return result;
  });
}

// src/server/pgApi/adminApi.ts
import ExcelJS from "exceljs";

// src/shared/rules.ts
var INSTITUTE_NAME = "Bright Future Computer Training Centre";
var INSTITUTE_CONTACT_PHONE = "9992369151";
var INITIAL_COURSE_DURATIONS_BY_SLUG = {
  "programming-and-logic": "6 months",
  "web-designing": "6 months",
  "web-development": "9 months",
  "full-stack-development": "12 months",
  "artificial-intelligence-ai": "9 months",
  "cyber-security": "18 months",
  "video-editing": "6 months",
  "3d-animation": "6 months"
};
var INITIAL_ADDITIONAL_COURSES = [
  {
    slug: "cca",
    title: "CCA (Certificate in Computer Applications)",
    duration_text: "3 months",
    eligibility: "Basic literacy / school students / beginners",
    short_description: "Fundamental computer literacy, Windows file systems, office productivity documents, spreadsheets, and safe internet workflows.",
    syllabus_highlights: ["Computer Fundamentals & OS", "Word Processing & Formatting", "Spreadsheets & Formulas", "Presentations & Internet Safety"]
  },
  {
    slug: "dca",
    title: "DCA (Diploma in Computer Applications)",
    duration_text: "6 months",
    eligibility: "10th / 12th pass or beginners seeking practical office & computing skills",
    short_description: "Structured six-month diploma spanning computer architecture, office automation suites, relational databases, and introductory web tools.",
    syllabus_highlights: ["Operating Systems & Hardware Basics", "MS Office & LibreOffice Productivity", "Database Fundamentals & SQL Intro", "Internet, Email & Digital Documentation"]
  },
  {
    slug: "tally-with-gst",
    title: "Tally with GST",
    duration_text: "3 months",
    eligibility: "Commerce learners, accounts assistants, and business owners",
    short_description: "Practical computerized accounting, vouchers, inventory control, ledger reconciliation, TDS basics, and GST billing workflows.",
    syllabus_highlights: ["Accounting Principles & Ledgers", "Voucher Entry & Inventory Control", "GST Billing, Returns & Input Credit", "Payroll, Banking & Financial Statements"]
  },
  {
    slug: "adca",
    title: "ADCA (Advanced Diploma in Computer Applications)",
    duration_text: "12 months",
    eligibility: "10th / 12th pass learners aiming for full career-oriented computer training",
    short_description: "Comprehensive one-year diploma covering computing foundations, accounting tools, desktop publishing, web basics, and practical lab projects.",
    syllabus_highlights: ["Complete DCA & Office Automation", "Tally Prime & Accounting Workflows", "Desktop Publishing & Graphic Layout", "Web Design Basics & Programming Intro"]
  },
  {
    slug: "aditsm",
    title: "ADITSM (Advanced Diploma in IT & Systems Management)",
    duration_text: "12 months",
    eligibility: "Students pursuing IT support, hardware networking, and systems administration",
    short_description: "Applied hardware troubleshooting, operating system administration, LAN networking, security hygiene, and systems management lab work.",
    syllabus_highlights: ["PC Hardware Assembly & Diagnostics", "Windows & Linux Systems Administration", "Networking Protocols & Switching Basics", "System Security & Backup Operations"]
  }
];
var DEFAULT_UPI_ID = "8447078126@fam";
var DEFAULT_UPI_PAYEE = INSTITUTE_NAME;
function toPublicCourseSlug(dbSlug) {
  const clean = dbSlug.trim().toLowerCase();
  if (clean === "artificial-intelligence-ai") return "artificial-intelligence";
  return clean;
}
function neutralizeSpreadsheetCell(value) {
  if (value === null || value === void 0) return "";
  const str = String(value).replace(/\0/g, "").trim();
  if (!str) return "";
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}
var STUDENT_IMPORT_TEMPLATE_COLUMNS = [
  {
    key: "fullName",
    header: "Student Name",
    required: true,
    aliases: ["student name", "full name", "name", "student_name", "full_name"]
  },
  {
    key: "studentId",
    header: "Student ID",
    required: false,
    aliases: ["student id", "student_id", "id", "enrollment id", "roll no", "roll number"]
  },
  {
    key: "email",
    header: "Email",
    required: false,
    aliases: ["email", "email address", "e-mail", "student email"]
  },
  {
    key: "phone",
    header: "Mobile Number",
    required: false,
    aliases: ["mobile number", "mobile", "phone", "phone number", "contact", "whatsapp"]
  },
  {
    key: "password",
    header: "Password",
    required: false,
    aliases: ["password", "temp password", "temporary password", "passcode"]
  },
  {
    key: "assignedCourses",
    header: "Assigned Courses",
    required: false,
    aliases: ["assigned courses", "courses", "course", "course list", "assigned_courses"]
  },
  {
    key: "status",
    header: "Account Status",
    required: false,
    aliases: ["account status", "status", "account_status", "state"]
  },
  {
    key: "validFrom",
    header: "Account Start Date",
    required: false,
    aliases: ["account start date", "start date", "valid from", "valid_from"]
  },
  {
    key: "validUntil",
    header: "Account Expiry Date",
    required: false,
    aliases: ["account expiry date", "expiry date", "valid until", "valid_until", "end date"]
  },
  {
    key: "address",
    header: "Address",
    required: false,
    aliases: ["address", "city", "location", "street address"]
  },
  {
    key: "enrollmentDate",
    header: "Enrollment Date",
    required: false,
    aliases: ["enrollment date", "enrolled at", "joined date", "admission date", "enrollment_date"]
  },
  {
    key: "totalFeeInr",
    header: "Total Course Fee",
    required: false,
    aliases: ["total course fee", "course fee", "total fee", "fee", "total_fee"]
  },
  {
    key: "discountInr",
    header: "Discount",
    required: false,
    aliases: ["discount", "scholarship", "fee discount"]
  },
  {
    key: "notes",
    header: "Notes",
    required: false,
    aliases: ["notes", "remarks", "admin notes", "comment"]
  }
];
function suggestColumnMapping(headers) {
  const mapping = {};
  const usedFields = /* @__PURE__ */ new Set();
  for (const rawHeader of headers) {
    const normalized = rawHeader.trim().toLowerCase().replace(/\s+/g, " ");
    let matched = "";
    for (const def of STUDENT_IMPORT_TEMPLATE_COLUMNS) {
      if (usedFields.has(def.key)) continue;
      if (normalized === def.header.toLowerCase() || normalized === def.key.toLowerCase() || def.aliases.includes(normalized)) {
        matched = def.key;
        usedFields.add(def.key);
        break;
      }
    }
    mapping[rawHeader] = matched;
  }
  return mapping;
}
function parseSpreadsheetDate(raw) {
  if (raw === null || raw === void 0 || String(raw).trim() === "") {
    return { valid: true, iso: null };
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return { valid: true, iso: raw.toISOString().slice(0, 10) };
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 2e4 && raw < 8e4) {
    const utcMs = Math.round((raw - 25569) * 86400 * 1e3);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) {
      return { valid: true, iso: d.toISOString().slice(0, 10) };
    }
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const ts = Date.parse(`${s}T00:00:00Z`);
    if (Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === s) {
      return { valid: true, iso: s };
    }
    return { valid: false, iso: null };
  }
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
      const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const ts = Date.parse(`${iso}T00:00:00Z`);
      if (Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === iso) {
        return { valid: true, iso };
      }
    }
    return { valid: false, iso: null };
  }
  return { valid: false, iso: null };
}
function validateMobileNumber(raw) {
  const clean = raw.trim();
  if (!clean) return { valid: true, normalized: null };
  const stripped = clean.replace(/[\s()-]/g, "");
  if (!/^\+?\d{7,15}$/.test(stripped)) {
    return { valid: false, normalized: null };
  }
  return { valid: true, normalized: clean.slice(0, 32) };
}
function validateAndNormalizeImportRows(params) {
  const todayIso = params.todayIso || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const defaultExpiryIso = new Date(Date.parse(`${todayIso}T00:00:00Z`) + 365 * 864e5).toISOString().slice(0, 10);
  const courseLookup = /* @__PURE__ */ new Map();
  for (const c of params.courses) {
    courseLookup.set(String(c.id), { id: c.id, title: c.title });
    courseLookup.set(c.slug.toLowerCase(), { id: c.id, title: c.title });
    courseLookup.set(toPublicCourseSlug(c.slug).toLowerCase(), { id: c.id, title: c.title });
    courseLookup.set(c.title.toLowerCase(), { id: c.id, title: c.title });
  }
  const dbByStudentId = /* @__PURE__ */ new Map();
  const dbByEmail = /* @__PURE__ */ new Map();
  for (const s of params.existingStudents) {
    dbByStudentId.set(s.student_id.trim().toUpperCase(), { id: s.id, email: s.email });
    if (s.email && s.email.trim()) {
      dbByEmail.set(s.email.trim().toLowerCase(), { id: s.id, student_id: s.student_id });
    }
  }
  const seenStudentIdsInFile = /* @__PURE__ */ new Map();
  const seenEmailsInFile = /* @__PURE__ */ new Map();
  return params.rawRows.map(({ rowNumber, cells }) => {
    const mapped = {};
    const rawStrings = {};
    for (const [colName, val] of Object.entries(cells)) {
      const cleanStr = neutralizeSpreadsheetCell(val);
      rawStrings[colName] = cleanStr;
      const targetKey = params.columnMapping[colName];
      if (targetKey) {
        mapped[targetKey] = val;
      }
    }
    const errors = [];
    const warnings = [];
    const fullName = neutralizeSpreadsheetCell(mapped.fullName).replace(/^'/, "");
    if (fullName.length < 2) {
      errors.push("Student Name is required (minimum 2 characters).");
    }
    const rawStudentId = neutralizeSpreadsheetCell(mapped.studentId).replace(/^'/, "").toUpperCase();
    if (rawStudentId && !/^[A-Z0-9_-]{3,40}$/.test(rawStudentId)) {
      errors.push(`Student ID "${rawStudentId}" may only contain letters, numbers, hyphens, or underscores (3-40 chars).`);
    }
    const rawEmail = neutralizeSpreadsheetCell(mapped.email).replace(/^'/, "").toLowerCase();
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      errors.push(`Invalid email address "${rawEmail}".`);
    }
    const rawPhone = neutralizeSpreadsheetCell(mapped.phone).replace(/^'/, "");
    const phoneCheck = validateMobileNumber(rawPhone);
    if (!phoneCheck.valid) {
      errors.push(`Invalid mobile number "${rawPhone}" (expected 7-15 digits).`);
    }
    const rawPassword = mapped.password !== void 0 && mapped.password !== null ? String(mapped.password).trim() : "";
    if (rawPassword && rawPassword.length < 8) {
      errors.push("Provided Password must be at least 8 characters long (or leave blank to auto-generate).");
    }
    const rawCoursesStr = neutralizeSpreadsheetCell(mapped.assignedCourses).replace(/^'/, "");
    const assignedCourseIds = [];
    const assignedCourseTitles = [];
    if (rawCoursesStr) {
      const tokens = rawCoursesStr.split(/[;|,]+/).map((t) => t.trim()).filter(Boolean);
      for (const tok of tokens) {
        const hit = courseLookup.get(tok.toLowerCase());
        if (!hit) {
          errors.push(`Unknown course "${tok}".`);
        } else if (!assignedCourseIds.includes(hit.id)) {
          assignedCourseIds.push(hit.id);
          assignedCourseTitles.push(hit.title);
        }
      }
    }
    const startParsed = parseSpreadsheetDate(mapped.validFrom);
    if (!startParsed.valid) {
      errors.push(`Invalid Account Start Date "${String(mapped.validFrom)}". Use YYYY-MM-DD.`);
    }
    const expiryParsed = parseSpreadsheetDate(mapped.validUntil);
    if (!expiryParsed.valid) {
      errors.push(`Invalid Account Expiry Date "${String(mapped.validUntil)}". Use YYYY-MM-DD.`);
    }
    const enrollParsed = parseSpreadsheetDate(mapped.enrollmentDate);
    if (!enrollParsed.valid) {
      errors.push(`Invalid Enrollment Date "${String(mapped.enrollmentDate)}". Use YYYY-MM-DD.`);
    }
    const validFrom = startParsed.iso || todayIso;
    const validUntil = expiryParsed.iso || defaultExpiryIso;
    if (startParsed.valid && expiryParsed.valid && validFrom > validUntil) {
      errors.push(`Account Start Date (${validFrom}) cannot be after Expiry Date (${validUntil}).`);
    }
    const rawStatus = neutralizeSpreadsheetCell(mapped.status).replace(/^'/, "").toLowerCase();
    let status = "active";
    let archived = false;
    if (rawStatus) {
      if (rawStatus === "active") {
        status = "active";
      } else if (rawStatus === "inactive" || rawStatus === "deactivated" || rawStatus === "suspended") {
        status = "inactive";
      } else if (rawStatus === "archived") {
        status = "inactive";
        archived = true;
      } else {
        errors.push(`Invalid Account Status "${rawStatus}" (use active, inactive, or archived).`);
      }
    }
    const rawFee = neutralizeSpreadsheetCell(mapped.totalFeeInr).replace(/^'/, "").replace(/[,₹\s]/g, "");
    let totalFeeInr = null;
    if (rawFee) {
      const n = Number(rawFee);
      if (!Number.isFinite(n) || n < 0 || n > 1e7) {
        errors.push(`Invalid Total Course Fee "${rawFee}".`);
      } else {
        totalFeeInr = Math.round(n);
      }
    }
    const rawDiscount = neutralizeSpreadsheetCell(mapped.discountInr).replace(/^'/, "").replace(/[,₹\s]/g, "");
    let discountInr = null;
    if (rawDiscount) {
      const n = Number(rawDiscount);
      if (!Number.isFinite(n) || n < 0 || n > 1e7) {
        errors.push(`Invalid Discount "${rawDiscount}".`);
      } else {
        discountInr = Math.round(n);
      }
    }
    if (totalFeeInr !== null && discountInr !== null && discountInr > totalFeeInr) {
      errors.push(`Discount (${discountInr}) cannot exceed Total Course Fee (${totalFeeInr}).`);
    }
    let isDuplicate = false;
    if (rawStudentId) {
      const prevRow = seenStudentIdsInFile.get(rawStudentId);
      if (prevRow !== void 0) {
        errors.push(`Duplicate Student ID "${rawStudentId}" in file (first seen at row ${prevRow}).`);
        isDuplicate = true;
      } else {
        seenStudentIdsInFile.set(rawStudentId, rowNumber);
      }
    }
    if (rawEmail) {
      const prevEmailRow = seenEmailsInFile.get(rawEmail);
      if (prevEmailRow !== void 0) {
        errors.push(`Duplicate Email "${rawEmail}" in file (first seen at row ${prevEmailRow}).`);
        isDuplicate = true;
      } else {
        seenEmailsInFile.set(rawEmail, rowNumber);
      }
    }
    const dbMatchId = rawStudentId ? dbByStudentId.get(rawStudentId) : void 0;
    const dbMatchEmail = rawEmail ? dbByEmail.get(rawEmail) : void 0;
    if (dbMatchEmail && (!dbMatchId || dbMatchEmail.id !== dbMatchId.id)) {
      errors.push(`Email "${rawEmail}" already belongs to existing student ${dbMatchEmail.student_id}.`);
      isDuplicate = true;
    }
    if (dbMatchId && !isDuplicate) {
      warnings.push(`Matches existing student ${rawStudentId}; will update if Update mode is selected, or skip in Add-only mode.`);
    }
    if (!rawStudentId) {
      warnings.push("Blank Student ID will be auto-generated.");
    }
    if (!rawPassword && !dbMatchId) {
      warnings.push("Blank Password will be securely auto-generated.");
    }
    const rowStatus = isDuplicate ? "duplicate" : errors.length > 0 ? "invalid" : dbMatchId ? "valid_update" : "valid_new";
    const address = neutralizeSpreadsheetCell(mapped.address).replace(/^'/, "") || null;
    const notes = neutralizeSpreadsheetCell(mapped.notes).replace(/^'/, "") || null;
    return {
      rowNumber,
      raw: rawStrings,
      normalized: {
        rowNumber,
        studentId: rawStudentId,
        fullName,
        email: rawEmail || null,
        phone: phoneCheck.normalized,
        password: rawPassword || null,
        assignedCourseIds,
        assignedCourseTitles,
        status,
        archived,
        validFrom,
        validUntil,
        address: address ? address.slice(0, 300) : null,
        enrollmentDate: enrollParsed.iso,
        totalFeeInr,
        discountInr,
        notes: notes ? notes.slice(0, 500) : null
      },
      rowStatus,
      existingStudentIdDb: dbMatchId ? dbMatchId.id : null,
      errors,
      warnings
    };
  });
}

// src/server/pgApi/auth.ts
import crypto2 from "node:crypto";

// src/server/pgApi/collections.ts
var COLLECTIONS = {
  admins: "admins",
  adminSettings: "adminSettings",
  counters: "counters",
  students: "students",
  studentCodes: "studentCodes",
  courses: "courses",
  additionalCourses: "additionalCourses",
  roadmaps: "roadmaps",
  modules: "modules",
  lessons: "lessons",
  notes: "notes",
  enrollments: "enrollments",
  lessonProgress: "lessonProgress",
  roadmapProgress: "roadmapProgress",
  assignments: "assignments",
  submissions: "submissions",
  exams: "exams",
  examAttempts: "examAttempts",
  examSessions: "examSessions",
  fees: "fees",
  feeAdjustments: "feeAdjustments",
  feeInstallments: "feeInstallments",
  payments: "payments",
  noteEntitlements: "noteEntitlements",
  noteState: "noteState",
  projects: "projects",
  projectBriefs: "projectBriefs",
  resources: "resources",
  glossary: "glossary",
  careerGuides: "careerGuides",
  studyPlans: "studyPlans",
  branches: "branches",
  batches: "batches",
  batchStudents: "batchStudents",
  attendance: "attendance",
  idCards: "idCards",
  certificates: "certificates",
  admissionEnquiries: "admissionEnquiries",
  franchiseInquiries: "franchiseInquiries",
  contactInquiries: "contactInquiries",
  gallery: "gallery",
  announcements: "announcements",
  notifications: "notifications",
  auditLogs: "auditLogs",
  contentVersions: "contentVersions",
  aiDrafts: "aiDrafts",
  importHistory: "importHistory",
  retainedFinancialRecords: "retainedFinancialRecords"
};

// src/server/pgApi/helpers.ts
function nowIso() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function normalizeCode(raw) {
  return String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
}
function safeSlug(raw) {
  return String(raw || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);
}
function safeDocId(raw) {
  const clean = String(raw || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
  return clean || `doc_${Date.now()}`;
}
function generateClientNumericId() {
  return Date.now() * 1e3 + Math.floor(Math.random() * 999);
}
async function nextAdminNumericId(counterName) {
  const ref = doc(db, COLLECTIONS.counters, safeDocId(counterName));
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists() ? Number(snap.data().value || 0) : 0;
    const next = current + 1;
    tx.set(ref, { value: next });
    return next;
  });
}
function cleanForFirestore(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== void 0) out[k] = v;
  }
  return out;
}
function withTimestamps(data, isCreate = true) {
  const cleaned = cleanForFirestore(data);
  const iso = nowIso();
  if (isCreate && !cleaned.created_at) {
    cleaned.created_at = iso;
  }
  cleaned.updated_at = iso;
  cleaned._server_updated_at = serverTimestamp();
  if (isCreate) {
    cleaned._server_created_at = serverTimestamp();
  }
  return cleaned;
}
function safeJsonParse(value, fallback) {
  if (value === null || value === void 0) return fallback;
  if (typeof value === "object") return value;
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed);
  } catch {
    return fallback;
  }
}
function computeDaysRemaining(validUntil) {
  if (!validUntil) return 0;
  const end = new Date(validUntil).getTime();
  if (!Number.isFinite(end)) return 0;
  const diff = Math.ceil((end - Date.now()) / (1e3 * 60 * 60 * 24));
  return Math.max(0, diff);
}
function isExpiredDate(validUntil) {
  if (!validUntil) return false;
  const end = (/* @__PURE__ */ new Date(`${validUntil.slice(0, 10)}T23:59:59.999Z`)).getTime();
  if (!Number.isFinite(end)) return false;
  return Date.now() > end;
}
function csvEscape(value) {
  const s = value === null || value === void 0 ? "" : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
function buildCsvBlob(headers, rows) {
  const lines = [
    headers.map(csvEscape).join(","),
    ...rows.map((r) => r.map(csvEscape).join(","))
  ];
  return new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
}
function parseCsvText(csv) {
  const lines = csv.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const splitLine = (line) => {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]);
  return lines.slice(1).map((line) => {
    const vals = splitLine(line);
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = vals[idx] ?? "";
    });
    return row;
  });
}
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function dataUrlToBlob(dataUrl, fallbackMime = "application/octet-stream") {
  const parts = dataUrl.split(",");
  if (parts.length < 2) {
    return { blob: new Blob([dataUrl], { type: fallbackMime }), mimeType: fallbackMime };
  }
  const meta = parts[0];
  const base64 = parts.slice(1).join(",");
  const mimeMatch = meta.match(/^data:([^;]+);base64/i);
  const mimeType = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = Buffer.from(base64, "base64");
  return { blob: new Blob([binary], { type: mimeType }), mimeType };
}
function makePrintableHtmlBlob(title, bodyHtml) {
  const safeTitle = escapeHtml(title);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #142B50; margin: 32px; line-height: 1.5; }
  h1 { margin: 0 0 8px; font-size: 22px; border-bottom: 2px solid #D6AD55; padding-bottom: 8px; }
  .meta { font-size: 12px; color: #5f6672; margin-bottom: 20px; }
  .card { border: 1px solid #d9d6cc; border-radius: 12px; padding: 18px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { border: 1px solid #e2dfd7; padding: 8px 10px; text-align: left; }
  th { background: #f6f5f1; }
  @media print { button { display: none; } }
</style>
</head>
<body>
  <h1>${safeTitle}</h1>
  <div class="meta">Bright Future Computer Training Centre \xB7 Contact: 9992369151 \xB7 Generated ${escapeHtml((/* @__PURE__ */ new Date()).toLocaleString())}</div>
  ${bodyHtml}
  <p style="margin-top:24px"><button onclick="window.print()">Print / Save as PDF</button></p>
</body>
</html>`;
  return new Blob([html], { type: "text/html;charset=utf-8" });
}
function parseNumberId(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function randomToken(prefix = "BF") {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 12; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${out}`;
}

// src/server/pgApi/auth.ts
var SESSION_COOKIE_NAME = "bf_pg_session";
var DEFAULT_ADMIN_EMAIL = "devilkashyup@gmail.com";
function constantTimeTextEqual(a, b) {
  const hashA = crypto2.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto2.createHash("sha256").update(b, "utf8").digest();
  return crypto2.timingSafeEqual(hashA, hashB);
}
function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}
function extractTokenFromRequest(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const t = authHeader.slice(7).trim();
    if (t) return { token: t, viaCookie: false };
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}
function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/",
    "Max-Age=43200",
    secure ? "SameSite=None" : "SameSite=Lax"
  ];
  if (secure) {
    attrs.push("Secure", "Partitioned");
  }
  res.setHeader("Set-Cookie", attrs.join("; "));
}
function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "HttpOnly",
    "Path=/",
    "Max-Age=0",
    secure ? "SameSite=None" : "SameSite=Lax"
  ];
  if (secure) {
    attrs.push("Secure", "Partitioned");
  }
  res.setHeader("Set-Cookie", attrs.join("; "));
}
function getEnvAdminOverride() {
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";
  if (password && password.length >= 6) {
    return { email: email || DEFAULT_ADMIN_EMAIL.toLowerCase(), password };
  }
  return null;
}
async function getAdminStatus() {
  if (getEnvAdminOverride()) {
    return { needsSetup: false, adminEmailHint: process.env.ADMIN_EMAIL?.trim() || DEFAULT_ADMIN_EMAIL };
  }
  const res = await queryPg(
    `SELECT COUNT(*)::text AS cnt FROM auth_credentials WHERE role = 'admin' AND status = 'active'`
  );
  const count = Number(res.rows[0]?.cnt || 0);
  return {
    needsSetup: count === 0,
    adminEmailHint: DEFAULT_ADMIN_EMAIL
  };
}
async function claimFirstAdmin(emailRaw, nameRaw, password) {
  if (getEnvAdminOverride()) {
    throw new Error("Admin credentials are already configured via environment secrets.");
  }
  const email = String(emailRaw || "").trim().toLowerCase();
  if (!email || !email.includes("@")) throw new Error("Enter a valid administrator email address.");
  if (!password || password.length < 8) throw new Error("Choose a password of at least 8 characters.");
  const name = String(nameRaw || "Institute Administrator").trim() || "Institute Administrator";
  const status = await getAdminStatus();
  if (!status.needsSetup) {
    throw new Error("An administrator account has already been configured. Please sign in.");
  }
  const hash = hashPassword(password);
  const row = await withPgTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(728391045)`);
    const existing = await client.query(
      `SELECT COUNT(*)::text AS cnt FROM auth_credentials WHERE role = 'admin' AND status = 'active'`
    );
    if (Number(existing.rows[0]?.cnt || 0) > 0) {
      throw new Error("An administrator account has already been configured. Please sign in.");
    }
    const inserted = await client.query(
      `INSERT INTO auth_credentials (role, identifier, email, password_hash, display_name, admin_role, status, must_change_password)
       VALUES ('admin', $1, $1, $2, $3, 'super_admin', 'active', FALSE)
       ON CONFLICT (role, identifier) DO NOTHING
       RETURNING *`,
      [email, hash, name]
    );
    if (inserted.rows.length === 0) {
      throw new Error("An administrator account already exists. Please sign in.");
    }
    return inserted.rows[0];
  });
  const adminId = Number(row.id);
  await setDoc(
    doc(
      { kind: "postgres" },
      COLLECTIONS.admins,
      safeDocId(email.replace(/[^a-zA-Z0-9]/g, "_"))
    ),
    withTimestamps({
      id: adminId,
      email,
      name,
      role: "super_admin",
      status: "active"
    })
  );
  const admin = {
    uid: `admin_${adminId}`,
    id: adminId,
    email,
    name,
    role: "super_admin"
  };
  const token = createSessionToken({ sub: adminId, role: "admin", identifier: email });
  return { token, admin };
}
async function loginAdmin(emailRaw, password) {
  const email = String(emailRaw || "").trim().toLowerCase();
  if (!email || !password) throw new Error("Enter your administrator email and password.");
  const res = await queryPg(
    `SELECT * FROM auth_credentials WHERE role = 'admin' AND (LOWER(identifier) = $1 OR LOWER(email) = $1) LIMIT 1`,
    [email]
  );
  if (res.rows.length === 0) {
    const countRes = await queryPg(
      `SELECT COUNT(*)::text AS cnt FROM auth_credentials WHERE role = 'admin' AND status = 'active'`
    );
    const hasDbAdmins = Number(countRes.rows[0]?.cnt || 0) > 0;
    const envOverride = !hasDbAdmins ? getEnvAdminOverride() : null;
    if (envOverride && email === envOverride.email && constantTimeTextEqual(password, envOverride.password)) {
      const admin2 = {
        uid: "admin_env",
        id: 1,
        email,
        name: "Bright Future Admin",
        role: "super_admin"
      };
      const token2 = createSessionToken({ sub: 1, role: "admin", identifier: email });
      return { token: token2, admin: admin2 };
    }
    throw new Error("Invalid administrator email or password.");
  }
  const row = res.rows[0];
  if (String(row.status).toLowerCase() !== "active") {
    throw new Error("This administrator account is inactive.");
  }
  if (!verifyPassword(password, row.password_hash)) {
    throw new Error("Invalid administrator email or password.");
  }
  const adminId = Number(row.id);
  const admin = {
    uid: `admin_${adminId}`,
    id: adminId,
    email: row.email || row.identifier,
    name: row.display_name || "Administrator",
    role: row.admin_role || "admin"
  };
  const token = createSessionToken({ sub: adminId, role: "admin", identifier: admin.email });
  return { token, admin };
}
async function provisionStudentCredential(studentPk, studentCode, emailRaw, password, fullName, mustChangePassword = true) {
  const code = normalizeCode(studentCode);
  const cleanEmail = emailRaw && emailRaw.includes("@") ? emailRaw.trim().toLowerCase() : null;
  const identifier = cleanEmail || code.toLowerCase();
  const hash = hashPassword(password);
  await queryPg(
    `INSERT INTO auth_credentials (role, identifier, email, password_hash, display_name, student_pk, status, must_change_password)
     VALUES ('student', $1, $2, $3, $4, $5, 'active', $6)
     ON CONFLICT (role, identifier)
     DO UPDATE SET
       email = COALESCE(EXCLUDED.email, auth_credentials.email),
       password_hash = EXCLUDED.password_hash,
       display_name = EXCLUDED.display_name,
       student_pk = EXCLUDED.student_pk,
       status = 'active',
       must_change_password = EXCLUDED.must_change_password,
       updated_at = NOW()`,
    [identifier, cleanEmail, hash, fullName, studentPk, mustChangePassword]
  );
  return { uid: `student_${studentPk}`, email: cleanEmail || "" };
}
async function setStudentPasswordByAdmin(studentPk, newPassword) {
  if (!newPassword || newPassword.length < 6) {
    throw new Error("Temporary password must be at least 6 characters.");
  }
  const hash = hashPassword(newPassword);
  const updated = await queryPg(
    `UPDATE auth_credentials SET password_hash = $1, must_change_password = TRUE, updated_at = NOW() WHERE role = 'student' AND student_pk = $2 RETURNING id`,
    [hash, studentPk]
  );
  if (updated.rows.length === 0) {
    const snap = await getDoc(doc({ kind: "postgres" }, COLLECTIONS.students, safeDocId(String(studentPk))));
    if (!snap.exists()) throw new Error("Student record not found.");
    const sd = snap.data();
    await provisionStudentCredential(
      studentPk,
      String(sd.student_id || studentPk),
      sd.email ? String(sd.email) : null,
      newPassword,
      String(sd.full_name || "Student"),
      true
    );
  }
}
async function loginStudent(identifierRaw, password) {
  const trimmed = String(identifierRaw || "").trim();
  if (!trimmed || !password) throw new Error("Enter your Student ID or email and password.");
  const lower = trimmed.toLowerCase();
  const code = normalizeCode(trimmed);
  let studentDoc = null;
  let cred = null;
  const credRes = await queryPg(
    `SELECT * FROM auth_credentials WHERE role = 'student' AND (LOWER(identifier) = $1 OR LOWER(email) = $1 OR UPPER(identifier) = $2) LIMIT 1`,
    [lower, code]
  );
  if (credRes.rows.length > 0) {
    cred = credRes.rows[0];
  } else {
    const codeSnap = code ? await getDoc(doc({ kind: "postgres" }, COLLECTIONS.studentCodes, safeDocId(code))) : null;
    if (codeSnap?.exists()) {
      const spk2 = Number(codeSnap.data().student_pk || 0);
      if (spk2 > 0) {
        const byPk = await queryPg(
          `SELECT * FROM auth_credentials WHERE role = 'student' AND student_pk = $1 LIMIT 1`,
          [spk2]
        );
        if (byPk.rows.length > 0) cred = byPk.rows[0];
      }
    }
  }
  if (!cred || !verifyPassword(password, cred.password_hash)) {
    throw new Error("Invalid Student ID/email or password.");
  }
  const spk = Number(cred.student_pk || 0);
  if (spk > 0) {
    const snap = await getDoc(doc({ kind: "postgres" }, COLLECTIONS.students, safeDocId(String(spk))));
    if (snap.exists()) studentDoc = snap.data();
  }
  if (!studentDoc) {
    const q = await getDocs(
      query(collection({ kind: "postgres" }, COLLECTIONS.students), where("email", "==", lower), limit(1))
    );
    if (!q.empty) studentDoc = q.docs[0].data();
  }
  if (!studentDoc) {
    throw new Error("Student profile was not found. Contact administration.");
  }
  if (studentDoc.archived_at) {
    throw new Error("This student account has been archived. Contact administration to restore access.");
  }
  const st = String(studentDoc.status || "active").toLowerCase();
  if (st !== "active") {
    throw new Error(`This student account is currently ${st}. Contact administration.`);
  }
  if (isExpiredDate(studentDoc.valid_until ? String(studentDoc.valid_until) : null)) {
    throw new Error("This student account validity period has expired. Contact administration to renew.");
  }
  const studentIdNum = Number(studentDoc.id || spk);
  const profile = {
    ...studentDoc,
    id: studentIdNum,
    must_change_password: cred.must_change_password ? 1 : Number(studentDoc.must_change_password || 0),
    days_remaining: computeDaysRemaining(studentDoc.valid_until ? String(studentDoc.valid_until) : null)
  };
  const token = createSessionToken({
    sub: studentIdNum,
    role: "student",
    identifier: String(studentDoc.student_id || lower)
  });
  return { token, student: profile };
}
async function updatePortalPasswordPg(session, currentPassword, newPassword) {
  if (!newPassword || newPassword.length < 8) {
    throw new Error("New password must be at least 8 characters long.");
  }
  if (session.role === "admin") {
    if (getEnvAdminOverride()) {
      throw new Error("Admin password is managed by server environment secrets.");
    }
    const res2 = await queryPg(
      `SELECT * FROM auth_credentials WHERE role = 'admin' AND id = $1 LIMIT 1`,
      [session.sub]
    );
    if (res2.rows.length === 0) throw new Error("Admin account not found.");
    if (!verifyPassword(currentPassword, res2.rows[0].password_hash)) {
      throw new Error("Current password is incorrect.");
    }
    await queryPg(
      `UPDATE auth_credentials SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
      [hashPassword(newPassword), session.sub]
    );
    return;
  }
  const res = await queryPg(
    `SELECT * FROM auth_credentials WHERE role = 'student' AND student_pk = $1 LIMIT 1`,
    [session.sub]
  );
  if (res.rows.length === 0) throw new Error("Student login account not found.");
  if (!verifyPassword(currentPassword, res.rows[0].password_hash)) {
    throw new Error("Current password is incorrect.");
  }
  await queryPg(
    `UPDATE auth_credentials SET password_hash = $1, must_change_password = FALSE, updated_at = NOW() WHERE id = $2`,
    [hashPassword(newPassword), res.rows[0].id]
  );
  const snap = await getDoc(doc({ kind: "postgres" }, COLLECTIONS.students, safeDocId(String(session.sub))));
  if (snap.exists()) {
    await setDoc(
      doc({ kind: "postgres" }, COLLECTIONS.students, safeDocId(String(session.sub))),
      { must_change_password: 0, updated_at: nowIso() },
      { merge: true }
    );
  }
}
async function resolveAdminContextFromSession(session) {
  if (session.role !== "admin") return null;
  const envOverride = getEnvAdminOverride();
  if (envOverride && session.identifier.toLowerCase() === envOverride.email) {
    return {
      uid: "admin_env",
      id: 1,
      email: envOverride.email,
      name: "Bright Future Admin",
      role: "super_admin"
    };
  }
  const res = await queryPg(
    `SELECT * FROM auth_credentials WHERE role = 'admin' AND id = $1 LIMIT 1`,
    [session.sub]
  );
  if (res.rows.length === 0 || String(res.rows[0].status).toLowerCase() !== "active") return null;
  const row = res.rows[0];
  return {
    uid: `admin_${row.id}`,
    id: Number(row.id),
    email: row.email || row.identifier,
    name: row.display_name || "Administrator",
    role: row.admin_role || "admin"
  };
}
async function resolveStudentContextFromSession(session) {
  if (session.role !== "student") return null;
  const docId = safeDocId(String(session.sub));
  const snap = await getDoc(doc({ kind: "postgres" }, COLLECTIONS.students, docId));
  if (!snap.exists()) return null;
  const sd = snap.data();
  if (sd.archived_at || String(sd.status || "active").toLowerCase() !== "active") return null;
  if (isExpiredDate(sd.valid_until ? String(sd.valid_until) : null)) return null;
  const credRes = await queryPg(
    `SELECT must_change_password FROM auth_credentials WHERE role = 'student' AND student_pk = $1 LIMIT 1`,
    [session.sub]
  );
  const profile = {
    ...sd,
    id: Number(sd.id || session.sub),
    must_change_password: credRes.rows[0]?.must_change_password ? 1 : Number(sd.must_change_password || 0),
    days_remaining: computeDaysRemaining(sd.valid_until ? String(sd.valid_until) : null)
  };
  return {
    uid: String(sd.authUid || `student_${session.sub}`),
    docId,
    profile
  };
}
function verifySessionFromReq(req) {
  const { token } = extractTokenFromRequest(req);
  if (!token) return null;
  return verifySessionToken(token);
}
function hasSafeOriginForCookieMutation(req) {
  const { viaCookie } = extractTokenFromRequest(req);
  if (!viaCookie) return true;
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return true;
  if (req.headers["x-requested-with"]) return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

// src/server/pgApi/storageAdapter.ts
var MAX_INLINE_FILE_BYTES = 4 * 1024 * 1024;
var ALLOWED_UPLOAD_TYPES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/zip",
  "application/x-zip-compressed"
]);
async function storeFileSafely(file, _folder) {
  const rawMime = (file.type || "application/octet-stream").toLowerCase();
  const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  if (!ALLOWED_UPLOAD_TYPES.has(rawMime)) {
    throw new Error(`Unsupported file type "${rawMime}" for "${file.name}". Allowed: images, PDF, TXT, CSV, ZIP.`);
  }
  if (file.size > MAX_INLINE_FILE_BYTES) {
    throw new Error(
      `File "${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Direct uploads must be 4 MB or smaller.`
    );
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const base64 = buffer.toString("base64");
  return {
    mode: "postgres_inline",
    url: `data:${mime};base64,${base64}`,
    fileName: file.name,
    mimeType: mime,
    fileSize: file.size
  };
}

// src/server/pgApi/adminSimsApi.ts
async function readAll(coll, max = 500) {
  const snap = await getDocs(query(collection(db, coll), limit(max)));
  return snap.docs.map((d) => ({ _docId: d.id, ...d.data() }));
}
async function findById(coll, id) {
  const direct = await getDoc(doc(db, coll, safeDocId(String(id))));
  if (direct.exists()) return { docId: direct.id, data: direct.data() };
  const q = await getDocs(query(collection(db, coll), where("id", "==", id), limit(1)));
  if (q.empty) return null;
  return { docId: q.docs[0].id, data: q.docs[0].data() };
}
async function handleAdminSimsFirestore(path2, method, params, body, formData, adminCtx) {
  const isSimsPath = path2.startsWith("/api/admin/site-config") || path2.startsWith("/api/admin/additional-courses") || path2.startsWith("/api/admin/branches") || path2.startsWith("/api/admin/batches") || path2.startsWith("/api/admin/attendance") || path2.startsWith("/api/admin/id-cards") || path2.startsWith("/api/admin/certificates") || path2.startsWith("/api/admin/admissions") || path2.startsWith("/api/admin/franchise-inquiries") || path2.startsWith("/api/admin/gallery") || path2.startsWith("/api/admin/staff") || path2.startsWith("/api/admin/reports");
  if (!isSimsPath) return { handled: false };
  const admin = adminCtx;
  const actor = admin.email;
  if (path2 === "/api/admin/site-config" && method === "GET") {
    const snap = await getDoc(doc(db, COLLECTIONS.adminSettings, "site_config"));
    const site = snap.exists() ? safeJsonParse(snap.data().value, {}) : {};
    return { handled: true, data: { site } };
  }
  if (path2 === "/api/admin/site-config" && method === "PUT") {
    const savedSite = body.site || body;
    await setDoc(doc(db, COLLECTIONS.adminSettings, "site_config"), {
      key: "site_config",
      value: JSON.stringify(savedSite),
      updated_at: nowIso()
    });
    return { handled: true, data: { ok: true, site: savedSite } };
  }
  if (path2 === "/api/admin/additional-courses" && method === "GET") {
    const list = await readAll(COLLECTIONS.additionalCourses, 100);
    return { handled: true, data: { additionalCourses: list.sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)) } };
  }
  if (path2 === "/api/admin/additional-courses" && method === "POST") {
    const id = await nextAdminNumericId(COLLECTIONS.additionalCourses);
    const title = String(body.title || "").trim();
    if (!title) throw new Error("Title is required.");
    await setDoc(
      doc(db, COLLECTIONS.additionalCourses, safeDocId(String(id))),
      withTimestamps({
        ...body,
        id,
        slug: safeSlug(String(body.slug || title)),
        title,
        is_published: Number(body.is_published ?? 1),
        sort_order: Number(body.sort_order || id)
      })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const addlMatch = path2.match(/^\/api\/admin\/additional-courses\/(\d+)$/);
  if (addlMatch) {
    const found = await findById(COLLECTIONS.additionalCourses, parseNumberId(addlMatch[1]));
    if (!found) throw new Error("Additional course not found.");
    if (method === "PUT") {
      await updateDoc(doc(db, COLLECTIONS.additionalCourses, found.docId), withTimestamps(body, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === "DELETE") {
      await deleteDoc(doc(db, COLLECTIONS.additionalCourses, found.docId));
      return { handled: true, data: { ok: true } };
    }
  }
  if (path2 === "/api/admin/branches" && method === "GET") {
    return { handled: true, data: { branches: await readAll(COLLECTIONS.branches, 100) } };
  }
  if (path2 === "/api/admin/branches" && method === "POST") {
    const id = await nextAdminNumericId(COLLECTIONS.branches);
    await setDoc(
      doc(db, COLLECTIONS.branches, safeDocId(String(id))),
      withTimestamps({
        ...body,
        id,
        branch_code: String(body.branch_code || `BR-${id}`).toUpperCase(),
        is_public: Number(body.is_public ?? 1),
        status: String(body.status || "active")
      })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const brMatch = path2.match(/^\/api\/admin\/branches\/(\d+)$/);
  if (brMatch) {
    const found = await findById(COLLECTIONS.branches, parseNumberId(brMatch[1]));
    if (!found) throw new Error("Branch not found.");
    if (method === "PUT") {
      await updateDoc(doc(db, COLLECTIONS.branches, found.docId), withTimestamps(body, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === "DELETE") {
      await deleteDoc(doc(db, COLLECTIONS.branches, found.docId));
      return { handled: true, data: { ok: true } };
    }
  }
  if (path2 === "/api/admin/batches" && method === "GET") {
    const [batches, courses, batchStudents] = await Promise.all([
      readAll(COLLECTIONS.batches, 200),
      readAll(COLLECTIONS.courses, 100),
      readAll(COLLECTIONS.batchStudents, 500)
    ]);
    const cMap = new Map(courses.map((c) => [Number(c.id), c]));
    return {
      handled: true,
      data: {
        batches: batches.map((b) => ({
          ...b,
          course_title: cMap.get(Number(b.course_id))?.title || "Course",
          student_count: batchStudents.filter((bs) => Number(bs.batch_id) === Number(b.id)).length
        }))
      }
    };
  }
  if (path2 === "/api/admin/batches" && method === "POST") {
    const id = await nextAdminNumericId(COLLECTIONS.batches);
    await setDoc(
      doc(db, COLLECTIONS.batches, safeDocId(String(id))),
      withTimestamps({
        ...body,
        id,
        course_id: Number(body.course_id || 0),
        batch_code: String(body.batch_code || `BAT-${id}`).toUpperCase(),
        status: String(body.status || "active")
      })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const batchAssignMatch = path2.match(/^\/api\/admin\/batches\/(\d+)\/students$/);
  if (batchAssignMatch && method === "POST") {
    const batchId = parseNumberId(batchAssignMatch[1]);
    const foundBatch = await findById(COLLECTIONS.batches, batchId);
    if (!foundBatch) throw new Error("Batch not found.");
    const studentIds = Array.isArray(body.studentIds) ? body.studentIds.map(Number) : [];
    const batch = writeBatch(db);
    for (const sid of studentIds) {
      const s = await findById(COLLECTIONS.students, sid);
      batch.set(
        doc(db, COLLECTIONS.batchStudents, `${batchId}_${sid}`),
        withTimestamps({
          id: batchId * 1e4 + sid,
          batch_id: batchId,
          student_id: sid,
          course_id: Number(foundBatch.data.course_id || 0),
          ownerUid: String(s?.data.authUid || ""),
          assigned_at: nowIso()
        })
      );
    }
    await batch.commit();
    return { handled: true, data: { ok: true, count: studentIds.length } };
  }
  const batchExportMatch = path2.match(/^\/api\/admin\/batches\/(\d+)\/export$/);
  if (batchExportMatch && method === "GET") {
    const batchId = parseNumberId(batchExportMatch[1]);
    const [bs, students] = await Promise.all([readAll(COLLECTIONS.batchStudents, 500), readAll(COLLECTIONS.students, 500)]);
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const assigned = bs.filter((x) => Number(x.batch_id) === batchId).map((x) => sMap.get(Number(x.student_id))).filter(Boolean);
    const blob = buildCsvBlob(
      ["Student ID", "Full Name", "Email", "Phone"],
      assigned.map((s) => [s.student_id, s.full_name, s.email, s.phone])
    );
    return { handled: true, blob: { blob, contentType: "text/csv;charset=utf-8", filename: `Batch_${batchId}_Students.csv` } };
  }
  const batchMatch = path2.match(/^\/api\/admin\/batches\/(\d+)$/);
  if (batchMatch && method === "PUT") {
    const found = await findById(COLLECTIONS.batches, parseNumberId(batchMatch[1]));
    if (!found) throw new Error("Batch not found.");
    await updateDoc(doc(db, COLLECTIONS.batches, found.docId), withTimestamps(body, false));
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/attendance" && method === "GET") {
    const courseId = Number(params.get("courseId") || 0);
    const batchId = Number(params.get("batchId") || 0);
    const date = params.get("date") || "";
    const monthPrefix = date ? date.slice(0, 7) : "";
    const [all, students, enrollments, batchStudents] = await Promise.all([
      readAll(COLLECTIONS.attendance, 1e3),
      readAll(COLLECTIONS.students, 500),
      readAll(COLLECTIONS.enrollments, 1e3),
      batchId ? readAll(COLLECTIONS.batchStudents, 500) : Promise.resolve([])
    ]);
    const filtered = all.filter(
      (a) => (!courseId || Number(a.course_id) === courseId) && (!date || a.attendance_date === date)
    );
    const activeEnrollments = enrollments.filter(
      (e) => String(e.enrollment_status || "active").toLowerCase() !== "removed" && (!courseId || Number(e.course_id) === courseId)
    );
    const enrolledIds = new Set(activeEnrollments.map((e) => Number(e.student_id)));
    if (batchId) {
      const inBatch = new Set(
        batchStudents.filter((bs) => Number(bs.batch_id) === batchId).map((bs) => Number(bs.student_id))
      );
      for (const sid of Array.from(enrolledIds)) {
        if (!inBatch.has(sid)) enrolledIds.delete(sid);
      }
    }
    const sMap = new Map(filtered.map((a) => [Number(a.student_id), a]));
    const roster = students.filter((s) => enrolledIds.has(Number(s.id)) && s.status !== "archived").map((s) => {
      const sid = Number(s.id);
      const monthRows = all.filter(
        (a) => Number(a.student_id) === sid && (!courseId || Number(a.course_id) === courseId) && (!monthPrefix || String(a.attendance_date || "").startsWith(monthPrefix))
      );
      const monthlyPresent = monthRows.filter((a) => a.status === "present" || a.status === "late").length;
      return {
        student_id: sid,
        student_code: String(s.student_id || ""),
        full_name: String(s.full_name || ""),
        status: sMap.get(sid)?.status || "present",
        remarks: String(sMap.get(sid)?.remarks || ""),
        monthly_present_days: monthlyPresent,
        monthly_total_days: monthRows.length
      };
    });
    return { handled: true, data: { records: roster, roster, rawRecords: filtered } };
  }
  if (path2 === "/api/admin/attendance/mark" && method === "POST") {
    const courseId = Number(body.course_id || body.courseId || 0);
    const date = String(body.attendance_date || body.date || nowIso().slice(0, 10));
    const entries = Array.isArray(body.records) ? body.records : [];
    const batch = writeBatch(db);
    let saved = 0;
    for (const r of entries) {
      const sid = Number(r.student_id || r.studentId || 0);
      if (!sid) continue;
      const s = await findById(COLLECTIONS.students, sid);
      batch.set(
        doc(db, COLLECTIONS.attendance, `${courseId}_${sid}_${safeDocId(date)}`),
        withTimestamps({
          course_id: courseId,
          student_id: sid,
          ownerUid: String(s?.data.authUid || ""),
          attendance_date: date,
          status: String(r.status || "present"),
          remarks: String(r.remarks || ""),
          marked_by: actor
        })
      );
      saved += 1;
    }
    await batch.commit();
    return { handled: true, data: { ok: true, saved, count: saved } };
  }
  if (path2 === "/api/admin/attendance/export" && method === "GET") {
    const all = await readAll(COLLECTIONS.attendance, 1e3);
    const blob = buildCsvBlob(
      ["Date", "Course ID", "Student ID", "Status", "Remarks"],
      all.map((a) => [a.attendance_date, a.course_id, a.student_id, a.status, a.remarks])
    );
    return { handled: true, blob: { blob, contentType: "text/csv;charset=utf-8", filename: `BrightFuture_Attendance.csv` } };
  }
  if (path2 === "/api/admin/id-cards" && method === "GET") {
    const cards = await readAll(COLLECTIONS.idCards, 500);
    return {
      handled: true,
      data: {
        cards: cards.map((c) => ({
          ...c,
          student_name: String(c.student_name_snapshot || c.student_name || ""),
          student_code: String(c.student_code_snapshot || c.student_code || "")
        })).sort((a, b) => Number(b.id || 0) - Number(a.id || 0))
      }
    };
  }
  if ((path2 === "/api/admin/id-cards" || path2 === "/api/admin/id-cards/bulk-generate") && method === "POST") {
    const isBulk = path2.endsWith("/bulk-generate");
    const onlyMissing = Boolean(body.onlyMissing ?? true);
    const [allStudents, existingCards] = await Promise.all([
      readAll(COLLECTIONS.students, 1e3),
      isBulk && onlyMissing ? readAll(COLLECTIONS.idCards, 1e3) : Promise.resolve([])
    ]);
    const validStudentCardSet = new Set(
      existingCards.filter((c) => c.status === "valid").map((c) => Number(c.student_id))
    );
    const ids = isBulk ? Array.isArray(body.studentIds) && body.studentIds.length > 0 ? body.studentIds.map(Number) : allStudents.filter((s) => s.status === "active").map((s) => Number(s.id)) : [Number(body.student_id || body.studentId || 0)].filter((n) => n > 0);
    const created = [];
    let skipped = 0;
    for (const sid of ids) {
      if (isBulk && onlyMissing && validStudentCardSet.has(sid)) {
        skipped += 1;
        continue;
      }
      const s = await findById(COLLECTIONS.students, sid);
      if (!s) {
        skipped += 1;
        continue;
      }
      const id = await nextAdminNumericId(COLLECTIONS.idCards);
      const token = randomToken("BFID");
      const cardNumber = `BF-ID-${String(id).padStart(4, "0")}`;
      const cardData = withTimestamps({
        id,
        student_id: sid,
        ownerUid: String(s.data.authUid || ""),
        student_name_snapshot: String(s.data.full_name || ""),
        student_code_snapshot: String(s.data.student_id || ""),
        photo_data_url: s.data.photo_data_url || null,
        card_number: cardNumber,
        verification_token: token,
        template_key: String(body.template_key || body.templateKey || "royal_gold"),
        orientation: String(body.orientation || "horizontal"),
        issue_date: nowIso().slice(0, 10),
        valid_until: String(body.valid_until || body.validUntil || s.data.valid_until || "2027-12-31"),
        primary_course_title: String(body.primary_course_title || body.primaryCourseTitle || ""),
        batch_name: String(body.batch_name || body.batchName || ""),
        emergency_contact: String(body.emergency_contact || body.emergencyContact || ""),
        is_reissue: Boolean(body.is_reissue || body.isReissue),
        status: "valid",
        generated_by: actor
      });
      await setDoc(doc(db, COLLECTIONS.idCards, safeDocId(token)), cardData);
      created.push(cardData);
    }
    return {
      handled: true,
      data: {
        ok: true,
        id: created[0] ? Number(created[0].id) : null,
        cardNumber: created[0] ? String(created[0].card_number) : "",
        card: created[0] || null,
        count: created.length,
        generated: created.length,
        skipped
      }
    };
  }
  const idCardPdfMatch = path2.match(/^\/api\/admin\/id-cards\/(\d+)\/pdf$/);
  if (idCardPdfMatch && method === "GET") {
    const found = await findById(COLLECTIONS.idCards, parseNumberId(idCardPdfMatch[1]));
    if (!found) throw new Error("ID Card not found.");
    const c = found.data;
    const blob = makePrintableHtmlBlob(
      "Student Identity Card",
      `<div class="card"><strong>${escapeHtml(c.student_name_snapshot)}</strong><br/>Student ID: ${escapeHtml(c.student_code_snapshot)}<br/>Card No: ${escapeHtml(c.card_number)}<br/>Course: ${escapeHtml(c.primary_course_title || "\u2014")}<br/>Valid Until: ${escapeHtml(c.valid_until)}<br/>Verification Token: ${escapeHtml(c.verification_token)}</div>`
    );
    return { handled: true, blob: { blob, contentType: "text/html;charset=utf-8", filename: `IDCard_${safeDocId(String(c.card_number || "card"))}.html` } };
  }
  const idCardRevokeMatch = path2.match(/^\/api\/admin\/id-cards\/(\d+)\/revoke$/);
  if (idCardRevokeMatch && method === "POST") {
    const found = await findById(COLLECTIONS.idCards, parseNumberId(idCardRevokeMatch[1]));
    if (!found) throw new Error("ID Card not found.");
    await updateDoc(doc(db, COLLECTIONS.idCards, found.docId), withTimestamps({ status: "revoked", revoked_reason: String(body.reason || ""), revoked_by: actor, revoked_at: nowIso() }, false));
    return { handled: true, data: { ok: true } };
  }
  const idCardMatch = path2.match(/^\/api\/admin\/id-cards\/(\d+)$/);
  if (idCardMatch && method === "PUT") {
    const found = await findById(COLLECTIONS.idCards, parseNumberId(idCardMatch[1]));
    if (!found) throw new Error("ID Card not found.");
    const patch = {};
    if (body.templateKey !== void 0 || body.template_key !== void 0) patch.template_key = String(body.templateKey ?? body.template_key);
    if (body.orientation !== void 0) patch.orientation = String(body.orientation);
    if (body.primaryCourseTitle !== void 0 || body.primary_course_title !== void 0) {
      patch.primary_course_title = String(body.primaryCourseTitle ?? body.primary_course_title);
    }
    if (body.batchName !== void 0 || body.batch_name !== void 0) patch.batch_name = String(body.batchName ?? body.batch_name);
    if (body.validUntil !== void 0 || body.valid_until !== void 0) patch.valid_until = String(body.validUntil ?? body.valid_until);
    if (body.emergencyContact !== void 0 || body.emergency_contact !== void 0) {
      patch.emergency_contact = String(body.emergencyContact ?? body.emergency_contact);
    }
    if (body.status !== void 0) patch.status = String(body.status);
    await updateDoc(doc(db, COLLECTIONS.idCards, found.docId), withTimestamps(patch, false));
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/certificates" && method === "GET") {
    const certs = await readAll(COLLECTIONS.certificates, 500);
    return { handled: true, data: { certificates: certs.sort((a, b) => Number(b.id || 0) - Number(a.id || 0)) } };
  }
  if (path2 === "/api/admin/certificates" && method === "POST") {
    const sid = Number(body.student_id || body.studentId || 0);
    const cid = Number(body.course_id || body.courseId || 0);
    const [s, c] = await Promise.all([findById(COLLECTIONS.students, sid), findById(COLLECTIONS.courses, cid)]);
    if (!s || !c) throw new Error("Valid student and course are required.");
    const id = await nextAdminNumericId(COLLECTIONS.certificates);
    const code = String(
      body.certificate_code || body.certificateCode || `BF-CERT-${(/* @__PURE__ */ new Date()).getFullYear()}-${String(id).padStart(4, "0")}`
    ).toUpperCase();
    const certData = withTimestamps({
      id,
      certificate_code: code,
      verification_token: randomToken("BFC"),
      student_id: sid,
      course_id: cid,
      ownerUid: String(s.data.authUid || ""),
      student_name_snapshot: String(s.data.full_name || ""),
      student_code_snapshot: String(s.data.student_id || ""),
      course_title_snapshot: String(c.data.title || ""),
      issue_date: String(body.issue_date || body.issueDate || nowIso().slice(0, 10)),
      grade_remark: String(body.grade_remark || body.gradeRemark || "Completed"),
      status: "valid",
      issued_by: actor
    });
    await setDoc(doc(db, COLLECTIONS.certificates, safeDocId(code)), certData);
    return { handled: true, data: { ok: true, certificateCode: code, certificate: certData } };
  }
  const certRevokeMatch = path2.match(/^\/api\/admin\/certificates\/(\d+)\/revoke$/);
  if (certRevokeMatch && method === "POST") {
    const found = await findById(COLLECTIONS.certificates, parseNumberId(certRevokeMatch[1]));
    if (!found) throw new Error("Certificate not found.");
    await updateDoc(doc(db, COLLECTIONS.certificates, found.docId), withTimestamps({ status: "revoked", revoked_reason: String(body.reason || ""), revoked_by: actor, revoked_at: nowIso() }, false));
    return { handled: true, data: { ok: true } };
  }
  const certPdfMatch = path2.match(/^\/api\/admin\/certificates\/([^/]+)\/pdf$/);
  if (certPdfMatch && method === "GET") {
    const code = safeDocId(decodeURIComponent(certPdfMatch[1]).toUpperCase());
    const snap = await getDoc(doc(db, COLLECTIONS.certificates, code));
    if (!snap.exists()) throw new Error("Certificate not found.");
    const c = snap.data();
    const blob = makePrintableHtmlBlob(
      "Certificate of Completion",
      `<div class="card"><h2>${escapeHtml(c.student_name_snapshot)}</h2><p>Student ID: ${escapeHtml(c.student_code_snapshot)}</p><p>Has successfully completed <strong>${escapeHtml(c.course_title_snapshot)}</strong></p><p>Grade / Remark: ${escapeHtml(c.grade_remark)} \xB7 Issue Date: ${escapeHtml(c.issue_date)}</p><p>Certificate Code: <strong>${escapeHtml(c.certificate_code)}</strong></p></div>`
    );
    return { handled: true, blob: { blob, contentType: "text/html;charset=utf-8", filename: `Certificate_${code}.html` } };
  }
  if (path2 === "/api/admin/admissions" && method === "GET") {
    const enquiries = await readAll(COLLECTIONS.admissionEnquiries, 300);
    return { handled: true, data: { enquiries: enquiries.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))) } };
  }
  if (path2 === "/api/admin/admissions/export" && method === "GET") {
    const enquiries = await readAll(COLLECTIONS.admissionEnquiries, 500);
    const blob = buildCsvBlob(
      ["Name", "Mobile", "Email", "Course", "Status", "Created"],
      enquiries.map((e) => [e.student_name, e.mobile, e.email, e.interested_course, e.status, e.created_at])
    );
    return { handled: true, blob: { blob, contentType: "text/csv;charset=utf-8", filename: "BrightFuture_Admissions.csv" } };
  }
  const admMatch = path2.match(/^\/api\/admin\/admissions\/(\d+)$/);
  if (admMatch && method === "PUT") {
    const found = await findById(COLLECTIONS.admissionEnquiries, parseNumberId(admMatch[1]));
    if (!found) throw new Error("Enquiry not found.");
    await updateDoc(doc(db, COLLECTIONS.admissionEnquiries, found.docId), withTimestamps(body, false));
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/franchise-inquiries" && method === "GET") {
    const list = await readAll(COLLECTIONS.franchiseInquiries, 200);
    return { handled: true, data: { inquiries: list.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))) } };
  }
  const frnMatch = path2.match(/^\/api\/admin\/franchise-inquiries\/(\d+)$/);
  if (frnMatch && method === "PUT") {
    const found = await findById(COLLECTIONS.franchiseInquiries, parseNumberId(frnMatch[1]));
    if (!found) throw new Error("Franchise inquiry not found.");
    await updateDoc(doc(db, COLLECTIONS.franchiseInquiries, found.docId), withTimestamps(body, false));
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/gallery" && method === "GET") {
    const list = (await readAll(COLLECTIONS.gallery, 100)).sort(
      (a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)
    );
    return { handled: true, data: { gallery: list, items: list } };
  }
  if (path2 === "/api/admin/gallery" && method === "POST") {
    const id = await nextAdminNumericId(COLLECTIONS.gallery);
    let itemData = { ...body };
    if (formData) {
      itemData = {
        title: String(formData.get("title") || "Institute Photo"),
        category: String(formData.get("category") || "Institute"),
        caption: String(formData.get("caption") || ""),
        is_published: Number(formData.get("is_published") ?? 1)
      };
      const file = formData.get("image") || formData.get("file");
      if (file instanceof File && file.size > 0) {
        const stored = await storeFileSafely(file, "gallery");
        itemData.image_url = stored.url;
        itemData.mime_type = stored.mimeType;
      }
    }
    await setDoc(doc(db, COLLECTIONS.gallery, safeDocId(String(id))), withTimestamps({ ...itemData, id, sort_order: id }));
    return { handled: true, data: { ok: true, id } };
  }
  const galMatch = path2.match(/^\/api\/admin\/gallery\/(\d+)$/);
  if (galMatch) {
    const found = await findById(COLLECTIONS.gallery, parseNumberId(galMatch[1]));
    if (method === "PATCH" || method === "PUT") {
      if (!found) throw new Error("Gallery item not found.");
      const patch = {};
      if (body.isPublished !== void 0 || body.is_published !== void 0) {
        patch.is_published = Number(body.isPublished ?? body.is_published ? 1 : 0);
      }
      if (body.title !== void 0) patch.title = String(body.title).trim();
      if (body.category !== void 0) patch.category = String(body.category).trim();
      if (body.caption !== void 0) patch.caption = String(body.caption).trim();
      await updateDoc(doc(db, COLLECTIONS.gallery, found.docId), withTimestamps(patch, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === "DELETE") {
      if (found) await deleteDoc(doc(db, COLLECTIONS.gallery, found.docId));
      return { handled: true, data: { ok: true } };
    }
  }
  if (path2 === "/api/admin/staff" && method === "GET") {
    const res = await queryPg(
      `SELECT id, identifier, email, display_name, admin_role, status, created_at
       FROM auth_credentials WHERE role = 'admin' ORDER BY id ASC`
    );
    const staff = res.rows.map((r) => ({
      id: Number(r.id),
      email: r.email || r.identifier,
      name: r.display_name || "Staff Admin",
      role: r.admin_role || "admin",
      status: r.status || "active",
      created_at: r.created_at
    }));
    return { handled: true, data: { staff } };
  }
  if (path2 === "/api/admin/staff" && method === "POST") {
    const email = String(body.email || "").trim().toLowerCase();
    const name = String(body.name || "Staff Admin").trim() || "Staff Admin";
    const role = String(body.role || "admin").trim() || "admin";
    const password = String(body.password || "");
    if (!email || !email.includes("@")) throw new Error("Enter a valid staff email address.");
    if (password.length < 8) throw new Error("Staff password must be at least 8 characters.");
    const hash = hashPassword(password);
    const inserted = await queryPg(
      `INSERT INTO auth_credentials (role, identifier, email, password_hash, display_name, admin_role, status, must_change_password)
       VALUES ('admin', $1, $1, $2, $3, $4, 'active', FALSE)
       ON CONFLICT (role, identifier)
       DO UPDATE SET display_name = EXCLUDED.display_name, admin_role = EXCLUDED.admin_role, password_hash = EXCLUDED.password_hash, status = 'active', updated_at = NOW()
       RETURNING id`,
      [email, hash, name, role]
    );
    const id = Number(inserted.rows[0]?.id || Date.now());
    await setDoc(
      doc(db, COLLECTIONS.admins, safeDocId(email.replace(/[^a-zA-Z0-9]/g, "_"))),
      withTimestamps({ id, email, name, role, status: "active" })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const staffPatchMatch = path2.match(/^\/api\/admin\/staff\/([^/]+)$/);
  if (staffPatchMatch && (method === "PATCH" || method === "PUT")) {
    const rawId = decodeURIComponent(staffPatchMatch[1]);
    const numericId = Number(rawId);
    const nextStatus = String(body.status || "active").toLowerCase() === "inactive" ? "inactive" : "active";
    const rowRes = Number.isFinite(numericId) ? await queryPg(
      `SELECT id, email, identifier FROM auth_credentials WHERE role = 'admin' AND id = $1 LIMIT 1`,
      [numericId]
    ) : await queryPg(
      `SELECT id, email, identifier FROM auth_credentials WHERE role = 'admin' AND LOWER(identifier) = $1 LIMIT 1`,
      [rawId.toLowerCase()]
    );
    if (rowRes.rows.length === 0) throw new Error("Staff account not found.");
    const found = rowRes.rows[0];
    const foundEmail = String(found.email || found.identifier || "").toLowerCase();
    if (foundEmail === "devilkashyup@gmail.com" && nextStatus !== "active") {
      throw new Error("The primary owner administrator account cannot be deactivated.");
    }
    await queryPg(
      `UPDATE auth_credentials SET status = $1, updated_at = NOW() WHERE id = $2`,
      [nextStatus, found.id]
    );
    await setDoc(
      doc(db, COLLECTIONS.admins, safeDocId(foundEmail.replace(/[^a-zA-Z0-9]/g, "_"))),
      withTimestamps({ status: nextStatus }, false),
      { merge: true }
    );
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/reports" && method === "GET") {
    const [students, courses, enrollments, payments, certs, idCards, enquiries] = await Promise.all([
      readAll(COLLECTIONS.students),
      readAll(COLLECTIONS.courses),
      readAll(COLLECTIONS.enrollments, 1e3),
      readAll(COLLECTIONS.payments),
      readAll(COLLECTIONS.certificates),
      readAll(COLLECTIONS.idCards),
      readAll(COLLECTIONS.admissionEnquiries, 500)
    ]);
    const activeEnrollments = enrollments.filter(
      (e) => String(e.enrollment_status || "active").toLowerCase() !== "removed"
    );
    const enquiryCountByStatus = /* @__PURE__ */ new Map();
    for (const enq of enquiries) {
      const st = String(enq.status || "New");
      enquiryCountByStatus.set(st, (enquiryCountByStatus.get(st) || 0) + 1);
    }
    const studentsByStatus = {
      active: students.filter((s) => s.status === "active").length,
      inactive: students.filter((s) => s.status === "inactive").length,
      archived: students.filter((s) => s.status === "archived").length,
      total: students.length
    };
    const courseWiseEnrollment = courses.sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map((c) => {
      const cid = Number(c.id);
      const courseEnrs = activeEnrollments.filter((e) => Number(e.course_id) === cid);
      return {
        id: cid,
        course_id: cid,
        title: String(c.title || "Course"),
        estimated_duration: String(c.estimated_duration || ""),
        enrolled_count: courseEnrs.length,
        enrolled: courseEnrs.length,
        completed_count: courseEnrs.filter((e) => e.completion_status === "completed").length
      };
    });
    const noteSalesInr = payments.filter((p) => p.payment_category === "note" && p.status === "approved").reduce((sum, p) => sum + Number(p.amount_inr || Math.round(Number(p.amount_paise || 0) / 100)), 0);
    return {
      handled: true,
      data: {
        studentsByStatus,
        courseWiseEnrollment,
        enquiriesByStatus: Array.from(enquiryCountByStatus.entries()).map(([status, cnt]) => ({ status, cnt })),
        idCardStats: {
          valid_cards: idCards.filter((c) => c.status === "valid").length,
          revoked_cards: idCards.filter((c) => c.status === "revoked").length,
          reissued_cards: idCards.filter((c) => c.status === "reissued").length
        },
        validCertificatesCount: certs.filter((c) => c.status === "valid").length,
        noteSalesInr,
        summary: {
          totalStudents: students.length,
          activeStudents: studentsByStatus.active,
          totalCourses: courses.length,
          totalEnrollments: activeEnrollments.length,
          issuedCertificates: certs.length,
          noteSalesInr
        },
        courseSummary: courseWiseEnrollment
      }
    };
  }
  if (path2 === "/api/admin/reports/export" && method === "GET") {
    const type = params.get("type") || "course_summary";
    const [courses, enrollments, payments] = await Promise.all([
      readAll(COLLECTIONS.courses),
      readAll(COLLECTIONS.enrollments, 1e3),
      readAll(COLLECTIONS.payments)
    ]);
    const activeEnrollments = enrollments.filter(
      (e) => String(e.enrollment_status || "active").toLowerCase() !== "removed"
    );
    const blob = type === "note_payments" ? buildCsvBlob(
      ["Payment ID", "Student ID", "Amount INR", "UTR", "Status", "Paid At"],
      payments.filter((p) => p.payment_category === "note").map((p) => [p.id, p.student_id, p.amount_inr || Math.round(Number(p.amount_paise || 0) / 100), p.utr || "", p.status, p.paid_at])
    ) : buildCsvBlob(
      ["Course ID", "Course Title", "Duration", "Enrolled Students", "Completed"],
      courses.map((c) => {
        const cEnrs = activeEnrollments.filter((e) => Number(e.course_id) === Number(c.id));
        return [
          c.id,
          c.title,
          c.estimated_duration || "",
          cEnrs.length,
          cEnrs.filter((e) => e.completion_status === "completed").length
        ];
      })
    );
    return { handled: true, blob: { blob, contentType: "text/csv;charset=utf-8", filename: `BrightFuture_${safeDocId(type)}.csv` } };
  }
  return { handled: false };
}

// src/server/pgApi/adminApi.ts
var OperationType = { CREATE: "create", UPDATE: "update", DELETE: "delete", LIST: "list", GET: "get", WRITE: "write" };
function handleFirestoreError(err, op, p) {
  const msg = err instanceof Error ? err.message : String(err);
  throw new Error(`Database ${op} failed (${p}): ${msg}`);
}
async function logAdminAudit(actor, action, targetType, targetId, details = {}) {
  const id = Date.now() * 1e3 + Math.floor(Math.random() * 999);
  await setDoc(doc(db, COLLECTIONS.auditLogs, safeDocId(String(id))), {
    id,
    actor_type: "admin",
    actor_id: actor,
    action,
    target_type: targetType,
    target_id: String(targetId),
    details_json: JSON.stringify(details),
    created_at: nowIso(),
    _server_created_at: serverTimestamp()
  });
}
async function notifyStudentById(studentId, title, message, type = "info", ownerUidHint = "") {
  if (!studentId) return false;
  let ownerUid = ownerUidHint;
  if (!ownerUid) {
    const direct = await getDoc(doc(db, COLLECTIONS.students, safeDocId(String(studentId))));
    if (direct.exists()) {
      ownerUid = String(direct.data().authUid || "");
    }
  }
  const id = Date.now() * 1e3 + Math.floor(Math.random() * 999);
  await setDoc(doc(db, COLLECTIONS.notifications, safeDocId(String(id))), {
    id,
    recipient_type: "student",
    student_id: studentId,
    ownerUid,
    title,
    message,
    type,
    is_read: 0,
    created_at: nowIso(),
    _server_created_at: serverTimestamp()
  });
  return true;
}
async function bumpContentRevision() {
  const ref = doc(db, COLLECTIONS.adminSettings, "content_revision");
  const snap = await getDoc(ref);
  const current = snap.exists() ? Number(snap.data().value || 1) : 1;
  const next = current + 1;
  await setDoc(ref, { key: "content_revision", value: String(next), updated_at: nowIso() });
  return next;
}
async function saveContentVersion(entityType, entityId, courseId, title, snapshot, actor, changeSummary = "Updated") {
  const verNum = Number(snapshot.version || 1);
  const id = Date.now() * 1e3 + Math.floor(Math.random() * 999);
  await setDoc(doc(db, COLLECTIONS.contentVersions, safeDocId(String(id))), {
    id,
    entity_type: entityType,
    entity_id: entityId,
    course_id: courseId,
    version_number: verNum,
    publish_status: String(snapshot.publish_status || "published"),
    title,
    snapshot_json: JSON.stringify(snapshot),
    change_summary: changeSummary,
    created_by: actor,
    published_by: snapshot.publish_status === "published" ? actor : null,
    published_at: snapshot.publish_status === "published" ? nowIso() : null,
    created_at: nowIso(),
    _server_created_at: serverTimestamp()
  });
  return id;
}
async function readCollectionDocs(collName, max = 500) {
  try {
    const snap = await getDocs(query(collection(db, collName), limit(max)));
    return snap.docs.map((d) => ({ _docId: d.id, ...d.data() }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collName);
  }
}
async function findDocByNumericId(collName, numericId) {
  const directRef = doc(db, collName, safeDocId(String(numericId)));
  const directSnap = await getDoc(directRef);
  if (directSnap.exists()) {
    return { docId: directSnap.id, data: directSnap.data() };
  }
  const qSnap = await getDocs(query(collection(db, collName), where("id", "==", numericId), limit(1)));
  if (qSnap.empty) return null;
  return { docId: qSnap.docs[0].id, data: qSnap.docs[0].data() };
}
function computeFeeSummary(account, adjustments, payments, installments) {
  const basePaise = Number(account?.base_fee_paise || 0);
  const regPaise = Number(account?.registration_fee_paise || 0);
  let chargesPaise = 0;
  let discountsPaise = 0;
  for (const adj of adjustments) {
    const amt = Number(adj.amount_paise || 0);
    if (adj.adjustment_type === "charge" || adj.adjustment_type === "correction") chargesPaise += amt;
    else discountsPaise += amt;
  }
  const grossPaise = Math.max(0, basePaise + regPaise + chargesPaise - discountsPaise);
  const approvedPaidPaise = payments.filter((p) => p.status === "approved").reduce((sum, p) => sum + Number(p.amount_paise || 0), 0);
  const refundedPaise = payments.filter((p) => p.status === "refunded").reduce((sum, p) => sum + Number(p.amount_paise || 0), 0);
  const pendingPaise = payments.filter((p) => p.status === "pending").reduce((sum, p) => sum + Number(p.amount_paise || 0), 0);
  const netPaidPaise = Math.max(0, approvedPaidPaise);
  const outstandingPaise = Math.max(0, grossPaise - netPaidPaise);
  let fee_status = "unconfigured";
  if (account) {
    if (grossPaise === 0) fee_status = "settled";
    else if (outstandingPaise === 0) fee_status = "paid";
    else if (pendingPaise > 0) fee_status = "pending_verification";
    else if (netPaidPaise > 0) fee_status = "partial";
    else fee_status = "unpaid";
  }
  return {
    has_plan: Boolean(account),
    base_fee_inr: Math.round(basePaise / 100),
    registration_fee_inr: Math.round(regPaise / 100),
    total_fee_inr: Math.round(grossPaise / 100),
    charges_inr: Math.round(chargesPaise / 100),
    discounts_inr: Math.round(discountsPaise / 100),
    approved_paid_inr: Math.round(approvedPaidPaise / 100),
    refunded_inr: Math.round(refundedPaise / 100),
    pending_verification_inr: Math.round(pendingPaise / 100),
    net_paid_inr: Math.round(netPaidPaise / 100),
    outstanding_inr: Math.round(outstandingPaise / 100),
    installments_count: installments.length,
    due_date: account?.due_date || null,
    fee_status
  };
}
async function handleAdminFirestoreRequest(path2, method, params, body, formData, adminCtx) {
  const simsRes = await handleAdminSimsFirestore(path2, method, params, body, formData, adminCtx);
  if (simsRes.handled) return simsRes;
  const admin = adminCtx;
  const actor = admin.email;
  if (path2 === "/api/admin/overview" && method === "GET") {
    const [students, courses, payments, projects, notifications, auditLogs] = await Promise.all([
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.courses),
      readCollectionDocs(COLLECTIONS.payments),
      readCollectionDocs(COLLECTIONS.projects),
      readCollectionDocs(COLLECTIONS.notifications),
      readCollectionDocs(COLLECTIONS.auditLogs, 50)
    ]);
    const notePayments = payments.filter((p) => p.payment_category === "note");
    const approvedNotePayments = notePayments.filter((p) => p.status === "approved");
    const adminNotifs = notifications.filter((n) => n.recipient_type === "admin");
    const studentMap = new Map(students.map((s) => [Number(s.id), s]));
    const courseMap = new Map(courses.map((c) => [Number(c.id), c]));
    return {
      handled: true,
      data: {
        stats: {
          totalStudents: students.length,
          activeStudents: students.filter((s) => s.status === "active" && !isExpiredDate(String(s.valid_until || ""))).length,
          expiredStudents: students.filter((s) => isExpiredDate(String(s.valid_until || ""))).length,
          activeCourses: courses.filter((c) => c.status === "active").length,
          pendingPayments: notePayments.filter((p) => p.status === "pending").length,
          approvedPaymentsCount: approvedNotePayments.length,
          approvedPaymentsTotalInr: approvedNotePayments.reduce((sum, p) => sum + Number(p.amount_inr || 0), 0),
          totalProjects: projects.length,
          pendingProjects: projects.filter((p) => p.status === "pending_review").length,
          unreadNotifications: adminNotifs.filter((n) => Number(n.is_read || 0) === 0).length
        },
        recentActivity: [],
        recentUploads: projects.sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || ""))).slice(0, 8).map((p) => ({
          id: p.id,
          title: p.title,
          status: p.status,
          updated_at: p.updated_at || p.created_at,
          student_code: studentMap.get(Number(p.student_id))?.student_id || "\u2014",
          student_name: studentMap.get(Number(p.student_id))?.full_name || "Student",
          course_title: courseMap.get(Number(p.course_id))?.title || "Course"
        })),
        auditLogs: auditLogs.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 20)
      }
    };
  }
  if (path2 === "/api/admin/settings" && method === "GET") {
    const docs = await readCollectionDocs(COLLECTIONS.adminSettings, 50);
    const config = {
      upi_id: DEFAULT_UPI_ID,
      upi_payee_name: DEFAULT_UPI_PAYEE,
      max_upload_mb: "25",
      max_video_upload_mb: "50",
      student_id_prefix: "BF"
    };
    for (const d of docs) {
      if (d.key && typeof d.value === "string") config[String(d.key)] = d.value;
    }
    return { handled: true, data: { config } };
  }
  if (path2 === "/api/admin/settings" && method === "PUT") {
    const batch = writeBatch(db);
    const now = nowIso();
    const pairs = [
      ["upi_id", String(body.upiId ?? DEFAULT_UPI_ID).trim()],
      ["upi_payee_name", String(body.upiPayeeName ?? DEFAULT_UPI_PAYEE).trim()],
      ["max_upload_mb", String(body.maxUploadMb ?? 25)],
      ["max_video_upload_mb", String(body.maxVideoUploadMb ?? 50)]
    ];
    for (const [k, v] of pairs) {
      batch.set(doc(db, COLLECTIONS.adminSettings, k), { key: k, value: v, updated_at: now });
    }
    await batch.commit();
    await logAdminAudit(actor, "update_settings", "settings", "platform");
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/notifications" && method === "GET") {
    const all = await readCollectionDocs(COLLECTIONS.notifications, 200);
    const list = all.filter((n) => n.recipient_type === "admin").sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    return { handled: true, data: { notifications: list } };
  }
  if (path2 === "/api/admin/notifications/read-all" && method === "POST") {
    const all = await readCollectionDocs(COLLECTIONS.notifications, 200);
    const unread = all.filter((n) => n.recipient_type === "admin" && Number(n.is_read || 0) === 0);
    if (unread.length > 0) {
      const batch = writeBatch(db);
      for (const n of unread) {
        batch.update(doc(db, COLLECTIONS.notifications, String(n._docId)), { is_read: 1 });
      }
      await batch.commit();
    }
    return { handled: true, data: { ok: true } };
  }
  const notifReadMatch = path2.match(/^\/api\/admin\/notifications\/(\d+)\/read$/);
  if (notifReadMatch && method === "POST") {
    const found = await findDocByNumericId(COLLECTIONS.notifications, parseNumberId(notifReadMatch[1]));
    if (found) await updateDoc(doc(db, COLLECTIONS.notifications, found.docId), { is_read: 1 });
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/students" && method === "GET") {
    const [students, enrollments, courses, lessons, progress] = await Promise.all([
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.enrollments, 1e3),
      readCollectionDocs(COLLECTIONS.courses, 200),
      readCollectionDocs(COLLECTIONS.lessons, 500),
      readCollectionDocs(COLLECTIONS.lessonProgress, 1e3)
    ]);
    const courseMap = new Map(courses.map((c) => [Number(c.id), c]));
    const lessonsByCourse = /* @__PURE__ */ new Map();
    for (const l of lessons) {
      if (Number(l.is_published ?? 1) === 1) {
        const cid = Number(l.course_id);
        lessonsByCourse.set(cid, (lessonsByCourse.get(cid) || 0) + 1);
      }
    }
    const mapped = students.map((s) => {
      const sid = Number(s.id);
      const myActiveEnr = enrollments.filter(
        (e) => Number(e.student_id) === sid && e.enrollment_status !== "removed" && e.enrollment_status !== "archived"
      );
      const assignedCourseIds = Array.from(new Set(myActiveEnr.map((e) => Number(e.course_id))));
      const totalLessons = assignedCourseIds.reduce((sum, cid) => sum + (lessonsByCourse.get(cid) || 0), 0);
      const completedLessons = progress.filter(
        (p) => Number(p.student_id) === sid && assignedCourseIds.includes(Number(p.course_id)) && Number(p.completed || 0) === 1
      ).length;
      const progressPct = totalLessons > 0 ? Math.min(100, Math.round(completedLessons / totalLessons * 100)) : 0;
      const isExpired = isExpiredDate(String(s.valid_until || ""));
      const isArchived = Boolean(s.archived_at);
      return {
        ...s,
        course_ids: assignedCourseIds,
        assignedCourseIds,
        assignedCourses: myActiveEnr.map((e) => {
          const c = courseMap.get(Number(e.course_id));
          return {
            id: Number(e.course_id),
            course_doc_id: String(e.course_doc_id || c?._docId || e.course_id),
            title: String(c?.title || e.course_title || "Course"),
            slug: String(c?.slug || ""),
            estimated_duration: String(c?.estimated_duration || e.course_duration || ""),
            batch_name: String(e.batch_name || ""),
            enrollment_status: String(e.enrollment_status || "active"),
            course_start_date: String(e.course_start_date || ""),
            expected_completion_date: String(e.expected_completion_date || "")
          };
        }),
        courses: assignedCourseIds.map((cid) => ({
          id: cid,
          title: String(courseMap.get(cid)?.title || "Course"),
          slug: String(courseMap.get(cid)?.slug || "")
        })),
        completedLessons,
        totalLessons,
        progressPct,
        is_expired: isExpired,
        isExpired,
        isArchived,
        daysRemaining: computeDaysRemaining(String(s.valid_until || ""))
      };
    }).sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
    return { handled: true, data: { students: mapped } };
  }
  if ((path2 === "/api/admin/students" || path2 === "/api/admin/students/admit") && method === "POST") {
    const fullName = String(body.fullName || body.full_name || "").trim();
    if (!fullName) throw new Error("Student full name is required.");
    const rawCode = String(body.studentId || body.student_id || "").trim();
    const generatedId = await nextAdminNumericId("students");
    const code = normalizeCode(rawCode || `BF-${(/* @__PURE__ */ new Date()).getFullYear()}-${String(generatedId).padStart(3, "0")}`);
    if (!code) throw new Error("Valid Student ID is required.");
    const courseIds = Array.from(
      new Set(
        Array.isArray(body.courseIds) ? body.courseIds.map(Number).filter((n) => Number.isFinite(n) && n > 0) : body.course_id ? [Number(body.course_id)] : []
      )
    );
    const now = nowIso();
    const validFrom = String(body.validFrom || body.valid_from || now.slice(0, 10));
    const validUntil = String(
      body.validUntil || body.valid_until || new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10)
    );
    const enrollmentDate = String(body.enrollmentDate || body.enrollment_date || now.slice(0, 10));
    const email = String(body.email || "").trim().toLowerCase();
    const batchId = body.batch_id || body.batchId ? Number(body.batch_id || body.batchId) : null;
    let batchName = String(body.batch_name || body.batchName || "").trim();
    const startDate = String(body.course_start_date || body.startDate || validFrom);
    const endDate = String(body.expected_completion_date || body.endDate || validUntil);
    const [courseDocs, batchDoc] = await Promise.all([
      courseIds.length > 0 ? readCollectionDocs(COLLECTIONS.courses, 200) : Promise.resolve([]),
      batchId && !batchName ? findDocByNumericId(COLLECTIONS.batches, batchId) : Promise.resolve(null)
    ]);
    if (!batchName && batchDoc) {
      batchName = String(batchDoc.data.batch_name || batchDoc.data.batch_code || "").trim();
    }
    const courseMap = new Map(courseDocs.map((c) => [Number(c.id), c]));
    const studentDocRef = doc(db, COLLECTIONS.students, safeDocId(String(generatedId)));
    const codeDocRef = doc(db, COLLECTIONS.studentCodes, safeDocId(code));
    try {
      await runTransaction(db, async (tx) => {
        const existingCode = await tx.get(codeDocRef);
        if (existingCode.exists()) {
          throw new Error(`Duplicate Student ID "${code}". Each student must have a unique Student ID.`);
        }
        tx.set(
          studentDocRef,
          withTimestamps({
            id: generatedId,
            student_id: code,
            admission_number: String(body.admission_number || code),
            full_name: fullName,
            email,
            phone: String(body.phone || "").trim(),
            alt_phone: String(body.alt_phone || "").trim(),
            father_name: String(body.father_name || "").trim(),
            mother_name: String(body.mother_name || "").trim(),
            date_of_birth: String(body.date_of_birth || "").trim(),
            gender: String(body.gender || "").trim(),
            address: String(body.address || "").trim(),
            city: String(body.city || "").trim(),
            state: String(body.state || "").trim(),
            pin_code: String(body.pin_code || "").trim(),
            qualification: String(body.qualification || "").trim(),
            school_college: String(body.school_college || "").trim(),
            passing_year: String(body.passing_year || "").trim(),
            previous_marks: String(body.previous_marks || "").trim(),
            emergency_contact: String(body.emergency_contact || "").trim(),
            branch_id: body.branch_id ? Number(body.branch_id) : null,
            notes: String(body.notes || "").trim(),
            status: body.status === "inactive" ? "inactive" : "active",
            valid_from: validFrom,
            valid_until: validUntil,
            enrollment_date: enrollmentDate,
            must_change_password: 0,
            authUid: "",
            created_at: now
          })
        );
        tx.set(codeDocRef, {
          studentDocId: studentDocRef.id,
          studentNumericId: generatedId,
          studentCode: code
        });
        for (const cid of courseIds) {
          const course = courseMap.get(cid);
          const enrRef = doc(db, COLLECTIONS.enrollments, `${generatedId}_${cid}`);
          tx.set(
            enrRef,
            withTimestamps({
              id: generatedId * 1e3 + cid,
              student_id: generatedId,
              student_doc_id: studentDocRef.id,
              student_code: code,
              student_email: email,
              course_id: cid,
              course_doc_id: String(course?._docId || cid),
              course_title: String(course?.title || `Course ${cid}`),
              course_name: String(course?.title || `Course ${cid}`),
              course_duration: String(course?.estimated_duration || ""),
              ownerUid: "",
              batch_id: batchId,
              batch_name: batchName,
              instructor_name: String(body.instructor_name || body.instructorName || ""),
              assigned_by: actor,
              assigned_at: now,
              enrollment_date: enrollmentDate,
              course_start_date: startDate,
              expected_completion_date: endDate,
              enrollment_status: "active",
              completion_status: "in_progress",
              certificate_eligible: 0
            })
          );
        }
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes("Duplicate Student ID")) throw err;
      handleFirestoreError(err, OperationType.CREATE, `${COLLECTIONS.students}/${generatedId}`);
    }
    const initialPassword = String(body.temporaryPassword || body.password || "").trim();
    let authAccountCreated = false;
    let authAccountNote = "";
    if (initialPassword.length >= 6) {
      try {
        const provisioned = await provisionStudentCredential(generatedId, code, email || null, initialPassword, String(body.fullName || body.full_name || "Student"), true);
        if (provisioned?.uid) {
          authAccountCreated = true;
          await updateDoc(studentDocRef, { authUid: provisioned.uid });
          const enrBatch = writeBatch(db);
          for (const cid of courseIds) {
            enrBatch.update(doc(db, COLLECTIONS.enrollments, `${generatedId}_${cid}`), { ownerUid: provisioned.uid });
          }
          if (courseIds.length > 0) await enrBatch.commit();
        } else {
          authAccountNote = "An authentication account already exists for this email; it will link automatically after verification.";
        }
      } catch (err) {
        authAccountNote = err instanceof Error ? err.message : "Unable to provision login account automatically.";
      }
    }
    await logAdminAudit(actor, "create_student", "student", generatedId, {
      student_id: code,
      courseIds,
      authAccountCreated
    });
    return {
      handled: true,
      data: {
        id: generatedId,
        studentId: code,
        student_id: code,
        full_name: fullName,
        email,
        status: "active",
        assignedCourseIds: courseIds,
        authAccountCreated,
        authAccountNote: authAccountNote || void 0,
        ok: true
      }
    };
  }
  const studentIdMatch = path2.match(/^\/api\/admin\/students\/(\d+)$/);
  if (studentIdMatch && method === "PUT") {
    const id = parseNumberId(studentIdMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error("Student not found.");
    const patch = {};
    const fields = [
      "full_name",
      "email",
      "phone",
      "alt_phone",
      "father_name",
      "mother_name",
      "date_of_birth",
      "gender",
      "address",
      "city",
      "state",
      "pin_code",
      "qualification",
      "school_college",
      "passing_year",
      "previous_marks",
      "emergency_contact",
      "notes",
      "valid_from",
      "valid_until",
      "admission_number",
      "enrollment_date"
    ];
    for (const f of fields) {
      if (body[f] !== void 0) patch[f] = typeof body[f] === "string" ? body[f].trim() : body[f];
    }
    if (body.fullName !== void 0) patch.full_name = String(body.fullName).trim();
    if (body.validFrom !== void 0) patch.valid_from = String(body.validFrom);
    if (body.validUntil !== void 0) patch.valid_until = String(body.validUntil);
    if (body.enrollmentDate !== void 0) patch.enrollment_date = String(body.enrollmentDate);
    if (body.email !== void 0) patch.email = String(body.email).trim().toLowerCase();
    if (body.status === "active" || body.status === "inactive") patch.status = body.status;
    if (body.branch_id !== void 0) patch.branch_id = body.branch_id ? Number(body.branch_id) : null;
    await updateDoc(doc(db, COLLECTIONS.students, found.docId), withTimestamps(patch, false));
    if (Array.isArray(body.courseIds)) {
      const targetCourseIds = new Set(body.courseIds.map(Number).filter((n) => Number.isFinite(n) && n > 0));
      const [existingEnr, courseDocs] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.enrollments), where("student_id", "==", id), limit(100))),
        readCollectionDocs(COLLECTIONS.courses, 200)
      ]);
      const courseMap = new Map(courseDocs.map((c) => [Number(c.id), c]));
      const ownerUid = String(found.data.authUid || "");
      const studentCode = String(found.data.student_id || "");
      const studentEmail = String(patch.email ?? found.data.email ?? "").trim().toLowerCase();
      const batchId = body.batch_id || body.batchId ? Number(body.batch_id || body.batchId) : void 0;
      const batchName = body.batch_name !== void 0 || body.batchName !== void 0 ? String(body.batch_name ?? body.batchName ?? "").trim() : void 0;
      const startDate = body.course_start_date !== void 0 || body.startDate !== void 0 ? String(body.course_start_date ?? body.startDate ?? "") : void 0;
      const endDate = body.expected_completion_date !== void 0 || body.endDate !== void 0 ? String(body.expected_completion_date ?? body.endDate ?? "") : void 0;
      const now = nowIso();
      const batch = writeBatch(db);
      const existingByCourse = /* @__PURE__ */ new Map();
      for (const d of existingEnr.docs) {
        const ed = d.data();
        const cid = Number(ed.course_id);
        existingByCourse.set(cid, { ref: d.ref, data: ed });
        if (!targetCourseIds.has(cid)) {
          if (ed.enrollment_status !== "removed") {
            batch.update(d.ref, {
              enrollment_status: "removed",
              removed_at: now,
              removed_by: actor,
              updated_at: now
            });
          }
        } else {
          const course = courseMap.get(cid);
          const enrPatch = {
            enrollment_status: "active",
            student_email: studentEmail,
            ownerUid: ownerUid || String(ed.ownerUid || ""),
            course_title: String(course?.title || ed.course_title || `Course ${cid}`),
            course_name: String(course?.title || ed.course_name || `Course ${cid}`),
            course_duration: String(course?.estimated_duration || ed.course_duration || ""),
            removed_at: null,
            removed_by: null,
            updated_at: now
          };
          if (batchId !== void 0) enrPatch.batch_id = batchId;
          if (batchName !== void 0) enrPatch.batch_name = batchName;
          if (startDate !== void 0 && startDate) enrPatch.course_start_date = startDate;
          if (endDate !== void 0 && endDate) enrPatch.expected_completion_date = endDate;
          batch.update(d.ref, enrPatch);
        }
      }
      for (const cid of targetCourseIds) {
        if (!existingByCourse.has(cid)) {
          const course = courseMap.get(cid);
          batch.set(
            doc(db, COLLECTIONS.enrollments, `${id}_${cid}`),
            withTimestamps({
              id: id * 1e3 + cid,
              student_id: id,
              student_doc_id: found.docId,
              student_code: studentCode,
              student_email: studentEmail,
              course_id: cid,
              course_doc_id: String(course?._docId || cid),
              course_title: String(course?.title || `Course ${cid}`),
              course_name: String(course?.title || `Course ${cid}`),
              course_duration: String(course?.estimated_duration || ""),
              ownerUid,
              batch_id: batchId ?? null,
              batch_name: batchName ?? "",
              assigned_by: actor,
              assigned_at: now,
              enrollment_date: String(patch.enrollment_date || found.data.enrollment_date || now.slice(0, 10)),
              course_start_date: startDate || String(patch.valid_from || found.data.valid_from || now.slice(0, 10)),
              expected_completion_date: endDate || String(patch.valid_until || found.data.valid_until || ""),
              enrollment_status: "active",
              completion_status: "in_progress",
              certificate_eligible: 0
            })
          );
        }
      }
      await batch.commit();
    }
    await logAdminAudit(actor, "update_student", "student", id);
    return { handled: true, data: { ok: true } };
  }
  if (studentIdMatch && method === "DELETE") {
    const id = parseNumberId(studentIdMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error("Student not found.");
    const confirmCode = (params.get("confirmStudentId") || "").trim().toUpperCase();
    if (confirmCode && confirmCode !== String(found.data.student_id || "").toUpperCase()) {
      throw new Error("Confirmation Student ID does not match.");
    }
    const paySnap = await getDocs(query(collection(db, COLLECTIONS.payments), where("student_id", "==", id), limit(200)));
    const batch = writeBatch(db);
    for (const p of paySnap.docs) {
      const pd = p.data();
      const retId = `ret_${Date.now()}_${p.id}`;
      batch.set(doc(db, COLLECTIONS.retainedFinancialRecords, retId), {
        id: Date.now(),
        original_student_pk: id,
        student_code: String(found.data.student_id || ""),
        record_kind: pd.payment_category === "fee" ? "fee_payment" : "note_payment",
        receipt_or_ref: String(pd.receipt_number || pd.utr || pd.reference_no || ""),
        amount_inr: Number(pd.amount_inr || Number(pd.amount_paise || 0) / 100),
        status: String(pd.status || ""),
        paid_at: String(pd.paid_at || ""),
        summary_json: JSON.stringify(pd),
        retained_reason: "student_deleted_by_admin",
        deleted_by: actor,
        deleted_at: nowIso()
      });
    }
    const studentCode = String(found.data.student_id || "");
    const codeKey = studentCode ? safeDocId(normalizeCode(studentCode)) : "";
    if (codeKey) {
      batch.delete(doc(db, COLLECTIONS.studentCodes, codeKey));
    }
    batch.delete(doc(db, COLLECTIONS.students, found.docId));
    await batch.commit();
    await logAdminAudit(actor, "delete_student", "student", id, { retainedPayments: paySnap.size });
    return {
      handled: true,
      data: {
        ok: true,
        deletedStudentId: studentCode || String(id),
        retainedFinancialRecords: paySnap.size,
        retainedFinancialCount: paySnap.size
      }
    };
  }
  const studentPhotoMatch = path2.match(/^\/api\/admin\/students\/(\d+)\/photo$/);
  if (studentPhotoMatch && method === "POST" && formData) {
    const id = parseNumberId(studentPhotoMatch[1]);
    const file = formData.get("photo") || formData.get("file");
    if (!(file instanceof File)) throw new Error("Please choose a student photograph.");
    const stored = await storeFileSafely(file, "student_photos");
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error("Student not found.");
    await updateDoc(doc(db, COLLECTIONS.students, found.docId), withTimestamps({ photo_data_url: stored.url, avatar_url: stored.url }, false));
    return { handled: true, data: { ok: true, photo_url: stored.url } };
  }
  const studentProfileMatch = path2.match(/^\/api\/admin\/students\/(\d+)\/(profile|full-profile)$/);
  if (studentProfileMatch && method === "GET") {
    const id = parseNumberId(studentProfileMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error("Student not found.");
    const [enrollments, courses, payments, attendance, certs, idCards, feeSnap, attempts, projects, auditSnap] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.enrollments), where("student_id", "==", id), limit(50))),
      readCollectionDocs(COLLECTIONS.courses),
      getDocs(query(collection(db, COLLECTIONS.payments), where("student_id", "==", id), limit(100))),
      getDocs(query(collection(db, COLLECTIONS.attendance), where("student_id", "==", id), limit(200))),
      getDocs(query(collection(db, COLLECTIONS.certificates), where("student_id", "==", id), limit(50))),
      getDocs(query(collection(db, COLLECTIONS.idCards), where("student_id", "==", id), limit(20))),
      getDoc(doc(db, COLLECTIONS.fees, safeDocId(String(id)))),
      getDocs(query(collection(db, COLLECTIONS.examAttempts), where("student_id", "==", id), limit(50))),
      getDocs(query(collection(db, COLLECTIONS.projects), where("student_id", "==", id), limit(50))),
      getDocs(query(collection(db, COLLECTIONS.auditLogs), where("target_id", "==", String(id)), limit(30)))
    ]);
    const courseMap = new Map(courses.map((c) => [Number(c.id), c]));
    const allEnrollments = enrollments.docs.map((d) => {
      const e = d.data();
      const course = courseMap.get(Number(e.course_id));
      return {
        ...e,
        enrollment_id: e.id,
        course_doc_id: String(e.course_doc_id || course?._docId || e.course_id),
        course_title: String(course?.title || e.course_title || "Course"),
        course_slug: String(course?.slug || ""),
        estimated_duration: String(course?.estimated_duration || e.course_duration || ""),
        enrollment_status: String(e.enrollment_status || "active")
      };
    });
    const activeEnrollments = allEnrollments.filter(
      (e) => e.enrollment_status !== "removed" && e.enrollment_status !== "archived"
    );
    const attendanceRecords = attendance.docs.map((d) => {
      const a = d.data();
      return {
        ...a,
        course_title: String(courseMap.get(Number(a.course_id))?.title || a.course_title || "Course")
      };
    }).sort((a, b) => String(b.attendance_date || "").localeCompare(String(a.attendance_date || "")));
    const attTotal = attendanceRecords.length;
    const attPresent = attendanceRecords.filter((a) => a.status === "present").length;
    const attAbsent = attendanceRecords.filter((a) => a.status === "absent").length;
    const attLate = attendanceRecords.filter((a) => a.status === "late").length;
    const attExcused = attendanceRecords.filter((a) => a.status === "excused").length;
    const paymentRows = payments.docs.map((d) => d.data());
    const feeAccountData = feeSnap.exists() ? feeSnap.data() : null;
    const feePayments = paymentRows.filter((p) => p.payment_category === "fee" || !p.payment_category);
    const computedFee = computeFeeSummary(feeAccountData, [], feePayments, []);
    return {
      handled: true,
      data: {
        student: found.data,
        enrollments: activeEnrollments,
        enrollmentHistory: allEnrollments,
        attendanceSummary: {
          total: attTotal,
          present: attPresent,
          absent: attAbsent,
          late: attLate,
          excused: attExcused,
          percentage: attTotal > 0 ? Math.round((attPresent + attLate) / attTotal * 100) : null
        },
        attendanceRecords,
        attendance: attendanceRecords,
        payments: paymentRows,
        certificates: certs.docs.map((d) => {
          const c = d.data();
          return {
            ...c,
            course_title: String(c.course_title || c.course_title_snapshot || "Course"),
            issued_at: String(c.issued_at || c.issue_date || ""),
            grade: c.grade || c.grade_remark || null
          };
        }),
        idCards: idCards.docs.map((d) => d.data()),
        examAttempts: attempts.docs.map((d) => {
          const a = d.data();
          return {
            ...a,
            course_title: String(courseMap.get(Number(a.course_id))?.title || a.course_title || "Course")
          };
        }),
        projects: projects.docs.map((d) => {
          const p = d.data();
          return {
            ...p,
            course_title: String(courseMap.get(Number(p.course_id))?.title || p.course_title || "Course")
          };
        }),
        feeAccount: feeAccountData,
        feeLedger: {
          summary: {
            has_plan: computedFee.has_plan,
            total_payable_inr: computedFee.total_fee_inr,
            net_paid_inr: computedFee.net_paid_inr,
            outstanding_inr: computedFee.outstanding_inr,
            status: computedFee.fee_status
          },
          payments: feePayments.map((p) => ({
            ...p,
            amount_inr: Number(p.amount_inr ?? Number(p.amount_paise || 0) / 100)
          }))
        },
        auditTimeline: auditSnap.docs.map((d) => d.data()).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
      }
    };
  }
  const studentArchiveMatch = path2.match(/^\/api\/admin\/students\/(\d+)\/(archive|restore)$/);
  if (studentArchiveMatch && method === "POST") {
    const id = parseNumberId(studentArchiveMatch[1]);
    const action = studentArchiveMatch[2];
    const found = await findDocByNumericId(COLLECTIONS.students, id);
    if (!found) throw new Error("Student not found.");
    await updateDoc(
      doc(db, COLLECTIONS.students, found.docId),
      withTimestamps(
        action === "archive" ? { status: "inactive", archived_at: nowIso(), archived_by: actor } : { status: "active", archived_at: null, archived_by: null },
        false
      )
    );
    await logAdminAudit(actor, `${action}_student`, "student", id);
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/students/bulk-archive" && method === "POST") {
    const ids = Array.isArray(body.studentIds) ? body.studentIds.map(Number) : [];
    const batch = writeBatch(db);
    for (const id of ids) {
      const f = await findDocByNumericId(COLLECTIONS.students, id);
      if (f) batch.update(doc(db, COLLECTIONS.students, f.docId), withTimestamps({ status: "inactive", archived_at: nowIso(), archived_by: actor }, false));
    }
    await batch.commit();
    return { handled: true, data: { ok: true, count: ids.length, archivedCount: ids.length } };
  }
  if (path2 === "/api/admin/students/bulk-restore" && method === "POST") {
    const ids = Array.isArray(body.studentIds) ? body.studentIds.map(Number) : [];
    const batch = writeBatch(db);
    for (const id of ids) {
      const f = await findDocByNumericId(COLLECTIONS.students, id);
      if (f) batch.update(doc(db, COLLECTIONS.students, f.docId), withTimestamps({ status: "active", archived_at: null, archived_by: null }, false));
    }
    await batch.commit();
    return { handled: true, data: { ok: true, count: ids.length, restoredCount: ids.length } };
  }
  if (path2 === "/api/admin/students/bulk-delete" && method === "POST") {
    const confirmPhrase = String(body.confirmPhrase || "").trim().toUpperCase();
    if (confirmPhrase !== "PERMANENT DELETE") {
      throw new Error('Please type "PERMANENT DELETE" to confirm bulk deletion.');
    }
    const ids = Array.isArray(body.studentIds) ? Array.from(new Set(body.studentIds.map(Number).filter((n) => Number.isFinite(n) && n > 0))) : [];
    let deletedCount = 0;
    let retainedFinancialRecords = 0;
    for (const id of ids) {
      const found = await findDocByNumericId(COLLECTIONS.students, id);
      if (!found) continue;
      const studentCode = String(found.data.student_id || "");
      const paySnap = await getDocs(query(collection(db, COLLECTIONS.payments), where("student_id", "==", id), limit(200)));
      const batch = writeBatch(db);
      for (const p of paySnap.docs) {
        const pd = p.data();
        const retId = `ret_${Date.now()}_${id}_${p.id}`;
        batch.set(doc(db, COLLECTIONS.retainedFinancialRecords, retId), {
          id: Date.now(),
          original_student_pk: id,
          student_code: studentCode,
          record_kind: pd.payment_category === "fee" ? "fee_payment" : "note_payment",
          receipt_or_ref: String(pd.receipt_number || pd.utr || pd.reference_no || ""),
          amount_inr: Number(pd.amount_inr || Number(pd.amount_paise || 0) / 100),
          status: String(pd.status || ""),
          paid_at: String(pd.paid_at || ""),
          summary_json: JSON.stringify(pd),
          retained_reason: "student_bulk_deleted_by_admin",
          deleted_by: actor,
          deleted_at: nowIso()
        });
      }
      if (studentCode) {
        batch.delete(doc(db, COLLECTIONS.studentCodes, safeDocId(normalizeCode(studentCode))));
      }
      batch.delete(doc(db, COLLECTIONS.students, found.docId));
      await batch.commit();
      deletedCount += 1;
      retainedFinancialRecords += paySnap.size;
      await logAdminAudit(actor, "bulk_delete_student", "student", id, { retainedPayments: paySnap.size });
    }
    return {
      handled: true,
      data: { ok: true, deletedCount, retainedFinancialRecords }
    };
  }
  const resetPwMatch = path2.match(/^\/api\/admin\/students\/(\d+)\/reset-password$/);
  if (path2 === "/api/admin/students/reset-password" || resetPwMatch) {
    let targetEmail = String(body.email || "").trim();
    if (!targetEmail && resetPwMatch) {
      const id = parseNumberId(resetPwMatch[1]);
      const found = await findDocByNumericId(COLLECTIONS.students, id);
      targetEmail = String(found?.data?.email || "").trim();
    } else if (!targetEmail && body.studentId) {
      const found = await findDocByNumericId(COLLECTIONS.students, Number(body.studentId));
      targetEmail = String(found?.data?.email || "").trim();
    }
    const studentPk = resetPwMatch ? parseNumberId(resetPwMatch[1]) : Number(body.studentId || 0);
    const newPass = String(body.newPassword || body.temporaryPassword || body.password || "").trim();
    if (!studentPk) {
      throw new Error("Student ID is required to reset password.");
    }
    if (newPass.length < 6) {
      throw new Error("Provide a temporary password of at least 6 characters.");
    }
    await setStudentPasswordByAdmin(studentPk, newPass);
    await logAdminAudit(actor, "reset_student_password", "student", studentPk, { email: targetEmail || null });
    return {
      handled: true,
      data: {
        ok: true,
        message: "Temporary password updated in PostgreSQL. Share it securely with the student."
      }
    };
  }
  if (path2 === "/api/admin/students/export" && method === "GET") {
    const students = await readCollectionDocs(COLLECTIONS.students, 1e3);
    const blob = buildCsvBlob(
      ["Student ID", "Full Name", "Email", "Phone", "Status", "Valid From", "Valid Until"],
      students.map((s) => [s.student_id, s.full_name, s.email, s.phone, s.status, s.valid_from, s.valid_until])
    );
    return {
      handled: true,
      blob: { blob, contentType: "text/csv;charset=utf-8", filename: `BrightFuture_Students_${nowIso().slice(0, 10)}.csv` }
    };
  }
  if (path2 === "/api/admin/students/import/template" && method === "GET") {
    const blob = buildCsvBlob(
      ["student_id", "full_name", "email", "phone", "valid_from", "valid_until"],
      [["BF-2026-101", "Sample Student", "student@example.com", "9876543210", nowIso().slice(0, 10), "2027-12-31"]]
    );
    return {
      handled: true,
      blob: { blob, contentType: "text/csv;charset=utf-8", filename: "BrightFuture_Student_Import_Template.csv" }
    };
  }
  if (path2 === "/api/admin/students/import/preview" && method === "POST" && formData) {
    const file = formData.get("file");
    if (!(file instanceof File)) throw new Error("Please upload a CSV or XLSX spreadsheet.");
    const lowerName = file.name.toLowerCase();
    let headers = [];
    let rawRows = [];
    if (lowerName.endsWith(".xlsx")) {
      const wb = new ExcelJS.Workbook();
      const arrayBuf = await file.arrayBuffer();
      await wb.xlsx.load(arrayBuf);
      const sheet = wb.worksheets[0];
      if (!sheet) throw new Error("The uploaded workbook contains no sheets.");
      const headerRow = sheet.getRow(1);
      const colHeaders = [];
      headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        colHeaders[colNumber] = String(cell.text || cell.value || `Column_${colNumber}`).trim();
      });
      headers = colHeaders.filter(Boolean);
      sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber === 1) return;
        const cells = {};
        let hasAny = false;
        colHeaders.forEach((h, colIdx) => {
          if (!h) return;
          const v = row.getCell(colIdx).value;
          const val = v && typeof v === "object" && "text" in v ? String(v.text) : v;
          if (val !== null && val !== void 0 && String(val).trim() !== "") hasAny = true;
          cells[h] = val ?? "";
        });
        if (hasAny) rawRows.push({ rowNumber, cells });
      });
    } else {
      const text = await file.text();
      const parsed = parseCsvText(text);
      headers = parsed[0] ? Object.keys(parsed[0]) : [];
      rawRows = parsed.slice(0, 500).map((cells, idx) => ({ rowNumber: idx + 2, cells }));
    }
    const [courses, students] = await Promise.all([
      readCollectionDocs(COLLECTIONS.courses, 100),
      readCollectionDocs(COLLECTIONS.students, 1e3)
    ]);
    const suggestedMapping = suggestColumnMapping(headers);
    const previewRows = validateAndNormalizeImportRows({
      rawRows,
      columnMapping: suggestedMapping,
      courses: courses.map((c) => ({ id: Number(c.id), slug: String(c.slug || ""), title: String(c.title || "") })),
      existingStudents: students.map((s) => ({
        id: Number(s.id),
        student_id: String(s.student_id || ""),
        email: s.email ? String(s.email) : null
      }))
    });
    return {
      handled: true,
      data: {
        fileName: file.name,
        totalRows: previewRows.length,
        validNewCount: previewRows.filter((r) => r.rowStatus === "valid_new").length,
        validUpdateCount: previewRows.filter((r) => r.rowStatus === "valid_update").length,
        duplicateCount: previewRows.filter((r) => r.rowStatus === "duplicate").length,
        invalidCount: previewRows.filter((r) => r.rowStatus === "invalid").length,
        detectedHeaders: headers,
        suggestedMapping,
        rows: previewRows
      }
    };
  }
  if (path2 === "/api/admin/students/import/remap" && method === "POST") {
    const fileName = String(body.fileName || "students_import.csv");
    const headers = Array.isArray(body.headers) ? body.headers.map(String) : [];
    const rawRows = Array.isArray(body.rawRows) ? body.rawRows.map((r, idx) => ({
      rowNumber: Number(r.rowNumber || idx + 2),
      cells: r.cells && typeof r.cells === "object" ? r.cells : {}
    })) : [];
    const columnMapping = body.columnMapping && typeof body.columnMapping === "object" ? body.columnMapping : {};
    const [courses, students] = await Promise.all([
      readCollectionDocs(COLLECTIONS.courses, 100),
      readCollectionDocs(COLLECTIONS.students, 1e3)
    ]);
    const previewRows = validateAndNormalizeImportRows({
      rawRows,
      columnMapping,
      courses: courses.map((c) => ({ id: Number(c.id), slug: String(c.slug || ""), title: String(c.title || "") })),
      existingStudents: students.map((s) => ({
        id: Number(s.id),
        student_id: String(s.student_id || ""),
        email: s.email ? String(s.email) : null
      }))
    });
    return {
      handled: true,
      data: {
        fileName,
        totalRows: previewRows.length,
        validNewCount: previewRows.filter((r) => r.rowStatus === "valid_new").length,
        validUpdateCount: previewRows.filter((r) => r.rowStatus === "valid_update").length,
        duplicateCount: previewRows.filter((r) => r.rowStatus === "duplicate").length,
        invalidCount: previewRows.filter((r) => r.rowStatus === "invalid").length,
        detectedHeaders: headers,
        suggestedMapping: columnMapping,
        rows: previewRows
      }
    };
  }
  if (path2 === "/api/admin/students/import/execute" && method === "POST") {
    const mode = String(body.mode || "skip_duplicates");
    const rows = Array.isArray(body.rows) ? body.rows : [];
    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const generatedCredentials = [];
    for (const row of rows) {
      const previewRow = row;
      const norm = previewRow.normalized;
      if (previewRow.rowStatus === "invalid") {
        skippedCount += 1;
        continue;
      }
      if (previewRow.rowStatus === "duplicate" && mode !== "update_existing") {
        skippedCount += 1;
        continue;
      }
      const name = String(norm?.fullName || row.full_name || row.name || "").trim();
      if (!name) {
        skippedCount += 1;
        continue;
      }
      const email = String(norm?.email || row.email || "").trim();
      const studentCode = String(norm?.studentId || row.student_id || "").trim();
      const phone = String(norm?.phone || row.phone || "").trim();
      const validFrom = String(norm?.validFrom || row.valid_from || nowIso().slice(0, 10));
      const validUntil = String(norm?.validUntil || row.valid_until || "2027-12-31");
      const courseIds = Array.isArray(norm?.assignedCourseIds) ? norm.assignedCourseIds : [];
      const temporaryPassword = norm?.password || void 0;
      if (previewRow.rowStatus === "valid_update" && mode === "update_existing" && previewRow.existingStudentIdDb) {
        try {
          const existing = await findDocByNumericId(COLLECTIONS.students, previewRow.existingStudentIdDb);
          if (existing) {
            await updateDoc(
              doc(db, COLLECTIONS.students, existing.docId),
              withTimestamps({ full_name: name, email, phone, valid_from: validFrom, valid_until: validUntil }, false)
            );
            updatedCount += 1;
            continue;
          }
        } catch {
          failedCount += 1;
          continue;
        }
      }
      if (previewRow.rowStatus === "valid_update" && mode !== "update_existing") {
        skippedCount += 1;
        continue;
      }
      try {
        const res = await handleAdminFirestoreRequest(
          "/api/admin/students",
          "POST",
          new URLSearchParams(),
          {
            student_id: studentCode,
            full_name: name,
            email,
            phone,
            valid_from: validFrom,
            valid_until: validUntil,
            courseIds,
            ...temporaryPassword ? { temporaryPassword } : {}
          },
          void 0,
          adminCtx
        );
        importedCount += 1;
        const created = res.data || {};
        if (created.temporaryPassword) {
          generatedCredentials.push({
            studentId: created.studentId || created.student_id || studentCode,
            fullName: name,
            temporaryPassword: created.temporaryPassword
          });
        }
      } catch {
        failedCount += 1;
      }
    }
    const histId = await nextAdminNumericId("importHistory");
    await setDoc(
      doc(db, COLLECTIONS.importHistory, safeDocId(String(histId))),
      withTimestamps({
        id: histId,
        file_name: String(body.fileName || "students_import.csv"),
        import_mode: mode,
        total_rows: rows.length,
        imported_count: importedCount,
        updated_count: updatedCount,
        skipped_count: skippedCount,
        failed_count: failedCount,
        status: "completed",
        error_summary: null,
        imported_by: actor
      })
    );
    return {
      handled: true,
      data: {
        ok: true,
        importedCount,
        updatedCount,
        skippedCount,
        failedCount,
        generatedCredentials
      }
    };
  }
  if (path2 === "/api/admin/students/import/history" && method === "GET") {
    const history = await readCollectionDocs(COLLECTIONS.importHistory, 50);
    return { handled: true, data: { history: history.sort((a, b) => Number(b.id) - Number(a.id)) } };
  }
  if (path2 === "/api/admin/students/retained-financial-records" && method === "GET") {
    const records = await readCollectionDocs(COLLECTIONS.retainedFinancialRecords, 200);
    return { handled: true, data: { records } };
  }
  const normalizeStringList = (raw) => {
    if (Array.isArray(raw)) {
      return raw.map((v) => String(v || "").trim()).filter(Boolean);
    }
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (!trimmed) return [];
      const parsed = safeJsonParse(trimmed, null);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v || "").trim()).filter(Boolean);
      }
      return trimmed.split(/\r?\n|,/).map((v) => v.trim()).filter(Boolean);
    }
    return [];
  };
  if (path2 === "/api/admin/courses" && method === "GET") {
    const [courses, modules, lessons, roadmaps, notes, assessments, exercises, briefs, resources, glossary, enrollments] = await Promise.all([
      readCollectionDocs(COLLECTIONS.courses, 100),
      readCollectionDocs(COLLECTIONS.modules, 300),
      readCollectionDocs(COLLECTIONS.lessons, 500),
      readCollectionDocs(COLLECTIONS.roadmaps, 300),
      readCollectionDocs(COLLECTIONS.notes, 300),
      readCollectionDocs(COLLECTIONS.exams, 300),
      readCollectionDocs(COLLECTIONS.assignments, 300),
      readCollectionDocs(COLLECTIONS.projectBriefs, 200),
      readCollectionDocs(COLLECTIONS.resources, 200),
      readCollectionDocs(COLLECTIONS.glossary, 300),
      readCollectionDocs(COLLECTIONS.enrollments, 1e3)
    ]);
    const enrolledCountByCourse = /* @__PURE__ */ new Map();
    for (const enr of enrollments) {
      if (String(enr.enrollment_status || "active").toLowerCase() === "removed") continue;
      const cid = Number(enr.course_id);
      if (!Number.isFinite(cid)) continue;
      enrolledCountByCourse.set(cid, (enrolledCountByCourse.get(cid) || 0) + 1);
    }
    const enriched = courses.sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0) || Number(a.id || 0) - Number(b.id || 0)).map((c) => {
      const cid = Number(c.id);
      const cMods = modules.filter((m) => Number(m.course_id) === cid).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map((m) => ({
        ...m,
        lessons: lessons.filter((l) => Number(l.module_id) === Number(m.id)).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
      }));
      const cRoadmaps = roadmaps.filter((r) => Number(r.course_id) === cid).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
      const cAssessments = assessments.filter((a) => Number(a.course_id) === cid).map((a) => {
        let parsedQuestions = [];
        if (Array.isArray(a.questions)) parsedQuestions = a.questions;
        else if (typeof a.questions_json === "string") {
          const parsed = safeJsonParse(a.questions_json, []);
          if (Array.isArray(parsed)) parsedQuestions = parsed;
        }
        return { ...a, questions: parsedQuestions };
      });
      const cBriefs = briefs.filter((b) => Number(b.course_id) === cid);
      return {
        ...c,
        prerequisites: Array.isArray(c.prerequisites) ? c.prerequisites : safeJsonParse(c.prerequisites_json, []),
        learning_objectives: Array.isArray(c.learning_objectives) ? c.learning_objectives : safeJsonParse(c.learning_objectives_json, []),
        tools_and_technologies: Array.isArray(c.tools_and_technologies) ? c.tools_and_technologies : safeJsonParse(c.tools_and_technologies_json, []),
        career_outlook: c.career_outlook && typeof c.career_outlook === "object" ? c.career_outlook : safeJsonParse(c.career_outlook_json, {}),
        public_sections: c.public_sections && typeof c.public_sections === "object" ? c.public_sections : safeJsonParse(c.public_sections_json, {}),
        enrolledCount: enrolledCountByCourse.get(cid) || 0,
        modules: cMods,
        roadmap_stages: cRoadmaps,
        roadmapStages: cRoadmaps,
        notes: notes.filter((n) => Number(n.course_id) === cid),
        assessments: cAssessments,
        exercises: exercises.filter((e) => Number(e.course_id) === cid),
        project_briefs: cBriefs,
        projectBriefs: cBriefs,
        resources: resources.filter((r) => Number(r.course_id) === cid),
        glossary: glossary.filter((g) => Number(g.course_id) === cid)
      };
    });
    return { handled: true, data: { courses: enriched } };
  }
  if (path2 === "/api/admin/courses" && method === "POST") {
    const title = String(body.title || "").trim();
    if (!title) throw new Error("Course title is required.");
    const existingCourses = await readCollectionDocs(COLLECTIONS.courses, 100);
    const existingSlugs = new Set(existingCourses.map((c) => String(c.slug || "").toLowerCase()));
    const baseSlug = safeSlug(String(body.slug || title)) || `course-${Date.now()}`;
    let slug = baseSlug;
    let suffix = 2;
    while (existingSlugs.has(slug.toLowerCase())) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    const id = await nextAdminNumericId("courses");
    const maxSort = existingCourses.reduce((max, c) => Math.max(max, Number(c.sort_order || 0)), 0);
    const status = String(body.status || "active");
    const publishStatus = String(
      body.publish_status || body.publishStatus || (status === "active" ? "published" : status === "archived" ? "archived" : "draft")
    );
    const prerequisites = normalizeStringList(body.prerequisites);
    const learningObjectives = normalizeStringList(body.learning_objectives ?? body.learningObjectives);
    const toolsAndTech = normalizeStringList(body.tools_and_technologies ?? body.toolsAndTechnologies);
    const isPublicSyllabus = body.is_public_syllabus !== void 0 ? Number(body.is_public_syllabus ? 1 : 0) : body.isPublicSyllabus !== void 0 ? Number(body.isPublicSyllabus ? 1 : 0) : 1;
    const docData = withTimestamps({
      id,
      slug,
      title,
      short_description: String(body.short_description ?? body.shortDescription ?? "").trim(),
      full_description: String(body.full_description ?? body.fullDescription ?? body.short_description ?? body.shortDescription ?? "").trim(),
      intro_markdown: String(body.intro_markdown ?? body.introMarkdown ?? "").trim(),
      syllabus_summary: String(body.syllabus_summary ?? body.syllabusSummary ?? "").trim(),
      icon_key: String(body.icon_key ?? body.iconKey ?? "code"),
      sort_order: Number(body.sort_order ?? body.sortOrder ?? maxSort + 1) || maxSort + 1,
      status,
      publish_status: publishStatus,
      is_public_syllabus: isPublicSyllabus,
      is_core_catalogue: 0,
      estimated_duration: String(body.estimated_duration ?? body.estimatedDuration ?? "").trim(),
      default_fee_inr: 0,
      prerequisites_json: JSON.stringify(prerequisites),
      learning_objectives_json: JSON.stringify(learningObjectives),
      tools_and_technologies_json: JSON.stringify(toolsAndTech),
      career_outlook_json: JSON.stringify(body.career_outlook ?? body.careerOutlook ?? {}),
      public_sections_json: JSON.stringify(body.public_sections ?? body.publicSections ?? {}),
      version: 1,
      updated_by: actor
    });
    await setDoc(doc(db, COLLECTIONS.courses, safeDocId(String(id))), docData);
    await saveContentVersion("course", id, id, title, docData, actor, "Created course");
    await bumpContentRevision();
    await logAdminAudit(actor, "create_course", "course", id, { title, slug });
    return {
      handled: true,
      data: {
        ok: true,
        id,
        course: {
          ...docData,
          prerequisites,
          learning_objectives: learningObjectives,
          tools_and_technologies: toolsAndTech,
          enrolledCount: 0,
          modules: [],
          roadmap_stages: [],
          roadmapStages: [],
          notes: [],
          assessments: [],
          exercises: [],
          project_briefs: [],
          projectBriefs: [],
          resources: [],
          glossary: []
        }
      }
    };
  }
  const courseUpdateMatch = path2.match(/^\/api\/admin\/courses\/(\d+)$/);
  if (courseUpdateMatch && method === "PUT") {
    const id = parseNumberId(courseUpdateMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.courses, id);
    if (!found) throw new Error("Course not found.");
    const nextVer = Number(found.data.version || 1) + 1;
    const updates = {
      version: nextVer,
      updated_by: actor
    };
    if (body.title !== void 0) {
      const nextTitle = String(body.title || "").trim();
      if (!nextTitle) throw new Error("Course title cannot be empty.");
      updates.title = nextTitle;
    }
    if (body.slug !== void 0) {
      const nextSlug = safeSlug(String(body.slug || ""));
      if (!nextSlug) throw new Error("Course slug cannot be empty.");
      if (nextSlug !== String(found.data.slug || "").toLowerCase()) {
        const allCourses = await readCollectionDocs(COLLECTIONS.courses, 100);
        const duplicate = allCourses.find(
          (c) => Number(c.id) !== id && String(c.slug || "").toLowerCase() === nextSlug
        );
        if (duplicate) {
          throw new Error(`Slug "${nextSlug}" is already used by "${String(duplicate.title || "another course")}".`);
        }
      }
      updates.slug = nextSlug;
    }
    if (body.short_description !== void 0 || body.shortDescription !== void 0) {
      updates.short_description = String(body.short_description ?? body.shortDescription ?? "").trim();
    }
    if (body.full_description !== void 0 || body.fullDescription !== void 0) {
      updates.full_description = String(body.full_description ?? body.fullDescription ?? "").trim();
    }
    if (body.intro_markdown !== void 0 || body.introMarkdown !== void 0) {
      updates.intro_markdown = String(body.intro_markdown ?? body.introMarkdown ?? "").trim();
    }
    if (body.syllabus_summary !== void 0 || body.syllabusSummary !== void 0) {
      updates.syllabus_summary = String(body.syllabus_summary ?? body.syllabusSummary ?? "").trim();
    }
    if (body.icon_key !== void 0 || body.iconKey !== void 0) {
      updates.icon_key = String(body.icon_key ?? body.iconKey ?? "code");
    }
    if (body.sort_order !== void 0 || body.sortOrder !== void 0) {
      const parsedOrder = Number(body.sort_order ?? body.sortOrder);
      if (Number.isFinite(parsedOrder)) updates.sort_order = parsedOrder;
    }
    if (body.status !== void 0) {
      const nextStatus = String(body.status);
      updates.status = nextStatus;
      if (body.publish_status === void 0 && body.publishStatus === void 0) {
        updates.publish_status = nextStatus === "active" ? "published" : nextStatus === "archived" ? "archived" : "draft";
      }
    }
    if (body.publish_status !== void 0 || body.publishStatus !== void 0) {
      updates.publish_status = String(body.publish_status ?? body.publishStatus);
    }
    if (body.is_public_syllabus !== void 0 || body.isPublicSyllabus !== void 0) {
      const raw = body.is_public_syllabus ?? body.isPublicSyllabus;
      updates.is_public_syllabus = Number(raw ? 1 : 0);
    }
    if (body.estimated_duration !== void 0 || body.estimatedDuration !== void 0) {
      updates.estimated_duration = String(body.estimated_duration ?? body.estimatedDuration ?? "").trim();
    }
    if (body.prerequisites !== void 0 || body.prerequisites_json !== void 0) {
      const list = normalizeStringList(body.prerequisites ?? body.prerequisites_json);
      updates.prerequisites_json = JSON.stringify(list);
    }
    if (body.learning_objectives !== void 0 || body.learningObjectives !== void 0 || body.learning_objectives_json !== void 0) {
      const list = normalizeStringList(
        body.learning_objectives ?? body.learningObjectives ?? body.learning_objectives_json
      );
      updates.learning_objectives_json = JSON.stringify(list);
    }
    if (body.tools_and_technologies !== void 0 || body.toolsAndTechnologies !== void 0 || body.tools_and_technologies_json !== void 0) {
      const list = normalizeStringList(
        body.tools_and_technologies ?? body.toolsAndTechnologies ?? body.tools_and_technologies_json
      );
      updates.tools_and_technologies_json = JSON.stringify(list);
    }
    if (body.career_outlook !== void 0 || body.careerOutlook !== void 0) {
      updates.career_outlook_json = JSON.stringify(body.career_outlook ?? body.careerOutlook ?? {});
    }
    if (body.public_sections !== void 0 || body.publicSections !== void 0) {
      updates.public_sections_json = JSON.stringify(body.public_sections ?? body.publicSections ?? {});
    }
    const patch = withTimestamps(updates, false);
    await updateDoc(doc(db, COLLECTIONS.courses, found.docId), patch);
    await saveContentVersion(
      "course",
      id,
      id,
      String(updates.title || found.data.title || ""),
      { ...found.data, ...patch },
      actor,
      "Updated course details"
    );
    await bumpContentRevision();
    await logAdminAudit(actor, "update_course", "course", id, { fields: Object.keys(updates) });
    return { handled: true, data: { ok: true } };
  }
  if (courseUpdateMatch && method === "DELETE") {
    const id = parseNumberId(courseUpdateMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.courses, id);
    if (!found) throw new Error("Course not found.");
    const force = params.get("force") === "1";
    const enrSnap = await getDocs(
      query(collection(db, COLLECTIONS.enrollments), where("course_id", "==", id), limit(200))
    );
    const activeEnrollments = enrSnap.docs.filter(
      (d) => String(d.data().enrollment_status || "active").toLowerCase() !== "removed"
    );
    if (activeEnrollments.length > 0 && !force) {
      throw new Error(
        `This course currently has ${activeEnrollments.length} active student enrollment(s). Archive it instead or confirm permanent removal.`
      );
    }
    await deleteDoc(doc(db, COLLECTIONS.courses, found.docId));
    const subColls = [
      COLLECTIONS.modules,
      COLLECTIONS.lessons,
      COLLECTIONS.roadmaps,
      COLLECTIONS.notes,
      COLLECTIONS.assignments,
      COLLECTIONS.exams,
      COLLECTIONS.projectBriefs,
      COLLECTIONS.resources,
      COLLECTIONS.glossary
    ];
    for (const sc of subColls) {
      const snap = await getDocs(query(collection(db, sc), where("course_id", "==", id), limit(300)));
      if (!snap.empty) {
        const batch = writeBatch(db);
        for (const d of snap.docs) batch.delete(d.ref);
        await batch.commit();
      }
    }
    await bumpContentRevision();
    await logAdminAudit(actor, "delete_course", "course", id, {
      title: found.data.title || "",
      slug: found.data.slug || "",
      activeEnrollmentsAtDelete: activeEnrollments.length
    });
    return { handled: true, data: { ok: true, id } };
  }
  const courseStudentsMatch = path2.match(/^\/api\/admin\/courses\/(\d+)\/students$/);
  if (courseStudentsMatch && method === "GET") {
    const courseId = parseNumberId(courseStudentsMatch[1]);
    const [enrollments, students, lessons, progress, batches, certs] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.enrollments), where("course_id", "==", courseId), limit(500))),
      readCollectionDocs(COLLECTIONS.students, 500),
      getDocs(query(collection(db, COLLECTIONS.lessons), where("course_id", "==", courseId), limit(300))),
      getDocs(query(collection(db, COLLECTIONS.lessonProgress), where("course_id", "==", courseId), limit(1e3))),
      readCollectionDocs(COLLECTIONS.batches, 200),
      getDocs(query(collection(db, COLLECTIONS.certificates), where("course_id", "==", courseId), limit(500)))
    ]);
    const totalLessons = lessons.docs.filter(
      (d) => Number(d.data().is_published ?? 1) === 1
    ).length;
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const bMap = new Map(batches.map((b) => [Number(b.id), b]));
    const certByStudent = new Map(
      certs.docs.map((d) => d.data()).filter((c) => c.status === "valid").map((c) => [Number(c.student_id), c])
    );
    const rows = enrollments.docs.map((d) => ({ _docId: d.id, ...d.data() })).filter((e) => String(e.enrollment_status || "active").toLowerCase() !== "removed").map((e) => {
      const sid = Number(e.student_id);
      const s = sMap.get(sid);
      const done = progress.docs.filter((pd) => {
        const p = pd.data();
        return Number(p.student_id) === sid && Number(p.completed || 0) === 1;
      }).length;
      const batchId = e.batch_id ? Number(e.batch_id) : null;
      const batch = batchId ? bMap.get(batchId) : void 0;
      const cert = certByStudent.get(sid);
      return {
        enrollment_id: e.id ?? e._docId,
        _docId: e._docId,
        student_db_id: sid,
        student_id: String(s?.student_id || e.student_code || "\u2014"),
        full_name: String(s?.full_name || "Student"),
        phone: String(s?.phone || ""),
        email: String(s?.email || e.student_email || ""),
        status: String(s?.status || "active"),
        enrollment_status: String(e.enrollment_status || "active"),
        completion_status: String(e.completion_status || "in_progress"),
        certificate_eligible: Number(e.certificate_eligible || 0),
        batch_id: batchId,
        batch_name: String(batch?.batch_name || e.batch_name || ""),
        instructor_name: String(e.instructor_name || ""),
        completed_lessons: done,
        progress_pct: totalLessons > 0 ? Math.min(100, Math.round(done / totalLessons * 100)) : 0,
        certificate_code: cert ? String(cert.certificate_code || "") : null
      };
    });
    return { handled: true, data: { totalLessons, students: rows } };
  }
  const enrollmentCompletionMatch = path2.match(/^\/api\/admin\/enrollments\/([^/]+)\/completion$/);
  if (enrollmentCompletionMatch && (method === "POST" || method === "PUT")) {
    const rawId = decodeURIComponent(enrollmentCompletionMatch[1]);
    let foundRef = doc(db, COLLECTIONS.enrollments, safeDocId(rawId));
    let snap = await getDoc(foundRef);
    if (!snap.exists() && Number.isFinite(Number(rawId))) {
      const q = await getDocs(
        query(collection(db, COLLECTIONS.enrollments), where("id", "==", Number(rawId)), limit(1))
      );
      if (!q.empty) {
        foundRef = q.docs[0].ref;
        snap = q.docs[0];
      }
    }
    if (!snap.exists()) throw new Error("Enrollment record not found.");
    const patch = {
      completion_status: String(body.completionStatus ?? body.completion_status ?? "in_progress"),
      certificate_eligible: Number(body.certificateEligible ?? body.certificate_eligible ? 1 : 0),
      instructor_name: String(body.instructorName ?? body.instructor_name ?? "").trim()
    };
    const nextBatchId = body.batchId ?? body.batch_id;
    if (nextBatchId) {
      const bid = Number(nextBatchId);
      const bFound = await findDocByNumericId(COLLECTIONS.batches, bid);
      patch.batch_id = bid;
      patch.batch_name = bFound ? String(bFound.data.batch_name || "") : "";
    } else if (nextBatchId === null || nextBatchId === "") {
      patch.batch_id = null;
      patch.batch_name = "";
    }
    await updateDoc(foundRef, withTimestamps(patch, false));
    await logAdminAudit(actor, "update_enrollment_completion", "enrollment", rawId, patch);
    return { handled: true, data: { ok: true } };
  }
  const coursePublicSettingsMatch = path2.match(/^\/api\/admin\/courses\/(\d+)\/public-settings$/);
  if (coursePublicSettingsMatch && method === "PUT") {
    const id = parseNumberId(coursePublicSettingsMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.courses, id);
    if (!found) throw new Error("Course not found.");
    const rawIsPublic = body.is_public_syllabus ?? body.isPublicSyllabus;
    const isPublic = rawIsPublic === void 0 ? Number(found.data.is_public_syllabus ?? 1) : Number(rawIsPublic ? 1 : 0);
    const toolsRaw = body.tools_and_technologies ?? body.toolsAndTechnologies ?? body.tools_and_technologies_json;
    const toolsJson = toolsRaw === void 0 ? String(found.data.tools_and_technologies_json || "[]") : JSON.stringify(normalizeStringList(toolsRaw));
    const sectionsRaw = body.public_sections ?? body.publicSections ?? body.public_sections_json;
    const sectionsJson = sectionsRaw === void 0 ? String(found.data.public_sections_json || "{}") : typeof sectionsRaw === "string" ? sectionsRaw : JSON.stringify(sectionsRaw || {});
    const patchData = {
      is_public_syllabus: isPublic,
      estimated_duration: String(body.estimated_duration ?? body.estimatedDuration ?? found.data.estimated_duration ?? "").trim(),
      tools_and_technologies_json: toolsJson,
      public_sections_json: sectionsJson,
      updated_by: actor
    };
    if (body.status !== void 0) patchData.status = String(body.status);
    if (body.publish_status !== void 0 || body.publishStatus !== void 0) {
      patchData.publish_status = String(body.publish_status ?? body.publishStatus);
    }
    if (body.scheduled_at !== void 0 || body.scheduledAt !== void 0) {
      patchData.scheduled_at = body.scheduled_at ?? body.scheduledAt ?? null;
    }
    await updateDoc(doc(db, COLLECTIONS.courses, found.docId), withTimestamps(patchData, false));
    await bumpContentRevision();
    await logAdminAudit(actor, "update_course_public_settings", "course", id);
    return { handled: true, data: { ok: true } };
  }
  const coursePublicPreviewMatch = path2.match(/^\/api\/admin\/courses\/(\d+)\/public-preview$/);
  if (coursePublicPreviewMatch && method === "GET") {
    const id = parseNumberId(coursePublicPreviewMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.courses, id);
    if (!found) throw new Error("Course not found.");
    const [modules, lessons, roadmaps, briefs] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.modules), where("course_id", "==", id), limit(100))),
      getDocs(query(collection(db, COLLECTIONS.lessons), where("course_id", "==", id), limit(250))),
      getDocs(query(collection(db, COLLECTIONS.roadmaps), where("course_id", "==", id), limit(100))),
      getDocs(query(collection(db, COLLECTIONS.projectBriefs), where("course_id", "==", id), limit(50)))
    ]);
    const c = found.data;
    const lessonList = lessons.docs.map((d) => d.data());
    const moduleList = modules.docs.map((d) => d.data()).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map((m) => ({
      ...m,
      lessons: lessonList.filter((l) => Number(l.module_id) === Number(m.id)).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
    }));
    const stageList = roadmaps.docs.map((d) => d.data()).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map((st) => ({
      ...st,
      topics: safeJsonParse(st.topics_json, []),
      required_skills: safeJsonParse(st.required_skills_json, []),
      practical_tasks: safeJsonParse(st.practical_tasks_json, []),
      milestone_checkpoints: safeJsonParse(st.milestone_checkpoints_json, [])
    }));
    return {
      handled: true,
      data: {
        course: {
          ...c,
          prerequisites: safeJsonParse(c.prerequisites_json, []),
          learning_objectives: safeJsonParse(c.learning_objectives_json, []),
          tools_and_technologies: safeJsonParse(c.tools_and_technologies_json, []),
          career_outlook: safeJsonParse(c.career_outlook_json, {}),
          public_sections: safeJsonParse(c.public_sections_json, {}),
          modules: moduleList,
          roadmap: stageList,
          roadmap_stages: stageList,
          project_briefs: briefs.docs.map((d) => d.data())
        }
      }
    };
  }
  const courseSubCreate = path2.match(/^\/api\/admin\/courses\/(\d+)\/(modules|roadmap-stages|exercises|assessments|resources|glossary)$/);
  if (courseSubCreate && method === "POST") {
    const courseId = parseNumberId(courseSubCreate[1]);
    const kind = courseSubCreate[2];
    const collMap = {
      modules: COLLECTIONS.modules,
      "roadmap-stages": COLLECTIONS.roadmaps,
      exercises: COLLECTIONS.assignments,
      assessments: COLLECTIONS.exams,
      resources: COLLECTIONS.resources,
      glossary: COLLECTIONS.glossary
    };
    const coll = collMap[kind];
    const id = await nextAdminNumericId(coll);
    const payload = withTimestamps({
      ...body,
      id,
      course_id: courseId,
      is_published: Number(body.is_published ?? 1),
      publish_status: String(body.publish_status || (Number(body.is_published ?? 1) === 1 ? "published" : "draft")),
      version: 1,
      updated_by: actor
    });
    await setDoc(doc(db, coll, safeDocId(String(id))), payload);
    await bumpContentRevision();
    await logAdminAudit(actor, `create_${kind}`, kind, id, { courseId });
    return { handled: true, data: { ok: true, id, item: payload } };
  }
  const modLessonsMatch = path2.match(/^\/api\/admin\/modules\/(\d+)\/lessons$/);
  if (modLessonsMatch && method === "POST") {
    const moduleId = parseNumberId(modLessonsMatch[1]);
    const mod = await findDocByNumericId(COLLECTIONS.modules, moduleId);
    if (!mod) throw new Error("Module not found.");
    const id = await nextAdminNumericId(COLLECTIONS.lessons);
    const payload = withTimestamps({
      ...body,
      id,
      module_id: moduleId,
      course_id: Number(mod.data.course_id || body.course_id || 0),
      is_published: Number(body.is_published ?? 1),
      publish_status: String(body.publish_status || "published"),
      version: 1,
      updated_by: actor
    });
    await setDoc(doc(db, COLLECTIONS.lessons, safeDocId(String(id))), payload);
    await bumpContentRevision();
    return { handled: true, data: { ok: true, id, lesson: payload } };
  }
  const lessonAttachMatch = path2.match(/^\/api\/admin\/lessons\/(\d+)\/attachments$/);
  if (lessonAttachMatch && method === "POST") {
    const lessonId = parseNumberId(lessonAttachMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.lessons, lessonId);
    if (!found) throw new Error("Lesson not found.");
    const existing = Array.isArray(found.data.attachments) ? found.data.attachments : [];
    let newAttachment;
    if (formData) {
      const file = formData.get("file") || formData.get("attachment");
      if (!(file instanceof File) || file.size <= 0) throw new Error("Select a file to attach.");
      const stored = await storeFileSafely(file, "lesson_attachments");
      newAttachment = {
        id: Date.now() + Math.floor(Math.random() * 999),
        lesson_id: lessonId,
        file_name: stored.fileName,
        mime_type: stored.mimeType,
        file_size: stored.fileSize,
        url: stored.url,
        created_at: nowIso()
      };
    } else {
      const url = String(body.url || "").trim();
      if (!url) throw new Error("Attachment URL or file is required.");
      newAttachment = {
        id: Date.now() + Math.floor(Math.random() * 999),
        lesson_id: lessonId,
        file_name: String(body.file_name || body.title || "Attachment").trim(),
        mime_type: String(body.mime_type || "text/uri-list"),
        file_size: 0,
        url,
        created_at: nowIso()
      };
    }
    const nextAttachments = [...existing, newAttachment];
    await updateDoc(doc(db, COLLECTIONS.lessons, found.docId), withTimestamps({ attachments: nextAttachments }, false));
    await bumpContentRevision();
    return { handled: true, data: { ok: true, attachment: newAttachment, attachments: nextAttachments } };
  }
  const lessonAttachDelMatch = path2.match(/^\/api\/admin\/lesson-attachments\/(\d+)$/);
  if (lessonAttachDelMatch && method === "DELETE") {
    const attId = parseNumberId(lessonAttachDelMatch[1]);
    const allLessons = await readCollectionDocs(COLLECTIONS.lessons, 500);
    for (const l of allLessons) {
      const atts = Array.isArray(l.attachments) ? l.attachments : [];
      const filtered = atts.filter((a) => Number(a.id) !== attId);
      if (filtered.length !== atts.length) {
        await updateDoc(doc(db, COLLECTIONS.lessons, String(l._docId)), withTimestamps({ attachments: filtered }, false));
        await bumpContentRevision();
        return { handled: true, data: { ok: true } };
      }
    }
    throw new Error("Attachment not found.");
  }
  const entityCrudMatch = path2.match(/^\/api\/admin\/(modules|lessons|roadmap-stages|exercises|assessments|project-briefs|resources|glossary)\/(\d+)$/);
  if (entityCrudMatch) {
    const kind = entityCrudMatch[1];
    const id = parseNumberId(entityCrudMatch[2]);
    const collMap = {
      modules: COLLECTIONS.modules,
      lessons: COLLECTIONS.lessons,
      "roadmap-stages": COLLECTIONS.roadmaps,
      exercises: COLLECTIONS.assignments,
      assessments: COLLECTIONS.exams,
      "project-briefs": COLLECTIONS.projectBriefs,
      resources: COLLECTIONS.resources,
      glossary: COLLECTIONS.glossary
    };
    const versionTypeMap = {
      modules: "module",
      lessons: "lesson",
      "roadmap-stages": "roadmap_stage",
      exercises: "exercise",
      assessments: "assessment",
      "project-briefs": "project_brief",
      resources: "resource",
      glossary: "glossary"
    };
    const coll = collMap[kind];
    const found = await findDocByNumericId(coll, id);
    if (!found) throw new Error(`${kind} record not found.`);
    if (method === "PUT") {
      const nextVer = Number(found.data.version || 1) + 1;
      const patch = withTimestamps({ ...body, version: nextVer, updated_by: actor }, false);
      await updateDoc(doc(db, coll, found.docId), patch);
      await saveContentVersion(
        versionTypeMap[kind] || kind,
        id,
        Number(found.data.course_id || body.course_id || 0),
        String(body.title || found.data.title || found.data.term || kind),
        { ...found.data, ...patch },
        actor,
        `Updated ${kind}`
      ).catch(() => {
      });
      await bumpContentRevision();
      return { handled: true, data: { ok: true } };
    }
    if (method === "DELETE") {
      await deleteDoc(doc(db, coll, found.docId));
      await bumpContentRevision();
      await logAdminAudit(actor, `delete_${kind}`, kind, id);
      return { handled: true, data: { ok: true } };
    }
  }
  const publishResultsMatch = path2.match(/^\/api\/admin\/assessments\/(\d+)\/publish-results$/);
  if (publishResultsMatch && method === "POST") {
    const assessmentId = parseNumberId(publishResultsMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.exams, assessmentId);
    if (found) await updateDoc(doc(db, COLLECTIONS.exams, found.docId), { results_published: 1, updated_at: nowIso() });
    const attempts = await getDocs(query(collection(db, COLLECTIONS.examAttempts), where("assessment_id", "==", assessmentId), limit(500)));
    const batch = writeBatch(db);
    for (const d of attempts.docs) {
      batch.update(d.ref, { results_published: 1 });
    }
    await batch.commit();
    return { handled: true, data: { ok: true, updatedCount: attempts.size } };
  }
  if (path2 === "/api/admin/notes" && method === "POST") {
    const id = await nextAdminNumericId(COLLECTIONS.notes);
    let data = { ...body };
    if (formData) {
      data = {
        course_id: Number(formData.get("course_id") || formData.get("courseId") || 0),
        module_id: formData.get("module_id") ? Number(formData.get("module_id")) : null,
        lesson_id: formData.get("lesson_id") ? Number(formData.get("lesson_id")) : null,
        title: String(formData.get("title") || ""),
        description: String(formData.get("description") || ""),
        scope: String(formData.get("scope") || "course"),
        is_paid: Number(formData.get("is_paid") || 0),
        price_inr: Number(formData.get("price_inr") || 100),
        content_markdown: String(formData.get("content_markdown") || ""),
        is_published: Number(formData.get("is_published") ?? 1)
      };
      const file = formData.get("pdf");
      if (file instanceof File && file.size > 0) {
        const stored = await storeFileSafely(file, "notes");
        data.pdf_data_url = stored.url;
        data.pdf_file_name = stored.fileName;
      }
    }
    const payload = withTimestamps({ ...data, id, version: 1, publish_status: Number(data.is_published ?? 1) === 1 ? "published" : "draft", updated_by: actor });
    await setDoc(doc(db, COLLECTIONS.notes, safeDocId(String(id))), payload);
    await bumpContentRevision();
    return { handled: true, data: { ok: true, id, note: payload } };
  }
  const noteUpdateMatch = path2.match(/^\/api\/admin\/notes\/(\d+)$/);
  if (noteUpdateMatch && method === "PUT") {
    const id = parseNumberId(noteUpdateMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.notes, id);
    if (!found) throw new Error("Note not found.");
    let patch = { ...body };
    if (formData) {
      patch = {};
      formData.forEach((v, k) => {
        if (typeof v === "string") patch[k] = v;
      });
      if (patch.is_published !== void 0) patch.is_published = Number(patch.is_published);
      if (patch.is_paid !== void 0) patch.is_paid = Number(patch.is_paid);
      if (patch.price_inr !== void 0) patch.price_inr = Number(patch.price_inr);
      if (patch.course_id !== void 0) patch.course_id = Number(patch.course_id);
      if (patch.module_id !== void 0) patch.module_id = patch.module_id ? Number(patch.module_id) : null;
      if (patch.lesson_id !== void 0) patch.lesson_id = patch.lesson_id ? Number(patch.lesson_id) : null;
      const file = formData.get("pdf");
      if (file instanceof File && file.size > 0) {
        const stored = await storeFileSafely(file, "notes");
        patch.pdf_data_url = stored.url;
        patch.pdf_file_name = stored.fileName;
      }
    }
    const nextPatch = withTimestamps({ ...patch, version: Number(found.data.version || 1) + 1, updated_by: actor }, false);
    await updateDoc(doc(db, COLLECTIONS.notes, found.docId), nextPatch);
    await saveContentVersion("note", id, Number(found.data.course_id || 0), String(patch.title || found.data.title || "Note"), { ...found.data, ...nextPatch }, actor, "Updated note").catch(() => {
    });
    await bumpContentRevision();
    return { handled: true, data: { ok: true } };
  }
  if (noteUpdateMatch && method === "DELETE") {
    const id = parseNumberId(noteUpdateMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.notes, id);
    if (found) await deleteDoc(doc(db, COLLECTIONS.notes, found.docId));
    await bumpContentRevision();
    await logAdminAudit(actor, "delete_note", "note", id);
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/cms/dashboard" && method === "GET") {
    const [courses, modules, lessons, notes, roadmaps, assessments, exercises, projectBriefs, versions, auditLogs, revSnap] = await Promise.all([
      readCollectionDocs(COLLECTIONS.courses, 100),
      readCollectionDocs(COLLECTIONS.modules, 300),
      readCollectionDocs(COLLECTIONS.lessons, 500),
      readCollectionDocs(COLLECTIONS.notes, 300),
      readCollectionDocs(COLLECTIONS.roadmaps, 200),
      readCollectionDocs(COLLECTIONS.exams, 200),
      readCollectionDocs(COLLECTIONS.assignments, 200),
      readCollectionDocs(COLLECTIONS.projectBriefs, 200),
      readCollectionDocs(COLLECTIONS.contentVersions, 50),
      readCollectionDocs(COLLECTIONS.auditLogs, 50),
      getDoc(doc(db, COLLECTIONS.adminSettings, "content_revision"))
    ]);
    const contentRevision = revSnap.exists() ? Number(revSnap.data().value || 1) : 1;
    const courseTitleMap = new Map(courses.map((c) => [Number(c.id), String(c.title || "Course")]));
    const statusOf = (item) => {
      const ps = String(item.publish_status || "").toLowerCase();
      if (ps) return ps;
      if (String(item.status || "").toLowerCase() === "archived") return "archived";
      return Number(item.is_published ?? 1) === 1 ? "published" : "draft";
    };
    const isPublishedItem = (item) => statusOf(item) === "published";
    const taggedItems = [
      ...modules.map((item) => ({ entity_type: "module", item })),
      ...lessons.map((item) => ({ entity_type: "lesson", item })),
      ...notes.map((item) => ({ entity_type: "note", item })),
      ...roadmaps.map((item) => ({ entity_type: "roadmap_stage", item })),
      ...assessments.map((item) => ({ entity_type: "assessment", item })),
      ...exercises.map((item) => ({ entity_type: "exercise", item })),
      ...projectBriefs.map((item) => ({ entity_type: "project_brief", item }))
    ];
    const draftItems = taggedItems.filter(({ item }) => statusOf(item) === "draft").length;
    const scheduledItems = taggedItems.filter(({ item }) => statusOf(item) === "scheduled").length;
    const archivedItems = taggedItems.filter(({ item }) => statusOf(item) === "archived").length + courses.filter((c) => String(c.status || "").toLowerCase() === "archived").length;
    const pendingExamResults = assessments.filter((a) => Number(a.results_published ?? 1) === 0).length;
    const operationLogs = [...auditLogs].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 25).map((l) => {
      const action = String(l.action || l.operation || "update");
      const targetType = l.target_type ? String(l.target_type) : l.entity_type ? String(l.entity_type) : null;
      const targetIdRaw = l.target_id ?? l.entity_id ?? null;
      const targetId = targetIdRaw !== null && Number.isFinite(Number(targetIdRaw)) ? Number(targetIdRaw) : null;
      const opStatus = String(l.status || "ok").toLowerCase();
      return {
        id: Number(l.id || Date.now()),
        operation: action,
        status: opStatus,
        entity_type: targetType,
        entity_id: targetId,
        actor_email: String(l.actor_id || l.actor_email || actor || ""),
        message: String(l.message || `${action.replace(/_/g, " ")}${targetType ? ` \xB7 ${targetType}${targetId ? `#${targetId}` : ""}` : ""}`),
        created_at: String(l.created_at || nowIso())
      };
    });
    const failedOperations = operationLogs.filter((l) => l.status === "failed").length;
    const courseCompleteness = courses.map((c) => {
      const cid = Number(c.id || 0);
      const mCount = modules.filter((m) => Number(m.course_id) === cid && statusOf(m) !== "archived").length;
      const lCount = lessons.filter((l) => Number(l.course_id) === cid && isPublishedItem(l)).length;
      const nCount = notes.filter((n) => Number(n.course_id) === cid && isPublishedItem(n)).length;
      const rCount = roadmaps.filter((r) => Number(r.course_id) === cid && statusOf(r) !== "archived").length;
      const aCount = assessments.filter((a) => Number(a.course_id) === cid && statusOf(a) !== "archived").length;
      const eCount = exercises.filter((e) => Number(e.course_id) === cid && statusOf(e) !== "archived").length;
      const bCount = projectBriefs.filter((b) => Number(b.course_id) === cid && statusOf(b) !== "archived").length;
      const filled = [mCount, lCount, nCount, rCount, aCount, eCount, bCount].filter((n) => n > 0).length;
      return {
        id: cid,
        title: String(c.title || "Untitled Course"),
        status: String(c.status || "active"),
        modules: mCount,
        lessons: lCount,
        notes: nCount,
        roadmapStages: rCount,
        assessments: aCount,
        exercises: eCount,
        projectBriefs: bCount,
        completenessPct: Math.round(filled / 7 * 100)
      };
    });
    const scheduledQueue = taggedItems.filter(({ item }) => statusOf(item) === "scheduled").map(({ entity_type, item }) => ({
      entity_type,
      id: Number(item.id || 0),
      course_id: Number(item.course_id || 0),
      title: String(item.title || `${entity_type} #${item.id || ""}`),
      scheduled_at: item.scheduled_at ? String(item.scheduled_at) : null,
      publish_status: "scheduled"
    })).sort((a, b) => String(a.scheduled_at || "").localeCompare(String(b.scheduled_at || "")));
    const recentVersions = [...versions].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 25).map((v) => ({
      ...v,
      id: Number(v.id || 0),
      entity_id: Number(v.entity_id || 0),
      course_id: Number(v.course_id || 0),
      version_number: Number(v.version_number || 1),
      title: String(v.title || "Untitled"),
      change_summary: String(v.change_summary || "Updated"),
      created_by: String(v.created_by || "Admin"),
      course_title: courseTitleMap.get(Number(v.course_id || 0)) || null
    }));
    return {
      handled: true,
      data: {
        contentRevision,
        counts: {
          totalCourses: courses.length,
          activeCourses: courses.filter((c) => String(c.status || "").toLowerCase() === "active").length,
          totalModules: modules.length,
          totalLessons: lessons.length,
          publishedLessons: lessons.filter(isPublishedItem).length,
          draftItems,
          scheduledItems,
          archivedItems,
          pendingExamResults,
          failedOperations
        },
        courseCompleteness,
        recentVersions,
        scheduledQueue,
        operationLogs
      }
    };
  }
  if (path2 === "/api/admin/cms/lifecycle" && method === "POST") {
    const entityType = String(body.entityType || body.entity_type || "");
    const entityId = Number(body.entityId || body.entity_id || 0);
    const rawAction = String(body.action || "").toLowerCase();
    const actionToStatus = {
      publish: "published",
      unpublish: "draft",
      draft: "draft",
      schedule: "scheduled",
      archive: "archived",
      restore: "draft"
    };
    const status = actionToStatus[rawAction] || String(body.status || body.publish_status || "published");
    const collMap = {
      course: COLLECTIONS.courses,
      module: COLLECTIONS.modules,
      lesson: COLLECTIONS.lessons,
      note: COLLECTIONS.notes,
      roadmap_stage: COLLECTIONS.roadmaps,
      assessment: COLLECTIONS.exams,
      exercise: COLLECTIONS.assignments,
      project_brief: COLLECTIONS.projectBriefs,
      resource: COLLECTIONS.resources
    };
    const coll = collMap[entityType];
    if (!coll || !entityId) throw new Error("Invalid lifecycle request.");
    const found = await findDocByNumericId(coll, entityId);
    if (!found) throw new Error("Item not found.");
    const nextVer = Number(found.data.version || 1) + 1;
    const patch = withTimestamps(
      {
        publish_status: status,
        is_published: status === "published" ? 1 : 0,
        ...entityType === "course" ? { status: status === "published" ? "active" : status === "archived" ? "archived" : "draft" } : {},
        published_at: status === "published" ? nowIso() : found.data.published_at || null,
        published_by: status === "published" ? actor : found.data.published_by || null,
        scheduled_at: status === "scheduled" ? String(body.scheduledAt || "") : null,
        archived_at: status === "archived" ? nowIso() : null,
        version: nextVer,
        updated_by: actor
      },
      false
    );
    await updateDoc(doc(db, coll, found.docId), patch);
    await saveContentVersion(
      entityType,
      entityId,
      Number(found.data.course_id || entityId),
      String(found.data.title || entityType),
      { ...found.data, ...patch },
      actor,
      `Lifecycle: ${rawAction || status}`
    ).catch(() => {
    });
    await bumpContentRevision();
    return { handled: true, data: { ok: true, status } };
  }
  if (path2 === "/api/admin/cms/reorder" && method === "POST") {
    const entityType = String(body.entityType || "");
    const orderedIds = Array.isArray(body.orderedIds) ? body.orderedIds.map(Number) : [];
    const coll = entityType === "course" ? COLLECTIONS.courses : entityType === "module" ? COLLECTIONS.modules : entityType === "lesson" ? COLLECTIONS.lessons : COLLECTIONS.roadmaps;
    const batch = writeBatch(db);
    for (let i = 0; i < orderedIds.length; i += 1) {
      const f = await findDocByNumericId(coll, orderedIds[i]);
      if (f) batch.update(doc(db, coll, f.docId), { sort_order: i + 1, updated_at: nowIso() });
    }
    await batch.commit();
    await bumpContentRevision();
    return { handled: true, data: { ok: true } };
  }
  const verMatch = path2.match(/^\/api\/admin\/cms\/versions\/([^/]+)\/(\d+)$/);
  if (verMatch && method === "GET") {
    const entityType = verMatch[1];
    const entityId = parseNumberId(verMatch[2]);
    const all = await getDocs(
      query(
        collection(db, COLLECTIONS.contentVersions),
        where("entity_type", "==", entityType),
        where("entity_id", "==", entityId),
        limit(50)
      )
    );
    const versions = all.docs.map((d) => d.data()).sort((a, b) => Number(b.version_number || 0) - Number(a.version_number || 0) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
    return { handled: true, data: { versions } };
  }
  const rollbackMatch = path2.match(/^\/api\/admin\/cms\/versions\/(\d+)\/rollback$/);
  if (rollbackMatch && method === "POST") {
    const verId = parseNumberId(rollbackMatch[1]);
    const foundVer = await findDocByNumericId(COLLECTIONS.contentVersions, verId);
    if (!foundVer) throw new Error("Version snapshot not found.");
    const v = foundVer.data;
    const entityType = String(v.entity_type || "");
    const entityId = Number(v.entity_id || 0);
    const collMap = {
      course: COLLECTIONS.courses,
      module: COLLECTIONS.modules,
      lesson: COLLECTIONS.lessons,
      note: COLLECTIONS.notes,
      roadmap_stage: COLLECTIONS.roadmaps,
      assessment: COLLECTIONS.exams,
      exercise: COLLECTIONS.assignments,
      project_brief: COLLECTIONS.projectBriefs,
      resource: COLLECTIONS.resources,
      glossary: COLLECTIONS.glossary
    };
    const coll = collMap[entityType];
    if (!coll || !entityId) throw new Error("Cannot rollback this entity type.");
    const target = await findDocByNumericId(coll, entityId);
    if (!target) throw new Error("Target item no longer exists.");
    const snapshot = safeJsonParse(v.snapshot_json, {});
    const { _docId: _ignore, _server_created_at: _sc, _server_updated_at: _su, ...restored } = snapshot;
    const nextVer = Number(target.data.version || 1) + 1;
    const patch = withTimestamps({ ...restored, id: entityId, version: nextVer, updated_by: actor }, false);
    await updateDoc(doc(db, coll, target.docId), patch);
    await saveContentVersion(entityType, entityId, Number(v.course_id || entityId), String(v.title || ""), { ...target.data, ...patch }, actor, `Rolled back to v${v.version_number || 1}`).catch(() => {
    });
    await bumpContentRevision();
    await logAdminAudit(actor, "rollback_version", entityType, entityId, { versionId: verId });
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/announcements" && method === "GET") {
    const announcements = await readCollectionDocs(COLLECTIONS.announcements, 100);
    return { handled: true, data: { announcements: announcements.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))) } };
  }
  if (path2 === "/api/admin/announcements" && method === "POST") {
    const id = await nextAdminNumericId(COLLECTIONS.announcements);
    const title = String(body.title || "").trim();
    const message = String(body.message || "").trim();
    const audienceType = String(body.audience_type || "all");
    const courseId = body.course_id ? Number(body.course_id) : null;
    const payload = withTimestamps({
      id,
      title,
      message,
      badge_label: String(body.badge_label || "ANNOUNCEMENT"),
      audience_type: audienceType,
      course_id: courseId,
      status: String(body.status || "published"),
      created_by: actor,
      published_by: actor,
      published_at: nowIso()
    });
    await setDoc(doc(db, COLLECTIONS.announcements, safeDocId(String(id))), payload);
    let deliveredCount = 0;
    if (payload.status === "published") {
      const students = await readCollectionDocs(COLLECTIONS.students, 300);
      let targetStudents = students.filter((s) => s.status === "active");
      if (audienceType === "course" && courseId) {
        const enrs = await getDocs(query(collection(db, COLLECTIONS.enrollments), where("course_id", "==", courseId), limit(500)));
        const enrolledIds = new Set(
          enrs.docs.map((d) => d.data()).filter((e) => String(e.enrollment_status || "active").toLowerCase() !== "removed").map((e) => Number(e.student_id))
        );
        targetStudents = targetStudents.filter((s) => enrolledIds.has(Number(s.id)));
      }
      const batch = writeBatch(db);
      for (const s of targetStudents.slice(0, 200)) {
        const nid = Date.now() * 1e3 + Math.floor(Math.random() * 999) + deliveredCount;
        batch.set(doc(db, COLLECTIONS.notifications, safeDocId(String(nid))), {
          id: nid,
          recipient_type: "student",
          student_id: Number(s.id),
          ownerUid: String(s.authUid || ""),
          title,
          message,
          type: "announcement",
          is_read: 0,
          created_at: nowIso(),
          _server_created_at: serverTimestamp()
        });
        deliveredCount += 1;
      }
      if (deliveredCount > 0) await batch.commit();
    }
    await bumpContentRevision();
    return { handled: true, data: { ok: true, id, announcement: payload, deliveredCount } };
  }
  const annDelMatch = path2.match(/^\/api\/admin\/announcements\/(\d+)$/);
  if (annDelMatch && method === "DELETE") {
    const found = await findDocByNumericId(COLLECTIONS.announcements, parseNumberId(annDelMatch[1]));
    if (found) await deleteDoc(doc(db, COLLECTIONS.announcements, found.docId));
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/grading" && method === "GET") {
    const [submissions, attempts, progress, students, courses, assessments, exercises, lessons] = await Promise.all([
      readCollectionDocs(COLLECTIONS.submissions, 200),
      readCollectionDocs(COLLECTIONS.examAttempts, 200),
      readCollectionDocs(COLLECTIONS.lessonProgress, 300),
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.courses),
      readCollectionDocs(COLLECTIONS.exams),
      readCollectionDocs(COLLECTIONS.assignments),
      readCollectionDocs(COLLECTIONS.lessons, 500)
    ]);
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const cMap = new Map(courses.map((c) => [Number(c.id), c]));
    const aMap = new Map(assessments.map((a) => [Number(a.id), a]));
    const eMap = new Map(exercises.map((e) => [Number(e.id), e]));
    const lMap = new Map(lessons.map((l) => [Number(l.id), l]));
    const mappedAttempts = attempts.map((a) => {
      const assessment = aMap.get(Number(a.assessment_id));
      const rawQuestions = Array.isArray(assessment?.questions) ? assessment?.questions : safeJsonParse(assessment?.questions_json, []);
      const rawAnswers = a.answers && typeof a.answers === "object" ? a.answers : safeJsonParse(a.answers_json, {});
      return {
        ...a,
        id: Number(a.id || 0),
        student_name: String(sMap.get(Number(a.student_id))?.full_name || "Student"),
        student_code: String(sMap.get(Number(a.student_id))?.student_id || "\u2014"),
        course_title: String(cMap.get(Number(a.course_id))?.title || "Course"),
        assessment_title: String(assessment?.title || "Assessment"),
        questions: Array.isArray(rawQuestions) ? rawQuestions : [],
        answers: rawAnswers && typeof rawAnswers === "object" ? rawAnswers : {},
        objective_score: a.objective_score !== void 0 && a.objective_score !== null ? Number(a.objective_score) : null,
        final_score: a.final_score !== void 0 && a.final_score !== null ? Number(a.final_score) : null,
        subjective_status: String(a.subjective_status || "pending_grading"),
        mentor_feedback: a.mentor_feedback ? String(a.mentor_feedback) : ""
      };
    }).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    const mappedExercises = submissions.map((s) => {
      const ex = eMap.get(Number(s.exercise_id));
      return {
        ...s,
        id: Number(s.id || 0),
        student_id: Number(s.student_id || 0),
        student_name: String(sMap.get(Number(s.student_id))?.full_name || "Student"),
        student_code: String(sMap.get(Number(s.student_id))?.student_id || "\u2014"),
        course_title: String(cMap.get(Number(s.course_id))?.title || "Course"),
        exercise_title: String(ex?.title || "Exercise"),
        difficulty: String(ex?.difficulty || "Standard"),
        submission_text: String(s.submission_text || ""),
        submission_code: String(s.submission_code || ""),
        status: s.status === "reviewed" ? "reviewed" : "submitted",
        score: s.score !== void 0 && s.score !== null ? Number(s.score) : null,
        mentor_feedback: s.mentor_feedback ? String(s.mentor_feedback) : null,
        updated_at: String(s.updated_at || s.created_at || "")
      };
    }).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const mappedLessonAssignments = progress.filter((p) => String(p.assignment_submission || "").trim().length > 0).map((p) => {
      const lesson = lMap.get(Number(p.lesson_id));
      return {
        ...p,
        id: Number(p.id || 0),
        student_code: String(sMap.get(Number(p.student_id))?.student_id || "\u2014"),
        student_name: String(sMap.get(Number(p.student_id))?.full_name || "Student"),
        course_title: String(cMap.get(Number(p.course_id))?.title || "Course"),
        lesson_title: String(lesson?.title || "Lesson Assignment"),
        assignment_submission: String(p.assignment_submission || ""),
        assignment_score: p.assignment_score !== void 0 && p.assignment_score !== null ? Number(p.assignment_score) : null,
        mentor_feedback: p.mentor_feedback ? String(p.mentor_feedback) : null,
        updated_at: String(p.updated_at || p.created_at || "")
      };
    }).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return {
      handled: true,
      data: {
        attempts: mappedAttempts,
        exercises: mappedExercises,
        lessonAssignments: mappedLessonAssignments
      }
    };
  }
  const gradeMatch = path2.match(/^\/api\/admin\/grading\/(attempt|assessment|exercise|lesson-assignment)\/(\d+)$/);
  if (gradeMatch && method === "POST") {
    const kind = gradeMatch[1];
    const id = parseNumberId(gradeMatch[2]);
    const isAttempt = kind === "attempt" || kind === "assessment";
    const isLessonAssignment = kind === "lesson-assignment";
    const coll = isAttempt ? COLLECTIONS.examAttempts : isLessonAssignment ? COLLECTIONS.lessonProgress : COLLECTIONS.submissions;
    const found = await findDocByNumericId(coll, id);
    if (!found) throw new Error("Submission not found.");
    const score = Number(isAttempt ? body.finalScore ?? body.score ?? 0 : body.score ?? body.finalScore ?? 0);
    const feedback = String(body.mentorFeedback ?? body.feedback ?? "").trim();
    const patch = isAttempt ? { subjective_status: "graded", final_score: score, mentor_feedback: feedback, graded_by: actor, graded_at: nowIso() } : isLessonAssignment ? { assignment_score: score, mentor_feedback: feedback, reviewed_by: actor, reviewed_at: nowIso() } : { status: "reviewed", score, mentor_feedback: feedback, reviewed_by: actor, reviewed_at: nowIso() };
    await updateDoc(doc(db, coll, found.docId), withTimestamps(patch, false));
    await notifyStudentById(
      Number(found.data.student_id),
      isAttempt ? "Assessment Graded" : isLessonAssignment ? "Assignment Graded" : "Exercise Reviewed",
      `Your ${isLessonAssignment ? "lesson assignment" : kind} submission was graded (${score}%). ${feedback}`.trim(),
      "grade",
      String(found.data.ownerUid || "")
    ).catch(() => {
    });
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/payments" && method === "GET") {
    const [payments, students, courses, notes] = await Promise.all([
      readCollectionDocs(COLLECTIONS.payments, 500),
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.courses),
      readCollectionDocs(COLLECTIONS.notes)
    ]);
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const cMap = new Map(courses.map((c) => [Number(c.id), c]));
    const nMap = new Map(notes.map((n) => [Number(n.id), n]));
    return {
      handled: true,
      data: {
        payments: payments.filter((p) => p.payment_category === "note").map((p) => ({
          ...p,
          has_screenshot: Boolean(p.screenshot_data_url),
          student_name: sMap.get(Number(p.student_id))?.full_name || "Student",
          student_code: sMap.get(Number(p.student_id))?.student_id || "\u2014",
          course_title: cMap.get(Number(p.course_id))?.title || "Course",
          note_title: p.note_id ? nMap.get(Number(p.note_id))?.title || "Note" : "Full Course Notes Bundle"
        }))
      }
    };
  }
  const notePayScreenshotMatch = path2.match(/^\/api\/admin\/payments\/(\d+)\/screenshot$/);
  if (notePayScreenshotMatch && method === "GET") {
    const pid = parseNumberId(notePayScreenshotMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.payments, pid);
    if (!found) throw new Error("Payment not found.");
    const rawUrl = String(found.data.screenshot_data_url || "");
    if (!rawUrl) throw new Error("No payment screenshot was uploaded.");
    if (rawUrl.startsWith("data:")) {
      const { blob: blob2, mimeType } = dataUrlToBlob(rawUrl, "image/jpeg");
      return { handled: true, blob: { blob: blob2, contentType: mimeType, filename: `payment_${pid}.jpg` } };
    }
    const res = await fetch(rawUrl);
    if (!res.ok) throw new Error("Unable to fetch external payment screenshot.");
    const blob = await res.blob();
    return { handled: true, blob: { blob, contentType: blob.type || "image/jpeg", filename: `payment_${pid}.jpg` } };
  }
  const notePayReviewMatch = path2.match(/^\/api\/admin\/payments\/(\d+)\/review$/);
  if (notePayReviewMatch && method === "POST") {
    const pid = parseNumberId(notePayReviewMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.payments, pid);
    if (!found) throw new Error("Payment not found.");
    const status = String(body.decision || body.status || "approved");
    if (status !== "approved" && status !== "rejected") {
      throw new Error("Payment decision must be approved or rejected.");
    }
    const adminRemark = String(body.remark ?? body.admin_remark ?? "").trim();
    const batch = writeBatch(db);
    batch.update(
      doc(db, COLLECTIONS.payments, found.docId),
      withTimestamps({ status, admin_remark: adminRemark, reviewed_by: actor, reviewed_at: nowIso() }, false)
    );
    if (status === "approved") {
      const entId = `ent_${found.data.student_id}_${found.data.course_id}_${found.data.note_id || "bundle"}`;
      batch.set(
        doc(db, COLLECTIONS.noteEntitlements, entId),
        withTimestamps({
          id: pid,
          student_id: Number(found.data.student_id),
          course_id: Number(found.data.course_id),
          note_id: found.data.note_id ? Number(found.data.note_id) : null,
          ownerUid: String(found.data.ownerUid || ""),
          entitlement_type: String(found.data.purchase_type || "course_bundle"),
          payment_id: pid,
          granted_by: actor
        })
      );
    }
    await batch.commit();
    await notifyStudentById(
      Number(found.data.student_id),
      status === "approved" ? "Notes Payment Approved" : "Notes Payment Update",
      status === "approved" ? "Your study notes purchase has been approved and unlocked." : `Your payment status was updated to ${status}. ${String(body.admin_remark || "")}`.trim(),
      "payment",
      String(found.data.ownerUid || "")
    ).catch(() => {
    });
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/projects" && method === "GET") {
    const [projects, students, courses] = await Promise.all([
      readCollectionDocs(COLLECTIONS.projects),
      readCollectionDocs(COLLECTIONS.students),
      readCollectionDocs(COLLECTIONS.courses)
    ]);
    const sMap = new Map(students.map((s) => [Number(s.id), s]));
    const cMap = new Map(courses.map((c) => [Number(c.id), c]));
    return {
      handled: true,
      data: {
        projects: projects.map((p) => ({
          ...p,
          student_name: sMap.get(Number(p.student_id))?.full_name || "Student",
          student_display_name: sMap.get(Number(p.student_id))?.full_name || "Student",
          student_code: sMap.get(Number(p.student_id))?.student_id || "\u2014",
          course_title: cMap.get(Number(p.course_id))?.title || "Course",
          files: Array.isArray(p.files) ? p.files : []
        }))
      }
    };
  }
  const projFileMatch = path2.match(/^\/api\/admin\/projects\/(\d+)\/files\/([^/]+)$/);
  if (projFileMatch && method === "GET") {
    const pid = parseNumberId(projFileMatch[1]);
    const fid = decodeURIComponent(projFileMatch[2]);
    const found = await findDocByNumericId(COLLECTIONS.projects, pid);
    if (!found) throw new Error("Project not found.");
    const files = Array.isArray(found.data.files) ? found.data.files : [];
    const file = files.find((f) => String(f.id) === fid);
    if (!file || !file.url) throw new Error("Project file not found.");
    const rawUrl = String(file.url);
    const filename = String(file.file_name || file.original_name || file.filename || `project_file_${fid}`);
    if (rawUrl.startsWith("data:")) {
      const { blob: blob2, mimeType } = dataUrlToBlob(rawUrl, String(file.mime_type || "application/octet-stream"));
      return { handled: true, blob: { blob: blob2, contentType: mimeType, filename } };
    }
    const res = await fetch(rawUrl);
    if (!res.ok) throw new Error("Unable to load external project file.");
    const blob = await res.blob();
    return { handled: true, blob: { blob, contentType: blob.type || String(file.mime_type || "application/octet-stream"), filename } };
  }
  const projReviewMatch = path2.match(/^\/api\/admin\/projects\/(\d+)\/review$/);
  if (projReviewMatch && method === "POST") {
    const pid = parseNumberId(projReviewMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.projects, pid);
    if (!found) throw new Error("Project not found.");
    const status = String(body.status || "approved");
    const privateFeedback = String(body.privateFeedback ?? body.private_feedback ?? "").trim();
    const publicFeedback = String(body.publicFeedback ?? body.public_feedback ?? "").trim();
    const feedback = publicFeedback || privateFeedback;
    const ratingVal = body.rating ? Number(body.rating) : null;
    const wantPublic = Boolean(body.isPublic ?? body.is_public);
    const hasConsent = Number(found.data.public_consent ?? 0) === 1;
    const isPublicNext = status === "approved" && wantPublic && hasConsent ? 1 : 0;
    const reviewedAt = nowIso();
    await updateDoc(
      doc(db, COLLECTIONS.projects, found.docId),
      withTimestamps(
        {
          status,
          admin_feedback: feedback,
          rating: ratingVal,
          is_public: isPublicNext,
          latest_review: {
            decision: status,
            private_feedback: privateFeedback,
            public_feedback: publicFeedback,
            rating: ratingVal,
            reviewed_by: actor,
            reviewed_at: reviewedAt
          },
          reviewed_by: actor,
          reviewed_at: reviewedAt
        },
        false
      )
    );
    await notifyStudentById(
      Number(found.data.student_id),
      "Project Review Updated",
      `Your project "${String(found.data.title || "Project")}" is now ${status}. ${feedback}`.trim(),
      "project",
      String(found.data.ownerUid || "")
    ).catch(() => {
    });
    return { handled: true, data: { ok: true } };
  }
  const projShowcaseMatch = path2.match(/^\/api\/admin\/projects\/(\d+)\/showcase$/);
  if (projShowcaseMatch && method === "PATCH") {
    const pid = parseNumberId(projShowcaseMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.projects, pid);
    if (!found) throw new Error("Project not found.");
    const nextPublic = Boolean(body.isPublic ?? body.is_public);
    await updateDoc(
      doc(db, COLLECTIONS.projects, found.docId),
      withTimestamps({ is_public: nextPublic ? 1 : 0 }, false)
    );
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/admin/ai-drafts" && method === "GET") {
    const drafts = await readCollectionDocs(COLLECTIONS.aiDrafts, 100);
    return { handled: true, data: { drafts: drafts.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))) } };
  }
  const aiDraftIdMatch = path2.match(/^\/api\/admin\/ai-drafts\/(\d+)$/);
  if (aiDraftIdMatch) {
    const did = parseNumberId(aiDraftIdMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.aiDrafts, did);
    if (method === "PUT") {
      if (!found) throw new Error("Draft not found.");
      await updateDoc(
        doc(db, COLLECTIONS.aiDrafts, found.docId),
        withTimestamps(
          {
            title: String(body.title ?? found.data.title ?? "").trim(),
            payload_json: JSON.stringify(body.payload ?? body.payload_json ?? {}),
            updated_by: actor
          },
          false
        )
      );
      return { handled: true, data: { ok: true } };
    }
    if (method === "DELETE") {
      if (found) await deleteDoc(doc(db, COLLECTIONS.aiDrafts, found.docId));
      return { handled: true, data: { ok: true } };
    }
  }
  const aiDraftPublishMatch = path2.match(/^\/api\/admin\/ai-drafts\/(\d+)\/publish$/);
  if (aiDraftPublishMatch && method === "POST") {
    const did = parseNumberId(aiDraftPublishMatch[1]);
    const found = await findDocByNumericId(COLLECTIONS.aiDrafts, did);
    if (!found) throw new Error("Draft not found.");
    const payload = safeJsonParse(found.data.payload_json, {});
    const courseId = Number(found.data.course_id || 0);
    const kind = String(found.data.kind || "notebook");
    const isPub = body.publishVisible === false ? 0 : 1;
    if (kind === "notebook") {
      const nid = await nextAdminNumericId(COLLECTIONS.notes);
      await setDoc(
        doc(db, COLLECTIONS.notes, safeDocId(String(nid))),
        withTimestamps({
          id: nid,
          course_id: courseId,
          title: String(found.data.title || "Draft Notebook"),
          description: String(payload.description || ""),
          scope: "course",
          content_markdown: String(payload.content_markdown || ""),
          notebook_json: typeof payload.notebook_json === "string" ? payload.notebook_json : JSON.stringify(payload),
          is_paid: 0,
          is_published: isPub,
          publish_status: isPub ? "published" : "draft",
          version: 1,
          updated_by: actor
        })
      );
    } else if (kind === "assessment") {
      const aid = await nextAdminNumericId(COLLECTIONS.exams);
      await setDoc(
        doc(db, COLLECTIONS.exams, safeDocId(String(aid))),
        withTimestamps({
          id: aid,
          course_id: courseId,
          title: String(found.data.title || "Draft Assessment"),
          questions_json: JSON.stringify(Array.isArray(payload.questions) ? payload.questions : []),
          is_published: isPub,
          publish_status: isPub ? "published" : "draft",
          version: 1,
          updated_by: actor
        })
      );
    }
    await updateDoc(
      doc(db, COLLECTIONS.aiDrafts, found.docId),
      withTimestamps({ status: "published", published_at: nowIso(), published_by: actor }, false)
    );
    await bumpContentRevision();
    return { handled: true, data: { ok: true } };
  }
  return { handled: false };
}

// src/server/pgApi/publicApi.ts
var OperationType2 = { CREATE: "create", UPDATE: "update", DELETE: "delete", LIST: "list", GET: "get", WRITE: "write" };
function handleFirestoreError2(err, op, p) {
  const msg = err instanceof Error ? err.message : String(err);
  throw new Error(`Database ${op} failed (${p}): ${msg}`);
}
var DEFAULT_SITE_CONFIG = {
  institute_name: INSTITUTE_NAME,
  tagline: "Practical Computer Education & Career-Oriented Training",
  contact_phone: INSTITUTE_CONTACT_PHONE,
  student_id_prefix: "BF",
  about_intro: "Bright Future Computer Training Centre provides structured, hands-on computer education across core software engineering, web technologies, artificial intelligence, cyber security, digital media, and foundational office skills.",
  vision: "To build confident, self-reliant learners equipped with practical digital and technical proficiency for real-world responsibilities.",
  mission: "Deliver disciplined classroom and guided lab instruction combining clear conceptual notes, interactive practice, real projects, and fair assessments.",
  teaching_methodology: "Every topic moves from concept clarity and bilingual-friendly classroom notebooks to guided practical labs, assignments, assessments, and mentor-reviewed student projects.",
  infrastructure: "Structured computer training labs, projector-assisted concept briefings, downloadable offline A4 study notes, and centralized online student LMS access.",
  training_approach: "Learn step by step from fundamentals to project execution with individual progress tracking, batch mentoring, and transparent attendance records.",
  faculty: [],
  achievements: [],
  franchise_enabled: false,
  franchise_intro: "Organizations and educators interested in partnering with Bright Future Computer Training Centre may submit an authorized franchise inquiry below.",
  franchise_benefits: [
    "Structured 8-track technology curriculum plus diploma courses (CCA, DCA, Tally with GST, ADCA, ADITSM)",
    "Centralized LMS, digital Student ID cards, examination system, and verified certificate management",
    "Standardized practical labs, A4 study notebooks, and academic operations guidance"
  ],
  franchise_requirements: [
    "Dedicated classroom and computer laboratory space",
    "Qualified teaching faculty and student support coordinator",
    "Commitment to Bright Future Computer Training Centre academic quality standards"
  ],
  stats_display_note: "All institute metrics below reflect verified database records or admin-approved summaries.",
  razorpay_enabled: false,
  razorpay_key_id: ""
};
async function getDefaultSiteConfig() {
  return {
    ...DEFAULT_SITE_CONFIG,
    institute_name: INSTITUTE_NAME,
    contact_phone: INSTITUTE_CONTACT_PHONE
  };
}
async function handlePublicFirestoreGet(path2, params) {
  if (path2 === "/api/public/landing" || path2 === "/api/courses" || path2 === "/api/public/courses") {
    try {
      const [coursesSnap, projectsSnap] = await Promise.all([
        getDocs(
          query(collection(db, COLLECTIONS.courses), where("status", "==", "active"), limit(50))
        ),
        path2 === "/api/public/landing" ? getDocs(
          query(
            collection(db, COLLECTIONS.projects),
            where("status", "==", "approved"),
            where("is_public", "==", 1),
            limit(24)
          )
        ) : Promise.resolve(null)
      ]);
      const courses = coursesSnap.docs.map((d) => d.data()).filter((c) => c.publish_status !== "draft" && c.publish_status !== "archived").sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
      if (path2 === "/api/public/courses" || path2 === "/api/courses") {
        const publicCourses = courses.filter((c) => Number(c.is_public_syllabus ?? 1) === 1);
        return { courses: publicCourses };
      }
      const showcase = (projectsSnap?.docs || []).map((d) => d.data());
      return { courses, showcase };
    } catch (err) {
      handleFirestoreError2(err, OperationType2.LIST, COLLECTIONS.courses);
    }
  }
  if (path2 === "/api/public/site") {
    try {
      const [siteSnap, addlSnap, branchSnap, gallerySnap, coursesSnap, projectsSnap] = await Promise.all([
        getDoc(doc(db, COLLECTIONS.adminSettings, "site_config")),
        getDocs(query(collection(db, COLLECTIONS.additionalCourses), where("is_published", "==", 1), limit(50))),
        getDocs(query(collection(db, COLLECTIONS.branches), where("is_public", "==", 1), limit(30))),
        getDocs(query(collection(db, COLLECTIONS.gallery), where("is_published", "==", 1), limit(60))),
        getDocs(query(collection(db, COLLECTIONS.courses), where("status", "==", "active"), limit(50))),
        getDocs(
          query(
            collection(db, COLLECTIONS.projects),
            where("status", "==", "approved"),
            where("is_public", "==", 1),
            limit(50)
          )
        )
      ]);
      const rawSite = siteSnap.exists() ? siteSnap.data().value : null;
      const parsedSite = rawSite ? safeJsonParse(rawSite, {}) : {};
      const site = { ...await getDefaultSiteConfig(), ...parsedSite };
      const additionalCourses = addlSnap.docs.map((d) => d.data()).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
      const branches = branchSnap.docs.map((d) => d.data());
      const gallery = gallerySnap.docs.map((d) => d.data()).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
      return {
        site,
        additionalCourses,
        branches,
        gallery,
        stats: {
          active_students: 0,
          total_students: 0,
          main_courses_count: coursesSnap.size,
          additional_courses_count: additionalCourses.length,
          approved_projects_count: projectsSnap.size,
          issued_certificates_count: 0,
          active_batches_count: 0,
          branches_count: branches.length
        }
      };
    } catch (err) {
      handleFirestoreError2(err, OperationType2.GET, `${COLLECTIONS.adminSettings}/site_config`);
    }
  }
  const courseSlugMatch = path2.match(/^\/api\/public\/courses\/([^/]+)$/);
  if (courseSlugMatch) {
    const slug = decodeURIComponent(courseSlugMatch[1]).toLowerCase();
    try {
      const courseSnap = await getDocs(
        query(collection(db, COLLECTIONS.courses), where("slug", "==", slug), where("status", "==", "active"), limit(1))
      );
      if (courseSnap.empty) {
        throw new Error("Course not found or not published.");
      }
      const course = courseSnap.docs[0].data();
      if (Number(course.is_public_syllabus ?? 1) === 0 || course.publish_status === "draft" || course.publish_status === "archived") {
        throw new Error("Course syllabus is not publicly visible.");
      }
      const courseId = Number(course.id);
      const [roadmapSnap, moduleSnap, lessonSnap, briefsSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.roadmaps), where("course_id", "==", courseId), where("is_published", "==", 1), limit(100))),
        getDocs(query(collection(db, COLLECTIONS.modules), where("course_id", "==", courseId), where("is_published", "==", 1), limit(100))),
        getDocs(query(collection(db, COLLECTIONS.lessons), where("course_id", "==", courseId), where("is_published", "==", 1), limit(250))),
        getDocs(query(collection(db, COLLECTIONS.projectBriefs), where("course_id", "==", courseId), limit(50)))
      ]);
      const isPublicStatus = (item) => item.publish_status !== "draft" && item.publish_status !== "archived";
      const stages = roadmapSnap.docs.map((d) => d.data()).filter(isPublicStatus).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
      const lessonsByMod = /* @__PURE__ */ new Map();
      for (const ldoc of lessonSnap.docs) {
        const l = ldoc.data();
        if (!isPublicStatus(l)) continue;
        const mid = Number(l.module_id);
        const list = lessonsByMod.get(mid) || [];
        list.push({
          id: l.id,
          module_id: l.module_id,
          course_id: l.course_id,
          title: l.title,
          summary: l.summary || "",
          duration_minutes: l.duration_minutes || 25,
          sort_order: l.sort_order || 1
        });
        lessonsByMod.set(mid, list);
      }
      const modules = moduleSnap.docs.map((d) => d.data()).filter(isPublicStatus).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map((m) => ({
        ...m,
        lessons: (lessonsByMod.get(Number(m.id)) || []).sort(
          (a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)
        )
      }));
      const publicSections = safeJsonParse(course.public_sections_json, {});
      return {
        course: {
          ...course,
          prerequisites: Array.isArray(course.prerequisites) ? course.prerequisites : safeJsonParse(course.prerequisites_json, []),
          learning_objectives: Array.isArray(course.learning_objectives) ? course.learning_objectives : safeJsonParse(course.learning_objectives_json, []),
          tools_and_technologies: Array.isArray(course.tools_and_technologies) ? course.tools_and_technologies : safeJsonParse(course.tools_and_technologies_json, []),
          career_outlook: safeJsonParse(course.career_outlook_json, {}),
          public_sections: publicSections
        },
        roadmap: stages.map((st) => ({
          ...st,
          topics: Array.isArray(st.topics) ? st.topics : safeJsonParse(st.topics_json, []),
          required_skills: Array.isArray(st.required_skills) ? st.required_skills : safeJsonParse(st.required_skills_json, []),
          practical_tasks: Array.isArray(st.practical_tasks) ? st.practical_tasks : safeJsonParse(st.practical_tasks_json, []),
          milestone_checkpoints: Array.isArray(st.milestone_checkpoints) ? st.milestone_checkpoints : safeJsonParse(st.milestone_checkpoints_json, [])
        })),
        modules,
        projectBriefs: briefsSnap.docs.map((d) => d.data()).filter(isPublicStatus)
      };
    } catch (err) {
      if (err instanceof Error && (err.message.includes("not found") || err.message.includes("not publicly visible"))) {
        throw err;
      }
      handleFirestoreError2(err, OperationType2.LIST, COLLECTIONS.courses);
    }
  }
  const verifyStudentMatch = path2.match(/^\/api\/public\/verify\/student\/([^/]+)$/);
  if (verifyStudentMatch) {
    const token = safeDocId(decodeURIComponent(verifyStudentMatch[1]));
    try {
      const snap = await getDoc(doc(db, COLLECTIONS.idCards, token));
      if (!snap.exists()) {
        return { valid: false, status: "not_found", message: "No student ID card matched this verification token." };
      }
      const card = snap.data();
      return {
        valid: card.status === "valid",
        status: card.status,
        card: {
          card_number: card.card_number,
          student_name: card.student_name_snapshot || card.full_name || "",
          student_id: card.student_code_snapshot || card.student_id_code || "",
          primary_course_title: card.primary_course_title || "",
          batch_name: card.batch_name || "",
          issue_date: card.issue_date,
          valid_until: card.valid_until,
          status: card.status,
          revoked_reason: card.revoked_reason || null,
          photo_data_url: card.photo_data_url || null
        }
      };
    } catch (err) {
      handleFirestoreError2(err, OperationType2.GET, `${COLLECTIONS.idCards}/${token}`);
    }
  }
  if (path2 === "/api/public/verify/certificate") {
    const code = safeDocId((params.get("code") || "").trim().toUpperCase());
    if (!code) return { valid: false, status: "not_found", message: "Enter a certificate code." };
    try {
      const snap = await getDoc(doc(db, COLLECTIONS.certificates, code));
      if (!snap.exists()) {
        return { valid: false, status: "not_found", message: "Certificate code not found." };
      }
      const cert = snap.data();
      return {
        valid: cert.status === "valid",
        status: cert.status,
        certificate: {
          certificate_code: cert.certificate_code,
          student_name: cert.student_name_snapshot,
          student_code: cert.student_code_snapshot,
          course_title: cert.course_title_snapshot,
          issue_date: cert.issue_date,
          grade_remark: cert.grade_remark,
          status: cert.status,
          revoked_reason: cert.revoked_reason || null
        }
      };
    } catch (err) {
      handleFirestoreError2(err, OperationType2.GET, `${COLLECTIONS.certificates}/${code}`);
    }
  }
  return void 0;
}
async function handlePublicFirestoreWrite(path2, method, body) {
  if (method !== "POST") return void 0;
  if (path2 === "/api/public/contact") {
    const docId = `cnt_${Date.now()}_${Math.floor(Math.random() * 999)}`;
    const payload = withTimestamps({
      id: Date.now(),
      name: String(body.name || "").trim().slice(0, 160),
      email: String(body.email || "").trim().slice(0, 200),
      subject: String(body.subject || "General Enquiry").trim().slice(0, 200),
      message: String(body.message || "").trim().slice(0, 4e3),
      created_at: nowIso()
    });
    if (!payload.message) throw new Error("Please enter a message.");
    try {
      await setDoc(doc(db, COLLECTIONS.contactInquiries, docId), payload);
      return { ok: true, message: "Thank you. Your message has been received." };
    } catch (err) {
      handleFirestoreError2(err, OperationType2.CREATE, `${COLLECTIONS.contactInquiries}/${docId}`);
    }
  }
  if (path2 === "/api/public/admission-enquiry") {
    const docId = `adm_${Date.now()}_${Math.floor(Math.random() * 999)}`;
    const message = String(body.message || "Interested in admission.").trim().slice(0, 4e3);
    const payload = withTimestamps({
      id: Date.now(),
      student_name: String(body.student_name || body.name || "").trim().slice(0, 160),
      mobile: String(body.mobile || body.phone || "").trim().slice(0, 40),
      email: String(body.email || "").trim().slice(0, 200),
      interested_course: String(body.interested_course || body.course || "").trim().slice(0, 200),
      preferred_branch: String(body.preferred_branch || "").trim().slice(0, 160),
      preferred_batch: String(body.preferred_batch || "").trim().slice(0, 160),
      qualification: String(body.qualification || "").trim().slice(0, 160),
      message,
      status: "New",
      assigned_to: "",
      follow_up_notes: "",
      is_duplicate: 0,
      created_at: nowIso()
    });
    if (!payload.student_name || !payload.mobile) {
      throw new Error("Student name and mobile number are required.");
    }
    try {
      await setDoc(doc(db, COLLECTIONS.admissionEnquiries, docId), payload);
      return { ok: true, id: payload.id, message: "Admission enquiry submitted successfully." };
    } catch (err) {
      handleFirestoreError2(err, OperationType2.CREATE, `${COLLECTIONS.admissionEnquiries}/${docId}`);
    }
  }
  if (path2 === "/api/public/franchise-enquiry") {
    const docId = `frn_${Date.now()}_${Math.floor(Math.random() * 999)}`;
    const message = String(body.message || "Interested in franchise opportunity.").trim().slice(0, 4e3);
    const payload = withTimestamps({
      id: Date.now(),
      applicant_name: String(body.applicant_name || body.name || "").trim().slice(0, 160),
      organization_name: String(body.organization_name || "").trim().slice(0, 200),
      mobile: String(body.mobile || "").trim().slice(0, 40),
      email: String(body.email || "").trim().slice(0, 200),
      city: String(body.city || "").trim().slice(0, 120),
      state: String(body.state || "").trim().slice(0, 120),
      experience: String(body.experience || "").trim().slice(0, 1e3),
      message,
      status: "New",
      admin_notes: "",
      created_at: nowIso()
    });
    if (!payload.applicant_name || !payload.mobile) {
      throw new Error("Applicant name and mobile number are required.");
    }
    try {
      await setDoc(doc(db, COLLECTIONS.franchiseInquiries, docId), payload);
      return { ok: true, id: payload.id, message: "Franchise enquiry submitted successfully." };
    } catch (err) {
      handleFirestoreError2(err, OperationType2.CREATE, `${COLLECTIONS.franchiseInquiries}/${docId}`);
    }
  }
  return void 0;
}
async function handlePublicFirestoreRequest(path2, method, params, body) {
  if (method === "GET" || method === "HEAD") {
    const data2 = await handlePublicFirestoreGet(path2, params);
    return data2 !== void 0 ? { handled: true, data: data2 } : { handled: false };
  }
  const data = await handlePublicFirestoreWrite(path2, method, body);
  return data !== void 0 ? { handled: true, data } : { handled: false };
}

// src/server/pgApi/seedSync.ts
var STARTER_COURSES = [
  {
    id: 1,
    slug: "programming-and-logic",
    course_code: "BF-PROG",
    title: "Programming & Logic",
    short_description: "Master problem-solving, flowcharts, C/Python fundamentals, loops, functions, and clean data structures.",
    full_description: "A hands-on foundation track covering algorithmic thinking, logic building, control structures, functions, arrays, debugging, and practical CLI projects.",
    icon_key: "code",
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG["programming-and-logic"] || "3\u20136 Months",
    difficulty: "Beginner",
    category: "Programming",
    sort_order: 1
  },
  {
    id: 2,
    slug: "web-designing",
    course_code: "BF-WEBD",
    title: "Web Designing",
    short_description: "Create responsive, accessible interfaces using modern HTML5, CSS3, Flexbox, Grid, and UI layout systems.",
    full_description: "Design modern websites from wireframes to responsive production layouts with typography, color systems, CSS animations, and mobile-first workflows.",
    icon_key: "palette",
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG["web-designing"] || "3\u20134 Months",
    difficulty: "Beginner",
    category: "Design",
    sort_order: 2
  },
  {
    id: 3,
    slug: "web-development",
    course_code: "BF-WDEV",
    title: "Web Development",
    short_description: "Build interactive web applications with JavaScript, DOM manipulation, APIs, forms, and client state.",
    full_description: "Move beyond static pages into dynamic web apps using modern ES6+ JavaScript, asynchronous REST API integration, validation, and browser storage.",
    icon_key: "globe",
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG["web-development"] || "6 Months",
    difficulty: "Intermediate",
    category: "Development",
    sort_order: 3
  },
  {
    id: 4,
    slug: "full-stack-development",
    course_code: "BF-FULL",
    title: "Full Stack Development",
    short_description: "End-to-end frontend, Node/Express backend APIs, PostgreSQL databases, authentication, and deployment.",
    full_description: "Train as a complete full-stack builder with React, TypeScript, REST APIs, relational databases, authentication security, testing, and cloud deployment.",
    icon_key: "layers",
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG["full-stack-development"] || "9\u201312 Months",
    difficulty: "Advanced",
    category: "Development",
    sort_order: 4
  },
  {
    id: 5,
    slug: "artificial-intelligence",
    course_code: "BF-AI",
    title: "Artificial Intelligence (AI)",
    short_description: "Explore Python for AI, prompt engineering, machine learning concepts, and applied intelligent workflows.",
    full_description: "Understand practical AI systems, data preparation, model evaluation, automation pipelines, and responsible real-world AI application building.",
    icon_key: "sparkles",
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG["artificial-intelligence"] || "6 Months",
    difficulty: "Intermediate",
    category: "AI & Data",
    sort_order: 5
  },
  {
    id: 6,
    slug: "cyber-security",
    course_code: "BF-CYBR",
    title: "Cyber Security",
    short_description: "Learn network fundamentals, web security, threat modeling, ethical defense, and safe system hardening.",
    full_description: "Hands-on training covering security hygiene, encryption basics, OWASP risks, access control, Linux security essentials, and incident awareness.",
    icon_key: "shield",
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG["cyber-security"] || "6 Months",
    difficulty: "Intermediate",
    category: "Security",
    sort_order: 6
  },
  {
    id: 7,
    slug: "video-editing",
    course_code: "BF-VID",
    title: "Video Editing",
    short_description: "Edit engaging videos with timeline storytelling, audio mixing, color grading, captions, and motion graphics.",
    full_description: "Practical post-production training covering cuts, transitions, sound design, lower thirds, color correction, and export workflows for web and media.",
    icon_key: "film",
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG["video-editing"] || "3\u20134 Months",
    difficulty: "Beginner",
    category: "Media",
    sort_order: 7
  },
  {
    id: 8,
    slug: "3d-animation",
    course_code: "BF-3D",
    title: "3D Animation",
    short_description: "Master 3D modeling, texturing, lighting, rigging, keyframe animation, and scene rendering fundamentals.",
    full_description: "Build portfolio-ready 3D scenes and short animations using modeling pipelines, PBR materials, camera choreography, lighting, and rendering.",
    icon_key: "box",
    estimated_duration: INITIAL_COURSE_DURATIONS_BY_SLUG["3d-animation"] || "6 Months",
    difficulty: "Intermediate",
    category: "Media",
    sort_order: 8
  }
];
async function syncStarterDataToPostgres(forceCheckCourses = false) {
  const batch = writeBatch(db);
  let coursesAdded = 0;
  let additionalAdded = 0;
  let settingsAdded = 0;
  const now = nowIso();
  const settingsToEnsure = [
    ["upi_id", DEFAULT_UPI_ID],
    ["upi_payee_name", DEFAULT_UPI_PAYEE],
    ["max_upload_mb", "25"],
    ["max_video_upload_mb", "50"],
    ["student_id_prefix", "BF"],
    ["content_revision", "1"],
    [
      "site_config",
      JSON.stringify({
        ...DEFAULT_SITE_CONFIG,
        institute_name: INSTITUTE_NAME,
        contact_phone: INSTITUTE_CONTACT_PHONE,
        franchise_enabled: false
      })
    ]
  ];
  for (const [key, value] of settingsToEnsure) {
    const ref = doc(db, COLLECTIONS.adminSettings, key);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      batch.set(ref, { key, value, updated_at: now });
      settingsAdded += 1;
    }
  }
  const existingCoursesSnap = await getDocs(query(collection(db, COLLECTIONS.courses), limit(5)));
  if (forceCheckCourses || existingCoursesSnap.empty) {
    for (const c of STARTER_COURSES) {
      const ref = doc(db, COLLECTIONS.courses, safeDocId(String(c.id)));
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(
          ref,
          withTimestamps({
            ...c,
            status: "active",
            publish_status: "published",
            is_public_syllabus: 1,
            prerequisites: [],
            learning_objectives: [],
            tools_and_technologies: [],
            career_outlook: {},
            public_sections: {}
          })
        );
        coursesAdded += 1;
      }
    }
  }
  const existingAddlSnap = await getDocs(query(collection(db, COLLECTIONS.additionalCourses), limit(5)));
  if (forceCheckCourses || existingAddlSnap.empty) {
    for (let i = 0; i < INITIAL_ADDITIONAL_COURSES.length; i += 1) {
      const ac = INITIAL_ADDITIONAL_COURSES[i];
      const id = i + 1;
      const ref = doc(db, COLLECTIONS.additionalCourses, safeDocId(String(id)));
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(
          ref,
          withTimestamps({
            id,
            slug: ac.slug,
            title: ac.title,
            description: ac.short_description,
            short_description: ac.short_description,
            duration_text: ac.duration_text,
            eligibility: ac.eligibility,
            fee_text: "",
            highlights: [...ac.syllabus_highlights],
            syllabus_highlights: [...ac.syllabus_highlights],
            syllabus_highlights_json: JSON.stringify(ac.syllabus_highlights),
            sort_order: id,
            is_published: 1
          })
        );
        additionalAdded += 1;
      }
    }
  }
  if (coursesAdded > 0 || additionalAdded > 0 || settingsAdded > 0) {
    const cCounterRef = doc(db, COLLECTIONS.counters, "courses");
    const cCounterSnap = await getDoc(cCounterRef);
    const curC = cCounterSnap.exists() ? Number(cCounterSnap.data().value || 0) : 0;
    if (STARTER_COURSES.length > curC) batch.set(cCounterRef, { value: STARTER_COURSES.length });
    const aCounterRef = doc(db, COLLECTIONS.counters, "additionalCourses");
    const aCounterSnap = await getDoc(aCounterRef);
    const curA = aCounterSnap.exists() ? Number(aCounterSnap.data().value || 0) : 0;
    if (INITIAL_ADDITIONAL_COURSES.length > curA) batch.set(aCounterRef, { value: INITIAL_ADDITIONAL_COURSES.length });
    await batch.commit();
  }
  return { coursesAdded, additionalAdded, settingsAdded };
}

// src/server/pgApi/studentApi.ts
async function readOwned(coll, uid, max = 200) {
  const snap = await getDocs(query(collection(db, coll), where("ownerUid", "==", uid), limit(max)));
  return snap.docs.map((d) => ({ _docId: d.id, ...d.data() }));
}
async function readCourseScoped(coll, courseId, max = 200) {
  const snap = await getDocs(query(collection(db, coll), where("course_id", "==", courseId), limit(max)));
  return snap.docs.map((d) => ({ _docId: d.id, ...d.data() }));
}
async function handleStudentFirestoreRequest(path2, method, _params, body, formData, studentCtx) {
  if (!path2.startsWith("/api/student/")) return { handled: false };
  const { uid, docId, profile } = studentCtx;
  const sid = Number(profile.id);
  if (path2 === "/api/student/updates/status" && method === "GET") {
    const revSnap = await getDoc(doc(db, COLLECTIONS.adminSettings, "content_revision"));
    const notifs = await readOwned(COLLECTIONS.notifications, uid, 50);
    return {
      handled: true,
      data: {
        contentRevision: revSnap.exists() ? Number(revSnap.data().value || 1) : 1,
        unreadNotifications: notifs.filter((n) => Number(n.is_read || 0) === 0).length
      }
    };
  }
  if (path2 === "/api/student/dashboard" && method === "GET") {
    const [enrollments, coursesSnap, lessonsSnap, progress, notifs, projects, studyPlans, attempts, noteState] = await Promise.all([
      readOwned(COLLECTIONS.enrollments, uid, 50),
      getDocs(query(collection(db, COLLECTIONS.courses), limit(100))),
      getDocs(query(collection(db, COLLECTIONS.lessons), where("is_published", "==", 1), limit(500))),
      readOwned(COLLECTIONS.lessonProgress, uid, 300),
      readOwned(COLLECTIONS.notifications, uid, 100),
      readOwned(COLLECTIONS.projects, uid, 100),
      readOwned(COLLECTIONS.studyPlans, uid, 100),
      readOwned(COLLECTIONS.examAttempts, uid, 100),
      readOwned(COLLECTIONS.noteState, uid, 100)
    ]);
    const cMap = new Map(coursesSnap.docs.map((d) => [Number(d.data().id), d.data()]));
    const lessonsByCourse = /* @__PURE__ */ new Map();
    for (const ld of lessonsSnap.docs) {
      const cid = Number(ld.data().course_id);
      lessonsByCourse.set(cid, (lessonsByCourse.get(cid) || 0) + 1);
    }
    const activeEnrollments = enrollments.filter(
      (e) => e.enrollment_status !== "removed" && e.enrollment_status !== "archived"
    );
    const assignedCourses = activeEnrollments.map((e) => {
      const cid = Number(e.course_id);
      const c = cMap.get(cid);
      if (!c) return null;
      const total = lessonsByCourse.get(cid) || 0;
      const done = progress.filter((p) => Number(p.course_id) === cid && Number(p.completed || 0) === 1).length;
      return {
        ...c,
        estimated_duration: String(c.estimated_duration || e.course_duration || ""),
        batch_name: String(e.batch_name || ""),
        enrollment_status: String(e.enrollment_status || "active"),
        course_start_date: String(e.course_start_date || ""),
        expected_completion_date: String(e.expected_completion_date || ""),
        completed_count: done,
        pending_count: Math.max(0, total - done),
        progress_pct: total > 0 ? Math.min(100, Math.round(done / total * 100)) : 0
      };
    }).filter(Boolean);
    const assignedCourseIds = new Set(activeEnrollments.map((e) => Number(e.course_id)));
    const totalLessonsAll = Array.from(assignedCourseIds).reduce((sum, cid) => sum + (lessonsByCourse.get(cid) || 0), 0);
    const completedLessons = progress.filter(
      (p) => assignedCourseIds.has(Number(p.course_id)) && Number(p.completed || 0) === 1
    ).length;
    const completedPlans = studyPlans.filter((sp) => Number(sp.completed || 0) === 1).length;
    const totalMinutes = studyPlans.reduce((s, sp) => s + Number(sp.target_minutes || 0), 0);
    const doneMinutes = studyPlans.filter((sp) => Number(sp.completed || 0) === 1).reduce((s, sp) => s + Number(sp.target_minutes || 0), 0);
    return {
      handled: true,
      data: {
        profile: {
          ...profile,
          days_remaining: computeDaysRemaining(
            typeof profile.valid_until === "string" ? profile.valid_until : null
          )
        },
        summary: {
          assignedCourses: assignedCourses.length,
          completedLessons,
          pendingLessons: Math.max(0, totalLessonsAll - completedLessons),
          overallProgressPct: totalLessonsAll > 0 ? Math.min(100, Math.round(completedLessons / totalLessonsAll * 100)) : 0,
          unreadNotifications: notifs.filter((n) => Number(n.is_read || 0) === 0).length,
          projectsTotal: projects.length,
          projectsApproved: projects.filter((p) => p.status === "approved").length,
          projectsPending: projects.filter((p) => p.status === "pending_review").length,
          bookmarkedNotesCount: noteState.filter((ns) => Array.isArray(ns.bookmarks) && ns.bookmarks.length > 0).length,
          pendingAssessments: attempts.filter((a) => a.subjective_status === "pending_grading").length,
          studyPlanStats: {
            totalTasks: studyPlans.length,
            completedTasks: completedPlans,
            totalMinutes,
            completedMinutes: doneMinutes,
            completionPct: studyPlans.length > 0 ? Math.round(completedPlans / studyPlans.length * 100) : 0
          },
          nextRecommendedLesson: null
        },
        courses: assignedCourses,
        recentActivity: progress.sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || ""))).slice(0, 8)
      }
    };
  }
  if (path2 === "/api/student/sims-overview" && method === "GET") {
    const [enrollments, coursesSnap, attendance, certs] = await Promise.all([
      readOwned(COLLECTIONS.enrollments, uid, 50),
      getDocs(query(collection(db, COLLECTIONS.courses), limit(100))),
      readOwned(COLLECTIONS.attendance, uid, 200),
      readOwned(COLLECTIONS.certificates, uid, 50)
    ]);
    const cMap = new Map(coursesSnap.docs.map((d) => [Number(d.data().id), d.data()]));
    const activeEnrollments = enrollments.filter(
      (e) => e.enrollment_status !== "removed" && e.enrollment_status !== "archived"
    );
    const totalDays = attendance.length;
    const presentDays = attendance.filter((a) => a.status === "present").length;
    const lateDays = attendance.filter((a) => a.status === "late").length;
    const absentDays = attendance.filter((a) => a.status === "absent").length;
    const excusedDays = attendance.filter((a) => a.status === "excused").length;
    return {
      handled: true,
      data: {
        enrollments: activeEnrollments.map((e) => {
          const c = cMap.get(Number(e.course_id));
          return {
            course_id: e.course_id,
            course_title: String(c?.title || e.course_title || "Course"),
            estimated_duration: String(c?.estimated_duration || e.course_duration || ""),
            batch_name: String(e.batch_name || ""),
            course_start_date: String(e.course_start_date || ""),
            expected_completion_date: String(e.expected_completion_date || ""),
            enrollment_status: String(e.enrollment_status || "active"),
            instructor_name: e.instructor_name || "",
            completion_status: e.completion_status || "in_progress"
          };
        }),
        attendanceStats: {
          totalDays,
          presentDays,
          lateDays,
          absentDays,
          excusedDays,
          percentage: totalDays > 0 ? Math.round((presentDays + lateDays) / totalDays * 100) : 0
        },
        certificates: certs,
        feeSummary: {
          has_plan: false,
          outstanding_inr: 0,
          net_paid_inr: 0
        },
        siteConfig: { razorpay_enabled: false }
      }
    };
  }
  const courseDetailMatch = path2.match(/^\/api\/student\/courses\/(\d+)$/);
  if (courseDetailMatch && method === "GET") {
    const courseId = parseNumberId(courseDetailMatch[1]);
    const [courseSnap, modules, lessons, roadmaps, notes, exercises, assessments, briefs, resources, glossary, lessonProg, roadProg, subs, attempts] = await Promise.all([
      getDoc(doc(db, COLLECTIONS.courses, safeDocId(String(courseId)))),
      readCourseScoped(COLLECTIONS.modules, courseId, 100),
      readCourseScoped(COLLECTIONS.lessons, courseId, 250),
      readCourseScoped(COLLECTIONS.roadmaps, courseId, 100),
      readCourseScoped(COLLECTIONS.notes, courseId, 100),
      readCourseScoped(COLLECTIONS.assignments, courseId, 100),
      readCourseScoped(COLLECTIONS.exams, courseId, 100),
      readCourseScoped(COLLECTIONS.projectBriefs, courseId, 100),
      readCourseScoped(COLLECTIONS.resources, courseId, 100),
      readCourseScoped(COLLECTIONS.glossary, courseId, 200),
      readOwned(COLLECTIONS.lessonProgress, uid, 300),
      readOwned(COLLECTIONS.roadmapProgress, uid, 100),
      readOwned(COLLECTIONS.submissions, uid, 100),
      readOwned(COLLECTIONS.examAttempts, uid, 100)
    ]);
    if (!courseSnap.exists()) throw new Error("Course not found.");
    const rawCourse = courseSnap.data();
    const normalizedCourse = {
      ...rawCourse,
      prerequisites: safeJsonParse(rawCourse.prerequisites_json ?? rawCourse.prerequisites, []),
      learning_objectives: safeJsonParse(rawCourse.learning_objectives_json ?? rawCourse.learning_objectives, []),
      tools_and_technologies: safeJsonParse(rawCourse.tools_and_technologies_json ?? rawCourse.tools_and_technologies, [])
    };
    const isItemPublished = (item) => {
      const pub = item.publish_status;
      if (pub === "draft" || pub === "archived") return false;
      return Number(item.is_published ?? 1) === 1;
    };
    const progMap = new Map(lessonProg.filter((p) => Number(p.course_id) === courseId).map((p) => [Number(p.lesson_id), p]));
    const roadDone = new Set(roadProg.filter((r) => Number(r.course_id) === courseId && Number(r.completed || 0) === 1).map((r) => Number(r.stage_id)));
    const enrichedMods = modules.filter(isItemPublished).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map((m) => ({
      ...m,
      lessons: lessons.filter((l) => Number(l.module_id) === Number(m.id) && isItemPublished(l)).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map((l) => ({
        ...l,
        attachments: Array.isArray(l.attachments) ? l.attachments : safeJsonParse(l.attachments_json, []),
        progress: progMap.get(Number(l.id)) || null
      }))
    }));
    return {
      handled: true,
      data: {
        course: normalizedCourse,
        modules: enrichedMods,
        roadmap: roadmaps.filter(isItemPublished).sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map((r) => ({
          ...r,
          topics: safeJsonParse(r.topics_json ?? r.topics, []),
          required_skills: safeJsonParse(r.required_skills_json ?? r.required_skills, []),
          practical_tasks: safeJsonParse(r.practical_tasks_json ?? r.practical_tasks, []),
          milestone_checkpoints: safeJsonParse(r.milestone_checkpoints_json ?? r.milestone_checkpoints, []),
          completed: roadDone.has(Number(r.id)) ? 1 : 0
        })),
        notes: notes.filter(isItemPublished),
        exercises: exercises.filter(isItemPublished).map((e) => ({ ...e, submission: subs.find((s) => Number(s.exercise_id) === Number(e.id)) || null })),
        assessments: assessments.filter(isItemPublished).map((a) => ({
          ...a,
          questions: safeJsonParse(a.questions_json ?? a.questions, []),
          attempts: attempts.filter((at) => Number(at.assessment_id) === Number(a.id))
        })),
        projectBriefs: briefs.filter((b) => b.publish_status !== "draft" && b.publish_status !== "archived"),
        resources: resources.filter((r) => r.publish_status !== "draft" && r.publish_status !== "archived"),
        glossary: glossary.filter((g) => g.publish_status !== "draft" && g.publish_status !== "archived")
      }
    };
  }
  const lessonAttMatch = path2.match(/^\/api\/student\/lessons\/(\d+)\/attachments\/([^/]+)$/);
  if (lessonAttMatch && method === "GET") {
    const lessonId = parseNumberId(lessonAttMatch[1]);
    const attId = decodeURIComponent(lessonAttMatch[2]);
    const lessonSnap = await getDoc(doc(db, COLLECTIONS.lessons, safeDocId(String(lessonId))));
    if (!lessonSnap.exists()) throw new Error("Lesson not found.");
    const lessonData = lessonSnap.data();
    const attachments = Array.isArray(lessonData.attachments) ? lessonData.attachments : safeJsonParse(lessonData.attachments_json, []);
    const att = attachments.find((x) => String(x.id) === attId);
    if (!att) throw new Error("Attachment not found.");
    const url = String(att.url || att.data_url || "");
    if (!url) throw new Error("Attachment file is unavailable.");
    if (url.startsWith("data:")) {
      const { blob: blob2, mimeType } = dataUrlToBlob(url, String(att.mime_type || "application/octet-stream"));
      return {
        handled: true,
        blob: { blob: blob2, contentType: mimeType, filename: String(att.filename || att.title || "attachment") }
      };
    }
    const resp = await fetch(url);
    if (!resp.ok) throw new Error("Unable to download external attachment.");
    const blob = await resp.blob();
    return {
      handled: true,
      blob: {
        blob,
        contentType: blob.type || String(att.mime_type || "application/octet-stream"),
        filename: String(att.filename || att.title || "attachment")
      }
    };
  }
  const lessonProgMatch = path2.match(/^\/api\/student\/lessons\/(\d+)\/progress$/);
  if (lessonProgMatch && method === "POST") {
    const lessonId = parseNumberId(lessonProgMatch[1]);
    const lessonSnap = await getDoc(doc(db, COLLECTIONS.lessons, safeDocId(String(lessonId))));
    const courseId = lessonSnap.exists() ? Number(lessonSnap.data().course_id) : Number(body.course_id || 0);
    await setDoc(
      doc(db, COLLECTIONS.lessonProgress, `${sid}_${lessonId}`),
      withTimestamps({
        id: sid * 1e4 + lessonId,
        student_id: sid,
        lesson_id: lessonId,
        course_id: courseId,
        ownerUid: uid,
        completed: body.completed ? 1 : 0,
        quiz_score: body.quiz_score ?? null,
        quiz_answers_json: body.quiz_answers ? JSON.stringify(body.quiz_answers) : null,
        assignment_submission: body.assignment_submission ?? null
      })
    );
    return { handled: true, data: { ok: true } };
  }
  const roadmapDoneMatch = path2.match(/^\/api\/student\/roadmap\/(\d+)\/complete$/);
  if (roadmapDoneMatch && method === "POST") {
    const stageId = parseNumberId(roadmapDoneMatch[1]);
    const stageSnap = await getDoc(doc(db, COLLECTIONS.roadmaps, safeDocId(String(stageId))));
    const courseId = stageSnap.exists() ? Number(stageSnap.data().course_id) : Number(body.course_id || 0);
    await setDoc(
      doc(db, COLLECTIONS.roadmapProgress, `${sid}_${stageId}`),
      withTimestamps({
        student_id: sid,
        stage_id: stageId,
        course_id: courseId,
        ownerUid: uid,
        completed: body.completed === false ? 0 : 1,
        completed_at: nowIso()
      })
    );
    return { handled: true, data: { ok: true } };
  }
  const exSubmitMatch = path2.match(/^\/api\/student\/exercises\/(\d+)\/submit$/);
  if (exSubmitMatch && method === "POST") {
    const exId = parseNumberId(exSubmitMatch[1]);
    const exSnap = await getDoc(doc(db, COLLECTIONS.assignments, safeDocId(String(exId))));
    const courseId = exSnap.exists() ? Number(exSnap.data().course_id) : Number(body.course_id || 0);
    await setDoc(
      doc(db, COLLECTIONS.submissions, `${sid}_${exId}`),
      withTimestamps({
        id: generateClientNumericId(),
        student_id: sid,
        exercise_id: exId,
        course_id: courseId,
        ownerUid: uid,
        submission_text: String(body.submission_text || ""),
        submission_code: String(body.submission_code || ""),
        status: "submitted"
      })
    );
    return { handled: true, data: { ok: true } };
  }
  const startMatch = path2.match(/^\/api\/student\/assessments\/(\d+)\/start$/);
  if (startMatch && method === "POST") {
    const assessmentId = parseNumberId(startMatch[1]);
    const snap = await getDoc(doc(db, COLLECTIONS.exams, safeDocId(String(assessmentId))));
    if (!snap.exists()) throw new Error("Assessment not found.");
    const a = snap.data();
    const sessionId = generateClientNumericId();
    const sessionData = withTimestamps({
      id: sessionId,
      student_id: sid,
      assessment_id: assessmentId,
      course_id: Number(a.course_id || 0),
      ownerUid: uid,
      mode: String(body.mode || "graded"),
      snapshot_title: String(a.title || ""),
      snapshot_questions_json: typeof a.questions_json === "string" ? a.questions_json : JSON.stringify(a.questions || []),
      status: "in_progress",
      started_at: nowIso()
    });
    await setDoc(doc(db, COLLECTIONS.examSessions, safeDocId(String(sessionId))), sessionData);
    return { handled: true, data: { session: sessionData, questions: safeJsonParse(sessionData.snapshot_questions_json, []) } };
  }
  const submitMatch = path2.match(/^\/api\/student\/assessments\/(\d+)\/submit$/);
  if (submitMatch && method === "POST") {
    const assessmentId = parseNumberId(submitMatch[1]);
    const snap = await getDoc(doc(db, COLLECTIONS.exams, safeDocId(String(assessmentId))));
    if (!snap.exists()) throw new Error("Assessment not found.");
    const a = snap.data();
    const questions = safeJsonParse(a.questions_json ?? a.questions, []);
    const answers = body.answers || {};
    let objectiveTotal = 0;
    let correct = 0;
    let hasSubjective = false;
    const weakTopics = [];
    questions.forEach((q, idx) => {
      const given = answers[String(q.id ?? idx)];
      const qType = String(q.type || "mcq").toLowerCase();
      if (qType === "subjective" || qType === "short_answer" || qType === "essay" || qType === "long_answer") {
        hasSubjective = true;
        return;
      }
      objectiveTotal += 1;
      if (qType === "multi_select" || Array.isArray(q.correctIndices)) {
        const expected = Array.isArray(q.correctIndices) ? [...q.correctIndices].map(Number).sort((x, y) => x - y) : [];
        const actual = Array.isArray(given) ? [...given].map(Number).sort((x, y) => x - y) : [];
        const ok = expected.length > 0 && expected.length === actual.length && expected.every((v, i) => v === actual[i]);
        if (ok) correct += 1;
        else if (q.topic) weakTopics.push(q.topic);
      } else if (qType === "fill_blank" || qType === "text" || q.correctIndex === void 0 && (q.correctAnswer || q.answer)) {
        const expected = String(q.correctAnswer ?? q.answer ?? "").trim().toLowerCase();
        const actual = String(given ?? "").trim().toLowerCase();
        if (expected && actual === expected) correct += 1;
        else if (q.topic) weakTopics.push(q.topic);
      } else if (q.correctIndex !== void 0 && Number(given) === Number(q.correctIndex)) {
        correct += 1;
      } else if (q.topic) {
        weakTopics.push(q.topic);
      }
    });
    const score = objectiveTotal > 0 ? Math.round(correct / objectiveTotal * 100) : 0;
    const subjectiveStatus = hasSubjective ? "pending_grading" : "none";
    const resultsPublished = hasSubjective ? 0 : 1;
    const uniqueWeakTopics = Array.from(new Set(weakTopics));
    const attemptId = generateClientNumericId();
    await setDoc(
      doc(db, COLLECTIONS.examAttempts, safeDocId(String(attemptId))),
      withTimestamps({
        id: attemptId,
        student_id: sid,
        assessment_id: assessmentId,
        course_id: Number(a.course_id || 0),
        ownerUid: uid,
        mode: String(body.mode || "graded"),
        answers_json: JSON.stringify(answers),
        objective_score: score,
        final_score: hasSubjective ? null : score,
        weak_topics_json: JSON.stringify(uniqueWeakTopics),
        subjective_status: subjectiveStatus,
        results_published: resultsPublished
      })
    );
    return {
      handled: true,
      data: {
        ok: true,
        id: attemptId,
        score,
        weakTopics: uniqueWeakTopics,
        subjective_status: subjectiveStatus,
        results_published: resultsPublished
      }
    };
  }
  if (path2 === "/api/student/notes" && method === "GET") {
    const [notesSnap, ents, states, coursesSnap] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.notes), limit(200))),
      readOwned(COLLECTIONS.noteEntitlements, uid, 100),
      readOwned(COLLECTIONS.noteState, uid, 100),
      getDocs(query(collection(db, COLLECTIONS.courses), where("status", "==", "active"), limit(50)))
    ]);
    const cMap = new Map(coursesSnap.docs.map((d) => [Number(d.data().id), d.data()]));
    const unlockedIds = new Set(ents.map((e) => Number(e.note_id || 0)));
    const unlockedCourses = new Set(ents.filter((e) => e.entitlement_type === "course_bundle").map((e) => Number(e.course_id)));
    const notes = notesSnap.docs.map((d) => d.data()).filter((n) => Number(n.is_published ?? 1) === 1).map((n) => ({
      ...n,
      course_title: String(cMap.get(Number(n.course_id))?.title || "Course"),
      is_unlocked: Number(n.is_paid || 0) === 0 || unlockedIds.has(Number(n.id)) || unlockedCourses.has(Number(n.course_id)),
      state: states.find((s) => Number(s.note_id) === Number(n.id)) || null
    }));
    return { handled: true, data: { notes } };
  }
  const notePdfMatch = path2.match(/^\/api\/student\/notes\/(\d+)\/pdf$/);
  if (notePdfMatch && method === "GET") {
    const noteId = parseNumberId(notePdfMatch[1]);
    const [noteSnap, ents] = await Promise.all([
      getDoc(doc(db, COLLECTIONS.notes, safeDocId(String(noteId)))),
      readOwned(COLLECTIONS.noteEntitlements, uid, 100)
    ]);
    if (!noteSnap.exists()) throw new Error("Note not found.");
    const note = noteSnap.data();
    if (Number(note.is_published ?? 1) !== 1 || note.publish_status === "draft" || note.publish_status === "archived") {
      throw new Error("This note is not published.");
    }
    const unlocked = Number(note.is_paid || 0) === 0 || ents.some(
      (e) => Number(e.note_id || 0) === noteId || e.entitlement_type === "course_bundle" && Number(e.course_id) === Number(note.course_id)
    );
    if (!unlocked) throw new Error("Please unlock this note before downloading.");
    const dataUrl = String(note.pdf_data_url || note.pdf_url || "");
    if (!dataUrl) throw new Error("No PDF file is attached to this note yet.");
    const filename = `${String(note.title || `note_${noteId}`).replace(/[^a-zA-Z0-9_-]+/g, "_")}.pdf`;
    if (dataUrl.startsWith("data:")) {
      const { blob: blob2, mimeType } = dataUrlToBlob(dataUrl, "application/pdf");
      return { handled: true, blob: { blob: blob2, contentType: mimeType, filename } };
    }
    const resp = await fetch(dataUrl);
    if (!resp.ok) throw new Error("Unable to fetch external note PDF.");
    const blob = await resp.blob();
    return { handled: true, blob: { blob, contentType: blob.type || "application/pdf", filename } };
  }
  const noteStateMatch = path2.match(/^\/api\/student\/notes\/(\d+)\/state$/);
  if (noteStateMatch && method === "POST") {
    const noteId = parseNumberId(noteStateMatch[1]);
    const ref = doc(db, COLLECTIONS.noteState, `${sid}_${noteId}`);
    const existingSnap = await getDoc(ref);
    const existing = existingSnap.exists() ? existingSnap.data() : {};
    await setDoc(
      ref,
      withTimestamps({
        student_id: sid,
        note_id: noteId,
        ownerUid: uid,
        bookmarks: Array.isArray(body.bookmarks) ? body.bookmarks : Array.isArray(existing.bookmarks) ? existing.bookmarks : [],
        highlights: Array.isArray(body.highlights) ? body.highlights : Array.isArray(existing.highlights) ? existing.highlights : [],
        last_page: body.last_page !== void 0 ? Number(body.last_page) : Number(existing.last_page || 1),
        completed: body.completed !== void 0 ? body.completed ? 1 : 0 : Number(existing.completed || 0)
      }),
      { merge: true }
    );
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/student/payments/qr" && method === "POST") {
    const upiSnap = await getDoc(doc(db, COLLECTIONS.adminSettings, "upi_id"));
    const payeeSnap = await getDoc(doc(db, COLLECTIONS.adminSettings, "upi_payee_name"));
    const upiId = upiSnap.exists() ? String(upiSnap.data().value || DEFAULT_UPI_ID) : DEFAULT_UPI_ID;
    const payee = payeeSnap.exists() ? String(payeeSnap.data().value || DEFAULT_UPI_PAYEE) : DEFAULT_UPI_PAYEE;
    const amount = Number(body.amountInr || 100);
    return {
      handled: true,
      data: {
        upiId,
        payeeName: payee,
        amountInr: amount,
        upiLink: `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payee)}&am=${amount}&cu=INR`
      }
    };
  }
  if (path2 === "/api/student/payments" && method === "GET") {
    const pays = await readOwned(COLLECTIONS.payments, uid, 100);
    return { handled: true, data: { payments: pays.filter((p) => p.payment_category === "note") } };
  }
  if (path2 === "/api/student/payments" && method === "POST") {
    const id = generateClientNumericId();
    let screenshotUrl = "";
    if (formData) {
      const f = formData.get("screenshot");
      if (f instanceof File && f.size > 0) {
        screenshotUrl = (await storeFileSafely(f, "payment_proofs")).url;
      }
    }
    const payload = withTimestamps({
      id,
      student_id: sid,
      course_id: Number(formData?.get("courseId") || body.courseId || 0),
      note_id: formData?.get("noteId") || body.noteId ? Number(formData?.get("noteId") || body.noteId) : null,
      ownerUid: uid,
      payment_category: "note",
      purchase_type: String(formData?.get("purchaseType") || body.purchaseType || "note"),
      amount_inr: Number(formData?.get("amountInr") || body.amountInr || 100),
      amount_paise: Math.round(Number(formData?.get("amountInr") || body.amountInr || 100) * 100),
      upi_id: String(formData?.get("upiId") || body.upiId || DEFAULT_UPI_ID),
      utr: String(formData?.get("utr") || body.utr || ""),
      paid_at: nowIso(),
      screenshot_data_url: screenshotUrl,
      status: "pending"
    });
    await setDoc(doc(db, COLLECTIONS.payments, safeDocId(String(id))), payload);
    return { handled: true, data: { ok: true, id } };
  }
  if (path2 === "/api/student/projects" && method === "GET") {
    const projects = await readOwned(COLLECTIONS.projects, uid, 100);
    return { handled: true, data: { projects } };
  }
  if (path2 === "/api/student/projects" && method === "POST") {
    const id = generateClientNumericId();
    const {
      rating: _r,
      admin_feedback: _af,
      is_public: _ip,
      reviewed_by: _rb,
      reviewed_at: _ra,
      ownerUid: _ou,
      student_id: _si,
      ...safeBody
    } = body;
    const payload = withTimestamps({
      ...safeBody,
      id,
      student_id: sid,
      course_id: Number(body.course_id || 0),
      ownerUid: uid,
      files: Array.isArray(safeBody.files) ? safeBody.files : [],
      status: body.status === "pending_review" ? "pending_review" : "draft",
      is_public: 0
    });
    await setDoc(doc(db, COLLECTIONS.projects, safeDocId(String(id))), payload);
    return { handled: true, data: { ok: true, id, projectId: id, project: payload } };
  }
  const stuProjFileDelMatch = path2.match(/^\/api\/student\/projects\/(\d+)\/files\/([^/]+)$/);
  if (stuProjFileDelMatch) {
    const pid = parseNumberId(stuProjFileDelMatch[1]);
    const fileId = decodeURIComponent(stuProjFileDelMatch[2]);
    const ref = doc(db, COLLECTIONS.projects, safeDocId(String(pid)));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error("Project not found.");
    const proj = snap.data();
    if (String(proj.ownerUid || "") !== uid && Number(proj.student_id) !== sid) {
      throw new Error("You do not have permission to access this project.");
    }
    const files = Array.isArray(proj.files) ? proj.files : [];
    if (method === "GET") {
      const target = files.find((f) => String(f.id) === fileId);
      if (!target) throw new Error("Project file not found.");
      const url = String(target.url || target.data_url || "");
      if (!url) throw new Error("Project file content is unavailable.");
      if (url.startsWith("data:")) {
        const { blob: blob2, mimeType } = dataUrlToBlob(url, String(target.mime_type || "application/octet-stream"));
        return {
          handled: true,
          blob: { blob: blob2, contentType: mimeType, filename: String(target.filename || target.name || "project-file") }
        };
      }
      const resp = await fetch(url);
      if (!resp.ok) throw new Error("Unable to download external project file.");
      const blob = await resp.blob();
      return {
        handled: true,
        blob: {
          blob,
          contentType: blob.type || String(target.mime_type || "application/octet-stream"),
          filename: String(target.filename || target.name || "project-file")
        }
      };
    }
    if (method === "DELETE") {
      const nextFiles = files.filter((f) => String(f.id) !== fileId);
      await updateDoc(ref, withTimestamps({ files: nextFiles }, false));
      return { handled: true, data: { ok: true, files: nextFiles } };
    }
  }
  const stuProjFilesMatch = path2.match(/^\/api\/student\/projects\/(\d+)\/files$/);
  if (stuProjFilesMatch && method === "POST" && formData) {
    const pid = parseNumberId(stuProjFilesMatch[1]);
    const ref = doc(db, COLLECTIONS.projects, safeDocId(String(pid)));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error("Project not found.");
    const proj = snap.data();
    if (String(proj.ownerUid || "") !== uid && Number(proj.student_id) !== sid) {
      throw new Error("You do not have permission to upload to this project.");
    }
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("Select a file to upload.");
    const stored = await storeFileSafely(file, "project_files");
    const existingFiles = Array.isArray(proj.files) ? proj.files : [];
    const newEntry = {
      id: `pf_${generateClientNumericId()}`,
      filename: file.name,
      mime_type: file.type || "application/octet-stream",
      size: file.size,
      url: stored.url,
      uploaded_at: nowIso()
    };
    const nextFiles = [...existingFiles, newEntry];
    await updateDoc(ref, withTimestamps({ files: nextFiles }, false));
    return { handled: true, data: { ok: true, file: newEntry, files: nextFiles } };
  }
  const stuProjMatch = path2.match(/^\/api\/student\/projects\/(\d+)$/);
  if (stuProjMatch) {
    const pid = parseNumberId(stuProjMatch[1]);
    const ref = doc(db, COLLECTIONS.projects, safeDocId(String(pid)));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error("Project not found.");
    const existing = snap.data();
    if (String(existing.ownerUid || "") !== uid && Number(existing.student_id) !== sid) {
      throw new Error("You do not have permission to modify this project.");
    }
    if (method === "PUT") {
      const {
        rating: _r,
        admin_feedback: _af,
        is_public: _ip,
        reviewed_by: _rb,
        reviewed_at: _ra,
        ownerUid: _ou,
        student_id: _si,
        ...safeBody
      } = body;
      const nextStatus = body.status === "pending_review" || body.status === "draft" ? body.status : existing.status === "pending_review" ? "pending_review" : "draft";
      await updateDoc(ref, withTimestamps({ ...safeBody, status: nextStatus }, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === "DELETE") {
      await deleteDoc(ref);
      return { handled: true, data: { ok: true } };
    }
  }
  if (path2 === "/api/student/study-plans" && method === "GET") {
    return { handled: true, data: { plans: await readOwned(COLLECTIONS.studyPlans, uid, 100) } };
  }
  if (path2 === "/api/student/study-plans" && method === "POST") {
    const id = generateClientNumericId();
    await setDoc(
      doc(db, COLLECTIONS.studyPlans, safeDocId(String(id))),
      withTimestamps({ ...body, id, student_id: sid, ownerUid: uid, completed: 0 })
    );
    return { handled: true, data: { ok: true, id } };
  }
  const planMatch = path2.match(/^\/api\/student\/study-plans\/(\d+)$/);
  if (planMatch) {
    const ref = doc(db, COLLECTIONS.studyPlans, safeDocId(planMatch[1]));
    if (method === "PUT") {
      await updateDoc(ref, withTimestamps(body, false));
      return { handled: true, data: { ok: true } };
    }
    if (method === "DELETE") {
      await deleteDoc(ref);
      return { handled: true, data: { ok: true } };
    }
  }
  if (path2 === "/api/student/resources-hub" && method === "GET") {
    const [resSnap, glosSnap] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.resources), limit(200))),
      getDocs(query(collection(db, COLLECTIONS.glossary), limit(200)))
    ]);
    return {
      handled: true,
      data: {
        resources: resSnap.docs.map((d) => d.data()),
        glossary: glosSnap.docs.map((d) => d.data())
      }
    };
  }
  if (path2 === "/api/student/career-hub" && method === "GET") {
    const snap = await getDocs(query(collection(db, COLLECTIONS.careerGuides), limit(100)));
    return { handled: true, data: { guides: snap.docs.map((d) => d.data()) } };
  }
  if (path2 === "/api/student/id-card" && method === "GET") {
    const cards = await readOwned(COLLECTIONS.idCards, uid, 10);
    return { handled: true, data: { card: cards.find((c) => c.status === "valid") || cards[0] || null } };
  }
  if (path2 === "/api/student/id-card/pdf" && method === "GET") {
    const cards = await readOwned(COLLECTIONS.idCards, uid, 10);
    const card = cards.find((c) => c.status === "valid") || cards[0];
    if (!card) throw new Error("No ID card has been issued yet.");
    const blob = makePrintableHtmlBlob(
      "Student Identity Card",
      `<div class="card"><strong>${escapeHtml(profile.full_name)}</strong><br/>ID: ${escapeHtml(profile.student_id)}<br/>Card No: ${escapeHtml(card.card_number)}<br/>Valid Until: ${escapeHtml(card.valid_until)}</div>`
    );
    return { handled: true, blob: { blob, contentType: "text/html;charset=utf-8", filename: `My_ID_Card.html` } };
  }
  const certPdfMatch = path2.match(/^\/api\/student\/certificates\/([^/]+)\/pdf$/);
  if (certPdfMatch && method === "GET") {
    const certCode = decodeURIComponent(certPdfMatch[1]).trim();
    const certs = await readOwned(COLLECTIONS.certificates, uid, 50);
    const cert = certs.find((c) => String(c.certificate_code || "").toUpperCase() === certCode.toUpperCase());
    if (!cert) throw new Error("Certificate not found.");
    const blob = makePrintableHtmlBlob(
      "Certificate of Completion",
      `<div class="card" style="text-align:center;padding:36px 24px">
        <p style="font-size:12px;letter-spacing:2px;color:#747B86;text-transform:uppercase">Bright Future Computer Training Centre</p>
        <h2 style="font-size:26px;margin:12px 0;color:#142B50">${escapeHtml(profile.full_name)}</h2>
        <p>Student ID: <strong>${escapeHtml(profile.student_id)}</strong></p>
        <p style="margin:18px 0">has successfully completed the course</p>
        <h3 style="font-size:20px;color:#142B50">${escapeHtml(cert.course_title || "Training Program")}</h3>
        <p style="margin-top:18px">Grade / Remark: <strong>${escapeHtml(cert.grade_remark || "Satisfactory")}</strong></p>
        <p>Issue Date: ${escapeHtml(cert.issue_date || "")} \xB7 Certificate Code: <strong>${escapeHtml(cert.certificate_code)}</strong></p>
        <p style="margin-top:12px;font-size:12px;color:#5f6672">Status: ${escapeHtml(cert.status || "valid")}</p>
      </div>`
    );
    return {
      handled: true,
      blob: {
        blob,
        contentType: "text/html;charset=utf-8",
        filename: `Certificate_${certCode.replace(/[^a-zA-Z0-9_-]/g, "_")}.html`
      }
    };
  }
  if (path2 === "/api/student/notifications" && method === "GET") {
    const list = await readOwned(COLLECTIONS.notifications, uid, 100);
    return { handled: true, data: { notifications: list.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))) } };
  }
  if (path2 === "/api/student/notifications/read-all" && method === "POST") {
    const list = await readOwned(COLLECTIONS.notifications, uid, 100);
    const unread = list.filter((n) => Number(n.is_read || 0) === 0);
    if (unread.length > 0) {
      const batch = writeBatch(db);
      for (const n of unread) batch.update(doc(db, COLLECTIONS.notifications, String(n._docId)), { is_read: 1 });
      await batch.commit();
    }
    return { handled: true, data: { ok: true } };
  }
  const nReadMatch = path2.match(/^\/api\/student\/notifications\/(\d+)\/read$/);
  if (nReadMatch && method === "POST") {
    const found = await getDoc(doc(db, COLLECTIONS.notifications, safeDocId(nReadMatch[1])));
    if (found.exists()) await updateDoc(found.ref, { is_read: 1 });
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/student/profile" && method === "PUT") {
    await updateDoc(
      doc(db, COLLECTIONS.students, docId),
      withTimestamps(
        {
          full_name: String(body.fullName || body.full_name || profile.full_name).trim(),
          phone: String(body.phone ?? profile.phone ?? "").trim()
        },
        false
      )
    );
    return { handled: true, data: { ok: true } };
  }
  if (path2 === "/api/student/photo" && method === "POST" && formData) {
    const file = formData.get("photo") || formData.get("file");
    if (!(file instanceof File)) throw new Error("Select a photo file.");
    const stored = await storeFileSafely(file, "student_photos");
    await updateDoc(doc(db, COLLECTIONS.students, docId), withTimestamps({ photo_data_url: stored.url }, false));
    return { handled: true, data: { ok: true, photo_url: stored.url } };
  }
  return { handled: false };
}

// src/server/pgApi/router.ts
var upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 6
  }
});
function getClientKey(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0] || req.ip || "unknown";
  return ip.trim();
}
function buildFormDataFromExpress(req) {
  const ct = String(req.headers["content-type"] || "").toLowerCase();
  const isMultipart = ct.includes("multipart/form-data");
  const rawBody = req.body && typeof req.body === "object" ? req.body : {};
  if (!isMultipart) {
    return { body: rawBody };
  }
  const fd = new FormData();
  for (const [k, v] of Object.entries(rawBody)) {
    if (Array.isArray(v)) {
      for (const item of v) fd.append(k, String(item));
    } else if (v !== void 0 && v !== null) {
      fd.append(k, String(v));
    }
  }
  const files = req.files || [];
  for (const f of files) {
    const fileObj = new File([new Uint8Array(f.buffer)], f.originalname, {
      type: f.mimetype || "application/octet-stream"
    });
    fd.append(f.fieldname, fileObj);
  }
  return { body: rawBody, formData: fd };
}
async function sendBlob(res, blobRes) {
  const buf = Buffer.from(await blobRes.blob.arrayBuffer());
  res.setHeader("Content-Type", blobRes.contentType || "application/octet-stream");
  if (blobRes.filename) {
    const safeName = blobRes.filename.replace(/[\r\n"]/g, "_");
    res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
  }
  res.status(200).send(buf);
}
function handleRouteError(res, err) {
  if (err instanceof DatabaseNotConfiguredError) {
    res.status(503).json({ code: err.code, error: err.message });
    return;
  }
  const msg = err instanceof Error ? err.message : "Request failed.";
  const lower = msg.toLowerCase();
  const status = lower.includes("not found") ? 404 : lower.includes("unauthorized") || lower.includes("sign in") || lower.includes("invalid administrator") || lower.includes("invalid student id") ? 401 : lower.includes("permission") || lower.includes("forbidden") || lower.includes("expired") || lower.includes("archived") || lower.includes("inactive") || lower.includes("suspended") ? 403 : 400;
  res.status(status).json({ error: msg });
}
var seedInitPromise = null;
async function ensureReadyAndSeeded() {
  await ensurePostgresReady();
  if (!seedInitPromise) {
    seedInitPromise = syncStarterDataToPostgres(false).then(() => void 0).catch((err) => {
      seedInitPromise = null;
      console.error("[PG_SEED_ERROR]", err instanceof Error ? err.message : String(err));
    });
  }
  await seedInitPromise;
}
function createPgApiRouter() {
  const router = express.Router();
  router.use((req, res, next) => {
    if (!hasSafeOriginForCookieMutation(req)) {
      res.status(403).json({ error: "Cross-origin state-changing request rejected." });
      return;
    }
    next();
  });
  router.use(async (_req, res, next) => {
    if (!isPostgresConfigured()) {
      res.status(503).json({
        code: "DB_NOT_CONFIGURED",
        error: "PostgreSQL is not configured. Set DATABASE_URL in .env.local or Settings \u2192 Secrets."
      });
      return;
    }
    try {
      await ensureReadyAndSeeded();
      next();
    } catch (err) {
      handleRouteError(res, err);
    }
  });
  router.get("/auth/admin-status", async (_req, res) => {
    try {
      res.json(await getAdminStatus());
    } catch (err) {
      handleRouteError(res, err);
    }
  });
  router.post("/auth/admin-setup", async (req, res) => {
    try {
      if (!checkRateLimit(`admin-setup:${getClientKey(req)}`, 10, 6e4)) {
        res.status(429).json({ error: "Too many attempts. Please wait a minute and try again." });
        return;
      }
      const { email, name, password } = req.body || {};
      const result = await claimFirstAdmin(email, name, password);
      setSessionCookie(res, result.token);
      res.status(201).json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });
  router.post("/auth/admin-login", async (req, res) => {
    try {
      if (!checkRateLimit(`admin-login:${getClientKey(req)}`, 15, 6e4)) {
        res.status(429).json({ error: "Too many login attempts. Please wait a minute." });
        return;
      }
      const { email, password } = req.body || {};
      const result = await loginAdmin(email, password);
      setSessionCookie(res, result.token);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });
  router.post("/auth/student-login", async (req, res) => {
    try {
      if (!checkRateLimit(`student-login:${getClientKey(req)}`, 20, 6e4)) {
        res.status(429).json({ error: "Too many login attempts. Please wait a minute." });
        return;
      }
      const body = req.body || {};
      const identifier = body.studentId || body.identifier || body.email || "";
      const result = await loginStudent(identifier, body.password || "");
      setSessionCookie(res, result.token);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });
  router.get("/auth/me", async (req, res) => {
    try {
      const session = verifySessionFromReq(req);
      if (!session) {
        res.json({ authenticated: false, role: null, user: null });
        return;
      }
      if (session.role === "admin") {
        const admin = await resolveAdminContextFromSession(session);
        if (!admin) {
          clearSessionCookie(res);
          res.json({ authenticated: false, role: null, user: null });
          return;
        }
        res.json({ authenticated: true, role: "admin", user: admin });
        return;
      }
      const student = await resolveStudentContextFromSession(session);
      if (!student) {
        clearSessionCookie(res);
        res.json({ authenticated: false, role: null, user: null });
        return;
      }
      res.json({ authenticated: true, role: "student", user: student.profile });
    } catch (err) {
      handleRouteError(res, err);
    }
  });
  const handleChangePassword = async (req, res) => {
    try {
      const session = verifySessionFromReq(req);
      if (!session) {
        res.status(401).json({ error: "Please sign in first." });
        return;
      }
      const { currentPassword, newPassword } = req.body || {};
      await updatePortalPasswordPg(session, currentPassword || "", newPassword || "");
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  };
  router.post("/auth/change-password", handleChangePassword);
  router.post("/auth/student/change-password", handleChangePassword);
  router.post("/auth/logout", (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });
  router.post("/admin/sync-defaults", async (req, res) => {
    try {
      const session = verifySessionFromReq(req);
      const admin = session ? await resolveAdminContextFromSession(session) : null;
      if (!admin) {
        res.status(401).json({ error: "Administrator sign-in required." });
        return;
      }
      res.json(await syncStarterDataToPostgres(true));
    } catch (err) {
      handleRouteError(res, err);
    }
  });
  router.all("*", upload.any(), async (req, res) => {
    try {
      const fullApiPath = `/api${req.path.replace(/\/+$/, "") || "/"}`;
      const method = req.method.toUpperCase();
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(req.query || {})) {
        if (Array.isArray(v)) {
          for (const item of v) params.append(k, String(item));
        } else if (v !== void 0) {
          params.set(k, String(v));
        }
      }
      const { body, formData } = buildFormDataFromExpress(req);
      if (fullApiPath.startsWith("/api/public/")) {
        const result = await handlePublicFirestoreRequest(fullApiPath, method, params, body);
        if (!result.handled) {
          res.status(404).json({ code: "API_NOT_FOUND", error: `Public endpoint not found: ${fullApiPath}` });
          return;
        }
        res.json(result.data ?? { ok: true });
        return;
      }
      if (fullApiPath.startsWith("/api/student/")) {
        const session = verifySessionFromReq(req);
        const studentCtx = session ? await resolveStudentContextFromSession(session) : null;
        if (!studentCtx) {
          res.status(401).json({ error: "Active student sign-in required." });
          return;
        }
        const result = await handleStudentFirestoreRequest(fullApiPath, method, params, body, formData, studentCtx);
        if (!result.handled) {
          res.status(404).json({ code: "API_NOT_FOUND", error: `Student endpoint not found: ${fullApiPath}` });
          return;
        }
        if (result.blob) {
          await sendBlob(res, result.blob);
          return;
        }
        res.json(result.data ?? { ok: true });
        return;
      }
      if (fullApiPath.startsWith("/api/admin/")) {
        const session = verifySessionFromReq(req);
        const adminCtx = session ? await resolveAdminContextFromSession(session) : null;
        if (!adminCtx) {
          res.status(401).json({ error: "Administrator sign-in required." });
          return;
        }
        const result = await handleAdminFirestoreRequest(fullApiPath, method, params, body, formData, adminCtx);
        if (!result.handled) {
          res.status(404).json({ code: "API_NOT_FOUND", error: `Admin endpoint not found: ${fullApiPath}` });
          return;
        }
        if (result.blob) {
          await sendBlob(res, result.blob);
          return;
        }
        res.json(result.data ?? { ok: true });
        return;
      }
      res.status(404).json({ code: "API_NOT_FOUND", error: `API endpoint not found: ${fullApiPath}` });
    } catch (err) {
      handleRouteError(res, err);
    }
  });
  return router;
}

// src/server/app.ts
dotenv.config({ path: ".env.local" });
dotenv.config();
var cachedApiApp = null;
function isJsonContentType(req) {
  const ct = req.headers["content-type"];
  return typeof ct === "string" && ct.toLowerCase().includes("application/json");
}
function getApiApp() {
  if (cachedApiApp) return cachedApiApp;
  const app = express2();
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    const rawUrl = req.url || "/";
    const qIdx = rawUrl.indexOf("?");
    const pathPart = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const queryStr = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : "";
    if (pathPart === "/api/index" || pathPart === "/api/index/" || pathPart === "/api/index.mjs" || pathPart === "/index") {
      const params = new URLSearchParams(queryStr);
      const rewrittenPath = params.get("__api_path") || "";
      params.delete("__api_path");
      const cleanSub = rewrittenPath.replace(/^\/+/, "");
      const remaining = params.toString();
      req.url = `/api/${cleanSub}${remaining ? `?${remaining}` : ""}`;
    } else if (queryStr.includes("__api_path=")) {
      const params = new URLSearchParams(queryStr);
      params.delete("__api_path");
      const remaining = params.toString();
      req.url = `${pathPart}${remaining ? `?${remaining}` : ""}`;
    }
    const mutableReq = req;
    if (req.body !== void 0 && req.body !== null && !mutableReq._body) {
      if (typeof req.body === "string") {
        if (isJsonContentType(req)) {
          try {
            req.body = req.body.trim() ? JSON.parse(req.body) : {};
          } catch {
            res.status(400).json({ code: "INVALID_JSON", error: "Invalid JSON request payload." });
            return;
          }
        }
        mutableReq._body = true;
      } else if (Buffer.isBuffer(req.body)) {
        if (isJsonContentType(req)) {
          try {
            const raw = req.body.toString("utf8").trim();
            req.body = raw ? JSON.parse(raw) : {};
          } catch {
            res.status(400).json({ code: "INVALID_JSON", error: "Invalid JSON request payload." });
            return;
          }
        }
        mutableReq._body = true;
      } else if (typeof req.body === "object") {
        mutableReq._body = true;
      }
    }
    next();
  });
  app.use(express2.json({ limit: "8mb" }));
  app.use(express2.urlencoded({ extended: true }));
  app.get("/api/health", async (_req, res) => {
    const health = await checkPostgresHealth();
    res.json({
      ok: health.connected,
      database: "postgresql",
      configured: health.configured,
      connected: health.connected,
      ...health.error ? { error: health.error } : {}
    });
  });
  app.use("/api", createPgApiRouter());
  app.use("/api", (_req, res) => {
    res.status(404).json({ code: "API_NOT_FOUND", error: "API endpoint not found." });
  });
  app.use((err, req, res, _next) => {
    const e = err;
    if (e?.type === "entity.parse.failed" || err instanceof SyntaxError && e?.status === 400) {
      res.status(400).json({ code: "INVALID_JSON", error: "Invalid JSON request payload." });
      return;
    }
    if (err instanceof DatabaseNotConfiguredError) {
      if (!res.headersSent) {
        res.status(503).json({
          code: err.code,
          error: err.message
        });
      }
      return;
    }
    const status = typeof e?.statusCode === "number" && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : typeof e?.status === "number" && e.status >= 400 && e.status < 600 ? e.status : 500;
    const code = typeof e?.code === "string" && e.code ? e.code : "INTERNAL_SERVER_ERROR";
    const message = err instanceof Error ? err.message : "Unexpected server error.";
    console.error(
      "[API_ERROR]",
      JSON.stringify({
        code,
        status,
        method: req.method,
        path: req.path,
        name: err instanceof Error ? err.name : "Error",
        message
      })
    );
    if (!res.headersSent) {
      res.status(status).json({
        code,
        error: status >= 500 ? "Internal server error. Check server logs for details." : message
      });
    }
  });
  cachedApiApp = app;
  return app;
}

// src/server/vercelHandler.ts
function handler(req, res) {
  try {
    const rawUrl = req.url || "/";
    if (!rawUrl.startsWith("/api/") && rawUrl !== "/api" && !rawUrl.startsWith("/api?")) {
      req.url = `/api${rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`}`;
    }
    const app = getApiApp();
    app(req, res);
  } catch (err) {
    const errObj = err;
    const code = typeof errObj?.code === "string" && errObj.code ? errObj.code : "SERVERLESS_INIT_FAILED";
    const message = err instanceof Error ? err.message : "Unexpected server initialization error.";
    console.error(
      "[SERVERLESS_HANDLER_ERROR]",
      JSON.stringify({
        code,
        name: err instanceof Error ? err.name : "Error",
        message,
        path: req.url || "/"
      })
    );
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          code,
          error: "Authentication/API service temporarily unavailable. Check server logs for error code."
        })
      );
    }
  }
}
export {
  handler as default
};
