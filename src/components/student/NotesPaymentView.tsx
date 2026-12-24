import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  Lock,
  QrCode,
  Upload,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import { calculateBundlePricing, filterDroppedProjectFiles, STANDARD_NOTE_PRICE_INR } from '../../shared/rules';
import type { CourseItem, NoteItem, PaymentRecord, StudentNoteState } from '../../shared/types';
import { MarkdownViewer } from '../MarkdownViewer';
import { ModalPortal } from '../ModalPortal';
import { HandwrittenNotebookViewer } from './HandwrittenNotebookViewer';

interface NotesPaymentViewProps {
  courses: CourseItem[];
  initialCourseFilter?: number | null;
  contentRevision?: number;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

interface QrCheckoutData {
  courseId: number;
  purchaseType: 'note' | 'course_bundle';
  noteId?: number;
  upiId: string;
  payeeName: string;
  amountInr: number;
  label: string;
  upiUri: string;
  qrDataUrl: string;
}

export const NotesPaymentView: React.FC<NotesPaymentViewProps> = ({
  courses,
  initialCourseFilter = null,
  contentRevision = 1,
  onNotify,
}) => {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [courseFilter, setCourseFilter] = useState<string>(
    initialCourseFilter ? String(initialCourseFilter) : 'all'
  );
  const [accessFilter, setAccessFilter] = useState<'all' | 'unlocked' | 'locked'>('all');

  // Online Reader & PDF Preview
  const [readingNote, setReadingNote] = useState<NoteItem | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfPreviewTitle, setPdfPreviewTitle] = useState('');
  const [busyPdfId, setBusyPdfId] = useState<number | null>(null);

