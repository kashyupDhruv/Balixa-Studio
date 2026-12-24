import crypto from 'node:crypto';
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import type express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import type multer from 'multer';
import {
  escapeCsvCell,
  isAccountExpired,
  neutralizeSpreadsheetCell,
  sanitizeFilename,
  STUDENT_IMPORT_TEMPLATE_COLUMNS,
  suggestColumnMapping,
  validateAndNormalizeImportRows,
} from '../shared/rules';
import type {
  StudentImportFieldKey,
  StudentImportMode,
  StudentImportRowNormalized,
} from '../shared/types';
import { writeAuditLog } from './db';
import { safeJsonParse } from './learningRoutes';
import { computeStudentFeeLedger } from './feeRoutes';
import { hashPassword, resolvePrivateStoragePath } from './security';

const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
const MAX_IMPORT_ROWS = 5000;

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function normalizeCellValue(val: unknown): unknown {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined) return obj.result;
    if ('text' in obj && typeof obj.text === 'string') return obj.text;
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((r: { text?: string }) => r.text || '').join('');
    }
    return String(val);
  }
  return val;
}

async function parseUploadedSpreadsheet(
  buffer: Buffer,
  filename: string
): Promise<{ headers: string[]; rows: Array<{ rowNumber: number; cells: Record<string, unknown> }> }> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    const isZip =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      (buffer[2] === 0x03 || buffer[2] === 0x05);
    if (!isZip) {
      throw new Error('Uploaded file does not have a valid .xlsx workbook signature.');
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new Error('Uploaded workbook does not contain any worksheet.');
    }

    const headers: string[] = [];
    const headerRow = worksheet.getRow(1);
    const colCount = Math.min(headerRow.cellCount || worksheet.columnCount || 30, 50);
    for (let c = 1; c <= colCount; c++) {
      const h = String(normalizeCellValue(headerRow.getCell(c).value) ?? '').trim();
      if (h) {
        headers[c - 1] = h;
      } else {
        headers[c - 1] = `Column_${c}`;
      }
    }
    // Trim trailing empty placeholder headers
    while (headers.length > 0 && headers[headers.length - 1].startsWith('Column_')) {
      const lastCell = String(normalizeCellValue(headerRow.getCell(headers.length).value) ?? '').trim();
      if (!lastCell) headers.pop();
      else break;
    }

    if (headers.length === 0) {
      throw new Error('No header columns detected on row 1.');
    }

    const rows: Array<{ rowNumber: number; cells: Record<string, unknown> }> = [];
    const lastRow = Math.min(worksheet.rowCount, MAX_IMPORT_ROWS + 1);
    for (let r = 2; r <= lastRow; r++) {
      const row = worksheet.getRow(r);
      const cells: Record<string, unknown> = {};
      let hasAnyValue = false;
      for (let c = 1; c <= headers.length; c++) {
        const val = normalizeCellValue(row.getCell(c).value);
        if (val !== '' && val !== null && val !== undefined) {
          hasAnyValue = true;
        }
        cells[headers[c - 1]] = val;
      }
      if (hasAnyValue) {
        rows.push({ rowNumber: r, cells });
      }
    }
    return { headers, rows };
  }

  if (lower.endsWith('.csv')) {
    if (buffer.includes(0x00)) {
      throw new Error('Invalid binary content detected in CSV upload.');
    }
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) {
      throw new Error('Uploaded CSV file is empty.');
    }
    const headers = parseCsvLine(lines[0]).map((h, idx) => h.trim() || `Column_${idx + 1}`);
    const rows: Array<{ rowNumber: number; cells: Record<string, unknown> }> = [];
    const maxIdx = Math.min(lines.length, MAX_IMPORT_ROWS + 1);
    for (let i = 1; i < maxIdx; i++) {
      const vals = parseCsvLine(lines[i]);
      const cells: Record<string, unknown> = {};
      let hasAny = false;
      headers.forEach((h, idx) => {
        const v = vals[idx] ?? '';
        if (v.trim() !== '') hasAny = true;
        cells[h] = v;
      });
      if (hasAny) {
        rows.push({ rowNumber: i + 1, cells });
      }
    }
    return { headers, rows };
  }

  throw new Error('Only .xlsx and .csv files are supported.');
}

function generateSecureStudentPassword(): string {
  return `Bx!${crypto.randomBytes(6).toString('base64url')}9A`;
}

