import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { Request, RequestHandler, Response, Router } from 'express';
import type multer from 'multer';
import QRCode from 'qrcode';
import {
  allocateInstallments,
  buildUpiPaymentUri,
  calculateFeeSummary,
  inrToPaise,
  normalizeUtr,
  paiseToInr,
  sanitizeFilename,
  validateUploadSignature,
} from '../shared/rules';
import type {
  FeeAdjustmentItem,
  FeeAdjustmentType,
  FeeInstallmentItem,
  FeeLedgerSummary,
  FeePaymentItem,
  FeePaymentMethod,
} from '../shared/types';
import { getSystemConfig, writeAuditLog } from './db';
import { streamFeeReceiptPdf } from './pdfGenerator';
import { resolvePrivateStoragePath } from './security';

type FeeAuthedRequest = Request;

function generateReceiptNumber(db: Database.Database, paymentId: number): string {
  const year = new Date().getUTCFullYear();
  const padded = String(paymentId).padStart(4, '0');
  const candidate = `BX-REC-${year}-${padded}`;
  const exists = db.prepare('SELECT id FROM fee_payments WHERE receipt_number = ?').get(candidate);
  if (!exists) return candidate;
  return `BX-REC-${year}-${padded}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

export function computeStudentFeeLedger(
  db: Database.Database,
  studentId: number
): {
  summary: FeeLedgerSummary;
  adjustments: FeeAdjustmentItem[];
  installments: FeeInstallmentItem[];
  payments: FeePaymentItem[];
  summaryPaise: {
    totalPayablePaise: number;
    verifiedPaidPaise: number;
    refundedPaise: number;
    netPaidPaise: number;
    outstandingPaise: number;
  };
} {
  const account = db
    .prepare('SELECT * FROM fee_accounts WHERE student_id = ?')
    .get(studentId) as
    | {
        id: number;
        student_id: number;
        base_fee_paise: number;
        registration_fee_paise: number;
        due_date: string | null;
        notes: string;
      }
    | undefined;

  if (!account) {
    return {
      summary: {
        has_plan: false,
        fee_account_id: null,
        base_fee_inr: 0,
        registration_fee_inr: 0,
        additional_charges_inr: 0,
        discounts_inr: 0,
        scholarships_inr: 0,
        waivers_inr: 0,
        total_payable_inr: 0,
        verified_paid_inr: 0,
        refunded_inr: 0,
        net_paid_inr: 0,
        pending_claims_inr: 0,
        outstanding_inr: 0,
        progress_pct: 0,
        next_due_date: null,
        overdue_count: 0,
        status: 'unassigned',
        notes: '',
      },
      adjustments: [],
      installments: [],
      payments: [],
      summaryPaise: {
        totalPayablePaise: 0,
        verifiedPaidPaise: 0,
        refundedPaise: 0,
        netPaidPaise: 0,
        outstandingPaise: 0,
      },
    };
  }

  const adjRows = db
    .prepare('SELECT * FROM fee_adjustments WHERE student_id = ? ORDER BY created_at DESC, id DESC')
    .all(studentId) as Array<{
    id: number;
    fee_account_id: number;
    student_id: number;
    adjustment_type: FeeAdjustmentType;
    amount_paise: number;
    description: string;
    created_by: string;
    created_at: string;
  }>;

  let additionalChargesPaise = 0;
  let discountsPaise = 0;
  let scholarshipsPaise = 0;
  let waiversPaise = 0;

  for (const adj of adjRows) {
    if (adj.adjustment_type === 'charge' || adj.adjustment_type === 'correction') {
      additionalChargesPaise += adj.amount_paise;
    } else if (adj.adjustment_type === 'discount') {
      discountsPaise += adj.amount_paise;
    } else if (adj.adjustment_type === 'scholarship') {
      scholarshipsPaise += adj.amount_paise;
    } else if (adj.adjustment_type === 'waiver') {
      waiversPaise += adj.amount_paise;
    }
  }

  const payRows = db
    .prepare('SELECT * FROM fee_payments WHERE student_id = ? ORDER BY created_at DESC, id DESC')
    .all(studentId) as Array<Record<string, unknown>>;

  let verifiedPaidPaise = 0;
  let refundedPaise = 0;
  let pendingClaimsPaise = 0;

  for (const p of payRows) {
    const amt = Number(p.amount_paise) || 0;
    if (p.status === 'approved') {
      verifiedPaidPaise += amt;
    } else if (p.status === 'refunded') {
      // Approved initially then refunded: verifiedGross & refunded offset to 0 net contribution
      verifiedPaidPaise += amt;
      refundedPaise += amt;
    } else if (p.status === 'pending') {
      pendingClaimsPaise += amt;
    }
  }

  const calc = calculateFeeSummary({
    baseFeePaise: account.base_fee_paise,
    registrationFeePaise: account.registration_fee_paise,
    additionalChargesPaise,
    discountsPaise,
    scholarshipsPaise,
    waiversPaise,
    verifiedPaidPaise,
    refundedPaise,
  });

  const rawInst = db
    .prepare('SELECT * FROM fee_installments WHERE student_id = ? ORDER BY installment_number ASC')
    .all(studentId) as Array<{
    id: number;
    fee_account_id: number;
    student_id: number;
    installment_number: number;
    title: string;
    amount_paise: number;
    due_date: string;
  }>;

  const todayIso = new Date().toISOString().slice(0, 10);
  const allocated = allocateInstallments(rawInst, calc.netPaidPaise, todayIso);
  const overdueCount = allocated.filter((i) => i.status === 'Overdue').length;
  const nextPendingInst = allocated.find((i) => i.remaining_inr > 0);
  const nextDueDate = nextPendingInst ? nextPendingInst.due_date : account.due_date;

  let finalStatus: FeeLedgerSummary['status'] = calc.status;
  if (calc.outstandingPaise > 0 && (overdueCount > 0 || (nextDueDate && nextDueDate.slice(0, 10) < todayIso))) {
    finalStatus = 'overdue';
  }

  return {
    summary: {
      has_plan: true,
      fee_account_id: account.id,
      base_fee_inr: paiseToInr(account.base_fee_paise),
      registration_fee_inr: paiseToInr(account.registration_fee_paise),
      additional_charges_inr: paiseToInr(additionalChargesPaise),
      discounts_inr: paiseToInr(discountsPaise),
      scholarships_inr: paiseToInr(scholarshipsPaise),
      waivers_inr: paiseToInr(waiversPaise),
      total_payable_inr: paiseToInr(calc.totalPayablePaise),
      verified_paid_inr: paiseToInr(verifiedPaidPaise),
      refunded_inr: paiseToInr(refundedPaise),
      net_paid_inr: paiseToInr(calc.netPaidPaise),
      pending_claims_inr: paiseToInr(pendingClaimsPaise),
      outstanding_inr: paiseToInr(calc.outstandingPaise),
      progress_pct: calc.progressPct,
      next_due_date: nextDueDate,
      overdue_count: overdueCount,
      status: finalStatus,
      notes: account.notes || '',
    },
    adjustments: adjRows.map((a) => ({
      ...a,
      amount_inr: paiseToInr(a.amount_paise),
    })),
    installments: allocated,
    payments: payRows.map((p) => ({
      id: Number(p.id),
      fee_account_id: Number(p.fee_account_id),
      student_id: Number(p.student_id),
      amount_paise: Number(p.amount_paise),
      amount_inr: paiseToInr(Number(p.amount_paise)),
      payment_method: p.payment_method as FeePaymentMethod,
      entry_source: p.entry_source as 'student_claim' | 'admin_entry',
      reference_no: (p.reference_no as string | null) ?? null,
      paid_at: String(p.paid_at),
      has_screenshot: Boolean(p.screenshot_storage_path),
      status: p.status as FeePaymentItem['status'],
      receipt_number: (p.receipt_number as string | null) ?? null,
      student_note: (p.student_note as string | null) ?? null,
      admin_remark: (p.admin_remark as string | null) ?? null,
      verified_by: (p.verified_by as string | null) ?? null,
      verified_at: (p.verified_at as string | null) ?? null,
      refunded_by: (p.refunded_by as string | null) ?? null,
      refunded_at: (p.refunded_at as string | null) ?? null,
      refund_reason: (p.refund_reason as string | null) ?? null,
      previous_outstanding_inr:
        p.previous_outstanding_paise !== null && p.previous_outstanding_paise !== undefined
          ? paiseToInr(Number(p.previous_outstanding_paise))
          : null,
      new_outstanding_inr:
        p.new_outstanding_paise !== null && p.new_outstanding_paise !== undefined
          ? paiseToInr(Number(p.new_outstanding_paise))
          : null,
      created_at: String(p.created_at),
    })),
    summaryPaise: {
      totalPayablePaise: calc.totalPayablePaise,
      verifiedPaidPaise,
      refundedPaise,
      netPaidPaise: calc.netPaidPaise,
      outstandingPaise: calc.outstandingPaise,
    },
  };
}

export function registerFeeRoutes(
  router: Router,
  db: Database.Database,
  upload: multer.Multer,
  requireStudent: RequestHandler,
  requireAdmin: RequestHandler
): void {
  // ==================== STUDENT FEE ENDPOINTS ====================

  router.get('/student/fees', requireStudent, async (req: FeeAuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const ledger = computeStudentFeeLedger(db, studentId);
    const cfg = getSystemConfig(db);
    const upiId = cfg.upi_id || '8447078126@fam';
    const payeeName = cfg.upi_payee_name || 'Bright Future Computer Training Centre';
    const suggestedAmount = Math.max(100, Math.round(ledger.summary.outstanding_inr || 1000));
    const upiUri = buildUpiPaymentUri({
      upiId,
      payeeName,
      amountInr: suggestedAmount,
      transactionNote: `${req.studentRow!.student_id} Fee Payment`,
    });
    const qrDataUrl = await QRCode.toDataURL(upiUri, {
      margin: 2,
      width: 220,
      color: { dark: '#0B0B0B', light: '#FFFFFF' },
    });

    res.json({
      summary: ledger.summary,
      adjustments: ledger.adjustments,
      installments: ledger.installments,
      payments: ledger.payments,
      paymentConfig: {
        upiId,
        payeeName,
        upiUri,
        qrDataUrl,
      },
    });
  });

  router.post(
    '/student/fees/pay',
    requireStudent,
    upload.single('screenshot'),
    (req: FeeAuthedRequest, res) => {
      const studentId = req.studentRow!.id;
      const { amountInr, paymentMethod, referenceNo, paidAt, studentNote } = req.body ?? {};
      const parsedAmount = Number(amountInr);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 1 || parsedAmount > 1_000_000) {
        res.status(400).json({ error: 'Enter a valid fee payment amount in INR (between ₹1 and ₹10,00,000).' });
        return;
      }

      const method = String(paymentMethod || 'upi').trim() as FeePaymentMethod;
      if (method !== 'upi' && method !== 'bank_transfer' && method !== 'card') {
        res.status(400).json({ error: 'Select UPI, Bank Transfer, or Card.' });
        return;
      }

      const cleanRef = normalizeUtr(String(referenceNo || ''));
      if (cleanRef.length < 6 || cleanRef.length > 64) {
        res.status(400).json({ error: 'Valid UTR / transaction reference number (6–64 characters) is required.' });
        return;
      }

      const cleanDate = paidAt ? String(paidAt).trim().slice(0, 10) : new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        res.status(400).json({ error: 'Valid payment date (YYYY-MM-DD) is required.' });
        return;
      }

      const feeAccount = db
        .prepare('SELECT id FROM fee_accounts WHERE student_id = ?')
        .get(studentId) as { id: number } | undefined;
      if (!feeAccount) {
        res.status(400).json({ error: 'No fee plan is currently assigned to your account. Contact administration.' });
        return;
      }

      const dup = db
        .prepare(
          "SELECT id FROM fee_payments WHERE reference_no = ? AND status IN ('pending', 'approved')"
        )
        .get(cleanRef);
      if (dup) {
        res.status(409).json({
          error: 'This transaction reference / UTR has already been submitted. Duplicate references are blocked.',
        });
        return;
      }

      let screenshotPath: string | null = null;
      if (req.file) {
        const cfg = getSystemConfig(db);
        const maxMb = Number(cfg.max_upload_mb || '25');
        if (req.file.size > maxMb * 1024 * 1024) {
          res.status(400).json({ error: `Screenshot exceeds maximum upload limit of ${maxMb} MB.` });
          return;
        }
        const sigCheck = validateUploadSignature(req.file.buffer, req.file.originalname, req.file.mimetype, 'image');
        if (!sigCheck.valid) {
          res.status(400).json({ error: sigCheck.reason });
          return;
        }
        const storedName = `fee_${studentId}_${Date.now()}_${crypto.randomUUID()}_${sanitizeFilename(req.file.originalname)}`;
        fs.writeFileSync(resolvePrivateStoragePath('fee_screenshots', storedName), req.file.buffer);
        screenshotPath = storedName;
      }

      const amountPaise = inrToPaise(parsedAmount);
      const now = new Date().toISOString();

      try {
        const ins = db
          .prepare(
            `INSERT INTO fee_payments (
              fee_account_id, student_id, amount_paise, payment_method, entry_source,
              reference_no, paid_at, screenshot_storage_path, status, student_note, created_at
            ) VALUES (?, ?, ?, ?, 'student_claim', ?, ?, ?, 'pending', ?, ?)`
          )
          .run(
            feeAccount.id,
            studentId,
            amountPaise,
            method,
            cleanRef,
            cleanDate,
            screenshotPath,
            studentNote ? String(studentNote).trim().slice(0, 400) : null,
            now
          );

        db.prepare(
          'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, 0, ?, ?, ?, ?, 0, ?)'
        ).run(
          'admin',
          'Fee Payment Verification Needed',
          `${req.studentRow!.full_name} (${req.studentRow!.student_id}) submitted ₹${parsedAmount.toLocaleString('en-IN')} (${method.toUpperCase()} · Ref ${cleanRef}).`,
          'fees',
          Number(ins.lastInsertRowid),
          now
        );

        writeAuditLog(db, 'student', req.studentRow!.student_id, 'FEE_PAYMENT_SUBMITTED', 'fee_payment', String(ins.lastInsertRowid), {
          amountInr: parsedAmount,
          referenceNo: cleanRef,
          method,
        });

        res.json({ ok: true, id: Number(ins.lastInsertRowid) });
      } catch (err) {
        if (String(err).includes('UNIQUE')) {
          res.status(409).json({ error: 'Duplicate transaction reference blocked.' });
          return;
        }
        throw err;
      }
    }
  );

  router.get('/student/fees/payments/:paymentId/receipt', requireStudent, (req: FeeAuthedRequest, res) => {
    const studentId = req.studentRow!.id;
    const paymentId = Number(req.params.paymentId);
    const payment = db
      .prepare('SELECT * FROM fee_payments WHERE id = ? AND student_id = ?')
      .get(paymentId, studentId) as Record<string, unknown> | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Fee payment record not found.' });
      return;
    }
    if (payment.status !== 'approved' || !payment.receipt_number) {
      res.status(403).json({ error: 'Official receipts are only generated after administrator verification.' });
      return;
    }

    const ledger = computeStudentFeeLedger(db, studentId);
    const courseRows = db
      .prepare(
        `SELECT c.title FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.student_id = ? ORDER BY c.sort_order ASC`
      )
      .all(studentId) as Array<{ title: string }>;

    const amountReceivedInr = paiseToInr(Number(payment.amount_paise));
    const prevOut =
      payment.previous_outstanding_paise !== null && payment.previous_outstanding_paise !== undefined
        ? paiseToInr(Number(payment.previous_outstanding_paise))
        : ledger.summary.outstanding_inr + amountReceivedInr;
    const newOut =
      payment.new_outstanding_paise !== null && payment.new_outstanding_paise !== undefined
        ? paiseToInr(Number(payment.new_outstanding_paise))
        : ledger.summary.outstanding_inr;

    streamFeeReceiptPdf(res, {
      receiptNumber: String(payment.receipt_number),
      studentCode: req.studentRow!.student_id,
      studentName: req.studentRow!.full_name,
      coursesSummary: courseRows.map((c) => c.title).join(', '),
      referenceNo: String(payment.reference_no || 'OFFLINE'),
      paymentMethod: String(payment.payment_method),
      paidAt: String(payment.paid_at),
      verifiedAt: String(payment.verified_at || payment.created_at),
      verifiedBy: String(payment.verified_by || 'Bright Future Administration'),
      amountReceivedInr,
      totalPayableInr: ledger.summary.total_payable_inr,
      previousOutstandingInr: prevOut,
      newOutstandingInr: newOut,
      remark: (payment.admin_remark as string | null) ?? null,
    });
  });

  // ==================== ADMIN FEE LEDGER ENDPOINTS ====================

  router.get('/admin/fees', requireAdmin, (_req, res) => {
    const students = db
      .prepare('SELECT id, student_id, full_name, status, valid_until FROM students ORDER BY created_at DESC')
      .all() as Array<{ id: number; student_id: string; full_name: string; status: string; valid_until: string }>;

    let totalAssignedPaise = 0;
    let totalCollectedPaise = 0;
    let totalPendingPaise = 0;
    let totalOutstandingPaise = 0;
    let overdueAccountsCount = 0;

    const studentLedgers = students.map((st) => {
      const ledger = computeStudentFeeLedger(db, st.id);
      const courses = db
        .prepare('SELECT c.id, c.title FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.student_id = ?')
        .all(st.id) as Array<{ id: number; title: string }>;

      if (ledger.summary.has_plan) {
        totalAssignedPaise += ledger.summaryPaise.totalPayablePaise;
        totalCollectedPaise += ledger.summaryPaise.netPaidPaise;
        totalPendingPaise += inrToPaise(ledger.summary.pending_claims_inr);
        totalOutstandingPaise += ledger.summaryPaise.outstandingPaise;
        if (ledger.summary.status === 'overdue') overdueAccountsCount += 1;
      }

      return {
        student: st,
        courses,
        summary: ledger.summary,
        adjustments: ledger.adjustments,
        installments: ledger.installments,
        payments: ledger.payments,
      };
    });

    const allPayments = db
      .prepare(
        `SELECT fp.*, s.student_id as student_code, s.full_name as student_name
         FROM fee_payments fp
         JOIN students s ON s.id = fp.student_id
         ORDER BY CASE WHEN fp.status = 'pending' THEN 0 ELSE 1 END, fp.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      report: {
        totalAssignedInr: paiseToInr(totalAssignedPaise),
        totalCollectedInr: paiseToInr(totalCollectedPaise),
        totalPendingInr: paiseToInr(totalPendingPaise),
        totalOutstandingInr: paiseToInr(totalOutstandingPaise),
        overdueAccountsCount,
        pendingVerificationsCount: allPayments.filter((p) => p.status === 'pending').length,
      },
      studentLedgers,
      payments: allPayments.map((p) => ({
        ...p,
        amount_inr: paiseToInr(Number(p.amount_paise)),
        has_screenshot: Boolean(p.screenshot_storage_path),
      })),
    });
  });

  router.post('/admin/fees/account', requireAdmin, (req: FeeAuthedRequest, res) => {
    const { studentId, baseFeeInr, registrationFeeInr, dueDate, notes } = req.body ?? {};
    const sId = Number(studentId);
    if (!Number.isInteger(sId)) {
      res.status(400).json({ error: 'Valid studentId is required.' });
      return;
    }
    const student = db.prepare('SELECT id, student_id FROM students WHERE id = ?').get(sId) as
      | { id: number; student_id: string }
      | undefined;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const basePaise = inrToPaise(Math.max(0, Number(baseFeeInr) || 0));
    const regPaise = inrToPaise(Math.max(0, Number(registrationFeeInr) || 0));
    const cleanDue = dueDate ? String(dueDate).trim().slice(0, 10) : null;
    const cleanNotes = String(notes || '').trim().slice(0, 500);
    const now = new Date().toISOString();

    const prev = db.prepare('SELECT * FROM fee_accounts WHERE student_id = ?').get(sId) as Record<string, unknown> | undefined;

    db.prepare(
      `INSERT INTO fee_accounts (student_id, base_fee_paise, registration_fee_paise, due_date, notes, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(student_id) DO UPDATE SET
         base_fee_paise = excluded.base_fee_paise,
         registration_fee_paise = excluded.registration_fee_paise,
         due_date = excluded.due_date,
         notes = excluded.notes,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(sId, basePaise, regPaise, cleanDue, cleanNotes, req.adminRow!.email, now, now);

    writeAuditLog(db, 'admin', req.adminRow!.email, 'FEE_PLAN_UPDATED', 'fee_account', String(sId), {
      studentCode: student.student_id,
      before: prev ? { baseFeeInr: paiseToInr(Number(prev.base_fee_paise)), regFeeInr: paiseToInr(Number(prev.registration_fee_paise)) } : null,
      after: { baseFeeInr: paiseToInr(basePaise), regFeeInr: paiseToInr(regPaise) },
    });

    res.json({ ok: true });
  });

  router.post('/admin/fees/:studentId/adjustments', requireAdmin, (req: FeeAuthedRequest, res) => {
    const sId = Number(req.params.studentId);
    const { adjustmentType, amountInr, description } = req.body ?? {};
    if (!['charge', 'discount', 'scholarship', 'waiver', 'correction'].includes(String(adjustmentType))) {
      res.status(400).json({ error: 'Invalid adjustment type.' });
      return;
    }
    const parsedAmt = Number(amountInr);
    if (!Number.isFinite(parsedAmt) || parsedAmt === 0) {
      res.status(400).json({ error: 'Adjustment amount must be non-zero.' });
      return;
    }
    if (!description?.trim()) {
      res.status(400).json({ error: 'Adjustment description is required for audit trail.' });
      return;
    }

    const acc = db.prepare('SELECT id FROM fee_accounts WHERE student_id = ?').get(sId) as { id: number } | undefined;
    if (!acc) {
      res.status(400).json({ error: 'Assign a base fee plan to this student before adding adjustments.' });
      return;
    }

    const amtPaise = adjustmentType === 'correction' ? inrToPaise(parsedAmt) : inrToPaise(Math.abs(parsedAmt));
    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO fee_adjustments (fee_account_id, student_id, adjustment_type, amount_paise, description, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(acc.id, sId, String(adjustmentType), amtPaise, String(description).trim().slice(0, 400), req.adminRow!.email, now);

    writeAuditLog(db, 'admin', req.adminRow!.email, 'FEE_ADJUSTMENT_ADDED', 'fee_adjustment', String(ins.lastInsertRowid), {
      studentId: sId,
      adjustmentType,
      amountInr: parsedAmt,
      description,
    });

    res.json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  router.put('/admin/fees/:studentId/installments', requireAdmin, (req: FeeAuthedRequest, res) => {
    const sId = Number(req.params.studentId);
    const { installments } = req.body ?? {};
    if (!Array.isArray(installments)) {
      res.status(400).json({ error: 'Installments array is required.' });
      return;
    }
    const acc = db.prepare('SELECT id FROM fee_accounts WHERE student_id = ?').get(sId) as { id: number } | undefined;
    if (!acc) {
      res.status(400).json({ error: 'Assign a base fee plan first.' });
      return;
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM fee_installments WHERE student_id = ?').run(sId);
      const ins = db.prepare(
        `INSERT INTO fee_installments (fee_account_id, student_id, installment_number, title, amount_paise, due_date, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      installments.forEach((item: Record<string, unknown>, idx: number) => {
        const amtPaise = inrToPaise(Math.max(1, Number(item.amountInr) || 0));
        const dueDate = String(item.dueDate || now.slice(0, 10)).slice(0, 10);
        const title = String(item.title || `Installment ${idx + 1}`).trim().slice(0, 120);
        ins.run(acc.id, sId, idx + 1, title, amtPaise, dueDate, req.adminRow!.email, now, now);
      });
      writeAuditLog(db, 'admin', req.adminRow!.email, 'FEE_INSTALLMENTS_UPDATED', 'fee_account', String(acc.id), {
        studentId: sId,
        count: installments.length,
      });
    });
    tx();
    res.json({ ok: true });
  });

  router.post('/admin/fees/:studentId/offline-payment', requireAdmin, (req: FeeAuthedRequest, res) => {
    const sId = Number(req.params.studentId);
    const { amountInr, paymentMethod, referenceNo, paidAt, remark } = req.body ?? {};
    const parsedAmt = Number(amountInr);
    if (!Number.isFinite(parsedAmt) || parsedAmt < 1 || parsedAmt > 1_000_000) {
      res.status(400).json({ error: 'Valid positive INR amount is required.' });
      return;
    }
    const method = String(paymentMethod || 'cash') as FeePaymentMethod;
    if (!['cash', 'bank_transfer', 'upi', 'card'].includes(method)) {
      res.status(400).json({ error: 'Invalid payment method.' });
      return;
    }
    const cleanRef = referenceNo ? normalizeUtr(String(referenceNo)) : null;
    if (cleanRef) {
      const dup = db
        .prepare("SELECT id FROM fee_payments WHERE reference_no = ? AND status IN ('pending', 'approved')")
        .get(cleanRef);
      if (dup) {
        res.status(409).json({ error: 'Duplicate transaction reference exists in the ledger.' });
        return;
      }
    }

    const acc = db.prepare('SELECT id FROM fee_accounts WHERE student_id = ?').get(sId) as { id: number } | undefined;
    if (!acc) {
      res.status(400).json({ error: 'Create a fee plan for this student first.' });
      return;
    }

    const cleanPaidAt = paidAt ? String(paidAt).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const cleanRemark = remark ? String(remark).trim().slice(0, 400) : 'Recorded by administration desk';
    const now = new Date().toISOString();
    const amtPaise = inrToPaise(parsedAmt);

    let receiptNum = '';
    const tx = db.transaction(() => {
      const beforeLedger = computeStudentFeeLedger(db, sId);
      const prevOutPaise = beforeLedger.summaryPaise.outstandingPaise;
      const newOutPaise = Math.max(0, prevOutPaise - amtPaise);

      const ins = db
        .prepare(
          `INSERT INTO fee_payments (
            fee_account_id, student_id, amount_paise, payment_method, entry_source, reference_no,
            paid_at, status, admin_remark, verified_by, verified_at,
            previous_outstanding_paise, new_outstanding_paise, created_at
          ) VALUES (?, ?, ?, ?, 'admin_entry', ?, ?, 'approved', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          acc.id,
          sId,
          amtPaise,
          method,
          cleanRef,
          cleanPaidAt,
          cleanRemark,
          req.adminRow!.email,
          now,
          prevOutPaise,
          newOutPaise,
          now
        );
      const paymentId = Number(ins.lastInsertRowid);
      receiptNum = generateReceiptNumber(db, paymentId);
      db.prepare('UPDATE fee_payments SET receipt_number = ? WHERE id = ?').run(receiptNum, paymentId);

      db.prepare(
        'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
      ).run(
        'student',
        sId,
        'Fee Payment Receipt Issued',
        `Verified fee payment of ₹${parsedAmt.toLocaleString('en-IN')} (${method.toUpperCase()}) recorded. Receipt ${receiptNum} is ready.`,
        'fees',
        paymentId,
        now
      );

      writeAuditLog(db, 'admin', req.adminRow!.email, 'FEE_OFFLINE_PAYMENT_RECORDED', 'fee_payment', String(paymentId), {
        studentId: sId,
        amountInr: parsedAmt,
        receiptNumber: receiptNum,
        method,
      });
    });

    tx();
    res.json({ ok: true, receiptNumber: receiptNum });
  });

  router.post('/admin/fees/payments/:paymentId/review', requireAdmin, (req: FeeAuthedRequest, res) => {
    const paymentId = Number(req.params.paymentId);
    const { decision, remark } = req.body ?? {};
    if (decision !== 'approved' && decision !== 'rejected' && decision !== 'refunded') {
      res.status(400).json({ error: 'Decision must be approved, rejected, or refunded.' });
      return;
    }

    const cleanRemark = remark ? String(remark).trim().slice(0, 400) : null;
    const now = new Date().toISOString();

    let resultReceipt: string | null = null;
    const tx = db.transaction(() => {
      const payment = db.prepare('SELECT * FROM fee_payments WHERE id = ?').get(paymentId) as
        | {
            id: number;
            student_id: number;
            amount_paise: number;
            reference_no: string | null;
            status: string;
          }
        | undefined;

      if (!payment) {
        throw new Error('NOT_FOUND');
      }

      if (decision === 'refunded') {
        if (payment.status !== 'approved') {
          throw new Error(`STATE_ERR:Only approved payments can be refunded (current: ${payment.status}).`);
        }
        const upd = db
          .prepare(
            "UPDATE fee_payments SET status = 'refunded', refunded_by = ?, refunded_at = ?, refund_reason = ? WHERE id = ? AND status = 'approved'"
          )
          .run(req.adminRow!.email, now, cleanRemark || 'Refund processed by administration', paymentId);
        if (upd.changes !== 1) {
          throw new Error('CONCURRENT_CONFLICT');
        }

        db.prepare(
          'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
        ).run(
          'student',
          payment.student_id,
          'Fee Payment Refunded',
          `Fee payment of ₹${paiseToInr(payment.amount_paise).toLocaleString('en-IN')} has been marked refunded.${cleanRemark ? ` Reason: ${cleanRemark}` : ''}`,
          'fees',
          paymentId,
          now
        );

        writeAuditLog(db, 'admin', req.adminRow!.email, 'FEE_PAYMENT_REFUNDED', 'fee_payment', String(paymentId), {
          amountInr: paiseToInr(payment.amount_paise),
          remark: cleanRemark,
        });
        return;
      }

      if (payment.status !== 'pending') {
        throw new Error(`STATE_ERR:Payment has already been ${payment.status}.`);
      }

      const beforeLedger = computeStudentFeeLedger(db, payment.student_id);
      const prevOutPaise = beforeLedger.summaryPaise.outstandingPaise;
      const newOutPaise =
        decision === 'approved' ? Math.max(0, prevOutPaise - payment.amount_paise) : prevOutPaise;
      const receiptNum = decision === 'approved' ? generateReceiptNumber(db, paymentId) : null;
      resultReceipt = receiptNum;

      const upd = db
        .prepare(
          `UPDATE fee_payments
           SET status = ?, admin_remark = ?, verified_by = ?, verified_at = ?,
               receipt_number = ?, previous_outstanding_paise = ?, new_outstanding_paise = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(
          decision,
          cleanRemark,
          req.adminRow!.email,
          now,
          receiptNum,
          prevOutPaise,
          newOutPaise,
          paymentId
        );

      if (upd.changes !== 1) {
        throw new Error('CONCURRENT_CONFLICT');
      }

      db.prepare(
        'INSERT INTO notifications (recipient_type, recipient_id, title, message, link_view, link_entity_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
      ).run(
        'student',
        payment.student_id,
        decision === 'approved' ? 'Fee Payment Verified' : 'Fee Payment Rejected',
        decision === 'approved'
          ? `Your fee payment of ₹${paiseToInr(payment.amount_paise).toLocaleString('en-IN')} is verified. Receipt ${receiptNum} is ready to download.`
          : `Your fee payment submission (Ref ${payment.reference_no || paymentId}) was rejected.${cleanRemark ? ` Remark: ${cleanRemark}` : ''}`,
        'fees',
        paymentId,
        now
      );

      writeAuditLog(db, 'admin', req.adminRow!.email, `FEE_PAYMENT_${decision.toUpperCase()}`, 'fee_payment', String(paymentId), {
        referenceNo: payment.reference_no,
        receiptNumber: receiptNum,
        remark: cleanRemark,
      });
    });

    try {
      tx();
      res.json({ ok: true, status: decision, receiptNumber: resultReceipt });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'NOT_FOUND') {
        res.status(404).json({ error: 'Fee payment record not found.' });
      } else if (msg === 'CONCURRENT_CONFLICT') {
        res.status(409).json({ error: 'Concurrent state change prevented double update.' });
      } else if (msg.startsWith('STATE_ERR:')) {
        res.status(400).json({ error: msg.slice(10) });
      } else {
        throw err;
      }
    }
  });

  router.get('/admin/fees/payments/:paymentId/screenshot', requireAdmin, (req, res) => {
    const paymentId = Number(req.params.paymentId);
    const row = db
      .prepare('SELECT screenshot_storage_path FROM fee_payments WHERE id = ?')
      .get(paymentId) as { screenshot_storage_path: string | null } | undefined;
    if (!row || !row.screenshot_storage_path) {
      res.status(404).json({ error: 'Payment proof screenshot not found.' });
      return;
    }
    const fullPath = resolvePrivateStoragePath('fee_screenshots', row.screenshot_storage_path);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Screenshot missing on disk.' });
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(fullPath).pipe(res);
  });

  router.get('/admin/fees/payments/:paymentId/receipt', requireAdmin, (req, res) => {
    const paymentId = Number(req.params.paymentId);
    const payment = db
      .prepare(
        `SELECT fp.*, s.student_id as student_code, s.full_name as student_name
         FROM fee_payments fp
         JOIN students s ON s.id = fp.student_id
         WHERE fp.id = ?`
      )
      .get(paymentId) as Record<string, unknown> | undefined;

    if (!payment || payment.status !== 'approved' || !payment.receipt_number) {
      res.status(404).json({ error: 'Approved receipt not found.' });
      return;
    }
    const ledger = computeStudentFeeLedger(db, Number(payment.student_id));
    const courseRows = db
      .prepare(
        `SELECT c.title FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.student_id = ? ORDER BY c.sort_order ASC`
      )
      .all(payment.student_id) as Array<{ title: string }>;

    const amountReceivedInr = paiseToInr(Number(payment.amount_paise));
    const prevOut =
      payment.previous_outstanding_paise !== null && payment.previous_outstanding_paise !== undefined
        ? paiseToInr(Number(payment.previous_outstanding_paise))
        : ledger.summary.outstanding_inr + amountReceivedInr;
    const newOut =
      payment.new_outstanding_paise !== null && payment.new_outstanding_paise !== undefined
        ? paiseToInr(Number(payment.new_outstanding_paise))
        : ledger.summary.outstanding_inr;

    streamFeeReceiptPdf(res, {
      receiptNumber: String(payment.receipt_number),
      studentCode: String(payment.student_code),
      studentName: String(payment.student_name),
      coursesSummary: courseRows.map((c) => c.title).join(', '),
      referenceNo: String(payment.reference_no || 'OFFLINE'),
      paymentMethod: String(payment.payment_method),
      paidAt: String(payment.paid_at),
      verifiedAt: String(payment.verified_at || payment.created_at),
      verifiedBy: String(payment.verified_by || 'Bright Future Administration'),
      amountReceivedInr,
      totalPayableInr: ledger.summary.total_payable_inr,
      previousOutstandingInr: prevOut,
      newOutstandingInr: newOut,
      remark: (payment.admin_remark as string | null) ?? null,
    });
  });
}
