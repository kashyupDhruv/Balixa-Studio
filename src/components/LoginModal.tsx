import React, { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, MailCheck, Phone, ShieldCheck } from 'lucide-react';
import { apiJson } from '../lib/api';
import {
  resendPortalVerificationEmail,
  sendPortalPasswordReset,
  signInWithEmailPasswordForPortal,
} from '../lib/firebase/authService';
import { INSTITUTE_CONTACT_PHONE, INSTITUTE_NAME } from '../shared/rules';
import type { StudentProfile } from '../shared/types';
import { InstituteLogo } from './BalixaLogo';

export interface AdminUser {
  id: number;
  email: string;
  name: string;
  role: string;
}

interface LoginViewProps {
  initialTab?: 'student' | 'admin';
  onBack: () => void;
  onStudentSuccess: (token: string, student: StudentProfile) => void;
  onAdminSuccess: (token: string, admin: AdminUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  initialTab = 'student',
  onBack,
  onStudentSuccess,
  onAdminSuccess,
}) => {
  const [tab, setTab] = useState<'student' | 'admin'>(initialTab);

  // Student form state (strictly blank by default)
  const [studentIdentifier, setStudentIdentifier] = useState('');
  const [studentPassword, setStudentPassword] = useState('');
  const [showStudentPass, setShowStudentPass] = useState(false);

  // Admin form state (strictly blank by default)
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPass, setShowAdminPass] = useState(false);

  // First-run admin claim state
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [setupName, setSetupName] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);

  useEffect(() => {
    let mounted = true;
    apiJson<{ needsSetup: boolean }>('/api/auth/admin-status')
      .then((res) => {
        if (mounted) {
          setNeedsAdminSetup(Boolean(res.needsSetup));
        }
      })
      .catch(() => {
        // ignore status check failure
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handlePasswordReset = async (emailRaw: string) => {
    setError(null);
    setInfoMsg(null);
    const trimmed = emailRaw.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setError('Enter your registered email address in the field above, then click "Forgot password?".');
      return;
    }
    setSubmitting(true);
    try {
      await sendPortalPasswordReset(trimmed);
      setInfoMsg(`Password reset link sent to ${trimmed}. Please check your inbox and spam folder.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setError(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
      await resendPortalVerificationEmail();
      setInfoMsg('Verification email sent. Open the link in your inbox, then sign in again.');
      setNeedsVerification(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStudentLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setNeedsVerification(false);
    setSubmitting(true);
    try {
      const value = studentIdentifier.trim();
      if (value.includes('@')) {
        const session = await signInWithEmailPasswordForPortal('student', value, studentPassword);
        const idToken = await session.firebaseUser.getIdToken();
        onStudentSuccess(idToken, session.user as StudentProfile);
        return;
      }
      const res = await apiJson<{ token: string; student: StudentProfile }>('/api/auth/student-login', {
        method: 'POST',
        body: JSON.stringify({ studentId: value, password: studentPassword }),
      });
      onStudentSuccess(res.token, res.student);
    } catch (err) {
      if ((err as { code?: string })?.code === 'EMAIL_NOT_VERIFIED') {
        setNeedsVerification(true);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to sign in. Check your registered email address and password.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setNeedsVerification(false);
    setSubmitting(true);
    try {
      if (needsAdminSetup) {
        if (adminPassword !== setupConfirmPassword) {
          setError('Passwords do not match.');
          setSubmitting(false);
          return;
        }
        const res = await apiJson<{ token: string; admin: AdminUser }>('/api/auth/admin-setup', {
          method: 'POST',
          body: JSON.stringify({
            email: adminEmail.trim(),
            name: setupName.trim() || 'Institute Administrator',
            password: adminPassword,
          }),
        });
        onAdminSuccess(res.token, res.admin);
        return;
      }
      const session = await signInWithEmailPasswordForPortal('admin', adminEmail.trim(), adminPassword);
      const idToken = await session.firebaseUser.getIdToken();
      onAdminSuccess(idToken, session.user as AdminUser);
    } catch (err) {
      if ((err as { code?: string })?.code === 'EMAIL_NOT_VERIFIED') {
        setNeedsVerification(true);
      }
      setError(err instanceof Error ? err.message : 'Unable to sign in as administrator.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex flex-col justify-between p-4 sm:p-6">
      <div className="max-w-7xl w-full mx-auto flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="neu-btn-secondary inline-flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to Bright Future
        </button>

        <a
          href={`tel:${INSTITUTE_CONTACT_PHONE}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#142B50] hover:underline"
        >
          <Phone className="w-3.5 h-3.5 text-[#D6AD55]" aria-hidden="true" />
          Helpdesk: {INSTITUTE_CONTACT_PHONE}
        </a>
      </div>

      <div className="w-full max-w-md mx-auto my-8">
        <div className="neu-card-static bx-modal-enter rounded-3xl p-7 sm:p-9">
          <div className="flex flex-col items-center text-center mb-7">
            <div className="neu-inset rounded-2xl p-2">
              <InstituteLogo size={54} />
            </div>
            <h1 className="mt-4 font-display text-lg sm:text-xl font-bold text-[#142B50]">
              {INSTITUTE_NAME}
            </h1>
            <p className="mt-1 text-xs font-medium text-[#747B86]">
              Student Learning Portal & Administration Sign In
            </p>
          </div>

          <div className="neu-inset grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl mb-6" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'student'}
              onClick={() => {
                setTab('student');
                setError(null);
                setInfoMsg(null);
                setNeedsVerification(false);
              }}
              className={`py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                tab === 'student'
                  ? 'neu-btn-primary'
                  : 'text-[#747B86] hover:text-[#142B50]'
              }`}
            >
              Student Portal
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'admin'}
              onClick={() => {
                setTab('admin');
                setError(null);
                setInfoMsg(null);
                setNeedsVerification(false);
              }}
              className={`py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                tab === 'admin'
                  ? 'neu-btn-primary'
                  : 'text-[#747B86] hover:text-[#142B50]'
              }`}
            >
              Admin Console
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-xl border border-red-300 bg-red-50 text-xs text-red-800 font-medium leading-relaxed space-y-2"
            >
              <p>{error}</p>
              {needsVerification && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleResendVerification}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#142B50] underline hover:opacity-80 disabled:opacity-50"
                >
                  <MailCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Resend Verification Email
                </button>
              )}
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              className="mb-5 px-4 py-3 rounded-xl border border-emerald-300 bg-emerald-50 text-xs text-emerald-900 font-medium leading-relaxed"
            >
              {infoMsg}
            </div>
          )}

          {tab === 'student' ? (
            <form onSubmit={handleStudentLogin} className="space-y-4">
              <div>
                <label htmlFor="login-student-id" className="block text-xs font-semibold text-[#142B50] mb-1.5">
                  Registered Email or Student ID
                </label>
                <input
                  id="login-student-id"
                  type="text"
                  required
                  autoComplete="username"
                  value={studentIdentifier}
                  onChange={(e) => setStudentIdentifier(e.target.value)}
                  placeholder="student@example.com or BF-2026-001"
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-student-password" className="block text-xs font-semibold text-[#142B50]">
                    Password
                  </label>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handlePasswordReset(studentIdentifier)}
                    className="text-[11px] font-semibold text-[#142B50] hover:underline disabled:opacity-50"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-student-password"
                    type={showStudentPass ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={studentPassword}
                    onChange={(e) => setStudentPassword(e.target.value)}
                    placeholder="Enter password"
                    className="neu-input w-full px-3.5 py-2.5 pr-10 rounded-xl text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowStudentPass((v) => !v)}
                    aria-label={showStudentPass ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#747B86] hover:text-[#142B50]"
                  >
                    {showStudentPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="neu-btn-primary w-full py-2.5 px-4 rounded-xl text-sm font-semibold disabled:opacity-50"
              >
                {submitting ? 'Signing In...' : 'Sign In to Student Portal'}
              </button>

              <p className="pt-2 text-[11px] text-[#747B86] text-center leading-relaxed">
                <Lock className="inline w-3 h-3 mr-1.5 -mt-0.5 text-[#142B50]" aria-hidden="true" />
                Sign in with the email and password issued by {INSTITUTE_NAME} admission office.
              </p>
            </form>
          ) : (
            <form onSubmit={handleAdminLogin} autoComplete="off" className="space-y-4">
              {needsAdminSetup && (
                <div className="neu-inset p-3.5 rounded-xl text-xs text-[#252A32] space-y-1">
                  <p className="font-semibold text-[#142B50] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                    First-Run Administrator Setup
                  </p>
                  <p className="text-[#747B86]">
                    No administrator account exists yet. Create your primary administrator credentials below.
                  </p>
                </div>
              )}

              {needsAdminSetup && (
                <div>
                  <label htmlFor="admin-setup-name" className="block text-xs font-semibold text-[#142B50] mb-1.5">
                    Administrator Name
                  </label>
                  <input
                    id="admin-setup-name"
                    type="text"
                    required
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    placeholder="Administrator name"
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
              )}

              <div>
                <label htmlFor="login-admin-email" className="block text-xs font-semibold text-[#142B50] mb-1.5">
                  Administrator Email
                </label>
                <input
                  id="login-admin-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="Enter administrator email"
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-admin-password" className="block text-xs font-semibold text-[#142B50]">
                    Password
                  </label>
                  {!needsAdminSetup && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handlePasswordReset(adminEmail)}
                      className="text-[11px] font-semibold text-[#142B50] hover:underline disabled:opacity-50"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="login-admin-password"
                    type={showAdminPass ? 'text' : 'password'}
                    required
                    autoComplete={needsAdminSetup ? 'new-password' : 'current-password'}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter administrator password"
                    className="neu-input w-full px-3.5 py-2.5 pr-10 rounded-xl text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPass((v) => !v)}
                    aria-label={showAdminPass ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#747B86] hover:text-[#142B50]"
                  >
                    {showAdminPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {needsAdminSetup && (
                <div>
                  <label htmlFor="admin-setup-confirm" className="block text-xs font-semibold text-[#142B50] mb-1.5">
                    Confirm Password (min 8 chars)
                  </label>
                  <input
                    id="admin-setup-confirm"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={setupConfirmPassword}
                    onChange={(e) => setSetupConfirmPassword(e.target.value)}
                    placeholder="Confirm password"
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="neu-btn-primary w-full py-2.5 px-4 rounded-xl text-sm font-semibold disabled:opacity-50 flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                {submitting
                  ? 'Verifying...'
                  : needsAdminSetup
                    ? 'Claim Administrator Account'
                    : 'Sign In to Admin Console'}
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="text-center text-[11px] text-[#747B86]">
        {INSTITUTE_NAME} · Contact {INSTITUTE_CONTACT_PHONE}
      </div>
    </div>
  );
};

export const ForcePasswordChangeModal: React.FC<{
  studentId: string;
  onCompleted: () => void;
  onLogout: () => void;
}> = ({ studentId, onCompleted, onLogout }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await apiJson('/api/auth/student/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex items-center justify-center p-4">
      <div className="neu-card-static bx-modal-enter w-full max-w-md rounded-3xl p-7 sm:p-9">
        <div className="flex items-center gap-3.5 mb-5">
          <div className="w-11 h-11 rounded-2xl neu-inset flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5 text-[#142B50]" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-[#142B50]">Update Password</h1>
            <p className="text-xs font-mono text-[#747B86]">{studentId}</p>
          </div>
        </div>

        <p className="text-xs text-[#747B86] leading-relaxed mb-5">
          Please replace your administrator-issued temporary password before accessing your courses and student records.
        </p>

        {error && (
          <div role="alert" className="mb-4 px-3.5 py-2.5 rounded-xl border border-red-300 bg-red-50 text-xs text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="fp-current" className="block text-xs font-semibold text-[#142B50] mb-1.5">
              Current Password
            </label>
            <input
              id="fp-current"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>
          <div>
            <label htmlFor="fp-new" className="block text-xs font-semibold text-[#142B50] mb-1.5">
              New Password (minimum 8 characters)
            </label>
            <input
              id="fp-new"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>
          <div>
            <label htmlFor="fp-confirm" className="block text-xs font-semibold text-[#142B50] mb-1.5">
              Confirm New Password
            </label>
            <input
              id="fp-confirm"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={onLogout}
              className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs font-semibold"
            >
              Sign Out
            </button>
            <button
              type="submit"
              disabled={saving}
              className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Updating...' : 'Save Password & Continue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