export function registerStudentImportAndLifecycleRoutes(
  router: express.Router,
  db: Database.Database,
  upload: multer.Multer,
  requireAdmin: RequestHandler
): void {
  // 1. Download Excel / CSV Import Template
  router.get('/admin/students/import/template', requireAdmin, async (req: Request, res: Response) => {
    const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
    const headers = STUDENT_IMPORT_TEMPLATE_COLUMNS.map((c) => c.header);
    const sampleRow = [
      'Kavya Sharma',
      'BF-2026-101',
      'kavya.sharma@example.edu',
      '+91 98100 55101',
      'Bright@2026',
      'Full Stack Development, Cyber Security',
      'active',
      new Date().toISOString().slice(0, 10),
      new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10),
      'Sector 18, Gurugram, India',
      new Date().toISOString().slice(0, 10),
      '28000',
      '2000',
      'Evening batch student',
    ];

    res.setHeader('Cache-Control', 'no-store');
    if (format === 'csv') {
      const csv = `${headers.map(escapeCsvCell).join(',')}\n${sampleRow.map(escapeCsvCell).join(',')}\n`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="brightfuture_student_import_template.csv"');
      res.send(csv);
      return;
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Bright Future Computer Training Centre';
    const ws = workbook.addWorksheet('Students Import');
    ws.addRow(headers);
    ws.addRow(sampleRow);
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col, i) => {
      col.width = Math.max(18, (headers[i]?.length || 14) + 6);
    });

    const instructions = workbook.addWorksheet('Instructions');
    instructions.addRow(['Field', 'Required', 'Accepted Format & Notes']);
    instructions.getRow(1).font = { bold: true };
    const activeCourses = db
      .prepare("SELECT title FROM courses WHERE status = 'active' ORDER BY sort_order ASC")
      .all() as Array<{ title: string }>;
    instructions.addRow(['Student Name', 'Yes', 'Minimum 2 characters']);
    instructions.addRow(['Student ID', 'Optional', 'Unique code (e.g., BF-2026-101). Blank auto-generates an ID.']);
    instructions.addRow(['Email', 'Optional', 'Valid email address, must be unique across students']);
    instructions.addRow(['Mobile Number', 'Optional', '7-15 digits, optional +country code']);
    instructions.addRow(['Password', 'Optional', 'Min 8 characters; leave blank to auto-generate securely']);
    instructions.addRow([
      'Assigned Courses',
      'Optional',
      `Comma-separated titles or slugs. Active: ${activeCourses.map((c) => c.title).join(', ')}`,
    ]);
    instructions.addRow(['Account Status', 'Optional', 'active, inactive, or archived (defaults to active)']);
    instructions.addRow(['Dates', 'Optional', 'YYYY-MM-DD (e.g., 2026-12-31)']);
    instructions.addRow(['Total Course Fee / Discount', 'Optional', 'Whole INR numbers (e.g., 28000 / 2000)']);
    instructions.columns.forEach((col) => {
      col.width = 36;
    });

    const buf = await workbook.xlsx.writeBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="brightfuture_student_import_template.xlsx"');
    res.send(Buffer.from(buf));
  });

  // 2. Export Filtered Student Data (XLSX or CSV with formula injection neutralization)
  router.get('/admin/students/export', requireAdmin, async (req: Request, res: Response) => {
    const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
    const statusFilter = String(req.query.status || 'all').toLowerCase();
    const search = String(req.query.q || '').trim().toLowerCase();
    const courseIdFilter = req.query.courseId ? Number(req.query.courseId) : null;

    const rows = db
      .prepare(
        `SELECT id, student_id, full_name, email, phone, status, valid_from, valid_until,
                address, enrollment_date, notes, archived_at, created_at
         FROM students ORDER BY id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const courseRows = db.prepare('SELECT id, title FROM courses').all() as Array<{ id: number; title: string }>;
    const courseTitleMap = new Map(courseRows.map((c) => [c.id, c.title]));

    const filtered = rows
      .map((s) => {
        const assigned = (
          db.prepare('SELECT course_id FROM enrollments WHERE student_id = ?').all(s.id) as Array<{ course_id: number }>
        ).map((e) => e.course_id);
        const validity = isAccountExpired(String(s.valid_from), String(s.valid_until));
        const isArchived = Boolean(s.archived_at);
        return { s, assigned, validity, isArchived };
      })
      .filter(({ s, assigned, validity, isArchived }) => {
        if (statusFilter === 'active' && (s.status !== 'active' || validity.expired || isArchived)) return false;
        if (statusFilter === 'expired' && !validity.expired) return false;
        if (statusFilter === 'inactive' && (s.status !== 'inactive' || isArchived)) return false;
        if (statusFilter === 'archived' && !isArchived) return false;
        if (courseIdFilter && !assigned.includes(courseIdFilter)) return false;
        if (search) {
          const hay = `${s.student_id} ${s.full_name} ${s.email || ''} ${s.phone || ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

    const headers = [
      'Student ID',
      'Student Name',
      'Email',
      'Mobile Number',
      'Account Status',
      'Assigned Courses',
      'Account Start Date',
      'Account Expiry Date',
      'Enrollment Date',
      'Address',
      'Notes',
    ];

    const dataRows = filtered.map(({ s, assigned, isArchived }) => [
      neutralizeSpreadsheetCell(s.student_id),
      neutralizeSpreadsheetCell(s.full_name),
      neutralizeSpreadsheetCell(s.email || ''),
      neutralizeSpreadsheetCell(s.phone || ''),
      neutralizeSpreadsheetCell(isArchived ? 'archived' : s.status),
      neutralizeSpreadsheetCell(assigned.map((cid) => courseTitleMap.get(cid) || String(cid)).join(', ')),
      neutralizeSpreadsheetCell(String(s.valid_from || '').slice(0, 10)),
      neutralizeSpreadsheetCell(String(s.valid_until || '').slice(0, 10)),
      neutralizeSpreadsheetCell(String(s.enrollment_date || '').slice(0, 10)),
      neutralizeSpreadsheetCell(s.address || ''),
      neutralizeSpreadsheetCell(s.notes || ''),
    ]);

    res.setHeader('Cache-Control', 'no-store');
    writeAuditLog(db, 'admin', req.adminRow!.email, 'STUDENTS_EXPORTED', 'student', 'bulk', {
      format,
      count: dataRows.length,
    });

    if (format === 'csv') {
      const csv = [headers.map(escapeCsvCell).join(','), ...dataRows.map((r) => r.map(escapeCsvCell).join(','))].join(
        '\n'
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="brightfuture_students_export.csv"');
      res.send(csv);
      return;
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bright Future Computer Training Centre';
    const ws = wb.addWorksheet('Students');
    ws.addRow(headers);
    ws.getRow(1).font = { bold: true };
    dataRows.forEach((r) => ws.addRow(r));
    ws.columns.forEach((col, i) => {
      col.width = Math.max(16, (headers[i]?.length || 12) + 8);
    });

    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="brightfuture_students_export.xlsx"');
    res.send(Buffer.from(buf));
  });

  // 3. Upload Spreadsheet & Dry-Run Validation Preview (Supports Column Remapping)
  router.post(
    '/admin/students/import/preview',
    requireAdmin,
    upload.single('file'),
    async (req: Request, res: Response) => {
      try {
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'Please upload an .xlsx or .csv file.' });
          return;
        }
        if (file.size <= 0 || file.size > MAX_IMPORT_BYTES) {
          res.status(400).json({ error: 'Spreadsheet size must be between 1 byte and 15 MB.' });
          return;
        }
        const safeName = sanitizeFilename(file.originalname || 'import.xlsx');
        const lowerName = safeName.toLowerCase();
        if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.csv')) {
          res.status(400).json({ error: 'Only .xlsx and .csv files are permitted.' });
          return;
        }

        const parsed = await parseUploadedSpreadsheet(file.buffer, safeName);
        if (parsed.rows.length === 0) {
          res.status(400).json({ error: 'No student data rows found below the header row.' });
          return;
        }

        const suggestedMapping = suggestColumnMapping(parsed.headers);
        let customMapping: Record<string, StudentImportFieldKey | ''> = suggestedMapping;
        if (req.body?.columnMapping) {
          const parsedMap =
            typeof req.body.columnMapping === 'string'
              ? safeJsonParse<Record<string, StudentImportFieldKey | ''>>(req.body.columnMapping, suggestedMapping)
              : (req.body.columnMapping as Record<string, StudentImportFieldKey | ''>);
          customMapping = { ...suggestedMapping, ...parsedMap };
        }

        const courses = db
          .prepare('SELECT id, slug, title FROM courses ORDER BY sort_order ASC')
          .all() as Array<{ id: number; slug: string; title: string }>;
        const existingStudents = db
          .prepare('SELECT id, student_id, email FROM students')
          .all() as Array<{ id: number; student_id: string; email: string | null }>;

        const rows = validateAndNormalizeImportRows({
          rawRows: parsed.rows,
          columnMapping: customMapping,
          courses,
          existingStudents,
        });

        res.json({
          fileName: safeName,
          totalRows: rows.length,
          validNewCount: rows.filter((r) => r.rowStatus === 'valid_new').length,
          validUpdateCount: rows.filter((r) => r.rowStatus === 'valid_update').length,
          duplicateCount: rows.filter((r) => r.rowStatus === 'duplicate').length,
          invalidCount: rows.filter((r) => r.rowStatus === 'invalid').length,
          detectedHeaders: parsed.headers,
          suggestedMapping: customMapping,
          rows,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse spreadsheet.' });
      }
    }
  );

  // 4. Re-validate raw preview rows under updated column mapping (without re-uploading file)
  router.post('/admin/students/import/remap', requireAdmin, (req: Request, res: Response) => {
    const { fileName, headers, rawRows, columnMapping } = req.body ?? {};
    if (!Array.isArray(headers) || !Array.isArray(rawRows) || !columnMapping) {
      res.status(400).json({ error: 'Headers, rawRows, and columnMapping are required.' });
      return;
    }

    const courses = db
      .prepare('SELECT id, slug, title FROM courses ORDER BY sort_order ASC')
      .all() as Array<{ id: number; slug: string; title: string }>;
    const existingStudents = db
      .prepare('SELECT id, student_id, email FROM students')
      .all() as Array<{ id: number; student_id: string; email: string | null }>;

    const rows = validateAndNormalizeImportRows({
      rawRows: rawRows.slice(0, MAX_IMPORT_ROWS),
      columnMapping,
      courses,
      existingStudents,
    });

    res.json({
      fileName: sanitizeFilename(String(fileName || 'import.xlsx')),
      totalRows: rows.length,
      validNewCount: rows.filter((r) => r.rowStatus === 'valid_new').length,
      validUpdateCount: rows.filter((r) => r.rowStatus === 'valid_update').length,
      duplicateCount: rows.filter((r) => r.rowStatus === 'duplicate').length,
      invalidCount: rows.filter((r) => r.rowStatus === 'invalid').length,
      detectedHeaders: headers,
      suggestedMapping: columnMapping,
      rows,
    });
  });

  // 5. Execute Validated Bulk Student Import inside Atomic Transaction
  router.post('/admin/students/import/execute', requireAdmin, (req: Request, res: Response) => {
    const { fileName, mode, rows } = req.body ?? {};
    const importMode: StudentImportMode =
      mode === 'add_only' ||
      mode === 'update_existing' ||
      mode === 'skip_duplicates' ||
      mode === 'valid_only'
        ? mode
        : 'valid_only';

    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'No student rows provided for import.' });
      return;
    }
    if (rows.length > MAX_IMPORT_ROWS) {
      res.status(400).json({ error: `Import batch exceeds maximum ${MAX_IMPORT_ROWS} rows.` });
      return;
    }

    const safeFileName = sanitizeFilename(String(fileName || 'import.xlsx'));
    const adminEmail = req.adminRow!.email;
    const now = new Date().toISOString();

    // Server-side re-validation directly from live DB state
    const courses = db
      .prepare('SELECT id, slug, title FROM courses')
      .all() as Array<{ id: number; slug: string; title: string }>;
    const validCourseIds = new Set(courses.map((c) => c.id));
    const existingStudents = db
      .prepare('SELECT id, student_id, email FROM students')
      .all() as Array<{ id: number; student_id: string; email: string | null }>;

    const existingByCode = new Map(existingStudents.map((s) => [s.student_id.toUpperCase(), s]));
    const existingByEmail = new Map(
      existingStudents.filter((s) => s.email).map((s) => [String(s.email).toLowerCase(), s])
    );

    const normalizedList = rows as Array<{
      rowNumber: number;
      rowStatus?: string;
      normalized?: StudentImportRowNormalized | null;
      errors?: string[];
    }>;

    // In strict 'add_only' or 'update_existing' modes, block if there are invalid rows unless user explicitly chose 'valid_only' or 'skip_duplicates'
    const invalidCount = normalizedList.filter(
      (r) => !r.normalized || r.rowStatus === 'invalid' || (r.errors && r.errors.length > 0 && r.rowStatus !== 'valid_update')
    ).length;

    if ((importMode === 'add_only' || importMode === 'update_existing') && invalidCount > 0) {
      db.prepare(
        `INSERT INTO student_import_batches (
          file_name, import_mode, total_rows, imported_count, updated_count, skipped_count, failed_count,
          status, error_summary, imported_by, created_at
        ) VALUES (?, ?, ?, 0, 0, 0, ?, 'failed', ?, ?, ?)`
      ).run(
        safeFileName,
        importMode,
        normalizedList.length,
        invalidCount,
        `Blocked commit because ${invalidCount} row(s) had validation or duplicate errors.`,
        adminEmail,
        now
      );
      res.status(400).json({
        error: `Import cancelled: ${invalidCount} row(s) contain validation or duplicate errors. Fix the file or select "Import valid records only" / "Skip duplicates".`,
      });
      return;
    }

    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const generatedCredentials: Array<{ studentId: string; fullName: string; temporaryPassword: string }> = [];

    try {
      const tx = db.transaction(() => {
        for (const item of normalizedList) {
          const n = item.normalized;
          if (!n || item.rowStatus === 'invalid' || item.rowStatus === 'duplicate') {
            if (item.rowStatus === 'duplicate') skippedCount++;
            else failedCount++;
            continue;
          }

          const cleanCode = n.studentId ? n.studentId.trim().toUpperCase() : '';
          const existing = cleanCode ? existingByCode.get(cleanCode) : undefined;

          if (existing) {
            if (importMode === 'add_only' || importMode === 'skip_duplicates') {
              skippedCount++;
              continue;
            }

            // Update existing student safely
            if (n.email) {
              const emailOwner = existingByEmail.get(n.email.toLowerCase());
              if (emailOwner && emailOwner.id !== existing.id) {
                failedCount++;
                continue;
              }
            }

            db.prepare(
              `UPDATE students
               SET full_name = ?,
                   email = COALESCE(?, email),
                   phone = COALESCE(?, phone),
                   status = ?,
                   archived_at = CASE WHEN ? = 1 THEN COALESCE(archived_at, ?) ELSE NULL END,
                   archived_by = CASE WHEN ? = 1 THEN COALESCE(archived_by, ?) ELSE NULL END,
                   valid_from = ?,
                   valid_until = ?,
                   address = COALESCE(?, address),
                   enrollment_date = COALESCE(?, enrollment_date),
                   notes = COALESCE(?, notes),
                   updated_at = ?
               WHERE id = ?`
            ).run(
              n.fullName.slice(0, 120),
              n.email,
              n.phone,
              n.status,
              n.archived ? 1 : 0,
              now,
              n.archived ? 1 : 0,
              adminEmail,
              n.validFrom,
              n.validUntil,
              n.address,
              n.enrollmentDate,
              n.notes,
              now,
              existing.id
            );

            // Sync course enrollments additively when courses specified
            if (n.assignedCourseIds.length > 0) {
              const insEnroll = db.prepare(
                'INSERT OR IGNORE INTO enrollments (student_id, course_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)'
              );
              for (const cid of n.assignedCourseIds) {
                if (validCourseIds.has(cid)) {
                  insEnroll.run(existing.id, cid, adminEmail, now);
                }
              }
            }
            updatedCount++;
            continue;
          }

          // New Student Insert
          if (n.email && existingByEmail.has(n.email.toLowerCase())) {
            skippedCount++;
            continue;
          }

          let finalCode = cleanCode;
          if (!finalCode) {
            const year = new Date().getFullYear();
            let seq = (db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number }).cnt + 1;
            finalCode = `BF-${year}-${String(seq).padStart(4, '0')}`;
            while (existingByCode.has(finalCode)) {
              seq += 1;
              finalCode = `BF-${year}-${String(seq).padStart(4, '0')}`;
            }
          }

          const admYear = new Date().getFullYear();
          let admSeq = (db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number }).cnt + 1;
          let admissionNumber = `ADM-${admYear}-${String(admSeq).padStart(4, '0')}`;
          while (db.prepare('SELECT id FROM students WHERE upper(admission_number) = ?').get(admissionNumber)) {
            admSeq += 1;
            admissionNumber = `ADM-${admYear}-${String(admSeq).padStart(4, '0')}`;
          }

          const rawPassword = n.password || generateSecureStudentPassword();
          const passHash = hashPassword(rawPassword);

          const ins = db
            .prepare(
              `INSERT INTO students (
                student_id, admission_number, full_name, email, phone, avatar_url, password_hash, must_change_password,
                status, valid_from, valid_until, address, enrollment_date, notes, archived_at, archived_by,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              finalCode,
              admissionNumber,
              n.fullName.slice(0, 120),
              n.email,
              n.phone,
              passHash,
              n.status,
              n.validFrom,
              n.validUntil,
              n.address,
              n.enrollmentDate || n.validFrom,
              n.notes,
              n.archived ? now : null,
              n.archived ? adminEmail : null,
              now,
              now
            );
          const newId = Number(ins.lastInsertRowid);
          existingByCode.set(finalCode, { id: newId, student_id: finalCode, email: n.email });
          if (n.email) {
            existingByEmail.set(n.email.toLowerCase(), { id: newId, student_id: finalCode, email: n.email });
          }

          const insEnroll = db.prepare(
            'INSERT OR IGNORE INTO enrollments (student_id, course_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)'
          );
          for (const cid of n.assignedCourseIds) {
            if (validCourseIds.has(cid)) {
              insEnroll.run(newId, cid, adminEmail, now);
            }
          }

          // Optional initial fee ledger plan if Total Course Fee is provided
          if (n.totalFeeInr !== null && n.totalFeeInr > 0) {
            const feeAcc = db
              .prepare(
                `INSERT INTO fee_accounts (student_id, base_fee_paise, registration_fee_paise, due_date, notes, updated_by, created_at, updated_at)
                 VALUES (?, ?, 0, ?, ?, ?, ?, ?)`
              )
              .run(newId, Math.round(n.totalFeeInr * 100), n.validUntil, 'Imported via bulk student upload', adminEmail, now, now);
            if (n.discountInr !== null && n.discountInr > 0) {
              db.prepare(
                `INSERT INTO fee_adjustments (fee_account_id, student_id, adjustment_type, amount_paise, description, created_by, created_at)
                 VALUES (?, ?, 'discount', ?, 'Bulk import discount', ?, ?)`
              ).run(Number(feeAcc.lastInsertRowid), newId, Math.round(n.discountInr * 100), adminEmail, now);
            }
          }

          if (!n.password) {
            generatedCredentials.push({
              studentId: finalCode,
              fullName: n.fullName,
              temporaryPassword: rawPassword,
            });
          }
          importedCount++;
        }

        db.prepare(
          `INSERT INTO student_import_batches (
            file_name, import_mode, total_rows, imported_count, updated_count, skipped_count, failed_count,
            status, error_summary, imported_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', NULL, ?, ?)`
        ).run(
          safeFileName,
          importMode,
          normalizedList.length,
          importedCount,
          updatedCount,
          skippedCount,
          failedCount,
          adminEmail,
          now
        );

        writeAuditLog(db, 'admin', adminEmail, 'STUDENTS_BULK_IMPORTED', 'student', 'bulk', {
          fileName: safeFileName,
          mode: importMode,
          totalRows: normalizedList.length,
          importedCount,
          updatedCount,
          skippedCount,
          failedCount,
        });
      });

      tx();

      res.json({
        ok: true,
        importedCount,
        updatedCount,
        skippedCount,
        failedCount,
        generatedCredentials: generatedCredentials.slice(0, 200),
      });
    } catch (err) {
      db.prepare(
        `INSERT INTO student_import_batches (
          file_name, import_mode, total_rows, imported_count, updated_count, skipped_count, failed_count,
          status, error_summary, imported_by, created_at
        ) VALUES (?, ?, ?, 0, 0, 0, ?, 'failed', ?, ?, ?)`
      ).run(
        safeFileName,
        importMode,
        normalizedList.length,
        normalizedList.length,
        err instanceof Error ? err.message : 'Transaction failed',
        adminEmail,
        now
      );
      res.status(500).json({ error: 'Bulk import transaction failed; no records were modified.' });
    }
  });

  // 6. Import History Log
  router.get('/admin/students/import/history', requireAdmin, (_req: Request, res: Response) => {
    const history = db
      .prepare('SELECT * FROM student_import_batches ORDER BY id DESC LIMIT 50')
      .all();
    res.json({ history });
  });

  // 7. Full Individual Student Profile (Academic progress, assessments, projects, fees)
  router.get('/admin/students/:id/profile', requireAdmin, (req: Request, res: Response) => {
    const studentId = Number(req.params.id);
    const student = db
      .prepare(
        `SELECT id, student_id, full_name, email, phone, avatar_url, must_change_password, status,
                valid_from, valid_until, address, enrollment_date, notes, archived_at, archived_by,
                last_login_at, created_at, updated_at
         FROM students WHERE id = ?`
      )
      .get(studentId) as Record<string, unknown> | undefined;

    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const courses = db
      .prepare(
        `SELECT c.id, c.title, c.slug, e.assigned_at, e.assigned_by,
                (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id AND l.is_published = 1) as total_lessons,
                (SELECT COUNT(*) FROM lesson_progress lp WHERE lp.student_id = ? AND lp.course_id = c.id AND lp.completed = 1) as completed_lessons
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id
         WHERE e.student_id = ?
         ORDER BY c.sort_order ASC`
      )
      .all(studentId, studentId);

    const assessments = db
      .prepare(
        `SELECT aa.id, aa.assessment_id, a.title as assessment_title, c.title as course_title,
                aa.mode, aa.objective_score, aa.final_score, aa.subjective_status, aa.created_at
         FROM assessment_attempts aa
         JOIN assessments a ON a.id = aa.assessment_id
         JOIN courses c ON c.id = aa.course_id
         WHERE aa.student_id = ?
         ORDER BY aa.id DESC LIMIT 20`
      )
      .all(studentId);

    const projects = db
      .prepare(
        `SELECT sp.id, sp.title, c.title as course_title, sp.category, sp.status, sp.is_public, sp.submitted_at, sp.updated_at
         FROM student_projects sp
         JOIN courses c ON c.id = sp.course_id
         WHERE sp.student_id = ?
         ORDER BY sp.id DESC LIMIT 20`
      )
      .all(studentId);

    const feeSummary = computeStudentFeeLedger(db, studentId).summary;
    const feePayments = (
      db
        .prepare(
          `SELECT id, amount_paise, payment_method, entry_source, reference_no, paid_at, status, receipt_number, created_at
           FROM fee_payments WHERE student_id = ? ORDER BY id DESC LIMIT 20`
        )
        .all(studentId) as Array<Record<string, unknown>>
    ).map((p) => ({
      ...p,
      amount_inr: Math.round(Number(p.amount_paise || 0)) / 100,
    }));

    res.json({
      student,
      courses,
      assessments,
      projects,
      feeSummary,
      feePayments,
    });
  });

  // 8. Archive & Restore (Individual + Bulk)
  router.post('/admin/students/:id/archive', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, student_id, full_name FROM students WHERE id = ?').get(id) as
      | { id: number; student_id: string; full_name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const now = new Date().toISOString();
    const adminEmail = req.adminRow!.email;
    db.prepare(
      "UPDATE students SET status = 'inactive', archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?"
    ).run(now, adminEmail, now, id);
    writeAuditLog(db, 'admin', adminEmail, 'STUDENT_ARCHIVED', 'student', String(id), {
      studentId: existing.student_id,
      fullName: existing.full_name,
    });
    res.json({ ok: true });
  });

  router.post('/admin/students/:id/restore', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, student_id, full_name FROM students WHERE id = ?').get(id) as
      | { id: number; student_id: string; full_name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const now = new Date().toISOString();
    const adminEmail = req.adminRow!.email;
    db.prepare(
      "UPDATE students SET status = 'active', archived_at = NULL, archived_by = NULL, updated_at = ? WHERE id = ?"
    ).run(now, id);
    writeAuditLog(db, 'admin', adminEmail, 'STUDENT_RESTORED', 'student', String(id), {
      studentId: existing.student_id,
      fullName: existing.full_name,
    });
    res.json({ ok: true });
  });

  router.post('/admin/students/bulk-archive', requireAdmin, (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.studentIds)
      ? Array.from(new Set(req.body.studentIds.map(Number).filter(Number.isInteger)))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Select at least one student to archive.' });
      return;
    }
    const now = new Date().toISOString();
    const adminEmail = req.adminRow!.email;
    let count = 0;

    const tx = db.transaction(() => {
      const stmt = db.prepare(
        "UPDATE students SET status = 'inactive', archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?"
      );
      for (const id of ids) {
        const info = stmt.run(now, adminEmail, now, id);
        count += info.changes;
      }
      writeAuditLog(db, 'admin', adminEmail, 'STUDENTS_BULK_ARCHIVED', 'student', 'bulk', {
        studentIds: ids,
        count,
      });
    });
    tx();
    res.json({ ok: true, archivedCount: count });
  });

  router.post('/admin/students/bulk-restore', requireAdmin, (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.studentIds)
      ? Array.from(new Set(req.body.studentIds.map(Number).filter(Number.isInteger)))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Select at least one student to restore.' });
      return;
    }
    const now = new Date().toISOString();
    const adminEmail = req.adminRow!.email;
    let count = 0;

    const tx = db.transaction(() => {
      const stmt = db.prepare(
        "UPDATE students SET status = 'active', archived_at = NULL, archived_by = NULL, updated_at = ? WHERE id = ?"
      );
      for (const id of ids) {
        const info = stmt.run(now, id);
        count += info.changes;
      }
      writeAuditLog(db, 'admin', adminEmail, 'STUDENTS_BULK_RESTORED', 'student', 'bulk', {
        studentIds: ids,
        count,
      });
    });
    tx();
    res.json({ ok: true, restoredCount: count });
  });

  // Helper for safe permanent deletion with financial & audit retention
  const permanentlyDeleteStudentTx = (
    studentPk: number,
    adminEmail: string,
    now: string
  ): { studentCode: string; retainedCount: number; filesToDelete: Array<{ bucket: 'payments' | 'projects' | 'notes'; path: string }> } | null => {
    const stu = db.prepare('SELECT id, student_id, full_name FROM students WHERE id = ?').get(studentPk) as
      | { id: number; student_id: string; full_name: string }
      | undefined;
    if (!stu) return null;

    let retainedCount = 0;
    const filesToDelete: Array<{ bucket: 'payments' | 'projects' | 'notes'; path: string }> = [];

    const insRetained = db.prepare(
      `INSERT INTO retained_financial_records (
        original_student_pk, student_code, record_kind, receipt_or_ref, amount_inr, status, paid_at,
        summary_json, retained_reason, deleted_by, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    // 1. Retain fee_accounts summary
    const feeAcc = db.prepare('SELECT * FROM fee_accounts WHERE student_id = ?').get(studentPk) as
      | Record<string, unknown>
      | undefined;
    if (feeAcc) {
      insRetained.run(
        studentPk,
        stu.student_id,
        'fee_account_summary',
        null,
        Math.round(Number(feeAcc.base_fee_paise || 0) + Number(feeAcc.registration_fee_paise || 0)) / 100,
        'retained',
        null,
        JSON.stringify({
          base_fee_paise: feeAcc.base_fee_paise,
          registration_fee_paise: feeAcc.registration_fee_paise,
          due_date: feeAcc.due_date,
        }),
        'Retained financial ledger account summary after permanent student deletion.',
        adminEmail,
        now
      );
      retainedCount++;
    }

    // 2. Retain fee_payments
    const feePayments = db.prepare('SELECT * FROM fee_payments WHERE student_id = ?').all(studentPk) as Array<
      Record<string, unknown>
    >;
    for (const fp of feePayments) {
      insRetained.run(
        studentPk,
        stu.student_id,
        'fee_payment',
        fp.receipt_number ? String(fp.receipt_number) : fp.reference_no ? String(fp.reference_no) : null,
        Math.round(Number(fp.amount_paise || 0)) / 100,
        String(fp.status || 'approved'),
        fp.paid_at ? String(fp.paid_at) : null,
        JSON.stringify({
          payment_method: fp.payment_method,
          reference_no: fp.reference_no,
          receipt_number: fp.receipt_number,
          verified_by: fp.verified_by,
          verified_at: fp.verified_at,
        }),
        'Mandatory financial payment/receipt retention on student deletion.',
        adminEmail,
        now
      );
      if (fp.screenshot_storage_path) {
        filesToDelete.push({ bucket: 'payments', path: String(fp.screenshot_storage_path) });
      }
      retainedCount++;
    }

    // 3. Retain note payments
    const notePayments = db.prepare('SELECT * FROM payments WHERE student_id = ?').all(studentPk) as Array<
      Record<string, unknown>
    >;
    for (const np of notePayments) {
      insRetained.run(
        studentPk,
        stu.student_id,
        'note_payment',
        String(np.utr || ''),
        Number(np.amount_inr || 0),
        String(np.status || 'approved'),
        np.paid_at ? String(np.paid_at) : null,
        JSON.stringify({
          course_id: np.course_id,
          note_id: np.note_id,
          purchase_type: np.purchase_type,
          utr: np.utr,
          reviewed_by: np.reviewed_by,
        }),
        'Mandatory note purchase UTR audit retention on student deletion.',
        adminEmail,
        now
      );
      if (np.screenshot_storage_path) {
        filesToDelete.push({ bucket: 'payments', path: String(np.screenshot_storage_path) });
      }
      retainedCount++;
    }

    // 4. Collect student project files so disk storage leaves zero orphans
    const projFiles = db
      .prepare(
        `SELECT pf.storage_path FROM project_files pf
         JOIN student_projects sp ON sp.id = pf.project_id
         WHERE sp.student_id = ?`
      )
      .all(studentPk) as Array<{ storage_path: string }>;
    for (const pf of projFiles) {
      if (pf.storage_path) filesToDelete.push({ bucket: 'projects', path: pf.storage_path });
    }

    // Delete dependent student records cleanly
    db.prepare('DELETE FROM announcements WHERE target_student_ids_json LIKE ?').run(`%${studentPk}%`);
    db.prepare("DELETE FROM notifications WHERE recipient_type = 'student' AND recipient_id = ?").run(studentPk);
    db.prepare('DELETE FROM students WHERE id = ?').run(studentPk);

    writeAuditLog(db, 'admin', adminEmail, 'STUDENT_PERMANENTLY_DELETED', 'student', String(studentPk), {
      studentId: stu.student_id,
      retainedFinancialRecords: retainedCount,
    });

    return { studentCode: stu.student_id, retainedCount, filesToDelete };
  };

  // 9. Individual Permanent Delete (Super Admin Only + Typed Student ID Confirmation)
  router.delete('/admin/students/:id', requireAdmin, (req: Request, res: Response) => {
    if (req.adminRow!.role !== 'super_admin') {
      res.status(403).json({
        error: 'Permanent deletion requires Super Admin permission. You may archive the student instead.',
      });
      return;
    }

    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, student_id FROM students WHERE id = ?').get(id) as
      | { id: number; student_id: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const confirmId = String(req.body?.confirmStudentId || req.query.confirmStudentId || '').trim().toUpperCase();
    if (confirmId !== existing.student_id.toUpperCase()) {
      res.status(400).json({
        error: `Confirmation mismatch. Enter "${existing.student_id}" to permanently delete this student.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const adminEmail = req.adminRow!.email;
    const result = db.transaction(() => permanentlyDeleteStudentTx(id, adminEmail, now))();
    if (!result) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    // Safely unlink private files after commit
    for (const f of result.filesToDelete) {
      try {
        const full = resolvePrivateStoragePath(f.bucket, f.path);
        if (fs.existsSync(full)) fs.unlinkSync(full);
      } catch {
        // non-fatal cleanup
      }
    }

    res.json({
      ok: true,
      deletedStudentId: result.studentCode,
      retainedFinancialRecords: result.retainedCount,
    });
  });

  // 10. Bulk Permanent Delete (Super Admin Only)
  router.post('/admin/students/bulk-delete', requireAdmin, (req: Request, res: Response) => {
    if (req.adminRow!.role !== 'super_admin') {
      res.status(403).json({
        error: 'Bulk permanent deletion requires Super Admin permission. Use Bulk Archive instead.',
      });
      return;
    }

    const ids: number[] = Array.isArray(req.body?.studentIds)
      ? Array.from(new Set((req.body.studentIds as unknown[]).map(Number).filter(Number.isInteger)))
      : [];
    const confirmPhrase = String(req.body?.confirmPhrase || '').trim().toUpperCase();
    if (ids.length === 0) {
      res.status(400).json({ error: 'Select at least one student to permanently delete.' });
      return;
    }
    if (confirmPhrase !== 'PERMANENT DELETE') {
      res.status(400).json({ error: 'Type "PERMANENT DELETE" to confirm bulk permanent deletion.' });
      return;
    }

    const now = new Date().toISOString();
    const adminEmail = req.adminRow!.email;
    let deletedCount = 0;
    let totalRetained = 0;
    const filesToDelete: Array<{ bucket: 'payments' | 'projects' | 'notes'; path: string }> = [];

    db.transaction(() => {
      for (const id of ids) {
        const out = permanentlyDeleteStudentTx(id, adminEmail, now);
        if (out) {
          deletedCount++;
          totalRetained += out.retainedCount;
          filesToDelete.push(...out.filesToDelete);
        }
      }
    })();

    for (const f of filesToDelete) {
      try {
        const full = resolvePrivateStoragePath(f.bucket, f.path);
        if (fs.existsSync(full)) fs.unlinkSync(full);
      } catch {
        // non-fatal cleanup
      }
    }

    res.json({ ok: true, deletedCount, retainedFinancialRecords: totalRetained });
  });

  // 11. View Retained Financial Audit Records (Super Admin)
  router.get('/admin/students/retained-financial-records', requireAdmin, (_req: Request, res: Response) => {
    const records = db
      .prepare('SELECT * FROM retained_financial_records ORDER BY id DESC LIMIT 100')
      .all();
    res.json({ records });
  });
}
