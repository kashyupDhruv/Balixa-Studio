import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { Response } from 'express';
import { INSTITUTE_CONTACT_PHONE, INSTITUTE_NAME } from '../shared/rules';
import type { IdCardOrientation, IdCardTemplateKey, NotebookChapterData } from '../shared/types';

export interface PdfNotePayload {
  title: string;
  courseTitle: string;
  moduleTitle?: string | null;
  lessonTitle?: string | null;
  scope: string;
  version: number;
  updatedAt: string;
  contentMarkdown: string;
  notebookData?: NotebookChapterData | null;
  codeExample?: string | null;
  codeLanguage?: string | null;
}

function buildCombinedMarkdown(note: PdfNotePayload): string {
  if (!note.notebookData || !Array.isArray(note.notebookData.pages) || note.notebookData.pages.length === 0) {
    return note.contentMarkdown;
  }
  const sections: string[] = [];
  if (note.contentMarkdown && note.contentMarkdown.trim().length > 40) {
    sections.push(note.contentMarkdown.trim());
  } else {
    sections.push(`# ${note.notebookData.chapterTitle}\n\n${note.notebookData.subtitle}`);
  }
  for (const page of note.notebookData.pages) {
    sections.push(`\n## ${page.sectionLabel}: ${page.heading}`);
    if (page.simpleIntro) sections.push(page.simpleIntro);
    if (page.hinglishNote) sections.push(`Hinglish Intuition: ${page.hinglishNote}`);
    if (page.keyDefinitions?.length) {
      sections.push(`### Key Definitions`);
      for (const def of page.keyDefinitions) {
        sections.push(`- ${def.term}: ${def.meaning}`);
      }
    }
    if (page.stepByStep?.length) {
      sections.push(`### Step-by-Step Guide`);
      page.stepByStep.forEach((step, idx) => sections.push(`- Step ${idx + 1}: ${step}`));
    }
    if (page.realWorldExample) {
      sections.push(`### Real-World Example\n${page.realWorldExample}`);
    }
    if (page.tableData && page.tableData.headers?.length && page.tableData.rows?.length) {
      sections.push(`| ${page.tableData.headers.join(' | ')} |`);
      sections.push(`| ${page.tableData.headers.map(() => '---').join(' | ')} |`);
      for (const row of page.tableData.rows) {
        sections.push(`| ${row.join(' | ')} |`);
      }
    }
    if (page.codeOrFormula?.snippet) {
      sections.push(`### ${page.codeOrFormula.label}`);
      sections.push('```' + (page.codeOrFormula.language || 'text') + '\n' + page.codeOrFormula.snippet + '\n```');
    }
    if (page.commonMistakes?.length) {
      sections.push(`### Common Mistakes to Avoid`);
      page.commonMistakes.forEach((m) => sections.push(`- ${m}`));
    }
    if (page.tipsAndShortcuts?.length) {
      sections.push(`### Practical Tips`);
      page.tipsAndShortcuts.forEach((t) => sections.push(`- ${t}`));
    }
    if (page.summaryPoints?.length) {
      sections.push(`### Summary`);
      page.summaryPoints.forEach((s) => sections.push(`- ${s}`));
    }
    if (page.practiceQuestions?.length) {
      sections.push(`### Practice Questions`);
      page.practiceQuestions.forEach((pq) => sections.push(`- ${pq}`));
    }
    if (page.interviewQuestions?.length) {
      sections.push(`### Interview Questions`);
      page.interviewQuestions.forEach((iq) => sections.push(`- Q: ${iq.q} — Hint: ${iq.hint}`));
    }
    if (page.quickRevision?.length) {
      sections.push(`### Quick Revision`);
      page.quickRevision.forEach((qr) => sections.push(`- ${qr}`));
    }
  }
  return sections.join('\n\n');
}