  // UPI QR Checkout Modal
  const [checkout, setCheckout] = useState<QrCheckoutData | null>(null);
  const [utr, setUtr] = useState('');
  const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [submittedAmount, setSubmittedAmount] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreviewUrl, setScreenshotPreviewUrl] = useState<string | null>(null);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [notesRes, payRes] = await Promise.all([
        apiJson<{ notes: NoteItem[] }>('/api/student/notes'),
        apiJson<{ payments: PaymentRecord[] }>('/api/student/payments'),
      ]);
      setNotes(notesRes.notes);
      setPayments(payRes.payments);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load notes.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentRevision]);

  useEffect(() => {
    if (initialCourseFilter) setCourseFilter(String(initialCourseFilter));
  }, [initialCourseFilter]);

  useEffect(() => {
    return () => {
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

  useEffect(() => {
    if (!screenshotFile) {
      setScreenshotPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(screenshotFile);
    setScreenshotPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [screenshotFile]);

  const filteredNotes = useMemo(() => {
    return notes.filter((n) => {
      if (courseFilter !== 'all' && String(n.course_id) !== courseFilter) return false;
      if (accessFilter === 'unlocked' && !n.unlocked) return false;
      if (accessFilter === 'locked' && n.unlocked) return false;
      return true;
    });
  }, [notes, courseFilter, accessFilter]);

  const courseBundles = useMemo(() => {
    return courses
      .map((c) => {
        const courseNotes = notes.filter((n) => n.course_id === c.id && n.is_paid === 1);
        if (courseNotes.length === 0) return null;
        const allUnlocked = courseNotes.every((n) => n.unlocked);
        const pendingBundle = courseNotes.some((n) => n.pending_payment);
        const pricing = calculateBundlePricing(courseNotes.map((n) => n.price_inr || STANDARD_NOTE_PRICE_INR));
        return {
          course: c,
          pricing,
          allUnlocked,
          pendingBundle,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [courses, notes]);

  const handlePdfAction = async (note: NoteItem, mode: 'preview' | 'download') => {
    setBusyPdfId(note.id);
    try {
      const { blob, filename } = await apiBlob(
        `/api/student/notes/${note.id}/pdf?disposition=${mode === 'preview' ? 'inline' : 'attachment'}`
      );
      const url = URL.createObjectURL(blob);
      if (mode === 'preview') {
        if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
        setPdfPreviewUrl(url);
        setPdfPreviewTitle(note.title);
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = filename || `${note.title.replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        onNotify('PDF downloaded.', 'ok');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to fetch PDF.', 'err');
    } finally {
      setBusyPdfId(null);
    }
  };

  const handleNoteStateUpdated = (noteId: number, nextState: StudentNoteState) => {
    setNotes((prev) => prev.map((n) => (n.id === noteId ? { ...n, student_state: nextState } : n)));
    setReadingNote((prev) => (prev && prev.id === noteId ? { ...prev, student_state: nextState } : prev));
  };

  const openQrCheckout = async (courseId: number, purchaseType: 'note' | 'course_bundle', noteId?: number) => {
    setPaymentError(null);
    try {
      const res = await apiJson<Omit<QrCheckoutData, 'courseId' | 'purchaseType' | 'noteId'>>(
        '/api/student/payments/qr',
        {
          method: 'POST',
          body: JSON.stringify({ courseId, purchaseType, noteId }),
        }
      );
      setCheckout({
        courseId,
        purchaseType,
        noteId,
        ...res,
      });
      setSubmittedAmount(String(res.amountInr));
      setUtr('');
      setPaidAt(new Date().toISOString().slice(0, 16));
      setScreenshotFile(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not generate UPI QR.', 'err');
    }
  };

  const handleScreenshotSelection = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const { accepted, rejectedReasons } = filterDroppedProjectFiles(Array.from(files), 'image', 1);
    if (rejectedReasons.length > 0) {
      setPaymentError(rejectedReasons[0]);
      return;
    }
    if (accepted[0]) {
      setPaymentError(null);
      setScreenshotFile(accepted[0]);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkout) return;
    setPaymentError(null);
    if (!screenshotFile) {
      setPaymentError('Please upload your UPI payment screenshot (JPG, PNG, or WEBP).');
      return;
    }

    setSubmittingPayment(true);
    try {
      const fd = new FormData();
      fd.append('courseId', String(checkout.courseId));
      fd.append('purchaseType', checkout.purchaseType);
      if (checkout.noteId) fd.append('noteId', String(checkout.noteId));
      fd.append('utr', utr.trim());
      fd.append('submittedAmount', submittedAmount.trim());
      fd.append('paidAt', paidAt);
      fd.append('screenshot', screenshotFile);

      await apiJson('/api/student/payments', {
        method: 'POST',
        body: fd,
      });
      onNotify('Payment submitted for manual admin verification.', 'ok');
      setCheckout(null);
      await loadData();
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Payment submission failed.');
    } finally {
      setSubmittingPayment(false);
    }
  };

  return (
    <div className="space-y-8 bx-panel-enter">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50]">Notes & PDF Library</h1>
          <p className="text-sm text-[#747B86] mt-1">
            Read study material online, download genuine A4 PDFs, or unlock paid module notes via verified UPI payment.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            aria-label="Filter notes by course"
            className="neu-input px-3.5 py-2 rounded-xl text-xs"
          >
            <option value="all">All Assigned Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.title}
              </option>
            ))}
          </select>

          <div className="neu-inset flex items-center gap-1 p-1 rounded-xl">
            {(['all', 'unlocked', 'locked'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setAccessFilter(tab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-all ${
                  accessFilter === tab ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Full-Course Bundle 20% Discount Cards */}
      {courseBundles.some((b) => !b.allUnlocked) && (
        <section className="space-y-3">
          <h2 className="text-xs font-mono tracking-[0.18em] text-[#747B86]">
            FULL-COURSE PDF BUNDLES (20% DISCOUNT)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {courseBundles
              .filter((b) => !b.allUnlocked)
              .map(({ course, pricing, pendingBundle }) => (
                <div
                  key={course.id}
                  className="neu-card rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <p className="text-xs font-mono text-[#747B86]">
                      {pricing.noteCount} paid {pricing.noteCount === 1 ? 'note' : 'notes'} · Save ₹{pricing.discountInr}
                    </p>
                    <h3 className="mt-1 font-display text-base font-semibold text-[#142B50]">
                      {course.title} Bundle
                    </h3>
                    <div className="mt-2 flex items-baseline gap-2.5">
                      <span className="font-mono text-xl font-bold text-[#142B50] tabular-nums">
                        ₹{pricing.bundlePriceInr}
                      </span>
                      <span className="font-mono text-xs text-[#747B86] line-through tabular-nums">
                        ₹{pricing.regularTotalInr}
                      </span>
                    </div>
                  </div>

                  {pendingBundle ? (
                    <span className="neu-inset rounded-xl px-3 py-2 inline-flex items-center gap-1.5 text-xs text-[#142B50]">
                      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      Payment Pending Verification
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openQrCheckout(course.id, 'course_bundle')}
                      className="neu-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold"
                    >
                      <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                      Unlock Full Bundle · ₹{pricing.bundlePriceInr}
                    </button>
                  )}
                </div>
              ))}
          </div>
        </section>
      )}

      {/* Notes List */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-44 rounded-2xl neu-card-static animate-pulse" />
          ))}
        </div>
      ) : filteredNotes.length === 0 ? (
        <div className="neu-card-static rounded-2xl p-10 text-center text-sm text-[#747B86]">
          No notes match this filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredNotes.map((note) => (
            <article
              key={note.id}
              className="neu-card rounded-2xl p-6 flex flex-col justify-between gap-5"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#747B86] mb-2">
                  <span>
                    {note.course_title} · {note.scope}
                  </span>
                  <span className="font-mono font-semibold text-[#142B50] tabular-nums">
                    {note.is_paid === 0
                      ? 'Free'
                      : note.unlocked
                        ? 'Unlocked'
                        : note.pending_payment
                          ? 'Pending Verification'
                          : `₹${note.price_inr}`}
                  </span>
                </div>

                <h3 className="font-display text-lg font-semibold text-[#142B50]">{note.title}</h3>
                <p className="mt-1.5 text-sm text-[#747B86] leading-relaxed">{note.description}</p>
                <p className="mt-3 text-[11px] font-mono text-[#747B86]">
                  v{note.version} · Updated {formatDateShort(note.updated_at)}
                  {note.unlocked && note.notebook_data
                    ? ` · ${note.notebook_data.pages?.length || 1} pages · ${note.student_state?.bookmarks?.length || 0} bookmarked`
                    : ''}
                </p>
              </div>

              <div className="pt-4 border-t border-[#DDE1EA] flex flex-wrap items-center gap-2.5">
                {note.unlocked ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setReadingNote(note)}
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium"
                    >
                      <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      {note.notebook_data ? 'Open Notebook' : 'Read Online'}
                    </button>
                    <button
                      type="button"
                      disabled={busyPdfId === note.id}
                      onClick={() => handlePdfAction(note, 'preview')}
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      View PDF
                    </button>
                    <button
                      type="button"
                      disabled={busyPdfId === note.id}
                      onClick={() => handlePdfAction(note, 'download')}
                      className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold ml-auto"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      {busyPdfId === note.id ? 'Preparing...' : 'Download PDF'}
                    </button>
                  </>
                ) : note.pending_payment ? (
                  <span className="neu-inset rounded-xl px-3 py-2 inline-flex items-center gap-2 text-xs text-[#142B50]">
                    <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Payment submitted. Awaiting admin UPI verification.
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => openQrCheckout(note.course_id, 'note', note.id)}
                    className="neu-btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold"
                  >
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    Purchase PDF Access · ₹{note.price_inr}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Payment History Table */}
      <section className="space-y-3">
        <h2 className="text-xs font-mono tracking-[0.18em] text-[#747B86]">MY PAYMENT HISTORY</h2>
        <div className="neu-card-static rounded-2xl overflow-hidden">
          {payments.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#747B86]">
              No UPI payment submissions recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#DDE1EA] bg-[#F6F5F1] text-[#747B86]">
                    <th className="px-4 py-3 font-medium">Resource</th>
                    <th className="px-4 py-3 font-medium">UTR / Ref</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                    <th className="px-4 py-3 font-medium">Paid At</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Remark</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id} className="border-b border-[#DDE1EA] last:border-b-0 hover:bg-[#F6F5F1]/60">
                      <td className="px-4 py-3 text-[#142B50] font-medium">
                        {p.purchase_type === 'course_bundle'
                          ? `${p.course_title} (Full Bundle)`
                          : p.note_title || p.course_title}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#252A32]">{p.utr}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-[#142B50] text-right tabular-nums">₹{p.amount_inr}</td>
                      <td className="px-4 py-3 font-mono text-[#747B86] tabular-nums">
                        {formatDateShort(p.paid_at)}
                      </td>
                      <td className="px-4 py-3 capitalize font-semibold text-[#142B50]">
                        {p.status === 'approved' ? 'Approved' : p.status === 'rejected' ? 'Rejected' : 'Pending'}
                      </td>
                      <td className="px-4 py-3 text-[#747B86]">{p.admin_remark || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Online Note Reader Modal */}
      {readingNote && readingNote.notebook_data ? (
        <HandwrittenNotebookViewer
          note={readingNote}
          onClose={() => setReadingNote(null)}
          onDownloadPdf={() => handlePdfAction(readingNote, 'download')}
          onStateUpdated={handleNoteStateUpdated}
          onNotify={onNotify}
        />
      ) : readingNote ? (
        <ModalPortal>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reader-title"
          className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
        >
          <div className="liquid-glass-floating bx-modal-enter w-full max-w-3xl rounded-3xl p-6 sm:p-8 my-auto space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-[#DDE1EA] pb-4">
              <div>
                <p className="text-xs font-mono text-[#747B86]">
                  {readingNote.course_title} · v{readingNote.version}
                </p>
                <h3 id="reader-title" className="font-display text-xl font-bold text-[#142B50] mt-1">
                  {readingNote.title}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePdfAction(readingNote, 'download')}
                  className="neu-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download A4 PDF
                </button>
                <button
                  type="button"
                  onClick={() => setReadingNote(null)}
                  aria-label="Close note reader"
                  className="neu-btn-secondary p-2 rounded-xl"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="max-h-[65vh] overflow-y-auto pr-2">
              <MarkdownViewer content={readingNote.content_markdown} />
            </div>
          </div>
        </div>
        </ModalPortal>
      ) : null}

      {/* Embedded Genuine PDF Preview Modal */}
      {pdfPreviewUrl && (
        <ModalPortal>
        <div
          role="dialog"
          aria-modal="true"
          aria-label={pdfPreviewTitle}
          className="fixed inset-0 z-[80] liquid-glass-backdrop flex flex-col p-4"
        >
          <div className="max-w-5xl w-full mx-auto flex items-center justify-between gap-4 pb-3 bg-white/95 px-4 py-2.5 rounded-t-2xl border border-[#DDE1EA]">
            <div className="flex items-center gap-2.5 text-[#142B50]">
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span className="text-sm font-semibold">{pdfPreviewTitle} — A4 PDF</span>
            </div>
            <button
              type="button"
              onClick={() => {
                URL.revokeObjectURL(pdfPreviewUrl);
                setPdfPreviewUrl(null);
              }}
              aria-label="Close PDF preview"
              className="neu-btn-secondary px-3.5 py-1.5 rounded-xl text-xs"
            >
              Close Preview
            </button>
          </div>
          <iframe
            src={pdfPreviewUrl}
            title={pdfPreviewTitle}
            className="max-w-5xl w-full mx-auto flex-1 rounded-b-2xl border border-t-0 border-[#DDE1EA] bg-white shadow-2xl"
          />
        </div>
        </ModalPortal>
      )}

      {/* Dynamic UPI QR Manual Checkout Confirmation Panel */}
      {checkout && (
        <ModalPortal>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upi-checkout-title"
          className="fixed inset-0 z-[80] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
        >
          <div className="liquid-glass-floating bx-modal-enter w-full max-w-xl rounded-3xl p-6 sm:p-8 my-auto space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-[#DDE1EA] pb-4">
              <div>
                <p className="text-xs font-mono text-[#747B86]">UPI MANUAL VERIFICATION</p>
                <h3 id="upi-checkout-title" className="font-display text-xl font-bold text-[#142B50] mt-1">
                  {checkout.label}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCheckout(null)}
                aria-label="Close payment checkout"
                className="neu-btn-secondary p-2 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center neu-inset rounded-2xl p-4 sm:p-5">
              <div className="sm:col-span-5 flex justify-center">
                <div className="rounded-2xl bg-white p-2.5 shadow-sm border border-[#DDE1EA]">
                  <img
                    src={checkout.qrDataUrl}
                    alt={`UPI QR code for ${checkout.upiId}`}
                    className="w-40 h-40"
                  />
                </div>
              </div>
              <div className="sm:col-span-7 space-y-2 text-xs">
                <p className="text-[#747B86]">Pay Exact Amount</p>
                <p className="font-mono text-2xl font-bold text-[#142B50] tabular-nums">₹{checkout.amountInr}</p>
                <div className="pt-2 space-y-1">
                  <p className="text-[#747B86]">
                    UPI Destination: <span className="font-mono text-[#142B50] font-semibold">{checkout.upiId}</span>
                  </p>
                  <p className="text-[#747B86]">
                    Payee Name: <span className="text-[#142B50] font-medium">{checkout.payeeName}</span>
                  </p>
                </div>
                <p className="pt-2 text-[11px] text-[#747B86] leading-relaxed">
                  Scan with any UPI app, complete the transfer, then submit your UTR and screenshot below. Access unlocks after admin bank verification.
                </p>
              </div>
            </div>

            {paymentError && (
              <div role="alert" className="px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-900">
                {paymentError}
              </div>
            )}

            <form onSubmit={handleSubmitPayment} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pay-utr" className="block text-xs font-medium text-[#252A32] mb-1.5">
                    UTR / Transaction ID
                  </label>
                  <input
                    id="pay-utr"
                    type="text"
                    required
                    minLength={6}
                    value={utr}
                    onChange={(e) => setUtr(e.target.value)}
                    placeholder="e.g. 432198765432"
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="pay-amount" className="block text-xs font-medium text-[#252A32] mb-1.5">
                    Paid Amount (INR)
                  </label>
                  <input
                    id="pay-amount"
                    type="number"
                    required
                    value={submittedAmount}
                    onChange={(e) => setSubmittedAmount(e.target.value)}
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="pay-time" className="block text-xs font-medium text-[#252A32] mb-1.5">
                  Payment Date & Time
                </label>
                <input
                  id="pay-time"
                  type="datetime-local"
                  required
                  value={paidAt}
                  onChange={(e) => setPaidAt(e.target.value)}
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                />
              </div>

              <div>
                <label htmlFor="pay-shot" className="block text-xs font-medium text-[#252A32] mb-1.5">
                  Payment Screenshot (JPG, PNG, or WEBP)
                </label>
                <label className="neu-inset flex items-center justify-between gap-3 px-4 py-3.5 rounded-2xl border border-dashed border-[#DDE1EA] cursor-pointer hover:border-[#142B50] transition-colors">
                  <span className="inline-flex items-center gap-2.5 text-xs text-[#252A32] truncate">
                    <Upload className="w-4 h-4 shrink-0 text-[#142B50]" aria-hidden="true" />
                    {screenshotFile ? screenshotFile.name : 'Choose or drop payment receipt screenshot...'}
                  </span>
                  <input
                    id="pay-shot"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleScreenshotSelection(e.target.files)}
                    className="sr-only"
                  />
                  {screenshotFile && <CheckCircle2 className="w-4 h-4 text-[#142B50] shrink-0" />}
                </label>
                {screenshotPreviewUrl && (
                  <div className="mt-2.5 neu-inset rounded-xl p-2 flex items-center justify-between gap-3">
                    <img
                      src={screenshotPreviewUrl}
                      alt="Selected payment receipt preview"
                      className="h-14 w-24 object-cover rounded-lg border border-[#DDE1EA]"
                    />
                    <button
                      type="button"
                      onClick={() => setScreenshotFile(null)}
                      className="neu-btn-secondary px-3 py-1.5 rounded-lg text-[11px]"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCheckout(null)}
                  className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPayment}
                  className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  {submittingPayment ? 'Submitting...' : 'Submit Payment for Verification'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
