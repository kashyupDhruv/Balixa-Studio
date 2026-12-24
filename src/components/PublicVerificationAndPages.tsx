import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  Menu,
  Phone,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { PublicSiteData } from '../App';
import { apiJson } from '../lib/api';
import { INSTITUTE_CONTACT_PHONE, INSTITUTE_NAME } from '../shared/rules';
import type {
  CourseItem,
  PublicCertificateVerification,
  PublicStudentCardVerification,
} from '../shared/types';
import { InstituteLogo } from './BalixaLogo';

export interface PublicNavProps {
  activePath?: string;
  onNavigate: (path: string) => void;
  onOpenLogin: (tab?: 'student' | 'admin') => void;
}

/**
 * Shared Top Bar enforcing the 3-Zone Contract:
 * Zone 1: Brand mark + institute name
 * Zone 2: 5 concise single-line nav links
 * Zone 3: 1 primary Student Login CTA
 */
export const PublicHeader: React.FC<PublicNavProps> = ({ activePath = '/', onNavigate, onOpenLogin }) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = [
    { label: 'Courses', path: '/courses' },
    { label: 'Admissions', path: '/admissions' },
    { label: 'About', path: '/about' },
    { label: 'Verify', path: '/verify/certificate' },
    { label: 'Contact', path: '/contact' },
  ];

  return (
    <header className="sticky top-3 z-40 px-4 sm:px-6 lg:px-8 pointer-events-none no-print">
      <div className="max-w-7xl mx-auto pointer-events-auto">
        <div className="liquid-glass-floating rounded-2xl h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Mark + Title */}
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-3 whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#142B50] rounded-xl"
          >
            <InstituteLogo size={36} />
            <div className="leading-tight">
              <span className="font-display text-sm sm:text-base font-bold text-[#142B50] block">
                Bright Future
              </span>
              <span className="hidden sm:block text-[10px] font-medium text-[#747B86] tracking-wide">
                Computer Training Centre
              </span>
            </div>
          </button>

          {/* Zone 2: 5 Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#747B86]" aria-label="Primary Navigation">
            {navLinks.map((item) => {
              const isActive = activePath === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => onNavigate(item.path)}
                  className={`whitespace-nowrap shrink-0 transition-colors ${
                    isActive ? 'text-[#142B50] font-semibold' : 'hover:text-[#142B50]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenLogin('student')}
              className="neu-btn-primary hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Student Login
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="neu-btn-secondary md:hidden p-2 rounded-xl"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="md:hidden mt-2 liquid-glass-floating bx-panel-enter rounded-2xl p-4 space-y-2">
            {navLinks.map((item) => (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onNavigate(item.path);
                }}
                className="w-full text-left px-3 py-2 rounded-xl text-sm font-medium text-[#252A32] hover:bg-[#EDEEF1]"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onOpenLogin('student');
              }}
              className="neu-btn-primary w-full py-2.5 px-4 rounded-xl text-sm font-semibold mt-2"
            >
              Student Login
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

export const PublicFooter: React.FC<{
  onNavigate: (path: string) => void;
  onOpenLogin: (tab?: 'student' | 'admin') => void;
}> = ({ onNavigate, onOpenLogin }) => (
  <footer className="bg-[#0B1930] text-white border-t border-[#142B50] py-12 mt-12 no-print">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-12 gap-8">
      <div className="md:col-span-5 space-y-3">
        <div className="flex items-center gap-3">
          <InstituteLogo size={42} />
          <div>
            <p className="font-display text-base font-bold text-white">{INSTITUTE_NAME}</p>
            <p className="text-xs text-[#D6AD55] font-medium">Practical Computer Education & Career Training</p>
          </div>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed max-w-md">
          Empowering learners with structured classroom instruction, practical labs, downloadable A4 notebooks, verified student ID cards, and certificate tracking.
        </p>
        <a
          href={`tel:${INSTITUTE_CONTACT_PHONE}`}
          className="inline-flex items-center gap-2 text-sm font-semibold text-[#D6AD55] hover:underline"
        >
          <Phone className="w-4 h-4" aria-hidden="true" />
          Contact: {INSTITUTE_CONTACT_PHONE}
        </a>
      </div>

      <div className="md:col-span-4 space-y-2.5">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Institute Pages</p>
        <div className="grid grid-cols-2 gap-2 text-xs text-slate-200">
          <button type="button" onClick={() => onNavigate('/courses')} className="text-left hover:text-[#D6AD55]">
            Courses & Roadmaps
          </button>
          <button type="button" onClick={() => onNavigate('/admissions')} className="text-left hover:text-[#D6AD55]">
            Admissions Enquiry
          </button>
          <button type="button" onClick={() => onNavigate('/about')} className="text-left hover:text-[#D6AD55]">
            About Institute
          </button>
          <button type="button" onClick={() => onNavigate('/gallery')} className="text-left hover:text-[#D6AD55]">
            Campus Gallery
          </button>
          <button type="button" onClick={() => onNavigate('/verify/certificate')} className="text-left hover:text-[#D6AD55]">
            Certificate Verification
          </button>
        </div>
      </div>

      <div className="md:col-span-3 space-y-2.5">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Portals</p>
        <div className="flex flex-col items-start gap-2 text-xs text-slate-200">
          <button type="button" onClick={() => onOpenLogin('student')} className="hover:text-[#D6AD55]">
            Student Portal Login
          </button>
          <button type="button" onClick={() => onOpenLogin('admin')} className="hover:text-[#D6AD55]">
            Admin Console Login
          </button>
          <span className="text-[11px] text-slate-400 pt-2">
            © {new Date().getFullYear()} {INSTITUTE_NAME}
          </span>
        </div>
      </div>
    </div>
  </footer>
);

// ==================== PUBLIC QR STUDENT ID VERIFICATION (/verify/student/:token) ====================

export const VerifyStudentIdPage: React.FC<{
  token: string;
  onNavigate: (path: string) => void;
  onOpenLogin: (tab?: 'student' | 'admin') => void;
}> = ({ token, onNavigate, onOpenLogin }) => {
  const [loading, setLoading] = useState(true);
  const [record, setRecord] = useState<PublicStudentCardVerification | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiJson<PublicStudentCardVerification>(`/api/public/verify/student/${encodeURIComponent(token)}`, {
      token: null,
    })
      .then((res) => {
        if (!cancelled) setRecord(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to verify Student ID card.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex flex-col">
      <PublicHeader activePath="/verify/student" onNavigate={onNavigate} onOpenLogin={onOpenLogin} />
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-12">
        <div className="neu-card-static rounded-3xl p-7 sm:p-9 space-y-6">
          <div className="flex items-center justify-between gap-4 border-b border-[#DDE1EA] pb-5">
            <div className="flex items-center gap-3">
              <InstituteLogo size={46} />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#747B86]">
                  Official Student ID Verification
                </p>
                <h1 className="font-display text-xl font-bold text-[#142B50]">{INSTITUTE_NAME}</h1>
              </div>
            </div>
            <QrCode className="w-7 h-7 text-[#142B50]" aria-hidden="true" />
          </div>

          {loading ? (
            <div className="py-10 text-center text-sm text-[#747B86]">Checking digital student record...</div>
          ) : error || !record ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center space-y-3">
              <ShieldAlert className="w-10 h-10 text-red-700 mx-auto" aria-hidden="true" />
              <p className="font-display text-lg font-bold text-red-900">Verification Failed</p>
              <p className="text-xs text-red-800">{error || 'Student ID card record not found.'}</p>
            </div>
          ) : (
            <div className="space-y-6">
              <div
                className={`rounded-2xl p-5 flex items-center gap-4 border ${
                  record.status === 'Valid'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-red-50 border-red-200 text-red-950'
                }`}
              >
                {record.status === 'Valid' ? (
                  <CheckCircle2 className="w-9 h-9 text-emerald-700 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="w-9 h-9 text-red-700 shrink-0" aria-hidden="true" />
                )}
                <div>
                  <p className="font-display text-lg font-bold">
                    ID Card Status: {record.status}
                  </p>
                  <p className="text-xs opacity-85">
                    {record.status === 'Valid'
                      ? 'This Student ID card is officially active and verified.'
                      : record.revoked_reason || 'This ID card is no longer valid.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                {[
                  { label: 'Student Name', value: record.student_name },
                  { label: 'Student ID', value: record.student_id, mono: true },
                  { label: 'Course', value: record.primary_course },
                  { label: 'Card Number', value: record.card_number, mono: true },
                  { label: 'Issue Date', value: record.issue_date, mono: true },
                  { label: 'Valid Until', value: record.valid_until, mono: true },
                ].map((f) => (
                  <div key={f.label} className="neu-inset rounded-2xl p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#747B86]">{f.label}</p>
                    <p className={`mt-1 font-semibold text-[#142B50] ${f.mono ? 'font-mono' : ''}`}>{f.value}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-2xl bg-[#142B50] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span>{record.institute_name}</span>
                <span className="font-semibold text-[#D6AD55]">Verified Contact: {record.contact_phone}</span>
              </div>
            </div>
          )}

          <div className="pt-2 flex justify-between items-center">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="neu-btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Back to Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/verify/certificate')}
              className="text-xs font-semibold text-[#142B50] hover:underline"
            >
              Verify Certificate Instead
            </button>
          </div>
        </div>
      </main>
      <PublicFooter onNavigate={onNavigate} onOpenLogin={onOpenLogin} />
    </div>
  );
};

// ==================== PUBLIC CERTIFICATE VERIFICATION (/verify/certificate) ====================

export const VerifyCertificatePage: React.FC<{
  onNavigate: (path: string) => void;
  onOpenLogin: (tab?: 'student' | 'admin') => void;
}> = ({ onNavigate, onOpenLogin }) => {
  const initialQuery =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('code') || '' : '';
  const [code, setCode] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PublicCertificateVerification | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runVerify = async (targetCode: string) => {
    const clean = targetCode.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiJson<PublicCertificateVerification>(
        `/api/public/verify/certificate?code=${encodeURIComponent(clean)}`,
        { token: null }
      );
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No matching certificate found.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuery) {
      runVerify(initialQuery);
    }
  }, [initialQuery]);

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex flex-col">
      <PublicHeader activePath="/verify/certificate" onNavigate={onNavigate} onOpenLogin={onOpenLogin} />
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-12 space-y-8">
        <div className="neu-card-static rounded-3xl p-7 sm:p-10 space-y-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-[#142B50] text-[#D6AD55] flex items-center justify-center shrink-0">
              <Award className="w-6 h-6" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#747B86]">
                Official Academic Verification
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50]">
                Certificate Verification Portal
              </h1>
              <p className="text-sm text-[#747B86] mt-1">
                Verify certificates issued by {INSTITUTE_NAME} by entering the official certificate number.
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runVerify(code);
            }}
            className="flex flex-col sm:flex-row gap-3"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#747B86] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Enter Certificate Number (e.g., BFC-2026-0001)"
                className="neu-input w-full pl-10 pr-4 py-3 rounded-xl text-sm font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="neu-btn-primary px-6 py-3 rounded-xl text-sm font-semibold shrink-0 disabled:opacity-50"
            >
              {loading ? 'Verifying...' : 'Verify Certificate'}
            </button>
          </form>

          {error && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 flex items-center gap-3 text-sm text-red-900">
              <ShieldAlert className="w-5 h-5 text-red-700 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className="space-y-4 bx-panel-enter">
              <div
                className={`rounded-2xl p-5 flex items-center gap-4 border ${
                  result.status === 'Valid'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-red-50 border-red-200 text-red-950'
                }`}
              >
                {result.status === 'Valid' ? (
                  <ShieldCheck className="w-8 h-8 text-emerald-700 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="w-8 h-8 text-red-700 shrink-0" aria-hidden="true" />
                )}
                <div>
                  <p className="font-display text-lg font-bold">Certificate {result.status}</p>
                  <p className="text-xs opacity-85">
                    {result.status === 'Valid'
                      ? `Issued officially by ${result.institute_name}.`
                      : result.revoked_reason || 'This certificate has been revoked.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
                <div className="neu-inset rounded-2xl p-4">
                  <p className="text-[11px] font-semibold uppercase text-[#747B86]">Student Name</p>
                  <p className="mt-1 font-bold text-[#142B50]">{result.student_name}</p>
                </div>
                <div className="neu-inset rounded-2xl p-4">
                  <p className="text-[11px] font-semibold uppercase text-[#747B86]">Student ID</p>
                  <p className="mt-1 font-mono font-bold text-[#142B50]">{result.student_id}</p>
                </div>
                <div className="neu-inset rounded-2xl p-4">
                  <p className="text-[11px] font-semibold uppercase text-[#747B86]">Course Completed</p>
                  <p className="mt-1 font-semibold text-[#142B50]">{result.course_name}</p>
                </div>
                <div className="neu-inset rounded-2xl p-4">
                  <p className="text-[11px] font-semibold uppercase text-[#747B86]">Certificate Number &amp; Date</p>
                  <p className="mt-1 font-mono font-semibold text-[#142B50]">
                    {result.certificate_code} · {result.issue_date}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
      <PublicFooter onNavigate={onNavigate} onOpenLogin={onOpenLogin} />
    </div>
  );
};

// ==================== STANDALONE PUBLIC PAGES (/about, /admissions, /gallery, /contact) ====================

export const AdmissionEnquiryFormCard: React.FC<{
  courses: CourseItem[];
  siteData: PublicSiteData | null;
  defaultCourse?: string;
}> = ({ courses, siteData, defaultCourse = '' }) => {
  const [studentName, setStudentName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [interestedCourse, setInterestedCourse] = useState(defaultCourse);
  const [qualification, setQualification] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const courseOptions = [
    ...courses.map((c) => c.title),
    ...(siteData?.additionalCourses || []).map((a) => `${a.title} (${a.duration_text})`),
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSending(true);
    try {
      const res = await apiJson<{ ok: boolean; message: string }>('/api/public/admission-enquiry', {
        method: 'POST',
        token: null,
        body: JSON.stringify({
          studentName,
          mobile,
          email: email || undefined,
          interestedCourse: interestedCourse || courseOptions[0] || 'Computer Course',
          qualification,
          message,
        }),
      });
      setFeedback({ type: 'ok', text: res.message });
      setStudentName('');
      setMobile('');
      setEmail('');
      setQualification('');
      setMessage('');
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to submit enquiry.' });
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="neu-card-static rounded-3xl p-6 sm:p-8 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#DDE1EA]">
        <div>
          <h3 className="font-display text-lg font-bold text-[#142B50]">Admission &amp; Counselling Enquiry</h3>
          <p className="text-xs text-[#747B86]">Submit your course interest or call {INSTITUTE_CONTACT_PHONE} directly.</p>
        </div>
        <a
          href={`tel:${INSTITUTE_CONTACT_PHONE}`}
          className="neu-btn-gold inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold"
        >
          <Phone className="w-3.5 h-3.5" aria-hidden="true" />
          {INSTITUTE_CONTACT_PHONE}
        </a>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="enq-name" className="block text-xs font-semibold text-[#142B50] mb-1">
            Student Full Name *
          </label>
          <input
            id="enq-name"
            type="text"
            required
            value={studentName}
            onChange={(e) => setStudentName(e.target.value)}
            placeholder="Enter student name"
            className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
          />
        </div>
        <div>
          <label htmlFor="enq-mobile" className="block text-xs font-semibold text-[#142B50] mb-1">
            Mobile Number *
          </label>
          <input
            id="enq-mobile"
            type="tel"
            required
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
            placeholder="10-digit mobile number"
            className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="enq-course" className="block text-xs font-semibold text-[#142B50] mb-1">
            Interested Course *
          </label>
          <select
            id="enq-course"
            required
            value={interestedCourse || courseOptions[0] || ''}
            onChange={(e) => setInterestedCourse(e.target.value)}
            className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
          >
            {courseOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="enq-qual" className="block text-xs font-semibold text-[#142B50] mb-1">
            Current Qualification
          </label>
          <input
            id="enq-qual"
            type="text"
            value={qualification}
            onChange={(e) => setQualification(e.target.value)}
            placeholder="e.g., 10th, 12th, Graduate"
            className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
          />
        </div>
      </div>

      <div>
        <label htmlFor="enq-email" className="block text-xs font-semibold text-[#142B50] mb-1">
          Email (Optional)
        </label>
        <input
          id="enq-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="student@example.com"
          className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
        />
      </div>

      <div>
        <label htmlFor="enq-msg" className="block text-xs font-semibold text-[#142B50] mb-1">
          Preferred Batch Timing / Message
        </label>
        <textarea
          id="enq-msg"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Tell us your preferred morning/evening batch or any questions..."
          className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
        />
      </div>

      {feedback && (
        <div
          role="status"
          className={`px-4 py-3 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={sending}
          className="neu-btn-primary px-6 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
        >
          {sending ? 'Submitting...' : 'Submit Admission Enquiry'}
        </button>
      </div>
    </form>
  );
};

export const PublicStandalonePage: React.FC<{
  page: 'about' | 'admissions' | 'gallery' | 'contact';
  courses: CourseItem[];
  siteData: PublicSiteData | null;
  onNavigate: (path: string) => void;
  onOpenLogin: (tab?: 'student' | 'admin') => void;
}> = ({ page, courses, siteData, onNavigate, onOpenLogin }) => {
  const site = siteData?.site;

  const activePath =
    page === 'about'
      ? '/about'
      : page === 'admissions'
        ? '/admissions'
        : page === 'gallery'
          ? '/gallery'
          : '/contact';

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex flex-col">
      <PublicHeader activePath={activePath} onNavigate={onNavigate} onOpenLogin={onOpenLogin} />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-10">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#DDE1EA] pb-6">
          <div>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#747B86] hover:text-[#142B50] mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Back to Home
            </button>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#142B50]">
              {page === 'about' && `About ${INSTITUTE_NAME}`}
              {page === 'admissions' && 'Student Admissions & Batch Registration'}
              {page === 'gallery' && 'Institute & Practical Lab Gallery'}
              {page === 'contact' && `Contact ${INSTITUTE_NAME}`}
            </h1>
          </div>
          <a
            href={`tel:${INSTITUTE_CONTACT_PHONE}`}
            className="neu-btn-gold inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold"
          >
            <Phone className="w-4 h-4" aria-hidden="true" />
            Call {INSTITUTE_CONTACT_PHONE}
          </a>
        </div>

        {page === 'about' && site && (
          <div className="space-y-8">
            <div className="neu-card-static rounded-3xl p-7 sm:p-9 space-y-4">
              <p className="text-base text-[#252A32] leading-relaxed">{site.about_intro}</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[
                { title: 'Our Vision', body: site.vision },
                { title: 'Our Mission', body: site.mission },
                { title: 'Teaching Methodology', body: site.teaching_methodology },
                { title: 'Lab & Study Infrastructure', body: site.infrastructure },
                { title: 'Practical Training Approach', body: site.training_approach },
              ].map((b) => (
                <div key={b.title} className="neu-card-static rounded-2xl p-6 space-y-2">
                  <h2 className="font-display text-lg font-bold text-[#142B50]">{b.title}</h2>
                  <p className="text-sm text-[#747B86] leading-relaxed">{b.body}</p>
                </div>
              ))}
            </div>
            {site.faculty.length > 0 && (
              <div className="space-y-4">
                <h2 className="font-display text-2xl font-bold text-[#142B50]">Faculty Team</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {site.faculty.map((f) => (
                    <div key={f.id} className="neu-card-static rounded-2xl p-5 space-y-1.5">
                      <p className="font-display text-base font-bold text-[#142B50]">{f.name}</p>
                      <p className="text-xs font-semibold text-[#D6AD55]">
                        {f.designation}
                        {f.specialization ? ` · ${f.specialization}` : ''}
                      </p>
                      {f.bio && <p className="text-xs text-[#747B86] leading-relaxed pt-1">{f.bio}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {(page === 'admissions' || page === 'contact') && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-5 space-y-5">
              <div className="bf-bento-royal rounded-3xl p-7 space-y-4">
                <h2 className="font-display text-xl font-bold text-white">{INSTITUTE_NAME}</h2>
                <p className="text-xs text-slate-200 leading-relaxed">
                  Reach out for batch schedules, diploma programs (CCA, DCA, Tally with GST, ADCA, ADITSM), or our career technology tracks.
                </p>
                <div className="pt-2">
                  <a
                    href={`tel:${INSTITUTE_CONTACT_PHONE}`}
                    className="neu-btn-gold inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold"
                  >
                    <Phone className="w-4 h-4" aria-hidden="true" />
                    Direct Phone: {INSTITUTE_CONTACT_PHONE}
                  </a>
                </div>
              </div>
            </div>
            <div className="lg:col-span-7">
              <AdmissionEnquiryFormCard courses={courses} siteData={siteData} />
            </div>
          </div>
        )}

        {page === 'gallery' && (
          <div>
            {!siteData || siteData.gallery.length === 0 ? (
              <div className="neu-card-static rounded-3xl p-12 text-center space-y-3">
                <p className="font-display text-lg font-bold text-[#142B50]">Gallery Photos Published by Administration</p>
                <p className="text-sm text-[#747B86] max-w-md mx-auto">
                  Classroom highlights, student workshops, and lab event photos uploaded by the institute admin appear here automatically.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {siteData.gallery.map((g) => (
                  <div key={g.id} className="neu-card rounded-2xl overflow-hidden">
                    <div className="aspect-video bg-[#EDEEF1]">
                      <img src={g.image_url} alt={g.title} className="w-full h-full object-cover" />
                    </div>
                    <div className="p-4 space-y-1">
                      <p className="text-[11px] font-semibold uppercase text-[#7599C8]">{g.category}</p>
                      <h3 className="font-display text-base font-bold text-[#142B50]">{g.title}</h3>
                      {g.caption && <p className="text-xs text-[#747B86]">{g.caption}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
      <PublicFooter onNavigate={onNavigate} onOpenLogin={onOpenLogin} />
    </div>
  );
};