export function streamGenuineNotePdf(res: Response, note: PdfNotePayload, disposition: 'inline' | 'attachment'): void {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 56, bottom: 56, left: 54, right: 54 },
    info: {
      Title: `${note.title} — ${INSTITUTE_NAME}`,
      Author: INSTITUTE_NAME,
      Subject: note.courseTitle,
      Creator: `${INSTITUTE_NAME} Learning Platform`,
    },
    autoFirstPage: true,
    bufferPages: true,
  });

  const safeFile = note.title.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'bright-future-notes';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeFile}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');

  doc.pipe(res);

  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const maxBottomY = () => doc.page.height - doc.page.margins.bottom;

  const ensureSpace = (neededHeight: number) => {
    if (doc.y + neededHeight > maxBottomY()) {
      doc.addPage();
    }
  };

  // Royal Dark Blue & Gold Institute Header Block
  doc
    .rect(doc.page.margins.left, 44, pageWidth, 64)
    .fillColor('#142B50')
    .fill();
  doc
    .rect(doc.page.margins.left, 105, pageWidth, 3)
    .fillColor('#D6AD55')
    .fill();

  doc.save();
  doc
    .roundedRect(doc.page.margins.left + 14, 56, 36, 36, 7)
    .fillColor('#0B1930')
    .fill()
    .strokeColor('#D6AD55')
    .lineWidth(1.2)
    .stroke();
  doc.fillColor('#D6AD55').font('Helvetica-Bold').fontSize(14).text('BF', doc.page.margins.left + 14, 67, {
    width: 36,
    align: 'center',
  });
  doc.restore();

  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(11)
    .text(INSTITUTE_NAME.toUpperCase(), doc.page.margins.left + 62, 57, { width: pageWidth - 180 });

  doc
    .fillColor('#D6AD55')
    .font('Helvetica')
    .fontSize(8.5)
    .text(`PRACTICAL COMPUTER EDUCATION  •  CONTACT: ${INSTITUTE_CONTACT_PHONE}`, doc.page.margins.left + 62, 75);

  doc
    .fillColor('#E6ECF5')
    .font('Helvetica')
    .fontSize(8.5)
    .text(`v${note.version}  |  ${note.scope.toUpperCase()} NOTES`, doc.page.margins.left, 68, {
      width: pageWidth - 16,
      align: 'right',
    });

  doc.y = 128;

  // Title & Metadata
  doc
    .fillColor('#142B50')
    .font('Helvetica-Bold')
    .fontSize(20)
    .text(note.title, { width: pageWidth });

  doc.moveDown(0.35);

  const metaParts = [note.courseTitle];
  if (note.moduleTitle) metaParts.push(note.moduleTitle);
  if (note.lessonTitle) metaParts.push(note.lessonTitle);
  metaParts.push(`Updated ${note.updatedAt.slice(0, 10)}`);

  doc
    .fillColor('#747B86')
    .font('Helvetica')
    .fontSize(9.5)
    .text(metaParts.join('  •  '), { width: pageWidth });

  doc.moveDown(0.6);
  doc
    .moveTo(doc.page.margins.left, doc.y)
    .lineTo(doc.page.margins.left + pageWidth, doc.y)
    .strokeColor('#E2E4EA')
    .lineWidth(0.75)
    .stroke();
  doc.moveDown(1);

  const effectiveMarkdown = buildCombinedMarkdown(note);
  const lines = effectiveMarkdown.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      const codeText = codeLines.join('\n') || ' ';
      doc.font('Courier').fontSize(9);
      const textHeight = doc.heightOfString(codeText, { width: pageWidth - 24 });
      const boxHeight = Math.min(textHeight + 24, maxBottomY() - doc.page.margins.top - 20);
      ensureSpace(boxHeight + 12);

      const startY = doc.y;
      doc
        .rect(doc.page.margins.left, startY, pageWidth, textHeight + 20)
        .fillColor('#F6F5F1')
        .fill()
        .strokeColor('#D9DCE3')
        .lineWidth(0.75)
        .stroke();

      doc
        .fillColor('#252A32')
        .font('Courier')
        .fontSize(9)
        .text(codeText, doc.page.margins.left + 12, startY + 10, {
          width: pageWidth - 24,
          lineGap: 2,
        });
      doc.y = startY + textHeight + 28;
      continue;
    }

    if (line.startsWith('### ')) {
      const heading = line.slice(4).trim();
      ensureSpace(48);
      doc.moveDown(0.5);
      doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(12.5).text(heading, { width: pageWidth });
      doc.moveDown(0.3);
      i++;
      continue;
    }

    if (line.startsWith('## ')) {
      const heading = line.slice(3).trim();
      ensureSpace(56);
      doc.moveDown(0.7);
      doc.fillColor('#0B1930').font('Helvetica-Bold').fontSize(14.5).text(heading, { width: pageWidth });
      doc.moveDown(0.35);
      i++;
      continue;
    }

    if (line.startsWith('# ')) {
      const heading = line.slice(2).trim();
      ensureSpace(64);
      doc.moveDown(0.8);
      doc.fillColor('#0B1930').font('Helvetica-Bold').fontSize(16.5).text(heading, { width: pageWidth });
      doc.moveDown(0.4);
      i++;
      continue;
    }

    if (line.trim().startsWith('- ') || line.trim().startsWith('* ')) {
      const itemText = line.trim().slice(2).trim();
      doc.font('Helvetica').fontSize(10.5);
      const h = doc.heightOfString(itemText, { width: pageWidth - 18, lineGap: 3 });
      ensureSpace(h + 8);
      const yPos = doc.y;
      doc.fillColor('#142B50').text('•', doc.page.margins.left + 4, yPos);
      doc.fillColor('#252A32').text(itemText, doc.page.margins.left + 18, yPos, { width: pageWidth - 18, lineGap: 3 });
      doc.moveDown(0.25);
      i++;
      continue;
    }

    if (line.trim().startsWith('|')) {
      const tableRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const raw = lines[i].trim();
        if (!/^\|[\s-:|]+\|$/.test(raw)) {
          const cells = raw
            .slice(1, raw.endsWith('|') ? -1 : undefined)
            .split('|')
            .map((c) => c.trim());
          tableRows.push(cells);
        }
        i++;
      }
      if (tableRows.length > 0) {
        const rowH = 22;
        const totalTableH = tableRows.length * rowH;
        ensureSpace(Math.min(totalTableH + 16, 220));
        const colCount = Math.max(...tableRows.map((r) => r.length));
        const colW = pageWidth / Math.max(1, colCount);

        tableRows.forEach((row, rIdx) => {
          ensureSpace(rowH + 4);
          const ry = doc.y;
          doc
            .rect(doc.page.margins.left, ry, pageWidth, rowH)
            .fillColor(rIdx === 0 ? '#142B50' : rIdx % 2 === 1 ? '#F6F5F1' : '#FFFFFF')
            .fill()
            .strokeColor('#E2E4EA')
            .lineWidth(0.5)
            .stroke();

          row.forEach((cell, cIdx) => {
            doc
              .fillColor(rIdx === 0 ? '#FFFFFF' : '#252A32')
              .font(rIdx === 0 ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(9)
              .text(cell, doc.page.margins.left + cIdx * colW + 8, ry + 6, {
                width: colW - 16,
                ellipsis: true,
                lineBreak: false,
              });
          });
          doc.y = ry + rowH;
        });
        doc.moveDown(0.6);
      }
      continue;
    }

    if (!line.trim()) {
      doc.moveDown(0.4);
      i++;
      continue;
    }

    doc.font('Helvetica').fontSize(10.5);
    const paraH = doc.heightOfString(line, { width: pageWidth, lineGap: 3.5 });
    ensureSpace(Math.min(paraH + 8, 90));
    doc.fillColor('#252A32').text(line, { width: pageWidth, lineGap: 3.5 });
    doc.moveDown(0.35);
    i++;
  }

  if (note.codeExample && note.codeExample.trim()) {
    doc.font('Courier').fontSize(9);
    const codeH = doc.heightOfString(note.codeExample, { width: pageWidth - 24 });
    ensureSpace(Math.min(codeH + 64, 240));
    doc.moveDown(0.6);
    doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(12).text(`Reference Code (${note.codeLanguage || 'code'})`);
    doc.moveDown(0.35);
    const startY = doc.y;
    doc
      .rect(doc.page.margins.left, startY, pageWidth, codeH + 20)
      .fillColor('#F6F5F1')
      .fill()
      .strokeColor('#D9DCE3')
      .lineWidth(0.75)
      .stroke();
    doc
      .fillColor('#252A32')
      .font('Courier')
      .fontSize(9)
      .text(note.codeExample, doc.page.margins.left + 12, startY + 10, {
        width: pageWidth - 24,
        lineGap: 2,
      });
    doc.y = startY + codeH + 26;
  }

  const range = doc.bufferedPageRange();
  for (let p = 0; p < range.count; p++) {
    doc.switchToPage(range.start + p);
    doc
      .fillColor('#747B86')
      .font('Helvetica')
      .fontSize(8)
      .text(
        `${INSTITUTE_NAME}  •  ${note.courseTitle}`,
        doc.page.margins.left,
        doc.page.height - 34,
        { width: pageWidth * 0.65, lineBreak: false }
      );
    doc.text(
      `Page ${p + 1} of ${range.count}`,
      doc.page.margins.left + pageWidth * 0.65,
      doc.page.height - 34,
      { width: pageWidth * 0.35, align: 'right', lineBreak: false }
    );
  }

  doc.end();
}

