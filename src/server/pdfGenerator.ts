import PDFDocument from 'pdfkit';
import type { Response } from 'express';

import type { NotebookChapterData } from '../shared/types';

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
      Title: `${note.title} — BALIXA STUDIO`,
      Author: 'BALIXA STUDIO',
      Subject: note.courseTitle,
      Creator: 'BALIXA STUDIO Learning Platform',
    },
    autoFirstPage: true,
    bufferPages: true,
  });

  const safeFile = note.title.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'balixa-notes';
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

  // Top Header Brand Block
  doc
    .rect(doc.page.margins.left, 44, pageWidth, 64)
    .fillColor('#0B0B0B')
    .fill();

  // Subtle geometric B emblem + three concentric arcs inside PDF header
  doc.save();
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text('B', doc.page.margins.left + 18, 63);
  doc.strokeColor('#737373').lineWidth(0.9);
  const bx = doc.page.margins.left + 32;
  doc.path(`M ${bx + 7} 62 A 12 12 0 0 1 ${bx + 7} 84`).stroke();
  doc.path(`M ${bx + 11} 60 A 15 15 0 0 1 ${bx + 11} 86`).stroke();
  doc.path(`M ${bx + 15} 58 A 18 18 0 0 1 ${bx + 15} 88`).stroke();
  doc.restore();

  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(11)
    .text('BALIXA STUDIO', doc.page.margins.left + 64, 58);

  doc
    .fillColor('#A3A3A3')
    .font('Helvetica')
    .fontSize(8.5)
    .text('CREATE  •  LEARN  •  INNOVATE', doc.page.margins.left + 64, 75);

  doc
    .fillColor('#D4D4D4')
    .font('Helvetica')
    .fontSize(8.5)
    .text(`v${note.version}  |  ${note.scope.toUpperCase()} NOTES`, doc.page.margins.left, 68, {
      width: pageWidth - 18,
      align: 'right',
    });

  doc.y = 128;

  // Title & Metadata
  doc
    .fillColor('#111111')
    .font('Helvetica-Bold')
    .fontSize(20)
    .text(note.title, { width: pageWidth });

  doc.moveDown(0.35);

  const metaParts = [note.courseTitle];
  if (note.moduleTitle) metaParts.push(note.moduleTitle);
  if (note.lessonTitle) metaParts.push(note.lessonTitle);
  metaParts.push(`Updated ${note.updatedAt.slice(0, 10)}`);

  doc
    .fillColor('#525252')
    .font('Helvetica')
    .fontSize(9.5)
    .text(metaParts.join('  •  '), { width: pageWidth });

  doc.moveDown(0.6);
  doc
    .moveTo(doc.page.margins.left, doc.y)
    .lineTo(doc.page.margins.left + pageWidth, doc.y)
    .strokeColor('#D4D4D4')
    .lineWidth(0.75)
    .stroke();
  doc.moveDown(1);

  // Parse Markdown blocks cleanly with orphan/widow and code-block grouping
  const effectiveMarkdown = buildCombinedMarkdown(note);
  const lines = effectiveMarkdown.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // consume closing fence
      const codeText = codeLines.join('\n') || ' ';
      doc.font('Courier').fontSize(9);
      const textHeight = doc.heightOfString(codeText, { width: pageWidth - 24 });
      const boxHeight = Math.min(textHeight + 24, maxBottomY() - doc.page.margins.top - 20);
      ensureSpace(boxHeight + 12);

      const startY = doc.y;
      doc
        .rect(doc.page.margins.left, startY, pageWidth, textHeight + 20)
        .fillColor('#F5F5F5')
        .fill()
        .strokeColor('#D4D4D4')
        .lineWidth(0.75)
        .stroke();

      doc
        .fillColor('#171717')
        .font('Courier')
        .fontSize(9)
        .text(codeText, doc.page.margins.left + 12, startY + 10, {
          width: pageWidth - 24,
          lineGap: 2,
        });
      doc.y = startY + textHeight + 28;
      continue;
    }

    // Headings (keep heading + next paragraph together)
    if (line.startsWith('### ')) {
      const heading = line.slice(4).trim();
      ensureSpace(48);
      doc.moveDown(0.5);
      doc.fillColor('#111111').font('Helvetica-Bold').fontSize(12.5).text(heading, { width: pageWidth });
      doc.moveDown(0.3);
      i++;
      continue;
    }

    if (line.startsWith('## ')) {
      const heading = line.slice(3).trim();
      ensureSpace(56);
      doc.moveDown(0.7);
      doc.fillColor('#0A0A0A').font('Helvetica-Bold').fontSize(14.5).text(heading, { width: pageWidth });
      doc.moveDown(0.35);
      i++;
      continue;
    }

    if (line.startsWith('# ')) {
      const heading = line.slice(2).trim();
      ensureSpace(64);
      doc.moveDown(0.8);
      doc.fillColor('#0A0A0A').font('Helvetica-Bold').fontSize(16.5).text(heading, { width: pageWidth });
      doc.moveDown(0.4);
      i++;
      continue;
    }

    // Bullet list item
    if (line.trim().startsWith('- ') || line.trim().startsWith('* ')) {
      const itemText = line.trim().slice(2).trim();
      doc.font('Helvetica').fontSize(10.5);
      const h = doc.heightOfString(itemText, { width: pageWidth - 18, lineGap: 3 });
      ensureSpace(h + 8);
      const yPos = doc.y;
      doc.fillColor('#171717').text('•', doc.page.margins.left + 4, yPos);
      doc.text(itemText, doc.page.margins.left + 18, yPos, { width: pageWidth - 18, lineGap: 3 });
      doc.moveDown(0.25);
      i++;
      continue;
    }

    // Table block (pipe-delimited)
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
            .fillColor(rIdx === 0 ? '#171717' : rIdx % 2 === 1 ? '#FAFAFA' : '#FFFFFF')
            .fill()
            .strokeColor('#E5E5E5')
            .lineWidth(0.5)
            .stroke();

          row.forEach((cell, cIdx) => {
            doc
              .fillColor(rIdx === 0 ? '#FFFFFF' : '#171717')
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

    // Standard paragraph
    doc.font('Helvetica').fontSize(10.5);
    const paraH = doc.heightOfString(line, { width: pageWidth, lineGap: 3.5 });
    ensureSpace(Math.min(paraH + 8, 90));
    doc.fillColor('#262626').text(line, { width: pageWidth, lineGap: 3.5 });
    doc.moveDown(0.35);
    i++;
  }

  // Optional attached code snippet section
  if (note.codeExample && note.codeExample.trim()) {
    doc.font('Courier').fontSize(9);
    const codeH = doc.heightOfString(note.codeExample, { width: pageWidth - 24 });
    ensureSpace(Math.min(codeH + 64, 240));
    doc.moveDown(0.6);
    doc.fillColor('#111111').font('Helvetica-Bold').fontSize(12).text(`Reference Code (${note.codeLanguage || 'code'})`);
    doc.moveDown(0.35);
    const startY = doc.y;
    doc
      .rect(doc.page.margins.left, startY, pageWidth, codeH + 20)
      .fillColor('#F5F5F5')
      .fill()
      .strokeColor('#D4D4D4')
      .lineWidth(0.75)
      .stroke();
    doc
      .fillColor('#171717')
      .font('Courier')
      .fontSize(9)
      .text(note.codeExample, doc.page.margins.left + 12, startY + 10, {
        width: pageWidth - 24,
        lineGap: 2,
      });
    doc.y = startY + codeH + 26;
  }

  // Add subtle A4 page footers on all buffered pages
  const range = doc.bufferedPageRange();
  for (let p = 0; p < range.count; p++) {
    doc.switchToPage(range.start + p);
    doc
      .fillColor('#737373')
      .font('Helvetica')
      .fontSize(8)
      .text(
        `BALIXA STUDIO  •  ${note.courseTitle}`,
        doc.page.margins.left,
        doc.page.height - 34,
        { width: pageWidth / 2, lineBreak: false }
      );
    doc.text(
      `Page ${p + 1} of ${range.count}`,
      doc.page.margins.left + pageWidth / 2,
      doc.page.height - 34,
      { width: pageWidth / 2, align: 'right', lineBreak: false }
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
      Title: `Fee Receipt ${receipt.receiptNumber} — BALIXA STUDIO`,
      Author: 'BALIXA STUDIO',
      Subject: `Official Fee Receipt for ${receipt.studentCode}`,
      Creator: 'BALIXA STUDIO Financial Ledger',
    },
    autoFirstPage: true,
  });

  const safeNum = receipt.receiptNumber.replace(/[^a-zA-Z0-9._-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="BALIXA_Receipt_${safeNum}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');

  doc.pipe(res);

  const left = doc.page.margins.left;
  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  // Monochrome Obsidian Header Banner
  doc.rect(left, 44, pageWidth, 72).fillColor('#0B0B0C').fill();

  doc.save();
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text('B', left + 20, 66);
  doc.strokeColor('#8A8E96').lineWidth(1);
  const bx = left + 35;
  doc.path(`M ${bx + 7} 64 A 12 12 0 0 1 ${bx + 7} 86`).stroke();
  doc.path(`M ${bx + 11} 62 A 15 15 0 0 1 ${bx + 11} 88`).stroke();
  doc.restore();

  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(13).text('BALIXA STUDIO', left + 64, 62);
  doc.fillColor('#BFC3C9').font('Helvetica').fontSize(8.5).text('CREATE  •  LEARN  •  INNOVATE', left + 64, 80);

  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(11)
    .text('OFFICIAL FEE RECEIPT', left, 60, { width: pageWidth - 20, align: 'right' });
  doc
    .fillColor('#D4D4D8')
    .font('Courier-Bold')
    .fontSize(10)
    .text(receipt.receiptNumber, left, 78, { width: pageWidth - 20, align: 'right' });

  doc.y = 140;

  // Student & Transaction Metadata Grid
  doc
    .rect(left, doc.y, pageWidth, 108)
    .fillColor('#FAFAFA')
    .fill()
    .strokeColor('#D4D4D8')
    .lineWidth(0.8)
    .stroke();

  const boxTop = doc.y + 14;
  const halfW = pageWidth / 2 - 20;

  doc.fillColor('#71717A').font('Helvetica-Bold').fontSize(8).text('STUDENT DETAILS', left + 16, boxTop);
  doc.fillColor('#111111').font('Helvetica-Bold').fontSize(11).text(receipt.studentName, left + 16, boxTop + 14, { width: halfW });
  doc.fillColor('#3F3F46').font('Courier').fontSize(9.5).text(`Student ID: ${receipt.studentCode}`, left + 16, boxTop + 32, { width: halfW });
  doc
    .fillColor('#52525B')
    .font('Helvetica')
    .fontSize(8.5)
    .text(`Enrolled Tracks: ${receipt.coursesSummary || 'Assigned Courses'}`, left + 16, boxTop + 48, {
      width: halfW,
    });

  const rightX = left + pageWidth / 2 + 12;
  doc.fillColor('#71717A').font('Helvetica-Bold').fontSize(8).text('PAYMENT VERIFICATION', rightX, boxTop);
  doc.fillColor('#111111').font('Helvetica').fontSize(9.5).text(`Payment Date: ${receipt.paidAt.slice(0, 10)}`, rightX, boxTop + 14);
  doc.text(`Method: ${receipt.paymentMethod.replace('_', ' ').toUpperCase()}`, rightX, boxTop + 30);
  doc.font('Courier').text(`Reference: ${receipt.referenceNo || 'OFFLINE-DESK'}`, rightX, boxTop + 46, { width: halfW });
  doc.font('Helvetica').fontSize(8.5).fillColor('#52525B').text(`Verified: ${receipt.verifiedAt.slice(0, 10)} by ${receipt.verifiedBy}`, rightX, boxTop + 64, {
    width: halfW,
  });

  doc.y = boxTop + 114;

  // Ledger Breakdown Table
  doc.fillColor('#111111').font('Helvetica-Bold').fontSize(11).text('Financial Ledger Breakdown', left, doc.y);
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
      .fillColor(r.highlight ? '#111114' : idx % 2 === 0 ? '#FFFFFF' : '#F4F4F5')
      .fill()
      .strokeColor('#E4E4E7')
      .lineWidth(0.6)
      .stroke();

    doc
      .fillColor(r.highlight ? '#FFFFFF' : '#18181B')
      .font(r.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(9.5)
      .text(r.label, left + 14, ry + 10, { width: pageWidth - 190 });

    doc
      .fillColor(r.highlight ? '#FFFFFF' : '#09090B')
      .font(r.bold ? 'Courier-Bold' : 'Courier')
      .fontSize(10)
      .text(r.value, left + pageWidth - 170, ry + 9, { width: 156, align: 'right' });

    doc.y = ry + rowH;
  });

  if (receipt.remark) {
    doc.moveDown(1);
    doc.fillColor('#52525B').font('Helvetica-Bold').fontSize(8.5).text('VERIFIER REMARKS:');
    doc.moveDown(0.2);
    doc.fillColor('#27272A').font('Helvetica').fontSize(9.5).text(receipt.remark, { width: pageWidth });
  }

  doc.moveDown(2.2);
  doc
    .moveTo(left, doc.y)
    .lineTo(left + pageWidth, doc.y)
    .strokeColor('#D4D4D8')
    .lineWidth(0.6)
    .stroke();
  doc.moveDown(0.8);

  doc
    .fillColor('#52525B')
    .font('Helvetica')
    .fontSize(8.5)
    .text(
      'This is an electronically verified BALIXA STUDIO fee receipt generated directly from the authoritative financial ledger. Only admin-verified transactions reduce your outstanding fee balance.',
      left,
      doc.y,
      { width: pageWidth, lineGap: 3 }
    );

  doc
    .fillColor('#71717A')
    .font('Helvetica')
    .fontSize(8)
    .text(`BALIXA STUDIO Official Receipt  •  ${receipt.receiptNumber}`, left, doc.page.height - 36, {
      width: pageWidth,
      align: 'center',
    });

  doc.end();
}