export interface FeeReceiptPayload {
  receiptNumber: string;
  studentCode: string;
  studentName: string;
  coursesSummary: string;
  referenceNo: string;
  paymentMethod: string;
  paidAt: string;
  verifiedAt: string;
  verifiedBy: string;
  amountReceivedInr: number;
  totalPayableInr: number;
  previousOutstandingInr: number;
  newOutstandingInr: number;
  remark?: string | null;
}

function formatInr(amount: number): string {
  return `INR ${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function streamFeeReceiptPdf(res: Response, receipt: FeeReceiptPayload): void {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 48, bottom: 48, left: 52, right: 52 },
    info: {
      Title: `Fee Receipt ${receipt.receiptNumber} — ${INSTITUTE_NAME}`,
      Author: INSTITUTE_NAME,
      Subject: `Official Fee Receipt for ${receipt.studentCode}`,
      Creator: `${INSTITUTE_NAME} Financial Ledger`,
    },
    autoFirstPage: true,
  });

  const safeNum = receipt.receiptNumber.replace(/[^a-zA-Z0-9._-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="BrightFuture_Receipt_${safeNum}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');

  doc.pipe(res);

  const left = doc.page.margins.left;
  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  // Royal Blue Header Banner with Gold Trim
  doc.rect(left, 44, pageWidth, 72).fillColor('#142B50').fill();
  doc.rect(left, 113, pageWidth, 3).fillColor('#D6AD55').fill();

  doc.save();
  doc.roundedRect(left + 16, 58, 40, 40, 8).fillColor('#0B1930').fill().strokeColor('#D6AD55').lineWidth(1.2).stroke();
  doc.fillColor('#D6AD55').font('Helvetica-Bold').fontSize(15).text('BF', left + 16, 71, { width: 40, align: 'center' });
  doc.restore();

  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(12).text(INSTITUTE_NAME, left + 68, 60, { width: pageWidth - 230 });
  doc.fillColor('#D6AD55').font('Helvetica').fontSize(8.5).text(`CONTACT: ${INSTITUTE_CONTACT_PHONE}`, left + 68, 82);

  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .text('OFFICIAL FEE RECEIPT', left, 60, { width: pageWidth - 18, align: 'right' });
  doc
    .fillColor('#D6AD55')
    .font('Courier-Bold')
    .fontSize(10)
    .text(receipt.receiptNumber, left, 78, { width: pageWidth - 18, align: 'right' });

  doc.y = 140;

  doc
    .rect(left, doc.y, pageWidth, 108)
    .fillColor('#F6F5F1')
    .fill()
    .strokeColor('#DDE1EA')
    .lineWidth(0.8)
    .stroke();

  const boxTop = doc.y + 14;
  const halfW = pageWidth / 2 - 20;

  doc.fillColor('#747B86').font('Helvetica-Bold').fontSize(8).text('STUDENT DETAILS', left + 16, boxTop);
  doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(11).text(receipt.studentName, left + 16, boxTop + 14, { width: halfW });
  doc.fillColor('#252A32').font('Courier').fontSize(9.5).text(`Student ID: ${receipt.studentCode}`, left + 16, boxTop + 32, { width: halfW });
  doc
    .fillColor('#747B86')
    .font('Helvetica')
    .fontSize(8.5)
    .text(`Enrolled Courses: ${receipt.coursesSummary || 'Assigned Courses'}`, left + 16, boxTop + 48, {
      width: halfW,
    });

  const rightX = left + pageWidth / 2 + 12;
  doc.fillColor('#747B86').font('Helvetica-Bold').fontSize(8).text('PAYMENT VERIFICATION', rightX, boxTop);
  doc.fillColor('#252A32').font('Helvetica').fontSize(9.5).text(`Payment Date: ${receipt.paidAt.slice(0, 10)}`, rightX, boxTop + 14);
  doc.text(`Method: ${receipt.paymentMethod.replace('_', ' ').toUpperCase()}`, rightX, boxTop + 30);
  doc.font('Courier').text(`Reference: ${receipt.referenceNo || 'OFFLINE-DESK'}`, rightX, boxTop + 46, { width: halfW });
  doc.font('Helvetica').fontSize(8.5).fillColor('#747B86').text(`Verified: ${receipt.verifiedAt.slice(0, 10)} by ${receipt.verifiedBy}`, rightX, boxTop + 64, {
    width: halfW,
  });

  doc.y = boxTop + 114;

  doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(11).text('Financial Ledger Breakdown', left, doc.y);
  doc.moveDown(0.5);

  const rows: Array<{ label: string; value: string; bold?: boolean; highlight?: boolean }> = [
    { label: 'Total Assigned Fees (Net of Discounts & Waivers)', value: formatInr(receipt.totalPayableInr) },
    { label: 'Previous Outstanding Balance (Before This Receipt)', value: formatInr(receipt.previousOutstandingInr) },
    { label: 'Amount Received & Verified (This Transaction)', value: formatInr(receipt.amountReceivedInr), bold: true, highlight: true },
    { label: 'New Remaining Outstanding Balance', value: formatInr(receipt.newOutstandingInr), bold: true },
  ];

  rows.forEach((r, idx) => {
    const ry = doc.y;
    const rowH = 30;
    doc
      .rect(left, ry, pageWidth, rowH)
      .fillColor(r.highlight ? '#142B50' : idx % 2 === 0 ? '#FFFFFF' : '#F6F5F1')
      .fill()
      .strokeColor('#E2E5EE')
      .lineWidth(0.6)
      .stroke();

    doc
      .fillColor(r.highlight ? '#FFFFFF' : '#252A32')
      .font(r.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(9.5)
      .text(r.label, left + 14, ry + 10, { width: pageWidth - 190 });

    doc
      .fillColor(r.highlight ? '#D6AD55' : '#142B50')
      .font(r.bold ? 'Courier-Bold' : 'Courier')
      .fontSize(10)
      .text(r.value, left + pageWidth - 170, ry + 9, { width: 156, align: 'right' });

    doc.y = ry + rowH;
  });

  if (receipt.remark) {
    doc.moveDown(1);
    doc.fillColor('#747B86').font('Helvetica-Bold').fontSize(8.5).text('VERIFIER REMARKS:');
    doc.moveDown(0.2);
    doc.fillColor('#252A32').font('Helvetica').fontSize(9.5).text(receipt.remark, { width: pageWidth });
  }

  doc.moveDown(2.2);
  doc
    .moveTo(left, doc.y)
    .lineTo(left + pageWidth, doc.y)
    .strokeColor('#DDE1EA')
    .lineWidth(0.6)
    .stroke();
  doc.moveDown(0.8);

  doc
    .fillColor('#747B86')
    .font('Helvetica')
    .fontSize(8.5)
    .text(
      `This is an electronically verified ${INSTITUTE_NAME} fee receipt generated directly from the authoritative student ledger. For assistance call ${INSTITUTE_CONTACT_PHONE}.`,
      left,
      doc.y,
      { width: pageWidth, lineGap: 3 }
    );

  doc
    .fillColor('#747B86')
    .font('Helvetica')
    .fontSize(8)
    .text(`${INSTITUTE_NAME} Official Receipt  •  ${receipt.receiptNumber}`, left, doc.page.height - 36, {
      width: pageWidth,
      align: 'center',
    });

  doc.end();
}

export interface StudentIdCardPdfPayload {
  cardNumber: string;
  studentCode: string;
  studentName: string;
  admissionNumber: string;
  primaryCourseTitle: string;
  batchName: string;
  issueDate: string;
  validUntil: string;
  emergencyContact: string;
  templateKey: IdCardTemplateKey;
  orientation: IdCardOrientation;
  verifyUrl: string;
  photoAbsolutePath?: string | null;
  instituteAddress?: string;
}

export async function streamStudentIdCardPdf(res: Response, card: StudentIdCardPdfPayload): Promise<void> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 44, bottom: 44, left: 48, right: 48 },
    info: {
      Title: `Student ID Card ${card.studentCode} — ${INSTITUTE_NAME}`,
      Author: INSTITUTE_NAME,
      Subject: `CR80 Printable Student ID Card (${card.cardNumber})`,
      Creator: `${INSTITUTE_NAME} SIMS`,
    },
    autoFirstPage: true,
  });

  const safeCode = card.studentCode.replace(/[^a-zA-Z0-9._-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="ID_Card_${safeCode}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');

  doc.pipe(res);

  const qrBuffer = await QRCode.toBuffer(card.verifyUrl, {
    width: 240,
    margin: 1,
    color: { dark: '#0B1930', light: '#FFFFFF' },
  });

  let photoBuf: Buffer | null = null;
  if (card.photoAbsolutePath && fs.existsSync(card.photoAbsolutePath)) {
    try {
      photoBuf = fs.readFileSync(card.photoAbsolutePath);
    } catch {
      photoBuf = null;
    }
  }

  // CR80 exact physical scale: 85.60mm x 53.98mm -> 242.65pt x 153.01pt
  const isVertical = card.orientation === 'vertical';
  const cardW = isVertical ? 153.01 : 242.65;
  const cardH = isVertical ? 242.65 : 153.01;

  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(14).text(`${INSTITUTE_NAME} — Printable Student ID Card`, 48, 44);
  doc
    .fillColor('#747B86')
    .font('Helvetica')
    .fontSize(9)
    .text(`CR80 Standard Scale (85.60 mm × 53.98 mm)  •  Template: ${card.templateKey.replace('_', ' ').toUpperCase()}  •  Card No: ${card.cardNumber}`, 48, 64);

  const palette =
    card.templateKey === 'royal_gold'
      ? { headerBg: '#142B50', cardBg: '#FFFFFF', accent: '#D6AD55', ink: '#142B50', sub: '#5A6270', border: '#D6AD55' }
      : card.templateKey === 'white_navy'
        ? { headerBg: '#0B1930', cardBg: '#FFFFFF', accent: '#7599C8', ink: '#0B1930', sub: '#5A6270', border: '#142B50' }
        : { headerBg: '#142B50', cardBg: '#F6F5F1', accent: '#D6AD55', ink: '#252A32', sub: '#747B86', border: '#CBD2DF' };

  const startX = isVertical ? 96 : 48;
  const startY = 104;
  const backX = startX + cardW + 28;
  const backY = startY;

  doc.fillColor('#747B86').font('Helvetica-Bold').fontSize(8).text('FRONT SIDE', startX, startY - 14);
  doc.fillColor('#747B86').font('Helvetica-Bold').fontSize(8).text('BACK SIDE (QR VERIFICATION)', backX, backY - 14);

  // FRONT CARD
  doc.save();
  doc.roundedRect(startX, startY, cardW, cardH, 8).fillColor(palette.cardBg).fill().strokeColor(palette.border).lineWidth(1).stroke();
  const frontHdrH = isVertical ? 38 : 34;
  doc.roundedRect(startX, startY, cardW, frontHdrH, 8).fillColor(palette.headerBg).fill();
  doc.rect(startX, startY + frontHdrH - 8, cardW, 8).fillColor(palette.headerBg).fill();
  doc.rect(startX, startY + frontHdrH - 1.5, cardW, 2).fillColor(palette.accent).fill();

  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(isVertical ? 6.5 : 7.5).text(INSTITUTE_NAME.toUpperCase(), startX + 8, startY + 8, {
    width: cardW - 16,
    align: 'center',
  });
  doc.fillColor(palette.accent).font('Helvetica').fontSize(5.8).text(`STUDENT IDENTITY CARD  •  TEL: ${INSTITUTE_CONTACT_PHONE}`, startX + 8, startY + 20, {
    width: cardW - 16,
    align: 'center',
  });

  if (isVertical) {
    const photoSize = 54;
    const px = startX + (cardW - photoSize) / 2;
    const py = startY + frontHdrH + 10;
    doc.roundedRect(px, py, photoSize, photoSize + 6, 4).fillColor('#EDEEF1').fill().strokeColor(palette.accent).lineWidth(0.8).stroke();
    if (photoBuf) {
      try {
        doc.image(photoBuf, px + 1, py + 1, { fit: [photoSize - 2, photoSize + 4], align: 'center', valign: 'center' });
      } catch {
        doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(13).text(card.studentName.slice(0, 2).toUpperCase(), px, py + 22, { width: photoSize, align: 'center' });
      }
    } else {
      doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(13).text(card.studentName.slice(0, 2).toUpperCase(), px, py + 22, { width: photoSize, align: 'center' });
    }

    const ty = py + photoSize + 14;
    doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(9.5).text(card.studentName, startX + 10, ty, { width: cardW - 20, align: 'center' });
    doc.fillColor(palette.sub).font('Courier-Bold').fontSize(7.5).text(card.studentCode, startX + 10, ty + 14, { width: cardW - 20, align: 'center' });
    doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(6.8).text(card.primaryCourseTitle || 'Computer Training Program', startX + 10, ty + 30, { width: cardW - 20, align: 'center' });
    if (card.batchName) {
      doc.fillColor(palette.sub).font('Helvetica').fontSize(6).text(`Batch: ${card.batchName}`, startX + 10, ty + 48, { width: cardW - 20, align: 'center' });
    }
    doc.fillColor(palette.sub).font('Helvetica').fontSize(5.8).text(`Adm: ${card.admissionNumber || '—'}`, startX + 10, startY + cardH - 34);
    doc.text(`Valid: ${card.validUntil.slice(0, 10)}`, startX + 10, startY + cardH - 24);
    doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(5.8).text('Auth. Signatory', startX + cardW - 64, startY + cardH - 24, { width: 54, align: 'right' });
  } else {
    const px = startX + 12;
    const py = startY + frontHdrH + 10;
    const pw = 54;
    const ph = 64;
    doc.roundedRect(px, py, pw, ph, 4).fillColor('#EDEEF1').fill().strokeColor(palette.accent).lineWidth(0.9).stroke();
    if (photoBuf) {
      try {
        doc.image(photoBuf, px + 1, py + 1, { fit: [pw - 2, ph - 2], align: 'center', valign: 'center' });
      } catch {
        doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(14).text(card.studentName.slice(0, 2).toUpperCase(), px, py + 24, { width: pw, align: 'center' });
      }
    } else {
      doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(14).text(card.studentName.slice(0, 2).toUpperCase(), px, py + 24, { width: pw, align: 'center' });
    }

    const tx = px + pw + 12;
    const tw = cardW - pw - 32;
    doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(10).text(card.studentName, tx, py, { width: tw, ellipsis: true });
    doc.fillColor('#142B50').font('Courier-Bold').fontSize(8).text(`ID: ${card.studentCode}`, tx, py + 14, { width: tw });
    doc.fillColor(palette.sub).font('Helvetica').fontSize(6.8).text(`Course: ${card.primaryCourseTitle || 'Training Track'}`, tx, py + 27, { width: tw });
    if (card.batchName) {
      doc.text(`Batch: ${card.batchName}`, tx, py + 43, { width: tw });
    }
    doc.text(`Admission: ${card.admissionNumber || '—'}`, tx, py + 54, { width: tw });

    doc.moveTo(startX + 10, startY + cardH - 22).lineTo(startX + cardW - 10, startY + cardH - 22).strokeColor('#E2E4EA').lineWidth(0.5).stroke();
    doc.fillColor(palette.sub).font('Helvetica').fontSize(6).text(`Issued: ${card.issueDate.slice(0, 10)}  •  Valid Until: ${card.validUntil.slice(0, 10)}`, startX + 12, startY + cardH - 16);
    doc.fillColor(palette.ink).font('Helvetica-Bold').fontSize(6).text('Authorized Signatory', startX + cardW - 86, startY + cardH - 16, { width: 74, align: 'right' });
  }
  doc.restore();

  // BACK CARD
  doc.save();
  doc.roundedRect(backX, backY, cardW, cardH, 8).fillColor(palette.cardBg).fill().strokeColor(palette.border).lineWidth(1).stroke();
  doc.roundedRect(backX, backY, cardW, 24, 8).fillColor(palette.headerBg).fill();
  doc.rect(backX, backY + 16, cardW, 8).fillColor(palette.headerBg).fill();
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(6.8).text('STUDENT CARD VERIFICATION', backX + 8, backY + 8, { width: cardW - 16, align: 'center' });

  const qrSize = isVertical ? 82 : 66;
  const qx = isVertical ? backX + (cardW - qrSize) / 2 : backX + 14;
  const qy = isVertical ? backY + 34 : backY + 36;
  doc.image(qrBuffer, qx, qy, { width: qrSize, height: qrSize });

  if (isVertical) {
    const infoY = qy + qrSize + 10;
    doc.fillColor(palette.ink).font('Courier-Bold').fontSize(7.5).text(card.studentCode, backX + 10, infoY, { width: cardW - 20, align: 'center' });
    doc.fillColor(palette.sub).font('Helvetica').fontSize(6).text(`Card No: ${card.cardNumber}`, backX + 10, infoY + 12, { width: cardW - 20, align: 'center' });
    doc.text(`Institute Helpline: ${INSTITUTE_CONTACT_PHONE}`, backX + 10, infoY + 24, { width: cardW - 20, align: 'center' });
    if (card.emergencyContact) {
      doc.text(`Emergency: ${card.emergencyContact}`, backX + 10, infoY + 36, { width: cardW - 20, align: 'center' });
    }
    doc.text('Scan QR to verify student enrollment & validity online. Property of Bright Future Computer Training Centre.', backX + 10, backY + cardH - 42, {
      width: cardW - 20,
      align: 'center',
      lineGap: 1.5,
    });
  } else {
    const ix = qx + qrSize + 12;
    const iw = cardW - qrSize - 34;
    doc.fillColor(palette.ink).font('Courier-Bold').fontSize(8).text(`ID: ${card.studentCode}`, ix, backY + 36, { width: iw });
    doc.fillColor(palette.sub).font('Helvetica').fontSize(6.5).text(`Card No: ${card.cardNumber}`, ix, backY + 49, { width: iw });
    doc.text(`Helpline: ${INSTITUTE_CONTACT_PHONE}`, ix, backY + 61, { width: iw });
    if (card.emergencyContact) {
      doc.text(`Emergency: ${card.emergencyContact}`, ix, backY + 73, { width: iw });
    }
    if (card.instituteAddress) {
      doc.text(card.instituteAddress, ix, backY + 85, { width: iw, ellipsis: true });
    }
    doc.text('Scan QR code to verify card status & validity online. If found, please return to the institute office.', backX + 12, backY + cardH - 30, {
      width: cardW - 24,
      lineGap: 1.5,
    });
  }
  doc.restore();

  doc
    .fillColor('#747B86')
    .font('Helvetica')
    .fontSize(8.5)
    .text(
      `Verification URL: ${card.verifyUrl}`,
      48,
      startY + cardH + 26,
      { width: pageWidth }
    );

  doc.end();
}

export interface CertificatePdfPayload {
  certificateCode: string;
  studentName: string;
  studentCode: string;
  courseTitle: string;
  issueDate: string;
  gradeRemark: string;
  verifyUrl: string;
}

export async function streamCertificatePdf(res: Response, cert: CertificatePdfPayload): Promise<void> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margins: { top: 40, bottom: 40, left: 48, right: 48 },
    info: {
      Title: `Certificate ${cert.certificateCode} — ${INSTITUTE_NAME}`,
      Author: INSTITUTE_NAME,
      Subject: `${cert.courseTitle} Completion Certificate`,
      Creator: `${INSTITUTE_NAME} Examination & Certification Desk`,
    },
    autoFirstPage: true,
  });

  const safeCode = cert.certificateCode.replace(/[^a-zA-Z0-9._-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Certificate_${safeCode}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');

  doc.pipe(res);

  const w = doc.page.width;
  const h = doc.page.height;

  // Ivory canvas + Royal Blue & Gold Double Border
  doc.rect(0, 0, w, h).fillColor('#FAF9F5').fill();
  doc.rect(24, 24, w - 48, h - 48).strokeColor('#142B50').lineWidth(3).stroke();
  doc.rect(32, 32, w - 64, h - 64).strokeColor('#D6AD55').lineWidth(1.5).stroke();

  // Header Crest
  doc.roundedRect(w / 2 - 28, 52, 56, 44, 8).fillColor('#142B50').fill().strokeColor('#D6AD55').lineWidth(1.5).stroke();
  doc.fillColor('#D6AD55').font('Helvetica-Bold').fontSize(18).text('BF', w / 2 - 28, 66, { width: 56, align: 'center' });

  doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(16).text(INSTITUTE_NAME.toUpperCase(), 60, 110, { width: w - 120, align: 'center' });
  doc.fillColor('#747B86').font('Helvetica').fontSize(9.5).text(`CONTACT: ${INSTITUTE_CONTACT_PHONE}`, 60, 132, { width: w - 120, align: 'center' });

  doc.fillColor('#D6AD55').font('Helvetica-Bold').fontSize(26).text('CERTIFICATE OF COMPLETION', 60, 168, { width: w - 120, align: 'center' });

  doc.fillColor('#252A32').font('Helvetica').fontSize(12).text('This is to certify that', 60, 218, { width: w - 120, align: 'center' });
  doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(28).text(cert.studentName, 60, 244, { width: w - 120, align: 'center' });
  doc.fillColor('#747B86').font('Courier-Bold').fontSize(11).text(`Student ID: ${cert.studentCode}`, 60, 282, { width: w - 120, align: 'center' });

  doc
    .fillColor('#252A32')
    .font('Helvetica')
    .fontSize(12.5)
    .text('has successfully completed the structured training requirements, practical coursework, and assessment for', 90, 316, {
      width: w - 180,
      align: 'center',
    });

  doc.fillColor('#0B1930').font('Helvetica-Bold').fontSize(22).text(cert.courseTitle, 70, 348, { width: w - 140, align: 'center' });
  doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(11).text(`Result / Remark: ${cert.gradeRemark}`, 70, 384, { width: w - 140, align: 'center' });

  const qrBuf = await QRCode.toBuffer(cert.verifyUrl, {
    width: 180,
    margin: 1,
    color: { dark: '#142B50', light: '#FAF9F5' },
  });
  doc.image(qrBuf, 64, h - 146, { width: 78, height: 78 });
  doc.fillColor('#747B86').font('Courier').fontSize(8.5).text(`Cert Code: ${cert.certificateCode}`, 152, h - 124);
  doc.font('Helvetica').fontSize(8.5).text(`Issued Date: ${cert.issueDate.slice(0, 10)}`, 152, h - 108);
  doc.fontSize(7.5).text('Scan QR to verify authenticity online', 152, h - 92);

  doc.moveTo(w - 230, h - 94).lineTo(w - 72, h - 94).strokeColor('#142B50').lineWidth(1).stroke();
  doc.fillColor('#142B50').font('Helvetica-Bold').fontSize(10).text('Authorized Signatory', w - 230, h - 84, { width: 158, align: 'center' });
  doc.fillColor('#747B86').font('Helvetica').fontSize(8).text(INSTITUTE_NAME, w - 230, h - 70, { width: 158, align: 'center' });

  doc.end();
}
